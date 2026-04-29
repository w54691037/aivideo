import asyncio
import json
from datetime import datetime
from typing import Optional

from fastapi import HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.context import PROJECTS_DIR, app
from app.core.pipeline_events import pipeline_event_manager, publish_pipeline_event
from app.helpers.settings_ops import (
    _asset_library_stage_state,
    _compute_workflow_status,
    _normalize_global_settings,
    _now_iso,
    _validate_global_settings_payload,
    merge_settings,
    migrate_project_data,
)
from modules.file_manager import (
    create_project,
    delete_project,
    get_meta,
    get_project_data,
    get_settings,
    list_projects,
    save_settings,
)
from modules.task_queue import TaskStatus, task_queue
from modules.resource_library_manager import ensure_resource_library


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
    project_meta = create_project(name)
    project_id = project_meta.get("id")
    if project_id:
        migrate_project_data(project_id)
        ensure_resource_library(project_id)
    return project_meta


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
    migrate_project_data(project_id)
    latest = get_project_data(project_id) or data
    return latest


@app.get("/api/workflow/status/{project_id}")
async def api_workflow_status(project_id: str):
    data = get_project_data(project_id)
    if data is None:
        raise HTTPException(404, "项目不存在")
    migrate_project_data(project_id)
    latest = get_project_data(project_id) or data
    return {
        "project_id": project_id,
        "workflow_status": _compute_workflow_status(latest),
    }


class GlobalSettingsUpdateRequest(BaseModel):
    global_settings: dict = Field(default_factory=dict)
    image_prompt_template: Optional[str] = None


@app.get("/api/settings/{project_id}")
async def get_global_settings(project_id: str):
    if get_meta(project_id) is None:
        raise HTTPException(404, "项目不存在")
    migrate_project_data(project_id)
    settings = get_settings(project_id)
    normalized = _normalize_global_settings(settings.get("global_settings"))
    if normalized != settings.get("global_settings"):
        settings["global_settings"] = normalized
        settings["last_updated"] = settings.get("last_updated") or _now_iso()
        save_settings(project_id, settings)
    return {
        "project_id": project_id,
        "global_settings": normalized,
        "last_updated": settings.get("last_updated"),
        "image_prompt_template": settings.get("image_prompt_template") or "",
    }


@app.post("/api/settings/{project_id}")
async def update_global_settings(project_id: str, req: GlobalSettingsUpdateRequest):
    if get_meta(project_id) is None:
        raise HTTPException(404, "项目不存在")
    ok, message = _validate_global_settings_payload(req.global_settings or {})
    if not ok:
        raise HTTPException(400, message)
    migrate_project_data(project_id)
    settings = get_settings(project_id)
    current = _normalize_global_settings(settings.get("global_settings"))
    merged = _normalize_global_settings(merge_settings(current, req.global_settings or {}))
    settings["global_settings"] = merged
    settings["last_updated"] = _now_iso()
    if req.image_prompt_template is not None:
        settings["image_prompt_template"] = req.image_prompt_template
    save_settings(project_id, settings)
    await publish_pipeline_event(project_id, "global-settings", "completed", "全局设定已更新")
    return {
        "success": True,
        "project_id": project_id,
        "global_settings": merged,
        "last_updated": settings["last_updated"],
        "image_prompt_template": settings.get("image_prompt_template") or "",
    }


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
            migrate_project_data(project_id)
            story = get_story(project_id)
            assets = get_assets(project_id)
            storyboard = get_storyboard(project_id)
            video_results = get_video_results(project_id)
            settings = get_settings(project_id) or {}

            asset_library_status, _asset_library_message = _asset_library_stage_state(assets)
            initial_events = [
                {"type": "stage_update", "stage": "global-settings", "status": "completed" if isinstance(settings.get("global_settings"), dict) else "pending", "timestamp": datetime.now().isoformat()},
                {"type": "stage_update", "stage": "text-import", "status": "completed" if story else "pending", "timestamp": datetime.now().isoformat()},
                {"type": "stage_update", "stage": "story", "status": "completed" if story else "pending", "timestamp": datetime.now().isoformat()},
                {"type": "stage_update", "stage": "assets", "status": "completed" if assets else "pending", "timestamp": datetime.now().isoformat()},
                {"type": "stage_update", "stage": "asset-library", "status": asset_library_status, "timestamp": datetime.now().isoformat()},
                {"type": "stage_update", "stage": "storyboard", "status": "completed" if storyboard else "pending", "timestamp": datetime.now().isoformat()},
                {"type": "stage_update", "stage": "video", "status": "completed" if video_results and len(video_results) > 0 else "pending", "timestamp": datetime.now().isoformat()},
                {"type": "stage_update", "stage": "preview", "status": "always-visible", "timestamp": datetime.now().isoformat()},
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
