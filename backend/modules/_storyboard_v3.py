"""Storyboard V3: single-frame, chapter-sequential, and bucket-based generation."""
import asyncio
import json
import logging
from inspect import isawaitable
from typing import Optional, Callable, Awaitable, Any

from modules.ai_client import chat, clean_json, chat_structured, LONG_TIMEOUT
from modules.knowledge_bridge import get_prompt_knowledge_context
from modules._storyboard_prompts import (
    STORYBOARD_SYSTEM_V2, SINGLE_FRAME_PROMPT,
    _with_knowledge_context,
    SingleFrameOutput, VideoPrompt,
)
from modules._storyboard_v2 import _normalize_plan

logger = logging.getLogger(__name__)


def _build_prev_frames_summary(prev_frames: list, max_frames: int = 3) -> str:
    if not prev_frames:
        return "无（本章第一格）"
    recent = prev_frames[-max_frames:]
    lines = []
    for f in recent:
        seq = f.get("sequence", "?")
        desc = f.get("scene_description", "")
        vp = f.get("video_prompt", {})
        fp = vp.get("full_prompt", "") if isinstance(vp, dict) else str(vp)
        lines.append(f"  第{seq}格：{desc}（{fp[:40]}...）")
    return "\n".join(lines)


async def generate_single_frame(
    frame_index: int,
    frame_total: int,
    seq_number: int,
    chapter: dict,
    chapter_plan: dict,
    prev_frames: list,
    assets: dict,
    api_key: str,
    template_content: str,
    output_aspect_desc: str,
    video_model_label: str,
    model_reference_hint: str,
    visual_style: str = "",
    provider: str = None,
    model_name: str = None,
    base_url: str = None,
    bypass_cache: bool = False,
    project_id: str = None,
) -> dict:
    chars = [c for c in (assets or {}).get("characters", []) if isinstance(c, dict)]
    scenes = [s for s in (assets or {}).get("scenes", []) if isinstance(s, dict)]
    chars_str = "\n".join(f"{c.get('id','')}: {c.get('name','')}（{c.get('role','')}）" for c in chars) or "暂无"
    scenes_str = "\n".join(f"{s.get('id','')}: {s.get('name','')}" for s in scenes) or "暂无"

    pacing_map = {"slow": "舒缓", "normal": "正常", "fast": "紧张密集"}
    chapter_text = f"第{chapter.get('index', 0)}章 {chapter.get('title', '')}\n\n{chapter.get('content', '')}"

    prompt = SINGLE_FRAME_PROMPT.format(
        frame_index=frame_index,
        frame_total=frame_total,
        seq_number=seq_number,
        chapter_index=chapter.get("index", 0),
        chapter_title=chapter.get("title", ""),
        visual_style=visual_style.strip() or "未设置",
        output_aspect_desc=output_aspect_desc,
        video_model_label=video_model_label,
        model_reference_hint=model_reference_hint,
        emotion_arc=str(chapter_plan.get("emotion_arc", "") or ""),
        pacing_label=pacing_map.get(str(chapter_plan.get("pacing", "normal") or "normal"), "正常"),
        key_frames="、".join(chapter_plan.get("key_frames", []) or []) or "无特殊要求",
        prev_frames_summary=_build_prev_frames_summary(prev_frames),
        chapter_text=chapter_text,
        characters=chars_str,
        scenes=scenes_str,
    )

    if project_id:
        knowledge_context = await get_prompt_knowledge_context(
            project_id,
            query=" ".join(p for p in [
                "章节分镜生成",
                str(chapter.get("title") or ""),
                chapter_text[:400],
                visual_style or "",
            ] if p),
            workflow="video",
            knowledge_type="video",
        )
        prompt = _with_knowledge_context(prompt, knowledge_context)

    system = STORYBOARD_SYSTEM_V2.format(template_content=template_content or "请使用简洁的中文导演语言。")

    try:
        output: SingleFrameOutput = await chat_structured(
            api_key, system, prompt,
            response_model=SingleFrameOutput,
            max_tokens=2000,
            provider=provider, model_name=model_name, base_url=base_url,
            bypass_cache=bypass_cache, timeout=LONG_TIMEOUT,
        )
        frame = output.model_dump()
    except Exception:
        text = await chat(
            api_key, system, prompt,
            max_tokens=2000,
            provider=provider, model_name=model_name, base_url=base_url,
            bypass_cache=bypass_cache, timeout=LONG_TIMEOUT,
        )
        frame = json.loads(clean_json(text))

    vp = frame.get("video_prompt")
    if isinstance(vp, str):
        frame["video_prompt"] = {"full_prompt": vp, "en_prompt": None}
    elif not isinstance(vp, dict):
        frame["video_prompt"] = {"full_prompt": ""}

    frame["id"] = f"ch{chapter.get('index', 0)}_f{frame_index}"
    frame["sequence"] = seq_number
    frame["chapter"] = chapter.get("title", "")
    frame["chapter_index"] = chapter.get("index", 0)
    return frame


async def generate_chapter_frames_sequential(
    chapter: dict,
    chapter_plan: dict,
    seq_start: int,
    assets: dict,
    api_key: str,
    template_content: str,
    output_aspect_desc: str,
    video_model_label: str,
    model_reference_hint: str,
    visual_style: str = "",
    provider: str = None,
    model_name: str = None,
    base_url: str = None,
    bypass_cache: bool = False,
    on_frame_done: Optional[Callable[[dict], Awaitable[Any] | Any]] = None,
    project_id: str = None,
) -> tuple:
    frame_total = max(1, min(30, int(chapter_plan.get("frame_count", 4) or 4)))
    generated: list = []

    for frame_index in range(1, frame_total + 1):
        seq_number = seq_start + frame_index - 1
        try:
            frame = await generate_single_frame(
                frame_index=frame_index,
                frame_total=frame_total,
                seq_number=seq_number,
                chapter=chapter,
                chapter_plan=chapter_plan,
                prev_frames=generated,
                assets=assets,
                api_key=api_key,
                template_content=template_content,
                output_aspect_desc=output_aspect_desc,
                video_model_label=video_model_label,
                model_reference_hint=model_reference_hint,
                visual_style=visual_style,
                provider=provider,
                model_name=model_name,
                base_url=base_url,
                bypass_cache=bypass_cache,
                project_id=project_id,
            )
        except Exception as e:
            logger.warning("[逐帧] 第%d章第%d帧失败: %s", chapter.get("index", 0), frame_index, e)
            frame = {
                "id": f"ch{chapter.get('index', 0)}_f{frame_index}",
                "sequence": seq_number,
                "chapter": chapter.get("title", ""),
                "chapter_index": chapter.get("index", 0),
                "scene_description": "[生成失败，可单独重试]",
                "video_prompt": {"full_prompt": "", "en_prompt": None},
                "duration": "",
                "is_key_frame": False,
                "characters_involved": [],
                "scene_id": "",
                "shot_type": "",
                "emotion": "",
                "_error": str(e),
                "_retry_params": {"frame_index": frame_index, "frame_total": frame_total},
            }

        generated.append(frame)
        if on_frame_done:
            maybe = on_frame_done(frame)
            if isawaitable(maybe):
                await maybe

    ending_state = ""
    if generated:
        last = generated[-1]
        ending_state = last.get("scene_description", "")

    return generated, ending_state


async def generate_storyboard_from_plan_v3(
    plan: dict,
    story: dict,
    assets: dict,
    api_key: str,
    template_content: str,
    output_aspect_desc: str,
    video_model_label: str,
    model_reference_hint: str,
    visual_style: str = "",
    provider: str = None,
    model_name: str = None,
    base_url: str = None,
    bypass_cache: bool = False,
    on_chapter_status: Optional[Callable] = None,
    on_frame_done: Optional[Callable] = None,
    project_id: str = None,
    chapters_override: list = None,
) -> dict:
    """章节间并发（semaphore=4），章节内逐帧串行。返回 format_version=2 的分桶结构。"""
    chapters = chapters_override if chapters_override is not None else \
        sorted((story or {}).get("chapters", []), key=lambda c: c.get("index", 0))
    normalized_plan = _normalize_plan(plan, chapters)
    plan_map = {int(ch["chapter_index"]): ch for ch in normalized_plan.get("chapters", [])}

    seq_starts: dict = {}
    seq = 1
    for ch in chapters:
        idx = int(ch.get("index", 0))
        seq_starts[idx] = seq
        ch_plan = plan_map.get(idx, {})
        seq += max(1, min(30, int(ch_plan.get("frame_count", 4) or 4)))

    semaphore = asyncio.Semaphore(4)

    async def _gen_chapter(chapter: dict) -> dict:
        ch_idx = int(chapter.get("index", 0))
        ch_plan = plan_map.get(ch_idx, {})

        if on_chapter_status:
            maybe = on_chapter_status(ch_idx, "generating",
                                      f"正在生成第{ch_idx}章《{chapter.get('title', '')}》")
            if isawaitable(maybe): await maybe

        async with semaphore:
            frames, ending_state = await generate_chapter_frames_sequential(
                chapter=chapter,
                chapter_plan=ch_plan,
                seq_start=seq_starts.get(ch_idx, 1),
                assets=assets,
                api_key=api_key,
                template_content=template_content,
                output_aspect_desc=output_aspect_desc,
                video_model_label=video_model_label,
                model_reference_hint=model_reference_hint,
                visual_style=visual_style,
                provider=provider,
                model_name=model_name,
                base_url=base_url,
                bypass_cache=bypass_cache,
                on_frame_done=(lambda f: on_frame_done(ch_idx, f)) if on_frame_done else None,
                project_id=project_id,
            )

        has_error = any(f.get("_error") for f in frames)
        status = "failed" if not frames else ("done" if not has_error else "done")

        if on_chapter_status:
            maybe = on_chapter_status(ch_idx, status,
                                      f"第{ch_idx}章完成（{len(frames)}格）")
            if isawaitable(maybe): await maybe

        return {
            "chapter_index": ch_idx,
            "chapter_title": chapter.get("title", ""),
            "status": status,
            "frame_count": len(frames),
            "frames": frames,
            "chapter_ending_state": ending_state,
        }

    tasks = [_gen_chapter(ch) for ch in chapters]
    chapter_results = await asyncio.gather(*tasks)
    chapter_results.sort(key=lambda r: r["chapter_index"])

    total_frames = sum(len(r["frames"]) for r in chapter_results)
    return {
        "format_version": 2,
        "total_frames": total_frames,
        "generated_chapter_count": len(chapters),
        "plan": normalized_plan,
        "chapters": chapter_results,
    }
