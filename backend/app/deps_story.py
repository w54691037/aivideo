import asyncio
import json

from fastapi import File, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from app.context import app
from app.core.pipeline_events import publish_pipeline_event
from app.helpers.project_ops import _get_model_config, _get_project_settings
from app.helpers.settings_ops import migrate_project_data
from modules.ai_client import chat, chat_stream, clean_json
from modules.file_manager import (
    create_project,
    get_settings,
    get_story,
    save_assets,
    save_story,
    save_storyboard,
)
from modules.story import (
    ADAPT_PROMPT,
    _sanitize_adapted,
    adapt_chapters_task,
    continue_story,
    generate_story,
)
from modules.task_queue import task_queue
