from __future__ import annotations

import base64
import json
import logging
import os
import re
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any
from urllib.parse import quote

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

logger = logging.getLogger("cloud-video-api")
logging.basicConfig(level=logging.INFO)

COMFYUI_BASE_URL = os.getenv("COMFYUI_BASE_URL", "http://127.0.0.1:8188").rstrip("/")
PUBLIC_BASE_URL = os.getenv("PUBLIC_BASE_URL", "http://127.0.0.1:8788").rstrip("/")
CLOUD_VIDEO_API_TOKEN = os.getenv("CLOUD_VIDEO_API_TOKEN", "").strip()

WORKFLOW_TEMPLATE_PATH = Path(
    os.getenv("WORKFLOW_TEMPLATE_PATH", "./workflows/wan22_i2v.json")
).resolve()
WORKFLOW_PROMPT_NODE_ID = os.getenv("WORKFLOW_PROMPT_NODE_ID", "").strip()
WORKFLOW_PROMPT_FIELD = os.getenv("WORKFLOW_PROMPT_FIELD", "text").strip() or "text"
WORKFLOW_IMAGE_NODE_ID = os.getenv("WORKFLOW_IMAGE_NODE_ID", "").strip()
WORKFLOW_IMAGE_FIELD = os.getenv("WORKFLOW_IMAGE_FIELD", "image").strip() or "image"
WORKFLOW_EXTRA_PATCHES = os.getenv("WORKFLOW_EXTRA_PATCHES", "").strip()

COMFYUI_INPUT_DIR = Path(os.getenv("COMFYUI_INPUT_DIR", "./comfyui-input")).resolve()
COMFYUI_OUTPUT_DIR = Path(os.getenv("COMFYUI_OUTPUT_DIR", "./comfyui-output")).resolve()

REQUEST_TIMEOUT_SECONDS = float(os.getenv("REQUEST_TIMEOUT_SECONDS", "90"))

COMFYUI_INPUT_DIR.mkdir(parents=True, exist_ok=True)
COMFYUI_OUTPUT_DIR.mkdir(parents=True, exist_ok=True)


class VideoInput(BaseModel):
    prompt: str = Field(min_length=1, max_length=12000)
    img_url: str | None = None


class SubmitVideoRequest(BaseModel):
    model: str = "wan2.2-i2v-plus"
    input: VideoInput
    parameters: dict[str, Any] = Field(default_factory=dict)


class CloudTask(BaseModel):
    task_id: str
    prompt_id: str
    model: str
    status: str = "polling"
    created_at: str
    updated_at: str
    message: str = ""
    video_url: str = ""
    error: str = ""


TASKS: dict[str, CloudTask] = {}


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _extract_token(authorization: str | None, x_api_key: str | None, api_key: str | None) -> str:
    if authorization:
        parts = authorization.split(" ", 1)
        if len(parts) == 2 and parts[0].lower() == "bearer":
            token = parts[1].strip()
            if token:
                return token
    for token in (x_api_key, api_key):
        token = (token or "").strip()
        if token:
            return token
    return ""


def _require_auth(
    authorization: str | None = Header(default=None),
    x_api_key: str | None = Header(default=None),
    api_key: str | None = Header(default=None),
):
    if not CLOUD_VIDEO_API_TOKEN:
        return
    token = _extract_token(authorization, x_api_key, api_key)
    if token != CLOUD_VIDEO_API_TOKEN:
        raise HTTPException(status_code=401, detail="Unauthorized")


def _parse_data_uri(data_uri: str) -> tuple[bytes, str]:
    match = re.match(r"^data:([\w/+.-]+);base64,(.+)$", data_uri, flags=re.I | re.S)
    if not match:
        raise HTTPException(400, "input.img_url 不是合法的 data URI")
    mime = match.group(1).lower()
    payload = match.group(2)
    try:
        raw = base64.b64decode(payload, validate=True)
    except Exception as exc:
        raise HTTPException(400, f"data URI base64 解码失败：{exc}") from exc
    return raw, mime


def _guess_ext(mime: str, default: str = ".png") -> str:
    m = (mime or "").lower()
    if "jpeg" in m or "jpg" in m:
        return ".jpg"
    if "webp" in m:
        return ".webp"
    if "bmp" in m:
        return ".bmp"
    if "png" in m:
        return ".png"
    return default


async def _save_reference_image(img_url: str) -> str:
    if img_url.startswith("data:"):
        content, mime = _parse_data_uri(img_url)
        ext = _guess_ext(mime)
    elif img_url.startswith("http://") or img_url.startswith("https://"):
        timeout = httpx.Timeout(REQUEST_TIMEOUT_SECONDS, connect=20.0)
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as client:
            resp = await client.get(img_url)
        if resp.status_code >= 400:
            raise HTTPException(400, f"下载 input.img_url 失败（HTTP {resp.status_code}）")
        content = resp.content
        mime = (resp.headers.get("content-type") or "").split(";")[0].strip()
        ext = _guess_ext(mime)
    else:
        raise HTTPException(400, "input.img_url 仅支持 data URI 或 http(s) URL")

    filename = f"i2v_{uuid.uuid4().hex[:12]}{ext}"
    path = COMFYUI_INPUT_DIR / filename
    path.write_bytes(content)
    return filename


def _load_workflow_template() -> dict[str, Any]:
    if not WORKFLOW_TEMPLATE_PATH.exists():
        raise HTTPException(500, f"工作流文件不存在：{WORKFLOW_TEMPLATE_PATH}")
    try:
        return json.loads(WORKFLOW_TEMPLATE_PATH.read_text(encoding="utf-8"))
    except Exception as exc:
        raise HTTPException(500, f"工作流 JSON 无法解析：{exc}") from exc


def _deep_copy_json(value: Any) -> Any:
    return json.loads(json.dumps(value, ensure_ascii=False))


def _patch_path(root: dict[str, Any], path: str, value: Any):
    keys = [k for k in (path or "").split(".") if k]
    if not keys:
        return
    cursor: Any = root
    for key in keys[:-1]:
        if isinstance(cursor, dict):
            if key not in cursor or not isinstance(cursor[key], (dict, list)):
                cursor[key] = {}
            cursor = cursor[key]
        elif isinstance(cursor, list):
            idx = int(key)
            while len(cursor) <= idx:
                cursor.append({})
            cursor = cursor[idx]
        else:
            raise HTTPException(500, f"无法写入补丁路径：{path}")

    last = keys[-1]
    if isinstance(cursor, dict):
        cursor[last] = value
        return
    if isinstance(cursor, list):
        idx = int(last)
        while len(cursor) <= idx:
            cursor.append(None)
        cursor[idx] = value
        return
    raise HTTPException(500, f"无法写入补丁路径：{path}")


def _apply_extra_patches(workflow: dict[str, Any]):
    if not WORKFLOW_EXTRA_PATCHES:
        return
    try:
        mapping = json.loads(WORKFLOW_EXTRA_PATCHES)
    except Exception as exc:
        raise HTTPException(500, f"WORKFLOW_EXTRA_PATCHES 不是合法 JSON：{exc}") from exc
    if not isinstance(mapping, dict):
        raise HTTPException(500, "WORKFLOW_EXTRA_PATCHES 必须是 JSON 对象")
    for path, value in mapping.items():
        _patch_path(workflow, str(path), value)


def _patch_workflow(workflow: dict[str, Any], prompt: str, image_filename: str | None) -> dict[str, Any]:
    patched = _deep_copy_json(workflow)

    if not WORKFLOW_PROMPT_NODE_ID:
        raise HTTPException(500, "缺少 WORKFLOW_PROMPT_NODE_ID")

    prompt_node = patched.get(WORKFLOW_PROMPT_NODE_ID)
    if not isinstance(prompt_node, dict):
        raise HTTPException(500, f"找不到提示词节点：{WORKFLOW_PROMPT_NODE_ID}")

    prompt_inputs = prompt_node.setdefault("inputs", {})
    prompt_inputs[WORKFLOW_PROMPT_FIELD] = prompt

    if image_filename:
        if not WORKFLOW_IMAGE_NODE_ID:
            raise HTTPException(500, "有 input.img_url，但缺少 WORKFLOW_IMAGE_NODE_ID")
        image_node = patched.get(WORKFLOW_IMAGE_NODE_ID)
        if not isinstance(image_node, dict):
            raise HTTPException(500, f"找不到图片节点：{WORKFLOW_IMAGE_NODE_ID}")
        image_inputs = image_node.setdefault("inputs", {})
        image_inputs[WORKFLOW_IMAGE_FIELD] = image_filename

    _apply_extra_patches(patched)
    return patched


async def _submit_to_comfyui(workflow: dict[str, Any]) -> str:
    timeout = httpx.Timeout(REQUEST_TIMEOUT_SECONDS, connect=20.0)
    payload = {"prompt": workflow, "client_id": uuid.uuid4().hex}
    async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as client:
        resp = await client.post(f"{COMFYUI_BASE_URL}/prompt", json=payload)

    data = None
    try:
        data = resp.json()
    except Exception:
        data = None

    if resp.status_code >= 400:
        detail = ""
        if isinstance(data, dict):
            detail = str(data.get("error") or data.get("message") or "")
        if not detail:
            detail = (resp.text or "")[:500]
        raise HTTPException(502, f"提交 ComfyUI 失败：{detail or f'HTTP {resp.status_code}'}")

    prompt_id = ""
    if isinstance(data, dict):
        prompt_id = str(data.get("prompt_id") or data.get("id") or "").strip()
    if not prompt_id:
        raise HTTPException(502, "ComfyUI 未返回 prompt_id")
    return prompt_id


async def _fetch_comfyui_history(prompt_id: str) -> dict[str, Any]:
    timeout = httpx.Timeout(REQUEST_TIMEOUT_SECONDS, connect=20.0)
    async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as client:
        resp = await client.get(f"{COMFYUI_BASE_URL}/history/{prompt_id}")

    if resp.status_code >= 400:
        raise HTTPException(502, f"查询 ComfyUI 历史失败（HTTP {resp.status_code}）")

    try:
        payload = resp.json()
    except Exception as exc:
        raise HTTPException(502, f"ComfyUI 历史响应不是 JSON：{exc}") from exc

    if isinstance(payload, dict):
        if prompt_id in payload and isinstance(payload[prompt_id], dict):
            return payload[prompt_id]
        if "status" in payload or "outputs" in payload:
            return payload
    return {}


def _extract_status(history: dict[str, Any]) -> str:
    status_obj = history.get("status") if isinstance(history, dict) else {}
    if not isinstance(status_obj, dict):
        return "polling"
    raw = str(status_obj.get("status_str") or "").lower()
    if any(x in raw for x in ["error", "fail", "exception"]):
        return "failed"
    if raw in {"success", "succeed", "done", "completed"}:
        return "done"
    if status_obj.get("completed") is True:
        return "done"
    return "polling"


def _iter_output_items(history: dict[str, Any]):
    outputs = history.get("outputs") if isinstance(history, dict) else {}
    if not isinstance(outputs, dict):
        return
    for _, node_out in outputs.items():
        if not isinstance(node_out, dict):
            continue
        for key in ("videos", "gifs", "images"):
            items = node_out.get(key)
            if not isinstance(items, list):
                continue
            for item in items:
                if isinstance(item, dict):
                    yield item


def _is_video_filename(filename: str) -> bool:
    return bool(re.search(r"\.(mp4|webm|mov|mkv)$", filename or "", re.I))


def _build_public_file_url(filename: str, subfolder: str = "") -> str:
    filename = (filename or "").strip().lstrip("/")
    subfolder = (subfolder or "").strip().strip("/")
    if not filename:
        return ""

    rel = f"{subfolder}/{filename}" if subfolder else filename
    target = (COMFYUI_OUTPUT_DIR / rel).resolve()
    if not str(target).startswith(str(COMFYUI_OUTPUT_DIR)):
        return ""
    if not target.exists() or not target.is_file():
        return ""

    rel_url = quote(Path(rel).as_posix(), safe="/")
    return f"{PUBLIC_BASE_URL}/assets/{rel_url}"


def _extract_video_url(history: dict[str, Any]) -> str:
    all_items = list(_iter_output_items(history) or [])
    if not all_items:
        return ""

    video_items = [it for it in all_items if _is_video_filename(str(it.get("filename", "")))]
    candidates = video_items if video_items else all_items

    for item in candidates:
        filename = str(item.get("filename") or "")
        subfolder = str(item.get("subfolder") or "")
        url = _build_public_file_url(filename=filename, subfolder=subfolder)
        if url:
            return url

    return ""


def _task_payload(task: CloudTask) -> dict[str, Any]:
    return {
        "task_id": task.task_id,
        "status": task.status,
        "prompt_id": task.prompt_id,
        "video_url": task.video_url,
        "error": task.error,
        "message": task.message,
        "created_at": task.created_at,
        "updated_at": task.updated_at,
        "result": {"video_url": task.video_url} if task.video_url else {},
    }


app = FastAPI(title="Cloud Video API", version="1.0.0")
app.mount("/assets", StaticFiles(directory=str(COMFYUI_OUTPUT_DIR), check_dir=False), name="assets")


@app.get("/health")
async def health() -> dict[str, Any]:
    return {
        "ok": True,
        "comfyui_base_url": COMFYUI_BASE_URL,
        "workflow_template": str(WORKFLOW_TEMPLATE_PATH),
        "workflow_exists": WORKFLOW_TEMPLATE_PATH.exists(),
        "token_enabled": bool(CLOUD_VIDEO_API_TOKEN),
    }


@app.post("/v1/videos/submit")
async def submit_video(req: SubmitVideoRequest, _: None = Depends(_require_auth)):
    prompt = req.input.prompt.strip()
    image_filename = ""
    if req.input.img_url:
        image_filename = await _save_reference_image(req.input.img_url)

    workflow = _load_workflow_template()
    patched_workflow = _patch_workflow(workflow, prompt=prompt, image_filename=image_filename or None)
    prompt_id = await _submit_to_comfyui(patched_workflow)

    task_id = uuid.uuid4().hex[:16]
    now = _now()
    task = CloudTask(
        task_id=task_id,
        prompt_id=prompt_id,
        model=req.model,
        status="polling",
        created_at=now,
        updated_at=now,
        message="任务已提交到 ComfyUI",
    )
    TASKS[task_id] = task
    return _task_payload(task)


@app.get("/v1/videos/tasks/{task_id}")
async def get_video_task(task_id: str, _: None = Depends(_require_auth)):
    task = TASKS.get(task_id)
    if not task:
        raise HTTPException(404, "任务不存在")

    if task.status in {"done", "failed"}:
        return _task_payload(task)

    history = await _fetch_comfyui_history(task.prompt_id)
    remote_status = _extract_status(history)
    video_url = _extract_video_url(history)

    task.updated_at = _now()

    if video_url:
        task.status = "done"
        task.video_url = video_url
        task.message = "视频生成完成"
        return _task_payload(task)

    if remote_status == "failed":
        task.status = "failed"
        task.error = "ComfyUI 任务失败，请检查工作流和模型加载日志"
        task.message = "生成失败"
        return _task_payload(task)

    task.status = "polling"
    task.message = "生成中"
    return _task_payload(task)


@app.get("/v1/videos/tasks")
async def list_tasks(_: None = Depends(_require_auth)):
    items = [_task_payload(task) for task in sorted(
        TASKS.values(), key=lambda t: t.created_at, reverse=True
    )]
    return {"tasks": items}
