function AssetLibraryPage({ project, toast, onUpdated, onGoWorkbench }) {
  const [library, setLibrary] = useState(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [selectedMap, setSelectedMap] = useState({});
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchGroupLabel, setBatchGroupLabel] = useState('');

  const [uploading, setUploading] = useState(false);
  const [entityFrameHintsOpen, setEntityFrameHintsOpen] = useState({});
  const [assetFrameHintsOpen, setAssetFrameHintsOpen] = useState({});
  const [assetExplorerCategory, setAssetExplorerCategory] = useState('');
  const [assetExplorerEntityKey, setAssetExplorerEntityKey] = useState('');

  useEffect(() => {
    if (!project?.id) return;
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
    setSelectedMap(prev => ({ ...prev, [assetId]: !!checked }));
  }

  function clearSelection() {
    setSelectedMap({});
  }

  function selectedAssetRows() {
    const selected = new Set(Object.entries(selectedMap).filter(([, v]) => !!v).map(([k]) => k));
    return allAssets.filter(r => selected.has(r.asset_id));
  }

  async function batchDeleteSelected() {
    const rows = selectedAssetRows();
    if (!rows.length) return toast('请先选择资产', 'error');
    const ok = window.confirm(`确认删除已选的 ${rows.length} 个资产吗？该操作不可撤销。`);
    if (!ok) return;
    setBatchBusy(true);
    try {
      const res = await fetch(`${API}/api/assets/delete`, {
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ project_id: project.id, asset_ids: rows.map(r => r.asset_id) })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '删除失败');
      toast(`已删除 ${data.removed?.length || 0} 个资产`, 'success');
      clearSelection();
      await loadLibrary();
      onUpdated && onUpdated();
    } catch (e) {
      toast(`批量删除失败：${e.message || e}`, 'error');
    }
    setBatchBusy(false);
  }

  async function batchCreateGroup() {
    const rows = selectedAssetRows();
    if (!rows.length) return toast('请先选择资产', 'error');
    const label = (batchGroupLabel || '').trim() || `批量组_${Date.now().toString().slice(-4)}`;
    setBatchBusy(true);
    try {
      const payload = {
        project_id: project.id,
        label,
        layout: rows.length >= 16 ? 'grid_4x4' : (rows.length >= 9 ? 'grid_3x3' : 'horizontal'),
        frames: rows.map((r, idx) => ({ order: idx + 1, asset_id: r.asset_id, note: '' })),
        used_in_frames: [],
      };
      const res = await fetch(`${API}/api/assets/groups/upsert`, {
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '建组失败');
      toast(`资产组已创建：${data.group?.label || label}`, 'success');
      setBatchGroupLabel('');
      await loadLibrary();
    } catch (e) {
      toast(`批量建组失败：${e.message || e}`, 'error');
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

  const allAssets = useMemo(() => assetLibraryGetApprovedFlatList(library), [library]);
  const approvedTotal = library?.stats?.approved_total ?? allAssets.length;
  const draftTotal = library?.stats?.draft_total ?? 0;

  // 筛选资产
  const searchTokens = useMemo(() => assetLibraryBuildSearchTokens(search), [search]);
  const categoryCounts = useMemo(() => assetLibraryBuildCategoryCounts(allAssets), [allAssets]);
  const filteredAssets = useMemo(
    () => assetLibraryFilterAssets(allAssets, categoryFilter, searchTokens),
    [allAssets, categoryFilter, searchTokens]
  );

  const frameSeqById = useMemo(() => {
    return assetLibraryBuildFrameSeqById(project?.storyboard?.frames);
  }, [project?.storyboard?.frames]);

  function getAssetFrameHints(asset) {
    return assetLibraryGetFrameHints(asset, frameSeqById);
  }

  const entityFolders = useMemo(() => {
    return assetLibraryBuildEntityFolders(filteredAssets);
  }, [filteredAssets]);

  const categoryFolders = useMemo(() => {
    return assetLibraryBuildCategoryFolders(entityFolders);
  }, [entityFolders]);

  const visibleEntityFolders = useMemo(() => {
    return assetLibraryGetVisibleEntityFolders(entityFolders, assetExplorerCategory);
  }, [assetExplorerCategory, entityFolders]);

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
    const stillExists = visibleEntityFolders.some((x) => x.key === assetExplorerEntityKey);
    if (!stillExists) setAssetExplorerEntityKey('');
  }, [assetExplorerEntityKey, visibleEntityFolders]);

  const activeCategoryFolder = useMemo(
    () => categoryFolders.find((x) => x.key === assetExplorerCategory) || null,
    [assetExplorerCategory, categoryFolders]
  );

  const activeEntityFolder = useMemo(() => {
    if (!assetExplorerCategory || !assetExplorerEntityKey) return null;
    return (
      entityFolders.find((x) => x.category === assetExplorerCategory && x.key === assetExplorerEntityKey) || null
    );
  }, [assetExplorerCategory, assetExplorerEntityKey, entityFolders]);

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

  const selectedCount = selectedAssetRows().length;

  function selectAllFiltered() {
    setSelectedMap(prev => {
      const next = { ...prev };
      filteredAssets.forEach(asset => {
        if (asset?.asset_id) next[asset.asset_id] = true;
      });
      return next;
    });
  }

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
            <div className="config-item"><div className="config-label">已批准资产</div><div className="config-value">{approvedTotal}</div></div>
            <div className="config-item"><div className="config-label">待筛选草稿</div><div className="config-value">{draftTotal}</div></div>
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
            </div>
            <input
              className="asset-library-search"
              data-testid="asset-library-search"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="搜索：asset_id / 文件名 / 实体名 / 来源（支持多关键词）"
            />
          </div>

          {loading && <div className="loading-bar" />}
        </div>
      </div>

      <div className="card">
        <div className="card-header"><span className="step-num">2</span>单张资产管理</div>
        <div className="card-body">
          <div className="asset-library-batch-toolbar">
            <button className="btn btn-ghost btn-sm" disabled={batchBusy} onClick={batchDeleteSelected}>🗑️ 批量删除</button>
            <button className="btn btn-ghost btn-sm" disabled={batchBusy} onClick={batchCreateGroup}>🧩 批量建组</button>
            <button className="btn btn-ghost btn-sm" onClick={selectAllFiltered}>☑️ 全选当前筛选</button>
            <input
              className="asset-library-batch-input"
              value={batchGroupLabel}
              onChange={e => setBatchGroupLabel(e.target.value)}
              placeholder="资产组名称（可选）"
            />
            <button className="btn btn-ghost btn-sm" onClick={clearSelection}>取消选择</button>
            <span className="asset-library-selection-meta">
              已选 {selectedCount} 项 / 当前筛选 {filteredAssets.length} 项
            </span>
          </div>
          {!filteredAssets.length && (
            <div className="empty-state asset-library-empty">
              {searchTokens.length || categoryFilter !== 'all'
                ? '没有匹配结果，试试更换关键词或分类'
                : '暂无可展示资产'}
            </div>
          )}
          {!!filteredAssets.length && (
            <div className="asset-folder-root-grid">
              <div className="asset-folder-explain">
                资源管理器模式：根目录 → 分类文件夹 → 实体文件夹 → 图片。上传会写入当前打开的实体文件夹。
              </div>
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
                  {!!activeEntityFolder && (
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
                  <button className="btn btn-ghost btn-sm" onClick={onGoWorkbench}>去素材工作台继续生图</button>
                </div>
              </div>
              <div className="asset-explorer-current-path">
                {`当前路径：资产库${activeCategoryFolder ? ` / ${activeCategoryFolder.label}` : ''}${activeEntityFolder ? ` / ${activeEntityFolder.entityName}` : ''}`}
              </div>

              {!activeCategoryFolder && (
                <div className="asset-explorer-folder-grid asset-os-folder-grid">
                  {categoryFolders.map((category) => (
                    <div
                      key={category.key}
                      className="asset-explorer-folder-card asset-os-folder-card"
                      onDoubleClick={() => openCategoryFolder(category.key)}
                      onClick={() => openCategoryFolder(category.key)}
                    >
                      <div className="os-folder-visual" />
                      <div className="os-folder-title">{category.label}</div>
                      <div className="os-folder-meta">{category.entities.length}个文件夹</div>
                      <div className="os-folder-subtitle">{category.assetCount}张图 · {category.subtitle}</div>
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
                      <div className="os-folder-meta">{entity.count}张</div>
                      <div className="os-folder-subtitle">{entity.category === 'characters' ? '角色实体文件夹' : '场景实体文件夹'}</div>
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
                  <div className="asset-folder-leaf-grid">
                    {activeEntityFolder.assets.map((asset) => {
                      const imgSrc = String(asset.url || '').startsWith('http') ? asset.url : `${API}${asset.url || ''}`;
                      const selected = !!selectedMap[asset.asset_id];
                      const aspectRatio = getAspectRatioStyle(project?.storyboard_settings?.output_aspect || '16:9');
                      const useCount = (asset.used_in_frames || []).length;
                      const frameHints = getAssetFrameHints(asset);
                      const frameHintVisible = isFrameHintsVisible(activeEntityFolder.key, asset.asset_id);

                      return (
                        <div
                          key={asset.asset_id}
                          data-testid={`asset-card-${asset.asset_id}`}
                          className={`asset-card-grid ${selected ? 'selected' : ''}`}
                          onClick={() => toggleSelect(asset.asset_id, !selected)}
                        >
                          <div className="asset-card-media">
                            {asset.url ? (
                              <img
                                src={imgSrc}
                                alt={asset.asset_id}
                                className="asset-card-image"
                                style={{ aspectRatio }}
                                loading="lazy"
                                decoding="async"
                              />
                            ) : (
                              <div className="asset-card-empty">
                                📄 无图
                              </div>
                            )}

                            <div className="asset-card-check">
                              <input
                                type="checkbox"
                                checked={selected}
                                onChange={e => {
                                  e.stopPropagation();
                                  toggleSelect(asset.asset_id, e.target.checked);
                                }}
                              />
                            </div>

                            {useCount > 0 && (
                              <div className="asset-card-use-tag" title={`已在 ${useCount} 个分镜位置中被引用`}>
                                🔗 {useCount}次
                              </div>
                            )}

                            <div className="asset-card-type-tags">
                              <span className={`asset-card-type-tag ${asset.category === 'characters' ? 'character' : 'scene'}`}>
                                {asset.category === 'characters' ? '👤 角色' : '🏞️ 场景'}
                              </span>
                              <span className="asset-card-type-tag asset-type">
                                {asset.asset_type}
                              </span>
                            </div>
                          </div>

                          <div className="asset-card-meta">
                            <div className="asset-card-id">
                              {asset.asset_id}
                            </div>

                            <div className="asset-card-label">
                              {formatApprovedAssetLabel(asset)}
                            </div>

                            <div className="asset-card-entity">
                              {asset.entity_name}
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
                                  navigator.clipboard.writeText(asset.url || '');
                                  toast('URL已复制', 'success');
                                }}
                                style={{ padding: '4px 8px', fontSize: '10px' }}
                              >
                                复制URL
                              </button>

                              <span className="asset-card-source">
                                {asset.source ? `来源: ${asset.source}` : ''}
                              </span>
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
