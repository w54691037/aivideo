import json
import re
from modules.ai_client import chat, clean_json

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


ENDING_NOTE_SYSTEM = """你是治愈系漫剧《光迹事务所》的创作者，正在为每集结尾写一句顾念的内心独白。
这句话将以画外音形式呈现，是顾念见证这集故事后的真实感受。

写这句话的规则：
1. 必须从「别人的故事」折射出「顾念自己的某种处境或感受」，不是对故事的总结
2. 语言接近普通人说话，不用华丽意象和过度修辞，一句话说完
3. 不说教，不升华，不给答案，留有余地让观众自己感受
4. 文艺但不矫情，有哲理但不像名人名言
5. 参考风格：「帮别人找回的，有时候也是自己丢失的。」

只输出这一句话，不要引号，不要任何其他内容。"""


async def generate_story(genre: str, theme: str, outline: str, chapters: int, total_chapters: int, api_key: str, provider: str = None, model_name: str = None, world_setting: str = "") -> dict:
    """
    分章生成剧本，每次只生成1章，避免任何token截断。
    首章同时生成标题/简介/角色等元信息。
    """
    import logging
    logger = logging.getLogger("story")

    all_chapters = []
    meta = {"title": f"{theme}的故事", "synopsis": outline, "characters_raw": [], "scenes_raw": []}

    for ch_idx in range(chapters):
        ch_num = ch_idx + 1
        is_first = (ch_idx == 0)

        if is_first:
            prompt = STORY_PROMPT.format(
                genre=genre, theme=theme, outline=outline,
                chapters=1, total_chapters=total_chapters
            )
        else:
            prev = all_chapters[-1]
            prompt = f"""继续创作漫画《{meta.get('title','')}》第{ch_num}章。

题材：{genre}，主题：{theme}
上一章结尾摘要：{prev['content'][-300:]}

请只输出JSON，格式如下：
{{
  "chapters": [
    {{"index": {ch_num}, "title": "章节标题", "content": "第{ch_num}章剧情内容，800字以上"}}
  ]
}}"""

        # 最多重试2次
        result = None
        last_text = ""
        for attempt in range(2):
            try:
                effective_system = (world_setting.strip() + "\n\n" + STORY_SYSTEM) if world_setting and world_setting.strip() else STORY_SYSTEM
                text = await chat(api_key, effective_system, prompt, max_tokens=5000, provider=provider, model_name=model_name)
                last_text = text
                logger.info(f"第{ch_num}章 attempt={attempt} text_len={len(text)}")
                result = json.loads(clean_json(text))
                break
            except Exception as e:
                logger.warning(f"第{ch_num}章 attempt={attempt} 解析失败: {e}, text[:200]={last_text[:200]}")
                if attempt == 1:
                    # 正则兜底
                    try:
                        # 尝试直接提取 index/title/content
                        m = re.search(
                            r'"index"\s*:\s*\d+.*?"title"\s*:\s*"([^"]{1,50})".*?"content"\s*:\s*"([\s\S]{80,})',
                            last_text, re.DOTALL
                        )
                        if m:
                            content = m.group(2)
                            # 截断到最后一个句号/引号
                            for end_char in ['。', '"', '」', '\n']:
                                idx = content.rfind(end_char)
                                if idx > 100:
                                    content = content[:idx+1]
                                    break
                            result = {"chapters": [{"index": ch_num, "title": m.group(1), "content": content}]}
                            logger.info(f"第{ch_num}章 正则兜底成功, content_len={len(content)}")
                    except Exception as e2:
                        logger.error(f"第{ch_num}章 正则兜底也失败: {e2}")

        if not result:
            logger.error(f"第{ch_num}章彻底失败，插入占位")
            all_chapters.append({"index": ch_num, "title": f"第{ch_num}章", "content": "（本章生成失败，请点「重新生成此章」）"})
            continue

        # 首章提取元信息
        if is_first:
            meta = {k: v for k, v in result.items() if k != "chapters"}
            if not meta.get("title"):
                meta["title"] = theme
            logger.info(f"首章 meta 提取: title={meta.get('title')}")

        # 提取章节内容，兼容直接返回对象或 chapters 列表两种格式
        chs = result.get("chapters") or []
        if not chs and result.get("index"):
            chs = [result]
        if chs:
            ch = chs[0]
            ch["index"] = ch_num
            # 生成本章结尾心得
            try:
                note_prompt = f"""这一集的故事内容摘要：
{ch.get('content','')[:600]}

根据这集的情感核心，写一句顾念的内心独白。"""
                note_text = await chat(api_key, ENDING_NOTE_SYSTEM, note_prompt, max_tokens=100, provider=provider, model_name=model_name)
                ch["ending_note"] = note_text.strip().strip('「」\u201c\u201d\u2018\u2019\'\"')
                logger.info(f"第{ch_num}章 ending_note: {ch['ending_note']}")
            except Exception as en_err:
                ch["ending_note"] = ""
                logger.warning(f"第{ch_num}章 ending_note 生成失败: {en_err}")
            all_chapters.append(ch)
            logger.info(f"第{ch_num}章 OK, content_len={len(ch.get('content',''))}")
        else:
            logger.error(f"第{ch_num}章 result有内容但提取chapters失败: {str(result)[:200]}")
            all_chapters.append({"index": ch_num, "title": f"第{ch_num}章", "content": "（本章生成失败，请点「重新生成此章」）", "ending_note": ""})

    # 重新确保index连续
    for i, ch in enumerate(all_chapters):
        ch["index"] = i + 1

    full_text = f"《{meta.get('title', '')}》\n\n"
    for ch in all_chapters:
        full_text += f"第{ch['index']}章 {ch['title']}\n\n{ch['content']}\n\n"

    return {
        **meta,
        "chapters": all_chapters,
        "full_text": full_text,
        "total_chapters_plan": total_chapters
    }


async def continue_story(existing_story: dict, count: int, api_key: str, provider: str = None, model_name: str = None, world_setting: str = "") -> dict:
    existing_chapters = existing_story.get("chapters", [])
    next_index = len(existing_chapters) + 1
    total_chapters = existing_story.get("total_chapters_plan", 20)
    after_count = len(existing_chapters) + count
    recent_chapters = existing_chapters[-2:] if len(existing_chapters) > 2 else existing_chapters
    chapters_text = ""
    for ch in recent_chapters:
        chapters_text += f"第{ch['index']}章《{ch['title']}》\n{ch['content'][:800]}...\n\n"
    prompt = CONTINUE_PROMPT.format(
        title=existing_story.get("title", ""),
        synopsis=existing_story.get("synopsis", ""),
        total_chapters=total_chapters,
        current_count=len(existing_chapters),
        after_count=after_count,
        existing_chapters=chapters_text,
        count=count,
        next_index=next_index
    )
    # 章节多时分批次，每次最多2章，避免JSON截断
    if count <= 2:
        effective_system = (world_setting.strip() + "\n\n" + CONTINUE_SYSTEM) if world_setting and world_setting.strip() else CONTINUE_SYSTEM
        text = await chat(api_key, effective_system, prompt, max_tokens=8000, provider=provider, model_name=model_name)
        try:
            result = json.loads(clean_json(text))
            new_chapters = result.get("chapters", [])
        except json.JSONDecodeError:
            # JSON截断时尝试提取已完成的章节
            import re
            matches = re.findall(r'\{[^{}]*"index"\s*:\s*\d+[^{}]*"title"[^{}]*"content"[^{}]*\}', text, re.DOTALL)
            new_chapters = []
            for m in matches:
                try:
                    new_chapters.append(json.loads(m))
                except:
                    pass
            if not new_chapters:
                raise ValueError(f"续写内容解析失败，请减少每次续写章节数后重试")
    else:
        # 分批次，每次1章
        new_chapters = []
        cur_chapters = existing_chapters
        for i in range(count):
            single_prompt = CONTINUE_PROMPT.format(
                title=existing_story.get("title", ""),
                synopsis=existing_story.get("synopsis", ""),
                total_chapters=total_chapters,
                current_count=len(cur_chapters),
                after_count=len(cur_chapters) + 1,
                existing_chapters="".join(f"第{ch['index']}章《{ch['title']}》\n{ch['content'][:600]}...\n\n" for ch in cur_chapters[-2:]),
                count=1,
                next_index=len(cur_chapters) + 1
            )
            t = await chat(api_key, effective_system, single_prompt, max_tokens=6000, provider=provider, model_name=model_name)
            r = json.loads(clean_json(t))
            batch = r.get("chapters", [])
            new_chapters.extend(batch)
            cur_chapters = cur_chapters + batch

    # 为新章节生成 ending_note
    for ch in new_chapters:
        if not ch.get("ending_note"):
            try:
                note_prompt = f"""这一集的故事内容摘要：
{ch.get('content','')[:600]}

根据这集的情感核心，写一句顾念的内心独白。"""
                note_text = await chat(api_key, ENDING_NOTE_SYSTEM, note_prompt, max_tokens=100, provider=provider, model_name=model_name)
                ch["ending_note"] = note_text.strip().strip('「」\u201c\u201d\u2018\u2019\'\\"')
            except:
                ch["ending_note"] = ""

    all_chapters = existing_chapters + new_chapters
    full_text = f"《{existing_story['title']}》\n\n"
    for ch in all_chapters:
        full_text += f"第{ch['index']}章 {ch['title']}\n\n{ch['content']}\n\n"
    return {"new_chapters": new_chapters, "all_chapters": all_chapters, "full_text": full_text}
