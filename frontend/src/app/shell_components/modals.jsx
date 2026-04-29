/**
 * 项目操作相关模态框：删除确认（DeleteProjectModal）、
 * 新建（NewProjectModal）、上传剧本解析（UploadScriptModal）。
 */

// ── Delete Project Modal ──
function DeleteProjectModal({ projectName, onClose, onConfirm }) {
  const [inputName, setInputName] = useState('');
  const [deleting, setDeleting] = useState(false);
  const matched = inputName.trim() === (projectName || '').trim();

  async function handleConfirm() {
    if (!matched) return;
    setDeleting(true);
    await onConfirm();
    setDeleting(false);
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal modal-alert" style={{maxWidth:'420px'}} onClick={e => e.stopPropagation()}>
        <div className="modal-head" style={{background:'var(--color-danger,#e53e3e)'}}>🗑 删除项目</div>
        <div className="modal-body">
          <p style={{marginBottom:'12px',color:'var(--color-text-primary)'}}>
            此操作将永久删除项目 <strong>「{projectName}」</strong> 及其所有数据，无法恢复。
          </p>
          <p style={{marginBottom:'8px',fontSize:'var(--font-size-sm)',color:'var(--color-text-secondary)'}}>
            请输入项目名称确认：
          </p>
          <input
            autoFocus
            value={inputName}
            onChange={e => setInputName(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && matched && handleConfirm()}
            placeholder={projectName}
            style={{width:'100%',boxSizing:'border-box'}}
          />
        </div>
        <div className="modal-foot">
          <button className="btn btn-ghost" onClick={onClose} disabled={deleting}>取消</button>
          <button
            className="btn"
            onClick={handleConfirm}
            disabled={!matched || deleting}
            style={{background:'var(--color-danger,#e53e3e)',color:'#fff',opacity:matched?1:0.45}}
          >
            {deleting ? '删除中...' : '确认删除'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── New Project Modal ──
function NewProjectModal({ onClose, onCreate }) {
  const [name, setName] = useState('');
  async function submit() {
    if (!name.trim()) return;
    const res = await fetch(`${API}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name })
    });
    const data = await res.json();
    onCreate(data);
    onClose();
  }
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal-head">新建项目</div>
        <div className="modal-body">
          <div className="form-group">
            <label>项目名称</label>
            <input
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="如：星辰大海·第一卷"
              onKeyDown={e => e.key === 'Enter' && submit()}
              autoFocus
            />
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn btn-ghost" onClick={onClose}>取消</button>
          <button className="btn btn-primary" onClick={submit}>创建</button>
        </div>
      </div>
    </div>
  );
}

// ── Upload Script Modal ──
function UploadScriptModal({ onClose, onCreate, apiKey, projectId = '', toast }) {
  const [step, setStep] = useState('pick');
  const [file, setFile] = useState(null);
  const [projectName, setProjectName] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [stepText, setStepText] = useState('');
  const [result, setResult] = useState(null);
  const fileInputRef = useRef(null);

  const ACCEPT = '.txt,.docx,.pdf';

  function handleFile(f) {
    if (!f) return;
    const ext = f.name.split('.').pop().toLowerCase();
    if (!['txt','docx','pdf'].includes(ext)) {
      toast('只支持 txt / docx / pdf 格式', 'error');
      return;
    }
    setFile(f);
    setProjectName(f.name.replace(/\.[^.]+$/, '').slice(0, 40));
    setStep('naming');
  }

  function onDrop(e) {
    e.preventDefault();
    setDragOver(false);
    handleFile(e.dataTransfer.files[0]);
  }

  async function resolveApiKey() {
    const cached = localStorage.getItem('manga_text_api_key');
    if (cached && cached.trim()) return cached.trim();
    if (apiKey && apiKey.trim()) return apiKey.trim();

    const tryReadFromProject = async (pid) => {
      try {
        const res = await fetch(`${API}/api/settings/${pid}`);
        if (!res.ok) return '';
        const data = await res.json();
        const keys = data?.global_settings?.api_keys || {};
        const found = keys.text || keys.deepseek || keys.openai || keys.anthropic || keys.claude || keys.gemini || keys.doubao || '';
        if (found && found.trim()) {
          localStorage.setItem('manga_text_api_key', found.trim());
          return found.trim();
        }
      } catch(e) { /* ignore */ }
      return '';
    };

    if (projectId) {
      const k = await tryReadFromProject(projectId);
      if (k) return k;
    }

    try {
      const listRes = await fetch(`${API}/api/projects`);
      if (listRes.ok) {
        const listData = await listRes.json();
        const projects = listData.projects || [];
        for (const p of projects) {
          if (!p.id) continue;
          const k = await tryReadFromProject(p.id);
          if (k) return k;
        }
      }
    } catch(e) { /* ignore */ }
    return '';
  }

  async function startParsing() {
    if (!file) return;
    setStep('parsing');
    const steps = [
      '正在读取文件内容...',
      'AI 正在识别章节结构...',
      '正在整理剧本数据...',
      '正在创建项目...',
    ];
    let si = 0;
    setStepText(steps[0]);
    const timer = setInterval(() => {
      si = Math.min(si + 1, steps.length - 1);
      setStepText(steps[si]);
    }, 3000);

    try {
      const resolvedKey = await resolveApiKey();
      if (!resolvedKey) {
        clearInterval(timer);
        toast('请先在「模型配置」中填写文本模型 API Key', 'error');
        setStep('naming');
        return;
      }
      const formData = new FormData();
      formData.append('file', file);
      formData.append('project_name', projectName.trim() || file.name.replace(/\.[^.]+$/,''));
      formData.append('api_key', resolvedKey);
      if (projectId) formData.append('project_id', projectId);

      const res = await fetch(`${API}/api/story/upload-script`, {
        method: 'POST',
        body: formData,
      });
      clearInterval(timer);

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || '解析失败');
      }
      const data = await res.json();
      setResult(data);
      setStep('done');
    } catch(e) {
      clearInterval(timer);
      const msg = e.message || '';
      const friendlyMsg = /auth|Authentication|governor|401|api.?key/i.test(msg)
        ? 'API Key 无效或未配置，请在「模型配置」中填写正确的文本模型 API Key'
        : '上传失败：' + msg;
      toast(friendlyMsg, 'error');
      setStep('naming');
    }
  }

  function confirm() {
    if (result) {
      if (projectId) {
        onClose();
        onCreate(null);
      } else {
        onCreate(result.project);
        onClose();
      }
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{maxWidth:'480px'}} onClick={e => e.stopPropagation()}>
        <div className="modal-head">📄 上传剧本</div>
        <div className="modal-body">
          {step === 'pick' && (
            <>
              <div
                className={`upload-drop-zone ${dragOver ? 'drag-over' : ''}`}
                onDragOver={e => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={onDrop}
                onClick={() => fileInputRef.current?.click()}
              >
                <div className="drop-icon">📄</div>
                <p><strong>点击选择文件</strong>或拖拽到此处</p>
                <p>支持 txt · docx · pdf</p>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept={ACCEPT}
                style={{display:'none'}}
                onChange={e => handleFile(e.target.files[0])}
              />
            </>
          )}

          {step === 'naming' && (
            <>
              <div style={{
                background:'var(--paper2)', borderRadius:'6px', padding:'10px 12px',
                marginBottom:'14px', fontSize:'12px', color:'var(--muted)',
                display:'flex', alignItems:'center', gap:'8px'
              }}>
                <span style={{fontSize:'20px'}}>📄</span>
                <div>
                  <div style={{fontWeight:600, color:'var(--ink)'}}>{file?.name}</div>
                  <div>{(file?.size / 1024).toFixed(1)} KB</div>
                </div>
                <button
                  className="btn btn-ghost btn-sm"
                  style={{marginLeft:'auto'}}
                  onClick={() => { setFile(null); setStep('pick'); }}
                >换文件</button>
              </div>
              <div className="form-group">
                <label>项目名称</label>
                <input
                  value={projectName}
                  onChange={e => setProjectName(e.target.value)}
                  placeholder="如：星辰大海·第一卷"
                  onKeyDown={e => e.key === 'Enter' && startParsing()}
                  autoFocus
                />
              </div>
              <div style={{fontSize:'12px', color:'var(--muted)', marginTop:'8px'}}>
                AI 将自动识别剧本章节结构（支持格式不规范的剧本）
              </div>
            </>
          )}

          {step === 'parsing' && (
            <div className="upload-progress">
              <div className="loading-bar" style={{marginBottom:'16px'}} />
              <div className="step-text">{stepText}</div>
              <div style={{fontSize:'11px', color:'#666', marginTop:'8px'}}>
                根据剧本长度，通常需要 15-60 秒
              </div>
            </div>
          )}

          {step === 'done' && result && (
            <div>
              <div style={{
                background:'#d4edda', borderRadius:'6px', padding:'12px 14px',
                marginBottom:'14px', color:'#155724'
              }}>
                <div style={{fontWeight:600, marginBottom:'4px'}}>✓ 剧本解析完成</div>
                <div style={{fontSize:'12px'}}>
                  《{result.story.title}》共拆分出 <strong>{result.chapter_count}</strong> 集
                  {result.truncated && '（文件较长，已处理前段，可后续追加）'}
                </div>
              </div>
              <div style={{maxHeight:'240px', overflowY:'auto', display:'flex', flexDirection:'column', gap:'4px'}}>
                {(result.story.chapters || []).map(ch => (
                  <div key={ch.index} style={{
                    display:'flex', alignItems:'baseline', gap:'8px',
                    padding:'6px 10px', background:'var(--paper2)', borderRadius:'4px',
                    fontSize:'13px'
                  }}>
                    <span style={{
                      flexShrink:0, fontWeight:700, color:'var(--gold)',
                      minWidth:'36px', fontSize:'12px'
                    }}>第{ch.index}集</span>
                    <span style={{color:'var(--ink)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap'}}>
                      {ch.title || '（无标题）'}
                    </span>
                  </div>
                ))}
              </div>
              {result.story.synopsis && (
                <div style={{
                  fontSize:'12px', color:'var(--muted)', lineHeight:'1.7',
                  marginTop:'10px', padding:'8px 10px',
                  background:'var(--paper2)', borderRadius:'4px'
                }}>
                  {result.story.synopsis}
                </div>
              )}
            </div>
          )}
        </div>
        <div className="modal-foot">
          <button className="btn btn-ghost" onClick={onClose}>
            {step === 'done' ? '关闭' : '取消'}
          </button>
          {step === 'naming' && (
            <button className="btn btn-primary" onClick={startParsing}>
              🤖 开始解析，自动拆分集数
            </button>
          )}
          {step === 'done' && (
            <button className="btn btn-primary" onClick={confirm}>
              进入项目 →
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
