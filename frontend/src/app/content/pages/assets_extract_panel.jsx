// AssetExtractPanel — Step 1: 从剧本提取角色与场景
function AssetExtractPanel({
  project,
  apiKey,
  assets,
  loading,
  extractProgress,
  extractMode,
  setExtractMode,
  extractChapterFrom,
  setExtractChapterFrom,
  extractChapterTo,
  setExtractChapterTo,
  onExtract,
}) {
  const chapters = Array.isArray(project?.story?.chapters) ? project.story.chapters : [];
  const totalChapters = chapters.length;
  const extractedIndices = new Set(
    Array.isArray(assets?.extracted_chapter_indices) ? assets.extracted_chapter_indices.map(Number) : []
  );

  // 点击章节气泡快速设置范围
  function handleChipClick(idx) {
    if (extractMode !== 'chapter-range') return;
    const n = Number(extractChapterFrom) || 1;
    const m = Number(extractChapterTo) || 1;
    if (idx < n) {
      setExtractChapterFrom(idx);
    } else if (idx > m) {
      setExtractChapterTo(idx);
    } else {
      setExtractChapterFrom(idx);
      setExtractChapterTo(idx);
    }
  }

  const modeCardBase = {
    flex: '1',
    minWidth: '140px',
    border: '2px solid',
    borderRadius: '10px',
    padding: '14px 16px',
    cursor: 'pointer',
    transition: 'all 0.15s',
    background: 'var(--color-bg-card, #1e1e2e)',
  };
  const modeCardActive = {
    borderColor: 'var(--color-primary, #7c6af7)',
    background: 'var(--color-primary-subtle, rgba(124,106,247,0.10))',
  };
  const modeCardInactive = {
    borderColor: 'var(--color-border, #333)',
    opacity: 0.7,
  };

  return (
    <div className="card">
      <div className="card-header"><span className="step-num">1</span>从剧本提取角色与场景</div>
      <div className="card-body">
        <p style={{fontSize:'13px', color:'var(--muted)', marginBottom:'14px'}}>
          系统将自动分析剧本，提取所有角色的外貌描述、场景设定，并生成文生图提示词。
        </p>

        {/* 模式选择卡片 */}
        <div style={{display:'flex', gap:'10px', marginBottom:'14px', flexWrap:'wrap'}}>
          {/* 全量提取 */}
          <div
            style={{...modeCardBase, ...(extractMode === 'all' ? modeCardActive : modeCardInactive)}}
            onClick={() => setExtractMode('all')}
          >
            <div style={{display:'flex', alignItems:'center', gap:'8px', marginBottom:'6px'}}>
              <span style={{fontSize:'18px'}}>📋</span>
              <span style={{fontWeight:'600', fontSize:'13px'}}>全量提取</span>
              {extractMode === 'all' && (
                <span style={{marginLeft:'auto', color:'var(--color-primary, #7c6af7)', fontSize:'12px'}}>✓ 已选</span>
              )}
            </div>
            <div style={{fontSize:'11px', color:'var(--muted)', lineHeight:'1.5'}}>
              重新分析全部章节，刷新角色与场景清单
            </div>
          </div>

          {/* 按章节提取 */}
          <div
            style={{...modeCardBase, ...(extractMode === 'chapter-range' ? modeCardActive : modeCardInactive)}}
            onClick={() => setExtractMode('chapter-range')}
          >
            <div style={{display:'flex', alignItems:'center', gap:'8px', marginBottom:'6px'}}>
              <span style={{fontSize:'18px'}}>📑</span>
              <span style={{fontWeight:'600', fontSize:'13px'}}>按章节提取</span>
              {extractMode === 'chapter-range' && (
                <span style={{marginLeft:'auto', color:'var(--color-primary, #7c6af7)', fontSize:'12px'}}>✓ 已选</span>
              )}
            </div>
            <div style={{fontSize:'11px', color:'var(--muted)', lineHeight:'1.5'}}>
              增量合并到现有素材库，已有角色/场景不重复入库
            </div>
          </div>
        </div>

        {/* 章节范围选择（仅按章节模式） */}
        {extractMode === 'chapter-range' && (
          <div style={{
            background:'var(--color-bg-input, rgba(255,255,255,0.04))',
            border:'1px solid var(--color-border, #333)',
            borderRadius:'8px',
            padding:'12px 14px',
            marginBottom:'14px',
          }}>
            <div style={{display:'flex', alignItems:'center', gap:'10px', marginBottom:'10px', flexWrap:'wrap'}}>
              <span style={{fontSize:'12px', color:'var(--muted)'}}>章节范围</span>
              <input
                type="number" min="1"
                max={Math.max(1, totalChapters)}
                value={extractChapterFrom}
                onChange={e => setExtractChapterFrom(e.target.value)}
                style={{width:'64px', textAlign:'center'}}
              />
              <span style={{fontSize:'12px', color:'var(--muted)'}}>到</span>
              <input
                type="number"
                min={extractChapterFrom || 1}
                max={Math.max(1, totalChapters)}
                value={extractChapterTo}
                onChange={e => setExtractChapterTo(e.target.value)}
                style={{width:'64px', textAlign:'center'}}
              />
              {totalChapters > 0 && (
                <span style={{fontSize:'11px', color:'var(--muted)'}}>共 {totalChapters} 章</span>
              )}
            </div>

            {/* 章节气泡 */}
            {totalChapters > 0 && (
              <div style={{display:'flex', flexWrap:'wrap', gap:'6px'}}>
                {chapters.map(ch => {
                  const idx = Number(ch.index);
                  const done = extractedIndices.has(idx);
                  const from = Number(extractChapterFrom) || 1;
                  const to = Number(extractChapterTo) || 1;
                  const inRange = idx >= from && idx <= to;
                  return (
                    <span
                      key={idx}
                      onClick={() => handleChipClick(idx)}
                      title={ch.title || `第${idx}章`}
                      style={{
                        display:'inline-flex', alignItems:'center', gap:'3px',
                        padding:'3px 8px',
                        borderRadius:'20px',
                        fontSize:'11px',
                        cursor:'pointer',
                        border:'1px solid',
                        transition:'all 0.12s',
                        borderColor: done ? 'var(--color-success, #4caf50)' : inRange ? 'var(--color-primary, #7c6af7)' : 'var(--color-border, #444)',
                        background: done ? 'rgba(76,175,80,0.12)' : inRange ? 'rgba(124,106,247,0.12)' : 'transparent',
                        color: done ? 'var(--color-success, #4caf50)' : inRange ? 'var(--color-primary, #7c6af7)' : 'var(--muted)',
                        fontWeight: inRange ? '600' : '400',
                      }}
                    >
                      第{idx}章{done ? ' ✓' : ''}
                    </span>
                  );
                })}
              </div>
            )}
            <div style={{fontSize:'11px', color:'var(--muted)', marginTop:'8px'}}>
              绿色 ✓ 为已提取章节，蓝色为当前选中范围，点击气泡可快速调整范围
            </div>
          </div>
        )}

        {/* 全量模式下的已提取状态 */}
        {extractMode === 'all' && extractedIndices.size > 0 && (
          <div style={{marginBottom:'12px'}}>
            <div style={{fontSize:'11px', color:'var(--muted)', marginBottom:'6px'}}>
              已提取章节（{extractedIndices.size} / {totalChapters || '?'}）
            </div>
            <div style={{display:'flex', flexWrap:'wrap', gap:'6px'}}>
              {(totalChapters > 0 ? chapters : [...extractedIndices].map(i => ({index: i}))).map(ch => {
                const idx = Number(ch.index);
                const done = extractedIndices.has(idx);
                return (
                  <span key={idx} style={{
                    display:'inline-flex', alignItems:'center', gap:'3px',
                    padding:'3px 8px', borderRadius:'20px', fontSize:'11px',
                    border:'1px solid',
                    borderColor: done ? 'var(--color-success, #4caf50)' : 'var(--color-border, #444)',
                    background: done ? 'rgba(76,175,80,0.12)' : 'transparent',
                    color: done ? 'var(--color-success, #4caf50)' : 'var(--muted)',
                  }}>
                    第{idx}章{done ? ' ✓' : ' ·'}
                  </span>
                );
              })}
            </div>
          </div>
        )}

        {/* 上次提取信息 */}
        {assets?.last_extract_mode && (
          <div style={{fontSize:'11px', color:'var(--muted)', marginBottom:'10px', lineHeight:'1.6'}}>
            上次提取：
            {assets.last_extract_mode === 'chapter-range'
              ? `按章节（第${assets?.last_extract_range?.from || '-'}–${assets?.last_extract_range?.to || '-'}章）`
              : '全量章节'}
            {(assets?.last_extract_added && typeof assets.last_extract_added === 'object')
              ? `，新增角色 ${Number(assets.last_extract_added.characters || 0)} 个、场景 ${Number(assets.last_extract_added.scenes || 0)} 个`
              : ''}
          </div>
        )}

        {loading && <div className="loading-bar" />}
        {loading && extractProgress && (
          <div style={{fontSize:'12px', color:'var(--color-primary, #7c6af7)', marginBottom:'8px'}}>
            ⏳ {extractProgress}
          </div>
        )}

        <div style={{display:'flex', gap:'8px'}}>
          <button className="btn btn-primary" onClick={onExtract} disabled={loading || !project?.story}>
            {loading ? '⏳ 分析中...' : '🔍 提取素材'}
          </button>
          {assets && (
            <button className="btn btn-ghost" onClick={onExtract} disabled={loading}>
              🔄 重新提取
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
