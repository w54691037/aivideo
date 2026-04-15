function useAppController(toast) {
  const [page, setPage] = useState('assets');
  const [projects, setProjects] = useState([]);
  const [currentProjectMeta, setCurrentProjectMeta] = useState(null);
  const [projectData, setProjectData] = useState(null);
  const [apiKey, setApiKey] = useState('');
  const [imgApiKey, setImgApiKey] = useState('');
  const [videoApiKey, setVideoApiKey] = useState('');
  const [videoApiEndpoint, setVideoApiEndpoint] = useState(() => localStorage.getItem('manga_video_api_endpoint') || '');
  const [videoStatusEndpoint, setVideoStatusEndpoint] = useState(() => localStorage.getItem('manga_video_status_endpoint') || '');
  const [seedanceModelId, setSeedanceModelId] = useState(() => localStorage.getItem('manga_video_seedance_model_id') || '');
  const [wanModelId, setWanModelId] = useState(() => localStorage.getItem('manga_video_wan_model_id') || '');
  const [videoModelOptions, setVideoModelOptions] = useState(() => [...DEFAULT_VIDEO_MODEL_OPTIONS]);
  const [outputAspectOptions, setOutputAspectOptions] = useState(() => [...DEFAULT_OUTPUT_ASPECT_OPTIONS]);
  const [providersConfig, setProvidersConfig] = useState({});
  const [showNewProject, setShowNewProject] = useState(false);
  const [showUploadScript, setShowUploadScript] = useState(false);
  const [showApiSettings, setShowApiSettings] = useState(false);
  const [assetStudioTarget, setAssetStudioTarget] = useState(null);
  const [stageStatus, setStageStatus] = useState(() => computeWorkflowStatus(null));
  const pipelineEsRef = useRef(null);

  const loadProjects = useCallback(async () => {
    try {
      const res = await fetch(`${API}/api/projects`);
      const data = await res.json();
      setProjects(data.projects || []);
    } catch (_) {}
  }, []);

  const loadRuntimeConfig = useCallback(async () => {
    try {
      const res = await fetch(`${API}/api/config/all`);
      if (!res.ok) return;
      const data = await res.json();
      const vmOptions = mapVideoModelOptions(data?.video_models);
      const aspectOptions = mapAspectOptions(data?.output_aspects);
      setProvidersConfig(data?.providers || {});
      VIDEO_MODEL_OPTIONS = [...vmOptions];
      OUTPUT_ASPECT_OPTIONS = [...aspectOptions];
      setVideoModelOptions(vmOptions);
      setOutputAspectOptions(aspectOptions);
    } catch (_) {}
  }, []);

  const loadProjectData = useCallback(async (projectId) => {
    if (!projectId) return;
    try {
      const res = await fetch(`${API}/api/projects/${projectId}`);
      const data = await res.json();
      setProjectData(data);
    } catch (_) {}
  }, []);

  const loadWorkflowStatus = useCallback(async (projectId) => {
    if (!projectId) return;
    try {
      const res = await fetch(`${API}/api/workflow/status/${projectId}`);
      if (!res.ok) return;
      const data = await res.json().catch(() => ({}));
      const ws = data?.workflow_status || {};
      const normalized = {};
      Object.entries(ws).forEach(([stageId, status]) => {
        normalized[normalizeWorkflowStageId(stageId)] = status;
      });
      setStageStatus((prev) => ({ ...prev, ...normalized }));
    } catch (_) {}
  }, []);

  function syncRuntimeApiFromGlobalSettings(globalSettings) {
    const keys = globalSettings?.api_keys || {};
    const textKey = keys.text || keys.deepseek || keys.openai || keys.claude || '';
    const imageKey = keys.image || '';
    const videoKey = keys.video || keys.seedance || '';
    if (typeof textKey === 'string') setApiKey(textKey);
    if (typeof imageKey === 'string') setImgApiKey(imageKey);
    if (typeof videoKey === 'string') setVideoApiKey(videoKey);
  }

  const refreshProject = useCallback(() => {
    if (!currentProjectMeta?.id) return;
    loadProjectData(currentProjectMeta.id);
    loadWorkflowStatus(currentProjectMeta.id);
  }, [currentProjectMeta?.id, loadProjectData, loadWorkflowStatus]);

  const mergedProject = useMemo(() => {
    if (!currentProjectMeta) return null;
    return { ...currentProjectMeta, ...(projectData || {}) };
  }, [currentProjectMeta, projectData]);

  const workflowStatus = useMemo(
    () => computeWorkflowStatus(mergedProject, stageStatus),
    [mergedProject, stageStatus]
  );

  const activeWorkflowStep = useMemo(
    () => getWorkflowActiveStep(page, workflowStatus),
    [page, workflowStatus]
  );

  const handleProjectCreated = useCallback((meta, jumpTo) => {
    setProjects((prev) => [...prev, meta]);
    setCurrentProjectMeta(meta);
    setProjectData(null);
    if (jumpTo) setPage(jumpTo);
    toast('项目已创建', 'success');
  }, [toast]);

  const handleWorkflowStepNavigation = useCallback((stepId) => {
    const target = WORKFLOW_STEPS.find((step) => step.id === stepId);
    if (!target) return;
    if (!currentProjectMeta) {
      toast('请先选择或创建项目', 'info');
      return;
    }
    const blockedStep = getBlockedWorkflowStep(stepId, workflowStatus);
    if (blockedStep) {
      toast(`请先完成「${blockedStep.label}」`, 'info');
      return;
    }
    if (page !== target.page) {
      setPage(target.page);
    }
  }, [currentProjectMeta, workflowStatus, page, toast]);

  const openAssetStudioTarget = useCallback((target) => {
    if (!target || !target.id || !target.category) return;
    const next = { ...target };
    next.id = String(target.id);
    next.category = String(target.category);
    next.name = String(target.name || target.id);
    setAssetStudioTarget(next);
    setPage('asset-target');
  }, []);

  const closeAssetStudioTarget = useCallback(() => {
    setPage('assets');
  }, []);

  useEffect(() => {
    loadProjects();
  }, [loadProjects]);

  useEffect(() => {
    loadRuntimeConfig();
  }, [loadRuntimeConfig]);

  useEffect(() => {
    if (currentProjectMeta?.id) loadProjectData(currentProjectMeta.id);
  }, [currentProjectMeta?.id, loadProjectData]);

  useEffect(() => {
    setAssetStudioTarget(null);
  }, [currentProjectMeta?.id]);

  useEffect(() => {
    if (currentProjectMeta?.id) loadWorkflowStatus(currentProjectMeta.id);
  }, [currentProjectMeta?.id, loadWorkflowStatus]);

  useEffect(() => {
    localStorage.setItem('manga_video_api_endpoint', videoApiEndpoint);
  }, [videoApiEndpoint]);

  useEffect(() => {
    localStorage.setItem('manga_video_status_endpoint', videoStatusEndpoint);
  }, [videoStatusEndpoint]);

  useEffect(() => {
    localStorage.setItem('manga_video_seedance_model_id', seedanceModelId);
  }, [seedanceModelId]);

  useEffect(() => {
    localStorage.setItem('manga_video_wan_model_id', wanModelId);
  }, [wanModelId]);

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

  useEffect(() => {
    if (pipelineEsRef.current) {
      try { pipelineEsRef.current.close(); } catch (_) {}
      pipelineEsRef.current = null;
    }

    const projectId = currentProjectMeta?.id;
    if (!projectId) return;

    const es = new EventSource(`${API}/api/projects/${projectId}/pipeline-events`);
    pipelineEsRef.current = es;

    es.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data);
        if (data.type !== 'stage_update') return;
        const normalizedStage = normalizeWorkflowStageId(data.stage);
        if (!normalizedStage) return;
        setStageStatus((prev) => ({ ...prev, [normalizedStage]: data.status }));
      } catch (err) {
        console.error('解析 SSE 事件失败:', err);
      }
    };

    es.onerror = (err) => {
      console.error('SSE 连接错误:', err);
      es.close();
      if (pipelineEsRef.current === es) {
        pipelineEsRef.current = null;
      }
    };

    return () => {
      try { es.close(); } catch (_) {}
      if (pipelineEsRef.current === es) {
        pipelineEsRef.current = null;
      }
    };
  }, [currentProjectMeta?.id]);

  return {
    page,
    setPage,
    projects,
    currentProjectMeta,
    setCurrentProjectMeta,
    projectData,
    setProjectData,
    mergedProject,
    stageStatus,
    workflowStatus,
    activeWorkflowStep,
    apiKey,
    setApiKey,
    imgApiKey,
    setImgApiKey,
    videoApiKey,
    setVideoApiKey,
    videoApiEndpoint,
    setVideoApiEndpoint,
    videoStatusEndpoint,
    setVideoStatusEndpoint,
    seedanceModelId,
    setSeedanceModelId,
    wanModelId,
    setWanModelId,
    videoModelOptions,
    outputAspectOptions,
    providersConfig,
    showNewProject,
    setShowNewProject,
    showUploadScript,
    setShowUploadScript,
    showApiSettings,
    setShowApiSettings,
    assetStudioTarget,
    setAssetStudioTarget,
    openAssetStudioTarget,
    closeAssetStudioTarget,
    syncRuntimeApiFromGlobalSettings,
    handleProjectCreated,
    handleWorkflowStepNavigation,
    refreshProject,
  };
}
