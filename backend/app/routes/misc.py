from typing import Optional

import httpx
from fastapi import HTTPException
from pydantic import BaseModel

from app.context import TEMPLATES_DIR, app
from modules.image_prompt_template import (
    delete_template as _del_img_tpl,
    get_template as _get_img_tpl,
    list_templates as _list_img_tpl,
    save_template as _save_img_tpl,
)
from modules.ai_client import chat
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

# ════════════════════════════════════════════════════
# 模板管理
# ════════════════════════════════════════════════════

@app.get("/api/templates")
async def list_templates():
    return {"templates": [{"name": p.stem, "filename": p.name}
                          for p in sorted(TEMPLATES_DIR.glob("*.txt"))]}


@app.get("/api/templates/{name}")
async def get_template(name: str):
    path = TEMPLATES_DIR / f"{name}.txt"
    if not path.exists():
        raise HTTPException(404, f"模板 {name} 不存在")
    return {"name": name, "content": path.read_text(encoding="utf-8")}


class TemplateSaveRequest(BaseModel):
    content: str


@app.put("/api/templates/{name}")
async def save_template_api(name: str, req: TemplateSaveRequest):
    (TEMPLATES_DIR / f"{name}.txt").write_text(req.content, encoding="utf-8")
    return {"ok": True, "name": name}


@app.post("/api/templates/{name}/create")
async def create_template(name: str):
    path = TEMPLATES_DIR / f"{name}.txt"
    if path.exists():
        raise HTTPException(400, "模板已存在")
    blank = TEMPLATES_DIR / "空白自定义.txt"
    if blank.exists():
        path.write_text(blank.read_text(encoding="utf-8"), encoding="utf-8")
    else:
        path.write_text(f"【{name}风格提示词规则】\n\n在这里填写规则...", encoding="utf-8")
    return {"ok": True, "name": name}


# ════════════════════════════════════════════════════
# 模型 & 视频模型配置
# ════════════════════════════════════════════════════

@app.get("/api/models")
async def get_models():
    from modules.ai_client import PROVIDERS
    return {"providers": PROVIDERS}


@app.get("/api/video-models")
async def get_video_models():
    return {"default_model": DEFAULT_VIDEO_MODEL,
            "models": list(VIDEO_MODEL_PROFILES.values())}


@app.get("/api/config/all")
async def get_all_config():
    """
    统一配置出口：前端可据此动态渲染可选提供商/视频模型/画幅，避免硬编码。
    """
    from modules.ai_client import PROVIDERS

    providers = {}
    for key, cfg in PROVIDERS.items():
        providers[key] = {
            "key": key,
            "label": cfg.get("label", key),
            "base_url": cfg.get("base_url"),
            "models": cfg.get("models", []),
            "default_model": cfg.get("default_model", ""),
            "max_tokens_limit": cfg.get("max_tokens_limit"),
            "key_placeholder": cfg.get("key_placeholder", ""),
        }

    return {
        "providers": providers,
        "video_models": VIDEO_MODEL_PROFILES,
        "output_aspects": list(OUTPUT_ASPECT_PROFILES.values()),
        "defaults": {
            "video_model": DEFAULT_VIDEO_MODEL,
            "output_aspect": DEFAULT_OUTPUT_ASPECT,
        },
    }


class ModelConfigRequest(BaseModel):
    project_id: str
    provider: str
    model_name: str
    api_key: str
    img_provider: str = ""
    img_api_key: str = ""


@app.post("/api/model-config")
async def save_model_config(req: ModelConfigRequest):
    from modules.ai_client import PROVIDERS
    if req.provider not in PROVIDERS:
        raise HTTPException(400, f"不支持的模型：{req.provider}")
    mc = {
        "provider": req.provider, "model_name": req.model_name,
        "api_key": req.api_key,
        "img_provider": req.img_provider, "img_api_key": req.img_api_key,
    }
    patch_settings(req.project_id, {"model_config": mc})
    return {"model_config": mc}


class VideoModelConfigRequest(BaseModel):
    project_id: str
    video_model: str
    output_aspect: Optional[str] = None
    output_resolution: Optional[str] = None


@app.post("/api/video-model-config")
async def save_video_model_config(req: VideoModelConfigRequest):
    vm = normalize_video_model(req.video_model)
    patch: dict = {"video_model": vm}
    settings = get_settings(req.project_id)
    sb = settings.get("storyboard_settings", {})
    if req.output_aspect is not None:
        oa = normalize_output_aspect(req.output_aspect)
        sb["output_aspect"] = oa
    if req.output_resolution is not None:
        vr = str(req.output_resolution or "").strip().upper()
        sb["video_resolution"] = vr if vr in {"720P", "1080P"} else "1080P"
    patch["storyboard_settings"] = sb
    patch_settings(req.project_id, patch)
    settings = get_settings(req.project_id)
    sb_settings = settings.get("storyboard_settings", {})
    video_resolution = str(sb_settings.get("video_resolution") or "").strip().upper()
    if video_resolution not in {"720P", "1080P"}:
        video_resolution = "1080P"
    return {
        "video_model": vm,
        "output_aspect": normalize_output_aspect(
            sb_settings.get("output_aspect")
        ),
        "output_resolution": video_resolution,
    }


# ── 项目设定 ──

class ProjectSettingsRequest(BaseModel):
    project_id: str
    world_setting: str = ""
    visual_style: str = ""
    sound_style: str = ""
    character_setting: str = ""


@app.post("/api/project-settings")
async def save_project_settings(req: ProjectSettingsRequest):
    ps = {
        "world_setting": req.world_setting,
        "visual_style": req.visual_style,
        "sound_style": req.sound_style,
        "character_setting": req.character_setting,
    }
    patch_settings(req.project_id, {"project_settings": ps})
    return {"project_settings": ps}


@app.get("/api/project-settings/{project_id}")
async def api_get_project_settings(project_id: str):
    settings = get_settings(project_id)
    return {"project_settings": settings.get("project_settings", {
        "world_setting": "", "visual_style": "", "sound_style": "", "character_setting": "",
    })}


# ── 风格 ──

class StyleUpdateRequest(BaseModel):
    project_id: str
    layer: str
    rule: str


@app.post("/api/style/update")
async def update_style(req: StyleUpdateRequest):
    if req.layer not in ["base", "image", "video"]:
        raise HTTPException(400, "layer 必须是 base/image/video")
    settings = get_settings(req.project_id)
    style = settings.get("style", dict(DEFAULT_STYLE))
    style[req.layer] = req.rule
    patch_settings(req.project_id, {"style": style})
    return {"style": style}


@app.get("/api/style/{project_id}")
async def get_style(project_id: str):
    settings = get_settings(project_id)
    return {"style": settings.get("style", dict(DEFAULT_STYLE))}


# ── 文件夹结构 ──

@app.get("/api/folders/{project_id}")
async def get_folders(project_id: str):
    return get_folder_structure(project_id)


# ── AI 连接测试 ──

class TestAIConnectionRequest(BaseModel):
    api_key: str
    model_name: str
    base_url: Optional[str] = None
    provider: Optional[str] = None

@app.post("/api/test-ai-connection")
async def test_ai_connection(req: TestAIConnectionRequest):
    api_key = (req.api_key or "").strip()
    model_name = (req.model_name or "").strip()
    base_url = (req.base_url or "").strip().rstrip("/") or None
    provider = (req.provider or "").strip() or None
    if not api_key:
        raise HTTPException(400, "api_key 不能为空")
    if not model_name:
        raise HTTPException(400, "model_name 不能为空")
    try:
        reply = await chat(
            api_key=api_key,
            system="你是助手。",
            user="请只回复 ok，不要多余内容。",
            max_tokens=10,
            model_name=model_name,
            base_url=base_url,
            provider=provider,
            bypass_cache=True,
        )
        return {"ok": True, "reply": reply[:100]}
    except Exception as e:
        return {"ok": False, "error": str(e)}


# ── 视频中转 API 连接测试 ──

class TestVideoConnectionRequest(BaseModel):
    api_key: str
    base_url: str

@app.post("/api/test-video-connection")
async def test_video_connection(req: TestVideoConnectionRequest):
    api_key = (req.api_key or "").strip()
    base_url = (req.base_url or "").strip().rstrip("/")
    if not api_key:
        raise HTTPException(400, "api_key 不能为空")
    if not base_url:
        raise HTTPException(400, "base_url 不能为空")
    headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(f"{base_url}/models", headers=headers)
        if resp.status_code == 200:
            data = resp.json()
            models = [m.get("id", "") for m in (data.get("data") or [])[:3]]
            return {"ok": True, "reply": f"连接成功，可用模型：{', '.join(models) or '(未返回列表)'}"}
        else:
            try:
                detail = resp.json().get("error", {}).get("message") or resp.text[:200]
            except Exception:
                detail = resp.text[:200] or f"HTTP {resp.status_code}"
            return {"ok": False, "error": f"HTTP {resp.status_code}：{detail}"}
    except Exception as e:
        return {"ok": False, "error": str(e)}


# ════════════════════════════════════════════════════
# 文生图提示词模板管理
# ════════════════════════════════════════════════════

@app.get("/api/image-prompt-templates")
async def list_image_prompt_templates():
    return {"templates": _list_img_tpl()}


@app.get("/api/image-prompt-templates/{name}")
async def get_image_prompt_template(name: str):
    tpl = _get_img_tpl(name)
    if not tpl:
        raise HTTPException(404, f"模板 {name} 不存在")
    return tpl


class ImagePromptTemplateBody(BaseModel):
    name: str
    style_quality: str = ""
    image_form: str = ""
    extra_notes: str = ""


@app.put("/api/image-prompt-templates/{name}")
async def save_image_prompt_template(name: str, body: ImagePromptTemplateBody):
    data = body.model_dump()
    data["name"] = name
    return _save_img_tpl(data)


@app.post("/api/image-prompt-templates")
async def create_image_prompt_template(body: ImagePromptTemplateBody):
    return _save_img_tpl(body.model_dump())


@app.delete("/api/image-prompt-templates/{name}")
async def delete_image_prompt_template(name: str):
    try:
        _del_img_tpl(name)
        return {"ok": True}
    except ValueError as e:
        raise HTTPException(400, str(e))
