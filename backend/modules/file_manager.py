import json, shutil, uuid
from pathlib import Path
from typing import Optional
from fastapi import UploadFile

PROJECTS_DIR = Path("../projects")

IMG_EXT = {".png", ".jpg", ".jpeg", ".webp"}

# 视角文件名关键字到 slot key 的映射
_VIEW_STEM_MAP = {
    "正面": "front", "front": "front",
    "侧面": "side",  "side":  "side",
    "背面": "back",  "back":  "back",
    "main": "main",  "主参考": "main",
}

def _stem_to_slot(stem: str) -> str:
    """
    将文件名 stem（如 char_001_顾念_正面、front、main）映射到统一的 slot key。
    兼容中文视角名和英文视角名，无法识别的返回原 stem。
    """
    s = stem.lower()
    for keyword, slot in _VIEW_STEM_MAP.items():
        if keyword in s:
            return slot
    return stem


def list_projects():
    if not PROJECTS_DIR.exists():
        return []
    projects = []
    for p in sorted(PROJECTS_DIR.iterdir()):
        if not p.is_dir():
            continue
        meta = None
        meta_file = p / "meta.json"
        if meta_file.exists():
            try:
                meta = json.loads(meta_file.read_text(encoding="utf-8"))
            except Exception:
                pass
        if not meta:
            data_file = p / "data.json"
            if data_file.exists():
                try:
                    data = json.loads(data_file.read_text(encoding="utf-8"))
                    meta = data.get("meta")
                except Exception:
                    pass
        if not meta:
            meta = {"id": p.name, "name": f"项目_{p.name[:6]}", "created_at": ""}
            try:
                meta_file.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
            except Exception:
                pass
        projects.append(meta)
    return projects


def create_project(name: str):
    pid = str(uuid.uuid4())[:8]
    project_dir = PROJECTS_DIR / pid
    project_dir.mkdir(parents=True, exist_ok=True)
    (project_dir / "characters").mkdir(exist_ok=True)
    (project_dir / "scenes").mkdir(exist_ok=True)
    (project_dir / "storyboard").mkdir(exist_ok=True)

    meta = {"id": pid, "name": name, "created_at": __import__("datetime").datetime.now().isoformat()}
    (project_dir / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    (project_dir / "data.json").write_text(json.dumps({"meta": meta}, ensure_ascii=False, indent=2), encoding="utf-8")
    return meta


def get_project_data(project_id: str):
    data_file = PROJECTS_DIR / project_id / "data.json"
    if not data_file.exists():
        return None
    return json.loads(data_file.read_text(encoding="utf-8"))


def save_project_data(project_id: str, data: dict):
    data_file = PROJECTS_DIR / project_id / "data.json"
    data_file.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


async def save_image(project_id: str, category: str, item_id: str, view: Optional[str], file: UploadFile) -> str:
    """
    统一存储路径：../projects/{id}/{category}/{item_id}/{slot}.ext
    view 传 None 时存为 main。
    """
    target_dir = PROJECTS_DIR / project_id / category / item_id
    target_dir.mkdir(parents=True, exist_ok=True)

    ext = Path(file.filename or "img.png").suffix.lower() or ".png"
    slot = view or "main"
    filename = f"{slot}{ext}"
    target_path = target_dir / filename

    content = await file.read()
    target_path.write_bytes(content)

    return f"{project_id}/{category}/{item_id}/{filename}"


def list_project_images(project_id: str) -> dict:
    """
    扫描项目所有图片，统一返回结构：
    {
      "characters": { item_id: { slot: "/images/..." } },
      "scenes":     { item_id: { slot: "/images/..." } },
    }

    修复问题10：统一新旧路径，将所有文件名 stem 通过 _stem_to_slot 映射到
    标准 slot（front/side/back/main），确保锁定逻辑能正确找到图片。

    扫描优先级（同一 item_id 同一 slot 以先找到的为准，避免重复）：
      1. 旧路径 characters/{item_id}/        （手动上传 & AI 生图均在此）
      2. 新路径 images/角色/{folder_name}/   （folder_manager 创建的结构）
      3. 旧路径 scenes/{item_id}/
      4. 新路径 images/场景/{folder_name}/
    """
    project_dir = PROJECTS_DIR / project_id
    result: dict = {"characters": {}, "scenes": {}}

    # ── 辅助：扫描单个目录，写入 result[category][item_id][slot] ──
    def _scan_dir(img_dir: Path, category: str, item_id: str):
        if not img_dir.exists():
            return
        cat = result[category]
        slots = cat.setdefault(item_id, {})
        for img in sorted(img_dir.iterdir()):
            if img.is_file() and img.suffix.lower() in IMG_EXT and not img.name.startswith("_"):
                slot = _stem_to_slot(img.stem)
                if slot not in slots:          # 先找到的优先，避免覆盖
                    slots[slot] = f"/images/{project_id}/{img.relative_to(PROJECTS_DIR / project_id).as_posix()}"

    # ── 1. 旧路径：characters/{item_id}/ ──
    old_chars_dir = project_dir / "characters"
    if old_chars_dir.exists():
        for item_dir in sorted(old_chars_dir.iterdir()):
            if item_dir.is_dir():
                _scan_dir(item_dir, "characters", item_dir.name)

    # ── 2. 新路径：images/角色/{folder}/ ──
    new_chars_dir = project_dir / "images" / "角色"
    if new_chars_dir.exists():
        for folder in sorted(new_chars_dir.iterdir()):
            if not folder.is_dir():
                continue
            folder_id = folder.name          # e.g. C1_顾念
            _scan_dir(folder, "characters", folder_id)
            # 状态子文件夹不影响主视角槽，跳过

    # ── 3. 旧路径：scenes/{item_id}/ ──
    old_scenes_dir = project_dir / "scenes"
    if old_scenes_dir.exists():
        for item_dir in sorted(old_scenes_dir.iterdir()):
            if item_dir.is_dir():
                _scan_dir(item_dir, "scenes", item_dir.name)

    # ── 4. 新路径：images/场景/{folder}/ ──
    new_scenes_dir = project_dir / "images" / "场景"
    if new_scenes_dir.exists():
        for folder in sorted(new_scenes_dir.iterdir()):
            if not folder.is_dir():
                continue
            _scan_dir(folder, "scenes", folder.name)

    return result


def delete_project(project_id: str) -> bool:
    project_dir = PROJECTS_DIR / project_id
    if not project_dir.exists():
        return False
    shutil.rmtree(project_dir)
    return True
