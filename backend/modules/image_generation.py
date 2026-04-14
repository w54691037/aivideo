from __future__ import annotations

import base64
import json
import os
from pathlib import Path
from typing import Optional

import httpx
from fastapi import HTTPException

from modules.file_manager import PROJECTS_DIR, get_settings

DEFAULT_IMAGE_PROVIDER = "dreamina"
DEFAULT_DREAMINA_ENDPOINT = "https://visual.volcengineapi.com?Action=CVProcess&Version=2022-08-31"


def resolve_image_provider(project_id: str = "", settings: Optional[dict] = None) -> tuple[str, str]:
    current_settings = settings if isinstance(settings, dict) else (get_settings(project_id) if project_id else {})
    model_config = current_settings.get("model_config", {}) if isinstance(current_settings, dict) else {}
    image_provider_cfg = current_settings.get("image_provider", {}) if isinstance(current_settings, dict) else {}
    provider = str(
        model_config.get("img_provider")
        or os.getenv("MANGA_IMAGE_PROVIDER")
        or DEFAULT_IMAGE_PROVIDER
    ).strip().lower()
    endpoint = str(
        (image_provider_cfg.get("endpoint") if isinstance(image_provider_cfg, dict) else "")
        or os.getenv("MANGA_IMAGE_API_ENDPOINT")
        or DEFAULT_DREAMINA_ENDPOINT
    ).strip()
    return provider or DEFAULT_IMAGE_PROVIDER, endpoint or DEFAULT_DREAMINA_ENDPOINT


async def _url_to_base64(url: str) -> str:
    """将本地或远程图片URL转为base64字符串。"""
    u = (url or "").strip()
    if not u:
        return ""
    if u.startswith("data:"):
        if ";base64," in u:
            return u.split(";base64,", 1)[1]
        return ""
    if u.startswith("/images/"):
        rel = u[len("/images/"):]
        local_path = (PROJECTS_DIR / rel).resolve()
        if local_path.exists():
            content = local_path.read_bytes()
            return base64.b64encode(content).decode("ascii")
        return ""
    if u.startswith("http://") or u.startswith("https://"):
        try:
            async with httpx.AsyncClient(timeout=30.0) as client:
                r = await client.get(u)
            if r.status_code < 400:
                return base64.b64encode(r.content).decode("ascii")
        except Exception:
            pass
    return ""


async def generate_image_bytes(
    prompt: str,
    img_api_key: str,
    width: int = 768,
    height: int = 1024,
    ref_images: Optional[list] = None,
    workflow_type: str = "text_driven",
    strength: float = 0.75,
    provider: str = DEFAULT_IMAGE_PROVIDER,
    endpoint: str = "",
) -> bytes:
    """
    统一图片生成入口。
    当前支持 provider=dreamina，后续扩展新 provider 时在此处新增分支。
    """
    provider_name = str(provider or DEFAULT_IMAGE_PROVIDER).strip().lower()
    if provider_name != "dreamina":
        raise HTTPException(400, f"暂不支持的图片提供商：{provider_name}")

    api_endpoint = str(endpoint or "").strip() or DEFAULT_DREAMINA_ENDPOINT
    headers = {"Content-Type": "application/json", "Authorization": f"Bearer {img_api_key}"}

    # 换装模式 / img2img：使用图生图接口
    if workflow_type in {"img2img", "outfit_swap"} and ref_images:
        primary_ref = ref_images[0] if ref_images else None
        primary_b64 = ""
        if primary_ref:
            ref_url = primary_ref.get("url", "") if isinstance(primary_ref, dict) else ""
            primary_b64 = await _url_to_base64(ref_url)

        if primary_b64:
            payload = {
                "req_key": "img2img_v1_L",
                "prompt": prompt,
                "binary_data_base64": [primary_b64],
                "width": width,
                "height": height,
                "strength": max(0.1, min(1.0, float(strength or 0.75))),
                "use_sr": True,
                "return_url": False,
                "logo_info": {"add_logo": False},
            }
            if workflow_type == "outfit_swap" and len(ref_images) >= 2:
                secondary_refs = []
                for ri in ref_images[1:4]:
                    ri_url = ri.get("url", "") if isinstance(ri, dict) else ""
                    ri_b64 = await _url_to_base64(ri_url)
                    if ri_b64:
                        secondary_refs.append(ri_b64)
                if secondary_refs:
                    payload["binary_data_base64"].extend(secondary_refs)
                    payload["req_key"] = "multi_img_edit_v1"

            async with httpx.AsyncClient(timeout=120.0) as client:
                resp = await client.post(api_endpoint, headers=headers, json=payload)
            resp_data = resp.json()
            if resp_data.get("code") == 10000:
                data_section = resp_data.get("data", {})
                b64_list = data_section.get("binary_data_base64", [])
                img_urls = data_section.get("image_urls", [])
                if b64_list:
                    return base64.b64decode(b64_list[0])
                if img_urls:
                    async with httpx.AsyncClient(timeout=60.0) as client:
                        r = await client.get(img_urls[0])
                    return r.content

    # 文生图模式（默认）
    payload = {
        "req_key": "high_aes_general_v21_L",
        "prompt": prompt,
        "model_version": "general_v2.1_L",
        "width": width,
        "height": height,
        "use_sr": True,
        "return_url": False,
        "logo_info": {"add_logo": False},
    }
    async with httpx.AsyncClient(timeout=120.0) as client:
        resp = await client.post(api_endpoint, headers=headers, json=payload)
    resp_data = resp.json()
    if resp_data.get("code") != 10000:
        msg = resp_data.get("message") or resp_data.get("msg") or json.dumps(resp_data)
        raise HTTPException(502, f"即梦API错误：{msg}")
    data_section = resp_data.get("data", {})
    b64_list = data_section.get("binary_data_base64", [])
    img_urls = data_section.get("image_urls", [])
    if b64_list:
        return base64.b64decode(b64_list[0])
    if img_urls:
        async with httpx.AsyncClient(timeout=60.0) as client:
            r = await client.get(img_urls[0])
        return r.content
    raise HTTPException(502, "即梦API未返回图片数据")
