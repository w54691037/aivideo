"""Storyboard prompts, models, and shared helpers."""
import logging
import re
from pydantic import BaseModel, Field
from typing import List, Optional

from modules.cinematic_knowledge import CINEMATIC_KNOWLEDGE, MANDATORY_CAMERA_MOVEMENT

logger = logging.getLogger(__name__)


# ── Pydantic 模型 ──

class VideoPrompt(BaseModel):
    full_prompt: str
    en_prompt: Optional[str] = None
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

class ChapterFrameItem(BaseModel):
    id: str = ""
    sequence: int = 1
    chapter: str = ""
    scene_description: str = ""
    video_prompt: VideoPrompt = Field(default_factory=lambda: VideoPrompt(full_prompt=""))
    duration: Optional[str] = None
    is_key_frame: bool = False
    characters_involved: List[str] = Field(default_factory=list)
    scene_id: str = ""
    shot_type: str = ""
    emotion: str = ""

class ChapterFramesOutput(BaseModel):
    frames: List[ChapterFrameItem] = Field(default_factory=list)
    chapter_ending_state: str = ""

class StoryboardPlanChapter(BaseModel):
    chapter_index: int
    chapter_title: str
    frame_count: int = 4
    key_frames: List[str] = Field(default_factory=list)
    emotion_arc: str = ""
    pacing: str = "normal"

class StoryboardPlan(BaseModel):
    total_frames_estimate: int = 0
    pacing_note: str = ""
    chapters: List[StoryboardPlanChapter] = Field(default_factory=list)

class SingleFrameOutput(BaseModel):
    id: str = ""
    sequence: int = 1
    chapter: str = ""
    scene_description: str = ""
    video_prompt: VideoPrompt = Field(default_factory=lambda: VideoPrompt(full_prompt=""))
    duration: Optional[str] = None
    is_key_frame: bool = False
    characters_involved: List[str] = Field(default_factory=list)
    scene_id: str = ""
    shot_type: str = ""
    emotion: str = ""


# ── 系统提示 ──

STORYBOARD_SYSTEM = f"""你是专业的漫画分镜师和视频导演，精通将文字剧本转化为视觉分镜，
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
- 严禁背景音乐/配乐/BGM/纯音乐；若风格规则提到音乐，必须改写为台词、人声、环境音、特效音

{CINEMATIC_KNOWLEDGE}
{MANDATORY_CAMERA_MOVEMENT}"""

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


# ── 共享辅助函数 ──

def ensure_vp_fields(vp: dict) -> dict:
    """确保video_prompt包含全部7要素，缺失的用占位符填充"""
    for field in REQUIRED_VP_FIELDS:
        if not vp.get(field):
            vp[field] = f"[{FIELD_NAMES.get(field, field)} - 待生成]"
    return vp


def regex_extract_frames(text: str, frame_seq: int = 1) -> list:
    """从截断的JSON文本中用正则抢救已完整的frames"""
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


def _with_knowledge_context(prompt: str, knowledge_context: str) -> str:
    if not knowledge_context:
        return prompt
    return f"{prompt}\n\n【知识库召回参考】\n{knowledge_context}"


# ── V2 规划 + 生成提示词 ──

PLAN_SYSTEM_V2 = """你是专业漫剧分镜导演，负责在正式生成提示词之前，先制定全片分镜规划方案。
规划阶段的任务是：看清全局，合理分配节奏，标出关键镜头。
输出必须是合法JSON，不包含任何其他内容。"""

PLAN_PROMPT_V2 = """请为以下漫剧剧本制定分镜规划方案。

剧本标题：{title}
总章节数：{chapter_count}
项目风格基线：{visual_style}

角色列表：
{characters}

场景列表：
{scenes}

各章节摘要：
{chapters_summary}

请输出分镜规划JSON：
{{
  "total_frames_estimate": 预计总镜头数（整数）,
  "pacing_note": "整体节奏说明，50字以内",
  "chapters": [
    {{
      "chapter_index": 1,
      "chapter_title": "章节标题",
      "frame_count": 该章建议镜头数（根据章节全文的情节密度和事件数量自行判断，不设固定上限，不要为了凑整数而压缩或虚增），
      "key_frames": ["关键镜头描述（每条15字以内）"],
      "emotion_arc": "本章情绪弧线，20字以内",
      "pacing": "slow|normal|fast"
    }}
  ]
}}"""

STORYBOARD_SYSTEM_V2 = """你是专业漫剧分镜导演，擅长将剧本转化为精准的视频生成提示词。

你必须严格遵守以下提示词写作规则（这是你的思考框架，不是输出格式）：
{template_content}

输出格式要求：
- video_prompt 是直接用于视频生成模型的提示词，中文，自然流动的段落，不要分项填表
- 全文必须使用中文，不要夹杂英文单词、英文缩写和英文标点
- en_prompt 是 video_prompt 的英文翻译版本，供用户在其他平台使用，语义与中文版完全一致
- 声音设计：每格必须包含可听见的人声台词（至少一句，用「」标注）、环境音、特效音；不写背景音乐/配乐/BGM

【角色外貌铁律】
参考图已经锁定了角色全部外貌信息。
因此：禁止在提示词中描述发型、发色、五官、服装、体型等外貌信息。
提示词只写动作、身体语言、镜头运动。

【分帧铁律】
每帧只描述一个连续的画面状态。
如果剧情包含多个独立事件（场景切换、动作转折、情绪突变），必须拆成多帧，不得用"然后""接着"连接塞进同一帧。
同一帧内禁止混用互斥风格词（如"写实"与"手绘"），风格描述必须统一。

【提示词写法铁律】
情绪和意图必须转化为可见的画面动作与身体语言，禁止以"镜头情绪核心是……""本帧核心是……"等标签句式开头。
不写导演意图，只写摄影机能拍到的东西。""" + "\n\n" + CINEMATIC_KNOWLEDGE + "\n" + MANDATORY_CAMERA_MOVEMENT

FRAME_PROMPT_V2 = """根据分镜规划，为以下章节生成具体的视频提示词。

【全局信息（所有镜头共用，提示词里不重复）】
项目风格基线：{visual_style}
统一画幅：{output_aspect_desc}
视频模型：{video_model_label}
素材引用规则：{model_reference_hint}

【本章规划】
章节：第{chapter_index}章《{chapter_title}》
建议镜头数：{frame_count}格
情绪弧线：{emotion_arc}
节奏：{pacing_label}
关键镜头：{key_frames}

【前一章结尾状态（衔接用）】
{prev_ending}

【本章剧情】
{chapter_text}

【角色（仅供理解剧情，禁止把外貌写入提示词）】
{characters}
→ 外貌由参考图全权负责，提示词只写动作和身体语言

【场景】
{scenes}

请严格按规划生成 {frame_count} 格分镜，每格提示词按规则思考后输出适合视频生成模型的提示词。

输出JSON（只输出JSON）：
{{
  "frames": [
    {{
      "id": "frame_001",
      "sequence": {seq_start},
      "chapter": "{chapter_title}",
      "scene_description": "给创作者看的场景说明，30字以内",
      "video_prompt": {{
        "full_prompt": "中文视频生成提示词，按模板规则思考后输出，禁止描述外貌，必须包含台词「」+人声+环境音+特效音，不写背景音乐",
        "en_prompt": "English translation of full_prompt, same content, for use on other platforms"
      }},
      "duration": "建议时长，如：5-8秒",
      "is_key_frame": false,
      "characters_involved": ["角色id"],
      "scene_id": "场景id或空字符串"
    }}
  ],
  "chapter_ending_state": "本章最后一格结束时的画面状态，30字以内，供下一章衔接用"
}}"""


# ── V3 逐帧生成提示词 ──

SINGLE_FRAME_PROMPT = """根据分镜规划，为以下章节生成第 {frame_index}/{frame_total} 格分镜。

【全局信息（所有镜头共用，提示词里不重复）】
项目风格基线：{visual_style}
统一画幅：{output_aspect_desc}
视频模型：{video_model_label}
素材引用规则：{model_reference_hint}

【本章规划】
章节：第{chapter_index}章《{chapter_title}》
情绪弧线：{emotion_arc}
节奏：{pacing_label}
本章关键镜头提示：{key_frames}
本章共 {frame_total} 格，当前生成第 {frame_index} 格

【前序帧摘要（衔接用）】
{prev_frames_summary}

【本章完整剧情】
{chapter_text}

【角色（仅供理解剧情，禁止把外貌写入提示词）】
{characters}
→ 外貌由参考图全权负责，提示词只写动作和身体语言

【场景】
{scenes}

只输出这一格的 JSON，不要输出其他内容：
{{
  "id": "ch{chapter_index}_f{frame_index}",
  "sequence": {seq_number},
  "chapter": "{chapter_title}",
  "scene_description": "给创作者看的场景说明，30字以内",
  "video_prompt": {{
    "full_prompt": "中文视频生成提示词，按模板规则，禁止描述外貌，必须包含台词「」+人声+环境音+特效音，不写背景音乐",
    "en_prompt": "English translation of full_prompt"
  }},
  "duration": "建议时长，如：5-8秒",
  "is_key_frame": false,
  "characters_involved": ["角色id"],
  "scene_id": "场景id或空字符串",
  "shot_type": "全景/中景/近景/特写/俯拍/仰拍",
  "emotion": "情感基调"
}}"""
