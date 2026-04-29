function AssetTargetStudioPage({
  project,
  target,
  apiKey,
  imgApiKey,
  toast,
  onBack,
  onUpdated,
  onOpenApiSettings,
}) {
  const [assetLibrary, setAssetLibrary] = useState({ characters: [], scenes: [] });
  const [loadingLibrary, setLoadingLibrary] = useState(false);

  const [imageWorkflowType, setImageWorkflowType] = useState('img2img');

  const [promptText, setPromptText] = useState('');
  const [imgPromptText, setImgPromptText] = useState('');

  const [textAiAsk, setTextAiAsk] = useState('');
  const [textAiLoading, setTextAiLoading] = useState(false);
  const [textAiSuggestedPrompt, setTextAiSuggestedPrompt] = useState('');
  const [imageAiAsk, setImageAiAsk] = useState('');
  const [imageAiLoading, setImageAiLoading] = useState(false);
  const [imageAiSuggestedPrompt, setImageAiSuggestedPrompt] = useState('');

  const [generatingText, setGeneratingText] = useState(false);
  const [generatingImage, setGeneratingImage] = useState(false);
  const genAbortRef = useRef(null);

  const [slotTextImage, setSlotTextImage] = useState(null);
  const [slotUploadA, setSlotUploadA] = useState(null);
  const [slotUploadB, setSlotUploadB] = useState(null);
  const [uploadingSlot, setUploadingSlot] = useState('');

  const [uploadSourceSlot, setUploadSourceSlot] = useState('');
  const [assetPickerSlot, setAssetPickerSlot] = useState('');
  const [assetPickerConfirming, setAssetPickerConfirming] = useState(false);

  const [selectedTextResultKey, setSelectedTextResultKey] = useState('');
  const [selectedImageResultKey, setSelectedImageResultKey] = useState('');

  const [statusLoading, setStatusLoading] = useState({});
  const [continueLoading, setContinueLoading] = useState({});
  const [lockingAssetId, setLockingAssetId] = useState('');
  const [deletingAssetId, setDeletingAssetId] = useState('');
  const [lightboxUrl, setLightboxUrl] = useState('');
  const [importingExternal, setImportingExternal] = useState(false);

  const [imgTplList, setImgTplList] = useState([]);
  const [imgTplSelected, setImgTplSelected] = useState('');
  const [imgTplEditing, setImgTplEditing] = useState(null);
  const [imgTplSaving, setImgTplSaving] = useState(false);
  const [imgTplNewName, setImgTplNewName] = useState('');
  const [imgTplPanelOpen, setImgTplPanelOpen] = useState(false);
  const BUILTIN_TPL_NAMES = ['3D次世代写实', '2D日系动漫', '半写实游戏立绘', '水墨古风'];

  const isScene = target?.category === 'scenes';
  const category = isScene ? 'scenes' : 'characters';
  const goalId = String(target?.id || '').trim();
  const targetId = String(target?.entityId || target?.id || '').trim();
  const targetName = String(target?.name || targetId || '').trim();
  const requiredLook = String(target?.requiredLook || '').trim() || (isScene ? '基础场景' : '基础形象');
  const normalizedRequiredLook = (requiredLook === '基础形象' || requiredLook === '基础场景') ? '' : requiredLook;
  const boundFrameIds = Array.isArray(target?.frameIds)
    ? target.frameIds.map((x) => String(x || '').trim()).filter(Boolean)
    : [];

  const fixedAssetType = isScene ? 'M' : 'R';
  const fixedBatchSize = 1;

  const storyboardFrames = Array.isArray(project?.storyboard?.frames) ? project.storyboard.frames : [];

  const parseChapterIndex = targetStudioParseChapterIndex;
  const normalizeAssetUrl = (url) => targetStudioNormalizeAssetUrl(url, API);
  const extractFrameLookCue = targetStudioExtractFrameLookCue;
  const rowResultKey = targetStudioRowResultKey;

  const boundFrameSignature = boundFrameIds.join('|');
  const boundFrameSet = useMemo(() => new Set(boundFrameIds), [boundFrameSignature]);

  const relatedFrames = useMemo(() => {
    if (!targetId) return [];
    return storyboardFrames
      .filter((frame) => {
        const frameId = String(frame?.id || '').trim();
        if (boundFrameSet.size > 0 && !boundFrameSet.has(frameId)) return false;
        if (isScene) return String(frame?.scene_id || '') === targetId;
        const ids = Array.isArray(frame?.characters_involved)
          ? frame.characters_involved
          : (Array.isArray(frame?.characters) ? frame.characters : []);
        return ids.includes(targetId);
      })
      .sort((a, b) => {
        const chapterDiff = parseChapterIndex(a?.chapter) - parseChapterIndex(b?.chapter);
        if (chapterDiff !== 0) return chapterDiff;
        return Number(a?.sequence || 0) - Number(b?.sequence || 0);
      });
  }, [storyboardFrames, targetId, isScene, boundFrameSet, boundFrameSignature]);

  const chapterLabels = useMemo(() => {
    const seen = new Set();
    const rows = [];
    relatedFrames.forEach((frame) => {
      const chapter = String(frame?.chapter || '').trim();
      if (!chapter || seen.has(chapter)) return;
      seen.add(chapter);
      rows.push(chapter);
    });
    rows.sort((a, b) => parseChapterIndex(a) - parseChapterIndex(b));
    return rows;
  }, [relatedFrames]);

  const frameSeqs = useMemo(
    () => relatedFrames.map((x) => Number(x?.sequence || 0)).filter((x) => x > 0),
    [relatedFrames]
  );

  const lookCueLine = useMemo(() => {
    const cueRows = relatedFrames
      .map((frame) => {
        const seq = Number(frame?.sequence || 0);
        const cue = extractFrameLookCue(frame);
        return { seq, cue };
      })
      .filter((x) => x.seq > 0 && x.cue);

    if (cueRows.length > 0) {
      return cueRows.map((x) => `#${x.seq} ${x.cue}`).join('；');
    }

    if (normalizedRequiredLook) {
      return `当前目标形象：${normalizedRequiredLook}（剧情中未自动识别到更细的穿着/道具变化）`;
    }

    return '未识别到明确穿着/道具变化，默认沿用基础形象（像 #6 这类纯对话分镜通常不需要单独新造型）';
  }, [relatedFrames, normalizedRequiredLook]);

  const currentLockValue = String(project?.image_locks?.[category]?.[targetId] || '').trim();

  const currentEntity = useMemo(() => {
    const list = isScene ? (assetLibrary?.scenes || []) : (assetLibrary?.characters || []);
    const inLib = list.find((x) => String(x?.id || '') === targetId);
    if (inLib) return inLib;
    const fallback = isScene
      ? ((project?.assets?.scenes || []).find((x) => String(x?.id || '') === targetId) || null)
      : ((project?.assets?.characters || []).find((x) => String(x?.id || '') === targetId) || null);
    return fallback;
  }, [assetLibrary, isScene, targetId, project?.assets]);

  const allApprovedAssets = Array.isArray(currentEntity?.approved_assets) ? currentEntity.approved_assets : [];
  const sessions = Array.isArray(currentEntity?.generation_sessions) ? currentEntity.generation_sessions : [];

  function assetMatchesGoal(asset) {
    return targetStudioAssetMatchesGoal(asset, { boundFrameSet, normalizedRequiredLook });
  }

  function resultMatchesGoal(session, result) {
    return targetStudioResultMatchesGoal(session, result, { boundFrameSet, normalizedRequiredLook });
  }

  const approvedAssets = useMemo(
    () => allApprovedAssets.filter((item) => assetMatchesGoal(item)),
    [allApprovedAssets, normalizedRequiredLook, boundFrameSet, boundFrameSignature]
  );

  const latestSessionResults = useMemo(() => {
    const rows = [];
    sessions.forEach((sess) => {
      const results = Array.isArray(sess?.results) ? sess.results : [];
      results.forEach((result) => {
        if (result?.status === 'rejected') return;
        if (!resultMatchesGoal(sess, result)) return;
        rows.push({
          session_id: sess.session_id,
          created_at: sess.created_at,
          workflow_type: String(result?.workflow_type || sess?.workflow_type || 'text_driven'),
          prompt_used: sess.prompt_used,
          source_note: sess.source_note,
          result,
        });
      });
    });
    rows.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    return rows;
  }, [sessions, normalizedRequiredLook, boundFrameSet, boundFrameSignature]);

  const textResultRows = useMemo(
    () => latestSessionResults.filter((row) => String(row.workflow_type || 'text_driven') === 'text_driven'),
    [latestSessionResults]
  );

  const imageResultRows = useMemo(
    () => latestSessionResults.filter((row) => String(row.workflow_type || 'text_driven') !== 'text_driven'),
    [latestSessionResults]
  );

  const selectedTextRow = useMemo(
    () => textResultRows.find((row) => rowResultKey(row) === selectedTextResultKey) || null,
    [textResultRows, selectedTextResultKey]
  );

  const selectedImageRow = useMemo(
    () => imageResultRows.find((row) => rowResultKey(row) === selectedImageResultKey) || null,
    [imageResultRows, selectedImageResultKey]
  );

  useEffect(() => {
    if (!targetId) return;
    const prompts = project?.assets?.prompts || {};
    let basePrompt = '';
    if (isScene) {
      const row = (prompts.scenes || []).find((x) => String(x?.scene_id || '') === targetId);
      basePrompt = String(row?.prompt || '').trim();
    } else {
      const row = (prompts.characters || []).find((x) => String(x?.character_id || '') === targetId);
      basePrompt = String(row?.views?.front || row?.views?.side || row?.views?.back || '').trim();
    }
    setPromptText(basePrompt || '');
    setImgPromptText('');
  }, [targetId, isScene, project?.assets, goalId]);

  useEffect(() => {
    // 切换目标时中止正在进行的生成请求
    if (genAbortRef.current) { genAbortRef.current.abort(); genAbortRef.current = null; }
    setGeneratingText(false);
    setGeneratingImage(false);

    setImageWorkflowType('img2img');
    setTextAiAsk('');
    setTextAiSuggestedPrompt('');
    setImageAiAsk('');
    setImageAiSuggestedPrompt('');
    setSlotTextImage(null);
    setSlotUploadA(null);
    setSlotUploadB(null);
    setSelectedTextResultKey('');
    setSelectedImageResultKey('');
    setUploadSourceSlot('');
    setAssetPickerSlot('');
  }, [targetId, goalId]);

  useEffect(() => {
    loadAssetLibrary();
    loadImgTplList();
  }, [project?.id, targetId, goalId]);

  useEffect(() => {
    if (!project?.id) return;
    fetch(`${API}/api/settings/${project.id}`)
      .then(r => r.json()).catch(() => ({}))
      .then(data => { if (data.image_prompt_template) setImgTplSelected(data.image_prompt_template); });
  }, [project?.id]);

  useEffect(() => {
    if (selectedTextResultKey && !selectedTextRow) setSelectedTextResultKey('');
  }, [selectedTextResultKey, selectedTextRow]);

  useEffect(() => {
    if (selectedImageResultKey && !selectedImageRow) setSelectedImageResultKey('');
  }, [selectedImageResultKey, selectedImageRow]);

  async function loadImgTplList() {
    try {
      const res = await fetch(`${API}/api/image-prompt-templates`);
      const data = await res.json().catch(() => ({}));
      setImgTplList(data.templates || []);
    } catch (_) {}
  }

  async function applyTplToProject(name) {
    if (!project?.id) return;
    try {
      const res = await fetch(`${API}/api/settings/${project.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image_prompt_template: name }),
      });
      if (!res.ok) throw new Error('保存失败');
      setImgTplSelected(name);
      toast(`已切换模板：${name}`, 'success');
    } catch (e) {
      toast(`切换失败：${e.message}`, 'error');
    }
  }

  async function saveImgTpl() {
    if (!imgTplEditing?.name) return;
    setImgTplSaving(true);
    try {
      const res = await fetch(`${API}/api/image-prompt-templates/${encodeURIComponent(imgTplEditing.name)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(imgTplEditing),
      });
      if (!res.ok) throw new Error('保存失败');
      await loadImgTplList();
      toast('模板已保存', 'success');
    } catch (e) {
      toast(`保存失败：${e.message}`, 'error');
    }
    setImgTplSaving(false);
  }

  async function createImgTpl() {
    const name = imgTplNewName.trim();
    if (!name) return;
    setImgTplSaving(true);
    try {
      const res = await fetch(`${API}/api/image-prompt-templates`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, style_quality: '', image_form: '', extra_notes: '' }),
      });
      if (!res.ok) throw new Error('创建失败');
      await loadImgTplList();
      setImgTplNewName('');
      toast(`已创建模板：${name}`, 'success');
    } catch (e) {
      toast(`创建失败：${e.message}`, 'error');
    }
    setImgTplSaving(false);
  }

  async function deleteImgTpl(name) {
    if (!window.confirm(`确认删除模板「${name}」？`)) return;
    try {
      await fetch(`${API}/api/image-prompt-templates/${encodeURIComponent(name)}`, { method: 'DELETE' });
      if (imgTplEditing?.name === name) setImgTplEditing(null);
      await loadImgTplList();
      toast('已删除', 'success');
    } catch (e) {
      toast(`删除失败：${e.message}`, 'error');
    }
  }

  async function loadAssetLibrary() {
    if (!project?.id) return;
    setLoadingLibrary(true);
    try {
      const res = await fetch(`${API}/api/assets/library/${project.id}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '读取资产库失败');
      setAssetLibrary({
        characters: data.characters || [],
        scenes: data.scenes || [],
      });
    } catch (e) {
      toast(`读取资产库失败：${e.message || e}`, 'error');
    }
    setLoadingLibrary(false);
  }

  function getPromptWithRequiredLook(basePrompt) {
    return targetStudioBuildPromptWithRequiredLook(basePrompt, normalizedRequiredLook);
  }

  function applyImageToSlot(slotKey, payload) {
    if (!payload?.url) return;
    const normalized = {
      url: payload.url,
      label: payload.label || '引用图',
    };
    if (slotKey === 'A') setSlotUploadA(normalized);
    if (slotKey === 'B') setSlotUploadB(normalized);
  }

  function clearSlot(slotKey) {
    const ok = window.confirm(`确认删除槽位${slotKey}里的图片吗？`);
    if (!ok) return;
    if (slotKey === 'A') setSlotUploadA(null);
    if (slotKey === 'B') setSlotUploadB(null);
    if (slotKey === 'T') setSlotTextImage(null);
  }

  function openUploadSource(slotKey) {
    setUploadSourceSlot(slotKey);
  }

  function findAssetById(assetId) {
    const targetAssetId = String(assetId || '').trim();
    if (!targetAssetId) return null;
    const chars = Array.isArray(assetLibrary?.characters) ? assetLibrary.characters : [];
    const scenes = Array.isArray(assetLibrary?.scenes) ? assetLibrary.scenes : [];
    for (const entity of [...chars, ...scenes]) {
      const found = (entity?.approved_assets || []).find((x) => String(x?.asset_id || '') === targetAssetId);
      if (found) return found;
    }
    return null;
  }

  async function uploadReferenceSlotLocal(slotKey) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = async (e) => {
      const file = e.target.files?.[0];
      if (!file || !project?.id) return;
      setUploadingSlot(slotKey);
      try {
        const formData = new FormData();
        formData.append('file', file);
        formData.append('project_id', project.id);
        const res = await fetch(`${API}/api/images/upload-ref`, {
          method: 'POST',
          body: formData,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || '上传失败');
        applyImageToSlot(slotKey, { url: data.url, label: file.name });
        toast(`上传成功：槽位${slotKey}`, 'success');
      } catch (err) {
        toast(`上传失败：${err.message || err}`, 'error');
      }
      setUploadingSlot('');
    };
    input.click();
  }

  async function chooseUploadSource(type) {
    const slotKey = uploadSourceSlot;
    if (!slotKey) return;
    setUploadSourceSlot('');
    if (type === 'local') {
      await uploadReferenceSlotLocal(slotKey);
      return;
    }
    if (type === 'library') {
      setAssetPickerSlot(slotKey);
    }
  }

  function applySelectedResultToSlot(slotKey) {
    const row = selectedImageRow || selectedTextRow;
    if (row?.result?.url) {
      applyImageToSlot(slotKey, {
        url: row.result.url,
        label: row.result.asset_id || row.result.id || '候选图',
      });
      toast(`已引用选中结果到槽位${slotKey}`, 'success');
      return;
    }
    if (slotTextImage?.url) {
      applyImageToSlot(slotKey, slotTextImage);
      toast(`已引用基础图到槽位${slotKey}`, 'success');
      return;
    }
    toast('请先在“文生图结果”或“图生图结果”列选中一张图，再点击引用', 'error');
  }

  function putResultAsTextBase(row) {
    const result = row?.result || {};
    if (!result?.url) {
      toast('请先选中可用结果图', 'error');
      return;
    }
    setSlotTextImage({
      url: result.url,
      label: result.asset_id || result.id || '候选图',
    });
    toast('已引用为图生图基础图', 'success');
  }

  function buildRefImagesForRecipe(forWorkflow) {
    const workflow = String(forWorkflow || '').trim();
    if (workflow === 'text_driven') return [];

    if (workflow === 'img2img') {
      const base = slotTextImage || slotUploadA || slotUploadB;
      if (!base?.url) throw new Error('img2img 需要至少一张参考图（先做引用）');
      return [{ url: base.url, role: 'reference', weight: 1.0 }];
    }

    if (workflow === 'outfit_swap') {
      if (!slotUploadA?.url || !slotUploadB?.url) {
        throw new Error('outfit_swap 需要两张图：槽位A人物图 + 槽位B服装/道具图');
      }
      return [
        { url: slotUploadA.url, role: 'reference', weight: 1.0 },
        { url: slotUploadB.url, role: 'reference', weight: 1.0 },
      ];
    }

    throw new Error(`不支持的工作流：${workflow}`);
  }

  async function askPromptAssistant(mode) {
    const promptMode = mode === 'image' ? 'image' : 'text';
    if (!apiKey) return toast('请先填写文本 API Key', 'error');
    if (!project?.id || !targetId) return toast('缺少目标信息', 'error');

    const currentPrompt = promptMode === 'image' ? imgPromptText : promptText;
    const userMessage = promptMode === 'image' ? imageAiAsk : textAiAsk;
    const workflowType = promptMode === 'image' ? imageWorkflowType : 'text_driven';

    if (promptMode === 'image') setImageAiLoading(true);
    else setTextAiLoading(true);

    try {
      const refCount = [slotTextImage, slotUploadA, slotUploadB].filter(Boolean).length;
      const res = await fetch(`${API}/api/assets/prompt-assistant`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: project.id,
          api_key: apiKey,
          entity_id: targetId,
          workflow_type: workflowType,
          current_prompt: currentPrompt,
          user_message: userMessage,
          ref_count: refCount,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || 'AI 建议失败');
      const suggestion = String(data.suggested_prompt || '').trim();
      if (!suggestion) throw new Error('AI 未返回有效提示词');
      if (promptMode === 'image') setImageAiSuggestedPrompt(suggestion);
      else setTextAiSuggestedPrompt(suggestion);
      toast('已生成建议提示词，可一键填充', 'success');
    } catch (e) {
      toast(`AI 建议失败：${e.message || e}`, 'error');
    }

    if (promptMode === 'image') setImageAiLoading(false);
    else setTextAiLoading(false);
  }

  async function runGenerate(workflowType, basePrompt, setter) {
    if (!imgApiKey) return toast('请先在 API 配置中心填写图片 API Key', 'error');
    if (!targetId) return toast('缺少目标', 'error');
    if (!String(basePrompt || '').trim()) return toast('请填写提示词', 'error');

    // 创建 AbortController 并记录当前目标 ID，用于后续校验
    const controller = new AbortController();
    if (genAbortRef.current) genAbortRef.current.abort();
    genAbortRef.current = controller;
    const genTargetIdAtStart = targetId;

    setter(true);
    try {
      const refs = buildRefImagesForRecipe(workflowType);
      const promptForGenerate = getPromptWithRequiredLook(basePrompt);
      const sourceNote = [
        'target_studio_storyboard_goal',
        `goal=${goalId || targetId}`,
        `look=${requiredLook}`,
        boundFrameIds.length ? `frames=${boundFrameIds.join(',')}` : '',
      ].filter(Boolean).join('; ');

      const res = await fetch(`${API}/api/assets/generate`, {
        signal: controller.signal,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: project.id,
          entity_id: targetId,
          asset_type: fixedAssetType,
          outfit_label: normalizedRequiredLook || '',
          img_api_key: imgApiKey,
          batch_size: fixedBatchSize,
          source_note: sourceNote,
          recipe: {
            workflow_type: workflowType,
            ref_images: refs,
            prompt: promptForGenerate,
            constraint_prompt: '',
            negative_prompt: '',
            seed: null,
            cfg_scale: 7.5,
            strength: 0.75,
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '生成失败');

      // 检查目标是否已切换，已切换则跳过后续操作
      if (controller.signal.aborted || targetId !== genTargetIdAtStart) return;

      await loadAssetLibrary();
      onUpdated && onUpdated();
      toast(`已生成 ${(data.results || []).length || 0} 张候选图`, 'success');
    } catch (e) {
      if (e.name === 'AbortError' || controller.signal.aborted || targetId !== genTargetIdAtStart) return;
      toast(`生成失败：${e.message || e}`, 'error');
    }
    if (!controller.signal.aborted) setter(false);
  }

  async function generateTextImages() {
    await runGenerate('text_driven', promptText, setGeneratingText);
  }

  async function generateImageImages() {
    await runGenerate(imageWorkflowType, imgPromptText, setGeneratingImage);
  }

  async function updateResultStatus(sessionId, resultId, status) {
    const key = `${sessionId}:${resultId}:${status}`;
    setStatusLoading((prev) => ({ ...prev, [key]: true }));
    try {
      if (status === 'rejected') {
        const ok = window.confirm('确认删除/淘汰该图片吗？');
        if (!ok) return;
      }
      const res = await fetch(`${API}/api/assets/result-status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: project.id,
          entity_id: targetId,
          session_id: sessionId,
          result_id: resultId,
          status,
          note: '',
          used_in_frames: status === 'approved' ? boundFrameIds : [],
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '更新状态失败');
      await loadAssetLibrary();
      if (status !== 'rejected') onUpdated && onUpdated();
      if (status === 'approved') toast('已入资产库，并绑定当前分镜目标', 'success');
      else if (status === 'rejected') toast('已删除/淘汰', 'success');
      else toast('状态已更新', 'success');
    } catch (e) {
      toast(`状态更新失败：${e.message || e}`, 'error');
    }
    setStatusLoading((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  async function continueFromResult(sessionId, resultId, promptOverride = '') {
    const key = `${sessionId}:${resultId}`;
    setContinueLoading((prev) => ({ ...prev, [key]: true }));
    try {
      const res = await fetch(`${API}/api/images/continue-from-result`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: project.id,
          entity_id: targetId,
          session_id: sessionId,
          result_id: resultId,
          img_api_key: imgApiKey,
          batch_size: fixedBatchSize,
          prompt_override: getPromptWithRequiredLook(promptOverride || imgPromptText || promptText) || '',
          asset_type: fixedAssetType,
          outfit_label: normalizedRequiredLook || '',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '继续生成失败');
      await loadAssetLibrary();
      onUpdated && onUpdated();
      toast(`继续生成成功：${(data.results || []).length || 0} 张`, 'success');
    } catch (e) {
      toast(`继续生成失败：${e.message || e}`, 'error');
    }
    setContinueLoading((prev) => ({ ...prev, [key]: false }));
  }

  async function lockApprovedAsset(assetId) {
    if (!assetId) return;
    setLockingAssetId(assetId);
    try {
      const res = await fetch(`${API}/api/image-locks/reference`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: project.id,
          category,
          item_id: targetId,
          slot: '',
          asset_id: assetId,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '锁定失败');
      onUpdated && onUpdated();
      toast('已锁定到分镜引用', 'success');
    } catch (e) {
      toast(`锁定失败：${e.message || e}`, 'error');
    }
    setLockingAssetId('');
  }

  async function deleteApprovedAsset(assetId) {
    if (!assetId) return;
    const ok = window.confirm('确认删除该资产吗？删除后不可恢复。');
    if (!ok) return;
    setDeletingAssetId(assetId);
    try {
      const res = await fetch(`${API}/api/assets/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: project.id,
          asset_ids: [assetId],
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '删除失败');
      await loadAssetLibrary();
      onUpdated && onUpdated();
      toast('资产已删除', 'success');
    } catch (e) {
      toast(`删除失败：${e.message || e}`, 'error');
    }
    setDeletingAssetId('');
  }

  async function importSlotToLibrary(slotKey) {
    const slot = slotKey === 'A' ? slotUploadA : slotUploadB;
    if (!slot?.url || !project?.id || !targetId) return;
    setImportingExternal(true);
    try {
      // 如果是本地上传的临时 ref URL，需要重新上传到资产库
      // 如果已经是资产库 URL（/images/...），直接调用 upload 接口复制入库
      const res = await fetch(`${API}/api/assets/import-from-url`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: project.id,
          entity_id: targetId,
          asset_type: fixedAssetType,
          outfit_label: normalizedRequiredLook || '',
          source: 'slot_import',
          source_note: `从槽位${slotKey}导入：${slot.label || slot.url}`,
          url: slot.url,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '入库失败');
      await loadAssetLibrary();
      onUpdated && onUpdated();
      toast(`槽位${slotKey}图片已入库`, 'success');
    } catch (e) {
      toast(`入库失败：${e.message || e}`, 'error');
    }
    setImportingExternal(false);
  }

  async function importExternalImage() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = true;
    input.onchange = async (e) => {
      const files = Array.from(e.target.files || []);
      if (!files.length || !project?.id || !targetId) return;
      setImportingExternal(true);
      let successCount = 0;
      for (const file of files) {
        try {
          const formData = new FormData();
          formData.append('file', file);
          formData.append('project_id', project.id);
          formData.append('entity_id', targetId);
          formData.append('asset_type', fixedAssetType);
          formData.append('outfit_label', normalizedRequiredLook || '');
          formData.append('source', 'external_upload');
          formData.append('source_note', `手动导入：${file.name}`);
          const res = await fetch(`${API}/api/assets/upload`, { method: 'POST', body: formData });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.detail || '上传失败');
          successCount++;
        } catch (err) {
          toast(`${file.name} 上传失败：${err.message || err}`, 'error');
        }
      }
      if (successCount > 0) {
        await loadAssetLibrary();
        onUpdated && onUpdated();
        toast(`已导入 ${successCount} 张图片到资产库`, 'success');
      }
      setImportingExternal(false);
    };
    input.click();
  }

  async function approveSelected(mode) {
    const row = mode === 'text' ? selectedTextRow : selectedImageRow;
    if (!row) return toast('请先选中一张结果图', 'error');
    await updateResultStatus(row.session_id, row.result.id, 'approved');
  }

  async function rejectSelected(mode) {
    const row = mode === 'text' ? selectedTextRow : selectedImageRow;
    if (!row) return toast('请先选中一张结果图', 'error');
    await updateResultStatus(row.session_id, row.result.id, 'rejected');
  }

  async function regenerateSelected(mode) {
    const row = mode === 'text' ? selectedTextRow : selectedImageRow;
    if (!row) return toast('请先选中一张结果图再重新生成', 'error');
    const prompt = mode === 'text' ? promptText : imgPromptText;
    await continueFromResult(row.session_id, row.result.id, prompt);
  }

  function referenceSelectedResult(mode) {
    const row = mode === 'text' ? selectedTextRow : selectedImageRow;
    if (!row) return toast('请先选中一张结果图', 'error');
    putResultAsTextBase(row);
  }


  if (!targetId) {
    return (
      <div className="card">
        <div className="card-body" style={{padding:'20px'}}>
          <div style={{marginBottom:'10px', color:'var(--muted)'}}>未选择生图目标</div>
          <button className="btn btn-primary" onClick={onBack}>返回目标看板</button>
        </div>
      </div>
    );
  }

  const frameLabelText = frameSeqs.length ? frameSeqs.map((x) => `#${x}`).join(' ') : '未关联分镜';
  const selectedRefText = [
    slotTextImage?.label ? `基础图：${slotTextImage.label}` : '基础图：未选',
    slotUploadA?.label ? `人物参考：${slotUploadA.label}` : '人物参考：未选',
    slotUploadB?.label ? `服装/道具：${slotUploadB.label}` : '服装/道具：未选',
  ].join('  ｜  ');

  return (
    <div>
      {lightboxUrl && (
        <div onClick={() => setLightboxUrl('')} onKeyDown={(e) => e.key === 'Escape' && setLightboxUrl('')} style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.85)',zIndex:9999,display:'flex',alignItems:'center',justifyContent:'center',cursor:'zoom-out'}} tabIndex={0}>
          <img src={lightboxUrl} alt="大图预览" style={{maxWidth:'90vw',maxHeight:'90vh',objectFit:'contain',borderRadius:'8px',boxShadow:'0 8px 40px rgba(0,0,0,0.6)'}} onClick={(e) => e.stopPropagation()} />
        </div>
      )}
      <AssetSelectorModal
        isOpen={!!assetPickerSlot}
        title={assetPickerSlot ? `从资产库选择图片（槽位${assetPickerSlot}）` : '从资产库选择图片'}
        projectId={project?.id || ''}
        category="all"
        confirmLoading={assetPickerConfirming}
        onClose={() => {
          if (assetPickerConfirming) return;
          setAssetPickerSlot('');
        }}
        onSelect={async (assetId, assetObj) => {
          const slotKey = assetPickerSlot;
          if (!slotKey) return;
          setAssetPickerConfirming(true);
          try {
            const picked = assetObj || findAssetById(assetId);
            if (!picked?.url) throw new Error('该资产没有可用图片');
            applyImageToSlot(slotKey, {
              url: picked.url,
              label: picked.asset_id || picked.filename || assetId,
            });
            toast(`已从资产库引用到槽位${slotKey}`, 'success');
            setAssetPickerSlot('');
          } catch (e) {
            toast(`引用失败：${e.message || e}`, 'error');
          }
          setAssetPickerConfirming(false);
        }}
      />

      <TargetUploadSourcePicker
        slot={uploadSourceSlot}
        onClose={() => setUploadSourceSlot('')}
        onChooseSource={(type) => chooseUploadSource(type)}
      />

      <div className="section-header">
        <h2>🧪 目标创作页</h2>
        <div className="section-divider" />
        <span className="status-badge status-done">{isScene ? '场景' : '角色'} · {targetName}</span>
      </div>

      <div className="card target-studio-brief">
        <div style={{display:'flex', gap:'0', alignItems:'stretch'}}>
          <div style={{flex:1, minWidth:0}}>
            <div className="target-studio-brief-row target-studio-brief-main">
              <div>目标创作页</div>
              <div>{isScene ? `场景*${targetName}` : `角色*${targetName}`}</div>
            </div>
            <div className="target-studio-brief-row">
              {isScene ? `场景*${targetName}` : `角色*${targetName}`} 分镜 {frameLabelText}
              {'  （不同分镜可用相同素材，已按目标归并）'}
            </div>
            <div className="target-studio-brief-row target-studio-brief-lock">
              形象提醒（只读）：<strong>{lookCueLine}</strong>
            </div>
            <div className="target-studio-brief-row" style={{fontSize:'12px', color:'var(--muted)'}}>
              系统目标标签：{requiredLook}
              {'  ｜  '}章节：{chapterLabels.length ? chapterLabels.join('、') : '未关联'}
              {'  ｜  '}当前锁定：{currentLockValue || '未锁定'}
            </div>
            <div className="target-studio-brief-actions">
              <button className="btn btn-ghost btn-sm" onClick={loadAssetLibrary} disabled={loadingLibrary}>{loadingLibrary ? '⏳ 刷新中...' : '刷新资产数据'}</button>
              <button className="btn btn-primary btn-sm" onClick={onBack}>返回目标看板</button>
            </div>
          </div>
          {/* 右侧：提示词模版面板 */}
          {imgTplList.length > 0 && (
            <div className="target-studio-tpl-panel">
              <div className="target-studio-tpl-header">
                <span>提示词模板</span>
                <button className="btn btn-ghost btn-xs" onClick={() => setImgTplPanelOpen(v => !v)} title="编辑/新建模板">
                  {imgTplPanelOpen ? '收起' : '✏️ 管理'}
                </button>
              </div>
              <div style={{display:'flex', gap:'5px', flexWrap:'wrap', marginBottom: imgTplPanelOpen ? '8px' : 0}}>
                {imgTplList.map(tpl => (
                  <div key={tpl.name} style={{display:'flex', alignItems:'center', gap:'2px'}}>
                    <button
                      className={`btn btn-xs ${imgTplSelected === tpl.name ? 'btn-primary' : 'btn-ghost'}`}
                      style={{fontSize:'12px'}}
                      onClick={() => applyTplToProject(tpl.name)}
                    >
                      {tpl.name}{imgTplSelected === tpl.name ? ' ✓' : ''}
                    </button>
                    {imgTplPanelOpen && (
                      <button className="btn btn-ghost btn-xs" style={{padding:'2px 5px', fontSize:'11px'}} onClick={() => setImgTplEditing({...tpl})} title="编辑">✏️</button>
                    )}
                    {imgTplPanelOpen && !BUILTIN_TPL_NAMES.includes(tpl.name) && (
                      <button className="btn btn-ghost btn-xs" style={{padding:'2px 5px', fontSize:'11px', color:'var(--color-error,#f44336)'}} onClick={() => deleteImgTpl(tpl.name)} title="删除">✕</button>
                    )}
                  </div>
                ))}
              </div>
              {imgTplPanelOpen && (
                <>
                  {imgTplEditing && (
                    <div style={{border:'1px solid var(--border-color,#333)', borderRadius:'6px', padding:'10px', marginBottom:'8px', background:'var(--paper2)'}}>
                      <div style={{fontWeight:'600', fontSize:'12px', marginBottom:'8px'}}>编辑：{imgTplEditing.name}</div>
                      <div className="vp-label">画风质感</div>
                      <textarea rows={2} value={imgTplEditing.style_quality || ''} onChange={e => setImgTplEditing(p => ({...p, style_quality: e.target.value}))} style={{width:'100%', marginBottom:'6px', fontSize:'11px'}} placeholder="如：3D次世代渲染，超写实皮肤" />
                      <div className="vp-label">图片形式</div>
                      <textarea rows={2} value={imgTplEditing.image_form || ''} onChange={e => setImgTplEditing(p => ({...p, image_form: e.target.value}))} style={{width:'100%', marginBottom:'6px', fontSize:'11px'}} placeholder="如：角色设定图，四视图排版" />
                      <div className="vp-label">补充要求</div>
                      <textarea rows={2} value={imgTplEditing.extra_notes || ''} onChange={e => setImgTplEditing(p => ({...p, extra_notes: e.target.value}))} style={{width:'100%', marginBottom:'8px', fontSize:'11px'}} placeholder="如：纯白背景，正面站姿" />
                      <div style={{display:'flex', gap:'6px'}}>
                        <button className="btn btn-primary btn-xs" onClick={saveImgTpl} disabled={imgTplSaving}>{imgTplSaving ? '保存中...' : '保存'}</button>
                        <button className="btn btn-ghost btn-xs" onClick={() => setImgTplEditing(null)}>取消</button>
                      </div>
                    </div>
                  )}
                  <div style={{display:'flex', gap:'6px', alignItems:'center'}}>
                    <input value={imgTplNewName} onChange={e => setImgTplNewName(e.target.value)} placeholder="新模板名称" style={{flex:1, fontSize:'11px', padding:'3px 6px'}} />
                    <button className="btn btn-ghost btn-xs" onClick={createImgTpl} disabled={imgTplSaving}>+ 新建</button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="card target-studio-selected-strip">
        <div className="card-body" style={{padding:'8px 12px'}}>
          已选中图生图：{selectedRefText}
        </div>
      </div>

      <div className="card target-studio-table-wrap">
        <div className="target-studio-table-scroll">
          <div className="target-studio-grid6">
            <div className="target-studio-block">
              <div className="target-studio-block-head">文生图提示词</div>
              <div className="target-studio-block-body">
                <div className="vp-label">提示词（文生图）</div>
                <textarea
                  value={promptText}
                  onChange={e => setPromptText(e.target.value)}
                  rows={11}
                  placeholder="输入文生图提示词"
                  style={{width:'100%', resize:'vertical', lineHeight:'1.6'}}
                />

                <div className="vp-label" style={{marginTop:'8px'}}>对话修改（AI）</div>
                <textarea
                  value={textAiAsk}
                  onChange={e => setTextAiAsk(e.target.value)}
                  rows={4}
                  placeholder="说你想改成什么样，例如：保持角色身份，改成运动服+篮球鞋"
                  style={{width:'100%', resize:'vertical'}}
                />
                {textAiSuggestedPrompt && (
                  <textarea value={textAiSuggestedPrompt} readOnly rows={4} style={{width:'100%', marginTop:'6px', background:'var(--paper2)', resize:'vertical'}} />
                )}
              </div>
              <div className="target-studio-block-foot">
                <button className="btn btn-ghost" onClick={() => askPromptAssistant('text')} disabled={textAiLoading}>
                  {textAiLoading ? '⏳ 生成中...' : '生成提示词'}
                </button>
                <button className="btn btn-ghost" onClick={generateTextImages} disabled={generatingText || !imgApiKey}>
                  {generatingText ? '⏳ 重新生成中...' : '重新生成'}
                </button>
                <button className="btn btn-ghost" onClick={() => {
                  if (!textAiSuggestedPrompt) return toast('没有可采用的建议', 'error');
                  setPromptText(textAiSuggestedPrompt);
                  toast('已采用 AI 建议', 'success');
                }}>
                  采用建议
                </button>
              </div>
            </div>

            <div className="target-studio-block">
              <div className="target-studio-block-head">
                <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', gap:'8px', flexWrap:'wrap'}}>
                  <span>文生图结果</span>
                  <div className="target-studio-sub-actions">
                    <button className="btn btn-ghost btn-sm" onClick={generateTextImages} disabled={generatingText || !imgApiKey}>{generatingText ? '生成中...' : '生成'}</button>
                    <button className="btn btn-ghost btn-sm" onClick={() => regenerateSelected('text')} disabled={!selectedTextRow || continueLoading[rowResultKey(selectedTextRow)]}>重新生成</button>
                  </div>
                </div>
              </div>
              <div className="target-studio-block-body studio-scroll-body">
                <div className="studio-results-grid">
                  <TargetResultCards
                    rows={textResultRows}
                    mode="text"
                    selectedKey={selectedTextResultKey}
                    onSelect={setSelectedTextResultKey}
                    onLightbox={setLightboxUrl}
                  />
                </div>
              </div>
              <div className="target-studio-block-foot">
                <button className="btn btn-ghost" disabled={!selectedTextRow || statusLoading[`${selectedTextRow?.session_id}:${selectedTextRow?.result?.id}:approved`]} onClick={() => approveSelected('text')}>
                  放入资产库（已放入）
                </button>
                <button className="btn btn-ghost" disabled={!selectedTextRow || statusLoading[`${selectedTextRow?.session_id}:${selectedTextRow?.result?.id}:rejected`]} onClick={() => rejectSelected('text')}>
                  删除
                </button>
                <button className="btn btn-ghost" disabled={!selectedTextRow} onClick={() => referenceSelectedResult('text')}>
                  引用（已选中图生图）
                </button>
              </div>
            </div>

            <div className="target-studio-block">
              <div className="target-studio-block-head">人物参考图</div>
              <div className="target-studio-block-body">
                <div className="slot-card">
                  <div className="slot-card-head">
                    <span>槽位A（人物）</span>
                    <button className="btn btn-ghost btn-sm" onClick={() => openUploadSource('A')} disabled={uploadingSlot === 'A'}>{uploadingSlot === 'A' ? '上传中...' : '上传'}</button>
                  </div>
                  {slotUploadA?.url ? (
                    <img src={normalizeAssetUrl(slotUploadA.url)} alt="slot-a" className="slot-preview" />
                  ) : (
                    <div className="slot-empty">点击上传后，可选本地图片或资产库图片</div>
                  )}
                </div>
              </div>
              <div className="target-studio-block-foot">
                <button className="btn btn-ghost" disabled={!slotUploadA || importingExternal} onClick={() => importSlotToLibrary('A')}>
                  {importingExternal ? '入库中...' : '放入资产库'}
                </button>
                <button className="btn btn-ghost" onClick={() => clearSlot('A')} disabled={!slotUploadA}>删除</button>
                <button className="btn btn-ghost" onClick={() => applySelectedResultToSlot('A')}>引用（已选中图生图）</button>
              </div>
            </div>

            <div className="target-studio-block">
              <div className="target-studio-block-head">服装/道具参考图</div>
              <div className="target-studio-block-body">
                <div className="slot-card">
                  <div className="slot-card-head">
                    <span>槽位B（服装/道具）</span>
                    <button className="btn btn-ghost btn-sm" onClick={() => openUploadSource('B')} disabled={uploadingSlot === 'B'}>{uploadingSlot === 'B' ? '上传中...' : '上传'}</button>
                  </div>
                  {slotUploadB?.url ? (
                    <img src={normalizeAssetUrl(slotUploadB.url)} alt="slot-b" className="slot-preview" />
                  ) : (
                    <div className="slot-empty">点击上传后，可选本地图片或资产库图片</div>
                  )}
                </div>
              </div>
              <div className="target-studio-block-foot">
                <button className="btn btn-ghost" disabled={!slotUploadB || importingExternal} onClick={() => importSlotToLibrary('B')}>
                  {importingExternal ? '入库中...' : '放入资产库'}
                </button>
                <button className="btn btn-ghost" onClick={() => clearSlot('B')} disabled={!slotUploadB}>删除</button>
                <button className="btn btn-ghost" onClick={() => applySelectedResultToSlot('B')}>引用（已选中图生图）</button>
              </div>
            </div>

            <div className="target-studio-block">
              <div className="target-studio-block-head">图生图提示词</div>
              <div className="target-studio-block-body">
                <div>
                  <div className="vp-label">图生图流程</div>
                  <select value={imageWorkflowType} onChange={e => setImageWorkflowType(e.target.value)} style={{width:'100%'}}>
                    <option value="img2img">img2img（单图二创）</option>
                    <option value="outfit_swap">outfit_swap（人物+服装）</option>
                  </select>
                </div>

                <div className="vp-label" style={{marginTop:'8px'}}>图生图提示词</div>
                <textarea
                  value={imgPromptText}
                  onChange={e => setImgPromptText(e.target.value)}
                  rows={10}
                  placeholder="例如：保持槽位A人脸和身材不变，换成槽位B中的服装"
                  style={{width:'100%', resize:'vertical', lineHeight:'1.6'}}
                />

                <div className="vp-label" style={{marginTop:'8px'}}>对话修改（AI）</div>
                <textarea
                  value={imageAiAsk}
                  onChange={e => setImageAiAsk(e.target.value)}
                  rows={4}
                  placeholder="说你希望图生图改成什么样"
                  style={{width:'100%', resize:'vertical'}}
                />
                {imageAiSuggestedPrompt && (
                  <textarea value={imageAiSuggestedPrompt} readOnly rows={4} style={{width:'100%', marginTop:'6px', background:'var(--paper2)', resize:'vertical'}} />
                )}
              </div>
              <div className="target-studio-block-foot">
                <button className="btn btn-ghost" onClick={() => askPromptAssistant('image')} disabled={imageAiLoading}>
                  {imageAiLoading ? '⏳ 对话中...' : '对话修改'}
                </button>
                <button className="btn btn-ghost" onClick={() => {
                  if (!imageAiSuggestedPrompt) return toast('没有可采用的建议', 'error');
                  setImgPromptText(imageAiSuggestedPrompt);
                  toast('已采用 AI 建议', 'success');
                }}>
                  采用建议
                </button>
              </div>
            </div>

            <div className="target-studio-block">
              <div className="target-studio-block-head">
                <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', gap:'8px', flexWrap:'wrap'}}>
                  <span>图生图结果</span>
                  <div className="target-studio-sub-actions">
                    <button className="btn btn-ghost btn-sm" onClick={generateImageImages} disabled={generatingImage || !imgApiKey}>{generatingImage ? '生成中...' : '生成'}</button>
                    <button className="btn btn-ghost btn-sm" onClick={() => regenerateSelected('image')} disabled={!selectedImageRow || continueLoading[rowResultKey(selectedImageRow)]}>重新生成</button>
                  </div>
                </div>
              </div>
              <div className="target-studio-block-body studio-scroll-body">
                <div className="studio-results-grid">
                  <TargetResultCards
                    rows={imageResultRows}
                    mode="image"
                    selectedKey={selectedImageResultKey}
                    onSelect={setSelectedImageResultKey}
                    onLightbox={setLightboxUrl}
                  />
                </div>
              </div>
              <div className="target-studio-block-foot">
                <button className="btn btn-ghost" disabled={!selectedImageRow || statusLoading[`${selectedImageRow?.session_id}:${selectedImageRow?.result?.id}:approved`]} onClick={() => approveSelected('image')}>
                  放入资产库（已放入）
                </button>
                <button className="btn btn-ghost" disabled={!selectedImageRow || statusLoading[`${selectedImageRow?.session_id}:${selectedImageRow?.result?.id}:rejected`]} onClick={() => rejectSelected('image')}>
                  删除
                </button>
                <button className="btn btn-ghost" disabled={!selectedImageRow} onClick={() => referenceSelectedResult('image')}>
                  引用（已选中图生图）
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <TargetApprovedAssetsGrid
        assets={approvedAssets}
        lightboxUrl={lightboxUrl}
        onLightbox={setLightboxUrl}
        onLock={lockApprovedAsset}
        onDelete={deleteApprovedAsset}
        lockingId={lockingAssetId}
        deletingId={deletingAssetId}
        onImportExternal={importExternalImage}
        importingExternal={importingExternal}
      />
    </div>
  );
}
