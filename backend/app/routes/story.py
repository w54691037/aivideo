import asyncio
import json

from fastapi import File, Form, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from app.context import app
from app.core.pipeline_events import publish_pipeline_event
from app.helpers.project_ops import _get_model_config, _get_project_settings
from app.helpers.settings_ops import migrate_project_data
from modules.ai_client import chat, chat_stream, clean_json
from modules.file_manager import (
    create_project,
    get_settings,
    get_story,
    save_assets,
    save_story,
    save_storyboard,
)
from modules.story import (
    ADAPT_PROMPT,
    _sanitize_adapted,
    adapt_chapters_task,
    continue_story,
    generate_story,
)
from modules.task_queue import task_queue
from modules.resource_library_manager import async_sync_resource_library as sync_resource_library

# ════════════════════════════════════════════════════
# 上传剧本
# ════════════════════════════════════════════════════

def _extract_text_from_file(filename: str, file_bytes: bytes) -> str:
    ext = filename.rsplit(".", 1)[-1].lower()
    if ext == "txt":
        for enc in ("utf-8", "gbk", "gb2312", "utf-16"):
            try:
                return file_bytes.decode(enc)
            except Exception:
                continue
        return file_bytes.decode("utf-8", errors="replace")
    elif ext == "docx":
        import docx, io
        doc = docx.Document(io.BytesIO(file_bytes))
        return "\n".join(p.text for p in doc.paragraphs if p.text.strip())
    elif ext == "pdf":
        import pypdf, io
        reader = pypdf.PdfReader(io.BytesIO(file_bytes))
        return "\n".join(p.extract_text() or "" for p in reader.pages)
    else:
        raise HTTPException(400, f"不支持的文件格式：{ext}，请上传 txt / docx / pdf")


CHAPTER_SPLIT_PROMPT = """请分析以下剧本，识别章节结构。

要求：
1. 识别章节边界（"第X章"、"第X集"、"Chapter X"、明显段落分隔等）
2. 如无明显分割，按情节节点自动划分，每章建议800-3000字
3. 提取整部作品标题（无则根据内容自拟，10字以内）
4. 提取整体简介（2-3句话，100字以内）
5. 识别题材（玄幻/都市/科幻/古风/悬疑/热血/恋爱/末世/其他）

只输出JSON，不要包含章节正文内容，格式如下：
{
  "title": "作品标题",
  "genre": "题材",
  "synopsis": "简介",
  "chapters": [
    {"index": 1, "title": "章节标题", "start_marker": "章节开头的前20个字（用于定位）"}
  ]
}

剧本内容：
"""


def _split_chapters_by_markers(raw_text: str, chapters_meta: list) -> list:
    """根据 AI 返回的 start_marker 在原文中定位章节边界，切割出各章内容。"""
    if not chapters_meta:
        return []

    boundaries = []
    search_start = 0
    for ch in chapters_meta:
        marker = (ch.get("start_marker") or "").strip()[:30]
        if marker:
            pos = raw_text.find(marker, search_start)
            if pos == -1:
                # 模糊匹配：取前10字
                pos = raw_text.find(marker[:10], search_start)
            if pos != -1:
                boundaries.append(pos)
                search_start = pos + 1
                continue
        # 找不到 marker，均分兜底
        boundaries.append(None)

    # 填补找不到的边界（均分）
    total = len(raw_text)
    n = len(chapters_meta)
    for i, b in enumerate(boundaries):
        if b is None:
            boundaries[i] = total * i // n

    result = []
    for i, ch in enumerate(chapters_meta):
        start = boundaries[i]
        end = boundaries[i + 1] if i + 1 < len(boundaries) else len(raw_text)
        content = raw_text[start:end].strip()
        result.append({
            "index": ch.get("index", i + 1),
            "title": ch.get("title", f"第{i+1}章"),
            "content": content,
        })
    return result


@app.post("/api/story/upload-script")
async def upload_script(
    file: UploadFile = File(...),
    project_id: str = Form(""),
    project_name: str = Form(""),
    api_key: str = Form(""),
    model_name: str = Form(""),
    base_url: str = Form(""),
    upload_mode: str = Form("replace"),  # "replace" | "append"
):
    file_bytes = await file.read()
    try:
        raw_text = _extract_text_from_file(file.filename or "file.txt", file_bytes)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(400, f"文件解析失败：{str(e)}")

    if not raw_text.strip():
        raise HTTPException(400, "文件内容为空")

    if not api_key or not api_key.strip():
        raise HTTPException(400, "请先在「模型配置」中填写文本模型 API Key，再上传剧本")

    # 从项目设置读取模型配置作为降级
    try:
        mc = _get_model_config(project_id, api_key)
        provider = mc.get("provider")
        fallback_model = mc.get("model_name")
        fallback_base = mc.get("base_url")
    except Exception:
        provider = None
        fallback_model = None
        fallback_base = None

    model_name = model_name.strip() or fallback_model or None
    base_url = base_url.strip().rstrip("/") or fallback_base or None

    MAX_CHARS = 30000
    truncated = len(raw_text) > MAX_CHARS
    text_for_ai = raw_text[:MAX_CHARS] if truncated else raw_text

    # 只让 AI 做结构分析（输出章节标题+定位标记），不要求输出正文
    # 这样 AI 输出量很小，不会被 max_tokens 截断
    try:
        ai_text = await chat(
            api_key,
            "你是专业的剧本编辑，输出必须是合法JSON，不包含任何其他内容。",
            CHAPTER_SPLIT_PROMPT + text_for_ai,
            max_tokens=4000,
            model_name=model_name or None,
            base_url=base_url or None,
            provider=provider,
        )
        structure = json.loads(clean_json(ai_text))
    except Exception as e:
        raise HTTPException(500, f"AI 解析失败：{str(e)}")

    chapters_meta = structure.get("chapters", [])
    if not chapters_meta:
        raise HTTPException(500, "AI 未能识别出任何章节")

    # 用 marker 在原文中定位，切割出各章实际内容
    chapters = _split_chapters_by_markers(raw_text, chapters_meta)

    title = structure.get("title", "未命名剧本")
    for i, ch in enumerate(chapters):
        ch.setdefault("index", i + 1)

    full_text = f"《{title}》\n\n" + "".join(
        f"第{ch['index']}章 {ch.get('title', '')}\n\n{ch.get('content', '')}\n\n"
        for ch in sorted(chapters, key=lambda c: c.get("index", 0))
    )

    if not project_id or not project_id.strip():
        raise HTTPException(400, "请先选择或创建项目，再上传剧本")
    project_id = project_id.strip()
    migrate_project_data(project_id)

    added_count = len(chapters)
    skipped_count = 0

    if upload_mode == "append":
        existing = get_story(project_id) or {}
        existing_chapters = existing.get("chapters", [])
        existing_indices = {int(ch.get("index", 0)) for ch in existing_chapters}

        new_chapters = [ch for ch in chapters if int(ch.get("index", 0)) not in existing_indices]
        skipped_count = len(chapters) - len(new_chapters)
        added_count = len(new_chapters)

        merged = existing_chapters + new_chapters
        merged.sort(key=lambda c: c.get("index", 0))

        merged_full_text = f"《{existing.get('title', title)}》\n\n" + "".join(
            f"第{ch['index']}章 {ch.get('title', '')}\n\n{ch.get('content', '')}\n\n"
            for ch in merged
        )

        story_obj = {
            **existing,
            "chapters": merged,
            "full_text": merged_full_text,
            "total_chapters_plan": max(existing.get("total_chapters_plan", 0), len(merged)),
            "truncated": truncated,
        }
    else:
        story_obj = {
            "title": title,
            "genre": structure.get("genre", "其他"),
            "synopsis": structure.get("synopsis", ""),
            "chapters": chapters,
            "full_text": full_text,
            "total_chapters_plan": len(chapters),
            "source": "uploaded",
            "original_filename": file.filename,
            "truncated": truncated,
        }

    name = (project_name.strip() or title)[:40]
    project_meta = {"id": project_id, "name": name}
    save_story(project_id, story_obj)
    # 发布管道事件
    await publish_pipeline_event(project_id, "text-import", "completed", "剧本文件上传完成")
    await publish_pipeline_event(project_id, "story", "completed", "剧本导入完成")
    await publish_pipeline_event(project_id, "asset-library", "pending", "等待素材入库")

    return {
        "project": project_meta,
        "story": story_obj,
        "truncated": truncated,
        "chapter_count": len(story_obj["chapters"]),
        "added_count": added_count,
        "skipped_count": skipped_count,
        "upload_mode": upload_mode,
    }


# ════════════════════════════════════════════════════
# 剧本生成（流式 SSE）
# ════════════════════════════════════════════════════

class StoryRequest(BaseModel):
    project_id: str
    genre: str
    theme: str
    outline: str
    chapters: int = 3
    total_chapters: int = 20
    api_key: str


@app.post("/api/story/generate")
async def story_generate(req: StoryRequest):
    """非流式版本（保持向后兼容）。"""
    settings = get_settings(req.project_id)
    mc = settings.get("model_config", {})
    api_key = mc.get("api_key") or req.api_key
    ps = settings.get("project_settings", {})
    global_settings = settings.get("global_settings", {}) if isinstance(settings.get("global_settings"), dict) else {}
    ai_model = global_settings.get("ai_model", {}) if isinstance(global_settings.get("ai_model"), dict) else {}
    text_base_url = str(ai_model.get("text_base_url") or "").strip().rstrip("/") or None

    result = await generate_story(
        genre=req.genre, theme=req.theme, outline=req.outline,
        chapters=req.chapters, total_chapters=req.total_chapters,
        api_key=api_key, provider=mc.get("provider"), model_name=mc.get("model_name"),
        world_setting=ps.get("world_setting", ""),
        base_url=text_base_url,
    )
    save_story(req.project_id, result)
    # 清除旧的素材和分镜
    save_assets(req.project_id, {})
    await sync_resource_library(req.project_id, assets={})
    save_storyboard(req.project_id, {})
    # 发布管道事件
    await publish_pipeline_event(req.project_id, "story", "completed", "剧本生成完成")
    await publish_pipeline_event(req.project_id, "assets", "pending", "素材已重置")
    await publish_pipeline_event(req.project_id, "asset-library", "pending", "资产库已重置")
    await publish_pipeline_event(req.project_id, "storyboard", "pending", "分镜已重置")
    return result


@app.get("/api/story/generate-stream")
async def story_generate_stream(
    project_id: str,
    genre: str,
    theme: str,
    outline: str,
    chapters: int = 3,
    total_chapters: int = 20,
    api_key: str = "",
):
    """
    流式剧本生成（SSE）。
    前端监听 data: {...} 事件，type 字段区分消息类型：
      chapter_start  → {"type": "chapter_start", "index": 1}
      chunk          → {"type": "chunk", "text": "..."}
      chapter_done   → {"type": "chapter_done", "chapter": {...}}
      done           → {"type": "done", "story": {...}}
      error          → {"type": "error", "message": "..."}
    """
    settings = get_settings(project_id)
    mc = settings.get("model_config", {})
    _api_key = mc.get("api_key") or api_key
    ps = settings.get("project_settings", {})
    world_setting = ps.get("world_setting", "")
    global_settings = settings.get("global_settings", {}) if isinstance(settings.get("global_settings"), dict) else {}
    ai_model = global_settings.get("ai_model", {}) if isinstance(global_settings.get("ai_model"), dict) else {}
    text_base_url = str(ai_model.get("text_base_url") or "").strip().rstrip("/") or None

    from modules.story import STORY_SYSTEM, STORY_PROMPT, _generate_one_chapter

    async def event_gen():
        all_chapters = []
        meta = {"title": f"{theme}的故事", "synopsis": outline}
        effective_system = (
            (world_setting.strip() + "\n\n" + STORY_SYSTEM)
            if world_setting and world_setting.strip()
            else STORY_SYSTEM
        )

        try:
            for ch_idx in range(chapters):
                ch_num = ch_idx + 1
                is_first = ch_idx == 0

                yield f"data: {json.dumps({'type': 'chapter_start', 'index': ch_num}, ensure_ascii=False)}\n\n"

                if is_first:
                    from modules.story import STORY_PROMPT as _SP
                    prompt = _SP.format(
                        genre=genre, theme=theme, outline=outline,
                        chapters=1, total_chapters=total_chapters,
                    )
                else:
                    prev = all_chapters[-1]
                    prompt = (
                        f"继续创作漫画《{meta.get('title','')}》第{ch_num}章。\n\n"
                        f"题材：{genre}，主题：{theme}\n"
                        f"上一章结尾摘要：{prev['content'][-300:]}\n\n"
                        f"请只输出JSON：\n"
                        f'{{"chapters": [{{"index": {ch_num}, "title": "章节标题", "content": "剧情内容，800字以上"}}]}}'
                    )

                # 流式接收文本
                accumulated = ""
                async for chunk in chat_stream(
                    _api_key, effective_system, prompt,
                    max_tokens=5000,
                    provider=mc.get("provider"),
                    model_name=mc.get("model_name"),
                    base_url=text_base_url,
                ):
                    accumulated += chunk
                    yield f"data: {json.dumps({'type': 'chunk', 'text': chunk}, ensure_ascii=False)}\n\n"

                # 解析章节
                try:
                    result = json.loads(clean_json(accumulated))
                    if is_first:
                        for k, v in result.items():
                            if k != "chapters":
                                meta[k] = v
                    chs = result.get("chapters") or ([result] if result.get("index") else [])
                    ch = chs[0] if chs else {"index": ch_num, "title": f"第{ch_num}章", "content": "（生成失败）"}
                except Exception:
                    ch = {"index": ch_num, "title": f"第{ch_num}章", "content": accumulated or "（生成失败）"}

                ch["index"] = ch_num
                ch.setdefault("ending_note", "")
                all_chapters.append(ch)
                yield f"data: {json.dumps({'type': 'chapter_done', 'chapter': ch}, ensure_ascii=False)}\n\n"

            # 构建完整结果并保存
            for i, ch in enumerate(all_chapters):
                ch["index"] = i + 1
            full_text = f"《{meta.get('title', '')}》\n\n" + "".join(
                f"第{ch['index']}章 {ch['title']}\n\n{ch['content']}\n\n"
                for ch in all_chapters
            )
            story = {**meta, "chapters": all_chapters, "full_text": full_text,
                     "total_chapters_plan": total_chapters}
            save_story(project_id, story)
            save_assets(project_id, {})
            await sync_resource_library(project_id, assets={})
            save_storyboard(project_id, {})
            yield f"data: {json.dumps({'type': 'done', 'story': story}, ensure_ascii=False)}\n\n"
            # 异步发布管道事件，不阻塞流
            asyncio.create_task(publish_pipeline_event(project_id, "story", "completed", "剧本生成完成"))
            asyncio.create_task(publish_pipeline_event(project_id, "assets", "pending", "素材已重置"))
            asyncio.create_task(publish_pipeline_event(project_id, "asset-library", "pending", "资产库已重置"))
            asyncio.create_task(publish_pipeline_event(project_id, "storyboard", "pending", "分镜已重置"))

        except Exception as e:
            yield f"data: {json.dumps({'type': 'error', 'message': str(e)}, ensure_ascii=False)}\n\n"

    return StreamingResponse(event_gen(), media_type="text/event-stream")


# ── 续写 ──

class StoryContinueRequest(BaseModel):
    project_id: str
    count: int = 3
    api_key: str


@app.post("/api/story/continue")
async def story_continue(req: StoryContinueRequest):
    story = get_story(req.project_id)
    if not story:
        raise HTTPException(400, "请先生成剧本")
    mc = _get_model_config(req.project_id, req.api_key)
    ps = _get_project_settings(req.project_id)
    result = await continue_story(
        story, req.count, mc["api_key"],
        provider=mc["provider"], model_name=mc["model_name"], base_url=mc["base_url"],
        world_setting=ps["world_setting"],
    )
    story["chapters"] = result["all_chapters"]
    story["full_text"] = result["full_text"]
    save_story(req.project_id, story)
    return result


# ── 重新生成单章 ──

class RegenChapterRequest(BaseModel):
    project_id: str
    chapter_index: int
    api_key: str
    instruction: str = ""


@app.post("/api/story/regen-chapter")
async def story_regen_chapter(req: RegenChapterRequest):
    story = get_story(req.project_id)
    if not story:
        raise HTTPException(400, "请先生成剧本")
    chapters = story.get("chapters", [])
    mc = _get_model_config(req.project_id, req.api_key)

    target = next((ch for ch in chapters if ch["index"] == req.chapter_index), None)
    if not target:
        raise HTTPException(404, "章节不存在")

    prev_ch = next((ch for ch in chapters if ch["index"] == req.chapter_index - 1), None)
    next_ch = next((ch for ch in chapters if ch["index"] == req.chapter_index + 1), None)
    context = ""
    if prev_ch:
        context += f"上一章结尾（第{prev_ch['index']}章《{prev_ch['title']}》）：\n{prev_ch['content'][-300:]}\n\n"
    if next_ch:
        context += f"下一章开头（第{next_ch['index']}章《{next_ch['title']}》）：\n{next_ch['content'][:200]}\n\n"
    instruction_text = f"\n特别要求：{req.instruction}" if req.instruction else ""

    prompt = (
        f"请重新生成漫画《{story.get('title','')}》第{req.chapter_index}章。\n\n"
        f"{context}{instruction_text}\n\n"
        f"请只输出JSON：\n"
        f'{{"index": {req.chapter_index}, "title": "章节标题（10字以内）", "content": "详细剧情内容，800字以上"}}'
    )

    text = await chat(mc["api_key"], "你是专业漫画编剧。输出必须是合法JSON。",
                      prompt, max_tokens=6000,
                      provider=mc["provider"], model_name=mc["model_name"], base_url=mc["base_url"],
                      bypass_cache=True)
    new_ch = json.loads(clean_json(text))
    if "chapters" in new_ch:
        new_ch = new_ch["chapters"][0]
    new_ch["index"] = req.chapter_index

    replaced = False
    for i, ch in enumerate(chapters):
        if ch["index"] == req.chapter_index:
            chapters[i] = new_ch
            replaced = True
            break
    if not replaced:
        chapters.append(new_ch)
        chapters.sort(key=lambda c: c["index"])

    story["chapters"] = chapters
    story["full_text"] = f"《{story.get('title','')}》\n\n" + "".join(
        f"第{ch['index']}章 {ch['title']}\n\n{ch['content']}\n\n"
        for ch in sorted(chapters, key=lambda c: c["index"])
    )
    save_story(req.project_id, story)
    return new_ch


# ════════════════════════════════════════════════════
# 剧本提炼（TaskQueue）
# ════════════════════════════════════════════════════

DETECT_PROMPT = """请判断以下文本是「小说」还是「剧本」。
小说特征：有大量叙述性文字、心理描写、场景描写，对话占比较少。
剧本特征：以场景号开头，主要由人物对话和动作指令构成，叙述性文字极少。
只输出一个单词：小说 或 剧本"""


class DetectStoryTypeRequest(BaseModel):
    project_id: str
    api_key: str


@app.post("/api/story/detect-type")
async def detect_story_type(req: DetectStoryTypeRequest):
    story = get_story(req.project_id)
    if not story:
        raise HTTPException(400, "请先生成或上传剧本")
    mc = _get_model_config(req.project_id, req.api_key)
    sample = story.get("full_text", "")[:2000]
    result = await chat(
        mc["api_key"],
        "你是文学编辑，判断文体类型。只输出「小说」或「剧本」两个字之一。",
        DETECT_PROMPT + "\n\n" + sample,
        max_tokens=10, provider=mc["provider"], model_name=mc["model_name"], base_url=mc["base_url"],
    )
    story_type = "剧本" if "剧本" in result else "小说"
    story["story_type"] = story_type
    save_story(req.project_id, story)
    return {"story_type": story_type}


class AdaptChapterRequest(BaseModel):
    project_id: str
    chapter_index: int
    api_key: str


@app.post("/api/story/adapt-chapter")
async def adapt_chapter(req: AdaptChapterRequest):
    """单章提炼（同步，快速）。"""
    story = get_story(req.project_id)
    if not story:
        raise HTTPException(400, "请先生成或上传剧本")
    mc = _get_model_config(req.project_id, req.api_key)
    chapters = story.get("chapters", [])
    ch = next((c for c in chapters if c["index"] == req.chapter_index), None)
    if not ch:
        raise HTTPException(404, "章节不存在")

    original = ch.get("original_content") or ch.get("content", "")
    prompt = ADAPT_PROMPT.format(content=original[:3000])
    adapted = await chat(
        mc["api_key"],
        "你是专业影视剧本改编师，擅长将小说改写为标准影视剧本格式。",
        prompt, max_tokens=4000,
        provider=mc["provider"], model_name=mc["model_name"], base_url=mc["base_url"],
        bypass_cache=True,
    )
    cleaned = _sanitize_adapted(adapted)
    ch["original_content"] = original
    ch["adapted_script"] = cleaned
    ch["is_adapted"] = True
    save_story(req.project_id, story)
    return {"chapter_index": req.chapter_index, "adapted_script": cleaned}


class AdaptAllRequest(BaseModel):
    project_id: str
    api_key: str


@app.post("/api/story/adapt-all-chapters")
async def adapt_all_chapters(req: AdaptAllRequest):
    """
    批量提炼：提交到任务队列，立即返回 task_id。
    前端通过 /api/tasks/{task_id}/stream 订阅进度。
    """
    story = get_story(req.project_id)
    if not story:
        raise HTTPException(400, "请先生成或上传剧本")
    mc = _get_model_config(req.project_id, req.api_key)
    chapters = story.get("chapters", [])

    async def _task_fn(task):
        _story = get_story(req.project_id)

        async def on_chapter_done(chapter_index: int, adapted_script: str):
            s = get_story(req.project_id)
            if not s:
                return
            for ch in s.get("chapters", []):
                if ch["index"] == chapter_index:
                    ch["adapted_script"] = adapted_script
                    ch["is_adapted"] = True
                    break
            save_story(req.project_id, s)

        return await adapt_chapters_task(
            task=task,
            project_id=req.project_id,
            chapters=_story.get("chapters", []),
            api_key=mc["api_key"],
            provider=mc["provider"],
            model_name=mc["model_name"],
            base_url=mc["base_url"],
            on_chapter_done=on_chapter_done,
        )

    task = task_queue.submit(
        name=f"批量提炼：{story.get('title', '')}",
        coro_fn=_task_fn,
        total=len(chapters),
        project_id=req.project_id,
    )
    return {"task_id": task.task_id, "total": len(chapters)}
