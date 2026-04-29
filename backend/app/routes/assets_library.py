"""素材库管理路由：library / upload / delete / groups"""

import uuid
from datetime import datetime
from io import BytesIO
from pathlib import Path

from fastapi import File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field

from app.context import PROJECTS_DIR, app
from app.helpers.assets_ops import (
    _append_approved_asset,
    _asset_type_allowed_for_category,
    _compose_grid,
    _entity_category,
    _find_approved_asset_by_id,
    _find_entity_record,
    _get_asset_group,
    _load_assets_library,
    _load_image_from_url,
    _normalize_asset_type,
    _remove_approved_asset,
    _remove_locks_by_asset_id,
    _sanitize_outfit_label,
    generate_asset_filename,
    get_entity_asset_dir,
    get_entity_folder_name,
)
from app.helpers.project_ops import _publish_asset_library_stage
from app.helpers.settings_ops import _now_iso
from modules.file_manager import (
    get_settings,
    get_video_results,
    save_assets,
    save_settings,
    save_video_results,
)
from modules.folder_manager import sync_video_folders
from modules.resource_library_manager import async_sync_resource_library as sync_resource_library


def _load_synced_videos(project_id: str) -> list:
    videos = get_video_results(project_id) or []
    sync_result = sync_video_folders(project_id, videos)
    if sync_result.get("updated"):
        save_video_results(project_id, videos)
    return videos


@app.get("/api/assets/library/{project_id}")
async def get_asset_library(project_id: str):
    assets = _load_assets_library(project_id, persist=True)
    videos = _load_synced_videos(project_id)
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
        "videos": videos,
        "asset_groups": assets.get("asset_groups", []),
        "stats": {
            "approved_total": approved_count,
            "draft_total": pending_count,
            "video_total": len(videos),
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
    save_dir = get_entity_asset_dir(project_id, assets, entity_id, "approved")
    save_dir.mkdir(parents=True, exist_ok=True)
    (save_dir / filename).write_bytes(await file.read())

    folder = get_entity_folder_name(assets, entity_id)
    url = f"/images/{project_id}/{category}/{folder}/approved/{filename}"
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
    await sync_resource_library(project_id, assets=assets)
    await _publish_asset_library_stage(project_id, assets)
    return approved_item


class ImportFromUrlRequest(BaseModel):
    project_id: str
    entity_id: str
    asset_type: str = "R"
    outfit_label: str = ""
    source: str = "slot_import"
    source_note: str = ""
    url: str


@app.post("/api/assets/import-from-url")
async def import_asset_from_url(req: ImportFromUrlRequest):
    assets = _load_assets_library(req.project_id, persist=True)
    _, category = _find_entity_record(assets, req.entity_id, create=True)
    normalized_type = _normalize_asset_type(req.asset_type)
    if not _asset_type_allowed_for_category(category, normalized_type):
        raise HTTPException(400, f"{category} 不支持素材类型 {normalized_type}")

    img = await _load_image_from_url(req.url)
    from io import BytesIO
    buf = BytesIO()
    img.save(buf, format="PNG")
    img_bytes = buf.getvalue()

    filename = generate_asset_filename(
        project_id=req.project_id,
        entity_id=req.entity_id,
        asset_type=normalized_type,
        outfit_label=req.outfit_label,
        ext=".png",
        assets=assets,
    )
    save_dir = get_entity_asset_dir(req.project_id, assets, req.entity_id, "approved")
    save_dir.mkdir(parents=True, exist_ok=True)
    (save_dir / filename).write_bytes(img_bytes)

    folder = get_entity_folder_name(assets, req.entity_id)
    url = f"/images/{req.project_id}/{category}/{folder}/approved/{filename}"
    asset_id = Path(filename).stem
    approved_item = {
        "asset_id": asset_id,
        "filename": filename,
        "url": url,
        "type": normalized_type,
        "outfit_label": _sanitize_outfit_label(req.outfit_label),
        "source": req.source or "slot_import",
        "source_note": req.source_note,
        "generation_session_id": None,
        "approved_at": _now_iso(),
        "used_in_frames": [],
    }
    _append_approved_asset(assets, req.entity_id, approved_item)
    save_assets(req.project_id, assets)
    await sync_resource_library(req.project_id, assets=assets)
    await _publish_asset_library_stage(req.project_id, assets)
    return approved_item


class DeleteAssetsRequest(BaseModel):
    project_id: str
    asset_ids: list[str] = Field(default_factory=list)


@app.post("/api/assets/delete")
async def delete_assets(req: DeleteAssetsRequest):
    project_id = (req.project_id or "").strip()
    if not project_id:
        raise HTTPException(400, "project_id 不能为空")
    asset_ids = [str(x).strip() for x in (req.asset_ids or []) if str(x).strip()]
    if not asset_ids:
        return {"ok": True, "removed": [], "unlocked_refs": []}

    assets = _load_assets_library(project_id, persist=True)
    settings = get_settings(project_id)
    removed = []
    unlocked_refs: list[dict] = []

    for aid in asset_ids:
        found_category, entity_id, _, item = _find_approved_asset_by_id(assets, aid)
        if not item or not entity_id:
            continue
        removed_item = _remove_approved_asset(assets, entity_id, aid)
        if not removed_item:
            continue
        removed.append({
            "asset_id": aid,
            "category": found_category,
            "entity_id": entity_id,
        })
        unlocked_refs.extend(_remove_locks_by_asset_id(settings, aid, entity_id=entity_id))

    save_assets(project_id, assets)
    save_settings(project_id, settings)
    await sync_resource_library(project_id, assets=assets)
    await _publish_asset_library_stage(project_id, assets)
    return {"ok": True, "removed": removed, "unlocked_refs": unlocked_refs}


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
        category = _entity_category(eid, assets)
        filename = generate_asset_filename(
            project_id=project_id,
            entity_id=eid,
            asset_type="G",
            ext=".png",
            assets=assets,
        )
        save_dir = get_entity_asset_dir(project_id, assets, eid, "approved")
        save_dir.mkdir(parents=True, exist_ok=True)
        (save_dir / filename).write_bytes(img_bytes)
        folder = get_entity_folder_name(assets, eid)
        url = f"/images/{project_id}/{category}/{folder}/approved/{filename}"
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
    if composed_asset:
        await sync_resource_library(project_id, assets=assets)
    await _publish_asset_library_stage(project_id, assets)
    return {"ok": True, "group_id": group_id, "composed_url": url, "composed_asset": composed_asset}
