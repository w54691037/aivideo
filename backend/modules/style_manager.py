"""
风格管理模块
管理项目的三层风格规则：base（共用）、image（图片专属）、video（视频专属）
"""

DEFAULT_STYLE = {
    "base": "",    # 画风+色调+参考作品，图片和视频共用
    "image": "",   # 构图规范+角色一致性，仅图片使用
    "video": ""    # 运镜方式+节奏+时长，仅视频使用
}

def get_image_style(style: dict) -> str:
    """合并 base + image，用于图片提示词"""
    parts = []
    if style.get("base"):
        parts.append(style["base"])
    if style.get("image"):
        parts.append(style["image"])
    return ", ".join(parts) if parts else ""

def get_video_style(style: dict) -> str:
    """合并 base + video，用于视频提示词"""
    parts = []
    if style.get("base"):
        parts.append(style["base"])
    if style.get("video"):
        parts.append(style["video"])
    return ", ".join(parts) if parts else ""

def merge_style_into_prompt(prompt: str, style_str: str) -> str:
    """把风格规则附加到提示词末尾"""
    if not style_str:
        return prompt
    return f"{prompt}, {style_str}"
