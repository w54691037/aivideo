from __future__ import annotations

import json
import math
import re
from io import BytesIO
from pathlib import Path
from typing import Optional
from urllib.parse import urlparse

from fastapi import HTTPException
from PIL import Image, ImageOps

from app.helpers.settings_ops import _now_iso
from modules.file_manager import (
    get_assets,
    get_settings,
    list_project_images,
    save_assets,
)

PROJECTS_DIR = Path("../projects")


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
        "characters": char_refs,
        "missing_chars": missing_chars,
        "scene_locked": scene_locked,
        "scene_auto": scene_auto,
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


def _ensure_assets_library_shape(project_id: str, assets: dict, scan_legacy_slots: bool = True) -> tuple[dict, bool]:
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

    # 兼容旧项目：把已有槽位图导入 approved_assets。
    # 通过 assets._meta.legacy_imported_entities 记录已扫描实体，避免每次读取都全量扫描。
    if scan_legacy_slots:
        meta = assets.get("_meta")
        if not isinstance(meta, dict):
            meta = {}
            assets["_meta"] = meta
            changed = True

        imported_entities = meta.get("legacy_imported_entities")
        if not isinstance(imported_entities, list):
            imported_entities = []
            meta["legacy_imported_entities"] = imported_entities
            changed = True

        imported_entity_set = {
            v.strip() for v in imported_entities if isinstance(v, str) and v.strip()
        }

        pending_entities = []
        for category in ("characters", "scenes"):
            for entity in assets.get(category, []):
                if not isinstance(entity, dict):
                    continue
                entity_id = str(entity.get("id", "")).strip()
                if not entity_id:
                    continue
                legacy_scan_key = f"{category}:{entity_id}"
                if legacy_scan_key in imported_entity_set:
                    continue
                pending_entities.append((category, entity, entity_id, legacy_scan_key))

        if pending_entities:
            images = list_project_images(project_id)
            for category, entity, entity_id, legacy_scan_key in pending_entities:
                approved_assets = entity.get("approved_assets", [])
                existing_urls = {a.get("url") for a in approved_assets if isinstance(a, dict)}
                slots = (images.get(category, {}) or {}).get(entity_id, {})
                if isinstance(slots, dict):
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

                imported_entities.append(legacy_scan_key)
                imported_entity_set.add(legacy_scan_key)
                changed = True
    return assets, changed


def _load_assets_library(project_id: str, persist: bool = True, scan_legacy_slots: Optional[bool] = None) -> dict:
    _ensure_project_exists(project_id)
    assets = get_assets(project_id) or {"characters": [], "scenes": []}
    if scan_legacy_slots is None:
        # 只读调用默认跳过 legacy 槽位扫描，避免高频路径重复遍历磁盘。
        scan_legacy_slots = persist
    assets, changed = _ensure_assets_library_shape(project_id, assets, scan_legacy_slots=scan_legacy_slots)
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


def _remove_approved_asset(assets: dict, entity_id: str, asset_id: str) -> Optional[dict]:
    entity, category = _find_entity_record(assets, entity_id, create=False)
    if not entity:
        return None
    _ensure_entity_library_fields(entity, category)
    approved_assets = entity["approved_assets"]
    idx = next((i for i, a in enumerate(approved_assets) if a.get("asset_id") == asset_id), -1)
    if idx < 0:
        return None
    return approved_assets.pop(idx)


def _remove_locks_by_asset_id(settings: dict, asset_id: str, entity_id: str = "") -> list[dict]:
    removed = []
    locks = settings.setdefault("image_locks", {})
    for category in ("characters", "scenes"):
        cat_locks = locks.setdefault(category, {})
        for item_id, value in list(cat_locks.items()):
            if value != asset_id:
                continue
            if entity_id and item_id != entity_id:
                continue
            cat_locks.pop(item_id, None)
            removed.append({"category": category, "item_id": item_id})
    return removed


def _usage_frame_id(category: str, item_id: str, slot: str = "") -> str:
    s = (slot or "main").strip() or "main"
    return f"{category}:{item_id}:{s}"


def _add_asset_usage(assets: dict, asset_id: str, frame_id: str, preferred_entity_id: str = "") -> bool:
    _, _, _, item = _find_approved_asset_by_id(assets, asset_id, preferred_entity_id=preferred_entity_id)
    if not item:
        return False
    used = item.setdefault("used_in_frames", [])
    if not isinstance(used, list):
        item["used_in_frames"] = []
        used = item["used_in_frames"]
    if frame_id not in used:
        used.append(frame_id)
    item["last_used_at"] = _now_iso()
    return True


def _remove_asset_usage(assets: dict, asset_id: str, frame_id: str, preferred_entity_id: str = "") -> bool:
    _, _, _, item = _find_approved_asset_by_id(assets, asset_id, preferred_entity_id=preferred_entity_id)
    if not item:
        return False
    used = item.get("used_in_frames", [])
    if not isinstance(used, list):
        return False
    if frame_id in used:
        item["used_in_frames"] = [x for x in used if x != frame_id]
        return True
    return False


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
