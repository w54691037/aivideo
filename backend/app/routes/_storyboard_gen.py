"""Storyboard generation endpoints."""
import json
import logging

from fastapi import HTTPException
from app.context import app
from app.core.pipeline_events import publish_pipeline_event
from app.helpers.project_ops import _get_model_config, _get_output_aspect, _get_video_model
from modules.ai_client import chat, clean_json
from modules.file_manager import (
    get_assets, get_settings, get_story, get_storyboard,
    save_settings, save_storyboard,
)
from modules.knowledge_bridge import get_prompt_knowledge_context
from modules.storyboard import (
    FRAME_PROMPT_V2, PLAN_PROMPT_V2, PLAN_SYSTEM_V2,
    STORYBOARD_SYSTEM_V2, generate_single_frame,
    generate_storyboard_from_plan_v3,
    plan_storyboard as plan_storyboard_v2,
)
from modules.task_queue import task_queue
from modules.video_model_adapter import (
    VIDEO_MODEL_PROFILES, get_output_aspect_desc,
    get_v2_reference_hint, normalize_output_aspect,
)
from ._storyboard_helpers import (
    StoryboardGenerateDirectRequest, StoryboardRequest,
    RegenFrameV2Request, UpdateStoryboardFrameRequest,
    _build_template_content, _build_common_context,
    _ensure_frame_duration_meta, _merge_storyboard_frames,
    _find_frame_in_v2, _merge_storyboard_chapters,
    _is_saved_plan_usable,
)

logger = logging.getLogger(__name__)


# ── 一步直达：规划 + 生成合并 ──

@app.post("/api/storyboard/generate-direct")
async def storyboard_generate_direct(req: StoryboardGenerateDirectRequest):
    mc = _get_model_config(req.project_id, req.api_key)
    ctx = _build_common_context(req.project_id, req.output_aspect,
                                req.chapter_from, req.chapter_to, req.chapter_indices)

    if not ctx.get("story"):
        raise HTTPException(400, "请先生成剧本")
    if not ctx.get("chapters"):
        raise HTTPException(400, "指定章节范围内没有章节，请检查章节范围设置")

    total_chapters = len(ctx["chapters"])
    chapter_range_label = ""
    if req.chapter_from > 0 or req.chapter_to > 0:
        cf = req.chapter_from or 1
        ct = req.chapter_to or len(ctx["all_chapters"])
        chapter_range_label = f"第{cf}–{ct}章"

    await publish_pipeline_event(req.project_id, "storyboard", "running",
                                 f"分镜生成任务已提交{'（' + chapter_range_label + '）' if chapter_range_label else ''}")

    async def _task_fn(task):
        try:
            existing_sb = get_storyboard(req.project_id) or {}
            saved_plan = existing_sb.get("plan") or ((ctx.get("settings") or {}).get("storyboard_settings") or {}).get("plan")
            if not req.force_replan and _is_saved_plan_usable(saved_plan, ctx["chapters"]):
                plan = saved_plan
                task.update(progress=1, message="已复用现有分镜规划，正在生成章节...")
            else:
                task.update(progress=0, message="正在分析剧本结构，制定分镜规划...")
                plan = await plan_storyboard_v2(
                    story=ctx["story"],
                    assets=ctx["assets"],
                    api_key=mc["api_key"],
                    visual_style=ctx["visual_style"],
                    provider=mc["provider"], model_name=mc["model_name"], base_url=mc["base_url"],
                    bypass_cache=True,
                    project_id=req.project_id,
                    chapters_override=ctx["chapters"],
                )
                task.update(progress=1, message="分镜规划完成，正在生成章节...")

            frame_counter = [0]

            async def _on_chapter_status(chapter_index: int, status: str, message: str):
                task.update(message=message)
                sb = get_storyboard(req.project_id) or {}
                if sb.get("format_version") == 2:
                    for ch in sb.get("chapters") or []:
                        if ch.get("chapter_index") == chapter_index:
                            ch["status"] = status
                            break
                    save_storyboard(req.project_id, sb)

            async def _on_frame_done(chapter_index: int, frame: dict):
                frame_counter[0] += 1
                sb = get_storyboard(req.project_id) or {}
                if sb.get("format_version") == 2:
                    for ch in sb.get("chapters") or []:
                        if ch.get("chapter_index") == chapter_index:
                            frames = ch.setdefault("frames", [])
                            existing_ids = {f.get("id") for f in frames}
                            if frame.get("id") not in existing_ids:
                                frames.append(frame)
                            ch["frame_count"] = len(frames)
                            break
                    sb["total_frames"] = sum(len(ch.get("frames") or []) for ch in sb.get("chapters") or [])
                    save_storyboard(req.project_id, sb)
                task.update(message=f"已生成 {frame_counter[0]} 格分镜...")

            result = await generate_storyboard_from_plan_v3(
                plan=plan,
                story=ctx["story"],
                assets=ctx["assets"],
                api_key=mc["api_key"],
                template_content=ctx["template_content"],
                visual_style=ctx["visual_style"],
                output_aspect_desc=ctx["output_aspect_desc"],
                video_model_label=ctx["video_model_label"],
                model_reference_hint=ctx["model_reference_hint"],
                provider=mc["provider"],
                model_name=mc["model_name"],
                base_url=mc["base_url"],
                bypass_cache=True,
                on_chapter_status=_on_chapter_status,
                on_frame_done=_on_frame_done,
                project_id=req.project_id,
                chapters_override=ctx["chapters"],
            )

            if req.append_mode:
                existing = get_storyboard(req.project_id) or {}
                if existing.get("format_version") == 2:
                    storyboard = _merge_storyboard_chapters(existing, result, ctx["chapters"])
                else:
                    storyboard = _merge_storyboard_frames(existing, result, ctx["chapters"])
            else:
                storyboard = result

            storyboard.update({"video_model": ctx["video_model"], "output_aspect": ctx["output_aspect"]})
            save_storyboard(req.project_id, storyboard)

            settings = get_settings(req.project_id)
            settings.setdefault("storyboard_settings", {}).update({
                "output_aspect": ctx["output_aspect"],
                "plan": plan,
                "pending_generate_task_id": "",
            })
            save_settings(req.project_id, settings)

            task.update(progress=total_chapters + 1, message=f"完成，共生成 {storyboard.get('total_frames', 0)} 格分镜")
            await publish_pipeline_event(req.project_id, "storyboard", "completed", "分镜生成完成")
            return storyboard
        except Exception as e:
            settings = get_settings(req.project_id)
            settings.setdefault("storyboard_settings", {})["pending_generate_task_id"] = ""
            save_settings(req.project_id, settings)
            await publish_pipeline_event(req.project_id, "storyboard", "failed", f"分镜生成失败: {e}")
            raise

    task = task_queue.submit(
        name=f"分镜生成：{ctx['story'].get('title', '')}",
        coro_fn=_task_fn,
        total=total_chapters + 1,
        project_id=req.project_id,
    )

    settings = ctx["settings"]
    settings.setdefault("storyboard_settings", {})["pending_generate_task_id"] = task.task_id
    save_settings(req.project_id, settings)

    return {"task_id": task.task_id, "total_chapters": total_chapters}


# ── 保留原接口（向后兼容，内部走两阶段逻辑）──

@app.post("/api/storyboard/generate")
async def storyboard_generate(req: StoryboardRequest):
    mc = _get_model_config(req.project_id, req.api_key)
    ctx = _build_common_context(req.project_id, req.output_aspect)
    await publish_pipeline_event(req.project_id, "storyboard", "running", "正在生成分镜...")

    chapters_summary = "\n".join(
        f"第{ch['index']}章《{ch['title']}》：{ch.get('content', '')[:150]}..."
        for ch in ctx["chapters"]
    )
    try:
        plan_text = await chat(
            mc["api_key"], PLAN_SYSTEM_V2,
            PLAN_PROMPT_V2.format(
                title=ctx["story"].get("title", ""),
                chapter_count=len(ctx["chapters"]),
                characters=ctx["chars_str"],
                scenes=ctx["scenes_str"],
                chapters_summary=chapters_summary,
            ),
            max_tokens=3000, provider=mc["provider"], model_name=mc["model_name"], base_url=mc["base_url"],
            bypass_cache=True,
        )
        plan = json.loads(clean_json(plan_text))
    except Exception as e:
        logger.warning(f"自动规划失败，使用默认规划: {e}")
        plan = {
            "chapters": [
                {"chapter_index": ch["index"], "chapter_title": ch["title"],
                 "frame_count": 4, "key_frames": [], "emotion_arc": "", "pacing": "normal"}
                for ch in ctx["chapters"]
            ]
        }

    plan_chapters = {ch["chapter_index"]: ch for ch in plan.get("chapters", [])}
    system = STORYBOARD_SYSTEM_V2.format(template_content=ctx["template_content"])
    pacing_map = {"slow": "舒缓", "normal": "正常", "fast": "紧张密集"}
    all_frames = []
    frame_seq = 1
    prev_ending = "无（第一章）"

    for ch in ctx["chapters"]:
        ch_plan = plan_chapters.get(ch["index"], {})
        frame_count = ch_plan.get("frame_count", 4)
        emotion_arc = ch_plan.get("emotion_arc", "")
        pacing = pacing_map.get(ch_plan.get("pacing", "normal"), "正常")
        key_frames = "、".join(ch_plan.get("key_frames", [])) or "无特殊要求"
        chapter_text = f"第{ch['index']}章 {ch['title']}\n\n{ch['content']}"
        prompt = FRAME_PROMPT_V2.format(
            output_aspect_desc=ctx["output_aspect_desc"],
            video_model_label=ctx["video_model_label"],
            model_reference_hint=ctx["model_reference_hint"],
            chapter_index=ch["index"],
            chapter_title=ch["title"],
            frame_count=frame_count,
            emotion_arc=emotion_arc,
            pacing_label=pacing,
            key_frames=key_frames,
            prev_ending=prev_ending,
            chapter_text=chapter_text[:2000],
            characters=ctx["chars_str"],
            scenes=ctx["scenes_str"],
            seq_start=frame_seq,
        )
        try:
            text = await chat(
                mc["api_key"], system, prompt, max_tokens=6000,
                provider=mc["provider"], model_name=mc["model_name"], base_url=mc["base_url"],
                bypass_cache=True,
            )
            result = json.loads(clean_json(text))
            frames = result.get("frames", [])
            prev_ending = result.get("chapter_ending_state", "")
        except Exception as e:
            logger.warning(f"分镜章节{ch['index']}生成失败: {e}")
            frames = []
            prev_ending = ""

        for frame in frames:
            frame["id"] = frame.get("id") or f"frame_{frame_seq:03d}"
            frame["sequence"] = frame_seq
            frame["chapter"] = ch.get("title", f"第{ch['index']}章")
            all_frames.append(frame)
            frame_seq += 1

    storyboard = {
        "total_frames": len(all_frames),
        "frames": all_frames,
        "generated_chapter_count": len(ctx["chapters"]),
        "video_model": ctx["video_model"],
        "output_aspect": ctx["output_aspect"],
        "plan": plan,
    }
    storyboard = _ensure_frame_duration_meta(storyboard)
    save_storyboard(req.project_id, storyboard)
    await publish_pipeline_event(req.project_id, "storyboard", "completed", "分镜生成完成")

    settings = ctx["settings"]
    settings.setdefault("storyboard_settings", {}).update({
        "output_aspect": ctx["output_aspect"],
    })
    save_settings(req.project_id, settings)
    return storyboard


@app.post("/api/storyboard/regenerate-frame-v2")
async def regen_frame_v2(req: RegenFrameV2Request):
    storyboard = get_storyboard(req.project_id)
    if not storyboard:
        raise HTTPException(400, "请先生成分镜")
    mc = _get_model_config(req.project_id, req.api_key)
    frame, _ = _find_frame_in_v2(storyboard, req.frame_id)
    if not frame:
        raise HTTPException(404, "分镜帧不存在")

    settings = get_settings(req.project_id)
    template_content = _build_template_content(settings)
    assets = get_assets(req.project_id) or {}
    chars = [c for c in assets.get("characters", []) if c and isinstance(c, dict)]
    scenes = [s for s in assets.get("scenes", []) if s and isinstance(s, dict)]
    chars_str = "\n".join(f"{c['id']}: {c['name']}（{c.get('role','')}）" for c in chars) or "暂无"
    scenes_str = "\n".join(f"{s['id']}: {s['name']}" for s in scenes) or "暂无"

    video_model = _get_video_model(req.project_id)
    video_model_label = VIDEO_MODEL_PROFILES[video_model]["label"]
    model_reference_hint = get_v2_reference_hint(video_model)
    output_aspect = normalize_output_aspect(req.output_aspect or _get_output_aspect(req.project_id))
    output_aspect_desc = get_output_aspect_desc(output_aspect)

    system = STORYBOARD_SYSTEM_V2.format(template_content=template_content)
    prompt = (
        f"请重新生成以下分镜的视频提示词。\n\n"
        f"目标视频模型：{video_model_label}\n"
        f"素材引用规则：{model_reference_hint}\n"
        f"统一输出画幅：{output_aspect_desc}\n"
        f"场景说明：{frame.get('scene_description', '')}\n\n"
        f"本镜头涉及的角色（仅供理解剧情，禁止把外貌信息写入提示词）：{chars_str}\n"
        f"已有场景：{scenes_str}\n\n"
        f"核心要求：\n"
        f"- 角色外貌由参考图全权负责，提示词里禁止描述发型、发色、五官、服装、体型等任何外貌信息\n"
        f"- 只写角色在这一格里的动作和身体语言\n"
        f"- 声音设计：必须包含至少一句人物台词（「」）、人声状态、环境音、特效音；不写背景音乐/配乐/BGM\n\n"
        f"只输出新的video_prompt文字，不要JSON包装，不要任何说明，且只用中文。"
    )

    new_prompt = await chat(
        mc["api_key"], system, prompt, max_tokens=1000,
        provider=mc["provider"], model_name=mc["model_name"], base_url=mc["base_url"],
        bypass_cache=True,
    )
    frame["video_prompt"] = new_prompt.strip()
    storyboard["output_aspect"] = output_aspect
    save_storyboard(req.project_id, storyboard)
    return {"video_prompt": new_prompt.strip()}


@app.post("/api/storyboard/update-frame")
async def update_storyboard_frame(req: UpdateStoryboardFrameRequest):
    storyboard = get_storyboard(req.project_id)
    if not storyboard:
        raise HTTPException(400, "请先生成分镜")
    frame, _ = _find_frame_in_v2(storyboard, req.frame_id)
    if not frame:
        raise HTTPException(404, "分镜帧不存在")

    has_changes = False
    if req.duration is not None:
        new_duration = str(req.duration or "").strip()
        old_duration = str(frame.get("duration") or "").strip()
        if new_duration and new_duration != old_duration:
            if not str(frame.get("recommended_duration") or "").strip() and old_duration:
                frame["recommended_duration"] = old_duration
            frame["duration"] = new_duration
            has_changes = True

    if req.video_prompt is not None:
        new_prompt = str(req.video_prompt or "").strip()
        if new_prompt:
            old_prompt_obj = frame.get("video_prompt")
            old_prompt = ""
            if isinstance(old_prompt_obj, str):
                old_prompt = old_prompt_obj.strip()
            elif isinstance(old_prompt_obj, dict):
                old_prompt = str(old_prompt_obj.get("full_prompt") or "").strip()
            if new_prompt != old_prompt:
                if isinstance(old_prompt_obj, dict):
                    next_prompt = dict(old_prompt_obj)
                    next_prompt["full_prompt"] = new_prompt
                    frame["video_prompt"] = next_prompt
                else:
                    frame["video_prompt"] = new_prompt
                has_changes = True

    if has_changes:
        save_storyboard(req.project_id, storyboard)
    return {"ok": True, "frame": frame, "updated": has_changes}
