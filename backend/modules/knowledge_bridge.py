from __future__ import annotations

import json
from typing import Any

import httpx

from modules.file_manager import get_settings

DEFAULT_KNOWLEDGE_BRIDGE = {
    "enabled": False,
    "base_url": "http://127.0.0.1:8765",
    "timeout_ms": 12000,
    "top_k_image": 4,
    "top_k_video": 6,
    "project_scope_mode": "shared",
}


def _normalize_bridge_config(raw: dict | None) -> dict:
    src = raw if isinstance(raw, dict) else {}
    enabled = bool(src.get("enabled", DEFAULT_KNOWLEDGE_BRIDGE["enabled"]))
    base_url = str(src.get("base_url") or DEFAULT_KNOWLEDGE_BRIDGE["base_url"]).strip().rstrip("/")
    try:
        timeout_ms = int(src.get("timeout_ms", DEFAULT_KNOWLEDGE_BRIDGE["timeout_ms"]))
    except Exception:
        timeout_ms = DEFAULT_KNOWLEDGE_BRIDGE["timeout_ms"]
    timeout_ms = min(max(timeout_ms, 1000), 60000)

    def _clamp_top_k(value: Any, fallback: int) -> int:
        try:
            parsed = int(value)
        except Exception:
            parsed = fallback
        return min(max(parsed, 1), 10)

    scope_mode = str(src.get("project_scope_mode") or DEFAULT_KNOWLEDGE_BRIDGE["project_scope_mode"]).strip().lower()
    if scope_mode not in {"shared", "project"}:
        scope_mode = DEFAULT_KNOWLEDGE_BRIDGE["project_scope_mode"]

    return {
        "enabled": enabled,
        "base_url": base_url,
        "timeout_ms": timeout_ms,
        "top_k_image": _clamp_top_k(src.get("top_k_image"), DEFAULT_KNOWLEDGE_BRIDGE["top_k_image"]),
        "top_k_video": _clamp_top_k(src.get("top_k_video"), DEFAULT_KNOWLEDGE_BRIDGE["top_k_video"]),
        "project_scope_mode": scope_mode,
    }


def get_bridge_config(project_id: str) -> dict:
    settings = get_settings(project_id) or {}
    global_settings = settings.get("global_settings") if isinstance(settings.get("global_settings"), dict) else {}
    bridge = global_settings.get("knowledge_bridge") if isinstance(global_settings.get("knowledge_bridge"), dict) else {}
    return _normalize_bridge_config(bridge)


def _project_scope(project_id: str, cfg: dict) -> str:
    return project_id if cfg.get("project_scope_mode") == "project" else ""


async def _request(project_id: str, method: str, path: str, **kwargs) -> dict:
    cfg = get_bridge_config(project_id)
    if not cfg.get("enabled"):
        return {"ok": False, "disabled": True}
    timeout = httpx.Timeout(cfg["timeout_ms"] / 1000.0)
    url = f"{cfg['base_url']}{path}"
    async with httpx.AsyncClient(timeout=timeout) as client:
        response = await client.request(method.upper(), url, **kwargs)
        response.raise_for_status()
        return response.json()


async def healthcheck(project_id: str) -> dict:
    return await _request(project_id, "GET", "/api/health")


async def search_prompt_knowledge(
    project_id: str,
    *,
    query: str,
    workflow: str = "",
    knowledge_type: str = "",
    top_k: int | None = None,
    tags: list[str] | None = None,
) -> dict:
    cfg = get_bridge_config(project_id)
    if not cfg.get("enabled") or not str(query or "").strip():
        return {"ok": False, "disabled": True, "compact_context": "", "items": []}
    if top_k is None:
        top_k = cfg["top_k_video"] if workflow == "video" else cfg["top_k_image"]
    payload = {
        "query": query,
        "top_k": int(top_k),
        "workflow": workflow,
        "knowledge_type": knowledge_type,
        "project_scope": _project_scope(project_id, cfg),
        "tags": tags or [],
        "mode": "prompt",
        "include_content": False,
    }
    try:
        return await _request(project_id, "POST", "/api/search", json=payload)
    except Exception:
        return {"ok": False, "compact_context": "", "items": []}


async def get_prompt_knowledge_context(
    project_id: str,
    *,
    query: str,
    workflow: str = "",
    knowledge_type: str = "",
    top_k: int | None = None,
    tags: list[str] | None = None,
) -> str:
    result = await search_prompt_knowledge(
        project_id,
        query=query,
        workflow=workflow,
        knowledge_type=knowledge_type,
        top_k=top_k,
        tags=tags,
    )
    return str(result.get("compact_context") or result.get("fallback_context") or "").strip()


async def proxy_ingest_text(project_id: str, payload: dict) -> dict:
    cfg = get_bridge_config(project_id)
    body = dict(payload or {})
    body["project_scope"] = _project_scope(project_id, cfg)
    return await _request(project_id, "POST", "/api/ingest/text", json=body)


async def proxy_ingest_url(project_id: str, payload: dict) -> dict:
    cfg = get_bridge_config(project_id)
    body = dict(payload or {})
    body["project_scope"] = _project_scope(project_id, cfg)
    return await _request(project_id, "POST", "/api/ingest/url", json=body)


async def proxy_ingest_image(
    project_id: str,
    *,
    filename: str,
    file_bytes: bytes,
    content_type: str = "application/octet-stream",
    note: str = "",
    workflow: str = "",
    knowledge_type: str = "general",
    tags: list[str] | None = None,
    title: str = "",
    source_ref: str = "",
) -> dict:
    cfg = get_bridge_config(project_id)
    data = {
        "note": note,
        "workflow": workflow,
        "knowledge_type": knowledge_type,
        "project_scope": _project_scope(project_id, cfg),
        "tags": json.dumps(tags or [], ensure_ascii=False),
        "title": title,
        "source_ref": source_ref,
    }
    files = {
        "file": (filename or "upload.png", file_bytes, content_type or "application/octet-stream"),
    }
    return await _request(project_id, "POST", "/api/ingest/image", data=data, files=files)


def _entry_visible_to_project(project_id: str, cfg: dict, entry: dict | None) -> bool:
    if not isinstance(entry, dict):
        return False
    if cfg.get("project_scope_mode") != "project":
        return True
    scope = str(entry.get("project_scope") or "").strip()
    return scope in {"", project_id}


async def proxy_list_entries(
    project_id: str,
    *,
    search: str = "",
    workflow: str = "",
    knowledge_type: str = "",
    tags: list[str] | None = None,
    page: int = 1,
    page_size: int = 100,
) -> dict:
    cfg = get_bridge_config(project_id)
    params = {
        "search": search,
        "workflow": workflow,
        "knowledge_type": knowledge_type,
        "project_scope": _project_scope(project_id, cfg),
        "tags": ",".join(str(tag).strip() for tag in (tags or []) if str(tag).strip()),
        "page": int(page),
        "page_size": int(page_size),
    }
    return await _request(project_id, "GET", "/api/entries", params=params)


async def proxy_get_entry(project_id: str, entry_id: str) -> dict:
    cfg = get_bridge_config(project_id)
    data = await _request(project_id, "GET", f"/api/entries/{entry_id}")
    if not _entry_visible_to_project(project_id, cfg, data):
        raise PermissionError("知识条目不可见")
    return data


async def proxy_update_entry(project_id: str, entry_id: str, payload: dict) -> dict:
    await proxy_get_entry(project_id, entry_id)
    return await _request(project_id, "PUT", f"/api/entries/{entry_id}", json=dict(payload or {}))


async def proxy_delete_entry(project_id: str, entry_id: str) -> dict:
    await proxy_get_entry(project_id, entry_id)
    return await _request(project_id, "DELETE", f"/api/entries/{entry_id}")


async def proxy_reindex(project_id: str) -> dict:
    return await _request(project_id, "POST", "/api/admin/reindex")
