"""Storyboard V1: generate_storyboard and regenerate_storyboard_item."""
import json
import logging
import re

from modules.ai_client import chat, clean_json, chat_structured, LONG_TIMEOUT
from modules.knowledge_bridge import get_prompt_knowledge_context
from modules.video_model_adapter import get_storyboard_ref_rules
from modules._storyboard_prompts import (
    STORYBOARD_SYSTEM, STORYBOARD_PROMPT, REGEN_FRAME_PROMPT, REGEN_FIELD_PROMPT,
    FIELD_NAMES, ensure_vp_fields, regex_extract_frames, _with_knowledge_context,
    StoryboardOutput, VideoPrompt,
)

logger = logging.getLogger(__name__)


async def generate_storyboard(
    story_text: str,
    assets: dict,
    api_key: str,
    video_style: str = "",
    provider: str = None,
    model_name: str = None,
    base_url: str = None,
    visual_style: str = "",
    sound_style: str = "",
    video_model: str = None,
    output_aspect_desc: str = "16:9 横屏（1920x1080）",
    project_id: str | None = None,
) -> dict:
    """按章节分批生成分镜，每次生成一章，避免JSON截断"""
    chars_summary = [f"{c['id']}: {c['name']}（{c.get('role','')}）" for c in assets.get("characters", [])]
    scenes_summary = [f"{s['id']}: {s['name']}" for s in assets.get("scenes", [])]
    chars_str = "\n".join(chars_summary) if chars_summary else "暂无"
    scenes_str = "\n".join(scenes_summary) if scenes_summary else "暂无"

    # 构建即梦@引用名列表
    asset_refs_lines = []
    for c in assets.get("characters", []):
        cid, cname = c["id"], c["name"]
        asset_refs_lines.append(f"  角色「{cname}」正面图 → @{cid}_{cname}_正面")
        asset_refs_lines.append(f"  角色「{cname}」侧面图 → @{cid}_{cname}_侧面")
    for s in assets.get("scenes", []):
        sid, sname = s["id"], s["name"]
        asset_refs_lines.append(f"  场景「{sname}」 → @{sid}_{sname}")
    asset_refs_str = "\n".join(asset_refs_lines) if asset_refs_lines else "  （暂无素材，生成后可补充）"
    asset_reference_rules = get_storyboard_ref_rules(video_model, asset_refs_str)

    # 按章节切分全文
    chapter_splits = re.split(r'(?=第\d+章)', story_text)
    chapters = [c.strip() for c in chapter_splits if c.strip() and len(c.strip()) > 20]
    if not chapters:
        chapters = [story_text[:2000]]

    logger.info("[分镜storyboard] 章节数=%d", len(chapters))

    all_frames = []
    frame_seq = 1

    for ch_idx, chapter_text in enumerate(chapters):
        ch_text_trimmed = chapter_text[:1500]
        prompt = STORYBOARD_PROMPT.format(
            story_text=ch_text_trimmed,
            characters=chars_str,
            scenes=scenes_str,
            video_style=video_style or "默认动漫风格",
            output_aspect_desc=output_aspect_desc,
            asset_reference_rules=asset_reference_rules
        )
        if project_id:
            knowledge_context = await get_prompt_knowledge_context(
                project_id,
                query=" ".join(
                    part for part in [
                        "分镜生成",
                        ch_text_trimmed[:600],
                        video_style or "",
                        visual_style or "",
                        output_aspect_desc,
                    ] if part
                ),
                workflow="video",
                knowledge_type="video",
            )
            prompt = _with_knowledge_context(prompt, knowledge_context)

        frames = []
        last_text = ""
        # 构建含视觉+声音设定的system prompt
        extra_style = "\n".join(filter(None, [visual_style.strip(), sound_style.strip()]))
        effective_sb_system = (extra_style + "\n\n" + STORYBOARD_SYSTEM) if extra_style else STORYBOARD_SYSTEM

        for attempt in range(2):
            try:
                storyboard_output: StoryboardOutput = await chat_structured(
                    api_key,
                    effective_sb_system,
                    prompt,
                    response_model=StoryboardOutput,
                    max_tokens=5000,
                    provider=provider,
                    model_name=model_name,
                    base_url=base_url,
                    timeout=LONG_TIMEOUT,
                )
                frames = [frame.dict() for frame in storyboard_output.frames]
                logger.info("[分镜] 第%d章 attempt=%d 结构化输出成功 frames=%d", ch_idx+1, attempt, len(frames))
                break
            except Exception as e:
                logger.warning("[分镜] 第%d章 attempt=%d 结构化输出失败，回退到旧方法: %s", ch_idx+1, attempt, e)
                try:
                    text = await chat(api_key, effective_sb_system, prompt, max_tokens=5000, provider=provider, model_name=model_name, base_url=base_url, timeout=LONG_TIMEOUT)
                    last_text = text
                    logger.info("[分镜] 第%d章 attempt=%d text_len=%d text_head=%s", ch_idx+1, attempt, len(text), text[:80].replace('\n', ' '))
                    result = json.loads(clean_json(text))
                    frames = result.get("frames", [])
                    logger.info("[分镜] 第%d章 解析成功 frames=%d", ch_idx+1, len(frames))
                    break
                except Exception as e2:
                    logger.warning("[分镜] 第%d章 attempt=%d 旧方法失败: %s", ch_idx+1, attempt, e2)
                    if last_text:
                        frames = regex_extract_frames(last_text, frame_seq)
                        logger.info("[分镜] 第%d章 正则兜底 frames=%d", ch_idx+1, len(frames))
                    if frames:
                        break

        if not frames:
            logger.warning("[分镜] 第%d章彻底失败，跳过", ch_idx+1)
            continue

        for frame in frames:
            if not frame.get("id"):
                frame["id"] = f"frame_{frame_seq:03d}"
            frame["sequence"] = frame_seq
            if "video_prompt" in frame:
                frame["video_prompt"] = ensure_vp_fields(frame["video_prompt"])
            else:
                frame["video_prompt"] = ensure_vp_fields({})
            all_frames.append(frame)
            frame_seq += 1

    logger.info("[分镜] 全部完成 total_frames=%d", len(all_frames))
    return {"total_frames": len(all_frames), "frames": all_frames}


async def regenerate_storyboard_item(
    storyboard: dict,
    frame_id: str,
    field: str,
    api_key: str,
    video_style: str = "",
    provider: str = None,
    model_name: str = None,
    base_url: str = None,
    visual_style: str = "",
    sound_style: str = "",
    output_aspect_desc: str = "16:9 横屏（1920x1080）",
    project_id: str | None = None,
) -> dict:
    frame = next((f for f in storyboard["frames"] if f["id"] == frame_id), None)
    if not frame:
        return {}

    knowledge_context = ""
    if project_id:
        knowledge_context = await get_prompt_knowledge_context(
            project_id,
            query=" ".join(
                part for part in [
                    "分镜重写",
                    str(frame.get("scene_description") or ""),
                    str(frame.get("shot_type") or ""),
                    str(frame.get("emotion") or ""),
                    video_style or "",
                    output_aspect_desc,
                ] if part
            ),
            workflow="video",
            knowledge_type="video",
        )

    if field in ["full_prompt", "video_prompt"]:
        prompt = REGEN_FRAME_PROMPT.format(
            scene_description=frame.get("scene_description", ""),
            shot_type=frame.get("shot_type", ""),
            emotion=frame.get("emotion", ""),
            video_style=video_style or "默认动漫风格",
            output_aspect_desc=output_aspect_desc,
        )
        prompt = _with_knowledge_context(prompt, knowledge_context)
        extra_style = "\n".join(filter(None, [visual_style.strip(), sound_style.strip()]))
        effective_sb_system = (extra_style + "\n\n" + STORYBOARD_SYSTEM) if extra_style else STORYBOARD_SYSTEM
        try:
            video_prompt_model: VideoPrompt = await chat_structured(
                api_key,
                effective_sb_system,
                prompt,
                response_model=VideoPrompt,
                max_tokens=2000,
                provider=provider,
                model_name=model_name,
                base_url=base_url,
            )
            vp = video_prompt_model.dict()
        except Exception as e:
            logger.warning("[分镜] 重新生成 video_prompt 结构化输出失败，回退到旧方法: %s", e)
            text = await chat(api_key, effective_sb_system, prompt, max_tokens=2000, provider=provider, model_name=model_name, base_url=base_url)
            vp = json.loads(clean_json(text))
        vp = ensure_vp_fields(vp)
        return {"video_prompt": vp}
    else:
        field_name = FIELD_NAMES.get(field, field)
        prompt = REGEN_FIELD_PROMPT.format(
            field_name=field_name,
            scene_description=frame.get("scene_description", ""),
            shot_type=frame.get("shot_type", ""),
            emotion=frame.get("emotion", ""),
            video_style=video_style or "默认动漫风格",
            output_aspect_desc=output_aspect_desc,
            frame_json=json.dumps(frame, ensure_ascii=False)[:1000]
        )
        prompt = _with_knowledge_context(prompt, knowledge_context)
        text = await chat(api_key, STORYBOARD_SYSTEM, prompt, max_tokens=500, provider=provider, model_name=model_name, base_url=base_url)
        return {field: text.strip()}
