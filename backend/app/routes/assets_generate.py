"""素材生成路由：generate / approve-result / result-status / continue-from-result"""

import uuid
from pathlib import Path
from typing import Optional
from urllib.parse import urlparse

from fastapi import HTTPException
from pydantic import BaseModel, Field

from app.context import PROJECTS_DIR, app
from app.helpers.assets_ops import (
    _append_approved_asset,
    _append_generation_session,
    _asset_type_allowed_for_category,
    _find_approved_asset_by_id,
    _find_entity_record,
    _find_generation_result,
    _normalize_asset_type,
    _remove_approved_asset,
    _remove_locks_by_asset_id,
    _sanitize_outfit_label,
    generate_asset_filename,
    get_entity_asset_dir,
    get_entity_folder_name,
    resolve_asset_file,
)
from app.helpers.project_ops import _get_image_size, _publish_asset_library_stage
from app.helpers.settings_ops import _now_iso
from modules.file_manager import get_settings, save_assets, save_settings
from modules.image_generation import generate_image_bytes, resolve_image_provider, provider_needs_english
from modules.resource_library_manager import async_sync_resource_library as sync_resource_library

from app.helpers.assets_ops import _load_assets_library


class GenerationRefImage(BaseModel):
    url: str
    role: str = "reference"
    weight: float = 1.0


class GenerationRecipe(BaseModel):
    workflow_type: str = "text_driven"  # text_driven | outfit_swap | img2img
    ref_images: list[GenerationRefImage] = Field(default_factory=list)
    prompt: str = ""           # 兼容旧字段，优先使用 cn_prompt
    cn_prompt: str = ""        # 中文提示词（即梦/Seedance 使用）
    en_prompt: str = ""        # 英文提示词（Google Imagen / Grok 使用）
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
    batch_size: int = 1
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
    settings = get_settings(req.project_id)
    img_provider, img_endpoint, img_model_name = resolve_image_provider(req.project_id, settings)

    workflow_type = (req.recipe.workflow_type or "text_driven").strip().lower()
    if workflow_type not in {"text_driven", "outfit_swap", "img2img"}:
        raise HTTPException(400, f"不支持的 workflow_type：{req.recipe.workflow_type}")
    batch_size = max(1, min(12, int(req.batch_size or 1)))

    # 按 provider 自动选择中/英文提示词
    use_english = provider_needs_english(img_provider)
    if use_english:
        prompt_base = (req.recipe.en_prompt or req.recipe.prompt or "").strip()
    else:
        prompt_base = (req.recipe.cn_prompt or req.recipe.prompt or "").strip()
    if not prompt_base:
        raise HTTPException(400, "recipe.cn_prompt / en_prompt 不能为空")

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

    ref_images_list = [
        {"url": ri.url, "role": ri.role, "weight": ri.weight}
        for ri in (req.recipe.ref_images or [])
        if ri.url
    ]

    results = []
    for _ in range(batch_size):
        result_id = f"result_{uuid.uuid4().hex[:8]}"
        try:
            actual_w, actual_h = w, h
            fallback_used = False
            try:
                img_bytes = await generate_image_bytes(
                    prompt_used,
                    req.img_api_key,
                    width=actual_w,
                    height=actual_h,
                    ref_images=ref_images_list if ref_images_list else None,
                    workflow_type=workflow_type,
                    strength=float(req.recipe.strength or 0.75),
                    provider=img_provider,
                    endpoint=img_endpoint,
                    model_name=img_model_name,
                )
            except Exception:
                if max(actual_w, actual_h) >= 3000:
                    actual_w = max(768, actual_w // 2)
                    actual_h = max(768, actual_h // 2)
                    img_bytes = await generate_image_bytes(
                        prompt_used,
                        req.img_api_key,
                        width=actual_w,
                        height=actual_h,
                        ref_images=ref_images_list if ref_images_list else None,
                        workflow_type=workflow_type,
                        strength=float(req.recipe.strength or 0.75),
                        provider=img_provider,
                        endpoint=img_endpoint,
                        model_name=img_model_name,
                    )
                    fallback_used = True
                else:
                    raise
            filename = generate_asset_filename(
                project_id=req.project_id,
                entity_id=req.entity_id,
                asset_type=normalized_type,
                outfit_label=req.outfit_label,
                ext=".png",
                assets=assets,
            )
            save_dir = get_entity_asset_dir(req.project_id, assets, req.entity_id, "draft")
            save_dir.mkdir(parents=True, exist_ok=True)
            (save_dir / filename).write_bytes(img_bytes)
            folder = get_entity_folder_name(assets, req.entity_id)
            url = f"/images/{req.project_id}/{category}/{folder}/draft/{filename}"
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
                "image_size": {"width": actual_w, "height": actual_h},
                "fallback_used": fallback_used,
            })
        except Exception as e:
            import logging as _logging
            _logging.getLogger(__name__).error("[assets/generate] 生图失败 provider=%s endpoint=%s: %s", img_provider, img_endpoint, e, exc_info=True)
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

    # 把文件从 draft/ 移动到 approved/
    category = "scenes" if req.entity_id.startswith("scene_") else "characters"
    draft_dir = get_entity_asset_dir(req.project_id, assets, req.entity_id, "draft")
    approved_dir = get_entity_asset_dir(req.project_id, assets, req.entity_id, "approved")
    approved_dir.mkdir(parents=True, exist_ok=True)
    draft_file = draft_dir / filename
    approved_file = approved_dir / filename
    if draft_file.exists():
        import shutil
        shutil.move(str(draft_file), str(approved_file))
    # 更新 url 指向 approved/
    folder = get_entity_folder_name(assets, req.entity_id)
    new_url = f"/images/{req.project_id}/{category}/{folder}/approved/{filename}"
    result["url"] = new_url

    approved_item = {
        "asset_id": asset_id,
        "filename": filename,
        "url": new_url,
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
    await sync_resource_library(req.project_id, assets=assets)
    await _publish_asset_library_stage(req.project_id, assets)
    return {"ok": True, "approved_asset": approved_item}


class UpdateGenerationResultStatusRequest(BaseModel):
    project_id: str
    entity_id: str
    session_id: str
    result_id: str
    status: str  # draft / approved / rejected
    note: str = ""
    used_in_frames: list[str] = Field(default_factory=list)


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
    removed_asset = None
    unlocked_refs: list[dict] = []
    if status == "approved":
        if not result.get("url"):
            raise HTTPException(400, "该结果没有可用图片URL，无法批准")
        asset_id = result.get("asset_id") or Path(urlparse(result.get("url", "")).path).stem
        filename = result.get("filename") or Path(urlparse(result.get("url", "")).path).name
        asset_type = result.get("type") or session.get("asset_type") or ("M" if req.entity_id.startswith("scene_") else "R")
        category = "scenes" if req.entity_id.startswith("scene_") else "characters"
        # 把文件从 draft/ 移动到 approved/
        draft_dir = get_entity_asset_dir(req.project_id, assets, req.entity_id, "draft")
        approved_dir = get_entity_asset_dir(req.project_id, assets, req.entity_id, "approved")
        approved_dir.mkdir(parents=True, exist_ok=True)
        draft_file = draft_dir / filename
        approved_file = approved_dir / filename
        if draft_file.exists():
            import shutil
            shutil.move(str(draft_file), str(approved_file))
        folder = get_entity_folder_name(assets, req.entity_id)
        new_url = f"/images/{req.project_id}/{category}/{folder}/approved/{filename}"
        result["url"] = new_url
        approved_asset = {
            "asset_id": asset_id,
            "filename": filename,
            "url": new_url,
            "type": _normalize_asset_type(asset_type),
            "outfit_label": result.get("outfit_label") or session.get("outfit_label") or "",
            "source": "workshop",
            "source_note": session.get("source_note") or "",
            "generation_session_id": req.session_id,
            "approved_at": _now_iso(),
            "used_in_frames": [x for x in req.used_in_frames if isinstance(x, str)],
        }
        _append_approved_asset(assets, req.entity_id, approved_asset)
    else:
        asset_id = result.get("asset_id") or Path(urlparse(result.get("url", "")).path).stem
        if asset_id:
            removed_asset = _remove_approved_asset(assets, req.entity_id, asset_id)
            if removed_asset:
                settings = get_settings(req.project_id)
                unlocked_refs = _remove_locks_by_asset_id(settings, asset_id, entity_id=req.entity_id)
                if unlocked_refs:
                    save_settings(req.project_id, settings)

    save_assets(req.project_id, assets)
    await sync_resource_library(req.project_id, assets=assets)
    await _publish_asset_library_stage(req.project_id, assets)
    return {
        "ok": True,
        "result": result,
        "approved_asset": approved_asset,
        "removed_asset": removed_asset,
        "unlocked_refs": unlocked_refs,
    }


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
    batch_size: int = 1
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
    prompt = (req.prompt_override or raw_recipe.get("cn_prompt") or raw_recipe.get("prompt") or session.get("prompt_used") or "").strip()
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
        cn_prompt=prompt,
        en_prompt=raw_recipe.get("en_prompt", ""),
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
