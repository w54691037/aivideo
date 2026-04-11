"""
视频模型适配配置。

目标：把“提示词/引用图逻辑”与具体平台能力解耦，避免业务层写死 @ 引用语法。
"""

from typing import Dict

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


def uses_inline_at_refs(video_model: str | None) -> bool:
    return get_video_model_profile(video_model)["supports_inline_at_refs"]


def get_storyboard_ref_rules(video_model: str | None, asset_refs: str) -> str:
    if uses_inline_at_refs(video_model):
        return f"""【素材引用规则（Seedance 2.0）- 非常重要】
在 full_prompt 中，每次提到某个角色或场景时，必须在其名称后紧跟 @引用名，格式如下：
{asset_refs}
规则说明：
- 同一个角色在同一个 full_prompt 中出现几次就写几次 @引用名
- @引用名紧跟在对该角色/场景的描述词后面，不要空行
- 例如："Gu Nian @char_001_顾念_正面 walks slowly toward the window"
- 场景只需@一次（通常在开头描述场景时）
- 如果该分镜没有对应的角色图，不加@"""

    return """【素材引用规则（Wan 2.2）- 非常重要】
- 不要在 full_prompt 中写 @图片名 / @素材名 / 文件名
- 提示词只负责镜头叙事与动作表达
- 素材引用将由系统在 API 请求体里通过 input.img_url（首帧图）注入"""


def get_v2_reference_hint(video_model: str | None) -> str:
    if uses_inline_at_refs(video_model):
        return "不要手写素材文件名，系统会在复制阶段自动追加 @ 引用名。"
    return "不要使用 @引用 语法，系统会在复制阶段输出 input.img_url 请求体。"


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
