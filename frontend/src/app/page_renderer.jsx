function renderAppPage({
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
  videoPublicBaseUrl,
  videoModelOptions,
  outputAspectOptions,
}) {
  if (page === 'global-settings') {
    return (
      <GlobalSettingsPage
        project={mergedProject}
        toast={toast}
        onUpdated={refreshProject}
        outputAspectOptions={outputAspectOptions}
        runtimeApi={{
          textApiKey: apiKey,
          imageApiKey: imgApiKey,
          videoApiKey,
        }}
        onSyncRuntime={syncRuntimeApiFromGlobalSettings}
      />
    );
  }
  if (page === 'text-import') {
    return (
      <TextImportPage
        {...commonProps}
        onUpdated={refreshProject}
        onCreated={(meta) => handleProjectCreated(meta, 'story')}
        onGoStory={() => setPage('story')}
      />
    );
  }
  if (page === 'story') {
    return (
      <StoryPage
        {...commonProps}
        onUpdated={refreshProject}
        onCreated={(meta) => handleProjectCreated(meta, 'story')}
      />
    );
  }
  if (page === 'assets') {
    return (
      <AssetsPage
        {...commonProps}
        imgApiKey={imgApiKey}
        outputAspectOptions={outputAspectOptions}
        onOpenTargetStudio={openAssetStudioTarget}
        onOpenApiSettings={() => setShowApiSettings(true)}
        onUpdated={refreshProject}
      />
    );
  }
  if (page === 'asset-target') {
    return (
      <AssetTargetStudioPage
        project={mergedProject}
        target={assetStudioTarget}
        apiKey={apiKey}
        imgApiKey={imgApiKey}
        toast={toast}
        onBack={closeAssetStudioTarget}
        onUpdated={refreshProject}
        onOpenApiSettings={() => setShowApiSettings(true)}
      />
    );
  }
  if (page === 'asset-library') {
    return (
      <AssetLibraryPage
        project={mergedProject}
        imgApiKey={imgApiKey}
        toast={toast}
        onUpdated={refreshProject}
        onGoWorkbench={() => setPage('assets')}
        onGoStoryboard={() => setPage('storyboard')}
        onOpenApiSettings={() => setShowApiSettings(true)}
      />
    );
  }
  if (page === 'knowledge-base') {
    return (
      <KnowledgeBasePage
        project={mergedProject}
        toast={toast}
        onGoGlobalSettings={() => setPage('global-settings')}
      />
    );
  }
  if (page === 'storyboard') {
    return (
      <StoryboardPage
        {...commonProps}
        videoApiKey={videoApiKey}
        videoProvider={videoProvider}
        videoEndpoint={videoEndpoint}
        videoStatusEndpoint={videoStatusEndpoint}
        videoModelId={videoModelId}
        videoSecretKey={videoSecretKey}
        videoPublicBaseUrl={videoPublicBaseUrl}
        videoBaseUrl={videoBaseUrl}
        videoModelName={videoModelName}
        videoModelOptions={videoModelOptions}
        outputAspectOptions={outputAspectOptions}
        onUpdated={refreshProject}
      />
    );
  }
  if (page === 'preview') {
    return (
      <VideoPreviewPage
        project={mergedProject}
        toast={toast}
      />
    );
  }
  return null;
}
