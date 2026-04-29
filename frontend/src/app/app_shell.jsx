const PAGE_TITLES = {
  'global-settings': '全局设定',
  'text-import': '文本导入',
  story: '故事剧本',
  assets: '生图工作台',
  'asset-target': '目标创作页',
  'asset-library': '资产库',
  'knowledge-base': '知识库',
  storyboard: '分镜制作',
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
    isInitialLoading,
    stageStatus,
    workflowStatus,
    activeWorkflowStep,
    apiKey,
    setApiKey,
    imgApiKey,
    setImgApiKey,
    videoApiKey,
    setVideoApiKey,
    videoProvider,
    setVideoProvider,
    videoEndpoint,
    setVideoEndpoint,
    videoStatusEndpoint,
    setVideoStatusEndpoint,
    videoModelId,
    setVideoModelId,
    videoBaseUrl,
    setVideoBaseUrl,
    videoModelName,
    setVideoModelName,
    videoSecretKey,
    setVideoSecretKey,
    videoPublicBaseUrl,
    setVideoPublicBaseUrl,
    outputAspectOptions,
    videoModelOptions,
    providersConfig,
    showNewProject,
    setShowNewProject,
    showApiSettings,
    setShowApiSettings,
    showDeleteProject,
    setShowDeleteProject,
    assetStudioTarget,
    openAssetStudioTarget,
    closeAssetStudioTarget,
    syncRuntimeApiFromGlobalSettings,
    handleProjectCreated,
    handleDeleteProject,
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
        onDeleteProject={() => setShowDeleteProject(true)}
        onOpenApiSettings={() => setShowApiSettings(true)}
        onOpenStory={() => setPage('story')}
        onGoGlobalSettings={() => setPage('global-settings')}
      />
      <div className="main">
        <MobileProjectBar
          projects={projects}
          currentProject={currentProjectMeta}
          setCurrentProject={onSelectProject}
          onNewProject={() => setShowNewProject(true)}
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
              ) : isInitialLoading ? (
                <div className="empty-state" style={{ paddingTop: '120px' }}>
                  <div className="empty-icon">⏳</div>
                  <h3>加载项目数据中…</h3>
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
                  handleProjectCreated,
                  apiKey,
                  imgApiKey,
                  videoApiKey,
                  videoProvider,
                  videoEndpoint,
                  videoStatusEndpoint,
                  videoModelId,
                  videoBaseUrl,
                  videoModelName,
                  videoSecretKey,
                  videoModelOptions,
                  outputAspectOptions,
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
      {showDeleteProject && (
        <DeleteProjectModal
          projectName={currentProjectMeta?.name || ''}
          onClose={() => setShowDeleteProject(false)}
          onConfirm={handleDeleteProject}
        />
      )}
      {showApiSettings && (
        <ApiSettingsModal
          onClose={() => setShowApiSettings(false)}
          projectId={currentProjectMeta?.id || ''}
          projectName={currentProjectMeta?.name || ''}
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
          videoProvider={videoProvider}
          setVideoProvider={setVideoProvider}
          videoEndpoint={videoEndpoint}
          setVideoEndpoint={setVideoEndpoint}
          videoStatusEndpoint={videoStatusEndpoint}
          setVideoStatusEndpoint={setVideoStatusEndpoint}
          videoModelId={videoModelId}
          setVideoModelId={setVideoModelId}
          videoBaseUrl={videoBaseUrl}
          setVideoBaseUrl={setVideoBaseUrl}
          videoModelName={videoModelName}
          setVideoModelName={setVideoModelName}
          videoSecretKey={videoSecretKey}
          setVideoSecretKey={setVideoSecretKey}
          videoPublicBaseUrl={videoPublicBaseUrl}
          setVideoPublicBaseUrl={setVideoPublicBaseUrl}
        />
      )}
    </>
  );
}
