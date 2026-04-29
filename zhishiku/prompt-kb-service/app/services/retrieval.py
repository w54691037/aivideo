from __future__ import annotations

import hashlib
import json
import math
import re
from collections import Counter
from typing import Iterable

from app.config import settings

TOKEN_RE = re.compile(r"[\u4e00-\u9fff]{1,8}|[a-zA-Z0-9_]+")
STOPWORDS = {
    "the", "a", "an", "and", "or", "to", "of", "for", "with", "on", "in", "at",
    "is", "are", "be", "this", "that", "it", "as", "by", "from", "into", "you",
    "your", "we", "our", "请", "一个", "一种", "以及", "同时", "需要", "可以", "进行",
    "用于", "内容", "输出", "生成", "相关", "这个", "那个", "并且", "如果", "因为", "就是",
    "还是", "我们", "他们", "已经", "不要", "需要", "必须", "直接", "通过", "使用", "系统",
}


def normalize_text(text: str) -> str:
    if not text:
        return ""
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def tokenize(text: str) -> list[str]:
    normalized = normalize_text(text).lower()
    tokens = TOKEN_RE.findall(normalized)
    return [token for token in tokens if token and token not in STOPWORDS and len(token.strip()) > 1]


def extract_keywords(text: str, top_n: int = 12) -> list[str]:
    counts = Counter(tokenize(text))
    return [token for token, _count in counts.most_common(top_n)]


def _stable_hash(token: str) -> tuple[int, int]:
    digest = hashlib.blake2b(token.encode("utf-8"), digest_size=8).digest()
    value = int.from_bytes(digest, "big")
    return value % settings.vector_dim, 1 if (value & 1) else -1


def vectorize(text: str) -> list[float]:
    counts = Counter(tokenize(text))
    vector = [0.0] * settings.vector_dim
    if not counts:
        return vector

    for token, count in counts.items():
        idx, sign = _stable_hash(token)
        vector[idx] += sign * (1.0 + math.log1p(count))

    norm = math.sqrt(sum(value * value for value in vector)) or 1.0
    return [round(value / norm, 6) for value in vector]


def dumps_vector(values: Iterable[float]) -> str:
    return json.dumps(list(values), ensure_ascii=False)


def loads_vector(payload: str | None) -> list[float]:
    if not payload:
        return [0.0] * settings.vector_dim
    try:
        values = json.loads(payload)
        if isinstance(values, list):
            return [float(v) for v in values]
    except Exception:
        pass
    return [0.0] * settings.vector_dim


def cosine_similarity(left: list[float], right: list[float]) -> float:
    if not left or not right or len(left) != len(right):
        return 0.0
    return float(sum(a * b for a, b in zip(left, right)))


def keyword_overlap(query_tokens: list[str], candidate_tokens: list[str]) -> float:
    if not query_tokens or not candidate_tokens:
        return 0.0
    query_set = set(query_tokens)
    candidate_set = set(candidate_tokens)
    shared = len(query_set & candidate_set)
    return shared / max(len(query_set), 1)


def render_context(hits: list[dict], max_chars: int | None = None) -> str:
    if not hits:
        return ""
    max_chars = max_chars or settings.max_context_chars
    lines: list[str] = ["[知识库召回]"]
    current_len = len(lines[0])
    for idx, hit in enumerate(hits, start=1):
        tags = "、".join(hit.get("tags") or []) or "无标签"
        line = (
            f"{idx}. 标题：{hit.get('title') or '未命名'}；"
            f"类型：{hit.get('knowledge_type') or 'general'}；"
            f"标签：{tags}；"
            f"片段：{hit.get('snippet') or hit.get('content') or ''}"
        )
        if current_len + len(line) + 1 > max_chars:
            break
        lines.append(line)
        current_len += len(line) + 1
    return "\n".join(lines)
