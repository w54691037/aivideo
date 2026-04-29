"""
文生图提示词模板管理
每套模板由三块组成：
  - style_quality : 画风质感（全局锚点词，决定写实/动漫方向）
  - image_form    : 图片形式（视图排版、景别等）
  - extra_notes   : 补充要求（背景、姿势、氛围，可引用造型关键词）
AI 只生成 appearance_desc（造型描述），其余由代码拼接。
"""

import json
from pathlib import Path

TEMPLATES_DIR = Path(__file__).parent.parent / "image_prompt_templates"
TEMPLATES_DIR.mkdir(exist_ok=True)

BUILTIN_TEMPLATES = {
    "3D次世代写实": {
        "name": "3D次世代写实",
        "style_quality": "3D次世代渲染，超写实皮肤（毛孔、细微纹理、光影真实感），电影级光影，柔和自然光，CG质感",
        "image_form": "角色设定图，四视图排版，正面、侧面、背面全身立绘+头部特写",
        "extra_notes": "纯净纯白色背景，突出人物造型细节；正面站姿端庄；侧面展现身形曲线与服饰垂坠感；背面展示完整发型与服饰线条；头部特写清晰呈现面部妆容与发饰细节。整体氛围高级感，适合作为角色造型参考素材。",
    },
    "2D日系动漫": {
        "name": "2D日系动漫",
        "style_quality": "2D日系动漫风格，赛璐璐上色，干净轮廓线，高饱和配色，anime style",
        "image_form": "角色设定图，四视图排版，正面、侧面、背面全身立绘+头部特写",
        "extra_notes": "纯白色背景，突出角色设计；正面站姿自然；侧面展现轮廓与服装层次；背面展示发型与背部细节；头部特写呈现五官与表情设计。整体风格统一，适合作为动漫角色设定参考。",
    },
    "半写实游戏立绘": {
        "name": "半写实游戏立绘",
        "style_quality": "半写实风格，原神/游戏立绘质感，动漫脸型配写实光影体积感，精细手绘质感",
        "image_form": "角色立绘，正面全身+头部特写双视图",
        "extra_notes": "渐变色背景（与角色配色呼应），正面站姿，光源从左上方打来，突出服装材质层次与发丝细节。整体氛围精致华丽，适合游戏角色展示。",
    },
    "水墨古风": {
        "name": "水墨古风",
        "style_quality": "中国水墨画风格，淡彩晕染，写意笔触，留白构图，国风意境",
        "image_form": "角色设定图，正面全身立绘+头部特写",
        "extra_notes": "宣纸质感背景，淡墨留白；正面站姿飘逸；头部特写呈现妆容与发饰细节。整体氛围空灵古雅，兼具古风仙侠意境。",
    },
}


def _template_path(name: str) -> Path:
    safe = name.replace("/", "_").replace("\\", "_")
    return TEMPLATES_DIR / f"{safe}.json"


def list_templates() -> list[dict]:
    """返回所有模板（内置 + 用户自定义），用户自定义覆盖同名内置。"""
    result = dict(BUILTIN_TEMPLATES)
    for p in sorted(TEMPLATES_DIR.glob("*.json")):
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
            if isinstance(data, dict) and data.get("name"):
                result[data["name"]] = data
        except Exception:
            pass
    return list(result.values())


def get_template(name: str) -> dict | None:
    path = _template_path(name)
    if path.exists():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            pass
    return BUILTIN_TEMPLATES.get(name)


def save_template(data: dict) -> dict:
    name = (data.get("name") or "").strip()
    if not name:
        raise ValueError("模板名称不能为空")
    path = _template_path(name)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    return data


def delete_template(name: str) -> bool:
    if name in BUILTIN_TEMPLATES:
        raise ValueError("内置模板不可删除")
    path = _template_path(name)
    if path.exists():
        path.unlink()
        return True
    return False


def build_character_prompt(appearance_desc: str, template: dict) -> str:
    """将造型描述与模板三块拼接成完整提示词。"""
    parts = []
    if template.get("style_quality"):
        parts.append(template["style_quality"])
    if template.get("image_form"):
        parts.append(template["image_form"])
    if appearance_desc:
        parts.append(f"造型：{appearance_desc}")
    if template.get("extra_notes"):
        parts.append(template["extra_notes"])
    return "。".join(parts)
