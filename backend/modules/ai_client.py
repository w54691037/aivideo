"""
通用 AI 客户端 v2
新增：
  - chat_stream()：流式生成，返回 AsyncGenerator[str, None]
  - 保持原 chat() 接口不变，供非流式场景使用
"""

from typing import AsyncGenerator, Type, TypeVar
from pydantic import BaseModel
from openai import AsyncOpenAI
import anthropic
import httpx
import asyncio
import hashlib
import json
from collections import OrderedDict

try:
    import instructor  # type: ignore
    INSTRUCTOR_AVAILABLE = True
except Exception:
    instructor = None  # type: ignore
    INSTRUCTOR_AVAILABLE = False

T = TypeVar("T", bound=BaseModel)

PROVIDERS = {
    "deepseek": {
        "label": "DeepSeek",
        "base_url": "https://api.deepseek.com",
        "models": ["deepseek-chat", "deepseek-reasoner"],
        "default_model": "deepseek-chat",
        "max_tokens_limit": 8192,
        "key_placeholder": "sk-xxxxxxxx",
    },
    "openai": {
        "label": "GPT (OpenAI)",
        "base_url": "https://api.openai.com/v1",
        "models": ["gpt-4o", "gpt-4o-mini", "gpt-4-turbo"],
        "default_model": "gpt-4o",
        "max_tokens_limit": 16384,
        "key_placeholder": "sk-xxxxxxxx",
    },
    "anthropic": {
        "label": "Claude (Anthropic)",
        "base_url": None,
        "models": ["claude-sonnet-4-6", "claude-opus-4-6", "claude-haiku-4-5-20251001"],
        "default_model": "claude-sonnet-4-6",
        "max_tokens_limit": 16000,
        "key_placeholder": "sk-ant-xxxxxxxx",
    },
    "gemini": {
        "label": "Gemini (Google)",
        "base_url": "https://generativelanguage.googleapis.com/v1beta/openai",
        "models": ["gemini-2.0-flash", "gemini-1.5-pro", "gemini-1.5-flash"],
        "default_model": "gemini-2.0-flash",
        "max_tokens_limit": 8192,
        "key_placeholder": "AIzaxxxxxxxx",
    },
    "doubao": {
        "label": "豆包 (字节)",
        "base_url": "https://ark.cn-beijing.volces.com/api/v3",
        "models": ["doubao-pro-32k", "doubao-pro-128k", "doubao-lite-32k"],
        "default_model": "doubao-pro-32k",
        "max_tokens_limit": 4096,
        "key_placeholder": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
    },
}

TIMEOUT = httpx.Timeout(120.0, connect=30.0)
CHAT_CACHE_MAX = 512
_chat_cache: "OrderedDict[str, str]" = OrderedDict()
_chat_cache_lock = asyncio.Lock()


def _detect_provider(api_key: str) -> str:
    if api_key.startswith("sk-ant-"):
        return "anthropic"
    if api_key.startswith("AIza"):
        return "gemini"
    if "-" in api_key and len(api_key) == 36:
        return "doubao"
    return "deepseek"


# ── 非流式（原接口，保持兼容）──

async def chat(
    api_key: str,
    system: str,
    user: str,
    max_tokens: int = 8000,
    provider: str = None,
    model_name: str = None,
    bypass_cache: bool = False,
) -> str:
    """
    带语义缓存的 chat 包装层。
    - 默认开启缓存。
    - 对于“重新生成/重试希望得到不同结果”的场景，可传 bypass_cache=True。
    """
    if bypass_cache:
        return await _chat_uncached(
            api_key=api_key,
            system=system,
            user=user,
            max_tokens=max_tokens,
            provider=provider,
            model_name=model_name,
        )

    api_key_hash = hashlib.sha256((api_key or "").encode("utf-8")).hexdigest()
    key_source = "||".join([
        str(provider or ""),
        str(model_name or ""),
        str(max_tokens),
        api_key_hash,
        system or "",
        user or "",
    ])
    cache_key = hashlib.sha256(key_source.encode("utf-8")).hexdigest()[:32]

    async with _chat_cache_lock:
        cached = _chat_cache.get(cache_key)
        if cached is not None:
            _chat_cache.move_to_end(cache_key)
            return cached

    result = await _chat_uncached(
        api_key=api_key,
        system=system,
        user=user,
        max_tokens=max_tokens,
        provider=provider,
        model_name=model_name,
    )

    async with _chat_cache_lock:
        _chat_cache[cache_key] = result
        _chat_cache.move_to_end(cache_key)
        while len(_chat_cache) > CHAT_CACHE_MAX:
            _chat_cache.popitem(last=False)

    return result


async def _chat_uncached(
    api_key: str,
    system: str,
    user: str,
    max_tokens: int = 8000,
    provider: str = None,
    model_name: str = None,
) -> str:
    if not provider:
        provider = _detect_provider(api_key)

    cfg = PROVIDERS.get(provider, PROVIDERS["deepseek"])
    if not model_name:
        model_name = cfg["default_model"]

    max_tokens = min(max_tokens, cfg.get("max_tokens_limit", 8192))

    if provider == "anthropic":
        client = anthropic.Anthropic(api_key=api_key, timeout=120.0)
        message = client.messages.create(
            model=model_name,
            max_tokens=max_tokens,
            system=system,
            messages=[{"role": "user", "content": user}],
        )
        return message.content[0].text.strip()

    elif provider == "gemini":
        client = AsyncOpenAI(
            api_key=api_key, base_url=cfg["base_url"], timeout=TIMEOUT
        )
        response = await client.chat.completions.create(
            model=model_name,
            max_tokens=max_tokens,
            messages=[
                {"role": "system", "content": system},
                {"role": "user", "content": user},
            ],
        )
        return response.choices[0].message.content.strip()

    else:
        http_client = httpx.AsyncClient(timeout=TIMEOUT, trust_env=False)
        client = AsyncOpenAI(
            api_key=api_key,
            base_url=cfg["base_url"],
            timeout=TIMEOUT,
            http_client=http_client,
        )
        last_err = None
        for attempt in range(2):
            try:
                response = await client.chat.completions.create(
                    model=model_name,
                    max_tokens=max_tokens,
                    messages=[
                        {"role": "system", "content": system},
                        {"role": "user", "content": user},
                    ],
                )
                return response.choices[0].message.content.strip()
            except Exception as e:
                last_err = e
                if attempt == 0:
                    import asyncio as _asyncio
                    await _asyncio.sleep(1)
        raise last_err


# ── 流式（新接口）──

async def chat_stream(
    api_key: str,
    system: str,
    user: str,
    max_tokens: int = 8000,
    provider: str = None,
    model_name: str = None,
) -> AsyncGenerator[str, None]:
    """
    流式生成，逐 token yield 文本片段。
    调用方：
        async for chunk in chat_stream(...):
            yield f"data: {json.dumps({'text': chunk})}\n\n"
    """
    if not provider:
        provider = _detect_provider(api_key)

    cfg = PROVIDERS.get(provider, PROVIDERS["deepseek"])
    if not model_name:
        model_name = cfg["default_model"]

    max_tokens = min(max_tokens, cfg.get("max_tokens_limit", 8192))

    if provider == "anthropic":
        # Anthropic 原生流式
        client = anthropic.AsyncAnthropic(api_key=api_key, timeout=120.0)
        async with client.messages.stream(
            model=model_name,
            max_tokens=max_tokens,
            system=system,
            messages=[{"role": "user", "content": user}],
        ) as stream:
            async for text in stream.text_stream:
                yield text

    elif provider == "gemini":
        client = AsyncOpenAI(
            api_key=api_key, base_url=cfg["base_url"], timeout=TIMEOUT
        )
        stream = await client.chat.completions.create(
            model=model_name,
            max_tokens=max_tokens,
            stream=True,
            messages=[
                {"role": "system", "content": system},
                {"role": "user", "content": user},
            ],
        )
        async for chunk in stream:
            delta = chunk.choices[0].delta.content
            if delta:
                yield delta

    else:
        http_client = httpx.AsyncClient(timeout=TIMEOUT, trust_env=False)
        client = AsyncOpenAI(
            api_key=api_key,
            base_url=cfg["base_url"],
            timeout=TIMEOUT,
            http_client=http_client,
        )
        stream = await client.chat.completions.create(
            model=model_name,
            max_tokens=max_tokens,
            stream=True,
            messages=[
                {"role": "system", "content": system},
                {"role": "user", "content": user},
            ],
        )
        async for chunk in stream:
            delta = chunk.choices[0].delta.content
            if delta:
                yield delta


# ── 结构化输出（使用 instructor）──

async def chat_structured(
    api_key: str,
    system: str,
    user: str,
    response_model: Type[T],
    max_tokens: int = 8000,
    provider: str = None,
    model_name: str = None,
    bypass_cache: bool = False,
) -> T:
    """
    结构化生成，返回 Pydantic 模型实例。
    使用 instructor 库从 AI 响应中提取结构化数据，减少解析失败率。
    """
    if not provider:
        provider = _detect_provider(api_key)

    cfg = PROVIDERS.get(provider, PROVIDERS["deepseek"])
    if not model_name:
        model_name = cfg["default_model"]

    max_tokens = min(max_tokens, cfg.get("max_tokens_limit", 8192))

    async def _fallback_parse() -> T:
        text = await chat(
            api_key=api_key,
            system=system,
            user=user,
            max_tokens=max_tokens,
            provider=provider,
            model_name=model_name,
            bypass_cache=bypass_cache,
        )
        cleaned = clean_json(text)
        try:
            return response_model.model_validate_json(cleaned)
        except Exception:
            data = json.loads(cleaned)
            return response_model.model_validate(data)

    if not INSTRUCTOR_AVAILABLE:
        return await _fallback_parse()

    try:
        if provider == "anthropic":
            # Anthropic 同步客户端 + instructor 补丁
            sync_client = anthropic.Anthropic(api_key=api_key, timeout=120.0)
            client = instructor.patch(sync_client)
            # 使用 asyncio.to_thread 调用同步方法
            # instructor 为 Anthropic 添加了 .messages.create_with_completion
            def sync_create():
                return client.messages.create_with_completion(
                    model=model_name,
                    max_tokens=max_tokens,
                    system=system,
                    messages=[{"role": "user", "content": user}],
                    response_model=response_model,
                )
            completion = await asyncio.to_thread(sync_create)
            return completion
        elif provider == "gemini":
            # Gemini 使用 OpenAI 兼容的 API
            client = AsyncOpenAI(
                api_key=api_key, base_url=cfg["base_url"], timeout=TIMEOUT
            )
            client = instructor.patch(client)
            completion = await client.chat.completions.create_with_completion(
                model=model_name,
                max_tokens=max_tokens,
                messages=[
                    {"role": "system", "content": system},
                    {"role": "user", "content": user},
                ],
                response_model=response_model,
            )
            return completion
        else:
            # deepseek, openai, doubao 等使用 OpenAI 兼容的 API
            http_client = httpx.AsyncClient(timeout=TIMEOUT, trust_env=False)
            client = AsyncOpenAI(
                api_key=api_key,
                base_url=cfg["base_url"],
                timeout=TIMEOUT,
                http_client=http_client,
            )
            client = instructor.patch(client)
            completion = await client.chat.completions.create_with_completion(
                model=model_name,
                max_tokens=max_tokens,
                messages=[
                    {"role": "system", "content": system},
                    {"role": "user", "content": user},
                ],
                response_model=response_model,
            )
            return completion
    except Exception:
        # instructor 解析失败时，自动回退到普通 chat + Pydantic 验证
        return await _fallback_parse()


# ── JSON 清理（不变）──

def clean_json(text: str) -> str:
    text = text.strip()
    if text.startswith("```"):
        parts = text.split("```")
        text = parts[1] if len(parts) > 1 else text
        if text.startswith("json"):
            text = text[4:]
    text = text.strip()

    result = []
    in_string = False
    escape_next = False
    for ch in text:
        if escape_next:
            result.append(ch)
            escape_next = False
            continue
        if ch == "\\" and in_string:
            result.append(ch)
            escape_next = True
            continue
        if ch == '"':
            in_string = not in_string
            result.append(ch)
            continue
        if in_string:
            if ch == "\n":
                result.append("\\n")
            elif ch == "\r":
                pass
            elif ch == "\t":
                result.append("\\t")
            elif ord(ch) < 0x20:
                pass
            else:
                result.append(ch)
        else:
            result.append(ch)
    return "".join(result)
