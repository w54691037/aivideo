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
    global_settings = settings.get("global_settings", {}) if isinstance(settings.get("global_settings"), dict) else {}
    ai_model = global_settings.get("ai_model", {}) if isinstance(global_settings.get("ai_model"), dict) else {}
    api_keys = global_settings.get("api_keys", {}) if isinstance(global_settings.get("api_keys"), dict) else {}

    provider = model_config.get("provider") or None
    model_name = model_config.get("model_name") or None
    base_url = str(ai_model.get("text_base_url") or "").strip().rstrip("/") or None

    # 按优先级找 api_key：model_config > global_settings.api_keys[provider] > text key > custom key > fallback
    api_key = (
        model_config.get("api_key")
        or (api_keys.get(provider) if provider else None)
        or api_keys.get("text")
        or api_keys.get("custom")
        or fallback_key
    )

    return {
        "api_key": api_key,
        "provider": provider,
        "model_name": model_name,
        "base_url": base_url,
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
    settings = get_settings(project_id) or {}
    global_settings = settings.get("global_settings") if isinstance(settings.get("global_settings"), dict) else {}
    default_params = global_settings.get("default_params") if isinstance(global_settings.get("default_params"), dict) else {}
    image_quality = str(default_params.get("image_quality") or "").strip().lower()

    if image_quality not in {"2k", "4k"}:
        image_quality = "2k"

    # 2K 与 4K 仅作为工作流档位，按统一画幅映射到实际尺寸
    if aspect == "9:16":
        width, height = (1152, 2048) if image_quality == "2k" else (2304, 4096)
    else:
        width, height = (2048, 1152) if image_quality == "2k" else (4096, 2304)

    # 兜底：若未来扩展失败，回退到适配器默认尺寸
    if width <= 0 or height <= 0:
        width, height = get_output_aspect_image_size(aspect)
    return width, height, aspect


async def _publish_asset_library_stage(project_id: str, assets: Optional[dict] = None):
    source = assets if isinstance(assets, dict) else _load_assets_library(project_id, persist=False)
    status, message = _asset_library_stage_state(source)
    await publish_pipeline_event(project_id, "asset-library", status, message)
