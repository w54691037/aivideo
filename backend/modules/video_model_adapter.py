"""
视频模型适配配置。

目标：把“提示词/引用图逻辑”与具体平台能力解耦，避免业务层写死 @ 引用语法。

v2: 引入 VideoAdapter 抽象层，将不同视频模型的 payload 构建逻辑封装到适配器中。
"""

from typing import Dict, List, Any
import asyncio
import base64
from urllib.parse import urlparse

DEFAULT_VIDEO_MODEL = "seedance2.0"
DEFAULT_OUTPUT_ASPECT = "16:9"

OUTPUT_ASPECT_PROFILES: Dict[str, dict] = {
    "16:9": {
        "key": "16:9",
        "label": "16:9 横屏",
        "resolution": "1920x1080",
        "resolution_label": "1080P",
        "image_width": 1344,
        "image_height": 768,
        "prompt_hint": "统一横屏构图，画幅固定为16:9（1920x1080），所有镜头保持一致。",
    },
    "9:16": {
        "key": "9:16",
        "label": "9:16 竖屏",
        "resolution": "1080x1920",
        "resolution_label": "1080P",
        "image_width": 768,
        "image_height": 1344,
        "prompt_hint": "统一竖屏构图，画幅固定为9:16（1080x1920），所有镜头保持一致。",
    },
}

VIDEO_MODEL_PROFILES: Dict[str, dict] = {
    "seedance2.0": {
        "key": "seedance2.0",
        "label": "Seedance 2.0",
        "prompt_mode": "inline_at_refs",
        "supports_inline_at_refs": True,
        "supports_structured_image_params": False,
        "description": "通过 @图片名 在提示词内锁定素材",
    },
    "wan2.2": {
        "key": "wan2.2",
        "label": "Wan 2.2",
        "prompt_mode": "structured_image_params",
        "supports_inline_at_refs": False,
        "supports_structured_image_params": True,
        "description": "通过 img_url（首帧）结构化参数引用素材",
    },
    "generic": {
        "key": "generic",
        "label": "中转（grok-video）",
        "prompt_mode": "flat_images",
        "supports_inline_at_refs": False,
        "supports_structured_image_params": True,
        "stream": False,
        "description": "中转 API，扁平 body：images 数组 + prompt + aspect_ratio，提交后轮询获取结果",
    },
    "ltx2.3": {
        "key": "ltx2.3",
        "label": "LTX 2.3",
        "prompt_mode": "entity_images",
        "supports_inline_at_refs": False,
        "supports_structured_image_params": False,
        "description": "自建服务，多图 + entity 声明传入",
    },
    "volcengine": {
        "key": "volcengine",
        "label": "小云雀（即梦AI Agent 2.0）",
        "prompt_mode": "url_list",
        "supports_inline_at_refs": False,
        "supports_structured_image_params": True,
        "stream": False,
        "description": "火山引擎即梦AI，img_url_list 传图，签名鉴权，提交后轮询获取结果",
    },
}


def normalize_video_model(video_model: str | None) -> str:
    model = (video_model or "").strip().lower()
    if not model:
        return DEFAULT_VIDEO_MODEL
    if model in VIDEO_MODEL_PROFILES:
        return model
    if "wan" in model:
        return "wan2.2"
    if "seedance" in model:
        return "seedance2.0"
    if "ltx" in model:
        return "ltx2.3"
    return DEFAULT_VIDEO_MODEL


def get_video_model_profile(video_model: str | None) -> dict:
    key = normalize_video_model(video_model)
    return VIDEO_MODEL_PROFILES[key]


def normalize_output_aspect(output_aspect: str | None) -> str:
    aspect = (output_aspect or "").strip()
    if aspect in OUTPUT_ASPECT_PROFILES:
        return aspect
    if aspect in ["16：9", "16 / 9"]:
        return "16:9"
    if aspect in ["9：16", "9 / 16"]:
        return "9:16"
    return DEFAULT_OUTPUT_ASPECT


def get_output_aspect_profile(output_aspect: str | None) -> dict:
    key = normalize_output_aspect(output_aspect)
    return OUTPUT_ASPECT_PROFILES[key]


def get_output_aspect_desc(output_aspect: str | None) -> str:
    profile = get_output_aspect_profile(output_aspect)
    return f"{profile['label']}（{profile['resolution']}）"


def get_output_aspect_image_size(output_aspect: str | None) -> tuple[int, int]:
    profile = get_output_aspect_profile(output_aspect)
    return int(profile["image_width"]), int(profile["image_height"])


# ============================================================================
# VideoAdapter 抽象层
# ============================================================================

class BaseVideoAdapter:
    """视频适配器基类"""

    def __init__(self, model_key: str, profile: dict):
        self.model_key = model_key
        self.profile = profile

    async def build_payload(self, prompt: str, ref_images: List[dict],
                          payload_model_id: str, aspect_label: str, **kwargs) -> dict:
        """构建API请求payload"""
        raise NotImplementedError

    def get_reference_rules(self, asset_refs: str) -> str:
        """获取素材引用规则说明"""
        raise NotImplementedError

    def get_reference_hint(self) -> str:
        """获取引用提示"""
        raise NotImplementedError


def _public_image_url(ref: dict, public_base_url: str = "") -> str:
    """Return an externally reachable image URL when a public base is configured."""
    url = str((ref or {}).get("resolvedUrl") or (ref or {}).get("url") or "").strip()
    public_base = str(public_base_url or "").strip().rstrip("/")
    if not public_base:
        return url

    local_url = str((ref or {}).get("url") or "").strip()
    if local_url.startswith("/images/"):
        return f"{public_base}{local_url}"

    parsed = urlparse(url)
    if parsed.hostname in {"localhost", "127.0.0.1"} and parsed.path.startswith("/images/"):
        suffix = parsed.path
        if parsed.query:
            suffix = f"{suffix}?{parsed.query}"
        return f"{public_base}{suffix}"
    return url


class SeedanceAdapter(BaseVideoAdapter):
    """Seedance 2.0 适配器：使用 @图片名 内联引用"""

    async def build_payload(self, prompt: str, ref_images: List[dict],
                          payload_model_id: str, aspect_label: str, **kwargs) -> dict:
        at_refs = " ".join(f"@{r['filename']}" for r in ref_images if r.get("filename"))
        full_prompt = f"{prompt}\n{at_refs}".strip() if at_refs else prompt
        return {
            "model": payload_model_id or "seedance2.0",
            "input": {"prompt": full_prompt},
            "parameters": {"resolution": aspect_label, "prompt_extend": True},
        }

    def get_reference_rules(self, asset_refs: str) -> str:
        return f"""【素材引用规则（Seedance 2.0）- 非常重要】
在 full_prompt 中，每次提到某个角色或场景时，必须在其名称后紧跟 @引用名，格式如下：
{asset_refs}
规则说明：
- 同一个角色在同一个 full_prompt 中出现几次就写几次 @引用名
- @引用名紧跟在对该角色/场景的描述词后面，不要空行
- 例如："Gu Nian @char_001_顾念_正面 walks slowly toward the window"
- 场景只需@一次（通常在开头描述场景时）
- 如果该分镜没有对应的角色图，不加@"""

    def get_reference_hint(self) -> str:
        return "不要手写素材文件名，系统会在复制阶段自动追加 @ 引用名。"


class WanAdapter(BaseVideoAdapter):
    """Wan 2.2 适配器：使用 img_url 结构化参数"""

    async def build_payload(self, prompt: str, ref_images: List[dict],
                          payload_model_id: str, aspect_label: str,
                          image_processor=None) -> dict:
        """构建Wan 2.2 payload，需要将主参考图转换为data URI。

        image_processor: 可调用对象，接收URL返回data URI字符串。如果未提供，
                         尝试从modules.video_service导入url_to_data_uri。
        """
        # 选择主参考图：优先场景图，否则第一个
        primary = next(
            (r for r in ref_images if r.get("kind") == "scene"),
            ref_images[0] if ref_images else None,
        )
        if not primary:
            raise ValueError("缺少首帧参考图")

        url = primary.get("url")
        if not url:
            raise ValueError("参考图缺少URL")

        # 转换URL为data URI
        if image_processor is None:
            # 延迟导入，避免循环依赖
            from modules.video_service import url_to_data_uri
            image_processor = url_to_data_uri

        data_uri = await image_processor(url)

        # 使用同步方法构建payload
        return self.build_payload_sync(prompt, data_uri, payload_model_id, aspect_label)

    def build_payload_sync(self, prompt: str, primary_image_data_uri: str,
                         payload_model_id: str, aspect_label: str) -> dict:
        """同步版本，接收已经转换好的 data URI"""
        return {
            "model": payload_model_id or "wan2.2-i2v-plus",
            "input": {"prompt": prompt, "img_url": primary_image_data_uri},
            "parameters": {"resolution": aspect_label, "prompt_extend": True},
        }

    def get_reference_rules(self, asset_refs: str) -> str:
        return """【素材引用规则（Wan 2.2）- 非常重要】
- 不要在 full_prompt 中写 @图片名 / @素材名 / 文件名
- 提示词只负责镜头叙事与动作表达
- 素材引用将由系统在 API 请求体里通过 input.img_url（首帧图）注入"""

    def get_reference_hint(self) -> str:
        return "不要使用 @引用 语法，系统会在复制阶段输出 input.img_url 请求体。"


class GenericVideoAdapter(BaseVideoAdapter):
    """中转适配器：扁平 body（images 数组 + prompt + aspect_ratio），提交后轮询获取结果"""

    async def build_payload(self, prompt: str, ref_images: List[dict],
                          payload_model_id: str, aspect_label: str,
                          image_processor=None, output_aspect: str = "", **kwargs) -> dict:
        import logging as _lg
        _lg.getLogger(__name__).info(f"[adapter] prompt入参({len(prompt)}字)前200={str(prompt)[:200]}")

        public_base_url = kwargs.get("public_base_url") or ""

        # 收集参考图 URL 列表（直接传 URL，不做 data URI 转换）
        valid = [r for r in ref_images if r.get("url") or r.get("resolvedUrl")]
        images = []
        for ref in valid:
            img_url = _public_image_url(ref, public_base_url)
            images.append(img_url)

        # 构建提示词：加上参考图描述前缀
        prompt_text = (prompt or "").strip()
        if valid:
            desc_lines = []
            for i, ref in enumerate(valid, 1):
                kind_label = "角色" if ref.get("kind") == "character" else "场景"
                desc = ref.get("label") or ref.get("filename") or f"参考图{i}"
                desc_lines.append(f"【参考图{i}: {kind_label}·{desc}】")
            prompt_text = f"{''.join(desc_lines)}\n{prompt_text}"
            for i in range(1, len(valid) + 1):
                tag = f"@图{i}"
                if tag not in prompt_text:
                    prompt_text += f" {tag}"

        _lg.getLogger(__name__).info(f"[adapter] 最终prompt_text({len(prompt_text)}字)前300={prompt_text[:300]}")

        # 扁平 body：符合文档要求
        body = {
            "model": payload_model_id,
            "prompt": prompt_text.strip(),
            "images": images,
        }
        if output_aspect:
            body["aspect_ratio"] = output_aspect
        if aspect_label:
            body["size"] = aspect_label

        return body

    def get_reference_rules(self, asset_refs: str) -> str:
        return """【素材引用规则（中转 grok-video）】
- 多张参考图通过 images 数组传入 URL，系统自动处理
- 每张图前会自动标注 【参考图N: 角色/场景·名称】，帮助模型理解每张图的用途
- 提示词里用 @图1、@图2 指定各图的角色动作
- 例如："@图1 走向窗边，@图2 站在门口"
- 不要手写文件名或 @文件名 格式"""

    def get_reference_hint(self) -> str:
        return "系统会自动标注每张参考图的角色/场景信息。用 @图1、@图2 在提示词里指定各参考图的角色动作。"


class VolcengineVideoAdapter(BaseVideoAdapter):
    """小云雀（即梦AI Agent 2.0）：img_url_list + req_key + 签名鉴权，提交后轮询"""

    async def build_payload(self, prompt: str, ref_images: List[dict],
                            payload_model_id: str, aspect_label: str,
                            image_processor=None, output_aspect: str = "", **kwargs) -> dict:
        import logging as _lg
        _lg.getLogger(__name__).info(f"[volcengine] prompt入参({len(prompt)}字)前200={str(prompt)[:200]}")

        # 始终使用 data URI，避免 VolcEngine API 网关下载公网图片超时（504）
        valid = [r for r in ref_images if r.get("url") or r.get("resolvedUrl")]
        img_url_list = []
        for ref in valid:
            img_url = ref.get("url") or ref.get("resolvedUrl") or ""
            if image_processor:
                try:
                    data_uri = await image_processor(img_url)
                    img_url_list.append(data_uri)
                    _lg.getLogger(__name__).info(f"[volcengine] 图片已转 data URI: {img_url[:60]}...")
                except Exception as e:
                    _lg.getLogger(__name__).warning(f"[volcengine] 图片转 data URI 失败: {e}")
                    img_url_list.append(img_url)
            else:
                img_url_list.append(img_url)

        _lg.getLogger(__name__).info(f"[volcengine] img_url_list 数量={len(img_url_list)}"
                                     f" data URI={sum(1 for u in img_url_list if u.startswith('data:'))}")

        # 画幅
        ratio = output_aspect or ""
        if ratio not in ("16:9", "9:16", "4:3", "3:4"):
            ratio = "16:9"

        req_key = payload_model_id or "pippit_iv2v_v20_cvtob_with_vinput"

        return {
            "req_key": req_key,
            "prompt": prompt.strip(),
            "img_url_list": img_url_list,
            "ratio": ratio,
        }
    def get_reference_rules(self, asset_refs: str) -> str:
        return """【素材引用规则（小云雀即梦AI）】
- 参考图通过 img_url_list 数组传入 URL
- 提示词描述角色动作即可，模型自动理解多图内容
- 图片 URL 需要公网可访问"""

    def get_reference_hint(self) -> str:
        return "参考图 URL 需公网可访问。提示词里描述各角色的动作即可。"


LTX_DEFAULT_NEGATIVE = (
    "多余的手,多余的手指,多余的手臂,多余的脸,多余的嘴,双嘴,双脸,"
    "嘴长在身体上,脸部错位,五官错位,身体融合,多人身体粘连,肢体穿插,"
    "畸形手,错误手指数量,人物身份混乱,角色混合,多人融合,换脸,闪烁,"
    "跳帧,模糊,低清晰度,画风混乱,AI artifacts"
)


class LtxAdapter(BaseVideoAdapter):
    """LTX 2.3 适配器：直连自建服务，prompt + images(data URI) + width/height"""

    _RESOLUTION_MAP = {
        ("9:16", "720P"):  (720,  1280),
        ("9:16", "1080P"): (1080, 1920),
        ("16:9", "720P"):  (1280, 720),
        ("16:9", "1080P"): (1920, 1080),
    }

    async def build_payload(self, prompt: str, ref_images: List[dict],
                           payload_model_id: str, aspect_label: str,
                           image_processor=None, **kwargs) -> dict:
        images: list[str] = []
        for img in ref_images:
            url = img.get("url") or img.get("resolvedUrl") or ""
            if not url:
                continue
            data_uri = await image_processor(url) if image_processor else url
            images.append(data_uri)

        output_aspect = kwargs.get("output_aspect") or "9:16"
        width, height = self._RESOLUTION_MAP.get(
            (output_aspect, aspect_label),
            (720, 1280),
        )

        return {
            "prompt": prompt,
            "negative_prompt": LTX_DEFAULT_NEGATIVE,
            "images": images,
            "width": width,
            "height": height,
        }

    def get_reference_rules(self, asset_refs: str) -> str:
        return ""

    def get_reference_hint(self) -> str:
        return "系统自动将参考图以 data URI 传入自定义服务。"


# 适配器注册表
_ADAPTER_REGISTRY: Dict[str, BaseVideoAdapter] = {}


def _init_adapters():
    """初始化适配器注册表"""
    global _ADAPTER_REGISTRY
    for model_key, profile in VIDEO_MODEL_PROFILES.items():
        if model_key == "seedance2.0":
            adapter = SeedanceAdapter(model_key, profile)
        elif model_key == "wan2.2":
            adapter = WanAdapter(model_key, profile)
        elif model_key == "generic":
            adapter = GenericVideoAdapter(model_key, profile)
        elif model_key == "ltx2.3":
            adapter = LtxAdapter(model_key, profile)
        elif model_key == "volcengine":
            adapter = VolcengineVideoAdapter(model_key, profile)
        else:
            # 默认回退到 Seedance 适配器
            adapter = SeedanceAdapter(model_key, profile)
        _ADAPTER_REGISTRY[model_key] = adapter


# 延迟初始化
def _get_adapter(model_key: str) -> BaseVideoAdapter:
    """获取视频适配器实例"""
    if not _ADAPTER_REGISTRY:
        _init_adapters()

    normalized_key = normalize_video_model(model_key)
    if normalized_key not in _ADAPTER_REGISTRY:
        # 默认使用 Seedance 适配器
        normalized_key = "seedance2.0"

    return _ADAPTER_REGISTRY[normalized_key]


def get_video_adapter(video_model: str | None) -> BaseVideoAdapter:
    """获取视频适配器（公共接口）"""
    return _get_adapter(video_model)


# ============================================================================
# 向后兼容的包装函数
# ============================================================================

# 这些函数保持现有接口不变，内部使用适配器

def uses_inline_at_refs(video_model: str | None) -> bool:
    adapter = get_video_adapter(video_model)
    return isinstance(adapter, SeedanceAdapter)


def get_storyboard_ref_rules(video_model: str | None, asset_refs: str) -> str:
    adapter = get_video_adapter(video_model)
    return adapter.get_reference_rules(asset_refs)


def get_v2_reference_hint(video_model: str | None) -> str:
    adapter = get_video_adapter(video_model)
    return adapter.get_reference_hint()
