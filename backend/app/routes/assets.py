import json

from app.deps_assets import (
    app,
    HTTPException,
    BaseModel,
    Field,
    UploadFile,
    File,
    Form,
    Optional,
    Path,
    PROJECTS_DIR,
    uuid,
    datetime,
    urlparse,
    BytesIO,
    DEFAULT_STYLE,
    publish_pipeline_event,
    _get_model_config,
    _get_image_size,
    _normalize_asset_type,
    _asset_type_allowed_for_category,
    _sanitize_outfit_label,
    _entity_category,
    _now_iso,
    _load_assets_library,
    _find_entity_record,
    _find_generation_result,
    _find_approved_asset_by_id,
    _get_asset_group,
    _append_approved_asset,
    _remove_approved_asset,
    _remove_locks_by_asset_id,
    _append_generation_session,
    _compose_grid,
    _load_image_from_url,
    _publish_asset_library_stage,
    generate_asset_filename,
    get_story,
    get_assets,
    get_settings,
    save_assets,
    save_settings,
    extract_assets,
    extract_increment_assets,
    generate_image_prompts,
    regenerate_single_prompt,
    get_image_style,
    sync_asset_folders,
    chat,
)
from modules.image_generation import (
    resolve_image_provider,
    generate_image_bytes,
)
from modules.resource_library_manager import sync_resource_library

# ════════════════════════════════════════════════════
# 素材提取
# ════════════════════════════════════════════════════

class ExtractRequest(BaseModel):
    project_id: str
    api_key: str
    mode: str = "all"  # all | chapter-range
    chapter_from: Optional[int] = None
    chapter_to: Optional[int] = None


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
    previous_assets = get_assets(req.project_id) or {}

    mode = (req.mode or "all").strip().lower()
    if mode not in {"all", "chapter-range"}:
        raise HTTPException(400, "mode 仅支持 all / chapter-range")

    if mode == "chapter-range":
        chapters = sorted((story or {}).get("chapters", []), key=lambda c: int(c.get("index", 0) or 0))
        if not chapters:
            raise HTTPException(400, "当前剧本没有可提取章节")

        chapter_indices = [int(ch.get("index", 0) or 0) for ch in chapters if int(ch.get("index", 0) or 0) > 0]
        min_idx = min(chapter_indices) if chapter_indices else 1
        max_idx = max(chapter_indices) if chapter_indices else 1
        start = int(req.chapter_from or min_idx)
        end = int(req.chapter_to or start)
        if start > end:
            start, end = end, start
        if start < min_idx or end > max_idx:
            raise HTTPException(400, f"章节范围超出有效区间：{min_idx}-{max_idx}")

        selected_chapters = [ch for ch in chapters if start <= int(ch.get("index", 0) or 0) <= end]
        if not selected_chapters:
            raise HTTPException(400, "未命中任何章节，请检查章节范围")

        assets = json.loads(json.dumps(previous_assets)) if previous_assets else {}
        assets.setdefault("characters", [])
        assets.setdefault("scenes", [])
        assets.setdefault("prompts", {"characters": [], "scenes": []})
        assets["prompts"].setdefault("characters", [])
        assets["prompts"].setdefault("scenes", [])

        increment = await extract_increment_assets(
            selected_chapters,
            assets,
            mc["api_key"],
            provider=mc["provider"],
            model_name=mc["model_name"],
        )
        new_chars = [x for x in (increment.get("characters") or []) if isinstance(x, dict)]
        new_scenes = [x for x in (increment.get("scenes") or []) if isinstance(x, dict)]

        existing_char_ids = {str(c.get("id", "")).strip() for c in assets.get("characters", []) if isinstance(c, dict)}
        existing_scene_ids = {str(s.get("id", "")).strip() for s in assets.get("scenes", []) if isinstance(s, dict)}

        chars_added = []
        for char in new_chars:
            cid = str(char.get("id", "")).strip()
            if not cid or cid in existing_char_ids:
                continue
            assets["characters"].append(char)
            existing_char_ids.add(cid)
            chars_added.append(char)

        scenes_added = []
        for scene in new_scenes:
            sid = str(scene.get("id", "")).strip()
            if not sid or sid in existing_scene_ids:
                continue
            assets["scenes"].append(scene)
            existing_scene_ids.add(sid)
            scenes_added.append(scene)

        if chars_added or scenes_added:
            prompts_patch = await generate_image_prompts(
                {"characters": chars_added, "scenes": scenes_added},
                mc["api_key"],
                image_style,
                provider=mc["provider"],
                model_name=mc["model_name"],
            )

            existing_char_prompt_ids = {
                str(p.get("character_id", "")).strip()
                for p in (assets.get("prompts", {}).get("characters", []) or [])
                if isinstance(p, dict)
            }
            for prompt in (prompts_patch.get("characters") or []):
                pid = str(prompt.get("character_id", "")).strip()
                if not pid or pid in existing_char_prompt_ids:
                    continue
                assets["prompts"]["characters"].append(prompt)
                existing_char_prompt_ids.add(pid)

            existing_scene_prompt_ids = {
                str(p.get("scene_id", "")).strip()
                for p in (assets.get("prompts", {}).get("scenes", []) or [])
                if isinstance(p, dict)
            }
            for prompt in (prompts_patch.get("scenes") or []):
                pid = str(prompt.get("scene_id", "")).strip()
                if not pid or pid in existing_scene_prompt_ids:
                    continue
                assets["prompts"]["scenes"].append(prompt)
                existing_scene_prompt_ids.add(pid)

        extracted_idx = set()
        for idx in (assets.get("extracted_chapter_indices") or []):
            try:
                extracted_idx.add(int(idx))
            except Exception:
                continue
        for ch in selected_chapters:
            try:
                extracted_idx.add(int(ch.get("index", 0) or 0))
            except Exception:
                continue
        assets["extracted_chapter_indices"] = sorted(x for x in extracted_idx if x > 0)
        assets["extracted_chapter_count"] = len(assets["extracted_chapter_indices"])
        assets["last_extract_mode"] = "chapter-range"
        assets["last_extract_range"] = {"from": start, "to": end}
        assets["last_extract_added"] = {
            "characters": len(chars_added),
            "scenes": len(scenes_added),
        }
        assets["last_extract_at"] = _now_iso()
    else:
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
        assets["last_extract_mode"] = "all"
        assets["last_extract_range"] = None
        assets["last_extract_added"] = {
            "characters": len(assets.get("characters", []) or []),
            "scenes": len(assets.get("scenes", []) or []),
        }
        assets["last_extract_at"] = _now_iso()

    save_assets(req.project_id, assets)
    sync_asset_folders(req.project_id, assets, previous_assets)
    sync_resource_library(req.project_id, assets=assets)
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


class PromptAssistantRequest(BaseModel):
    project_id: str
    api_key: str
    entity_id: str
    workflow_type: str = "text_driven"
    current_prompt: str = ""
    user_message: str = ""
    ref_count: int = 0


@app.post("/api/assets/prompt-assistant")
async def assets_prompt_assistant(req: PromptAssistantRequest):
    assets = get_assets(req.project_id) or {}
    entity_id = (req.entity_id or "").strip()
    entity = next((x for x in (assets.get("characters") or []) if str(x.get("id") or "") == entity_id), None)
    category = "角色"
    if not entity:
        entity = next((x for x in (assets.get("scenes") or []) if str(x.get("id") or "") == entity_id), None)
        category = "场景"
    if not entity:
        raise HTTPException(404, "未找到目标实体")

    settings = get_settings(req.project_id) or {}
    style = settings.get("style", {}) if isinstance(settings.get("style"), dict) else {}
    style_base = str(style.get("base") or "").strip()
    style_image = str(style.get("image") or "").strip()
    mc = _get_model_config(req.project_id, req.api_key)

    entity_name = str(entity.get("name") or entity_id)
    entity_desc = str(entity.get("appearance") or entity.get("description") or "")
    workflow_type = str(req.workflow_type or "text_driven").strip().lower()
    ref_count = max(0, int(req.ref_count or 0))

    system = (
        "你是资深文生图提示词导演。"
        "你的输出必须只有一段可直接用于生图的中文提示词，不要解释，不要编号，不要Markdown。"
    )
    user = (
        f"项目风格基线：{style_base or '无'}\n"
        f"项目图片风格规则：{style_image or '无'}\n"
        f"目标类别：{category}\n"
        f"目标名称：{entity_name}\n"
        f"目标描述：{entity_desc}\n"
        f"工作流：{workflow_type}\n"
        f"参考图数量：{ref_count}\n"
        f"当前提示词：{req.current_prompt or '无'}\n"
        f"用户需求：{req.user_message or '请优化提示词，提升可控性与一致性'}\n\n"
        "请输出最终提示词。要求："
        "1) 明确构图、镜头、动作/状态；"
        "2) 与目标描述一致，避免随意发挥；"
        "3) 不写多余解释。"
    )

    text = await chat(
        mc["api_key"],
        system,
        user,
        max_tokens=1200,
        provider=mc["provider"],
        model_name=mc["model_name"],
        bypass_cache=True,
    )
    suggested_prompt = str(text or "").strip().strip("`")
    if suggested_prompt.startswith("json"):
        suggested_prompt = suggested_prompt[4:].strip()
    return {"suggested_prompt": suggested_prompt}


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
    sync_resource_library(project_id, assets=assets)
    await _publish_asset_library_stage(project_id, assets)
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
    sync_resource_library(project_id, assets=assets)
    await _publish_asset_library_stage(project_id, assets)
    return {"ok": True, "removed": removed, "unlocked_refs": unlocked_refs}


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
    settings = get_settings(req.project_id)
    img_provider, img_endpoint = resolve_image_provider(req.project_id, settings)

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
                )
            except Exception:
                # 4K 档位失败时自动降级 2K，避免整批失败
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
                "image_size": {"width": actual_w, "height": actual_h},
                "fallback_used": fallback_used,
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
    sync_resource_library(req.project_id, assets=assets)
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
    sync_resource_library(req.project_id, assets=assets)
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
    if composed_asset:
        sync_resource_library(project_id, assets=assets)
    await _publish_asset_library_stage(project_id, assets)
    return {"ok": True, "group_id": group_id, "composed_url": url, "composed_asset": composed_asset}
