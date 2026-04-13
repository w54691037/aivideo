"""
漫剧AI工作室 后端 v2
主要改动：
  1. 数据层：全面改用 file_manager v2（分文件存储）
  2. 流式输出：剧本生成 + 分镜生成支持 SSE
  3. 批量提炼：TaskQueue 后台执行，/api/tasks/{id} 查询进度
  4. 视频生成：submit 立即返回，/api/videos/poll/{task_id} 轮询
"""

from fastapi import FastAPI, HTTPException, UploadFile, File
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from typing import Optional
import re, os, json, asyncio, base64, mimetypes, uuid, logging
from datetime import datetime
from pathlib import Path
from urllib.parse import urlparse

# ── 模块导入 ──
from modules.story import (
    generate_story, continue_story, adapt_chapters_task,
    ADAPT_PROMPT, _sanitize_adapted,
)
from modules.extractor import extract_assets, extract_increment_assets
from modules.prompt_gen import generate_image_prompts, regenerate_single_prompt
from modules.storyboard import (
    generate_storyboard,
    regenerate_storyboard_item,
    plan_storyboard as plan_storyboard_v2,
    generate_storyboard_from_plan as generate_storyboard_from_plan_v2,
)
from modules.style_manager import get_image_style, get_video_style, DEFAULT_STYLE
from modules.video_model_adapter import (
    DEFAULT_VIDEO_MODEL, DEFAULT_OUTPUT_ASPECT,
    VIDEO_MODEL_PROFILES, OUTPUT_ASPECT_PROFILES,
    normalize_video_model, normalize_output_aspect,
    get_output_aspect_desc, get_output_aspect_image_size,
    get_v2_reference_hint, get_storyboard_ref_rules,
)
from modules.folder_manager import sync_asset_folders, get_folder_structure
from modules.file_manager import (
    list_projects, create_project, delete_project,
    get_project_data, save_project_data,
    get_meta, get_story, get_assets, get_storyboard, get_settings,
    get_video_results, save_story, save_assets, save_storyboard,
    save_settings, patch_settings, save_video_results,
    prepend_video_result, delete_video_result as fm_delete_video,
    list_project_images, save_image,
    _stem_to_slot,
)
from modules.task_queue import task_queue, TaskStatus
from modules.video_service import (
    submit_video_generation, get_video_task,
    url_to_data_uri,
)
from modules.ai_client import chat, chat_stream, clean_json

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="漫剧AI工作室", version="3.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

PROJECTS_DIR = Path("../projects")
PROJECTS_DIR.mkdir(exist_ok=True)
app.mount("/images", StaticFiles(directory=str(PROJECTS_DIR)), name="images")

TEMPLATES_DIR = Path(__file__).parent / "templates"
TEMPLATES_DIR.mkdir(exist_ok=True)


# ════════════════════════════════════════════════════
# 管道事件管理器（SSE 实时状态）
# ════════════════════════════════════════════════════

class PipelineEventManager:
    """管理每个项目的 SSE 管道事件订阅。"""

    def __init__(self):
        # project_id -> list of asyncio.Queue
        self._subscribers: dict[str, list[asyncio.Queue]] = {}
        self._lock = asyncio.Lock()

    async def subscribe(self, project_id: str) -> asyncio.Queue:
        """为指定项目创建订阅队列。"""
        q = asyncio.Queue(maxsize=128)
        async with self._lock:
            if project_id not in self._subscribers:
                self._subscribers[project_id] = []
            self._subscribers[project_id].append(q)
        logger.debug(f"PipelineEventManager: 项目 {project_id} 新增订阅，当前 {len(self._subscribers.get(project_id, []))} 个订阅者")
        return q

    async def unsubscribe(self, project_id: str, q: asyncio.Queue):
        """移除订阅。"""
        async with self._lock:
            if project_id in self._subscribers:
                try:
                    self._subscribers[project_id].remove(q)
                    if not self._subscribers[project_id]:
                        del self._subscribers[project_id]
                except ValueError:
                    pass

    async def publish(self, project_id: str, event: dict):
        """向指定项目的所有订阅者发布事件。"""
        async with self._lock:
            queues = self._subscribers.get(project_id, [])

        if not queues:
            return

        dead_queues = []
        for q in queues:
            try:
                q.put_nowait(event)
            except asyncio.QueueFull:
                dead_queues.append(q)
            except Exception as e:
                logger.warning(f"PipelineEventManager 发布事件失败: {e}")

        if dead_queues:
            async with self._lock:
                for dq in dead_queues:
                    try:
                        self._subscribers[project_id].remove(dq)
                    except ValueError:
                        pass

        logger.debug(f"PipelineEventManager: 向项目 {project_id} 的 {len(queues)} 个订阅者发布事件 {event.get('type')}")


# 全局单例
pipeline_event_manager = PipelineEventManager()


async def publish_pipeline_event(project_id: str, stage: str, status: str, message: str = "", progress: float = None):
    """发布管道阶段事件。"""
    event = {
        "type": "stage_update",
        "stage": stage,
        "status": status,
        "message": message,
        "timestamp": datetime.now().isoformat()
    }
    if progress is not None:
        event["progress"] = progress
    await pipeline_event_manager.publish(project_id, event)


@app.on_event("startup")
async def startup():
    await task_queue.start()
    logger.info("TaskQueue 已启动")


# ════════════════════════════════════════════════════
# 内部工具函数
# ════════════════════════════════════════════════════

def _get_model_config(project_id: str, fallback_key: str = "") -> dict:
    settings = get_settings(project_id)
    mc = settings.get("model_config", {})
    return {
        "api_key":    mc.get("api_key") or fallback_key,
        "provider":   mc.get("provider") or None,
        "model_name": mc.get("model_name") or None,
    }


def _get_project_settings(project_id: str) -> dict:
    settings = get_settings(project_id)
    ps = settings.get("project_settings", {})
    return {
        "world_setting":      ps.get("world_setting", ""),
        "visual_style":       ps.get("visual_style", ""),
        "sound_style":        ps.get("sound_style", ""),
        "character_setting":  ps.get("character_setting", ""),
    }


def _get_video_model(project_id: str) -> str:
    settings = get_settings(project_id)
    return normalize_video_model(settings.get("video_model"))


def _get_output_aspect(project_id: str) -> str:
    settings = get_settings(project_id)
    sb = settings.get("storyboard_settings", {})
    return normalize_output_aspect(sb.get("output_aspect") or DEFAULT_OUTPUT_ASPECT)


def _get_image_size(project_id: str) -> tuple[int, int, str]:
    aspect = _get_output_aspect(project_id)
    w, h = get_output_aspect_image_size(aspect)
    return w, h, aspect


def _safe_asset_name(text: str, fallback: str = "asset") -> str:
    v = (text or "").replace("/", "_").replace("\\", "_").replace(" ", "_").strip("_")
    return v or fallback


def _get_image_slot_url(images: dict, category: str, item_id: str, slot: str = "main") -> str:
    slots = (images or {}).get(category, {}).get(item_id) or {}
    if isinstance(slots, str):
        return slots if slot == "main" else ""
    if isinstance(slots, dict):
        if slot in slots:
            return slots[slot]
        views = slots.get("views") or {}
        if isinstance(views, dict) and slot in views:
            return views[slot]
    return ""


def _pick_scene_main_url(images: dict, scene_id: str) -> str:
    main = _get_image_slot_url(images, "scenes", scene_id, "main")
    if main:
        return main
    slots = (images or {}).get("scenes", {}).get(scene_id) or {}
    if isinstance(slots, dict):
        for k, v in slots.items():
            if k != "views" and isinstance(v, str) and v:
                return v
    return ""


def _build_frame_refs(project_id: str, frame: dict) -> dict:
    data = get_project_data(project_id) or {}
    assets = data.get("assets") or {}
    images = list_project_images(project_id)
    settings = get_settings(project_id)
    locks = settings.get("image_locks") or {}
    char_locks = locks.get("characters") or {}
    scene_locks = locks.get("scenes") or {}
    char_by_id = {c.get("id"): c for c in (assets.get("characters") or [])}
    scene_by_id = {s.get("id"): s for s in (assets.get("scenes") or [])}
    lock_view_labels = {"main": "主参考", "front": "正面", "side": "侧面", "back": "背面"}

    char_refs, missing_chars = [], []
    for cid in frame.get("characters_involved") or []:
        slot = (char_locks.get(cid) or "").strip()
        cobj = char_by_id.get(cid) or {}
        cname = cobj.get("name") or cid
        if not slot:
            missing_chars.append(cname)
            continue
        url = _get_image_slot_url(images, "characters", cid, slot)
        label = lock_view_labels.get(slot, slot)
        if not url:
            missing_chars.append(f"{cname}（已锁定{label}但无图片）")
            continue
        cname_safe = _safe_asset_name(cname, cid)
        char_refs.append({
            "kind": "character", "id": cid, "slot": slot,
            "url": url,
            "resolvedUrl": url if url.startswith("http") else f"http://localhost:8000{url}",
            "filename": f"{cid}_{cname_safe}_{label}.png",
            "label": f"{cname}·{label}",
        })

    scene_id = (frame.get("scene_id") or "").strip()
    scene_obj = scene_by_id.get(scene_id) or {}
    scene_name = scene_obj.get("name") or scene_id

    scene_locked = None
    if scene_id and scene_locks.get(scene_id) == "main":
        surl = _pick_scene_main_url(images, scene_id)
        if surl:
            sname_safe = _safe_asset_name(scene_name, scene_id)
            scene_locked = {
                "kind": "scene", "id": scene_id, "slot": "main",
                "url": surl,
                "resolvedUrl": surl if surl.startswith("http") else f"http://localhost:8000{surl}",
                "filename": f"{scene_id}_{sname_safe}_场景.png",
                "label": f"场景·{scene_name}",
            }

    scene_auto = None
    if scene_id and not scene_locked:
        surl = _pick_scene_main_url(images, scene_id)
        if surl:
            sname_safe = _safe_asset_name(scene_name, scene_id)
            scene_auto = {
                "kind": "scene", "id": scene_id, "slot": "main",
                "url": surl,
                "resolvedUrl": surl if surl.startswith("http") else f"http://localhost:8000{surl}",
                "filename": f"{scene_id}_{sname_safe}_场景.png",
                "label": f"场景·{scene_name}",
            }

    return {
        "characters":    char_refs,
        "missing_chars": missing_chars,
        "scene_locked":  scene_locked,
        "scene_auto":    scene_auto,
    }


def _normalize_prompt_with_aspect(prompt: str, output_aspect: str) -> str:
    p = re.sub(r"[ \t]{2,}", " ", (prompt or "")).strip()
    if output_aspect == "9:16":
        line = "画幅要求：统一竖屏构图，固定为9:16（1080x1920）。"
    else:
        line = "画幅要求：统一横屏构图，固定为16:9（1920x1080）。"
    if "16:9" in p or "9:16" in p:
        return p
    return f"{p}\n{line}" if p else line


def _strip_inline_refs(text: str) -> str:
    return re.sub(r"@[\w.\-_\u4e00-\u9fa5]+", "", (text or "")).strip()


def _get_frame_prompt_text(frame: dict) -> str:
    vp = frame.get("video_prompt")
    if isinstance(vp, str):
        return vp
    if isinstance(vp, dict):
        return vp.get("full_prompt") or json.dumps(vp, ensure_ascii=False)
    return ""


# ════════════════════════════════════════════════════
# 项目管理
# ════════════════════════════════════════════════════

@app.get("/api/projects")
async def api_list_projects():
    return {"projects": list_projects()}


@app.post("/api/projects")
async def api_create_project(body: dict):
    name = body.get("name", "").strip()
    if not name:
        raise HTTPException(400, "项目名称不能为空")
    return create_project(name)


@app.delete("/api/projects/{project_id}")
async def api_delete_project(project_id: str):
    if not delete_project(project_id):
        raise HTTPException(404, "项目不存在")
    return {"ok": True}


@app.get("/api/projects/{project_id}")
async def api_get_project(project_id: str):
    data = get_project_data(project_id)
    if data is None:
        raise HTTPException(404, "项目不存在")
    return data


# ════════════════════════════════════════════════════
# 任务队列查询（SSE 进度订阅）
# ════════════════════════════════════════════════════

@app.get("/api/tasks/{task_id}")
async def api_get_task(task_id: str):
    task = task_queue.get(task_id)
    if not task:
        raise HTTPException(404, "任务不存在")
    return task.to_dict()


@app.get("/api/tasks/{task_id}/stream")
async def api_task_stream(task_id: str):
    """SSE：订阅任务进度，任务完成后自动关闭。"""
    task = task_queue.get(task_id)
    if not task:
        raise HTTPException(404, "任务不存在")

    async def event_gen():
        q = task.subscribe()
        try:
            while True:
                try:
                    data = await asyncio.wait_for(q.get(), timeout=30)
                    yield f"data: {json.dumps(data, ensure_ascii=False)}\n\n"
                    if data.get("status") in (TaskStatus.DONE, TaskStatus.FAILED):
                        break
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            task.unsubscribe(q)

    return StreamingResponse(event_gen(), media_type="text/event-stream")


# ════════════════════════════════════════════════════
# 项目管道事件（SSE 实时状态）
# ════════════════════════════════════════════════════

@app.get("/api/projects/{project_id}/pipeline-events")
async def api_project_pipeline_events(project_id: str):
    """SSE：订阅指定项目的管道阶段状态变化。

    事件格式：
    {
        "type": "stage_update",
        "stage": "story",           # 阶段标识：text-import, story, assets, storyboard, video
        "status": "running",        # 状态：pending, running, completed, failed
        "message": "正在生成故事...", # 可选消息
        "progress": 0.5,            # 可选进度 0-1
        "timestamp": "2023-01-01T00:00:00Z"
    }
    """
    # 验证项目存在
    if not (PROJECTS_DIR / project_id).exists():
        raise HTTPException(404, "项目不存在")

    async def event_gen():
        q = await pipeline_event_manager.subscribe(project_id)
        try:
            # 发送初始状态
            from modules.file_manager import get_story, get_assets, get_storyboard, get_video_results
            story = get_story(project_id)
            assets = get_assets(project_id)
            storyboard = get_storyboard(project_id)
            video_results = get_video_results(project_id)

            initial_events = [
                {"type": "stage_update", "stage": "text-import", "status": "completed" if story else "pending", "timestamp": datetime.now().isoformat()},
                {"type": "stage_update", "stage": "story", "status": "completed" if story else "pending", "timestamp": datetime.now().isoformat()},
                {"type": "stage_update", "stage": "assets", "status": "completed" if assets else "pending", "timestamp": datetime.now().isoformat()},
                {"type": "stage_update", "stage": "storyboard", "status": "completed" if storyboard else "pending", "timestamp": datetime.now().isoformat()},
                {"type": "stage_update", "stage": "video", "status": "completed" if video_results and len(video_results) > 0 else "pending", "timestamp": datetime.now().isoformat()},
            ]

            for event in initial_events:
                yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"

            # 持续推送事件
            while True:
                try:
                    event = await asyncio.wait_for(q.get(), timeout=30)
                    yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            await pipeline_event_manager.unsubscribe(project_id, q)

    return StreamingResponse(event_gen(), media_type="text/event-stream")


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


CHAPTER_SPLIT_PROMPT = """请将以下剧本内容拆分成章节结构。

要求：
1. 识别章节边界（可能是"第X章"、"第X集"、"Chapter X"、空行分隔段落等各种格式）
2. 如果没有明显章节分割，按故事情节节点自动划分，每章800-3000字
3. 提取整部作品的标题（若原文无标题则根据内容自拟，10字以内）
4. 提取整体简介（2-3句话，100字以内）
5. 识别题材（玄幻/都市/科幻/古风/悬疑/热血/恋爱/末世/其他）

只输出JSON，格式如下：
{
  "title": "作品标题",
  "genre": "题材",
  "synopsis": "简介",
  "chapters": [
    {"index": 1, "title": "章节标题（无则自拟）", "content": "章节完整内容"}
  ]
}

剧本内容：
"""


@app.post("/api/story/upload-script")
async def upload_script(
    file: UploadFile = File(...),
    project_name: str = "",
    api_key: str = "",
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

    MAX_CHARS = 15000
    truncated = len(raw_text) > MAX_CHARS
    text_for_ai = raw_text[:MAX_CHARS] if truncated else raw_text

    try:
        ai_text = await chat(
            api_key,
            "你是专业的剧本编辑，输出必须是合法JSON，不包含任何其他内容。",
            CHAPTER_SPLIT_PROMPT + text_for_ai,
            max_tokens=8000,
        )
        story_data = json.loads(clean_json(ai_text))
    except Exception as e:
        raise HTTPException(500, f"AI 解析失败：{str(e)}")

    chapters = story_data.get("chapters", [])
    if not chapters:
        raise HTTPException(500, "AI 未能识别出任何章节")

    title = story_data.get("title", "未命名剧本")
    for i, ch in enumerate(chapters):
        ch.setdefault("index", i + 1)

    full_text = f"《{title}》\n\n" + "".join(
        f"第{ch['index']}章 {ch.get('title', '')}\n\n{ch.get('content', '')}\n\n"
        for ch in sorted(chapters, key=lambda c: c.get("index", 0))
    )

    story_obj = {
        "title": title,
        "genre": story_data.get("genre", "其他"),
        "synopsis": story_data.get("synopsis", ""),
        "chapters": chapters,
        "full_text": full_text,
        "total_chapters_plan": len(chapters),
        "source": "uploaded",
        "original_filename": file.filename,
        "truncated": truncated,
    }

    name = (project_name.strip() or title)[:40]
    project_meta = create_project(name)
    project_id = project_meta["id"]
    save_story(project_id, story_obj)
    # 发布管道事件
    await publish_pipeline_event(project_id, "text-import", "completed", "剧本文件上传完成")
    await publish_pipeline_event(project_id, "story", "completed", "剧本导入完成")

    return {
        "project": project_meta,
        "story": story_obj,
        "truncated": truncated,
        "chapter_count": len(chapters),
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

    result = await generate_story(
        genre=req.genre, theme=req.theme, outline=req.outline,
        chapters=req.chapters, total_chapters=req.total_chapters,
        api_key=api_key, provider=mc.get("provider"), model_name=mc.get("model_name"),
        world_setting=ps.get("world_setting", ""),
    )
    save_story(req.project_id, result)
    # 清除旧的素材和分镜
    save_assets(req.project_id, {})
    save_storyboard(req.project_id, {})
    # 发布管道事件
    await publish_pipeline_event(req.project_id, "story", "completed", "剧本生成完成")
    await publish_pipeline_event(req.project_id, "assets", "pending", "素材已重置")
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
            save_storyboard(project_id, {})
            yield f"data: {json.dumps({'type': 'done', 'story': story}, ensure_ascii=False)}\n\n"
            # 异步发布管道事件，不阻塞流
            asyncio.create_task(publish_pipeline_event(project_id, "story", "completed", "剧本生成完成"))
            asyncio.create_task(publish_pipeline_event(project_id, "assets", "pending", "素材已重置"))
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
        provider=mc["provider"], model_name=mc["model_name"],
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
                      provider=mc["provider"], model_name=mc["model_name"],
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
        max_tokens=10, provider=mc["provider"], model_name=mc["model_name"],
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
        provider=mc["provider"], model_name=mc["model_name"],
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
            on_chapter_done=on_chapter_done,
        )

    task = task_queue.submit(
        name=f"批量提炼：{story.get('title', '')}",
        coro_fn=_task_fn,
        total=len(chapters),
        project_id=req.project_id,
    )
    return {"task_id": task.task_id, "total": len(chapters)}


# ════════════════════════════════════════════════════
# 素材提取
# ════════════════════════════════════════════════════

class ExtractRequest(BaseModel):
    project_id: str
    api_key: str


@app.post("/api/assets/extract")
async def assets_extract(req: ExtractRequest):
    story = get_story(req.project_id)
    if not story:
        raise HTTPException(400, "请先生成剧本")
    # 发布开始事件
    await publish_pipeline_event(req.project_id, "assets", "running", "正在提取素材...")

    settings = get_settings(req.project_id)
    style = settings.get("style", dict(DEFAULT_STYLE))
    image_style = get_image_style(style)
    mc = _get_model_config(req.project_id, req.api_key)
    previous_assets = get_assets(req.project_id)
    assets = await extract_assets(
        story["full_text"], mc["api_key"],
        provider=mc["provider"], model_name=mc["model_name"],
    )
    prompts = await generate_image_prompts(
        assets, mc["api_key"], image_style,
        provider=mc["provider"], model_name=mc["model_name"],
    )
    assets["prompts"] = prompts
    assets["extracted_chapter_count"] = len(story.get("chapters", []))
    assets["extracted_chapter_indices"] = [ch["index"] for ch in story.get("chapters", [])]
    save_assets(req.project_id, assets)
    sync_asset_folders(req.project_id, assets, previous_assets)
    # 发布完成事件
    await publish_pipeline_event(req.project_id, "assets", "completed", "素材提取完成")
    return assets


class RegeneratePromptRequest(BaseModel):
    project_id: str
    asset_type: str
    asset_id: str
    view: Optional[str] = None
    api_key: str


@app.post("/api/assets/regenerate-prompt")
async def regen_prompt(req: RegeneratePromptRequest):
    assets = get_assets(req.project_id)
    if not assets:
        raise HTTPException(400, "请先提取素材")
    settings = get_settings(req.project_id)
    style = settings.get("style", dict(DEFAULT_STYLE))
    image_style = get_image_style(style)
    mc = _get_model_config(req.project_id, req.api_key)
    new_prompt = await regenerate_single_prompt(
        assets, req.asset_type, req.asset_id, req.view,
        mc["api_key"], image_style,
        provider=mc["provider"], model_name=mc["model_name"],
    )
    if req.asset_type == "character":
        for char in assets["prompts"]["characters"]:
            if char["character_id"] == req.asset_id and req.view:
                char["views"][req.view] = new_prompt
    elif req.asset_type == "scene":
        for scene in assets["prompts"]["scenes"]:
            if scene["scene_id"] == req.asset_id:
                scene["prompt"] = new_prompt
    save_assets(req.project_id, assets)
    return {"prompt": new_prompt}


# ════════════════════════════════════════════════════
# 图片管理
# ════════════════════════════════════════════════════

@app.post("/api/images/upload")
async def upload_image(
    project_id: str,
    category: str,
    item_id: str,
    view: Optional[str] = None,
    file: UploadFile = File(...),
):
    path = await save_image(project_id, category, item_id, view, file)
    url = f"/images/{path}"
    slot = view or "main"

    assets = get_assets(project_id) or {}
    if category == "characters":
        char = next((c for c in assets.get("characters", []) if c["id"] == item_id), None)
        char_name = (char.get("name", "") if char else item_id).replace("/", "_").replace(" ", "_")
        view_label = {"front": "正面", "side": "侧面", "back": "背面"}.get(slot, slot)
        filename = f"{item_id}_{char_name}_{view_label}.png"
    else:
        scene = next((s for s in assets.get("scenes", []) if s["id"] == item_id), None)
        scene_name = (scene.get("name", "") if scene else item_id).replace("/", "_").replace(" ", "_")
        filename = f"{item_id}_{scene_name}_场景.png"

    settings = get_settings(project_id)
    meta = settings.setdefault("image_meta", {})
    cat_meta = meta.setdefault(category, {})
    item_meta = cat_meta.setdefault(item_id, {})
    item_meta[slot] = {
        "filename": filename,
        "url": url,
        "platform_asset_ids": item_meta.get(slot, {}).get("platform_asset_ids", {}),
    }
    save_settings(project_id, settings)
    return {"path": path, "url": url, "filename": filename}


@app.get("/api/images/{project_id}")
async def get_images(project_id: str):
    return list_project_images(project_id)


# ── 图片锁定 ──

class LockReferenceImageRequest(BaseModel):
    project_id: str
    category: str
    item_id: str
    slot: str = ""


@app.post("/api/image-locks/reference")
async def lock_reference_image(req: LockReferenceImageRequest):
    if req.category not in ("characters", "scenes"):
        raise HTTPException(400, "category 必须是 characters 或 scenes")

    valid_slots = {"characters": {"main", "front", "side", "back"}, "scenes": {"main"}}
    slot = (req.slot or "").strip()
    if slot and slot not in valid_slots[req.category]:
        raise HTTPException(400, f"{req.category} 的 slot 无效：{slot}")

    settings = get_settings(req.project_id)
    locks = settings.setdefault("image_locks", {})
    cat_locks = locks.setdefault(req.category, {})

    if not slot:
        cat_locks.pop(req.item_id, None)
        save_settings(req.project_id, settings)
        return {"ok": True, "image_locks": locks}

    imgs = list_project_images(req.project_id)
    img_url = _get_image_slot_url(imgs, req.category, req.item_id, slot)
    if not img_url and req.category == "scenes" and slot == "main":
        img_url = _pick_scene_main_url(imgs, req.item_id)
    if not img_url:
        raise HTTPException(400, f"该槽位（{slot}）暂无图片，无法锁定。请先上传或生成图片。")

    cat_locks[req.item_id] = slot
    save_settings(req.project_id, settings)
    return {"ok": True, "image_locks": locks}


# ════════════════════════════════════════════════════
# 即梦生图
# ════════════════════════════════════════════════════

async def _call_dreamina(prompt: str, img_api_key: str, width: int = 768, height: int = 1024) -> bytes:
    import httpx as _httpx
    url = "https://visual.volcengineapi.com?Action=CVProcess&Version=2022-08-31"
    headers = {"Content-Type": "application/json", "Authorization": f"Bearer {img_api_key}"}
    payload = {
        "req_key": "high_aes_general_v21_L",
        "prompt": prompt,
        "model_version": "general_v2.1_L",
        "width": width, "height": height,
        "use_sr": True,
        "return_url": False,
        "logo_info": {"add_logo": False},
    }
    async with _httpx.AsyncClient(timeout=120.0) as client:
        resp = await client.post(url, headers=headers, json=payload)
    resp_data = resp.json()
    if resp_data.get("code") != 10000:
        msg = resp_data.get("message") or resp_data.get("msg") or json.dumps(resp_data)
        raise HTTPException(502, f"即梦API错误：{msg}")
    data_section = resp_data.get("data", {})
    b64_list = data_section.get("binary_data_base64", [])
    img_urls = data_section.get("image_urls", [])
    if b64_list:
        return base64.b64decode(b64_list[0])
    elif img_urls:
        async with _httpx.AsyncClient(timeout=60.0) as client:
            r = await client.get(img_urls[0])
        return r.content
    else:
        raise HTTPException(502, "即梦API未返回图片数据")


def _save_img_and_meta(project_id: str, category: str, item_id: str,
                        view_or_slot: str, filename: str, img_bytes: bytes) -> str:
    slot = view_or_slot or "main"
    ext = Path(filename).suffix.lower() or ".png"
    save_dir = PROJECTS_DIR / project_id / category / item_id
    save_dir.mkdir(parents=True, exist_ok=True)
    save_filename = f"{slot}{ext}"
    save_path = save_dir / save_filename
    save_path.write_bytes(img_bytes)
    rel_url = f"/images/{project_id}/{category}/{item_id}/{save_filename}"

    settings = get_settings(project_id)
    meta = settings.setdefault("image_meta", {})
    cat_meta = meta.setdefault(category, {})
    item_meta = cat_meta.setdefault(item_id, {})
    item_meta[slot] = {
        "filename": filename,
        "url": rel_url,
        "platform_asset_ids": item_meta.get(slot, {}).get("platform_asset_ids", {}),
    }
    save_settings(project_id, settings)
    return rel_url


class GenCharViewRequest(BaseModel):
    project_id: str
    character_id: str
    view: str
    img_api_key: str
    style_extra: str = ""


@app.post("/api/images/generate-char-view")
async def generate_char_view(req: GenCharViewRequest):
    if req.view not in ("front", "side", "back"):
        raise HTTPException(400, "view 必须是 front / side / back")
    assets = get_assets(req.project_id)
    if not assets:
        raise HTTPException(404, "请先提取素材")
    char = next((c for c in assets.get("characters", []) if c["id"] == req.character_id), None)
    if not char:
        raise HTTPException(404, "角色不存在")
    char_prompts = assets.get("prompts", {}).get("characters", [])
    cp = next((p for p in char_prompts if p.get("character_id") == req.character_id), None)
    if not cp:
        raise HTTPException(400, "请先生成素材提示词")

    VIEW_LABEL = {"front": "正面", "side": "侧面", "back": "背面"}
    VIEW_INSTRUCTION = {
        "front": "full body front view, facing camera directly, symmetrical pose, white background",
        "side": "full body side view, 90 degree profile, white background",
        "back": "full body back view, facing away from camera, white background",
    }
    base_prompt = cp.get("views", {}).get(req.view, "")
    if not base_prompt:
        raise HTTPException(400, f"缺少{VIEW_LABEL[req.view]}提示词")

    settings = get_settings(req.project_id)
    style = req.style_extra or settings.get("style", {}).get("base", "")
    img_w, img_h, output_aspect = _get_image_size(req.project_id)
    aspect_instruction = (
        "vertical composition, 9:16 frame, subject centered"
        if output_aspect == "9:16"
        else "horizontal composition, 16:9 frame, subject centered"
    )
    prompt = f"{aspect_instruction}, {VIEW_INSTRUCTION[req.view]}, {base_prompt}"
    if style:
        prompt = f"{style}, {prompt}"

    img_bytes = await _call_dreamina(prompt, req.img_api_key, width=img_w, height=img_h)
    char_name = char.get("name", req.character_id).replace("/", "_").replace(" ", "_")
    display_filename = f"{req.character_id}_{char_name}_{VIEW_LABEL[req.view]}.png"
    url = _save_img_and_meta(req.project_id, "characters", req.character_id,
                              req.view, display_filename, img_bytes)
    return {"ok": True, "character_id": req.character_id, "view": req.view,
            "url": url, "filename": display_filename,
            "output_aspect": output_aspect, "width": img_w, "height": img_h}


class GenCharAllViewsRequest(BaseModel):
    project_id: str
    character_id: str
    img_api_key: str
    style_extra: str = ""


@app.post("/api/images/generate-char-all-views")
async def generate_char_all_views(req: GenCharAllViewsRequest):
    results = {}
    for view in ("front", "side", "back"):
        try:
            r = await generate_char_view(GenCharViewRequest(
                project_id=req.project_id, character_id=req.character_id,
                view=view, img_api_key=req.img_api_key, style_extra=req.style_extra,
            ))
            results[view] = {"ok": True, "url": r["url"], "filename": r["filename"]}
        except Exception as e:
            results[view] = {"ok": False, "error": str(e)}
    return {"results": results}


class GenCharSheetRequest(BaseModel):
    project_id: str
    character_id: str
    prompt: str
    img_api_key: str
    style_extra: str = ""


@app.post("/api/images/generate-char-sheet")
async def generate_char_sheet(req: GenCharSheetRequest):
    if not req.prompt.strip():
        raise HTTPException(400, "prompt 不能为空")
    assets = get_assets(req.project_id)
    if not assets:
        raise HTTPException(404, "请先提取素材")
    char = next((c for c in assets.get("characters", []) if c["id"] == req.character_id), None)
    if not char:
        raise HTTPException(404, "角色不存在")

    settings = get_settings(req.project_id)
    style = req.style_extra or settings.get("style", {}).get("base", "")
    img_w, img_h, output_aspect = _get_image_size(req.project_id)
    aspect_instruction = (
        "vertical composition, 9:16 frame"
        if output_aspect == "9:16"
        else "horizontal composition, 16:9 frame"
    )
    prompt = f"{aspect_instruction}, {req.prompt.strip()}"
    if style:
        prompt = f"{style}, {prompt}"

    img_bytes = await _call_dreamina(prompt, req.img_api_key, width=img_w, height=img_h)
    char_name = char.get("name", req.character_id).replace("/", "_").replace(" ", "_")
    display_filename = f"{req.character_id}_{char_name}_设定页.png"
    url = _save_img_and_meta(req.project_id, "characters", req.character_id,
                             "main", display_filename, img_bytes)
    return {"ok": True, "character_id": req.character_id, "url": url,
            "filename": display_filename, "output_aspect": output_aspect,
            "width": img_w, "height": img_h}


class GenSceneImgRequest(BaseModel):
    project_id: str
    scene_id: str
    img_api_key: str
    style_extra: str = ""


@app.post("/api/images/generate-scene")
async def generate_scene_img(req: GenSceneImgRequest):
    assets = get_assets(req.project_id)
    if not assets:
        raise HTTPException(404, "请先提取素材")
    scene = next((s for s in assets.get("scenes", []) if s["id"] == req.scene_id), None)
    if not scene:
        raise HTTPException(404, "场景不存在")
    scene_prompts = assets.get("prompts", {}).get("scenes", [])
    sp = next((p for p in scene_prompts if p.get("scene_id") == req.scene_id), None)
    if not sp:
        raise HTTPException(400, "请先生成素材提示词")

    base_prompt = sp.get("prompt", "")
    if not base_prompt:
        raise HTTPException(400, "场景提示词为空")

    settings = get_settings(req.project_id)
    style = req.style_extra or settings.get("style", {}).get("base", "")
    img_w, img_h, output_aspect = _get_image_size(req.project_id)
    aspect_instruction = (
        "vertical composition, 9:16 frame"
        if output_aspect == "9:16"
        else "horizontal composition, 16:9 frame"
    )
    prompt = f"{aspect_instruction}, wide shot, establishing shot, no characters, scene background only, {base_prompt}"
    if style:
        prompt = f"{style}, {prompt}"

    img_bytes = await _call_dreamina(prompt, req.img_api_key, width=img_w, height=img_h)
    scene_name = scene.get("name", req.scene_id).replace("/", "_").replace(" ", "_")
    display_filename = f"{req.scene_id}_{scene_name}_场景.png"
    url = _save_img_and_meta(req.project_id, "scenes", req.scene_id,
                              "main", display_filename, img_bytes)
    return {"ok": True, "scene_id": req.scene_id, "url": url, "filename": display_filename,
            "output_aspect": output_aspect, "width": img_w, "height": img_h}


# ════════════════════════════════════════════════════
# 视频生成（新版：submit + poll）
# ════════════════════════════════════════════════════

@app.get("/api/videos/{project_id}")
async def list_video_results(project_id: str):
    return {"videos": get_video_results(project_id)}


@app.get("/api/videos/poll/{task_id}")
async def poll_video_task(task_id: str):
    """
    前端定时调用此接口查询视频任务状态。
    返回 {"status": "polling"|"done"|"failed"|"timeout", "record": {...}}
    """
    vtask = get_video_task(task_id)
    if not vtask:
        raise HTTPException(404, "任务不存在（可能已过期）")
    return {"status": vtask.status, "record": vtask.to_record()}


class GenerateVideoRequest(BaseModel):
    project_id: str
    frame_id: str
    video_api_key: str
    video_endpoint: str
    video_status_endpoint: str = ""
    video_model_id: str = ""
    status_method: str = "GET"
    auto_download: bool = True
    poll_interval_seconds: int = 5
    poll_timeout_seconds: int = 600
    extra_headers: dict = Field(default_factory=dict)


@app.post("/api/videos/generate-frame")
async def generate_video_from_frame(req: GenerateVideoRequest):
    data = get_project_data(req.project_id)
    if not data:
        raise HTTPException(404, "项目不存在")

    storyboard = get_storyboard(req.project_id) or {}
    frames = storyboard.get("frames") or []
    frame = next((f for f in frames if f.get("id") == req.frame_id), None)
    if not frame:
        raise HTTPException(404, "分镜不存在")

    output_aspect = _get_output_aspect(req.project_id)
    video_model = _get_video_model(req.project_id)
    refs = _build_frame_refs(req.project_id, frame)
    raw_prompt = _get_frame_prompt_text(frame)
    prompt = _normalize_prompt_with_aspect(_strip_inline_refs(raw_prompt), output_aspect)

    # 组装引用图列表
    ref_images = list(refs["characters"])
    if refs["scene_locked"] or refs["scene_auto"]:
        ref_images.append(refs["scene_locked"] or refs["scene_auto"])

    # 检查 Seedance 缺少锁定图
    if video_model != "wan2.2" and refs["missing_chars"]:
        raise HTTPException(
            400,
            f"Seedance 2.0 缺少角色锁定图：{'、'.join(refs['missing_chars'])}",
        )
    # Wan 2.2 需要至少一张参考图作为首帧（角色或场景）
    if video_model == "wan2.2" and not ref_images:
        msg = "Wan 2.2 缺少首帧参考图：请在素材页至少锁定一个角色图或提供场景主图。"
        if refs["missing_chars"]:
            msg += f" 当前缺少角色锁定图：{'、'.join(refs['missing_chars'])}"
        raise HTTPException(400, msg)

    async def _on_record_save(record: dict):
        videos = get_video_results(req.project_id)
        # 更新或插入
        idx = next((i for i, v in enumerate(videos) if v.get("id") == record["id"]), -1)
        if idx >= 0:
            videos[idx] = record
        else:
            videos.insert(0, record)
        save_video_results(req.project_id, videos)

        # 发布视频管道事件（与视频任务真实状态对齐）
        status = str(record.get("status", "")).lower()
        if status == "done":
            await publish_pipeline_event(req.project_id, "video", "completed", "视频生成完成")
        elif status in ("failed", "timeout"):
            err = record.get("error") or record.get("download_error") or status
            await publish_pipeline_event(req.project_id, "video", "failed", f"视频生成失败: {err}")
        elif status in ("polling", "pending"):
            await publish_pipeline_event(req.project_id, "video", "running", "视频生成中...")

    # 发布视频开始事件
    await publish_pipeline_event(req.project_id, "video", "running", "开始生成视频...")

    result = await submit_video_generation(
        project_id=req.project_id,
        frame_id=req.frame_id,
        prompt=prompt,
        video_model=video_model,
        video_api_key=req.video_api_key,
        video_endpoint=req.video_endpoint,
        video_status_endpoint=req.video_status_endpoint,
        payload_model_id=req.video_model_id,
        output_aspect=output_aspect,
        ref_images=ref_images,
        status_method=req.status_method,
        auto_download=req.auto_download,
        poll_interval=req.poll_interval_seconds,
        poll_timeout=req.poll_timeout_seconds,
        extra_headers=req.extra_headers,
        title=f"{frame.get('sequence', '')}_{frame.get('chapter', '')}",
        on_record_save=_on_record_save,
    )

    if not result.get("ok") and result.get("error"):
        raise HTTPException(502, result["error"])

    return result


@app.delete("/api/videos/{project_id}/{video_id}")
async def delete_video_result(project_id: str, video_id: str):
    target = fm_delete_video(project_id, video_id)
    if not target:
        raise HTTPException(404, "视频记录不存在")

    local_url = target.get("local_url") or ""
    if local_url.startswith("/images/"):
        rel = local_url[len("/images/"):]
        file_path = (PROJECTS_DIR / rel).resolve()
        if str(file_path).startswith(str(PROJECTS_DIR.resolve())):
            try:
                if file_path.exists() and file_path.is_file():
                    file_path.unlink()
            except Exception:
                pass
    return {"ok": True}


# ════════════════════════════════════════════════════
# 分镜生成（流式 SSE + 非流式兼容）
# ════════════════════════════════════════════════════

STORYBOARD_SYSTEM_V2 = """你是专业漫剧分镜导演，擅长将剧本转化为精准的视频分镜提示词。

你必须严格遵守以下提示词写作规则：
{template_content}

输出格式要求：
- 提示词用中文写成一段连贯的镜头语言，像导演在给摄影师说戏
- 全文必须使用中文，不要夹杂英文单词、英文缩写和英文标点
- 不要分项填表，不要用标签，写成自然流动的段落
- 严格按照规则的要素顺序，核心表达放最前
- 情绪翻译成具体身体语言，不写形容词
- 不写负面提示词，用正向精确描述来约束
- 镜头运动必须说清楚叙事意图
- 声音设计：每格必须包含可听见的人声台词（至少一句，用「」标注）、环境音、特效音；不写背景音乐/配乐/BGM

【角色外貌铁律 - 违反此规则等于提示词无效】
参考图已经锁定了角色的全部外貌信息（发型、发色、五官、服装、体型）。
视频模型会直接从参考图读取外貌，文字再描述外貌只会与参考图产生权重竞争，导致角色形象不稳定。
因此：禁止在提示词中描述任何角色外貌信息，包括发型、发色、五官、服装、体型、年龄感等。
提示词只写：这一格镜头里角色在做什么（动作）、表现出什么状态（身体语言）、镜头怎么运动。"""

GLOBAL_BASE_EXTRACT_PROMPT = """请从以下剧本内容中提取「全局基底」。

全局基底是所有分镜镜头共享的背景设定，包含：
- 时代或世界观背景
- 主要环境气候特征
- 整体光线基调
- 整体色调风格

要求：写成一段简洁的中文描述，100字以内，不加标题，不分项，直接输出描述文字。

剧本内容（节选）：
{story_text}"""

STORYBOARD_PROMPT_V2 = """全局基底（所有镜头共用，每个镜头提示词里不要重复这些内容）：
{global_base}

当前提示词模板：【{template_name}】
目标视频模型：{video_model_label}
素材引用规则：{model_reference_hint}
统一输出画幅：{output_aspect_desc}

剧本章节内容：
{story_text}

本镜头涉及的角色（仅供你理解剧情，禁止把以下任何外貌信息写入提示词）：
{characters}
→ 角色外貌由参考图全权负责。提示词里只写角色的动作和身体语言，不写任何外貌。

已确认场景：
{scenes}

请为这段剧本生成分镜，每个关键剧情节点生成一格。要求：
1. 每格提示词严格按照【{template_name}】的规则，写成一段连贯的导演语言
2. 核心表达放最前且篇幅最大，情绪翻译成身体语言，镜头运动绑定叙事意图
3. 不重复全局基底已描述的内容；角色外貌由参考图锁定，提示词里禁止描述
4. 全片统一采用{output_aspect_desc}构图，每格都要体现该画幅约束
5. 每格200-400字，且必须全中文
6. 每格声音设计：至少一句台词（「」包裹）+ 人声表现 + 环境音 + 特效音，不写背景音乐/配乐/BGM

输出JSON（只输出JSON，不要任何说明）：
{{
  "frames": [
    {{
      "id": "frame_001",
      "sequence": 1,
      "chapter": "章节名称",
      "scene_description": "给创作者看的场景说明，30字以内",
      "video_prompt": "完整视频提示词，中文，连贯导演语言，200-400字",
      "duration": "建议时长，如：5-7秒",
      "characters_involved": ["角色id"],
      "scene_id": "场景id或空字符串"
    }}
  ]
}}"""


class ExtractGlobalBaseRequest(BaseModel):
    project_id: str
    api_key: str


@app.post("/api/storyboard/extract-global-base")
async def extract_global_base(req: ExtractGlobalBaseRequest):
    story = get_story(req.project_id)
    if not story:
        raise HTTPException(400, "请先生成剧本")
    mc = _get_model_config(req.project_id, req.api_key)
    story_text = story.get("full_text", "")[:2000]
    global_base = await chat(
        mc["api_key"],
        "你是专业影视导演助理，输出简洁精准的中文描述。",
        GLOBAL_BASE_EXTRACT_PROMPT.format(story_text=story_text),
        max_tokens=300, provider=mc["provider"], model_name=mc["model_name"],
    )
    global_base = global_base.strip()
    settings = get_settings(req.project_id)
    settings.setdefault("storyboard_settings", {})["global_base"] = global_base
    save_settings(req.project_id, settings)
    return {"global_base": global_base}


class StoryboardRequest(BaseModel):
    project_id: str
    api_key: str
    template_name: str = "仿真人写实"
    global_base: str = ""
    output_aspect: str = ""


# ════════════════════════════════════════════════════
# 两阶段分镜：Prompt 常量
# ════════════════════════════════════════════════════

PLAN_SYSTEM = """你是专业漫剧分镜导演，负责在正式生成提示词之前，先制定全片分镜规划方案。
规划阶段的任务是：看清全局，合理分配节奏，标出关键镜头。
输出必须是合法JSON，不包含任何其他内容。"""

PLAN_PROMPT = """请为以下漫剧剧本制定分镜规划方案。

剧本标题：{title}
总章节数：{chapter_count}
全局基底：{global_base}

角色列表：
{characters}

场景列表：
{scenes}

各章节摘要：
{chapters_summary}

请输出分镜规划JSON：
{{
  "total_frames_estimate": 预计总镜头数（整数）,
  "pacing_note": "整体节奏说明，50字以内，如：前两章铺垫较慢每章3格，第三章高潮密集每章6格",
  "chapters": [
    {{
      "chapter_index": 1,
      "chapter_title": "章节标题",
      "frame_count": 该章建议镜头数,
      "key_frames": ["需要重点处理的关键镜头描述，每条15字以内"],
      "emotion_arc": "本章情绪弧线，20字以内，如：压抑→爆发→余震",
      "pacing": "slow|normal|fast"
    }}
  ]
}}"""

FRAME_PROMPT = """根据分镜规划，为以下章节生成具体的视频提示词。

【全局信息（所有镜头共用，提示词里不重复）】
全局基底：{global_base}
统一画幅：{output_aspect_desc}
视频模型：{video_model_label}
素材引用规则：{model_reference_hint}
提示词模板：【{template_name}】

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

请严格按规划生成 {frame_count} 格分镜，每格提示词按【{template_name}】规则写成连贯导演语言。

输出JSON（只输出JSON）：
{{
  "frames": [
    {{
      "id": "frame_001",
      "sequence": {seq_start},
      "chapter": "{chapter_title}",
      "scene_description": "给创作者看的场景说明，30字以内",
      "video_prompt": "完整视频提示词，中文，连贯导演语言，200-400字，禁止描述外貌，必须包含台词「」+人声+环境音+特效音，不写背景音乐",
      "duration": "建议时长，如：5-8秒",
      "is_key_frame": false,
      "characters_involved": ["角色id"],
      "scene_id": "场景id或空字符串"
    }}
  ],
  "chapter_ending_state": "本章最后一格结束时的画面状态，30字以内，供下一章衔接用"
}}"""


def _build_common_context(project_id: str, req_template: str, req_global_base: str, req_output_aspect: str):
    """提取分镜生成所需的公共上下文，两阶段共用。"""
    story = get_story(project_id)
    if not story:
        raise HTTPException(400, "请先生成剧本")
    assets = get_assets(project_id) or {}
    settings = get_settings(project_id)

    tpl_path = TEMPLATES_DIR / f"{req_template}.txt"
    template_content = tpl_path.read_text(encoding="utf-8") if tpl_path.exists() else ""

    global_base = req_global_base.strip() or settings.get("storyboard_settings", {}).get("global_base", "")
    if not global_base:
        global_base = "（全局基底未设置，AI 将根据剧本内容自行判断）"

    output_aspect = normalize_output_aspect(
        req_output_aspect or settings.get("storyboard_settings", {}).get("output_aspect")
    )
    video_model = _get_video_model(project_id)

    chars = [c for c in assets.get("characters", []) if c and isinstance(c, dict)]
    scenes = [s for s in assets.get("scenes", []) if s and isinstance(s, dict)]
    chars_str = "\n".join(f"{c['id']}: {c['name']}（{c.get('role', '')}）" for c in chars) or "暂无"
    scenes_str = "\n".join(f"{s['id']}: {s['name']}" for s in scenes) or "暂无"
    chapters = sorted(story.get("chapters", []), key=lambda c: c["index"])

    return {
        "story": story,
        "assets": assets,
        "settings": settings,
        "template_content": template_content,
        "global_base": global_base,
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
    }


# ── 阶段一：生成分镜规划 ──

@app.post("/api/storyboard/plan")
async def storyboard_plan(req: StoryboardRequest):
    """
    阶段一：生成分镜规划（快速，约10秒）。
    返回每章建议镜头数、情绪弧线、关键镜头，供用户确认后再生成。
    """
    mc = _get_model_config(req.project_id, req.api_key)
    ctx = _build_common_context(req.project_id, req.template_name, req.global_base, req.output_aspect)
    await publish_pipeline_event(req.project_id, "storyboard", "running", "正在生成分镜规划...")
    try:
        plan = await plan_storyboard_v2(
            story=ctx["story"],
            assets=ctx["assets"],
            api_key=mc["api_key"],
            global_base=ctx["global_base"],
            provider=mc["provider"], model_name=mc["model_name"],
            bypass_cache=True,
        )
    except Exception as e:
        await publish_pipeline_event(req.project_id, "storyboard", "failed", f"分镜规划失败: {e}")
        raise HTTPException(500, f"规划生成失败：{e}")

    # 持久化规划，供阶段二使用
    settings = ctx["settings"]
    settings.setdefault("storyboard_settings", {}).update({
        "plan": plan,
        "global_base": ctx["global_base"],
        "template_name": req.template_name,
        "output_aspect": ctx["output_aspect"],
    })
    save_settings(req.project_id, settings)
    await publish_pipeline_event(req.project_id, "storyboard", "pending", "分镜规划已生成，等待确认")

    return {
        "plan": plan,
        "global_base": ctx["global_base"],
        "output_aspect": ctx["output_aspect"],
        "template_name": req.template_name,
    }


# ── 阶段二：按规划生成分镜 ──

class StoryboardGenerateFromPlanRequest(BaseModel):
    project_id: str
    api_key: str
    template_name: str = "仿真人写实"
    global_base: str = ""
    output_aspect: str = ""
    plan: dict = Field(default_factory=dict)  # 用户确认（可能调整过）后的规划


@app.post("/api/storyboard/generate-from-plan")
async def storyboard_generate_from_plan(req: StoryboardGenerateFromPlanRequest):
    """
    阶段二：按用户确认的规划逐章生成分镜提示词。
    每章携带前章结尾状态，保证衔接连贯。
    通过 TaskQueue 后台执行，前端订阅 /api/tasks/{id}/stream 获取进度。
    """
    mc = _get_model_config(req.project_id, req.api_key)
    ctx = _build_common_context(req.project_id, req.template_name, req.global_base, req.output_aspect)

    plan = req.plan
    if not plan:
        # 没有传入规划时，尝试读取上次保存的
        plan = ctx["settings"].get("storyboard_settings", {}).get("plan", {})
    if not plan:
        raise HTTPException(400, "请先生成分镜规划")

    total_chapters = len(ctx["chapters"])
    await publish_pipeline_event(req.project_id, "storyboard", "running", "分镜生成任务已提交")

    async def _task_fn(task):
        try:
            async def _on_progress(progress: int, total: int, message: str):
                task.update(progress=progress, message=message)

            async def _on_partial(partial_storyboard: dict):
                # 断点可恢复：每章完成后保存一次中间分镜结果
                partial = {
                    **partial_storyboard,
                    "video_model": ctx["video_model"],
                    "output_aspect": ctx["output_aspect"],
                }
                save_storyboard(req.project_id, partial)

            result = await generate_storyboard_from_plan_v2(
                plan=plan,
                story=ctx["story"],
                assets=ctx["assets"],
                api_key=mc["api_key"],
                template_name=req.template_name,
                template_content=ctx["template_content"],
                global_base=ctx["global_base"],
                output_aspect_desc=ctx["output_aspect_desc"],
                video_model_label=ctx["video_model_label"],
                model_reference_hint=ctx["model_reference_hint"],
                provider=mc["provider"],
                model_name=mc["model_name"],
                bypass_cache=True,
                on_progress=_on_progress,
                on_partial=_on_partial,
            )
            storyboard = {
                **result,
                "video_model": ctx["video_model"],
                "output_aspect": ctx["output_aspect"],
            }
            save_storyboard(req.project_id, storyboard)

            settings = get_settings(req.project_id)
            settings.setdefault("storyboard_settings", {}).update({
                "global_base": ctx["global_base"],
                "template_name": req.template_name,
                "output_aspect": ctx["output_aspect"],
                "plan": storyboard.get("plan", plan),
            })
            save_settings(req.project_id, settings)

            task.update(progress=total_chapters, message=f"完成，共生成 {storyboard.get('total_frames', 0)} 格分镜")
            await publish_pipeline_event(req.project_id, "storyboard", "completed", "分镜生成完成")
            return storyboard
        except Exception as e:
            await publish_pipeline_event(req.project_id, "storyboard", "failed", f"分镜生成失败: {e}")
            raise

    task = task_queue.submit(
        name=f"分镜生成：{ctx['story'].get('title', '')}",
        coro_fn=_task_fn,
        total=total_chapters,
        project_id=req.project_id,
    )
    return {"task_id": task.task_id, "total_chapters": total_chapters}


# ── 保留原接口（向后兼容，内部走两阶段逻辑）──

@app.post("/api/storyboard/generate")
async def storyboard_generate(req: StoryboardRequest):
    """
    向后兼容接口：自动规划 + 生成，不需要用户介入确认。
    新前端请使用 /plan → 用户确认 → /generate-from-plan 两步流程。
    """
    mc = _get_model_config(req.project_id, req.api_key)
    ctx = _build_common_context(req.project_id, req.template_name, req.global_base, req.output_aspect)
    # 发布开始事件
    await publish_pipeline_event(req.project_id, "storyboard", "running", "正在生成分镜...")

    # 自动规划
    chapters_summary = "\n".join(
        f"第{ch['index']}章《{ch['title']}》：{ch.get('content', '')[:150]}..."
        for ch in ctx["chapters"]
    )
    try:
        plan_text = await chat(
            mc["api_key"], PLAN_SYSTEM,
            PLAN_PROMPT.format(
                title=ctx["story"].get("title", ""),
                chapter_count=len(ctx["chapters"]),
                global_base=ctx["global_base"],
                characters=ctx["chars_str"],
                scenes=ctx["scenes_str"],
                chapters_summary=chapters_summary,
            ),
            max_tokens=3000, provider=mc["provider"], model_name=mc["model_name"],
            bypass_cache=True,
        )
        plan = json.loads(clean_json(plan_text))
    except Exception as e:
        logger.warning(f"自动规划失败，使用默认规划: {e}")
        plan = {
            "chapters": [
                {"chapter_index": ch["index"], "chapter_title": ch["title"],
                 "frame_count": 4, "key_frames": [], "emotion_arc": "", "pacing": "normal"}
                for ch in ctx["chapters"]
            ]
        }

    plan_chapters = {ch["chapter_index"]: ch for ch in plan.get("chapters", [])}
    system = STORYBOARD_SYSTEM_V2.format(template_content=ctx["template_content"])
    pacing_map = {"slow": "舒缓", "normal": "正常", "fast": "紧张密集"}
    all_frames = []
    frame_seq = 1
    prev_ending = "无（第一章）"

    for ch in ctx["chapters"]:
        ch_plan = plan_chapters.get(ch["index"], {})
        frame_count = ch_plan.get("frame_count", 4)
        emotion_arc = ch_plan.get("emotion_arc", "")
        pacing = pacing_map.get(ch_plan.get("pacing", "normal"), "正常")
        key_frames = "、".join(ch_plan.get("key_frames", [])) or "无特殊要求"

        chapter_text = f"第{ch['index']}章 {ch['title']}\n\n{ch['content']}"
        prompt = FRAME_PROMPT.format(
            global_base=ctx["global_base"],
            output_aspect_desc=ctx["output_aspect_desc"],
            video_model_label=ctx["video_model_label"],
            model_reference_hint=ctx["model_reference_hint"],
            template_name=req.template_name,
            chapter_index=ch["index"],
            chapter_title=ch["title"],
            frame_count=frame_count,
            emotion_arc=emotion_arc,
            pacing_label=pacing,
            key_frames=key_frames,
            prev_ending=prev_ending,
            chapter_text=chapter_text[:2000],
            characters=ctx["chars_str"],
            scenes=ctx["scenes_str"],
            seq_start=frame_seq,
        )
        try:
            text = await chat(
                mc["api_key"], system, prompt, max_tokens=6000,
                provider=mc["provider"], model_name=mc["model_name"],
                bypass_cache=True,
            )
            result = json.loads(clean_json(text))
            frames = result.get("frames", [])
            prev_ending = result.get("chapter_ending_state", "")
        except Exception as e:
            logger.warning(f"分镜章节{ch['index']}生成失败: {e}")
            frames = []
            prev_ending = ""

        for frame in frames:
            frame["id"] = frame.get("id") or f"frame_{frame_seq:03d}"
            frame["sequence"] = frame_seq
            frame["chapter"] = ch.get("title", f"第{ch['index']}章")
            all_frames.append(frame)
            frame_seq += 1

    storyboard = {
        "total_frames": len(all_frames),
        "frames": all_frames,
        "global_base": ctx["global_base"],
        "template_name": req.template_name,
        "generated_chapter_count": len(ctx["chapters"]),
        "video_model": ctx["video_model"],
        "output_aspect": ctx["output_aspect"],
        "plan": plan,
    }
    save_storyboard(req.project_id, storyboard)
    # 发布完成事件
    await publish_pipeline_event(req.project_id, "storyboard", "completed", "分镜生成完成")

    settings = ctx["settings"]
    settings.setdefault("storyboard_settings", {}).update({
        "global_base": ctx["global_base"],
        "template_name": req.template_name,
        "output_aspect": ctx["output_aspect"],
    })
    save_settings(req.project_id, settings)
    return storyboard


class RegenFrameV2Request(BaseModel):
    project_id: str
    frame_id: str
    api_key: str
    template_name: str = "仿真人写实"
    global_base: str = ""
    output_aspect: str = ""


@app.post("/api/storyboard/regenerate-frame-v2")
async def regen_frame_v2(req: RegenFrameV2Request):
    storyboard = get_storyboard(req.project_id)
    if not storyboard:
        raise HTTPException(400, "请先生成分镜")
    mc = _get_model_config(req.project_id, req.api_key)
    frame = next((f for f in storyboard["frames"] if f["id"] == req.frame_id), None)
    if not frame:
        raise HTTPException(404, "分镜帧不存在")

    tpl_path = TEMPLATES_DIR / f"{req.template_name}.txt"
    template_content = tpl_path.read_text(encoding="utf-8") if tpl_path.exists() else ""

    assets = get_assets(req.project_id) or {}
    chars = [c for c in assets.get("characters", []) if c and isinstance(c, dict)]
    scenes = [s for s in assets.get("scenes", []) if s and isinstance(s, dict)]
    chars_str = "\n".join(f"{c['id']}: {c['name']}（{c.get('role','')}）" for c in chars) or "暂无"
    scenes_str = "\n".join(f"{s['id']}: {s['name']}" for s in scenes) or "暂无"

    video_model = _get_video_model(req.project_id)
    video_model_label = VIDEO_MODEL_PROFILES[video_model]["label"]
    model_reference_hint = get_v2_reference_hint(video_model)
    output_aspect = normalize_output_aspect(req.output_aspect or _get_output_aspect(req.project_id))
    output_aspect_desc = get_output_aspect_desc(output_aspect)

    system = STORYBOARD_SYSTEM_V2.format(template_content=template_content)
    prompt = (
        f"请重新生成以下分镜的视频提示词。\n\n"
        f"全局基底：{req.global_base or '未设置'}\n"
        f"模板：【{req.template_name}】\n"
        f"目标视频模型：{video_model_label}\n"
        f"素材引用规则：{model_reference_hint}\n"
        f"统一输出画幅：{output_aspect_desc}\n"
        f"场景说明：{frame.get('scene_description', '')}\n\n"
        f"本镜头涉及的角色（仅供理解剧情，禁止把外貌信息写入提示词）：{chars_str}\n"
        f"已有场景：{scenes_str}\n\n"
        f"核心要求：\n"
        f"- 角色外貌由参考图全权负责，提示词里禁止描述发型、发色、五官、服装、体型等任何外貌信息\n"
        f"- 只写角色在这一格里的动作和身体语言\n"
        f"- 声音设计：必须包含至少一句人物台词（「」）、人声状态、环境音、特效音；不写背景音乐/配乐/BGM\n\n"
        f"只输出新的video_prompt文字，不要JSON包装，不要任何说明，且只用中文。"
    )

    new_prompt = await chat(
        mc["api_key"], system, prompt, max_tokens=1000,
        provider=mc["provider"], model_name=mc["model_name"],
        bypass_cache=True,
    )
    frame["video_prompt"] = new_prompt.strip()
    for i, f in enumerate(storyboard["frames"]):
        if f["id"] == req.frame_id:
            storyboard["frames"][i]["video_prompt"] = new_prompt.strip()
            break
    storyboard["output_aspect"] = output_aspect
    save_storyboard(req.project_id, storyboard)
    return {"video_prompt": new_prompt.strip()}


# ════════════════════════════════════════════════════
# 模板管理
# ════════════════════════════════════════════════════

@app.get("/api/templates")
async def list_templates():
    return {"templates": [{"name": p.stem, "filename": p.name}
                          for p in sorted(TEMPLATES_DIR.glob("*.txt"))]}


@app.get("/api/templates/{name}")
async def get_template(name: str):
    path = TEMPLATES_DIR / f"{name}.txt"
    if not path.exists():
        raise HTTPException(404, f"模板 {name} 不存在")
    return {"name": name, "content": path.read_text(encoding="utf-8")}


class TemplateSaveRequest(BaseModel):
    content: str


@app.put("/api/templates/{name}")
async def save_template_api(name: str, req: TemplateSaveRequest):
    (TEMPLATES_DIR / f"{name}.txt").write_text(req.content, encoding="utf-8")
    return {"ok": True, "name": name}


@app.post("/api/templates/{name}/create")
async def create_template(name: str):
    path = TEMPLATES_DIR / f"{name}.txt"
    if path.exists():
        raise HTTPException(400, "模板已存在")
    blank = TEMPLATES_DIR / "空白自定义.txt"
    if blank.exists():
        path.write_text(blank.read_text(encoding="utf-8"), encoding="utf-8")
    else:
        path.write_text(f"【{name}风格提示词规则】\n\n在这里填写规则...", encoding="utf-8")
    return {"ok": True, "name": name}


# ════════════════════════════════════════════════════
# 模型 & 视频模型配置
# ════════════════════════════════════════════════════

@app.get("/api/models")
async def get_models():
    from modules.ai_client import PROVIDERS
    return {"providers": PROVIDERS}


@app.get("/api/video-models")
async def get_video_models():
    return {"default_model": DEFAULT_VIDEO_MODEL,
            "models": list(VIDEO_MODEL_PROFILES.values())}


@app.get("/api/config/all")
async def get_all_config():
    """
    统一配置出口：前端可据此动态渲染可选提供商/视频模型/画幅，避免硬编码。
    """
    from modules.ai_client import PROVIDERS

    providers = {}
    for key, cfg in PROVIDERS.items():
        providers[key] = {
            "key": key,
            "label": cfg.get("label", key),
            "base_url": cfg.get("base_url"),
            "models": cfg.get("models", []),
            "default_model": cfg.get("default_model", ""),
            "max_tokens_limit": cfg.get("max_tokens_limit"),
            "key_placeholder": cfg.get("key_placeholder", ""),
        }

    return {
        "providers": providers,
        "video_models": VIDEO_MODEL_PROFILES,
        "output_aspects": list(OUTPUT_ASPECT_PROFILES.values()),
        "defaults": {
            "video_model": DEFAULT_VIDEO_MODEL,
            "output_aspect": DEFAULT_OUTPUT_ASPECT,
        },
    }


class ModelConfigRequest(BaseModel):
    project_id: str
    provider: str
    model_name: str
    api_key: str
    img_provider: str = ""
    img_api_key: str = ""


@app.post("/api/model-config")
async def save_model_config(req: ModelConfigRequest):
    from modules.ai_client import PROVIDERS
    if req.provider not in PROVIDERS:
        raise HTTPException(400, f"不支持的模型：{req.provider}")
    mc = {
        "provider": req.provider, "model_name": req.model_name,
        "api_key": req.api_key,
        "img_provider": req.img_provider, "img_api_key": req.img_api_key,
    }
    patch_settings(req.project_id, {"model_config": mc})
    return {"model_config": mc}


class VideoModelConfigRequest(BaseModel):
    project_id: str
    video_model: str
    output_aspect: Optional[str] = None


@app.post("/api/video-model-config")
async def save_video_model_config(req: VideoModelConfigRequest):
    vm = normalize_video_model(req.video_model)
    patch: dict = {"video_model": vm}
    if req.output_aspect is not None:
        oa = normalize_output_aspect(req.output_aspect)
        settings = get_settings(req.project_id)
        sb = settings.get("storyboard_settings", {})
        sb["output_aspect"] = oa
        patch["storyboard_settings"] = sb
    patch_settings(req.project_id, patch)
    settings = get_settings(req.project_id)
    return {
        "video_model": vm,
        "output_aspect": normalize_output_aspect(
            settings.get("storyboard_settings", {}).get("output_aspect")
        ),
    }


# ── 项目设定 ──

class ProjectSettingsRequest(BaseModel):
    project_id: str
    world_setting: str = ""
    visual_style: str = ""
    sound_style: str = ""
    character_setting: str = ""


@app.post("/api/project-settings")
async def save_project_settings(req: ProjectSettingsRequest):
    ps = {
        "world_setting": req.world_setting,
        "visual_style": req.visual_style,
        "sound_style": req.sound_style,
        "character_setting": req.character_setting,
    }
    patch_settings(req.project_id, {"project_settings": ps})
    return {"project_settings": ps}


@app.get("/api/project-settings/{project_id}")
async def api_get_project_settings(project_id: str):
    settings = get_settings(project_id)
    return {"project_settings": settings.get("project_settings", {
        "world_setting": "", "visual_style": "", "sound_style": "", "character_setting": "",
    })}


# ── 风格 ──

class StyleUpdateRequest(BaseModel):
    project_id: str
    layer: str
    rule: str


@app.post("/api/style/update")
async def update_style(req: StyleUpdateRequest):
    if req.layer not in ["base", "image", "video"]:
        raise HTTPException(400, "layer 必须是 base/image/video")
    settings = get_settings(req.project_id)
    style = settings.get("style", dict(DEFAULT_STYLE))
    style[req.layer] = req.rule
    patch_settings(req.project_id, {"style": style})
    return {"style": style}


@app.get("/api/style/{project_id}")
async def get_style(project_id: str):
    settings = get_settings(project_id)
    return {"style": settings.get("style", dict(DEFAULT_STYLE))}


# ── 文件夹结构 ──

@app.get("/api/folders/{project_id}")
async def get_folders(project_id: str):
    return get_folder_structure(project_id)


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
