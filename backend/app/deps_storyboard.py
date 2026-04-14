import json

from fastapi import HTTPException
from pydantic import BaseModel, Field

from app.context import TEMPLATES_DIR, app, logger
from app.core.pipeline_events import publish_pipeline_event
from app.helpers.project_ops import _get_model_config, _get_output_aspect, _get_video_model
from modules.ai_client import chat, clean_json
from modules.file_manager import (
    get_assets,
    get_settings,
    get_story,
    get_storyboard,
    save_settings,
    save_storyboard,
)
from modules.storyboard import (
    FRAME_PROMPT_V2,
    PLAN_PROMPT_V2,
    PLAN_SYSTEM_V2,
    STORYBOARD_SYSTEM_V2,
    generate_storyboard_from_plan as generate_storyboard_from_plan_v2,
    plan_storyboard as plan_storyboard_v2,
)
from modules.task_queue import task_queue
from modules.video_model_adapter import (
    VIDEO_MODEL_PROFILES,
    get_output_aspect_desc,
    get_v2_reference_hint,
    normalize_output_aspect,
)
