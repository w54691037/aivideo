from datetime import datetime

from fastapi import HTTPException
from pydantic import BaseModel, Field

from app.context import PROJECTS_DIR, app
from app.core.pipeline_events import publish_pipeline_event
from app.helpers.assets_ops import (
    _build_frame_refs,
    _get_frame_prompt_text,
    _normalize_prompt_with_aspect,
    _strip_inline_refs,
)
from app.helpers.project_ops import _get_output_aspect, _get_video_model
from modules.file_manager import (
    delete_video_result as fm_delete_video,
    get_project_data,
    get_settings,
    get_storyboard,
    get_video_results,
    list_projects,
    save_video_results,
)
from modules.video_service import (
    get_video_task,
    resume_video_polling_from_record,
    submit_video_generation,
)
