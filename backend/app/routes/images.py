import uuid
from pathlib import Path
from typing import Optional

from fastapi import File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field

from app.context import PROJECTS_DIR, app
from app.helpers.assets_ops import (
    _add_asset_usage,
    _append_approved_asset,
    _ensure_project_exists,
    _find_approved_asset_by_id,
    _find_entity_record,
    _find_generation_result,
    _get_asset_group,
    _get_image_slot_url,
    _legacy_slot_asset_type,
    _load_assets_library,
    _pick_scene_main_url,
    _remove_asset_usage,
    _sanitize_outfit_label,
    _usage_frame_id,
)
from app.helpers.project_ops import _get_image_size, _publish_asset_library_stage
from app.helpers.settings_ops import _now_iso
from modules.file_manager import (
    get_assets,
    get_settings,
    list_project_images,
    save_assets,
    save_image,
    save_settings,
)
from app.routes.assets_generate import (
    generate_asset_images,
    GenerateAssetRequest,
    GenerationRecipe,
    GenerationRefImage,
)
from modules.image_generation import (
    resolve_image_provider,
    generate_image_bytes,
)
from modules.resource_library_manager import async_sync_resource_library as sync_resource_library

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
        await sync_resource_library(project_id, assets=assets)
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
    frame_id: str = ""
    mode: str = "replace"   # "replace"（默认，覆盖）或 "append"（追加到数组）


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
    # 兼容旧单值格式：读取时统一转成列表处理
    raw_prev = cat_locks.get(req.item_id)
    if isinstance(raw_prev, list):
        prev_lock_list = [str(v).strip() for v in raw_prev if str(v).strip()]
    elif raw_prev:
        prev_lock_list = [str(raw_prev).strip()]
    else:
        prev_lock_list = []
    # 单值格式取最后一个锁（用于旧逻辑的 usage 清理引用）
    prev_lock_value = prev_lock_list[-1] if prev_lock_list else ""
    frame_ref = req.frame_id.strip() or _usage_frame_id(req.category, req.item_id, slot)
    mode = (req.mode or "replace").strip().lower()

    if not slot and not asset_id and not group_id:
        # 清理全部旧锁对应的 usage 记录（仅 asset_id 模式）
        old_asset_ids = [v for v in prev_lock_list if v and v not in {"main", "front", "side", "back"} and not v.startswith("group_")]
        if old_asset_ids:
            assets = _load_assets_library(req.project_id, persist=False)
            changed = False
            for aid in old_asset_ids:
                if _remove_asset_usage(assets, aid, frame_ref, preferred_entity_id=req.item_id):
                    changed = True
            if changed:
                save_assets(req.project_id, assets)
                await sync_resource_library(req.project_id, assets=assets)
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
        if mode == "replace":
            # replace 模式：移除旧锁的所有 usage
            old_asset_ids = [v for v in prev_lock_list if v and v != asset_id and v not in {"main", "front", "side", "back"} and not v.startswith("group_")]
            for aid in old_asset_ids:
                _remove_asset_usage(assets, aid, frame_ref, preferred_entity_id=req.item_id)
        # 无论 replace/append 都为新资产添加 usage
        _add_asset_usage(assets, asset_id, frame_ref, preferred_entity_id=req.item_id)
        save_assets(req.project_id, assets)
        await sync_resource_library(req.project_id, assets=assets)
        lock_value = asset_id
    elif group_id:
        assets = _load_assets_library(req.project_id, persist=False)
        group = _get_asset_group(assets, group_id)
        if not group:
            raise HTTPException(404, f"资产组不存在：{group_id}")
        if not group.get("composed_url"):
            raise HTTPException(400, "该资产组尚未拼合，请先执行 compose")
        if mode == "replace":
            old_asset_ids = [v for v in prev_lock_list if v and v not in {"main", "front", "side", "back"} and not v.startswith("group_")]
            if old_asset_ids:
                changed = False
                for aid in old_asset_ids:
                    if _remove_asset_usage(assets, aid, frame_ref, preferred_entity_id=req.item_id):
                        changed = True
                if changed:
                    save_assets(req.project_id, assets)
                    await sync_resource_library(req.project_id, assets=assets)
        lock_value = group_id
    else:
        imgs = list_project_images(req.project_id)
        img_url = _get_image_slot_url(imgs, req.category, req.item_id, slot)
        if not img_url and req.category == "scenes" and slot == "main":
            img_url = _pick_scene_main_url(imgs, req.item_id)
        if not img_url:
            raise HTTPException(400, f"该槽位（{slot}）暂无图片，无法锁定。请先上传或生成图片。")
        if mode == "replace":
            old_asset_ids = [v for v in prev_lock_list if v and v not in {"main", "front", "side", "back"} and not v.startswith("group_")]
            if old_asset_ids:
                assets = _load_assets_library(req.project_id, persist=False)
                changed = False
                for aid in old_asset_ids:
                    if _remove_asset_usage(assets, aid, frame_ref, preferred_entity_id=req.item_id):
                        changed = True
                if changed:
                    save_assets(req.project_id, assets)
                    await sync_resource_library(req.project_id, assets=assets)
        lock_value = slot

    # 写入锁定：append 模式保留旧值追加；replace 模式直接覆盖
    if mode == "append" and lock_value:
        # 避免重复追加同一个值
        new_list = [v for v in prev_lock_list if v != lock_value]
        new_list.append(lock_value)
        cat_locks[req.item_id] = new_list if len(new_list) > 1 else new_list[0]
    else:
        cat_locks[req.item_id] = lock_value

    save_settings(req.project_id, settings)
    return {
        "ok": True,
        "image_locks": locks,
        "locked_value": lock_value,
        "usage_frame_id": frame_ref,
    }


@app.post("/api/assets/lock-reference")
async def lock_reference_image_assets_alias(req: LockReferenceImageRequest):
    """兼容前端新命名：/api/assets/lock-reference。"""
    return await lock_reference_image(req)



# ════════════════════════════════════════════════════
# 图片生成
# ════════════════════════════════════════════════════

class UnlockSingleRefRequest(BaseModel):
    project_id: str
    category: str
    item_id: str
    lock_value: str   # 要从数组中移除的单个 lock_value（asset_id / slot / group_id）
    frame_id: str = ""


@app.post("/api/assets/unlock-single-ref")
async def unlock_single_ref(req: UnlockSingleRefRequest):
    """从多图锁定数组中移除单个 lock_value，不影响其他锁定图。"""
    if req.category not in ("characters", "scenes"):
        raise HTTPException(400, "category 必须是 characters 或 scenes")
    lv = (req.lock_value or "").strip()
    if not lv:
        raise HTTPException(400, "lock_value 不能为空")

    settings = get_settings(req.project_id)
    locks = settings.setdefault("image_locks", {})
    cat_locks = locks.setdefault(req.category, {})
    raw = cat_locks.get(req.item_id)
    if isinstance(raw, list):
        current_list = [str(v).strip() for v in raw if str(v).strip()]
    elif raw:
        current_list = [str(raw).strip()]
    else:
        current_list = []

    if lv not in current_list:
        return {"ok": True, "image_locks": locks, "removed": False}

    frame_ref = req.frame_id.strip() or _usage_frame_id(req.category, req.item_id, lv)
    # 如果是 asset_id（非 slot 非 group），清理 usage 记录
    if lv not in {"main", "front", "side", "back"} and not lv.startswith("group_"):
        assets = _load_assets_library(req.project_id, persist=False)
        if _remove_asset_usage(assets, lv, frame_ref, preferred_entity_id=req.item_id):
            save_assets(req.project_id, assets)
            await sync_resource_library(req.project_id, assets=assets)

    new_list = [v for v in current_list if v != lv]
    if not new_list:
        cat_locks.pop(req.item_id, None)
    elif len(new_list) == 1:
        cat_locks[req.item_id] = new_list[0]   # 退回单值格式
    else:
        cat_locks[req.item_id] = new_list

    save_settings(req.project_id, settings)
    return {"ok": True, "image_locks": locks, "removed": True}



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


async def _generate_with_auto_fallback(
    prompt: str,
    img_api_key: str,
    width: int,
    height: int,
    provider: str,
    endpoint: str,
    model_name: str = "",
):
    actual_w, actual_h = int(width), int(height)
    fallback_used = False
    try:
        img_bytes = await generate_image_bytes(
            prompt,
            img_api_key,
            width=actual_w,
            height=actual_h,
            provider=provider,
            endpoint=endpoint,
            model_name=model_name,
        )
    except Exception:
        if max(actual_w, actual_h) >= 3000:
            actual_w = max(768, actual_w // 2)
            actual_h = max(768, actual_h // 2)
            img_bytes = await generate_image_bytes(
                prompt,
                img_api_key,
                width=actual_w,
                height=actual_h,
                provider=provider,
                endpoint=endpoint,
                model_name=model_name,
            )
            fallback_used = True
        else:
            raise
    return img_bytes, actual_w, actual_h, fallback_used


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

    img_provider, img_endpoint, img_model_name = resolve_image_provider(req.project_id, settings)
    img_bytes, actual_w, actual_h, fallback_used = await _generate_with_auto_fallback(
        prompt,
        req.img_api_key,
        img_w,
        img_h,
        img_provider,
        img_endpoint,
        img_model_name,
    )
    char_name = char.get("name", req.character_id).replace("/", "_").replace(" ", "_")
    display_filename = f"{req.character_id}_{char_name}_{VIEW_LABEL[req.view]}.png"
    url = _save_img_and_meta(req.project_id, "characters", req.character_id,
                              req.view, display_filename, img_bytes)
    return {"ok": True, "character_id": req.character_id, "view": req.view,
            "url": url, "filename": display_filename,
            "output_aspect": output_aspect, "width": actual_w, "height": actual_h,
            "fallback_used": fallback_used}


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

    img_provider, img_endpoint, img_model_name = resolve_image_provider(req.project_id, settings)
    img_bytes, actual_w, actual_h, fallback_used = await _generate_with_auto_fallback(
        prompt,
        req.img_api_key,
        img_w,
        img_h,
        img_provider,
        img_endpoint,
        img_model_name,
    )
    char_name = char.get("name", req.character_id).replace("/", "_").replace(" ", "_")
    display_filename = f"{req.character_id}_{char_name}_设定页.png"
    url = _save_img_and_meta(req.project_id, "characters", req.character_id,
                             "main", display_filename, img_bytes)
    return {"ok": True, "character_id": req.character_id, "url": url,
            "filename": display_filename, "output_aspect": output_aspect,
            "width": actual_w, "height": actual_h, "fallback_used": fallback_used}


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

    img_provider, img_endpoint, img_model_name = resolve_image_provider(req.project_id, settings)
    img_bytes, actual_w, actual_h, fallback_used = await _generate_with_auto_fallback(
        prompt,
        req.img_api_key,
        img_w,
        img_h,
        img_provider,
        img_endpoint,
        img_model_name,
    )
    scene_name = scene.get("name", req.scene_id).replace("/", "_").replace(" ", "_")
    display_filename = f"{req.scene_id}_{scene_name}_场景.png"
    url = _save_img_and_meta(req.project_id, "scenes", req.scene_id,
                              "main", display_filename, img_bytes)
    return {"ok": True, "scene_id": req.scene_id, "url": url, "filename": display_filename,
            "output_aspect": output_aspect, "width": actual_w, "height": actual_h,
            "fallback_used": fallback_used}
