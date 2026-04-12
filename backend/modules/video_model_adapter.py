"""
视频模型适配配置。

目标：把“提示词/引用图逻辑”与具体平台能力解耦，避免业务层写死 @ 引用语法。

v2: 引入 VideoAdapter 抽象层，将不同视频模型的 payload 构建逻辑封装到适配器中。
"""

from typing import Dict, List, Any
import asyncio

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
