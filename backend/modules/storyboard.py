import json
from pydantic import BaseModel, Field
from typing import List, Optional, Dict
from modules.ai_client import chat, clean_json, chat_structured
from modules.video_model_adapter import get_storyboard_ref_rules

# ── Pydantic 模型 ──

class VideoPrompt(BaseModel):
    full_prompt: str
    # 以下字段可选，用于兼容现有代码
    narrative: Optional[str] = None
    cinematography: Optional[str] = None
    lighting_art: Optional[str] = None
    performance: Optional[str] = None
    sound_design: Optional[str] = None
    tech_params: Optional[str] = None
    style_ref: Optional[str] = None

class StoryboardFrame(BaseModel):
    id: str
    chapter: str
    sequence: int
    scene_description: str
    characters_involved: List[str]
    scene_id: str
    shot_type: str
    emotion: str
    video_prompt: VideoPrompt

class StoryboardOutput(BaseModel):
    total_frames: int
    frames: List[StoryboardFrame]

class RegenFrameOutput(BaseModel):
    full_prompt: str

# ── 系统提示 ──

STORYBOARD_SYSTEM = """你是专业的漫画分镜师和视频导演，精通将文字剧本转化为视觉分镜，
并能生成高质量的视频提示词。
输出必须是合法JSON，不包含任何其他内容。每格分镜只需输出一个完整的full_prompt字段，不要拆分为多个子字段。

【提示词语言规范 - 严格执行】
- full_prompt 必须全中文，不要夹杂英文单词、缩写或英文标点
- 即使风格规则里有英文术语，最终输出也必须改写为中文表达
- 主体内容用中文描述：人物动作、表情、场景描述、情绪氛围、光影效果、故事情节
- 镜头术语也用中文：推镜、拉镜、摇镜、移镜、跟拍、俯拍、仰拍、特写、慢动作等
- 摄影参数可用中文单位表达：如35毫米、f1.8光圈、电影胶片颗粒感
- 示例格式：「顾念缓缓走向窗边，侧脸迎着夕阳，眼神停在窗外，镜头缓慢推近至胸像，35毫米镜头，浅景深，电影胶片颗粒感」

【声音设计规范 - 严格执行】
- 每格full_prompt必须写出：人物台词（至少一句，使用「」包裹）、人声状态、环境音、特效音
- 严禁背景音乐/配乐/BGM/纯音乐；若风格规则提到音乐，必须改写为台词、人声、环境音、特效音"""

# 7要素结构锁死，永远包含这7个字段
STORYBOARD_PROMPT = """根据以下漫画剧本生成完整的分镜表：

{story_text}

已有角色：{characters}
已有场景：{scenes}
视频风格规则：{video_style}
输出画幅：{output_aspect_desc}
{asset_reference_rules}

为每个关键情节段落生成分镜。分镜设计原则：
- 每个分镜时长默认8-12秒，动作丰富的场景可到15秒，避免5秒以下的碎片镜头
- 把连续的小动作、表情变化合并到同一个镜头内，用镜头运动（推拉摇移）串联
- 相邻分镜注意画面衔接，前一格结束状态要能自然过渡到下一格开始状态
- 全片画幅统一为{output_aspect_desc}，每格构图都要遵守同一比例
- 每格必须包含：至少一句「台词」+ 人声状态 + 环境音 + 特效音，禁止背景音乐/配乐/BGM
- video_prompt只需包含一个full_prompt字段，把镜头语言、光影、表演、声音、时长全部整合进去

请输出JSON格式：
{{
  "total_frames": 总分镜数量,
  "frames": [
    {{
      "id": "frame_唯一ID",
      "chapter": "所属章节标题",
      "sequence": 序号,
      "scene_description": "这一格的剧情描述（中文，50字内）",
      "characters_involved": ["涉及的角色id列表"],
      "scene_id": "使用的场景id",
      "shot_type": "全景/中景/近景/特写/俯拍/仰拍",
      "emotion": "情感基调",
      "video_prompt": {{
        "full_prompt": "完整中文提示词（120-220字），需包含画幅要求、动作、镜头运动、光影、至少一句台词、人声、环境音、特效音和时长，且不含背景音乐"
      }}
    }}
  ]
}}"""

REGEN_FRAME_PROMPT = """为以下漫画分镜重新生成视频提示词：

剧情描述：{scene_description}
镜头类型：{shot_type}
情感基调：{emotion}
视频风格规则：{video_style}
输出画幅：{output_aspect_desc}

输出JSON格式，只需一个字段：
{{
  "full_prompt": "完整中文提示词（120-220字），需体现统一画幅、动作、镜头运动、光影、至少一句台词、人声、环境音、特效音、时长，且禁止背景音乐"
}}"""

REGEN_FIELD_PROMPT = """为以下漫画分镜重新生成「{field_name}」字段内容：

剧情：{scene_description}
镜头：{shot_type}
情感：{emotion}
风格规则：{video_style}
输出画幅：{output_aspect_desc}
当前完整分镜数据：{frame_json}

硬性声音要求：必须包含至少一句台词（「」）、人声状态、环境音、特效音；禁止背景音乐/配乐/BGM。

只输出新的{field_name}内容文本，不要JSON包装，不要多余说明。"""

FIELD_NAMES = {
    "narrative": "叙事命题",
    "cinematography": "镜头语言",
    "lighting_art": "光影美术",
    "performance": "表演调度",
    "sound_design": "声音设计",
    "tech_params": "技术参数",
    "style_ref": "风格锚定",
    "full_prompt": "完整提示词"
}

REQUIRED_VP_FIELDS = ["narrative", "cinematography", "lighting_art", "performance", "sound_design", "tech_params", "style_ref", "full_prompt"]

def ensure_vp_fields(vp: dict) -> dict:
    """确保video_prompt包含全部7要素，缺失的用占位符填充"""
    for field in REQUIRED_VP_FIELDS:
        if not vp.get(field):
            vp[field] = f"[{FIELD_NAMES.get(field, field)} - 待生成]"
    return vp


def regex_extract_frames(text: str, frame_seq: int = 1) -> list:
    """从截断的JSON文本中用正则抢救已完整的frames"""
    import re
    frames = []
    pattern = re.compile(
        r'\{\s*"id"\s*:\s*"([^"]+)".*?"chapter"\s*:\s*"([^"]*)".*?"scene_description"\s*:\s*"([^"]{5,200})".*?"shot_type"\s*:\s*"([^"]+)"',
        re.DOTALL
    )
    for m in pattern.finditer(text):
        frames.append({
            "id": m.group(1),
            "chapter": m.group(2),
            "scene_description": m.group(3),
            "shot_type": m.group(4),
            "sequence": frame_seq + len(frames),
            "emotion": "",
            "characters_involved": [],
            "scene_id": "",
            "video_prompt": ensure_vp_fields({})
        })
    return frames


async def generate_storyboard(story_text: str, assets: dict, api_key: str, video_style: str = "", provider: str = None, model_name: str = None, visual_style: str = "", sound_style: str = "", video_model: str = None, output_aspect_desc: str = "16:9 横屏（1920x1080）") -> dict:
    """按章节分批生成分镜，每次生成一章，避免JSON截断"""
    import re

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

    print(f"[分镜storyboard] 章节数={len(chapters)}")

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

        frames = []
        last_text = ""
        # 构建含视觉+声音设定的system prompt
        extra_style = "\n".join(filter(None, [visual_style.strip(), sound_style.strip()]))
        effective_sb_system = (extra_style + "\n\n" + STORYBOARD_SYSTEM) if extra_style else STORYBOARD_SYSTEM

        for attempt in range(2):
            try:
                # 尝试使用结构化输出
                storyboard_output: StoryboardOutput = await chat_structured(
                    api_key,
                    effective_sb_system,
                    prompt,
                    response_model=StoryboardOutput,
                    max_tokens=5000,
                    provider=provider,
                    model_name=model_name
                )
                frames = [frame.dict() for frame in storyboard_output.frames]
                print(f"[分镜] 第{ch_idx+1}章 attempt={attempt} 结构化输出成功 frames={len(frames)}")
                break
            except Exception as e:
                print(f"[分镜] 第{ch_idx+1}章 attempt={attempt} 结构化输出失败，回退到旧方法: {e}")
                try:
                    text = await chat(api_key, effective_sb_system, prompt, max_tokens=5000, provider=provider, model_name=model_name)
                    last_text = text
                    print(f"[分镜] 第{ch_idx+1}章 attempt={attempt} text_len={len(text)} text_head={text[:80].replace(chr(10),' ')}")
                    result = json.loads(clean_json(text))
                    frames = result.get("frames", [])
                    print(f"[分镜] 第{ch_idx+1}章 解析成功 frames={len(frames)}")
                    break
                except Exception as e2:
                    print(f"[分镜] 第{ch_idx+1}章 attempt={attempt} 旧方法失败: {e2}")
                    if last_text:
                        frames = regex_extract_frames(last_text, frame_seq)
                        print(f"[分镜] 第{ch_idx+1}章 正则兜底 frames={len(frames)}")
                    if frames:
                        break

        if not frames:
            print(f"[分镜] 第{ch_idx+1}章彻底失败，跳过")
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

    print(f"[分镜] 全部完成 total_frames={len(all_frames)}")
    return {"total_frames": len(all_frames), "frames": all_frames}


async def regenerate_storyboard_item(storyboard: dict, frame_id: str, field: str, api_key: str, video_style: str = "", provider: str = None, model_name: str = None, visual_style: str = "", sound_style: str = "", output_aspect_desc: str = "16:9 横屏（1920x1080）") -> dict:
    frame = next((f for f in storyboard["frames"] if f["id"] == frame_id), None)
    if not frame:
        return {}

    if field in ["full_prompt", "video_prompt"]:
        prompt = REGEN_FRAME_PROMPT.format(
            scene_description=frame.get("scene_description", ""),
            shot_type=frame.get("shot_type", ""),
            emotion=frame.get("emotion", ""),
            video_style=video_style or "默认动漫风格",
            output_aspect_desc=output_aspect_desc,
        )
        extra_style = "\n".join(filter(None, [visual_style.strip(), sound_style.strip()]))
        effective_sb_system = (extra_style + "\n\n" + STORYBOARD_SYSTEM) if extra_style else STORYBOARD_SYSTEM
        try:
            # 尝试使用结构化输出
            video_prompt_model: VideoPrompt = await chat_structured(
                api_key,
                effective_sb_system,
                prompt,
                response_model=VideoPrompt,
                max_tokens=2000,
                provider=provider,
                model_name=model_name
            )
            vp = video_prompt_model.dict()
        except Exception as e:
            print(f"[分镜] 重新生成 video_prompt 结构化输出失败，回退到旧方法: {e}")
            text = await chat(api_key, effective_sb_system, prompt, max_tokens=2000, provider=provider, model_name=model_name)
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
        text = await chat(api_key, STORYBOARD_SYSTEM, prompt, max_tokens=500, provider=provider, model_name=model_name)
        return {field: text.strip()}
