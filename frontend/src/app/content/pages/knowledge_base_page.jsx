function KnowledgeBasePage({ project, toast, onGoGlobalSettings }) {
  const bridgeConfig = project?.global_settings?.knowledge_bridge || {};
  const bridgeEnabled = !!bridgeConfig.enabled;

  const [health, setHealth] = useState(null);
  const [loading, setLoading] = useState(false);
  const [semanticBusy, setSemanticBusy] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [reindexing, setReindexing] = useState(false);

  const [query, setQuery] = useState('');
  const [workflow, setWorkflow] = useState('');
  const [knowledgeType, setKnowledgeType] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [resultMode, setResultMode] = useState('browse');
  const [resultBackend, setResultBackend] = useState('');

  const [entries, setEntries] = useState([]);
  const [total, setTotal] = useState(0);
  const [selectedId, setSelectedId] = useState('');
  const [selectedEntry, setSelectedEntry] = useState(null);
  const [draft, setDraft] = useState(null);

  function parseTags(raw) {
    return String(raw || '')
      .split(/[，,]/)
      .map(item => item.trim())
      .filter(Boolean);
  }

  function scopeLabel(scope) {
    const value = String(scope || '').trim();
    if (!value) return '共享';
    if (value === project?.id) return '当前项目';
    return `项目:${value.slice(0, 8)}`;
  }

  function formatTime(value) {
    const text = String(value || '').trim();
    if (!text) return '未记录';
    return text.replace('T', ' ');
  }

  function buildDraft(entry) {
    return {
      title: String(entry?.title || ''),
      workflow: String(entry?.workflow || ''),
      knowledge_type: String(entry?.knowledge_type || ''),
      source_name: String(entry?.source_name || ''),
      source_ref: String(entry?.source_ref || ''),
      project_scope: String(entry?.project_scope || ''),
      tags_text: Array.isArray(entry?.tags) ? entry.tags.join(', ') : '',
      content: String(entry?.content || ''),
      metadata_text: JSON.stringify(entry?.metadata || {}, null, 2),
    };
  }

  async function loadHealth() {
    if (!project?.id || !bridgeEnabled) return;
    try {
      const res = await fetch(`${API}/api/knowledge-bridge/health/${project.id}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '知识库服务不可用');
      setHealth(data);
    } catch (e) {
      setHealth(null);
      toast(`知识库状态读取失败：${e.message || e}`, 'error');
    }
  }

  async function loadEntries(nextFilters = null) {
    if (!project?.id || !bridgeEnabled) return;
    const filters = nextFilters || {
      query,
      workflow,
      knowledgeType,
      tagsText,
    };
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (String(filters.query || '').trim()) params.set('search', String(filters.query || '').trim());
      if (String(filters.workflow || '').trim()) params.set('workflow', String(filters.workflow || '').trim());
      if (String(filters.knowledgeType || '').trim()) params.set('knowledge_type', String(filters.knowledgeType || '').trim());
      const tags = parseTags(filters.tagsText);
      if (tags.length) params.set('tags', tags.join(','));
      params.set('page', '1');
      params.set('page_size', '200');
      const res = await fetch(`${API}/api/knowledge-bridge/entries/${project.id}?${params.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '知识库列表读取失败');
      setResultMode('browse');
      setResultBackend('');
      setEntries(Array.isArray(data.items) ? data.items : []);
      setTotal(Number(data.total || 0));
    } catch (e) {
      toast(`知识库列表加载失败：${e.message || e}`, 'error');
      setEntries([]);
      setTotal(0);
    }
    setLoading(false);
  }

  async function runSemanticSearch() {
    if (!project?.id || !bridgeEnabled) return;
    if (!query.trim()) {
      toast('请输入检索词', 'error');
      return;
    }
    setSemanticBusy(true);
    try {
      const res = await fetch(`${API}/api/knowledge-bridge/search/${project.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: query.trim(),
          workflow: workflow.trim(),
          knowledge_type: knowledgeType.trim(),
          tags: parseTags(tagsText),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '语义检索失败');
      const items = Array.isArray(data.items) ? data.items : [];
      setResultMode('semantic');
      setResultBackend(String(data.search_backend || 'qmd'));
      setEntries(items.map(item => ({
        id: item.entry_id,
        title: item.title || '未命名条目',
        summary: item.summary || item.snippet || '',
        snippet: item.snippet || item.summary || '',
        source_type: item.source_type || '',
        source_name: item.source_name || '',
        source_ref: item.source_ref || '',
        workflow: item.workflow || '',
        knowledge_type: item.knowledge_type || '',
        project_scope: item.project_scope || '',
        tags: Array.isArray(item.tags) ? item.tags : [],
        score: Number(item.score || 0),
        created_at: '',
        updated_at: '',
      })));
      setTotal(items.length);
      if (!items.length) toast('未检索到匹配条目', 'info');
    } catch (e) {
      toast(`语义检索失败：${e.message || e}`, 'error');
    }
    setSemanticBusy(false);
  }

  async function openEntry(entryId) {
    if (!entryId || !project?.id || !bridgeEnabled) return;
    setSelectedId(entryId);
    setDetailLoading(true);
    try {
      const res = await fetch(`${API}/api/knowledge-bridge/entries/${project.id}/${entryId}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '知识条目读取失败');
      setSelectedEntry(data);
      setDraft(buildDraft(data));
    } catch (e) {
      toast(`知识条目读取失败：${e.message || e}`, 'error');
      setSelectedEntry(null);
      setDraft(null);
    }
    setDetailLoading(false);
  }

  async function saveEntry() {
    if (!selectedEntry?.id || !draft || !project?.id) return;
    if (!String(draft.content || '').trim()) {
      toast('内容不能为空', 'error');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`${API}/api/knowledge-bridge/entries/${project.id}/${selectedEntry.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: String(draft.title || '').trim(),
          content: draft.content,
          source_name: String(draft.source_name || '').trim(),
          source_ref: String(draft.source_ref || '').trim(),
          workflow: String(draft.workflow || '').trim(),
          knowledge_type: String(draft.knowledge_type || '').trim(),
          project_scope: String(draft.project_scope || '').trim(),
          tags: parseTags(draft.tags_text),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '知识条目保存失败');
      const nextEntry = data.entry || null;
      if (nextEntry) {
        setSelectedEntry(nextEntry);
        setDraft(buildDraft(nextEntry));
      }
      toast('知识条目已保存', 'success');
      await loadHealth();
      if (resultMode === 'semantic' && query.trim()) {
        await runSemanticSearch();
      } else {
        await loadEntries();
      }
    } catch (e) {
      toast(`知识条目保存失败：${e.message || e}`, 'error');
    }
    setSaving(false);
  }

  async function deleteEntry() {
    if (!selectedEntry?.id || !project?.id) return;
    const ok = window.confirm(`确认删除知识条目「${selectedEntry.title || selectedEntry.id}」吗？此操作不可撤销。`);
    if (!ok) return;
    setDeleting(true);
    try {
      const res = await fetch(`${API}/api/knowledge-bridge/entries/${project.id}/${selectedEntry.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '知识条目删除失败');
      toast('知识条目已删除', 'success');
      setSelectedId('');
      setSelectedEntry(null);
      setDraft(null);
      await loadHealth();
      await loadEntries();
    } catch (e) {
      toast(`知识条目删除失败：${e.message || e}`, 'error');
    }
    setDeleting(false);
  }

  async function reindexEntries() {
    if (!project?.id || !bridgeEnabled) return;
    setReindexing(true);
    try {
      const res = await fetch(`${API}/api/knowledge-bridge/reindex/${project.id}`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '重建索引失败');
      toast(`重建完成：${data.reindexed_entries || 0} 条`, 'success');
      await loadHealth();
      if (resultMode === 'semantic' && query.trim()) {
        await runSemanticSearch();
      } else {
        await loadEntries();
      }
    } catch (e) {
      toast(`重建索引失败：${e.message || e}`, 'error');
    }
    setReindexing(false);
  }

  useEffect(() => {
    setQuery('');
    setWorkflow('');
    setKnowledgeType('');
    setTagsText('');
    setEntries([]);
    setTotal(0);
    setSelectedId('');
    setSelectedEntry(null);
    setDraft(null);
    setHealth(null);
    if (!project?.id || !bridgeEnabled) return;
    loadHealth();
    loadEntries({ query: '', workflow: '', knowledgeType: '', tagsText: '' });
  }, [project?.id, bridgeEnabled]);

  useEffect(() => {
    if (!entries.length) {
      setSelectedId('');
      setSelectedEntry(null);
      setDraft(null);
      return;
    }
    if (selectedId && entries.some(item => item.id === selectedId)) return;
    openEntry(entries[0].id);
  }, [entries]);

  if (!bridgeEnabled) {
    return (
      <div className="empty-state" style={{ paddingTop: '100px' }}>
        <div className="empty-icon">📚</div>
        <h3>知识库桥接还没启用</h3>
        <p style={{ maxWidth: '560px', margin: '0 auto 18px' }}>
          先到全局设定里打开知识库桥接，再回来管理条目、重打标签和重建索引。
        </p>
        <button className="btn btn-primary" onClick={onGoGlobalSettings}>去全局设定</button>
      </div>
    );
  }

  return (
    <div className="kb-shell">
      <div className="kb-top-row">
        <div className="card kb-ingest-card">
          <div className="card-header">快速入库</div>
          <div className="card-body" style={{padding:'12px'}}>
            <QuickIngestPanel project={project} toast={toast} bridgeEnabled={bridgeEnabled} />
          </div>
        </div>

        <div className="card kb-status-card">
          <div className="card-header">知识库状态</div>
          <div className="card-body">
            <div className="kb-overview-grid">
              <div className="kb-stat-card">
                <div className="kb-stat-label">当前列表</div>
                <div className="kb-stat-value">{total}</div>
                <div className="kb-stat-meta">{resultMode === 'semantic' ? '语义检索结果' : '列表结果'}</div>
              </div>
              <div className="kb-stat-card">
                <div className="kb-stat-label">服务总条目</div>
                <div className="kb-stat-value">{health?.service?.entries ?? '—'}</div>
                <div className="kb-stat-meta">分块 {health?.service?.chunks ?? '—'}</div>
              </div>
              <div className="kb-stat-card">
                <div className="kb-stat-label">索引引擎</div>
                <div className="kb-stat-value">{String(health?.service?.qmd_available ? 'QMD' : 'SQLite')}</div>
                <div className="kb-stat-meta">{health?.service?.qmd_collection || '—'}</div>
              </div>
              <div className="kb-stat-card">
                <div className="kb-stat-label">作用域</div>
                <div className="kb-stat-value">{bridgeConfig.project_scope_mode === 'project' ? '项目隔离' : '共享库'}</div>
                <div className="kb-stat-meta">{bridgeConfig.base_url || 'http://127.0.0.1:8765'}</div>
              </div>
            </div>
            <div className="global-settings-actions" style={{ marginTop: '14px' }}>
              <button className="btn btn-ghost" onClick={loadHealth}>刷新状态</button>
              <button className="btn btn-ghost" onClick={loadEntries} disabled={loading}>刷新列表</button>
              <button className="btn btn-primary" onClick={reindexEntries} disabled={reindexing}>
                {reindexing ? '重建中...' : '重建索引'}
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header"><span className="step-num">2</span>列表与检索</div>
        <div className="card-body">
          <div className="kb-toolbar-row">
            <div className="kb-field">
              <div className="vp-label">关键词</div>
              <input value={query} onChange={e => setQuery(e.target.value)} placeholder="标题、内容、标签，或语义问题" />
            </div>
            <div className="kb-field">
              <div className="vp-label">工作流</div>
              <input value={workflow} onChange={e => setWorkflow(e.target.value)} placeholder="image / video / general" />
            </div>
            <div className="kb-field">
              <div className="vp-label">知识类型</div>
              <input value={knowledgeType} onChange={e => setKnowledgeType(e.target.value)} placeholder="style / shot / scene" />
            </div>
            <div className="kb-field">
              <div className="vp-label">标签</div>
              <input value={tagsText} onChange={e => setTagsText(e.target.value)} placeholder="写实, 镜头, 雨夜" />
            </div>
          </div>
          <div className="global-settings-actions" style={{ marginTop: '12px' }}>
            <button className="btn btn-primary" onClick={loadEntries} disabled={loading}>
              {loading ? '筛选中...' : '筛选列表'}
            </button>
            <button className="btn btn-ghost" onClick={runSemanticSearch} disabled={semanticBusy}>
              {semanticBusy ? '检索中...' : 'QMD 语义检索'}
            </button>
            <button
              className="btn btn-ghost"
              onClick={() => {
                setQuery('');
                setWorkflow('');
                setKnowledgeType('');
                setTagsText('');
                setResultMode('browse');
                setResultBackend('');
                loadEntries({ query: '', workflow: '', knowledgeType: '', tagsText: '' });
              }}
            >
              清空条件
            </button>
            <span className="global-settings-meta">
              当前模式：{resultMode === 'semantic' ? `语义检索 / ${resultBackend || 'QMD'}` : '列表筛选'}
            </span>
          </div>
        </div>
      </div>

      <div className="kb-layout">
        <div className="card">
          <div className="card-header"><span className="step-num">3</span>条目列表</div>
          <div className="card-body">
            <div className="kb-list-pane">
              {!entries.length ? (
                <div className="kb-empty-panel">当前条件下没有条目。</div>
              ) : entries.map(item => {
                const active = item.id === selectedId;
                return (
                  <button key={item.id} className={`kb-entry-card ${active ? 'active' : ''}`} onClick={() => openEntry(item.id)}>
                    <div className="kb-entry-top">
                      <div className="kb-entry-title">{item.title || '未命名条目'}</div>
                      {typeof item.score === 'number' && !!item.score && (
                        <span className="kb-badge accent">分数 {item.score.toFixed(2)}</span>
                      )}
                    </div>
                    <div className="kb-badges">
                      <span className="kb-badge">{item.workflow || 'general'}</span>
                      <span className="kb-badge">{item.knowledge_type || 'general'}</span>
                      <span className="kb-badge">{scopeLabel(item.project_scope)}</span>
                      <span className="kb-badge">{item.source_type || 'text'}</span>
                    </div>
                    <div className="kb-entry-snippet">{item.snippet || item.summary || '无摘要'}</div>
                    {!!(item.tags || []).length && (
                      <div className="kb-badges">
                        {(item.tags || []).slice(0, 6).map(tag => (
                          <span key={`${item.id}-${tag}`} className="kb-badge subtle">#{tag}</span>
                        ))}
                      </div>
                    )}
                    <div className="kb-entry-footer">
                      <span>{item.content_length ? `${item.content_length} 字` : '详细内容见右侧'}</span>
                      <span>{formatTime(item.updated_at)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-header"><span className="step-num">4</span>编辑与维护</div>
          <div className="card-body">
            {detailLoading ? (
              <div className="kb-empty-panel">条目读取中...</div>
            ) : !selectedEntry || !draft ? (
              <div className="kb-empty-panel">从左侧选择一个知识条目开始编辑。</div>
            ) : (
              <>
                <div className="kb-editor-grid">
                  <div>
                    <div className="vp-label">标题</div>
                    <input value={draft.title} onChange={e => setDraft(prev => ({ ...prev, title: e.target.value }))} />
                  </div>
                  <div>
                    <div className="vp-label">工作流</div>
                    <input value={draft.workflow} onChange={e => setDraft(prev => ({ ...prev, workflow: e.target.value }))} placeholder="image / video / general" />
                  </div>
                  <div>
                    <div className="vp-label">知识类型</div>
                    <input value={draft.knowledge_type} onChange={e => setDraft(prev => ({ ...prev, knowledge_type: e.target.value }))} placeholder="style / shot / scene" />
                  </div>
                  <div>
                    <div className="vp-label">项目作用域</div>
                    <input value={draft.project_scope} onChange={e => setDraft(prev => ({ ...prev, project_scope: e.target.value }))} placeholder="留空表示共享知识库" />
                  </div>
                  <div>
                    <div className="vp-label">来源名称</div>
                    <input value={draft.source_name} onChange={e => setDraft(prev => ({ ...prev, source_name: e.target.value }))} />
                  </div>
                  <div>
                    <div className="vp-label">来源引用</div>
                    <input value={draft.source_ref} onChange={e => setDraft(prev => ({ ...prev, source_ref: e.target.value }))} />
                  </div>
                </div>

                <div style={{ marginTop: '12px' }}>
                  <div className="vp-label">标签</div>
                  <input value={draft.tags_text} onChange={e => setDraft(prev => ({ ...prev, tags_text: e.target.value }))} placeholder="逗号分隔，保存时会自动重打标签" />
                </div>

                <div style={{ marginTop: '12px' }}>
                  <div className="vp-label">内容</div>
                  <textarea
                    className="kb-textarea-lg"
                    value={draft.content}
                    onChange={e => setDraft(prev => ({ ...prev, content: e.target.value }))}
                    placeholder="知识正文"
                  />
                </div>

                <div className="kb-meta-grid">
                  <div className="kb-meta-box">
                    <div className="kb-meta-title">条目信息</div>
                    <div className="kb-meta-line">ID：{selectedEntry.id}</div>
                    <div className="kb-meta-line">来源类型：{selectedEntry.source_type || 'text'}</div>
                    <div className="kb-meta-line">创建时间：{formatTime(selectedEntry.created_at)}</div>
                    <div className="kb-meta-line">更新时间：{formatTime(selectedEntry.updated_at)}</div>
                  </div>
                  <div className="kb-meta-box">
                    <div className="kb-meta-title">元数据</div>
                    <pre className="kb-json-box">{draft.metadata_text}</pre>
                  </div>
                </div>

                <div className="global-settings-actions" style={{ marginTop: '16px' }}>
                  <button className="btn btn-primary" onClick={saveEntry} disabled={saving}>
                    {saving ? '保存中...' : '保存修改'}
                  </button>
                  <button className="btn btn-ghost" onClick={() => setDraft(buildDraft(selectedEntry))} disabled={saving || deleting}>
                    放弃未保存修改
                  </button>
                  <button className="btn btn-ghost" onClick={deleteEntry} disabled={deleting || saving}>
                    {deleting ? '删除中...' : '删除条目'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
