function StoryPage({ project, apiKey, toast, onUpdated, onCreated }) {
  const [form, setForm] = useState({ genre: '玄幻', theme: '', outline: '', chapters: 3 });
  const [genLoading, setGenLoading] = useState(false);
  const [continueLoading, setContinueLoading] = useState(false);
  const [continueCount, setContinueCount] = useState(2);
  const [story, setStory] = useState(project?.story || null);
  const [streamingChapter, setStreamingChapter] = useState(null);
  const [streamBuffer, setStreamBuffer] = useState('');
  const [selectedChapter, setSelectedChapter] = useState(0);
  const [regenLoading, setRegenLoading] = useState({});
  const [regenInstModal, setRegenInstModal] = useState(null); // chapter_index or null
  const [regenInst, setRegenInst] = useState('');
  const [storyType, setStoryType] = useState(project?.story?.story_type || null);
  const [detectLoading, setDetectLoading] = useState(false);
  const [adaptLoading, setAdaptLoading] = useState({});  // {chapter_index: bool}
  const [adaptAllLoading, setAdaptAllLoading] = useState(false);
  const [adaptProgress, setAdaptProgress] = useState('');
  const [showUpload, setShowUpload] = useState(false);
  const adaptAllUnsubRef = useRef(null);

  const { startStoryStream, cancelStoryStream } = useStoryStream({
    onChapterStart: (index) => {
      setStreamingChapter(index);
      setStreamBuffer('');
    },
    onChunk: (text) => {
      setStreamBuffer(prev => prev + text);
    },
    onChapterDone: (chapter) => {
      setStory(prev => {
        const next = prev ? { ...prev } : { title: '生成中', chapters: [] };
        const chapters = [...(next.chapters || [])];
        const idx = chapters.findIndex(c => c.index === chapter.index);
        if (idx >= 0) chapters[idx] = chapter;
        else chapters.push(chapter);
        next.chapters = chapters.sort((a, b) => (a.index || 0) - (b.index || 0));
        return next;
      });
      setStreamBuffer('');
      setStreamingChapter(null);
    },
    onDone: (storyData) => {
      setStory(storyData);
      setStoryType(storyData?.story_type || null);
      setSelectedChapter(0);
      setGenLoading(false);
      setStreamingChapter(null);
      setStreamBuffer('');
      toast('剧本生成完成！', 'success');
      onUpdated && onUpdated();
    },
    onError: (msg) => {
      setGenLoading(false);
      setStreamingChapter(null);
      toast('生成失败：' + msg, 'error');
    },
  });

  const { subscribeTask } = useTaskProgress();

  useEffect(() => {
    setStory(project?.story || null);
    setStoryType(project?.story?.story_type || null);
    setSelectedChapter(0);
    setStreamingChapter(null);
    setStreamBuffer('');
    setRegenLoading({});
    setAdaptLoading({});
    setAdaptProgress('');
    setContinueCount(2);
    if (project?.story?.genre) {
      setForm(prev => ({ ...prev, genre: project.story.genre }));
    } else {
      setForm(prev => ({ ...prev, genre: '玄幻' }));
    }
  }, [project?.id, project?.story]);

  useEffect(() => {
    return () => {
      cancelStoryStream();
      if (adaptAllUnsubRef.current) adaptAllUnsubRef.current();
      adaptAllUnsubRef.current = null;
    };
  }, []);

  const GENRES = ['玄幻', '都市', '科幻', '古风', '悬疑', '热血', '恋爱', '末世'];

  async function generate() {
    if (!apiKey) return toast('请先填写 API Key', 'error');
    if (!project?.id) return toast('请先创建/选择项目', 'error');
    if (!form.theme || !form.outline) return toast('请填写主题和大纲', 'error');
    setGenLoading(true);
    setStory(prev => prev ? { ...prev, chapters: [] } : { title: '生成中', chapters: [] });
    setStoryType(null);
    setSelectedChapter(0);
    setStreamingChapter(null);
    setStreamBuffer('');
    startStoryStream({ ...form, project_id: project.id, api_key: apiKey });
  }

  async function continueStory() {
    if (!apiKey) return toast('请先填写 API Key', 'error');
    if (!project?.id) return toast('请先创建/选择项目', 'error');
    if (!story || !Array.isArray(story.chapters) || story.chapters.length === 0) {
      return toast('请先生成初始章节，再继续创作', 'error');
    }
    const count = Math.max(1, Math.min(10, Number(continueCount) || 1));
    setContinueLoading(true);
    try {
      const res = await fetch(`${API}/api/story/continue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: project.id,
          count,
          api_key: apiKey,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '续写失败');
      setStory(prev => ({
        ...(prev || {}),
        ...data,
        genre: (prev?.genre || story?.genre || form.genre || '').trim(),
      }));
      setSelectedChapter(Math.max(0, (data.all_chapters || []).length - count));
      toast(`已续写 ${count} 章`, 'success');
      onUpdated && onUpdated();
    } catch (e) {
      toast(`续写失败：${e.message || e}`, 'error');
    }
    setContinueLoading(false);
  }

  // 单章重新生成
  async function regenChapter(chapterIndex, instruction = '') {
    setRegenLoading(r => ({...r, [chapterIndex]: true}));
    try {
      const res = await fetch(`${API}/api/story/regen-chapter`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: project.id,
          chapter_index: chapterIndex,
          instruction,
          api_key: apiKey
        })
      });
      if (!res.ok) throw new Error(await res.text());
      const newCh = await res.json();
      setStory(prev => {
        const next = JSON.parse(JSON.stringify(prev));
        const idx = next.chapters.findIndex(c => c.index === chapterIndex);
        if (idx >= 0) next.chapters[idx] = newCh;
        return next;
      });
      toast('章节已重新生成', 'success');
      onUpdated && onUpdated();
    } catch(e) { toast('重新生成失败：' + e.message, 'error'); }
    setRegenLoading(r => ({...r, [chapterIndex]: false}));
    setRegenInstModal(null);
    setRegenInst('');
  }

  // 检测文体类型
  async function detectType() {
    if (!apiKey) return toast('请先填写 API Key', 'error');
    setDetectLoading(true);
    try {
      const res = await fetch(`${API}/api/story/detect-type`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project_id: project.id, api_key: apiKey })
      });
      const data = await res.json();
      setStoryType(data.story_type);
      toast(`检测结果：${data.story_type}`, 'success');
      onUpdated && onUpdated();
    } catch(e) { toast('检测失败', 'error'); }
    setDetectLoading(false);
  }

  // 提炼单章
  async function adaptChapter(chapterIndex) {
    if (!apiKey) return toast('请先填写 API Key', 'error');
    setAdaptLoading(a => ({...a, [chapterIndex]: true}));
    toast('已开始提炼，可切换章节继续操作', 'info');
    try {
      const res = await fetch(`${API}/api/story/adapt-chapter`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project_id: project.id, chapter_index: chapterIndex, api_key: apiKey })
      });
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      setStory(prev => {
        const next = JSON.parse(JSON.stringify(prev));
        const ch = next.chapters.find(c => c.index === chapterIndex);
        if (ch) { ch.adapted_script = data.adapted_script; ch.is_adapted = true; }
        return next;
      });
      toast('剧本化完成', 'success');
      onUpdated && onUpdated();
    } catch(e) { toast('提炼失败：' + e.message, 'error'); }
    setAdaptLoading(a => ({...a, [chapterIndex]: false}));
  }

  // 全部提炼
  async function adaptAll() {
    if (!apiKey) return toast('请先填写 API Key', 'error');
    setAdaptAllLoading(true);
    setAdaptProgress('');
    try {
      const res = await fetch(`${API}/api/story/adapt-all-chapters`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project_id: project.id, api_key: apiKey })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '批量提炼提交失败');
      const taskId = data.task_id;
      if (!taskId) throw new Error('后端未返回 task_id');

      toast(`已开始批量提炼（共 ${data.total || '?'} 章），进度实时更新`, 'info');

      if (adaptAllUnsubRef.current) adaptAllUnsubRef.current();
      adaptAllUnsubRef.current = subscribeTask(taskId, {
        onProgress: (p) => {
          const now = `${p.progress || 0}/${p.total || data.total || 0}`;
          const msg = p.message || '处理中...';
          setAdaptProgress(`${now} - ${msg}`);
          if (String(msg).includes('章完成')) onUpdated && onUpdated();
        },
        onDone: () => {
          setAdaptAllLoading(false);
          setAdaptProgress('');
          toast('全部章节剧本化完成', 'success');
          onUpdated && onUpdated();
          adaptAllUnsubRef.current = null;
        },
        onFailed: (p) => {
          setAdaptAllLoading(false);
          setAdaptProgress('');
          toast('批量提炼失败：' + (p?.error || '未知错误'), 'error');
          adaptAllUnsubRef.current = null;
        }
      });
    } catch(e) {
      setAdaptAllLoading(false);
      setAdaptProgress('');
      toast('批量提炼失败：' + e.message, 'error');
    }
  }

  const chapters = story?.chapters || [];
  const currentCh = chapters[selectedChapter] || null;
  const adaptedCount = chapters.filter(c => c.is_adapted).length;
  const scriptText = currentCh?.adapted_script ? extractScriptOnly(currentCh.adapted_script) : '';
  const lockedGenre = String(story?.genre || '').trim();
  const isGenreLocked = !!lockedGenre;

  return (
    <div>
      <div className="section-header">
        <h2>📖 剧本创作</h2>
        <div className="section-divider" />
        {story && <span className="status-badge status-done">✓ {chapters.length}章</span>}
        {adaptedCount > 0 && (
          <span className="status-badge status-done" style={{background:'#d4edda',color:'#155724'}}>
            📋 {adaptedCount}章已剧本化
          </span>
        )}
      </div>

      {showUpload && (
        <UploadScriptModal
          onClose={() => setShowUpload(false)}
          onCreate={(meta) => {
            setShowUpload(false);
            if (meta) {
              onCreated && onCreated(meta);
            } else {
              onUpdated && onUpdated();
            }
          }}
          apiKey={apiKey}
          projectId={project?.id || ''}
          toast={toast}
        />
      )}

      {/* 双入口：上传 or 创作 */}
      {!story && (
        <div style={{display:'grid', gridTemplateColumns:'1fr 1fr', gap:'12px', marginBottom:'16px'}}>
          <div
            className="card"
            style={{cursor:'pointer', border:'2px solid var(--color-border)', transition:'border-color .15s'}}
            onClick={() => setShowUpload(true)}
            onMouseEnter={e => e.currentTarget.style.borderColor='var(--gold)'}
            onMouseLeave={e => e.currentTarget.style.borderColor='var(--color-border)'}
          >
            <div className="card-body" style={{textAlign:'center', padding:'24px 16px'}}>
              <div style={{fontSize:'32px', marginBottom:'8px'}}>📄</div>
              <div style={{fontWeight:700, fontSize:'15px', marginBottom:'6px'}}>上传已有剧本</div>
              <div style={{fontSize:'12px', color:'var(--muted)', lineHeight:'1.6'}}>
                支持 txt · docx · pdf<br/>AI 自动拆分集数
              </div>
            </div>
          </div>
          <div
            className="card"
            style={{cursor:'pointer', border:'2px solid var(--color-border)', transition:'border-color .15s'}}
            onClick={() => document.getElementById('story-gen-form')?.scrollIntoView({behavior:'smooth'})}
            onMouseEnter={e => e.currentTarget.style.borderColor='var(--gold)'}
            onMouseLeave={e => e.currentTarget.style.borderColor='var(--color-border)'}
          >
            <div className="card-body" style={{textAlign:'center', padding:'24px 16px'}}>
              <div style={{fontSize:'32px', marginBottom:'8px'}}>✨</div>
              <div style={{fontWeight:700, fontSize:'15px', marginBottom:'6px'}}>AI 生成剧本</div>
              <div style={{fontSize:'12px', color:'var(--muted)', lineHeight:'1.6'}}>
                填写主题和大纲<br/>AI 自动创作多集剧情
              </div>
            </div>
          </div>
        </div>
      )}
      {story && (
        <div style={{marginBottom:'12px'}}>
          <button className="btn btn-ghost btn-sm" onClick={() => setShowUpload(true)}>
            📄 重新上传剧本
          </button>
        </div>
      )}

      {/* 创作参数 */}
      <div className="card" id="story-gen-form">
        <div className="card-header"><span className="step-num">1</span>创作参数</div>
        <div className="card-body">
          <div className="form-row">
            <div className="form-group" style={{flexBasis:'120px',flexGrow:0}}>
              <label>题材方向</label>
              <select
                value={isGenreLocked ? lockedGenre : form.genre}
                onChange={e => setForm({...form, genre: e.target.value})}
                disabled={isGenreLocked}
              >
                {GENRES.map(g => <option key={g}>{g}</option>)}
              </select>
              {isGenreLocked && (
                <div style={{fontSize:'11px', color:'var(--muted)', marginTop:'4px'}}>
                  已锁定为「{lockedGenre}」，续写阶段不可更改
                </div>
              )}
            </div>
            <div className="form-group" style={{flexBasis:'80px',flexGrow:0}}>
              <label>章节数</label>
              <input type="number" min="1" max="10" value={form.chapters}
                onChange={e => setForm({...form, chapters: parseInt(e.target.value)})} />
            </div>
            <div className="form-group">
              <label>主题方向</label>
              <input value={form.theme} placeholder="如：少年逆天改命，从废材到强者"
                onChange={e => setForm({...form, theme: e.target.value})} />
            </div>
          </div>
          <div className="form-group">
            <label>大纲关键词</label>
            <textarea value={form.outline} rows={3}
              placeholder="如：主角被家族驱逐、偶获上古传承、踏上修炼之路..."
              onChange={e => setForm({...form, outline: e.target.value})} />
          </div>
          {genLoading && <div className="loading-bar" />}
          <div style={{display:'flex',gap:'8px'}}>
            <button className="btn btn-primary" onClick={generate} disabled={genLoading}>
              {genLoading ? '⏳ 生成中...' : '✨ 生成剧本'}
            </button>
            {story && <button className="btn btn-ghost" onClick={generate} disabled={genLoading}>🔄 重新生成</button>}
            {story && (
              <>
                <input
                  type="number"
                  min="1"
                  max="10"
                  value={continueCount}
                  onChange={e => setContinueCount(e.target.value)}
                  style={{width:'90px'}}
                />
                <button className="btn btn-ghost" onClick={continueStory} disabled={continueLoading || genLoading}>
                  {continueLoading ? '⏳ 续写中...' : '➕ 继续创作'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* 剧本提炼区 */}
      {story && (
        <div className="card">
          <div className="card-header">
            <span className="step-num">2</span>
            提炼为影视剧本
            {storyType && (
              <span style={{
                marginLeft:'8px', fontSize:'11px', padding:'2px 8px',
                borderRadius:'10px', fontWeight:600,
                background: storyType==='剧本' ? '#d4edda' : '#fff3cd',
                color: storyType==='剧本' ? '#155724' : '#856404'
              }}>{storyType}</span>
            )}
          </div>
          <div className="card-body">
            {!storyType ? (
              <div className="adapt-banner">
                <span style={{fontSize:'20px'}}>🔍</span>
                <div style={{flex:1}}>
                  <div style={{fontWeight:600,marginBottom:'2px'}}>先检测文本类型</div>
                  <div>AI 判断当前内容是小说还是已有剧本格式</div>
                </div>
                <button className="btn btn-primary btn-sm" onClick={detectType} disabled={detectLoading}>
                  {detectLoading ? '⏳ 检测中...' : '🔍 检测类型'}
                </button>
              </div>
            ) : storyType === '剧本' ? (
              <div style={{
                background:'#d4edda',borderRadius:'6px',padding:'10px 14px',
                fontSize:'13px',color:'#155724'
              }}>
                ✓ 当前内容已是剧本格式，可直接进入素材工作台
              </div>
            ) : (
              <>
                <div className="adapt-banner">
                  <span style={{fontSize:'20px'}}>📋</span>
                  <div style={{flex:1}}>
                    <div style={{fontWeight:600,marginBottom:'2px'}}>检测为小说格式</div>
                    <div>可逐章或批量提炼为影视剧本，提炼后将在同屏左右对照展示「原文 + 剧本」</div>
                  </div>
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={adaptAll}
                    disabled={adaptAllLoading}
                  >
                    {adaptAllLoading ? '⏳ 提炼中...' : '⚡ 全部提炼'}
                  </button>
                </div>
                <div style={{fontSize:'12px',color:'var(--muted)'}}>
                  已提炼 {adaptedCount} / {chapters.length} 章
                </div>
                {adaptProgress && (
                  <div style={{fontSize:'12px', color:'#7a5a00', marginTop:'4px'}}>
                    进度：{adaptProgress}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* 章节左右布局 */}
      {story && (
        <div className="card" style={{overflow:'hidden'}}>
          <div className="card-header">
            <span className="step-num">{storyType ? '3' : '2'}</span>
            《{story.title}》
          </div>
          <div className="story-lr">
            {/* 左侧目录 */}
            <div className="story-toc">
              <div className="story-toc-header">章节目录</div>
              {chapters.map((ch, i) => (
                <button
                  key={ch.index}
                  className={`toc-item ${selectedChapter===i?'active':''}`}
                  onClick={() => setSelectedChapter(i)}
                >
                  <span className="toc-num">Ch.{ch.index}</span>
                  <span style={{flex:1,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>
                    {ch.title}
                  </span>
                  <span
                    className={`toc-dot ${adaptLoading[ch.index] ? 'loading' : (ch.is_adapted ? 'adapted' : 'not-adapted')}`}
                    title={adaptLoading[ch.index] ? '提炼中' : (ch.is_adapted ? '已提炼为剧本' : '未提炼')}
                  />
                </button>
              ))}
              {streamingChapter !== null && (
                <div style={{
                  margin:'8px',
                  padding:'8px',
                  border:'2px solid var(--gold)',
                  borderRadius:'8px',
                  background:'#fff9ef'
                }}>
                  <div style={{display:'flex', alignItems:'center', gap:'8px', marginBottom:'6px'}}>
                    <span className="toc-num">Ch.{streamingChapter}</span>
                    <span style={{fontSize:'12px', color:'#7a5a00'}}>正在生成...</span>
                    <span className="toc-dot loading" />
                  </div>
                  <div style={{
                    fontSize:'12px',
                    color:'var(--muted)',
                    whiteSpace:'pre-wrap',
                    lineHeight:'1.7',
                    maxHeight:'160px',
                    overflow:'auto'
                  }}>
                    {streamBuffer}
                    <span>▋</span>
                  </div>
                </div>
              )}
            </div>

            {/* 右侧内容 */}
            {currentCh ? (
              <div className="story-chapter-view">
                <div className="chapter-view-header">
                  <h3>第{currentCh.index}章 {currentCh.title}</h3>
                  {storyType === '小说' && !currentCh.is_adapted && (
                    <button
                      className="btn btn-sm"
                      onClick={() => adaptChapter(currentCh.index)}
                      disabled={adaptLoading[currentCh.index]}
                      style={{background:'#27ae60',color:'white',border:'none'}}
                    >
                      {adaptLoading[currentCh.index] ? '⏳' : '📋'} 提炼剧本
                    </button>
                  )}
                  {(adaptLoading[currentCh.index] || adaptAllLoading) && (
                    <div className="chapter-hint">
                      提炼任务进行中，你可以切换章节或切换页面继续操作，结果会自动保存。
                    </div>
                  )}
                </div>

                <div className="chapter-view-body">
                  {currentCh.is_adapted && scriptText ? (
                    <div className="chapter-compare-grid">
                      <div className="content-panel">
                        <div className="content-section-label">原文（小说）</div>
                        <div className="content-original is-muted">
                          {currentCh.original_content || currentCh.content}
                        </div>
                      </div>
                      <div className="content-panel">
                        <div className="content-section-label">影视剧本</div>
                        <div className="content-script">{scriptText}</div>
                      </div>
                    </div>
                  ) : (
                    <div className="content-section">
                      <div className="content-section-label">内容</div>
                      <div className="content-original">
                        {currentCh.original_content || currentCh.content}
                      </div>
                    </div>
                  )}
                </div>

                {/* 底部按钮栏 */}
                <div className="adapt-btn-bar">
                  <button
                    className="btn btn-ghost btn-sm"
                    disabled={regenLoading[currentCh.index]}
                    onClick={() => regenChapter(currentCh.index)}
                  >
                    {regenLoading[currentCh.index] ? '⏳' : '🔄'} 重新生成
                  </button>
                  <button
                    className="btn btn-ghost btn-sm"
                    disabled={regenLoading[currentCh.index]}
                    onClick={() => { setRegenInstModal(currentCh.index); setRegenInst(''); }}
                  >
                    ✏️ 带指令重新生成
                  </button>
                  {currentCh.is_adapted && (
                    <button
                      className="btn btn-sm"
                      disabled={adaptLoading[currentCh.index]}
                      onClick={() => adaptChapter(currentCh.index)}
                      style={{background:'#27ae60',color:'white',border:'none'}}
                    >
                      {adaptLoading[currentCh.index] ? '⏳' : '🔄'} 重新提炼剧本
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div style={{display:'flex',alignItems:'center',justifyContent:'center',
                color:'var(--muted)',fontSize:'13px',flex:1}}>
                ← 点击左侧章节查看内容
              </div>
            )}
          </div>
        </div>
      )}

      {/* 带指令重生成弹窗 */}
      {regenInstModal !== null && (
        <div className="modal-overlay" onClick={() => setRegenInstModal(null)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-head">✏️ 带指令重新生成</div>
            <div className="modal-body">
              <div className="form-group">
                <label>修改方向</label>
                <textarea
                  value={regenInst}
                  onChange={e => setRegenInst(e.target.value)}
                  rows={3}
                  placeholder="如：结尾改得更有悬念、增加主角与师兄的对话冲突..."
                  autoFocus
                />
              </div>
            </div>
            <div className="modal-foot">
              <button className="btn btn-ghost" onClick={() => setRegenInstModal(null)}>取消</button>
              <button
                className="btn btn-primary"
                onClick={() => regenChapter(regenInstModal, regenInst)}
                disabled={!regenInst.trim()}
              >开始生成</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

