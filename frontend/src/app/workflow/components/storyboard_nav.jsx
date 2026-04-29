/**
 * 分镜页面左侧导航：章节分组列表、帧序号、剧本正文。
 * 由 StoryboardPage 内嵌使用。
 */

function StoryboardNav({
  totalFrames,
  chapters,
  chapterGroups,
  expandedGroups,
  currentChapter,
  frames,
  chapterStatusMap,
  currentChapterText,
  navStoryExpanded,
  currentFrameId,
  frameVideosMap,
  onToggleGroup,
  onSelectChapter,
  onSelectFrame,
  onToggleStoryText,
}) {
  return (
    <div className="sb-nav">
      <div className="sb-nav-header">
        {totalFrames || 0} 格 · {chapters.length} 章
      </div>
      {chapterGroups.map((group, gi) => {
        const groupLabel = `${gi * 10 + 1}–${Math.min((gi + 1) * 10, chapters.length)}`;
        const isExpanded = !!expandedGroups[gi];
        return (
          <div key={gi} className="sb-nav-group">
            <button
              className="sb-nav-group-btn"
              onClick={() => onToggleGroup(gi)}
            >
              <span>{groupLabel}</span>
              <span className="sb-nav-group-arrow">{isExpanded ? '▲' : '▼'}</span>
            </button>
            {isExpanded && group.map(ch => {
              const chFrames = frames.filter(f => f.chapter === ch);
              const isActive = ch === currentChapter;
              const chStatus = chapterStatusMap[ch];
              const isGenerating = chStatus === 'generating';
              const isFailed = chStatus === 'failed';
              return (
                <div key={ch} className="sb-nav-chapter-group">
                  <button
                    className={`sb-nav-chapter ${isActive ? 'active' : ''}`}
                    onClick={() => onSelectChapter(ch, chFrames[0]?.id)}
                    title={ch}
                  >
                    <span className="sb-nav-chapter-name">{ch}</span>
                    {isGenerating && (
                      <span style={{width:'8px', height:'8px', borderRadius:'50%', border:'2px solid #f0a500', borderTopColor:'transparent', display:'inline-block', animation:'spin 0.8s linear infinite', flexShrink:0}} />
                    )}
                    {isFailed && (
                      <span style={{width:'8px', height:'8px', borderRadius:'50%', background:'#e53e3e', display:'inline-block', flexShrink:0}} title="生成失败" />
                    )}
                    <span className="sb-nav-chapter-count">{chFrames.length}</span>
                  </button>
                  {isActive && (
                    <div className="sb-nav-frames">
                      {chFrames.map(frame => {
                        const isFrameActive = frame.id === currentFrameId;
                        const hasVideo = !!(frameVideosMap[frame.id]?.length);
                        return (
                          <button
                            key={frame.id}
                            className={`sb-nav-frame-btn ${isFrameActive ? 'active' : ''}`}
                            onClick={() => onSelectFrame(frame.id)}
                            title={frame.scene_description || ''}
                          >
                            <span>#{frame.sequence}</span>
                            {hasVideo && <span className="sb-nav-frame-dot" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}

      {currentChapterText && (
        <div className="sb-nav-story-text">
          <div className="sb-nav-story-label">
            剧本正文
            <button
              className="btn btn-ghost btn-xs"
              style={{marginLeft:'auto', fontSize:'10px', padding:'1px 5px'}}
              onClick={onToggleStoryText}
            >{navStoryExpanded ? '收起' : '展开'}</button>
          </div>
          {navStoryExpanded && (
            <div className="sb-nav-story-content">{currentChapterText}</div>
          )}
        </div>
      )}
    </div>
  );
}
