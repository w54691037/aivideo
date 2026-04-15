function StoryboardPage({
  project,
  apiKey,
  videoApiKey,
  videoApiEndpoint,
  videoStatusEndpoint,
  seedanceModelId,
  wanModelId,
  toast,
  onUpdated
}) {
  const [loading, setLoading] = useState(false);
  const [storyboard, setStoryboard] = useState(project?.storyboard || null);
  const [regenLoading, setRegenLoading] = useState({});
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

  // 修复问题6：videoResults 单一数据源，只通过 loadVideoResults() 维护
  // 不再从 project.video_results 赋值，避免双数据源竞争
  const [videoResults, setVideoResults] = useState([]);
  const [videoGenerating, setVideoGenerating] = useState({});
  const [referenceUploading, setReferenceUploading] = useState({});
  const [referenceLocking, setReferenceLocking] = useState({});

  const [templates, setTemplates] = useState([]);
  const [selectedTemplate, setSelectedTemplate] = useState('仿真人写实');
  const [templateContent, setTemplateContent] = useState('');
  const [editingTemplate, setEditingTemplate] = useState(false);
  const [templateTab, setTemplateTab] = useState('select');
  const [newTemplateName, setNewTemplateName] = useState('');
  const [creatingTemplate, setCreatingTemplate] = useState(false);
  const [templateAiAsk, setTemplateAiAsk] = useState('');
  const [templateAiLoading, setTemplateAiLoading] = useState(false);
  const [templateAiSuggested, setTemplateAiSuggested] = useState('');

  const [globalBase, setGlobalBase] = useState('');
  const [extractingBase, setExtractingBase] = useState(false);
  const [baseEditing, setBaseEditing] = useState(false);
  const [planStep, setPlanStep] = useState('idle'); // idle|planning|confirming|generating|done
  const [plan, setPlan] = useState(null);
  const [planTaskId, setPlanTaskId] = useState('');
  const [generateProgress, setGenerateProgress] = useState('');
  const planUnsubRef = useRef(null);
  const localUploadInputRef = useRef(null);
  const pendingLocalUploadRef = useRef(null);
  const { subscribeTask } = useTaskProgress();
  const { startVideoPoll } = useVideoPoll();

  useEffect(() => {
    setStoryboard(project?.storyboard || null);
    if (project?.storyboard?.global_base) setGlobalBase(project.storyboard.global_base);
    else setGlobalBase(project?.storyboard_settings?.global_base || '');
    if (project?.storyboard?.template_name) setSelectedTemplate(project.storyboard.template_name);
    else if (project?.storyboard_settings?.template_name) setSelectedTemplate(project.storyboard_settings.template_name);
    setReferenceUploading({});
    setReferenceLocking({});
    // 修复问题6：project 更新时只更新模型/画幅配置，不直接覆盖 videoResults
    setVideoModel(project?.video_model || project?.storyboard?.video_model || 'seedance2.0');
    setVideoResolution(
      String(project?.storyboard_settings?.video_resolution || project?.global_settings?.default_params?.video_quality || '1080p')
        .trim()
        .toUpperCase() === '720P' ? '720P' : '1080P'
    );
    setOutputAspect(
      normalizeOutputAspect(project?.storyboard_settings?.output_aspect || project?.storyboard?.output_aspect || '16:9')
    );
    if (project) {
      loadImages();
      loadAssetLibrary();
      loadVideoResults();  // 唯一数据源：始终从接口拉取
    }
    setPlanStep('idle');
    setPlan(null);
    setPlanTaskId('');
    setGenerateProgress('');
    if (planUnsubRef.current) {
      planUnsubRef.current();
      planUnsubRef.current = null;
    }
    setFilterChapter('');
    setVideoGenerating({});
    loadTemplates();
    setNewTemplateName('');
    setTemplateAiAsk('');
    setTemplateAiSuggested('');
  }, [project?.id, project?.storyboard, project?.video_model, project?.storyboard_settings?.output_aspect]);

  useEffect(() => {
    if (project?.storyboard_settings?.global_base && !globalBase) {
      setGlobalBase(project.storyboard_settings.global_base);
    }
  }, [project]);

  useEffect(() => {
    return () => {
      if (planUnsubRef.current) {
        planUnsubRef.current();
        planUnsubRef.current = null;
      }
    };
  }, []);

  async function loadTemplates() {
    try {
      const res = await fetch(`${API}/api/templates`);
      const data = await res.json();
      setTemplates(data.templates || []);
    } catch(e) {}
  }

  async function loadTemplateContent(name) {
    try {
      const res = await fetch(`${API}/api/templates/${encodeURIComponent(name)}`);
      const data = await res.json();
      setTemplateContent(data.content || '');
    } catch(e) {}
  }

  async function saveTemplateContent() {
    try {
      const res = await fetch(`${API}/api/templates/${encodeURIComponent(selectedTemplate)}`, {
        method: 'PUT',
        headers: {'Content-Type':'application/json'},
        body: JSON.stringify({content: templateContent})
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '保存失败');
      toast('模板已保存', 'success');
      setEditingTemplate(false);
      setTemplateAiSuggested('');
    } catch(e) {
      toast(`保存失败：${e.message || e}`, 'error');
    }
  }

  async function createTemplate() {
    const name = String(newTemplateName || '').trim();
    if (!name) return toast('请输入模板名称', 'error');
    if (/[\\/:*?"<>|]/.test(name)) {
      return toast('模板名称不能包含 \\ / : * ? " < > |', 'error');
    }
    setCreatingTemplate(true);
    try {
      const res = await fetch(`${API}/api/templates/${encodeURIComponent(name)}/create`, {
        method: 'POST',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '新建模板失败');
      await loadTemplates();
      setSelectedTemplate(name);
      await loadTemplateContent(name);
      setTemplateTab('edit');
      setEditingTemplate(true);
      setNewTemplateName('');
      setTemplateAiAsk('');
      setTemplateAiSuggested('');
      toast('模板已新建，可直接编辑并保存', 'success');
    } catch (e) {
      toast(`新建失败：${e.message || e}`, 'error');
    }
    setCreatingTemplate(false);
  }

  async function askTemplateAssistant() {
    if (!apiKey) return toast('请先填写 API Key', 'error');
    if (!project?.id) return toast('缺少项目ID', 'error');
    setTemplateAiLoading(true);
    try {
      const res = await fetch(`${API}/api/storyboard/template-assistant`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: project.id,
          api_key: apiKey,
          template_name: selectedTemplate,
          current_content: templateContent,
          user_message: templateAiAsk,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '模板建议生成失败');
      const suggestion = String(data.suggested_template || '').trim();
      if (!suggestion) throw new Error('AI 未返回有效模板');
      setTemplateAiSuggested(suggestion);
      toast('已生成模板建议，可一键填充', 'success');
    } catch (e) {
      toast(`AI 生成失败：${e.message || e}`, 'error');
    }
    setTemplateAiLoading(false);
  }

  async function loadImages() {
    try {
      const res = await fetch(`${API}/api/images/${project.id}`);
      setImages(await res.json());
    } catch(e) {}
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
    } catch (_) {}
  }

  async function lockAssetReference(category, itemId, assetId, frameId = '', options = {}) {
    if (!project?.id) return;
    const lockKey = buildReferenceUploadKey(category, itemId, frameId);
    setReferenceLocking(prev => ({ ...prev, [lockKey]: true }));
    try {
      const res = await fetch(`${API}/api/assets/lock-reference`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: project.id,
          category,
          item_id: itemId,
          asset_id: assetId,
          frame_id: frameId || '',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '锁定失败');
      await loadAssetLibrary();
      await loadImages();
      onUpdated && onUpdated();
      if (!options?.silentSuccess) {
        toast('已从资产库锁定参考图', 'success');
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
        await lockAssetReference(category, itemId, upData.asset_id, frameId, { silentSuccess: true });
        toast('上传成功并已锁定', 'success');
      } else {
        await loadAssetLibrary();
        await loadImages();
        onUpdated && onUpdated();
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
    } catch (_) {}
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
      onUpdated && onUpdated();
    } catch (e) {
      toast(`删除失败：${e.message || e}`, 'error');
    }
  }

  async function extractGlobalBase() {
    if (!apiKey) return toast('请先填写 API Key', 'error');
    setExtractingBase(true);
    try {
      const res = await fetch(`${API}/api/storyboard/extract-global-base`, {
        method: 'POST',
        headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ project_id: project.id, api_key: apiKey })
      });
      const data = await res.json();
      setGlobalBase(data.global_base || '');
      toast('全局基底已提取', 'success');
    } catch(e) {
      toast('提取失败', 'error');
    }
    setExtractingBase(false);
  }

  async function generatePlan() {
    if (!apiKey) return toast('请先填写 API Key', 'error');
    if (!project?.story) return toast('请先生成剧本', 'error');
    if (!globalBase) return toast('请先提取或填写全局基底', 'error');
    setPlanStep('planning');
    setLoading(true);
    try {
      const res = await fetch(`${API}/api/storyboard/plan`, {
        method: 'POST',
        headers: {'Content-Type':'application/json'},
        body: JSON.stringify({
          project_id: project.id,
          api_key: apiKey,
          template_name: selectedTemplate,
          global_base: globalBase,
          output_aspect: outputAspect,
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '规划生成失败');
      setPlan(data.plan || null);
      setPlanStep('confirming');
      toast('分镜规划已生成，请确认后开始生成', 'success');
    } catch(e) {
      setPlanStep('idle');
      toast('规划生成失败：' + e.message, 'error');
    }
    setLoading(false);
  }

  function updateFrameCount(chapterIndex, newCount) {
    const nextCount = Number.isFinite(newCount) ? Math.max(1, Math.min(12, newCount)) : 1;
    setPlan(prev => {
      if (!prev) return prev;
      return {
        ...prev,
        chapters: (prev.chapters || []).map(ch =>
          ch.chapter_index === chapterIndex ? { ...ch, frame_count: nextCount } : ch
        ),
      };
    });
  }

  async function generateFromPlan() {
    if (!apiKey) return toast('请先填写 API Key', 'error');
    if (!project?.story) return toast('请先生成剧本', 'error');
    if (!plan) return toast('请先生成并确认规划', 'error');

    setPlanStep('generating');
    setLoading(true);
    try {
      const res = await fetch(`${API}/api/storyboard/generate-from-plan`, {
        method: 'POST',
        headers: {'Content-Type':'application/json'},
        body: JSON.stringify({
          project_id: project.id,
          api_key: apiKey,
          template_name: selectedTemplate,
          global_base: globalBase,
          output_aspect: outputAspect,
          plan: plan,
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || '生成失败');
      const taskId = data.task_id;
      const totalChapters = data.total_chapters || (plan?.chapters || []).length || 0;
      if (!taskId) throw new Error('后端未返回 task_id');

      setPlanTaskId(taskId);
      setGenerateProgress(`0/${totalChapters} - 任务已提交`);

      if (planUnsubRef.current) {
        planUnsubRef.current();
        planUnsubRef.current = null;
      }

      planUnsubRef.current = subscribeTask(taskId, {
        onProgress: (p) => {
          const progress = `${p.progress || 0}/${p.total || totalChapters}`;
          setGenerateProgress(`${progress} - ${p.message || ''}`);
        },
        onDone: async () => {
          setPlanStep('done');
          setLoading(false);
          setGenerateProgress('');
          toast('分镜生成完成！', 'success');
          if (onUpdated) await onUpdated();
          planUnsubRef.current = null;
        },
        onFailed: (p) => {
          setPlanStep('confirming');
          setLoading(false);
          setGenerateProgress('');
          toast('生成失败：' + (p?.error || '未知错误'), 'error');
          planUnsubRef.current = null;
        }
      });
    } catch(e) {
      toast('生成失败：' + e.message, 'error');
      setPlanStep('confirming');
      setLoading(false);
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
          template_name: selectedTemplate,
          global_base: globalBase,
          output_aspect: outputAspect,
        })
      });
      if (!res.ok) throw new Error();
      const data = await res.json();
      setStoryboard(prev => {
        const next = JSON.parse(JSON.stringify(prev));
        const frame = next.frames.find(f => f.id === frameId);
        if (frame) frame.video_prompt = data.video_prompt;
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

  async function generateVideoForFrame(frameId) {
    if (!project?.id) return;
    if (!videoApiKey) return toast('请先在 API 配置中心填写视频 API Key', 'error');
    if (!videoApiEndpoint) return toast('请先填写视频提交接口 URL', 'error');

    const activeVideoModel = videoModel || 'seedance2.0';
    const modelId = activeVideoModel === 'wan2.2'
      ? (wanModelId || '')
      : (seedanceModelId || '');

    setVideoGenerating(s => ({ ...s, [frameId]: true }));
    try {
      const res = await fetch(`${API}/api/videos/generate-frame`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: project.id,
          frame_id: frameId,
          video_api_key: videoApiKey,
          video_endpoint: videoApiEndpoint,
          video_status_endpoint: videoStatusEndpoint || '',
          video_model_id: modelId,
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
        }, 5000);
        return;
      }

      setVideoGenerating(s => ({ ...s, [frameId]: false }));
      toast(data.message || '任务已提交，请稍后刷新查看', 'info');
    } catch (e) {
      setVideoGenerating(s => ({ ...s, [frameId]: false }));
      toast('生视频失败：' + (e.message || e), 'error');
    }
  }

  const frames = storyboard?.frames || [];
  const imageLocks = project?.image_locks || { characters: {}, scenes: {} };
  const activeVideoModel = videoModel || project?.video_model || storyboard?.video_model || 'seedance2.0';
  const activeVideoModelMeta = VIDEO_MODEL_OPTIONS.find(m => m.value === activeVideoModel) || VIDEO_MODEL_OPTIONS[0];
  const activeOutputAspect = normalizeOutputAspect(outputAspect || project?.storyboard_settings?.output_aspect || storyboard?.output_aspect || '16:9');
  const activeOutputAspectMeta = getAspectMeta(activeOutputAspect);
  const chapters = [...new Set(frames.map(f => f.chapter))];
  const filteredFrames = filterChapter ? frames.filter(f => f.chapter === filterChapter) : frames;

  // 修复问题4：frameVideoMap 从 videoResults（单一数据源）构建
  // forEach 时 videoResults 已是 insert(0,...) 头插顺序（最新在前）
  // 第一次遇到某 frame_id 即为最新记录，后续跳过
  const frameVideoMap = useMemo(() => {
    const map = {};
    (videoResults || []).forEach(item => {
      const fid = String(item?.frame_id || '').trim();
      if (!fid) return;
      if (!map[fid]) map[fid] = item;   // 保留最新（最先遍历到）的一条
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

      {/* STEP 1：模板 */}
      <div className="card">
        <div className="card-header"><span className="step-num">1</span>提示词风格模板</div>
        <div className="card-body">
          <div className="tabs" style={{marginBottom:'12px'}}>
            <button className={`tab ${templateTab==='select'?'active':''}`} onClick={() => setTemplateTab('select')}>选择模板</button>
            <button className={`tab ${templateTab==='edit'?'active':''}`} onClick={() => { setTemplateTab('edit'); loadTemplateContent(selectedTemplate); }}>查看/编辑</button>
          </div>

          {templateTab === 'select' && (
            <div>
              <div style={{display:'flex', gap:'8px', flexWrap:'wrap', marginBottom:'8px'}}>
                {templates.map(t => (
                  <button
                    key={t.name}
                    className={`btn btn-sm ${selectedTemplate===t.name ? 'btn-primary' : 'btn-ghost'}`}
                    onClick={() => setSelectedTemplate(t.name)}
                  >{t.name}</button>
                ))}
              </div>
              <div style={{fontSize:'12px', color:'var(--muted)'}}>
                当前选择：<strong>{selectedTemplate}</strong>
                · AI 生成分镜提示词时将严格遵守此模板的写作规则
              </div>
              <div style={{display:'flex', gap:'8px', marginTop:'10px', flexWrap:'wrap'}}>
                <input
                  value={newTemplateName}
                  onChange={e => setNewTemplateName(e.target.value)}
                  placeholder="新模板名称（如：悬疑纪实）"
                  style={{minWidth:'220px'}}
                />
                <button className="btn btn-ghost btn-sm" onClick={createTemplate} disabled={creatingTemplate}>
                  {creatingTemplate ? '⏳ 新建中...' : '➕ 新建模板'}
                </button>
              </div>
            </div>
          )}

          {templateTab === 'edit' && (
            <div>
              <div style={{display:'flex', gap:'8px', marginBottom:'8px'}}>
                <span style={{fontSize:'12px', color:'var(--muted)', flex:1}}>
                  编辑「{selectedTemplate}」模板规则，保存后立即生效
                </span>
                {editingTemplate
                  ? <>
                      <button className="btn btn-primary btn-sm" onClick={saveTemplateContent}>💾 保存</button>
                      <button className="btn btn-ghost btn-sm" onClick={() => setEditingTemplate(false)}>取消</button>
                    </>
                  : <button className="btn btn-ghost btn-sm" onClick={() => setEditingTemplate(true)}>✏️ 编辑</button>
                }
              </div>
              <div style={{marginBottom:'8px'}}>
                <textarea
                  value={templateAiAsk}
                  onChange={e => setTemplateAiAsk(e.target.value)}
                  rows={2}
                  placeholder="告诉 AI 你希望模板偏向什么，例如：快节奏短镜头、口语台词、更强环境音"
                  style={{width:'100%', resize:'vertical', fontSize:'12px', lineHeight:'1.6'}}
                />
                <div style={{display:'flex', gap:'8px', marginTop:'6px', flexWrap:'wrap'}}>
                  <button className="btn btn-ghost btn-sm" onClick={askTemplateAssistant} disabled={templateAiLoading}>
                    {templateAiLoading ? '⏳ 生成中...' : '🤖 AI生成模板'}
                  </button>
                  {templateAiSuggested && (
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        setTemplateContent(templateAiSuggested);
                        setEditingTemplate(true);
                        toast('已自动填充到模板编辑区', 'success');
                      }}
                    >
                      ⤵️ 采用并填充
                    </button>
                  )}
                </div>
                {templateAiSuggested && (
                  <textarea
                    value={templateAiSuggested}
                    readOnly
                    rows={6}
                    style={{
                      width:'100%',
                      resize:'vertical',
                      fontSize:'12px',
                      lineHeight:'1.6',
                      marginTop:'6px',
                      background:'var(--paper2)',
                      fontFamily:'JetBrains Mono, monospace',
                    }}
                  />
                )}
              </div>
              <textarea
                value={templateContent}
                onChange={e => setTemplateContent(e.target.value)}
                readOnly={!editingTemplate}
                style={{
                  width:'100%', minHeight:'260px',
                  fontFamily:'JetBrains Mono, monospace', fontSize:'12px',
                  border:'1px solid var(--border)', borderRadius:'6px',
                  padding:'12px', background: editingTemplate ? 'white' : 'var(--paper2)',
                  resize:'vertical', lineHeight:'1.7'
                }}
              />
            </div>
          )}
        </div>
      </div>

      {/* STEP 2：全局基底 */}
      <div className="card">
        <div className="card-header"><span className="step-num">2</span>全局基底</div>
        <div className="card-body">
          <p style={{fontSize:'13px', color:'var(--muted)', marginBottom:'12px'}}>
            所有镜头共享的环境基底（时代背景、气候、光线基调、色调风格），放最前面一次，各镜头不重复描述。
          </p>
          <div style={{display:'flex', gap:'8px', marginBottom:'10px'}}>
            <button className="btn btn-ghost btn-sm" onClick={extractGlobalBase} disabled={extractingBase || !project?.story}>
              {extractingBase ? '⏳ 提取中...' : '🤖 AI 自动提取'}
            </button>
            <button className="btn btn-ghost btn-sm" onClick={() => setBaseEditing(e => !e)}>
              {baseEditing ? '完成编辑' : '✏️ 手动编辑'}
            </button>
          </div>
          {extractingBase && <div className="loading-bar" />}
          <textarea
            value={globalBase}
            onChange={e => setGlobalBase(e.target.value)}
            readOnly={!baseEditing && !extractingBase}
            placeholder="点击「AI 自动提取」或手动填写全局基底描述..."
            style={{
              width:'100%', minHeight:'80px',
              fontFamily:'Noto Sans SC, sans-serif', fontSize:'13px',
              border:'1px solid var(--border)', borderRadius:'6px',
              padding:'10px 12px',
              background: baseEditing ? 'white' : 'var(--paper2)',
              resize:'vertical', lineHeight:'1.8'
            }}
          />
        </div>
      </div>

      {/* STEP 3：生成分镜 */}
      <div className="card">
        <div className="card-header"><span className="step-num">3</span>生成分镜</div>
        <div className="card-body">
          <p style={{fontSize:'13px', color:'var(--muted)', marginBottom:'12px'}}>
            按照所选模板规则，结合全局基底，为每个关键剧情节点生成中文导演语言的视频提示词。
          </p>
          <div className="model-config-hint" style={{marginBottom:'10px'}}>
            <div className="left">
              <span>🎞️</span>
              <span>当前视频模型：{activeVideoModelMeta.label} · 输出画幅：{activeOutputAspectMeta.label}</span>
            </div>
            <div style={{display:'flex', gap:'8px', flexWrap:'wrap', justifyContent:'flex-end'}}>
              <select
                value={activeVideoModel}
                disabled={savingVideoModel}
                onChange={e => saveVideoModel(e.target.value)}
                style={{
                  minWidth:'220px', background:'var(--paper2)',
                  border:'1px solid var(--border)', color:'var(--ink)',
                  borderRadius:'6px', padding:'6px 10px', fontSize:'12px'
                }}
              >
                {VIDEO_MODEL_OPTIONS.map(opt => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
              <select
                value={activeOutputAspect}
                disabled={savingVideoModel}
                onChange={e => saveOutputAspect(e.target.value)}
                style={{
                  minWidth:'140px', background:'var(--paper2)',
                  border:'1px solid var(--border)', color:'var(--ink)',
                  borderRadius:'6px', padding:'6px 10px', fontSize:'12px'
                }}
              >
                {OUTPUT_ASPECT_OPTIONS.map(opt => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
              <select
                value={videoResolution}
                disabled={savingVideoModel}
                onChange={e => saveVideoResolution(e.target.value)}
                style={{
                  minWidth:'120px', background:'var(--paper2)',
                  border:'1px solid var(--border)', color:'var(--ink)',
                  borderRadius:'6px', padding:'6px 10px', fontSize:'12px'
                }}
              >
                <option value="720P">720P</option>
                <option value="1080P">1080P</option>
              </select>
            </div>
          </div>
          <div style={{fontSize:'12px', color:'var(--muted)', marginBottom:'10px'}}>
            {activeVideoModelMeta.copyHint} 当前统一尺寸：{activeOutputAspectMeta.resolution}。
          </div>
          {(loading || planStep === 'planning' || planStep === 'generating') && <div className="loading-bar" />}
          <div style={{display:'flex', gap:'8px', flexWrap:'wrap'}}>
            <button className="btn btn-primary" onClick={generatePlan} disabled={loading || !project?.story}>
              {planStep === 'planning'
                ? '⏳ 规划中...'
                : (planStep === 'generating' ? '⏳ 生成中...' : '📋 先生成规划')}
            </button>
            {storyboard && (
              <button
                className="btn btn-ghost"
                onClick={generatePlan}
                disabled={loading || planStep === 'planning' || planStep === 'generating'}
              >
                🔄 重新规划
              </button>
            )}
          </div>
          {generateProgress && (
            <div style={{fontSize:'12px', color:'#7a5a00', marginTop:'8px'}}>
              生成进度：{generateProgress}
            </div>
          )}
          {planTaskId && planStep === 'generating' && (
            <div style={{fontSize:'11px', color:'var(--muted)', marginTop:'4px'}}>
              任务ID：{planTaskId}
            </div>
          )}
        </div>
      </div>

      {planStep === 'confirming' && plan && (
        <div className="card">
          <div className="card-header"><span className="step-num">3.5</span>分镜规划确认</div>
          <div className="card-body">
            <div style={{marginBottom:'8px', color:'var(--muted)', fontSize:'13px'}}>
              预计总镜头数：{plan.total_frames_estimate || (plan.chapters || []).reduce((s, c) => s + (c.frame_count || 0), 0)} 格
              {plan.pacing_note ? ` · ${plan.pacing_note}` : ''}
            </div>
            {(plan.chapters || []).map(ch => (
              <div
                key={ch.chapter_index}
                style={{
                  display:'flex', alignItems:'center', gap:'12px',
                  padding:'8px 0', borderBottom:'1px solid var(--border)'
                }}
              >
                <span style={{minWidth:'140px', fontSize:'13px'}}>
                  第{ch.chapter_index}章《{ch.chapter_title}》
                </span>
                <span style={{fontSize:'12px', color:'var(--muted)', flex:1}}>
                  {ch.emotion_arc || '—'}
                </span>
                <span style={{fontSize:'12px', color:'var(--muted)'}}>镜头数：</span>
                <input
                  type="number"
                  min="1"
                  max="12"
                  value={ch.frame_count || 1}
                  onChange={e => updateFrameCount(ch.chapter_index, parseInt(e.target.value || '1', 10))}
                  style={{
                    width:'58px', textAlign:'center', border:'1px solid var(--border)',
                    borderRadius:'4px', padding:'4px', background:'white'
                  }}
                />
              </div>
            ))}
            <div style={{display:'flex', gap:'8px', marginTop:'16px'}}>
              <button className="btn btn-primary" onClick={generateFromPlan} disabled={loading}>
                ✅ 确认规划，开始生成
              </button>
              <button
                className="btn btn-ghost"
                onClick={generatePlan}
                disabled={loading}
              >
                重新规划
              </button>
              <button
                className="btn btn-ghost"
                onClick={() => {
                  setPlanStep('idle');
                  setPlan(null);
                  setPlanTaskId('');
                  setGenerateProgress('');
                }}
                disabled={loading}
              >
                取消规划
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STEP 4：分镜结果 */}
      <div className="card">
        <div className="card-header">
          <span className="step-num">4</span>
          分镜结果
          {storyboard && (
            <span style={{marginLeft:'auto', fontSize:'12px', color:'#aaa', fontWeight:'normal'}}>
              模板：{storyboard.template_name || selectedTemplate} · 模型：{activeVideoModelMeta.label} · 画幅：{activeOutputAspectMeta.label}
            </span>
          )}
        </div>
        <div className="card-body">
          {!storyboard && (
            <div style={{
              padding:'14px', border:'1px dashed var(--border)',
              borderRadius:'8px', background:'var(--paper2)',
              fontSize:'13px', color:'var(--muted)'
            }}>
              还没有分镜结果。点击上方「生成分镜」后，这里会展示每格结果，并可直接在卡片内生成与预览视频。
            </div>
          )}

          {storyboard && (
            <>
              <div style={{
                display:'flex', alignItems:'center', justifyContent:'space-between',
                gap:'8px', flexWrap:'wrap', marginBottom:'12px'
              }}>
                <div style={{fontSize:'12px', color:'var(--muted)'}}>
                  共 {storyboard.total_frames || 0} 格，当前显示 {filteredFrames.length} 格
                </div>
              </div>

              {storyboard.global_base && (
                <div style={{
                  background:'var(--paper2)', borderRadius:'6px', padding:'10px 14px',
                  marginBottom:'16px', borderLeft:'3px solid var(--gold)',
                  fontSize:'12px', color:'#444', lineHeight:'1.8'
                }}>
                  <div style={{fontSize:'10px', color:'var(--muted)', marginBottom:'4px', fontWeight:600, letterSpacing:'1px'}}>
                    全局基底
                  </div>
                  {storyboard.global_base}
                </div>
              )}

              {chapters.length > 1 && (
                <div className="filter-bar">
                  <span style={{fontSize:'12px', color:'var(--muted)'}}>筛选章节：</span>
                  <button className={`btn btn-sm ${!filterChapter ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setFilterChapter('')}>全部</button>
                  {chapters.map(ch => (
                    <button
                      key={ch}
                      className={`btn btn-sm ${filterChapter===ch ? 'btn-primary' : 'btn-ghost'}`}
                      onClick={() => setFilterChapter(ch)}
                    >{ch}</button>
                  ))}
                </div>
              )}

              {filteredFrames.length === 0 && (
                <div style={{
                  padding:'14px', border:'1px solid #ffd89b',
                  borderRadius:'8px', background:'#fff6e6',
                  fontSize:'13px', color:'#7a5a00'
                }}>
                  分镜已生成但当前没有可展示的卡片。可能是筛选条件导致，建议点击「重新生成全部」再试。
                </div>
              )}

              {filteredFrames.length > 0 && (
                <div className="storyboard-grid">
                  {filteredFrames.map(frame => (
                    <FrameCard
                      key={frame.id}
                      projectId={project?.id || ''}
                      apiKey={apiKey}
                      frame={frame}
                      images={images}
                      assets={{ ...(project?.assets || {}), ...(assetLibrary || {}) }}
                      imageLocks={imageLocks}
                      onRegen={regenFrame}
                      regenLoading={regenLoading}
                      toast={toast}
                      videoModel={activeVideoModel}
                      outputAspect={activeOutputAspect}
                      frameVideo={frameVideoMap[frame.id] || null}
                      onGenerateVideo={generateVideoForFrame}
                      onDeleteVideo={deleteVideoRecord}
                      generatingVideo={!!videoGenerating[frame.id]}
                      videoGenEnabled={!!videoApiKey && !!videoApiEndpoint}
                      onUpdateFrame={updateFrame}
                      onUploadReference={(category, itemId) => uploadAndLockReference(category, itemId, frame.id)}
                      onLockAssetReference={(category, itemId, assetId) => lockAssetReference(category, itemId, assetId, frame.id)}
                      referenceUploadState={{ ...referenceUploading, ...referenceLocking }}
                    />
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
