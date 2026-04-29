function AssetsPage({ project, apiKey, imgApiKey, toast, onUpdated, onOpenApiSettings, onOpenTargetStudio, outputAspectOptions = DEFAULT_OUTPUT_ASPECT_OPTIONS }) {
  const [loading, setLoading] = useState(false);
  const [assets, setAssets] = useState(project?.assets || null);
  const [assetLibrary, setAssetLibrary] = useState(null);
  const [regenLoading, setRegenLoading] = useState({});
  const [filterText, setFilterText] = useState('');
  const [tab, setTab] = useState('all');
  const [images, setImages] = useState({ characters: {}, scenes: {} });
  const [imageLocks, setImageLocks] = useState(project?.image_locks || { characters: {}, scenes: {} });
  const [lockPickers, setLockPickers] = useState({});
  const [genLoading, setGenLoading] = useState({});
  const [sheetPromptExpanded, setSheetPromptExpanded] = useState({});
  const [outputAspect, setOutputAspect] = useState(
    normalizeOutputAspect(project?.storyboard_settings?.output_aspect || project?.storyboard?.output_aspect || '16:9')
  );
  const [savingAspect, setSavingAspect] = useState(false);
  const [imageQuality, setImageQuality] = useState(
    String(project?.global_settings?.default_params?.image_quality || '').trim().toLowerCase() === '4k' ? '4k' : '2k'
  );
  const [savingImageQuality, setSavingImageQuality] = useState(false);
  const [wbEntityId, setWbEntityId] = useState('');
  const [wbAssetType, setWbAssetType] = useState('R');
  const [wbWorkflowType, setWbWorkflowType] = useState('text_driven');
  const [wbOutfit, setWbOutfit] = useState('');
  const [wbPrompt, setWbPrompt] = useState('');
  const [wbEnPrompt, setWbEnPrompt] = useState('');
  const [wbTranslating, setWbTranslating] = useState(false);
  const [wbBatchSize, setWbBatchSize] = useState(4);
  const [wbGenLoading, setWbGenLoading] = useState(false);
  const [wbContinueLoading, setWbContinueLoading] = useState({});

  // 参考图管理
  const [wbRefImages, setWbRefImages] = useState([]);
  const [wbRefUploading, setWbRefUploading] = useState(false);

  // 高级参数
  const [wbSeed, setWbSeed] = useState('');
  const [wbCfgScale, setWbCfgScale] = useState(7.5);
  const [wbStrength, setWbStrength] = useState(0.75);
  const [wbNegativePrompt, setWbNegativePrompt] = useState('');
  const [wbConstraintPrompt, setWbConstraintPrompt] = useState('');
  const [wbAdvancedOpen, setWbAdvancedOpen] = useState(false);
  const [wbHistoryOpen, setWbHistoryOpen] = useState(false);

  // 调整提示词再生成
  const [wbRegenTarget, setWbRegenTarget] = useState(null);
  const [wbRegenModalOpen, setWbRegenModalOpen] = useState(false);
  const [wbRegenNewPrompt, setWbRegenNewPrompt] = useState('');
  const [wbAiAsk, setWbAiAsk] = useState('');
  const [wbAiLoading, setWbAiLoading] = useState(false);
  const [wbAiSuggestedPrompt, setWbAiSuggestedPrompt] = useState('');
  const [extractMode, setExtractMode] = useState('all'); // all | chapter-range
  const [extractChapterFrom, setExtractChapterFrom] = useState(1);
  const [extractChapterTo, setExtractChapterTo] = useState(1);
  const [extractProgress, setExtractProgress] = useState('');
  const extractUnsubRef = useRef(null);
  const { subscribeTask } = useTaskProgress();
  const [goalParentMode, setGoalParentMode] = useState('character'); // character | frame
  const [goalExplorerPath, setGoalExplorerPath] = useState([]);

  useEffect(() => {
    setAssets(project?.assets || null);
    setImageLocks(project?.image_locks || { characters: {}, scenes: {} });
    setAssetLibrary(project?.assets || null);
    setLockPickers({});
    setOutputAspect(
      normalizeOutputAspect(project?.storyboard_settings?.output_aspect || project?.storyboard?.output_aspect || '16:9')
    );
    setImageQuality(
      String(project?.global_settings?.default_params?.image_quality || '').trim().toLowerCase() === '4k' ? '4k' : '2k'
    );
    setFilterText('');
    setTab('all');
    setGoalParentMode('character');
    setGoalExplorerPath([]);
    setWbEntityId('');
    setWbRefImages([]);
    setWbPrompt('');
    const chLen = Math.max(1, Array.isArray(project?.story?.chapters) ? project.story.chapters.length : 1);
    setExtractChapterFrom(1);
    setExtractChapterTo(chLen);
    if (project) {
      loadImages();
      loadAssetLibrary();
    }
  }, [project?.id, project?.assets, project?.image_locks, project?.storyboard_settings?.output_aspect, project?.storyboard?.output_aspect, project?.story?.chapters, project?.global_settings?.default_params?.image_quality]);

  useEffect(() => {
    setGoalExplorerPath([]);
  }, [goalParentMode, tab, filterText]);

  useEffect(() => {
    const firstEntity = (assetLibrary?.characters || [])[0]?.id
      || (assetLibrary?.scenes || [])[0]?.id
      || '';
    if (!wbEntityId && firstEntity) setWbEntityId(firstEntity);
  }, [assetLibrary]);

  useEffect(() => {
    if (!wbEntityId) return;
    if (wbEntityId.startsWith('scene_') && !['M', 'R'].includes(wbAssetType)) {
      setWbAssetType('M');
    }
    if (wbEntityId.startsWith('char_') && wbAssetType === 'M') {
      setWbAssetType('R');
    }
  }, [wbEntityId, wbAssetType]);

  // 切换实体时自动填充已有提示词，没有则清空（panel 会显示生成按钮）
  useEffect(() => {
    if (!wbEntityId) return;
    const prompts = assets?.prompts || {};
    if (wbEntityId.startsWith('char_')) {
      const cp = (prompts.characters || []).find(p => p.character_id === wbEntityId);
      setWbPrompt(cp?.cn_prompt || '');
      setWbEnPrompt(cp?.en_prompt || '');
    } else {
      const sp = (prompts.scenes || []).find(p => p.scene_id === wbEntityId);
      setWbPrompt(sp?.cn_prompt || '');
      setWbEnPrompt(sp?.en_prompt || '');
    }
  }, [wbEntityId, assets?.prompts]);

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
      });
    } catch (err) { console.error('loadAssetLibrary 失败:', err); }
  }

  function getWorkbenchEntities() {
    const chars = (assetLibrary?.characters || []).map(c => ({
      id: c.id,
      name: c.name || c.id,
      label: `角色 · ${c.name || c.id}`,
      sessions: c.generation_sessions || [],
    }));
    const scenes = (assetLibrary?.scenes || []).map(s => ({
      id: s.id,
      name: s.name || s.id,
      label: `场景 · ${s.name || s.id}`,
      sessions: s.generation_sessions || [],
    }));
    return [...chars, ...scenes];
  }

  function getWorkbenchTypeOptions(entityId) {
    if (!entityId) return [];
    if (entityId.startsWith('scene_')) {
      return [
        { value: 'M', label: '场景主图(M)' },
        { value: 'R', label: '参考图(R)' },
      ];
    }
    return [
      { value: 'T', label: '三视图(T)' },
      { value: 'S', label: '设定页(S)' },
      { value: 'O', label: '装扮(O)' },
      { value: 'R', label: '参考图(R)' },
    ];
  }

  async function uploadImage(category, itemId, view, file) {
    const formData = new FormData();
    formData.append('file', file);
    const url = `${API}/api/images/upload?project_id=${project.id}&category=${category}&item_id=${itemId}${view ? `&view=${view}` : ''}`;
    try {
      await fetch(url, { method: 'POST', body: formData });
      await loadImages();
      await loadAssetLibrary();
      toast('图片上传成功', 'success');
    } catch(e) {
      toast('上传失败', 'error');
    }
  }

  async function lockReferenceImage(category, itemId, { slot = '', assetId = '' } = {}) {
    if (!project?.id) return;
    const hasImage = slot ? !!getImageSlotUrl(images, category, itemId, slot) : true;
    if (slot && !hasImage) {
      toast('该槽位暂无图片，无法锁定', 'error');
      return;
    }
    try {
      const res = await fetch(`${API}/api/image-locks/reference`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: project.id,
          category,
          item_id: itemId,
          slot,
          asset_id: assetId,
        })
      });
      let data = {};
      try { data = await res.json(); } catch (_) {}
      if (!res.ok) {
        if (res.status === 404 || String(data.detail || '').includes('Not Found')) {
          throw new Error('后端版本过旧，请重启启动器后再试');
        }
        if (res.status === 405 || String(data.detail || '').includes('Method Not Allowed')) {
          throw new Error('后端接口异常（405），请重启后端后再试');
        }
        throw new Error(data.detail || '锁定失败');
      }
      setImageLocks(data.image_locks || { characters: {}, scenes: {} });
      await loadAssetLibrary();
      if (!slot && !assetId) toast('已取消锁定', 'success');
      else toast('已锁定为分镜引用图', 'success');
      onUpdated && onUpdated();
    } catch (e) {
      toast('锁定失败：' + e.message, 'error');
    }
  }

  async function saveOutputAspect(nextAspect) {
    if (!project?.id) return;
    setSavingAspect(true);
    try {
      const model = project?.video_model || project?.storyboard?.video_model || 'seedance2.0';
      const res = await fetch(`${API}/api/video-model-config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: project.id,
          video_model: model,
          output_aspect: nextAspect
        })
      });
      let data = {};
      try { data = await res.json(); } catch (_) {}
      if (!res.ok) {
        if (res.status === 404 || String(data.detail || '').includes('Not Found')) {
          throw new Error('后端版本过旧，请重启启动器后再试');
        }
        throw new Error(data.detail || '保存失败');
      }
      const normalizedAspect = normalizeOutputAspect(data.output_aspect || nextAspect);
      setOutputAspect(normalizedAspect);
      toast('项目画幅已更新，后续生图与生视频将统一此比例；已生成图片需按新画幅重新生成', 'success');
      onUpdated && onUpdated();
    } catch (e) {
      toast('设置失败：' + e.message, 'error');
    }
    setSavingAspect(false);
  }

  async function saveImageQuality(nextQuality) {
    if (!project?.id) return;
    const normalized = String(nextQuality || '').trim().toLowerCase() === '4k' ? '4k' : '2k';
    setSavingImageQuality(true);
    try {
      const outputQuality = normalized === '4k' ? 'high' : 'medium';
      const res = await fetch(`${API}/api/settings/${project.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          global_settings: {
            default_params: {
              image_quality: normalized,
              output_quality: outputQuality,
              aspect_ratio: outputAspect,
            },
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '保存失败');
      setImageQuality(normalized);
      toast(normalized === '4k' ? '图片质量已切到 4K（失败自动降级2K）' : '图片质量已切到 2K', 'success');
      onUpdated && onUpdated();
    } catch (e) {
      toast('设置失败：' + e.message, 'error');
    }
    setSavingImageQuality(false);
  }

  function pickAndUpload(category, itemId, view) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = e => {
      if (e.target.files[0]) uploadImage(category, itemId, view, e.target.files[0]);
    };
    input.click();
  }

  async function copyText(text, okMsg = '已复制') {
    try {
      await navigator.clipboard.writeText(String(text || ''));
      toast(okMsg, 'success');
    } catch (_) {
      toast('复制失败', 'error');
    }
  }

  async function askImagePromptAssistant() {
    if (!apiKey) return toast('请先填写 API Key', 'error');
    if (!project?.id) return toast('请先选择项目', 'error');
    if (!wbEntityId) return toast('请先选择目标实体', 'error');
    setWbAiLoading(true);
    try {
      const res = await fetch(`${API}/api/assets/prompt-assistant`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: project.id,
          api_key: apiKey,
          entity_id: wbEntityId,
          workflow_type: wbWorkflowType,
          current_prompt: wbPrompt,
          user_message: wbAiAsk,
          ref_count: wbRefImages.length,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || 'AI 提示词建议失败');
      const suggestion = String(data.suggested_prompt || '').trim();
      if (!suggestion) throw new Error('AI 未返回有效提示词');
      setWbAiSuggestedPrompt(suggestion);
      toast('已生成提示词建议，可一键填充', 'success');
    } catch (e) {
      toast(`AI 建议失败：${e.message || e}`, 'error');
    }
    setWbAiLoading(false);
  }

  async function extract() {
    if (!apiKey) return toast('请先填写 API Key', 'error');
    if (!project?.story) return toast('请先在剧本页面生成剧本', 'error');
    if (extractMode === 'all' && assets && Array.isArray(assets?.characters) && assets.characters.length > 0) {
      const ok = window.confirm('全量提取会重新分析全部章节并刷新目标清单，是否继续？');
      if (!ok) return;
    }
    const chapterCount = Array.isArray(project?.story?.chapters) ? project.story.chapters.length : 0;
    const from = Math.max(1, Number(extractChapterFrom) || 1);
    const to = Math.max(from, Number(extractChapterTo) || from);
    if (extractMode === 'chapter-range' && chapterCount > 0) {
      if (from > chapterCount || to > chapterCount) {
        return toast(`章节范围超出上限（当前共 ${chapterCount} 章）`, 'error');
      }
    }
    setLoading(true);
    setExtractProgress('正在提交任务...');
    try {
      const res = await fetch(`${API}/api/assets/extract`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: project.id,
          api_key: apiKey,
          mode: extractMode,
          chapter_from: extractMode === 'chapter-range' ? from : null,
          chapter_to: extractMode === 'chapter-range' ? to : null,
        })
      });
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      const taskId = data.task_id;
      if (!taskId) throw new Error('后端未返回 task_id');

      setExtractProgress('正在提取角色和场景...');
      if (extractUnsubRef.current) extractUnsubRef.current();
      extractUnsubRef.current = subscribeTask(taskId, {
        onProgress: (p) => {
          setExtractProgress(p.message || '处理中...');
        },
        onDone: async () => {
          setExtractProgress('');
          setLoading(false);
          extractUnsubRef.current = null;
          // 拉取最新素材
          const r = await fetch(`${API}/api/projects/${project.id}`).catch(() => null);
          if (r?.ok) {
            const proj = await r.json().catch(() => null);
            if (proj?.assets) setAssets(proj.assets);
          }
          await loadAssetLibrary();
          if (extractMode === 'chapter-range') {
            toast(`素材提取完成（第${from}-${to}章）`, 'success');
          } else {
            toast('素材提取完成（全量）', 'success');
          }
          onUpdated && onUpdated();
        },
        onFailed: (p) => {
          setExtractProgress('');
          setLoading(false);
          extractUnsubRef.current = null;
          toast('提取失败：' + (p?.error || '未知错误'), 'error');
        },
      });
    } catch(e) {
      setExtractProgress('');
      setLoading(false);
      toast('提取失败：' + e.message, 'error');
    }
  }

  async function regenPrompt(assetType, assetId, view) {
    const key = `${assetType}_${assetId}_${view || ''}`;
    setRegenLoading(r => ({...r, [key]: true}));
    try {
      const res = await fetch(`${API}/api/assets/regenerate-prompt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project_id: project.id, asset_type: assetType, asset_id: assetId, view, api_key: apiKey })
      });
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      setAssets(prev => {
        const next = JSON.parse(JSON.stringify(prev));
        if (assetType === 'character') {
          const cp = next.prompts.characters.find(c => c.character_id === assetId);
          if (cp && view) cp.views[view] = data.prompt;
        } else {
          const sp = next.prompts.scenes.find(s => s.scene_id === assetId);
          if (sp) sp.prompt = data.prompt;
        }
        return next;
      });
      await loadAssetLibrary();
      toast('提示词已重新生成', 'success');
    } catch(e) {
      toast('重新生成失败', 'error');
    }
    setRegenLoading(r => ({...r, [key]: false}));
  }

  // 生成场景图
  async function generateSceneImg(sceneId) {
    if (!imgApiKey) return toast('请先填写即梦 API Key', 'error');
    setGenLoading(g => ({...g, [`scene_${sceneId}`]: true}));
    try {
      const res = await fetch(`${API}/api/images/generate-scene`, {
        method: 'POST',
        headers: {'Content-Type':'application/json'},
        body: JSON.stringify({
          project_id: project.id,
          scene_id: sceneId,
          img_api_key: imgApiKey,
          style_extra: project?.style?.base || '',
        })
      });
      if (!res.ok) throw new Error((await res.json().catch(()=>({}))).detail || '生图失败');
      await loadImages();
      await loadAssetLibrary();
      toast('场景图生成成功！', 'success');
    } catch(e) {
      toast('生图失败：' + e.message, 'error');
    }
    setGenLoading(g => ({...g, [`scene_${sceneId}`]: false}));
  }

  async function generateCharacterThreeView(char, charPrompt, mainRefUrl) {
    if (!imgApiKey) return toast('请先填写图片 API Key', 'error');
    if (!mainRefUrl) return toast('请先上传主参考图，再生成三视图', 'error');

    const templatePrompt = buildCharacterSheetPrompt(char, charPrompt, outputAspect);
    if (!templatePrompt.trim()) return toast('三视图提示词为空，无法生成', 'error');

    const key = `char_threeview_${char.id}`;
    setGenLoading(g => ({ ...g, [key]: true }));
    try {
      const res = await fetch(`${API}/api/assets/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: project.id,
          entity_id: char.id,
          asset_type: 'T',
          outfit_label: '',
          img_api_key: imgApiKey,
          batch_size: 1,
          source_note: 'three_view_from_main_reference',
          recipe: {
            workflow_type: 'img2img',
            ref_images: [{ url: mainRefUrl, role: 'reference', weight: 1.0 }],
            prompt: templatePrompt,
            constraint_prompt: '',
            negative_prompt: '',
            seed: null,
            cfg_scale: wbCfgScale,
            strength: wbStrength,
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '三视图生成失败');

      setWbEntityId(char.id);
      setWbAssetType('T');
      setWbWorkflowType('img2img');
      setWbPrompt(templatePrompt);
      setWbRefImages([{ url: mainRefUrl, role: 'reference', weight: 1.0 }]);
      setWbHistoryOpen(true);
      await loadAssetLibrary();
      onUpdated && onUpdated();
      toast(`三视图候选已生成（${(data.results || []).length || 0} 张）`, 'success');
    } catch (e) {
      toast('三视图生成失败：' + (e.message || e), 'error');
    }
    setGenLoading(g => ({ ...g, [key]: false }));
  }


  async function generateEntityPrompt(entityId) {
    if (!apiKey) return toast('请先填写 API Key', 'error');
    const key = entityId || wbEntityId;
    if (!key) return toast('请先选择目标实体', 'error');
    setWbTranslating(true);
    try {
      const res = await fetch(`${API}/api/assets/generate-prompt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project_id: project.id, api_key: apiKey, entity_id: key }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '生成失败');
      setWbPrompt(data.cn_prompt || '');
      setWbEnPrompt(data.en_prompt || '');
      await loadAssetLibrary();
      toast('提示词已生成', 'success');
    } catch (e) {
      toast(`生成提示词失败：${e.message || e}`, 'error');
    }
    setWbTranslating(false);
  }

  async function translateWorkbenchPrompt() {
    if (!wbPrompt.trim()) return toast('请先填写中文提示词', 'error');
    setWbTranslating(true);
    try {
      const res = await fetch(`${API}/api/assets/translate-prompt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project_id: project.id, api_key: apiKey, cn_prompt: wbPrompt.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '翻译失败');
      setWbEnPrompt(data.en_prompt || '');
      toast('翻译完成', 'success');
    } catch (e) {
      toast(`翻译失败：${e.message || e}`, 'error');
    }
    setWbTranslating(false);
  }

  async function generateWorkbenchSession() {
    if (!imgApiKey) return toast('请先填写图片 API Key', 'error');
    if (!wbEntityId) return toast('请先选择实体', 'error');
    if (!wbPrompt.trim()) return toast('请填写生图提示词', 'error');
    setWbGenLoading(true);
    try {
      const res = await fetch(`${API}/api/assets/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: project.id,
          entity_id: wbEntityId,
          asset_type: wbAssetType,
          outfit_label: wbOutfit || '',
          img_api_key: imgApiKey,
          batch_size: Math.max(1, Math.min(12, Number(wbBatchSize) || 1)),
          recipe: {
            workflow_type: wbWorkflowType,
            cn_prompt: wbPrompt.trim(),
            en_prompt: wbEnPrompt.trim(),
            prompt: wbPrompt.trim(),
            constraint_prompt: wbConstraintPrompt,
            negative_prompt: wbNegativePrompt,
            ref_images: wbRefImages.slice(0, 1).map(img => ({
              url: img.url,
              role: 'reference',
              weight: 1.0
            })),
            seed: wbSeed ? parseInt(wbSeed) : null,
            cfg_scale: wbCfgScale,
            strength: wbStrength,
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '生成失败');
      toast(`已生成 ${data.results?.length || 0} 张候选`, 'success');
      await loadAssetLibrary();
      onUpdated && onUpdated();
    } catch (e) {
      toast(`生成失败：${e.message || e}`, 'error');
    }
    setWbGenLoading(false);
  }

  async function updateWorkbenchResultStatus(entityId, sessionId, resultId, status) {
    try {
      const res = await fetch(`${API}/api/assets/result-status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: project.id,
          entity_id: entityId,
          session_id: sessionId,
          result_id: resultId,
          status,
          note: '',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '状态更新失败');
      if (status === 'approved') {
        toast('已批准并入库', 'success');
      } else {
        const unlockedCount = Array.isArray(data.unlocked_refs) ? data.unlocked_refs.length : 0;
        const msg = unlockedCount > 0
          ? `已取消选定，并自动解除 ${unlockedCount} 处分镜锁定`
          : (status === 'rejected' ? '已标记淘汰' : '已取消选定');
        toast(msg, 'success');
      }
      await loadAssetLibrary();
      onUpdated && onUpdated();
    } catch (e) {
      toast(`状态更新失败：${e.message || e}`, 'error');
    }
  }

  async function continueWorkbenchResult(entityId, sessionId, resultId) {
    if (!imgApiKey) return toast('请先填写图片 API Key', 'error');
    const key = `${sessionId}:${resultId}`;
    setWbContinueLoading(prev => ({ ...prev, [key]: true }));
    try {
      const res = await fetch(`${API}/api/images/continue-from-result`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: project.id,
          entity_id: entityId,
          session_id: sessionId,
          result_id: resultId,
          img_api_key: imgApiKey,
          batch_size: Math.max(1, Math.min(12, Number(wbBatchSize) || 1)),
          prompt_override: wbPrompt.trim() || '',
          asset_type: wbAssetType,
          outfit_label: wbOutfit || '',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '继续生成失败');
      toast(`继续生成成功：${data.results?.length || 0} 张`, 'success');
      await loadAssetLibrary();
      onUpdated && onUpdated();
    } catch (e) {
      toast(`继续生成失败：${e.message || e}`, 'error');
    }
    setWbContinueLoading(prev => ({ ...prev, [key]: false }));
  }

  // 上传参考图
  async function uploadReferenceImage(file) {
    setWbRefUploading(true);
    try {
      // 使用专用参考图上传接口（存入 ref_temp 目录，不入资产库）
      const formData = new FormData();
      formData.append('file', file);
      formData.append('project_id', project.id);

      const res = await fetch(`${API}/api/images/upload-ref`, {
        method: 'POST',
        body: formData,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '上传失败');

      const newImage = {
        id: Date.now().toString(),
        url: data.url,
        weight: 1.0,
        role: 'reference'
      };

      setWbRefImages([newImage]);
      toast('参考图上传成功', 'success');
      return newImage;
    } catch (e) {
      toast(`参考图上传失败：${e.message || e}`, 'error');
      return null;
    } finally {
      setWbRefUploading(false);
    }
  }

  // 调整提示词再生成
  async function regenerateWithModifiedPrompt(sessionId, resultId, newPrompt) {
    if (!imgApiKey) return toast('请先填写图片 API Key', 'error');
    if (!newPrompt.trim()) return toast('请输入新的提示词', 'error');
    if (!wbEntityId) return toast('请先选择实体', 'error');

    try {
      const res = await fetch(`${API}/api/images/regenerate-with-prompt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: project.id,
          entity_id: wbEntityId,
          session_id: sessionId,
          result_id: resultId,
          img_api_key: imgApiKey,
          new_prompt: newPrompt.trim(),
          batch_size: Math.max(1, Math.min(12, Number(wbBatchSize) || 1)),
          asset_type: wbAssetType || 'R',
          outfit_label: wbOutfit || '',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '调整提示词再生成失败');
      toast(`调整提示词再生成成功，共 ${data.results?.length || 0} 张`, 'success');
      await loadAssetLibrary();
      onUpdated && onUpdated();
    } catch (e) {
      toast(`调整提示词再生成失败：${e.message || e}`, 'error');
    }
  }

  // 触发调整提示词再生成
  function triggerRegenerateWithPrompt(sessionId, resultId, currentPrompt) {
    setWbRegenTarget({ sessionId, resultId, currentPrompt });
    setWbRegenNewPrompt(currentPrompt);
    setWbRegenModalOpen(true);
  }

  // 执行调整提示词再生成
  async function executeRegenerateWithPrompt() {
    if (!wbRegenTarget || !wbRegenNewPrompt.trim()) {
      toast('请输入新的提示词', 'error');
      return;
    }

    const { sessionId, resultId } = wbRegenTarget;
    try {
      await regenerateWithModifiedPrompt(sessionId, resultId, wbRegenNewPrompt);
      setWbRegenModalOpen(false);
      setWbRegenTarget(null);
      setWbRegenNewPrompt('');
    } catch (e) {
      // Error already handled in regenerateWithModifiedPrompt
    }
  }

  const chars = assets?.characters || [];
  const scenes = assets?.scenes || [];
  const charPrompts = assets?.prompts?.characters || [];
  const scenePrompts = assets?.prompts?.scenes || [];
  const lockAssets = assetLibrary || assets || { characters: [], scenes: [] };
  const aspectMeta = getAspectMeta(outputAspect);
  const wbEntities = getWorkbenchEntities();
  const wbCurrentEntity = wbEntities.find(e => e.id === wbEntityId) || null;
  const wbSessions = wbCurrentEntity?.sessions || [];
  const filteredChars = chars.filter(c => c.name.includes(filterText) || (c.appearance||'').includes(filterText));
  const filteredScenes = scenes.filter(s => s.name.includes(filterText) || (s.description||'').includes(filterText));
  const storyboardFrames = Array.isArray(project?.storyboard?.frames) ? project.storyboard.frames : [];

  const allGoalCards = useMemo(
    () => buildAssetsGoalCards({
      assetLibrary,
      filteredChars,
      filteredScenes,
      storyboardFrames,
    }),
    [assetLibrary, filteredChars, filteredScenes, storyboardFrames]
  );

  const goalCards = useMemo(() => {
    if (tab === 'characters') return allGoalCards.filter((x) => x.category === 'characters');
    if (tab === 'scenes') return allGoalCards.filter((x) => x.category === 'scenes');
    return allGoalCards;
  }, [allGoalCards, tab]);

  const goalCategoryCounts = useMemo(() => {
    const result = { all: allGoalCards.length, characters: 0, scenes: 0 };
    allGoalCards.forEach((item) => {
      if (item.category === 'characters') result.characters += 1;
      if (item.category === 'scenes') result.scenes += 1;
    });
    return result;
  }, [allGoalCards]);

  const characterGoalCards = useMemo(
    () => goalCards.filter((item) => item.category === 'characters'),
    [goalCards]
  );

  const sceneGoalCards = useMemo(
    () => goalCards.filter((item) => item.category === 'scenes'),
    [goalCards]
  );

  const frameMetaBySeq = useMemo(
    () => buildAssetsFrameMetaBySeq(storyboardFrames),
    [storyboardFrames]
  );

  const characterHierarchyRoots = useMemo(
    () => buildAssetsCharacterHierarchyRoots({ characterGoalCards, frameMetaBySeq, goalParentMode }),
    [characterGoalCards, frameMetaBySeq, goalParentMode]
  );

  const goalExplorerContext = useMemo(() => {
    const breadcrumb = [{ level: 0, key: 'root', label: '根目录' }];
    if (tab === 'scenes') {
      return { level: 0, breadcrumb, folders: [], looks: [], root: null, child: null };
    }

    const roots = Array.isArray(characterHierarchyRoots) ? characterHierarchyRoots : [];
    const root = roots.find((x) => x.key === goalExplorerPath[0]);
    if (!root) {
      return {
        level: 0,
        breadcrumb,
        root: null,
        child: null,
        looks: [],
        folders: roots.map((item) => ({
          kind: 'root',
          key: item.key,
          icon: item.icon || '📂',
          title: item.title || '未命名',
          subtitle: item.subtitle || '',
          count: Number(item.lookCount || 0),
        })),
      };
    }

    breadcrumb.push({ level: 1, key: root.key, label: root.title || '未命名' });
    const child = (root.children || []).find((x) => x.key === goalExplorerPath[1]);
    if (!child) {
      return {
        level: 1,
        breadcrumb,
        root,
        child: null,
        looks: [],
        folders: (root.children || []).map((item) => ({
          kind: 'child',
          key: item.key,
          icon: item.icon || '📂',
          title: item.title || '未命名',
          subtitle: item.subtitle || '',
          count: Number(item.lookCount || 0),
        })),
      };
    }

    breadcrumb.push({ level: 2, key: child.key, label: child.title || '未命名' });
    return {
      level: 2,
      breadcrumb,
      root,
      child,
      folders: [],
      looks: Array.isArray(child.looks) ? child.looks : [],
    };
  }, [characterHierarchyRoots, goalExplorerPath, tab]);

  function openGoalFolder(folder) {
    if (!folder) return;
    if (folder.kind === 'root') {
      setGoalExplorerPath([folder.key]);
      return;
    }
    const rootKey = goalExplorerPath[0];
    if (!rootKey) return;
    setGoalExplorerPath([rootKey, folder.key]);
  }

  function goGoalExplorerBack() {
    setGoalExplorerPath((prev) => {
      if (!Array.isArray(prev) || !prev.length) return [];
      return prev.slice(0, -1);
    });
  }

  function jumpGoalExplorer(level) {
    if (level <= 0) {
      setGoalExplorerPath([]);
      return;
    }
    if (level === 1) {
      setGoalExplorerPath((prev) => (prev[0] ? [prev[0]] : []));
      return;
    }
    setGoalExplorerPath((prev) => prev.slice(0, 2));
  }

  return (
    <div>
      <div className="section-header">
        <h2>🎨 生图工作台</h2>
        <div className="section-divider" />
        {assets && <span className="status-badge status-done">✓ {chars.length}个角色 · {scenes.length}个场景</span>}
      </div>

      {/* Step 1: 提取素材 */}
      <AssetExtractPanel
        project={project}
        apiKey={apiKey}
        assets={assets}
        loading={loading}
        extractProgress={extractProgress}
        extractMode={extractMode}
        setExtractMode={setExtractMode}
        extractChapterFrom={extractChapterFrom}
        setExtractChapterFrom={setExtractChapterFrom}
        extractChapterTo={extractChapterTo}
        setExtractChapterTo={setExtractChapterTo}
        onExtract={extract}
      />

      {assets && onOpenTargetStudio && (
        <AssetGoalBoard
          project={project}
          assets={assets}
          outputAspect={outputAspect}
          outputAspectOptions={outputAspectOptions}
          imageQuality={imageQuality}
          savingAspect={savingAspect}
          savingImageQuality={savingImageQuality}
          filterText={filterText}
          setFilterText={setFilterText}
          tab={tab}
          setTab={setTab}
          goalParentMode={goalParentMode}
          setGoalParentMode={setGoalParentMode}
          goalExplorerContext={goalExplorerContext}
          goalExplorerPath={goalExplorerPath}
          characterHierarchyRoots={characterHierarchyRoots}
          goalCategoryCounts={goalCategoryCounts}
          sceneGoalCards={sceneGoalCards}
          onSaveOutputAspect={saveOutputAspect}
          onSaveImageQuality={saveImageQuality}
          onOpenApiSettings={onOpenApiSettings}
          onOpenTargetStudio={onOpenTargetStudio}
          openGoalFolder={openGoalFolder}
          goGoalExplorerBack={goGoalExplorerBack}
          jumpGoalExplorer={jumpGoalExplorer}
          setGoalExplorerPath={setGoalExplorerPath}
        />
      )}

      {assets && !onOpenTargetStudio && (
        <AssetsWorkbenchPanel
          project={project}
          apiKey={apiKey}
          imgApiKey={imgApiKey}
          assets={assets}
          assetLibrary={assetLibrary}
          outputAspect={outputAspect}
          outputAspectOptions={outputAspectOptions}
          imageQuality={imageQuality}
          savingAspect={savingAspect}
          savingImageQuality={savingImageQuality}
          filterText={filterText}
          setFilterText={setFilterText}
          tab={tab}
          setTab={setTab}
          wbEntityId={wbEntityId}
          setWbEntityId={setWbEntityId}
          wbAssetType={wbAssetType}
          setWbAssetType={setWbAssetType}
          wbWorkflowType={wbWorkflowType}
          setWbWorkflowType={setWbWorkflowType}
          wbOutfit={wbOutfit}
          setWbOutfit={setWbOutfit}
          wbPrompt={wbPrompt}
          setWbPrompt={setWbPrompt}
          wbEnPrompt={wbEnPrompt}
          setWbEnPrompt={setWbEnPrompt}
          wbTranslating={wbTranslating}
          onTranslatePrompt={translateWorkbenchPrompt}
          onGenerateEntityPrompt={generateEntityPrompt}
          wbBatchSize={wbBatchSize}
          setWbBatchSize={setWbBatchSize}
          wbGenLoading={wbGenLoading}
          wbContinueLoading={wbContinueLoading}
          wbRefImages={wbRefImages}
          setWbRefImages={setWbRefImages}
          wbRefUploading={wbRefUploading}
          wbSeed={wbSeed}
          setWbSeed={setWbSeed}
          wbCfgScale={wbCfgScale}
          setWbCfgScale={setWbCfgScale}
          wbStrength={wbStrength}
          setWbStrength={setWbStrength}
          wbNegativePrompt={wbNegativePrompt}
          setWbNegativePrompt={setWbNegativePrompt}
          wbConstraintPrompt={wbConstraintPrompt}
          setWbConstraintPrompt={setWbConstraintPrompt}
          wbAdvancedOpen={wbAdvancedOpen}
          setWbAdvancedOpen={setWbAdvancedOpen}
          wbHistoryOpen={wbHistoryOpen}
          setWbHistoryOpen={setWbHistoryOpen}
          wbAiAsk={wbAiAsk}
          setWbAiAsk={setWbAiAsk}
          wbAiLoading={wbAiLoading}
          wbAiSuggestedPrompt={wbAiSuggestedPrompt}
          setWbAiSuggestedPrompt={setWbAiSuggestedPrompt}
          wbRegenModalOpen={wbRegenModalOpen}
          setWbRegenModalOpen={setWbRegenModalOpen}
          wbRegenTarget={wbRegenTarget}
          setWbRegenTarget={setWbRegenTarget}
          wbRegenNewPrompt={wbRegenNewPrompt}
          setWbRegenNewPrompt={setWbRegenNewPrompt}
          onSaveOutputAspect={saveOutputAspect}
          onSaveImageQuality={saveImageQuality}
          onOpenApiSettings={onOpenApiSettings}
          onGenerateSession={generateWorkbenchSession}
          onContinueResult={continueWorkbenchResult}
          onUpdateResultStatus={updateWorkbenchResultStatus}
          onUploadRefImage={uploadReferenceImage}
          onAskPromptAssistant={askImagePromptAssistant}
          onExecuteRegenWithPrompt={executeRegenerateWithPrompt}
          onTriggerRegenWithPrompt={triggerRegenerateWithPrompt}
          getWorkbenchEntities={getWorkbenchEntities}
          getWorkbenchTypeOptions={getWorkbenchTypeOptions}
          images={images}
          imageLocks={imageLocks}
          lockPickers={lockPickers}
          setLockPickers={setLockPickers}
          regenLoading={regenLoading}
          genLoading={genLoading}
          sheetPromptExpanded={sheetPromptExpanded}
          setSheetPromptExpanded={setSheetPromptExpanded}
          onRegenPrompt={regenPrompt}
          onGenerateSceneImg={generateSceneImg}
          onGenerateCharThreeView={generateCharacterThreeView}
          onPickAndUpload={pickAndUpload}
          onLockReferenceImage={lockReferenceImage}
          onCopyText={copyText}
        />
      )}

    </div>
  );
}
