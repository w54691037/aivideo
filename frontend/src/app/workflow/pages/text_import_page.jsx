function TextImportPage({ project, apiKey, toast, onUpdated, onGoStory, onCreated }) {
  const [uploading, setUploading] = useState(false);
  const [uploadMode, setUploadMode] = useState('replace');
  const hasStory = !!(project?.story?.chapters?.length);

  async function resolveModelConfig() {
    const tryRead = async (pid) => {
      try {
        const res = await fetch(`${API}/api/settings/${pid}`);
        if (!res.ok) return null;
        const data = await res.json();
        const gs = data?.global_settings || {};
        const keys = gs.api_keys || {};
        const key = keys.text || keys.deepseek || keys.openai || keys.anthropic || keys.claude || keys.gemini || keys.doubao || '';
        const modelName = gs.ai_model?.story_model || '';
        const baseUrl = gs.ai_model?.text_base_url || '';
        if (key.trim()) return { apiKey: key.trim(), modelName: modelName.trim(), baseUrl: baseUrl.trim() };
      } catch { /* ignore */ }
      return null;
    };

    const cached = localStorage.getItem('manga_text_api_key');
    let resolvedKey = (cached && cached.trim()) ? cached.trim() : (apiKey && apiKey.trim() ? apiKey.trim() : '');

    let modelName = '';
    let baseUrl = '';

    if (project?.id) {
      const cfg = await tryRead(project.id);
      if (cfg) { resolvedKey = resolvedKey || cfg.apiKey; modelName = cfg.modelName; baseUrl = cfg.baseUrl; }
    }
    if (!resolvedKey || !modelName) {
      try {
        const listRes = await fetch(`${API}/api/projects`);
        if (listRes.ok) {
          const listData = await listRes.json();
          for (const p of (listData.projects || [])) {
            if (!p.id) continue;
            const cfg = await tryRead(p.id);
            if (cfg) {
              resolvedKey = resolvedKey || cfg.apiKey;
              modelName = modelName || cfg.modelName;
              baseUrl = baseUrl || cfg.baseUrl;
              if (resolvedKey && modelName) break;
            }
          }
        }
      } catch { /* ignore */ }
    }
    if (resolvedKey) localStorage.setItem('manga_text_api_key', resolvedKey);
    return { apiKey: resolvedKey, modelName, baseUrl };
  }

  const handleFileUpload = async (file) => {
    if (!file) return;
    if (!project?.id) {
      toast('请先在左侧选择或创建一个项目', 'error');
      return;
    }
    const { apiKey: resolvedKey, modelName, baseUrl } = await resolveModelConfig();
    if (!resolvedKey) {
      toast('请先在「模型配置」中填写文本模型 API Key', 'error');
      return;
    }
    setUploading(true);
    const formData = new FormData();
    formData.append('file', file);
    formData.append('api_key', resolvedKey);
    if (project?.id) formData.append('project_id', project.id);
    if (modelName) formData.append('model_name', modelName);
    if (baseUrl) formData.append('base_url', baseUrl);
    formData.append('upload_mode', uploadMode);
    try {
      const res = await fetch(`${API}/api/story/upload-script`, {
        method: 'POST',
        body: formData,
      });
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      if (uploadMode === 'append') {
        toast(`追加成功：新增 ${data.added_count} 章，跳过重复 ${data.skipped_count} 章，共 ${data.chapter_count} 章`, 'success');
      } else {
        toast(`剧本上传成功，共 ${data.chapter_count} 章`, 'success');
      }
      if (onUpdated) onUpdated();
    } catch (e) {
      toast('上传失败: ' + e.message, 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const files = e.dataTransfer.files;
    if (files.length > 0) {
      handleFileUpload(files[0]);
    }
  };

  const handleFileInput = (e) => {
    const file = e.target.files[0];
    if (file) handleFileUpload(file);
  };

  return (
    <div className="page">
      <div className="section-header">
        <h2>📄 文本导入</h2>
        <div className="section-divider" />
        <span className="status-badge status-done">支持 .txt .pdf .docx 格式</span>
      </div>

      <div className="card">
        <div className="card-header"><span className="step-num">1</span>上传剧本文件</div>
        <div className="card-body">
          {/* 上传模式选择 */}
          {hasStory && (
            <div style={{ display: 'flex', gap: '10px', marginBottom: '14px', flexWrap: 'wrap' }}>
              <div
                onClick={() => setUploadMode('replace')}
                style={{
                  flex: '1', minWidth: '140px', border: '2px solid', borderRadius: '10px',
                  padding: '12px 14px', cursor: 'pointer', transition: 'all 0.15s',
                  background: 'var(--color-bg-card, #1e1e2e)',
                  borderColor: uploadMode === 'replace' ? 'var(--color-primary, #7c6af7)' : 'var(--color-border, #333)',
                  opacity: uploadMode === 'replace' ? 1 : 0.7,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                  <span style={{ fontSize: '16px' }}>🔄</span>
                  <span style={{ fontWeight: '600', fontSize: '13px' }}>覆盖替换</span>
                  {uploadMode === 'replace' && <span style={{ marginLeft: 'auto', color: 'var(--color-primary)', fontSize: '12px' }}>✓ 已选</span>}
                </div>
                <div style={{ fontSize: '11px', color: 'var(--muted)', lineHeight: '1.5' }}>
                  清空现有剧本，用新文件完整替换
                </div>
              </div>
              <div
                onClick={() => setUploadMode('append')}
                style={{
                  flex: '1', minWidth: '140px', border: '2px solid', borderRadius: '10px',
                  padding: '12px 14px', cursor: 'pointer', transition: 'all 0.15s',
                  background: 'var(--color-bg-card, #1e1e2e)',
                  borderColor: uploadMode === 'append' ? 'var(--color-primary, #7c6af7)' : 'var(--color-border, #333)',
                  opacity: uploadMode === 'append' ? 1 : 0.7,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                  <span style={{ fontSize: '16px' }}>➕</span>
                  <span style={{ fontWeight: '600', fontSize: '13px' }}>追加章节</span>
                  {uploadMode === 'append' && <span style={{ marginLeft: 'auto', color: 'var(--color-primary)', fontSize: '12px' }}>✓ 已选</span>}
                </div>
                <div style={{ fontSize: '11px', color: 'var(--muted)', lineHeight: '1.5' }}>
                  将新文件中的章节合并到现有剧本，已有章节不重复导入
                </div>
              </div>
            </div>
          )}
          <div
            className="upload-zone"
            onDragOver={handleDragOver}
            onDrop={handleDrop}
            onClick={() => document.getElementById('file-input').click()}
          >
            <div className="upload-icon">📄</div>
            <h3>拖拽文件到此处，或点击选择</h3>
            <p>支持文本文件、PDF、Word文档。系统将自动提取文本内容。</p>
            <input
              id="file-input"
              type="file"
              accept=".txt,.pdf,.docx"
              onChange={handleFileInput}
              style={{ display: 'none' }}
            />
            {uploading && <div className="loading-spinner">上传中...</div>}
          </div>
        </div>
      </div>

      {project?.story && (
        <div className="card">
          <div className="card-header"><span className="step-num">2</span>当前剧本预览</div>
          <div className="card-body">
            <div className="story-preview">
              <h4>{project.story.title}</h4>
              <p>{project.story.summary || project.story.synopsis || ''}</p>
              <button className="btn btn-primary" onClick={() => onGoStory && onGoStory()}>
                进入剧本页面编辑
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

