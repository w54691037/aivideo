from app.deps_storyboard import (
    app,
    HTTPException,
    BaseModel,
    Field,
    TEMPLATES_DIR,
    logger,
    json,
    task_queue,
    publish_pipeline_event,
    _get_model_config,
    _get_video_model,
    _get_output_aspect,
    get_story,
    get_assets,
    get_storyboard,
    get_settings,
    save_storyboard,
    save_settings,
    chat,
    clean_json,
    normalize_output_aspect,
    get_output_aspect_desc,
    VIDEO_MODEL_PROFILES,
    get_v2_reference_hint,
    PLAN_SYSTEM_V2,
    PLAN_PROMPT_V2,
    STORYBOARD_SYSTEM_V2,
    FRAME_PROMPT_V2,
    plan_storyboard_v2,
    generate_storyboard_from_plan_v2,
)

# ════════════════════════════════════════════════════
# 分镜生成（流式 SSE + 非流式兼容）
# ════════════════════════════════════════════════════

GLOBAL_BASE_EXTRACT_PROMPT = """请从以下剧本内容中提取「全局基底」。

全局基底是所有分镜镜头共享的背景设定，包含：
- 时代或世界观背景
- 主要环境气候特征
- 整体光线基调
- 整体色调风格

要求：写成一段简洁的中文描述，100字以内，不加标题，不分项，直接输出描述文字。

剧本内容（节选）：
{story_text}"""


class ExtractGlobalBaseRequest(BaseModel):
    project_id: str
    api_key: str


@app.post("/api/storyboard/extract-global-base")
async def extract_global_base(req: ExtractGlobalBaseRequest):
    story = get_story(req.project_id)
    if not story:
        raise HTTPException(400, "请先生成剧本")
    mc = _get_model_config(req.project_id, req.api_key)
    story_text = story.get("full_text", "")[:2000]
    global_base = await chat(
        mc["api_key"],
        "你是专业影视导演助理，输出简洁精准的中文描述。",
        GLOBAL_BASE_EXTRACT_PROMPT.format(story_text=story_text),
        max_tokens=300, provider=mc["provider"], model_name=mc["model_name"],
    )
    global_base = global_base.strip()
    settings = get_settings(req.project_id)
    settings.setdefault("storyboard_settings", {})["global_base"] = global_base
    save_settings(req.project_id, settings)
    return {"global_base": global_base}


class StoryboardRequest(BaseModel):
    project_id: str
    api_key: str
    template_name: str = "仿真人写实"
    global_base: str = ""
    output_aspect: str = ""


def _build_common_context(project_id: str, req_template: str, req_global_base: str, req_output_aspect: str):
    """提取分镜生成所需的公共上下文，两阶段共用。"""
    story = get_story(project_id)
    if not story:
        raise HTTPException(400, "请先生成剧本")
    assets = get_assets(project_id) or {}
    settings = get_settings(project_id)

    tpl_path = TEMPLATES_DIR / f"{req_template}.txt"
    template_content = tpl_path.read_text(encoding="utf-8") if tpl_path.exists() else ""

    global_base = req_global_base.strip() or settings.get("storyboard_settings", {}).get("global_base", "")
    if not global_base:
        global_base = "（全局基底未设置，AI 将根据剧本内容自行判断）"

    output_aspect = normalize_output_aspect(
        req_output_aspect or settings.get("storyboard_settings", {}).get("output_aspect")
    )
    video_model = _get_video_model(project_id)

    chars = [c for c in assets.get("characters", []) if c and isinstance(c, dict)]
    scenes = [s for s in assets.get("scenes", []) if s and isinstance(s, dict)]
    chars_str = "\n".join(f"{c['id']}: {c['name']}（{c.get('role', '')}）" for c in chars) or "暂无"
    scenes_str = "\n".join(f"{s['id']}: {s['name']}" for s in scenes) or "暂无"
    chapters = sorted(story.get("chapters", []), key=lambda c: c["index"])

    return {
        "story": story,
        "assets": assets,
        "settings": settings,
        "template_content": template_content,
        "global_base": global_base,
        "output_aspect": output_aspect,
        "output_aspect_desc": get_output_aspect_desc(output_aspect),
        "video_model": video_model,
        "video_model_label": VIDEO_MODEL_PROFILES[video_model]["label"],
        "model_reference_hint": get_v2_reference_hint(video_model),
        "chars": chars,
        "scenes": scenes,
        "chars_str": chars_str,
        "scenes_str": scenes_str,
        "chapters": chapters,
    }


def _ensure_frame_duration_meta(storyboard: dict) -> dict:
    frames = storyboard.get("frames") if isinstance(storyboard, dict) else None
    if not isinstance(frames, list):
        return storyboard
    for frame in frames:
        if not isinstance(frame, dict):
            continue
        duration = str(frame.get("duration") or "").strip()
        recommended = str(frame.get("recommended_duration") or "").strip()
        if duration and not recommended:
            frame["recommended_duration"] = duration
        elif recommended and not duration:
            frame["duration"] = recommended
    return storyboard


# ── 阶段一：生成分镜规划 ──

@app.post("/api/storyboard/plan")
async def storyboard_plan(req: StoryboardRequest):
    """
    阶段一：生成分镜规划（快速，约10秒）。
    返回每章建议镜头数、情绪弧线、关键镜头，供用户确认后再生成。
    """
    mc = _get_model_config(req.project_id, req.api_key)
    ctx = _build_common_context(req.project_id, req.template_name, req.global_base, req.output_aspect)
    await publish_pipeline_event(req.project_id, "storyboard", "running", "正在生成分镜规划...")
    try:
        plan = await plan_storyboard_v2(
            story=ctx["story"],
            assets=ctx["assets"],
            api_key=mc["api_key"],
            global_base=ctx["global_base"],
            provider=mc["provider"], model_name=mc["model_name"],
            bypass_cache=True,
        )
    except Exception as e:
        await publish_pipeline_event(req.project_id, "storyboard", "failed", f"分镜规划失败: {e}")
        raise HTTPException(500, f"规划生成失败：{e}")

    # 持久化规划，供阶段二使用
    settings = ctx["settings"]
    settings.setdefault("storyboard_settings", {}).update({
        "plan": plan,
        "global_base": ctx["global_base"],
        "template_name": req.template_name,
        "output_aspect": ctx["output_aspect"],
    })
    save_settings(req.project_id, settings)
    await publish_pipeline_event(req.project_id, "storyboard", "pending", "分镜规划已生成，等待确认")

    return {
        "plan": plan,
        "global_base": ctx["global_base"],
        "output_aspect": ctx["output_aspect"],
        "template_name": req.template_name,
    }


# ── 阶段二：按规划生成分镜 ──

class StoryboardGenerateFromPlanRequest(BaseModel):
    project_id: str
    api_key: str
    template_name: str = "仿真人写实"
    global_base: str = ""
    output_aspect: str = ""
    plan: dict = Field(default_factory=dict)  # 用户确认（可能调整过）后的规划


@app.post("/api/storyboard/generate-from-plan")
async def storyboard_generate_from_plan(req: StoryboardGenerateFromPlanRequest):
    """
    阶段二：按用户确认的规划逐章生成分镜提示词。
    每章携带前章结尾状态，保证衔接连贯。
    通过 TaskQueue 后台执行，前端订阅 /api/tasks/{id}/stream 获取进度。
    """
    mc = _get_model_config(req.project_id, req.api_key)
    ctx = _build_common_context(req.project_id, req.template_name, req.global_base, req.output_aspect)

    plan = req.plan
    if not plan:
        # 没有传入规划时，尝试读取上次保存的
        plan = ctx["settings"].get("storyboard_settings", {}).get("plan", {})
    if not plan:
        raise HTTPException(400, "请先生成分镜规划")

    total_chapters = len(ctx["chapters"])
    await publish_pipeline_event(req.project_id, "storyboard", "running", "分镜生成任务已提交")

    async def _task_fn(task):
        try:
            async def _on_progress(progress: int, total: int, message: str):
                task.update(progress=progress, message=message)

            async def _on_partial(partial_storyboard: dict):
                # 断点可恢复：每章完成后保存一次中间分镜结果
                partial = {
                    **partial_storyboard,
                    "video_model": ctx["video_model"],
                    "output_aspect": ctx["output_aspect"],
                }
                save_storyboard(req.project_id, partial)

            result = await generate_storyboard_from_plan_v2(
                plan=plan,
                story=ctx["story"],
                assets=ctx["assets"],
                api_key=mc["api_key"],
                template_name=req.template_name,
                template_content=ctx["template_content"],
                global_base=ctx["global_base"],
                output_aspect_desc=ctx["output_aspect_desc"],
                video_model_label=ctx["video_model_label"],
                model_reference_hint=ctx["model_reference_hint"],
                provider=mc["provider"],
                model_name=mc["model_name"],
                bypass_cache=True,
                on_progress=_on_progress,
                on_partial=_on_partial,
            )
            storyboard = {
                **result,
                "video_model": ctx["video_model"],
                "output_aspect": ctx["output_aspect"],
            }
            storyboard = _ensure_frame_duration_meta(storyboard)
            save_storyboard(req.project_id, storyboard)

            settings = get_settings(req.project_id)
            settings.setdefault("storyboard_settings", {}).update({
                "global_base": ctx["global_base"],
                "template_name": req.template_name,
                "output_aspect": ctx["output_aspect"],
                "plan": storyboard.get("plan", plan),
            })
            save_settings(req.project_id, settings)

            task.update(progress=total_chapters, message=f"完成，共生成 {storyboard.get('total_frames', 0)} 格分镜")
            await publish_pipeline_event(req.project_id, "storyboard", "completed", "分镜生成完成")
            return storyboard
        except Exception as e:
            await publish_pipeline_event(req.project_id, "storyboard", "failed", f"分镜生成失败: {e}")
            raise

    task = task_queue.submit(
        name=f"分镜生成：{ctx['story'].get('title', '')}",
        coro_fn=_task_fn,
        total=total_chapters,
        project_id=req.project_id,
    )
    return {"task_id": task.task_id, "total_chapters": total_chapters}


# ── 保留原接口（向后兼容，内部走两阶段逻辑）──

@app.post("/api/storyboard/generate")
async def storyboard_generate(req: StoryboardRequest):
    """
    向后兼容接口：自动规划 + 生成，不需要用户介入确认。
    新前端请使用 /plan → 用户确认 → /generate-from-plan 两步流程。
    """
    mc = _get_model_config(req.project_id, req.api_key)
    ctx = _build_common_context(req.project_id, req.template_name, req.global_base, req.output_aspect)
    # 发布开始事件
    await publish_pipeline_event(req.project_id, "storyboard", "running", "正在生成分镜...")

    # 自动规划
    chapters_summary = "\n".join(
        f"第{ch['index']}章《{ch['title']}》：{ch.get('content', '')[:150]}..."
        for ch in ctx["chapters"]
    )
    try:
        plan_text = await chat(
            mc["api_key"], PLAN_SYSTEM_V2,
            PLAN_PROMPT_V2.format(
                title=ctx["story"].get("title", ""),
                chapter_count=len(ctx["chapters"]),
                global_base=ctx["global_base"],
                characters=ctx["chars_str"],
                scenes=ctx["scenes_str"],
                chapters_summary=chapters_summary,
            ),
            max_tokens=3000, provider=mc["provider"], model_name=mc["model_name"],
            bypass_cache=True,
        )
        plan = json.loads(clean_json(plan_text))
    except Exception as e:
        logger.warning(f"自动规划失败，使用默认规划: {e}")
        plan = {
            "chapters": [
                {"chapter_index": ch["index"], "chapter_title": ch["title"],
                 "frame_count": 4, "key_frames": [], "emotion_arc": "", "pacing": "normal"}
                for ch in ctx["chapters"]
            ]
        }

    plan_chapters = {ch["chapter_index"]: ch for ch in plan.get("chapters", [])}
    system = STORYBOARD_SYSTEM_V2.format(template_content=ctx["template_content"])
    pacing_map = {"slow": "舒缓", "normal": "正常", "fast": "紧张密集"}
    all_frames = []
    frame_seq = 1
    prev_ending = "无（第一章）"

    for ch in ctx["chapters"]:
        ch_plan = plan_chapters.get(ch["index"], {})
        frame_count = ch_plan.get("frame_count", 4)
        emotion_arc = ch_plan.get("emotion_arc", "")
        pacing = pacing_map.get(ch_plan.get("pacing", "normal"), "正常")
        key_frames = "、".join(ch_plan.get("key_frames", [])) or "无特殊要求"

        chapter_text = f"第{ch['index']}章 {ch['title']}\n\n{ch['content']}"
        prompt = FRAME_PROMPT_V2.format(
            global_base=ctx["global_base"],
            output_aspect_desc=ctx["output_aspect_desc"],
            video_model_label=ctx["video_model_label"],
            model_reference_hint=ctx["model_reference_hint"],
            template_name=req.template_name,
            chapter_index=ch["index"],
            chapter_title=ch["title"],
            frame_count=frame_count,
            emotion_arc=emotion_arc,
            pacing_label=pacing,
            key_frames=key_frames,
            prev_ending=prev_ending,
            chapter_text=chapter_text[:2000],
            characters=ctx["chars_str"],
            scenes=ctx["scenes_str"],
            seq_start=frame_seq,
        )
        try:
            text = await chat(
                mc["api_key"], system, prompt, max_tokens=6000,
                provider=mc["provider"], model_name=mc["model_name"],
                bypass_cache=True,
            )
            result = json.loads(clean_json(text))
            frames = result.get("frames", [])
            prev_ending = result.get("chapter_ending_state", "")
        except Exception as e:
            logger.warning(f"分镜章节{ch['index']}生成失败: {e}")
            frames = []
            prev_ending = ""

        for frame in frames:
            frame["id"] = frame.get("id") or f"frame_{frame_seq:03d}"
            frame["sequence"] = frame_seq
            frame["chapter"] = ch.get("title", f"第{ch['index']}章")
            all_frames.append(frame)
            frame_seq += 1

    storyboard = {
        "total_frames": len(all_frames),
        "frames": all_frames,
        "global_base": ctx["global_base"],
        "template_name": req.template_name,
        "generated_chapter_count": len(ctx["chapters"]),
        "video_model": ctx["video_model"],
        "output_aspect": ctx["output_aspect"],
        "plan": plan,
    }
    storyboard = _ensure_frame_duration_meta(storyboard)
    save_storyboard(req.project_id, storyboard)
    # 发布完成事件
    await publish_pipeline_event(req.project_id, "storyboard", "completed", "分镜生成完成")

    settings = ctx["settings"]
    settings.setdefault("storyboard_settings", {}).update({
        "global_base": ctx["global_base"],
        "template_name": req.template_name,
        "output_aspect": ctx["output_aspect"],
    })
    save_settings(req.project_id, settings)
    return storyboard


class RegenFrameV2Request(BaseModel):
    project_id: str
    frame_id: str
    api_key: str
    template_name: str = "仿真人写实"
    global_base: str = ""
    output_aspect: str = ""


@app.post("/api/storyboard/regenerate-frame-v2")
async def regen_frame_v2(req: RegenFrameV2Request):
    storyboard = get_storyboard(req.project_id)
    if not storyboard:
        raise HTTPException(400, "请先生成分镜")
    mc = _get_model_config(req.project_id, req.api_key)
    frame = next((f for f in storyboard["frames"] if f["id"] == req.frame_id), None)
    if not frame:
        raise HTTPException(404, "分镜帧不存在")

    tpl_path = TEMPLATES_DIR / f"{req.template_name}.txt"
    template_content = tpl_path.read_text(encoding="utf-8") if tpl_path.exists() else ""

    assets = get_assets(req.project_id) or {}
    chars = [c for c in assets.get("characters", []) if c and isinstance(c, dict)]
    scenes = [s for s in assets.get("scenes", []) if s and isinstance(s, dict)]
    chars_str = "\n".join(f"{c['id']}: {c['name']}（{c.get('role','')}）" for c in chars) or "暂无"
    scenes_str = "\n".join(f"{s['id']}: {s['name']}" for s in scenes) or "暂无"

    video_model = _get_video_model(req.project_id)
    video_model_label = VIDEO_MODEL_PROFILES[video_model]["label"]
    model_reference_hint = get_v2_reference_hint(video_model)
    output_aspect = normalize_output_aspect(req.output_aspect or _get_output_aspect(req.project_id))
    output_aspect_desc = get_output_aspect_desc(output_aspect)

    system = STORYBOARD_SYSTEM_V2.format(template_content=template_content)
    prompt = (
        f"请重新生成以下分镜的视频提示词。\n\n"
        f"全局基底：{req.global_base or '未设置'}\n"
        f"模板：【{req.template_name}】\n"
        f"目标视频模型：{video_model_label}\n"
        f"素材引用规则：{model_reference_hint}\n"
        f"统一输出画幅：{output_aspect_desc}\n"
        f"场景说明：{frame.get('scene_description', '')}\n\n"
        f"本镜头涉及的角色（仅供理解剧情，禁止把外貌信息写入提示词）：{chars_str}\n"
        f"已有场景：{scenes_str}\n\n"
        f"核心要求：\n"
        f"- 角色外貌由参考图全权负责，提示词里禁止描述发型、发色、五官、服装、体型等任何外貌信息\n"
        f"- 只写角色在这一格里的动作和身体语言\n"
        f"- 声音设计：必须包含至少一句人物台词（「」）、人声状态、环境音、特效音；不写背景音乐/配乐/BGM\n\n"
        f"只输出新的video_prompt文字，不要JSON包装，不要任何说明，且只用中文。"
    )

    new_prompt = await chat(
        mc["api_key"], system, prompt, max_tokens=1000,
        provider=mc["provider"], model_name=mc["model_name"],
        bypass_cache=True,
    )
    frame["video_prompt"] = new_prompt.strip()
    for i, f in enumerate(storyboard["frames"]):
        if f["id"] == req.frame_id:
            storyboard["frames"][i]["video_prompt"] = new_prompt.strip()
            break
    storyboard["output_aspect"] = output_aspect
    save_storyboard(req.project_id, storyboard)
    return {"video_prompt": new_prompt.strip()}


class UpdateStoryboardFrameRequest(BaseModel):
    project_id: str
    frame_id: str
    duration: str = ""
    video_prompt: str = ""


@app.post("/api/storyboard/update-frame")
async def update_storyboard_frame(req: UpdateStoryboardFrameRequest):
    storyboard = get_storyboard(req.project_id)
    if not storyboard:
        raise HTTPException(400, "请先生成分镜")
    frames = storyboard.get("frames") or []
    frame = next((f for f in frames if str(f.get("id") or "") == req.frame_id), None)
    if not frame:
        raise HTTPException(404, "分镜帧不存在")

    has_changes = False

    if req.duration is not None:
        new_duration = str(req.duration or "").strip()
        old_duration = str(frame.get("duration") or "").strip()
        if new_duration and new_duration != old_duration:
            if not str(frame.get("recommended_duration") or "").strip() and old_duration:
                frame["recommended_duration"] = old_duration
            frame["duration"] = new_duration
            has_changes = True

    if req.video_prompt is not None:
        new_prompt = str(req.video_prompt or "").strip()
        if new_prompt:
            old_prompt_obj = frame.get("video_prompt")
            old_prompt = ""
            if isinstance(old_prompt_obj, str):
                old_prompt = old_prompt_obj.strip()
            elif isinstance(old_prompt_obj, dict):
                old_prompt = str(old_prompt_obj.get("full_prompt") or "").strip()
            if new_prompt != old_prompt:
                if isinstance(old_prompt_obj, dict):
                    next_prompt = dict(old_prompt_obj)
                    next_prompt["full_prompt"] = new_prompt
                    frame["video_prompt"] = next_prompt
                else:
                    frame["video_prompt"] = new_prompt
                has_changes = True

    if has_changes:
        save_storyboard(req.project_id, storyboard)
    return {"ok": True, "frame": frame, "updated": has_changes}


class StoryboardPromptAssistantRequest(BaseModel):
    project_id: str
    api_key: str
    frame_id: str
    current_prompt: str = ""
    user_message: str = ""


@app.post("/api/storyboard/prompt-assistant")
async def storyboard_prompt_assistant(req: StoryboardPromptAssistantRequest):
    storyboard = get_storyboard(req.project_id)
    if not storyboard:
        raise HTTPException(400, "请先生成分镜")
    frame = next((f for f in (storyboard.get("frames") or []) if str(f.get("id") or "") == req.frame_id), None)
    if not frame:
        raise HTTPException(404, "分镜帧不存在")

    mc = _get_model_config(req.project_id, req.api_key)
    settings = get_settings(req.project_id) or {}
    output_aspect = normalize_output_aspect((settings.get("storyboard_settings") or {}).get("output_aspect"))
    output_aspect_desc = get_output_aspect_desc(output_aspect)
    video_model = _get_video_model(req.project_id)
    video_model_label = VIDEO_MODEL_PROFILES[video_model]["label"]
    ref_hint = get_v2_reference_hint(video_model)

    system = (
        "你是漫剧分镜提示词导演。"
        "输出必须只有一段可直接用于视频生成的中文提示词，不要解释，不要Markdown。"
    )
    user = (
        f"镜头ID：{req.frame_id}\n"
        f"章节：{frame.get('chapter', '')}\n"
        f"场景说明：{frame.get('scene_description', '')}\n"
        f"镜头类型：{frame.get('shot_type', '')}\n"
        f"情绪：{frame.get('emotion', '')}\n"
        f"时长：{frame.get('duration', '')}\n"
        f"统一画幅：{output_aspect_desc}\n"
        f"目标视频模型：{video_model_label}\n"
        f"素材引用规则：{ref_hint}\n"
        f"当前提示词：{req.current_prompt or '无'}\n"
        f"用户要求：{req.user_message or '请优化提示词可执行性'}\n\n"
        "硬性要求："
        "1) 必须写明人物动作、镜头运动、光影、声音；"
        "2) 至少一句台词（「」）、人声状态、环境音、特效音；"
        "3) 禁止背景音乐/配乐/BGM；"
        "4) 只输出最终提示词。"
    )
    text = await chat(
        mc["api_key"],
        system,
        user,
        max_tokens=1400,
        provider=mc["provider"],
        model_name=mc["model_name"],
        bypass_cache=True,
    )
    suggested_prompt = str(text or "").strip().strip("`")
    return {"suggested_prompt": suggested_prompt}


class TemplateAssistantRequest(BaseModel):
    project_id: str
    api_key: str
    template_name: str = ""
    current_content: str = ""
    user_message: str = ""


@app.post("/api/storyboard/template-assistant")
async def storyboard_template_assistant(req: TemplateAssistantRequest):
    mc = _get_model_config(req.project_id, req.api_key)
    settings = get_settings(req.project_id) or {}
    sb = settings.get("storyboard_settings") if isinstance(settings.get("storyboard_settings"), dict) else {}
    style = settings.get("style") if isinstance(settings.get("style"), dict) else {}
    output_aspect = normalize_output_aspect(sb.get("output_aspect"))
    output_aspect_desc = get_output_aspect_desc(output_aspect)
    style_base = str(style.get("base") or "").strip()
    style_video = str(style.get("video") or "").strip()

    system = (
        "你是漫剧分镜提示词模板设计师。"
        "你的输出将直接保存为模板文件，必须可执行、可复用、结构清晰。"
        "只输出模板正文，不要解释，不要Markdown代码块。"
    )
    user = (
        f"模板名称：{req.template_name or '自定义模板'}\n"
        f"项目统一画幅：{output_aspect_desc}\n"
        f"项目风格基线：{style_base or '未设置'}\n"
        f"视频风格偏好：{style_video or '未设置'}\n"
        f"当前模板内容：{req.current_content or '无'}\n"
        f"用户目标：{req.user_message or '请生成一份可直接用于分镜提示词产出的模板规则'}\n\n"
        "输出要求：\n"
        "1) 明确提示词结构顺序（镜头语言、角色动作、场景、光影、声音、禁忌项）；\n"
        "2) 明确角色外貌引用规则（由参考图承担，文本不重复描述外貌）；\n"
        "3) 明确声音规则（必须台词、人声状态、环境音、特效音；禁止BGM）；\n"
        "4) 明确时长、画幅、镜头运动等硬约束写法；\n"
        "5) 给出 1 段“输出格式示例”。\n"
        "请只返回模板文本。"
    )

    text = await chat(
        mc["api_key"],
        system,
        user,
        max_tokens=2200,
        provider=mc["provider"],
        model_name=mc["model_name"],
        bypass_cache=True,
    )
    suggested_template = str(text or "").strip().strip("`")
    return {"suggested_template": suggested_template}
