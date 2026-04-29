const DEFAULT_GLOBAL_SETTINGS_UI = {
  ai_model: {
    story_model: 'deepseek-chat',
    image_model: 'wan-2.2',
    video_model: 'seedance-2.0',
    text_base_url: '',
  },
  default_params: {
    aspect_ratio: '16:9',
    output_quality: 'high',
    image_quality: '2k',
    video_quality: '1080p',
  },
  api_keys: {
    deepseek: '',
    openai: '',
    claude: '',
    seedance: '',
    text: '',
    image: '',
    video: '',
  },
  knowledge_bridge: {
    enabled: false,
    base_url: 'http://127.0.0.1:8765',
    timeout_ms: 12000,
    top_k_image: 4,
    top_k_video: 6,
    project_scope_mode: 'shared',
  },
};

function GlobalSettingsPage({ project, toast, onUpdated, outputAspectOptions = DEFAULT_OUTPUT_ASPECT_OPTIONS, runtimeApi = {}, onSyncRuntime = null }) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [settings, setSettings] = useState(DEFAULT_GLOBAL_SETTINGS_UI);
  const [lastUpdated, setLastUpdated] = useState('');
  const [validationErrors, setValidationErrors] = useState([]);
  const [baselineSnapshot, setBaselineSnapshot] = useState('');
  const [bridgeTesting, setBridgeTesting] = useState(false);
  const [bridgeHealth, setBridgeHealth] = useState(null);
  const [ingesting, setIngesting] = useState(false);
  const [ingestTitle, setIngestTitle] = useState('');
  const [ingestText, setIngestText] = useState('');
  const [ingestUrl, setIngestUrl] = useState('');

  // 文生图提示词模板
  const [imgTplList, setImgTplList] = useState([]);
  const [imgTplSelected, setImgTplSelected] = useState('');
  const [imgTplEditing, setImgTplEditing] = useState(null); // {name,style_quality,image_form,extra_notes}
  const [imgTplSaving, setImgTplSaving] = useState(false);
  const [imgTplNewName, setImgTplNewName] = useState('');
  const BUILTIN_TPL_NAMES = ['3D次世代写实', '2D日系动漫', '半写实游戏立绘', '水墨古风'];
  const [ingestNote, setIngestNote] = useState('');
  const [ingestTags, setIngestTags] = useState('');
  const [ingestWorkflow, setIngestWorkflow] = useState('image');
  const [ingestKnowledgeType, setIngestKnowledgeType] = useState('general');
  const [ingestFile, setIngestFile] = useState(null);

  useEffect(() => {
    if (!project?.id) return;
    loadSettings();
    loadImgTplList();
  }, [project?.id]);

  useEffect(() => {
    setSettings(prev => {
      const next = JSON.parse(JSON.stringify(prev || DEFAULT_GLOBAL_SETTINGS_UI));
      const apiKeys = next.api_keys || {};
      if (runtimeApi.textApiKey && !apiKeys.text) apiKeys.text = runtimeApi.textApiKey;
      if (runtimeApi.imageApiKey && !apiKeys.image) apiKeys.image = runtimeApi.imageApiKey;
      if (runtimeApi.videoApiKey && !apiKeys.video) apiKeys.video = runtimeApi.videoApiKey;
      next.api_keys = apiKeys;
      return next;
    });
  }, [runtimeApi?.textApiKey, runtimeApi?.imageApiKey, runtimeApi?.videoApiKey]);

  function mergeDeep(base, patch) {
    const out = JSON.parse(JSON.stringify(base || {}));
    const walk = (dst, src) => {
      Object.entries(src || {}).forEach(([k, v]) => {
        if (dst[k] && typeof dst[k] === 'object' && !Array.isArray(dst[k]) && v && typeof v === 'object' && !Array.isArray(v)) {
          walk(dst[k], v);
        } else {
          dst[k] = v;
        }
      });
    };
    walk(out, patch || {});
    return out;
  }

  function ensureSettingsShape(raw) {
    const merged = mergeDeep(DEFAULT_GLOBAL_SETTINGS_UI, raw || {});
    merged.ai_model.story_model = String(merged?.ai_model?.story_model || '').trim();
    merged.ai_model.image_model = String(merged?.ai_model?.image_model || '').trim();
    merged.ai_model.video_model = String(merged?.ai_model?.video_model || '').trim();
    merged.ai_model.text_base_url = String(merged?.ai_model?.text_base_url || '').trim();
    if (!merged.default_params || typeof merged.default_params !== 'object') {
      merged.default_params = {};
    }
    const validAspect = outputAspectOptions.some(opt => opt.value === merged?.default_params?.aspect_ratio);
    if (!validAspect) merged.default_params.aspect_ratio = '16:9';
    const validQuality = ['high', 'medium', 'low'].includes(String(merged?.default_params?.output_quality || '').toLowerCase());
    if (!validQuality) merged.default_params.output_quality = 'high';
    const validImageQuality = ['2k', '4k'].includes(String(merged?.default_params?.image_quality || '').toLowerCase());
    if (!validImageQuality) merged.default_params.image_quality = '2k';
    const validVideoQuality = ['720p', '1080p'].includes(String(merged?.default_params?.video_quality || '').toLowerCase());
    if (!validVideoQuality) merged.default_params.video_quality = '1080p';
    if (!merged.knowledge_bridge || typeof merged.knowledge_bridge !== 'object') {
      merged.knowledge_bridge = {};
    }
    merged.knowledge_bridge.enabled = !!merged?.knowledge_bridge?.enabled;
    merged.knowledge_bridge.base_url = String(merged?.knowledge_bridge?.base_url || 'http://127.0.0.1:8765').trim().replace(/\/+$/, '');
    const timeoutMs = Number(merged?.knowledge_bridge?.timeout_ms || 12000);
    merged.knowledge_bridge.timeout_ms = Number.isFinite(timeoutMs) ? Math.min(60000, Math.max(1000, Math.round(timeoutMs))) : 12000;
    const topKImage = Number(merged?.knowledge_bridge?.top_k_image || 4);
    merged.knowledge_bridge.top_k_image = Number.isFinite(topKImage) ? Math.min(10, Math.max(1, Math.round(topKImage))) : 4;
    const topKVideo = Number(merged?.knowledge_bridge?.top_k_video || 6);
    merged.knowledge_bridge.top_k_video = Number.isFinite(topKVideo) ? Math.min(10, Math.max(1, Math.round(topKVideo))) : 6;
    merged.knowledge_bridge.project_scope_mode = merged?.knowledge_bridge?.project_scope_mode === 'project' ? 'project' : 'shared';
    Object.keys(merged.api_keys || {}).forEach(k => {
      merged.api_keys[k] = String(merged.api_keys[k] || '');
    });
    if (runtimeApi.textApiKey && !merged.api_keys.text) merged.api_keys.text = runtimeApi.textApiKey;
    if (runtimeApi.imageApiKey && !merged.api_keys.image) merged.api_keys.image = runtimeApi.imageApiKey;
    if (runtimeApi.videoApiKey && !merged.api_keys.video) merged.api_keys.video = runtimeApi.videoApiKey;
    return merged;
  }

  const currentSnapshot = useMemo(
    () => JSON.stringify(ensureSettingsShape(settings)),
    [settings, runtimeApi?.textApiKey, runtimeApi?.imageApiKey, runtimeApi?.videoApiKey]
  );
  const isDirty = !!baselineSnapshot && currentSnapshot !== baselineSnapshot;

  function validateSettings(nextSettings) {
    const errors = [];
    const aiModel = nextSettings?.ai_model || {};
    if (!String(aiModel.image_model || '').trim()) errors.push('图片模型不能为空');
    if (!String(aiModel.video_model || '').trim()) errors.push('视频模型不能为空');

    const defaultParams = nextSettings?.default_params || {};
    if (!outputAspectOptions.some(opt => opt.value === defaultParams.aspect_ratio)) {
      errors.push('宽高比仅支持 16:9 或 9:16');
    }
    if (!['high', 'medium', 'low'].includes(String(defaultParams.output_quality || '').toLowerCase())) {
      errors.push('输出质量仅支持 high / medium / low');
    }
    if (!['2k', '4k'].includes(String(defaultParams.image_quality || '').toLowerCase())) {
      errors.push('图片质量仅支持 2k / 4k');
    }
    if (!['720p', '1080p'].includes(String(defaultParams.video_quality || '').toLowerCase())) {
      errors.push('视频质量仅支持 720p / 1080p');
    }
    const bridge = nextSettings?.knowledge_bridge || {};
    if (bridge.enabled && !String(bridge.base_url || '').trim()) {
      errors.push('启用知识库桥接时，服务地址不能为空');
    }
    return errors;
  }

  async function loadSettings() {
    setLoading(true);
    setValidationErrors([]);
    try {
      const res = await fetch(`${API}/api/settings/${project.id}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '读取设置失败');
      const merged = ensureSettingsShape(data.global_settings || {});
      setSettings(merged);
      setBaselineSnapshot(JSON.stringify(merged));
      setLastUpdated(data.last_updated || '');
      if (data.image_prompt_template) setImgTplSelected(data.image_prompt_template);
    } catch (e) {
      toast(`读取全局设定失败：${e.message || e}`, 'error');
    }
    setLoading(false);
  }

  async function loadImgTplList() {
    try {
      const res = await fetch(`${API}/api/image-prompt-templates`);
      const data = await res.json().catch(() => ({}));
      setImgTplList(data.templates || []);
    } catch (e) { /* ignore */ }
  }

  function startEditTpl(tpl) {
    setImgTplEditing({ ...tpl });
  }

  async function saveImgTpl() {
    if (!imgTplEditing?.name) return;
    setImgTplSaving(true);
    try {
      const res = await fetch(`${API}/api/image-prompt-templates/${encodeURIComponent(imgTplEditing.name)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(imgTplEditing),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || '保存失败');
      await loadImgTplList();
      toast('模板已保存', 'success');
    } catch (e) {
      toast(`保存失败：${e.message}`, 'error');
    }
    setImgTplSaving(false);
  }

  async function createImgTpl() {
    const name = imgTplNewName.trim();
    if (!name) { toast('请输入模板名称', 'error'); return; }
    setImgTplSaving(true);
    try {
      const res = await fetch(`${API}/api/image-prompt-templates`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, style_quality: '', image_form: '', extra_notes: '' }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || '创建失败');
      await loadImgTplList();
      setImgTplNewName('');
      toast(`模板「${name}」已创建`, 'success');
    } catch (e) {
      toast(`创建失败：${e.message}`, 'error');
    }
    setImgTplSaving(false);
  }

  async function deleteImgTpl(name) {
    if (!window.confirm(`确定删除模板「${name}」？`)) return;
    try {
      const res = await fetch(`${API}/api/image-prompt-templates/${encodeURIComponent(name)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || '删除失败');
      if (imgTplEditing?.name === name) setImgTplEditing(null);
      await loadImgTplList();
      toast('已删除', 'success');
    } catch (e) {
      toast(`删除失败：${e.message}`, 'error');
    }
  }

  async function applyTplToProject(name) {
    if (!project?.id) return;
    try {
      const res = await fetch(`${API}/api/settings/${project.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image_prompt_template: name }),
      });
      if (!res.ok) throw new Error('保存失败');
      setImgTplSelected(name);
      toast(`已将「${name}」设为当前项目文生图模板`, 'success');
    } catch (e) {
      toast(`应用失败：${e.message}`, 'error');
    }
  }

  function update(path, value) {    setValidationErrors([]);
    setSettings(prev => {
      const next = JSON.parse(JSON.stringify(prev || {}));
      const parts = path.split('.');
      let cursor = next;
      for (let i = 0; i < parts.length - 1; i++) {
        const key = parts[i];
        if (!cursor[key] || typeof cursor[key] !== 'object') cursor[key] = {};
        cursor = cursor[key];
      }
      cursor[parts[parts.length - 1]] = value;
      return next;
    });
  }

  async function save() {
    if (!project?.id) return;
    const normalized = ensureSettingsShape(settings);
    const errors = validateSettings(normalized);
    setValidationErrors(errors);
    if (errors.length) {
      toast(errors[0], 'error');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`${API}/api/settings/${project.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ global_settings: normalized }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '保存失败');
      const merged = ensureSettingsShape(data.global_settings || {});
      setSettings(merged);
      setBaselineSnapshot(JSON.stringify(merged));
      setLastUpdated(data.last_updated || '');
      onSyncRuntime && onSyncRuntime(merged);
      toast('全局设定已保存', 'success');
      onUpdated && onUpdated();
    } catch (e) {
      toast(`保存失败：${e.message || e}`, 'error');
    }
    setSaving(false);
  }

  function resetToDefaults() {
    const confirmed = window.confirm('确定恢复默认全局设定吗？当前未保存修改将丢失。');
    if (!confirmed) return;
    setValidationErrors([]);
    setSettings(ensureSettingsShape(DEFAULT_GLOBAL_SETTINGS_UI));
    toast('已恢复默认设定（未保存）', 'info');
  }

  async function testKnowledgeBridge() {
    if (!project?.id) return;
    setBridgeTesting(true);
    setBridgeHealth(null);
    try {
      const res = await fetch(`${API}/api/knowledge-bridge/health/${project.id}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '知识库服务不可用');
      setBridgeHealth(data);
      toast(data?.ok ? '知识库桥接连通正常' : (data?.detail || '知识库桥接未启用'), data?.ok ? 'success' : 'info');
    } catch (e) {
      setBridgeHealth({ ok: false, detail: e.message || String(e) });
      toast(`知识库桥接检测失败：${e.message || e}`, 'error');
    }
    setBridgeTesting(false);
  }

  function ensureBridgeEnabled() {
    const bridge = settings?.knowledge_bridge || {};
    if (!bridge.enabled) {
      toast('请先启用并保存知识库桥接配置', 'error');
      return false;
    }
    return true;
  }

  async function ingestKnowledge(mode) {
    if (!project?.id || !ensureBridgeEnabled()) return;
    setIngesting(true);
    try {
      let res;
      if (mode === 'text') {
        if (!String(ingestText || '').trim()) throw new Error('请先输入要入库的文字');
        res = await fetch(`${API}/api/knowledge-bridge/ingest/text/${project.id}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: ingestTitle,
            content: ingestText,
            note: ingestNote,
            workflow: ingestWorkflow,
            knowledge_type: ingestKnowledgeType,
            tags: ingestTags.split(',').map(item => item.trim()).filter(Boolean),
          }),
        });
      } else if (mode === 'url') {
        if (!String(ingestUrl || '').trim()) throw new Error('请先输入链接');
        res = await fetch(`${API}/api/knowledge-bridge/ingest/url/${project.id}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: ingestUrl,
            note: ingestNote,
            workflow: ingestWorkflow,
            knowledge_type: ingestKnowledgeType,
            tags: ingestTags.split(',').map(item => item.trim()).filter(Boolean),
          }),
        });
      } else {
        if (!ingestFile) throw new Error('请先选择截图或图片文件');
        const form = new FormData();
        form.append('file', ingestFile);
        form.append('title', ingestTitle);
        form.append('note', ingestNote);
        form.append('workflow', ingestWorkflow);
        form.append('knowledge_type', ingestKnowledgeType);
        form.append('tags', ingestTags);
        res = await fetch(`${API}/api/knowledge-bridge/ingest/image/${project.id}`, {
          method: 'POST',
          body: form,
        });
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '入库失败');
      toast(`入库成功：${data.title || data.entry_id}`, 'success');
      if (mode === 'text') setIngestText('');
      if (mode === 'url') setIngestUrl('');
      if (mode === 'image') setIngestFile(null);
      setIngestTitle('');
      setIngestNote('');
    } catch (e) {
      toast(`入库失败：${e.message || e}`, 'error');
    }
    setIngesting(false);
  }

  return (
    <div>
      <div className="section-header">
        <h2>⚙️ 全局设定</h2>
        <div className="section-divider" />
        {isDirty && <span className="status-badge status-pending">有未保存修改</span>}
        {lastUpdated && <span className="status-badge status-done">最近更新：{new Date(lastUpdated).toLocaleString()}</span>}
      </div>
      {validationErrors.length > 0 && (
        <div className="global-settings-alert">
          <strong>请先修正以下问题：</strong>
          <ul>
            {validationErrors.map((msg, idx) => (
              <li key={`gse_${idx}`}>{msg}</li>
            ))}
          </ul>
        </div>
      )}
      {loading && <div className="loading-bar" />}

      <div className="card">
        <div className="card-header" style={{opacity:0.65}}>模型配置</div>
        <div className="card-body">
          <div className="global-settings-meta">
            文字模型（提供商、API Key、模型名称、中转地址）请在左侧栏「<strong>模型配置</strong>」中统一设置。
            图片和视频模型的 API Key 也请前往「模型配置」管理。
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header"><span className="step-num">1</span>默认参数</div>
        <div className="card-body">
          <div className="global-settings-grid compact">
            <div>
              <div className="vp-label">宽高比</div>
              <select value={settings.default_params.aspect_ratio || '16:9'} onChange={e => update('default_params.aspect_ratio', e.target.value)}>
                {outputAspectOptions.map(opt => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="global-settings-meta" style={{marginTop:'10px'}}>
            图片质量与视频质量已迁移到左侧「项目基线设置」，这里仅保留画幅参数。
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header"><span className="step-num">2</span>知识库桥接</div>
        <div className="card-body">
          <div className="global-settings-grid">
            <div>
              <div className="vp-label">启用桥接</div>
              <label className="toggle-row" style={{display:'flex', alignItems:'center', gap:'8px', marginTop:'8px'}}>
                <input
                  type="checkbox"
                  checked={!!settings?.knowledge_bridge?.enabled}
                  onChange={e => update('knowledge_bridge.enabled', e.target.checked)}
                />
                <span>{settings?.knowledge_bridge?.enabled ? '已启用' : '未启用'}</span>
              </label>
            </div>
            <div>
              <div className="vp-label">服务地址</div>
              <input
                value={settings?.knowledge_bridge?.base_url || ''}
                onChange={e => update('knowledge_bridge.base_url', e.target.value)}
                placeholder="http://127.0.0.1:8765"
              />
            </div>
            <div>
              <div className="vp-label">超时(ms)</div>
              <input
                type="number"
                value={settings?.knowledge_bridge?.timeout_ms || 12000}
                onChange={e => update('knowledge_bridge.timeout_ms', Number(e.target.value || 12000))}
              />
            </div>
            <div>
              <div className="vp-label">图片召回数</div>
              <input
                type="number"
                value={settings?.knowledge_bridge?.top_k_image || 4}
                onChange={e => update('knowledge_bridge.top_k_image', Number(e.target.value || 4))}
              />
            </div>
            <div>
              <div className="vp-label">视频召回数</div>
              <input
                type="number"
                value={settings?.knowledge_bridge?.top_k_video || 6}
                onChange={e => update('knowledge_bridge.top_k_video', Number(e.target.value || 6))}
              />
            </div>
            <div>
              <div className="vp-label">项目作用域</div>
              <select
                value={settings?.knowledge_bridge?.project_scope_mode || 'shared'}
                onChange={e => update('knowledge_bridge.project_scope_mode', e.target.value)}
              >
                <option value="shared">共享知识库</option>
                <option value="project">按项目隔离</option>
              </select>
            </div>
          </div>
          <div className="global-settings-actions" style={{marginTop:'12px'}}>
            <button className="btn btn-ghost" onClick={testKnowledgeBridge} disabled={bridgeTesting || loading}>
              {bridgeTesting ? '检测中...' : '测试连通'}
            </button>
            <span className="global-settings-meta">桌面服务默认地址：`http://127.0.0.1:8765`</span>
          </div>
          {bridgeHealth && (
            <div className="global-settings-meta" style={{marginTop:'10px'}}>
              {bridgeHealth.ok
                ? `知识库服务在线，当前条目 ${bridgeHealth?.service?.entries ?? 0} 条，分块 ${bridgeHealth?.service?.chunks ?? 0} 条。`
                : `状态：${bridgeHealth.detail || '未启用或不可用'}`}
            </div>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-header"><span className="step-num">3</span>快速入库</div>
        <div className="card-body">
          <QuickIngestPanel project={project} toast={toast} bridgeEnabled={!!settings.knowledge_bridge?.enabled} />
        </div>
      </div>

      <div className="card">
        <div className="card-header"><span className="step-num">4</span>文生图提示词模板</div>
        <div className="card-body">
          <div className="global-settings-meta" style={{marginBottom:'12px'}}>
            选择一套模板后，AI 只生成造型描述，画风质感/图片形式/补充要求由模板自动拼接。内置模板可编辑但不可删除。
          </div>
          <div style={{display:'flex', gap:'8px', flexWrap:'wrap', marginBottom:'12px'}}>
            {imgTplList.map(tpl => (
              <div key={tpl.name} style={{display:'flex', alignItems:'center', gap:'4px'}}>
                <button
                  className={`btn ${imgTplSelected === tpl.name ? 'btn-primary' : 'btn-ghost'}`}
                  style={{fontSize:'13px', padding:'4px 10px'}}
                  onClick={() => applyTplToProject(tpl.name)}
                >
                  {tpl.name}
                  {imgTplSelected === tpl.name && ' ✓'}
                </button>
                <button
                  className="btn btn-ghost"
                  style={{fontSize:'12px', padding:'3px 7px'}}
                  onClick={() => startEditTpl(tpl)}
                  title="编辑"
                >✏️</button>
                {!BUILTIN_TPL_NAMES.includes(tpl.name) && (
                  <button
                    className="btn btn-ghost"
                    style={{fontSize:'12px', padding:'3px 7px', color:'var(--color-error,#f44336)'}}
                    onClick={() => deleteImgTpl(tpl.name)}
                    title="删除"
                  >✕</button>
                )}
              </div>
            ))}
          </div>

          {imgTplEditing && (
            <div style={{border:'1px solid var(--border-color,#333)', borderRadius:'8px', padding:'14px', marginBottom:'12px'}}>
              <div style={{fontWeight:'600', marginBottom:'10px', fontSize:'14px'}}>编辑：{imgTplEditing.name}</div>
              <div className="vp-label">画风质感（决定写实/动漫方向的锚点词）</div>
              <textarea
                rows={2}
                value={imgTplEditing.style_quality || ''}
                onChange={e => setImgTplEditing(prev => ({...prev, style_quality: e.target.value}))}
                placeholder="如：3D次世代渲染，超写实皮肤，电影级光影，CG质感"
                style={{marginBottom:'10px'}}
              />
              <div className="vp-label">图片形式（视图排版、景别）</div>
              <textarea
                rows={2}
                value={imgTplEditing.image_form || ''}
                onChange={e => setImgTplEditing(prev => ({...prev, image_form: e.target.value}))}
                placeholder="如：角色设定图，四视图排版，正面、侧面、背面全身立绘+头部特写"
                style={{marginBottom:'10px'}}
              />
              <div className="vp-label">补充要求（背景、姿势、氛围，可引用造型关键词）</div>
              <textarea
                rows={3}
                value={imgTplEditing.extra_notes || ''}
                onChange={e => setImgTplEditing(prev => ({...prev, extra_notes: e.target.value}))}
                placeholder="如：纯白背景，正面站姿端庄，整体氛围高级感"
                style={{marginBottom:'10px'}}
              />
              <div style={{display:'flex', gap:'8px'}}>
                <button className="btn btn-primary" onClick={saveImgTpl} disabled={imgTplSaving}>
                  {imgTplSaving ? '保存中...' : '保存模板'}
                </button>
                <button className="btn btn-ghost" onClick={() => setImgTplEditing(null)}>取消</button>
              </div>
            </div>
          )}

          <div style={{display:'flex', gap:'8px', alignItems:'center'}}>
            <input
              value={imgTplNewName}
              onChange={e => setImgTplNewName(e.target.value)}
              placeholder="新模板名称"
              style={{width:'160px'}}
            />
            <button className="btn btn-ghost" onClick={createImgTpl} disabled={imgTplSaving}>
              + 新建模板
            </button>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header"><span className="step-num">5</span>保存与同步</div>
        <div className="card-body">
          <div className="global-settings-actions">
            <button
              data-testid="global-settings-save"
              className="btn btn-primary"
              onClick={save}
              disabled={saving || loading || !isDirty}
            >
              {saving ? '⏳ 保存中...' : (isDirty ? '💾 保存设定' : '✅ 已保存')}
            </button>
            <button
              data-testid="global-settings-reload"
              className="btn btn-ghost"
              onClick={loadSettings}
              disabled={loading}
            >
              ↻ 重新加载
            </button>
            <button className="btn btn-ghost" onClick={resetToDefaults} disabled={loading || saving}>恢复默认</button>
            <span className="global-settings-meta">保存后会自动同步到运行时 API 配置</span>
          </div>
        </div>
      </div>
    </div>
  );
}
