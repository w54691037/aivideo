from __future__ import annotations

import json

import httpx

from app.config import settings
from app.services.retrieval import render_context


async def _ollama_generate(prompt: str) -> str:
    async with httpx.AsyncClient(timeout=settings.http_timeout) as client:
        resp = await client.post(
            f"{settings.ollama_base_url}/api/generate",
            json={
                "model": settings.ollama_model,
                "prompt": prompt,
                "stream": False,
                "options": {"temperature": 0.1},
            },
        )
        resp.raise_for_status()
        data = resp.json()
    return str(data.get("response") or "").strip()


async def maybe_rewrite_query(query: str, workflow: str = "", knowledge_type: str = "") -> str:
    if not settings.enable_ollama or not query.strip():
        return query
    prompt = (
        "你是知识库检索改写器。"
        "请把用户查询改写成更适合向量检索和关键词召回的短查询。"
        "只输出改写后的查询，不要解释。\n\n"
        f"工作流：{workflow or 'general'}\n"
        f"知识类型：{knowledge_type or 'general'}\n"
        f"原查询：{query}"
    )
    try:
        rewritten = await _ollama_generate(prompt)
        return rewritten or query
    except Exception:
        return query


async def maybe_compress_hits(query: str, hits: list[dict]) -> str:
    if not hits:
        return ""
    if not settings.enable_ollama:
        return render_context(hits)

    payload = [
        {
            "title": item.get("title"),
            "tags": item.get("tags"),
            "knowledge_type": item.get("knowledge_type"),
            "snippet": item.get("snippet"),
        }
        for item in hits[:8]
    ]
    prompt = (
        "你是提示词知识库压缩器。"
        "请把下面召回结果压缩成 4 到 8 条可直接注入提示词的中文规则。"
        "每条尽量短，保留风格、镜头、角色、场景、禁忌等要点。"
        "只输出正文，不要Markdown代码块。\n\n"
        f"用户查询：{query}\n"
        f"召回结果：{json.dumps(payload, ensure_ascii=False)}"
    )
    try:
        compressed = await _ollama_generate(prompt)
        return compressed or render_context(hits)
    except Exception:
        return render_context(hits)
