from __future__ import annotations

from typing import Optional

from app.core.pipeline_events import publish_pipeline_event
from app.helpers.assets_ops import _load_assets_library
from app.helpers.settings_ops import _asset_library_stage_state
from modules.file_manager import get_settings
from modules.video_model_adapter import (
    DEFAULT_OUTPUT_ASPECT,
    get_output_aspect_image_size,
    normalize_output_aspect,
    normalize_video_model,
)


def _get_model_config(project_id: str, fallback_key: str = "") -> dict:
    settings = get_settings(project_id)
    model_config = settings.get("model_config", {})
    return {
        "api_key": model_config.get("api_key") or fallback_key,
        "provider": model_config.get("provider") or None,
        "model_name": model_config.get("model_name") or None,
    }


def _get_project_settings(project_id: str) -> dict:
    settings = get_settings(project_id)
    project_settings = settings.get("project_settings", {})
    return {
        "world_setting": project_settings.get("world_setting", ""),
        "visual_style": project_settings.get("visual_style", ""),
        "sound_style": project_settings.get("sound_style", ""),
        "character_setting": project_settings.get("character_setting", ""),
    }


def _get_video_model(project_id: str) -> str:
    settings = get_settings(project_id)
    return normalize_video_model(settings.get("video_model"))


def _get_output_aspect(project_id: str) -> str:
    settings = get_settings(project_id)
    storyboard_settings = settings.get("storyboard_settings", {})
    return normalize_output_aspect(
        storyboard_settings.get("output_aspect") or DEFAULT_OUTPUT_ASPECT
    )


def _get_image_size(project_id: str) -> tuple[int, int, str]:
    aspect = _get_output_aspect(project_id)
    width, height = get_output_aspect_image_size(aspect)
    return width, height, aspect


async def _publish_asset_library_stage(project_id: str, assets: Optional[dict] = None):
    source = assets if isinstance(assets, dict) else _load_assets_library(project_id, persist=False)
    status, message = _asset_library_stage_state(source)
    await publish_pipeline_event(project_id, "asset-library", status, message)
