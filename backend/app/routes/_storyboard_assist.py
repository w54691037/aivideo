"""Storyboard assistant, template, translation, and retry endpoints."""
import logging
from itertools import groupby

from fastapi import HTTPException
from app.context import app
from app.helpers.project_ops import _get_model_config, _get_output_aspect, _get_video_model
from modules.ai_client import chat
from modules.file_manager import get_assets, get_settings, get_story, get_storyboard, save_storyboard
from modules.knowledge_bridge import get_prompt_knowledge_context
from modules.storyboard import STORYBOARD_SYSTEM_V2, generate_single_frame
from modules.video_model_adapter import (
    VIDEO_MODEL_PROFILES, get_output_aspect_desc,
    get_v2_reference_hint, normalize_output_aspect,
)
from ._storyboard_helpers import (
    StoryboardPromptAssistantRequest, TemplateAssistantRequest,
    TranslateFramePromptRequest, RetryFrameRequest,
    LockedRefItem, _build_template_content, _find_frame_in_v2,
)

logger = logging.getLogger(__name__)


@app.post("/api/storyboard/prompt-assistant")
async def storyboard_prompt_assistant(req: StoryboardPromptAssistantRequest):
    storyboard = get_storyboard(req.project_id)
    if not storyboard:
        raise HTTPException(400, "请先生成分镜")
    frame, _ = _find_frame_in_v2(storyboard, req.frame_id)
    if not frame:
        raise HTTPException(404, "分镜帧不存在")

    mc = _get_model_config(req.project_id, req.api_key)
    settings = get_settings(req.project_id) or {}
    output_aspect = normalize_output_aspect((settings.get("storyboard_settings") or {}).get("output_aspect"))
    output_aspect_desc = get_output_aspect_desc(output_aspect)
    video_model = _get_video_model(req.project_id)
    video_model_label = VIDEO_MODEL_PROFILES[video_model]["label"]
    is_seedance = video_model != "wan2.2"

    # 构建参考图说明块
    refs_block = ""
    if is_seedance and req.locked_refs:
        char_refs = [r for r in req.locked_refs if r.category == "characters"]
        scene_refs = [r for r in req.locked_refs if r.category == "scenes"]
        lines = ["【本帧已锁定的参考图（Seedance @引用规则）】"]
        if char_refs:
            lines.append("角色参考图：")
            sorted_chars = sorted(char_refs, key=lambda x: x.entity_name)
            for entity_name, group in groupby(sorted_chars, key=lambda x: x.entity_name):
                group_list = list(group)
                if len(group_list) == 1:
                    r = group_list[0]
                    stem = r.filename.rsplit(".", 1)[0]
                    lines.append(f"  - {entity_name}：@{stem}（{r.label}）")
                else:
                    lines.append(f"  - {entity_name}（共{len(group_list)}张，代表不同造型/服装）：")
                    for idx, r in enumerate(group_list, 1):
                        stem = r.filename.rsplit(".", 1)[0]
                        lines.append(f"      第{idx}张：@{stem}（{r.label}）")
        if scene_refs:
            lines.append("场景参考图：")
            for r in scene_refs:
                stem = r.filename.rsplit(".", 1)[0]
                lines.append(f"  - {r.entity_name or '场景'}：@{stem}（{r.label}）")
        lines += [
            "",
            "写作规则（必须严格遵守）：",
            "1. 每次在提示词中提到某个角色时，必须在其名称后紧跟对应的 @引用名",
            "2. 同一角色在镜头中出现几次，就写几次 @引用名",
            "3. 若同一角色有多张图（不同服装），请根据剧情选择合适的造型使用，不要同时写多个同角色 @引用",
            "4. 场景 @引用名 只需在描述场景时写一次（通常在开头）",
            "5. @引用名 写在紧跟的名词/描述词后面，不要单独成行，不要写在段末",
            "6. 没有对应参考图的角色/场景，不加 @",
        ]
        refs_block = "\n".join(lines)
    elif not is_seedance:
        refs_block = "（Wan 2.2 模式：不使用 @ 引用，参考图由系统注入 img_url，提示词只写镜头叙事）"

    system = (
        "你是漫剧分镜提示词导演。"
        "输出必须只有一段可直接用于视频生成的中文提示词，不要解释，不要Markdown。"
        + (f"\n\n{refs_block}" if refs_block else "")
    )
    user = (
        f"镜头ID：{req.frame_id}\n"
        f"章节：{frame.get('chapter', '')}\n"
        f"场景说明：{frame.get('scene_description', '')}\n"
        f"镜头类型：{frame.get('shot_type', '')}\n"
        f"情绪：{frame.get('emotion', '')}\n"
        f"时长：{frame.get('duration', '')}\n"
        f"统一画幅：{output_aspect_desc}\n"
        f"目标视频模型：{video_model_label}\n"
        f"当前提示词：{req.current_prompt or '无'}\n"
        f"用户要求：{req.user_message or '请优化提示词可执行性'}\n\n"
        "硬性要求："
        "1) 必须写明人物动作、镜头运动、光影、声音；"
        "2) 至少一句台词（「」）、人声状态、环境音、特效音；"
        "3) 禁止背景音乐/配乐/BGM；"
        "4) 只输出最终提示词。"
    )
    knowledge_context = await get_prompt_knowledge_context(
        req.project_id,
        query=" ".join(
            part for part in [
                "视频提示词助手",
                str(frame.get("chapter") or ""),
                str(frame.get("scene_description") or ""),
                str(frame.get("shot_type") or ""),
                str(frame.get("emotion") or ""),
                req.current_prompt or "",
                req.user_message or "",
            ] if part
        ),
        workflow="video",
        knowledge_type="video",
    )
    if knowledge_context:
        user += f"\n\n知识库召回参考：\n{knowledge_context}"
    text = await chat(
        mc["api_key"], system, user,
        max_tokens=1400,
        provider=mc["provider"], model_name=mc["model_name"], base_url=mc["base_url"],
        bypass_cache=True,
    )
    suggested_prompt = str(text or "").strip().strip("`")
    return {"suggested_prompt": suggested_prompt}


@app.post("/api/storyboard/template-assistant")
async def storyboard_template_assistant(req: TemplateAssistantRequest):
    mc = _get_model_config(req.project_id, req.api_key)
    settings = get_settings(req.project_id) or {}
    sb = settings.get("storyboard_settings") if isinstance(settings.get("storyboard_settings"), dict) else {}
    style = settings.get("style") if isinstance(settings.get("style"), dict) else {}
    output_aspect = normalize_output_aspect(sb.get("output_aspect"))
    output_aspect_desc = get_output_aspect_desc(output_aspect)
    style_base = str(style.get("base") or "").strip()
    style_video = str(style.get("video") or "").strip()

    system = (
        "你是漫剧分镜提示词模板设计师。"
        "你的输出将直接保存为模板文件，必须可执行、可复用、结构清晰。"
        "只输出模板正文，不要解释，不要Markdown代码块。"
    )
    user = (
        f"模板名称：{req.template_name or '自定义模板'}\n"
        f"项目统一画幅：{output_aspect_desc}\n"
        f"项目风格基线：{style_base or '未设置'}\n"
        f"视频风格偏好：{style_video or '未设置'}\n"
        f"当前模板内容：{req.current_content or '无'}\n"
        f"用户目标：{req.user_message or '请生成一份可直接用于分镜提示词产出的模板规则'}\n\n"
        "输出要求：\n"
        "1) 明确提示词结构顺序（镜头语言、角色动作、场景、光影、声音、禁忌项）；\n"
        "2) 明确角色外貌引用规则（由参考图承担，文本不重复描述外貌）；\n"
        "3) 明确声音规则（必须台词、人声状态、环境音、特效音；禁止BGM）；\n"
        "4) 明确时长、画幅、镜头运动等硬约束写法；\n"
        '5) 给出 1 段"输出格式示例"。\n'
        "请只返回模板文本。"
    )
    knowledge_context = await get_prompt_knowledge_context(
        req.project_id,
        query=" ".join(
            part for part in [
                "分镜模板",
                req.template_name or "",
                req.current_content or "",
                req.user_message or "",
                style_base,
                style_video,
            ] if part
        ),
        workflow="video",
        knowledge_type="video",
    )
    if knowledge_context:
        user += f"\n\n知识库召回参考：\n{knowledge_context}"

    text = await chat(
        mc["api_key"], system, user,
        max_tokens=2200,
        provider=mc["provider"], model_name=mc["model_name"], base_url=mc["base_url"],
        bypass_cache=True,
    )
    suggested_template = str(text or "").strip().strip("`")
    return {"suggested_template": suggested_template}


# ── 翻译帧提示词为英文 ──

TRANSLATE_SYSTEM = """You are a professional video prompt translator specializing in AI video generation models (Runway, Kling, Sora, Wan, Seedance, etc.).

Your task: translate Chinese video generation prompts into English.

Rules:
- Faithful translation only — do NOT redesign, restructure, or add new content
- Preserve every detail: camera movement, composition, lighting, character actions, sound design, dialogue
- Convert Chinese cinematic/directorial terms to their standard English equivalents used in video prompts
  (e.g. 推镜头→push-in shot, 全景→wide shot, 侧光→side lighting, 景深→depth of field)
- Keep dialogue lines in their original meaning, wrapped in quotes
- Output only the translated prompt text, no explanations, no markdown"""


@app.post("/api/storyboard/translate-frame-prompt")
async def translate_frame_prompt(req: TranslateFramePromptRequest):
    storyboard = get_storyboard(req.project_id)
    if not storyboard:
        raise HTTPException(400, "请先生成分镜")
    frame, _ = _find_frame_in_v2(storyboard, req.frame_id)
    if not frame:
        raise HTTPException(404, "分镜帧不存在")

    vp = frame.get("video_prompt") or ""
    if isinstance(vp, dict):
        cn_prompt = str(vp.get("full_prompt") or "").strip()
    else:
        cn_prompt = str(vp).strip()
    if not cn_prompt:
        raise HTTPException(400, "该帧暂无中文提示词")

    mc = _get_model_config(req.project_id, req.api_key)
    en_prompt = await chat(
        mc["api_key"], TRANSLATE_SYSTEM, cn_prompt,
        max_tokens=2000,
        provider=mc["provider"], model_name=mc["model_name"], base_url=mc["base_url"],
        bypass_cache=True,
    )
    en_prompt = str(en_prompt or "").strip()
    frame["en_prompt"] = en_prompt
    save_storyboard(req.project_id, storyboard)

    return {"en_prompt": en_prompt}


# ── 重试单个失败帧 ──

@app.post("/api/storyboard/retry-frame")
async def retry_frame(req: RetryFrameRequest):
    storyboard = get_storyboard(req.project_id)
    if not storyboard or storyboard.get("format_version") != 2:
        raise HTTPException(400, "请先生成 v2 格式分镜")

    ch_bucket = next(
        (ch for ch in (storyboard.get("chapters") or [])
         if ch.get("chapter_index") == req.chapter_index),
        None,
    )
    if not ch_bucket:
        raise HTTPException(404, f"章节 {req.chapter_index} 不存在")

    frames = ch_bucket.get("frames") or []
    if req.frame_index < 1 or req.frame_index > len(frames):
        raise HTTPException(404, f"帧索引 {req.frame_index} 超出范围（共 {len(frames)} 帧）")

    target_frame = frames[req.frame_index - 1]
    retry_params = target_frame.get("_retry_params") or {}

    mc = _get_model_config(req.project_id, req.api_key)
    settings = get_settings(req.project_id)
    sb_settings = settings.get("storyboard_settings") or {}
    template_content = _build_template_content(settings)

    assets = get_assets(req.project_id) or {}
    story = get_story(req.project_id) or {}
    video_model = _get_video_model(req.project_id)
    output_aspect = normalize_output_aspect(sb_settings.get("output_aspect"))

    story_chapter = next(
        (c for c in (story.get("chapters") or []) if int(c.get("index", 0)) == req.chapter_index),
        {"index": req.chapter_index, "title": ch_bucket.get("chapter_title", ""), "content": ""},
    )

    new_frame = await generate_single_frame(
        chapter=story_chapter,
        frame_index=retry_params.get("frame_index", req.frame_index),
        frame_total=retry_params.get("frame_total", len(frames)),
        seq=target_frame.get("sequence", req.frame_index),
        prev_frames=frames[: req.frame_index - 1],
        assets=assets,
        api_key=mc["api_key"],
        template_content=template_content,
        output_aspect_desc=get_output_aspect_desc(output_aspect),
        video_model_label=VIDEO_MODEL_PROFILES[video_model]["label"],
        model_reference_hint=get_v2_reference_hint(video_model),
        visual_style=str((settings.get("style") or {}).get("base") or ""),
        provider=mc["provider"],
        model_name=mc["model_name"],
        base_url=mc["base_url"],
        bypass_cache=True,
        project_id=req.project_id,
    )

    if new_frame.get("_error"):
        raise HTTPException(500, f"重试失败: {new_frame.get('_error')}")

    frames[req.frame_index - 1] = new_frame
    ch_bucket["frames"] = frames
    save_storyboard(req.project_id, storyboard)
    return {"frame": new_frame}
