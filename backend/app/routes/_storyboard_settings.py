"""Storyboard settings/CRUD endpoints."""
from app.context import app
from modules.file_manager import get_settings, save_settings
from ._storyboard_helpers import (
    StyleAnchorRequest, VideoPromptRulesRequest,
    CustomSystemPromptRequest, _build_default_template_content,
)


@app.post("/api/storyboard/style-anchor")
async def save_style_anchor(req: StyleAnchorRequest):
    settings = get_settings(req.project_id)
    settings.setdefault("storyboard_settings", {})["style_anchor"] = req.style_anchor
    save_settings(req.project_id, settings)
    return {"ok": True}


@app.post("/api/storyboard/video-prompt-rules")
async def save_video_prompt_rules(req: VideoPromptRulesRequest):
    settings = get_settings(req.project_id)
    settings.setdefault("storyboard_settings", {})["video_prompt_rules"] = req.video_prompt_rules
    save_settings(req.project_id, settings)
    return {"ok": True}


@app.post("/api/storyboard/custom-system-prompt")
async def save_custom_system_prompt(req: CustomSystemPromptRequest):
    settings = get_settings(req.project_id)
    settings.setdefault("storyboard_settings", {})["custom_system_prompt"] = req.custom_system_prompt
    save_settings(req.project_id, settings)
    return {"ok": True}


@app.get("/api/storyboard/effective-rules")
async def get_effective_rules(project_id: str):
    """返回当前生效的 template_content（用户可查看/编辑的完整规则）。"""
    settings = get_settings(project_id)
    custom = str(settings.get("storyboard_settings", {}).get("custom_system_prompt", "") or "").strip()
    if custom:
        return {"rules": custom, "is_custom": True}
    return {"rules": _build_default_template_content(settings), "is_custom": False}
