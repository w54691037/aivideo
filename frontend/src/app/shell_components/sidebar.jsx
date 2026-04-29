/**
 * 侧边栏组件：项目选择、新建/删除、模型配置、全局设定、剧本创作、
 * 项目基线设置（画幅/图片质量/视频质量/风格基线）、Pipeline 导航。
 * NAV 定义于 core/helpers.jsx。
 */

function Sidebar({
  activeWorkflowStep,
  onNavigateStep,
  projects,
  currentProject,
  projectData,
  setCurrentProject,
  onNewProject,
  onDeleteProject,
  onOpenApiSettings,
  onOpenStory,
  onGoGlobalSettings,
  outputAspectOptions = [],
  onProjectConfigChanged = null,
  stageStatus = {},
  workflowStatus = {},
}) {
  const [baselineOpen, setBaselineOpen] = useState(false);
  const [baselineAspect, setBaselineAspect] = useState('16:9');
  const [baselineImageQuality, setBaselineImageQuality] = useState('2k');
  const [baselineVideoQuality, setBaselineVideoQuality] = useState('1080p');
  const [baselineStyle, setBaselineStyle] = useState('');
  const [baselineSaving, setBaselineSaving] = useState(false);

  useEffect(() => {
    const gs = projectData?.global_settings || {};
    const dp = gs?.default_params || {};
    const sb = projectData?.storyboard_settings || {};
    const rawAspect = String(sb?.output_aspect || dp?.aspect_ratio || '16:9').trim();
    const rawImageQuality = String(dp?.image_quality || '').trim().toLowerCase();
    const rawVideoQuality = String(
      dp?.video_quality
      || (String(sb?.video_resolution || '').trim().toLowerCase())
      || '1080p'
    ).trim().toLowerCase();

    setBaselineAspect(rawAspect === '9:16' ? '9:16' : '16:9');
    setBaselineImageQuality(rawImageQuality === '4k' ? '4k' : '2k');
    setBaselineVideoQuality(rawVideoQuality === '720p' ? '720p' : '1080p');
    setBaselineStyle(String(projectData?.style?.base || '').trim());
  }, [currentProject?.id, projectData?.global_settings, projectData?.storyboard_settings, projectData?.style?.base]);

  async function saveBaseline() {
    if (!currentProject?.id) return;
    setBaselineSaving(true);
    try {
      const pid = currentProject.id;
      const model = projectData?.video_model || projectData?.storyboard?.video_model || 'seedance2.0';

      const vmRes = await fetch(`${API}/api/video-model-config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: pid,
          video_model: model,
          output_aspect: baselineAspect,
          output_resolution: baselineVideoQuality.toUpperCase(),
        }),
      });
      const vmData = await vmRes.json().catch(() => ({}));
      if (!vmRes.ok) throw new Error(vmData.detail || '画幅/视频质量保存失败');

      const outputQuality = baselineImageQuality === '4k' ? 'high' : 'medium';
      const gsRes = await fetch(`${API}/api/settings/${pid}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          global_settings: {
            default_params: {
              aspect_ratio: baselineAspect,
              image_quality: baselineImageQuality,
              video_quality: baselineVideoQuality,
              output_quality: outputQuality,
            },
          },
        }),
      });
      const gsData = await gsRes.json().catch(() => ({}));
      if (!gsRes.ok) throw new Error(gsData.detail || '图片质量保存失败');

      const styleRes = await fetch(`${API}/api/style/update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: pid,
          layer: 'base',
          rule: baselineStyle,
        }),
      });
      const styleData = await styleRes.json().catch(() => ({}));
      if (!styleRes.ok) throw new Error(styleData.detail || '风格基线保存失败');

      const ps = projectData?.project_settings || {};
      const psRes = await fetch(`${API}/api/project-settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: pid,
          world_setting: baselineStyle,
          visual_style: ps?.visual_style || '',
          sound_style: ps?.sound_style || '',
          character_setting: ps?.character_setting || '',
        }),
      });
      const psData = await psRes.json().catch(() => ({}));
      if (!psRes.ok) throw new Error(psData.detail || '项目基线写入失败');

      onProjectConfigChanged && onProjectConfigChanged();
    } catch (err) {
      console.error('保存项目基线失败:', err);
      alert(`保存失败：${err.message || err}`);
    } finally {
      setBaselineSaving(false);
    }
  }

  return (
    <div className="sidebar">
      <div className="sidebar-logo">
        <h1>漫剧<br/>AI工作室</h1>
        <span>Manga AI Studio</span>
      </div>
      <div className="sidebar-project">
        <div style={{display:'flex',gap:'4px',alignItems:'center'}}>
          <select
            data-testid="project-select"
            value={currentProject?.id || ''}
            onChange={e => {
              const p = projects.find(x => x.id === e.target.value);
              if (p) setCurrentProject(p);
            }}
            style={{flex:1}}
          >
            <option value="">-- 选择项目 --</option>
            {projects.map(p => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          {!!currentProject?.id && (
            <button
              className="btn-icon-danger"
              title="删除项目"
              onClick={onDeleteProject}
              style={{flexShrink:0,padding:'4px 7px',borderRadius:'var(--radius-sm)',border:'1px solid var(--color-danger,#e53e3e)',background:'transparent',color:'var(--color-danger,#e53e3e)',cursor:'pointer',fontSize:'13px',lineHeight:1}}
            >🗑</button>
          )}
        </div>
        <button className="btn-new-project" onClick={onNewProject}>＋ 新建项目</button>
        <button
          className="btn-upload-script"
          onClick={onOpenApiSettings}
          disabled={!currentProject?.id}
          title={!currentProject?.id ? '请先选择项目' : '为当前项目配置模型'}
          style={!currentProject?.id ? {opacity:0.45,cursor:'not-allowed'} : {}}
        >⚙️ 模型配置</button>
        <button className="btn-upload-script" onClick={onGoGlobalSettings}>🎨 全局设定</button>
        <button className="btn-upload-script" onClick={onOpenStory}>✍️ 剧本创作</button>
        {!!currentProject?.id && (
          <div style={{marginTop:'8px', borderTop:'1px dashed var(--color-border-sidebar-input)', paddingTop:'8px'}}>
            <button
              className="btn-upload-script"
              onClick={() => setBaselineOpen(v => !v)}
              style={{marginTop: 0}}
            >
              {baselineOpen ? '▾' : '▸'} 项目基线设置
            </button>
            {baselineOpen && (
              <div style={{marginTop:'8px', display:'grid', gap:'6px'}}>
                <div style={{fontSize:'11px', color:'var(--color-text-sidebar-muted)'}}>画幅</div>
                <select value={baselineAspect} onChange={e => setBaselineAspect(e.target.value)}>
                  {(outputAspectOptions.length ? outputAspectOptions : [{ value: '16:9', label: '16:9 横屏' }, { value: '9:16', label: '9:16 竖屏' }]).map(opt => (
                    <option key={opt.value} value={opt.value}>{opt.label || opt.value}</option>
                  ))}
                </select>
                <div style={{fontSize:'11px', color:'var(--color-text-sidebar-muted)'}}>图片质量</div>
                <select value={baselineImageQuality} onChange={e => setBaselineImageQuality(e.target.value)}>
                  <option value="2k">2K</option>
                  <option value="4k">4K（失败自动降级2K）</option>
                </select>
                <div style={{fontSize:'11px', color:'var(--color-text-sidebar-muted)'}}>视频质量</div>
                <select value={baselineVideoQuality} onChange={e => setBaselineVideoQuality(e.target.value)}>
                  <option value="720p">720P</option>
                  <option value="1080p">1080P</option>
                </select>
                <div style={{fontSize:'11px', color:'var(--color-text-sidebar-muted)'}}>风格基线（剧本/提取/生图共用）</div>
                <textarea
                  rows={3}
                  value={baselineStyle}
                  onChange={e => setBaselineStyle(e.target.value)}
                  placeholder="如：写实国风、暖色电影光、低饱和冷灰背景"
                  style={{
                    width:'100%',
                    borderRadius:'6px',
                    border:'1px solid var(--color-border-sidebar-input)',
                    background:'var(--color-bg-sidebar-input)',
                    color:'var(--color-text-sidebar-input)',
                    padding:'6px 8px',
                    fontSize:'12px',
                    resize:'vertical',
                  }}
                />
                <button className="btn-new-project" onClick={saveBaseline} disabled={baselineSaving}>
                  {baselineSaving ? '保存中...' : '💾 保存项目基线'}
                </button>
              </div>
            )}
          </div>
        )}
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
    </div>
  );
}
