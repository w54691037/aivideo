// ── Streaming Hooks ──
function useStoryStream(callbacks = {}) {
  const esRef = React.useRef(null);

  function startStoryStream(params) {
    if (esRef.current) esRef.current.close();
    const qs = new URLSearchParams({
      project_id: params.project_id,
      genre: params.genre,
      theme: params.theme,
      outline: params.outline,
      chapters: String(params.chapters || 3),
      total_chapters: String(params.total_chapters || 20),
      api_key: params.api_key,
    });
    const es = new EventSource(`${API}/api/story/generate-stream?${qs}`);
    esRef.current = es;

    es.onmessage = (e) => {
      let data;
      try { data = JSON.parse(e.data); } catch (_) { return; }
      switch (data.type) {
        case 'chapter_start':
          callbacks.onChapterStart && callbacks.onChapterStart(data.index);
          break;
        case 'chunk':
          callbacks.onChunk && callbacks.onChunk(data.text);
          break;
        case 'chapter_done':
          callbacks.onChapterDone && callbacks.onChapterDone(data.chapter);
          break;
        case 'done':
          callbacks.onDone && callbacks.onDone(data.story);
          es.close();
          break;
        case 'error':
          callbacks.onError && callbacks.onError(data.message || '生成失败');
          es.close();
          break;
        default:
          break;
      }
    };

    es.onerror = () => {
      callbacks.onError && callbacks.onError('SSE 连接异常，请重试');
      es.close();
    };
  }

  function cancelStoryStream() {
    esRef.current && esRef.current.close();
    esRef.current = null;
  }

  React.useEffect(() => () => cancelStoryStream(), []);
  return { startStoryStream, cancelStoryStream };
}

function useTaskProgress() {
  const esMapRef = React.useRef({});
  const pollTimersRef = React.useRef({});

  function _clearTask(taskId) {
    if (esMapRef.current[taskId]) {
      esMapRef.current[taskId].close();
      delete esMapRef.current[taskId];
    }
    if (pollTimersRef.current[taskId]) {
      clearInterval(pollTimersRef.current[taskId]);
      delete pollTimersRef.current[taskId];
    }
  }

  function _startPollingFallback(taskId, { onProgress, onDone, onFailed } = {}) {
    if (pollTimersRef.current[taskId]) return;
    let failCount = 0;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`${API}/api/tasks/${taskId}`);
        if (!res.ok) {
          failCount++;
          if (failCount >= 3) {
            _clearTask(taskId);
            onFailed && onFailed({ status: 'failed', error: '任务查询失败' });
          }
          return;
        }
        failCount = 0;
        const data = await res.json();
        onProgress && onProgress(data);
        if (data.status === 'done') {
          _clearTask(taskId);
          onDone && onDone(data);
        } else if (data.status === 'failed') {
          _clearTask(taskId);
          onFailed && onFailed(data);
        }
      } catch (_) {
        failCount++;
        if (failCount >= 5) {
          _clearTask(taskId);
          onFailed && onFailed({ status: 'failed', error: '网络异常，任务查询中断' });
        }
      }
    }, 3000);
    pollTimersRef.current[taskId] = timer;
  }

  function subscribeTask(taskId, { onProgress, onDone, onFailed } = {}) {
    if (!taskId) return () => {};
    _clearTask(taskId);

    const es = new EventSource(`${API}/api/tasks/${taskId}/stream`);
    esMapRef.current[taskId] = es;

    es.onmessage = (e) => {
      let data;
      try { data = JSON.parse(e.data); } catch (_) { return; }
      onProgress && onProgress(data);
      if (data.status === 'done') {
        _clearTask(taskId);
        onDone && onDone(data);
      } else if (data.status === 'failed') {
        _clearTask(taskId);
        onFailed && onFailed(data);
      }
    };

    es.onerror = () => {
      // SSE 断开时不立即报失败，切换到轮询兜底
      es.close();
      delete esMapRef.current[taskId];
      _startPollingFallback(taskId, { onProgress, onDone, onFailed });
    };

    return () => { _clearTask(taskId); };
  }

  React.useEffect(() => () => {
    Object.values(esMapRef.current).forEach(es => es.close());
    Object.values(pollTimersRef.current).forEach(clearInterval);
  }, []);

  return { subscribeTask };
}

// 模块级单例：timer 不绑定任何组件，切页面不会被清除
const _videoPollingTimers = new Map(); // taskId -> intervalId
const _videoPollingCallbacks = new Map(); // taskId -> {onPolling, onDone, onFailed}
const _videoPollingFrameIds = new Map(); // taskId -> frameId，用于页面重挂载时恢复状态

function _startGlobalVideoPoll(taskId, callbacks = {}, intervalMs = 5000) {
  if (!taskId) return;
  if (_videoPollingTimers.has(taskId)) return; // 已在轮询，不重复启动

  _videoPollingCallbacks.set(taskId, callbacks);

  const timer = setInterval(async () => {
    try {
      const res = await fetch(`${API}/api/videos/poll/${taskId}`);
      const cbs = _videoPollingCallbacks.get(taskId) || {};
      if (!res.ok) {
        clearInterval(_videoPollingTimers.get(taskId));
        _videoPollingTimers.delete(taskId);
        _videoPollingCallbacks.delete(taskId);
        cbs.onFailed && cbs.onFailed({ status: 'failed', error: '任务不存在或已过期' });
        return;
      }
      const data = await res.json();
      const status = data.status;
      const record = data.record;
      if (status === 'done') {
        clearInterval(_videoPollingTimers.get(taskId));
        _videoPollingTimers.delete(taskId);
        _videoPollingCallbacks.delete(taskId);
        cbs.onDone && cbs.onDone(record);
      } else if (status === 'failed' || status === 'timeout') {
        clearInterval(_videoPollingTimers.get(taskId));
        _videoPollingTimers.delete(taskId);
        _videoPollingCallbacks.delete(taskId);
        cbs.onFailed && cbs.onFailed(record || { status });
      } else {
        cbs.onPolling && cbs.onPolling(record);
      }
    } catch (_) {
      // 网络异常保留轮询，下一轮继续
    }
  }, intervalMs);

  _videoPollingTimers.set(taskId, timer);
}

function useVideoPoll() {
  // 切换页面时更新 callbacks，但不停止 timer
  function startVideoPoll(taskId, callbacks = {}, intervalMs = 5000, frameId = null) {
    if (!taskId) return;
    if (frameId) _videoPollingFrameIds.set(taskId, frameId);
    if (_videoPollingTimers.has(taskId)) {
      // 已在轮询，只更新回调（新页面重新挂载后能收到通知）
      _videoPollingCallbacks.set(taskId, callbacks);
      return;
    }
    _startGlobalVideoPoll(taskId, callbacks, intervalMs);
  }

  // 返回当前所有正在轮询的 {taskId, frameId} 列表，供页面挂载时恢复 generating 状态
  function getActivePollingFrameIds() {
    const result = {};
    _videoPollingTimers.forEach((_, taskId) => {
      const fid = _videoPollingFrameIds.get(taskId);
      if (fid) result[fid] = taskId;
    });
    return result; // { frameId: taskId }
  }

  return { startVideoPoll, getActivePollingFrameIds };
}

// ── App Domain Hooks ──

function useProjectState() {
  const [projects, setProjects] = useState([]);
  const [currentProjectMeta, setCurrentProjectMeta] = useState(null);
  const [projectData, setProjectData] = useState(null);
  const [isInitialLoading, setIsInitialLoading] = useState(false);
  const loadProjectDataAbortRef = useRef(null);

  const loadProjects = useCallback(async () => {
    try {
      const res = await fetch(`${API}/api/projects`);
      const data = await res.json();
      setProjects(data.projects || []);
    } catch (err) { console.error('loadProjects 失败:', err); }
  }, []);

  const loadProjectData = useCallback(async (projectId) => {
    if (!projectId) return;
    if (loadProjectDataAbortRef.current) loadProjectDataAbortRef.current.abort();
    const controller = new AbortController();
    loadProjectDataAbortRef.current = controller;
    setIsInitialLoading(true);
    try {
      const res = await fetch(`${API}/api/projects/${projectId}`, { signal: controller.signal });
      const data = await res.json();
      setProjectData(data);
    } catch (err) {
      if (err.name !== 'AbortError') console.error('loadProjectData 失败:', err);
    } finally {
      if (!controller.signal.aborted) setIsInitialLoading(false);
    }
  }, []);

  const mergedProject = useMemo(() => {
    if (!currentProjectMeta) return null;
    return { ...currentProjectMeta, ...(projectData || {}) };
  }, [currentProjectMeta, projectData]);

  useEffect(() => { loadProjects(); }, [loadProjects]);

  useEffect(() => {
    if (currentProjectMeta?.id) loadProjectData(currentProjectMeta.id);
  }, [currentProjectMeta?.id, loadProjectData]);

  return {
    projects, setProjects,
    currentProjectMeta, setCurrentProjectMeta,
    projectData, setProjectData,
    mergedProject,
    isInitialLoading,
    loadProjects, loadProjectData,
  };
}

function useApiConfig(mergedProject) {
  const [apiKey, setApiKey] = useState(() => localStorage.getItem('manga_text_api_key') || '');
  const [imgApiKey, setImgApiKey] = useState('');
  const [videoApiKey, setVideoApiKey] = useState('');
  const [videoProvider, setVideoProvider] = useState(() => localStorage.getItem('manga_video_provider') || 'generic');
  const [videoEndpoint, setVideoEndpoint] = useState(() => localStorage.getItem('manga_video_endpoint') || '');
  const [videoStatusEndpoint, setVideoStatusEndpoint] = useState(() => localStorage.getItem('manga_video_status_endpoint') || '');
  const [videoModelId, setVideoModelId] = useState(() => localStorage.getItem('manga_video_model_id') || '');
  const [videoBaseUrl, setVideoBaseUrl] = useState(() => localStorage.getItem('manga_video_base_url') || '');
  const [videoModelName, setVideoModelName] = useState(() => localStorage.getItem('manga_video_model_name') || '');
  const [videoSecretKey, setVideoSecretKey] = useState(() => localStorage.getItem('manga_video_secret_key') || '');
  const [videoPublicBaseUrl, setVideoPublicBaseUrl] = useState(() => localStorage.getItem('manga_video_public_base_url') || '');
  const [videoModelOptions, setVideoModelOptions] = useState(() => [...DEFAULT_VIDEO_MODEL_OPTIONS]);
  const [outputAspectOptions, setOutputAspectOptions] = useState(() => [...DEFAULT_OUTPUT_ASPECT_OPTIONS]);
  const [providersConfig, setProvidersConfig] = useState({});

  const loadRuntimeConfig = useCallback(async () => {
    try {
      const res = await fetch(`${API}/api/config/all`);
      if (!res.ok) return;
      const data = await res.json();
      const vmOptions = mapVideoModelOptions(data?.video_models);
      const aspectOptions = mapAspectOptions(data?.output_aspects);
      setProvidersConfig(data?.providers || {});
      setVideoModelOptions(vmOptions);
      setOutputAspectOptions(aspectOptions);
    } catch (err) { console.error('loadRuntimeConfig 失败:', err); }
  }, []);

  function syncRuntimeApiFromGlobalSettings(globalSettings) {
    const keys = globalSettings?.api_keys || {};
    const textKey = keys.text || keys.deepseek || keys.openai || keys.anthropic || keys.claude || keys.gemini || keys.doubao || '';
    const imageKey = keys.image || '';
    const videoKey = keys.video || keys.seedance || '';
    if (typeof textKey === 'string') { setApiKey(textKey); if (textKey.trim()) localStorage.setItem('manga_text_api_key', textKey.trim()); }
    if (typeof imageKey === 'string') setImgApiKey(imageKey);
    if (typeof videoKey === 'string') setVideoApiKey(videoKey);
  }

  useEffect(() => { loadRuntimeConfig(); }, [loadRuntimeConfig]);

  useEffect(() => { localStorage.setItem('manga_video_provider', videoProvider); }, [videoProvider]);
  useEffect(() => { localStorage.setItem('manga_video_endpoint', videoEndpoint); }, [videoEndpoint]);
  useEffect(() => { localStorage.setItem('manga_video_status_endpoint', videoStatusEndpoint); }, [videoStatusEndpoint]);
  useEffect(() => { localStorage.setItem('manga_video_model_id', videoModelId); }, [videoModelId]);
  useEffect(() => { localStorage.setItem('manga_video_base_url', videoBaseUrl); }, [videoBaseUrl]);
  useEffect(() => { localStorage.setItem('manga_video_model_name', videoModelName); }, [videoModelName]);
  useEffect(() => { localStorage.setItem('manga_video_secret_key', videoSecretKey); }, [videoSecretKey]);
  useEffect(() => { localStorage.setItem('manga_video_public_base_url', videoPublicBaseUrl); }, [videoPublicBaseUrl]);

  useEffect(() => {
    if (!mergedProject?.id) return;
    const globalSettings = mergedProject?.global_settings || {};
    syncRuntimeApiFromGlobalSettings(globalSettings);
    const modelConfig = mergedProject?.model_config || {};
    const textFromModelConfig = String(modelConfig.api_key || '').trim();
    const imageFromModelConfig = String(modelConfig.img_api_key || '').trim();
    if (textFromModelConfig) setApiKey(textFromModelConfig);
    if (imageFromModelConfig) setImgApiKey(imageFromModelConfig);
  }, [mergedProject?.id, mergedProject?.global_settings, mergedProject?.model_config]);

  return {
    apiKey, setApiKey,
    imgApiKey, setImgApiKey,
    videoApiKey, setVideoApiKey,
    videoProvider, setVideoProvider,
    videoEndpoint, setVideoEndpoint,
    videoStatusEndpoint, setVideoStatusEndpoint,
    videoModelId, setVideoModelId,
    videoBaseUrl, setVideoBaseUrl,
    videoModelName, setVideoModelName,
    videoSecretKey, setVideoSecretKey,
    videoPublicBaseUrl, setVideoPublicBaseUrl,
    videoModelOptions,
    outputAspectOptions,
    providersConfig,
    syncRuntimeApiFromGlobalSettings,
  };
}

function useWorkflowStatus(mergedProject, page) {
  const [stageStatus, setStageStatus] = useState(() => computeWorkflowStatus(null));
  const pipelineEsRef = useRef(null);
  const loadWorkflowStatusAbortRef = useRef(null);

  const loadWorkflowStatus = useCallback(async (projectId) => {
    if (!projectId) return;
    if (loadWorkflowStatusAbortRef.current) loadWorkflowStatusAbortRef.current.abort();
    const controller = new AbortController();
    loadWorkflowStatusAbortRef.current = controller;
    try {
      const res = await fetch(`${API}/api/workflow/status/${projectId}`, { signal: controller.signal });
      if (!res.ok) return;
      const data = await res.json().catch(() => ({}));
      const ws = data?.workflow_status || {};
      const normalized = {};
      Object.entries(ws).forEach(([stageId, status]) => {
        normalized[normalizeWorkflowStageId(stageId)] = status;
      });
      setStageStatus((prev) => ({ ...prev, ...normalized }));
    } catch (err) {
      if (err.name !== 'AbortError') console.error('loadWorkflowStatus 失败:', err);
    }
  }, []);

  const workflowStatus = useMemo(
    () => computeWorkflowStatus(mergedProject, stageStatus),
    [mergedProject, stageStatus]
  );

  const activeWorkflowStep = useMemo(
    () => getWorkflowActiveStep(page, workflowStatus),
    [page, workflowStatus]
  );

  useEffect(() => {
    if (mergedProject?.id) loadWorkflowStatus(mergedProject.id);
  }, [mergedProject?.id, loadWorkflowStatus]);

  useEffect(() => {
    const computed = computeWorkflowStatus(mergedProject);
    setStageStatus((prev) => {
      const next = { ...prev };
      Object.keys(computed).forEach((k) => {
        if (prev[k] !== 'running' && prev[k] !== 'failed') {
          next[k] = computed[k];
        }
      });
      return next;
    });
  }, [mergedProject]);

  const hasRunningStage = useMemo(
    () => Object.values(stageStatus).some(s => s === 'running'),
    [stageStatus]
  );

  useEffect(() => {
    const projectId = mergedProject?.id;
    if (!projectId || !hasRunningStage) {
      if (pipelineEsRef.current) {
        try { pipelineEsRef.current.close(); } catch (_) {}
        pipelineEsRef.current = null;
      }
      return;
    }

    if (pipelineEsRef.current) return; // 已有连接，不重复建立

    const es = new EventSource(`${API}/api/projects/${projectId}/pipeline-events`);
    pipelineEsRef.current = es;

    es.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data);
        if (data.type !== 'stage_update') return;
        const normalizedStage = normalizeWorkflowStageId(data.stage);
        if (!normalizedStage) return;
        setStageStatus((prev) => {
          const next = { ...prev, [normalizedStage]: data.status };
          // 所有阶段都不再 running 时关闭连接
          const stillRunning = Object.values(next).some(s => s === 'running');
          if (!stillRunning && pipelineEsRef.current === es) {
            try { es.close(); } catch (_) {}
            pipelineEsRef.current = null;
          }
          return next;
        });
      } catch (err) {
        console.error('解析 SSE 事件失败:', err);
      }
    };

    es.onerror = (err) => {
      console.error('SSE 连接错误:', err);
      es.close();
      if (pipelineEsRef.current === es) pipelineEsRef.current = null;
    };

    return () => {
      try { es.close(); } catch (_) {}
      if (pipelineEsRef.current === es) pipelineEsRef.current = null;
    };
  }, [mergedProject?.id, hasRunningStage]);

  return {
    stageStatus,
    workflowStatus,
    activeWorkflowStep,
    loadWorkflowStatus,
  };
}

function useUiModals() {
  const [showNewProject, setShowNewProject] = useState(false);
  const [showUploadScript, setShowUploadScript] = useState(false);
  const [showApiSettings, setShowApiSettings] = useState(false);
  const [showDeleteProject, setShowDeleteProject] = useState(false);
  const [assetStudioTarget, setAssetStudioTarget] = useState(null);

  const openAssetStudioTarget = useCallback((target) => {
    if (!target || !target.id || !target.category) return;
    const next = { ...target };
    next.id = String(target.id);
    next.category = String(target.category);
    next.name = String(target.name || target.id);
    setAssetStudioTarget(next);
  }, []);

  const closeAssetStudioTarget = useCallback(() => {
    setAssetStudioTarget(null);
  }, []);

  return {
    showNewProject, setShowNewProject,
    showUploadScript, setShowUploadScript,
    showApiSettings, setShowApiSettings,
    showDeleteProject, setShowDeleteProject,
    assetStudioTarget, setAssetStudioTarget,
    openAssetStudioTarget, closeAssetStudioTarget,
  };
}

// ── Utils ──
function useToast() {
  const [toasts, setToasts] = useState([]);
  const show = useCallback((msg, type = 'info') => {
    const id = Date.now();
    setToasts(t => [...t, { id, msg, type }]);
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), 3000);
  }, []);
  return { toasts, show };
}

