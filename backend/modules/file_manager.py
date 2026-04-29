"""
文件管理模块 v2
数据层拆分：每个项目使用多个独立 JSON 文件，替代原来的万能 data.json。

目录结构：
  projects/{id}/
    meta.json          # 项目元信息
    story.json         # 剧本
    assets.json        # 角色/场景/提示词
    storyboard.json    # 分镜
    video_results.json # 视频记录（高频写入，独立文件）
    settings.json      # 模型配置、画幅、image_locks 等
    characters/{id}/   # 图片（slot 命名：front/side/back/main.ext）
    scenes/{id}/
    videos/
"""

import json
import shutil
import uuid
import logging
from pathlib import Path
from typing import Optional
from datetime import datetime
from fastapi import UploadFile

logger = logging.getLogger(__name__)

PROJECTS_DIR = Path("../projects")

# 进程级缓存
_migrated_ids: set[str] = set()          # 已完成迁移的 project_id
_images_cache: dict[str, dict] = {}      # project_id → list_project_images 结果
IMG_EXT = {".png", ".jpg", ".jpeg", ".webp"}

# ── slot 映射 ──
_VIEW_STEM_MAP = {
    "正面": "front", "front": "front",
    "侧面": "side",  "side":  "side",
    "背面": "back",  "back":  "back",
    "main": "main",  "主参考": "main",
}

def _stem_to_slot(stem: str) -> str:
    s = stem.lower()
    for keyword, slot in _VIEW_STEM_MAP.items():
        if keyword in s:
            return slot
    return stem


# ── 内部 JSON 读写 ──
def _read_json(path: Path, default=None):
    if not path.exists():
        return default if default is not None else {}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception as e:
        logger.error(f"JSON 读取失败 {path}: {e}")
        return default if default is not None else {}


def _write_json(path: Path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    try:
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(path)
    except Exception as e:
        logger.error(f"JSON 写入失败 {path}: {e}")
        try:
            tmp.unlink(missing_ok=True)
        except Exception:
            pass
        raise


# ── 项目目录路径 ──
def _project_dir(project_id: str) -> Path:
    return PROJECTS_DIR / project_id


def _file(project_id: str, name: str) -> Path:
    return _project_dir(project_id) / name


# ── 迁移：旧版万能 data.json → 新分文件 ──
def _migrate_if_needed(project_id: str):
    """
    检测旧版 data.json，拆分到各独立文件后重命名为 data.json.migrated。
    幂等：已迁移的项目直接跳过。
    """
    if project_id in _migrated_ids:
        return
    pd = _project_dir(project_id)
    old = pd / "data.json"
    done_marker = pd / "data.json.migrated"

    if done_marker.exists() or not old.exists():
        _migrated_ids.add(project_id)
        return

    try:
        data = json.loads(old.read_text(encoding="utf-8"))
    except Exception as e:
        logger.warning(f"迁移失败（读取 data.json）{project_id}: {e}")
        return

    # meta
    if "meta" in data:
        meta_path = pd / "meta.json"
        if not meta_path.exists():
            _write_json(meta_path, data["meta"])

    # story
    if "story" in data and data["story"]:
        story_path = pd / "story.json"
        if not story_path.exists():
            _write_json(story_path, data["story"])

    # assets
    if "assets" in data and data["assets"]:
        assets_path = pd / "assets.json"
        if not assets_path.exists():
            _write_json(assets_path, data["assets"])

    # storyboard
    if "storyboard" in data and data["storyboard"]:
        sb_path = pd / "storyboard.json"
        if not sb_path.exists():
            _write_json(sb_path, data["storyboard"])

    # video_results
    if "video_results" in data and data["video_results"]:
        vr_path = pd / "video_results.json"
        if not vr_path.exists():
            _write_json(vr_path, {"videos": data["video_results"]})

    # settings：合并 model_config / project_settings / storyboard_settings /
    #           video_model / image_locks / image_meta / style / stale_chapters
    settings_path = pd / "settings.json"
    if not settings_path.exists():
        settings = {}
        for key in (
            "model_config", "project_settings", "storyboard_settings",
            "video_model", "image_locks", "image_meta", "style", "stale_chapters",
        ):
            if key in data:
                settings[key] = data[key]
        _write_json(settings_path, settings)

    # 打迁移完成标记
    done_marker.write_text(
        f"Migrated at {datetime.now().isoformat()}", encoding="utf-8"
    )
    _migrated_ids.add(project_id)
    logger.info(f"项目 {project_id} 迁移完成")


# ════════════════════════════════════════════════════
# 公开 API
# ════════════════════════════════════════════════════

def list_projects() -> list:
    if not PROJECTS_DIR.exists():
        return []
    projects = []
    for p in sorted(PROJECTS_DIR.iterdir()):
        if not p.is_dir():
            continue
        _migrate_if_needed(p.name)
        meta = _read_json(p / "meta.json")
        if not meta:
            # 兜底：没有 meta.json 时构造一个
            meta = {"id": p.name, "name": f"项目_{p.name[:6]}", "created_at": ""}
            _write_json(p / "meta.json", meta)
        projects.append(meta)
    return projects


def create_project(name: str) -> dict:
    pid = str(uuid.uuid4())[:8]
    pd = PROJECTS_DIR / pid
    pd.mkdir(parents=True, exist_ok=True)
    (pd / "characters").mkdir(exist_ok=True)
    (pd / "scenes").mkdir(exist_ok=True)
    (pd / "videos").mkdir(exist_ok=True)

    meta = {
        "id": pid,
        "name": name,
        "created_at": datetime.now().isoformat(),
    }
    _write_json(pd / "meta.json", meta)
    # 初始化空文件，避免后续读取报错
    _write_json(pd / "settings.json", {})
    return meta


def delete_project(project_id: str) -> bool:
    pd = _project_dir(project_id)
    if not pd.exists():
        return False
    shutil.rmtree(pd)
    return True


# ── 读各模块数据 ──

def get_meta(project_id: str) -> Optional[dict]:
    _migrate_if_needed(project_id)
    d = _read_json(_file(project_id, "meta.json"))
    return d if d else None


def get_story(project_id: str) -> Optional[dict]:
    _migrate_if_needed(project_id)
    d = _read_json(_file(project_id, "story.json"))
    return d if d else None


def get_assets(project_id: str) -> Optional[dict]:
    _migrate_if_needed(project_id)
    d = _read_json(_file(project_id, "assets.json"))
    return d if d else None


def _migrate_storyboard_v1_to_v2(sb: dict) -> dict:
    """将平铺帧数组（v1）迁移为按章节分桶（v2）。幂等。"""
    if sb.get("format_version") == 2:
        return sb

    frames = sb.get("frames") or []
    if not frames:
        return {**sb, "format_version": 2, "chapters": []}

    # 按 chapter_index 分桶；无 chapter_index 的帧按标题分组
    buckets: dict = {}
    title_to_idx: dict = {}
    auto_idx = 10000

    for frame in frames:
        ch_idx = frame.get("chapter_index")
        ch_title = frame.get("chapter", "")
        if ch_idx is None:
            if ch_title not in title_to_idx:
                title_to_idx[ch_title] = auto_idx
                auto_idx += 1
            ch_idx = title_to_idx[ch_title]
        ch_idx = int(ch_idx)
        buckets.setdefault(ch_idx, []).append(frame)

    plan_map = {}
    for ch in ((sb.get("plan") or {}).get("chapters") or []):
        plan_map[int(ch.get("chapter_index", 0))] = ch

    chapters = []
    for ch_idx in sorted(buckets.keys()):
        ch_frames = sorted(buckets[ch_idx], key=lambda f: f.get("sequence", 9999))
        first = ch_frames[0]
        plan_ch = plan_map.get(ch_idx, {})
        chapters.append({
            "chapter_index": ch_idx,
            "chapter_title": first.get("chapter") or plan_ch.get("chapter_title", ""),
            "status": "done",
            "frame_count": len(ch_frames),
            "frames": ch_frames,
            "chapter_ending_state": "",
        })

    result = {k: v for k, v in sb.items() if k not in ("frames", "total_frames")}
    result.update({
        "format_version": 2,
        "total_frames": len(frames),
        "chapters": chapters,
    })
    return result


def get_storyboard(project_id: str) -> Optional[dict]:
    _migrate_if_needed(project_id)
    d = _read_json(_file(project_id, "storyboard.json"))
    if not d:
        return None
    return _migrate_storyboard_v1_to_v2(d)


def get_settings(project_id: str) -> dict:
    _migrate_if_needed(project_id)
    return _read_json(_file(project_id, "settings.json"), default={})


def get_video_results(project_id: str) -> list:
    _migrate_if_needed(project_id)
    data = _read_json(_file(project_id, "video_results.json"), default={"videos": []})
    return data.get("videos", [])


# ── 写各模块数据 ──

def save_meta(project_id: str, meta: dict):
    _write_json(_file(project_id, "meta.json"), meta)


def save_story(project_id: str, story: dict):
    _write_json(_file(project_id, "story.json"), story)


def save_assets(project_id: str, assets: dict):
    _write_json(_file(project_id, "assets.json"), assets)


def save_storyboard(project_id: str, storyboard: dict):
    _write_json(_file(project_id, "storyboard.json"), storyboard)


def save_settings(project_id: str, settings: dict):
    _write_json(_file(project_id, "settings.json"), settings)


def _deep_merge_dict(dst: dict, src: dict) -> dict:
    out = dict(dst or {})
    for key, value in (src or {}).items():
        if isinstance(out.get(key), dict) and isinstance(value, dict):
            out[key] = _deep_merge_dict(out[key], value)
        else:
            out[key] = value
    return out


def patch_settings(project_id: str, patch: dict):
    """只更新 settings 里的指定字段，不影响其他字段。"""
    settings = get_settings(project_id)
    settings = _deep_merge_dict(settings, patch or {})
    save_settings(project_id, settings)


def save_video_results(project_id: str, videos: list):
    _write_json(_file(project_id, "video_results.json"), {"videos": videos})


def prepend_video_result(project_id: str, item: dict):
    """将新视频记录插到列表最前（最新在前）。"""
    videos = get_video_results(project_id)
    videos.insert(0, item)
    save_video_results(project_id, videos)


def delete_video_result(project_id: str, video_id: str) -> Optional[dict]:
    """删除指定视频记录，返回被删除的记录，不存在返回 None。"""
    videos = get_video_results(project_id)
    target = next((v for v in videos if v.get("id") == video_id), None)
    if target:
        save_video_results(project_id, [v for v in videos if v.get("id") != video_id])
    return target


# ── 向后兼容：组装旧版 get_project_data 结构 ──
def get_project_data(project_id: str) -> Optional[dict]:
    """
    供还未完全改造的代码调用。
    将各分文件的数据合并成旧版 data.json 的结构返回。
    """
    _migrate_if_needed(project_id)
    meta = get_meta(project_id)
    if meta is None:
        return None
    settings = get_settings(project_id)
    data = {
        "meta": meta,
        "story": get_story(project_id),
        "assets": get_assets(project_id),
        "storyboard": get_storyboard(project_id),
        "video_results": get_video_results(project_id),
        **settings,  # model_config / project_settings / storyboard_settings 等
    }
    return data


def save_project_data(project_id: str, data: dict):
    """
    向后兼容写入：把旧版整体 data dict 拆分存入各文件。
    新代码应直接调用对应的 save_* 函数。
    """
    if "meta" in data and data["meta"]:
        save_meta(project_id, data["meta"])
    if "story" in data:
        if data["story"]:
            save_story(project_id, data["story"])
    if "assets" in data:
        if data["assets"]:
            save_assets(project_id, data["assets"])
    if "storyboard" in data:
        if data["storyboard"]:
            save_storyboard(project_id, data["storyboard"])
    if "video_results" in data:
        save_video_results(project_id, data["video_results"])

    # 其余字段归入 settings
    settings_keys = {
        "model_config", "project_settings", "storyboard_settings",
        "video_model", "image_locks", "image_meta", "style", "stale_chapters",
    }
    patch = {k: v for k, v in data.items() if k in settings_keys}
    if patch:
        patch_settings(project_id, patch)


# ── 图片管理 ──

async def save_image(
    project_id: str,
    category: str,
    item_id: str,
    view: Optional[str],
    file: UploadFile,
) -> str:
    """
    统一存储路径：characters/{item_id}/{slot}.ext
    返回相对于 PROJECTS_DIR 的路径字符串。
    """
    target_dir = _project_dir(project_id) / category / item_id
    target_dir.mkdir(parents=True, exist_ok=True)

    ext = Path(file.filename or "img.png").suffix.lower() or ".png"
    slot = view or "main"
    filename = f"{slot}{ext}"
    target_path = target_dir / filename

    content = await file.read()
    target_path.write_bytes(content)
    _images_cache.pop(project_id, None)  # 使图片缓存失效

    return f"{project_id}/{category}/{item_id}/{filename}"


def list_project_images(project_id: str) -> dict:
    """
    扫描项目所有图片，返回统一结构：
    {
      "characters": { item_id: { slot: "/images/..." } },
      "scenes":     { item_id: { slot: "/images/..." } },
    }
    兼容旧路径（characters/{id}/、images/角色/{folder}/）。
    结果会被缓存，上传新图片时自动失效。
    """
    if project_id in _images_cache:
        return _images_cache[project_id]

    project_dir = _project_dir(project_id)
    result: dict = {"characters": {}, "scenes": {}}

    def _scan_dir(img_dir: Path, category: str, item_id: str):
        if not img_dir.exists():
            return
        slots = result[category].setdefault(item_id, {})
        for img in sorted(img_dir.iterdir()):
            if img.is_file() and img.suffix.lower() in IMG_EXT and not img.name.startswith("_"):
                slot = _stem_to_slot(img.stem)
                if slot not in slots:
                    rel = img.relative_to(project_dir).as_posix()
                    slots[slot] = f"/images/{project_id}/{rel}"

    # 主路径
    for cat_name, cat_key in [("characters", "characters"), ("scenes", "scenes")]:
        cat_dir = project_dir / cat_name
        if cat_dir.exists():
            for item_dir in sorted(cat_dir.iterdir()):
                if item_dir.is_dir():
                    _scan_dir(item_dir, cat_key, item_dir.name)

    # 兼容旧版 images/角色/ 和 images/场景/
    compat_map = [("images/角色", "characters"), ("images/场景", "scenes")]
    for rel_dir, cat_key in compat_map:
        old_dir = project_dir / rel_dir
        if old_dir.exists():
            for folder in sorted(old_dir.iterdir()):
                if folder.is_dir():
                    _scan_dir(folder, cat_key, folder.name)

    _images_cache[project_id] = result
    return result
