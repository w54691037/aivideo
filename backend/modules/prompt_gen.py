import json
from pydantic import BaseModel
from typing import Dict, Optional
from modules.ai_client import chat, clean_json, chat_structured
from modules.knowledge_bridge import get_prompt_knowledge_context
from modules.image_prompt_template import build_character_prompt, get_template, BUILTIN_TEMPLATES

# ── Pydantic 模型 ──

class CharacterViews(BaseModel):
    front: str
    side: str
    back: str

class CharacterPromptOutput(BaseModel):
    character_id: str
    cn_prompt: str
    en_prompt: str
    style_tags: str

class ScenePromptOutput(BaseModel):
    scene_id: str
    cn_prompt: str
    en_prompt: str
    negative_prompt: str
    composition_note: str

# ── 系统提示 ──

PROMPT_SYSTEM = """你是专业的AI绘图提示词工程师，擅长为文生图模型生成高质量提示词。
输出必须是合法JSON，不包含任何其他内容。
只输出造型描述部分：服装、发型、配饰、材质、颜色等外貌细节，不要重复画风标签。
英文提示词要求：直接翻译中文造型描述，结尾加：masterpiece, best quality, highly detailed, 8k

【风格锚定 - 硬性要求】
生成的 cn_prompt 开头必须以当前项目的风格锚定语开头，该锚定语由调用方提供，不得省略或改写。"""

# 造型描述生成模板（AI 只填 appearance_desc，画风/形式/补充由模板拼接）
CHARACTER_APPEARANCE_TEMPLATE = """为以下漫画角色生成造型描述（只写外貌细节，不写画风标签）：

角色名：{name}
外貌：{appearance}
性格：{personality}
角色定位：{role}
附加参考：{style}

请输出JSON格式：
{{
  "character_id": "{char_id}",
  "cn_prompt": "造型描述：[发型发色、五官特征、服装材质颜色、配饰细节，写具体不写形容词]",
  "en_prompt": "English translation of cn_prompt, append: masterpiece, best quality, highly detailed, 8k",
  "style_tags": "风格标签（中文，逗号分隔）"
}}"""

SCENE_APPEARANCE_TEMPLATE = """为以下漫画场景生成环境描述（只写场景细节，不写画风标签）：

场景名：{name}
描述：{description}
氛围：{mood}
类型：{type}
附加参考：{style}

请输出JSON格式：
{{
  "scene_id": "{scene_id}",
  "cn_prompt": "场景描述：[环境元素、光线来源、色调、空间层次，写具体可见的内容]",
  "en_prompt": "English translation of cn_prompt, append: masterpiece, best quality, highly detailed, 8k",
  "negative_prompt": "ugly, deformed, blurry, low quality, watermark",
  "composition_note": "构图建议（中文）"
}}"""

# 兼容旧调用的别名
CHARACTER_PROMPT_TEMPLATE = CHARACTER_APPEARANCE_TEMPLATE
SCENE_PROMPT_TEMPLATE = SCENE_APPEARANCE_TEMPLATE


def _apply_image_template(cn_prompt: str, tpl_name: str | None) -> str:
    """用模板三块包裹 AI 生成的造型描述，得到完整提示词。"""
    if not tpl_name:
        return cn_prompt
    tpl = get_template(tpl_name) or BUILTIN_TEMPLATES.get(tpl_name)
    if not tpl:
        return cn_prompt
    return build_character_prompt(cn_prompt, tpl)


async def generate_image_prompts(
    assets: dict,
    api_key: str,
    image_style: str = "",
    provider: str = None,
    model_name: str = None,
    base_url: str = None,
    project_id: str | None = None,
    image_prompt_template: str | None = None,
    style_anchor: str = "",
) -> dict:
    import logging
    logger = logging.getLogger(__name__)

    char_prompts = []
    for char in assets.get("characters", []):
        kb_context = ""
        if project_id:
            kb_context = await get_prompt_knowledge_context(
                project_id,
                query=" ".join(
                    part for part in [
                        "角色提示词",
                        str(char.get("name") or ""),
                        str(char.get("appearance") or ""),
                        str(char.get("personality") or ""),
                        image_style or "",
                    ] if part
                ),
                workflow="image",
                knowledge_type="image",
            )
        style_block = image_style or "none"
        if style_anchor:
            style_block = f"【风格锚定】{style_anchor}\n{style_block}"
        if kb_context:
            style_block = f"{style_block}\n知识库参考：\n{kb_context}"
        prompt_text = CHARACTER_PROMPT_TEMPLATE.format(
            name=char["name"], appearance=char["appearance"],
            personality=char["personality"], role=char["role"],
            char_id=char["id"], style=style_block
        )
        try:
            structured = await chat_structured(
                api_key, PROMPT_SYSTEM, prompt_text,
                response_model=CharacterPromptOutput,
                max_tokens=1500, provider=provider, model_name=model_name, base_url=base_url,
            )
            result = structured.model_dump()
            result["cn_prompt"] = _apply_image_template(result["cn_prompt"], image_prompt_template)
            char_prompts.append(result)
        except Exception as e:
            logger.warning(f"角色 {char['id']} 结构化提示词生成失败，回退到普通解析: {e}")
            text = await chat(api_key, PROMPT_SYSTEM, prompt_text, max_tokens=1500, provider=provider, model_name=model_name, base_url=base_url)
            result = json.loads(clean_json(text))
            result["cn_prompt"] = _apply_image_template(result.get("cn_prompt", ""), image_prompt_template)
            char_prompts.append(result)

    scene_prompts = []
    for scene in assets.get("scenes", []):
        kb_context = ""
        if project_id:
            kb_context = await get_prompt_knowledge_context(
                project_id,
                query=" ".join(
                    part for part in [
                        "场景提示词",
                        str(scene.get("name") or ""),
                        str(scene.get("description") or ""),
                        str(scene.get("mood") or ""),
                        image_style or "",
                    ] if part
                ),
                workflow="image",
                knowledge_type="image",
            )
        style_block = image_style or "none"
        if style_anchor:
            style_block = f"【风格锚定】{style_anchor}\n{style_block}"
        if kb_context:
            style_block = f"{style_block}\n知识库参考：\n{kb_context}"
        prompt_text = SCENE_PROMPT_TEMPLATE.format(
            name=scene["name"], description=scene["description"],
            mood=scene["mood"], type=scene["type"],
            scene_id=scene["id"], style=style_block
        )
        try:
            structured = await chat_structured(
                api_key, PROMPT_SYSTEM, prompt_text,
                response_model=ScenePromptOutput,
                max_tokens=1000, provider=provider, model_name=model_name, base_url=base_url,
            )
            result = structured.model_dump()
            result["cn_prompt"] = _apply_image_template(result["cn_prompt"], image_prompt_template)
            scene_prompts.append(result)
        except Exception as e:
            logger.warning(f"场景 {scene['id']} 结构化提示词生成失败，回退到普通解析: {e}")
            text = await chat(api_key, PROMPT_SYSTEM, prompt_text, max_tokens=1000, provider=provider, model_name=model_name, base_url=base_url)
            result = json.loads(clean_json(text))
            result["cn_prompt"] = _apply_image_template(result.get("cn_prompt", ""), image_prompt_template)
            scene_prompts.append(result)

    return {"characters": char_prompts, "scenes": scene_prompts}


async def generate_entity_prompt(
    entity: dict,
    entity_type: str,  # "character" | "scene"
    api_key: str,
    image_style: str = "",
    chapter_context: str = "",
    provider: str = None,
    model_name: str = None,
    base_url: str = None,
    project_id: str | None = None,
    image_prompt_template: str | None = None,
    style_anchor: str = "",
) -> dict:
    """为单个角色或场景生成 cn_prompt + en_prompt，支持传入关联章节内容提升精准度。"""
    import logging
    logger = logging.getLogger(__name__)

    kb_context = ""
    if project_id:
        kb_context = await get_prompt_knowledge_context(
            project_id,
            query=" ".join(part for part in [
                "角色提示词" if entity_type == "character" else "场景提示词",
                str(entity.get("name") or ""),
                str(entity.get("appearance") or entity.get("description") or ""),
                image_style or "",
            ] if part),
            workflow="image",
            knowledge_type="image",
        )

    style_block = image_style or "none"
    if style_anchor:
        style_block = f"【风格锚定】{style_anchor}\n{style_block}"
    if kb_context:
        style_block = f"{style_block}\n知识库参考：\n{kb_context}"
    chapter_block = f"\n关联章节内容（用于提升精准度）：\n{chapter_context[:3000]}" if chapter_context else ""

    if entity_type == "character":
        prompt_text = CHARACTER_PROMPT_TEMPLATE.format(
            name=entity.get("name", ""),
            appearance=entity.get("appearance", ""),
            personality=entity.get("personality", ""),
            role=entity.get("role", ""),
            char_id=entity.get("id", ""),
            style=style_block + chapter_block,
        )
        try:
            structured = await chat_structured(
                api_key, PROMPT_SYSTEM, prompt_text,
                response_model=CharacterPromptOutput,
                max_tokens=1500, provider=provider, model_name=model_name, base_url=base_url,
            )
            result = structured.model_dump()
            result["cn_prompt"] = _apply_image_template(result["cn_prompt"], image_prompt_template)
            return result
        except Exception as e:
            logger.warning(f"角色 {entity.get('id')} 结构化提示词生成失败，回退: {e}")
            text = await chat(api_key, PROMPT_SYSTEM, prompt_text, max_tokens=1500, provider=provider, model_name=model_name, base_url=base_url)
            result = json.loads(clean_json(text))
            result["cn_prompt"] = _apply_image_template(result.get("cn_prompt", ""), image_prompt_template)
            return result
    else:
        prompt_text = SCENE_PROMPT_TEMPLATE.format(
            name=entity.get("name", ""),
            description=entity.get("description", ""),
            mood=entity.get("mood", ""),
            type=entity.get("type", ""),
            scene_id=entity.get("id", ""),
            style=style_block + chapter_block,
        )
        try:
            structured = await chat_structured(
                api_key, PROMPT_SYSTEM, prompt_text,
                response_model=ScenePromptOutput,
                max_tokens=1000, provider=provider, model_name=model_name, base_url=base_url,
            )
            result = structured.model_dump()
            result["cn_prompt"] = _apply_image_template(result["cn_prompt"], image_prompt_template)
            return result
        except Exception as e:
            logger.warning(f"场景 {entity.get('id')} 结构化提示词生成失败，回退: {e}")
            text = await chat(api_key, PROMPT_SYSTEM, prompt_text, max_tokens=1000, provider=provider, model_name=model_name, base_url=base_url)
            result = json.loads(clean_json(text))
            result["cn_prompt"] = _apply_image_template(result.get("cn_prompt", ""), image_prompt_template)
            return result


async def regenerate_single_prompt(
    assets: dict,
    asset_type: str,
    asset_id: str,
    view: str,
    api_key: str,
    image_style: str = "",
    provider: str = None,
    model_name: str = None,
    base_url: str = None,
    project_id: str | None = None,
) -> str:
    if asset_type == "character":
        char = next((c for c in assets["characters"] if c["id"] == asset_id), None)
        if not char: return ""
        kb_context = ""
        if project_id:
            kb_context = await get_prompt_knowledge_context(
                project_id,
                query=" ".join(
                    part for part in [
                        "角色重写提示词",
                        str(char.get("name") or ""),
                        str(char.get("appearance") or ""),
                        str(char.get("personality") or ""),
                        image_style or "",
                    ] if part
                ),
                workflow="image",
                knowledge_type="image",
            )
        prompt_text = f"""为以下角色重新生成文生图提示词（中文，四视图）：
角色：{char['name']}
外貌：{char['appearance']}
风格规则：{image_style or '无'}
知识库参考：{kb_context or '无'}
只输出中文提示词文本，不要JSON。结构：造型描述+画面要求+整体氛围+风格标签。"""
    else:
        scene = next((s for s in assets["scenes"] if s["id"] == asset_id), None)
        if not scene: return ""
        kb_context = ""
        if project_id:
            kb_context = await get_prompt_knowledge_context(
                project_id,
                query=" ".join(
                    part for part in [
                        "场景重写提示词",
                        str(scene.get("name") or ""),
                        str(scene.get("description") or ""),
                        str(scene.get("mood") or ""),
                        image_style or "",
                    ] if part
                ),
                workflow="image",
                knowledge_type="image",
            )
        prompt_text = f"""为以下场景重新生成文生图提示词（中文）：
场景：{scene['name']}
描述：{scene['description']}
氛围：{scene['mood']}
风格规则：{image_style or '无'}
知识库参考：{kb_context or '无'}
只输出中文提示词文本，不要JSON。"""

    result = await chat(
        api_key,
        "你是专业AI绘图提示词工程师，只输出中文提示词文本，风格：外貌描述+风格标签。",
        prompt_text,
        max_tokens=500,
        provider=provider,
        model_name=model_name,
        base_url=base_url,
        bypass_cache=True,
    )
    return result


async def translate_image_prompt(
    cn_prompt: str,
    api_key: str,
    provider: str = None,
    model_name: str = None,
    base_url: str = None,
) -> str:
    """将中文图片提示词翻译为英文（用于 Google Imagen / Grok）。"""
    result = await chat(
        api_key,
        "You are a professional AI image prompt translator. Translate Chinese image prompts to English accurately, preserving all descriptive details and style tags. Append: masterpiece, best quality, highly detailed, 8k. Output only the translated prompt text.",
        f"Translate this Chinese image prompt to English:\n{cn_prompt}",
        max_tokens=600,
        provider=provider,
        model_name=model_name,
        base_url=base_url,
        bypass_cache=True,
    )
    return result.strip()
