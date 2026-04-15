const DEFAULT_GLOBAL_SETTINGS_UI = {
  ai_model: {
    story_model: 'deepseek-chat',
    image_model: 'wan-2.2',
    video_model: 'seedance-2.0',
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
};

function GlobalSettingsPage({ project, toast, onUpdated, runtimeApi = {}, onSyncRuntime = null }) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [settings, setSettings] = useState(DEFAULT_GLOBAL_SETTINGS_UI);
  const [lastUpdated, setLastUpdated] = useState('');
  const [validationErrors, setValidationErrors] = useState([]);
  const [baselineSnapshot, setBaselineSnapshot] = useState('');

  useEffect(() => {
    if (!project?.id) return;
    loadSettings();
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
    if (!merged.default_params || typeof merged.default_params !== 'object') {
      merged.default_params = {};
    }
    const validAspect = OUTPUT_ASPECT_OPTIONS.some(opt => opt.value === merged?.default_params?.aspect_ratio);
    if (!validAspect) merged.default_params.aspect_ratio = '16:9';
    const validQuality = ['high', 'medium', 'low'].includes(String(merged?.default_params?.output_quality || '').toLowerCase());
    if (!validQuality) merged.default_params.output_quality = 'high';
    const validImageQuality = ['2k', '4k'].includes(String(merged?.default_params?.image_quality || '').toLowerCase());
    if (!validImageQuality) merged.default_params.image_quality = '2k';
    const validVideoQuality = ['720p', '1080p'].includes(String(merged?.default_params?.video_quality || '').toLowerCase());
    if (!validVideoQuality) merged.default_params.video_quality = '1080p';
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
    if (!String(aiModel.story_model || '').trim()) errors.push('文字模型不能为空');
    if (!String(aiModel.image_model || '').trim()) errors.push('图片模型不能为空');
    if (!String(aiModel.video_model || '').trim()) errors.push('视频模型不能为空');

    const defaultParams = nextSettings?.default_params || {};
    if (!OUTPUT_ASPECT_OPTIONS.some(opt => opt.value === defaultParams.aspect_ratio)) {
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
    } catch (e) {
      toast(`读取全局设定失败：${e.message || e}`, 'error');
    }
    setLoading(false);
  }

  function update(path, value) {
    setValidationErrors([]);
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
        <div className="card-header"><span className="step-num">1</span>AI 模型配置</div>
        <div className="card-body">
          <div className="global-settings-grid">
            <div>
              <div className="vp-label">文字模型</div>
              <input
                data-testid="global-settings-story-model"
                value={settings.ai_model.story_model || ''}
                onChange={e => update('ai_model.story_model', e.target.value)}
              />
            </div>
            <div>
              <div className="vp-label">图片模型</div>
              <input value={settings.ai_model.image_model || ''} onChange={e => update('ai_model.image_model', e.target.value)} />
            </div>
            <div>
              <div className="vp-label">视频模型</div>
              <input value={settings.ai_model.video_model || ''} onChange={e => update('ai_model.video_model', e.target.value)} />
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header"><span className="step-num">2</span>默认参数</div>
        <div className="card-body">
          <div className="global-settings-grid compact">
            <div>
              <div className="vp-label">宽高比</div>
              <select value={settings.default_params.aspect_ratio || '16:9'} onChange={e => update('default_params.aspect_ratio', e.target.value)}>
                {OUTPUT_ASPECT_OPTIONS.map(opt => (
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
        <div className="card-header"><span className="step-num">3</span>保存与同步</div>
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
