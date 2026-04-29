function useAppController(toast) {
  const [page, setPage] = useState('assets');

  const projectState = useProjectState();
  const { mergedProject, currentProjectMeta, setCurrentProjectMeta, setProjectData, loadProjectData, loadProjects } = projectState;

  const apiConfig = useApiConfig(mergedProject);
  const workflowState = useWorkflowStatus(mergedProject, page);
  const uiModals = useUiModals();

  const refreshProject = useCallback(() => {
    if (!currentProjectMeta?.id) return;
    loadProjectData(currentProjectMeta.id);
    workflowState.loadWorkflowStatus(currentProjectMeta.id);
  }, [currentProjectMeta?.id, loadProjectData, workflowState.loadWorkflowStatus]);

  useEffect(() => {
    uiModals.setAssetStudioTarget(null);
  }, [currentProjectMeta?.id]);

  const handleProjectCreated = useCallback((meta, jumpTo) => {
    projectState.setProjects((prev) => [...prev, meta]);
    setCurrentProjectMeta(meta);
    setProjectData(null);
    if (jumpTo) setPage(jumpTo);
    toast('项目已创建', 'success');
  }, [toast]);

  const handleDeleteProject = useCallback(async () => {
    const id = currentProjectMeta?.id;
    if (!id) return;
    try {
      const res = await fetch(`${API}/api/projects/${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('删除失败');
      projectState.setProjects(prev => prev.filter(p => p.id !== id));
      setCurrentProjectMeta(null);
      setProjectData(null);
      uiModals.setShowDeleteProject(false);
      toast('项目已删除', 'success');
    } catch (e) {
      toast(`删除失败：${e.message}`, 'error');
    }
  }, [currentProjectMeta?.id, toast]);

  const handleWorkflowStepNavigation = useCallback((stepId) => {
    const target = WORKFLOW_STEPS.find((step) => step.id === stepId);
    if (!target) return;
    if (!currentProjectMeta) {
      toast('请先选择或创建项目', 'info');
      return;
    }
    const blockedStep = getBlockedWorkflowStep(stepId, workflowState.workflowStatus);
    if (blockedStep) {
      toast(`请先完成「${blockedStep.label}」`, 'info');
      return;
    }
    if (page !== target.page) setPage(target.page);
  }, [currentProjectMeta, workflowState.workflowStatus, page, toast]);

  const openAssetStudioTarget = useCallback((target) => {
    uiModals.openAssetStudioTarget(target);
    setPage('asset-target');
  }, [uiModals.openAssetStudioTarget]);

  const closeAssetStudioTarget = useCallback(() => {
    uiModals.closeAssetStudioTarget();
    setPage('assets');
  }, [uiModals.closeAssetStudioTarget]);

  return {
    page,
    setPage,
    ...projectState,
    ...apiConfig,
    ...workflowState,
    ...uiModals,
    openAssetStudioTarget,
    closeAssetStudioTarget,
    refreshProject,
    handleProjectCreated,
    handleDeleteProject,
    handleWorkflowStepNavigation,
  };
}
