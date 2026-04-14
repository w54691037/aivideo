import asyncio
import json
from datetime import datetime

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
