from typing import Optional

from fastapi import HTTPException
from pydantic import BaseModel

from app.context import TEMPLATES_DIR, app
from modules.file_manager import get_settings, patch_settings
from modules.folder_manager import get_folder_structure
from modules.style_manager import DEFAULT_STYLE
from modules.video_model_adapter import (
    DEFAULT_OUTPUT_ASPECT,
    DEFAULT_VIDEO_MODEL,
    OUTPUT_ASPECT_PROFILES,
    VIDEO_MODEL_PROFILES,
    normalize_output_aspect,
    normalize_video_model,
)
