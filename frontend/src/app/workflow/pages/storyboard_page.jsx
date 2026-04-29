function StoryboardPage({
  project,
  apiKey,
  videoApiKey,
  videoProvider,
  videoEndpoint,
  videoStatusEndpoint,
  videoModelId,
  videoBaseUrl,
  videoModelName,
  videoSecretKey,
  videoPublicBaseUrl,
  videoModelOptions = DEFAULT_VIDEO_MODEL_OPTIONS,
  outputAspectOptions = DEFAULT_OUTPUT_ASPECT_OPTIONS,
  toast,
  onUpdated
}) {
  const [loading, setLoading] = useState(false);
  const [storyboard, setStoryboard] = useState(project?.storyboard || null);
  const [regenLoading, setRegenLoading] = useState({});
  const [activeChapter, setActiveChapter] = useState(null);
  const [activeFrameId, setActiveFrameId] = useState(null);
  const [expandedGroups, setExpandedGroups] = useState({ 0: true });
  const CHAPTER_GROUP_SIZE = 10;
  const WINDOW_SIZE = 2; // 当前帧前后各显示几帧
  const [images, setImages] = useState({ characters: {}, scenes: {} });
  const [assetLibrary, setAssetLibrary] = useState(null);
  const [filterChapter, setFilterChapter] = useState('');
  const [videoModel, setVideoModel] = useState(project?.video_model || project?.storyboard?.video_model || 'seedance2.0');
  const [videoResolution, setVideoResolution] = useState(
    String(project?.storyboard_settings?.video_resolution || project?.global_settings?.default_params?.video_quality || '1080p')
      .trim()
      .toUpperCase() === '720P' ? '720P' : '1080P'
  );
  const [outputAspect, setOutputAspect] = useState(
    normalizeOutputAspect(project?.storyboard_settings?.output_aspect || project?.storyboard?.output_aspect || '16:9')
  );
  const [savingVideoModel, setSavingVideoModel] = useState(false);

  const [videoResults, setVideoResults] = useState([]);
  const [videoGenerating, setVideoGenerating] = useState({});
  const [referenceUploading, setReferenceUploading] = useState({});
  const [referenceLocking, setReferenceLocking] = useState({});

  const [styleAnchor, setStyleAnchor] = useState(project?.storyboard_settings?.style_anchor || '');
  const [showRulesModal, setShowRulesModal] = useState(false);
  const [rulesEditorText, setRulesEditorText] = useState('');
  const [isCustomRules, setIsCustomRules] = useState(false);
  const [rulesLoading, setRulesLoading] = useState(false);
  const [savingRules, setSavingRules] = useState(false);

  const [generateProgress, setGenerateProgress] = useState('');
  const [generateTaskId, setGenerateTaskId] = useState('');
  const [selectedChapterIndices, setSelectedChapterIndices] = useState(new Set());
  const [navStoryExpanded, setNavStoryExpanded] = useState(false);
  const generateUnsubRef = useRef(null);
  const localUploadInputRef = useRef(null);
  const pendingLocalUploadRef = useRef(null);
  const activeFrameIdRef = useRef(activeFrameId);
  // 用户主动选择的帧（仅由用户点击更新，不受 effects 影响）
  const userSelectedFrameIdRef = useRef(activeFrameId);
  // 同步 ref
  useEffect(() => { activeFrameIdRef.current = activeFrameId; }, [activeFrameId]);
  const prevProjectIdRef = useRef(project?.id);
  const { subscribeTask } = useTaskProgress();
  const { startVideoPoll, getActivePollingFrameIds } = useVideoPoll();
  // 标记首次恢复轮询已完成（防止重复执行）
  const pollRecoveryDoneRef = useRef(false);

  // 页面挂载时恢复正在轮询的任务状态
  useEffect(() => {
    const active = getActivePollingFrameIds(); // { frameId: taskId }
    if (Object.keys(active).length === 0) return;
    // 恢复 generating 状态
    setVideoGenerating(s => {
      const next = { ...s };
      Object.keys(active).forEach(fid => { next[fid] = true; });
      return next;
    });
    // 重新注册 callbacks，让切回来的页面能收到完成通知
    Object.entries(active).forEach(([fid, tid]) => {
      startVideoPoll(tid, {
        onPolling: (rec) => {
          if (!rec?.id) return;
          setVideoResults(prev => prev.map(v => v.id === rec.id ? rec : v));
        },
        onDone: async () => {
          setVideoGenerating(s => ({ ...s, [fid]: false }));
          await loadVideoResults();
          toast('视频生成完成，已自动回填预览！', 'success');
        },
        onFailed: (rec) => {
          setVideoGenerating(s => ({ ...s, [fid]: false }));
          toast(`视频生成失败：${rec?.error || rec?.status || '未知错误'}`, 'error');
        },
      }, 5000, fid);
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 页面刷新/首次挂载时：从 video_results 中恢复 polling/pending 任务的轮询
  // 也用于强制拉取最新 video_results 数据
  const videoResultsMountRef = useRef(false);
  useEffect(() => {
    if (videoResultsMountRef.current) return;
    if (!project?.id) return;
    videoResultsMountRef.current = true;
    (async () => {
      try {
        const res = await fetch(`${API}/api/videos/${project.id}`);
        if (!res.ok) return;
        const data = await res.json();
        const records = data.videos || [];
        setVideoResults(records);
        // 恢复 polling/pending 记录的轮询
        records.forEach(rec => {
          if (rec.status !== 'polling' && rec.status !== 'pending') return;
          const rawId = (rec.id || '').trim();
          const taskId = rawId.startsWith('vid_') ? rawId.slice(4) : rawId;
          if (!taskId || !rec.frame_id) return;
          setVideoGenerating(s => ({ ...s, [rec.frame_id]: true }));
          startVideoPoll(taskId, {
            onPolling: (r) => {
              if (!r?.id) return;
              setVideoResults(prev => prev.map(v => v.id === r.id ? r : v));
            },
            onDone: async () => {
              setVideoGenerating(s => ({ ...s, [rec.frame_id]: false }));
              toast('视频生成完成，已自动回填预览！', 'success');
              // 重新拉取完整列表
              try {
                const r2 = await fetch(`${API}/api/videos/${project.id}`);
                if (r2.ok) setVideoResults((await r2.json()).videos || []);
              } catch (_) {}
            },
            onFailed: (r) => {
              setVideoGenerating(s => ({ ...s, [rec.frame_id]: false }));
              toast(`视频生成失败：${r?.error || r?.status || '未知错误'}`, 'error');
            },
          }, 5000, rec.frame_id);
        });
      } catch (_) {}
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const newStoryboard = project?.storyboard || null;
    setStoryboard(newStoryboard);
    const newFrames = newStoryboard?.format_version === 2
      ? (newStoryboard.chapters || []).slice().sort((a, b) => (a.chapter_index ?? 9999) - (b.chapter_index ?? 9999)).flatMap(ch => ch.frames || [])
      : (newStoryboard?.frames || []);
    const newChapters = [...new Set(newFrames.map(f => f.chapter).filter(Boolean))];
    // 保留当前章节/帧，只在不存在时才重置（用 ref 避免异步时序问题）
    setActiveChapter(prev => newChapters.includes(prev) ? prev : (newChapters[0] || null));
    setActiveFrameId(prev => {
      const saved = activeFrameIdRef.current;
      if (newFrames.some(f => f.id === saved)) return saved;
      return newFrames.some(f => f.id === prev) ? prev : null;
    });
    setReferenceUploading({});
    setReferenceLocking({});
    setVideoModel(project?.video_model || project?.storyboard?.video_model || 'seedance2.0');
    setVideoResolution(
      String(project?.storyboard_settings?.video_resolution || project?.global_settings?.default_params?.video_quality || '1080p')
        .trim()
        .toUpperCase() === '720P' ? '720P' : '1080P'
    );
    setOutputAspect(
      normalizeOutputAspect(project?.storyboard_settings?.output_aspect || project?.storyboard?.output_aspect || '16:9')
    );
    // light refresh 时（onUpdated 引起 parent 重取数据），只同步 storyboard 状态，不重置过滤器/生成中
    if (prevProjectIdRef.current !== project?.id) {
      setFilterChapter('');
      setVideoGenerating({});
      if (project) {
        loadImages();
        loadAssetLibrary();
        loadVideoResults();
      }
    }
    prevProjectIdRef.current = project?.id;
    setStyleAnchor(project?.storyboard_settings?.style_anchor || '');
  }, [project?.id, project?.storyboard, project?.video_model, project?.storyboard_settings?.output_aspect]);

  // 单独监听 pending_generate_task_id，mount 时和值变化时都恢复订阅
  useEffect(() => {
    const pendingGenId = project?.storyboard_settings?.pending_generate_task_id || '';
    if (!pendingGenId) {
      // 没有挂起任务时，若当前不在生成中则清空状态
      if (!generateUnsubRef.current) {
        setLoading(false);
        setGenerateTaskId('');
        setGenerateProgress('');
      }
      return;
    }
    // 已经在订阅同一个任务，不重复订阅
    if (generateTaskId === pendingGenId && generateUnsubRef.current) return;

    if (generateUnsubRef.current) { generateUnsubRef.current(); generateUnsubRef.current = null; }

    fetch(`${API}/api/tasks/${pendingGenId}`).then(r => {
      if (!r.ok) {
        setLoading(false);
        setGenerateTaskId('');
        setGenerateProgress('');
        return;
      }
      setLoading(true);
      setGenerateTaskId(pendingGenId);
      setGenerateProgress('正在恢复生成任务...');
      generateUnsubRef.current = subscribeTask(pendingGenId, {
        onProgress: (p) => {
          setGenerateProgress(`${p.progress || 0}/${p.total || '?'} - ${p.message || ''}`);
        },
        onDone: async () => {
          setLoading(false);
          setGenerateProgress('');
          generateUnsubRef.current = null;
          toast('分镜生成完成！', 'success');
          if (onUpdated) await onUpdated();
        },
        onFailed: (p) => {
          setLoading(false);
          setGenerateProgress('');
          generateUnsubRef.current = null;
          toast('生成失败：' + (p?.error || '未知错误'), 'error');
        },
      });
    }).catch(() => {
      setLoading(false);
      setGenerateTaskId('');
      setGenerateProgress('');
    });
  }, [project?.storyboard_settings?.pending_generate_task_id]);

  useEffect(() => {
    if (!frames.length) {
      if (activeChapter !== null) setActiveChapter(null);
      if (activeFrameId !== null) setActiveFrameId(null);
      return;
    }

    const nextChapters = [...new Set(frames.map(f => f.chapter).filter(Boolean))];
    const nextChapter = nextChapters.includes(activeChapter) ? activeChapter : (nextChapters[0] || null);
    if ((nextChapter || null) !== (activeChapter || null)) {
      setActiveChapter(nextChapter);
    }

    const nextChapterFrames = frames.filter(f => f.chapter === nextChapter);
    // 优先使用 state，再依次用用户点击 ref 和状态同步 ref
    const preferredFrameId = activeFrameId || userSelectedFrameIdRef.current || activeFrameIdRef.current;
    const nextFrameId = nextChapterFrames.some(f => f.id === preferredFrameId)
      ? preferredFrameId
      : (nextChapterFrames[0]?.id || null);
    if ((nextFrameId || null) !== (activeFrameId || null)) {
      setActiveFrameId(nextFrameId);
    }
  }, [storyboard, activeChapter, activeFrameId]);

  useEffect(() => {
    return () => {
      if (generateUnsubRef.current) { generateUnsubRef.current(); generateUnsubRef.current = null; }
    };
  }, []);

  async function saveStyleAnchor(value) {
    try {
      const res = await fetch(`${API}/api/storyboard/style-anchor`, {
        method: 'POST',
        headers: {'Content-Type':'application/json'},
        body: JSON.stringify({project_id: project.id, style_anchor: value})
      });
      if (!res.ok) throw new Error((await res.json().catch(()=>({}))).detail || '保存失败');
      toast('风格锚定已保存', 'success');
    } catch(e) {
      toast(`保存失败：${e.message || e}`, 'error');
    }
  }

  async function loadEffectiveRules() {
    setRulesLoading(true);
    try {
      const res = await fetch(`${API}/api/storyboard/effective-rules?project_id=${project.id}`);
      const data = await res.json();
      setRulesEditorText(data.rules || '');
      setIsCustomRules(data.is_custom || false);
    } catch(e) {
      toast('加载规则失败', 'error');
    }
    setRulesLoading(false);
  }

  async function saveCustomSystemPrompt() {
    setSavingRules(true);
    try {
      const res = await fetch(`${API}/api/storyboard/custom-system-prompt`, {
        method: 'POST',
        headers: {'Content-Type':'application/json'},
        body: JSON.stringify({project_id: project.id, custom_system_prompt: rulesEditorText})
      });
      if (!res.ok) throw new Error((await res.json().catch(()=>({}))).detail || '保存失败');
      toast('规则已保存，下次生成分镜时生效', 'success');
      setShowRulesModal(false);
    } catch(e) {
      toast(`保存失败：${e.message || e}`, 'error');
    }
    setSavingRules(false);
  }

  async function resetCustomRules() {
    if (!confirm('确定恢复默认规则？你的自定义修改将被清除。')) return;
    setRulesLoading(true);
    try {
      const res = await fetch(`${API}/api/storyboard/custom-system-prompt`, {
        method: 'POST',
        headers: {'Content-Type':'application/json'},
        body: JSON.stringify({project_id: project.id, custom_system_prompt: ''})
      });
      if (!res.ok) throw new Error('恢复失败');
      await loadEffectiveRules();
      setIsCustomRules(false);
      toast('已恢复默认规则', 'success');
    } catch(e) {
      toast(`恢复失败：${e.message || e}`, 'error');
    }
    setRulesLoading(false);
  }

  function openRulesEditor() {
    loadEffectiveRules();
    setShowRulesModal(true);
  }

  async function loadImages() {
    try {
      const res = await fetch(`${API}/api/images/${project.id}`);
      setImages(await res.json());
    } catch(e) { console.error('loadImages 失败:', e); }
  }

  async function loadAssetLibrary() {
    if (!project?.id) return;
    try {
      const res = await fetch(`${API}/api/assets/library/${project.id}`);
      if (!res.ok) return;
      const data = await res.json();
      setAssetLibrary({
        characters: data.characters || [],
        scenes: data.scenes || [],
        asset_groups: data.asset_groups || [],
      });
    } catch (err) { console.error('loadAssetLibrary 失败:', err); }
  }

  async function lockAssetReference(category, itemId, assetId, frameId = '', options = {}) {
    if (!project?.id) return;
    const lockKey = buildReferenceUploadKey(category, itemId, frameId);
    setReferenceLocking(prev => ({ ...prev, [lockKey]: true }));
    try {
      // assetId 为空字符串时表示清除全部锁定（mode=replace，asset_id=''）
      const mode = assetId && options?.append ? 'append' : 'replace';
      const res = await fetch(`${API}/api/assets/lock-reference`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: project.id,
          category,
          item_id: itemId,
          asset_id: assetId || '',
          frame_id: frameId || '',
          mode,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '锁定失败');
      await loadAssetLibrary();
      await loadImages();
      onUpdated && onUpdated();
      if (!options?.silentSuccess) {
        toast(assetId ? '已从资产库锁定参考图' : '已清除锁定', 'success');
      }
    } catch (e) {
      toast(`锁定失败：${e.message || e}`, 'error');
      throw e;
    } finally {
      setReferenceLocking(prev => {
        const next = { ...prev };
        delete next[lockKey];
        return next;
      });
    }
  }

  // 解锁单张参考图（多图数组中的某一个 lockValue）
  async function unlockSingleRef(category, itemId, lockValueToRemove, frameId = '') {
    if (!project?.id) return;
    const lockKey = buildReferenceUploadKey(category, itemId, frameId);
    setReferenceLocking(prev => ({ ...prev, [lockKey]: true }));
    try {
      const res = await fetch(`${API}/api/assets/unlock-single-ref`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: project.id,
          category,
          item_id: itemId,
          lock_value: lockValueToRemove,
          frame_id: frameId || '',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '解锁失败');
      await loadAssetLibrary();
      await loadImages();
      onUpdated && onUpdated();
      toast('已移除该参考图', 'success');
    } catch (e) {
      toast(`移除失败：${e.message || e}`, 'error');
    } finally {
      setReferenceLocking(prev => {
        const next = { ...prev };
        delete next[lockKey];
        return next;
      });
    }
  }

  async function uploadAndLockReferenceFile(file, category, itemId, frameId = '') {
    if (!project?.id || !file) return;
    const uploadKey = buildReferenceUploadKey(category, itemId, frameId);
    setReferenceUploading(prev => ({ ...prev, [uploadKey]: true }));
    try {
      const form = new FormData();
      form.append('project_id', project.id);
      form.append('entity_id', itemId);
      form.append('asset_type', category === 'characters' ? 'R' : 'M');
      form.append('outfit_label', '');
      form.append('source_note', 'storyboard_local_upload');
      form.append('source', 'storyboard_upload');
      form.append('file', file);
      const upRes = await fetch(`${API}/api/assets/upload`, { method: 'POST', body: form });
      const upData = await upRes.json().catch(() => ({}));
      if (!upRes.ok) throw new Error(upData.detail || '上传失败');
      if (upData.asset_id) {
        // append 模式：追加锁定，不覆盖已有锁定
        await lockAssetReference(category, itemId, upData.asset_id, frameId, { silentSuccess: true, append: true });
        toast('上传成功并已追加锁定', 'success');
      } else {
        await loadAssetLibrary();
        await loadImages();
        toast('上传成功，已同步资产库', 'success');
      }
    } catch (err) {
      toast(`上传失败：${err.message || err}`, 'error');
    } finally {
      setReferenceUploading(prev => {
        const next = { ...prev };
        delete next[uploadKey];
        return next;
      });
    }
  }

  function uploadAndLockReference(category, itemId, frameId = '') {
    if (!project?.id) return;
    pendingLocalUploadRef.current = { category, itemId, frameId };
    if (!localUploadInputRef.current) {
      toast('上传控件未就绪，请刷新后重试', 'error');
      return;
    }
    localUploadInputRef.current.value = '';
    localUploadInputRef.current.click();
  }

  function onLocalUploadInputChange(e) {
    const file = e.target.files?.[0];
    const pending = pendingLocalUploadRef.current;
    pendingLocalUploadRef.current = null;
    if (!file || !pending) return;
    uploadAndLockReferenceFile(file, pending.category, pending.itemId, pending.frameId);
  }

  // 修复问题6：loadVideoResults 是 videoResults 的唯一更新入口
  async function loadVideoResults() {
    if (!project?.id) return;
    try {
      const res = await fetch(`${API}/api/videos/${project.id}`);
      if (!res.ok) return;
      const data = await res.json();
      setVideoResults(data.videos || []);
    } catch (err) { console.error('loadVideoResults 失败:', err); }
  }

  async function deleteVideoRecord(videoId) {
    if (!project?.id || !videoId) return;
    const ok = window.confirm('确认删除这个视频结果吗？删除后不可恢复。');
    if (!ok) return;
    try {
      const res = await fetch(`${API}/api/videos/${project.id}/${videoId}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '删除失败');
      await loadVideoResults();
      toast('视频已删除', 'success');
    } catch (e) {
      toast(`删除失败：${e.message || e}`, 'error');
    }
  }

async function generateDirect() {
    if (!apiKey) return toast('请先填写 API Key', 'error');
    if (!project?.story) return toast('请先生成剧本', 'error');
    setLoading(true);
    setGenerateProgress('正在提交生成任务...');
    try {
      const res = await fetch(`${API}/api/storyboard/generate-direct`, {
        method: 'POST',
        headers: {'Content-Type':'application/json'},
        body: JSON.stringify({
          project_id: project.id,
          api_key: apiKey,
          output_aspect: outputAspect,
          chapter_indices: selectedChapterIndices.size > 0 ? [...selectedChapterIndices] : null,
          append_mode: selectedChapterIndices.size > 0,
          force_replan: true,
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '生成失败');
      const taskId = data.task_id;
      const totalChapters = data.total_chapters || 0;
      if (!taskId) throw new Error('后端未返回 task_id');
      setGenerateTaskId(taskId);
      setGenerateProgress('正在分析剧本结构...');
      if (generateUnsubRef.current) { generateUnsubRef.current(); generateUnsubRef.current = null; }
      generateUnsubRef.current = subscribeTask(taskId, {
        onProgress: (p) => {
          setGenerateProgress(`${p.progress || 0}/${p.total || totalChapters + 1} - ${p.message || ''}`);
        },
        onDone: async () => {
          setLoading(false);
          setGenerateProgress('');
          generateUnsubRef.current = null;
          toast('分镜生成完成！', 'success');
          if (onUpdated) await onUpdated();
        },
        onFailed: (p) => {
          setLoading(false);
          setGenerateProgress('');
          generateUnsubRef.current = null;
          toast('生成失败：' + (p?.error || '未知错误'), 'error');
        },
      });
    } catch(e) {
      setLoading(false);
      setGenerateProgress('');
      toast('生成失败：' + e.message, 'error');
    }
  }

  async function regenFrame(frameId) {
    if (!apiKey) return;
    setRegenLoading(r => ({...r, [frameId]: true}));
    try {
      const res = await fetch(`${API}/api/storyboard/regenerate-frame-v2`, {
        method: 'POST',
        headers: {'Content-Type':'application/json'},
        body: JSON.stringify({
          project_id: project.id,
          frame_id: frameId,
          api_key: apiKey,
          output_aspect: outputAspect,
        })
      });
      if (!res.ok) throw new Error();
      const data = await res.json();
      setStoryboard(prev => {
        const next = JSON.parse(JSON.stringify(prev));
        // 处理 V2 格式（chapters 嵌套）
        if (next?.format_version === 2) {
          for (const ch of next.chapters || []) {
            const frame = (ch.frames || []).find(f => f.id === frameId);
            if (frame) { frame.video_prompt = data.video_prompt; break; }
          }
        } else {
          const frame = (next.frames || []).find(f => f.id === frameId);
          if (frame) frame.video_prompt = data.video_prompt;
        }
        return next;
      });
      toast('提示词已更新', 'success');
    } catch(e) {
      toast('重新生成失败', 'error');
    }
    setRegenLoading(r => ({...r, [frameId]: false}));
  }

  async function updateFrame(frameId, patch = {}) {
    if (!project?.id || !frameId) return null;
    const body = {
      project_id: project.id,
      frame_id: frameId,
      duration: patch.duration ?? '',
      video_prompt: patch.video_prompt ?? '',
    };
    const res = await fetch(`${API}/api/storyboard/update-frame`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || '保存分镜失败');
    const nextFrame = data.frame || null;
    if (nextFrame) {
      setStoryboard(prev => {
        if (!prev) return prev;
        const frames = (prev.frames || []).map(f => (f.id === frameId ? { ...f, ...nextFrame } : f));
        return { ...prev, frames };
      });
    }
    onUpdated && onUpdated();
    return nextFrame;
  }

  async function saveVideoModel(nextModel) {
    if (!project?.id) return;
    setSavingVideoModel(true);
    try {
      const res = await fetch(`${API}/api/video-model-config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: project.id,
          video_model: nextModel,
          output_aspect: outputAspect,
          output_resolution: videoResolution,
        })
      });
      let data = {};
      try { data = await res.json(); } catch (_) {}
      if (!res.ok) throw new Error(data.detail || '保存失败');
      setVideoModel(data.video_model || nextModel);
      setOutputAspect(normalizeOutputAspect(data.output_aspect || outputAspect));
      setVideoResolution(String(data.output_resolution || videoResolution || '1080P').toUpperCase() === '720P' ? '720P' : '1080P');
      toast('视频模型已切换', 'success');
      onUpdated && onUpdated();
    } catch (e) {
      toast('切换失败：' + e.message, 'error');
    }
    setSavingVideoModel(false);
  }

  async function saveOutputAspect(nextAspect) {
    if (!project?.id) return;
    setSavingVideoModel(true);
    try {
      const currentModel = videoModel || 'seedance2.0';
      const res = await fetch(`${API}/api/video-model-config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: project.id,
          video_model: currentModel,
          output_aspect: nextAspect,
          output_resolution: videoResolution,
        })
      });
      let data = {};
      try { data = await res.json(); } catch (_) {}
      if (!res.ok) throw new Error(data.detail || '保存失败');
      const normalizedAspect = normalizeOutputAspect(data.output_aspect || nextAspect);
      setOutputAspect(normalizedAspect);
      setVideoResolution(String(data.output_resolution || videoResolution || '1080P').toUpperCase() === '720P' ? '720P' : '1080P');
      if (storyboard) {
        setStoryboard(prev => prev ? { ...prev, output_aspect: normalizedAspect } : prev);
      }
      toast('输出画幅已切换', 'success');
      onUpdated && onUpdated();
    } catch (e) {
      toast('切换失败：' + e.message, 'error');
    }
    setSavingVideoModel(false);
  }

  async function saveVideoResolution(nextResolution) {
    if (!project?.id) return;
    setSavingVideoModel(true);
    try {
      const currentModel = videoModel || 'seedance2.0';
      const currentAspect = outputAspect || '16:9';
      const normalizedRes = String(nextResolution || '').trim().toUpperCase() === '720P' ? '720P' : '1080P';
      const res = await fetch(`${API}/api/video-model-config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: project.id,
          video_model: currentModel,
          output_aspect: currentAspect,
          output_resolution: normalizedRes,
        })
      });
      let data = {};
      try { data = await res.json(); } catch (_) {}
      if (!res.ok) throw new Error(data.detail || '保存失败');
      const savedRes = String(data.output_resolution || normalizedRes).toUpperCase() === '720P' ? '720P' : '1080P';
      setVideoResolution(savedRes);
      toast('视频清晰度已切换', 'success');
      onUpdated && onUpdated();
    } catch (e) {
      toast('切换失败：' + e.message, 'error');
    }
    setSavingVideoModel(false);
  }

  async function generateVideoForFrame(frameId, promptLang = 'zh') {
    if (!project?.id) return;
    if (!videoApiKey) return toast('请先在 API 配置中心填写视频 API Key', 'error');
    const pv = videoProvider || 'generic';
    const isProxy = pv === 'generic';
    const pvDefaults = VIDEO_PROVIDER_DEFAULTS[pv] || {};
    if (isProxy && !videoBaseUrl) return toast('请先填写中转 API 地址', 'error');
    if (pv === 'volcengine') {
      if (!videoSecretKey) return toast('请先填写 Secret Access Key', 'error');
    } else if (!isProxy && !(videoEndpoint || pvDefaults.endpoint)) {
      return toast('请先填写视频提交接口 URL', 'error');
    }

    setVideoGenerating(s => ({ ...s, [frameId]: true }));
    try {
      const res = await fetch(`${API}/api/videos/generate-frame`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: project.id,
          frame_id: frameId,
          video_api_key: videoApiKey,
          video_secret_key: videoSecretKey || '',
          video_provider: pv,
          video_endpoint: isProxy ? '' : (videoEndpoint || pvDefaults.endpoint || ''),
          video_status_endpoint: isProxy ? '' : (videoStatusEndpoint || ''),
          video_model_id: isProxy ? '' : (videoModelId || pvDefaults.modelId || ''),
          video_base_url: isProxy ? videoBaseUrl : '',
          video_model_name: isProxy ? videoModelName : '',
          video_public_base_url: videoPublicBaseUrl || '',
          prompt_lang: promptLang,
          auto_download: true
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '提交失败');

      const status = data.status;
      const taskId = data.task_id;
      const record = data.record;

      if (record) {
        setVideoResults(prev => {
          const next = prev.filter(v => v.id !== record.id);
          return [record, ...next];
        });
      }

      if (status === 'done') {
        setVideoGenerating(s => ({ ...s, [frameId]: false }));
        await loadVideoResults();
        toast('视频生成完成！', 'success');
        return;
      }

      if (taskId && (status === 'polling' || status === 'pending')) {
        toast(data.message || '视频已提交，后台生成中...', 'info');
        startVideoPoll(taskId, {
          onPolling: (rec) => {
            if (!rec?.id) return;
            setVideoResults(prev => prev.map(v => v.id === rec.id ? rec : v));
          },
          onDone: async () => {
            setVideoGenerating(s => ({ ...s, [frameId]: false }));
            await loadVideoResults();
            onUpdated && onUpdated();
            toast('视频生成完成，已自动回填预览！', 'success');
          },
          onFailed: (rec) => {
            setVideoGenerating(s => ({ ...s, [frameId]: false }));
            toast(`视频生成失败：${rec?.error || rec?.status || '未知错误'}`, 'error');
          },
        }, 5000, frameId);
        return;
      }

      setVideoGenerating(s => ({ ...s, [frameId]: false }));
      toast(data.message || '任务已提交，请稍后刷新查看', 'info');
    } catch (e) {
      setVideoGenerating(s => ({ ...s, [frameId]: false }));
      toast('生视频失败：' + (e.message || e), 'error');
    }
  }

  const frames = useMemo(() => {
    if (!storyboard) return [];
    if (storyboard.format_version === 2 && Array.isArray(storyboard.chapters)) {
      return storyboard.chapters
        .slice().sort((a, b) => (a.chapter_index ?? 9999) - (b.chapter_index ?? 9999))
        .flatMap(ch => ch.frames || []);
    }
    return storyboard.frames || [];
  }, [storyboard]);

  const chapterStatusMap = useMemo(() => {
    const map = {};
    if (storyboard?.format_version === 2) {
      (storyboard.chapters || []).forEach(ch => {
        map[ch.chapter_title] = ch.status;
      });
    }
    return map;
  }, [storyboard]);
  const imageLocks = project?.image_locks || { characters: {}, scenes: {} };
  const activeVideoModel = videoModel || project?.video_model || storyboard?.video_model || 'seedance2.0';
  const activeVideoModelMeta = videoModelOptions.find(m => m.value === activeVideoModel) || videoModelOptions[0];
  const activeOutputAspect = normalizeOutputAspect(outputAspect || project?.storyboard_settings?.output_aspect || storyboard?.output_aspect || '16:9');
  const activeOutputAspectMeta = getAspectMeta(activeOutputAspect);
  // 按 chapter_index 排序章节，避免新生成帧顺序错乱导致导航顺序不对
  const chapterIndexMap = {};
  frames.forEach(f => {
    const t = f.chapter;
    if (t && !(t in chapterIndexMap)) chapterIndexMap[t] = f.chapter_index ?? 9999;
  });
  const chapters = [...new Set(frames.map(f => f.chapter).filter(Boolean))]
    .sort((a, b) => (chapterIndexMap[a] ?? 9999) - (chapterIndexMap[b] ?? 9999));
  const currentChapter = chapters.includes(activeChapter) ? activeChapter : (chapters[0] || null);
  const currentChapterFrames = currentChapter ? frames.filter(f => f.chapter === currentChapter) : [];
  const currentFrameId = currentChapterFrames.some(f => f.id === activeFrameId)
    ? activeFrameId
    : (currentChapterFrames[0]?.id || null);
  // 当前章节对应的剧本正文
  const storyChapters = project?.story?.chapters || [];
  const currentChapterText = (() => {
    if (!currentChapter) return '';
    const match = storyChapters.find(c => c.title === currentChapter || String(c.index) === String(currentChapter));
    return match?.content || '';
  })();
  // 章节分组：每 CHAPTER_GROUP_SIZE 个章节一组
  const chapterGroups = [];
  for (let i = 0; i < chapters.length; i += CHAPTER_GROUP_SIZE) {
    chapterGroups.push(chapters.slice(i, i + CHAPTER_GROUP_SIZE));
  }
  // 当前帧窗口：activeFrameId 前后各 WINDOW_SIZE 帧
  const currentFrameIdx = currentFrameId ? currentChapterFrames.findIndex(f => f.id === currentFrameId) : 0;
  const windowStart = Math.max(0, currentFrameIdx - WINDOW_SIZE);
  const windowEnd = Math.min(currentChapterFrames.length - 1, currentFrameIdx + WINDOW_SIZE);
  const windowFrames = currentChapterFrames.slice(windowStart, windowEnd + 1);

  // frameVideosMap：每个 frame_id 对应所有历史视频记录（数组，最新在前）
  const frameVideosMap = useMemo(() => {
    const map = {};
    (videoResults || []).forEach(item => {
      const fid = String(item?.frame_id || '').trim();
      if (!fid) return;
      if (!map[fid]) map[fid] = [];
      map[fid].push(item);
    });
    return map;
  }, [videoResults]);

  return (
    <div>
      <input
        ref={localUploadInputRef}
        data-testid="storyboard-local-upload-input"
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={onLocalUploadInputChange}
      />
      <div className="section-header">
        <h2>🎬 分镜生成</h2>
        <div className="section-divider" />
        {storyboard && <span className="status-badge status-done">✓ {storyboard.total_frames} 格分镜</span>}
      </div>

      {/* 风格锚定（画风锚定，覆盖视频提示词与文生图提示词） */}
      <div className="card sb-setup-card">
        <div className="sb-setup-row">
          <div className="sb-setup-block" style={{flex:1}}>
            <div className="sb-setup-label">风格锚定</div>
            <div style={{fontSize:'11px', color:'var(--muted)', marginBottom:'6px'}}>
              每格提示词必须以该描述开头，覆盖视频提示词与文生图提示词。清空即为不启用。
            </div>
            <input
              type="text"
              value={styleAnchor}
              onChange={e => setStyleAnchor(e.target.value)}
              onBlur={e => saveStyleAnchor(e.target.value)}
              placeholder="例：3D次世代渲染，超写实皮肤，电影级光影"
              style={{width:'100%', padding:'6px 8px', fontFamily:'JetBrains Mono, monospace', fontSize:'12px', border:'1px solid var(--border)', borderRadius:'4px', boxSizing:'border-box'}}
            />
          </div>
        </div>
      </div>

      {/* 规则编辑器入口 */}
      <div className="card sb-setup-card">
        <div className="sb-setup-row">
          <div className="sb-setup-block" style={{flex:1}}>
            <div className="sb-setup-label">提示词规则编辑器</div>
            <div style={{fontSize:'11px', color:'var(--muted)', marginBottom:'8px'}}>
              查看和编辑 AI 写提示词时遵循的全部规则（外貌铁律、分帧规则、运镜知识等）。
              {isCustomRules && <span style={{color:'var(--accent,#ff9800)', marginLeft:'6px'}}>（当前使用自定义规则）</span>}
            </div>
            <button className="btn btn-ghost" onClick={openRulesEditor}>
              编辑全部规则
            </button>
          </div>
        </div>
      </div>

      {/* STEP 3：生成分镜 */}
      <div className="card">
        <div className="card-header"><span className="step-num">3</span>生成分镜</div>
        <div className="card-body" style={{paddingTop:'10px', paddingBottom:'10px'}}>
          {/* 章节选择 */}
          {storyChapters.length > 0 && (() => {
            const doneChapterTitles = new Set(frames.map(f => f.chapter).filter(Boolean));
            const doneChapterIndices = storyboard?.format_version === 2
              ? new Set((storyboard.chapters || []).filter(ch => ch.status === 'done').map(ch => ch.chapter_index))
              : new Set(frames.map(f => f.chapter_index).filter(v => v != null));
            const allSelected = storyChapters.every(ch => selectedChapterIndices.has(ch.index));
            const toggleAll = () => {
              if (allSelected) setSelectedChapterIndices(new Set());
              else setSelectedChapterIndices(new Set(storyChapters.map(ch => ch.index)));
            };
            const toggleOne = (idx) => {
              setSelectedChapterIndices(prev => {
                const next = new Set(prev);
                next.has(idx) ? next.delete(idx) : next.add(idx);
                return next;
              });
            };
            return (
              <div style={{marginBottom:'8px'}}>
                <div style={{display:'flex', alignItems:'center', gap:'6px', marginBottom:'6px'}}>
                  <span style={{fontSize:'12px', color:'var(--muted)', fontWeight:'600'}}>选择章节</span>
                  <button className="btn btn-ghost btn-xs" onClick={toggleAll}>
                    {allSelected ? '取消全选' : '全选'}
                  </button>
                  {selectedChapterIndices.size > 0 && (
                    <span style={{fontSize:'11px', color:'var(--muted)'}}>已选 {selectedChapterIndices.size} 章</span>
                  )}
                </div>
                <div style={{display:'flex', flexWrap:'wrap', gap:'6px'}}>
                  {storyChapters.map(ch => {
                    const isDone = doneChapterTitles.has(ch.title) || doneChapterIndices.has(ch.index);
                    const isSelected = selectedChapterIndices.has(ch.index);
                    return (
                      <button
                        key={ch.index}
                        onClick={() => toggleOne(ch.index)}
                        style={{
                          display:'flex', alignItems:'center', gap:'4px',
                          padding:'4px 10px', borderRadius:'16px', fontSize:'12px', cursor:'pointer',
                          border: isSelected ? '1.5px solid var(--gold)' : '1.5px solid var(--border)',
                          background: isSelected ? '#fff9ef' : (isDone ? '#f0faf0' : 'var(--paper2)'),
                          color: isSelected ? '#7a5a00' : (isDone ? '#2d7a2d' : 'var(--ink)'),
                          fontWeight: isSelected ? 600 : 400,
                        }}
                      >
                        {isDone && <span style={{color:'#2d7a2d', fontWeight:700}}>✓</span>}
                        <span>第{ch.index}章</span>
                        <span style={{maxWidth:'80px', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', opacity:0.8}}>{ch.title}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })()}

          {loading && <div className="loading-bar" />}
          <div style={{display:'flex', gap:'8px', flexWrap:'wrap', alignItems:'center'}}>
            <button className="btn btn-primary" onClick={generateDirect} disabled={loading || !project?.story}>
              {loading ? '⏳ 生成中...' : (storyboard ? '🔄 重新生成' : '🎬 生成分镜')}
            </button>
            {generateProgress && (
              <span style={{fontSize:'12px', color:'#7a5a00'}}>
                {generateProgress}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* STEP 4：分镜视频制作 */}
      <div className="card">
        <div className="card-header" style={{flexWrap:'wrap', gap:'6px'}}>
          <span className="step-num">4</span>
          分镜视频制作
          <div style={{marginLeft:'auto', display:'flex', alignItems:'center', gap:'6px', flexWrap:'wrap'}}>
            <select
              value={activeVideoModel}
              disabled={savingVideoModel}
              onChange={e => saveVideoModel(e.target.value)}
            >
              {videoModelOptions.map(opt => (
                <option key={opt.value} value={opt.value} style={{background:'#333', color:'#fff'}}>{opt.label}</option>
              ))}
            </select>
            <select
              value={activeOutputAspect}
              disabled={savingVideoModel}
              onChange={e => saveOutputAspect(e.target.value)}
            >
              {outputAspectOptions.map(opt => (
                <option key={opt.value} value={opt.value} style={{background:'#333', color:'#fff'}}>{opt.label}</option>
              ))}
            </select>
            <select
              value={videoResolution}
              disabled={savingVideoModel}
              onChange={e => saveVideoResolution(e.target.value)}
            >
              <option value="720P" style={{background:'#333', color:'#fff'}}>720P</option>
              <option value="1080P" style={{background:'#333', color:'#fff'}}>1080P</option>
            </select>
            <span style={{fontSize:'11px', color:'rgba(255,255,255,0.55)'}}>{activeOutputAspectMeta.resolution}</span>
          </div>
        </div>
        <div className="card-body" style={{padding:0}}>
          {!storyboard && (
            <div style={{padding:'14px', border:'1px dashed var(--border)', borderRadius:'8px', background:'var(--paper2)', fontSize:'13px', color:'var(--muted)', margin:'16px'}}>
              还没有分镜结果。点击上方「生成分镜」后，这里会展示每格结果，并可直接在卡片内生成与预览视频。
            </div>
          )}

          {storyboard && (
            <div className="sb-layout">
              <StoryboardNav
                totalFrames={storyboard.total_frames}
                chapters={chapters}
                chapterGroups={chapterGroups}
                expandedGroups={expandedGroups}
                currentChapter={currentChapter}
                frames={frames}
                chapterStatusMap={chapterStatusMap}
                currentChapterText={currentChapterText}
                navStoryExpanded={navStoryExpanded}
                currentFrameId={currentFrameId}
                frameVideosMap={frameVideosMap}
                onToggleGroup={(gi) => setExpandedGroups(s => ({ ...s, [gi]: !s[gi] }))}
                onSelectChapter={(ch, frameId) => { userSelectedFrameIdRef.current = frameId || null; setActiveChapter(ch); setActiveFrameId(frameId || null); }}
                onSelectFrame={(frameId) => { userSelectedFrameIdRef.current = frameId; setActiveFrameId(frameId); }}
                onToggleStoryText={() => setNavStoryExpanded(v => !v)}
              />

            {/* 右侧：帧内容 */}
            <div className="sb-content">
                {currentChapter && (() => {
                  const activeFrame = currentChapterFrames.find(f => f.id === currentFrameId) || currentChapterFrames[0];
                  if (!activeFrame) return null;
                  return (
                    <div id={`frame-${activeFrame.id}`}>
                      <FrameCard
                        projectId={project?.id || ''}
                        apiKey={apiKey}
                        frame={activeFrame}
                        images={images}
                        assets={{ ...(project?.assets || {}), ...(assetLibrary || {}) }}
                        imageLocks={imageLocks}
                        onRegen={regenFrame}
                        regenLoading={regenLoading}
                        toast={toast}
                        videoModel={videoBaseUrl ? 'generic' : activeVideoModel}
                        outputAspect={activeOutputAspect}
                        frameVideos={frameVideosMap[activeFrame.id] || []}
                        onGenerateVideo={generateVideoForFrame}
                        onDeleteVideo={deleteVideoRecord}
                        generatingVideo={!!videoGenerating[activeFrame.id]}
                        videoGenEnabled={!!videoApiKey && ((videoProvider === 'generic' && !!videoBaseUrl) || (videoProvider === 'volcengine' && (!!videoEndpoint || !!VIDEO_PROVIDER_DEFAULTS.volcengine?.endpoint) && !!videoSecretKey) || (videoProvider !== 'generic' && videoProvider !== 'volcengine' && !!videoEndpoint))}
                        onUpdateFrame={updateFrame}
                        onUploadReference={(category, itemId) => uploadAndLockReference(category, itemId, activeFrame.id)}
                        onLockAssetReference={(category, itemId, assetId) => lockAssetReference(category, itemId, assetId, activeFrame.id)}
                        onUnlockSingleRef={(category, itemId, lockValue) => unlockSingleRef(category, itemId, lockValue, activeFrame.id)}
                        referenceUploadState={{ ...referenceUploading, ...referenceLocking }}
                      />
                    </div>
                  );
                })()}
              </div>
            </div>
          )}
        </div>
      </div>

      {showRulesModal && (
        <div className="modal-overlay" onClick={() => setShowRulesModal(false)}>
          <div className="modal" style={{maxWidth:'700px',width:'90vw'}} onClick={e => e.stopPropagation()}>
            <div className="modal-head">提示词规则编辑器</div>
            <div className="modal-body">
              {rulesLoading ? (
                <p style={{textAlign:'center',padding:'40px 0',color:'var(--muted)'}}>加载规则中...</p>
              ) : (
                <>
                  <div style={{marginBottom:'8px',fontSize:'12px',color:'var(--muted)'}}>
                    编辑 AI 生成提示词时遵循的全部规则。修改后点击保存，下次生成分镜时生效。
                    {isCustomRules && <span style={{color:'#ff9800',marginLeft:'6px'}}>（当前使用自定义规则）</span>}
                  </div>
                  <textarea
                    value={rulesEditorText}
                    onChange={e => setRulesEditorText(e.target.value)}
                    rows={20}
                    style={{
                      width:'100%', border:'1px solid var(--border)', borderRadius:'6px',
                      padding:'10px', fontSize:'12px', fontFamily:'monospace',
                      background:'var(--paper)', color:'var(--ink)', resize:'vertical',
                    }}
                  />
                </>
              )}
            </div>
            <div className="modal-foot">
              <button className="btn btn-ghost" onClick={resetCustomRules} disabled={savingRules || rulesLoading}>
                {rulesLoading ? '加载中...' : '恢复默认'}
              </button>
              <button className="btn btn-ghost" onClick={() => setShowRulesModal(false)} disabled={savingRules}>
                取消
              </button>
              <button className="btn btn-primary" onClick={saveCustomSystemPrompt} disabled={savingRules || rulesLoading}>
                {savingRules ? '保存中...' : '保存规则'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
