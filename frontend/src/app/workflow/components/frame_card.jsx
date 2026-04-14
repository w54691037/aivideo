function FrameCard({
  projectId = '',
  frame,
  images,
  assets,
  imageLocks,
  onRegen,
  regenLoading,
  toast,
  videoModel = 'seedance2.0',
  outputAspect = '16:9',
  frameVideo = null,
  onGenerateVideo = null,
  generatingVideo = false,
  videoGenEnabled = false,
  onUploadReference = null,
  onLockAssetReference = null,
  referenceUploadState = {}
}) {
  const [copied, setCopied] = useState(false);
  const [wanPreparing, setWanPreparing] = useState(false);
  const [selectorTarget, setSelectorTarget] = useState(null);
  const [selectorSubmitting, setSelectorSubmitting] = useState(false);

  const isWan = videoModel === 'wan2.2';
  const isSeedance = !isWan;
  const aspectMeta = getAspectMeta(outputAspect);
  const basePrompt = typeof frame.video_prompt === 'string'
    ? frame.video_prompt
    : (frame.video_prompt?.full_prompt || JSON.stringify(frame.video_prompt || ''));
  const normalizedBasePrompt = String(basePrompt || '')
    .replace(/@[\w.\-_\u4e00-\u9fa5]+/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  const promptWithAspect = appendAspectConstraint(normalizedBasePrompt, outputAspect);

  const charIds = frame.characters_involved || [];
  const chars = (assets?.characters || []).filter(c => charIds.includes(c.id));
  const scene = (assets?.scenes || []).find(s => s.id === frame.scene_id);
  const isLoading = regenLoading[frame.id];

  const charLockedImgs = [];
  const missingCharLocks = [];

  chars.forEach(char => {
    const lockedValue = imageLocks?.characters?.[char.id];
    if (!lockedValue) {
      missingCharLocks.push(char.name);
      return;
    }
    const ref = resolveLockReference({
      images,
      assets,
      category: 'characters',
      itemId: char.id,
      lockValue: lockedValue,
    });
    if (!ref) {
      const display = getLockDisplayText({
        assets,
        category: 'characters',
        itemId: char.id,
        lockValue: lockedValue,
      });
      missingCharLocks.push(`${char.name}（已锁定${display}但无图片）`);
      return;
    }
    const label = ref.asset_id || ref.label || '';
    charLockedImgs.push({
      kind: ref.kind || 'character',
      url: ref.url,
      resolvedUrl: ref.resolvedUrl,
      filename: ref.filename,
      label: `${char.name}·${label}`,
    });
  });

  let sceneLockedRef = null;
  if (scene && imageLocks?.scenes?.[scene.id]) {
    const sceneRef = resolveLockReference({
      images,
      assets,
      category: 'scenes',
      itemId: scene.id,
      lockValue: imageLocks?.scenes?.[scene.id],
    });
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
  const seedancePrompt = atRefs ? `${promptWithAspect}\n${atRefs}` : promptWithAspect;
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
  const canUseForVideo = isSeedance ? missingCharLocks.length === 0 : !!wanPrimaryRef;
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

  // 修复问题5：视频预览 URL 通过 resolveVideoUrl 统一解析，含降级逻辑
  const frameVideoUrl = frameVideo ? resolveVideoUrl(frameVideo) : '';
  // pending/timeout 状态展示
  const frameVideoPending = frameVideo && (frameVideo.status === 'pending' || frameVideo.status === 'timeout');
  const frameVideoDownloadError = frameVideo?.download_error || '';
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
      </div>
      <div className="frame-body">
        <div className="frame-scene-desc">{frame.scene_description}</div>

        {/* 锁定引用图 */}
        <div style={{position:'relative', marginBottom:'8px'}}>
          {(chars.length > 0 || scene) && (
            <div className="frame-ref-panel">
              <div className="frame-ref-title">分镜参考图（双模式）</div>
              <div className="frame-ref-grid">
                {chars.map(char => {
                  const lockValue = imageLocks?.characters?.[char.id] || '';
                  const lockText = getLockDisplayText({
                    assets,
                    category: 'characters',
                    itemId: char.id,
                    lockValue,
                  });
                  const lockRef = resolveLockReference({
                    images,
                    assets,
                    category: 'characters',
                    itemId: char.id,
                    lockValue,
                  });
                  const uploadBusy = getUploadBusy('characters', char.id);
                  return (
                    <div key={`ctl_char_${char.id}`} className={`frame-ref-card ${uploadBusy ? 'is-uploading' : ''}`}>
                      <div className="frame-ref-card-title">👤 {char.name}</div>
                      <div className="frame-ref-actions">
                        <button
                          className="btn btn-sm frame-ref-action upload"
                          disabled={uploadBusy}
                          onClick={() => onUploadReference && onUploadReference('characters', char.id)}
                        >
                          {uploadBusy ? '⏳ 上传并锁定中...' : '📤 本地上传'}
                        </button>
                        <button
                          className="btn btn-sm frame-ref-action select"
                          disabled={uploadBusy}
                          onClick={() => setSelectorTarget({ category:'characters', itemId: char.id, name: `角色 ${char.name}` })}
                        >
                          🗂️ 从资产库选择
                        </button>
                      </div>
                      <div className={`frame-ref-lock-state ${lockValue ? 'locked' : ''}`}>
                        <span className="dot" />
                        {lockRef?.resolvedUrl && <img src={lockRef.resolvedUrl} alt="" />}
                        <span>{uploadBusy ? '处理中...' : `当前锁定：${lockText}`}</span>
                      </div>
                    </div>
                  );
                })}
                {scene && (
                  (() => {
                    const lockValue = imageLocks?.scenes?.[scene.id] || '';
                    const lockText = getLockDisplayText({
                      assets,
                      category: 'scenes',
                      itemId: scene.id,
                      lockValue,
                    });
                    const lockRef = resolveLockReference({
                      images,
                      assets,
                      category: 'scenes',
                      itemId: scene.id,
                      lockValue,
                    });
                    const uploadBusy = getUploadBusy('scenes', scene.id);
                    return (
                      <div key={`ctl_scene_${scene.id}`} className={`frame-ref-card ${uploadBusy ? 'is-uploading' : ''}`}>
                        <div className="frame-ref-card-title">🏞️ {scene.name}</div>
                        <div className="frame-ref-actions">
                          <button
                            className="btn btn-sm frame-ref-action upload"
                            disabled={uploadBusy}
                            onClick={() => onUploadReference && onUploadReference('scenes', scene.id)}
                          >
                            {uploadBusy ? '⏳ 上传并锁定中...' : '📤 本地上传'}
                          </button>
                          <button
                            className="btn btn-sm frame-ref-action select"
                            disabled={uploadBusy}
                            onClick={() => setSelectorTarget({ category:'scenes', itemId: scene.id, name: `场景 ${scene.name}` })}
                          >
                            🗂️ 从资产库选择
                          </button>
                        </div>
                        <div className={`frame-ref-lock-state ${lockValue ? 'locked' : ''}`}>
                          <span className="dot" />
                          {lockRef?.resolvedUrl && <img src={lockRef.resolvedUrl} alt="" />}
                          <span>{uploadBusy ? '处理中...' : `当前锁定：${lockText}`}</span>
                        </div>
                      </div>
                    );
                  })()
                )}
              </div>
            </div>
          )}

          <div className="frame-locked-list">
            {lockedImgs.map(img => (
              <div
                key={img.filename}
                className="frame-locked-chip"
              >
                <img src={img.resolvedUrl} alt="" />
                <span>
                  {isSeedance ? `@${img.filename}` : img.filename}
                </span>
              </div>
            ))}
            {lockedImgs.length === 0 && (
              <span className="frame-locked-empty">暂无可用的锁定引用图</span>
            )}
          </div>
          {isSeedance && !canUseForVideo && (
            <div style={{
              marginTop:'8px', padding:'8px 10px',
              border:'1px solid #ffe082', borderRadius:'6px',
              background:'#fff8e1', color:'#7a5a00', fontSize:'12px'
            }}>
              ⚠️ 生视频前请先锁定角色参考图：{missingCharLocks.join('、')}
            </div>
          )}
        </div>

        {/* 视频提示词 */}
        <div className="video-prompt-section">
          <div className="vp-label">
            {isWan ? 'Wan 请求体' : '视频提示词'}
            {isSeedance && atRefs && <span style={{color:'var(--gold)',marginLeft:'6px',fontSize:'10px'}}>含 @ 引用</span>}
          </div>
          <div style={{fontSize:'11px', color:'var(--muted)', marginBottom:'6px'}}>
            统一画幅：{aspectMeta.label}（{aspectMeta.resolution}）
          </div>
          {isWan && (
            <div style={{fontSize:'11px', color:'var(--muted)', marginBottom:'6px'}}>
              Wan 首帧参考：{wanPrimaryRef ? wanPrimaryRef.label : '未设置（请锁定角色主参考或场景图）'}
            </div>
          )}
          <div
            className="prompt-box"
            onClick={copy}
            style={{position:'relative', lineHeight:'1.8', minHeight:'80px', whiteSpace:'pre-wrap'}}
          >
            {outputText}
            {copied && <div className="copied-flash">✓ 已复制</div>}
          </div>
          <div className="copy-hint">
            {isWan ? '点击复制结构化 JSON（自动把首帧图转为 Base64 原图）' : '点击复制完整提示词（含@引用）'}
          </div>

          <div className="frame-actions">
            <button
              className="btn btn-primary btn-sm"
              disabled={!canUseForVideo || wanPreparing}
              onClick={copy}
            >
              {isWan && wanPreparing ? '⏳ 处理中...' : `📋 ${isWan ? '复制 Wan 请求体' : '复制用于生视频'}`}
            </button>
            <button
              className="btn btn-ghost btn-sm"
              disabled={isLoading}
              onClick={() => onRegen(frame.id)}
            >
              {isLoading ? '⏳ 生成中...' : '🔄 重新生成'}
            </button>
            <button
              className="btn btn-ghost btn-sm"
              disabled={!canUseForVideo || generatingVideo || !videoGenEnabled}
              onClick={() => onGenerateVideo && onGenerateVideo(frame.id)}
              title={videoGenEnabled ? '直接调用视频API生成并自动回填预览' : '请先在API配置中心填写视频API Key与提交接口'}
            >
              {generatingVideo ? '⏳ 生视频中...' : '🎥 生成视频'}
            </button>
          </div>

          {/* 视频预览区 */}
          <div style={{
            marginTop:'10px', border:'1px solid var(--border)',
            borderRadius:'8px', background:'var(--paper2)', padding:'8px'
          }}>
            <div style={{fontSize:'11px', color:'var(--muted)', marginBottom:'6px'}}>
              该分镜视频预览（按 frame_id 绑定，显示最新一条）
            </div>

            {/* pending/timeout 状态 */}
            {frameVideoPending && (
              <div style={{
                padding:'10px', fontSize:'12px', color:'#7a5a00',
                border:'1px solid #ffe082', borderRadius:'6px', background:'#fff8e1'
              }}>
                ⏳ {frameVideo.status === 'timeout' ? '生成超时' : '任务已提交，等待完成'}
                {frameVideo.task_id && (
                  <span style={{marginLeft:'6px', fontFamily:'JetBrains Mono,monospace', fontSize:'11px'}}>
                    task_id: {frameVideo.task_id}
                  </span>
                )}
                <div style={{marginTop:'4px', fontSize:'11px', color:'var(--muted)'}}>
                  {frameVideo.status_note}
                </div>
              </div>
            )}

            {/* 下载失败但有 source_url 可播放 */}
            {!frameVideoPending && frameVideoDownloadError && frameVideoUrl && (
              <div style={{
                padding:'6px 8px', fontSize:'11px', color:'#856404',
                background:'#fff3cd', borderRadius:'4px', marginBottom:'6px'
              }}>
                ⚠️ 本地下载失败（{frameVideoDownloadError}），以下视频直接从云端播放，可能有时效性
              </div>
            )}

            {/* 正常视频播放 */}
            {!frameVideoPending && frameVideoUrl && (
              <video
                src={frameVideoUrl}
                controls
                preload="metadata"
                style={{width:'100%', maxHeight:'220px', background:'#000', borderRadius:'6px'}}
              />
            )}

            {/* 无视频 */}
            {!frameVideoPending && !frameVideoUrl && (
              <div style={{
                padding:'10px', fontSize:'12px', color:'var(--muted)',
                border:'1px dashed var(--border)', borderRadius:'6px', background:'white'
              }}>
                还没有绑定到该分镜的视频结果。
              </div>
            )}

            {/* 下载按钮 */}
            {!frameVideoPending && frameVideoUrl && (
              <div style={{display:'flex', gap:'6px', flexWrap:'wrap', marginTop:'8px'}}>
                <a
                  className="btn btn-ghost btn-sm"
                  href={frameVideoUrl}
                  download={frameVideo?.filename || 'video.mp4'}
                  target="_blank"
                  rel="noreferrer"
                >
                  ⬇️ 下载本镜头视频
                </a>
                {/* 修复问题5：若只有 source_url（云端），额外提示链接可能有时效 */}
                {!frameVideo?.local_url && frameVideo?.source_url && (
                  <span style={{fontSize:'11px', color:'var(--muted)', alignSelf:'center'}}>
                    （云端链接，注意时效）
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
