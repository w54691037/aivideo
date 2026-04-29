// AssetsWorkbenchPanel — Step 3: 生图工作台（配置 / 参数 / 操作 / 历史）
function AssetsWorkbenchPanel({
  project,
  apiKey,
  imgApiKey,
  assets,
  assetLibrary,
  outputAspect,
  outputAspectOptions,
  imageQuality,
  savingAspect,
  savingImageQuality,
  filterText,
  setFilterText,
  tab,
  setTab,
  // workbench state
  wbEntityId,
  setWbEntityId,
  wbAssetType,
  setWbAssetType,
  wbWorkflowType,
  setWbWorkflowType,
  wbOutfit,
  setWbOutfit,
  wbPrompt,
  setWbPrompt,
  wbEnPrompt,
  setWbEnPrompt,
  wbTranslating,
  onTranslatePrompt,
  wbBatchSize,
  setWbBatchSize,
  wbGenLoading,
  wbContinueLoading,
  wbRefImages,
  setWbRefImages,
  wbRefUploading,
  wbSeed,
  setWbSeed,
  wbCfgScale,
  setWbCfgScale,
  wbStrength,
  setWbStrength,
  wbNegativePrompt,
  setWbNegativePrompt,
  wbConstraintPrompt,
  setWbConstraintPrompt,
  wbAdvancedOpen,
  setWbAdvancedOpen,
  wbHistoryOpen,
  setWbHistoryOpen,
  wbAiAsk,
  setWbAiAsk,
  wbAiLoading,
  wbAiSuggestedPrompt,
  setWbAiSuggestedPrompt,
  wbRegenModalOpen,
  setWbRegenModalOpen,
  wbRegenTarget,
  setWbRegenTarget,
  wbRegenNewPrompt,
  setWbRegenNewPrompt,
  // handlers
  onSaveOutputAspect,
  onSaveImageQuality,
  onOpenApiSettings,
  onGenerateSession,
  onContinueResult,
  onUpdateResultStatus,
  onUploadRefImage,
  onAskPromptAssistant,
  onExecuteRegenWithPrompt,
  onTriggerRegenWithPrompt,
  getWorkbenchEntities,
  getWorkbenchTypeOptions,
  onGenerateEntityPrompt,
  // asset list handlers
  images,
  imageLocks,
  lockPickers,
  setLockPickers,
  regenLoading,
  genLoading,
  sheetPromptExpanded,
  setSheetPromptExpanded,
  onRegenPrompt,
  onGenerateSceneImg,
  onGenerateCharThreeView,
  onPickAndUpload,
  onLockReferenceImage,
  onCopyText,
}) {
  const chars = assets?.characters || [];
  const scenes = assets?.scenes || [];
  const charPrompts = assets?.prompts?.characters || [];
  const scenePrompts = assets?.prompts?.scenes || [];
  const lockAssets = assetLibrary || assets || { characters: [], scenes: [] };
  const aspectMeta = getAspectMeta(outputAspect);
  const wbEntities = getWorkbenchEntities();
  const wbCurrentEntity = wbEntities.find(e => e.id === wbEntityId) || null;
  const wbSessions = wbCurrentEntity?.sessions || [];
  const filteredChars = chars.filter(c => c.name.includes(filterText) || (c.appearance||'').includes(filterText));
  const filteredScenes = scenes.filter(s => s.name.includes(filterText) || (s.description||'').includes(filterText));

  return (
    <div className="card">
      <div className="card-header"><span className="step-num">2</span>提示词 &amp; 图片管理</div>
      <div className="card-body">

        <div className="model-config-hint">
          <div className="left">
            <span>{imgApiKey ? '✅' : '⚠️'}</span>
            <span>{imgApiKey ? '图片模型已配置，可直接生图' : '图片模型未配置，生图按钮将不可用'}</span>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onOpenApiSettings}>打开 API 配置中心</button>
        </div>
        <div className="model-config-hint" style={{marginTop:'8px', marginBottom:'12px'}}>
          <div className="left">
            <span>📐</span>
            <span>项目统一画幅：{aspectMeta.label}（{aspectMeta.resolution}） · 图片质量：{imageQuality.toUpperCase()}</span>
          </div>
          <div style={{display:'flex', gap:'8px', flexWrap:'wrap'}}>
            <select
              value={outputAspect}
              disabled={savingAspect}
              onChange={e => onSaveOutputAspect(e.target.value)}
              style={{minWidth:'140px', background:'var(--paper2)', border:'1px solid var(--border)', color:'var(--ink)', borderRadius:'6px', padding:'6px 10px', fontSize:'12px'}}
            >
              {outputAspectOptions.map(opt => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
            <select
              value={imageQuality}
              disabled={savingImageQuality}
              onChange={e => onSaveImageQuality(e.target.value)}
              style={{minWidth:'160px', background:'var(--paper2)', border:'1px solid var(--border)', color:'var(--ink)', borderRadius:'6px', padding:'6px 10px', fontSize:'12px'}}
            >
              <option value="2k">图片质量：2K</option>
              <option value="4k">图片质量：4K（失败自动降级2K）</option>
            </select>
          </div>
        </div>
        <div style={{fontSize:'12px', color:'var(--muted)', marginBottom:'10px'}}>
          生图阶段确定画幅后，角色图、场景图、后续视频提示词都会沿用同一比例，避免后裁切和补边。
        </div>

        {/* ── 工作台三栏 ── */}
        <div className="workbench-container">

          {/* 配置面板 */}
          <div className="workbench-config-panel">
            <h4>⚙️ 配置</h4>
            <div style={{display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(160px,1fr))', gap:'8px', marginBottom:'12px'}}>
              <div>
                <div className="vp-label">实体</div>
                <select value={wbEntityId} onChange={e => setWbEntityId(e.target.value)} style={{width:'100%'}}>
                  {wbEntities.map(e => <option key={e.id} value={e.id}>{e.label}</option>)}
                </select>
              </div>
              <div>
                <div className="vp-label">工作流</div>
                <select value={wbWorkflowType} onChange={e => setWbWorkflowType(e.target.value)} style={{width:'100%'}}>
                  <option value="text_driven">文字驱动</option>
                  <option value="img2img">图生图</option>
                </select>
              </div>
              <div>
                <div className="vp-label">素材类型</div>
                <select value={wbAssetType} onChange={e => setWbAssetType(e.target.value)} style={{width:'100%'}}>
                  {getWorkbenchTypeOptions(wbEntityId).map(opt => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <div className="vp-label">批量张数</div>
                <input type="number" min="1" max="12" value={wbBatchSize} onChange={e => setWbBatchSize(e.target.value)} style={{width:'100%'}} />
              </div>
            </div>
            <div style={{fontSize:'12px', color:'var(--muted)'}}>
              当前实体：{wbCurrentEntity?.name || wbEntityId || '未选择'} · 最近会话 {(wbSessions || []).length} 条
            </div>
          </div>

          {/* 参数面板 */}
          <div className="workbench-params-panel">
            <h4>🎛️ 参数</h4>

            {/* 单参考图管理 */}
            <div style={{marginBottom:'12px'}}>
              <div style={{fontSize:'12px', fontWeight:600, marginBottom:'6px', color:'var(--ink)'}}>参考图（单图）</div>
              <div style={{border:'1px dashed var(--border)', borderRadius:'8px', padding:'8px', background:'var(--paper2)'}}>
                {!!wbRefImages[0]?.url && (
                  <img
                    src={wbRefImages[0].url.startsWith('http') || wbRefImages[0].url.startsWith('data:') ? wbRefImages[0].url : `${API}${wbRefImages[0].url}`}
                    alt="workbench-reference"
                    style={{width:'100%', aspectRatio:'16 / 9', objectFit:'cover', borderRadius:'6px', marginBottom:'8px'}}
                  />
                )}
                <div style={{display:'flex', gap:'6px', flexWrap:'wrap'}}>
                  <button
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      const input = document.createElement('input');
                      input.type = 'file';
                      input.accept = 'image/*';
                      input.onchange = async e => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const result = await onUploadRefImage(file);
                        if (result) setWbRefImages([result]);
                      };
                      input.click();
                    }}
                    disabled={wbRefUploading}
                  >
                    {wbRefUploading ? '上传中...' : (wbRefImages[0] ? '更换参考图' : '上传参考图')}
                  </button>
                  <button className="btn btn-ghost btn-sm" onClick={() => setWbRefImages([])} disabled={!wbRefImages[0]}>
                    清除参考图
                  </button>
                </div>
                <div style={{fontSize:'11px', color:'var(--muted)', marginTop:'6px'}}>
                  当前阶段仅支持单图参考，避免多图模式引入不稳定流程。
                </div>
              </div>
            </div>

            {/* 高级参数区 */}
            <div style={{marginBottom:'12px'}}>
              <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'6px'}}>
                <button className="btn btn-ghost btn-sm" onClick={() => setWbAdvancedOpen(v => !v)}>
                  {wbAdvancedOpen ? '▾ 收起高级参数' : '▸ 展开高级参数'}
                </button>
                <button
                  className="btn btn-ghost btn-xs"
                  onClick={() => { setWbSeed(''); setWbCfgScale(7.5); setWbStrength(0.75); setWbNegativePrompt(''); }}
                  style={{padding:'2px 8px', fontSize:'10px'}}
                >
                  重置
                </button>
              </div>
              {wbAdvancedOpen && (
                <div className="advanced-params-grid">
                  <div className="advanced-param-item">
                    <div className="advanced-param-label">
                      <span>种子</span>
                      <div className="advanced-param-tip">留空为随机</div>
                    </div>
                    <input type="text" value={wbSeed} onChange={e => setWbSeed(e.target.value)} placeholder="随机种子" style={{width:'100%', fontSize:'12px'}} />
                    <div style={{display:'flex', gap:'4px', marginTop:'4px'}}>
                      <button className="btn btn-ghost btn-xs" onClick={() => setWbSeed('')} style={{flex:1, padding:'2px 4px', fontSize:'9px'}}>随机</button>
                      <button className="btn btn-ghost btn-xs" onClick={() => setWbSeed(String(Math.floor(Math.random() * 1000000000)))} style={{flex:1, padding:'2px 4px', fontSize:'9px'}}>生成</button>
                    </div>
                  </div>
                  <div className="advanced-param-item">
                    <div className="advanced-param-label">
                      <span>CFG Scale</span>
                      <div className="advanced-param-tip">提示词权重 {wbCfgScale}</div>
                    </div>
                    <input type="range" min="1" max="20" step="0.5" value={wbCfgScale} onChange={e => setWbCfgScale(parseFloat(e.target.value))} style={{width:'100%'}} />
                    <div style={{display:'flex', justifyContent:'space-between', fontSize:'10px', marginTop:'2px'}}>
                      <span>1.0</span><span>默认 7.5</span><span>20.0</span>
                    </div>
                  </div>
                  <div className="advanced-param-item">
                    <div className="advanced-param-label">
                      <span>强度</span>
                      <div className="advanced-param-tip">参考图强度 {wbStrength}</div>
                    </div>
                    <input type="range" min="0" max="1" step="0.05" value={wbStrength} onChange={e => setWbStrength(parseFloat(e.target.value))} style={{width:'100%'}} />
                    <div style={{display:'flex', justifyContent:'space-between', fontSize:'10px', marginTop:'2px'}}>
                      <span>0.0</span><span>默认 0.75</span><span>1.0</span>
                    </div>
                    <div style={{fontSize:'9px', color:'var(--muted)', textAlign:'center', marginTop:'2px'}}>
                      {wbStrength <= 0.3 ? '强变化' : wbStrength <= 0.7 ? '平衡' : '保真'}
                    </div>
                  </div>
                  <div className="advanced-param-item">
                    <div className="advanced-param-label">
                      <span>负面提示词</span>
                      <div className="advanced-param-tip">避免出现的内容</div>
                    </div>
                    <textarea value={wbNegativePrompt} onChange={e => setWbNegativePrompt(e.target.value)} rows={3} placeholder="例如：丑陋、畸形、模糊..." style={{width:'100%', fontSize:'11px', resize:'vertical'}} />
                  </div>
                </div>
              )}
            </div>

            {/* 工作流配置 */}
            <div className="workflow-specific-config">
              <div className="vp-label">额外约束提示词（可选）</div>
              <textarea
                value={wbConstraintPrompt}
                onChange={e => setWbConstraintPrompt(e.target.value)}
                placeholder="例如：保持发型一致、不要道具、保留服装主色..."
                rows={3}
                style={{width:'100%', fontSize:'11px', resize:'vertical'}}
              />
              <div style={{fontSize:'11px', color:'var(--muted)', marginTop:'6px'}}>
                `img2img` 模式会自动读取上面的单参考图；`text_driven` 模式不强制参考图。
              </div>
            </div>
          </div>

          {/* 操作面板 */}
          <div className="workbench-actions-panel">
            <h4>🎯 操作</h4>

            {/* 主提示词编辑器 */}
            <div style={{marginBottom:'12px'}}>
              <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'4px'}}>
                <div className="vp-label" style={{margin:0}}>生图提示词（中文）</div>
                <button
                  className="btn btn-ghost btn-sm"
                  onClick={onTranslatePrompt}
                  disabled={wbTranslating || !wbPrompt.trim()}
                  style={{padding:'2px 10px', fontSize:'11px'}}
                >
                  {wbTranslating ? '⏳ 翻译中...' : '🌐 翻译为英文'}
                </button>
              </div>
              <textarea
                value={wbPrompt}
                onChange={e => { setWbPrompt(e.target.value); setWbEnPrompt(''); }}
                placeholder="在这里写本轮抽卡提示词（中文）..."
                rows={4}
                style={{width:'100%', resize:'vertical', fontSize:'13px', lineHeight:'1.4'}}
              />
              {!wbPrompt.trim() && wbEntityId && (
                <button
                  className="btn btn-primary btn-sm"
                  onClick={() => onGenerateEntityPrompt && onGenerateEntityPrompt(wbEntityId)}
                  disabled={wbTranslating}
                  style={{marginTop:'6px', width:'100%'}}
                >
                  {wbTranslating ? '⏳ 生成中...' : '✨ 生成提示词（读取关联章节）'}
                </button>
              )}
              {wbEnPrompt && (
                <div style={{marginTop:'6px'}}>
                  <div style={{fontSize:'11px', color:'var(--muted)', marginBottom:'3px'}}>英文版（Google Imagen / Grok 使用）</div>
                  <textarea
                    value={wbEnPrompt}
                    onChange={e => setWbEnPrompt(e.target.value)}
                    rows={3}
                    style={{width:'100%', resize:'vertical', fontSize:'12px', lineHeight:'1.4', background:'var(--paper2)', color:'var(--ink)'}}
                  />
                </div>
              )}
            </div>

            <div style={{marginBottom:'12px'}}>
              <div className="vp-label">AI 对话生成提示词</div>
              <textarea
                value={wbAiAsk}
                onChange={e => setWbAiAsk(e.target.value)}
                placeholder="告诉 AI 你想改成什么效果，例如：角色站在雨夜路灯下，神情坚定，镜头轻微推近"
                rows={3}
                style={{width:'100%', resize:'vertical', fontSize:'12px', lineHeight:'1.6'}}
              />
              <div style={{display:'flex', gap:'8px', marginTop:'6px', flexWrap:'wrap'}}>
                <button className="btn btn-ghost btn-sm" onClick={onAskPromptAssistant} disabled={wbAiLoading || !wbEntityId}>
                  {wbAiLoading ? '⏳ 生成中...' : '🤖 让 AI 生成提示词'}
                </button>
                {wbAiSuggestedPrompt && (
                  <button
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      setWbPrompt(wbAiSuggestedPrompt);
                    }}
                  >
                    ⤵️ 采用并自动填充
                  </button>
                )}
              </div>
              {wbAiSuggestedPrompt && (
                <textarea
                  value={wbAiSuggestedPrompt}
                  readOnly
                  rows={4}
                  style={{width:'100%', resize:'vertical', fontSize:'12px', lineHeight:'1.6', marginTop:'6px', background:'var(--paper2)'}}
                />
              )}
            </div>

            {/* 操作按钮组 */}
            <div style={{display:'flex', gap:'8px', marginBottom:'16px', flexWrap:'wrap'}}>
              <button className="btn btn-primary" disabled={wbGenLoading || !imgApiKey} onClick={onGenerateSession}>
                {wbGenLoading ? '⏳ 生成中...' : '🎯 生成候选图'}
              </button>
              <button className="btn btn-ghost" onClick={() => {}}>
                ✏️ 调整提示词再生成
              </button>
              <button
                className="btn btn-ghost"
                onClick={() => {
                  setWbSeed('');
                  setWbCfgScale(7.5);
                  setWbStrength(0.75);
                  setWbNegativePrompt('');
                  setWbConstraintPrompt('');
                }}
              >
                🧹 清空高级参数
              </button>
            </div>

            {/* 会话历史区 */}
            <div>
              <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'8px'}}>
                <button className="btn btn-ghost btn-sm" onClick={() => setWbHistoryOpen(v => !v)}>
                  {wbHistoryOpen ? '▾ 收起会话历史' : '▸ 展开会话历史'}
                </button>
                <div style={{fontSize:'11px', color:'var(--muted)'}}>最近 {(wbSessions || []).length} 条</div>
              </div>

              {!!wbSessions.length && wbHistoryOpen && (
                <div style={{maxHeight:'300px', overflow:'auto', paddingRight:'4px'}}>
                  {wbSessions.slice(0, 4).map(sess => (
                    <div key={sess.session_id} style={{border:'1px solid var(--border)', borderRadius:'8px', padding:'8px', marginBottom:'8px', background:'white'}}>
                      <div style={{display:'flex', gap:'8px', flexWrap:'wrap', marginBottom:'6px', fontSize:'11px', color:'var(--muted)'}}>
                        <span style={{fontFamily:'JetBrains Mono, monospace'}}>{sess.session_id.slice(0, 8)}...</span>
                        <span>{sess.workflow_type || 'text_driven'}</span>
                        {sess.asset_type && <span>类型 {sess.asset_type}</span>}
                        {sess.outfit_label && <span>装扮 {sess.outfit_label}</span>}
                      </div>
                      <div style={{display:'grid', gridTemplateColumns:'repeat(auto-fill,minmax(150px,1fr))', gap:'8px'}}>
                        {(sess.results || []).map(r => {
                          const rUrl = r?.url ? (String(r.url).startsWith('http') ? r.url : `${API}${r.url}`) : '';
                          const rk = `${sess.session_id}:${r.id}`;
                          return (
                            <div key={r.id} style={{border:'1px solid var(--border)', borderRadius:'6px', overflow:'hidden', background:'var(--paper2)'}}>
                              {rUrl ? (
                                <img src={rUrl} alt={r.asset_id || r.id} style={{width:'100%', aspectRatio:'16 / 9', objectFit:'cover'}} />
                              ) : (
                                <div style={{height:'90px', display:'grid', placeItems:'center', color:'var(--muted)'}}>失败</div>
                              )}
                              <div style={{padding:'6px'}}>
                                <div style={{fontSize:'10px', fontFamily:'JetBrains Mono, monospace'}}>{r.asset_id || r.id}</div>
                                <div style={{fontSize:'10px', color:'var(--muted)', marginBottom:'4px'}}>状态：{r.status || 'draft'}</div>
                                <div style={{display:'flex', gap:'4px', flexWrap:'wrap'}}>
                                  <button className="btn btn-ghost btn-sm" disabled={!rUrl} onClick={() => onUpdateResultStatus(wbEntityId, sess.session_id, r.id, 'approved')}>批准</button>
                                  <button className="btn btn-ghost btn-sm" disabled={!rUrl} onClick={() => onUpdateResultStatus(wbEntityId, sess.session_id, r.id, 'rejected')}>淘汰</button>
                                  <button className="btn btn-ghost btn-sm" disabled={!rUrl || wbContinueLoading[rk]} onClick={() => onContinueResult(wbEntityId, sess.session_id, r.id)}>
                                    {wbContinueLoading[rk] ? '继续中...' : '基于此继续'}
                                  </button>
                                  <button className="btn btn-ghost btn-sm" disabled={!rUrl} onClick={() => onTriggerRegenWithPrompt(sess.session_id, r.id, r.prompt || sess.recipe?.prompt || '')}>
                                    调整
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {!wbSessions.length && (
                <div style={{padding:'12px', border:'1px dashed var(--border)', borderRadius:'8px', fontSize:'12px', color:'var(--muted)', textAlign:'center'}}>
                  该实体暂无会话记录。填写提示词后点击"生成候选图"开始迭代。
                </div>
              )}
              {!!wbSessions.length && !wbHistoryOpen && (
                <div style={{padding:'8px 10px', border:'1px dashed var(--border)', borderRadius:'8px', fontSize:'12px', color:'var(--muted)', textAlign:'center'}}>
                  已折叠会话历史，可随时展开查看和继续迭代。
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 调整提示词再生成模态框 */}
        {wbRegenModalOpen && wbRegenTarget && (
          <div style={{position:'fixed', top:0, left:0, right:0, bottom:0, background:'rgba(0,0,0,0.5)', display:'grid', placeItems:'center', zIndex:1000}}>
            <div style={{background:'white', borderRadius:'12px', padding:'20px', width:'90%', maxWidth:'500px', boxShadow:'0 10px 30px rgba(0,0,0,0.2)'}}>
              <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'12px'}}>
                <h3 style={{margin:0}}>✏️ 调整提示词再生成</h3>
                <button
                  className="btn btn-ghost btn-sm"
                  onClick={() => { setWbRegenModalOpen(false); setWbRegenTarget(null); setWbRegenNewPrompt(''); }}
                >
                  ×
                </button>
              </div>
              <div style={{marginBottom:'12px'}}>
                <div style={{fontSize:'12px', color:'var(--muted)', marginBottom:'4px'}}>会话ID</div>
                <div style={{fontFamily:'monospace', fontSize:'11px', background:'var(--paper)', padding:'8px', borderRadius:'6px'}}>
                  {wbRegenTarget.sessionId?.slice(0, 16)}...
                </div>
              </div>
              <div style={{marginBottom:'16px'}}>
                <div style={{fontSize:'12px', color:'var(--muted)', marginBottom:'4px'}}>当前提示词</div>
                <div style={{fontSize:'13px', padding:'8px', background:'var(--paper2)', borderRadius:'6px', marginBottom:'8px'}}>
                  {wbRegenTarget.currentPrompt || '(无)'}
                </div>
                <div style={{fontSize:'12px', color:'var(--muted)', marginBottom:'4px'}}>新提示词</div>
                <textarea
                  value={wbRegenNewPrompt}
                  onChange={e => setWbRegenNewPrompt(e.target.value)}
                  placeholder="输入新的提示词..."
                  rows={4}
                  style={{width:'100%', fontSize:'13px', padding:'10px', borderRadius:'8px', border:'1px solid var(--border)', resize:'vertical'}}
                  autoFocus
                />
              </div>
              <div style={{display:'flex', gap:'8px', justifyContent:'flex-end'}}>
                <button
                  className="btn btn-ghost"
                  onClick={() => { setWbRegenModalOpen(false); setWbRegenTarget(null); setWbRegenNewPrompt(''); }}
                >
                  取消
                </button>
                <button className="btn btn-primary" onClick={onExecuteRegenWithPrompt} disabled={!wbRegenNewPrompt.trim()}>
                  确认调整并生成
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 搜索和 Tab */}
        <div className="filter-bar">
          <input placeholder="搜索角色/场景..." value={filterText} onChange={e => setFilterText(e.target.value)} />
        </div>
        <div className="tabs">
          <button className={`tab ${tab==='all'?'active':''}`} onClick={() => setTab('all')}>📋 全部</button>
          <button className={`tab ${tab==='characters'?'active':''}`} onClick={() => setTab('characters')}>👤 角色 ({chars.length})</button>
          <button className={`tab ${tab==='scenes'?'active':''}`} onClick={() => setTab('scenes')}>🏞️ 场景 ({scenes.length})</button>
        </div>

        {/* 角色列表 */}
        {tab !== 'scenes' && (
          <>
            <div className="asset-workflow-board">
              <div className="workflow-item"><b>1. 上传初始人物图</b><p>先把你满意的角色图放入主参考槽位，作为后续迭代锚点。</p></div>
              <div className="workflow-item"><b>2. 对照角色设定标准</b><p>设定页提示词用于判定候选图是否符合角色形象，而不是强制逐字照抄。</p></div>
              <div className="workflow-item"><b>3. 单图迭代抽卡</b><p>基于提示词与单参考图持续迭代，满意后批准并自动写入资产库。</p></div>
              <div className="workflow-item"><b>4. 再做分镜锁定</b><p>从资产库锁定单张主参考，后续分镜和视频生成统一引用。</p></div>
            </div>
            <div style={{fontSize:'11px', color:'var(--muted)', marginBottom:'10px'}}>
              说明：当前阶段关闭多图参考模式，避免 9/16 宫格流程影响单向流水线稳定性。
            </div>

            <div className="assets-grid">
              {filteredChars.map(char => {
                const cp = charPrompts.find(p => p.character_id === char.id);
                const charNameSafe = char.name.replace(/\//g,'_').replace(/\\/g,'_').replace(/ /g,'_');
                const sheetPrompt = buildCharacterSheetPrompt(char, cp, outputAspect);
                const sheetPromptBrief = String(sheetPrompt || '').replace(/\s+/g, ' ').trim().slice(0, 110);
                const charMainUrl = getImageSlotUrl(images, 'characters', char.id, 'main');
                const charApprovedAssets = getApprovedAssets(lockAssets, 'characters', char.id);
                const charLockPickerKey = `characters:${char.id}`;
                const charCurrentLock = imageLocks?.characters?.[char.id] || '';
                const charSlotValues = ['main', 'front', 'side', 'back'];
                return (
                  <CharacterAssetCard
                    key={char.id}
                    char={char}
                    cp={cp}
                    charNameSafe={charNameSafe}
                    sheetPrompt={sheetPrompt}
                    sheetPromptBrief={sheetPromptBrief}
                    charMainUrl={charMainUrl}
                    charApprovedAssets={charApprovedAssets}
                    charLockPickerKey={charLockPickerKey}
                    charCurrentLock={charCurrentLock}
                    charSlotValues={charSlotValues}
                    images={images}
                    imageLocks={imageLocks}
                    lockPickers={lockPickers}
                    setLockPickers={setLockPickers}
                    regenLoading={regenLoading}
                    genLoading={genLoading}
                    sheetPromptExpanded={sheetPromptExpanded}
                    setSheetPromptExpanded={setSheetPromptExpanded}
                    outputAspect={outputAspect}
                    wbCfgScale={wbCfgScale}
                    wbStrength={wbStrength}
                    onRegenPrompt={onRegenPrompt}
                    onGenerateCharThreeView={onGenerateCharThreeView}
                    onPickAndUpload={onPickAndUpload}
                    onLockReferenceImage={onLockReferenceImage}
                    onCopyText={onCopyText}
                    setWbEntityId={setWbEntityId}
                    setWbAssetType={setWbAssetType}
                    setWbWorkflowType={setWbWorkflowType}
                    setWbPrompt={setWbPrompt}
                    setWbRefImages={setWbRefImages}
                    setWbHistoryOpen={setWbHistoryOpen}
                  />
                );
              })}
            </div>
          </>
        )}

        {/* 场景列表 */}
        {tab !== 'characters' && (
          <div className="assets-grid">
            {filteredScenes.map(scene => {
              const sp = scenePrompts.find(p => p.scene_id === scene.id);
              const imgUrl = getImageSlotUrl(images, 'scenes', scene.id, 'main');
              const sceneNameSafe = scene.name.replace(/\//g,'_').replace(/\\/g,'_').replace(/ /g,'_');
              const sceneApprovedAssets = getApprovedAssets(lockAssets, 'scenes', scene.id);
              const sceneLockPickerKey = `scenes:${scene.id}`;
              const sceneCurrentLock = imageLocks?.scenes?.[scene.id] || '';
              const scenePickerValue = lockPickers[sceneLockPickerKey] ?? (
                (sceneCurrentLock && sceneCurrentLock !== 'main') ? sceneCurrentLock : ''
              );
              return (
                <div className="asset-card" key={scene.id}>
                  <div className="asset-card-head">
                    <span style={{fontSize:'18px'}}>🏞️</span>
                    <h4>{scene.name}</h4>
                    <span className="asset-type-tag tag-scene">{scene.type}</span>
                  </div>
                  <div className="asset-card-body">
                    <div className="asset-desc">{scene.description}</div>
                    {scene.mood && (
                      <div style={{fontSize:'11px', color:'var(--muted)', marginBottom:'8px'}}>氛围：{scene.mood}</div>
                    )}
                    {sp && (
                      <>
                        <CopyBox text={sp.cn_prompt || sp.prompt || ''} />
                        {sp.en_prompt && (
                          <div style={{fontSize:'11px', color:'var(--muted)', marginTop:'4px', fontStyle:'italic'}}>
                            EN: {sp.en_prompt.slice(0, 80)}{sp.en_prompt.length > 80 ? '...' : ''}
                          </div>
                        )}
                        {sp.composition_note && (
                          <div style={{fontSize:'11px', color:'var(--muted)', marginTop:'6px'}}>💡 {sp.composition_note}</div>
                        )}
                        <div style={{marginTop:'6px', display:'flex', gap:'5px', flexWrap:'wrap'}}>
                          <button
                            className="btn btn-ghost btn-sm"
                            disabled={regenLoading[`scene_${scene.id}_`]}
                            onClick={() => onRegenPrompt('scene', scene.id, null)}
                          >
                            {regenLoading[`scene_${scene.id}_`] ? '⏳' : '🔄'} 重新生成
                          </button>
                          {imgApiKey && (
                            <button
                              className="btn btn-sm"
                              disabled={genLoading[`scene_${scene.id}`]}
                              onClick={() => onGenerateSceneImg(scene.id)}
                              style={{background:'linear-gradient(135deg,#6a1b9a,#1565c0)',color:'white',border:'none'}}
                            >
                              {genLoading[`scene_${scene.id}`] ? '⏳' : '🎨'} 生成场景图
                            </button>
                          )}
                        </div>
                      </>
                    )}
                    <SceneImgSlot
                      sceneId={scene.id}
                      sceneName={sceneNameSafe}
                      imgUrl={imgUrl}
                      onUpload={() => onPickAndUpload('scenes', scene.id, null)}
                      isLocked={isSlotLocked({
                        images,
                        assets: lockAssets,
                        category: 'scenes',
                        itemId: scene.id,
                        slot: 'main',
                        lockValue: imageLocks?.scenes?.[scene.id],
                      })}
                      onLock={() => onLockReferenceImage('scenes', scene.id, { slot: 'main' })}
                      outputAspect={outputAspect}
                    />
                    <div style={{fontSize:'11px', color:'var(--muted)', marginTop:'4px'}}>
                      当前锁定：{getLockDisplayText({
                        assets: lockAssets,
                        category: 'scenes',
                        itemId: scene.id,
                        lockValue: imageLocks?.scenes?.[scene.id],
                      })}
                    </div>
                    <div style={{marginTop:'8px', borderTop:'1px dashed var(--border)', paddingTop:'8px'}}>
                      <div style={{fontSize:'11px', color:'var(--muted)', marginBottom:'4px'}}>从资产库锁定（推荐）</div>
                      <div style={{display:'flex', gap:'6px', alignItems:'center'}}>
                        <select
                          value={scenePickerValue}
                          onChange={e => setLockPickers(prev => ({ ...prev, [sceneLockPickerKey]: e.target.value }))}
                          style={{flex:1, minWidth:'0', background:'var(--paper2)', border:'1px solid var(--border)', color:'var(--ink)', borderRadius:'6px', padding:'6px 8px', fontSize:'11px'}}
                        >
                          <option value="">选择已批准素材</option>
                          {sceneApprovedAssets.map(item => (
                            <option key={item.asset_id} value={item.asset_id}>{formatApprovedAssetLabel(item)}</option>
                          ))}
                        </select>
                        <button
                          className="btn btn-ghost btn-sm"
                          disabled={!scenePickerValue}
                          onClick={() => onLockReferenceImage('scenes', scene.id, { assetId: scenePickerValue })}
                        >
                          🔒锁定
                        </button>
                        <button
                          className="btn btn-ghost btn-sm"
                          disabled={!sceneCurrentLock}
                          onClick={() => onLockReferenceImage('scenes', scene.id, {})}
                        >
                          取消
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

      </div>
    </div>
  );
}
