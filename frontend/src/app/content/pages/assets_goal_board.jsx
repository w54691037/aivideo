// AssetGoalBoard — Step 2: 生图目标看板（按剧情顺序），仅在 onOpenTargetStudio 存在时渲染
function AssetGoalBoard({
  project,
  assets,
  outputAspect,
  outputAspectOptions,
  imageQuality,
  savingAspect,
  savingImageQuality,
  filterText,
  setFilterText,
  tab,
  setTab,
  goalParentMode,
  setGoalParentMode,
  goalExplorerContext,
  goalExplorerPath,
  characterHierarchyRoots,
  goalCategoryCounts,
  sceneGoalCards,
  onSaveOutputAspect,
  onSaveImageQuality,
  onOpenApiSettings,
  onOpenTargetStudio,
  openGoalFolder,
  goGoalExplorerBack,
  jumpGoalExplorer,
  setGoalExplorerPath,
}) {
  const aspectMeta = getAspectMeta(outputAspect);

  return (
    <div className="card">
      <div className="card-header"><span className="step-num">2</span>生图目标看板（按剧情顺序）</div>
      <div className="card-body">
        <div className="model-config-hint" style={{marginBottom:'10px'}}>
          <div className="left">
            <span>📐</span>
            <span>统一画幅：{aspectMeta.label}（{aspectMeta.resolution}） · 图片质量：{imageQuality.toUpperCase()}</span>
          </div>
          <div style={{display:'flex', gap:'8px', flexWrap:'wrap'}}>
            <select
              value={outputAspect}
              disabled={savingAspect}
              onChange={e => onSaveOutputAspect(e.target.value)}
              style={{ minWidth:'140px', background:'var(--paper2)', border:'1px solid var(--border)', color:'var(--ink)', borderRadius:'6px', padding:'6px 10px', fontSize:'12px' }}
            >
              {outputAspectOptions.map(opt => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
            <select
              value={imageQuality}
              disabled={savingImageQuality}
              onChange={e => onSaveImageQuality(e.target.value)}
              style={{ minWidth:'160px', background:'var(--paper2)', border:'1px solid var(--border)', color:'var(--ink)', borderRadius:'6px', padding:'6px 10px', fontSize:'12px' }}
            >
              <option value="2k">图片质量：2K</option>
              <option value="4k">图片质量：4K（失败自动降级2K）</option>
            </select>
            <button className="btn btn-ghost btn-sm" onClick={onOpenApiSettings}>
              打开 API 配置中心
            </button>
          </div>
        </div>

        <div className="filter-bar">
          <input
            placeholder="搜索目标（角色/场景）..."
            value={filterText}
            onChange={e => setFilterText(e.target.value)}
          />
        </div>
        <div className="tabs" style={{marginBottom:'12px'}}>
          <button className={`tab ${tab==='all'?'active':''}`} onClick={() => setTab('all')}>
            📋 全部 ({goalCategoryCounts.all})
          </button>
          <button className={`tab ${tab==='characters'?'active':''}`} onClick={() => setTab('characters')}>
            👤 角色 ({goalCategoryCounts.characters})
          </button>
          <button className={`tab ${tab==='scenes'?'active':''}`} onClick={() => setTab('scenes')}>
            🏞️ 场景 ({goalCategoryCounts.scenes})
          </button>
        </div>
        <div className="goal-folder-explain">
          按角色浏览：角色 → 章节 → 形象；按分镜浏览：分镜 → 角色 → 形象。
        </div>
        {tab !== 'scenes' && (
          <div className="goal-parent-switch">
            <button
              className={`asset-filter-pill ${goalParentMode === 'character' ? 'active' : ''}`}
              onClick={() => setGoalParentMode('character')}
            >
              👤 按角色浏览
            </button>
            <button
              className={`asset-filter-pill ${goalParentMode === 'frame' ? 'active' : ''}`}
              onClick={() => setGoalParentMode('frame')}
            >
              🎬 按分镜浏览
            </button>
          </div>
        )}

        {tab !== 'scenes' && (
          <div className="goal-explorer-shell">
            <div className="goal-explorer-toolbar">
              <div className="goal-explorer-breadcrumb">
                {goalExplorerContext.breadcrumb.map((item) => (
                  <button
                    key={item.key}
                    className="goal-explorer-crumb"
                    onClick={() => jumpGoalExplorer(item.level)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <div className="goal-explorer-actions">
                <button className="btn btn-ghost btn-sm" onClick={goGoalExplorerBack} disabled={!goalExplorerPath.length}>
                  上一级
                </button>
                <button className="btn btn-ghost btn-sm" onClick={() => setGoalExplorerPath([])} disabled={!goalExplorerPath.length}>
                  回到根目录
                </button>
              </div>
            </div>

            {goalExplorerContext.level < 2 && (
              <div className="goal-explorer-folder-grid goal-os-folder-grid">
                {goalExplorerContext.folders.map((folder) => (
                  <div
                    key={folder.key}
                    className="goal-explorer-folder-card goal-os-folder-card"
                    onDoubleClick={() => openGoalFolder(folder)}
                    onClick={() => openGoalFolder(folder)}
                  >
                    <div className="os-folder-visual" />
                    <div className="os-folder-title">{folder.title}</div>
                    <div className="os-folder-meta">{folder.count}个形象</div>
                    {!!folder.subtitle && <div className="os-folder-subtitle">{folder.subtitle}</div>}
                  </div>
                ))}
                {!goalExplorerContext.folders.length && (
                  <div style={{padding:'20px', border:'1px dashed var(--border)', borderRadius:'10px', textAlign:'center', color:'var(--muted)', fontSize:'12px'}}>
                    当前目录没有可显示内容。
                  </div>
                )}
              </div>
            )}

            {goalExplorerContext.level === 2 && (
              <div className="goal-folder-look-grid">
                {goalExplorerContext.looks.map((goal) => {
                  const hasApproved = Number(goal.approved || 0) > 0;
                  const cardBorderColor = hasApproved
                    ? 'var(--color-success, #4caf50)'
                    : 'var(--color-danger, #e05252)';
                  const cardBg = hasApproved
                    ? 'rgba(76,175,80,0.06)'
                    : 'rgba(224,82,82,0.06)';
                  return (
                  <div
                    className="goal-folder-look-card"
                    key={goal.folderKey || goal.id}
                    onDoubleClick={() => onOpenTargetStudio && onOpenTargetStudio(goal)}
                    style={{ borderColor: cardBorderColor, background: cardBg }}
                  >
                    <div className="goal-folder-look-body">
                      <div className="goal-folder-look-meta">
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          {hasApproved
                            ? <span style={{ fontSize: '11px', color: 'var(--color-success, #4caf50)', fontWeight: '600' }}>✓ 已入库</span>
                            : <span style={{ fontSize: '11px', color: 'var(--color-danger, #e05252)', fontWeight: '600' }}>⚠️ 待生图</span>
                          }
                          <span style={{ fontSize: '11px', color: 'var(--muted)' }}>入库 {goal.approved} · 待定 {goal.draft}</span>
                        </div>
                        <div><span className="goal-folder-look-label">形象：</span><span>{goal.requiredLook || '基础形象'}</span></div>
                        <div><span className="goal-folder-look-label">可用分镜：</span><span>{goal.frameSeqs.length ? goal.frameSeqs.map((x) => `#${x}`).join('、') : '未绑定分镜'}</span></div>
                        <div><span className="goal-folder-look-label">章节：</span><span>{goal.chapters.length ? goal.chapters.join('、') : '未关联'}</span></div>
                      </div>
                      <div className="goal-folder-look-actions">
                        {goal.frameSeqs.length > 1 && <span className="goal-folder-reuse-tag">可复用</span>}
                        <button className="btn btn-primary btn-sm" onClick={() => onOpenTargetStudio && onOpenTargetStudio(goal)}>
                          进入创作页
                        </button>
                      </div>
                    </div>
                  </div>
                  );
                })}
                {!goalExplorerContext.looks.length && (
                  <div style={{padding:'20px', border:'1px dashed var(--border)', borderRadius:'10px', textAlign:'center', color:'var(--muted)', fontSize:'12px'}}>
                    当前目录没有形象任务。
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        {tab !== 'characters' && !!sceneGoalCards.length && (
          <div className="goal-scene-board">
            <div className="goal-scene-title">场景目标</div>
            <div className="goal-folder-look-grid">
              {sceneGoalCards.map((goal) => (
                <div className="goal-folder-look-card" key={goal.id}>
                  <div className="goal-folder-look-body">
                    <div className="goal-folder-look-meta">
                      <div><span className="goal-folder-look-label">场景：</span><span>{goal.name}</span></div>
                      <div><span className="goal-folder-look-label">分镜：</span><span>{goal.frameSeqs.length ? goal.frameSeqs.map((x) => `#${x}`).join('、') : '未关联'}</span></div>
                      <div><span className="goal-folder-look-label">描述：</span><span>{goal.requiredLook || '基础场景'}</span></div>
                    </div>
                    <div className="goal-folder-look-actions">
                      <button className="btn btn-primary btn-sm" onClick={() => onOpenTargetStudio && onOpenTargetStudio(goal)}>
                        进入创作页
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        {tab !== 'scenes' && !characterHierarchyRoots.length && (
          <div style={{padding:'20px', border:'1px dashed var(--border)', borderRadius:'10px', textAlign:'center', color:'var(--muted)', fontSize:'12px'}}>
            当前筛选下没有角色目标，请先提取素材或清空搜索条件。
          </div>
        )}
        {tab === 'scenes' && !sceneGoalCards.length && (
          <div style={{padding:'20px', border:'1px dashed var(--border)', borderRadius:'10px', textAlign:'center', color:'var(--muted)', fontSize:'12px'}}>
            当前筛选下没有场景目标，请先提取素材或清空搜索条件。
          </div>
        )}
      </div>
    </div>
  );
}
