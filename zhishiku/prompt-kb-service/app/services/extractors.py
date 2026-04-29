from __future__ import annotations

import json
import re
import subprocess
import uuid
from datetime import datetime
from html import unescape
from pathlib import Path

import httpx

from app.config import settings
from app.services.retrieval import extract_keywords, normalize_text, vectorize


def _now_iso() -> str:
    return datetime.now().isoformat(timespec="seconds")


def derive_title(text: str, fallback: str = "未命名条目") -> str:
    cleaned = normalize_text(text)
    if not cleaned:
        return fallback
    first_line = cleaned.split("\n", 1)[0].strip(" -#*")
    return (first_line[:60] or fallback).strip()


def summarize_text(text: str, limit: int = 220) -> str:
    cleaned = normalize_text(text)
    if len(cleaned) <= limit:
        return cleaned
    return cleaned[: limit - 1].rstrip() + "…"


def split_chunks(text: str) -> list[str]:
    cleaned = normalize_text(text)
    if not cleaned:
        return []
    chunks: list[str] = []
    cursor = 0
    size = max(200, settings.chunk_size)
    overlap = min(max(0, settings.chunk_overlap), size // 2)
    while cursor < len(cleaned):
        end = min(len(cleaned), cursor + size)
        chunk = cleaned[cursor:end].strip()
        if chunk:
            chunks.append(chunk)
        if end >= len(cleaned):
            break
        cursor = max(end - overlap, cursor + 1)
    return chunks


def build_entry(
    *,
    source_type: str,
    content: str,
    title: str = "",
    note: str = "",
    source_ref: str = "",
    source_name: str = "",
    workflow: str = "",
    knowledge_type: str = "general",
    project_scope: str = "",
    tags: list[str] | None = None,
    metadata: dict | None = None,
) -> dict:
    tags = [str(tag).strip() for tag in (tags or []) if str(tag).strip()]
    body_parts = [normalize_text(note), normalize_text(content)]
    normalized_content = "\n\n".join(part for part in body_parts if part).strip()
    entry_id = uuid.uuid4().hex[:12]
    effective_title = str(title or "").strip() or derive_title(normalized_content)
    summary = summarize_text(normalized_content)
    keywords = extract_keywords(normalized_content, top_n=16)
    entry_metadata = dict(metadata or {})
    if project_scope:
        entry_metadata["project_scope"] = project_scope
    entry_metadata["source_name"] = source_name
    entry_metadata["source_ref"] = source_ref
    entry_metadata["content_length"] = len(normalized_content)

    chunk_payloads = []
    for idx, chunk_text in enumerate(split_chunks(normalized_content)):
        chunk_payloads.append(
            {
                "id": f"{entry_id}:{idx}",
                "entry_id": entry_id,
                "chunk_index": idx,
                "content": chunk_text,
                "vector": vectorize(chunk_text),
                "keywords": extract_keywords(chunk_text),
                "metadata": {"title": effective_title, "knowledge_type": knowledge_type},
            }
        )

    return {
        "id": entry_id,
        "title": effective_title,
        "summary": summary,
        "content": normalized_content,
        "source_type": source_type,
        "source_name": source_name,
        "source_ref": source_ref,
        "workflow": workflow.strip(),
        "knowledge_type": knowledge_type.strip() or "general",
        "project_scope": project_scope.strip(),
        "tags": tags,
        "keywords": keywords,
        "metadata": entry_metadata,
        "created_at": _now_iso(),
        "updated_at": _now_iso(),
        "chunks": chunk_payloads,
    }


async def fetch_url_content(url: str) -> tuple[str, dict]:
    async with httpx.AsyncClient(timeout=settings.http_timeout, follow_redirects=True) as client:
        response = await client.get(url)
        response.raise_for_status()

    raw = response.text
    title_match = re.search(r"<title[^>]*>(.*?)</title>", raw, flags=re.IGNORECASE | re.DOTALL)
    title = normalize_text(unescape(title_match.group(1))) if title_match else ""
    cleaned = re.sub(r"<script[\s\S]*?</script>", " ", raw, flags=re.IGNORECASE)
    cleaned = re.sub(r"<style[\s\S]*?</style>", " ", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"<[^>]+>", "\n", cleaned)
    cleaned = normalize_text(unescape(cleaned))
    return cleaned, {
        "title": title,
        "status_code": response.status_code,
        "content_type": response.headers.get("content-type", ""),
    }


def save_upload(file_bytes: bytes, filename: str) -> Path:
    ext = Path(filename or "upload.bin").suffix or ".bin"
    stem = uuid.uuid4().hex[:12]
    save_path = settings.uploads_dir / f"{stem}{ext}"
    save_path.write_bytes(file_bytes)
    return save_path


def extract_text_from_image(image_path: Path) -> tuple[str, dict]:
    tesseract = subprocess.run(
        ["bash", "-lc", "command -v tesseract >/dev/null 2>&1 && echo yes || echo no"],
        capture_output=True,
        text=True,
        check=False,
    )
    if tesseract.stdout.strip() != "yes":
        return "", {"ocr_engine": "none", "ocr_available": False}

    for lang in ("chi_sim+eng", "eng"):
        run = subprocess.run(
            ["tesseract", str(image_path), "stdout", "-l", lang],
            capture_output=True,
            text=True,
            check=False,
        )
        text = normalize_text(run.stdout)
        if text:
            return text, {"ocr_engine": "tesseract", "ocr_available": True, "ocr_lang": lang}
    return "", {"ocr_engine": "tesseract", "ocr_available": True, "ocr_lang": "unknown"}


def json_dumps(data: object) -> str:
    return json.dumps(data, ensure_ascii=False)
