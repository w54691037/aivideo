function TextImportPage({ project, apiKey, toast, onUpdated, onGoStory }) {
  const [uploading, setUploading] = useState(false);

  const handleFileUpload = async (file) => {
    if (!file) return;
    setUploading(true);
    const formData = new FormData();
    formData.append('file', file);
    formData.append('api_key', apiKey);
    try {
      const res = await fetch(`${API}/api/story/upload-script`, {
        method: 'POST',
        body: formData,
      });
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      toast('剧本上传成功', 'success');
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

