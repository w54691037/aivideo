import json
from pydantic import BaseModel, Field
from typing import List, Optional
from modules.ai_client import chat, clean_json, chat_structured

# ── Pydantic 模型 ──

class Character(BaseModel):
    id: str
    name: str
    role: str
    appearance: str
    personality: str
    first_appears: str
    chapter_indices: List[int] = Field(default_factory=list)  # 出现的章节序号列表

class Scene(BaseModel):
    id: str
    name: str
    type: str
    description: str
    mood: str
    appears_in: List[str]
    chapter_indices: List[int] = Field(default_factory=list)  # 出现的章节序号列表

class ExtractAssetsOutput(BaseModel):
    characters: List[Character]
    scenes: List[Scene]

class IncrementExtractOutput(BaseModel):
    characters: List[Character] = []
    scenes: List[Scene] = []

class CharacterState(BaseModel):
    state_id: str
    label: str
    appearance_delta: str
    full_appearance: str
    first_appears_chapter: int
    trigger: str
    is_default: bool = False

class CharacterStatesEntry(BaseModel):
    character_id: str
    character_name: str
    states: List[CharacterState]

class ExtractCharacterStatesOutput(BaseModel):
    character_states: List[CharacterStatesEntry]

# ── 系统提示 ──

EXTRACT_SYSTEM = """你是专业的漫画素材分析师，从剧本中精确提取角色和场景信息。
输出必须是合法JSON，不包含任何其他内容。"""

EXTRACT_PROMPT = """从以下漫画剧本中提取所有角色和场景信息：

{story_text}

请输出以下JSON格式：
{{
  "characters": [
    {{
      "id": "char_唯一标识（英文小写下划线）",
      "name": "角色名",
      "role": "主角/配角/反派等",
      "appearance": "外貌详细描述：年龄、身高、发型发色、眼睛、服装风格等",
      "personality": "性格描述",
      "first_appears": "首次出现章节",
      "chapter_indices": [出现的章节序号列表，整数数组，如 [1, 2, 5]]
    }}
  ],
  "scenes": [
    {{
      "id": "scene_唯一标识（英文小写下划线）",
      "name": "场景名",
      "type": "室内/室外/自然/城市等",
      "description": "场景详细描述：环境、氛围、时代背景、重要细节",
      "mood": "整体氛围：神秘/热血/温馨/压抑等",
      "appears_in": ["出现的章节标题列表"],
      "chapter_indices": [出现的章节序号列表，整数数组，如 [1, 3]]
    }}
  ]
}}"""

INCREMENT_EXTRACT_PROMPT = """以下是漫画剧本的新章节内容，请提取其中出现的【新角色】和【新场景】。

已有角色（不要重复提取）：{existing_chars}
已有场景（不要重复提取）：{existing_scenes}

新章节内容：
{new_chapters_text}

只提取上面未出现过的新角色和新场景，如果没有新增则返回空数组。

请输出以下JSON格式：
{{
  "characters": [...新角色，格式同上],
  "scenes": [...新场景，格式同上]
}}"""


# 修复问题12：移除 format() 中多余的 provider/model_name 参数
# 这两个参数不是 EXTRACT_PROMPT 模板中的占位符，会导致 KeyError
async def extract_assets(story_text: str, api_key: str, provider: str = None, model_name: str = None, base_url: str = None) -> dict:
    prompt = EXTRACT_PROMPT.format(story_text=story_text[:12000])
    try:
        structured = await chat_structured(
            api_key, EXTRACT_SYSTEM, prompt,
            response_model=ExtractAssetsOutput,
            max_tokens=8000, provider=provider, model_name=model_name, base_url=base_url,
        )
        return structured.model_dump()
    except Exception as e:
        # 回退到普通 chat + clean_json
        import logging
        logger = logging.getLogger(__name__)
        logger.warning(f"结构化提取失败，回退到普通解析: {e}")
        text = await chat(api_key, EXTRACT_SYSTEM, prompt, max_tokens=8000, provider=provider, model_name=model_name, base_url=base_url)
        return json.loads(clean_json(text))


async def extract_increment_assets(new_chapters: list, existing_assets: dict, api_key: str, provider: str = None, model_name: str = None, base_url: str = None) -> dict:
    """只提取新章节中的新增角色和场景"""
    existing_chars = [f"{c['name']}（{c['id']}）" for c in existing_assets.get("characters", [])]
    existing_scenes = [f"{s['name']}（{s['id']}）" for s in existing_assets.get("scenes", [])]

    new_text = ""
    for ch in new_chapters:
        new_text += f"第{ch['index']}章 {ch['title']}\n{ch['content']}\n\n"

    prompt = INCREMENT_EXTRACT_PROMPT.format(
        existing_chars="、".join(existing_chars) if existing_chars else "无",
        existing_scenes="、".join(existing_scenes) if existing_scenes else "无",
        new_chapters_text=new_text[:4000]
    )

    try:
        structured = await chat_structured(
            api_key, EXTRACT_SYSTEM, prompt,
            response_model=IncrementExtractOutput,
            max_tokens=3000, provider=provider, model_name=model_name, base_url=base_url,
        )
        return structured.model_dump()
    except Exception as e:
        # 回退到普通 chat + clean_json
        import logging
        logger = logging.getLogger(__name__)
        logger.warning(f"增量结构化提取失败，回退到普通解析: {e}")
        text = await chat(api_key, EXTRACT_SYSTEM, prompt, max_tokens=3000, provider=provider, model_name=model_name, base_url=base_url)
        return json.loads(clean_json(text))


CHARACTER_STATE_SYSTEM = """你是专业的漫画角色分析师，从剧本中识别角色的所有状态变化。
输出必须是合法JSON，不包含任何其他内容。"""

CHARACTER_STATE_PROMPT = """从以下漫画剧本章节中，识别所有角色的外观状态变化：

已有角色列表：
{characters}

章节内容：
{chapters_text}

请提取每个角色在这些章节中出现的所有外观状态变化（着装、发型、伤痕、污渍、特殊状态等视觉变化）。

输出JSON格式：
{{
  "character_states": [
    {{
      "character_id": "角色id",
      "character_name": "角色名",
      "states": [
        {{
          "state_id": "state_唯一标识（英文小写下划线）",
          "label": "状态简短描述（中文，10字内，如：默认/校服、便服、咖啡渍校服）",
          "appearance_delta": "与默认外貌的差异描述（中文，说明变化了什么）",
          "full_appearance": "该状态下完整外貌描述（中文）",
          "first_appears_chapter": 首次出现的章节序号,
          "trigger": "触发这个状态变化的剧情事件（中文，简短）",
          "is_default": false
        }}
      ]
    }}
  ]
}}

注意：
- 每个角色必须包含一个is_default=true的默认状态
- 只提取视觉上有明显差异的状态变化
- 短暂出现（1个镜头内）的微小变化也要列出，让用户决定是否需要"""

async def extract_character_states(chapters: list, existing_assets: dict, api_key: str, provider: str = None, model_name: str = None, base_url: str = None) -> dict:
    """从指定章节中提取角色状态变化"""
    chars = existing_assets.get("characters", [])
    if not chars:
        return {"character_states": []}

    chars_desc = "\n".join([f"- {c['id']}: {c['name']}（{c.get('appearance', '')}）" for c in chars])

    chapters_text = ""
    for ch in chapters:
        chapters_text += f"第{ch['index']}章《{ch['title']}》\n{ch['content']}\n\n"

    prompt = CHARACTER_STATE_PROMPT.format(
        characters=chars_desc,
        chapters_text=chapters_text[:5000]
    )

    try:
        structured = await chat_structured(
            api_key, CHARACTER_STATE_SYSTEM, prompt,
            response_model=ExtractCharacterStatesOutput,
            max_tokens=4000, provider=provider, model_name=model_name, base_url=base_url,
        )
        return structured.model_dump()
    except Exception as e:
        # 回退到普通 chat + clean_json
        import logging
        logger = logging.getLogger(__name__)
        logger.warning(f"角色状态结构化提取失败，回退到普通解析: {e}")
        text = await chat(api_key, CHARACTER_STATE_SYSTEM, prompt, max_tokens=4000, provider=provider, model_name=model_name, base_url=base_url)
        return json.loads(clean_json(text))
