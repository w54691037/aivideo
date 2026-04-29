"""VolcEngine Signature V4 签名工具（小云雀 API 鉴权）"""

import hashlib
import hmac
import re
from datetime import datetime, timezone
from urllib.parse import urlparse, quote


def _sha256_hex(payload: str) -> str:
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def _hmac_sha256(key: bytes, msg: str) -> bytes:
    return hmac.new(key, msg.encode("utf-8"), hashlib.sha256).digest()


def _normalize_header_key(key: str) -> str:
    return "-".join(w.capitalize() for w in re.split(r"[-\s]", key.strip()))


def _signed_headers(headers: dict) -> str:
    return ";".join(sorted(k.lower() for k in headers))


def _canonical_headers(headers: dict) -> str:
    pairs = []
    for k in sorted(headers.keys(), key=str.lower):
        pairs.append(f"{k.lower()}:{headers[k].strip()}")
    return "\n".join(pairs) + "\n"


def _uri_encode(path: str) -> str:
    segments = []
    for seg in path.split("/"):
        segments.append(quote(seg, safe="~"))
    return "/".join(segments) if path else "/"


def _canonical_query_string(params: dict) -> str:
    if not params:
        return ""
    pairs = []
    for k in sorted(params.keys()):
        pairs.append(f"{quote(k, safe='')}={quote(params[k], safe='')}")
    return "&".join(pairs)


def build_volcengine_signed_request(
    method: str,
    url: str,
    headers: dict,
    body_string: str,          # 预序列化的 JSON 字符串，不传 dict
    access_key_id: str,
    secret_access_key: str,
    region: str = "cn-north-1",
    service: str = "cv",
) -> dict:
    """为请求添加 VolcEngine Signature V4 签名并返回完整的 headers。
    body_string 必须是预序列化的 JSON 字符串，确保签名 hash 与实际发送的 body 完全一致。"""
    import logging as _lg
    _log = _lg.getLogger(__name__)
    parsed = urlparse(url)
    # 当前时间
    now = datetime.now(timezone.utc)
    amz_date = now.strftime("%Y%m%dT%H%M%SZ")
    date_stamp = now.strftime("%Y%m%d")

    hashed_payload = _sha256_hex(body_string)

    # 合并 headers
    signed_headers_dict = {
        "Host": parsed.hostname or "",
        "Content-Type": "application/json",
        "X-Date": amz_date,
        "X-Content-Sha256": hashed_payload,
    }
    signed_headers_dict.update(headers)
    # 移除空值和无用 header
    signed_headers_dict = {
        k: v
        for k, v in signed_headers_dict.items()
        if v and k.lower() not in ("authorization",)
    }

    # Canonical Request
    canonical_uri = _uri_encode(parsed.path or "/")
    canonical_qs = _canonical_query_string(
        {k: v for k, v in [p.split("=", 1) for p in (parsed.query or "").split("&") if p]}
    )
    canonical_headers_str = _canonical_headers(signed_headers_dict)
    signed_headers_str = _signed_headers(signed_headers_dict)

    canonical_request = (
        method.upper()
        + "\n"
        + canonical_uri
        + "\n"
        + canonical_qs
        + "\n"
        + canonical_headers_str
        + "\n"
        + signed_headers_str
        + "\n"
        + hashed_payload
    )

    # String to Sign
    algorithm = "HMAC-SHA256"
    credential_scope = f"{date_stamp}/{region}/{service}/request"
    string_to_sign = (
        algorithm
        + "\n"
        + amz_date
        + "\n"
        + credential_scope
        + "\n"
        + _sha256_hex(canonical_request)
    )

    # Signing Key
    k_secret = secret_access_key.encode("utf-8")
    k_date = _hmac_sha256(k_secret, date_stamp)
    k_region = _hmac_sha256(k_date, region)
    k_service = _hmac_sha256(k_region, service)
    k_signing = _hmac_sha256(k_service, "request")

    signature = hmac.new(k_signing, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()

    authorization = (
        f"{algorithm} Credential={access_key_id}/{credential_scope}, "
        f"SignedHeaders={signed_headers_str}, Signature={signature}"
    )

    result_headers = dict(signed_headers_dict)
    result_headers["Authorization"] = authorization
    result_headers["X-Date"] = amz_date
    result_headers["X-Content-Sha256"] = hashed_payload

    # debug 日志
    ak_masked = access_key_id[:4] + "****" if len(access_key_id) > 4 else "****"
    _log.info(f"[volcengine_sign] url={url}")
    _log.info(f"[volcengine_sign] method={method} ak={ak_masked} region={region} service={service}")
    _log.info(f"[volcengine_sign] amz_date={amz_date} date_stamp={date_stamp}")
    _log.info(f"[volcengine_sign] hashed_payload={hashed_payload[:20]}...")
    _log.info(f"[volcengine_sign] canonical_uri='{canonical_uri}' canonical_qs='{canonical_qs}'")
    _log.info(f"[volcengine_sign] canonical_headers={repr(canonical_headers_str[:200])}")
    _log.info(f"[volcengine_sign] signed_headers_str='{signed_headers_str}'")
    _log.info(f"[volcengine_sign] canonical_request(preview)=\n{canonical_request[:500]}")
    _log.info(f"[volcengine_sign] string_to_sign(preview)=\n{string_to_sign[:500]}")
    _log.info(f"[volcengine_sign] credential_scope={credential_scope}")
    _log.info(f"[volcengine_sign] authorization={authorization}")
    return result_headers
