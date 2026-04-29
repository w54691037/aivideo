"""Shared helpers and models for storyboard routes."""
import logging
from pydantic import BaseModel

from modules.cinematic_knowledge import CINEMATIC_KNOWLEDGE, MANDATORY_CAMERA_MOVEMENT

logger = logging.getLogger(__name__)


# ── Request Models ──

class StyleAnchorRequest(BaseModel):
    project_id: str
    style_anchor: str = ""

class VideoPromptRulesRequest(BaseModel):
    project_id: str
    video_prompt_rules: str = ""

class CustomSystemPromptRequest(BaseModel):
    project_id: str
    custom_system_prompt: str = ""

class StoryboardRequest(BaseModel):
    project_id: str
    api_key: str
    output_aspect: str = ""
    chapter_from: int = 0
    chapter_to: int = 0

class StoryboardGenerateDirectRequest(BaseModel):
    project_id: str
    api_key: str
    output_aspect: str = ""
    chapter_from: int = 0
    chapter_to: int = 0
    chapter_indices: list = None
    append_mode: bool = False
    force_replan: bool = False

class RegenFrameV2Request(BaseModel):
    project_id: str
    frame_id: str
    api_key: str
    output_aspect: str = ""

class UpdateStoryboardFrameRequest(BaseModel):
    project_id: str
    frame_id: str
    duration: str = ""
    video_prompt: str = ""

class LockedRefItem(BaseModel):
    filename: str
    label: str
    category: str
    entity_name: str = ""

class StoryboardPromptAssistantRequest(BaseModel):
    project_id: str
    api_key: str
    frame_id: str
    current_prompt: str = ""
    user_message: str = ""
    locked_refs: list[LockedRefItem] = []

class TemplateAssistantRequest(BaseModel):
    project_id: str
    api_key: str
    template_name: str = ""
    current_content: str = ""
    user_message: str = ""

class TranslateFramePromptRequest(BaseModel):
    project_id: str
    frame_id: str
    api_key: str

class RetryFrameRequest(BaseModel):
    project_id: str
    api_key: str
    chapter_index: int
    frame_index: int


# ── Template / Context Builders ──

def _build_default_template_content(settings: dict) -> str:
    lines = []
    style_anchor = str(settings.get("storyboard_settings", {}).get("style_anchor", "") or "").strip()
    if style_anchor:
        lines.append(f"【风格锚定 - 每格提示词必须以此开头】\n「{style_anchor}」")
    user_rules = str(settings.get("storyboard_settings", {}).get("video_prompt_rules", "") or "").strip()
    if user_rules:
        lines.append(f"【自定义提示词规则】\n{user_rules}")
    lines.append(CINEMATIC_KNOWLEDGE)
    lines.append(MANDATORY_CAMERA_MOVEMENT)
    return "\n\n".join(lines)


def _build_template_content(settings: dict) -> str:
    custom = str(settings.get("storyboard_settings", {}).get("custom_system_prompt", "") or "").strip()
    if custom:
        return custom
    return _build_default_template_content(settings)


def _build_common_context(project_id: str, req_output_aspect: str,
                          chapter_from: int = 0, chapter_to: int = 0, chapter_indices: list = None):
    from modules.file_manager import get_story, get_assets, get_settings
    from app.helpers.project_ops import _get_video_model
    from modules.video_model_adapter import (
        VIDEO_MODEL_PROFILES, get_output_aspect_desc,
        get_v2_reference_hint, normalize_output_aspect,
    )

    story = get_story(project_id)
    if not story:
        from fastapi import HTTPException
        raise HTTPException(400, "请先生成剧本")
    assets = get_assets(project_id) or {}
    settings = get_settings(project_id)
    template_content = _build_template_content(settings)
    visual_style = str(settings.get("style", {}).get("base") or "").strip()
    output_aspect = normalize_output_aspect(
        req_output_aspect or settings.get("storyboard_settings", {}).get("output_aspect")
    )
    video_model = _get_video_model(project_id)
    chars = [c for c in assets.get("characters", []) if c and isinstance(c, dict)]
    scenes = [s for s in assets.get("scenes", []) if s and isinstance(s, dict)]
    chars_str = "\n".join(f"{c['id']}: {c['name']}（{c.get('role', '')}）" for c in chars) or "暂无"
    scenes_str = "\n".join(f"{s['id']}: {s['name']}" for s in scenes) or "暂无"
    all_chapters = sorted(story.get("chapters", []), key=lambda c: c["index"])

    if chapter_indices:
        idx_set = {int(i) for i in chapter_indices}
        chapters = [c for c in all_chapters if int(c.get("index", 0)) in idx_set]
    elif chapter_from > 0 or chapter_to > 0:
        cf = chapter_from if chapter_from > 0 else 1
        ct = chapter_to if chapter_to > 0 else (all_chapters[-1]["index"] if all_chapters else 1)
        chapters = [c for c in all_chapters if cf <= int(c.get("index", 0)) <= ct]
    else:
        chapters = all_chapters

    return {
        "story": story,
        "assets": assets,
        "settings": settings,
        "template_content": template_content,
        "visual_style": visual_style,
        "output_aspect": output_aspect,
        "output_aspect_desc": get_output_aspect_desc(output_aspect),
        "video_model": video_model,
        "video_model_label": VIDEO_MODEL_PROFILES[video_model]["label"],
        "model_reference_hint": get_v2_reference_hint(video_model),
        "chars": chars,
        "scenes": scenes,
        "chars_str": chars_str,
        "scenes_str": scenes_str,
        "chapters": chapters,
        "all_chapters": all_chapters,
        "chapter_from": chapter_from,
        "chapter_to": chapter_to,
    }


# ── Storyboard Data Helpers ──

def _ensure_frame_duration_meta(storyboard: dict) -> dict:
    frames = storyboard.get("frames") if isinstance(storyboard, dict) else None
    if not isinstance(frames, list):
        return storyboard
    for frame in frames:
        if not isinstance(frame, dict):
            continue
        duration = str(frame.get("duration") or "").strip()
        recommended = str(frame.get("recommended_duration") or "").strip()
        if duration and not recommended:
            frame["recommended_duration"] = duration
        elif recommended and not duration:
            frame["duration"] = recommended
    return storyboard


def _merge_storyboard_frames(existing: dict, new_result: dict, target_chapters: list) -> dict:
    target_chapter_titles = {
        ch.get("title", f"第{ch.get('index', 0)}章") for ch in target_chapters
    }
    target_chapter_indices = {int(ch.get("index", 0)) for ch in target_chapters}
    existing_frames = [f for f in (existing.get("frames") or []) if isinstance(f, dict)]
    kept_frames = [
        f for f in existing_frames
        if (int(f.get("chapter_index") or -1) not in target_chapter_indices
            and f.get("chapter") not in target_chapter_titles)
    ]
    new_frames = [f for f in (new_result.get("frames") or []) if isinstance(f, dict)]
    all_frames = kept_frames + new_frames
    all_frames.sort(key=lambda f: (int(f.get("chapter_index") or 9999), f.get("sequence", 9999)))
    for i, f in enumerate(all_frames):
        f["sequence"] = i + 1
    return {
        **existing,
        **{k: v for k, v in new_result.items() if k not in ("frames", "total_frames")},
        "frames": all_frames,
        "total_frames": len(all_frames),
    }


def _find_frame_in_v2(storyboard: dict, frame_id: str):
    if storyboard.get("format_version") == 2:
        for ch in storyboard.get("chapters") or []:
            for frame in ch.get("frames") or []:
                if str(frame.get("id") or "") == frame_id:
                    return frame, ch
        return None, None
    frames = storyboard.get("frames") or []
    frame = next((f for f in frames if str(f.get("id") or "") == frame_id), None)
    return frame, None


def _get_all_frames(storyboard: dict) -> list:
    if storyboard.get("format_version") == 2:
        result = []
        for ch in sorted(storyboard.get("chapters") or [], key=lambda c: c.get("chapter_index", 9999)):
            result.extend(ch.get("frames") or [])
        return result
    return storyboard.get("frames") or []


def _merge_storyboard_chapters(existing: dict, new_result: dict, target_chapters: list) -> dict:
    target_indices = {int(ch.get("index", 0)) for ch in target_chapters}
    existing_chapters = [
        ch for ch in (existing.get("chapters") or [])
        if int(ch.get("chapter_index", 0)) not in target_indices
    ]
    new_chapters = new_result.get("chapters") or []
    merged_chapters = existing_chapters + new_chapters
    merged_chapters.sort(key=lambda c: c.get("chapter_index", 9999))
    seq = 1
    for ch in merged_chapters:
        for frame in ch.get("frames") or []:
            frame["sequence"] = seq
            seq += 1
    total = sum(len(ch.get("frames") or []) for ch in merged_chapters)
    return {
        **existing,
        **{k: v for k, v in new_result.items() if k not in ("chapters", "total_frames")},
        "format_version": 2,
        "chapters": merged_chapters,
        "total_frames": total,
    }


def _is_saved_plan_usable(plan: dict, target_chapters: list) -> bool:
    if not isinstance(plan, dict):
        return False
    plan_chapters = {}
    for item in plan.get("chapters", []) or []:
        if not isinstance(item, dict):
            continue
        idx = int(item.get("chapter_index", 0) or 0)
        if idx <= 0:
            continue
        plan_chapters[idx] = str(item.get("chapter_title", "") or "").strip()
    if not plan_chapters:
        return False
    for chapter in target_chapters:
        idx = int(chapter.get("index", 0) or 0)
        if idx <= 0 or idx not in plan_chapters:
            return False
        chapter_title = str(chapter.get("title", "") or "").strip()
        saved_title = plan_chapters.get(idx, "")
        if chapter_title and saved_title and chapter_title != saved_title:
            return False
    return True
