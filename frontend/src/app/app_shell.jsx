const PAGE_TITLES = {
  'global-settings': '全局设定',
  'text-import': '文本导入',
  story: '故事剧本',
  assets: '生图工作台',
  'asset-target': '目标创作页',
  'asset-library': '资产库',
  storyboard: '分镜脚本',
  video: '分镜视频',
  preview: '视频预览',
};

function AppShell({ controller, toast }) {
  const {
    page,
    setPage,
    projects,
    currentProjectMeta,
    setCurrentProjectMeta,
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
    outputAspectOptions,
    providersConfig,
    showNewProject,
    setShowNewProject,
    showUploadScript,
    setShowUploadScript,
    showApiSettings,
    setShowApiSettings,
    assetStudioTarget,
    openAssetStudioTarget,
    closeAssetStudioTarget,
    syncRuntimeApiFromGlobalSettings,
    handleProjectCreated,
    handleWorkflowStepNavigation,
    refreshProject,
  } = controller;

  const commonProps = {
    project: mergedProject,
    apiKey,
    toast,
  };

  const onSelectProject = (meta) => {
    setCurrentProjectMeta(meta);
    setProjectData(null);
  };

  return (
    <>
      <Sidebar
        activeWorkflowStep={activeWorkflowStep}
        onNavigateStep={handleWorkflowStepNavigation}
        projects={projects}
        currentProject={currentProjectMeta}
        projectData={mergedProject}
        stageStatus={stageStatus}
        workflowStatus={workflowStatus}
        outputAspectOptions={outputAspectOptions}
        onProjectConfigChanged={refreshProject}
        setCurrentProject={onSelectProject}
        onNewProject={() => setShowNewProject(true)}
        onUploadScript={() => setShowUploadScript(true)}
        onOpenApiSettings={() => setShowApiSettings(true)}
        onOpenStory={() => setPage('story')}
      />
      <div className="main">
        <MobileProjectBar
          projects={projects}
          currentProject={currentProjectMeta}
          setCurrentProject={onSelectProject}
          onNewProject={() => setShowNewProject(true)}
          onUploadScript={() => setShowUploadScript(true)}
          onOpenStory={() => setPage('story')}
        />
        {currentProjectMeta && (
          <div className="workspace-page-title">
            <div className="workspace-page-title-main">{PAGE_TITLES[page]}</div>
            <div className="workspace-page-title-sub">项目：{currentProjectMeta.name}</div>
          </div>
        )}
        <div className="workspace-shell">
          <div className="workspace-main">
            <div className="content">
              {!currentProjectMeta ? (
                <div className="empty-state" style={{ paddingTop: '120px' }}>
                  <div className="empty-icon">📁</div>
                  <h3>先选择或新建一个项目</h3>
                  <p style={{ marginBottom: '20px' }}>所有创作内容将按项目保存在本地</p>
                  <button className="btn btn-primary" onClick={() => setShowNewProject(true)}>＋ 新建项目</button>
                </div>
              ) : (
                renderAppPage({
                  page,
                  mergedProject,
                  commonProps,
                  toast,
                  refreshProject,
                  setPage,
                  setShowApiSettings,
                  assetStudioTarget,
                  openAssetStudioTarget,
                  closeAssetStudioTarget,
                  syncRuntimeApiFromGlobalSettings,
                  apiKey,
                  imgApiKey,
                  videoApiKey,
                  videoApiEndpoint,
                  videoStatusEndpoint,
                  seedanceModelId,
                  wanModelId,
                })
              )}
            </div>
          </div>
        </div>
      </div>
      <MobileNav
        activeWorkflowStep={activeWorkflowStep}
        onNavigateStep={handleWorkflowStepNavigation}
        stageStatus={stageStatus}
        workflowStatus={workflowStatus}
      />
      {showNewProject && (
        <NewProjectModal
          onClose={() => setShowNewProject(false)}
          onCreate={handleProjectCreated}
        />
      )}
      {showUploadScript && (
        <UploadScriptModal
          onClose={() => setShowUploadScript(false)}
          onCreate={(meta) => handleProjectCreated(meta, 'assets')}
          apiKey={apiKey}
          toast={toast}
        />
      )}
      {showApiSettings && (
        <ApiSettingsModal
          onClose={() => setShowApiSettings(false)}
          projectId={currentProjectMeta?.id || ''}
          providersConfig={providersConfig}
          currentModelConfig={mergedProject?.model_config || null}
          currentGlobalSettings={mergedProject?.global_settings || null}
          onConfigSaved={refreshProject}
          toast={toast}
          textApiKey={apiKey}
          setTextApiKey={setApiKey}
          imageApiKey={imgApiKey}
          setImageApiKey={setImgApiKey}
          videoApiKey={videoApiKey}
          setVideoApiKey={setVideoApiKey}
          videoApiEndpoint={videoApiEndpoint}
          setVideoApiEndpoint={setVideoApiEndpoint}
          videoStatusEndpoint={videoStatusEndpoint}
          setVideoStatusEndpoint={setVideoStatusEndpoint}
          seedanceModelId={seedanceModelId}
          setSeedanceModelId={setSeedanceModelId}
          wanModelId={wanModelId}
          setWanModelId={setWanModelId}
        />
      )}
    </>
  );
}
