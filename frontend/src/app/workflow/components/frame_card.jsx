function FrameCard({
  projectId = '',
  frame,
  apiKey = '',
  images,
  assets,
  imageLocks,
  onRegen,
  regenLoading,
  toast,
  videoModel = 'seedance2.0',
  outputAspect = '16:9',
  frameVideos = [],
  onGenerateVideo = null,
  onDeleteVideo = null,
  generatingVideo = false,
  videoGenEnabled = false,
  onUploadReference = null,
  onLockAssetReference = null,
  onUnlockSingleRef = null,
  onUpdateFrame = null,
  referenceUploadState = {}
}) {
  const [copied, setCopied] = useState(false);
  const [wanPreparing, setWanPreparing] = useState(false);
  const [selectorTarget, setSelectorTarget] = useState(null);
  const [selectorSubmitting, setSelectorSubmitting] = useState(false);
  const [showAiBubble, setShowAiBubble] = useState(false);
  const aiBubbleRef = React.useRef(null);
  const promptTextareaRef = React.useRef(null);
  const [promptDraft, setPromptDraft] = useState('');
  const [durationDraft, setDurationDraft] = useState('');
  const [savingFrame, setSavingFrame] = useState(false);
  const [aiAsk, setAiAsk] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiSuggestedPrompt, setAiSuggestedPrompt] = useState('');
  const [showRefs, setShowRefs] = useState(false);
  const [showAi, setShowAi] = useState(false);
  const [showVideo, setShowVideo] = useState(false);
  const [showDesc, setShowDesc] = useState(false);
  const [confirmDeleteVideoId, setConfirmDeleteVideoId] = useState(null);
  const [enPrompt, setEnPrompt] = useState(String(frame?.en_prompt || ''));
  const [translating, setTranslating] = useState(false);
  const [promptLang, setPromptLang] = useState('zh');

  const isWan = videoModel === 'wan2.2';
  const isGeneric = videoModel === 'generic';
  const isSeedance = !isWan && !isGeneric;
  const aspectMeta = getAspectMeta(outputAspect);
  const basePrompt = typeof frame.video_prompt === 'string'
    ? frame.video_prompt
    : (frame.video_prompt?.full_prompt || JSON.stringify(frame.video_prompt || ''));
  const normalizedOriginalPrompt = String(basePrompt || '')
    .replace(/@[\w.\-_\u4e00-\u9fa5]+/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  const currentDuration = String(frame?.duration || '').trim();
  const recommendedDuration = String(frame?.recommended_duration || currentDuration || '').trim();
  // normalizedPromptDraft：strip @ref，用于发给 AI 助手（让 AI 看到干净叙事文本）
  const normalizedPromptDraft = String(promptDraft || '')
    .replace(/@[\w.\-_\u4e00-\u9fa5]+/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  // promptWithAspect：基于 strip 后的 draft，用于 Wan payload 输入
  const promptWithAspect = appendAspectConstraint(normalizedPromptDraft, outputAspect);
  // rawPromptDraft：保留 @ref 原文，用于 hasPendingChanges 比较、保存、视频输出
  const rawPromptDraft = String(promptDraft || '').replace(/[ \t]{2,}/g, ' ').trim();
  const rawBasePrompt = String(basePrompt || '').replace(/[ \t]{2,}/g, ' ').trim();
  const hasPendingChanges = (
    rawPromptDraft !== rawBasePrompt
    || String(durationDraft || '').trim() !== currentDuration
  );

  useEffect(() => {
    setPromptDraft(rawBasePrompt);
    setDurationDraft(currentDuration || recommendedDuration || '');
    setEnPrompt(String(frame?.en_prompt || ''));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frame?.id, rawBasePrompt, currentDuration, recommendedDuration]);

  const charIds = frame.characters_involved || [];
  const chars = (assets?.characters || []).filter(c => charIds.includes(c.id));
  const scene = (assets?.scenes || []).find(s => s.id === frame.scene_id);
  const isLoading = regenLoading[frame.id];

  const charLockedImgs = [];
  const missingCharLocks = [];

  // 辅助：将 lockValue（字符串或数组）归一化为数组
  function normalizeLockValues(lockValue) {
    if (!lockValue) return [];
    if (Array.isArray(lockValue)) return lockValue.filter(Boolean);
    return [lockValue];
  }

  chars.forEach(char => {
    const rawLockValue = imageLocks?.characters?.[char.id];
    const lockValues = normalizeLockValues(rawLockValue);
    if (!lockValues.length) {
      missingCharLocks.push(char.name);
      return;
    }
    let anyResolved = false;
    lockValues.forEach(lockValue => {
      const ref = resolveLockReference({
        images,
        assets,
        category: 'characters',
        itemId: char.id,
        lockValue,
      });
      if (!ref) return;
      anyResolved = true;
      const label = ref.asset_id || ref.label || '';
      charLockedImgs.push({
        kind: ref.kind || 'character',
        url: ref.url,
        resolvedUrl: ref.resolvedUrl,
        filename: ref.filename,
        label: `${char.name}·${label}`,
        entityId: char.id,
        entityName: char.name,
        lockValue,
      });
    });
    if (!anyResolved) {
      const display = getLockDisplayText({
        assets,
        category: 'characters',
        itemId: char.id,
        lockValue: lockValues[lockValues.length - 1],
      });
      missingCharLocks.push(`${char.name}（已锁定${display}但无图片）`);
    }
  });

  let sceneLockedRef = null;
  if (scene && imageLocks?.scenes?.[scene.id]) {
    const sceneLockValues = normalizeLockValues(imageLocks?.scenes?.[scene.id]);
    // 场景多图时，取最后一张作为主参考（Wan模式首帧）
    const lastSceneLock = sceneLockValues[sceneLockValues.length - 1];
    const sceneRef = lastSceneLock ? resolveLockReference({
      images,
      assets,
      category: 'scenes',
      itemId: scene.id,
      lockValue: lastSceneLock,
    }) : null;
    if (sceneRef) {
      sceneLockedRef = {
        kind: sceneRef.kind || 'scene',
        url: sceneRef.url,
        resolvedUrl: sceneRef.resolvedUrl,
        filename: sceneRef.filename,
        label: sceneRef.asset_id ? `场景·${sceneRef.asset_id}` : `场景·${scene.name}`,
      };
    }
  }

  let sceneAutoRef = null;
  if (!sceneLockedRef && scene) {
    const url = getImageSlotUrl(images, 'scenes', scene.id, 'main');
    if (url) {
      const sname = (scene.name || '').replace(/\//g,'_').replace(/\\/g,'_').replace(/ /g,'_');
      const filename = `${scene.id}_${sname}_场景.png`;
      const resolvedUrl = String(url).startsWith('http') ? url : `${API}${url}`;
      sceneAutoRef = { kind: 'scene', url, resolvedUrl, filename, label: `场景·${scene.name}` };
    }
  }

  const sceneRefForWan = sceneLockedRef;
  const sceneRefForSeedance = sceneLockedRef || sceneAutoRef;
  const lockedImgs = isWan
    ? [...charLockedImgs, ...(sceneRefForWan ? [sceneRefForWan] : [])]
    : [...charLockedImgs, ...(sceneRefForSeedance ? [sceneRefForSeedance] : [])];

  const atRefs = lockedImgs.map(i => `@${i.filename}`).join(' ');

  // 智能 @ref 追加：若 promptDraft 里已内联了某个 @ref（AI建议采用后），不再末尾重复追加
  // 只补充 draft 里没出现的 @ref，确保所有锁定图都被引用到
  const buildSeedancePrompt = (baseText) => {
    if (!atRefs) return baseText;
    const missingRefs = lockedImgs
      .filter(img => {
        const stemRef = `@${img.filename.replace(/\.[^.]+$/, '')}`;
        const fullRef = `@${img.filename}`;
        return !baseText.includes(stemRef) && !baseText.includes(fullRef);
      })
      .map(img => `@${img.filename}`)
      .join(' ');
    return missingRefs ? `${baseText}\n${missingRefs}` : baseText;
  };

  // promptWithAspect 用的是 normalizedPromptDraft（已 strip @ref）
  // 但输出给视频的 seedancePrompt 应基于完整的 promptDraft（含内联 @ref）
  const rawDraftWithAspect = appendAspectConstraint(
    String(promptDraft || '').replace(/[ \t]{2,}/g, ' ').trim(),
    outputAspect
  );
  const seedancePrompt = buildSeedancePrompt(rawDraftWithAspect);

  const wanPrimaryRef = sceneRefForWan || charLockedImgs[0] || null;
  const wanPayload = {
    model: 'wan2.2-i2v-plus',
    input: { prompt: promptWithAspect },
    parameters: { resolution: aspectMeta.wanResolution, prompt_extend: true }
  };
  if (wanPrimaryRef) {
    wanPayload.input.img_url = wanPrimaryRef.resolvedUrl;
  }
  const outputText = isWan ? JSON.stringify(wanPayload, null, 2) : seedancePrompt;
  const canUseForVideo = isGeneric ? true : isSeedance ? missingCharLocks.length === 0 : !!wanPrimaryRef;
  async function persistFrameEdits() {
    if (!onUpdateFrame || !hasPendingChanges) return true;
    const finalDuration = String(durationDraft || '').trim() || recommendedDuration || currentDuration;
    // 保存时用 promptDraft 原文（可能含内联 @ref），不用已 strip 的 normalizedPromptDraft
    const promptToSave = String(promptDraft || '').replace(/[ \t]{2,}/g, ' ').trim();
    if (!promptToSave) {
      toast('提示词不能为空', 'error');
      return false;
    }
    if (!finalDuration) {
      toast('请填写镜头时长', 'error');
      return false;
    }
    setSavingFrame(true);
    try {
      await Promise.resolve(onUpdateFrame(frame.id, {
        video_prompt: promptToSave,
        duration: finalDuration,
      }));
      return true;
    } catch (e) {
      toast(`保存失败：${e.message || e}`, 'error');
      return false;
    } finally {
      setSavingFrame(false);
    }
  }

  // 合法 @ref 的 stem 集合（不含扩展名），用于校验 AI 建议里的 @ref 是否正确
  const validRefStems = new Set(
    lockedImgs.map(img => img.filename.replace(/\.[^.]+$/, ''))
  );

  // 在主提示词 textarea 光标处插入 @ref stem
  function insertRefAtCursor(stem) {
    const ta = promptTextareaRef.current;
    if (!ta) {
      // 兜底：直接拼到末尾
      setPromptDraft(d => d.trimEnd() + ` @${stem}`);
      return;
    }
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const before = promptDraft.slice(0, start);
    const after = promptDraft.slice(end);
    // 在插入点前加空格（如果前面不是空格/行首）
    const needSpace = before.length > 0 && !/\s$/.test(before);
    const insertion = (needSpace ? ' ' : '') + `@${stem}`;
    const newVal = before + insertion + after;
    setPromptDraft(newVal);
    // 恢复光标到插入内容末尾
    requestAnimationFrame(() => {
      ta.focus();
      const newCursor = start + insertion.length;
      ta.setSelectionRange(newCursor, newCursor);
    });
  }

  async function askPromptAssistant() {
    if (!apiKey) return toast('请先填写 API Key', 'error');
    if (!projectId) return toast('缺少项目ID', 'error');
    setAiLoading(true);
    try {
      // 构建 locked_refs：告知 AI 每张图对应哪个角色/场景，以及 @引用名
      const lockedRefsPayload = lockedImgs.map(img => ({
        filename: img.filename,
        label: img.label,
        category: img.kind === 'scene' ? 'scenes' : 'characters',
        entity_name: img.entityName || img.label.split('·')[0] || '',
      }));

      const res = await fetch(`${API}/api/storyboard/prompt-assistant`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: projectId,
          api_key: apiKey,
          frame_id: frame.id,
          current_prompt: normalizedPromptDraft,
          user_message: aiAsk,
          locked_refs: lockedRefsPayload,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || 'AI 建议失败');
      const suggestion = String(data.suggested_prompt || '').trim();
      if (!suggestion) throw new Error('AI 未返回有效提示词');
      setAiSuggestedPrompt(suggestion);
      toast('已生成分镜提示词建议', 'success');
    } catch (e) {
      toast(`AI 建议失败：${e.message || e}`, 'error');
    }
    setAiLoading(false);
  }

  async function copy() {
    if (wanPreparing) return;
    if (isSeedance && !canUseForVideo) {
      toast(`请先在「素材工作台」页为以下角色锁定参考图：${missingCharLocks.join('、')}`, 'error');
      return;
    }
    if (isWan && !wanPrimaryRef) {
      toast('Wan 2.2 需要首帧参考图：请在素材页锁定一个角色主参考图或当前场景图', 'error');
      return;
    }
    try {
      let textToCopy = outputText;
      if (isWan && wanPrimaryRef) {
        setWanPreparing(true);
        const base64DataUri = await toDataUriFromUrl(wanPrimaryRef.resolvedUrl);
        const payloadForCopy = JSON.parse(JSON.stringify(wanPayload));
        payloadForCopy.input.img_url = base64DataUri;
        textToCopy = JSON.stringify(payloadForCopy, null, 2);
      }
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
      if (isWan) toast('已复制 Wan 请求体（含 Base64 原图）', 'success');
    } catch (e) {
      toast(`复制失败：${e.message || e}`, 'error');
    } finally {
      if (isWan) setWanPreparing(false);
    }
  }

  async function copyEnPrompt() {
    if (!enPrompt) return toast('暂无英文提示词，请点「翻译」生成', 'info');
    try {
      await navigator.clipboard.writeText(enPrompt);
      toast('英文提示词已复制', 'success');
    } catch (e) {
      toast(`复制失败：${e.message || e}`, 'error');
    }
  }

  async function translateEnPrompt() {
    if (!apiKey) return toast('请先填写 API Key', 'error');
    setTranslating(true);
    try {
      const res = await fetch(`${API}/api/storyboard/translate-frame-prompt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project_id: projectId, frame_id: frame.id, api_key: apiKey }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '翻译失败');
      setEnPrompt(data.en_prompt || '');
    } catch (e) {
      toast(`翻译失败：${e.message || e}`, 'error');
    }
    setTranslating(false);
  }

  // 修复：视频历史列表（最新在前）
  const sortedFrameVideos = (frameVideos || []).slice().sort((a, b) => {
    const ta = String(a?.created_at || a?.submitted_at || '');
    const tb = String(b?.created_at || b?.submitted_at || '');
    return tb.localeCompare(ta);
  });
  // 最新一条用于显示 pending 状态
  const latestFrameVideo = sortedFrameVideos[0] || null;
  const frameVideoUrl = latestFrameVideo ? resolveVideoUrl(latestFrameVideo) : '';
  // pending/timeout 状态展示（基于最新一条）
  const frameVideoPending = latestFrameVideo && (latestFrameVideo.status === 'pending' || latestFrameVideo.status === 'timeout');
  const frameVideoDownloadError = latestFrameVideo?.download_error || '';
  const getUploadBusy = (category, itemId) => {
    const key = buildReferenceUploadKey(category, itemId, frame?.id || '');
    return !!referenceUploadState[key];
  };

  return (
    <div className="frame-card">
      <AssetSelectorModal
        isOpen={!!selectorTarget}
        title={selectorTarget ? `从资产库选择：${selectorTarget.name}` : '从资产库选择'}
        projectId={projectId}
        category={selectorTarget?.category || 'all'}
        confirmLoading={selectorSubmitting}
        onClose={() => setSelectorTarget(null)}
        onSelect={async (assetId) => {
          if (!selectorTarget || !assetId) return;
          try {
            setSelectorSubmitting(true);
            await Promise.resolve(
              onLockAssetReference && onLockAssetReference(selectorTarget.category, selectorTarget.itemId, assetId)
            );
            setSelectorTarget(null);
          } finally {
            setSelectorSubmitting(false);
          }
        }}
      />
      <div className="frame-head">
        <span className="frame-num">#{frame.sequence}</span>
        <span className="frame-chapter">{frame.chapter}</span>
        {frame.duration && <span className="frame-shot">{frame.duration}</span>}
        {isLoading && <span className="frame-regen-loading" style={{marginLeft:'auto', fontSize:'11px', color:'var(--gold)'}}>⏳ 提示词生成中...</span>}
      </div>
      <div className="frame-body" style={{position:'relative'}}>
        {/* ── 场景描述（可折叠） ── */}
        <div className={`frame-scene-desc ${showDesc ? 'expanded' : 'collapsed'}`} onClick={() => setShowDesc(v => !v)} title={showDesc ? '点击收起' : '点击展开完整描述'}>
          {frame.scene_description}
          {!showDesc && <span className="frame-scene-expand-hint"> …展开</span>}
        </div>

        {/* ── 参数行（紧贴场景描述下方） ── */}
        <div className="frame-params-row">
          <span className="frame-params-aspect">{aspectMeta.label} · {aspectMeta.resolution}{isWan && <span className="frame-params-wan-ref">首帧：{wanPrimaryRef ? wanPrimaryRef.label : '未设置'}</span>}</span>
          <span className="frame-params-sep">|</span>
          <span className="frame-ctrl-label">时长</span>
          <input
            value={durationDraft}
            onChange={e => setDurationDraft(e.target.value)}
            placeholder="如：5-8秒"
            className="frame-duration-input"
          />
          {recommendedDuration && (
            <button className="btn btn-ghost btn-xs" onClick={() => setDurationDraft(recommendedDuration)} type="button" title={`还原建议时长 ${recommendedDuration}`}>
              ↩ {recommendedDuration}
            </button>
          )}
        </div>

        {/* ── 左右两栏主体 ── */}
        <div className="frame-main-row">

          {/* ── 左列：提示词 + 操作 ── */}
          <div className="frame-main-col">

            {/* 提示词编辑区 */}
            <div className="frame-prompt-wrap">
              {/* 标签行 */}
              <div className="frame-prompt-header">
                <span className="frame-prompt-label">
                  {isWan ? 'Wan 请求体' : '视频提示词'}
                  {isSeedance && atRefs && <span className="frame-prompt-badge">含 @ 引用</span>}
                </span>
              </div>

              {/* 提示词文本框 */}
              {!isWan && (
                <textarea
                  ref={promptTextareaRef}
                  value={promptDraft}
                  onChange={e => setPromptDraft(e.target.value)}
                  rows={12}
                  className="frame-prompt-textarea"
                  placeholder="可直接编辑视频提示词，@引用名可点击右侧缩略图下方插入"
                />
              )}
              {isWan && (
                <div className="prompt-box" onClick={copy} style={{position:'relative', lineHeight:'1.8', minHeight:'80px', whiteSpace:'pre-wrap', fontSize:'11px'}}>
                  {outputText}
                  {copied && <div className="copied-flash">✓ 已复制</div>}
                </div>
              )}
            </div>

            {/* 提示词操作按钮（紧贴提示词框下方） */}
            <div className="frame-prompt-ops">
              <button
                className="btn btn-ghost btn-xs frame-prompt-op-btn"
                disabled={!hasPendingChanges || savingFrame}
                onClick={persistFrameEdits}
                type="button"
                title="保存当前提示词修改"
              >
                {savingFrame ? '⏳' : '💾'} 保存
              </button>
              <button
                className="btn btn-primary btn-xs frame-prompt-op-btn"
                disabled={!canUseForVideo || wanPreparing || savingFrame}
                onClick={copy}
                title="复制提示词到剪贴板"
              >
                {isWan && wanPreparing ? '⏳' : '📋'} 复制
              </button>
              {copied && !isWan && <span className="frame-copy-done">✓ 已复制</span>}
              {/* AI提示词生成按钮 */}
              {!isWan && (
                <button
                  className={`btn btn-xs frame-ai-trigger frame-prompt-op-btn ${showAiBubble ? 'active' : ''}`}
                  title="AI 自动生成 / 优化提示词"
                  onClick={() => setShowAiBubble(v => !v)}
                  type="button"
                >
                  ✨ AI生成提示词
                </button>
              )}
            </div>

            {/* ── AI 助手内联对话框（紧贴按钮下方展开） ── */}
            {!isWan && showAiBubble && (
              <div className="frame-ai-chat frame-ai-chat-inline" ref={aiBubbleRef}>
                <div className="frame-ai-chat-header">
                  <span className="frame-ai-chat-title">🤖 AI 提示词助手</span>
                  <button className="frame-ai-chat-close" onClick={() => setShowAiBubble(false)} type="button">✕</button>
                </div>
                <div className="frame-ai-chat-history">
                  {lockedImgs.length > 0 && (
                    <div className="frame-ai-refs-hint">
                      <span className="frame-ai-refs-hint-label">已锁定参考图（@引用）：</span>
                      {lockedImgs.map(img => (
                        <span key={img.filename} className="frame-ai-refs-hint-tag">@{img.filename.replace(/\.[^.]+$/, '')}</span>
                      ))}
                    </div>
                  )}
                  {aiSuggestedPrompt && (() => {
                    const parts = aiSuggestedPrompt.split(/(@[\w.\-_一-龥]+)/g);
                    const hasUnknownRef = parts.some(p =>
                      p.startsWith('@') && !validRefStems.has(p.slice(1).replace(/\.[^.]+$/, ''))
                    );
                    return (
                      <div className="frame-ai-suggestion-wrap">
                        {hasUnknownRef && (
                          <div className="frame-ai-suggestion-warn">
                            ⚠️ 红色引用名不在锁定列表中，采用后可手动修正
                          </div>
                        )}
                        <div className="frame-ai-suggestion-preview">
                          {parts.map((part, i) => {
                            if (!part.startsWith('@')) return <span key={i}>{part}</span>;
                            const stem = part.slice(1).replace(/\.[^.]+$/, '');
                            const valid = validRefStems.has(stem);
                            return (
                              <span key={i} className={`frame-ai-ref-tag ${valid ? 'valid' : 'invalid'}`} title={valid ? '✓ 合法引用' : '✗ 未在锁定列表中，请修正'}>
                                {part}
                              </span>
                            );
                          })}
                        </div>
                        <button className="btn btn-primary btn-sm frame-ai-adopt-btn" onClick={() => {
                          setPromptDraft(aiSuggestedPrompt);
                          setAiSuggestedPrompt('');
                          toast('已填充，@引用已内联写入提示词', 'success');
                          setShowAiBubble(false);
                        }}>
                          ⤵️ 采用并填充
                        </button>
                      </div>
                    );
                  })()}
                  {!aiSuggestedPrompt && !aiLoading && (
                    <div className="frame-ai-chat-empty">输入优化方向后点击「AI优化提示词」，或直接「快速重生成」</div>
                  )}
                  {aiLoading && <div className="frame-ai-chat-loading">⏳ AI 生成中...</div>}
                </div>
                <div className="frame-ai-chat-input-area">
                  <textarea
                    value={aiAsk}
                    onChange={e => setAiAsk(e.target.value)}
                    rows={2}
                    className="frame-ai-ask"
                    placeholder="优化方向（可选），如：镜头推进、情绪更紧张..."
                    onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) askPromptAssistant(); }}
                  />
                  <div className="frame-ai-chat-btns">
                    <button
                      className="btn btn-ghost btn-sm"
                      disabled={isLoading || savingFrame}
                      onClick={() => { onRegen(frame.id); }}
                      title="不借助AI对话，直接按故事内容重新生成提示词"
                      type="button"
                    >
                      {isLoading ? '⏳...' : '🔄 快速重生成'}
                    </button>
                    <button
                      className="btn btn-primary btn-sm"
                      onClick={askPromptAssistant}
                      disabled={aiLoading}
                      type="button"
                    >
                      {aiLoading ? '⏳...' : '✨ AI优化提示词'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* 英文提示词展示区 */}
            <div style={{ marginTop: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' }}>
                <span style={{ fontSize: '11px', color: 'var(--muted)', fontWeight: 600 }}>英文提示词</span>
                <button
                  className="btn btn-ghost btn-xs"
                  onClick={translateEnPrompt}
                  disabled={translating}
                  type="button"
                  title="将中文提示词翻译为英文（适合 Grok 等平台）"
                >
                  {translating ? '⏳ 翻译中...' : '🔄 翻译'}
                </button>
                {enPrompt && (
                  <button
                    className="btn btn-ghost btn-xs"
                    onClick={copyEnPrompt}
                    type="button"
                    title="复制英文提示词"
                  >
                    📋 复制英文
                  </button>
                )}
              </div>
              <div style={{
                minHeight: '48px',
                padding: '7px 10px',
                background: 'var(--color-bg-input, rgba(255,255,255,0.04))',
                border: '1px solid var(--color-border, #333)',
                borderRadius: '6px',
                fontSize: '11px',
                lineHeight: '1.7',
                color: enPrompt ? 'var(--ink)' : 'var(--muted)',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
              }}>
                {translating ? '翻译中...' : (enPrompt || '暂无英文提示词，点「🔄 翻译」生成')}
              </div>
            </div>

            {/* 参考图管理（直接展开，移至右列） */}

            {/* ── 全宽生视频按钮 ── */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '10px' }}>
              <div style={{ display: 'flex', borderRadius: '6px', overflow: 'hidden', border: '1px solid var(--color-border, #333)', flexShrink: 0 }}>
                {['zh', 'en'].map(lang => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => setPromptLang(lang)}
                    style={{
                      padding: '4px 10px',
                      fontSize: '11px',
                      fontWeight: 600,
                      background: promptLang === lang ? 'var(--accent, #7c6af7)' : 'transparent',
                      color: promptLang === lang ? '#fff' : 'var(--muted)',
                      border: 'none',
                      cursor: 'pointer',
                    }}
                    title={lang === 'zh' ? '用中文提示词生成视频' : '用英文提示词生成视频（适合 Grok 等模型）'}
                  >
                    {lang === 'zh' ? '中文' : 'EN'}
                  </button>
                ))}
              </div>
              <button
                className={`btn frame-generate-btn ${generatingVideo ? 'is-generating' : ''} ${!canUseForVideo || !videoGenEnabled ? 'is-disabled' : ''}`}
                disabled={!canUseForVideo || generatingVideo || !videoGenEnabled || savingFrame}
                onClick={async () => { const ok = await persistFrameEdits(); if (!ok) return; onGenerateVideo && onGenerateVideo(frame.id, promptLang); }}
                title={videoGenEnabled ? (sortedFrameVideos.length > 0 ? '重新生成视频（保留历史记录）' : '调用视频API生成，自动回填预览') : '请先在API配置中心填写视频API Key与提交接口'}
                type="button"
                style={{ flex: 1 }}
              >
                {generatingVideo
                  ? '⏳ 视频生成中...'
                  : (sortedFrameVideos.length > 0 ? '🔄 重新生成视频' : '🎥 生成视频')}
              </button>
            </div>

            {/* ── 视频预览区（横向3槽位，生成按钮正下方） ── */}
            <div className="frame-video-slots">
              {/* pending 状态占位 */}
              {frameVideoPending && (
                <div className="frame-video-slot frame-video-slot--pending">
                  <div className="frame-video-slot-inner">
                    <div className="frame-video-slot-pending-icon">⏳</div>
                    <div className="frame-video-slot-pending-text">
                      {latestFrameVideo.status === 'timeout' ? '生成超时' : '生成中...'}
                    </div>
                    {latestFrameVideo.task_id && (
                      <div className="frame-video-slot-taskid">{latestFrameVideo.task_id.slice(0,8)}…</div>
                    )}
                  </div>
                </div>
              )}

              {/* 已完成的历史视频（最多显示3条） */}
              {sortedFrameVideos.filter(v => v.status !== 'pending' && resolveVideoUrl(v)).slice(0, frameVideoPending ? 2 : 3).map((video, idx) => {
                const vUrl = resolveVideoUrl(video);
                const vDownloadError = video?.download_error || '';
                const isConfirming = confirmDeleteVideoId === video.id;
                return (
                  <div key={video.id || idx} className={`frame-video-slot ${idx === 0 ? 'frame-video-slot--latest' : 'frame-video-slot--old'}`}>
                    {idx === 0 && <div className="frame-video-slot-badge">最新</div>}
                    {idx > 0 && <div className="frame-video-slot-badge old">历史{idx}</div>}
                    {vDownloadError && <div className="frame-video-slot-warn">⚠️ 未存本地</div>}
                    <video src={vUrl} controls preload="metadata" className="frame-video-player" />
                    <div className="frame-video-slot-toolbar">
                      <a
                        className={`btn btn-xs ${vDownloadError ? 'btn-warning frame-video-dl-urgent' : 'btn-ghost'}`}
                        href={vUrl} download={video?.filename || 'video.mp4'} target="_blank" rel="noreferrer"
                      >⬇️</a>
                      {video?.id && !isConfirming && (
                        <button className="btn btn-ghost btn-xs" onClick={() => setConfirmDeleteVideoId(video.id)} type="button">🗑️</button>
                      )}
                      {video?.id && isConfirming && (
                        <span className="frame-video-delete-confirm">
                          <button className="btn btn-danger btn-xs" onClick={() => { setConfirmDeleteVideoId(null); onDeleteVideo && onDeleteVideo(video.id); }} type="button">确认</button>
                          <button className="btn btn-ghost btn-xs" onClick={() => setConfirmDeleteVideoId(null)} type="button">取消</button>
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}

              {/* 空槽位补齐到3个 */}
              {Array.from({ length: Math.max(0, 3 - (frameVideoPending ? 1 : 0) - sortedFrameVideos.filter(v => v.status !== 'pending' && resolveVideoUrl(v)).slice(0, frameVideoPending ? 2 : 3).length) }).map((_, i) => (
                <div key={`empty-${i}`} className="frame-video-slot frame-video-slot--empty">
                  <div className="frame-video-slot-empty-text">
                    {i === 0 && !frameVideoPending && sortedFrameVideos.filter(v => resolveVideoUrl(v)).length === 0
                      ? (videoGenEnabled ? '点击上方生成' : '配置视频API')
                      : '待生成'}
                  </div>
                </div>
              ))}
            </div>
          </div>{/* /frame-main-col */}

          {/* ── 右列：参考图管理 + 锁定缩略图 ── */}
          <div className="frame-side-col">

            {/* 参考图管理（直接展开） */}
            {(chars.length > 0 || scene) && (
              <div className="frame-ref-panel">
                <div className="frame-ref-title">
                  参考图管理
                  {missingCharLocks.length > 0 && <span className="frame-refs-warn">⚠ {missingCharLocks.length} 个角色未锁定</span>}
                  {missingCharLocks.length === 0 && lockedImgs.length > 0 && <span className="frame-refs-ok">✓ 已锁定 {lockedImgs.length} 张</span>}
                </div>
                <div className="frame-ref-grid">
                  {chars.map(char => {
                    const rawLockValue = imageLocks?.characters?.[char.id];
                    const lockValues = normalizeLockValues(rawLockValue);
                    const uploadBusy = getUploadBusy('characters', char.id);
                    const lockRefs = lockValues.map(lv => ({
                      lockValue: lv,
                      ref: resolveLockReference({ images, assets, category: 'characters', itemId: char.id, lockValue: lv }),
                      text: getLockDisplayText({ assets, category: 'characters', itemId: char.id, lockValue: lv }),
                    }));
                    return (
                      <div key={`ctl_char_${char.id}`} className={`frame-ref-card ${uploadBusy ? 'is-uploading' : ''}`}>
                        <div className="frame-ref-card-title">👤 {char.name}</div>
                        <div className="frame-ref-actions">
                          <button className="btn btn-sm frame-ref-action upload" disabled={uploadBusy} onClick={() => onUploadReference && onUploadReference('characters', char.id)}>
                            {uploadBusy ? '⏳ 上传中...' : '📤 本地上传'}
                          </button>
                          <button className="btn btn-sm frame-ref-action select" disabled={uploadBusy} onClick={() => setSelectorTarget({ category:'characters', itemId: char.id, name: `角色 ${char.name}` })}>
                            🗂️ 资产库选择
                          </button>
                          {lockValues.length > 0 && (
                            <button className="btn btn-sm frame-ref-action unlink" disabled={uploadBusy}
                              onClick={() => onLockAssetReference && onLockAssetReference('characters', char.id, '')}
                              title="清除该角色所有锁定">
                              🗑️ 清除
                            </button>
                          )}
                        </div>
                        {lockRefs.length === 0 ? (
                          <div className="frame-ref-lock-state">
                            <span className="dot" />
                            <span>未锁定</span>
                          </div>
                        ) : (
                          <div className="frame-ref-multi-thumbs">
                            {lockRefs.map(({ lockValue: lv, ref, text }, idx) => (
                              <div key={idx} className={`frame-ref-mini-thumb ${ref?.resolvedUrl ? 'has-img' : ''}`} title={text}>
                                {ref?.resolvedUrl && <img src={ref.resolvedUrl} alt="" />}
                                <span className="frame-ref-mini-label">{text}</span>
                                <button className="frame-ref-mini-remove" title="移除这张"
                                  onClick={() => onUnlockSingleRef && onUnlockSingleRef('characters', char.id, lv)}>
                                  ✕
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {scene && (() => {
                    const rawLockValue = imageLocks?.scenes?.[scene.id];
                    const lockValues = normalizeLockValues(rawLockValue);
                    const uploadBusy = getUploadBusy('scenes', scene.id);
                    const lockRefs = lockValues.map(lv => ({
                      lockValue: lv,
                      ref: resolveLockReference({ images, assets, category: 'scenes', itemId: scene.id, lockValue: lv }),
                      text: getLockDisplayText({ assets, category: 'scenes', itemId: scene.id, lockValue: lv }),
                    }));
                    return (
                      <div key={`ctl_scene_${scene.id}`} className={`frame-ref-card ${uploadBusy ? 'is-uploading' : ''}`}>
                        <div className="frame-ref-card-title">🏞️ {scene.name}</div>
                        <div className="frame-ref-actions">
                          <button className="btn btn-sm frame-ref-action upload" disabled={uploadBusy} onClick={() => onUploadReference && onUploadReference('scenes', scene.id)}>
                            {uploadBusy ? '⏳ 上传中...' : '📤 本地上传'}
                          </button>
                          <button className="btn btn-sm frame-ref-action select" disabled={uploadBusy} onClick={() => setSelectorTarget({ category:'scenes', itemId: scene.id, name: `场景 ${scene.name}` })}>
                            🗂️ 资产库选择
                          </button>
                          {lockValues.length > 0 && (
                            <button className="btn btn-sm frame-ref-action unlink" disabled={uploadBusy}
                              onClick={() => onLockAssetReference && onLockAssetReference('scenes', scene.id, '')}
                              title="清除该场景所有锁定">
                              🗑️ 清除
                            </button>
                          )}
                        </div>
                        {lockRefs.length === 0 ? (
                          <div className="frame-ref-lock-state">
                            <span className="dot" />
                            <span>未锁定</span>
                          </div>
                        ) : (
                          <div className="frame-ref-multi-thumbs">
                            {lockRefs.map(({ lockValue: lv, ref, text }, idx) => (
                              <div key={idx} className={`frame-ref-mini-thumb ${ref?.resolvedUrl ? 'has-img' : ''}`} title={text}>
                                {ref?.resolvedUrl && <img src={ref.resolvedUrl} alt="" />}
                                <span className="frame-ref-mini-label">{text}</span>
                                <button className="frame-ref-mini-remove" title="移除这张"
                                  onClick={() => onUnlockSingleRef && onUnlockSingleRef('scenes', scene.id, lv)}>
                                  ✕
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
                <div className="frame-locked-list">
                  {lockedImgs.map(img => (
                    <div key={`${img.entityId || ''}_${img.filename}`} className="frame-locked-chip">
                      <img src={img.resolvedUrl} alt="" />
                      <span>{isSeedance ? `@${img.filename}` : img.filename}</span>
                    </div>
                  ))}
                  {lockedImgs.length === 0 && <span className="frame-locked-empty">暂无可用的锁定引用图</span>}
                </div>
                {isSeedance && !canUseForVideo && (
                  <div style={{marginTop:'8px', padding:'8px 10px', border:'1px solid #ffe082', borderRadius:'6px', background:'#fff8e1', color:'#7a5a00', fontSize:'12px'}}>
                    ⚠️ 生视频前请先锁定角色参考图：{missingCharLocks.join('、')}
                  </div>
                )}
              </div>
            )}

            {/* 锁定缩略图（@引用插入） */}
            {lockedImgs.length > 0 && (
              <div className="frame-side-thumbs">
                {lockedImgs.map((img, i) => {
                  const stem = img.filename.replace(/\.[^.]+$/, '');
                  const alreadyInDraft = promptDraft.includes(`@${stem}`);
                  return (
                    <div key={i} className="frame-side-thumb" title={img.label}>
                      <img src={img.resolvedUrl} alt={img.label} />
                      {!isWan && isSeedance && (
                        <button
                          className={`frame-side-insert-ref ${alreadyInDraft ? 'used' : ''}`}
                          title={`点击插入 @${stem} 到光标位置`}
                          onClick={() => insertRefAtCursor(stem)}
                          type="button"
                        >
                          {alreadyInDraft ? '✓ 已插入' : `@ 插入引用`}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>{/* /frame-side-col */}

        </div>{/* /frame-main-row */}

      </div>
    </div>
  );
}
