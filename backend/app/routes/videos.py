from app.deps_videos import (
    app,
    HTTPException,
    BaseModel,
    Field,
    PROJECTS_DIR,
    publish_pipeline_event,
    _get_output_aspect,
    _get_video_model,
    _build_frame_refs,
    _get_frame_prompt_text,
    _normalize_prompt_with_aspect,
    _strip_inline_refs,
    get_project_data,
    list_projects,
    get_storyboard,
    get_settings,
    get_video_results,
    save_video_results,
    fm_delete_video,
    datetime,
    submit_video_generation,
    get_video_task,
    resume_video_polling_from_record,
)

# ════════════════════════════════════════════════════
# 视频生成（新版：submit + poll）
# ════════════════════════════════════════════════════


async def _save_video_record(project_id: str, record: dict):
    videos = get_video_results(project_id) or []
    idx = next((i for i, v in enumerate(videos) if v.get("id") == record.get("id")), -1)
    if idx >= 0:
        videos[idx] = record
    else:
        videos.insert(0, record)
    save_video_results(project_id, videos)

    status = str(record.get("status", "")).lower()
    if status == "done":
        await publish_pipeline_event(project_id, "video", "completed", "视频生成完成")
    elif status in ("failed", "timeout"):
        err = record.get("error") or record.get("download_error") or status
        await publish_pipeline_event(project_id, "video", "failed", f"视频生成失败: {err}")
    elif status in ("polling", "pending"):
        await publish_pipeline_event(project_id, "video", "running", "视频生成中...")


def _find_persisted_video_record(task_id: str):
    target_id = f"vid_{task_id}"
    for meta in list_projects() or []:
        pid = str((meta or {}).get("id") or "").strip()
        if not pid:
            continue
        for rec in get_video_results(pid) or []:
            if str((rec or {}).get("id") or "").strip() == target_id:
                return pid, rec
    return "", None


def _normalize_video_resolution_label(value: str) -> str:
    v = str(value or "").strip().upper()
    return v if v in {"720P", "1080P"} else "1080P"


def _append_duration_hint(prompt: str, frame: dict) -> str:
    base = str(prompt or "").strip()
    duration = str((frame or {}).get("duration") or "").strip()
    recommended = str((frame or {}).get("recommended_duration") or "").strip()
    if not duration:
        return base
    if "时长" in base:
        return base
    if recommended and recommended != duration:
        line = f"镜头时长：{duration}（系统建议：{recommended}）。"
    else:
        line = f"镜头时长：{duration}。"
    return f"{base}\n{line}".strip()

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
        persisted_project_id, persisted = _find_persisted_video_record(task_id)
        if persisted:
            status = str((persisted or {}).get("status") or "").strip().lower()
            if status in {"done", "failed", "timeout", "polling", "pending"}:
                normalized = status
            elif status in {"success", "completed", "finished"}:
                normalized = "done"
            elif status in {"error", "cancelled", "canceled"}:
                normalized = "failed"
            else:
                normalized = "done" if (persisted or {}).get("source_url") else "pending"

            if normalized in {"polling", "pending"}:
                pid = str((persisted or {}).get("project_id") or persisted_project_id or "").strip()
                settings = get_settings(pid) if pid else {}
                api_keys = ((settings or {}).get("global_settings") or {}).get("api_keys") or {}
                video_api_key = str(api_keys.get("video") or api_keys.get("seedance") or "").strip()

                if pid and video_api_key:
                    resume_result = await resume_video_polling_from_record(
                        persisted,
                        video_api_key=video_api_key,
                        on_record_save=lambda record: _save_video_record(pid, record),
                    )
                    if resume_result.get("ok"):
                        resumed_record = dict((resume_result or {}).get("record") or persisted)
                        return {
                            "status": "polling",
                            "record": resumed_record,
                            "from_persisted": True,
                            "resumed": True,
                        }

                recovered = dict(persisted or {})
                recovered["status"] = "failed"
                recovered["error"] = recovered.get("error") or "任务中断：服务重启后无法继续轮询，请重新生成视频。"
                recovered["updated_at"] = datetime.now().isoformat(timespec="seconds")
                if pid:
                    await _save_video_record(pid, recovered)
                return {"status": "failed", "record": recovered, "from_persisted": True, "recovered": True}

            return {"status": normalized, "record": persisted, "from_persisted": True}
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
    settings = get_settings(req.project_id) or {}
    gs = settings.get("global_settings") if isinstance(settings.get("global_settings"), dict) else {}
    dp = gs.get("default_params") if isinstance(gs.get("default_params"), dict) else {}
    video_resolution = _normalize_video_resolution_label(
        (settings.get("storyboard_settings") or {}).get("video_resolution")
        or dp.get("video_quality")
    )
    video_model = _get_video_model(req.project_id)
    refs = _build_frame_refs(req.project_id, frame)
    raw_prompt = _get_frame_prompt_text(frame)
    prompt = _normalize_prompt_with_aspect(_strip_inline_refs(raw_prompt), output_aspect)
    prompt = _append_duration_hint(prompt, frame)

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
        await _save_video_record(req.project_id, record)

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
        output_resolution=video_resolution,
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
