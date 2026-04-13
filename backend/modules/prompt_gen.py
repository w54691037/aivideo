import json
from pydantic import BaseModel
from typing import Dict, Optional
from modules.ai_client import chat, clean_json, chat_structured

# ── Pydantic 模型 ──

class CharacterViews(BaseModel):
    front: str
    side: str
    back: str

class CharacterPromptOutput(BaseModel):
    character_id: str
    base_description: str
    views: CharacterViews
    style_tags: str

class ScenePromptOutput(BaseModel):
    scene_id: str
    prompt: str
    negative_prompt: str
    composition_note: str

# ── 系统提示 ──

PROMPT_SYSTEM = """你是专业的AI绘图提示词工程师，精通即梦(Dreamina)平台的提示词写法。
输出必须是合法JSON，不包含任何其他内容。
提示词要求：
- 使用英文
- 结构：主体描述 + 风格 + 细节 + 质量词
- 人物三视图要保持外貌一致性，注明 front view / side view / back view
- 场景图注重氛围、光影、构图
- 结尾加上质量词：masterpiece, best quality, highly detailed, 8k"""

CHARACTER_PROMPT_TEMPLATE = """为以下漫画角色生成即梦平台的文生图提示词（三视图）：

角色名：{name}
外貌：{appearance}
性格：{personality}
角色定位：{role}
附加风格规则：{style}

请输出JSON格式：
{{
  "character_id": "{char_id}",
  "base_description": "角色核心外貌英文描述",
  "views": {{
    "front": "正面视图完整提示词（英文，附加风格规则）",
    "side": "侧面视图完整提示词（英文，附加风格规则）",
    "back": "背面视图完整提示词（英文，附加风格规则）"
  }},
  "style_tags": "风格标签"
}}"""

SCENE_PROMPT_TEMPLATE = """为以下漫画场景生成即梦平台的文生图提示词：

场景名：{name}
描述：{description}
氛围：{mood}
类型：{type}
附加风格规则：{style}

请输出JSON格式：
{{
  "scene_id": "{scene_id}",
  "prompt": "场景完整提示词（英文，附加风格规则）",
  "negative_prompt": "负面提示词（英文）",
  "composition_note": "构图建议（中文）"
}}"""


async def generate_image_prompts(assets: dict, api_key: str, image_style: str = "", provider: str = None, model_name: str = None) -> dict:
    import logging
    logger = logging.getLogger(__name__)

    char_prompts = []
    for char in assets.get("characters", []):
        prompt_text = CHARACTER_PROMPT_TEMPLATE.format(
            name=char["name"], appearance=char["appearance"],
            personality=char["personality"], role=char["role"],
            char_id=char["id"], style=image_style or "none"
        )
        try:
            structured = await chat_structured(
                api_key, PROMPT_SYSTEM, prompt_text,
                response_model=CharacterPromptOutput,
                max_tokens=1500, provider=provider, model_name=model_name,
            )
            char_prompts.append(structured.model_dump())
        except Exception as e:
            logger.warning(f"角色 {char['id']} 结构化提示词生成失败，回退到普通解析: {e}")
            text = await chat(api_key, PROMPT_SYSTEM, prompt_text, max_tokens=1500, provider=provider, model_name=model_name)
            char_prompts.append(json.loads(clean_json(text)))

    scene_prompts = []
    for scene in assets.get("scenes", []):
        prompt_text = SCENE_PROMPT_TEMPLATE.format(
            name=scene["name"], description=scene["description"],
            mood=scene["mood"], type=scene["type"],
            scene_id=scene["id"], style=image_style or "none"
        )
        try:
            structured = await chat_structured(
                api_key, PROMPT_SYSTEM, prompt_text,
                response_model=ScenePromptOutput,
                max_tokens=1000, provider=provider, model_name=model_name,
            )
            scene_prompts.append(structured.model_dump())
        except Exception as e:
            logger.warning(f"场景 {scene['id']} 结构化提示词生成失败，回退到普通解析: {e}")
            text = await chat(api_key, PROMPT_SYSTEM, prompt_text, max_tokens=1000, provider=provider, model_name=model_name)
            scene_prompts.append(json.loads(clean_json(text)))

    return {"characters": char_prompts, "scenes": scene_prompts}


# 修复点：在参数列表中增加了 provider 和 model_name，否则下方调用会报错
async def regenerate_single_prompt(assets: dict, asset_type: str, asset_id: str, view: str, api_key: str, image_style: str = "", provider: str = None, model_name: str = None) -> str:
    style_suffix = f", {image_style}" if image_style else ""
    if asset_type == "character":
        char = next((c for c in assets["characters"] if c["id"] == asset_id), None)
        if not char: return ""
        view_cn = {"front": "正面", "side": "侧面", "back": "背面"}.get(view, "正面")
        prompt_text = f"""为以下角色重新生成{view_cn}视图文生图提示词（英文）：
角色：{char['name']}
外貌：{char['appearance']}
风格规则：{image_style or '无'}
只输出提示词文本，不要JSON。"""
    else:
        scene = next((s for s in assets["scenes"] if s["id"] == asset_id), None)
        if not scene: return ""
        prompt_text = f"""为以下场景重新生成文生图提示词（英文）：
场景：{scene['name']}
描述：{scene['description']}
氛围：{scene['mood']}
风格规则：{image_style or '无'}
只输出提示词文本，不要JSON。"""

    # 修复点：彻底删除了重复的关键字参数
    result = await chat(
        api_key,
        "你是专业AI绘图提示词工程师，只输出提示词文本。",
        prompt_text,
        max_tokens=500,
        provider=provider,
        model_name=model_name,
        bypass_cache=True,
    )
    return result + style_suffix if image_style and style_suffix not in result else result
