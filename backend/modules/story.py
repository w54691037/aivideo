"""
剧本生成模块 v2
改动：
  - generate_story_stream()：流式逐章生成，配合 SSE 路由使用
  - generate_story()：保留原接口（内部调用流式实现聚合结果）
  - adapt_chapters_task()：批量提炼供任务队列调用，支持进度上报
"""

import json
import re
import logging
from pydantic import BaseModel, Field
from typing import List, Optional
from modules.ai_client import chat, clean_json, chat_structured
from modules.task_queue import Task

logger = logging.getLogger(__name__)

# ── Pydantic 模型 ──

class Chapter(BaseModel):
    index: int
    title: str
    content: str
    ending_note: Optional[str] = ""

class StoryFirstChapterOutput(BaseModel):
    title: str
    synopsis: str
    characters_raw: List[str]
    scenes_raw: List[str]
    chapters: List[Chapter]

class StoryContinueOutput(BaseModel):
    chapters: List[Chapter]

# ── 系统提示 ──

STORY_SYSTEM = """你是一位专业漫画编剧，擅长创作结构清晰、人物鲜明、情节紧凑的漫画剧本。
你的剧本需要：
1. 每章有明确的起承转合，字数不少于800字
2. 人物对话生动自然，格式为「角色名：「对话内容」」
3. 场景描述精确细腻，每个场景转换都要交代清楚
4. 情感张力强烈，每章结尾要有钩子吸引继续阅读
5. 动作描写要有画面感，方便后续绘制分镜

输出格式必须是合法的JSON，不要有任何多余内容。"""

STORY_PROMPT = """请根据以下设定创作漫画剧本第1章，同时输出作品基本信息：

题材：{genre}
主题：{theme}
大纲关键词：{outline}
作品总章节规划：{total_chapters}章

要求：
- 第1章内容800字以上，包含人物对话
- 场景描述有画面感，便于绘制
- 第1章结尾留悬念
- 这是总计{total_chapters}章的作品，第1章只是开篇，剧情节奏要合理

请输出以下JSON格式（严格按此格式，不要多余文字）：
{{
  "title": "作品标题",
  "synopsis": "整体简介（100字内）",
  "characters_raw": ["主角名及简要描述"],
  "scenes_raw": ["主要场景名及简要描述"],
  "chapters": [
    {{
      "index": 1,
      "title": "第1章标题",
      "content": "第1章详细剧情内容，800字以上"
    }}
  ]
}}"""

CONTINUE_SYSTEM = """你是一位专业漫画编剧，正在续写一部已有内容的漫画剧本。
续写要求：
1. 完全衔接已有剧情，人物性格行为保持一致
2. 每章不少于1500字，包含丰富对话
3. 推进主线剧情，引入新冲突或深化已有矛盾
4. 每章结尾留悬念
5. 注意整体节奏，根据总章节数合理安排剧情进度

输出格式必须是合法的JSON，不要有任何多余内容。"""

CONTINUE_PROMPT = """以下是已有的漫画剧本内容：

《{title}》
简介：{synopsis}
总章节规划：{total_chapters}章，当前已写{current_count}章，续写后将达到{after_count}章

最近章节内容（供衔接参考）：
{existing_chapters}

请在此基础上续写 {count} 个新章节，章节序号从 {next_index} 开始。

要求：
- 衔接已有剧情，不要重复已写内容
- 每章不少于1500字
- 根据总章节进度合理安排剧情节奏
- 结尾留钩子

请输出JSON格式：
{{
  "chapters": [
    {{
      "index": {next_index},
      "title": "章节标题",
      "content": "详细剧情内容，不少于1500字"
    }}
  ]
}}"""

ADAPT_PROMPT = """请将以下章节内容从「小说」格式改编为「影视剧本」格式。

改编规则：
1. 每个场景用【场景N】标题开头，注明室内/室外·时间·地点
2. 保留所有对话，格式为：人物名：（动作/状态）对话内容
3. 场景描述只写镜头能拍到的内容，去掉心理描写和叙述性文字
4. 动作用括号标注：（她走向窗边）
5. 保持原有情节和对话，不要删减关键内容
6. 只输出「改编后的剧本正文」，不要输出任何标题或说明

章节内容：
{content}

直接输出剧本内容："""


def _sanitize_adapted(text: str) -> str:
    t = (text or "").strip()
    if not t:
        return t
    m = re.search(r"(?:^|\n)\s*(?:影视剧本|剧本)(?:部分)?\s*[：:]\s*", t)
    if m:
        t = t[m.end():].strip()
    markers = ["【场景", "场景1", "INT.", "EXT."]
    first = -1
    for mk in markers:
        i = t.find(mk)
        if i != -1 and (first == -1 or i < first):
            first = i
    if first > 0 and ("原文" in t[:first] or "小说" in t[:first]):
        t = t[first:].strip()
    return t


# ── 单章生成（内部）──

async def _generate_one_chapter(
    ch_num: int,
    meta: dict,
    all_chapters: list,
    is_first: bool,
    genre: str,
    theme: str,
    outline: str,
    total_chapters: int,
    api_key: str,
    provider: str,
    model_name: str,
    world_setting: str,
    base_url: str = None,
) -> dict:
    if is_first:
        prompt = STORY_PROMPT.format(
            genre=genre, theme=theme, outline=outline,
            chapters=1, total_chapters=total_chapters,
        )
        response_model = StoryFirstChapterOutput
    else:
        prev = all_chapters[-1]
        prompt = (
            f"继续创作漫画《{meta.get('title','')}》第{ch_num}章。\n\n"
            f"题材：{genre}，主题：{theme}\n"
            f"上一章结尾摘要：{prev['content'][-300:]}\n\n"
            f"请只输出JSON，格式如下：\n"
            f'{{"chapters": [{{"index": {ch_num}, "title": "章节标题", "content": "第{ch_num}章剧情内容，800字以上"}}]}}'
        )
        response_model = StoryContinueOutput

    effective_system = (
        (world_setting.strip() + "\n\n" + STORY_SYSTEM)
        if world_setting and world_setting.strip()
        else STORY_SYSTEM
    )

    result = None
    last_text = ""
    for attempt in range(2):
        try:
            # 首先尝试使用 instructor 结构化输出
            structured = await chat_structured(
                api_key, effective_system, prompt,
                response_model=response_model,
                max_tokens=5000, provider=provider, model_name=model_name,
                base_url=base_url,
            )
            result = structured.model_dump()
            break
        except Exception as e1:
            logger.warning(f"第{ch_num}章 attempt={attempt} 结构化输出失败: {e1}")
            # 回退到普通 chat + clean_json
            try:
                text = await chat(
                    api_key, effective_system, prompt,
                    max_tokens=5000, provider=provider, model_name=model_name,
                    base_url=base_url,
                )
                last_text = text
                result = json.loads(clean_json(text))
                break
            except Exception as e2:
                logger.warning(f"第{ch_num}章 attempt={attempt} 普通解析失败: {e2}")
                if attempt == 1:
                    # 正则兜底
                    try:
                        m = re.search(
                            r'"title"\s*:\s*"([^"]{1,50})".*?"content"\s*:\s*"([\s\S]{80,})',
                            last_text, re.DOTALL,
                        )
                        if m:
                            content = m.group(2)
                            for ec in ["。", '"', "」", "\n"]:
                                idx = content.rfind(ec)
                                if idx > 100:
                                    content = content[: idx + 1]
                                    break
                            result = {
                                "chapters": [
                                    {"index": ch_num, "title": m.group(1), "content": content}
                                ]
                            }
                    except Exception:
                        pass

    if not result:
        return {
            "index": ch_num,
            "title": f"第{ch_num}章",
            "content": "（本章生成失败，请点「重新生成此章」）",
            "ending_note": "",
        }

    if is_first:
        for k, v in result.items():
            if k != "chapters":
                meta[k] = v

    chs = result.get("chapters") or []
    if not chs and result.get("index"):
        chs = [result]
    ch = chs[0] if chs else {"index": ch_num, "title": f"第{ch_num}章", "content": "（生成失败）"}
    ch["index"] = ch_num
    ch.setdefault("ending_note", "")
    return ch


# ── 公开：批量生成（返回完整结果，用于非流式调用）──

async def generate_story(
    genre: str,
    theme: str,
    outline: str,
    chapters: int,
    total_chapters: int,
    api_key: str,
    provider: str = None,
    model_name: str = None,
    world_setting: str = "",
    base_url: str = None,
) -> dict:
    all_chapters = []
    meta = {"title": f"{theme}的故事", "synopsis": outline}

    for ch_idx in range(chapters):
        ch_num = ch_idx + 1
        ch = await _generate_one_chapter(
            ch_num=ch_num, meta=meta, all_chapters=all_chapters,
            is_first=(ch_idx == 0), genre=genre, theme=theme,
            outline=outline, total_chapters=total_chapters,
            api_key=api_key, provider=provider, model_name=model_name,
            world_setting=world_setting, base_url=base_url,
        )
        all_chapters.append(ch)

    for i, ch in enumerate(all_chapters):
        ch["index"] = i + 1

    full_text = f"《{meta.get('title', '')}》\n\n"
    for ch in all_chapters:
        full_text += f"第{ch['index']}章 {ch['title']}\n\n{ch['content']}\n\n"

    return {**meta, "chapters": all_chapters, "full_text": full_text, "total_chapters_plan": total_chapters}


# ── 公开：续写 ──

async def continue_story(
    existing_story: dict,
    count: int,
    api_key: str,
    provider: str = None,
    model_name: str = None,
    world_setting: str = "",
) -> dict:
    existing_chapters = existing_story.get("chapters", [])
    next_index = len(existing_chapters) + 1
    total_chapters = existing_story.get("total_chapters_plan", 20)
    after_count = len(existing_chapters) + count

    recent = existing_chapters[-2:] if len(existing_chapters) > 2 else existing_chapters
    chapters_text = "".join(
        f"第{ch['index']}章《{ch['title']}》\n{ch['content'][:800]}...\n\n"
        for ch in recent
    )

    effective_system = (
        (world_setting.strip() + "\n\n" + CONTINUE_SYSTEM)
        if world_setting and world_setting.strip()
        else CONTINUE_SYSTEM
    )

    prompt = CONTINUE_PROMPT.format(
        title=existing_story.get("title", ""),
        synopsis=existing_story.get("synopsis", ""),
        total_chapters=total_chapters,
        current_count=len(existing_chapters),
        after_count=after_count,
        existing_chapters=chapters_text,
        count=count,
        next_index=next_index,
    )

    new_chapters = []
    text = ""
    try:
        # 首先尝试使用 instructor 结构化输出
        structured = await chat_structured(
            api_key, effective_system, prompt,
            response_model=StoryContinueOutput,
            max_tokens=8000, provider=provider, model_name=model_name,
        )
        new_chapters = structured.chapters
    except Exception as e1:
        logger.warning(f"续写结构化输出失败: {e1}")
        # 回退到普通 chat + clean_json
        try:
            text = await chat(api_key, effective_system, prompt, max_tokens=8000,
                              provider=provider, model_name=model_name)
            result = json.loads(clean_json(text))
            new_chapters = result.get("chapters", [])
        except json.JSONDecodeError:
            matches = re.findall(
                r'\{[^{}]*"index"\s*:\s*\d+[^{}]*"title"[^{}]*"content"[^{}]*\}',
                text, re.DOTALL,
            )
            for m in matches:
                try:
                    new_chapters.append(json.loads(m))
                except Exception:
                    pass
            if not new_chapters:
                raise ValueError("续写内容解析失败，请减少每次续写章节数后重试")

    for ch in new_chapters:
        ch.setdefault("ending_note", "")

    all_chapters = existing_chapters + new_chapters
    full_text = f"《{existing_story['title']}》\n\n"
    for ch in all_chapters:
        full_text += f"第{ch['index']}章 {ch['title']}\n\n{ch['content']}\n\n"

    return {
        "new_chapters": new_chapters,
        "all_chapters": all_chapters,
        "full_text": full_text,
    }


# ── 公开：批量提炼（供任务队列调用）──

async def adapt_chapters_task(
    task: Task,
    project_id: str,
    chapters: list,
    api_key: str,
    provider: str,
    model_name: str,
    on_chapter_done,
    base_url: str = None,
):
    """
    task：任务队列传入的 Task 对象，用于上报进度。
    on_chapter_done：每章完成后的回调，用于即时写入 story.json。
    """
    total = len(chapters)
    done = 0

    for ch in chapters:
        if ch.get("is_adapted"):
            done += 1
            task.update(progress=done, message=f"第{ch['index']}章已提炼（跳过）")
            continue

        original = ch.get("original_content") or ch.get("content", "")
        prompt = ADAPT_PROMPT.format(content=original[:3000])
        task.update(progress=done, message=f"正在提炼第{ch['index']}章《{ch['title']}》...")

        try:
            adapted = await chat(
                api_key,
                "你是专业影视剧本改编师，擅长将小说改写为标准影视剧本格式。",
                prompt,
                max_tokens=4000,
                provider=provider,
                model_name=model_name,
                base_url=base_url,
            )
            cleaned = _sanitize_adapted(adapted)
            ch["original_content"] = original
            ch["adapted_script"] = cleaned
            ch["is_adapted"] = True
            await on_chapter_done(ch["index"], cleaned)
        except Exception as e:
            logger.warning(f"章节 {ch['index']} 提炼失败: {e}")
            ch["adapt_error"] = str(e)

        done += 1
        task.update(progress=done, message=f"第{ch['index']}章完成（{done}/{total}）")

    return {"done": done, "total": total}
