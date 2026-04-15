function AssetsPage({ project, apiKey, imgApiKey, toast, onUpdated, onOpenApiSettings, onOpenTargetStudio }) {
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
      });
    } catch (_) {}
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
      setAssets(data);
      await loadAssetLibrary();
      if (extractMode === 'chapter-range') {
        toast(`素材提取完成（第${from}-${to}章）`, 'success');
      } else {
        toast('素材提取完成（全量）', 'success');
      }
    } catch(e) {
      toast('提取失败：' + e.message, 'error');
    }
    setLoading(false);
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
      <div className="card">
        <div className="card-header"><span className="step-num">1</span>从剧本提取角色与场景</div>
        <div className="card-body">
          <p style={{fontSize:'13px', color:'var(--muted)', marginBottom:'12px'}}>
            系统将自动分析剧本，提取所有角色的外貌描述、场景设定，并生成文生图提示词。
          </p>
          <div style={{display:'flex', gap:'8px', alignItems:'center', flexWrap:'wrap', marginBottom:'10px'}}>
            <select value={extractMode} onChange={e => setExtractMode(e.target.value)} style={{minWidth:'160px'}}>
              <option value="all">全量提取（全章节）</option>
              <option value="chapter-range">按章节范围提取</option>
            </select>
            {extractMode === 'chapter-range' && (
              <>
                <span style={{fontSize:'12px', color:'var(--muted)'}}>章节</span>
                <input
                  type="number"
                  min="1"
                  max={Math.max(1, Array.isArray(project?.story?.chapters) ? project.story.chapters.length : 1)}
                  value={extractChapterFrom}
                  onChange={e => setExtractChapterFrom(e.target.value)}
                  style={{width:'80px'}}
                />
                <span style={{fontSize:'12px', color:'var(--muted)'}}>到</span>
                <input
                  type="number"
                  min={extractChapterFrom || 1}
                  max={Math.max(1, Array.isArray(project?.story?.chapters) ? project.story.chapters.length : 1)}
                  value={extractChapterTo}
                  onChange={e => setExtractChapterTo(e.target.value)}
                  style={{width:'80px'}}
                />
              </>
            )}
          </div>
          <div style={{fontSize:'11px', color:'var(--muted)', marginBottom:'8px'}}>
            {extractMode === 'all'
              ? '全量提取会重新分析全章节，并刷新目标清单。'
              : '按章节提取会增量合并到现有素材库；已存在角色/场景不会重复入库。'}
          </div>
          {assets?.last_extract_mode && (
            <div style={{fontSize:'11px', color:'var(--muted)', marginBottom:'8px'}}>
              上次提取：{assets.last_extract_mode === 'chapter-range'
                ? `按章节（第${assets?.last_extract_range?.from || '-'}-${assets?.last_extract_range?.to || '-'}章）`
                : '全量章节'}
              {Array.isArray(assets?.extracted_chapter_indices) && assets.extracted_chapter_indices.length > 0
                ? ` · 已覆盖章节：${assets.extracted_chapter_indices.join('、')}`
                : ''}
              {(assets?.last_extract_added && typeof assets.last_extract_added === 'object')
                ? ` · 本次新增：角色${Number(assets.last_extract_added.characters || 0)}，场景${Number(assets.last_extract_added.scenes || 0)}`
                : ''}
            </div>
          )}
          {loading && <div className="loading-bar" />}
          <div style={{display:'flex', gap:'8px'}}>
            <button className="btn btn-primary" onClick={extract} disabled={loading || !project?.story}>
              {loading ? '⏳ 分析中...' : '🔍 提取素材'}
            </button>
            {assets && <button className="btn btn-ghost" onClick={extract} disabled={loading}>🔄 重新提取</button>}
          </div>
        </div>
      </div>

      {assets && onOpenTargetStudio && (
        <div className="card">
          <div className="card-header"><span className="step-num">2</span>生图目标看板（按剧情顺序）</div>
          <div className="card-body">
            <div className="model-config-hint" style={{marginBottom:'10px'}}>
              <div className="left">
                <span>📐</span>
                <span>统一画幅：{aspectMeta.label}（{aspectMeta.resolution}） · 图片质量：{imageQuality.toUpperCase()}</span>
              </div>
              <div style={{display:'flex', gap:'8px', flexWrap:'wrap'}}>
                <select
                  value={outputAspect}
                  disabled={savingAspect}
                  onChange={e => saveOutputAspect(e.target.value)}
                  style={{ minWidth:'140px', background:'var(--paper2)', border:'1px solid var(--border)', color:'var(--ink)', borderRadius:'6px', padding:'6px 10px', fontSize:'12px' }}
                >
                  {OUTPUT_ASPECT_OPTIONS.map(opt => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
                <select
                  value={imageQuality}
                  disabled={savingImageQuality}
                  onChange={e => saveImageQuality(e.target.value)}
                  style={{ minWidth:'160px', background:'var(--paper2)', border:'1px solid var(--border)', color:'var(--ink)', borderRadius:'6px', padding:'6px 10px', fontSize:'12px' }}
                >
                  <option value="2k">图片质量：2K</option>
                  <option value="4k">图片质量：4K（失败自动降级2K）</option>
                </select>
                <button className="btn btn-ghost btn-sm" onClick={onOpenApiSettings}>
                  打开 API 配置中心
                </button>
              </div>
            </div>

            <div className="filter-bar">
              <input
                placeholder="搜索目标（角色/场景）..."
                value={filterText}
                onChange={e => setFilterText(e.target.value)}
              />
            </div>
            <div className="tabs" style={{marginBottom:'12px'}}>
              <button className={`tab ${tab==='all'?'active':''}`} onClick={() => setTab('all')}>
                📋 全部 ({goalCategoryCounts.all})
              </button>
              <button className={`tab ${tab==='characters'?'active':''}`} onClick={() => setTab('characters')}>
                👤 角色 ({goalCategoryCounts.characters})
              </button>
              <button className={`tab ${tab==='scenes'?'active':''}`} onClick={() => setTab('scenes')}>
                🏞️ 场景 ({goalCategoryCounts.scenes})
              </button>
            </div>
            <div className="goal-folder-explain">
              三层固定：人物 / 章节（含分镜） / 形象；切换后可用“章节分镜 / 人物 / 形象”视图。
            </div>
            {tab !== 'scenes' && (
              <div className="goal-parent-switch">
                <button
                  className={`asset-filter-pill ${goalParentMode === 'character' ? 'active' : ''}`}
                  onClick={() => setGoalParentMode('character')}
                >
                  👤 人物为父
                </button>
                <button
                  className={`asset-filter-pill ${goalParentMode === 'frame' ? 'active' : ''}`}
                  onClick={() => setGoalParentMode('frame')}
                >
                  🎬 章节/分镜为父
                </button>
              </div>
            )}

            {tab !== 'scenes' && (
              <div className="goal-explorer-shell">
                <div className="goal-explorer-toolbar">
                  <div className="goal-explorer-breadcrumb">
                    {goalExplorerContext.breadcrumb.map((item) => (
                      <button
                        key={item.key}
                        className="goal-explorer-crumb"
                        onClick={() => jumpGoalExplorer(item.level)}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                  <div className="goal-explorer-actions">
                    <button className="btn btn-ghost btn-sm" onClick={goGoalExplorerBack} disabled={!goalExplorerPath.length}>
                      上一级
                    </button>
                    <button className="btn btn-ghost btn-sm" onClick={() => setGoalExplorerPath([])} disabled={!goalExplorerPath.length}>
                      回到根目录
                    </button>
                  </div>
                </div>

                {goalExplorerContext.level < 2 && (
                  <div className="goal-explorer-folder-grid goal-os-folder-grid">
                    {goalExplorerContext.folders.map((folder) => (
                      <div
                        key={folder.key}
                        className="goal-explorer-folder-card goal-os-folder-card"
                        onDoubleClick={() => openGoalFolder(folder)}
                        onClick={() => openGoalFolder(folder)}
                      >
                        <div className="os-folder-visual" />
                        <div className="os-folder-title">{folder.title}</div>
                        <div className="os-folder-meta">{folder.count}个形象</div>
                        {!!folder.subtitle && <div className="os-folder-subtitle">{folder.subtitle}</div>}
                      </div>
                    ))}
                    {!goalExplorerContext.folders.length && (
                      <div style={{padding:'20px', border:'1px dashed var(--border)', borderRadius:'10px', textAlign:'center', color:'var(--muted)', fontSize:'12px'}}>
                        当前目录没有可显示内容。
                      </div>
                    )}
                  </div>
                )}

                {goalExplorerContext.level === 2 && (
                  <div className="goal-folder-look-grid">
                    {goalExplorerContext.looks.map((goal) => (
                      <div
                        className="goal-folder-look-card"
                        key={goal.folderKey || goal.id}
                        onDoubleClick={() => onOpenTargetStudio && onOpenTargetStudio(goal)}
                      >
                        <div className="goal-folder-look-body">
                          <div className="goal-folder-look-meta">
                            <div><span className="goal-folder-look-label">形象：</span><span>{goal.requiredLook || '基础形象'}</span></div>
                            <div><span className="goal-folder-look-label">可用分镜：</span><span>{goal.frameSeqs.length ? goal.frameSeqs.map((x) => `#${x}`).join('、') : '未绑定分镜'}</span></div>
                            <div><span className="goal-folder-look-label">章节：</span><span>{goal.chapters.length ? goal.chapters.join('、') : '未关联'}</span></div>
                            <div><span className="goal-folder-look-label">状态：</span><span>入库 {goal.approved} · 待定 {goal.draft}</span></div>
                          </div>
                          <div className="goal-folder-look-actions">
                            {goal.frameSeqs.length > 1 && <span className="goal-folder-reuse-tag">可复用</span>}
                            <button className="btn btn-primary btn-sm" onClick={() => onOpenTargetStudio && onOpenTargetStudio(goal)}>
                              进入创作页
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                    {!goalExplorerContext.looks.length && (
                      <div style={{padding:'20px', border:'1px dashed var(--border)', borderRadius:'10px', textAlign:'center', color:'var(--muted)', fontSize:'12px'}}>
                        当前目录没有形象任务。
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
            {tab !== 'characters' && !!sceneGoalCards.length && (
              <div className="goal-scene-board">
                <div className="goal-scene-title">场景目标</div>
                <div className="goal-folder-look-grid">
                  {sceneGoalCards.map((goal) => (
                    <div className="goal-folder-look-card" key={goal.id}>
                      <div className="goal-folder-look-body">
                        <div className="goal-folder-look-meta">
                          <div><span className="goal-folder-look-label">场景：</span><span>{goal.name}</span></div>
                          <div><span className="goal-folder-look-label">分镜：</span><span>{goal.frameSeqs.length ? goal.frameSeqs.map((x) => `#${x}`).join('、') : '未关联'}</span></div>
                          <div><span className="goal-folder-look-label">描述：</span><span>{goal.requiredLook || '基础场景'}</span></div>
                        </div>
                        <div className="goal-folder-look-actions">
                          <button className="btn btn-primary btn-sm" onClick={() => onOpenTargetStudio && onOpenTargetStudio(goal)}>
                            进入创作页
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {tab !== 'scenes' && !characterHierarchyRoots.length && (
              <div style={{padding:'20px', border:'1px dashed var(--border)', borderRadius:'10px', textAlign:'center', color:'var(--muted)', fontSize:'12px'}}>
                当前筛选下没有角色目标，请先提取素材或清空搜索条件。
              </div>
            )}
            {tab === 'scenes' && !sceneGoalCards.length && (
              <div style={{padding:'20px', border:'1px dashed var(--border)', borderRadius:'10px', textAlign:'center', color:'var(--muted)', fontSize:'12px'}}>
                当前筛选下没有场景目标，请先提取素材或清空搜索条件。
              </div>
            )}
          </div>
        </div>
      )}

      {assets && !onOpenTargetStudio && (
        <div className="card">
          <div className="card-header"><span className="step-num">2</span>提示词 & 图片管理</div>
          <div className="card-body">

            <div className="model-config-hint">
              <div className="left">
                <span>{imgApiKey ? '✅' : '⚠️'}</span>
                <span>{imgApiKey ? '图片模型已配置，可直接生图' : '图片模型未配置，生图按钮将不可用'}</span>
              </div>
              <button className="btn btn-ghost btn-sm" onClick={onOpenApiSettings}>
                打开 API 配置中心
              </button>
            </div>
            <div className="model-config-hint" style={{marginTop:'8px', marginBottom:'12px'}}>
              <div className="left">
                <span>📐</span>
                <span>项目统一画幅：{aspectMeta.label}（{aspectMeta.resolution}） · 图片质量：{imageQuality.toUpperCase()}</span>
              </div>
              <div style={{display:'flex', gap:'8px', flexWrap:'wrap'}}>
                <select
                  value={outputAspect}
                  disabled={savingAspect}
                  onChange={e => saveOutputAspect(e.target.value)}
                  style={{
                    minWidth:'140px',
                    background:'var(--paper2)',
                    border:'1px solid var(--border)',
                    color:'var(--ink)',
                    borderRadius:'6px',
                    padding:'6px 10px',
                    fontSize:'12px'
                  }}
                >
                  {OUTPUT_ASPECT_OPTIONS.map(opt => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
                <select
                  value={imageQuality}
                  disabled={savingImageQuality}
                  onChange={e => saveImageQuality(e.target.value)}
                  style={{
                    minWidth:'160px',
                    background:'var(--paper2)',
                    border:'1px solid var(--border)',
                    color:'var(--ink)',
                    borderRadius:'6px',
                    padding:'6px 10px',
                    fontSize:'12px'
                  }}
                >
                  <option value="2k">图片质量：2K</option>
                  <option value="4k">图片质量：4K（失败自动降级2K）</option>
                </select>
              </div>
            </div>
            <div style={{fontSize:'12px', color:'var(--muted)', marginBottom:'10px'}}>
              生图阶段确定画幅后，角色图、场景图、后续视频提示词都会沿用同一比例，避免后裁切和补边。
            </div>

            <div className="workbench-container">
              {/* 配置面板 */}
              <div className="workbench-config-panel">
                <h4>⚙️ 配置</h4>
                <div style={{display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(160px,1fr))', gap:'8px', marginBottom:'12px'}}>
                  <div>
                    <div className="vp-label">实体</div>
                    <select value={wbEntityId} onChange={e => setWbEntityId(e.target.value)} style={{width:'100%'}}>
                      {wbEntities.map(e => <option key={e.id} value={e.id}>{e.label}</option>)}
                    </select>
                  </div>
                  <div>
                    <div className="vp-label">工作流</div>
                    <select value={wbWorkflowType} onChange={e => setWbWorkflowType(e.target.value)} style={{width:'100%'}}>
                      <option value="text_driven">文字驱动</option>
                      <option value="img2img">图生图</option>
                    </select>
                  </div>
                  <div>
                    <div className="vp-label">素材类型</div>
                    <select value={wbAssetType} onChange={e => setWbAssetType(e.target.value)} style={{width:'100%'}}>
                      {getWorkbenchTypeOptions(wbEntityId).map(opt => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <div className="vp-label">批量张数</div>
                    <input type="number" min="1" max="12" value={wbBatchSize} onChange={e => setWbBatchSize(e.target.value)} style={{width:'100%'}} />
                  </div>
                </div>
                <div style={{fontSize:'12px', color:'var(--muted)'}}>
                  当前实体：{wbCurrentEntity?.name || wbEntityId || '未选择'} · 最近会话 {(wbSessions || []).length} 条
                </div>
              </div>

              {/* 参数面板 */}
              <div className="workbench-params-panel">
                <h4>🎛️ 参数</h4>

                {/* 单参考图管理 */}
                <div style={{marginBottom:'12px'}}>
                  <div style={{fontSize:'12px', fontWeight:600, marginBottom:'6px', color:'var(--ink)'}}>参考图（单图）</div>
                  <div style={{border:'1px dashed var(--border)', borderRadius:'8px', padding:'8px', background:'var(--paper2)'}}>
                    {!!wbRefImages[0]?.url && (
                      <img
                        src={wbRefImages[0].url.startsWith('http') || wbRefImages[0].url.startsWith('data:') ? wbRefImages[0].url : `${API}${wbRefImages[0].url}`}
                        alt="workbench-reference"
                        style={{width:'100%', aspectRatio:'16 / 9', objectFit:'cover', borderRadius:'6px', marginBottom:'8px'}}
                      />
                    )}
                    <div style={{display:'flex', gap:'6px', flexWrap:'wrap'}}>
                      <button
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          const input = document.createElement('input');
                          input.type = 'file';
                          input.accept = 'image/*';
                          input.onchange = async e => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            const result = await uploadReferenceImage(file);
                            if (result) {
                              setWbRefImages([result]);
                              toast('参考图已设置为单图模式', 'success');
                            }
                          };
                          input.click();
                        }}
                        disabled={wbRefUploading}
                      >
                        {wbRefUploading ? '上传中...' : (wbRefImages[0] ? '更换参考图' : '上传参考图')}
                      </button>
                      <button
                        className="btn btn-ghost btn-sm"
                        onClick={() => setWbRefImages([])}
                        disabled={!wbRefImages[0]}
                      >
                        清除参考图
                      </button>
                    </div>
                    <div style={{fontSize:'11px', color:'var(--muted)', marginTop:'6px'}}>
                      当前阶段仅支持单图参考，避免多图模式引入不稳定流程。
                    </div>
                  </div>
                </div>

                {/* 高级参数区 */}
                <div style={{marginBottom:'12px'}}>
                  <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'6px'}}>
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={() => setWbAdvancedOpen(v => !v)}
                    >
                      {wbAdvancedOpen ? '▾ 收起高级参数' : '▸ 展开高级参数'}
                    </button>
                    <button
                      className="btn btn-ghost btn-xs"
                      onClick={() => {
                        setWbSeed('');
                        setWbCfgScale(7.5);
                        setWbStrength(0.75);
                        setWbNegativePrompt('');
                      }}
                      style={{padding:'2px 8px', fontSize:'10px'}}
                    >
                      重置
                    </button>
                  </div>
                  {wbAdvancedOpen && (
                    <div className="advanced-params-grid">
                      <div className="advanced-param-item">
                        <div className="advanced-param-label">
                          <span>种子</span>
                          <div className="advanced-param-tip">留空为随机</div>
                        </div>
                        <input
                          type="text"
                          value={wbSeed}
                          onChange={e => setWbSeed(e.target.value)}
                          placeholder="随机种子"
                          style={{width:'100%', fontSize:'12px'}}
                        />
                        <div style={{display:'flex', gap:'4px', marginTop:'4px'}}>
                          <button
                            className="btn btn-ghost btn-xs"
                            onClick={() => setWbSeed('')}
                            style={{flex:1, padding:'2px 4px', fontSize:'9px'}}
                          >
                            随机
                          </button>
                          <button
                            className="btn btn-ghost btn-xs"
                            onClick={() => setWbSeed(String(Math.floor(Math.random() * 1000000000)))}
                            style={{flex:1, padding:'2px 4px', fontSize:'9px'}}
                          >
                            生成
                          </button>
                        </div>
                      </div>
                      <div className="advanced-param-item">
                        <div className="advanced-param-label">
                          <span>CFG Scale</span>
                          <div className="advanced-param-tip">提示词权重 {wbCfgScale}</div>
                        </div>
                        <input
                          type="range"
                          min="1"
                          max="20"
                          step="0.5"
                          value={wbCfgScale}
                          onChange={e => setWbCfgScale(parseFloat(e.target.value))}
                          style={{width:'100%'}}
                        />
                        <div style={{display:'flex', justifyContent:'space-between', fontSize:'10px', marginTop:'2px'}}>
                          <span>1.0</span>
                          <span>默认 7.5</span>
                          <span>20.0</span>
                        </div>
                      </div>
                      <div className="advanced-param-item">
                        <div className="advanced-param-label">
                          <span>强度</span>
                          <div className="advanced-param-tip">参考图强度 {wbStrength}</div>
                        </div>
                        <input
                          type="range"
                          min="0"
                          max="1"
                          step="0.05"
                          value={wbStrength}
                          onChange={e => setWbStrength(parseFloat(e.target.value))}
                          style={{width:'100%'}}
                        />
                        <div style={{display:'flex', justifyContent:'space-between', fontSize:'10px', marginTop:'2px'}}>
                          <span>0.0</span>
                          <span>默认 0.75</span>
                          <span>1.0</span>
                        </div>
                        <div style={{fontSize:'9px', color:'var(--muted)', textAlign:'center', marginTop:'2px'}}>
                          {wbStrength <= 0.3 ? '强变化' : wbStrength <= 0.7 ? '平衡' : '保真'}
                        </div>
                      </div>
                      <div className="advanced-param-item">
                        <div className="advanced-param-label">
                          <span>负面提示词</span>
                          <div className="advanced-param-tip">避免出现的内容</div>
                        </div>
                        <textarea
                          value={wbNegativePrompt}
                          onChange={e => setWbNegativePrompt(e.target.value)}
                          rows={3}
                          placeholder="例如：丑陋、畸形、模糊..."
                          style={{width:'100%', fontSize:'11px', resize:'vertical'}}
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* 工作流配置 */}
                <div className="workflow-specific-config">
                  <div className="vp-label">额外约束提示词（可选）</div>
                  <textarea
                    value={wbConstraintPrompt}
                    onChange={e => setWbConstraintPrompt(e.target.value)}
                    placeholder="例如：保持发型一致、不要道具、保留服装主色..."
                    rows={3}
                    style={{width:'100%', fontSize:'11px', resize:'vertical'}}
                  />
                  <div style={{fontSize:'11px', color:'var(--muted)', marginTop:'6px'}}>
                    `img2img` 模式会自动读取上面的单参考图；`text_driven` 模式不强制参考图。
                  </div>
                </div>
              </div>

              {/* 操作面板 */}
              <div className="workbench-actions-panel">
                <h4>🎯 操作</h4>

                {/* 主提示词编辑器 */}
                <div style={{marginBottom:'12px'}}>
                  <div className="vp-label">生图提示词</div>
                  <textarea
                    value={wbPrompt}
                    onChange={e => setWbPrompt(e.target.value)}
                    placeholder="在这里写本轮抽卡提示词（中文）..."
                    rows={3}
                    style={{width:'100%', resize:'vertical', fontSize:'13px', lineHeight:'1.4'}}
                  />
                </div>

                <div style={{marginBottom:'12px'}}>
                  <div className="vp-label">AI 对话生成提示词</div>
                  <textarea
                    value={wbAiAsk}
                    onChange={e => setWbAiAsk(e.target.value)}
                    placeholder="告诉 AI 你想改成什么效果，例如：角色站在雨夜路灯下，神情坚定，镜头轻微推近"
                    rows={3}
                    style={{width:'100%', resize:'vertical', fontSize:'12px', lineHeight:'1.6'}}
                  />
                  <div style={{display:'flex', gap:'8px', marginTop:'6px', flexWrap:'wrap'}}>
                    <button className="btn btn-ghost btn-sm" onClick={askImagePromptAssistant} disabled={wbAiLoading || !wbEntityId}>
                      {wbAiLoading ? '⏳ 生成中...' : '🤖 让 AI 生成提示词'}
                    </button>
                    {wbAiSuggestedPrompt && (
                      <button
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          setWbPrompt(wbAiSuggestedPrompt);
                          toast('已自动填充到生图提示词', 'success');
                        }}
                      >
                        ⤵️ 采用并自动填充
                      </button>
                    )}
                  </div>
                  {wbAiSuggestedPrompt && (
                    <textarea
                      value={wbAiSuggestedPrompt}
                      readOnly
                      rows={4}
                      style={{width:'100%', resize:'vertical', fontSize:'12px', lineHeight:'1.6', marginTop:'6px', background:'var(--paper2)'}}
                    />
                  )}
                </div>

                {/* 操作按钮组 */}
                <div style={{display:'flex', gap:'8px', marginBottom:'16px', flexWrap:'wrap'}}>
                  <button className="btn btn-primary" disabled={wbGenLoading || !imgApiKey} onClick={generateWorkbenchSession}>
                    {wbGenLoading ? '⏳ 生成中...' : '🎯 生成候选图'}
                  </button>
                  <button className="btn btn-ghost" onClick={() => toast('请在下方会话历史中选择一个结果，点击"调整"按钮', 'info')}>
                    ✏️ 调整提示词再生成
                  </button>
                  <button className="btn btn-ghost" onClick={() => {
                    setWbSeed('');
                    setWbCfgScale(7.5);
                    setWbStrength(0.75);
                    setWbNegativePrompt('');
                    setWbConstraintPrompt('');
                    toast('高级参数已重置', 'success');
                  }}>
                    🧹 清空高级参数
                  </button>
                </div>

                {/* 会话历史区 */}
                <div>
                  <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'8px'}}>
                    <button className="btn btn-ghost btn-sm" onClick={() => setWbHistoryOpen(v => !v)}>
                      {wbHistoryOpen ? '▾ 收起会话历史' : '▸ 展开会话历史'}
                    </button>
                    <div style={{fontSize:'11px', color:'var(--muted)'}}>最近 {(wbSessions || []).length} 条</div>
                  </div>

                  {!!wbSessions.length && wbHistoryOpen && (
                    <div style={{maxHeight:'300px', overflow:'auto', paddingRight:'4px'}}>
                      {wbSessions.slice(0, 4).map(sess => (
                        <div key={sess.session_id} style={{border:'1px solid var(--border)', borderRadius:'8px', padding:'8px', marginBottom:'8px', background:'white'}}>
                          <div style={{display:'flex', gap:'8px', flexWrap:'wrap', marginBottom:'6px', fontSize:'11px', color:'var(--muted)'}}>
                            <span style={{fontFamily:'JetBrains Mono, monospace'}}>{sess.session_id.slice(0, 8)}...</span>
                            <span>{sess.workflow_type || 'text_driven'}</span>
                            {sess.asset_type && <span>类型 {sess.asset_type}</span>}
                            {sess.outfit_label && <span>装扮 {sess.outfit_label}</span>}
                          </div>
                          <div style={{display:'grid', gridTemplateColumns:'repeat(auto-fill,minmax(150px,1fr))', gap:'8px'}}>
                            {(sess.results || []).map(r => {
                              const rUrl = r?.url ? (String(r.url).startsWith('http') ? r.url : `${API}${r.url}`) : '';
                              const rk = `${sess.session_id}:${r.id}`;
                              return (
                                <div key={r.id} style={{border:'1px solid var(--border)', borderRadius:'6px', overflow:'hidden', background:'var(--paper2)'}}>
                                  {rUrl ? (
                                    <img src={rUrl} alt={r.asset_id || r.id} style={{width:'100%', aspectRatio:'16 / 9', objectFit:'cover'}} />
                                  ) : (
                                    <div style={{height:'90px', display:'grid', placeItems:'center', color:'var(--muted)'}}>失败</div>
                                  )}
                                  <div style={{padding:'6px'}}>
                                    <div style={{fontSize:'10px', fontFamily:'JetBrains Mono, monospace'}}>{r.asset_id || r.id}</div>
                                    <div style={{fontSize:'10px', color:'var(--muted)', marginBottom:'4px'}}>状态：{r.status || 'draft'}</div>
                                    <div style={{display:'flex', gap:'4px', flexWrap:'wrap'}}>
                                      <button className="btn btn-ghost btn-sm" disabled={!rUrl} onClick={() => updateWorkbenchResultStatus(wbEntityId, sess.session_id, r.id, 'approved')}>批准</button>
                                      <button className="btn btn-ghost btn-sm" disabled={!rUrl} onClick={() => updateWorkbenchResultStatus(wbEntityId, sess.session_id, r.id, 'rejected')}>淘汰</button>
                                      <button className="btn btn-ghost btn-sm" disabled={!rUrl || wbContinueLoading[rk]} onClick={() => continueWorkbenchResult(wbEntityId, sess.session_id, r.id)}>
                                        {wbContinueLoading[rk] ? '继续中...' : '基于此继续'}
                                      </button>
                                      <button className="btn btn-ghost btn-sm" disabled={!rUrl} onClick={() => triggerRegenerateWithPrompt(sess.session_id, r.id, r.prompt || sess.recipe?.prompt || '')}>
                                        调整
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  {!wbSessions.length && (
                    <div style={{padding:'12px', border:'1px dashed var(--border)', borderRadius:'8px', fontSize:'12px', color:'var(--muted)', textAlign:'center'}}>
                      该实体暂无会话记录。填写提示词后点击"生成候选图"开始迭代。
                    </div>
                  )}
                  {!!wbSessions.length && !wbHistoryOpen && (
                    <div style={{padding:'8px 10px', border:'1px dashed var(--border)', borderRadius:'8px', fontSize:'12px', color:'var(--muted)', textAlign:'center'}}>
                      已折叠会话历史，可随时展开查看和继续迭代。
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* 调整提示词再生成模态框 */}
            {wbRegenModalOpen && wbRegenTarget && (
              <div style={{
                position:'fixed',
                top:0, left:0, right:0, bottom:0,
                background:'rgba(0,0,0,0.5)',
                display:'grid',
                placeItems:'center',
                zIndex:1000
              }}>
                <div style={{
                  background:'white',
                  borderRadius:'12px',
                  padding:'20px',
                  width:'90%',
                  maxWidth:'500px',
                  boxShadow:'0 10px 30px rgba(0,0,0,0.2)'
                }}>
                  <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'12px'}}>
                    <h3 style={{margin:0}}>✏️ 调整提示词再生成</h3>
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        setWbRegenModalOpen(false);
                        setWbRegenTarget(null);
                        setWbRegenNewPrompt('');
                      }}
                    >
                      ×
                    </button>
                  </div>
                  <div style={{marginBottom:'12px'}}>
                    <div style={{fontSize:'12px', color:'var(--muted)', marginBottom:'4px'}}>会话ID</div>
                    <div style={{fontFamily:'monospace', fontSize:'11px', background:'var(--paper)', padding:'8px', borderRadius:'6px'}}>
                      {wbRegenTarget.sessionId?.slice(0, 16)}...
                    </div>
                  </div>
                  <div style={{marginBottom:'16px'}}>
                    <div style={{fontSize:'12px', color:'var(--muted)', marginBottom:'4px'}}>当前提示词</div>
                    <div style={{fontSize:'13px', padding:'8px', background:'var(--paper2)', borderRadius:'6px', marginBottom:'8px'}}>
                      {wbRegenTarget.currentPrompt || '(无)'}
                    </div>
                    <div style={{fontSize:'12px', color:'var(--muted)', marginBottom:'4px'}}>新提示词</div>
                    <textarea
                      value={wbRegenNewPrompt}
                      onChange={e => setWbRegenNewPrompt(e.target.value)}
                      placeholder="输入新的提示词..."
                      rows={4}
                      style={{width:'100%', fontSize:'13px', padding:'10px', borderRadius:'8px', border:'1px solid var(--border)', resize:'vertical'}}
                      autoFocus
                    />
                  </div>
                  <div style={{display:'flex', gap:'8px', justifyContent:'flex-end'}}>
                    <button
                      className="btn btn-ghost"
                      onClick={() => {
                        setWbRegenModalOpen(false);
                        setWbRegenTarget(null);
                        setWbRegenNewPrompt('');
                      }}
                    >
                      取消
                    </button>
                    <button
                      className="btn btn-primary"
                      onClick={executeRegenerateWithPrompt}
                      disabled={!wbRegenNewPrompt.trim()}
                    >
                      确认调整并生成
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* 搜索和 Tab */}
            <div className="filter-bar">
              <input
                placeholder="搜索角色/场景..."
                value={filterText}
                onChange={e => setFilterText(e.target.value)}
              />
            </div>
            <div className="tabs">
              <button className={`tab ${tab==='all'?'active':''}`} onClick={() => setTab('all')}>
                📋 全部
              </button>
              <button className={`tab ${tab==='characters'?'active':''}`} onClick={() => setTab('characters')}>
                👤 角色 ({chars.length})
              </button>
              <button className={`tab ${tab==='scenes'?'active':''}`} onClick={() => setTab('scenes')}>
                🏞️ 场景 ({scenes.length})
              </button>
            </div>

            {/* 角色列表 */}
            {tab !== 'scenes' && (
              <>
                <div className="asset-workflow-board">
                  <div className="workflow-item">
                    <b>1. 上传初始人物图</b>
                    <p>先把你满意的角色图放入主参考槽位，作为后续迭代锚点。</p>
                  </div>
                  <div className="workflow-item">
                    <b>2. 对照角色设定标准</b>
                    <p>设定页提示词用于判定候选图是否符合角色形象，而不是强制逐字照抄。</p>
                  </div>
                  <div className="workflow-item">
                    <b>3. 单图迭代抽卡</b>
                    <p>基于提示词与单参考图持续迭代，满意后批准并自动写入资产库。</p>
                  </div>
                  <div className="workflow-item">
                    <b>4. 再做分镜锁定</b>
                    <p>从资产库锁定单张主参考，后续分镜和视频生成统一引用。</p>
                  </div>
                </div>
                <div style={{fontSize:'11px', color:'var(--muted)', marginBottom:'10px'}}>
                  说明：当前阶段关闭多图参考模式，避免 9/16 宫格流程影响单向流水线稳定性。
                </div>

                <div className="assets-grid">
                  {filteredChars.map(char => {
                  const cp = charPrompts.find(p => p.character_id === char.id);
                  const charNameSafe = char.name.replace(/\//g,'_').replace(/\\/g,'_').replace(/ /g,'_');
                  const sheetPrompt = buildCharacterSheetPrompt(char, cp, outputAspect);
                  const sheetPromptBrief = String(sheetPrompt || '').replace(/\s+/g, ' ').trim().slice(0, 110);
                  const charMainUrl = getImageSlotUrl(images, 'characters', char.id, 'main');
                  const charApprovedAssets = getApprovedAssets(lockAssets, 'characters', char.id);
                  const charLockPickerKey = `characters:${char.id}`;
                  const charCurrentLock = imageLocks?.characters?.[char.id] || '';
                  const charSlotValues = ['main', 'front', 'side', 'back'];
                  const charPickerValue = lockPickers[charLockPickerKey] ?? (
                    (charCurrentLock && !charSlotValues.includes(charCurrentLock)) ? charCurrentLock : ''
                  );

                  return (
                    <div className="asset-card" key={char.id}>
                      <div className="asset-card-head">
                        <span style={{fontSize:'18px'}}>👤</span>
                        <h4>{char.name}</h4>
                        <span className="asset-type-tag tag-char">{char.role}</span>
                      </div>
                      <div className="asset-card-body">
                        <div className="asset-card-layout">
                          {/* 左栏：角色设定与判定提示词 */}
                          <div>
                            <div className="asset-desc">{char.appearance}</div>
                            <div className="sheet-prompt-wrap">
                              <div className="label">角色设定页提示词（作为判定标准）</div>
                              <div style={{fontSize:'11px', color:'var(--muted)', marginBottom:'6px'}}>
                                用它来判断候选图是否符合剧本人物设定，不要求逐字当作生图指令。
                              </div>
                              <div style={{fontSize:'12px', lineHeight:'1.5', color:'var(--ink)', background:'var(--paper2)', border:'1px solid var(--border)', borderRadius:'6px', padding:'8px 10px'}}>
                                {sheetPromptBrief}{sheetPrompt.length > 110 ? ' ...' : ''}
                              </div>
                              <div className="compact-actions">
                                <button
                                  className="btn btn-ghost btn-sm"
                                  onClick={() => copyText(sheetPrompt, '设定页提示词已复制')}
                                >
                                  📋 复制设定页提示词
                                </button>
                                <button
                                  className="btn btn-sm"
                                  disabled={genLoading[`char_threeview_${char.id}`] || !imgApiKey || !charMainUrl}
                                  onClick={() => generateCharacterThreeView(char, cp, charMainUrl)}
                                  title={charMainUrl ? '基于主参考图 + 三视图模板生成候选图' : '请先上传主参考图'}
                                >
                                  {genLoading[`char_threeview_${char.id}`] ? '⏳' : '🧩'} 生成三视图
                                </button>
                                <button
                                  className="btn btn-ghost btn-sm"
                                  onClick={() => setSheetPromptExpanded(prev => ({ ...prev, [char.id]: !prev[char.id] }))}
                                >
                                  {sheetPromptExpanded[char.id] ? '收起标准' : '展开标准'}
                                </button>
                              </div>
                              {sheetPromptExpanded[char.id] && (
                                <div style={{marginTop:'6px'}}>
                                  <CopyBox
                                    text={sheetPrompt}
                                    compact={true}
                                    hint="点击复制（框内可滚动）"
                                  />
                                </div>
                              )}
                            </div>
                          </div>

                          {/* 右栏：单主参考图 */}
                          <div className="img-slots">
                            <CharImgSlot
                              charId={char.id}
                              charName={charNameSafe}
                              view="main"
                              viewLabel="主参考"
                              imgUrl={charMainUrl}
                              onUpload={() => pickAndUpload('characters', char.id, 'main')}
                              isMain={true}
                              isLocked={isSlotLocked({
                                images,
                                assets: lockAssets,
                                category: 'characters',
                                itemId: char.id,
                                slot: 'main',
                                lockValue: imageLocks?.characters?.[char.id],
                              })}
                              onLock={() => lockReferenceImage('characters', char.id, { slot: 'main' })}
                              outputAspect={outputAspect}
                            />
                            <div style={{fontSize:'11px', color:'var(--muted)', textAlign:'center', marginTop:'2px'}}>
                              当前锁定：{getLockDisplayText({
                                assets: lockAssets,
                                category: 'characters',
                                itemId: char.id,
                                lockValue: imageLocks?.characters?.[char.id],
                              })}
                            </div>
                            <div style={{marginTop:'8px', borderTop:'1px dashed var(--border)', paddingTop:'8px'}}>
                              <div style={{fontSize:'11px', color:'var(--muted)', marginBottom:'4px'}}>从资产库锁定（单图）</div>
                              <div style={{display:'flex', gap:'6px', alignItems:'center'}}>
                                <select
                                  value={charPickerValue}
                                  onChange={e => setLockPickers(prev => ({ ...prev, [charLockPickerKey]: e.target.value }))}
                                  style={{
                                    flex:1,
                                    minWidth:'0',
                                    background:'var(--paper2)',
                                    border:'1px solid var(--border)',
                                    color:'var(--ink)',
                                    borderRadius:'6px',
                                    padding:'6px 8px',
                                    fontSize:'11px'
                                  }}
                                >
                                  <option value="">选择已批准素材</option>
                                  {charApprovedAssets.map(item => (
                                    <option key={item.asset_id} value={item.asset_id}>
                                      {formatApprovedAssetLabel(item)}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  className="btn btn-ghost btn-sm"
                                  disabled={!charPickerValue}
                                  onClick={() => lockReferenceImage('characters', char.id, { assetId: charPickerValue })}
                                >
                                  🔒锁定
                                </button>
                                <button
                                  className="btn btn-ghost btn-sm"
                                  disabled={!charCurrentLock}
                                  onClick={() => lockReferenceImage('characters', char.id, {})}
                                >
                                  取消
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                  })}
                </div>
              </>
            )}

            {/* 场景列表 */}
            {tab !== 'characters' && (
              <div className="assets-grid">
                {filteredScenes.map(scene => {
                  const sp = scenePrompts.find(p => p.scene_id === scene.id);
                  const imgUrl = getImageSlotUrl(images, 'scenes', scene.id, 'main');
                  const sceneNameSafe = scene.name.replace(/\//g,'_').replace(/\\/g,'_').replace(/ /g,'_');
                  const sceneApprovedAssets = getApprovedAssets(lockAssets, 'scenes', scene.id);
                  const sceneLockPickerKey = `scenes:${scene.id}`;
                  const sceneCurrentLock = imageLocks?.scenes?.[scene.id] || '';
                  const scenePickerValue = lockPickers[sceneLockPickerKey] ?? (
                    (sceneCurrentLock && sceneCurrentLock !== 'main') ? sceneCurrentLock : ''
                  );

                  return (
                    <div className="asset-card" key={scene.id}>
                      <div className="asset-card-head">
                        <span style={{fontSize:'18px'}}>🏞️</span>
                        <h4>{scene.name}</h4>
                        <span className="asset-type-tag tag-scene">{scene.type}</span>
                      </div>
                      <div className="asset-card-body">
                        <div className="asset-desc">{scene.description}</div>
                        {scene.mood && (
                          <div style={{fontSize:'11px', color:'var(--muted)', marginBottom:'8px'}}>
                            氛围：{scene.mood}
                          </div>
                        )}
                        {sp && (
                          <>
                            <CopyBox text={sp.prompt} />
                            {sp.composition_note && (
                              <div style={{fontSize:'11px', color:'var(--muted)', marginTop:'6px'}}>
                                💡 {sp.composition_note}
                              </div>
                            )}
                            <div style={{marginTop:'6px', display:'flex', gap:'5px', flexWrap:'wrap'}}>
                              <button
                                className="btn btn-ghost btn-sm"
                                disabled={regenLoading[`scene_${scene.id}_`]}
                                onClick={() => regenPrompt('scene', scene.id, null)}
                              >
                                {regenLoading[`scene_${scene.id}_`] ? '⏳' : '🔄'} 重新生成
                              </button>
                              {imgApiKey && (
                                <button
                                  className="btn btn-sm"
                                  disabled={genLoading[`scene_${scene.id}`]}
                                  onClick={() => generateSceneImg(scene.id)}
                                  style={{background:'linear-gradient(135deg,#6a1b9a,#1565c0)',color:'white',border:'none'}}
                                >
                                  {genLoading[`scene_${scene.id}`] ? '⏳' : '🎨'} 生成场景图
                                </button>
                              )}
                            </div>
                          </>
                        )}
                        {/* 场景图片槽 */}
                        <SceneImgSlot
                          sceneId={scene.id}
                          sceneName={sceneNameSafe}
                          imgUrl={imgUrl}
                          onUpload={() => pickAndUpload('scenes', scene.id, null)}
                          isLocked={isSlotLocked({
                            images,
                            assets: lockAssets,
                            category: 'scenes',
                            itemId: scene.id,
                            slot: 'main',
                            lockValue: imageLocks?.scenes?.[scene.id],
                          })}
                          onLock={() => lockReferenceImage('scenes', scene.id, { slot: 'main' })}
                          outputAspect={outputAspect}
                        />
                        <div style={{fontSize:'11px', color:'var(--muted)', marginTop:'4px'}}>
                          当前锁定：{getLockDisplayText({
                            assets: lockAssets,
                            category: 'scenes',
                            itemId: scene.id,
                            lockValue: imageLocks?.scenes?.[scene.id],
                          })}
                        </div>
                        <div style={{marginTop:'8px', borderTop:'1px dashed var(--border)', paddingTop:'8px'}}>
                          <div style={{fontSize:'11px', color:'var(--muted)', marginBottom:'4px'}}>从资产库锁定（推荐）</div>
                          <div style={{display:'flex', gap:'6px', alignItems:'center'}}>
                            <select
                              value={scenePickerValue}
                              onChange={e => setLockPickers(prev => ({ ...prev, [sceneLockPickerKey]: e.target.value }))}
                              style={{
                                flex:1,
                                minWidth:'0',
                                background:'var(--paper2)',
                                border:'1px solid var(--border)',
                                color:'var(--ink)',
                                borderRadius:'6px',
                                padding:'6px 8px',
                                fontSize:'11px'
                              }}
                            >
                              <option value="">选择已批准素材</option>
                              {sceneApprovedAssets.map(item => (
                                <option key={item.asset_id} value={item.asset_id}>
                                  {formatApprovedAssetLabel(item)}
                                </option>
                              ))}
                            </select>
                            <button
                              className="btn btn-ghost btn-sm"
                              disabled={!scenePickerValue}
                              onClick={() => lockReferenceImage('scenes', scene.id, { assetId: scenePickerValue })}
                            >
                              🔒锁定
                            </button>
                            <button
                              className="btn btn-ghost btn-sm"
                              disabled={!sceneCurrentLock}
                              onClick={() => lockReferenceImage('scenes', scene.id, {})}
                            >
                              取消
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

          </div>
        </div>
      )}
    </div>
  );
}
