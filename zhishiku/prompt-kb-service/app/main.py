from __future__ import annotations

import json
from pathlib import Path

from fastapi import Query
from fastapi import FastAPI, File, Form, HTTPException, UploadFile

from app.config import settings
from app.models.api import EntryUpdateRequest, IngestTextRequest, IngestUrlRequest, SearchRequest
from app.services.extractors import build_entry, extract_text_from_image, fetch_url_content, save_upload
from app.services.ollama_helper import maybe_compress_hits, maybe_rewrite_query
from app.services.qmd_bridge import qmd_bridge
from app.services.retrieval import cosine_similarity, keyword_overlap, loads_vector, normalize_text, render_context, tokenize, vectorize
from app.services.storage import storage

app = FastAPI(title="Prompt KB Service", version="2.0.0")


def _parse_tag_list(raw: str | list[str] | None) -> list[str]:
    if raw is None:
        return []
    if isinstance(raw, list):
        return [str(item).strip() for item in raw if str(item).strip()]
    text = str(raw).strip()
    if not text:
        return []
    if text.startswith("["):
        try:
            data = json.loads(text)
            if isinstance(data, list):
                return [str(item).strip() for item in data if str(item).strip()]
        except Exception:
            pass
    return [item.strip() for item in text.split(",") if item.strip()]


def _rank_hits(
    query: str,
    *,
    workflow: str = "",
    knowledge_type: str = "",
    project_scope: str = "",
    tags: list[str] | None = None,
    top_k: int = 6,
) -> list[dict]:
    query_vector = vectorize(query)
    query_tokens = tokenize(query)
    tag_set = set(tags or [])
    ranked: list[dict] = []

    for row in storage.iter_chunk_candidates(workflow=workflow, knowledge_type=knowledge_type, project_scope=project_scope):
        entry_tags = json.loads(row.get("tags_json") or "[]")
        if tag_set and not tag_set.intersection(entry_tags):
            continue
        chunk_tokens = json.loads(row.get("chunk_keywords_json") or "[]")
        vector_score = cosine_similarity(query_vector, loads_vector(row.get("vector_json")))
        lexical_score = keyword_overlap(query_tokens, chunk_tokens)
        tag_boost = 0.08 if tag_set and tag_set.intersection(entry_tags) else 0.0
        title_boost = 0.05 if any(token in str(row.get("title") or "").lower() for token in query_tokens[:3]) else 0.0
        knowledge_match = str(row.get("knowledge_type") or "").strip().lower()
        type_boost = 0.06 if knowledge_type and knowledge_match == str(knowledge_type).strip().lower() else 0.0
        score = vector_score * 0.7 + lexical_score * 0.25 + tag_boost + title_boost + type_boost
        ranked.append(
            {
                "entry_id": row["entry_id"],
                "chunk_id": row["chunk_id"],
                "title": row["title"],
                "summary": row["summary"],
                "content": row["chunk_content"],
                "snippet": normalize_text(row["chunk_content"])[:260],
                "source_type": row["source_type"],
                "source_name": row["source_name"],
                "source_ref": row["source_ref"],
                "workflow": row["workflow"],
                "knowledge_type": row["knowledge_type"],
                "project_scope": row["project_scope"],
                "tags": entry_tags,
                "score": round(score, 4),
            }
        )

    ranked.sort(key=lambda item: item["score"], reverse=True)
    deduped: list[dict] = []
    seen_entries: set[str] = set()
    for item in ranked:
        if item["entry_id"] in seen_entries:
            continue
        seen_entries.add(item["entry_id"])
        deduped.append(item)
        if len(deduped) >= top_k:
            break
    return deduped


def _entry_matches_filters(entry: dict, *, workflow: str = "", project_scope: str = "", tags: list[str] | None = None) -> bool:
    if workflow and entry.get("workflow", "").strip() not in {"", workflow.strip()}:
        return False
    if project_scope and entry.get("project_scope", "").strip() not in {"", project_scope.strip()}:
        return False
    tag_set = {str(tag).strip() for tag in (tags or []) if str(tag).strip()}
    if tag_set and not tag_set.intersection(set(entry.get("tags") or [])):
        return False
    return True


def _clean_qmd_snippet(snippet: str, fallback: str) -> str:
    lines = [line.strip() for line in normalize_text(snippet).splitlines() if line.strip()]
    cleaned_lines = [line for line in lines if not line.startswith("@@")]
    cleaned = normalize_text("\n".join(cleaned_lines))
    lowered = cleaned.lower()
    if not cleaned or lowered.startswith("# ") or lowered.startswith("## metadata"):
        return normalize_text(fallback)[:260]
    return cleaned[:260]


def _qmd_rank_hits(
    query: str,
    *,
    workflow: str = "",
    knowledge_type: str = "",
    project_scope: str = "",
    tags: list[str] | None = None,
    top_k: int = 6,
) -> list[dict]:
    query_tokens = tokenize(query)
    tag_set = {str(tag).strip() for tag in (tags or []) if str(tag).strip()}
    candidates = qmd_bridge.search(query, top_k=top_k, candidate_limit=min(max(top_k * 6, 24), 60))
    ranked: list[dict] = []

    for candidate in candidates:
        entry_id = candidate.get("entry_id") or ""
        if not entry_id:
            continue
        entry = storage.get_entry(entry_id)
        if not entry or not _entry_matches_filters(entry, workflow=workflow, project_scope=project_scope, tags=tags):
            continue

        score = float(candidate.get("score") or 0.0)
        if tag_set and tag_set.intersection(set(entry.get("tags") or [])):
            score += 0.08
        if knowledge_type and str(entry.get("knowledge_type") or "").strip().lower() == knowledge_type.strip().lower():
            score += 0.06
        if any(token in str(entry.get("title") or "").lower() for token in query_tokens[:3]):
            score += 0.05

        ranked.append(
            {
                "entry_id": entry["id"],
                "chunk_id": candidate.get("chunk_id") or entry["id"],
                "title": entry["title"] or candidate.get("title") or "未命名条目",
                "summary": entry["summary"],
                "content": entry["content"],
                "snippet": _clean_qmd_snippet(candidate.get("snippet") or "", entry["summary"] or entry["content"]),
                "source_type": entry["source_type"],
                "source_name": entry["source_name"],
                "source_ref": entry["source_ref"],
                "workflow": entry["workflow"],
                "knowledge_type": entry["knowledge_type"],
                "project_scope": entry["project_scope"],
                "tags": entry["tags"],
                "score": round(score, 4),
                "search_backend": "qmd",
                "qmd_file": candidate.get("file") or "",
            }
        )

    ranked.sort(key=lambda item: item["score"], reverse=True)
    deduped: list[dict] = []
    seen_entries: set[str] = set()
    for item in ranked:
        if item["entry_id"] in seen_entries:
            continue
        seen_entries.add(item["entry_id"])
        deduped.append(item)
        if len(deduped) >= top_k:
            break
    return deduped


def _persist_entry(entry: dict) -> dict:
    storage.upsert_entry(entry)
    return qmd_bridge.sync_entry(entry)


def _entry_to_summary(entry: dict) -> dict:
    snippet = normalize_text(entry.get("summary") or entry.get("content") or "")[:260]
    return {
        "id": entry["id"],
        "title": entry["title"],
        "summary": entry["summary"],
        "snippet": snippet,
        "source_type": entry["source_type"],
        "source_name": entry["source_name"],
        "source_ref": entry["source_ref"],
        "workflow": entry["workflow"],
        "knowledge_type": entry["knowledge_type"],
        "project_scope": entry["project_scope"],
        "tags": entry["tags"],
        "content_length": len(entry.get("content") or ""),
        "created_at": entry["created_at"],
        "updated_at": entry["updated_at"],
    }


def _filter_entry_list(
    entries: list[dict],
    *,
    search: str = "",
    workflow: str = "",
    knowledge_type: str = "",
    project_scope: str = "",
    tags: list[str] | None = None,
) -> list[dict]:
    tag_set = {str(tag).strip().lower() for tag in (tags or []) if str(tag).strip()}
    search_text = normalize_text(search).lower()
    search_tokens = tokenize(search_text)
    filtered: list[dict] = []

    for entry in entries:
        if workflow and str(entry.get("workflow") or "").strip().lower() != workflow.strip().lower():
            continue
        if knowledge_type and str(entry.get("knowledge_type") or "").strip().lower() != knowledge_type.strip().lower():
            continue
        if project_scope and str(entry.get("project_scope") or "").strip() not in {"", project_scope.strip()}:
            continue
        entry_tags = {str(tag).strip().lower() for tag in (entry.get("tags") or []) if str(tag).strip()}
        if tag_set and not tag_set.intersection(entry_tags):
            continue
        if search_text:
            haystack = " \n".join(
                [
                    str(entry.get("title") or ""),
                    str(entry.get("summary") or ""),
                    str(entry.get("content") or ""),
                    str(entry.get("source_name") or ""),
                    str(entry.get("source_ref") or ""),
                    " ".join(entry.get("tags") or []),
                ]
            ).lower()
            if search_text not in haystack and not all(token in haystack for token in search_tokens[:8]):
                continue
        filtered.append(entry)
    return filtered


def _rebuild_existing_entry(existing: dict, patch: EntryUpdateRequest) -> dict:
    if patch.content is not None and not str(patch.content).strip():
        raise HTTPException(400, "content 不能为空")

    rebuilt = build_entry(
        source_type=existing["source_type"],
        content=patch.content if patch.content is not None else existing["content"],
        title=patch.title if patch.title is not None else existing["title"],
        source_ref=patch.source_ref if patch.source_ref is not None else existing["source_ref"],
        source_name=patch.source_name if patch.source_name is not None else existing["source_name"],
        workflow=patch.workflow if patch.workflow is not None else existing["workflow"],
        knowledge_type=patch.knowledge_type if patch.knowledge_type is not None else existing["knowledge_type"],
        project_scope=patch.project_scope if patch.project_scope is not None else existing["project_scope"],
        tags=patch.tags if patch.tags is not None else existing["tags"],
        metadata=patch.metadata if patch.metadata is not None else existing["metadata"],
    )
    rebuilt["id"] = existing["id"]
    rebuilt["created_at"] = existing["created_at"]
    for idx, chunk in enumerate(rebuilt["chunks"]):
        chunk["id"] = f"{existing['id']}:{idx}"
        chunk["entry_id"] = existing["id"]
    return rebuilt


@app.get("/api/health")
async def health() -> dict:
    counts = storage.counts()
    return {
        "status": "ok",
        "service": "prompt-kb-service",
        "db_path": str(settings.db_path),
        "entries": counts["entries"],
        "chunks": counts["chunks"],
        "qmd_enabled": settings.enable_qmd,
        "qmd_available": qmd_bridge.available,
        "qmd_binary": settings.qmd_binary if settings.enable_qmd else "",
        "qmd_index": settings.qmd_index if settings.enable_qmd else "",
        "qmd_collection": settings.qmd_collection if settings.enable_qmd else "",
        "qmd_docs_dir": str(settings.qmd_docs_dir),
        "ollama_enabled": settings.enable_ollama,
        "ollama_model": settings.ollama_model if settings.enable_ollama else "",
    }


@app.get("/api/entries")
async def list_entries(
    search: str = Query(default=""),
    workflow: str = Query(default=""),
    knowledge_type: str = Query(default=""),
    project_scope: str = Query(default=""),
    tags: str = Query(default=""),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=100, ge=1, le=200),
) -> dict:
    tag_list = _parse_tag_list(tags)
    entries = _filter_entry_list(
        storage.list_entries(),
        search=search,
        workflow=workflow,
        knowledge_type=knowledge_type,
        project_scope=project_scope,
        tags=tag_list,
    )
    total = len(entries)
    start = (page - 1) * page_size
    end = start + page_size
    sliced = entries[start:end]
    return {
        "ok": True,
        "items": [_entry_to_summary(entry) for entry in sliced],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@app.post("/api/ingest/text")
async def ingest_text(req: IngestTextRequest) -> dict:
    entry = build_entry(
        source_type="text",
        title=req.title,
        content=req.content,
        note=req.note,
        source_ref=req.source_ref,
        source_name=req.source_name,
        workflow=req.workflow,
        knowledge_type=req.knowledge_type,
        project_scope=req.project_scope,
        tags=req.tags,
    )
    qmd_status = _persist_entry(entry)
    return {
        "ok": True,
        "entry_id": entry["id"],
        "title": entry["title"],
        "chunk_count": len(entry["chunks"]),
        "summary": entry["summary"],
        "qmd": qmd_status,
    }


@app.post("/api/ingest/url")
async def ingest_url(req: IngestUrlRequest) -> dict:
    content, fetch_meta = await fetch_url_content(str(req.url))
    if not content:
        raise HTTPException(400, "链接内容提取为空")
    entry = build_entry(
        source_type="url",
        title=fetch_meta.get("title", ""),
        content=content,
        note=req.note,
        source_ref=str(req.url),
        source_name=fetch_meta.get("title", ""),
        workflow=req.workflow,
        knowledge_type=req.knowledge_type,
        project_scope=req.project_scope,
        tags=req.tags,
        metadata=fetch_meta,
    )
    qmd_status = _persist_entry(entry)
    return {
        "ok": True,
        "entry_id": entry["id"],
        "title": entry["title"],
        "chunk_count": len(entry["chunks"]),
        "summary": entry["summary"],
        "fetch_meta": fetch_meta,
        "qmd": qmd_status,
    }


@app.post("/api/ingest/image")
async def ingest_image(
    file: UploadFile = File(...),
    note: str = Form(""),
    workflow: str = Form(""),
    knowledge_type: str = Form("general"),
    project_scope: str = Form(""),
    tags: str = Form(""),
    title: str = Form(""),
    source_ref: str = Form(""),
) -> dict:
    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(400, "上传文件为空")
    saved_path = save_upload(file_bytes, file.filename or "upload.png")
    ocr_text, ocr_meta = extract_text_from_image(saved_path)
    content = "\n\n".join(part for part in [note.strip(), ocr_text.strip()] if part).strip()
    if not content:
        raise HTTPException(400, "图片未提取到文本，请补充说明后重新入库")

    entry = build_entry(
        source_type="image",
        title=title or Path(file.filename or saved_path.name).stem,
        content=content,
        note="",
        source_ref=source_ref or saved_path.name,
        source_name=file.filename or saved_path.name,
        workflow=workflow,
        knowledge_type=knowledge_type,
        project_scope=project_scope,
        tags=_parse_tag_list(tags),
        metadata={"saved_path": str(saved_path), **ocr_meta},
    )
    qmd_status = _persist_entry(entry)
    return {
        "ok": True,
        "entry_id": entry["id"],
        "title": entry["title"],
        "chunk_count": len(entry["chunks"]),
        "ocr_preview": ocr_text[:180],
        "saved_path": str(saved_path),
        "qmd": qmd_status,
    }


@app.post("/api/search")
async def search(req: SearchRequest) -> dict:
    rewritten_query = await maybe_rewrite_query(req.query, workflow=req.workflow, knowledge_type=req.knowledge_type)
    search_backend = "qmd"
    try:
        hits = _qmd_rank_hits(
            rewritten_query,
            workflow=req.workflow,
            knowledge_type=req.knowledge_type,
            project_scope=req.project_scope,
            tags=req.tags,
            top_k=req.top_k,
        )
    except Exception:
        hits = []

    if not hits:
        search_backend = "sqlite"
        hits = _rank_hits(
            rewritten_query,
            workflow=req.workflow,
            knowledge_type=req.knowledge_type,
            project_scope=req.project_scope,
            tags=req.tags,
            top_k=req.top_k,
        )

    compact_context = await maybe_compress_hits(req.query, hits)
    if req.mode == "raw" and not compact_context:
        compact_context = render_context(hits)
    if req.include_content:
        for item in hits:
            item["content"] = item["content"]
    else:
        for item in hits:
            item.pop("content", None)
    return {
        "ok": True,
        "query": req.query,
        "query_used": rewritten_query,
        "top_k": req.top_k,
        "search_backend": search_backend,
        "items": hits,
        "compact_context": compact_context,
        "fallback_context": render_context(hits),
    }


@app.get("/api/entries/{entry_id}")
async def get_entry(entry_id: str) -> dict:
    entry = storage.get_entry(entry_id)
    if not entry:
        raise HTTPException(404, "知识条目不存在")
    return entry


@app.put("/api/entries/{entry_id}")
async def update_entry(entry_id: str, req: EntryUpdateRequest) -> dict:
    existing = storage.get_entry(entry_id)
    if not existing:
        raise HTTPException(404, "知识条目不存在")
    rebuilt = _rebuild_existing_entry(existing, req)
    qmd_status = _persist_entry(rebuilt)
    return {
        "ok": True,
        "entry_id": rebuilt["id"],
        "entry": storage.get_entry(rebuilt["id"]),
        "qmd": qmd_status,
    }


@app.delete("/api/entries/{entry_id}")
async def delete_entry(entry_id: str) -> dict:
    existing = storage.get_entry(entry_id)
    if not existing:
        raise HTTPException(404, "知识条目不存在")
    deleted = storage.delete_entry(entry_id)
    qmd_status = qmd_bridge.delete_entry(entry_id)
    return {
        "ok": True,
        "entry_id": entry_id,
        "deleted": deleted,
        "qmd": qmd_status,
    }


@app.post("/api/admin/reindex")
async def reindex() -> dict:
    entries = storage.list_entries()
    count = 0
    for entry in entries:
        rebuilt = build_entry(
            source_type=entry["source_type"],
            content=entry["content"],
            title=entry["title"],
            source_ref=entry["source_ref"],
            source_name=entry["source_name"],
            workflow=entry["workflow"],
            knowledge_type=entry["knowledge_type"],
            project_scope=entry["project_scope"],
            tags=entry["tags"],
            metadata=entry["metadata"],
        )
        rebuilt["id"] = entry["id"]
        rebuilt["created_at"] = entry["created_at"]
        rebuilt["updated_at"] = entry["updated_at"]
        for idx, chunk in enumerate(rebuilt["chunks"]):
            chunk["id"] = f"{entry['id']}:{idx}"
            chunk["entry_id"] = entry["id"]
        storage.upsert_entry(rebuilt)
        count += 1
    counts = storage.counts()
    qmd_status = qmd_bridge.sync_all(storage.list_entries())
    return {
        "ok": True,
        "reindexed_entries": count,
        "entries": counts["entries"],
        "chunks": counts["chunks"],
        "qmd": qmd_status,
    }
