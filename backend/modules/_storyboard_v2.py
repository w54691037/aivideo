"""Storyboard V2: plan + generate from plan (chapter-concurrent)."""
import asyncio
import json
import logging
from inspect import isawaitable
from typing import List, Optional, Callable, Awaitable, Any

from modules.ai_client import chat, clean_json, chat_structured, LONG_TIMEOUT
from modules.knowledge_bridge import get_prompt_knowledge_context
from modules._storyboard_prompts import (
    PLAN_SYSTEM_V2, PLAN_PROMPT_V2, STORYBOARD_SYSTEM_V2, FRAME_PROMPT_V2,
    _with_knowledge_context,
    StoryboardPlan, ChapterFrameItem, ChapterFramesOutput,
)

logger = logging.getLogger(__name__)


def _build_plan_defaults(chapters: list) -> dict:
    normalized = []
    for ch in chapters:
        normalized.append({
            "chapter_index": int(ch.get("index", 0)),
            "chapter_title": ch.get("title", ""),
            "frame_count": 4,
            "key_frames": [],
            "emotion_arc": "",
            "pacing": "normal",
        })
    return {
        "total_frames_estimate": sum(item["frame_count"] for item in normalized),
        "pacing_note": "默认节奏：每章4格，可手动调整。",
        "chapters": normalized,
    }


def _normalize_plan(plan: dict, chapters: list) -> dict:
    if not isinstance(plan, dict):
        return _build_plan_defaults(chapters)

    by_idx = {}
    for item in plan.get("chapters", []) or []:
        if not isinstance(item, dict):
            continue
        idx = int(item.get("chapter_index", 0) or 0)
        if idx <= 0:
            continue
        by_idx[idx] = {
            "chapter_index": idx,
            "chapter_title": str(item.get("chapter_title", "") or ""),
            "frame_count": max(1, min(30, int(item.get("frame_count", 4) or 4))),
            "key_frames": [str(x) for x in (item.get("key_frames", []) or []) if str(x).strip()],
            "emotion_arc": str(item.get("emotion_arc", "") or ""),
            "pacing": str(item.get("pacing", "normal") or "normal"),
        }

    normalized = []
    for ch in chapters:
        idx = int(ch.get("index", 0) or 0)
        base = by_idx.get(idx) or {
            "chapter_index": idx,
            "chapter_title": ch.get("title", ""),
            "frame_count": 4,
            "key_frames": [],
            "emotion_arc": "",
            "pacing": "normal",
        }
        if not base["chapter_title"]:
            base["chapter_title"] = ch.get("title", "")
        normalized.append(base)

    total = int(plan.get("total_frames_estimate", 0) or 0)
    if total <= 0:
        total = sum(item["frame_count"] for item in normalized)

    return {
        "total_frames_estimate": total,
        "pacing_note": str(plan.get("pacing_note", "") or ""),
        "chapters": normalized,
    }


async def plan_storyboard(
    story: dict,
    assets: dict,
    api_key: str,
    visual_style: str = "",
    provider: str = None,
    model_name: str = None,
    base_url: str = None,
    bypass_cache: bool = False,
    project_id: str | None = None,
    chapters_override: list | None = None,
) -> dict:
    chapters = chapters_override if chapters_override is not None else \
        sorted((story or {}).get("chapters", []), key=lambda c: c.get("index", 0))
    if not chapters:
        return _build_plan_defaults([])

    chars = [c for c in (assets or {}).get("characters", []) if isinstance(c, dict)]
    scenes = [s for s in (assets or {}).get("scenes", []) if isinstance(s, dict)]
    chars_str = "\n".join(f"{c.get('id','')}: {c.get('name','')}（{c.get('role','')}）" for c in chars) or "暂无"
    scenes_str = "\n".join(f"{s.get('id','')}: {s.get('name','')}" for s in scenes) or "暂无"
    chapters_summary = "\n".join(
        f"第{ch.get('index', 0)}章《{ch.get('title', '')}》：\n{ch.get('content', '') or ''}"
        for ch in chapters
    )

    prompt = PLAN_PROMPT_V2.format(
        title=(story or {}).get("title", ""),
        chapter_count=len(chapters),
        visual_style=visual_style.strip() or "未设置",
        characters=chars_str,
        scenes=scenes_str,
        chapters_summary=chapters_summary,
    )
    if project_id:
        knowledge_context = await get_prompt_knowledge_context(
            project_id,
            query=" ".join(
                part for part in [
                    "分镜规划",
                    str((story or {}).get("title") or ""),
                    visual_style or "",
                    chapters_summary[:800],
                ] if part
            ),
            workflow="video",
            knowledge_type="video",
        )
        prompt = _with_knowledge_context(prompt, knowledge_context)

    try:
        structured: StoryboardPlan = await chat_structured(
            api_key,
            PLAN_SYSTEM_V2,
            prompt,
            response_model=StoryboardPlan,
            max_tokens=3000,
            provider=provider,
            model_name=model_name,
            base_url=base_url,
            bypass_cache=bypass_cache,
        )
        plan = structured.model_dump()
    except Exception:
        text = await chat(
            api_key,
            PLAN_SYSTEM_V2,
            prompt,
            max_tokens=3000,
            provider=provider,
            model_name=model_name,
            base_url=base_url,
            bypass_cache=bypass_cache,
        )
        plan = json.loads(clean_json(text))

    return _normalize_plan(plan, chapters)


async def generate_storyboard_from_plan(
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
    bypass_cache: bool = False,
    on_progress: Optional[Callable[[int, int, str], Awaitable[Any] | Any]] = None,
    on_partial: Optional[Callable[[dict], Awaitable[Any] | Any]] = None,
    project_id: str | None = None,
    base_url: str = None,
    chapters_override: list | None = None,
) -> dict:
    chapters = chapters_override if chapters_override is not None else \
        sorted((story or {}).get("chapters", []), key=lambda c: c.get("index", 0))
    normalized_plan = _normalize_plan(plan, chapters)
    plan_map = {int(ch["chapter_index"]): ch for ch in normalized_plan.get("chapters", [])}

    chars = [c for c in (assets or {}).get("characters", []) if isinstance(c, dict)]
    scenes = [s for s in (assets or {}).get("scenes", []) if isinstance(s, dict)]
    chars_str = "\n".join(f"{c.get('id','')}: {c.get('name','')}（{c.get('role','')}）" for c in chars) or "暂无"
    scenes_str = "\n".join(f"{s.get('id','')}: {s.get('name','')}" for s in scenes) or "暂无"

    system = STORYBOARD_SYSTEM_V2.format(template_content=template_content or "请使用简洁的中文导演语言。")
    total_chapters = len(chapters)
    pacing_map = {"slow": "舒缓", "normal": "正常", "fast": "紧张密集"}

    semaphore = asyncio.Semaphore(4)
    completed_count = 0
    completed_lock = asyncio.Lock()

    async def _generate_chapter(idx: int, chapter: dict) -> tuple[int, list]:
        chapter_plan = plan_map.get(int(chapter.get("index", 0)), {})
        frame_count = max(1, min(10, int(chapter_plan.get("frame_count", 4) or 4)))
        emotion_arc = str(chapter_plan.get("emotion_arc", "") or "")
        pacing = pacing_map.get(str(chapter_plan.get("pacing", "normal") or "normal"), "正常")
        key_frames = "、".join(chapter_plan.get("key_frames", []) or []) or "无特殊要求"

        chapter_text = f"第{chapter.get('index', idx + 1)}章 {chapter.get('title', '')}\n\n{chapter.get('content', '')}"
        prompt = FRAME_PROMPT_V2.format(
            visual_style=visual_style.strip() or "未设置",
            output_aspect_desc=output_aspect_desc,
            video_model_label=video_model_label,
            model_reference_hint=model_reference_hint,
            chapter_index=chapter.get("index", idx + 1),
            chapter_title=chapter.get("title", ""),
            frame_count=frame_count,
            emotion_arc=emotion_arc,
            pacing_label=pacing,
            key_frames=key_frames,
            prev_ending="无",
            chapter_text=chapter_text[:4000],
            characters=chars_str,
            scenes=scenes_str,
            seq_start=1,
        )
        if project_id:
            knowledge_context = await get_prompt_knowledge_context(
                project_id,
                query=" ".join(
                    part for part in [
                        "章节分镜生成",
                        str(chapter.get("title") or ""),
                        chapter_text[:800],
                        emotion_arc,
                        key_frames,
                        visual_style or "",
                    ] if part
                ),
                workflow="video",
                knowledge_type="video",
            )
            prompt = _with_knowledge_context(prompt, knowledge_context)

        async with semaphore:
            try:
                chapter_output: ChapterFramesOutput = await chat_structured(
                    api_key,
                    system,
                    prompt,
                    response_model=ChapterFramesOutput,
                    max_tokens=6000,
                    provider=provider,
                    model_name=model_name,
                    bypass_cache=bypass_cache,
                    base_url=base_url,
                    timeout=LONG_TIMEOUT,
                )
                frames = [f.model_dump() for f in chapter_output.frames]
                logger.info("[分镜] 第%d章 结构化输出成功 frames=%d", idx + 1, len(frames))
            except Exception as e:
                logger.warning("[分镜] 第%d章 结构化输出失败，回退到 chat: %s", idx + 1, e)
                try:
                    text = await chat(
                        api_key,
                        system,
                        prompt,
                        max_tokens=6000,
                        provider=provider,
                        model_name=model_name,
                        bypass_cache=bypass_cache,
                        base_url=base_url,
                        timeout=LONG_TIMEOUT,
                    )
                    result = json.loads(clean_json(text))
                    frames = result.get("frames", []) if isinstance(result, dict) else []
                    logger.info("[分镜] 第%d章 chat 回退成功 frames=%d", idx + 1, len(frames))
                except Exception as e2:
                    logger.warning("[分镜] 第%d章生成彻底失败: %s", idx + 1, e2)
                    frames = []

        valid_frames = []
        for frame in frames:
            if not isinstance(frame, dict):
                continue
            vp = frame.get("video_prompt")
            if isinstance(vp, str):
                frame["video_prompt"] = {"full_prompt": vp, "en_prompt": frame.pop("en_prompt", None)}
            elif not isinstance(vp, dict):
                frame["video_prompt"] = {"full_prompt": ""}
            if "en_prompt" in frame and isinstance(frame.get("video_prompt"), dict):
                frame["video_prompt"].setdefault("en_prompt", frame.pop("en_prompt"))
            frame["chapter"] = chapter.get("title", f"第{chapter.get('index', idx + 1)}章")
            frame["chapter_index"] = chapter.get("index", idx + 1)
            valid_frames.append(frame)

        nonlocal completed_count
        async with completed_lock:
            completed_count += 1
            done = completed_count

        if on_progress:
            maybe = on_progress(
                done,
                total_chapters,
                f"已完成第{chapter.get('index', idx + 1)}章《{chapter.get('title', '')}》（{len(valid_frames)}格）",
            )
            if isawaitable(maybe):
                await maybe

        return (idx, valid_frames)

    tasks = [_generate_chapter(idx, ch) for idx, ch in enumerate(chapters)]
    results = await asyncio.gather(*tasks)

    results.sort(key=lambda r: r[0])
    all_frames = []
    frame_seq = 1
    for _, frames in results:
        for frame in frames:
            frame["id"] = frame.get("id") or f"frame_{frame_seq:03d}"
            frame["sequence"] = frame_seq
            all_frames.append(frame)
            frame_seq += 1

    if on_partial:
        partial_storyboard = {
            "total_frames": len(all_frames),
            "frames": list(all_frames),
            "generated_chapter_count": total_chapters,
            "plan": normalized_plan,
        }
        maybe = on_partial(partial_storyboard)
        if isawaitable(maybe):
            await maybe

    return {
        "total_frames": len(all_frames),
        "frames": all_frames,
        "generated_chapter_count": total_chapters,
        "plan": normalized_plan,
    }
