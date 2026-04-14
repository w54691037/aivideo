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
