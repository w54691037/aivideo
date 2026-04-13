"""
漫剧AI工作室 后端 v2
主要改动：
  1. 数据层：全面改用 file_manager v2（分文件存储）
  2. 流式输出：剧本生成 + 分镜生成支持 SSE
  3. 批量提炼：TaskQueue 后台执行，/api/tasks/{id} 查询进度
  4. 视频生成：submit 立即返回，/api/videos/poll/{task_id} 轮询
"""

from fastapi import FastAPI, HTTPException, UploadFile, File, Form
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from typing import Optional
import re, os, json, asyncio, base64, mimetypes, uuid, logging, math
from datetime import datetime
from pathlib import Path
from urllib.parse import urlparse
from io import BytesIO
from PIL import Image, ImageOps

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


def _asset_library_stage_state(assets: Optional[dict]) -> tuple[str, str]:
    """
    资产库阶段判定：
    - 无素材结构：pending
    - 角色列表为空：pending
    - 任一角色没有 approved_assets：pending
    - 全部角色至少一张 approved_assets：completed
    """
    if not isinstance(assets, dict):
        return "pending", "资产库待构建"
    characters = assets.get("characters") or []
    if not characters:
        return "pending", "尚未提取角色素材"

    missing = []
    for c in characters:
        approved = (c or {}).get("approved_assets") or []
        if len(approved) == 0:
            missing.append((c or {}).get("name") or (c or {}).get("id") or "未命名角色")
    if missing:
        head = "、".join(missing[:4])
        suffix = " 等" if len(missing) > 4 else ""
        return "pending", f"待补齐角色素材：{head}{suffix}"
    return "completed", "资产库已就绪（角色均有可用素材）"


async def _publish_asset_library_stage(project_id: str, assets: Optional[dict] = None):
    source = assets if isinstance(assets, dict) else _load_assets_library(project_id, persist=False)
    status, message = _asset_library_stage_state(source)
    await publish_pipeline_event(project_id, "asset-library", status, message)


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
    assets = _load_assets_library(project_id, persist=False)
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
        lock_value = (char_locks.get(cid) or "").strip()
        cobj = char_by_id.get(cid) or {}
        cname = cobj.get("name") or cid
        if not lock_value:
            missing_chars.append(cname)
            continue
        ref = _lock_value_to_ref(project_id, assets, images, "characters", cid, lock_value)
        if not ref:
            label = lock_view_labels.get(lock_value, lock_value)
            missing_chars.append(f"{cname}（已锁定{label}但无图片）")
            continue
        label = ref.get("asset_id") or lock_view_labels.get(ref.get("slot", ""), ref.get("label", "参考"))
        char_refs.append({
            "kind": ref.get("kind", "character"),
            "id": cid,
            "slot": ref.get("slot", ""),
            "url": ref.get("url", ""),
            "resolvedUrl": ref.get("resolvedUrl", ""),
            "filename": ref.get("filename") or f"{cid}.png",
            "label": f"{cname}·{label}",
        })

    scene_id = (frame.get("scene_id") or "").strip()
    scene_obj = scene_by_id.get(scene_id) or {}
    scene_name = scene_obj.get("name") or scene_id

    scene_locked = None
    scene_lock_value = (scene_locks.get(scene_id) or "").strip() if scene_id else ""
    if scene_id and scene_lock_value:
        resolved_scene = _lock_value_to_ref(project_id, assets, images, "scenes", scene_id, scene_lock_value)
        if resolved_scene:
            scene_locked = {
                "kind": resolved_scene.get("kind", "scene"),
                "id": scene_id,
                "slot": resolved_scene.get("slot", "main"),
                "url": resolved_scene.get("url", ""),
                "resolvedUrl": resolved_scene.get("resolvedUrl", ""),
                "filename": resolved_scene.get("filename") or f"{scene_id}.png",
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


def _now_iso() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _ensure_project_exists(project_id: str):
    if not (PROJECTS_DIR / project_id).exists():
        raise HTTPException(404, "项目不存在")


def _entity_category(entity_id: str) -> str:
    if entity_id.startswith("char_"):
        return "characters"
    if entity_id.startswith("scene_"):
        return "scenes"
    raise HTTPException(400, f"无法识别实体类型：{entity_id}")


def _normalize_asset_type(asset_type: str) -> str:
    t = (asset_type or "").strip()
    mapping = {
        "side": "Si",
        "si": "Si",
        "front": "F",
        "back": "B",
        "main": "M",
    }
    t = mapping.get(t.lower(), t)
    allowed = {"T", "S", "F", "Si", "B", "M", "O", "R", "G"}
    if t not in allowed:
        raise HTTPException(400, f"不支持的 asset_type：{asset_type}")
    return t


def _asset_type_allowed_for_category(category: str, asset_type: str) -> bool:
    if category == "characters":
        return asset_type in {"T", "S", "F", "Si", "B", "O", "R", "G"}
    return asset_type in {"M", "R", "G"}


def _sanitize_outfit_label(label: str) -> str:
    v = re.sub(r"[^\w\u4e00-\u9fa5\-]+", "_", (label or "").strip())
    v = re.sub(r"_+", "_", v).strip("_")
    return v


def _legacy_slot_asset_type(category: str, slot: str) -> str:
    s = (slot or "").strip().lower()
    if category == "characters":
        if s == "front":
            return "F"
        if s == "side":
            return "Si"
        if s == "back":
            return "B"
        if s == "main":
            return "S"
        return "R"
    if s == "main":
        return "M"
    return "R"


def _ensure_entity_library_fields(entity: dict, category: str) -> bool:
    changed = False
    if "approved_assets" not in entity or not isinstance(entity.get("approved_assets"), list):
        entity["approved_assets"] = []
        changed = True
    if "generation_sessions" not in entity or not isinstance(entity.get("generation_sessions"), list):
        entity["generation_sessions"] = []
        changed = True
    if category == "characters" and ("outfits" not in entity or not isinstance(entity.get("outfits"), list)):
        entity["outfits"] = []
        changed = True
    return changed


def _ensure_assets_library_shape(project_id: str, assets: dict) -> tuple[dict, bool]:
    changed = False
    if not isinstance(assets, dict):
        assets = {}
        changed = True
    if "characters" not in assets or not isinstance(assets.get("characters"), list):
        assets["characters"] = []
        changed = True
    if "scenes" not in assets or not isinstance(assets.get("scenes"), list):
        assets["scenes"] = []
        changed = True
    if "asset_groups" not in assets or not isinstance(assets.get("asset_groups"), list):
        assets["asset_groups"] = []
        changed = True

    for category in ("characters", "scenes"):
        for entity in assets.get(category, []):
            if isinstance(entity, dict):
                if _ensure_entity_library_fields(entity, category):
                    changed = True

    # 兼容旧项目：把已有槽位图导入 approved_assets（仅首次导入）
    images = list_project_images(project_id)
    for category in ("characters", "scenes"):
        for entity in assets.get(category, []):
            if not isinstance(entity, dict):
                continue
            entity_id = entity.get("id", "")
            if not entity_id:
                continue
            approved_assets = entity.get("approved_assets", [])
            existing_urls = {a.get("url") for a in approved_assets if isinstance(a, dict)}
            slots = (images.get(category, {}) or {}).get(entity_id, {})
            if not isinstance(slots, dict):
                continue
            for slot, url in slots.items():
                if slot == "views" or not isinstance(url, str) or not url:
                    continue
                if url in existing_urls:
                    continue
                parsed = Path(urlparse(url).path)
                basename = parsed.name or ""
                ext = (parsed.suffix or ".png").lower()
                stem = parsed.stem
                if not stem or stem in {"main", "front", "side", "back"}:
                    asset_id = f"{entity_id}_LEG_{slot}"
                    filename = f"{asset_id}{ext}"
                else:
                    asset_id = stem
                    filename = basename
                approved_assets.append({
                    "asset_id": asset_id,
                    "filename": filename,
                    "url": url,
                    "type": _legacy_slot_asset_type(category, slot),
                    "outfit_label": "",
                    "source": "legacy_import",
                    "source_note": "自动导入旧版槽位素材",
                    "generation_session_id": None,
                    "approved_at": _now_iso(),
                    "used_in_frames": [],
                })
                existing_urls.add(url)
                changed = True
    return assets, changed


def _load_assets_library(project_id: str, persist: bool = True) -> dict:
    _ensure_project_exists(project_id)
    assets = get_assets(project_id) or {"characters": [], "scenes": []}
    assets, changed = _ensure_assets_library_shape(project_id, assets)
    if changed and persist:
        save_assets(project_id, assets)
    return assets


def _find_entity_record(assets: dict, entity_id: str, create: bool = False) -> tuple[Optional[dict], str]:
    category = _entity_category(entity_id)
    entities = assets.setdefault(category, [])
    for entity in entities:
        if isinstance(entity, dict) and entity.get("id") == entity_id:
            _ensure_entity_library_fields(entity, category)
            return entity, category
    if not create:
        return None, category
    entity = {
        "id": entity_id,
        "name": entity_id,
        "approved_assets": [],
        "generation_sessions": [],
    }
    if category == "characters":
        entity["outfits"] = []
    entities.append(entity)
    return entity, category


def generate_asset_filename(
    project_id: str,
    entity_id: str,
    asset_type: str,
    ext: str = ".png",
    outfit_label: str = "",
    assets: Optional[dict] = None,
) -> str:
    category = _entity_category(entity_id)
    normalized_type = _normalize_asset_type(asset_type)
    if not _asset_type_allowed_for_category(category, normalized_type):
        raise HTTPException(400, f"{category} 不支持素材类型 {normalized_type}")
    ext = (ext or ".png").strip().lower()
    if not ext.startswith("."):
        ext = f".{ext}"

    if normalized_type == "O":
        outfit = _sanitize_outfit_label(outfit_label)
        if not outfit:
            raise HTTPException(400, "装扮类型 O 需要 outfit_label")
        prefix = f"{entity_id}_O_{outfit}_"
    else:
        prefix = f"{entity_id}_{normalized_type}_"

    max_seq = 0
    asset_dir = PROJECTS_DIR / project_id / category / entity_id
    if asset_dir.exists():
        for f in asset_dir.iterdir():
            if not f.is_file():
                continue
            stem = f.stem
            if not stem.startswith(prefix):
                continue
            tail = stem[len(prefix):]
            if tail.isdigit():
                max_seq = max(max_seq, int(tail))

    library = assets if isinstance(assets, dict) else (get_assets(project_id) or {})
    entity, _ = _find_entity_record(library, entity_id, create=False)
    if entity:
        for item in entity.get("approved_assets", []):
            fn = Path(item.get("filename") or "").stem
            if not fn.startswith(prefix):
                continue
            tail = fn[len(prefix):]
            if tail.isdigit():
                max_seq = max(max_seq, int(tail))

    seq = f"{max_seq + 1:03d}"
    return f"{prefix}{seq}{ext}"


def _append_approved_asset(assets: dict, entity_id: str, asset_item: dict):
    entity, category = _find_entity_record(assets, entity_id, create=True)
    if not entity:
        raise HTTPException(404, f"实体不存在：{entity_id}")
    _ensure_entity_library_fields(entity, category)
    approved_assets = entity["approved_assets"]
    asset_id = asset_item.get("asset_id")
    idx = next((i for i, a in enumerate(approved_assets) if a.get("asset_id") == asset_id), -1)
    if idx >= 0:
        approved_assets[idx] = asset_item
    else:
        approved_assets.insert(0, asset_item)


def _append_generation_session(assets: dict, entity_id: str, session: dict):
    entity, category = _find_entity_record(assets, entity_id, create=True)
    if not entity:
        raise HTTPException(404, f"实体不存在：{entity_id}")
    _ensure_entity_library_fields(entity, category)
    sessions = entity["generation_sessions"]
    idx = next((i for i, s in enumerate(sessions) if s.get("session_id") == session.get("session_id")), -1)
    if idx >= 0:
        sessions[idx] = session
    else:
        sessions.insert(0, session)


def _find_generation_result(assets: dict, entity_id: str, session_id: str, result_id: str):
    entity, _ = _find_entity_record(assets, entity_id, create=False)
    if not entity:
        return None, None, None
    sessions = entity.get("generation_sessions", [])
    session = next((s for s in sessions if s.get("session_id") == session_id), None)
    if not session:
        return entity, None, None
    result = next((r for r in session.get("results", []) if r.get("id") == result_id), None)
    return entity, session, result


def _iter_approved_assets(assets: dict):
    for category in ("characters", "scenes"):
        for entity in assets.get(category, []):
            if not isinstance(entity, dict):
                continue
            entity_id = entity.get("id", "")
            for item in entity.get("approved_assets", []):
                if not isinstance(item, dict):
                    continue
                yield category, entity_id, entity, item


def _find_approved_asset_by_id(assets: dict, asset_id: str, preferred_entity_id: str = ""):
    if preferred_entity_id:
        entity, category = _find_entity_record(assets, preferred_entity_id, create=False)
        if entity:
            hit = next((a for a in entity.get("approved_assets", []) if a.get("asset_id") == asset_id), None)
            if hit:
                return category, preferred_entity_id, entity, hit
    for category, entity_id, entity, item in _iter_approved_assets(assets):
        if item.get("asset_id") == asset_id:
            return category, entity_id, entity, item
    return None, None, None, None


def _get_asset_group(assets: dict, group_id: str) -> Optional[dict]:
    return next((g for g in assets.get("asset_groups", []) if g.get("group_id") == group_id), None)


def _resolve_local_image_path(url: str) -> Path:
    u = (url or "").strip()
    if not u.startswith("/images/"):
        raise HTTPException(400, f"仅支持项目内图片路径：{u}")
    rel = u[len("/images/"):]
    path = (PROJECTS_DIR / rel).resolve()
    base = PROJECTS_DIR.resolve()
    if not str(path).startswith(str(base)):
        raise HTTPException(400, "图片路径非法")
    if not path.exists():
        raise HTTPException(404, f"图片不存在：{u}")
    return path


async def _load_image_from_url(url: str) -> Image.Image:
    u = (url or "").strip()
    if not u:
        raise HTTPException(400, "图片URL不能为空")
    if u.startswith("/images/"):
        p = _resolve_local_image_path(u)
        return Image.open(p).convert("RGB")
    if u.startswith("http://") or u.startswith("https://"):
        import httpx as _httpx
        async with _httpx.AsyncClient(timeout=60.0) as client:
            r = await client.get(u)
        if r.status_code >= 400:
            raise HTTPException(502, f"读取远程图片失败（HTTP {r.status_code}）")
        return Image.open(BytesIO(r.content)).convert("RGB")
    raise HTTPException(400, f"不支持的图片URL：{u}")


def _compose_grid(images: list[Image.Image], layout: str = "horizontal", gap: int = 0) -> Image.Image:
    if not images:
        raise HTTPException(400, "资产组没有可拼合的图片")
    layout = (layout or "horizontal").strip().lower()
    gap = max(0, int(gap or 0))
    if layout not in {"horizontal", "grid_3x3", "grid_4x4"}:
        raise HTTPException(400, "layout 仅支持 horizontal / grid_3x3 / grid_4x4")

    if layout == "horizontal":
        cols = len(images)
    elif layout == "grid_4x4":
        cols = 4
    else:
        cols = 3
    rows = max(1, math.ceil(len(images) / cols))

    cell_w = max(img.width for img in images)
    cell_h = max(img.height for img in images)
    canvas_w = cols * cell_w + (cols - 1) * gap
    canvas_h = rows * cell_h + (rows - 1) * gap
    canvas = Image.new("RGB", (canvas_w, canvas_h), color=(255, 255, 255))

    for idx, img in enumerate(images):
        row = idx // cols
        col = idx % cols
        if row >= rows:
            break
        fitted = ImageOps.contain(img, (cell_w, cell_h))
        x = col * (cell_w + gap) + (cell_w - fitted.width) // 2
        y = row * (cell_h + gap) + (cell_h - fitted.height) // 2
        canvas.paste(fitted, (x, y))
    return canvas


def _lock_value_to_ref(
    project_id: str,
    assets: dict,
    images: dict,
    category: str,
    entity_id: str,
    lock_value: str,
) -> Optional[dict]:
    value = (lock_value or "").strip()
    if not value:
        return None

    # 兼容旧锁：slot 模式
    if value in {"main", "front", "side", "back"}:
        if category == "characters":
            url = _get_image_slot_url(images, "characters", entity_id, value)
        else:
            url = _pick_scene_main_url(images, entity_id) if value == "main" else ""
        if not url:
            return None
        return {
            "kind": "character" if category == "characters" else "scene",
            "id": entity_id,
            "slot": value,
            "url": url,
            "resolvedUrl": url if url.startswith("http") else f"http://localhost:8000{url}",
            "filename": Path(urlparse(url).path).name or f"{entity_id}_{value}.png",
            "label": value,
        }

    # 新锁：asset_id
    _, _, entity, item = _find_approved_asset_by_id(assets, value, preferred_entity_id=entity_id)
    if entity and item and item.get("url"):
        url = item["url"]
        return {
            "kind": "character" if category == "characters" else "scene",
            "id": entity_id,
            "slot": item.get("type") or "",
            "url": url,
            "resolvedUrl": url if url.startswith("http") else f"http://localhost:8000{url}",
            "filename": item.get("filename") or Path(urlparse(url).path).name,
            "label": item.get("asset_id") or value,
            "asset_id": item.get("asset_id") or value,
        }

    # 新锁：group_id（使用已拼合图）
    if value.startswith("group_"):
        group = _get_asset_group(assets, value)
        if group and group.get("composed_url"):
            url = group["composed_url"]
            return {
                "kind": "group",
                "id": value,
                "slot": "group",
                "url": url,
                "resolvedUrl": url if url.startswith("http") else f"http://localhost:8000{url}",
                "filename": Path(urlparse(url).path).name or f"{value}.png",
                "label": group.get("label") or value,
                "group_id": value,
            }
    return None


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
        "stage": "story",           # 阶段标识：text-import, story, assets, asset-library, storyboard, video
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

            asset_library_status, _asset_library_message = _asset_library_stage_state(assets)
            initial_events = [
                {"type": "stage_update", "stage": "text-import", "status": "completed" if story else "pending", "timestamp": datetime.now().isoformat()},
                {"type": "stage_update", "stage": "story", "status": "completed" if story else "pending", "timestamp": datetime.now().isoformat()},
                {"type": "stage_update", "stage": "assets", "status": "completed" if assets else "pending", "timestamp": datetime.now().isoformat()},
                {"type": "stage_update", "stage": "asset-library", "status": asset_library_status, "timestamp": datetime.now().isoformat()},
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
    await publish_pipeline_event(project_id, "asset-library", "pending", "等待素材入库")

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
    await _publish_asset_library_stage(req.project_id, assets)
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


# ── 资产库（approved_assets / generation_sessions / asset_groups）──

@app.get("/api/assets/library/{project_id}")
async def get_asset_library(project_id: str):
    assets = _load_assets_library(project_id, persist=True)
    characters = assets.get("characters", [])
    scenes = assets.get("scenes", [])
    approved_count = sum(len((x or {}).get("approved_assets", [])) for x in characters + scenes)
    pending_count = sum(
        1
        for entity in (characters + scenes)
        for sess in (entity or {}).get("generation_sessions", [])
        for res in (sess or {}).get("results", [])
        if (res or {}).get("status") == "draft"
    )
    return {
        "project_id": project_id,
        "characters": characters,
        "scenes": scenes,
        "asset_groups": assets.get("asset_groups", []),
        "stats": {
            "approved_total": approved_count,
            "draft_total": pending_count,
        },
    }


@app.post("/api/assets/upload")
async def upload_asset(
    project_id: str = Form(...),
    entity_id: str = Form(...),
    asset_type: str = Form(...),
    outfit_label: str = Form(""),
    source_note: str = Form(""),
    source: str = Form("external_upload"),
    file: UploadFile = File(...),
):
    assets = _load_assets_library(project_id, persist=True)
    _, category = _find_entity_record(assets, entity_id, create=True)
    normalized_type = _normalize_asset_type(asset_type)
    if not _asset_type_allowed_for_category(category, normalized_type):
        raise HTTPException(400, f"{category} 不支持素材类型 {normalized_type}")

    ext = Path(file.filename or "asset.png").suffix.lower() or ".png"
    filename = generate_asset_filename(
        project_id=project_id,
        entity_id=entity_id,
        asset_type=normalized_type,
        outfit_label=outfit_label,
        ext=ext,
        assets=assets,
    )
    save_dir = PROJECTS_DIR / project_id / category / entity_id
    save_dir.mkdir(parents=True, exist_ok=True)
    (save_dir / filename).write_bytes(await file.read())

    url = f"/images/{project_id}/{category}/{entity_id}/{filename}"
    asset_id = Path(filename).stem
    source_value = (source or "").strip() or ("external_upload" if source_note else "workshop")
    approved_item = {
        "asset_id": asset_id,
        "filename": filename,
        "url": url,
        "type": normalized_type,
        "outfit_label": _sanitize_outfit_label(outfit_label),
        "source": source_value,
        "source_note": source_note,
        "generation_session_id": None,
        "approved_at": _now_iso(),
        "used_in_frames": [],
    }
    _append_approved_asset(assets, entity_id, approved_item)
    save_assets(project_id, assets)
    await _publish_asset_library_stage(project_id, assets)
    return approved_item


class GenerationRefImage(BaseModel):
    url: str
    role: str = "reference"
    weight: float = 1.0


class GenerationRecipe(BaseModel):
    workflow_type: str = "text_driven"  # text_driven | outfit_swap | img2img
    ref_images: list[GenerationRefImage] = Field(default_factory=list)
    prompt: str
    constraint_prompt: str = ""
    negative_prompt: str = ""
    seed: Optional[int] = None
    cfg_scale: float = 7.5
    strength: float = 0.75
    lock_face: bool = True
    lock_body_proportion: bool = True
    lock_skin: bool = True
    lock_hairstyle: bool = False


class GenerateAssetRequest(BaseModel):
    project_id: str
    entity_id: str
    asset_type: str = "R"
    outfit_label: str = ""
    recipe: GenerationRecipe
    img_api_key: str
    batch_size: int = 4
    width: int = 0
    height: int = 0
    source_note: str = ""


def _build_constraint_prompt(recipe: GenerationRecipe) -> str:
    locked = []
    if recipe.lock_face:
        locked.append("人脸特征")
    if recipe.lock_skin:
        locked.append("肤质")
    if recipe.lock_body_proportion:
        locked.append("身材头身比")
    if recipe.lock_hairstyle:
        locked.append("发型")
    if not locked:
        return ""
    return f"保持图1{ '、'.join(locked) }不变，换图2装扮"


@app.post("/api/assets/generate")
async def generate_asset_images(req: GenerateAssetRequest):
    assets = _load_assets_library(req.project_id, persist=True)
    _, category = _find_entity_record(assets, req.entity_id, create=True)
    normalized_type = _normalize_asset_type(req.asset_type)
    if not _asset_type_allowed_for_category(category, normalized_type):
        raise HTTPException(400, f"{category} 不支持素材类型 {normalized_type}")

    workflow_type = (req.recipe.workflow_type or "text_driven").strip().lower()
    if workflow_type not in {"text_driven", "outfit_swap", "img2img"}:
        raise HTTPException(400, f"不支持的 workflow_type：{req.recipe.workflow_type}")
    batch_size = max(1, min(12, int(req.batch_size or 1)))
    prompt_base = (req.recipe.prompt or "").strip()
    if not prompt_base:
        raise HTTPException(400, "recipe.prompt 不能为空")

    constraint = (req.recipe.constraint_prompt or "").strip()
    if workflow_type == "outfit_swap" and not constraint:
        constraint = _build_constraint_prompt(req.recipe)

    prompt_used = f"{constraint}，{prompt_base}" if constraint else prompt_base
    w, h, output_aspect = _get_image_size(req.project_id)
    if req.width > 0 and req.height > 0:
        w, h = int(req.width), int(req.height)
    else:
        aspect_instruction = "竖屏构图，画幅9:16" if output_aspect == "9:16" else "横屏构图，画幅16:9"
        prompt_used = f"{aspect_instruction}，{prompt_used}"

    # 解析参考图列表（前端可能传 base64 data URI 或本地相对路径）
    ref_images_list = [
        {"url": ri.url, "role": ri.role, "weight": ri.weight}
        for ri in (req.recipe.ref_images or [])
        if ri.url
    ]

    results = []
    for _ in range(batch_size):
        result_id = f"result_{uuid.uuid4().hex[:8]}"
        try:
            img_bytes = await _call_dreamina(
                prompt_used,
                req.img_api_key,
                width=w,
                height=h,
                ref_images=ref_images_list if ref_images_list else None,
                workflow_type=workflow_type,
                strength=float(req.recipe.strength or 0.75),
                project_id=req.project_id,
            )
            filename = generate_asset_filename(
                project_id=req.project_id,
                entity_id=req.entity_id,
                asset_type=normalized_type,
                outfit_label=req.outfit_label,
                ext=".png",
                assets=assets,
            )
            save_dir = PROJECTS_DIR / req.project_id / category / req.entity_id
            save_dir.mkdir(parents=True, exist_ok=True)
            (save_dir / filename).write_bytes(img_bytes)
            url = f"/images/{req.project_id}/{category}/{req.entity_id}/{filename}"
            results.append({
                "id": result_id,
                "asset_id": Path(filename).stem,
                "filename": filename,
                "url": url,
                "status": "draft",
                "note": "",
                "seed": req.recipe.seed,
                "type": normalized_type,
                "outfit_label": _sanitize_outfit_label(req.outfit_label),
            })
        except Exception as e:
            results.append({
                "id": result_id,
                "asset_id": "",
                "filename": "",
                "url": "",
                "status": "failed",
                "note": "",
                "error": str(e),
                "seed": req.recipe.seed,
                "type": normalized_type,
                "outfit_label": _sanitize_outfit_label(req.outfit_label),
            })

    session_id = f"sess_{uuid.uuid4().hex[:8]}"
    recipe_payload = req.recipe.model_dump() if hasattr(req.recipe, "model_dump") else req.recipe.dict()
    session = {
        "session_id": session_id,
        "created_at": _now_iso(),
        "workflow_type": workflow_type,
        "asset_type": normalized_type,
        "outfit_label": _sanitize_outfit_label(req.outfit_label),
        "prompt_used": prompt_used,
        "image_size": {"width": w, "height": h},
        "source_note": req.source_note,
        "recipe": recipe_payload,
        "results": results,
    }
    _append_generation_session(assets, req.entity_id, session)
    save_assets(req.project_id, assets)
    return {
        "session_id": session_id,
        "results": results,
        "workflow_type": workflow_type,
        "prompt_used": prompt_used,
        "width": w,
        "height": h,
    }


class ApproveGenerationResultRequest(BaseModel):
    project_id: str
    entity_id: str
    session_id: str
    result_id: str
    note: str = ""


@app.post("/api/assets/approve-result")
async def approve_generation_result(req: ApproveGenerationResultRequest):
    assets = _load_assets_library(req.project_id, persist=True)
    _, session, result = _find_generation_result(assets, req.entity_id, req.session_id, req.result_id)
    if not session:
        raise HTTPException(404, f"未找到 session：{req.session_id}")
    if not result:
        raise HTTPException(404, f"未找到 result：{req.result_id}")
    if not result.get("url"):
        raise HTTPException(400, "该结果没有可用图片URL，无法批准")

    result["status"] = "approved"
    if req.note.strip():
        result["note"] = req.note.strip()
    result["approved_at"] = _now_iso()

    asset_id = result.get("asset_id") or Path(urlparse(result.get("url", "")).path).stem
    filename = result.get("filename") or Path(urlparse(result.get("url", "")).path).name
    asset_type = result.get("type") or session.get("asset_type") or ("M" if req.entity_id.startswith("scene_") else "R")
    approved_item = {
        "asset_id": asset_id,
        "filename": filename,
        "url": result.get("url"),
        "type": _normalize_asset_type(asset_type),
        "outfit_label": result.get("outfit_label") or session.get("outfit_label") or "",
        "source": "workshop",
        "source_note": session.get("source_note") or "",
        "generation_session_id": req.session_id,
        "approved_at": result["approved_at"],
        "used_in_frames": [],
    }
    _append_approved_asset(assets, req.entity_id, approved_item)
    save_assets(req.project_id, assets)
    await _publish_asset_library_stage(req.project_id, assets)
    return {"ok": True, "approved_asset": approved_item}


class UpdateGenerationResultStatusRequest(BaseModel):
    project_id: str
    entity_id: str
    session_id: str
    result_id: str
    status: str  # draft / approved / rejected
    note: str = ""


@app.post("/api/assets/result-status")
async def update_generation_result_status(req: UpdateGenerationResultStatusRequest):
    status = (req.status or "").strip().lower()
    if status not in {"draft", "approved", "rejected"}:
        raise HTTPException(400, "status 必须是 draft / approved / rejected")
    assets = _load_assets_library(req.project_id, persist=True)
    _, session, result = _find_generation_result(assets, req.entity_id, req.session_id, req.result_id)
    if not session:
        raise HTTPException(404, f"未找到 session：{req.session_id}")
    if not result:
        raise HTTPException(404, f"未找到 result：{req.result_id}")

    result["status"] = status
    result["updated_at"] = _now_iso()
    if req.note.strip():
        result["note"] = req.note.strip()

    approved_asset = None
    if status == "approved":
        if not result.get("url"):
            raise HTTPException(400, "该结果没有可用图片URL，无法批准")
        asset_id = result.get("asset_id") or Path(urlparse(result.get("url", "")).path).stem
        filename = result.get("filename") or Path(urlparse(result.get("url", "")).path).name
        asset_type = result.get("type") or session.get("asset_type") or ("M" if req.entity_id.startswith("scene_") else "R")
        approved_asset = {
            "asset_id": asset_id,
            "filename": filename,
            "url": result.get("url"),
            "type": _normalize_asset_type(asset_type),
            "outfit_label": result.get("outfit_label") or session.get("outfit_label") or "",
            "source": "workshop",
            "source_note": session.get("source_note") or "",
            "generation_session_id": req.session_id,
            "approved_at": _now_iso(),
            "used_in_frames": [],
        }
        _append_approved_asset(assets, req.entity_id, approved_asset)

    save_assets(req.project_id, assets)
    await _publish_asset_library_stage(req.project_id, assets)
    return {"ok": True, "result": result, "approved_asset": approved_asset}


class ApproveResultCompatRequest(BaseModel):
    project_id: str
    session_id: str
    result_id: str
    entity_id: str = ""
    character_id: str = ""
    scene_id: str = ""
    note: str = ""


@app.post("/api/images/approve-result")
async def approve_result_compat(req: ApproveResultCompatRequest):
    entity_id = (req.entity_id or req.character_id or req.scene_id).strip()
    if not entity_id:
        raise HTTPException(400, "缺少 entity_id / character_id / scene_id")
    return await approve_generation_result(ApproveGenerationResultRequest(
        project_id=req.project_id,
        entity_id=entity_id,
        session_id=req.session_id,
        result_id=req.result_id,
        note=req.note,
    ))


class ContinueFromResultRequest(BaseModel):
    project_id: str
    session_id: str
    result_id: str
    img_api_key: str
    entity_id: str = ""
    character_id: str = ""
    scene_id: str = ""
    batch_size: int = 4
    prompt_override: str = ""
    asset_type: str = ""
    outfit_label: str = ""
    source_note: str = ""


@app.post("/api/images/continue-from-result")
async def continue_from_result(req: ContinueFromResultRequest):
    entity_id = (req.entity_id or req.character_id or req.scene_id).strip()
    if not entity_id:
        raise HTTPException(400, "缺少 entity_id / character_id / scene_id")

    assets = _load_assets_library(req.project_id, persist=True)
    _, session, result = _find_generation_result(assets, entity_id, req.session_id, req.result_id)
    if not session:
        raise HTTPException(404, f"未找到 session：{req.session_id}")
    if not result:
        raise HTTPException(404, f"未找到 result：{req.result_id}")
    if not result.get("url"):
        raise HTTPException(400, "该结果没有可用图片URL，无法继续生成")

    raw_recipe = session.get("recipe") or {}
    workflow_type = (raw_recipe.get("workflow_type") or session.get("workflow_type") or "text_driven").strip()
    prompt = (req.prompt_override or raw_recipe.get("prompt") or session.get("prompt_used") or "").strip()
    if not prompt:
        raise HTTPException(400, "原会话没有可复用提示词，请传 prompt_override")

    ref_images = list(raw_recipe.get("ref_images") or [])
    ref_images.insert(0, {
        "url": result.get("url"),
        "role": "continue_from",
        "weight": 1.0,
    })
    recipe = GenerationRecipe(
        workflow_type=workflow_type,
        ref_images=[GenerationRefImage(**x) for x in ref_images if isinstance(x, dict) and x.get("url")],
        prompt=prompt,
        constraint_prompt=raw_recipe.get("constraint_prompt", ""),
        negative_prompt=raw_recipe.get("negative_prompt", ""),
        seed=result.get("seed") if result.get("seed") is not None else raw_recipe.get("seed"),
        cfg_scale=float(raw_recipe.get("cfg_scale", 7.5)),
        strength=float(raw_recipe.get("strength", 0.75)),
        lock_face=bool(raw_recipe.get("lock_face", True)),
        lock_body_proportion=bool(raw_recipe.get("lock_body_proportion", True)),
        lock_skin=bool(raw_recipe.get("lock_skin", True)),
        lock_hairstyle=bool(raw_recipe.get("lock_hairstyle", False)),
    )

    return await generate_asset_images(GenerateAssetRequest(
        project_id=req.project_id,
        entity_id=entity_id,
        asset_type=req.asset_type or session.get("asset_type") or result.get("type") or ("M" if entity_id.startswith("scene_") else "R"),
        outfit_label=req.outfit_label or session.get("outfit_label") or result.get("outfit_label") or "",
        recipe=recipe,
        img_api_key=req.img_api_key,
        batch_size=req.batch_size,
        source_note=req.source_note or f"continue_from:{req.result_id}",
    ))


class AssetGroupFrameModel(BaseModel):
    order: int = 0
    asset_id: str
    note: str = ""


class AssetGroupUpsertRequest(BaseModel):
    project_id: str
    group_id: str = ""
    label: str
    description: str = ""
    frames: list[AssetGroupFrameModel] = Field(default_factory=list)
    layout: str = "horizontal"
    gap: int = 0
    used_in_frames: list[str] = Field(default_factory=list)


@app.get("/api/assets/groups/{project_id}")
async def get_asset_groups(project_id: str):
    assets = _load_assets_library(project_id, persist=True)
    return {"project_id": project_id, "asset_groups": assets.get("asset_groups", [])}


@app.post("/api/assets/groups/upsert")
async def upsert_asset_group(req: AssetGroupUpsertRequest):
    layout = (req.layout or "horizontal").strip().lower()
    if layout not in {"horizontal", "grid_3x3", "grid_4x4"}:
        raise HTTPException(400, "layout 仅支持 horizontal / grid_3x3 / grid_4x4")
    if not req.frames:
        raise HTTPException(400, "frames 不能为空")

    assets = _load_assets_library(req.project_id, persist=True)
    frame_list = []
    for i, frame in enumerate(sorted(req.frames, key=lambda x: x.order)):
        asset_id = (frame.asset_id or "").strip()
        if not asset_id:
            continue
        _, _, _, item = _find_approved_asset_by_id(assets, asset_id)
        if not item:
            raise HTTPException(404, f"资产不存在：{asset_id}")
        frame_list.append({
            "order": i + 1,
            "asset_id": asset_id,
            "note": frame.note or "",
        })
    if not frame_list:
        raise HTTPException(400, "frames 中没有有效资产")

    groups = assets.setdefault("asset_groups", [])
    group_id = (req.group_id or "").strip() or f"group_{uuid.uuid4().hex[:8]}"
    group = next((g for g in groups if g.get("group_id") == group_id), None)
    if not group:
        group = {"group_id": group_id, "created_at": _now_iso()}
        groups.append(group)

    group.update({
        "label": req.label.strip() or group_id,
        "description": req.description or "",
        "frames": frame_list,
        "layout": layout,
        "gap": max(0, int(req.gap or 0)),
        "used_in_frames": [x for x in req.used_in_frames if isinstance(x, str)],
        "updated_at": _now_iso(),
    })
    save_assets(req.project_id, assets)
    return {"ok": True, "group": group}


@app.post("/api/assets/groups/{group_id}/compose")
async def compose_asset_group(group_id: str, project_id: str, entity_id: str = ""):
    assets = _load_assets_library(project_id, persist=True)
    group = _get_asset_group(assets, group_id)
    if not group:
        raise HTTPException(404, f"资产组不存在：{group_id}")
    frames = sorted(group.get("frames", []), key=lambda x: x.get("order", 0))
    if not frames:
        raise HTTPException(400, "资产组没有可拼合帧")

    images = []
    for frame in frames:
        asset_id = frame.get("asset_id")
        _, _, _, item = _find_approved_asset_by_id(assets, asset_id)
        if not item:
            raise HTTPException(404, f"资产不存在：{asset_id}")
        images.append(await _load_image_from_url(item.get("url", "")))

    composed = _compose_grid(images, layout=group.get("layout", "horizontal"), gap=group.get("gap", 0))
    buf = BytesIO()
    composed.save(buf, format="PNG")
    img_bytes = buf.getvalue()

    composed_asset = None
    if entity_id.strip():
        eid = entity_id.strip()
        category = _entity_category(eid)
        filename = generate_asset_filename(
            project_id=project_id,
            entity_id=eid,
            asset_type="G",
            ext=".png",
            assets=assets,
        )
        save_dir = PROJECTS_DIR / project_id / category / eid
        save_dir.mkdir(parents=True, exist_ok=True)
        (save_dir / filename).write_bytes(img_bytes)
        url = f"/images/{project_id}/{category}/{eid}/{filename}"
        composed_asset = {
            "asset_id": Path(filename).stem,
            "filename": filename,
            "url": url,
            "type": "G",
            "outfit_label": "",
            "source": "asset_group",
            "source_note": f"由资产组 {group_id} 拼合生成",
            "generation_session_id": None,
            "approved_at": _now_iso(),
            "used_in_frames": [],
        }
        _append_approved_asset(assets, eid, composed_asset)
    else:
        save_dir = PROJECTS_DIR / project_id / "asset_groups" / group_id / "composed"
        save_dir.mkdir(parents=True, exist_ok=True)
        filename = f"{group_id}_{datetime.now().strftime('%Y%m%d_%H%M%S')}.png"
        (save_dir / filename).write_bytes(img_bytes)
        url = f"/images/{project_id}/asset_groups/{group_id}/composed/{filename}"

    group["composed_url"] = url
    group["composed_at"] = _now_iso()
    group["updated_at"] = _now_iso()
    save_assets(project_id, assets)
    await _publish_asset_library_stage(project_id, assets)
    return {"ok": True, "group_id": group_id, "composed_url": url, "composed_asset": composed_asset}


# ════════════════════════════════════════════════════
# 图片管理
# ════════════════════════════════════════════════════
# 参考图上传（工作台专用，临时存储，不入资产库）
# ════════════════════════════════════════════════════

@app.post("/api/images/upload-ref")
async def upload_ref_image(
    project_id: str = Form(...),
    file: UploadFile = File(...),
):
    """
    工作台参考图上传。
    存入 projects/{id}/ref_temp/ 目录，返回可访问的 URL。
    不写入资产库，仅供当前会话使用。
    """
    _ensure_project_exists(project_id)
    ext = Path(file.filename or "ref.png").suffix.lower() or ".png"
    filename = f"ref_{uuid.uuid4().hex[:10]}{ext}"
    save_dir = PROJECTS_DIR / project_id / "ref_temp"
    save_dir.mkdir(parents=True, exist_ok=True)
    (save_dir / filename).write_bytes(await file.read())
    url = f"/images/{project_id}/ref_temp/{filename}"
    return {"ok": True, "url": url, "filename": filename}


# ── 调整提示词再生成（复用已有会话的配方，替换提示词）──

class RegenerateWithPromptRequest(BaseModel):
    project_id: str
    entity_id: str
    session_id: str
    result_id: str
    img_api_key: str
    new_prompt: str
    batch_size: int = 4
    asset_type: str = ""
    outfit_label: str = ""


@app.post("/api/images/regenerate-with-prompt")
async def regenerate_with_prompt(req: RegenerateWithPromptRequest):
    """
    基于已有会话的 recipe（保留参考图、参数等），只替换提示词，重新生成。
    """
    if not req.new_prompt.strip():
        raise HTTPException(400, "new_prompt 不能为空")

    assets = _load_assets_library(req.project_id, persist=True)
    _, session, _ = _find_generation_result(
        assets, req.entity_id, req.session_id, req.result_id
    )
    if not session:
        raise HTTPException(404, f"未找到 session：{req.session_id}")

    raw_recipe = session.get("recipe") or {}
    workflow_type = (
        raw_recipe.get("workflow_type") or session.get("workflow_type") or "text_driven"
    ).strip()

    recipe = GenerationRecipe(
        workflow_type=workflow_type,
        ref_images=[
            GenerationRefImage(**x)
            for x in (raw_recipe.get("ref_images") or [])
            if isinstance(x, dict) and x.get("url")
        ],
        prompt=req.new_prompt.strip(),
        constraint_prompt=raw_recipe.get("constraint_prompt", ""),
        negative_prompt=raw_recipe.get("negative_prompt", ""),
        seed=raw_recipe.get("seed"),
        cfg_scale=float(raw_recipe.get("cfg_scale", 7.5)),
        strength=float(raw_recipe.get("strength", 0.75)),
        lock_face=bool(raw_recipe.get("lock_face", True)),
        lock_body_proportion=bool(raw_recipe.get("lock_body_proportion", True)),
        lock_skin=bool(raw_recipe.get("lock_skin", True)),
        lock_hairstyle=bool(raw_recipe.get("lock_hairstyle", False)),
    )

    return await generate_asset_images(
        GenerateAssetRequest(
            project_id=req.project_id,
            entity_id=req.entity_id,
            asset_type=req.asset_type or session.get("asset_type") or "R",
            outfit_label=req.outfit_label or session.get("outfit_label") or "",
            recipe=recipe,
            img_api_key=req.img_api_key,
            batch_size=max(1, min(12, int(req.batch_size or 1))),
            source_note=f"adjusted_prompt_from:{req.session_id}",
        )
    )


# ════════════════════════════════════════════════════

@app.post("/api/images/upload")
async def upload_image(
    project_id: str,
    category: str,
    item_id: str,
    view: Optional[str] = None,
    file: UploadFile = File(...),
):
    if category not in ("characters", "scenes"):
        raise HTTPException(400, "category 必须是 characters 或 scenes")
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

    # 同步写入资产库（向后兼容旧前端上传入口）
    assets = _load_assets_library(project_id, persist=True)
    entity, _ = _find_entity_record(assets, item_id, create=True)
    exists = any((a or {}).get("url") == url for a in entity.get("approved_assets", []))
    if not exists:
        ext = Path(filename).suffix.lower() or ".png"
        asset_id = Path(filename).stem
        if asset_id in {"main", "front", "side", "back"}:
            legacy_type = _legacy_slot_asset_type(category, slot)
            asset_id = f"{item_id}_{legacy_type}_{uuid.uuid4().hex[:4]}"
        approved_item = {
            "asset_id": asset_id,
            "filename": filename,
            "url": url,
            "type": _legacy_slot_asset_type(category, slot),
            "outfit_label": "",
            "source": "manual_upload",
            "source_note": "通过旧上传入口上传",
            "generation_session_id": None,
            "approved_at": _now_iso(),
            "used_in_frames": [],
        }
        _append_approved_asset(assets, item_id, approved_item)
        save_assets(project_id, assets)
    await _publish_asset_library_stage(project_id, assets)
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
    asset_id: str = ""
    group_id: str = ""


@app.post("/api/image-locks/reference")
async def lock_reference_image(req: LockReferenceImageRequest):
    if req.category not in ("characters", "scenes"):
        raise HTTPException(400, "category 必须是 characters 或 scenes")

    valid_slots = {"characters": {"main", "front", "side", "back"}, "scenes": {"main"}}
    slot = (req.slot or "").strip()
    asset_id = (req.asset_id or "").strip()
    group_id = (req.group_id or "").strip()
    if sum(bool(v) for v in (slot, asset_id, group_id)) > 1:
        raise HTTPException(400, "slot / asset_id / group_id 只能三选一")
    if slot and slot not in valid_slots[req.category]:
        raise HTTPException(400, f"{req.category} 的 slot 无效：{slot}")

    settings = get_settings(req.project_id)
    locks = settings.setdefault("image_locks", {})
    cat_locks = locks.setdefault(req.category, {})

    if not slot and not asset_id and not group_id:
        cat_locks.pop(req.item_id, None)
        save_settings(req.project_id, settings)
        return {"ok": True, "image_locks": locks}

    lock_value = ""
    if asset_id:
        assets = _load_assets_library(req.project_id, persist=False)
        found_category, _, _, item = _find_approved_asset_by_id(assets, asset_id, preferred_entity_id=req.item_id)
        if not item:
            raise HTTPException(404, f"未找到资产：{asset_id}")
        if found_category != req.category:
            raise HTTPException(400, f"资产 {asset_id} 不属于 {req.category}")
        lock_value = asset_id
    elif group_id:
        assets = _load_assets_library(req.project_id, persist=False)
        group = _get_asset_group(assets, group_id)
        if not group:
            raise HTTPException(404, f"资产组不存在：{group_id}")
        if not group.get("composed_url"):
            raise HTTPException(400, "该资产组尚未拼合，请先执行 compose")
        lock_value = group_id
    else:
        imgs = list_project_images(req.project_id)
        img_url = _get_image_slot_url(imgs, req.category, req.item_id, slot)
        if not img_url and req.category == "scenes" and slot == "main":
            img_url = _pick_scene_main_url(imgs, req.item_id)
        if not img_url:
            raise HTTPException(400, f"该槽位（{slot}）暂无图片，无法锁定。请先上传或生成图片。")
        lock_value = slot

    cat_locks[req.item_id] = lock_value
    save_settings(req.project_id, settings)
    return {"ok": True, "image_locks": locks, "locked_value": lock_value}


# ════════════════════════════════════════════════════
# 即梦生图
# ════════════════════════════════════════════════════

async def _url_to_base64(url: str, project_id: str = "") -> str:
    """将本地或远程图片URL转为base64字符串"""
    u = (url or "").strip()
    if not u:
        return ""
    if u.startswith("data:"):
        # 已经是 data URI，提取 base64 部分
        if ";base64," in u:
            return u.split(";base64,", 1)[1]
        return ""
    if u.startswith("/images/"):
        rel = u[len("/images/"):]
        local_path = (PROJECTS_DIR / rel).resolve()
        if local_path.exists():
            content = local_path.read_bytes()
            return base64.b64encode(content).decode("ascii")
        return ""
    if u.startswith("http://") or u.startswith("https://"):
        import httpx as _httpx
        try:
            async with _httpx.AsyncClient(timeout=30.0) as client:
                r = await client.get(u)
            if r.status_code < 400:
                return base64.b64encode(r.content).decode("ascii")
        except Exception:
            pass
    return ""


async def _call_dreamina(
    prompt: str,
    img_api_key: str,
    width: int = 768,
    height: int = 1024,
    ref_images: list = None,
    workflow_type: str = "text_driven",
    strength: float = 0.75,
    project_id: str = "",
) -> bytes:
    """
    调用即梦API生图。
    - text_driven: 纯文生图，忽略ref_images
    - img2img: 图生图，使用第一张ref_image作为参考
    - outfit_swap: 换装，使用即梦多参考图（垫图）功能
    """
    import httpx as _httpx

    headers = {"Content-Type": "application/json", "Authorization": f"Bearer {img_api_key}"}

    # ── 换装模式 / img2img：使用即梦图生图接口 ──
    if workflow_type in {"img2img", "outfit_swap"} and ref_images:
        # 即梦图生图接口
        url = "https://visual.volcengineapi.com?Action=CVProcess&Version=2022-08-31"
        # 取第一张作为主参考（人物图）
        primary_ref = ref_images[0] if ref_images else None
        primary_b64 = ""
        if primary_ref:
            ref_url = primary_ref.get("url", "") if isinstance(primary_ref, dict) else ""
            primary_b64 = await _url_to_base64(ref_url, project_id)

        if primary_b64:
            # 图生图模式
            payload = {
                "req_key": "img2img_v1_L",
                "prompt": prompt,
                "binary_data_base64": [primary_b64],
                "width": width,
                "height": height,
                "strength": max(0.1, min(1.0, float(strength or 0.75))),
                "use_sr": True,
                "return_url": False,
                "logo_info": {"add_logo": False},
            }
            # 换装模式：如果有第二张图（服装参考），追加到binary_data_base64
            if workflow_type == "outfit_swap" and len(ref_images) >= 2:
                secondary_refs = []
                for ri in ref_images[1:4]:  # 最多3张额外参考
                    ri_url = ri.get("url", "") if isinstance(ri, dict) else ""
                    ri_b64 = await _url_to_base64(ri_url, project_id)
                    if ri_b64:
                        secondary_refs.append(ri_b64)
                if secondary_refs:
                    payload["binary_data_base64"].extend(secondary_refs)
                    # 换装用多图融合接口
                    payload["req_key"] = "multi_img_edit_v1"

            async with _httpx.AsyncClient(timeout=120.0) as client:
                resp = await client.post(url, headers=headers, json=payload)
            resp_data = resp.json()
            if resp_data.get("code") == 10000:
                data_section = resp_data.get("data", {})
                b64_list = data_section.get("binary_data_base64", [])
                img_urls = data_section.get("image_urls", [])
                if b64_list:
                    return base64.b64decode(b64_list[0])
                elif img_urls:
                    async with _httpx.AsyncClient(timeout=60.0) as client:
                        r = await client.get(img_urls[0])
                    return r.content
            # 图生图失败时降级到文生图
            logger.warning(f"图生图API返回错误，降级到文生图: {resp_data.get('message', '')}")

    # ── 文生图模式（默认）──
    url = "https://visual.volcengineapi.com?Action=CVProcess&Version=2022-08-31"
    payload = {
        "req_key": "high_aes_general_v21_L",
        "prompt": prompt,
        "model_version": "general_v2.1_L",
        "width": width,
        "height": height,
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
