"""
视频生成服务 v2

架构变更：
  旧版：submit + 同步轮询（单次请求等待最长 600 秒）
  新版：submit 立即返回 task_id → 前端独立轮询 /api/videos/poll/{task_id}

好处：
  - HTTP 连接不会超时断开
  - 用户可以继续操作界面
  - 多个分镜可以同时提交
"""

import asyncio
import io
import json
import re
import uuid
import logging
import mimetypes
import base64
from pathlib import Path
from datetime import datetime
from urllib.parse import urlparse
from typing import Awaitable, Callable, Optional

import httpx
from PIL import Image

from .video_model_adapter import get_video_adapter, get_video_model_profile, get_output_aspect_profile
from modules.volcengine_auth import build_volcengine_signed_request
from modules.file_manager import PROJECTS_DIR

logger = logging.getLogger(__name__)


# ── 工具函数（与原 main.py 中相同，集中到此模块）──

def _safe_filename_part(text: str, fallback: str = "video") -> str:
    part = re.sub(r"[^\w\u4e00-\u9fa5\-]+", "_", (text or "").strip())
    part = re.sub(r"_+", "_", part).strip("_")
    return part or fallback


def _extract_urls_from_obj(obj) -> list[str]:
    urls: list[str] = []
    if isinstance(obj, dict):
        for v in obj.values():
            urls.extend(_extract_urls_from_obj(v))
    elif isinstance(obj, list):
        for item in obj:
            urls.extend(_extract_urls_from_obj(item))
    elif isinstance(obj, str):
        s = obj.strip()
        if s.startswith("http://") or s.startswith("https://"):
            urls.append(s)
    return urls


def _extract_video_url(source_blob: str) -> str:
    txt = (source_blob or "").strip()
    if not txt:
        return ""
    if txt.startswith("http://") or txt.startswith("https://"):
        return txt
    try:
        data = json.loads(txt)
        urls = _extract_urls_from_obj(data)
        if urls:
            video_like = [u for u in urls if re.search(r"\.(mp4|mov|webm|mkv)(\?|$)", u, re.I)]
            return video_like[0] if video_like else urls[0]
    except Exception:
        pass
    urls = re.findall(r"https?://[^\s\"'<>]+", txt, re.I)
    if not urls:
        return ""
    video_like = [u for u in urls if re.search(r"\.(mp4|mov|webm|mkv)(\?|$)", u, re.I)]
    return video_like[0] if video_like else urls[0]


def _extract_task_id(obj) -> str:
    key_candidates = {"task_id", "taskid", "job_id", "jobid", "request_id", "id"}
    if not isinstance(obj, dict):
        return ""
    for k, v in obj.items():
        if str(k).strip().lower() in key_candidates and isinstance(v, (str, int)):
            sv = str(v).strip()
            if sv:
                return sv
    return ""


def _extract_status(obj) -> str:
    status_keys = {"status", "state", "task_status", "phase"}
    if isinstance(obj, dict):
        for k, v in obj.items():
            if str(k).strip().lower() in status_keys and isinstance(v, (str, int)):
                return str(v).strip().lower()
        for v in obj.values():
            got = _extract_status(v)
            if got:
                return got
    elif isinstance(obj, list):
        for item in obj:
            got = _extract_status(item)
            if got:
                return got
    return ""


def _is_failed(status: str) -> bool:
    return any(x in status for x in ["fail", "error", "cancel", "abort", "reject", "expired"])


def _is_done(status: str) -> bool:
    return any(x in status for x in ["success", "succeed", "done", "complete", "finished"])


def _build_status_url(endpoint: str, task_id: str, query_param: str = "task_id") -> str:
    ep = (endpoint or "").strip()
    if not ep:
        return ""
    if "{" in ep:
        return re.sub(r"\{\w+\}", task_id, ep)
    sep = "&" if "?" in ep else "?"
    return f"{ep}{sep}{query_param}={task_id}"


def _guess_ext(url: str, content_type: str = "") -> str:
    ct = (content_type or "").lower()
    for mime, ext in [("webm", ".webm"), ("quicktime", ".mov"), ("matroska", ".mkv"), ("mp4", ".mp4")]:
        if mime in ct:
            return ext
    try:
        path = urlparse(url).path or ""
    except Exception:
        path = ""
    m = re.search(r"\.(mp4|mov|webm|mkv)$", path, re.I)
    if m:
        return "." + m.group(1).lower()
    return ".mp4"


def _compress_image(content: bytes, mime: str, max_dimension: int = 1024, quality: int = 80) -> tuple[bytes, str]:
    """压缩图片，降低 data URI 体积。

    Args:
        content: 原始图片字节
        mime: 原始 MIME 类型（如 image/png）
        max_dimension: 最长边最大像素
        quality: JPEG 压缩质量（1-100）

    Returns:
        (压缩后的字节, 压缩后的 MIME 类型)
    """
    try:
        img = Image.open(io.BytesIO(content))
        # 转 RGB（RGBA 转白底）
        if img.mode in ("RGBA", "P"):
            bg = Image.new("RGB", img.size, (255, 255, 255))
            bg.paste(img, mask=img.split()[-1] if img.mode == "RGBA" else None)
            img = bg
        elif img.mode != "RGB":
            img = img.convert("RGB")

        # 等比缩放
        w, h = img.size
        if max(w, h) > max_dimension:
            scale = max_dimension / max(w, h)
            w, h = int(w * scale), int(h * scale)
            img = img.resize((w, h), Image.LANCZOS)

        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=quality, optimize=True)
        return buf.getvalue(), "image/jpeg"
    except Exception:
        # 压缩失败则返回原内容、原格式
        return content, mime


async def url_to_data_uri(url: str, compress: bool = True) -> str:
    u = (url or "").strip()
    if not u:
        raise ValueError("缺少参考图 URL")

    if u.startswith("/images/"):
        rel = u[len("/images/"):]
        local_path = (PROJECTS_DIR / rel).resolve()
        base_dir = PROJECTS_DIR.resolve()
        if not str(local_path).startswith(str(base_dir)):
            raise ValueError("参考图路径非法")
        if not local_path.exists():
            raise ValueError(f"参考图不存在：{u}")
        content = local_path.read_bytes()
        mime = mimetypes.guess_type(str(local_path))[0] or "image/png"
    elif u.startswith("http"):
        async with httpx.AsyncClient(timeout=120.0, follow_redirects=True) as client:
            r = await client.get(u)
        if r.status_code >= 400:
            raise ValueError(f"读取参考图失败（HTTP {r.status_code}）")
        content = r.content
        mime = (r.headers.get("content-type") or "").split(";")[0].strip() or "image/png"
    else:
        raise ValueError("参考图 URL 格式不支持")

    if compress:
        content, mime = _compress_image(content, mime)

    b64 = base64.b64encode(content).decode("ascii")
    return f"data:{mime};base64,{b64}"


# ════════════════════════════════════════════════════
# 构建不同视频模型的 payload
# ════════════════════════════════════════════════════





# ════════════════════════════════════════════════════
# 内存中的轮询任务注册表
# ════════════════════════════════════════════════════

class VideoTask:
    """追踪单个视频生成任务的状态。"""

    def __init__(self, task_id: str, frame_id: str, project_id: str,
                 model: str, title: str, api_task_id: str = ""):
        self.task_id      = task_id          # 内部 ID
        self.api_task_id  = api_task_id      # 视频平台返回的 task_id
        self.frame_id     = frame_id
        self.project_id   = project_id
        self.model        = model
        self.title        = title
        self.status       = "polling"        # polling | done | failed | timeout
        self.source_url   = ""
        self.local_url    = ""
        self.filename     = ""
        self.size_bytes   = 0
        self.download_error = ""
        self.error        = ""
        self.created_at   = datetime.now().isoformat(timespec="seconds")
        self.updated_at   = self.created_at
        self.status_endpoint = ""
        self.status_method = "GET"
        self.poll_interval_seconds = 5
        self.poll_timeout_seconds = 600
        self.auto_download = True

    def to_record(self) -> dict:
        return {
            "id":              f"vid_{self.task_id}",
            "project_id":      self.project_id,
            "created_at":      self.created_at,
            "updated_at":      self.updated_at,
            "frame_id":        self.frame_id,
            "model":           self.model,
            "title":           self.title,
            "task_id":         self.api_task_id,
            "source_url":      self.source_url,
            "downloaded":      bool(self.local_url),
            "local_url":       self.local_url,
            "filename":        self.filename,
            "size_bytes":      self.size_bytes,
            "download_error":  self.download_error,
            "error":           self.error,
            "status":          self.status,
            "poll_config": {
                "status_endpoint": self.status_endpoint,
                "status_method": self.status_method,
                "poll_interval_seconds": self.poll_interval_seconds,
                "poll_timeout_seconds": self.poll_timeout_seconds,
                "auto_download": self.auto_download,
            },
        }


_video_tasks: dict[str, VideoTask] = {}


def get_video_task(task_id: str) -> Optional[VideoTask]:
    return _video_tasks.get(task_id)


def _build_auth_headers(api_key: str, extra_headers: Optional[dict] = None) -> dict:
    headers = {
        "Authorization": f"Bearer {api_key}",
        "X-API-Key": api_key,
        "api-key": api_key,
        "Accept": "application/json",
        "Content-Type": "application/json",
    }
    if extra_headers:
        for key, value in extra_headers.items():
            if value is not None:
                headers[str(key)] = str(value)
    return headers


async def resume_video_polling_from_record(
    record: dict,
    video_api_key: str,
    on_record_save: Optional[Callable[[dict], Awaitable[None]]] = None,
) -> dict:
    task_id = str((record or {}).get("id") or "").strip()
    if task_id.startswith("vid_"):
        task_id = task_id[4:]
    if not task_id:
        return {"ok": False, "error": "无效任务ID"}

    existing = get_video_task(task_id)
    if existing:
        return {"ok": True, "task_id": task_id, "status": existing.status, "resumed": False}

    poll_config = (record or {}).get("poll_config") or {}
    status_endpoint = str(poll_config.get("status_endpoint") or "").strip()
    status_method = str(poll_config.get("status_method") or "GET").strip().upper() or "GET"
    poll_interval = int(poll_config.get("poll_interval_seconds") or 5)
    poll_timeout = int(poll_config.get("poll_timeout_seconds") or 600)
    auto_download = bool(poll_config.get("auto_download", True))
    api_task_id = str((record or {}).get("task_id") or "").strip()
    project_id = str((record or {}).get("project_id") or "").strip()

    if not project_id:
        return {"ok": False, "error": "缺少 project_id"}
    if not api_task_id:
        return {"ok": False, "error": "缺少平台 task_id"}
    if not status_endpoint:
        return {"ok": False, "error": "缺少状态查询接口"}
    api_key = str(video_api_key or "").strip()
    if not api_key:
        return {"ok": False, "error": "缺少视频 API Key"}

    vtask = VideoTask(
        task_id=task_id,
        frame_id=str((record or {}).get("frame_id") or ""),
        project_id=project_id,
        model=str((record or {}).get("model") or ""),
        title=str((record or {}).get("title") or ""),
        api_task_id=api_task_id,
    )
    vtask.created_at = str((record or {}).get("created_at") or vtask.created_at)
    vtask.updated_at = datetime.now().isoformat(timespec="seconds")
    vtask.status = "polling"
    vtask.source_url = str((record or {}).get("source_url") or "")
    vtask.local_url = str((record or {}).get("local_url") or "")
    vtask.filename = str((record or {}).get("filename") or "")
    vtask.size_bytes = int((record or {}).get("size_bytes") or 0)
    vtask.download_error = str((record or {}).get("download_error") or "")
    vtask.error = str((record or {}).get("error") or "")
    vtask.status_endpoint = status_endpoint
    vtask.status_method = status_method
    vtask.poll_interval_seconds = max(2, min(poll_interval, 30))
    vtask.poll_timeout_seconds = max(30, min(poll_timeout, 7200))
    vtask.auto_download = auto_download
    _video_tasks[task_id] = vtask

    async def _on_done(vt: VideoTask):
        if on_record_save:
            await on_record_save(vt.to_record())

    volc_conf = (record or {}).get("_volcengine") or {}
    volc_secret = str(volc_conf.get("secret_key") or "").strip()
    volc_req_key = str(volc_conf.get("req_key") or "").strip()
    if volc_secret and volc_req_key:
        asyncio.create_task(
            _poll_volcengine_resumed(
                vtask=vtask,
                status_url=vtask.status_endpoint,
                api_key=api_key,
                secret_key=volc_secret,
                req_key=volc_req_key,
                on_done=_on_done,
            )
        )
        logger.info(f"[volcengine] 已恢复签名轮询: task_id={vtask.api_task_id}")
    else:
        headers = _build_auth_headers(api_key)
        asyncio.create_task(
            _poll_and_download(
                vtask=vtask,
                status_endpoint=vtask.status_endpoint,
                headers=headers,
                status_method=vtask.status_method,
                poll_interval=vtask.poll_interval_seconds,
                poll_timeout=vtask.poll_timeout_seconds,
                auto_download=vtask.auto_download,
                on_done=_on_done,
            )
        )

    if on_record_save:
        await on_record_save(vtask.to_record())
    return {"ok": True, "task_id": task_id, "status": "polling", "resumed": True, "record": vtask.to_record()}


# ════════════════════════════════════════════════════
# 后台轮询 worker（每个提交任务独立协程）
# ════════════════════════════════════════════════════

async def _poll_and_download(
    vtask: VideoTask,
    status_endpoint: str,
    headers: dict,
    status_method: str,
    poll_interval: int,
    poll_timeout: int,
    auto_download: bool,
    on_done,            # async callback(vtask)
    query_param: str = "task_id",
):
    loop = asyncio.get_running_loop()
    deadline = loop.time() + poll_timeout
    timeout = httpx.Timeout(60.0, connect=15.0)

    async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as client:
        while loop.time() < deadline:
            await asyncio.sleep(poll_interval)
            status_url = _build_status_url(status_endpoint, vtask.api_task_id, query_param=query_param)
            try:
                if status_method == "POST":
                    resp = await client.post(status_url, headers=headers,
                                             json={"task_id": vtask.api_task_id})
                else:
                    resp = await client.get(status_url, headers=headers)

                if resp.status_code >= 400:
                    logger.warning(f"视频状态查询失败 HTTP {resp.status_code}")
                    continue

                try:
                    q_json = resp.json()
                except Exception:
                    q_json = None

                blob = json.dumps(q_json, ensure_ascii=False) if q_json else resp.text
                video_url = _extract_video_url(blob)

                if video_url:
                    vtask.source_url = video_url
                    break

                status_val = _extract_status(q_json) if q_json else ""
                if _is_failed(status_val):
                    vtask.status = "failed"
                    vtask.error = f"平台返回失败状态：{status_val}"
                    vtask.updated_at = datetime.now().isoformat(timespec="seconds")
                    await on_done(vtask)
                    return

            except Exception as e:
                logger.warning(f"轮询异常: {e}")

    if not vtask.source_url:
        vtask.status = "timeout"
        vtask.updated_at = datetime.now().isoformat(timespec="seconds")
        await on_done(vtask)
        return

    # 下载
    if auto_download and vtask.source_url:
        await _download_video(vtask)

    vtask.status = "done"
    vtask.updated_at = datetime.now().isoformat(timespec="seconds")
    await on_done(vtask)


async def _poll_volcengine_resumed(
    vtask, status_url, api_key, secret_key, req_key, on_done,
):
    """恢复 VolcEngine 任务的签名轮询（用于 resume_video_polling_from_record）"""
    import json as _json
    _poll_to = httpx.Timeout(60.0, connect=15.0)
    try:
        deadline = asyncio.get_running_loop().time() + vtask.poll_timeout_seconds
        consecutive_errors = 0
        while asyncio.get_running_loop().time() < deadline:
            await asyncio.sleep(vtask.poll_interval_seconds)
            poll_body = _json.dumps({"req_key": req_key, "task_id": vtask.api_task_id},
                                    ensure_ascii=False, separators=(",", ":"))
            poll_headers = build_volcengine_signed_request(
                method="POST", url=status_url, headers={},
                body_string=poll_body,
                access_key_id=api_key, secret_access_key=secret_key,
            )
            try:
                async with httpx.AsyncClient(timeout=_poll_to, follow_redirects=True) as c:
                    r = await c.post(status_url, headers=poll_headers,
                                     content=poll_body.encode("utf-8"))
                result = r.json()
                logger.info(f"[volcengine] 恢复轮询响应: {str(result)[:500]}")
            except Exception:
                continue

            if result.get("code") != 10000:
                code_val = result.get("code")
                msg = result.get("message", "")
                if code_val in (50500, 500, 429):
                    consecutive_errors += 1
                    if consecutive_errors >= 3:
                        logger.warning(f"[volcengine] 连续{consecutive_errors}次poll错误，判定为失败")
                        vtask.status = "failed"
                        vtask.error = f"连续{consecutive_errors}次查询失败 (code={code_val}): {msg}"
                        break
                    logger.warning(f"[volcengine] poll临时错误 (code={code_val}): {msg}，重试中...({consecutive_errors}/3)")
                    continue
                vtask.status = "failed"
                vtask.error = f"查询失败 (code={result.get('code')}): {msg}"
                break

            # 成功响应，重置错误计数
            consecutive_errors = 0

            data = result.get("data") or {}
            s = (data.get("status") or "").lower()
            video_url = data.get("video_url", "") or ""

            if video_url:
                vtask.source_url = video_url
                break
            if s in ("expired", "not_found"):
                vtask.status = "failed"
                vtask.error = f"任务状态: {s}"
                break

        if not vtask.source_url and vtask.status != "failed":
            vtask.status = "timeout"
    except Exception as e:
        vtask.status = "failed"
        vtask.error = str(e)
    finally:
        vtask.updated_at = datetime.now().isoformat(timespec="seconds")
        if vtask.source_url and vtask.auto_download:
            await _download_video(vtask)
        if vtask.status != "polling":
            await on_done(vtask)
            vtask.updated_at = datetime.now().isoformat(timespec="seconds")


async def _download_video(vtask: VideoTask):
    try:
        async with httpx.AsyncClient(timeout=300.0, follow_redirects=True) as client:
            resp = await client.get(vtask.source_url)
        if resp.status_code >= 400:
            vtask.download_error = f"HTTP {resp.status_code}"
            return

        # 校验：文件过小视为无效下载（典型 MP4 header 约几百字节，正常视频至少几十 KB）
        MIN_VIDEO_SIZE = 10 * 1024  # 10KB
        if len(resp.content) < MIN_VIDEO_SIZE:
            vtask.download_error = (
                f"视频文件过小（{len(resp.content)} 字节），视为下载失败"
            )
            logger.warning(vtask.download_error)
            return

        ext = _guess_ext(vtask.source_url, resp.headers.get("content-type", ""))
        prefix = _safe_filename_part(vtask.title or vtask.frame_id or vtask.model, "video")
        filename = f"{datetime.now().strftime('%Y%m%d_%H%M%S')}_{prefix}{ext}"
        videos_dir = PROJECTS_DIR / vtask.project_id / "videos"
        videos_dir.mkdir(parents=True, exist_ok=True)
        save_path = videos_dir / filename
        save_path.write_bytes(resp.content)
        vtask.filename = filename
        vtask.local_url = f"/images/{vtask.project_id}/videos/{filename}"
        vtask.size_bytes = len(resp.content)
    except Exception as e:
        vtask.download_error = str(e)
        logger.warning(f"视频下载失败: {e}")


# ════════════════════════════════════════════════════
# 流式提交（中转 generic 模型专用）
# ════════════════════════════════════════════════════

async def _submit_stream_and_extract_url(
    endpoint: str,
    headers: dict,
    payload: dict,
    timeout: float = 1200.0,
) -> str:
    """向流式 SSE 接口提交请求，从流中解析并返回视频 URL。"""
    import logging
    logger = logging.getLogger(__name__)
    full_content = ""
    line_count = 0
    async with httpx.AsyncClient(timeout=httpx.Timeout(timeout, connect=30.0)) as client:
        async with client.stream("POST", endpoint, headers=headers, json=payload) as resp:
            if resp.status_code >= 400:
                body = await resp.aread()
                raise ValueError(f"视频提交失败 HTTP {resp.status_code}: {body[:400].decode('utf-8', errors='ignore')}")
            async for line in resp.aiter_lines():
                line = line.strip()
                line_count += 1
                if not line or line == "data: [DONE]":
                    continue
                # 记录前 3 条非空行以及后续每 100 行，方便调试
                if line_count <= 3 or line_count % 100 == 0:
                    logger.info(f"[stream] line#{line_count} 前80字: {line[:80]}")
                # 安全阀：连续 300 行 data 都没找到 URL 就不再死等
                if line_count > 300:
                    logger.warning(f"[stream] 已读取 {line_count} 行仍未找到视频 URL，终止流等待")
                    break

                if line.startswith("data: "):
                    json_str = line[6:]
                    try:
                        data = json.loads(json_str)
                        # 检查上游错误
                        err_obj = data.get("error") if isinstance(data, dict) else None
                        if isinstance(err_obj, dict) and err_obj.get("message"):
                            raise ValueError(f"上游错误: {err_obj['message']}")
                        choices = data.get("choices") or []
                        if not choices:
                            continue
                        content = (choices[0].get("delta") or {}).get("content") or ""
                        if content:
                            full_content += content
                            url = _extract_video_url(content) or _extract_video_url(full_content)
                            if url:
                                return url
                    except (json.JSONDecodeError, KeyError):
                        continue
    # 流结束后再尝试一次全文提取
    logger.info(f"[stream] 流结束，收到 {line_count} 行，全文前200字: {full_content[:200]}")
    url = _extract_video_url(full_content)
    if not url:
        raise ValueError("流式响应结束但未找到视频 URL")
    return url


# ════════════════════════════════════════════════════
# 公开：提交视频生成任务
# ════════════════════════════════════════════════════

async def submit_video_generation(
    project_id: str,
    frame_id: str,
    prompt: str,
    video_model: str,
    video_api_key: str,
    video_endpoint: str,
    video_status_endpoint: str,
    payload_model_id: str,
    output_aspect: str,
    output_resolution: str,
    ref_images: list[dict],          # [{kind, url, resolvedUrl, filename, label}]
    status_method: str = "GET",
    auto_download: bool = True,
    poll_interval: int = 5,
    poll_timeout: int = 600,
    extra_headers: dict = None,
    title: str = "",
    on_record_save=None,             # async callback(record: dict)
    video_secret_key: str = "",      # VolcEngine Secret Access Key
    public_base_url: str = "",       # 公网访问地址（如 ngrok URL），用于替换 localhost 图片 URL
) -> dict:
    """
    提交视频生成任务。
    立即返回 {"ok": True, "task_id": ..., "status": "polling"} 或错误信息。
    后台协程负责轮询 + 下载 + 写入 video_results。
    """
    api_key = (video_api_key or "").strip()
    endpoint = (video_endpoint or "").strip()

    aspect_label = str(output_resolution or "").strip().upper()
    if aspect_label not in {"720P", "1080P"}:
        aspect_label = get_output_aspect_profile(output_aspect)["resolution_label"]

    # 使用 VideoAdapter 抽象层构建 payload
    adapter = get_video_adapter(video_model)
    try:
        payload = await adapter.build_payload(
            prompt=prompt,
            ref_images=ref_images,
            payload_model_id=payload_model_id,
            aspect_label=aspect_label,
            output_aspect=output_aspect,
            image_processor=url_to_data_uri,
            public_base_url=public_base_url,
        )
    except Exception as e:
        return {"ok": False, "error": f"构建请求参数失败：{str(e)}"}

    headers = _build_auth_headers(api_key, extra_headers=extra_headers)

    # 流式模型走 SSE 路径
    profile = get_video_model_profile(video_model)
    if profile.get("stream"):
        internal_id = uuid.uuid4().hex[:12]
        vtask = VideoTask(
            task_id=internal_id,
            frame_id=frame_id,
            project_id=project_id,
            model=video_model,
            title=title,
            api_task_id="",
        )
        _video_tasks[internal_id] = vtask
        vtask.auto_download = bool(auto_download)

        async def _run_stream():
            try:
                vtask.status = "polling"
                # 记录 payload 摘要方便调试
                msgs = payload.get('messages', [])
                texts = []
                if msgs and isinstance(msgs[0].get('content'), list):
                    for c in msgs[0]['content']:
                        if c.get('type') == 'text':
                            texts.append(c.get('text',''))
                prompt_sample = texts[0] if texts else '(无text)'
                logger.info(f"[stream] 开始流式请求: endpoint={endpoint[:100]}, model={payload.get('model','?')}")
                logger.info(f"[stream] text内容({len(prompt_sample)}字)={prompt_sample[:500]}")
                logger.info(f"[stream] content总条目={len(msgs[0].get('content',[])) if msgs else 0}")
                url = await _submit_stream_and_extract_url(
                    endpoint=endpoint,
                    headers=headers,
                    payload=payload,
                    timeout=float(max(30, min(int(poll_timeout), 3600))),
                )
                vtask.source_url = url
                if auto_download:
                    await _download_video(vtask)
                vtask.status = "done"
            except Exception as e:
                vtask.status = "failed"
                vtask.error = str(e)
                logger.error(f"[generic stream] 失败: {e}")
            finally:
                vtask.updated_at = datetime.now().isoformat(timespec="seconds")
                if on_record_save:
                    await on_record_save(vtask.to_record())

        asyncio.create_task(_run_stream())
        init_record = vtask.to_record()
        if on_record_save:
            await on_record_save(init_record)
        return {
            "ok": True,
            "task_id": internal_id,
            "api_task_id": "",
            "status": "polling",
            "record": init_record,
            "message": "视频生成中（流式），请稍候...",
        }

    # ── VolcEngine（小云雀）专用提交 + 轮询 ──
    if video_model == "volcengine":
        if not endpoint.strip():
            endpoint = "https://visual.volcengineapi.com"
        endpoint = endpoint.rstrip("/")
        submit_url = f"{endpoint}?Action=CVSync2AsyncSubmitTask&Version=2022-08-31"
        status_url = f"{endpoint}?Action=CVSync2AsyncGetResult&Version=2022-08-31"

        import json as _json
        body_string = _json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        logger.info(f"[volcengine] payload={body_string[:2000]}")
        logger.info(f"[volcengine] AK前缀={api_key[:6] if api_key else '空'} SK长度={len(video_secret_key) if video_secret_key else 0} SK前4={video_secret_key[:4] if video_secret_key else '空'}")
        signed_headers = build_volcengine_signed_request(
            method="POST", url=submit_url, headers={}, body_string=body_string,
            access_key_id=api_key, secret_access_key=video_secret_key,
        )

        submit_timeout = httpx.Timeout(180.0, connect=30.0)
        submit_max_retries = 3
        for submit_attempt in range(submit_max_retries):
            try:
                async with httpx.AsyncClient(timeout=submit_timeout, follow_redirects=True) as client:
                    async def _log_req(r):
                        logger.info(f"[volcengine] 实际请求 url={r.url} headers={dict(r.headers)}")
                    client.event_hooks = {"request": [_log_req]}
                    resp = await client.post(submit_url, headers=signed_headers, content=body_string.encode("utf-8"))
                logger.info(f"[volcengine] 提交响应 status={resp.status_code} body_preview={resp.text[:500] if resp.text else '(空)'}")
                if resp.status_code >= 400:
                    # 504/502/503 等网关超时可重试
                    retryable = resp.status_code in (504, 502, 503, 429)
                    if retryable and submit_attempt < submit_max_retries - 1:
                        logger.warning(f"[volcengine] 提交 HTTP {resp.status_code}，{submit_attempt+1}/{submit_max_retries} 次重试...")
                        await asyncio.sleep(3)
                        continue
                    body_hint = resp.text[:300] if resp.text else '(空)'
                    return {"ok": False, "error": f"小云雀 API 返回 HTTP {resp.status_code}：{body_hint}"}
                resp_json = resp.json() if resp.text else {}
                break  # 成功，退出重试循环
            except Exception as e:
                if submit_attempt < submit_max_retries - 1:
                    logger.warning(f"[volcengine] 提交异常（{submit_attempt+1}/{submit_max_retries}）: {e}")
                    await asyncio.sleep(3)
                    continue
                return {"ok": False, "error": f"小云雀网络错误：{e}"}

        biz_code = resp_json.get("code")
        if biz_code != 10000:
            msg = resp_json.get('message', '') or resp_json.get('error', {}).get('message', '')
            return {"ok": False, "error": f"小云雀提交失败 (code={biz_code}): {msg}"}

        api_task_id = (resp_json.get("data") or {}).get("task_id", "")
        if not api_task_id:
            return {"ok": False, "error": "提交成功但未返回 task_id"}

        req_key = payload.get("req_key", "pippit_iv2v_v20_cvtob_with_vinput")

        internal_id = uuid.uuid4().hex[:12]
        vtask = VideoTask(
            task_id=internal_id, frame_id=frame_id, project_id=project_id,
            model=video_model, title=title, api_task_id=api_task_id,
        )
        _video_tasks[internal_id] = vtask
        vtask.status_endpoint = status_url
        vtask.status_method = "POST"
        vtask.poll_interval_seconds = max(2, min(int(poll_interval), 30))
        vtask.poll_timeout_seconds = max(30, min(int(poll_timeout), 7200))
        vtask.auto_download = bool(auto_download)

        async def _on_done(vt: VideoTask):
            if on_record_save:
                await on_record_save(vt.to_record())

        async def _poll_volcengine():
            try:
                deadline = asyncio.get_running_loop().time() + vtask.poll_timeout_seconds
                poll_to = httpx.Timeout(60.0, connect=15.0)
                consecutive_errors = 0
                while asyncio.get_running_loop().time() < deadline:
                    await asyncio.sleep(vtask.poll_interval_seconds)
                    poll_body = _json.dumps({"req_key": req_key, "task_id": api_task_id}, ensure_ascii=False, separators=(",", ":"))
                    poll_headers = build_volcengine_signed_request(
                        method="POST", url=status_url, headers={},
                        body_string=poll_body,
                        access_key_id=api_key, secret_access_key=video_secret_key,
                    )
                    try:
                        async with httpx.AsyncClient(timeout=poll_to, follow_redirects=True) as c:
                            r = await c.post(status_url, headers=poll_headers,
                                             content=poll_body.encode("utf-8"))
                        result = r.json()
                        logger.info(f"[volcengine] poll响应: {str(result)[:500]}")
                    except Exception:
                        continue

                    if result.get("code") != 10000:
                        code_val = result.get("code")
                        msg = result.get("message", "")
                        if code_val in (50500, 500, 429):
                            consecutive_errors += 1
                            if consecutive_errors >= 3:
                                logger.warning(f"[volcengine] 连续{consecutive_errors}次poll错误，判定为失败")
                                vtask.status = "failed"
                                vtask.error = f"连续{consecutive_errors}次查询失败 (code={code_val}): {msg}"
                                break
                            logger.warning(f"[volcengine] poll临时错误 (code={code_val}): {msg}，重试中...({consecutive_errors}/3)")
                            continue
                        vtask.status = "failed"
                        vtask.error = f"查询失败 (code={code_val}): {msg}"
                        break

                    # 成功响应，重置错误计数
                    consecutive_errors = 0

                    data = result.get("data") or {}
                    s = (data.get("status") or "").lower()
                    video_url = data.get("video_url", "") or ""

                    if video_url:
                        vtask.source_url = video_url
                        break
                    if s in ("expired", "not_found"):
                        vtask.status = "failed"
                        vtask.error = f"任务状态: {s}"
                        break

                if not vtask.source_url and vtask.status != "failed":
                    vtask.status = "timeout"
            except Exception as e:
                vtask.status = "failed"
                vtask.error = str(e)
            finally:
                vtask.updated_at = datetime.now().isoformat(timespec="seconds")
                if vtask.source_url and auto_download:
                    await _download_video(vtask)
                if vtask.status != "polling":
                    await _on_done(vtask)
                    vtask.updated_at = datetime.now().isoformat(timespec="seconds")

        asyncio.create_task(_poll_volcengine())
        init_record = vtask.to_record()
        init_record["_volcengine"] = {
            "secret_key": video_secret_key,
            "req_key": req_key,
        }
        if on_record_save:
            await on_record_save(init_record)
        return {
            "ok": True,
            "task_id": internal_id,
            "api_task_id": api_task_id,
            "status": "polling",
            "record": init_record,
            "message": "小云雀视频任务已提交，正在轮询中...",
        }

    # 普通提交
    submit_timeout = httpx.Timeout(180.0, connect=30.0)
    try:
        async with httpx.AsyncClient(timeout=submit_timeout, follow_redirects=True) as client:
            resp = await client.post(endpoint, headers=headers, json=payload)

        try:
            resp_json = resp.json()
        except Exception:
            resp_json = None

        if resp.status_code >= 400:
            detail = ""
            if isinstance(resp_json, dict):
                detail = str(
                    resp_json.get("detail")
                    or resp_json.get("message")
                    or resp_json.get("msg")
                    or ""
                )
            if not detail:
                detail = (resp.text or "")[:400] or f"HTTP {resp.status_code}"
            return {"ok": False, "error": f"视频提交失败：{detail}"}

    except Exception as e:
        return {"ok": False, "error": f"网络错误：{e}"}

    blob = json.dumps(resp_json, ensure_ascii=False) if resp_json else resp.text
    direct_url = _extract_video_url(blob)
    api_task_id = _extract_task_id(resp_json) if resp_json else ""

    # 创建内部任务
    internal_id = uuid.uuid4().hex[:12]
    vtask = VideoTask(
        task_id=internal_id,
        frame_id=frame_id,
        project_id=project_id,
        model=video_model,
        title=title,
        api_task_id=api_task_id,
    )
    _video_tasks[internal_id] = vtask
    vtask.status_endpoint = str(video_status_endpoint or "").strip()
    vtask.status_method = str(status_method or "GET").strip().upper() or "GET"
    vtask.poll_interval_seconds = max(2, min(int(poll_interval), 30))
    vtask.poll_timeout_seconds = max(30, min(int(poll_timeout), 3600))
    vtask.auto_download = bool(auto_download)

    async def _on_done(vt: VideoTask):
        """任务完成后持久化到 video_results.json。"""
        if on_record_save:
            await on_record_save(vt.to_record())

    # 情况一：提交接口直接返回视频 URL
    if direct_url:
        vtask.source_url = direct_url
        if auto_download:
            await _download_video(vtask)
        vtask.status = "done"
        vtask.updated_at = datetime.now().isoformat(timespec="seconds")
        await _on_done(vtask)
        return {
            "ok": True,
            "task_id": internal_id,
            "api_task_id": api_task_id,
            "status": "done",
            "record": vtask.to_record(),
        }

    # 情况二：有状态查询接口 → 后台轮询
    if video_status_endpoint and api_task_id:
        query_param = "id" if video_model == "generic" else "task_id"
        asyncio.create_task(
            _poll_and_download(
                vtask=vtask,
                status_endpoint=video_status_endpoint,
                headers=headers,
                status_method=vtask.status_method,
                poll_interval=vtask.poll_interval_seconds,
                poll_timeout=vtask.poll_timeout_seconds,
                auto_download=vtask.auto_download,
                on_done=_on_done,
                query_param=query_param,
            )
        )
        # 立即写入一条 polling 记录，前端可以看到任务
        init_record = vtask.to_record()
        if on_record_save:
            await on_record_save(init_record)
        return {
            "ok": True,
            "task_id": internal_id,
            "api_task_id": api_task_id,
            "status": "polling",
            "record": init_record,
            "message": "视频任务已提交，正在后台轮询，请稍候...",
        }

    # 情况三：无状态接口也没有直接返回 URL → pending，提示用户
    vtask.status = "pending"
    init_record = vtask.to_record()
    if on_record_save:
        await on_record_save(init_record)
    return {
        "ok": True,
        "task_id": internal_id,
        "api_task_id": api_task_id,
        "status": "pending",
        "record": init_record,
        "message": "任务已提交，接口未直接返回视频URL。请配置状态查询接口，或前往平台手动下载。",
    }
