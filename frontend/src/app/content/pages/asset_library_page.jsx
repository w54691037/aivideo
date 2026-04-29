function AssetLibraryPage({ project, toast, onUpdated, onGoWorkbench, onGoStoryboard }) {
  const [library, setLibrary] = useState(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [selectedMap, setSelectedMap] = useState({});
  const [batchBusy, setBatchBusy] = useState(false);

  const [uploading, setUploading] = useState(false);
  const [entityFrameHintsOpen, setEntityFrameHintsOpen] = useState({});
  const [assetFrameHintsOpen, setAssetFrameHintsOpen] = useState({});
  const [assetExplorerCategory, setAssetExplorerCategory] = useState('');
  const [assetExplorerEntityKey, setAssetExplorerEntityKey] = useState('');

  useEffect(() => {
    if (!project?.id) return;
    setSelectedMap({});
    setEntityFrameHintsOpen({});
    setAssetFrameHintsOpen({});
    setAssetExplorerCategory('');
    setAssetExplorerEntityKey('');
    loadLibrary();
  }, [project?.id]);

  async function loadLibrary() {
    if (!project?.id) return;
    setLoading(true);
    try {
      const res = await fetch(`${API}/api/assets/library/${project.id}`);
      if (!res.ok) throw new Error('读取资产库失败');
      const data = await res.json();
      setLibrary(data);
    } catch (e) {
      toast(`资产库加载失败：${e.message || e}`, 'error');
    }
    setLoading(false);
  }

  function toggleSelect(assetId, checked) {
    setSelectedMap((prev) => ({ ...prev, [assetId]: !!checked }));
  }

  function clearSelection() {
    setSelectedMap({});
  }

  function selectedLibraryRows() {
    const selected = new Set(Object.entries(selectedMap).filter(([, v]) => !!v).map(([k]) => k));
    return allLibraryRows.filter((row) => selected.has(row.asset_id));
  }

  async function batchDeleteSelected() {
    const rows = selectedLibraryRows();
    if (!rows.length) return toast('请先选择资源', 'error');
    const ok = window.confirm(`确认删除已选的 ${rows.length} 个资源吗？该操作不可撤销。`);
    if (!ok) return;

    setBatchBusy(true);
    let removedCount = 0;
    const errors = [];

    // 保存当前导航状态，删除后恢复
    const savedCategory = assetExplorerCategory;
    const savedEntityKey = assetExplorerEntityKey;

    try {
      const imageRows = rows.filter((row) => row.category !== 'videos');
      const videoRows = rows.filter((row) => row.category === 'videos');

      if (imageRows.length) {
        const res = await fetch(`${API}/api/assets/delete`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            project_id: project.id,
            asset_ids: imageRows.map((row) => row.asset_id),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          errors.push(data.detail || '图片删除失败');
        } else {
          removedCount += Number(data.removed?.length || imageRows.length);
        }
      }

      for (const row of videoRows) {
        try {
          const res = await fetch(`${API}/api/videos/${project.id}/${row.asset_id}`, { method: 'DELETE' });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.detail || `${row.asset_id} 删除失败`);
          removedCount += 1;
        } catch (e) {
          errors.push(e.message || String(e));
        }
      }

      clearSelection();
      await loadLibrary();
      onUpdated && onUpdated();

      // 恢复导航状态（如果实体或分类还存在的话）
      if (savedCategory && categoryFolders.some((x) => x.key === savedCategory)) {
        setAssetExplorerCategory(savedCategory);
      }
      if (savedEntityKey && entityFolders.some((x) => x.key === savedEntityKey)) {
        setAssetExplorerEntityKey(savedEntityKey);
      }

      if (errors.length) {
        const suffix = errors.length > 1 ? `，另有 ${errors.length} 个删除失败` : `，失败原因：${errors[0]}`;
        toast(`已删除 ${removedCount} 个资源${suffix}`, 'error');
      } else {
        toast(`已删除 ${removedCount} 个资源`, 'success');
      }
    } catch (e) {
      toast(`批量删除失败：${e.message || e}`, 'error');
    }

    setBatchBusy(false);
  }

  async function uploadExternalAsset(file, targetFolder) {
    if (!file) return;
    if (!targetFolder?.entityId) return toast('请先进入目标文件夹', 'error');
    setUploading(true);
    try {
      const assetType = targetFolder.category === 'scenes' ? 'M' : 'R';
      const form = new FormData();
      form.append('project_id', project.id);
      form.append('entity_id', targetFolder.entityId);
      form.append('asset_type', assetType);
      form.append('outfit_label', '');
      form.append('source_note', `folder_upload:${targetFolder.entityName || targetFolder.entityId}`);
      form.append('source', 'external_upload');
      form.append('file', file);
      const res = await fetch(`${API}/api/assets/upload`, { method: 'POST', body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '上传失败');
      toast(`上传成功：${data.asset_id || data.filename || ''}`, 'success');
      await loadLibrary();
      setAssetExplorerCategory(targetFolder.category);
      setAssetExplorerEntityKey(targetFolder.key);
      onUpdated && onUpdated();
    } catch (e) {
      toast(`上传失败：${e.message || e}`, 'error');
    }
    setUploading(false);
  }

  const imageAssets = useMemo(() => assetLibraryGetApprovedFlatList(library), [library]);
  const videoAssets = useMemo(
    () => assetLibraryGetVideoFlatList(library, project?.storyboard?.frames),
    [library, project?.storyboard?.frames]
  );
  const allLibraryRows = useMemo(() => [...imageAssets, ...videoAssets], [imageAssets, videoAssets]);
  const approvedTotal = library?.stats?.approved_total ?? imageAssets.length;
  const draftTotal = library?.stats?.draft_total ?? 0;
  const videoCount = library?.stats?.video_total ?? videoAssets.length;

  const searchTokens = useMemo(() => assetLibraryBuildSearchTokens(search), [search]);
  const categoryCounts = useMemo(() => assetLibraryBuildCategoryCounts(allLibraryRows), [allLibraryRows]);
  const filteredAssets = useMemo(
    () => assetLibraryFilterAssets(allLibraryRows, categoryFilter, searchTokens),
    [allLibraryRows, categoryFilter, searchTokens]
  );

  const frameSeqById = useMemo(() => assetLibraryBuildFrameSeqById(project?.storyboard?.frames), [project?.storyboard?.frames]);

  function getAssetFrameHints(asset) {
    return assetLibraryGetFrameHints(asset, frameSeqById);
  }

  const entityFolders = useMemo(() => assetLibraryBuildEntityFolders(filteredAssets, library), [filteredAssets, library]);
  const categoryFolders = useMemo(() => assetLibraryBuildCategoryFolders(entityFolders, library), [entityFolders, library]);
  const visibleCategoryFolders = useMemo(
    () => (categoryFilter === 'all' ? categoryFolders : categoryFolders.filter((x) => x.key === categoryFilter)),
    [categoryFilter, categoryFolders]
  );
  const visibleEntityFolders = useMemo(
    () => assetLibraryGetVisibleEntityFolders(entityFolders, assetExplorerCategory),
    [assetExplorerCategory, entityFolders]
  );

  useEffect(() => {
    if (categoryFilter === 'all') return;
    if (assetExplorerCategory && assetExplorerCategory !== categoryFilter) {
      setAssetExplorerCategory('');
      setAssetExplorerEntityKey('');
    }
  }, [categoryFilter, assetExplorerCategory]);

  useEffect(() => {
    if (!assetExplorerCategory) return;
    const stillExists = categoryFolders.some((x) => x.key === assetExplorerCategory);
    if (!stillExists) {
      setAssetExplorerCategory('');
      setAssetExplorerEntityKey('');
    }
  }, [assetExplorerCategory, categoryFolders]);

  useEffect(() => {
    if (!assetExplorerEntityKey) return;
    const stillExists = entityFolders.some((x) => x.key === assetExplorerEntityKey);
    if (!stillExists) setAssetExplorerEntityKey('');
  }, [assetExplorerEntityKey, entityFolders]);

  const activeCategoryFolder = useMemo(
    () => categoryFolders.find((x) => x.key === assetExplorerCategory) || null,
    [assetExplorerCategory, categoryFolders]
  );

  const activeEntityFolder = useMemo(() => {
    if (!assetExplorerCategory || !assetExplorerEntityKey) return null;
    return entityFolders.find((x) => x.category === assetExplorerCategory && x.key === assetExplorerEntityKey) || null;
  }, [assetExplorerCategory, assetExplorerEntityKey, entityFolders]);

  const primaryWorkbenchAction = useMemo(() => {
    const isVideoMode = assetExplorerCategory === 'videos' || (!assetExplorerCategory && categoryFilter === 'videos');
    if (isVideoMode) {
      return {
        label: '去分镜制作继续生视频',
        onClick: onGoStoryboard || onGoWorkbench,
      };
    }
    return {
      label: '去素材工作台继续生图',
      onClick: onGoWorkbench,
    };
  }, [assetExplorerCategory, categoryFilter, onGoStoryboard, onGoWorkbench]);

  function openCategoryFolder(categoryKey) {
    setAssetExplorerCategory(categoryKey);
    setAssetExplorerEntityKey('');
  }

  function openEntityFolder(entity) {
    if (!entity?.key) return;
    setAssetExplorerCategory(entity.category);
    setAssetExplorerEntityKey(entity.key);
  }

  function resetExplorer() {
    setAssetExplorerCategory('');
    setAssetExplorerEntityKey('');
  }

  function goExplorerBack() {
    if (assetExplorerEntityKey) {
      setAssetExplorerEntityKey('');
      return;
    }
    if (assetExplorerCategory) {
      setAssetExplorerCategory('');
    }
  }

  function toggleEntityFrameHints(key) {
    setEntityFrameHintsOpen((prev) => ({ ...prev, [key]: !(prev[key] ?? false) }));
  }

  function isFrameHintsVisible(entityKey, assetId) {
    const scopedAssetKey = `${entityKey}:${assetId}`;
    if (Object.prototype.hasOwnProperty.call(assetFrameHintsOpen, scopedAssetKey)) {
      return !!assetFrameHintsOpen[scopedAssetKey];
    }
    return !!entityFrameHintsOpen[entityKey];
  }

  function toggleAssetFrameHints(entityKey, assetId) {
    const scopedAssetKey = `${entityKey}:${assetId}`;
    setAssetFrameHintsOpen((prev) => {
      const current = Object.prototype.hasOwnProperty.call(prev, scopedAssetKey)
        ? !!prev[scopedAssetKey]
        : !!entityFrameHintsOpen[entityKey];
      return { ...prev, [scopedAssetKey]: !current };
    });
  }

  function selectAllFiltered() {
    setSelectedMap((prev) => {
      const next = { ...prev };
      filteredAssets.forEach((asset) => {
        if (asset?.asset_id) next[asset.asset_id] = true;
      });
      return next;
    });
  }

  function getEntityFolderCountText(entity) {
    if (entity.category === 'videos') return entity.count > 0 ? `${entity.count}条` : '空文件夹';
    return entity.count > 0 ? `${entity.count}张` : '空文件夹';
  }

  function getEntityFolderSubtitle(entity) {
    if (entity.category === 'characters') return '角色实体文件夹';
    if (entity.category === 'scenes') return '场景实体文件夹';
    return '章节视频文件夹';
  }

  function getLeafEmptyText(entity) {
    if (entity?.category === 'videos') {
      return '该文件夹暂无视频，可前往分镜制作页生成；生成完成后会自动同步到本地目录和这里。';
    }
    return '该文件夹暂无图片，可点击右上角"上传"按钮直接导入，或前往素材工作台生成后批准入库。';
  }

  function getExplorerExplainText() {
    return '资源管理器模式：根目录 → 分类文件夹 → 实体/章节文件夹 → 图片或视频。视频生成完成后会自动同步到本地同名目录。';
  }

  function buildMediaUrl(asset) {
    const raw = String(asset?.preview_url || asset?.url || '').trim();
    if (!raw) return '';
    return raw.startsWith('http') ? raw : `${API}${raw}`;
  }

  const selectedCount = selectedLibraryRows().length;

  return (
    <div>
      <div className="section-header">
        <h2>🗂️ 资产库</h2>
        <div className="section-divider" />
        <span className={`status-badge ${hasAllCharacterAssets(project) ? 'status-done' : 'status-pending'}`}>
          {hasAllCharacterAssets(project) ? '✓ 角色素材齐备' : '○ 仍有角色缺素材'}
        </span>
      </div>

      <div className="card">
        <div className="card-header"><span className="step-num">1</span>资产概览与筛选</div>
        <div className="card-body">
          <div className="asset-library-overview">
            <div className="config-item"><div className="config-label">图片资产</div><div className="config-value">{approvedTotal}</div></div>
            <div className="config-item"><div className="config-label">待筛选草稿</div><div className="config-value">{draftTotal}</div></div>
            <div className="config-item"><div className="config-label">视频资产</div><div className="config-value">{videoCount}</div></div>
          </div>

          <div className="asset-library-controls">
            <div className="asset-library-filter-pills">
              <button
                className={`asset-filter-pill ${categoryFilter === 'all' ? 'active' : ''}`}
                data-testid="asset-filter-all"
                onClick={() => setCategoryFilter('all')}
              >
                全部 {categoryCounts.all}
              </button>
              <button
                className={`asset-filter-pill ${categoryFilter === 'characters' ? 'active' : ''}`}
                data-testid="asset-filter-characters"
                onClick={() => setCategoryFilter('characters')}
              >
                👤 角色 {categoryCounts.characters}
              </button>
              <button
                className={`asset-filter-pill ${categoryFilter === 'scenes' ? 'active' : ''}`}
                data-testid="asset-filter-scenes"
                onClick={() => setCategoryFilter('scenes')}
              >
                🏞️ 场景 {categoryCounts.scenes}
              </button>
              <button
                className={`asset-filter-pill ${categoryFilter === 'videos' ? 'active' : ''}`}
                data-testid="asset-filter-videos"
                onClick={() => setCategoryFilter('videos')}
              >
                🎬 视频 {categoryCounts.videos}
              </button>
            </div>
            <input
              className="asset-library-search"
              data-testid="asset-library-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索：asset_id / 文件名 / 实体名 / 章节 / 分镜 / 模型"
            />
          </div>

          {loading && <div className="loading-bar" />}
        </div>
      </div>

      <div className="card">
        <div className="card-header"><span className="step-num">2</span>资源管理器</div>
        <div className="card-body">
          <div className="asset-library-batch-toolbar">
            <button className="btn btn-ghost btn-sm" disabled={batchBusy} onClick={batchDeleteSelected}>🗑️ 批量删除</button>
            <button className="btn btn-ghost btn-sm" onClick={selectAllFiltered}>☑️ 全选当前筛选</button>
            <button className="btn btn-ghost btn-sm" onClick={clearSelection}>取消选择</button>
            <span className="asset-library-selection-meta">
              已选 {selectedCount} 项 / 当前筛选 {filteredAssets.length} 项
            </span>
          </div>

          {!filteredAssets.length && !visibleCategoryFolders.length && (
            <div className="empty-state asset-library-empty">
              {searchTokens.length || categoryFilter !== 'all'
                ? '没有匹配结果，试试更换关键词或分类'
                : '暂无资源，请先在素材工作台生图或在分镜制作页生成视频'}
            </div>
          )}

          {!!visibleCategoryFolders.length && (
            <div className="asset-folder-root-grid">
              <div className="asset-folder-explain">{getExplorerExplainText()}</div>

              <div className="asset-explorer-toolbar">
                <div className="asset-explorer-breadcrumb">
                  <button className="asset-explorer-crumb" onClick={resetExplorer}>资产库</button>
                  {!!activeCategoryFolder && <span className="asset-explorer-sep">/</span>}
                  {!!activeCategoryFolder && (
                    <button className="asset-explorer-crumb" onClick={() => openCategoryFolder(activeCategoryFolder.key)}>
                      {activeCategoryFolder.label}
                    </button>
                  )}
                  {!!activeEntityFolder && <span className="asset-explorer-sep">/</span>}
                  {!!activeEntityFolder && (
                    <button className="asset-explorer-crumb" onClick={() => openEntityFolder(activeEntityFolder)}>
                      {activeEntityFolder.entityName}
                    </button>
                  )}
                </div>

                <div className="asset-explorer-actions">
                  {!!activeEntityFolder && activeEntityFolder.category !== 'videos' && (
                    <button
                      className="btn btn-primary btn-sm"
                      disabled={uploading}
                      onClick={() => {
                        const input = document.createElement('input');
                        input.type = 'file';
                        input.accept = 'image/*';
                        input.onchange = (e) => uploadExternalAsset(e.target.files?.[0], activeEntityFolder);
                        input.click();
                      }}
                    >
                      {uploading ? '⏳ 上传中...' : `📤 上传到“${activeEntityFolder.entityName}”`}
                    </button>
                  )}
                  <button className="btn btn-ghost btn-sm" onClick={goExplorerBack} disabled={!activeCategoryFolder && !activeEntityFolder}>
                    上一级
                  </button>
                  <button className="btn btn-ghost btn-sm" onClick={primaryWorkbenchAction.onClick}>
                    {primaryWorkbenchAction.label}
                  </button>
                </div>
              </div>

              <div className="asset-explorer-current-path">
                {`当前路径：资产库${activeCategoryFolder ? ` / ${activeCategoryFolder.label}` : ''}${activeEntityFolder ? ` / ${activeEntityFolder.entityName}` : ''}`}
              </div>

              {!activeCategoryFolder && (
                <div className="asset-explorer-folder-grid asset-os-folder-grid">
                  {visibleCategoryFolders.map((category) => (
                    <div
                      key={category.key}
                      className="asset-explorer-folder-card asset-os-folder-card"
                      onDoubleClick={() => openCategoryFolder(category.key)}
                      onClick={() => openCategoryFolder(category.key)}
                    >
                      <div className="os-folder-visual" />
                      <div className="os-folder-title">{category.label}</div>
                      <div className="os-folder-meta">{category.entities.length}个文件夹</div>
                      <div className="os-folder-subtitle">{`${category.assetCount}${category.assetUnit} · ${category.subtitle}`}</div>
                    </div>
                  ))}
                </div>
              )}

              {!!activeCategoryFolder && !activeEntityFolder && (
                <div className="asset-explorer-folder-grid asset-os-folder-grid">
                  {visibleEntityFolders.map((entity) => (
                    <div
                      key={entity.key}
                      className="asset-explorer-folder-card asset-os-folder-card"
                      onDoubleClick={() => openEntityFolder(entity)}
                      onClick={() => openEntityFolder(entity)}
                    >
                      <div className="os-folder-visual" />
                      <div className="os-folder-title">{entity.entityName}</div>
                      <div className="os-folder-meta">{getEntityFolderCountText(entity)}</div>
                      <div className="os-folder-subtitle">{getEntityFolderSubtitle(entity)}</div>
                    </div>
                  ))}
                </div>
              )}

              {!!activeEntityFolder && (
                <>
                  <div className="asset-folder-folder-actions">
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleEntityFrameHints(activeEntityFolder.key);
                      }}
                    >
                      {!!entityFrameHintsOpen[activeEntityFolder.key] ? '隐藏本文件夹分镜标注' : '显示本文件夹分镜标注'}
                    </button>
                  </div>

                  {!activeEntityFolder.assets.length && (
                    <div className="empty-state asset-library-empty" style={{ margin: '20px 0' }}>
                      {getLeafEmptyText(activeEntityFolder)}
                    </div>
                  )}

                  <div className="asset-folder-leaf-grid">
                    {activeEntityFolder.assets.map((asset) => {
                      const mediaSrc = buildMediaUrl(asset);
                      const selected = !!selectedMap[asset.asset_id];
                      const aspectRatio = getAspectRatioStyle(project?.storyboard_settings?.output_aspect || '16:9');
                      const useCount = (asset.used_in_frames || []).length;
                      const frameHints = getAssetFrameHints(asset);
                      const frameHintVisible = isFrameHintsVisible(activeEntityFolder.key, asset.asset_id);
                      const isVideo = asset.category === 'videos';
                      const topRightTag = isVideo
                        ? (asset.downloaded ? '📁 本地已存' : `☁️ ${asset.status_label}`)
                        : (useCount > 0 ? `🔗 ${useCount}次` : '');
                      const sourceText = isVideo
                        ? (asset.filename ? `文件: ${asset.filename}` : (asset.source ? `模型: ${asset.source}` : ''))
                        : (asset.source ? `来源: ${asset.source}` : '');

                      return (
                        <div
                          key={asset.asset_id}
                          data-testid={`asset-card-${asset.asset_id}`}
                          className={`asset-card-grid ${selected ? 'selected' : ''}`}
                          onClick={() => toggleSelect(asset.asset_id, !selected)}
                        >
                          <div className="asset-card-media">
                            {mediaSrc ? (
                              isVideo ? (
                                <video
                                  src={mediaSrc}
                                  className="asset-card-image"
                                  style={{ aspectRatio }}
                                  controls
                                  preload="metadata"
                                  playsInline
                                  onClick={(e) => e.stopPropagation()}
                                  onDoubleClick={(e) => e.stopPropagation()}
                                />
                              ) : (
                                <img
                                  src={mediaSrc}
                                  alt={asset.asset_id}
                                  className="asset-card-image"
                                  style={{ aspectRatio }}
                                  loading="lazy"
                                  decoding="async"
                                />
                              )
                            ) : (
                              <div className="asset-card-empty">
                                {isVideo ? '🎬 无视频' : '📄 无图'}
                              </div>
                            )}

                            <div className="asset-card-check">
                              <input
                                type="checkbox"
                                checked={selected}
                                onChange={(e) => {
                                  e.stopPropagation();
                                  toggleSelect(asset.asset_id, e.target.checked);
                                }}
                              />
                            </div>

                            {!!topRightTag && (
                              <div className="asset-card-use-tag" title={topRightTag}>
                                {topRightTag}
                              </div>
                            )}

                            <div className="asset-card-type-tags">
                              <span className={`asset-card-type-tag ${isVideo ? 'video' : (asset.category === 'characters' ? 'character' : 'scene')}`}>
                                {isVideo ? '🎬 视频' : (asset.category === 'characters' ? '👤 角色' : '🏞️ 场景')}
                              </span>
                              <span className="asset-card-type-tag asset-type">
                                {isVideo ? (asset.source || asset.status_label) : asset.asset_type}
                              </span>
                            </div>
                          </div>

                          <div className="asset-card-meta">
                            <div className="asset-card-id">{asset.asset_id}</div>

                            <div className="asset-card-label">
                              {isVideo ? assetLibraryFormatVideoLabel(asset) : formatApprovedAssetLabel(asset)}
                            </div>

                            <div className="asset-card-entity">
                              {isVideo
                                ? `${asset.entity_name}${asset.frame_sequence ? ` · 分镜 #${asset.frame_sequence}` : ''}`
                                : asset.entity_name}
                            </div>

                            {!!frameHints.length && (
                              <div className="asset-card-frame-hints-wrap">
                                <button
                                  className="asset-card-hints-toggle"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleAssetFrameHints(activeEntityFolder.key, asset.asset_id);
                                  }}
                                >
                                  {frameHintVisible ? '隐藏分镜标注' : '显示分镜标注'}
                                </button>
                                {frameHintVisible && (
                                  <div className="asset-card-frame-hints">
                                    可用分镜：{frameHints.join('、')}
                                  </div>
                                )}
                              </div>
                            )}

                            <div className="asset-card-actions">
                              <button
                                className="btn btn-ghost btn-sm"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  navigator.clipboard.writeText(asset.copy_url || asset.url || '');
                                  toast('URL已复制', 'success');
                                }}
                                style={{ padding: '4px 8px', fontSize: '10px' }}
                              >
                                复制URL
                              </button>

                              <span className="asset-card-source">{sourceText}</span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
