import uuid
from datetime import datetime
from io import BytesIO
from pathlib import Path
from typing import Optional
from urllib.parse import urlparse

from fastapi import File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field

from app.context import PROJECTS_DIR, app
from app.core.pipeline_events import publish_pipeline_event
from app.helpers.assets_ops import (
    _append_approved_asset,
    _append_generation_session,
    _asset_type_allowed_for_category,
    _compose_grid,
    _entity_category,
    _find_approved_asset_by_id,
    _find_entity_record,
    _find_generation_result,
    _get_asset_group,
    _load_assets_library,
    _load_image_from_url,
    _normalize_asset_type,
    _remove_approved_asset,
    _remove_locks_by_asset_id,
    _sanitize_outfit_label,
    generate_asset_filename,
)
from app.helpers.project_ops import _get_image_size, _get_model_config, _publish_asset_library_stage
from app.helpers.settings_ops import _now_iso
from modules.extractor import extract_assets, extract_increment_assets
from modules.file_manager import (
    get_assets,
    get_settings,
    get_story,
    save_assets,
    save_settings,
)
from modules.ai_client import chat
from modules.folder_manager import sync_asset_folders
from modules.prompt_gen import generate_image_prompts, regenerate_single_prompt
from modules.style_manager import DEFAULT_STYLE, get_image_style
