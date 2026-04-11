"""
本地文件夹管理模块
素材提取完成后自动创建标准化文件夹结构
"""
import os
from pathlib import Path

PROJECTS_DIR = Path("../projects")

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
