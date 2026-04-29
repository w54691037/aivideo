"""素材提取路由：extract / regenerate-prompt / prompt-assistant"""

import json
from typing import Optional

from fastapi import HTTPException
from pydantic import BaseModel

from app.context import app
from app.core.pipeline_events import publish_pipeline_event
from app.helpers.project_ops import _get_model_config, _publish_asset_library_stage
from app.helpers.settings_ops import _now_iso
from modules.ai_client import chat
from modules.extractor import extract_assets, extract_increment_assets
from modules.file_manager import get_assets, get_settings, get_story, save_assets
from modules.folder_manager import sync_asset_folders
from modules.knowledge_bridge import get_prompt_knowledge_context
from modules.prompt_gen import generate_entity_prompt, generate_image_prompts, regenerate_single_prompt, translate_image_prompt
from modules.resource_library_manager import async_sync_resource_library as sync_resource_library
from modules.style_manager import DEFAULT_STYLE, get_image_style
from modules.task_queue import task_queue


class ExtractRequest(BaseModel):
    project_id: str
    api_key: str
    mode: str = "all"  # all | chapter-range
    chapter_from: Optional[int] = None
    chapter_to: Optional[int] = None


@app.post("/api/assets/extract")
async def assets_extract(req: ExtractRequest):
    story = get_story(req.project_id)
    if not story:
        raise HTTPException(400, "请先生成剧本")

    settings = get_settings(req.project_id)
    style = settings.get("style", dict(DEFAULT_STYLE))
    image_style = get_image_style(style)
    mc = _get_model_config(req.project_id, req.api_key)
    previous_assets = get_assets(req.project_id) or {}

    mode = (req.mode or "all").strip().lower()
    if mode not in {"all", "chapter-range"}:
        raise HTTPException(400, "mode 仅支持 all / chapter-range")

    # 章节范围校验（提前做，避免任务提交后才报错）
    selected_chapters = None
    start = end = None
    if mode == "chapter-range":
        chapters = sorted((story or {}).get("chapters", []), key=lambda c: int(c.get("index", 0) or 0))
        if not chapters:
            raise HTTPException(400, "当前剧本没有可提取章节")
        chapter_indices = [int(ch.get("index", 0) or 0) for ch in chapters if int(ch.get("index", 0) or 0) > 0]
        min_idx = min(chapter_indices) if chapter_indices else 1
        max_idx = max(chapter_indices) if chapter_indices else 1
        start = int(req.chapter_from or min_idx)
        end = int(req.chapter_to or start)
        if start > end:
            start, end = end, start
        if start < min_idx or end > max_idx:
            raise HTTPException(400, f"章节范围超出有效区间：{min_idx}-{max_idx}")
        selected_chapters = [ch for ch in chapters if start <= int(ch.get("index", 0) or 0) <= end]
        if not selected_chapters:
            raise HTTPException(400, "未命中任何章节，请检查章节范围")

    async def _task_fn(task):
        await publish_pipeline_event(req.project_id, "assets", "running", "正在提取素材...")
        task.update(progress=0, message="正在提取角色和场景...")

        if mode == "chapter-range":
            assets = json.loads(json.dumps(previous_assets)) if previous_assets else {}
            assets.setdefault("characters", [])
            assets.setdefault("scenes", [])
            assets.setdefault("prompts", {"characters": [], "scenes": []})
            assets["prompts"].setdefault("characters", [])
            assets["prompts"].setdefault("scenes", [])

            increment = await extract_increment_assets(
                selected_chapters, assets, mc["api_key"],
                provider=mc["provider"], model_name=mc["model_name"], base_url=mc["base_url"],
            )
            new_chars = [x for x in (increment.get("characters") or []) if isinstance(x, dict)]
            new_scenes = [x for x in (increment.get("scenes") or []) if isinstance(x, dict)]

            existing_char_ids = {str(c.get("id", "")).strip() for c in assets.get("characters", []) if isinstance(c, dict)}
            existing_scene_ids = {str(s.get("id", "")).strip() for s in assets.get("scenes", []) if isinstance(s, dict)}

            chars_added = []
            for char in new_chars:
                cid = str(char.get("id", "")).strip()
                if not cid or cid in existing_char_ids:
                    continue
                assets["characters"].append(char)
                existing_char_ids.add(cid)
                chars_added.append(char)

            scenes_added = []
            for scene in new_scenes:
                sid = str(scene.get("id", "")).strip()
                if not sid or sid in existing_scene_ids:
                    continue
                assets["scenes"].append(scene)
                existing_scene_ids.add(sid)
                scenes_added.append(scene)

            if chars_added or scenes_added:
                task.update(progress=1, message="正在整理素材结构...")

            extracted_idx = set()
            for idx in (assets.get("extracted_chapter_indices") or []):
                try:
                    extracted_idx.add(int(idx))
                except Exception:
                    continue
            for ch in selected_chapters:
                try:
                    extracted_idx.add(int(ch.get("index", 0) or 0))
                except Exception:
                    continue
            assets["extracted_chapter_indices"] = sorted(x for x in extracted_idx if x > 0)
            assets["extracted_chapter_count"] = len(assets["extracted_chapter_indices"])
            assets["last_extract_mode"] = "chapter-range"
            assets["last_extract_range"] = {"from": start, "to": end}
            assets["last_extract_added"] = {"characters": len(chars_added), "scenes": len(scenes_added)}
            assets["last_extract_at"] = _now_iso()
        else:
            assets = await extract_assets(
                story["full_text"], mc["api_key"],
                provider=mc["provider"], model_name=mc["model_name"], base_url=mc["base_url"],
            )
            assets.setdefault("prompts", {"characters": [], "scenes": []})
            assets["extracted_chapter_count"] = len(story.get("chapters", []))
            assets["extracted_chapter_indices"] = [ch["index"] for ch in story.get("chapters", [])]
            assets["last_extract_mode"] = "all"
            assets["last_extract_range"] = None
            assets["last_extract_added"] = {
                "characters": len(assets.get("characters", []) or []),
                "scenes": len(assets.get("scenes", []) or []),
            }
            assets["last_extract_at"] = _now_iso()
            task.update(progress=1, message="素材结构提取完成，可前往目标创作页生成提示词")

        save_assets(req.project_id, assets)
        sync_asset_folders(req.project_id, assets, previous_assets)
        await sync_resource_library(req.project_id, assets=assets)
        await publish_pipeline_event(req.project_id, "assets", "completed", "素材提取完成")
        await _publish_asset_library_stage(req.project_id, assets)
        task.update(progress=2, message="素材提取完成")
        return assets

    task = task_queue.submit(
        name="素材提取",
        coro_fn=_task_fn,
        total=2,
        project_id=req.project_id,
    )
    return {"task_id": task.task_id}


class RegeneratePromptRequest(BaseModel):
    project_id: str
    asset_type: str
    asset_id: str
    view: Optional[str] = None
    api_key: str


@app.post("/api/assets/regenerate-prompt")
async def regen_prompt(req: RegeneratePromptRequest):
    assets = get_assets(req.project_id)
    if not assets:
        raise HTTPException(400, "请先提取素材")
    settings = get_settings(req.project_id)
    style = settings.get("style", dict(DEFAULT_STYLE))
    image_style = get_image_style(style)
    mc = _get_model_config(req.project_id, req.api_key)
    new_prompt = await regenerate_single_prompt(
        assets, req.asset_type, req.asset_id, req.view,
        mc["api_key"], image_style,
        provider=mc["provider"], model_name=mc["model_name"], base_url=mc["base_url"],
        project_id=req.project_id,
    )
    if req.asset_type == "character":
        for char in assets["prompts"]["characters"]:
            if char["character_id"] == req.asset_id and req.view:
                char["views"][req.view] = new_prompt
    elif req.asset_type == "scene":
        for scene in assets["prompts"]["scenes"]:
            if scene["scene_id"] == req.asset_id:
                scene["prompt"] = new_prompt
    save_assets(req.project_id, assets)
    return {"prompt": new_prompt}


class PromptAssistantRequest(BaseModel):
    project_id: str
    api_key: str
    entity_id: str
    workflow_type: str = "text_driven"
    current_prompt: str = ""
    user_message: str = ""
    ref_count: int = 0


@app.post("/api/assets/prompt-assistant")
async def assets_prompt_assistant(req: PromptAssistantRequest):
    assets = get_assets(req.project_id) or {}
    entity_id = (req.entity_id or "").strip()
    entity = next((x for x in (assets.get("characters") or []) if str(x.get("id") or "") == entity_id), None)
    category = "角色"
    if not entity:
        entity = next((x for x in (assets.get("scenes") or []) if str(x.get("id") or "") == entity_id), None)
        category = "场景"
    if not entity:
        raise HTTPException(404, "未找到目标实体")

    settings = get_settings(req.project_id) or {}
    style = settings.get("style", {}) if isinstance(settings.get("style"), dict) else {}
    style_base = str(style.get("base") or "").strip()
    style_image = str(style.get("image") or "").strip()
    mc = _get_model_config(req.project_id, req.api_key)

    entity_name = str(entity.get("name") or entity_id)
    entity_desc = str(entity.get("appearance") or entity.get("description") or "")
    workflow_type = str(req.workflow_type or "text_driven").strip().lower()
    ref_count = max(0, int(req.ref_count or 0))

    system = (
        "你是资深文生图提示词导演。"
        "你的输出必须只有一段可直接用于生图的中文提示词，不要解释，不要编号，不要Markdown。"
    )
    user = (
        f"项目风格基线：{style_base or '无'}\n"
        f"项目图片风格规则：{style_image or '无'}\n"
        f"目标类别：{category}\n"
        f"目标名称：{entity_name}\n"
        f"目标描述：{entity_desc}\n"
        f"工作流：{workflow_type}\n"
        f"参考图数量：{ref_count}\n"
        f"当前提示词：{req.current_prompt or '无'}\n"
        f"用户需求：{req.user_message or '请优化提示词，提升可控性与一致性'}\n\n"
        "请输出最终提示词。要求："
        "1) 明确构图、镜头、动作/状态；"
        "2) 与目标描述一致，避免随意发挥；"
        "3) 不写多余解释。"
    )
    knowledge_context = await get_prompt_knowledge_context(
        req.project_id,
        query=" ".join(
            part for part in [
                "素材提示词助手",
                category,
                entity_name,
                entity_desc,
                req.current_prompt or "",
                req.user_message or "",
                style_base,
                style_image,
            ] if part
        ),
        workflow="image",
        knowledge_type="image",
    )
    if knowledge_context:
        user += f"\n\n知识库召回参考：\n{knowledge_context}"

    text = await chat(
        mc["api_key"],
        system,
        user,
        max_tokens=1200,
        provider=mc["provider"],
        model_name=mc["model_name"],
        base_url=mc["base_url"],
        bypass_cache=True,
    )
    suggested_prompt = str(text or "").strip().strip("`")
    if suggested_prompt.startswith("json"):
        suggested_prompt = suggested_prompt[4:].strip()
    return {"suggested_prompt": suggested_prompt}


class TranslateImagePromptRequest(BaseModel):
    project_id: str
    api_key: str
    cn_prompt: str


@app.post("/api/assets/translate-prompt")
async def translate_asset_prompt(req: TranslateImagePromptRequest):
    """将中文图片提示词翻译为英文（用于 Google Imagen / Grok）。"""
    if not req.cn_prompt.strip():
        raise HTTPException(400, "cn_prompt 不能为空")
    mc = _get_model_config(req.project_id, req.api_key)
    en_prompt = await translate_image_prompt(
        req.cn_prompt,
        mc["api_key"],
        provider=mc["provider"],
        model_name=mc["model_name"],
        base_url=mc["base_url"],
    )
    return {"en_prompt": en_prompt}


class RegeneratePromptV2Request(BaseModel):
    project_id: str
    api_key: str
    asset_type: str  # character | scene
    asset_id: str
    view: Optional[str] = None


@app.post("/api/assets/regenerate-prompt-v2")
async def regen_prompt_v2(req: RegeneratePromptV2Request):
    """重新生成提示词，返回 cn_prompt + en_prompt 双语版本。"""
    assets = get_assets(req.project_id)
    if not assets:
        raise HTTPException(400, "请先提取素材")
    settings = get_settings(req.project_id)
    style = settings.get("style", dict(DEFAULT_STYLE))
    image_style = get_image_style(style)
    mc = _get_model_config(req.project_id, req.api_key)
    cn_prompt = await regenerate_single_prompt(
        assets, req.asset_type, req.asset_id, req.view,
        mc["api_key"], image_style,
        provider=mc["provider"], model_name=mc["model_name"], base_url=mc["base_url"],
        project_id=req.project_id,
    )
    en_prompt = await translate_image_prompt(
        cn_prompt, mc["api_key"],
        provider=mc["provider"], model_name=mc["model_name"], base_url=mc["base_url"],
    )
    # 更新存储
    prompts = assets.setdefault("prompts", {"characters": [], "scenes": []})
    if req.asset_type == "character":
        for char in prompts.get("characters", []):
            if char.get("character_id") == req.asset_id:
                char["cn_prompt"] = cn_prompt
                char["en_prompt"] = en_prompt
    elif req.asset_type == "scene":
        for scene in prompts.get("scenes", []):
            if scene.get("scene_id") == req.asset_id:
                scene["cn_prompt"] = cn_prompt
                scene["en_prompt"] = en_prompt
    save_assets(req.project_id, assets)
    return {"cn_prompt": cn_prompt, "en_prompt": en_prompt}


class GenerateEntityPromptRequest(BaseModel):
    project_id: str
    api_key: str
    entity_id: str  # char_xxx 或 scene_xxx


@app.post("/api/assets/generate-prompt")
async def generate_entity_prompt_route(req: GenerateEntityPromptRequest):
    """为单个角色/场景按需生成提示词，读取关联章节内容提升精准度。"""
    assets = get_assets(req.project_id)
    if not assets:
        raise HTTPException(400, "请先提取素材")

    entity_id = (req.entity_id or "").strip()
    entity_type = "character" if entity_id.startswith("char_") else "scene"
    entity_list_key = "characters" if entity_type == "character" else "scenes"
    entity = next((x for x in (assets.get(entity_list_key) or []) if str(x.get("id") or "") == entity_id), None)
    if not entity:
        raise HTTPException(404, f"未找到实体：{entity_id}")

    settings = get_settings(req.project_id)
    style = settings.get("style", dict(DEFAULT_STYLE))
    image_style = get_image_style(style)
    mc = _get_model_config(req.project_id, req.api_key)
    style_anchor = str(settings.get("storyboard_settings", {}).get("style_anchor", "") or "").strip()

    # 读取关联章节内容
    chapter_context = ""
    chapter_indices = [int(i) for i in (entity.get("chapter_indices") or []) if str(i).isdigit()]
    if chapter_indices:
        story = get_story(req.project_id)
        chapters = (story or {}).get("chapters") or []
        selected = [ch for ch in chapters if int(ch.get("index", 0) or 0) in chapter_indices]
        for ch in selected:
            chapter_context += f"第{ch['index']}章《{ch.get('title', '')}》\n{ch.get('content', '')}\n\n"

    result = await generate_entity_prompt(
        entity=entity,
        entity_type=entity_type,
        api_key=mc["api_key"],
        image_style=image_style,
        chapter_context=chapter_context,
        provider=mc["provider"],
        model_name=mc["model_name"],
        base_url=mc["base_url"],
        project_id=req.project_id,
        image_prompt_template=settings.get("image_prompt_template") or None,
        style_anchor=style_anchor,
    )

    # 写回 assets.prompts
    prompts = assets.setdefault("prompts", {"characters": [], "scenes": []})
    prompts.setdefault("characters", [])
    prompts.setdefault("scenes", [])

    if entity_type == "character":
        result["character_id"] = entity_id
        existing = next((p for p in prompts["characters"] if p.get("character_id") == entity_id), None)
        if existing:
            existing.update(result)
        else:
            prompts["characters"].append(result)
    else:
        result["scene_id"] = entity_id
        existing = next((p for p in prompts["scenes"] if p.get("scene_id") == entity_id), None)
        if existing:
            existing.update(result)
        else:
            prompts["scenes"].append(result)

    save_assets(req.project_id, assets)
    return result
