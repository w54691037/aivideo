from __future__ import annotations

import json

from fastapi import Form, HTTPException, Query, UploadFile
from pydantic import BaseModel, Field

from app.context import app
from modules.knowledge_bridge import (
    get_bridge_config,
    healthcheck,
    proxy_delete_entry,
    proxy_get_entry,
    proxy_ingest_image,
    proxy_ingest_text,
    proxy_ingest_url,
    proxy_list_entries,
    proxy_reindex,
    proxy_update_entry,
    search_prompt_knowledge,
)


class KnowledgeTextIngestRequest(BaseModel):
    title: str = ""
    content: str = Field(min_length=1)
    note: str = ""
    source_ref: str = ""
    source_name: str = ""
    workflow: str = ""
    knowledge_type: str = "general"
    tags: list[str] = Field(default_factory=list)


class KnowledgeUrlIngestRequest(BaseModel):
    url: str
    note: str = ""
    workflow: str = ""
    knowledge_type: str = "general"
    tags: list[str] = Field(default_factory=list)


class KnowledgeSearchRequest(BaseModel):
    query: str = Field(min_length=1)
    workflow: str = ""
    knowledge_type: str = ""
    top_k: int | None = None
    tags: list[str] = Field(default_factory=list)


class KnowledgeEntryUpdateRequest(BaseModel):
    title: str | None = None
    content: str | None = None
    source_name: str | None = None
    source_ref: str | None = None
    workflow: str | None = None
    knowledge_type: str | None = None
    project_scope: str | None = None
    tags: list[str] | None = None
    metadata: dict | None = None


@app.get("/api/knowledge-bridge/health/{project_id}")
async def knowledge_bridge_health(project_id: str):
    cfg = get_bridge_config(project_id)
    if not cfg.get("enabled"):
        return {"ok": False, "enabled": False, "detail": "知识库桥接未启用", "config": cfg}
    try:
        data = await healthcheck(project_id)
        return {"ok": True, "enabled": True, "config": cfg, "service": data}
    except Exception as exc:
        raise HTTPException(502, f"知识库服务不可用：{exc}")


@app.post("/api/knowledge-bridge/search/{project_id}")
async def knowledge_bridge_search(project_id: str, req: KnowledgeSearchRequest):
    cfg = get_bridge_config(project_id)
    if not cfg.get("enabled"):
        raise HTTPException(400, "请先启用知识库桥接")
    try:
        return await search_prompt_knowledge(
            project_id,
            query=req.query,
            workflow=req.workflow,
            knowledge_type=req.knowledge_type,
            top_k=req.top_k,
            tags=req.tags,
        )
    except Exception as exc:
        raise HTTPException(502, f"知识库检索失败：{exc}")


@app.get("/api/knowledge-bridge/entries/{project_id}")
async def knowledge_bridge_list_entries(
    project_id: str,
    search: str = Query(default=""),
    workflow: str = Query(default=""),
    knowledge_type: str = Query(default=""),
    tags: str = Query(default=""),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=100, ge=1, le=200),
):
    cfg = get_bridge_config(project_id)
    if not cfg.get("enabled"):
        raise HTTPException(400, "请先启用知识库桥接")
    try:
        parsed_tags = json.loads(tags) if tags.strip().startswith("[") else [item.strip() for item in tags.split(",") if item.strip()]
    except Exception:
        parsed_tags = [item.strip() for item in tags.split(",") if item.strip()]
    try:
        return await proxy_list_entries(
            project_id,
            search=search,
            workflow=workflow,
            knowledge_type=knowledge_type,
            tags=parsed_tags,
            page=page,
            page_size=page_size,
        )
    except Exception as exc:
        raise HTTPException(502, f"知识库列表读取失败：{exc}")


@app.get("/api/knowledge-bridge/entries/{project_id}/{entry_id}")
async def knowledge_bridge_get_entry(project_id: str, entry_id: str):
    cfg = get_bridge_config(project_id)
    if not cfg.get("enabled"):
        raise HTTPException(400, "请先启用知识库桥接")
    try:
        return await proxy_get_entry(project_id, entry_id)
    except PermissionError:
        raise HTTPException(404, "知识条目不存在")
    except Exception as exc:
        raise HTTPException(502, f"知识条目读取失败：{exc}")


@app.put("/api/knowledge-bridge/entries/{project_id}/{entry_id}")
async def knowledge_bridge_update_entry(project_id: str, entry_id: str, req: KnowledgeEntryUpdateRequest):
    cfg = get_bridge_config(project_id)
    if not cfg.get("enabled"):
        raise HTTPException(400, "请先启用知识库桥接")
    try:
        return await proxy_update_entry(project_id, entry_id, req.model_dump())
    except PermissionError:
        raise HTTPException(404, "知识条目不存在")
    except Exception as exc:
        raise HTTPException(502, f"知识条目更新失败：{exc}")


@app.delete("/api/knowledge-bridge/entries/{project_id}/{entry_id}")
async def knowledge_bridge_delete_entry(project_id: str, entry_id: str):
    cfg = get_bridge_config(project_id)
    if not cfg.get("enabled"):
        raise HTTPException(400, "请先启用知识库桥接")
    try:
        return await proxy_delete_entry(project_id, entry_id)
    except PermissionError:
        raise HTTPException(404, "知识条目不存在")
    except Exception as exc:
        raise HTTPException(502, f"知识条目删除失败：{exc}")


@app.post("/api/knowledge-bridge/reindex/{project_id}")
async def knowledge_bridge_reindex(project_id: str):
    cfg = get_bridge_config(project_id)
    if not cfg.get("enabled"):
        raise HTTPException(400, "请先启用知识库桥接")
    try:
        return await proxy_reindex(project_id)
    except Exception as exc:
        raise HTTPException(502, f"知识库重建索引失败：{exc}")


@app.post("/api/knowledge-bridge/ingest/text/{project_id}")
async def knowledge_bridge_ingest_text(project_id: str, req: KnowledgeTextIngestRequest):
    cfg = get_bridge_config(project_id)
    if not cfg.get("enabled"):
        raise HTTPException(400, "请先启用知识库桥接")
    try:
        return await proxy_ingest_text(project_id, req.model_dump())
    except Exception as exc:
        raise HTTPException(502, f"文字入库失败：{exc}")


@app.post("/api/knowledge-bridge/ingest/url/{project_id}")
async def knowledge_bridge_ingest_url(project_id: str, req: KnowledgeUrlIngestRequest):
    cfg = get_bridge_config(project_id)
    if not cfg.get("enabled"):
        raise HTTPException(400, "请先启用知识库桥接")
    try:
        return await proxy_ingest_url(project_id, req.model_dump())
    except Exception as exc:
        raise HTTPException(502, f"链接入库失败：{exc}")


@app.post("/api/knowledge-bridge/ingest/image/{project_id}")
async def knowledge_bridge_ingest_image(
    project_id: str,
    file: UploadFile,
    note: str = Form(""),
    workflow: str = Form(""),
    knowledge_type: str = Form("general"),
    tags: str = Form(""),
    title: str = Form(""),
    source_ref: str = Form(""),
):
    cfg = get_bridge_config(project_id)
    if not cfg.get("enabled"):
        raise HTTPException(400, "请先启用知识库桥接")
    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(400, "上传文件为空")
    try:
        parsed_tags = json.loads(tags) if tags.strip().startswith("[") else [item.strip() for item in tags.split(",") if item.strip()]
    except Exception:
        parsed_tags = [item.strip() for item in tags.split(",") if item.strip()]
    try:
        return await proxy_ingest_image(
            project_id,
            filename=file.filename or "upload.png",
            file_bytes=file_bytes,
            content_type=file.content_type or "application/octet-stream",
            note=note,
            workflow=workflow,
            knowledge_type=knowledge_type,
            tags=parsed_tags,
            title=title,
            source_ref=source_ref,
        )
    except Exception as exc:
        raise HTTPException(502, f"图片入库失败：{exc}")
