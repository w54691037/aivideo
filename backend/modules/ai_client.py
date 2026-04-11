"""
通用 AI 客户端，支持5个模型提供商：
- deepseek: DeepSeek
- openai: GPT-4o
- anthropic: Claude
- gemini: Gemini
- doubao: 豆包
"""
from openai import AsyncOpenAI
import anthropic
import httpx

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
        "models": ["claude-sonnet-4-6", "claude-opus-4-5", "claude-haiku-4-5-20251001"],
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


async def chat(api_key: str, system: str, user: str,
               max_tokens: int = 8000,
               provider: str = None,
               model_name: str = None) -> str:
    if not provider:
        if api_key.startswith("sk-ant-"):
            provider = "anthropic"
        elif api_key.startswith("AIza"):
            provider = "gemini"
        elif "-" in api_key and len(api_key) == 36:
            provider = "doubao"
        else:
            provider = "deepseek"

    cfg = PROVIDERS.get(provider, PROVIDERS["deepseek"])
    if not model_name:
        model_name = cfg["default_model"]

    limit = cfg.get("max_tokens_limit", 8192)
    max_tokens = min(max_tokens, limit)
    TIMEOUT = httpx.Timeout(120.0, connect=30.0)

    if provider == "anthropic":
        client = anthropic.Anthropic(api_key=api_key, timeout=120.0)
        message = client.messages.create(
            model=model_name, max_tokens=max_tokens, system=system,
            messages=[{"role": "user", "content": user}]
        )
        return message.content[0].text.strip()

    elif provider == "gemini":
        client = AsyncOpenAI(api_key=api_key, base_url=cfg["base_url"], timeout=TIMEOUT)
        response = await client.chat.completions.create(
            model=model_name, max_tokens=max_tokens,
            messages=[{"role": "system", "content": system}, {"role": "user", "content": user}]
        )
        return response.choices[0].message.content.strip()

    else:
        http_client = httpx.AsyncClient(timeout=TIMEOUT, trust_env=False)
        client = AsyncOpenAI(
            api_key=api_key, base_url=cfg["base_url"],
            timeout=TIMEOUT, http_client=http_client,
        )
        last_err = None
        for attempt in range(2):
            try:
                response = await client.chat.completions.create(
                    model=model_name, max_tokens=max_tokens,
                    messages=[{"role": "system", "content": system}, {"role": "user", "content": user}]
                )
                return response.choices[0].message.content.strip()
            except Exception as e:
                last_err = e
                if attempt == 0:
                    import asyncio as _asyncio, logging as _log
                    _log.getLogger("ai_client").warning(f"第1次连接失败，1秒后重试: {type(e).__name__}")
                    await _asyncio.sleep(1)
        raise last_err


def clean_json(text: str) -> str:
    """
    清理 LLM 返回的 JSON：
    1. 去掉 markdown ```json``` 包裹
    2. 逐字符扫描，修复字符串值内的裸换行/控制字符（豆包常见问题）
    """
    text = text.strip()
    if text.startswith("```"):
        parts = text.split("```")
        text = parts[1] if len(parts) > 1 else text
        if text.startswith("json"):
            text = text[4:]
    text = text.strip()

    # 逐字符修复：在 JSON 字符串值内把裸换行换成 \n 转义
    result = []
    in_string = False
    escape_next = False
    for ch in text:
        if escape_next:
            result.append(ch)
            escape_next = False
            continue
        if ch == '\\' and in_string:
            result.append(ch)
            escape_next = True
            continue
        if ch == '"':
            in_string = not in_string
            result.append(ch)
            continue
        if in_string:
            if ch == '\n':
                result.append('\\n')
            elif ch == '\r':
                pass  # 跳过 \r，\r\n 的 \n 已处理
            elif ch == '\t':
                result.append('\\t')
            elif ord(ch) < 0x20:
                pass  # 其他控制字符丢弃
            else:
                result.append(ch)
        else:
            result.append(ch)

    return ''.join(result)
