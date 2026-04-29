"""
本地文件夹管理模块
素材提取完成后自动创建标准化文件夹结构
"""
import os
from pathlib import Path
from modules.file_manager import PROJECTS_DIR, get_storyboard

def get_images_dir(project_id: str) -> Path:
    return PROJECTS_DIR / project_id / "images"

def sanitize(name: str) -> str:
    """清理文件名中的非法字符"""
    for ch in r'\/:*?"<>|':
        name = name.replace(ch, '_')
    return name.strip()

def sync_asset_folders(project_id: str, assets: dict, previous_assets: dict = None):
    """
    同步素材文件夹结构：
    - 新增素材 → 创建文件夹
    - 已有文件夹 → 保持不动
    - 移除的素材 → 放 _已移除.txt 标记
    """
    images_dir = get_images_dir(project_id)
    chars_dir = images_dir / "角色"
    scenes_dir = images_dir / "场景"
    chars_dir.mkdir(parents=True, exist_ok=True)
    scenes_dir.mkdir(parents=True, exist_ok=True)

    current_chars = assets.get("characters", [])
    current_scenes = assets.get("scenes", [])

    # 当前有效的文件夹名
    active_char_folders = set()
    active_scene_folders = set()

    # ── 角色文件夹 ──
    for i, char in enumerate(current_chars):
        folder_name = f"C{i+1}_{sanitize(char['name'])}"
        char_dir = chars_dir / folder_name
        char_dir.mkdir(exist_ok=True)
        active_char_folders.add(folder_name)

        # 写命名说明
        readme = char_dir / "_命名说明.txt"
        if not readme.exists():
            lines = [
                f"角色：{char['name']}",
                f"编号：C{i+1}",
                "",
                "请按以下文件名存放即梦生成的图片：",
                f"  {folder_name}_正面.png   ← 正面三视图",
                f"  {folder_name}_侧面.png   ← 侧面三视图",
                f"  {folder_name}_背面.png   ← 背面三视图",
                "",
            ]
            # 角色状态子文件夹
            states = char.get("states", [])
            non_default_states = [s for s in states if not s.get("is_default")]
            if non_default_states:
                lines.append("状态变装文件夹：")
                for state in non_default_states:
                    state_folder = f"状态_{sanitize(state['label'])}"
                    state_dir = char_dir / state_folder
                    state_dir.mkdir(exist_ok=True)
                    lines.append(f"  {state_folder}/")
                    lines.append(f"    {folder_name}_{sanitize(state['label'])}_正面.png")
                    lines.append(f"    {folder_name}_{sanitize(state['label'])}_侧面.png")
                    lines.append(f"    {folder_name}_{sanitize(state['label'])}_背面.png")
                    # 状态说明
                    state_readme = state_dir / "_说明.txt"
                    if not state_readme.exists():
                        state_readme.write_text(
                            f"状态：{state['label']}\n"
                            f"触发事件：{state.get('trigger', '未知')}\n"
                            f"首次出现：第{state.get('first_appears_chapter', '?')}章\n"
                            f"外貌描述：{state.get('full_appearance', '')}\n",
                            encoding='utf-8'
                        )
            readme.write_text("\n".join(lines), encoding='utf-8')

        # 移除 _已移除.txt（如果这个角色又回来了）
        removed_mark = char_dir / "_已移除.txt"
        if removed_mark.exists():
            removed_mark.unlink()

    # ── 场景文件夹 ──
    for i, scene in enumerate(current_scenes):
        folder_name = f"S{i+1}_{sanitize(scene['name'])}"
        scene_dir = scenes_dir / folder_name
        scene_dir.mkdir(exist_ok=True)
        active_scene_folders.add(folder_name)

        readme = scene_dir / "_命名说明.txt"
        if not readme.exists():
            readme.write_text(
                f"场景：{scene['name']}\n"
                f"编号：S{i+1}\n"
                f"描述：{scene.get('description', '')}\n"
                f"氛围：{scene.get('mood', '')}\n\n"
                f"请按以下文件名存放即梦生成的图片：\n"
                f"  {folder_name}.png\n",
                encoding='utf-8'
            )

        removed_mark = scene_dir / "_已移除.txt"
        if removed_mark.exists():
            removed_mark.unlink()

    # ── 标记已移除的素材 ──
    if previous_assets:
        prev_chars = previous_assets.get("characters", [])
        prev_scenes = previous_assets.get("scenes", [])
        current_char_ids = {c["id"] for c in current_chars}
        current_scene_ids = {s["id"] for s in current_scenes}

        for i, char in enumerate(prev_chars):
            if char["id"] not in current_char_ids:
                folder_name = f"C{i+1}_{sanitize(char['name'])}"
                char_dir = chars_dir / folder_name
                if char_dir.exists():
                    mark = char_dir / "_已移除.txt"
                    if not mark.exists():
                        mark.write_text(
                            f"此角色已从剧本中移除。\n角色：{char['name']}\n",
                            encoding='utf-8'
                        )

        for i, scene in enumerate(prev_scenes):
            if scene["id"] not in current_scene_ids:
                folder_name = f"S{i+1}_{sanitize(scene['name'])}"
                scene_dir = scenes_dir / folder_name
                if scene_dir.exists():
                    mark = scene_dir / "_已移除.txt"
                    if not mark.exists():
                        mark.write_text(
                            f"此场景已从剧本中移除。\n场景：{scene['name']}\n",
                            encoding='utf-8'
                        )

    return str(images_dir.resolve())


VIDEO_SUFFIXES = {'.mp4', '.webm', '.mov', '.mkv', '.avi'}

def get_videos_dir(project_id: str) -> Path:
    return PROJECTS_DIR / project_id / "videos"

def _build_video_frame_meta(project_id: str) -> dict[str, dict]:
    storyboard = get_storyboard(project_id) or {}
    rows = storyboard.get("frames") or []
    if not rows and isinstance(storyboard.get("chapters"), list):
        rows = [
            frame
            for chapter in storyboard.get("chapters") or []
            if isinstance(chapter, dict)
            for frame in (chapter.get("frames") or [])
        ]
    meta = {}
    for frame in rows:
        if not isinstance(frame, dict):
            continue
        frame_id = str(frame.get("id") or "").strip()
        if not frame_id:
            continue
        meta[frame_id] = {
            "chapter": str(frame.get("chapter") or "").strip(),
            "sequence": int(frame.get("sequence") or 0),
        }
    return meta

def _resolve_video_filename(record: dict) -> str:
    filename = str(record.get("filename") or "").strip()
    if filename:
        return filename
    local_url = str(record.get("local_url") or "").strip()
    if local_url:
        return Path(local_url).name
    return ""

def _resolve_video_chapter(record: dict, frame_meta_by_id: dict[str, dict]) -> str:
    frame_id = str(record.get("frame_id") or "").strip()
    frame_meta = frame_meta_by_id.get(frame_id) or {}
    chapter = str(frame_meta.get("chapter") or "").strip()
    if chapter:
        return chapter

    chapter = str(record.get("chapter") or "").strip()
    if chapter:
        return chapter

    title = str(record.get("title") or "").strip()
    if "_" in title:
        _, tail = title.split("_", 1)
        if tail.strip():
            return tail.strip()
    return title or "未分章"

def _resolve_video_sequence(record: dict, frame_meta_by_id: dict[str, dict]) -> int:
    seq = int(record.get("frame_sequence") or 0)
    if seq > 0:
        return seq

    frame_id = str(record.get("frame_id") or "").strip()
    frame_meta = frame_meta_by_id.get(frame_id) or {}
    seq = int(frame_meta.get("sequence") or 0)
    if seq > 0:
        return seq

    title = str(record.get("title") or "").strip()
    if "_" in title:
        head = title.split("_", 1)[0].strip()
        if head.isdigit():
            return int(head)
    return 0

def _local_url_to_path(project_id: str, local_url: str) -> Path | None:
    raw = str(local_url or "").strip()
    prefix = f"/images/{project_id}/"
    if not raw.startswith(prefix):
        return None
    try:
        rel = raw[len("/images/"):]
        candidate = (PROJECTS_DIR / rel).resolve()
        if not str(candidate).startswith(str(PROJECTS_DIR.resolve())):
            return None
        return candidate
    except Exception:
        return None

def _path_to_local_url(path: Path) -> str:
    rel = path.resolve().relative_to(PROJECTS_DIR.resolve())
    return f"/images/{rel.as_posix()}"

def _find_existing_video_file(project_id: str, filename: str, chapter_folder: str, current_local_url: str = "") -> Path | None:
    if not filename:
        return None

    videos_dir = get_videos_dir(project_id)
    desired = videos_dir / chapter_folder / filename
    candidates = [
        _local_url_to_path(project_id, current_local_url),
        desired,
        videos_dir / filename,
    ]

    seen = set()
    for candidate in candidates:
        if not candidate:
            continue
        key = str(candidate)
        if key in seen:
            continue
        seen.add(key)
        if candidate.exists() and candidate.is_file():
            return candidate

    for candidate in videos_dir.rglob(filename):
        if candidate.is_file():
            return candidate
    return None

def sync_video_folders(project_id: str, video_records: list):
    """
    同步视频文件夹结构：
    - 按章节名在 projects/{id}/videos/ 下创建子目录
    - 将本地视频移动到对应章节目录，并回写 local_url/downloaded
    - 写入 _说明.txt 说明本章节包含的分镜
    """
    videos_dir = get_videos_dir(project_id)
    videos_dir.mkdir(parents=True, exist_ok=True)
    frame_meta_by_id = _build_video_frame_meta(project_id)
    changed = False

    chapter_map: dict[str, dict] = {}
    for rec in video_records or []:
        if not isinstance(rec, dict):
            continue

        chapter_label = _resolve_video_chapter(rec, frame_meta_by_id)
        chapter_folder = sanitize(chapter_label or "未分章") or "未分章"
        frame_sequence = _resolve_video_sequence(rec, frame_meta_by_id)
        filename = _resolve_video_filename(rec)

        if str(rec.get("chapter") or "").strip() != chapter_label:
            rec["chapter"] = chapter_label
            changed = True
        if str(rec.get("chapter_folder") or "").strip() != chapter_folder:
            rec["chapter_folder"] = chapter_folder
            changed = True
        if filename and str(rec.get("filename") or "").strip() != filename:
            rec["filename"] = filename
            changed = True
        if frame_sequence > 0 and int(rec.get("frame_sequence") or 0) != frame_sequence:
            rec["frame_sequence"] = frame_sequence
            changed = True

        existing_path = _find_existing_video_file(
            project_id,
            filename,
            chapter_folder,
            current_local_url=str(rec.get("local_url") or ""),
        )
        desired_dir = videos_dir / chapter_folder
        desired_dir.mkdir(parents=True, exist_ok=True)

        if existing_path and filename:
            desired_path = desired_dir / filename
            if existing_path != desired_path and not desired_path.exists():
                try:
                    existing_path.rename(desired_path)
                    existing_path = desired_path
                    changed = True
                except OSError:
                    pass

            local_url = _path_to_local_url(existing_path)
            if str(rec.get("local_url") or "").strip() != local_url:
                rec["local_url"] = local_url
                changed = True
            if not rec.get("downloaded"):
                rec["downloaded"] = True
                changed = True
        else:
            if rec.get("local_url"):
                rec["local_url"] = ""
                changed = True
            if rec.get("downloaded"):
                rec["downloaded"] = False
                changed = True

        chapter_bucket = chapter_map.setdefault(chapter_folder, {
            "chapter": chapter_label,
            "records": [],
        })
        chapter_bucket["records"].append(rec)

    active_dirs = set()
    folder_summaries = []

    for chapter_folder, payload in chapter_map.items():
        chapter_label = str(payload.get("chapter") or chapter_folder)
        records = payload.get("records") or []
        ch_dir = videos_dir / chapter_folder
        ch_dir.mkdir(exist_ok=True)
        active_dirs.add(chapter_folder)

        # 写章节说明
        readme = ch_dir / "_说明.txt"
        lines = [
            f"章节：{chapter_label}",
            f"视频数：{len(records)}",
            "",
            "包含分镜帧：",
        ]
        for r in records:
            frame_id = r.get("frame_id", "")
            title = r.get("title", "")
            filename = r.get("filename", "") or "未落盘"
            status = r.get("status", "")
            frame_sequence = int(r.get("frame_sequence") or 0)
            seq_hint = f"#{frame_sequence}" if frame_sequence > 0 else frame_id
            lines.append(f"  [{seq_hint}] {title}  ({filename})  状态:{status}")
        readme.write_text("\n".join(lines), encoding="utf-8")

        folder_summaries.append({
            "folder": chapter_folder,
            "chapter": chapter_label,
            "count": len(records),
        })

    for child in videos_dir.iterdir():
        if not child.is_dir() or child.name in active_dirs:
            continue
        readme = child / "_说明.txt"
        if readme.exists():
            readme.unlink()
        try:
            next(child.iterdir())
        except StopIteration:
            child.rmdir()

    return {
        "path": str(videos_dir.resolve()),
        "updated": changed,
        "folders": folder_summaries,
    }


def get_folder_structure(project_id: str) -> dict:
    """返回当前项目的文件夹结构摘要"""
    images_dir = get_images_dir(project_id)
    if not images_dir.exists():
        return {"exists": False}

    result = {"exists": True, "path": str(images_dir.resolve()), "characters": [], "scenes": []}

    chars_dir = images_dir / "角色"
    scenes_dir = images_dir / "场景"

    if chars_dir.exists():
        for folder in sorted(chars_dir.iterdir()):
            if folder.is_dir():
                images = [f.name for f in folder.iterdir() if f.suffix.lower() in ('.png','.jpg','.jpeg','.webp') and not f.name.startswith('_')]
                removed = (folder / "_已移除.txt").exists()
                result["characters"].append({
                    "folder": folder.name,
                    "images": images,
                    "removed": removed
                })

    if scenes_dir.exists():
        for folder in sorted(scenes_dir.iterdir()):
            if folder.is_dir():
                images = [f.name for f in folder.iterdir() if f.suffix.lower() in ('.png','.jpg','.jpeg','.webp') and not f.name.startswith('_')]
                removed = (folder / "_已移除.txt").exists()
                result["scenes"].append({
                    "folder": folder.name,
                    "images": images,
                    "removed": removed
                })

    return result
