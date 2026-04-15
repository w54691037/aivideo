from __future__ import annotations

import json
from datetime import datetime
from typing import Optional

from modules.file_manager import (
    get_assets,
    get_settings,
    save_assets,
    save_settings,
)
from modules.video_model_adapter import normalize_output_aspect

DEFAULT_GLOBAL_SETTINGS = {
    "ai_model": {
        "story_model": "deepseek-chat",
        "image_model": "wan-2.2",
        "video_model": "seedance-2.0",
    },
    "default_params": {
        "aspect_ratio": "16:9",
        "output_quality": "high",
        "image_quality": "2k",
        "video_quality": "1080p",
    },
    "api_keys": {
        "deepseek": "",
        "openai": "",
        "claude": "",
        "seedance": "",
        "text": "",
        "image": "",
        "video": "",
    },
}


def _now_iso() -> str:
    return datetime.now().isoformat(timespec="seconds")


def merge_settings(existing: dict, new_settings: dict) -> dict:
    """深度合并设置，保留未修改字段。"""
    base = dict(existing or {})
    updates = dict(new_settings or {})

    def _deep_merge(dst: dict, src: dict) -> dict:
        for key, value in src.items():
            if isinstance(dst.get(key), dict) and isinstance(value, dict):
                dst[key] = _deep_merge(dict(dst[key]), value)
            else:
                dst[key] = value
        return dst

    return _deep_merge(base, updates)


def _normalize_global_settings(global_settings: Optional[dict]) -> dict:
    """将 global_settings 归一化到稳定结构，保证前后端兼容。"""
    merged = merge_settings(json.loads(json.dumps(DEFAULT_GLOBAL_SETTINGS)), global_settings or {})

    ai_model = merged.get("ai_model")
    if not isinstance(ai_model, dict):
        ai_model = {}
    ai_model["story_model"] = str(ai_model.get("story_model") or DEFAULT_GLOBAL_SETTINGS["ai_model"]["story_model"]).strip()
    ai_model["image_model"] = str(ai_model.get("image_model") or DEFAULT_GLOBAL_SETTINGS["ai_model"]["image_model"]).strip()
    ai_model["video_model"] = str(ai_model.get("video_model") or DEFAULT_GLOBAL_SETTINGS["ai_model"]["video_model"]).strip()
    merged["ai_model"] = ai_model

    default_params_src = merged.get("default_params")
    if not isinstance(default_params_src, dict):
        default_params_src = {}
    quality = str(default_params_src.get("output_quality") or DEFAULT_GLOBAL_SETTINGS["default_params"]["output_quality"]).lower()
    image_quality = str(
        default_params_src.get("image_quality")
        or ("4k" if quality == "high" else "2k")
        or DEFAULT_GLOBAL_SETTINGS["default_params"]["image_quality"]
    ).lower()
    if image_quality not in {"2k", "4k"}:
        image_quality = DEFAULT_GLOBAL_SETTINGS["default_params"]["image_quality"]

    video_quality = str(
        default_params_src.get("video_quality")
        or DEFAULT_GLOBAL_SETTINGS["default_params"]["video_quality"]
    ).lower()
    if video_quality not in {"720p", "1080p"}:
        video_quality = DEFAULT_GLOBAL_SETTINGS["default_params"]["video_quality"]

    merged["default_params"] = {
        "aspect_ratio": normalize_output_aspect(
            default_params_src.get("aspect_ratio") or DEFAULT_GLOBAL_SETTINGS["default_params"]["aspect_ratio"]
        ),
        "output_quality": quality if quality in {"high", "medium", "low"} else DEFAULT_GLOBAL_SETTINGS["default_params"]["output_quality"],
        "image_quality": image_quality,
        "video_quality": video_quality,
    }

    api_keys = merged.get("api_keys")
    if not isinstance(api_keys, dict):
        api_keys = {}
    for key, default_value in DEFAULT_GLOBAL_SETTINGS["api_keys"].items():
        val = api_keys.get(key, default_value)
        api_keys[key] = str(val or "")
    # 兼容：补齐统一字段映射
    if not api_keys.get("text") and api_keys.get("deepseek"):
        api_keys["text"] = api_keys["deepseek"]
    if not api_keys.get("video") and api_keys.get("seedance"):
        api_keys["video"] = api_keys["seedance"]
    merged["api_keys"] = api_keys
    return merged


def _validate_global_settings_payload(payload: dict) -> tuple[bool, str]:
    """校验前端提交的 global_settings patch。"""
    if payload is None:
        return True, ""
    if not isinstance(payload, dict):
        return False, "global_settings 必须是对象"

    ai_model = payload.get("ai_model")
    if ai_model is not None and not isinstance(ai_model, dict):
        return False, "ai_model 必须是对象"
    default_params = payload.get("default_params")
    if default_params is not None and not isinstance(default_params, dict):
        return False, "default_params 必须是对象"
    api_keys = payload.get("api_keys")
    if api_keys is not None and not isinstance(api_keys, dict):
        return False, "api_keys 必须是对象"

    if isinstance(default_params, dict):
        if "output_quality" in default_params:
            quality = str(default_params.get("output_quality") or "").lower()
            if quality not in {"high", "medium", "low"}:
                return False, "output_quality 仅支持 high / medium / low"

        if "image_quality" in default_params:
            image_quality = str(default_params.get("image_quality") or "").lower()
            if image_quality not in {"2k", "4k"}:
                return False, "image_quality 仅支持 2k / 4k"

        if "video_quality" in default_params:
            video_quality = str(default_params.get("video_quality") or "").lower()
            if video_quality not in {"720p", "1080p"}:
                return False, "video_quality 仅支持 720p / 1080p"

        if "aspect_ratio" in default_params:
            aspect = str(default_params.get("aspect_ratio") or "").strip()
            if aspect not in {"16:9", "9:16", "16：9", "9：16", "16 / 9", "9 / 16"}:
                return False, "aspect_ratio 仅支持 16:9 或 9:16"

    return True, ""


def migrate_project_data(project_id: str):
    """将旧项目补齐到新版字段结构。"""
    settings = get_settings(project_id) or {}
    changed = False

    legacy_patch: dict = {}
    storyboard_settings = settings.get("storyboard_settings") if isinstance(settings.get("storyboard_settings"), dict) else {}
    if isinstance(settings.get("video_model"), str) and settings.get("video_model"):
        legacy_patch.setdefault("ai_model", {})["video_model"] = settings.get("video_model")
    if isinstance(storyboard_settings.get("output_aspect"), str) and storyboard_settings.get("output_aspect"):
        legacy_patch.setdefault("default_params", {})["aspect_ratio"] = storyboard_settings.get("output_aspect")

    existing_global = settings.get("global_settings") if isinstance(settings.get("global_settings"), dict) else {}
    normalized_global = _normalize_global_settings(merge_settings(existing_global, legacy_patch))
    if normalized_global != existing_global:
        settings["global_settings"] = normalized_global
        changed = True

    if "last_updated" not in settings:
        settings["last_updated"] = _now_iso()
        changed = True

    assets = get_assets(project_id) or {}
    assets_changed = False
    for category in ("characters", "scenes"):
        for entity in assets.get(category, []) or []:
            if not isinstance(entity, dict):
                continue
            approved = entity.get("approved_assets") or []
            for item in approved:
                if not isinstance(item, dict):
                    continue
                used = item.get("used_in_frames")
                if not isinstance(used, list):
                    item["used_in_frames"] = []
                    assets_changed = True
                    continue
                cleaned = []
                seen = set()
                for frame_ref in used:
                    if not isinstance(frame_ref, str):
                        continue
                    v = frame_ref.strip()
                    if not v or v in seen:
                        continue
                    seen.add(v)
                    cleaned.append(v)
                if cleaned != used:
                    item["used_in_frames"] = cleaned
                    assets_changed = True

    if changed:
        save_settings(project_id, settings)
    if assets_changed:
        save_assets(project_id, assets)


def _compute_workflow_status(project_data: dict) -> dict:
    assets = project_data.get("assets") or {}
    story = project_data.get("story")
    storyboard = project_data.get("storyboard")
    videos = project_data.get("video_results") or []
    settings = project_data.get("global_settings") if isinstance(project_data.get("global_settings"), dict) else None
    has_story = False
    if isinstance(story, str):
        has_story = bool(story.strip())
    elif isinstance(story, dict):
        story_text = str(story.get("text") or story.get("full_text") or "").strip()
        chapters = story.get("chapters")
        has_story = bool(story_text or (isinstance(chapters, list) and len(chapters) > 0))
    else:
        has_story = bool(story)

    has_storyboard = False
    if isinstance(storyboard, dict):
        frames = storyboard.get("frames")
        has_storyboard = bool(isinstance(frames, list) and len(frames) > 0)
    else:
        has_storyboard = bool(storyboard)

    chars = assets.get("characters") or []
    scenes = assets.get("scenes") or []
    has_assets = bool(chars or scenes)
    has_asset_library = bool(chars) and all(bool((c or {}).get("approved_assets") or []) for c in chars)
    return {
        "global-settings": "completed" if settings else "pending",
        "story": "completed" if has_story else "pending",
        "assets": "completed" if has_assets else "pending",
        "asset-library": "completed" if has_asset_library else "pending",
        "storyboard": "completed" if has_storyboard else "pending",
        "video": "completed" if len(videos) > 0 else "pending",
        "preview": "always-visible",
    }


def _asset_library_stage_state(assets: Optional[dict]) -> tuple[str, str]:
    """
    资产库阶段判定：
    - 无素材结构：pending
    - 角色列表为空：pending
    - 任一角色没有 approved_assets：pending
    - 全部角色至少一张 approved_assets：completed
    """
    if not isinstance(assets, dict):
        return "pending", "资产库待构建"
    characters = assets.get("characters") or []
    if not characters:
        return "pending", "尚未提取角色素材"

    missing = []
    for c in characters:
        approved = (c or {}).get("approved_assets") or []
        if len(approved) == 0:
            missing.append((c or {}).get("name") or (c or {}).get("id") or "未命名角色")
    if missing:
        head = "、".join(missing[:4])
        suffix = " 等" if len(missing) > 4 else ""
        return "pending", f"待补齐角色素材：{head}{suffix}"
    return "completed", "资产库已就绪（角色均有可用素材）"
