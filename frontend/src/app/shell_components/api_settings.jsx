/**
 * API 配置模态框：文本/图片/视频模型的提供商、Key、Endpoint 配置。
 * 支持多提供商独立保存 Key、中转 API、连接测试。
 */

function ApiSettingsModal({
  onClose,
  projectId = '',
  projectName = '',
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
  videoProvider,
  setVideoProvider,
  videoEndpoint,
  setVideoEndpoint,
  videoStatusEndpoint,
  setVideoStatusEndpoint,
  videoModelId,
  setVideoModelId,
  videoBaseUrl,
  setVideoBaseUrl,
  videoModelName,
  setVideoModelName,
  videoSecretKey,
  setVideoSecretKey,
  videoPublicBaseUrl,
  setVideoPublicBaseUrl,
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
  const [imageBaseUrl, setImageBaseUrl] = useState('');
  const [imageRelayModel, setImageRelayModel] = useState('gpt-image-2');
  const [saving, setSaving] = useState(false);
  const [customBaseUrl, setCustomBaseUrl] = useState('');
  const [aiTesting, setAiTesting] = useState(false);
  const [aiTestResult, setAiTestResult] = useState(null);
  const [videoTesting, setVideoTesting] = useState(false);
  const [videoTestResult, setVideoTestResult] = useState(null);
  const [tunnelStatus, setTunnelStatus] = useState(null); // null=未检查, {installed,running,public_url}
  const [tunnelLoading, setTunnelLoading] = useState(false);
  const [providerKeys, setProviderKeys] = useState({});

  const activeProvider = useMemo(
    () => providerItems.find(item => item.key === textProvider) || null,
    [providerItems, textProvider]
  );
  const textModelCandidates = activeProvider?.models || [];
  const currentProviderKey = providerKeys[textProvider] ?? '';

  useEffect(() => {
    const mc = currentModelConfig && typeof currentModelConfig === 'object' ? currentModelConfig : {};
    const aiModel = currentGlobalSettings?.ai_model && typeof currentGlobalSettings.ai_model === 'object'
      ? currentGlobalSettings.ai_model : {};
    const savedKeys = currentGlobalSettings?.api_keys && typeof currentGlobalSettings.api_keys === 'object'
      ? currentGlobalSettings.api_keys : {};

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
    setCustomBaseUrl(String(aiModel.text_base_url || '').trim());

    const imgProviderCfg = currentGlobalSettings?.image_provider || {};
    setImageBaseUrl(String(imgProviderCfg.base_url || '').trim());
    setImageRelayModel(String(imgProviderCfg.model_name || 'gpt-image-2').trim());

    const restored = {};
    for (const pk of ['deepseek', 'openai', 'anthropic', 'claude', 'gemini', 'doubao', 'custom']) {
      if (savedKeys[pk]) restored[pk] = savedKeys[pk];
    }
    if (!restored[nextProvider] && savedKeys.text) restored[nextProvider] = savedKeys.text;
    if (!restored[nextProvider] && textApiKey) restored[nextProvider] = textApiKey;
    setProviderKeys(restored);
  }, [currentModelConfig, currentGlobalSettings, providerItems, fallbackProvider]);

  function handleTextProviderChange(nextProvider) {
    setTextProvider(nextProvider);
    const meta = providerItems.find(item => item.key === nextProvider) || null;
    const defaultTextModel = String(meta?.defaultModel || '').trim();
    if (defaultTextModel) setTextModelName(defaultTextModel);
  }

  function handleProviderKeyChange(val) {
    setProviderKeys(prev => ({ ...prev, [textProvider]: val }));
    setTextApiKey(val);
  }

  async function saveAndClose() {
    const pid = String(projectId || '').trim();
    const normalizedTextModel = String(textModelName || '').trim();
    const normalizedImageModel = String(imageModelName || '').trim() || 'wan-2.2';
    const activeKey = providerKeys[textProvider] || '';

    if (!pid) {
      if (activeKey) localStorage.setItem('manga_text_api_key', activeKey);
      if (imageApiKey) localStorage.setItem('manga_image_api_key', imageApiKey);
      if (videoApiKey) localStorage.setItem('manga_video_api_key_val', videoApiKey);
      toast && toast('API Key 已暂存，选择项目后请重新保存以持久化', 'info');
      onClose();
      return;
    }

    if (!normalizedTextModel) {
      toast && toast('请填写文字模型名称', 'error');
      return;
    }
    if (!textProvider) {
      toast && toast('请先选择文字模型提供商', 'error');
      return;
    }
    if (textProvider === 'custom' && !customBaseUrl.trim()) {
      toast && toast('自定义中转需要填写中转地址', 'error');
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
          api_key: activeKey,
          img_provider: '',
          img_api_key: String(imageApiKey || ''),
        }),
      });
      const modelData = await modelRes.json().catch(() => ({}));
      if (!modelRes.ok) throw new Error(modelData.detail || '模型配置保存失败');

      const currentGlobal = currentGlobalSettings && typeof currentGlobalSettings === 'object'
        ? JSON.parse(JSON.stringify(currentGlobalSettings)) : {};
      if (!currentGlobal.ai_model || typeof currentGlobal.ai_model !== 'object') currentGlobal.ai_model = {};
      if (!currentGlobal.api_keys || typeof currentGlobal.api_keys !== 'object') currentGlobal.api_keys = {};

      currentGlobal.ai_model.story_model = normalizedTextModel;
      currentGlobal.ai_model.image_model = normalizedImageModel;
      currentGlobal.image_provider = {
        base_url: imageBaseUrl.trim().replace(/\/+$/, ''),
        model_name: imageRelayModel.trim() || 'gpt-image-2',
      };
      currentGlobal.ai_model.text_base_url = customBaseUrl.trim().replace(/\/+$/, '');
      for (const [pk, pv] of Object.entries(providerKeys)) {
        if (pv) currentGlobal.api_keys[pk] = pv;
      }
      currentGlobal.api_keys.text = activeKey;
      currentGlobal.api_keys.image = String(imageApiKey || '');
      currentGlobal.api_keys.video = String(videoApiKey || '');

      const settingsRes = await fetch(`${API}/api/settings/${pid}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ global_settings: currentGlobal }),
      });
      const settingsData = await settingsRes.json().catch(() => ({}));
      if (!settingsRes.ok) throw new Error(settingsData.detail || '全局设定保存失败');

      if (activeKey) localStorage.setItem('manga_text_api_key', activeKey);
      setTextApiKey(activeKey);
      toast && toast('模型配置已保存', 'success');
      onConfigSaved && onConfigSaved();
      onClose();
    } catch (e) {
      toast && toast(`保存失败：${e.message || e}`, 'error');
    }
    setSaving(false);
  }

  const imageModelSuggestions = ['wan-2.2', 'wan-2.2-plus', 'flux-dev', 'sdxl'];

  async function testConnection() {
    const apiKey = providerKeys[textProvider] || '';
    const modelName = textModelName.trim();
    const baseUrl = customBaseUrl.trim().replace(/\/+$/, '');
    if (!apiKey.trim()) { toast && toast('请先填写 API Key', 'error'); return; }
    if (!modelName) { toast && toast('请先填写模型名称', 'error'); return; }
    if (textProvider === 'custom' && !baseUrl) { toast && toast('自定义中转需要填写中转地址', 'error'); return; }
    setAiTesting(true);
    setAiTestResult(null);
    try {
      const res = await fetch(`${API}/api/test-ai-connection`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ api_key: apiKey, model_name: modelName, base_url: baseUrl || null, provider: textProvider }),
      });
      const data = await res.json().catch(() => ({}));
      setAiTestResult(data.ok
        ? { ok: true, msg: `连接成功，回复：${data.reply}` }
        : { ok: false, msg: data.error || '连接失败' });
    } catch (e) {
      setAiTestResult({ ok: false, msg: String(e) });
    }
    setAiTesting(false);
  }

  async function testVideoConnection() {
    if (!videoApiKey.trim()) { toast && toast('请先填写视频 API Key', 'error'); return; }
    const baseUrl = videoBaseUrl.trim();
    if (!baseUrl) { toast && toast('请先填写中转 API 地址', 'error'); return; }
    setVideoTesting(true);
    setVideoTestResult(null);
    try {
      const res = await fetch(`${API}/api/test-video-connection`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ api_key: videoApiKey.trim(), base_url: videoBaseUrl.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      setVideoTestResult(data.ok
        ? { ok: true, msg: data.reply }
        : { ok: false, msg: data.error || '连接失败' });
    } catch (e) {
      setVideoTestResult({ ok: false, msg: String(e) });
    }
    setVideoTesting(false);
  }

  async function checkTunnelStatus() {
    try {
      const res = await fetch(`${API}/api/system/ngrok/status`);
      const data = await res.json().catch(() => ({}));
      setTunnelStatus(data.ok ? data : { installed: false, running: false, public_url: '' });
    } catch (e) {
      setTunnelStatus({ installed: false, running: false, public_url: '' });
    }
  }

  async function startTunnel() {
    setTunnelLoading(true);
    try {
      const res = await fetch(`${API}/api/system/ngrok/start`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (data.ok && data.public_url) {
        setVideoPublicBaseUrl(data.public_url);
        toast && toast('隧道已启动', 'success');
      } else {
        toast && toast(data.error || '启动隧道失败', 'error');
      }
      await checkTunnelStatus();
    } catch (e) {
      toast && toast('启动隧道失败: ' + String(e), 'error');
    }
    setTunnelLoading(false);
  }

  async function stopTunnel() {
    setTunnelLoading(true);
    try {
      await fetch(`${API}/api/system/ngrok/stop`, { method: 'POST' });
      setVideoPublicBaseUrl('');
      toast && toast('隧道已停止', 'info');
      await checkTunnelStatus();
    } catch (e) {
      toast && toast('停止隧道失败: ' + String(e), 'error');
    }
    setTunnelLoading(false);
  }

  useEffect(() => { checkTunnelStatus(); }, []);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{maxWidth:'1100px',width:'92vw'}} onClick={e => e.stopPropagation()}>
        <div className="modal-head">{projectName ? `为「${projectName}」配置模型` : '模型 API 配置中心'}</div>
        <div className="modal-body" style={{maxHeight:'70vh',overflowY:'auto'}}>
          <div className="api-settings-grid">
            <div className="api-setting-card">
              <h4>1. 文本模型（小说创作 / 剧本提炼 / 提示词生成）</h4>
              <div className="api-setting-label">提供商</div>
              <select value={textProvider} onChange={e => handleTextProviderChange(e.target.value)}>
                {providerItems.map(item => (
                  <option key={item.key} value={item.key}>{item.label}</option>
                ))}
              </select>
              <div className="api-setting-label" style={{marginTop:'8px'}}>中转地址（Base URL）<span style={{marginLeft:'4px',color:'var(--color-text-tertiary)',fontSize:'var(--font-size-2xs)'}}>可选，使用中转服务时填写</span></div>
              <input
                value={customBaseUrl}
                onChange={e => { setCustomBaseUrl(e.target.value); setAiTestResult(null); }}
                placeholder="例如：https://aicodelink.top"
              />
              <div className="api-setting-label" style={{marginTop:'8px'}}>
                {activeProvider?.label || textProvider} API Key
                {providerKeys[textProvider] && <span style={{marginLeft:'6px',color:'var(--color-success)',fontSize:'var(--font-size-2xs)'}}>✓ 已配置</span>}
              </div>
              <input
                type="password"
                value={currentProviderKey}
                onChange={e => handleProviderKeyChange(e.target.value)}
                placeholder={`输入 ${activeProvider?.label || textProvider} API Key`}
              />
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
              {providerItems.length > 1 && (
                <div style={{marginTop:'8px',display:'flex',flexWrap:'nowrap',gap:'4px',overflowX:'auto',paddingBottom:'2px'}}>
                  {providerItems.map(item => (
                    <span key={item.key} style={{
                      flexShrink: 0,
                      fontSize:'var(--font-size-2xs)',
                      padding:'2px 7px',
                      borderRadius:'var(--radius-full)',
                      whiteSpace:'nowrap',
                      background: providerKeys[item.key] ? 'var(--color-success-light,#e6f4ea)' : 'var(--color-neutral-100)',
                      color: providerKeys[item.key] ? 'var(--color-success)' : 'var(--color-text-tertiary)',
                      border:'1px solid',
                      borderColor: providerKeys[item.key] ? 'var(--color-success)' : 'var(--color-border-primary)',
                    }}>
                      {item.label.replace(/\s*\(.*?\)/, '')} {providerKeys[item.key] ? '✓' : '—'}
                    </span>
                  ))}
                </div>
              )}
              <div style={{marginTop:'12px',display:'flex',alignItems:'center',gap:'10px',flexWrap:'wrap'}}>
                <button
                  className="btn btn-ghost"
                  type="button"
                  onClick={testConnection}
                  disabled={aiTesting || saving}
                  style={{fontSize:'var(--font-size-sm)'}}
                >
                  {aiTesting ? '测试中...' : '测试连接'}
                </button>
                {aiTestResult && (
                  <span style={{
                    fontSize:'var(--font-size-sm)',
                    color: aiTestResult.ok ? 'var(--color-success,#4caf50)' : 'var(--color-error,#f44336)',
                  }}>
                    {aiTestResult.ok ? '✓' : '✗'} {aiTestResult.msg}
                  </span>
                )}
              </div>
              <p>切换提供商时各自的 Key 独立保存，不会互相覆盖。</p>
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
              <div style={{borderTop:'1px solid var(--color-border-primary)',margin:'12px 0 10px',paddingTop:'10px'}}>
                <div className="api-setting-label" style={{marginBottom:'6px',fontWeight:600}}>中转 API（OpenAI 兼容，填写后优先使用）</div>
                <input
                  value={imageBaseUrl}
                  onChange={e => setImageBaseUrl(e.target.value)}
                  placeholder="中转地址，如 https://aicodelink.top"
                />
                <input
                  value={imageRelayModel}
                  onChange={e => setImageRelayModel(e.target.value)}
                  placeholder="模型名称，如 gpt-image-2"
                  style={{marginTop:'8px'}}
                />
              </div>
              <p>填写中转地址后走 OpenAI 兼容图片接口；否则走上方直连模型。</p>
            </div>

            <div className="api-setting-card">
              <h4>3. 视频模型</h4>
              <div className="api-setting-label" style={{marginBottom:'6px'}}>模型提供商</div>
              <select
                value={videoProvider}
                onChange={e => {
                  const v = e.target.value;
                  setVideoProvider(v);
                  const defaults = VIDEO_PROVIDER_DEFAULTS[v];
                  if (defaults) {
                    if (defaults.endpoint && !videoEndpoint) setVideoEndpoint(defaults.endpoint);
                    if (defaults.modelId && !videoModelId) setVideoModelId(defaults.modelId);
                  }
                }}
              >
                {VIDEO_PROVIDERS.map(p => (
                  <option key={p.value} value={p.value} style={{background:'#333',color:'#fff'}}>{p.label}</option>
                ))}
              </select>
              {(() => {
                const pType = (VIDEO_PROVIDERS.find(p => p.value === videoProvider) || {}).type;
                return (
                  <>
                    <div className="api-setting-label" style={{marginTop:'14px',marginBottom:'6px'}}>API Key / Token</div>
                    <input
                      type="password"
                      value={videoApiKey}
                      onChange={e => setVideoApiKey(e.target.value)}
                      placeholder="视频服务 API Key 或 Token"
                    />
                    {pType === 'proxy' ? (
                      <>
                        <div style={{borderTop:'1px solid var(--color-border-primary)',margin:'12px 0 10px',paddingTop:'10px'}}>
                          <div className="api-setting-label" style={{marginBottom:'6px',fontWeight:600}}>中转 API 地址</div>
                          <input
                            value={videoBaseUrl}
                            onChange={e => setVideoBaseUrl(e.target.value)}
                            placeholder="中转地址，如 https://api.example.com/v1"
                          />
                          <input
                            value={videoModelName}
                            onChange={e => setVideoModelName(e.target.value)}
                            placeholder="模型名称，如 grok-video-3"
                            style={{marginTop:'8px'}}
                          />
                          <div style={{display:'flex', alignItems:'center', gap:'10px', marginTop:'8px'}}>
                            <button className="btn btn-ghost" onClick={testVideoConnection} disabled={videoTesting || saving}>
                              {videoTesting ? '测试中...' : '测试连接'}
                            </button>
                            {videoTestResult && (
                              <span style={{fontSize:'13px', color: videoTestResult.ok ? 'var(--color-success,#4caf50)' : 'var(--color-error,#f44336)'}}>
                                {videoTestResult.ok ? '✓' : '✗'} {videoTestResult.msg}
                              </span>
                            )}
                          </div>
                        </div>
                      </>
                    ) : pType === 'volcengine' ? (
                      <div style={{borderTop:'1px solid var(--color-border-primary)',margin:'12px 0 10px',paddingTop:'10px'}}>
                        <div className="api-setting-label" style={{marginBottom:'6px',fontWeight:600}}>火山引擎配置</div>
                        <input
                          value={videoEndpoint}
                          onChange={e => setVideoEndpoint(e.target.value)}
                          placeholder="API 地址，默认 https://visual.volcengineapi.com"
                        />
                        <input
                          value={videoModelId}
                          onChange={e => setVideoModelId(e.target.value)}
                          placeholder="服务标识（默认为 pippit_iv2v_v20_cvtob_with_vinput）"
                          style={{marginTop:'8px'}}
                        />
                        <div className="api-setting-label" style={{marginTop:'12px',marginBottom:'6px'}}>Access Key ID</div>
                        <input
                          value={videoApiKey}
                          onChange={e => setVideoApiKey(e.target.value)}
                          placeholder="火山引擎 Access Key ID"
                        />
                        <div className="api-setting-label" style={{marginTop:'8px',marginBottom:'6px'}}>Secret Access Key</div>
                        <input
                          type="password"
                          value={videoSecretKey}
                          onChange={e => setVideoSecretKey(e.target.value)}
                          placeholder="火山引擎 Secret Access Key"
                        />
                        <div className="api-setting-label" style={{marginTop:'8px',marginBottom:'6px'}}>公网访问地址（可选）</div>
                        <div style={{display:'flex', gap:'8px', alignItems:'center'}}>
                          <input
                            value={videoPublicBaseUrl}
                            onChange={e => setVideoPublicBaseUrl(e.target.value)}
                            placeholder="如 https://xxxx.ngrok.io（图片需公网可访问）"
                            style={{flex:1}}
                          />
                          <button
                            className="btn btn-ghost"
                            onClick={startTunnel}
                            disabled={tunnelLoading || tunnelStatus?.running}
                            title="自动启动 ngrok 隧道"
                            style={{whiteSpace:'nowrap', flexShrink:0}}
                          >
                            {tunnelLoading ? '启动中...' : tunnelStatus?.running ? '已连接' : '启动隧道'}
                          </button>
                          {tunnelStatus?.running && (
                            <button
                              className="btn btn-ghost"
                              onClick={stopTunnel}
                              disabled={tunnelLoading}
                              style={{whiteSpace:'nowrap', flexShrink:0, color:'var(--color-error,#f44336)'}}
                            >
                              停止
                            </button>
                          )}
                        </div>
                        <div style={{marginTop:'6px',fontSize:'12px',color:'rgba(255,255,255,0.45)'}}>
                          API 默认地址 https://visual.volcengineapi.com，使用 Signature V4 签名鉴权（Region: cn-north-1, Service: cv）。留空则使用 data URI 作为回退。
                        </div>
                      </div>
                    ) : (
                      <div style={{borderTop:'1px solid var(--color-border-primary)',margin:'12px 0 10px',paddingTop:'10px'}}>
                        <div className="api-setting-label" style={{marginBottom:'6px',fontWeight:600}}>直连服务地址</div>
                        <input
                          value={videoEndpoint}
                          onChange={e => setVideoEndpoint(e.target.value)}
                          placeholder="提交接口 URL（如: http://IP:8443/v1/video/jobs）"
                        />
                        <input
                          value={videoStatusEndpoint}
                          onChange={e => setVideoStatusEndpoint(e.target.value)}
                          placeholder="状态接口 URL（如: http://IP:8443/v1/video/jobs/{job_id}）"
                          style={{marginTop:'8px'}}
                        />
                        <input
                          value={videoModelId}
                          onChange={e => setVideoModelId(e.target.value)}
                          placeholder="模型 ID（选填）"
                          style={{marginTop:'8px'}}
                        />
                      </div>
                    )}
                  </>
                );
              })()}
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
