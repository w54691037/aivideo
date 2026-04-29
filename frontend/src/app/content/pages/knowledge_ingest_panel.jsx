/**
 * 知识库快速入库面板：支持文字/链接/截图三种模式入库到知识桥（Knowledge Bridge）。
 * 由 KnowledgeBasePage 内嵌使用。
 */

function QuickIngestPanel({ project, toast, bridgeEnabled }) {
  const [mode, setMode] = useState('text');
  const [ingesting, setIngesting] = useState(false);
  const [lastResult, setLastResult] = useState(null);

  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [url, setUrl] = useState('');
  const [file, setFile] = useState(null);
  const [note, setNote] = useState('');
  const [showMeta, setShowMeta] = useState(false);
  const [workflow, setWorkflow] = useState('image');
  const [knowledgeType, setKnowledgeType] = useState('general');
  const [tags, setTags] = useState('');

  const fileInputRef = React.useRef(null);

  const WORKFLOW_OPTIONS = [
    { value: 'image', label: '图片生成' },
    { value: 'video', label: '视频生成' },
    { value: 'general', label: '通用' },
  ];
  const TYPE_OPTIONS = [
    { value: 'general', label: '通用' },
    { value: 'style', label: '画风' },
    { value: 'shot', label: '镜头' },
    { value: 'scene', label: '场景' },
    { value: 'character', label: '角色' },
    { value: 'rule', label: '规则' },
  ];

  function reset() {
    setTitle('');
    setText('');
    setUrl('');
    setFile(null);
    setNote('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  async function submit() {
    if (!project?.id || !bridgeEnabled) return toast('知识库桥接未启用', 'error');
    setIngesting(true);
    setLastResult(null);
    try {
      let res;
      const parsedTags = tags.split(/[，,]/).map(t => t.trim()).filter(Boolean);
      if (mode === 'text') {
        if (!text.trim()) throw new Error('请输入要入库的内容');
        res = await fetch(`${API}/api/knowledge-bridge/ingest/text/${project.id}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title, content: text, note, workflow, knowledge_type: knowledgeType, tags: parsedTags }),
        });
      } else if (mode === 'url') {
        if (!url.trim()) throw new Error('请输入链接');
        res = await fetch(`${API}/api/knowledge-bridge/ingest/url/${project.id}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: url.trim(), note, workflow, knowledge_type: knowledgeType, tags: parsedTags }),
        });
      } else {
        if (!file) throw new Error('请选择截图或图片');
        const form = new FormData();
        form.append('file', file);
        form.append('title', title);
        form.append('note', note);
        form.append('workflow', workflow);
        form.append('knowledge_type', knowledgeType);
        form.append('tags', parsedTags.join(','));
        res = await fetch(`${API}/api/knowledge-bridge/ingest/image/${project.id}`, { method: 'POST', body: form });
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '入库失败');
      setLastResult({ ok: true, title: data.title || data.entry_id || '已入库' });
      toast(`入库成功：${data.title || data.entry_id}`, 'success');
      reset();
    } catch (e) {
      setLastResult({ ok: false, msg: e.message || String(e) });
      toast(`入库失败：${e.message || e}`, 'error');
    }
    setIngesting(false);
  }

  const canSubmit = !ingesting && (
    (mode === 'text' && text.trim()) ||
    (mode === 'url' && url.trim()) ||
    (mode === 'image' && !!file)
  );

  const TABS = [
    { key: 'text', icon: '📝', label: '文字' },
    { key: 'url', icon: '🔗', label: '链接' },
    { key: 'image', icon: '🖼️', label: '截图' },
  ];

  return (
    <div className="qi-panel">
      <div className="qi-tabs">
        {TABS.map(tab => (
          <button
            key={tab.key}
            className={`qi-tab ${mode === tab.key ? 'active' : ''}`}
            onClick={() => setMode(tab.key)}
            type="button"
          >
            {tab.icon} {tab.label}
          </button>
        ))}
      </div>

      <div className="qi-body">
        {mode === 'text' && (
          <textarea
            className="qi-textarea"
            value={text}
            onChange={e => setText(e.target.value)}
            placeholder="把笔记、提示词经验、规则、参考内容直接粘贴进来，系统会自动分块入库"
            rows={7}
            autoFocus
          />
        )}
        {mode === 'url' && (
          <input
            className="qi-url-input"
            value={url}
            onChange={e => setUrl(e.target.value)}
            placeholder="https://example.com/article"
            type="url"
            autoFocus
          />
        )}
        {mode === 'image' && (
          <div
            className={`qi-drop-zone ${file ? 'has-file' : ''}`}
            onClick={() => fileInputRef.current?.click()}
            onDragOver={e => e.preventDefault()}
            onDrop={e => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) setFile(f); }}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={e => setFile(e.target.files?.[0] || null)}
            />
            {file ? (
              <div className="qi-file-preview">
                <img src={URL.createObjectURL(file)} alt="preview" className="qi-file-thumb" />
                <div className="qi-file-info">
                  <div className="qi-file-name">{file.name}</div>
                  <div className="qi-file-size">{(file.size / 1024).toFixed(1)} KB</div>
                  <button className="btn btn-ghost btn-xs" onClick={e => { e.stopPropagation(); setFile(null); if (fileInputRef.current) fileInputRef.current.value = ''; }} type="button">✕ 移除</button>
                </div>
              </div>
            ) : (
              <div className="qi-drop-hint">
                <div className="qi-drop-icon">📸</div>
                <div>点击选择或拖拽截图到这里</div>
                <div className="qi-drop-sub">支持 PNG / JPG / WEBP，服务端会 OCR 提取文字</div>
              </div>
            )}
          </div>
        )}

        <input
          className="qi-note-input"
          value={note}
          onChange={e => setNote(e.target.value)}
          placeholder="备注（可选）：补充用途或上下文"
        />

        <button className="qi-meta-toggle" onClick={() => setShowMeta(v => !v)} type="button">
          {showMeta ? '▲ 收起分类标签' : '▼ 展开分类标签'}
        </button>
        {showMeta && (
          <div className="qi-meta-grid">
            <div>
              <div className="vp-label">标题</div>
              <input value={title} onChange={e => setTitle(e.target.value)} placeholder="留空自动提取" />
            </div>
            <div>
              <div className="vp-label">工作流</div>
              <select value={workflow} onChange={e => setWorkflow(e.target.value)}>
                {WORKFLOW_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
            <div>
              <div className="vp-label">知识类型</div>
              <select value={knowledgeType} onChange={e => setKnowledgeType(e.target.value)}>
                {TYPE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
            <div>
              <div className="vp-label">标签</div>
              <input value={tags} onChange={e => setTags(e.target.value)} placeholder="写实, 镜头, 雨夜（逗号分隔）" />
            </div>
          </div>
        )}

        <div className="qi-actions">
          {lastResult && (
            <span className={`qi-result-badge ${lastResult.ok ? 'ok' : 'err'}`}>
              {lastResult.ok ? `✓ ${lastResult.title}` : `✗ ${lastResult.msg}`}
            </span>
          )}
          <button
            className="btn btn-primary"
            onClick={submit}
            disabled={!canSubmit}
            type="button"
          >
            {ingesting ? '⏳ 入库中...' : '入库'}
          </button>
        </div>
      </div>
    </div>
  );
}
