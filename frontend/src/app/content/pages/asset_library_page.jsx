function AssetLibraryPage({ project, toast, onUpdated, onGoWorkbench }) {
  const [library, setLibrary] = useState(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [selectedMap, setSelectedMap] = useState({});
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchGroupLabel, setBatchGroupLabel] = useState('');

  const [uploadEntityId, setUploadEntityId] = useState('');
  const [uploadAssetType, setUploadAssetType] = useState('R');
  const [uploadOutfit, setUploadOutfit] = useState('');
  const [uploadSourceNote, setUploadSourceNote] = useState('');
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    if (!project?.id) return;
    loadLibrary();
  }, [project?.id]);

  useEffect(() => {
    const firstEntity = getAllEntities()[0]?.id || '';
    if (!uploadEntityId && firstEntity) setUploadEntityId(firstEntity);
  }, [library, uploadEntityId]);

  useEffect(() => {
    if (!uploadEntityId) return;
    if (uploadEntityId.startsWith('scene_') && uploadAssetType !== 'M' && uploadAssetType !== 'R') {
      setUploadAssetType('M');
    }
    if (uploadEntityId.startsWith('char_') && uploadAssetType === 'M') {
      setUploadAssetType('R');
    }
  }, [uploadEntityId]);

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

  function getAllEntities() {
    const chars = (library?.characters || []).map(c => ({
      id: c.id,
      name: c.name || c.id,
      category: 'characters',
      label: `角色 · ${c.name || c.id}`,
      approved: c.approved_assets || [],
      sessions: c.generation_sessions || [],
    }));
    const scenes = (library?.scenes || []).map(s => ({
      id: s.id,
      name: s.name || s.id,
      category: 'scenes',
      label: `场景 · ${s.name || s.id}`,
      approved: s.approved_assets || [],
      sessions: s.generation_sessions || [],
    }));
    return [...chars, ...scenes];
  }

  function getAssetTypeOptions(entityId) {
    if (!entityId) return [];
    if (entityId.startsWith('scene_')) {
      return [
        { value: 'M', label: '场景主图(M)' },
        { value: 'R', label: '参考图(R)' },
      ];
    }
    return [
      { value: 'S', label: '设定页(S)' },
      { value: 'O', label: '装扮(O)' },
      { value: 'R', label: '参考图(R)' },
    ];
  }

  function getApprovedFlatList() {
    const rows = [];
    for (const e of getAllEntities()) {
      for (const item of e.approved || []) {
        rows.push({
          ...item,
          entity_id: e.id,
          entity_name: e.name,
          category: e.category,
        });
      }
    }
    return rows;
  }

  function toggleSelect(assetId, checked) {
    setSelectedMap(prev => ({ ...prev, [assetId]: !!checked }));
  }

  function clearSelection() {
    setSelectedMap({});
  }

  function selectedAssetRows() {
    const selected = new Set(Object.entries(selectedMap).filter(([, v]) => !!v).map(([k]) => k));
    return getApprovedFlatList().filter(r => selected.has(r.asset_id));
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

  async function uploadExternalAsset(file) {
    if (!file) return;
    if (!uploadEntityId) return toast('请选择归属实体', 'error');
    setUploading(true);
    try {
      const form = new FormData();
      form.append('project_id', project.id);
      form.append('entity_id', uploadEntityId);
      form.append('asset_type', uploadAssetType);
      form.append('outfit_label', uploadOutfit || '');
      form.append('source_note', uploadSourceNote || '');
      form.append('source', 'external_upload');
      form.append('file', file);
      const res = await fetch(`${API}/api/assets/upload`, { method: 'POST', body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '上传失败');
      toast(`上传成功：${data.asset_id || data.filename || ''}`, 'success');
      await loadLibrary();
      onUpdated && onUpdated();
    } catch (e) {
      toast(`上传失败：${e.message || e}`, 'error');
    }
    setUploading(false);
  }

  const entityList = getAllEntities();

  const approvedTotal = library?.stats?.approved_total ?? getApprovedFlatList().length;
  const draftTotal = library?.stats?.draft_total ?? 0;

  // 获取所有资产的扁平列表
  const allAssets = getApprovedFlatList();

  // 筛选资产
  const searchText = String(search || '').trim();
  const searchTokens = searchText
    .toLowerCase()
    .split(/\s+/)
    .map(token => token.trim())
    .filter(Boolean);
  const categoryCounts = {
    all: allAssets.length,
    characters: allAssets.filter(asset => asset.category === 'characters').length,
    scenes: allAssets.filter(asset => asset.category === 'scenes').length,
  };
  const filteredAssets = allAssets.filter(asset => {
    // 分类筛选
    if (categoryFilter !== 'all' && asset.category !== categoryFilter) return false;

    // 搜索筛选
    if (!searchTokens.length) return true;
    const haystack = [
      asset.entity_name,
      asset.entity_id,
      asset.asset_id,
      asset.filename,
      asset.asset_type,
      asset.outfit_label,
      asset.source,
      asset.source_note,
    ]
      .map(v => String(v || '').toLowerCase())
      .join(' ');
    return searchTokens.every(token => haystack.includes(token));
  });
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
        <div className="card-header"><span className="step-num">1</span>资产概览与上传</div>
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

          <div className="asset-library-upload-panel">
            <div className="asset-library-upload-title">上传外部图片到资产库</div>
            <div className="asset-library-upload-grid">
              <div>
                <div className="vp-label">归属实体</div>
                <select value={uploadEntityId} onChange={e => setUploadEntityId(e.target.value)}>
                  {entityList.map(e => (
                    <option key={e.id} value={e.id}>{e.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <div className="vp-label">素材类型</div>
                <select value={uploadAssetType} onChange={e => setUploadAssetType(e.target.value)}>
                  {getAssetTypeOptions(uploadEntityId).map(opt => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <div className="vp-label">装扮标签（O类型）</div>
                <input value={uploadOutfit} onChange={e => setUploadOutfit(e.target.value)} placeholder="如：校服/便服" />
              </div>
              <div>
                <div className="vp-label">来源备注</div>
                <input value={uploadSourceNote} onChange={e => setUploadSourceNote(e.target.value)} placeholder="如：外部平台生成" />
              </div>
            </div>
            <div className="asset-library-upload-actions">
              <button
                className="btn btn-primary btn-sm"
                disabled={uploading}
                onClick={() => {
                  const input = document.createElement('input');
                  input.type = 'file';
                  input.accept = 'image/*';
                  input.onchange = e => uploadExternalAsset(e.target.files?.[0]);
                  input.click();
                }}
              >
                {uploading ? '⏳ 上传中...' : '📤 上传并入库'}
              </button>
              <button className="btn btn-ghost btn-sm" onClick={onGoWorkbench}>去素材工作台继续生图</button>
            </div>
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
          <div className="asset-library-grid">
            {filteredAssets.map(asset => {
              const imgSrc = String(asset.url || '').startsWith('http') ? asset.url : `${API}${asset.url || ''}`;
              const selected = !!selectedMap[asset.asset_id];
              const aspectRatio = getAspectRatioStyle(project?.storyboard_settings?.output_aspect || '16:9');
              const useCount = (asset.used_in_frames || []).length;

              return (
                <div
                  key={asset.asset_id}
                  data-testid={`asset-card-${asset.asset_id}`}
                  className={`asset-card-grid ${selected ? 'selected' : ''}`}
                  onClick={() => toggleSelect(asset.asset_id, !selected)}
                >
                  {/* 图片区域 */}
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

                    {/* 选择复选框 */}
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

                    {/* 使用次数标签 */}
                    {useCount > 0 && (
                      <div className="asset-card-use-tag" title={`已在 ${useCount} 个分镜位置中被引用`}>
                        🔗 {useCount}次
                      </div>
                    )}

                    {/* 资产类型标签 */}
                    <div className="asset-card-type-tags">
                      <span className={`asset-card-type-tag ${asset.category === 'characters' ? 'character' : 'scene'}`}>
                        {asset.category === 'characters' ? '👤 角色' : '🏞️ 场景'}
                      </span>
                      <span className="asset-card-type-tag asset-type">
                        {asset.asset_type}
                      </span>
                    </div>
                  </div>

                  {/* 信息区域 */}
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
        </div>
      </div>

    </div>
  );
}


