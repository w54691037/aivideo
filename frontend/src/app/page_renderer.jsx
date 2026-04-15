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
  apiKey,
  imgApiKey,
  videoApiKey,
  videoApiEndpoint,
  videoStatusEndpoint,
  seedanceModelId,
  wanModelId,
}) {
  if (page === 'global-settings') {
    return (
      <GlobalSettingsPage
        project={mergedProject}
        toast={toast}
        onUpdated={refreshProject}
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
        onGoStory={() => setPage('story')}
      />
    );
  }
  if (page === 'story') {
    return (
      <StoryPage
        {...commonProps}
        onUpdated={refreshProject}
      />
    );
  }
  if (page === 'assets') {
    return (
      <AssetsPage
        {...commonProps}
        imgApiKey={imgApiKey}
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
        onOpenApiSettings={() => setShowApiSettings(true)}
      />
    );
  }
  if (page === 'storyboard') {
    return (
      <StoryboardPage
        {...commonProps}
        videoApiKey={videoApiKey}
        videoApiEndpoint={videoApiEndpoint}
        videoStatusEndpoint={videoStatusEndpoint}
        seedanceModelId={seedanceModelId}
        wanModelId={wanModelId}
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
