from fastapi import FastAPI, HTTPException, UploadFile, File
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from typing import Optional
import re
import os, shutil
import asyncio
import base64
import json
import mimetypes
from datetime import datetime
from pathlib import Path
from urllib.parse import urlparse
import uuid

from modules.story import generate_story, continue_story
from modules.extractor import extract_assets, extract_increment_assets
from modules.prompt_gen import generate_image_prompts, regenerate_single_prompt
from modules.storyboard import generate_storyboard, regenerate_storyboard_item
from modules.style_manager import get_image_style, get_video_style, DEFAULT_STYLE
from modules.video_model_adapter import (
    DEFAULT_VIDEO_MODEL,
    DEFAULT_OUTPUT_ASPECT,
    VIDEO_MODEL_PROFILES,
    normalize_video_model,
    normalize_output_aspect,
    get_output_aspect_desc,
    get_output_aspect_image_size,
    get_v2_reference_hint,
    get_storyboard_ref_rules,
)
from modules.folder_manager import sync_asset_folders, get_folder_structure
from modules.file_manager import (
    list_projects, create_project, get_project_data,
    save_project_data, list_project_images, save_image, delete_project,
    _stem_to_slot,
)

app = FastAPI(title="漫剧AI工作室", version="2.4.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

PROJECTS_DIR = Path("../projects")
PROJECTS_DIR.mkdir(exist_ok=True)
app.mount("/images", StaticFiles(directory=str(PROJECTS_DIR)), name="images")

TEMPLATES_DIR = Path(__file__).parent / "templates"
TEMPLATES_DIR.mkdir(exist_ok=True)

# ── 分镜生成 V2 提示词常量 ──
STORYBOARD_SYSTEM_V2 = """你是专业漫剧分镜导演，擅长将剧本转化为精准的视频分镜提示词。

你必须严格遵守以下提示词写作规则：
{template_content}

输出格式要求：
- 提示词用中文写成一段连贯的镜头语言，像导演在给摄影师说戏
- 全文必须使用中文，不要夹杂英文单词、英文缩写和英文标点
- 即使模板规则中出现英文术语，最终输出也要改写为中文表达
- 不要分项填表，不要用标签，写成自然流动的段落
- 严格按照规则的要素顺序，核心表达放最前
- 情绪翻译成具体身体语言，不写形容词
- 不写负面提示词，用正向精确描述来约束
- 镜头运动必须说清楚叙事意图
- 参考图已锁定的外貌造型不重复描述
- 每格都要明确写出：可听见的人声台词（至少一句，用「」标注）、环境音、特效音
- 严禁写背景音乐/配乐/BGM/纯音乐；即使模板中提到音乐，也必须改写为台词、环境音和特效音"""

GLOBAL_BASE_EXTRACT_PROMPT = """请从以下剧本内容中提取「全局基底」。

全局基底是所有分镜镜头共享的背景设定，包含：
- 时代或世界观背景（如：现代都市、架空仙侠、近未来科幻）
- 主要环境气候特征（如：江南梅雨季、北方干燥冬日）
- 整体光线基调（如：多用自然侧光、室内暖光为主）
- 整体色调风格（如：低饱和莫兰迪、高对比霓虹）

要求：写成一段简洁的中文描述，100字以内，不加标题，不分项，直接输出描述文字。

剧本内容（节选）：
{story_text}"""

STORYBOARD_PROMPT_V2 = """全局基底（所有镜头共用，每个镜头提示词里不要重复这些内容）：
{global_base}

当前提示词模板：【{template_name}】
目标视频模型：{video_model_label}
素材引用规则：{model_reference_hint}
统一输出画幅：{output_aspect_desc}

剧本章节内容：
{story_text}

已确认角色（参考图锁定外貌造型，提示词里不重复描述外貌和服装）：
{characters}

已确认场景：
{scenes}

请为这段剧本生成分镜，每个关键剧情节点生成一格。要求：
1. 每格提示词严格按照【{template_name}】的规则，写成一段连贯的导演语言
2. 核心表达放最前且篇幅最大，情绪翻译成身体语言，镜头运动绑定叙事意图
3. 不重复全局基底已描述的内容，不重复参考图已锁定的外貌
4. 全片统一采用{output_aspect_desc}构图，每格都要体现该画幅约束
5. 每格200-400字，且必须全中文
6. 每格必须包含：至少一句台词（「」包裹）+ 人声表现 + 环境音 + 特效音，且不得出现背景音乐/配乐/BGM

输出JSON（只输出JSON，不要任何说明）：
{{
  "frames": [
    {{
      "id": "frame_001",
      "sequence": 1,
      "chapter": "章节名称",
      "scene_description": "给创作者看的场景说明，30字以内",
      "video_prompt": "完整视频提示词，中文，连贯导演语言，200-400字，包含统一画幅、人物台词、人声、环境音、特效音，且不含背景音乐",
      "duration": "建议时长，如：5-7秒",
      "characters_involved": ["角色id"],
      "scene_id": "场景id或空字符串"
    }}
  ]
}}"""


def get_project_settings(project_id: str) -> dict:
    data = get_project_data(project_id) or {}
    ps = data.get("project_settings", {})
    return {
        "world_setting": ps.get("world_setting", ""),
        "visual_style": ps.get("visual_style", ""),
        "sound_style": ps.get("sound_style", ""),
        "character_setting": ps.get("character_setting", ""),
    }


def get_model_config(project_id: str, fallback_key: str = "") -> dict:
    data = get_project_data(project_id) or {}
    mc = data.get("model_config", {})
    return {
        "api_key": mc.get("api_key") or fallback_key,
        "provider": mc.get("provider") or None,
        "model_name": mc.get("model_name") or None,
    }


def get_project_video_model(project_id: str) -> str:
    data = get_project_data(project_id) or {}
    return normalize_video_model(data.get("video_model"))


def get_project_output_aspect(project_id: str) -> str:
    data = get_project_data(project_id) or {}
    sb_settings = data.get("storyboard_settings", {}) if isinstance(data, dict) else {}
    return normalize_output_aspect(sb_settings.get("output_aspect") or DEFAULT_OUTPUT_ASPECT)


def get_project_image_size(project_id: str) -> tuple[int, int, str]:
    output_aspect = get_project_output_aspect(project_id)
    width, height = get_output_aspect_image_size(output_aspect)
    return width, height, output_aspect


def _safe_filename_part(text: str, fallback: str = "video") -> str:
    part = re.sub(r"[^\w\u4e00-\u9fa5-]+", "_", (text or "").strip())
    part = re.sub(r"_+", "_", part).strip("_")
    return part or fallback


def _extract_urls_from_obj(obj) -> list[str]:
    urls: list[str] = []
    if isinstance(obj, dict):
        for _k, v in obj.items():
            urls.extend(_extract_urls_from_obj(v))
    elif isinstance(obj, list):
        for item in obj:
            urls.extend(_extract_urls_from_obj(item))
    elif isinstance(obj, str):
        s = obj.strip()
        if s.startswith("http://") or s.startswith("https://"):
            urls.append(s)
    return urls


def _extract_video_url_from_text(source_text: str) -> str:
    txt = (source_text or "").strip()
    if not txt:
        return ""

    if txt.startswith("http://") or txt.startswith("https://"):
        return txt

    try:
        import json as _json
        data = _json.loads(txt)
        urls = _extract_urls_from_obj(data)
        if urls:
            video_like = [
                u for u in urls
                if re.search(r"\.(mp4|mov|webm|mkv)(\?|$)", u, re.IGNORECASE)
            ]
            return video_like[0] if video_like else urls[0]
    except Exception:
        pass

    urls = re.findall(r"https?://[^\s\"'<>]+", txt, flags=re.IGNORECASE)
    if not urls:
        return ""
    video_like = [
        u for u in urls
        if re.search(r"\.(mp4|mov|webm|mkv)(\?|$)", u, re.IGNORECASE)
    ]
    return video_like[0] if video_like else urls[0]


def _guess_video_ext(url: str, content_type: str = "") -> str:
    ct = (content_type or "").lower()
    if "webm" in ct:
        return ".webm"
    if "quicktime" in ct:
        return ".mov"
    if "x-matroska" in ct:
        return ".mkv"
    if "mp4" in ct:
        return ".mp4"

    try:
        path = urlparse(url).path or ""
    except Exception:
        path = ""
    m = re.search(r"\.(mp4|mov|webm|mkv)$", path, flags=re.IGNORECASE)
    if m:
        return "." + m.group(1).lower()
    return ".mp4"


def _strip_inline_refs(text: str) -> str:
    return re.sub(r"@[\w.\-_\u4e00-\u9fa5]+", "", (text or "")).strip()


def _normalize_prompt_with_aspect(prompt: str, output_aspect: str) -> str:
    p = re.sub(r"[ \t]{2,}", " ", (prompt or "")).strip()
    if output_aspect == "9:16":
        line = "画幅要求：统一竖屏构图，固定为9:16（1080x1920）。"
    else:
        line = "画幅要求：统一横屏构图，固定为16:9（1920x1080）。"
    if "16:9" in p or "9:16" in p:
        return p
    return f"{p}\n{line}" if p else line


def _safe_asset_name(text: str, fallback: str = "asset") -> str:
    v = (text or "").replace("/", "_").replace("\\", "_").replace(" ", "_").strip("_")
    return v or fallback


def _get_image_slot_url(images: dict, category: str, item_id: str, slot: str = "main") -> str:
    """
    修复问题10：images 结构已统一为 { slot: url }，直接按 slot 取值。
    """
    slots = (images or {}).get(category, {}).get(item_id) or {}
    if isinstance(slots, str):
        return slots if slot == "main" else ""
    if isinstance(slots, dict):
        # 直接命中
        if slot in slots:
            return slots[slot]
        # 兼容旧结构 { views: { slot: url } }
        views = slots.get("views") or {}
        if isinstance(views, dict) and slot in views:
            return views[slot]
    return ""


def _pick_scene_main_url(images: dict, scene_id: str) -> str:
    main = _get_image_slot_url(images, "scenes", scene_id, "main")
    if main:
        return main
    slots = (images or {}).get("scenes", {}).get(scene_id) or {}
    if isinstance(slots, dict):
        # 取第一个非 views 的值
        for k, v in slots.items():
            if k != "views" and isinstance(v, str) and v:
                return v
        views = slots.get("views") or {}
        if isinstance(views, dict):
            for v in views.values():
                if isinstance(v, str) and v:
                    return v
    return ""


async def _url_to_data_uri(url: str) -> str:
    u = (url or "").strip()
    if not u:
        raise HTTPException(400, "缺少参考图 URL")

    content = b""
    mime = ""
    if u.startswith("/images/"):
        rel = u[len("/images/"):]
        local_path = (PROJECTS_DIR / rel).resolve()
        base_dir = PROJECTS_DIR.resolve()
        if not str(local_path).startswith(str(base_dir)):
            raise HTTPException(400, "参考图路径非法")
        if not local_path.exists():
            raise HTTPException(400, f"参考图不存在：{u}")
        content = local_path.read_bytes()
        mime = mimetypes.guess_type(str(local_path))[0] or ""
    elif u.startswith("http://") or u.startswith("https://"):
        import httpx
        async with httpx.AsyncClient(timeout=120.0, follow_redirects=True) as client:
            r = await client.get(u)
        if r.status_code >= 400:
            raise HTTPException(502, f"读取参考图失败（HTTP {r.status_code}）")
        content = r.content
        mime = (r.headers.get("content-type") or "").split(";")[0].strip()
        if not mime:
            mime = mimetypes.guess_type(urlparse(u).path or "")[0] or ""
    else:
        raise HTTPException(400, "参考图 URL 格式不支持")

    if not mime:
        mime = "image/png"
    b64 = base64.b64encode(content).decode("ascii")
    return f"data:{mime};base64,{b64}"


def _extract_task_id_from_obj(obj) -> str:
    key_candidates = {"task_id", "taskid", "job_id", "jobid", "request_id", "requestid", "id"}
    if isinstance(obj, dict):
        for k, v in obj.items():
            key = str(k).strip().lower()
            if key in key_candidates and isinstance(v, (str, int)):
                sv = str(v).strip()
                if sv:
                    return sv
        for v in obj.values():
            got = _extract_task_id_from_obj(v)
            if got:
                return got
    elif isinstance(obj, list):
        for it in obj:
            got = _extract_task_id_from_obj(it)
            if got:
                return got
    return ""


def _extract_status_from_obj(obj) -> str:
    status_keys = {"status", "state", "task_status", "taskstate", "phase"}
    if isinstance(obj, dict):
        for k, v in obj.items():
            key = str(k).strip().lower()
            if key in status_keys and isinstance(v, (str, int)):
                s = str(v).strip().lower()
                if s:
                    return s
        for v in obj.values():
            got = _extract_status_from_obj(v)
            if got:
                return got
    elif isinstance(obj, list):
        for it in obj:
            got = _extract_status_from_obj(it)
            if got:
                return got
    return ""


def _status_is_failed(status: str) -> bool:
    s = (status or "").lower()
    return any(x in s for x in ["fail", "error", "cancel", "abort", "reject", "expired"])


def _status_is_finished(status: str) -> bool:
    s = (status or "").lower()
    return any(x in s for x in ["success", "succeed", "done", "complete", "finished"])


def _build_status_url(status_endpoint: str, task_id: str) -> str:
    ep = (status_endpoint or "").strip()
    if not ep:
        return ""
    if "{task_id}" in ep:
        return ep.replace("{task_id}", task_id)
    sep = "&" if "?" in ep else "?"
    return f"{ep}{sep}task_id={task_id}"


def _get_frame_prompt_text(frame: dict) -> str:
    vp = frame.get("video_prompt")
    if isinstance(vp, str):
        return vp
    if isinstance(vp, dict):
        return vp.get("full_prompt") or json.dumps(vp, ensure_ascii=False)
    return ""


def _build_frame_refs(project_id: str, data: dict, frame: dict) -> dict:
    assets = data.get("assets") or {}
    images = list_project_images(project_id)
    locks = data.get("image_locks") or {}
    char_locks = locks.get("characters") or {}
    scene_locks = locks.get("scenes") or {}
    char_by_id = {c.get("id"): c for c in (assets.get("characters") or [])}
    scene_by_id = {s.get("id"): s for s in (assets.get("scenes") or [])}
    lock_view_labels = {"main": "主参考", "front": "正面", "side": "侧面", "back": "背面"}

    char_refs = []
    missing_chars = []
    for cid in frame.get("characters_involved") or []:
        slot = (char_locks.get(cid) or "").strip()
        cobj = char_by_id.get(cid) or {}
        cname = cobj.get("name") or cid
        if not slot:
            missing_chars.append(cname)
            continue
        url = _get_image_slot_url(images, "characters", cid, slot)
        label = lock_view_labels.get(slot, slot)
        if not url:
            missing_chars.append(f"{cname}（已锁定{label}但无图片）")
            continue
        filename = f"{cid}_{_safe_asset_name(cname, cid)}_{label}.png"
        char_refs.append({
            "kind": "character",
            "id": cid,
            "slot": slot,
            "url": url,
            "filename": filename,
            "label": f"{cname}·{label}",
        })

    scene_id = (frame.get("scene_id") or "").strip()
    scene_obj = scene_by_id.get(scene_id) or {}
    scene_name = scene_obj.get("name") or scene_id

    scene_locked = None
    if scene_id and (scene_locks.get(scene_id) == "main"):
        surl = _pick_scene_main_url(images, scene_id)
        if surl:
            scene_locked = {
                "kind": "scene",
                "id": scene_id,
                "slot": "main",
                "url": surl,
                "filename": f"{scene_id}_{_safe_asset_name(scene_name, scene_id)}_场景.png",
                "label": f"场景·{scene_name}",
            }

    scene_auto = None
    if scene_id and not scene_locked:
        surl = _pick_scene_main_url(images, scene_id)
        if surl:
            scene_auto = {
                "kind": "scene",
                "id": scene_id,
                "slot": "main",
                "url": surl,
                "filename": f"{scene_id}_{_safe_asset_name(scene_name, scene_id)}_场景.png",
                "label": f"场景·{scene_name}",
            }

    return {
        "characters": char_refs,
        "missing_chars": missing_chars,
        "scene_locked": scene_locked,
        "scene_auto": scene_auto,
    }


async def _save_video_result_item(
    project_id: str,
    source_url: str,
    frame_id: str = "",
    model: str = "",
    title: str = "",
    auto_download: bool = True,
    task_id: str = "",
):
    """
    修复问题3：下载失败不再抛出异常中断整个请求。
    先保存记录（含 source_url），自动下载失败时只记录错误信息，
    不影响视频记录的写入，用户仍能通过 source_url 手动访问。
    """
    data = get_project_data(project_id) or {}
    item = {
        "id": f"vid_{uuid.uuid4().hex[:10]}",
        "created_at": datetime.now().isoformat(timespec="seconds"),
        "frame_id": (frame_id or "").strip(),
        "model": (model or "").strip(),
        "title": (title or "").strip(),
        "task_id": (task_id or "").strip(),
        "source_url": source_url,
        "downloaded": False,
        "local_url": "",
        "filename": "",
        "size_bytes": 0,
        "download_error": "",
    }

    if auto_download and source_url:
        try:
            import httpx
            videos_dir = PROJECTS_DIR / project_id / "videos"
            videos_dir.mkdir(parents=True, exist_ok=True)
            async with httpx.AsyncClient(timeout=300.0, follow_redirects=True) as client:
                resp = await client.get(source_url)
            if resp.status_code >= 400:
                # 下载失败：记录错误但不抛异常，保留 source_url 供前端直接播放
                item["download_error"] = f"HTTP {resp.status_code}"
            else:
                ext = _guess_video_ext(source_url, resp.headers.get("content-type", ""))
                prefix = _safe_filename_part(title or frame_id or model, "video")
                filename = f"{datetime.now().strftime('%Y%m%d_%H%M%S')}_{prefix}{ext}"
                save_path = videos_dir / filename
                save_path.write_bytes(resp.content)
                item["downloaded"] = True
                item["filename"] = filename
                item["local_url"] = f"/images/{project_id}/videos/{filename}"
                item["size_bytes"] = len(resp.content)
        except Exception as e:
            # 网络错误等：同样只记录，不影响主流程
            item["download_error"] = str(e)

    videos = data.setdefault("video_results", [])
    videos.insert(0, item)
    save_project_data(project_id, data)
    return item


# ── 项目管理 ──
@app.get("/api/projects")
async def get_projects():
    return {"projects": list_projects()}

@app.post("/api/projects")
async def new_project(body: dict):
    name = body.get("name", "").strip()
    if not name:
        raise HTTPException(400, "项目名称不能为空")
    return create_project(name)

@app.delete("/api/projects/{project_id}")
async def remove_project(project_id: str):
    ok = delete_project(project_id)
    if not ok:
        raise HTTPException(404, "项目不存在")
    return {"ok": True}

@app.get("/api/projects/{project_id}")
async def get_project(project_id: str):
    data = get_project_data(project_id)
    if data is None:
        raise HTTPException(404, "项目不存在")
    return data


# ── 上传剧本 ──
def _extract_text_from_file(filename: str, file_bytes: bytes) -> str:
    ext = filename.rsplit(".", 1)[-1].lower()

    if ext == "txt":
        for enc in ("utf-8", "gbk", "gb2312", "utf-16"):
            try:
                return file_bytes.decode(enc)
            except Exception:
                continue
        return file_bytes.decode("utf-8", errors="replace")

    elif ext == "docx":
        import docx, io
        doc = docx.Document(io.BytesIO(file_bytes))
        return "\n".join(p.text for p in doc.paragraphs if p.text.strip())

    elif ext == "pdf":
        import pypdf, io
        reader = pypdf.PdfReader(io.BytesIO(file_bytes))
        pages = []
        for page in reader.pages:
            t = page.extract_text()
            if t:
                pages.append(t)
        return "\n".join(pages)

    else:
        raise HTTPException(400, f"不支持的文件格式：{ext}，请上传 txt / docx / pdf")


CHAPTER_SPLIT_PROMPT = """请将以下剧本内容拆分成章节结构。

要求：
1. 识别章节边界（可能是"第X章"、"第X集"、"Chapter X"、空行分隔段落等各种格式）
2. 如果没有明显章节分割，按故事情节节点自动划分，每章800-3000字
3. 提取整部作品的标题（若原文无标题则根据内容自拟，10字以内）
4. 提取整体简介（2-3句话，100字以内）
5. 识别题材（玄幻/都市/科幻/古风/悬疑/热血/恋爱/末世/其他）

只输出JSON，格式如下：
{
  "title": "作品标题",
  "genre": "题材",
  "synopsis": "简介",
  "chapters": [
    {
      "index": 1,
      "title": "章节标题（无则自拟）",
      "content": "章节完整内容"
    }
  ]
}

剧本内容：
"""

@app.post("/api/story/upload-script")
async def upload_script(
    file: UploadFile = File(...),
    project_name: str = "",
    api_key: str = "",
):
    import json as _json
    from modules.ai_client import chat, clean_json

    file_bytes = await file.read()
    try:
        raw_text = _extract_text_from_file(file.filename or "file.txt", file_bytes)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(400, f"文件解析失败：{str(e)}")

    if not raw_text.strip():
        raise HTTPException(400, "文件内容为空，请检查文件")

    MAX_CHARS = 15000
    truncated = len(raw_text) > MAX_CHARS
    text_for_ai = raw_text[:MAX_CHARS] if truncated else raw_text

    system = "你是专业的剧本编辑，擅长识别各种格式的剧本章节结构。输出必须是合法JSON，不包含任何其他内容。"
    prompt = CHAPTER_SPLIT_PROMPT + text_for_ai

    try:
        ai_text = await chat(api_key, system, prompt, max_tokens=8000)
        story_data = _json.loads(clean_json(ai_text))
    except Exception as e:
        raise HTTPException(500, f"AI 解析失败：{str(e)}")

    chapters = story_data.get("chapters", [])
    if not chapters:
        raise HTTPException(500, "AI 未能识别出任何章节，请检查文件内容")

    title = story_data.get("title", "未命名剧本")
    full_text = f"《{title}》\n\n"
    for ch in sorted(chapters, key=lambda c: c.get("index", 0)):
        ch.setdefault("index", chapters.index(ch) + 1)
        full_text += f"第{ch['index']}章 {ch.get('title','')}\n\n{ch.get('content','')}\n\n"

    story_obj = {
        "title": title,
        "genre": story_data.get("genre", "其他"),
        "synopsis": story_data.get("synopsis", ""),
        "chapters": chapters,
        "full_text": full_text,
        "total_chapters_plan": len(chapters),
        "source": "uploaded",
        "original_filename": file.filename,
        "truncated": truncated,
    }

    name = (project_name.strip() or title)[:40]
    project_meta = create_project(name)
    project_id = project_meta["id"]

    data = get_project_data(project_id) or {}
    data["story"] = story_obj
    data["assets"] = None
    data["storyboard"] = None
    save_project_data(project_id, data)

    return {
        "project": project_meta,
        "story": story_obj,
        "truncated": truncated,
        "chapter_count": len(chapters),
    }


# ── 风格管理 ──
class StyleUpdateRequest(BaseModel):
    project_id: str
    layer: str
    rule: str

@app.post("/api/style/update")
async def update_style(req: StyleUpdateRequest):
    if req.layer not in ["base", "image", "video"]:
        raise HTTPException(400, "layer 必须是 base/image/video")
    data = get_project_data(req.project_id) or {}
    if "style" not in data:
        data["style"] = dict(DEFAULT_STYLE)
    data["style"][req.layer] = req.rule
    save_project_data(req.project_id, data)
    return {"style": data["style"]}

@app.get("/api/style/{project_id}")
async def get_style(project_id: str):
    data = get_project_data(project_id) or {}
    return {"style": data.get("style", dict(DEFAULT_STYLE))}


# ── 提炼剧本 ──
DETECT_PROMPT = """请判断以下文本是「小说」还是「剧本」。

小说特征：有大量叙述性文字、心理描写、场景描写，对话占比较少，第三人称或第一人称叙事。
剧本特征：以场景号开头（如【场景1】INT./EXT.），主要由人物对话和动作指令构成，叙述性文字极少。

只输出一个单词：小说 或 剧本"""

ADAPT_PROMPT = """请将以下章节内容从「小说」格式改编为「影视剧本」格式。

改编规则：
1. 每个场景用【场景N】标题开头，注明室内/室外·时间·地点
2. 保留所有对话，格式为：人物名：（动作/状态）对话内容
3. 场景描述只写镜头能拍到的内容，去掉心理描写和叙述性文字
4. 动作用括号标注：（她走向窗边）
5. 保持原有情节和对话，不要删减关键内容
6. 只输出「改编后的剧本正文」，不要输出"原文/剧本"标题，不要复述原文

章节内容：
{content}

直接输出剧本内容，不要任何说明："""


def _sanitize_adapted_script(text: str) -> str:
    t = (text or "").strip()
    if not t:
        return t

    m_script = re.search(r"(?:^|\n)\s*(?:影视剧本|剧本)(?:部分)?\s*[：:]\s*", t)
    if m_script:
        t = t[m_script.end():].strip()

    scene_markers = ["【场景", "场景1", "场景 1", "INT.", "EXT."]
    first_scene_idx = -1
    for marker in scene_markers:
        idx = t.find(marker)
        if idx != -1 and (first_scene_idx == -1 or idx < first_scene_idx):
            first_scene_idx = idx
    if first_scene_idx > 0 and ("原文" in t[:first_scene_idx] or "小说" in t[:first_scene_idx]):
        t = t[first_scene_idx:].strip()

    return t

class DetectStoryTypeRequest(BaseModel):
    project_id: str
    api_key: str

@app.post("/api/story/detect-type")
async def detect_story_type(req: DetectStoryTypeRequest):
    from modules.ai_client import chat
    data = get_project_data(req.project_id)
    if not data or not data.get("story"):
        raise HTTPException(400, "请先生成或上传剧本")
    mc = get_model_config(req.project_id, req.api_key)
    sample = data["story"].get("full_text", "")[:2000]
    result = await chat(
        mc["api_key"], "你是文学编辑，判断文体类型。只输出「小说」或「剧本」两个字之一。",
        DETECT_PROMPT + "\n\n" + sample,
        max_tokens=10, provider=mc["provider"], model_name=mc["model_name"]
    )
    story_type = "剧本" if "剧本" in result else "小说"
    data["story"]["story_type"] = story_type
    save_project_data(req.project_id, data)
    return {"story_type": story_type}


class AdaptChapterRequest(BaseModel):
    project_id: str
    chapter_index: int
    api_key: str

@app.post("/api/story/adapt-chapter")
async def adapt_chapter(req: AdaptChapterRequest):
    from modules.ai_client import chat
    data = get_project_data(req.project_id)
    if not data or not data.get("story"):
        raise HTTPException(400, "请先生成或上传剧本")
    mc = get_model_config(req.project_id, req.api_key)
    chapters = data["story"].get("chapters", [])
    ch = next((c for c in chapters if c["index"] == req.chapter_index), None)
    if not ch:
        raise HTTPException(404, "章节不存在")

    original_content = ch.get("original_content") or ch.get("content", "")
    prompt = ADAPT_PROMPT.format(content=original_content[:3000])
    adapted = await chat(
        mc["api_key"],
        "你是专业影视剧本改编师，擅长将小说改写为标准影视剧本格式。",
        prompt, max_tokens=4000,
        provider=mc["provider"], model_name=mc["model_name"]
    )

    cleaned_adapted = _sanitize_adapted_script(adapted)
    ch["original_content"] = original_content
    ch["adapted_script"] = cleaned_adapted
    ch["is_adapted"] = True

    save_project_data(req.project_id, data)
    return {"chapter_index": req.chapter_index, "adapted_script": cleaned_adapted}


class AdaptAllChaptersRequest(BaseModel):
    project_id: str
    api_key: str

@app.post("/api/story/adapt-all-chapters")
async def adapt_all_chapters(req: AdaptAllChaptersRequest):
    from modules.ai_client import chat
    data = get_project_data(req.project_id)
    if not data or not data.get("story"):
        raise HTTPException(400, "请先生成或上传剧本")
    mc = get_model_config(req.project_id, req.api_key)
    chapters = data["story"].get("chapters", [])
    results = []
    for ch in chapters:
        if ch.get("is_adapted"):
            results.append({"index": ch["index"], "skipped": True})
            continue
        original_content = ch.get("original_content") or ch.get("content", "")
        prompt = ADAPT_PROMPT.format(content=original_content[:3000])
        try:
            adapted = await chat(
                mc["api_key"],
                "你是专业影视剧本改编师，擅长将小说改写为标准影视剧本格式。",
                prompt, max_tokens=4000,
                provider=mc["provider"], model_name=mc["model_name"]
            )
            cleaned_adapted = _sanitize_adapted_script(adapted)
            ch["original_content"] = original_content
            ch["adapted_script"] = cleaned_adapted
            ch["is_adapted"] = True
            results.append({"index": ch["index"], "ok": True})
        except Exception as e:
            results.append({"index": ch["index"], "ok": False, "error": str(e)})

    save_project_data(req.project_id, data)
    return {"results": results}


# ── 剧本生成 ──
class StoryRequest(BaseModel):
    project_id: str
    genre: str
    theme: str
    outline: str
    chapters: int = 3
    total_chapters: int = 20
    api_key: str

@app.post("/api/story/generate")
async def story_generate(req: StoryRequest):
    data_pre = get_project_data(req.project_id) or {}
    mc = data_pre.get("model_config", {})
    _api_key = mc.get("api_key") or req.api_key
    _provider = mc.get("provider")
    _model = mc.get("model_name")
    ps = get_project_settings(req.project_id)
    result = await generate_story(
        genre=req.genre, theme=req.theme, outline=req.outline,
        chapters=req.chapters, total_chapters=req.total_chapters,
        api_key=_api_key, provider=_provider, model_name=_model,
        world_setting=ps["world_setting"]
    )
    data = get_project_data(req.project_id) or {}
    data["story"] = result
    data["assets"] = None
    data["storyboard"] = None
    save_project_data(req.project_id, data)
    return result

class StoryContinueRequest(BaseModel):
    project_id: str
    count: int = 3
    api_key: str

@app.post("/api/story/continue")
async def story_continue(req: StoryContinueRequest):
    data = get_project_data(req.project_id)
    if not data or not data.get("story"):
        raise HTTPException(400, "请先生成剧本")
    mc = get_model_config(req.project_id, req.api_key)
    ps = get_project_settings(req.project_id)
    result = await continue_story(data["story"], req.count, mc["api_key"], provider=mc["provider"], model_name=mc["model_name"], world_setting=ps["world_setting"])
    data["story"]["chapters"] = result["all_chapters"]
    data["story"]["full_text"] = result["full_text"]
    save_project_data(req.project_id, data)
    return result

class RegenChapterRequest(BaseModel):
    project_id: str
    chapter_index: int
    api_key: str
    instruction: str = ""

@app.post("/api/story/regen-chapter")
async def story_regen_chapter(req: RegenChapterRequest):
    data = get_project_data(req.project_id)
    if not data or not data.get("story"):
        raise HTTPException(400, "请先生成剧本")
    story = data["story"]
    chapters = story.get("chapters", [])
    mc = get_model_config(req.project_id, req.api_key)

    target = next((ch for ch in chapters if ch["index"] == req.chapter_index), None)
    prev_ch = next((ch for ch in chapters if ch["index"] == req.chapter_index - 1), None)
    next_ch = next((ch for ch in chapters if ch["index"] == req.chapter_index + 1), None)

    instruction_text = f"\n特别要求：{req.instruction}" if req.instruction else ""
    prev_text = f"上一章（第{prev_ch['index']}章《{prev_ch['title']}》）结尾：\n{prev_ch['content'][-300:]}" if prev_ch else ""
    next_text = f"下一章（第{next_ch['index']}章《{next_ch['title']}》）开头：\n{next_ch['content'][:200]}" if next_ch else ""

    prompt = f"""你是专业漫画编剧。请重新生成漫画《{story.get('title','')}》第{req.chapter_index}章。

{prev_text}
{next_text}
{instruction_text}

请只输出这一章的JSON，格式如下，不要输出任何其他内容：
{{
  "index": {req.chapter_index},
  "title": "章节标题（10字以内）",
  "content": "详细剧情内容，800字以上"
}}"""

    try:
        from modules.ai_client import chat, clean_json
        import json as _json
        text = await chat(mc["api_key"], "你是专业漫画编剧。", prompt, max_tokens=6000, provider=mc["provider"], model_name=mc["model_name"])
        new_ch = _json.loads(clean_json(text))
        if "chapters" in new_ch:
            new_ch = new_ch["chapters"][0]
        new_ch["index"] = req.chapter_index
    except Exception as e:
        raise HTTPException(500, f"生成失败：{str(e)}")

    replaced = False
    for i, ch in enumerate(chapters):
        if ch["index"] == req.chapter_index:
            chapters[i] = new_ch
            replaced = True
            break
    if not replaced:
        chapters.append(new_ch)
        chapters.sort(key=lambda c: c["index"])

    story["chapters"] = chapters
    story["full_text"] = f"《{story.get('title','')}》\n\n"
    for ch in sorted(chapters, key=lambda c: c["index"]):
        story["full_text"] += f"第{ch['index']}章 {ch['title']}\n\n{ch['content']}\n\n"

    stale = data.get("stale_chapters", [])
    if req.chapter_index not in stale:
        stale.append(req.chapter_index)
    data["stale_chapters"] = stale

    save_project_data(req.project_id, data)
    return new_ch


# ── 素材提取 ──
class ExtractRequest(BaseModel):
    project_id: str
    api_key: str

@app.post("/api/assets/extract")
async def assets_extract(req: ExtractRequest):
    data = get_project_data(req.project_id)
    if not data or not data.get("story"):
        raise HTTPException(400, "请先生成剧本")
    style = data.get("style", dict(DEFAULT_STYLE))
    image_style = get_image_style(style)
    story_text = data["story"]["full_text"]
    mc = get_model_config(req.project_id, req.api_key)
    assets = await extract_assets(story_text, mc["api_key"], provider=mc["provider"], model_name=mc["model_name"])
    prompts = await generate_image_prompts(assets, mc["api_key"], image_style, provider=mc["provider"], model_name=mc["model_name"])
    assets["prompts"] = prompts
    assets["extracted_chapter_count"] = len(data["story"].get("chapters", []))
    assets["extracted_chapter_indices"] = [ch["index"] for ch in data["story"].get("chapters", [])]
    previous_assets = data.get("assets")
    data["assets"] = assets
    save_project_data(req.project_id, data)
    sync_asset_folders(req.project_id, assets, previous_assets)
    return assets

class RegeneratePromptRequest(BaseModel):
    project_id: str
    asset_type: str
    asset_id: str
    view: Optional[str] = None
    api_key: str

@app.post("/api/assets/regenerate-prompt")
async def regen_prompt(req: RegeneratePromptRequest):
    data = get_project_data(req.project_id)
    if not data or not data.get("assets"):
        raise HTTPException(400, "请先提取素材")
    style = data.get("style", dict(DEFAULT_STYLE))
    image_style = get_image_style(style)
    assets = data["assets"]
    new_prompt = await regenerate_single_prompt(assets, req.asset_type, req.asset_id, req.view, req.api_key, image_style)
    if req.asset_type == "character":
        for char in assets["prompts"]["characters"]:
            if char["character_id"] == req.asset_id:
                if req.view:
                    char["views"][req.view] = new_prompt
    elif req.asset_type == "scene":
        for scene in assets["prompts"]["scenes"]:
            if scene["scene_id"] == req.asset_id:
                scene["prompt"] = new_prompt
    save_project_data(req.project_id, data)
    return {"prompt": new_prompt}


# ── 图片上传 ──
@app.post("/api/images/upload")
async def upload_image(
    project_id: str, category: str, item_id: str,
    view: Optional[str] = None, file: UploadFile = File(...)
):
    """
    修复问题10：统一存储路径为 {category}/{item_id}/{slot}.ext
    文件名直接使用 slot（front/side/back/main），_stem_to_slot 保证读取时能正确映射。
    """
    path = await save_image(project_id, category, item_id, view, file)
    url = f"/images/{path}"

    data = get_project_data(project_id) or {}
    assets = data.get("assets") or {}
    slot = view or "main"

    # 构建规范文件名供 @ 引用
    if category == "characters":
        char = next((c for c in assets.get("characters", []) if c["id"] == item_id), None)
        char_name = (char.get("name", "") if char else item_id).replace("/", "_").replace(" ", "_")
        view_label = {"front": "正面", "side": "侧面", "back": "背面"}.get(slot, slot)
        filename = f"{item_id}_{char_name}_{view_label}.png"
    else:
        scene = next((s for s in assets.get("scenes", []) if s["id"] == item_id), None)
        scene_name = (scene.get("name", "") if scene else item_id).replace("/", "_").replace(" ", "_")
        filename = f"{item_id}_{scene_name}_场景.png"

    meta = data.setdefault("image_meta", {})
    cat_meta = meta.setdefault(category, {})
    item_meta = cat_meta.setdefault(item_id, {})
    item_meta[slot] = {
        "filename": filename,
        "url": url,
        "platform_asset_ids": item_meta.get(slot, {}).get("platform_asset_ids", {})
    }
    save_project_data(project_id, data)

    return {"path": path, "url": url, "filename": filename}

@app.get("/api/images/{project_id}")
async def get_images(project_id: str):
    return list_project_images(project_id)


# ── 视频结果管理 ──
@app.get("/api/videos/{project_id}")
async def list_video_results(project_id: str):
    data = get_project_data(project_id) or {}
    return {"videos": data.get("video_results", [])}


class GenerateVideoRequest(BaseModel):
    project_id: str
    frame_id: str
    video_api_key: str
    video_endpoint: str
    video_status_endpoint: str = ""
    video_model_id: str = ""
    status_method: str = "GET"
    auto_download: bool = True
    poll_interval_seconds: int = 4
    poll_timeout_seconds: int = 600
    extra_headers: dict = Field(default_factory=dict)


@app.post("/api/videos/generate-frame")
async def generate_video_from_frame(req: GenerateVideoRequest):
    """
    修复问题1：无状态接口时改为警告提示，提交成功但未拿到视频 URL 时
             保存 task_id 到记录，返回 pending 状态而非直接报错。
    修复问题2：超时时保存 task_id，返回 pending 状态而非抛异常。
    修复问题3：下载失败不中断，已移入 _save_video_result_item。
    """
    data = get_project_data(req.project_id)
    if not data:
        raise HTTPException(404, "项目不存在")
    storyboard = data.get("storyboard") or {}
    frames = storyboard.get("frames") or []
    frame = next((f for f in frames if f.get("id") == req.frame_id), None)
    if not frame:
        raise HTTPException(404, "分镜不存在")

    api_key = (req.video_api_key or "").strip()
    endpoint = (req.video_endpoint or "").strip()
    if not api_key:
        raise HTTPException(400, "视频 API Key 不能为空")
    if not endpoint:
        raise HTTPException(400, "视频提交接口不能为空")

    status_method = (req.status_method or "GET").strip().upper()
    if status_method not in {"GET", "POST"}:
        raise HTTPException(400, "status_method 仅支持 GET / POST")

    output_aspect = get_project_output_aspect(req.project_id)
    aspect_profile = {
        "16:9": {"label": "1080P"},
        "9:16": {"label": "1080P"},
    }.get(output_aspect, {"label": "1080P"})
    video_model = get_project_video_model(req.project_id)
    refs = _build_frame_refs(req.project_id, data, frame)
    raw_prompt = _get_frame_prompt_text(frame)
    prompt_base = _normalize_prompt_with_aspect(_strip_inline_refs(raw_prompt), output_aspect)

    payload_model_id = (req.video_model_id or "").strip()
    if not payload_model_id:
        payload_model_id = "wan2.2-i2v-plus" if video_model == "wan2.2" else "seedance2.0"

    if video_model == "wan2.2":
        primary_ref = refs["scene_locked"] or (refs["characters"][0] if refs["characters"] else None)
        if not primary_ref:
            raise HTTPException(400, "Wan 2.2 缺少首帧参考图：请先锁定角色主参考图或场景图")
        data_uri = await _url_to_data_uri(primary_ref["url"])
        payload = {
            "model": payload_model_id,
            "input": {
                "prompt": prompt_base,
                "img_url": data_uri,
            },
            "parameters": {
                "resolution": aspect_profile["label"],
                "prompt_extend": True,
            },
        }
    else:
        if refs["missing_chars"]:
            raise HTTPException(400, f"Seedance 2.0 缺少角色锁定图：{'、'.join(refs['missing_chars'])}")
        seed_refs = list(refs["characters"])
        if refs["scene_locked"] or refs["scene_auto"]:
            seed_refs.append(refs["scene_locked"] or refs["scene_auto"])
        at_refs = " ".join([f"@{x['filename']}" for x in seed_refs]).strip()
        prompt = f"{prompt_base}\n{at_refs}".strip() if at_refs else prompt_base
        payload = {
            "model": payload_model_id,
            "input": {"prompt": prompt},
            "parameters": {
                "resolution": aspect_profile["label"],
                "prompt_extend": True,
            },
        }

    headers = {
        "Authorization": f"Bearer {api_key}",
        "X-API-Key": api_key,
        "api-key": api_key,
        "Content-Type": "application/json",
    }
    if isinstance(req.extra_headers, dict):
        for k, v in req.extra_headers.items():
            if v is None:
                continue
            headers[str(k)] = str(v)

    import httpx
    timeout = httpx.Timeout(180.0, connect=30.0)
    video_url = ""
    task_id = ""

    async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as client:
        submit_resp = await client.post(endpoint, headers=headers, json=payload)

        text = submit_resp.text or ""
        try:
            submit_json = submit_resp.json()
        except Exception:
            submit_json = None

        if submit_resp.status_code >= 400:
            detail = ""
            if isinstance(submit_json, dict):
                detail = str(submit_json.get("detail") or submit_json.get("message") or submit_json.get("msg") or "")
            if not detail:
                detail = text[:400] or f"HTTP {submit_resp.status_code}"
            raise HTTPException(502, f"视频提交失败：{detail}")

        source_blob = json.dumps(submit_json, ensure_ascii=False) if submit_json is not None else text
        video_url = _extract_video_url_from_text(source_blob)
        task_id = _extract_task_id_from_obj(submit_json) if submit_json is not None else ""

        # ── 修复问题1：若提交接口没直接返回视频 URL，尝试轮询状态接口 ──
        if not video_url:
            status_endpoint = (req.video_status_endpoint or "").strip()

            if not status_endpoint:
                # 没有配状态接口 → 保存 pending 记录，提示用户手动查询
                # 不再直接抛异常（原问题：大部分用户必然失败）
                pending_item = {
                    "id": f"vid_{uuid.uuid4().hex[:10]}",
                    "created_at": datetime.now().isoformat(timespec="seconds"),
                    "frame_id": req.frame_id,
                    "model": video_model,
                    "title": f"{frame.get('sequence', '')}_{frame.get('chapter', '')}",
                    "task_id": task_id,
                    "source_url": "",
                    "downloaded": False,
                    "local_url": "",
                    "filename": "",
                    "size_bytes": 0,
                    "status": "pending",
                    "status_note": "接口未返回视频URL，请配置状态查询接口后重试，或手动前往平台下载",
                }
                videos = data.setdefault("video_results", [])
                videos.insert(0, pending_item)
                save_project_data(req.project_id, data)
                return {
                    "ok": False,
                    "pending": True,
                    "task_id": task_id,
                    "video": pending_item,
                    "message": "视频任务已提交，接口未直接返回视频URL。请配置状态查询接口，或前往平台手动下载。",
                }

            if not task_id:
                raise HTTPException(502, "未识别到 task_id，无法查询视频状态")

            poll_interval = max(2, min(int(req.poll_interval_seconds or 4), 30))
            poll_timeout = max(30, min(int(req.poll_timeout_seconds or 600), 3600))
            loop = asyncio.get_running_loop()
            deadline = loop.time() + poll_timeout
            status_url = _build_status_url(status_endpoint, task_id)

            while loop.time() < deadline:
                if status_method == "POST":
                    q_resp = await client.post(status_url, headers=headers, json={"task_id": task_id})
                else:
                    q_resp = await client.get(status_url, headers=headers)

                q_text = q_resp.text or ""
                try:
                    q_json = q_resp.json()
                except Exception:
                    q_json = None

                if q_resp.status_code >= 400:
                    raise HTTPException(502, f"查询视频状态失败（HTTP {q_resp.status_code}）")

                blob = json.dumps(q_json, ensure_ascii=False) if q_json is not None else q_text
                video_url = _extract_video_url_from_text(blob)
                if video_url:
                    break

                status_val = _extract_status_from_obj(q_json) if q_json is not None else ""
                if _status_is_failed(status_val):
                    raise HTTPException(502, f"视频生成失败，状态：{status_val}")
                if _status_is_finished(status_val) and not video_url:
                    raise HTTPException(502, "视频任务已完成，但未返回视频URL")
                await asyncio.sleep(poll_interval)

            # ── 修复问题2：超时时保存 task_id，返回 pending 而非抛异常 ──
            if not video_url:
                pending_item = {
                    "id": f"vid_{uuid.uuid4().hex[:10]}",
                    "created_at": datetime.now().isoformat(timespec="seconds"),
                    "frame_id": req.frame_id,
                    "model": video_model,
                    "title": f"{frame.get('sequence', '')}_{frame.get('chapter', '')}",
                    "task_id": task_id,
                    "source_url": "",
                    "downloaded": False,
                    "local_url": "",
                    "filename": "",
                    "size_bytes": 0,
                    "status": "timeout",
                    "status_note": f"轮询超时（{poll_timeout}s），task_id 已保存，可稍后手动查询",
                }
                videos = data.setdefault("video_results", [])
                videos.insert(0, pending_item)
                save_project_data(req.project_id, data)
                return {
                    "ok": False,
                    "pending": True,
                    "task_id": task_id,
                    "video": pending_item,
                    "message": f"视频生成超时，task_id={task_id}，请稍后在平台查询结果。",
                }

    # ── 下载并保存（失败不中断，见 _save_video_result_item）──
    item = await _save_video_result_item(
        project_id=req.project_id,
        source_url=video_url,
        frame_id=req.frame_id,
        model=video_model,
        title=f"{frame.get('sequence', '')}_{frame.get('chapter', '')}",
        auto_download=bool(req.auto_download),
        task_id=task_id,
    )
    return {
        "ok": True,
        "video": item,
        "source_url": video_url,
        "task_id": task_id,
    }


@app.delete("/api/videos/{project_id}/{video_id}")
async def delete_video_result(project_id: str, video_id: str):
    data = get_project_data(project_id)
    if not data:
        raise HTTPException(404, "项目不存在")

    videos = data.get("video_results", [])
    target = next((v for v in videos if v.get("id") == video_id), None)
    if not target:
        raise HTTPException(404, "视频记录不存在")

    local_url = target.get("local_url") or ""
    if local_url.startswith("/images/"):
        rel = local_url[len("/images/"):]
        file_path = (PROJECTS_DIR / rel).resolve()
        base_dir = PROJECTS_DIR.resolve()
        try:
            if str(file_path).startswith(str(base_dir)) and file_path.exists() and file_path.is_file():
                file_path.unlink()
        except Exception:
            pass

    data["video_results"] = [v for v in videos if v.get("id") != video_id]
    save_project_data(project_id, data)
    return {"ok": True}


# ── 图片锁定 ──
class LockReferenceImageRequest(BaseModel):
    project_id: str
    category: str
    item_id: str
    slot: str = ""


@app.post("/api/image-locks/reference")
async def lock_reference_image(req: LockReferenceImageRequest):
    data = get_project_data(req.project_id) or {}
    if req.category not in ("characters", "scenes"):
        raise HTTPException(400, "category 必须是 characters 或 scenes")

    valid_slots = {"characters": {"main", "front", "side", "back"}, "scenes": {"main"}}
    slot = (req.slot or "").strip()
    if slot and slot not in valid_slots[req.category]:
        raise HTTPException(400, f"{req.category} 的 slot 无效：{slot}")

    locks = data.setdefault("image_locks", {})
    cat_locks = locks.setdefault(req.category, {})

    if not slot:
        cat_locks.pop(req.item_id, None)
        save_project_data(req.project_id, data)
        return {"ok": True, "image_locks": locks}

    # 修复问题10：使用统一的 _get_image_slot_url 验证图片是否存在
    imgs = list_project_images(req.project_id)
    img_url = _get_image_slot_url(imgs, req.category, req.item_id, slot)

    # 场景兼容：若 main 槽没直接找到，尝试任意可用图
    if not img_url and req.category == "scenes" and slot == "main":
        img_url = _pick_scene_main_url(imgs, req.item_id)

    if not img_url:
        raise HTTPException(400, f"该槽位（{slot}）暂无图片，无法锁定。请先上传或生成图片。")

    cat_locks[req.item_id] = slot
    save_project_data(req.project_id, data)
    return {"ok": True, "image_locks": locks}


# ── 模板管理 ──
@app.get("/api/templates")
async def list_templates():
    templates = []
    for p in sorted(TEMPLATES_DIR.glob("*.txt")):
        templates.append({"name": p.stem, "filename": p.name})
    return {"templates": templates}

@app.get("/api/templates/{name}")
async def get_template(name: str):
    path = TEMPLATES_DIR / f"{name}.txt"
    if not path.exists():
        raise HTTPException(404, f"模板 {name} 不存在")
    return {"name": name, "content": path.read_text(encoding="utf-8")}

class TemplateSaveRequest(BaseModel):
    content: str

@app.put("/api/templates/{name}")
async def save_template(name: str, req: TemplateSaveRequest):
    path = TEMPLATES_DIR / f"{name}.txt"
    path.write_text(req.content, encoding="utf-8")
    return {"ok": True, "name": name}

@app.post("/api/templates/{name}/create")
async def create_template(name: str):
    path = TEMPLATES_DIR / f"{name}.txt"
    if path.exists():
        raise HTTPException(400, "模板已存在")
    blank = TEMPLATES_DIR / "空白自定义.txt"
    if blank.exists():
        path.write_text(blank.read_text(encoding="utf-8"), encoding="utf-8")
    else:
        path.write_text(f"【{name}风格提示词规则】\n\n在这里填写规则...", encoding="utf-8")
    return {"ok": True, "name": name}


# ── 全局基底提取 ──
class ExtractGlobalBaseRequest(BaseModel):
    project_id: str
    api_key: str

@app.post("/api/storyboard/extract-global-base")
async def extract_global_base(req: ExtractGlobalBaseRequest):
    data = get_project_data(req.project_id)
    if not data or not data.get("story"):
        raise HTTPException(400, "请先生成剧本")
    from modules.ai_client import chat
    mc = get_model_config(req.project_id, req.api_key)
    story_text = data["story"].get("full_text", "")[:2000]
    prompt = GLOBAL_BASE_EXTRACT_PROMPT.format(story_text=story_text)
    global_base = await chat(
        mc["api_key"], "你是专业影视导演助理，输出简洁精准的中文描述。",
        prompt, max_tokens=300,
        provider=mc["provider"], model_name=mc["model_name"]
    )
    global_base = global_base.strip()
    data.setdefault("storyboard_settings", {})["global_base"] = global_base
    save_project_data(req.project_id, data)
    return {"global_base": global_base}


# ── 分镜重新生成单帧（V2）──
class RegenFrameV2Request(BaseModel):
    project_id: str
    frame_id: str
    api_key: str
    template_name: str = "仿真人写实"
    global_base: str = ""
    output_aspect: str = ""

@app.post("/api/storyboard/regenerate-frame-v2")
async def regen_frame_v2(req: RegenFrameV2Request):
    data = get_project_data(req.project_id)
    if not data or not data.get("storyboard"):
        raise HTTPException(400, "请先生成分镜")
    from modules.ai_client import chat
    mc = get_model_config(req.project_id, req.api_key)
    storyboard = data["storyboard"]
    frame = next((f for f in storyboard["frames"] if f["id"] == req.frame_id), None)
    if not frame:
        raise HTTPException(404, "分镜帧不存在")

    tpl_path = TEMPLATES_DIR / f"{req.template_name}.txt"
    template_content = tpl_path.read_text(encoding="utf-8") if tpl_path.exists() else ""

    assets = data.get("assets", {})
    chars = [c for c in assets.get("characters", []) if c and isinstance(c, dict)]
    scenes = [s for s in assets.get("scenes", []) if s and isinstance(s, dict)]
    chars_str = "\n".join(f"{c['id']}: {c['name']}（{c.get('role','')}）" for c in chars) or "暂无"
    scenes_str = "\n".join(f"{s['id']}: {s['name']}" for s in scenes) or "暂无"
    video_model = get_project_video_model(req.project_id)
    video_model_label = VIDEO_MODEL_PROFILES[video_model]["label"]
    model_reference_hint = get_v2_reference_hint(video_model)
    output_aspect = normalize_output_aspect(
        req.output_aspect or data.get("storyboard_settings", {}).get("output_aspect")
    )
    output_aspect_desc = get_output_aspect_desc(output_aspect)
    data.setdefault("storyboard_settings", {})["output_aspect"] = output_aspect

    system = STORYBOARD_SYSTEM_V2.format(template_content=template_content)
    prompt = f"""请重新生成以下分镜的视频提示词。

全局基底：{req.global_base or "未设置"}
模板：【{req.template_name}】
目标视频模型：{video_model_label}
素材引用规则：{model_reference_hint}
统一输出画幅：{output_aspect_desc}
场景说明：{frame.get("scene_description", "")}
已有角色：{chars_str}
已有场景：{scenes_str}

硬性声音要求：
- 必须包含至少一句人物台词（使用「」）
- 必须写出人声状态、环境音、特效音
- 禁止背景音乐/配乐/BGM/纯音乐

只输出新的video_prompt文字，不要JSON包装，不要任何说明，且只用中文。"""

    new_prompt = await chat(
        mc["api_key"], system, prompt, max_tokens=1000,
        provider=mc["provider"], model_name=mc["model_name"]
    )
    frame["video_prompt"] = new_prompt.strip()

    for i, f in enumerate(storyboard["frames"]):
        if f["id"] == req.frame_id:
            storyboard["frames"][i]["video_prompt"] = new_prompt.strip()
            break
    storyboard["output_aspect"] = output_aspect
    save_project_data(req.project_id, data)
    return {"video_prompt": new_prompt.strip()}


# ── 分镜生成（V2）──
class StoryboardRequest(BaseModel):
    project_id: str
    api_key: str
    template_name: str = "仿真人写实"
    global_base: str = ""
    output_aspect: str = ""

@app.post("/api/storyboard/generate")
async def storyboard_generate(req: StoryboardRequest):
    """
    修复问题9：后端补充全局基底空值降级处理，并在 prompt 中明确标记。
    原前端已有校验，此处为防止直接 API 调用时的降级兜底。
    """
    import json as _json
    from modules.ai_client import chat, clean_json

    data = get_project_data(req.project_id)
    if not data or not data.get("story"):
        raise HTTPException(400, "请先生成剧本")

    mc = get_model_config(req.project_id, req.api_key)
    story = data["story"]
    assets = data.get("assets", {})

    tpl_path = TEMPLATES_DIR / f"{req.template_name}.txt"
    template_content = tpl_path.read_text(encoding="utf-8") if tpl_path.exists() else ""

    global_base = req.global_base.strip()
    if not global_base:
        global_base = data.get("storyboard_settings", {}).get("global_base", "")
    # 兜底：全局基底为空时给出明确提示，不让 AI 凭空猜测
    if not global_base:
        global_base = "（全局基底未设置，请在生成前填写，AI 将根据剧本内容自行判断基本环境基调）"

    data.setdefault("storyboard_settings", {})["global_base"] = global_base
    data["storyboard_settings"]["template_name"] = req.template_name
    output_aspect = normalize_output_aspect(
        req.output_aspect or data["storyboard_settings"].get("output_aspect")
    )
    data["storyboard_settings"]["output_aspect"] = output_aspect
    output_aspect_desc = get_output_aspect_desc(output_aspect)

    chars = [c for c in assets.get("characters", []) if c and isinstance(c, dict)]
    scenes = [s for s in assets.get("scenes", []) if s and isinstance(s, dict)]
    chars_str = "\n".join(f"{c['id']}: {c['name']}（{c.get('role','')}）" for c in chars) or "暂无"
    scenes_str = "\n".join(f"{s['id']}: {s['name']}" for s in scenes) or "暂无"
    video_model = get_project_video_model(req.project_id)
    video_model_label = VIDEO_MODEL_PROFILES[video_model]["label"]
    model_reference_hint = get_v2_reference_hint(video_model)

    system = STORYBOARD_SYSTEM_V2.format(template_content=template_content)

    chapters = sorted(story.get("chapters", []), key=lambda c: c["index"])
    all_frames = []
    frame_seq = 1

    for ch in chapters:
        chapter_text = f"第{ch['index']}章 {ch['title']}\n\n{ch['content']}"
        prompt = STORYBOARD_PROMPT_V2.format(
            global_base=global_base,
            template_name=req.template_name,
            video_model_label=video_model_label,
            model_reference_hint=model_reference_hint,
            output_aspect_desc=output_aspect_desc,
            story_text=chapter_text[:2000],
            characters=chars_str,
            scenes=scenes_str,
        )
        try:
            text = await chat(mc["api_key"], system, prompt, max_tokens=6000,
                              provider=mc["provider"], model_name=mc["model_name"])
            result = _json.loads(clean_json(text))
            frames = result.get("frames", [])
        except Exception as e:
            print(f"[分镜V2] 章节{ch['index']}解析失败: {e}")
            frames = []

        for frame in frames:
            frame["id"] = frame.get("id") or f"frame_{frame_seq:03d}"
            frame["sequence"] = frame_seq
            frame["chapter"] = ch.get("title", f"第{ch['index']}章")
            all_frames.append(frame)
            frame_seq += 1

    storyboard = {
        "total_frames": len(all_frames),
        "frames": all_frames,
        "global_base": global_base,
        "template_name": req.template_name,
        "generated_chapter_count": len(chapters),
        "storyboard_chapter_indices": [ch["index"] for ch in chapters],
        "video_model": video_model,
        "output_aspect": output_aspect,
    }
    data["storyboard"] = storyboard
    save_project_data(req.project_id, data)
    return storyboard


# ── 模型配置 ──
@app.get("/api/models")
async def get_models():
    from modules.ai_client import PROVIDERS
    return {"providers": PROVIDERS}

@app.get("/api/video-models")
async def get_video_models():
    return {
        "default_model": DEFAULT_VIDEO_MODEL,
        "models": list(VIDEO_MODEL_PROFILES.values()),
    }

class VideoModelConfigRequest(BaseModel):
    project_id: str
    video_model: str
    output_aspect: Optional[str] = None

@app.post("/api/video-model-config")
async def save_video_model_config(req: VideoModelConfigRequest):
    data = get_project_data(req.project_id) or {}
    data["video_model"] = normalize_video_model(req.video_model)
    if req.output_aspect is not None:
        data.setdefault("storyboard_settings", {})["output_aspect"] = normalize_output_aspect(req.output_aspect)
    save_project_data(req.project_id, data)
    return {
        "video_model": data["video_model"],
        "output_aspect": normalize_output_aspect(
            data.get("storyboard_settings", {}).get("output_aspect")
        ),
    }

class ModelConfigRequest(BaseModel):
    project_id: str
    provider: str
    model_name: str
    api_key: str
    img_provider: str = ""
    img_api_key: str = ""

@app.post("/api/model-config")
async def save_model_config(req: ModelConfigRequest):
    from modules.ai_client import PROVIDERS
    if req.provider not in PROVIDERS:
        raise HTTPException(400, f"不支持的模型：{req.provider}")
    data = get_project_data(req.project_id) or {}
    data["model_config"] = {
        "provider": req.provider,
        "model_name": req.model_name,
        "api_key": req.api_key,
        "img_provider": req.img_provider,
        "img_api_key": req.img_api_key
    }
    save_project_data(req.project_id, data)
    return {"model_config": data["model_config"]}


# ── 项目设定 ──
class ProjectSettingsRequest(BaseModel):
    project_id: str
    world_setting: str = ""
    visual_style: str = ""
    sound_style: str = ""
    character_setting: str = ""

@app.post("/api/project-settings")
async def save_project_settings(req: ProjectSettingsRequest):
    data = get_project_data(req.project_id) or {}
    data["project_settings"] = {
        "world_setting": req.world_setting,
        "visual_style": req.visual_style,
        "sound_style": req.sound_style,
        "character_setting": req.character_setting,
    }
    save_project_data(req.project_id, data)
    return {"project_settings": data["project_settings"]}

@app.get("/api/project-settings/{project_id}")
async def api_get_project_settings(project_id: str):
    data = get_project_data(project_id) or {}
    return {"project_settings": data.get("project_settings", {
        "world_setting": "", "visual_style": "", "sound_style": "", "character_setting": ""
    })}


# ── 即梦生图 ──
async def _call_dreamina(prompt: str, img_api_key: str,
                         width: int = 768, height: int = 1024) -> bytes:
    import httpx, base64, json as _json

    url = "https://visual.volcengineapi.com?Action=CVProcess&Version=2022-08-31"
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {img_api_key}",
    }
    payload = {
        "req_key": "high_aes_general_v21_L",
        "prompt": prompt,
        "model_version": "general_v2.1_L",
        "width": width,
        "height": height,
        "use_sr": True,
        "return_url": False,
        "logo_info": {"add_logo": False},
    }

    async with httpx.AsyncClient(timeout=120.0) as client:
        resp = await client.post(url, headers=headers, json=payload)

    resp_data = resp.json()
    if resp_data.get("code") != 10000:
        msg = resp_data.get("message") or resp_data.get("msg") or _json.dumps(resp_data)
        raise HTTPException(502, f"即梦API错误：{msg}")

    data_section = resp_data.get("data", {})
    b64_list = data_section.get("binary_data_base64", [])
    img_urls = data_section.get("image_urls", [])

    if b64_list:
        return base64.b64decode(b64_list[0])
    elif img_urls:
        async with httpx.AsyncClient(timeout=60.0) as client:
            r = await client.get(img_urls[0])
        return r.content
    else:
        raise HTTPException(502, "即梦API未返回图片数据")


def _save_img_and_meta(project_id: str, category: str, item_id: str,
                       view_or_slot: str, filename: str, img_bytes: bytes) -> str:
    """
    修复问题10：AI 生图统一存到 {category}/{item_id}/{slot}.ext，
    与手动上传路径一致，确保 list_project_images 能正确读取。
    """
    slot = view_or_slot or "main"
    # 取文件扩展名，默认 .png
    ext = Path(filename).suffix.lower() or ".png"
    # 统一存储路径：characters/{item_id}/front.png 等
    save_dir = PROJECTS_DIR / project_id / category / item_id
    save_dir.mkdir(parents=True, exist_ok=True)
    # 文件名用 slot 命名，便于 _stem_to_slot 识别
    save_filename = f"{slot}{ext}"
    save_path = save_dir / save_filename
    save_path.write_bytes(img_bytes)

    rel_url = f"/images/{project_id}/{category}/{item_id}/{save_filename}"

    # 同步更新 image_meta
    data = get_project_data(project_id) or {}
    meta = data.setdefault("image_meta", {})
    cat_meta = meta.setdefault(category, {})
    item_meta = cat_meta.setdefault(item_id, {})
    item_meta[slot] = {
        "filename": filename,    # 保留原始语义文件名供显示
        "url": rel_url,
        "platform_asset_ids": item_meta.get(slot, {}).get("platform_asset_ids", {})
    }
    save_project_data(project_id, data)
    return rel_url


class GenCharViewRequest(BaseModel):
    project_id: str
    character_id: str
    view: str
    img_api_key: str
    style_extra: str = ""

@app.post("/api/images/generate-char-view")
async def generate_char_view(req: GenCharViewRequest):
    if req.view not in ("front", "side", "back"):
        raise HTTPException(400, "view 必须是 front / side / back")

    data = get_project_data(req.project_id)
    if not data:
        raise HTTPException(404, "项目不存在")

    assets = data.get("assets") or {}
    char = next((c for c in assets.get("characters", []) if c["id"] == req.character_id), None)
    if not char:
        raise HTTPException(404, "角色不存在")

    char_prompts = assets.get("prompts", {}).get("characters", [])
    cp = next((p for p in char_prompts if p.get("character_id") == req.character_id), None)
    if not cp:
        raise HTTPException(400, "请先生成素材提示词")

    VIEW_LABEL = {"front": "正面", "side": "侧面", "back": "背面"}
    VIEW_INSTRUCTION = {
        "front": "full body front view, facing camera directly, symmetrical pose, white background",
        "side": "full body side view, 90 degree profile, white background",
        "back": "full body back view, facing away from camera, white background",
    }

    base_prompt = cp.get("views", {}).get(req.view, "")
    if not base_prompt:
        raise HTTPException(400, f"缺少{VIEW_LABEL[req.view]}提示词，请先生成")

    view_instruction = VIEW_INSTRUCTION[req.view]
    style = req.style_extra or data.get("style", {}).get("base", "")
    img_w, img_h, output_aspect = get_project_image_size(req.project_id)
    aspect_instruction = (
        "vertical composition, 9:16 frame, subject centered"
        if output_aspect == "9:16"
        else "horizontal composition, 16:9 frame, subject centered"
    )
    prompt = f"{aspect_instruction}, {view_instruction}, {base_prompt}"
    if style:
        prompt = f"{style}, {prompt}"

    img_bytes = await _call_dreamina(prompt, req.img_api_key, width=img_w, height=img_h)

    char_name = char.get("name", req.character_id).replace("/", "_").replace(" ", "_")
    display_filename = f"{req.character_id}_{char_name}_{VIEW_LABEL[req.view]}.png"
    url = _save_img_and_meta(req.project_id, "characters", req.character_id,
                              req.view, display_filename, img_bytes)

    return {
        "ok": True,
        "character_id": req.character_id,
        "view": req.view,
        "url": url,
        "filename": display_filename,
        "output_aspect": output_aspect,
        "width": img_w,
        "height": img_h,
    }


class GenSceneImgRequest(BaseModel):
    project_id: str
    scene_id: str
    img_api_key: str
    style_extra: str = ""

@app.post("/api/images/generate-scene")
async def generate_scene_img(req: GenSceneImgRequest):
    data = get_project_data(req.project_id)
    if not data:
        raise HTTPException(404, "项目不存在")

    assets = data.get("assets") or {}
    scene = next((s for s in assets.get("scenes", []) if s["id"] == req.scene_id), None)
    if not scene:
        raise HTTPException(404, "场景不存在")

    scene_prompts = assets.get("prompts", {}).get("scenes", [])
    sp = next((p for p in scene_prompts if p.get("scene_id") == req.scene_id), None)
    if not sp:
        raise HTTPException(400, "请先生成素材提示词")

    base_prompt = sp.get("prompt", "")
    if not base_prompt:
        raise HTTPException(400, "场景提示词为空，请先重新生成")

    style = req.style_extra or data.get("style", {}).get("base", "")
    img_w, img_h, output_aspect = get_project_image_size(req.project_id)
    aspect_instruction = (
        "vertical composition, 9:16 frame"
        if output_aspect == "9:16"
        else "horizontal composition, 16:9 frame"
    )
    prompt = f"{aspect_instruction}, wide shot, establishing shot, no characters, scene background only, {base_prompt}"
    if style:
        prompt = f"{style}, {prompt}"

    img_bytes = await _call_dreamina(prompt, req.img_api_key, width=img_w, height=img_h)

    scene_name = scene.get("name", req.scene_id).replace("/", "_").replace(" ", "_")
    display_filename = f"{req.scene_id}_{scene_name}_场景.png"
    url = _save_img_and_meta(req.project_id, "scenes", req.scene_id,
                              "main", display_filename, img_bytes)

    return {
        "ok": True,
        "scene_id": req.scene_id,
        "url": url,
        "filename": display_filename,
        "output_aspect": output_aspect,
        "width": img_w,
        "height": img_h,
    }


class GenCharAllViewsRequest(BaseModel):
    project_id: str
    character_id: str
    img_api_key: str
    style_extra: str = ""

@app.post("/api/images/generate-char-all-views")
async def generate_char_all_views(req: GenCharAllViewsRequest):
    results = {}
    for view in ("front", "side", "back"):
        try:
            r = await generate_char_view(GenCharViewRequest(
                project_id=req.project_id,
                character_id=req.character_id,
                view=view,
                img_api_key=req.img_api_key,
                style_extra=req.style_extra,
            ))
            results[view] = {"ok": True, "url": r["url"], "filename": r["filename"]}
        except Exception as e:
            results[view] = {"ok": False, "error": str(e)}
    return {"results": results}


# ── 文件夹结构查询 ──
@app.get("/api/folders/{project_id}")
async def get_folders(project_id: str):
    return get_folder_structure(project_id)


# ── 单章节重新生成 ──
class ChapterRegenRequest(BaseModel):
    project_id: str
    chapter_index: int
    instruction: str = ""
    api_key: str

@app.post("/api/story/regen-chapter")
async def regen_chapter(req: ChapterRegenRequest):
    data = get_project_data(req.project_id)
    if not data or not data.get("story"):
        raise HTTPException(400, "请先生成剧本")
    from modules.ai_client import chat, clean_json
    import json as _json
    story = data["story"]
    chapters = story.get("chapters", [])
    ch = next((c for c in chapters if c["index"] == req.chapter_index), None)
    if not ch:
        raise HTTPException(404, "章节不存在")

    prev_ch = next((c for c in chapters if c["index"] == req.chapter_index - 1), None)
    next_ch = next((c for c in chapters if c["index"] == req.chapter_index + 1), None)
    context = ""
    if prev_ch:
        context += f"上一章结尾（第{prev_ch['index']}章《{prev_ch['title']}》）：\n{prev_ch['content'][-300:]}\n\n"
    if next_ch:
        context += f"下一章开头（第{next_ch['index']}章《{next_ch['title']}》）：\n{next_ch['content'][:300]}\n\n"

    instruction_text = f"\n用户修改要求：{req.instruction}" if req.instruction else ""

    prompt = f"""请重新生成以下漫画剧本的第{req.chapter_index}章：

作品：《{story['title']}》
简介：{story.get('synopsis','')}
总章节规划：{story.get('total_chapters_plan', 20)}章

{context}

当前第{req.chapter_index}章标题：《{ch['title']}》
当前内容摘要：{ch['content'][:200]}...
{instruction_text}

要求：
- 保持与前后章节的连贯性
- 不少于1500字，包含丰富对话
- 结尾留悬念

请输出JSON格式：
{{
  "index": {req.chapter_index},
  "title": "章节标题（可以调整）",
  "content": "重新生成的完整章节内容"
}}"""

    system = "你是专业漫画编剧，输出必须是合法JSON，不包含任何其他内容。"
    mc = get_model_config(req.project_id, req.api_key)
    text = await chat(mc["api_key"], system, prompt, max_tokens=8000, provider=mc["provider"], model_name=mc["model_name"])
    new_ch = _json.loads(clean_json(text))

    new_ch["assets_stale"] = True

    for i, c in enumerate(chapters):
        if c["index"] == req.chapter_index:
            chapters[i] = new_ch
            break

    full_text = f"《{story['title']}》\n\n"
    for c in sorted(chapters, key=lambda x: x["index"]):
        full_text += f"第{c['index']}章 {c['title']}\n\n{c['content']}\n\n"
    story["chapters"] = chapters
    story["full_text"] = full_text
    save_project_data(req.project_id, data)
    return new_ch


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
