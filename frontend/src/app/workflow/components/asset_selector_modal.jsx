function AssetSelectorModal({
  isOpen,
  title = '从资产库选择',
  assets = [],
  projectId = '',
  category = 'all',
  confirmLoading = false,
  onClose,
  onSelect
}) {
  const [selectedId, setSelectedId] = useState('');
  const [keyword, setKeyword] = useState('');
  const [libraryAssets, setLibraryAssets] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [localCategory, setLocalCategory] = useState(category);
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 60;

  // 跟踪"上一次 isOpen 的值"，确保只在 false→true 跳变时才重置/重载
  const prevIsOpenRef = React.useRef(false);
  // 正在进行中的 fetch 的 abort controller，用于关闭时取消请求
  const abortControllerRef = React.useRef(null);

  // 根据参数决定使用哪种资产源（始终优先用API模式，assets prop仅作兜底）
  const useApiMode = !!projectId;

  // 当prop改变时更新本地状态
  useEffect(() => {
    setLocalCategory(category);
  }, [category]);

  // 只在 isOpen 真正发生 false→true 跳变时重置并加载；关闭时取消请求
  useEffect(() => {
    const wasOpen = prevIsOpenRef.current;
    prevIsOpenRef.current = isOpen;

    if (!isOpen) {
      // 关闭时：取消正在进行中的 fetch，重置选中/搜索/错误状态
      // 注意：不清空 libraryAssets，保留缓存供下次打开时即时显示（减少闪烁）
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      setSelectedId('');
      setKeyword('');
      setLoadError('');
      setPage(1);
      return;
    }

    // isOpen === true，但只在从 false 跳变到 true 时才重载
    if (wasOpen) return; // 已经是打开状态，父组件重渲染，不触发重载

    // 真正的打开事件：重置搜索/分页，但不立即清空图片（避免空白闪烁）
    setSelectedId('');
    setKeyword('');
    setPage(1);

    if (!useApiMode) return;

    // 取消上一次未完成的请求
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;

    async function fetchAssetLibrary() {
      setLoading(true);
      setLoadError('');
      try {
        const res = await fetch(`${API}/api/assets/library/${projectId}`, {
          signal: controller.signal,
        });
        if (!res.ok) throw new Error('加载资产库失败');
        const data = await res.json();

        // 扁平化所有资产
        const allAssets = [];
        for (const char of data.characters || []) {
          for (const asset of char.approved_assets || []) {
            allAssets.push({
              ...asset,
              entity_id: char.id,
              entity_name: char.name,
              category: 'characters',
            });
          }
        }
        for (const scene of data.scenes || []) {
          for (const asset of scene.approved_assets || []) {
            allAssets.push({
              ...asset,
              entity_id: scene.id,
              entity_name: scene.name,
              category: 'scenes',
            });
          }
        }
        setLibraryAssets(allAssets);
      } catch (err) {
        if (err.name === 'AbortError') return; // 正常取消，忽略
        console.error('加载资产库失败:', err);
        setLoadError(err?.message || '加载资产库失败');
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    fetchAssetLibrary();
  }, [isOpen, projectId, useApiMode]);

  // 关键词/分类变化时重置分页（但不重新 fetch）
  useEffect(() => {
    setPage(1);
  }, [keyword, localCategory]);

  // 确定要显示的资产列表
  const sourceAssets = useApiMode ? libraryAssets : assets;
  const orderedSourceAssets = (sourceAssets || [])
    .slice()
    .sort((a, b) => String(b?.approved_at || '').localeCompare(String(a?.approved_at || '')));
  const showCategoryFilter = (() => {
    if (useApiMode) return true;
    const categories = new Set((sourceAssets || []).map(item => item?.category).filter(Boolean));
    return categories.size > 1;
  })();

  if (!isOpen) return null;

  // 筛选逻辑
  const list = orderedSourceAssets.filter(a => {
    // 分类筛选
    if (localCategory !== 'all' && a.category !== localCategory) return false;

    // 关键词搜索
    const k = String(keyword || '').trim();
    if (!k) return true;

    const searchLower = k.toLowerCase();
    return (
      String(a.asset_id || '').toLowerCase().includes(searchLower) ||
      String(a.filename || '').toLowerCase().includes(searchLower) ||
      String(a.entity_name || '').toLowerCase().includes(searchLower) ||
      String(a.entity_id || '').toLowerCase().includes(searchLower)
    );
  });
  const totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  const currentPage = Math.min(Math.max(1, page), totalPages);
  const pageStart = (currentPage - 1) * PAGE_SIZE;
  const visibleList = list.slice(pageStart, pageStart + PAGE_SIZE);
  const selectedItem = orderedSourceAssets.find(item => String(item?.asset_id || '') === String(selectedId || '')) || null;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal asset-selector-modal" data-testid="asset-selector-modal" onClick={e => e.stopPropagation()}>
        <div className="modal-head asset-selector-modal__head">{title}</div>
        <div className="modal-body asset-selector-modal__body">
          <div className="asset-selector-modal__controls">
            {showCategoryFilter && (
              <select
                className="asset-selector-modal__category"
                data-testid="asset-selector-category"
                value={localCategory}
                onChange={e => setLocalCategory(e.target.value)}
              >
                <option value="all">全部分类</option>
                <option value="characters">角色</option>
                <option value="scenes">场景</option>
              </select>
            )}
            <input
              className="asset-selector-modal__search"
              data-testid="asset-selector-search"
              value={keyword}
              onChange={e => setKeyword(e.target.value)}
              placeholder="搜索 asset_id / 文件名 / 实体名"
            />
          </div>
          {loadError && (
            <div className="global-settings-alert" style={{marginBottom:'10px'}}>
              <strong>资产库加载失败</strong>
              <div>{loadError}</div>
            </div>
          )}
          {loading && <div className="loading-bar" style={{marginBottom:'10px'}} />}
          <div className="asset-selector-modal__grid">
            {visibleList.map(item => {
              const src = String(item.url || '').startsWith('http') ? item.url : `${API}${item.url || ''}`;
              const selected = selectedId === item.asset_id;
              return (
                <button
                  key={item.asset_id}
                  data-testid={`asset-selector-card-${item.asset_id}`}
                  onClick={() => setSelectedId(item.asset_id)}
                  className={`asset-selector-modal__card ${selected ? 'is-selected' : ''}`}
                >
                  {item.url ? (
                    <img
                      src={src}
                      alt={item.asset_id}
                      className="asset-selector-modal__thumb"
                      loading="lazy"
                      decoding="async"
                    />
                  ) : (
                    <div className="asset-selector-modal__placeholder">无图</div>
                  )}
                  <div className="asset-selector-modal__meta">
                    <div className="asset-selector-modal__asset-id" title={item.asset_id}>
                      {item.asset_id}
                    </div>
                    {item.entity_name && (
                      <div className="asset-selector-modal__entity" title={item.entity_name}>
                        {item.entity_name}
                      </div>
                    )}
                    <div className="asset-selector-modal__usage" title={`已在 ${(item.used_in_frames || []).length} 个分镜位置中被引用`}>
                      已使用 {(item.used_in_frames || []).length} 次
                    </div>
                  </div>
                </button>
              );
            })}
            {loading ? (
              <div className="asset-selector-modal__empty">
                加载资产中...
              </div>
            ) : !list.length ? (
              <div className="asset-selector-modal__empty">
                {useApiMode ? '暂无资产，请先上传或生成资产' : '没有可选资产'}
              </div>
            ) : null}
          </div>
          {list.length > 0 && (
            <div className="asset-selector-modal__pager">
              <span className="asset-selector-modal__pager-meta">
                共 {list.length} 张 · 第 {currentPage}/{totalPages} 页
              </span>
              <div className="asset-selector-modal__pager-actions">
                <button
                  className="btn btn-ghost btn-sm"
                  disabled={currentPage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  上一页
                </button>
                <button
                  className="btn btn-ghost btn-sm"
                  disabled={currentPage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  下一页
                </button>
              </div>
            </div>
          )}
        </div>
        <div className="modal-foot">
          <button className="btn btn-ghost" data-testid="asset-selector-cancel" onClick={onClose} disabled={confirmLoading}>取消</button>
          <button
            className="btn btn-primary"
            data-testid="asset-selector-confirm"
            disabled={!selectedId || confirmLoading}
            onClick={() => onSelect && onSelect(selectedId, selectedItem)}
          >
            {confirmLoading ? '⏳ 锁定中...' : '确认选择'}
          </button>
        </div>
      </div>
    </div>
  );
}
