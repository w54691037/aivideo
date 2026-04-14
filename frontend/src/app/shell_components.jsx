function CopyBox({ text, label, compact = false, hint = '点击复制' }) {
  const [copied, setCopied] = useState(false);
  function copy() {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    });
  }
  return (
    <div>
      {label && <div className="vp-label">{label}</div>}
      <div className={`prompt-box ${compact ? 'compact' : ''}`} onClick={copy} style={{position:'relative'}}>
        {text}
        {copied && <div className="copied-flash">✓ 已复制</div>}
      </div>
      <div className="copy-hint">{hint}</div>
    </div>
  );
}

// ── Toast ──
function Toasts({ toasts }) {
  return (
    <div className="toast-wrap">
      {toasts.map(t => (
        <div key={t.id} className={`toast ${t.type}`}>{t.msg}</div>
      ))}
    </div>
  );
}

// ── Sidebar ──
function Sidebar({
  activeWorkflowStep,
  onNavigateStep,
  projects,
  currentProject,
  setCurrentProject,
  onNewProject,
  onUploadScript,
  stageStatus = {},
  workflowStatus = {},
}) {
  const allStatus = PIPELINE_IDS.map(id => workflowStatus[id] || stageStatus[id] || 'pending');
  const doneCount = allStatus.filter(s => s === 'completed').length;
  const runningCount = allStatus.filter(s => s === 'running').length;
  const failedCount = allStatus.filter(s => s === 'failed').length;

  return (
    <div className="sidebar">
      <div className="sidebar-logo">
        <h1>漫剧<br/>AI工作室</h1>
        <span>Manga AI Studio</span>
      </div>
      <div className="sidebar-workflow-progress">
        <WorkflowProgress
          steps={WORKFLOW_STEPS}
          currentStep={activeWorkflowStep}
          status={workflowStatus}
          onStepClick={onNavigateStep}
        />
      </div>
      <div className="sidebar-project">
        <select
          data-testid="project-select"
          value={currentProject?.id || ''}
          onChange={e => {
            const p = projects.find(x => x.id === e.target.value);
            if (p) setCurrentProject(p);
          }}
        >
          <option value="">-- 选择项目 --</option>
          {projects.map(p => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
        <button className="btn-new-project" onClick={onNewProject}>＋ 新建项目</button>
        <button className="btn-upload-script" onClick={onUploadScript}>📄 上传剧本</button>
      </div>
      <nav className="sidebar-nav">
        <div className="sidebar-nav-title">Pipeline</div>
        {NAV.map(n => {
          const isActive = activeWorkflowStep === n.id;
          return (
            <button
              key={n.id}
              data-testid={`sidebar-nav-${n.id}`}
              className={`nav-item ${isActive ? 'active' : ''}`}
              onClick={() => onNavigateStep(n.id)}
            >
              <span className="nav-icon">{n.icon}</span>
              {n.label}
              <span
                className={`nav-status ${(workflowStatus[n.id] || stageStatus[n.id] || 'pending')}`}
                data-testid={`sidebar-nav-status-${n.id}`}
                data-status={(workflowStatus[n.id] || stageStatus[n.id] || 'pending')}
              >
                {getWorkflowStatusIcon(workflowStatus[n.id] || stageStatus[n.id] || 'pending')}
              </span>
            </button>
          );
        })}
      </nav>
      <div className="sidebar-summary">
        <h4>项目概览</h4>
        <div className="sidebar-summary-row"><span>当前项目</span><b>{currentProject?.name || '未选择'}</b></div>
        <div className="sidebar-summary-row"><span>已完成</span><b>{doneCount}/{PIPELINE_IDS.length}</b></div>
        <div className="sidebar-summary-row"><span>进行中</span><b>{runningCount}</b></div>
        <div className="sidebar-summary-row"><span>异常阶段</span><b>{failedCount}</b></div>
      </div>
    </div>
  );
}


function MobileProjectBar({ projects, currentProject, setCurrentProject, onNewProject, onUploadScript }) {
  return (
    <div className="mobile-project">
      <select
        value={currentProject?.id || ''}
        onChange={e => {
          const p = projects.find(x => x.id === e.target.value);
          if (p) setCurrentProject(p);
        }}
      >
        <option value="">-- 选择项目 --</option>
        {projects.map(p => (
          <option key={p.id} value={p.id}>{p.name}</option>
        ))}
      </select>
      <div className="mobile-project-actions">
        <button className="btn btn-ghost btn-sm" onClick={onUploadScript}>上传剧本</button>
        <button className="btn btn-primary btn-sm" onClick={onNewProject}>新建项目</button>
      </div>
    </div>
  );
}

function MobileNav({ activeWorkflowStep, onNavigateStep, stageStatus = {}, workflowStatus = {} }) {
  return (
    <div className="mobile-nav">
      {NAV.map(n => {
        const isActive = activeWorkflowStep === n.id;
        const status = workflowStatus[n.id] || stageStatus[n.id] || 'pending';
        return (
          <button
            key={n.id}
            data-testid={`mobile-nav-${n.id}`}
            className={`mobile-nav-item ${isActive ? 'active' : ''}`}
            onClick={() => onNavigateStep(n.id)}
          >
            <span className="icon">{n.icon}</span>
            <span>{n.label}</span>
            <span
              className={`mobile-nav-state ${status}`}
              data-testid={`mobile-nav-status-${n.id}`}
              data-status={status}
            >
              {getWorkflowStatusIcon(status)}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function ApiSettingsModal({
  onClose,
  projectId = '',
  providersConfig = {},
  currentModelConfig = null,
  currentGlobalSettings = null,
  onConfigSaved = null,
  toast = null,
  textApiKey,
  setTextApiKey,
  imageApiKey,
  setImageApiKey,
  videoApiKey,
  setVideoApiKey,
  videoApiEndpoint,
  setVideoApiEndpoint,
  videoStatusEndpoint,
  setVideoStatusEndpoint,
  seedanceModelId,
  setSeedanceModelId,
  wanModelId,
  setWanModelId,
}) {
  const providerItems = useMemo(() => {
    const raw = providersConfig && typeof providersConfig === 'object'
      ? Object.entries(providersConfig)
      : [];
    return raw
      .map(([key, cfg]) => ({
        key,
        label: cfg?.label || key,
        models: Array.isArray(cfg?.models) ? cfg.models : [],
        defaultModel: String(cfg?.default_model || '').trim(),
      }))
      .filter(item => !!item.key);
  }, [providersConfig]);

  const fallbackProvider = useMemo(() => {
    if (providerItems.some(item => item.key === 'deepseek')) return 'deepseek';
    if (providerItems.length > 0) return providerItems[0].key;
    return 'deepseek';
  }, [providerItems]);

  const [textProvider, setTextProvider] = useState(fallbackProvider);
  const [textModelName, setTextModelName] = useState('');
  const [imageModelName, setImageModelName] = useState('');
  const [saving, setSaving] = useState(false);

  const activeProvider = useMemo(
    () => providerItems.find(item => item.key === textProvider) || null,
    [providerItems, textProvider]
  );
  const textModelCandidates = activeProvider?.models || [];

  useEffect(() => {
    const mc = currentModelConfig && typeof currentModelConfig === 'object' ? currentModelConfig : {};
    const aiModel = currentGlobalSettings?.ai_model && typeof currentGlobalSettings.ai_model === 'object'
      ? currentGlobalSettings.ai_model
      : {};
    const providerFromConfig = String(mc.provider || '').trim();
    const hasProvider = providerItems.some(item => item.key === providerFromConfig);
    const nextProvider = providerFromConfig && hasProvider ? providerFromConfig : fallbackProvider;

    const meta = providerItems.find(item => item.key === nextProvider) || null;
    const defaultTextModel = meta?.defaultModel || 'deepseek-chat';
    const nextTextModel = String(mc.model_name || aiModel.story_model || defaultTextModel || '').trim() || defaultTextModel;
    const nextImageModel = String(aiModel.image_model || 'wan-2.2').trim() || 'wan-2.2';

    setTextProvider(nextProvider);
    setTextModelName(nextTextModel);
    setImageModelName(nextImageModel);
  }, [currentModelConfig, currentGlobalSettings, providerItems, fallbackProvider]);

  function handleTextProviderChange(nextProvider) {
    setTextProvider(nextProvider);
    const meta = providerItems.find(item => item.key === nextProvider) || null;
    const defaultTextModel = String(meta?.defaultModel || '').trim();
    if (defaultTextModel) {
      setTextModelName(defaultTextModel);
    }
  }

  async function saveAndClose() {
    const pid = String(projectId || '').trim();
    if (!pid) {
      toast && toast('请先选择项目，再保存模型配置', 'error');
      return;
    }
    const normalizedTextModel = String(textModelName || '').trim();
    const normalizedImageModel = String(imageModelName || '').trim() || 'wan-2.2';
    if (!normalizedTextModel) {
      toast && toast('请填写文字模型名称', 'error');
      return;
    }
    if (!textProvider) {
      toast && toast('请先选择文字模型提供商', 'error');
      return;
    }
    setSaving(true);
    try {
      const modelRes = await fetch(`${API}/api/model-config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: pid,
          provider: textProvider,
          model_name: normalizedTextModel,
          api_key: String(textApiKey || ''),
          img_provider: '',
          img_api_key: String(imageApiKey || ''),
        }),
      });
      const modelData = await modelRes.json().catch(() => ({}));
      if (!modelRes.ok) {
        throw new Error(modelData.detail || '模型配置保存失败');
      }

      const currentGlobal = currentGlobalSettings && typeof currentGlobalSettings === 'object'
        ? JSON.parse(JSON.stringify(currentGlobalSettings))
        : {};
      if (!currentGlobal.ai_model || typeof currentGlobal.ai_model !== 'object') currentGlobal.ai_model = {};
      if (!currentGlobal.api_keys || typeof currentGlobal.api_keys !== 'object') currentGlobal.api_keys = {};

      currentGlobal.ai_model.story_model = normalizedTextModel;
      currentGlobal.ai_model.image_model = normalizedImageModel;
      currentGlobal.api_keys.text = String(textApiKey || '');
      currentGlobal.api_keys.image = String(imageApiKey || '');
      currentGlobal.api_keys.video = String(videoApiKey || '');

      const settingsRes = await fetch(`${API}/api/settings/${pid}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ global_settings: currentGlobal }),
      });
      const settingsData = await settingsRes.json().catch(() => ({}));
      if (!settingsRes.ok) {
        throw new Error(settingsData.detail || '全局设定保存失败');
      }

      toast && toast('模型配置已保存', 'success');
      onConfigSaved && onConfigSaved();
      onClose();
    } catch (e) {
      toast && toast(`保存失败：${e.message || e}`, 'error');
    }
    setSaving(false);
  }

  const imageModelSuggestions = ['wan-2.2', 'wan-2.2-plus', 'flux-dev', 'sdxl'];

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{maxWidth:'680px'}} onClick={e => e.stopPropagation()}>
        <div className="modal-head">模型 API 配置中心</div>
        <div className="modal-body">
          <div className="api-settings-grid">
            <div className="api-setting-card">
              <h4>1. 文本模型（小说创作 / 剧本提炼 / 提示词生成）</h4>
              <input
                type="password"
                value={textApiKey}
                onChange={e => setTextApiKey(e.target.value)}
                placeholder="输入文本模型 API Key"
              />
              <div className="api-setting-label">提供商</div>
              <select value={textProvider} onChange={e => handleTextProviderChange(e.target.value)}>
                {providerItems.map(item => (
                  <option key={item.key} value={item.key}>{item.label}</option>
                ))}
              </select>
              <div className="api-setting-label">模型名称</div>
              <input
                value={textModelName}
                onChange={e => setTextModelName(e.target.value)}
                placeholder="例如：deepseek-chat"
              />
              {textModelCandidates.length > 0 && (
                <div className="api-model-chip-row">
                  {textModelCandidates.map(model => (
                    <button
                      key={model}
                      className={`api-model-chip ${textModelName === model ? 'active' : ''}`}
                      type="button"
                      onClick={() => setTextModelName(model)}
                    >
                      {model}
                    </button>
                  ))}
                </div>
              )}
              <p>用于文字相关 AI 能力，建议长期固定一个可用 key。</p>
            </div>

            <div className="api-setting-card">
              <h4>2. 图片模型（角色图 / 场景图）</h4>
              <input
                type="password"
                value={imageApiKey}
                onChange={e => setImageApiKey(e.target.value)}
                placeholder="输入图片模型 API Key"
              />
              <div className="api-setting-label">模型名称</div>
              <input
                value={imageModelName}
                onChange={e => setImageModelName(e.target.value)}
                placeholder="例如：wan-2.2"
              />
              <div className="api-model-chip-row">
                {imageModelSuggestions.map(model => (
                  <button
                    key={model}
                    className={`api-model-chip ${imageModelName === model ? 'active' : ''}`}
                    type="button"
                    onClick={() => setImageModelName(model)}
                  >
                    {model}
                  </button>
                ))}
              </div>
              <p>素材页生图会自动使用此 key 与模型名称。</p>
            </div>

            <div className="api-setting-card">
              <h4>3. 视频模型（直连生成）</h4>
              <input
                type="password"
                value={videoApiKey}
                onChange={e => setVideoApiKey(e.target.value)}
                placeholder="输入云视频服务 Token（CLOUD_VIDEO_API_TOKEN）"
              />
              <input
                value={videoApiEndpoint}
                onChange={e => setVideoApiEndpoint(e.target.value)}
                placeholder="视频提交接口 URL（例如: http://服务器IP:8788/v1/videos/submit）"
                style={{marginTop:'8px'}}
              />
              <input
                value={videoStatusEndpoint}
                onChange={e => setVideoStatusEndpoint(e.target.value)}
                placeholder="视频状态接口 URL（例如: http://服务器IP:8788/v1/videos/tasks/{task_id}）"
                style={{marginTop:'8px'}}
              />
              <input
                value={seedanceModelId}
                onChange={e => setSeedanceModelId(e.target.value)}
                placeholder="Seedance 模型ID（可选）"
                style={{marginTop:'8px'}}
              />
              <input
                value={wanModelId}
                onChange={e => setWanModelId(e.target.value)}
                placeholder="Wan 模型ID（可选）"
                style={{marginTop:'8px'}}
              />
              <p>分镜页点击“生成视频"会直接调用以上接口并自动回填预览。</p>
            </div>
          </div>
          {!projectId && (
            <div className="api-setting-project-hint">请先在左侧选择项目，再保存模型配置。</div>
          )}
        </div>
        <div className="modal-foot">
          <button className="btn btn-ghost" onClick={onClose} disabled={saving}>取消</button>
          <button className="btn btn-primary" onClick={saveAndClose} disabled={saving || !projectId}>
            {saving ? '保存中...' : '保存并关闭'}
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
function UploadScriptModal({ onClose, onCreate, apiKey, toast }) {
  const [step, setStep] = useState('pick');   // 'pick' | 'naming' | 'parsing' | 'done'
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
    // 用文件名作为默认项目名（去掉扩展名）
    setProjectName(f.name.replace(/\.[^.]+$/, '').slice(0, 40));
    setStep('naming');
  }

  function onDrop(e) {
    e.preventDefault();
    setDragOver(false);
    handleFile(e.dataTransfer.files[0]);
  }

  async function startParsing() {
    if (!file) return;
    if (!apiKey) { toast('请先在顶部填写 API Key', 'error'); return; }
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
      const formData = new FormData();
      formData.append('file', file);
      formData.append('project_name', projectName.trim() || file.name.replace(/\.[^.]+$/,''));
      formData.append('api_key', apiKey);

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
      toast('上传失败：' + e.message, 'error');
      setStep('naming');
    }
  }

  function confirm() {
    if (result) {
      onCreate(result.project);
      onClose();
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{maxWidth:'480px'}} onClick={e => e.stopPropagation()}>
        <div className="modal-head">📄 上传剧本</div>
        <div className="modal-body">

          {/* Step 1: 选择文件 */}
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

          {/* Step 2: 命名项目 */}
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

          {/* Step 3: 解析中 */}
          {step === 'parsing' && (
            <div className="upload-progress">
              <div className="loading-bar" style={{marginBottom:'16px'}} />
              <div className="step-text">{stepText}</div>
              <div style={{fontSize:'11px', color:'#666', marginTop:'8px'}}>
                根据剧本长度，通常需要 15-60 秒
              </div>
            </div>
          )}

          {/* Step 4: 完成 */}
          {step === 'done' && result && (
            <div>
              <div style={{
                background:'#d4edda', borderRadius:'6px', padding:'12px 14px',
                marginBottom:'14px', color:'#155724'
              }}>
                <div style={{fontWeight:600, marginBottom:'4px'}}>✓ 剧本解析完成</div>
                <div style={{fontSize:'12px'}}>
                  共识别 <strong>{result.chapter_count}</strong> 个章节
                  {result.truncated && '（文件较长，已处理前段，可后续追加）'}
                </div>
              </div>
              <div className="story-meta" style={{marginBottom:'0'}}>
                <div className="story-meta-item">
                  <div className="label">作品名称</div>
                  <div className="value">{result.story.title}</div>
                </div>
                <div className="story-meta-item">
                  <div className="label">题材</div>
                  <div className="value">{result.story.genre}</div>
                </div>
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
              🤖 AI 解析章节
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

// ─────────────────────────────────────────────────────
// PAGE: 剧本创作
// ─────────────────────────────────────────────────────
