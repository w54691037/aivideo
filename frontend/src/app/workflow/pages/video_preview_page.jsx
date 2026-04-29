function VideoPreviewPage({ project, toast }) {
  const [videos, setVideos] = useState([]);
  const [loading, setLoading] = useState(false);
  const [deleting, setDeleting] = useState({});

  useEffect(() => {
    if (!project?.id) return;
    load();
  }, [project?.id]);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch(`${API}/api/videos/${project.id}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '读取视频失败');
      setVideos(data.videos || []);
    } catch (e) {
      toast(`读取视频失败：${e.message || e}`, 'error');
    }
    setLoading(false);
  }

  async function removeVideo(videoId) {
    if (!project?.id || !videoId) return;
    const ok = window.confirm('确认删除这个视频结果吗？删除后不可恢复。');
    if (!ok) return;
    setDeleting(prev => ({ ...prev, [videoId]: true }));
    try {
      const res = await fetch(`${API}/api/videos/${project.id}/${videoId}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '删除失败');
      setVideos(prev => prev.filter(v => v.id !== videoId));
      toast('视频已删除', 'success');
    } catch (e) {
      toast(`删除失败：${e.message || e}`, 'error');
    }
    setDeleting(prev => {
      const next = { ...prev };
      delete next[videoId];
      return next;
    });
  }

  const sequenceMap = useMemo(() => {
    const map = {};
    const frames = project?.storyboard?.frames || [];
    frames.forEach((f, idx) => {
      const key = String(f?.id || '').trim();
      if (!key) return;
      map[key] = {
        chapter: String(f?.chapter || ''),
        sequence: Number(f?.sequence || (idx + 1)),
      };
    });
    return map;
  }, [project?.storyboard?.frames]);

  const orderedVideos = useMemo(() => {
    return (videos || []).filter(v => v.status !== 'failed' && v.status !== 'timeout').sort((a, b) => {
      const aMeta = sequenceMap[String(a?.frame_id || '').trim()] || {};
      const bMeta = sequenceMap[String(b?.frame_id || '').trim()] || {};
      const aSeq = Number(aMeta.sequence || Number.MAX_SAFE_INTEGER);
      const bSeq = Number(bMeta.sequence || Number.MAX_SAFE_INTEGER);
      if (aSeq !== bSeq) return aSeq - bSeq;
      const aTime = String(a?.created_at || '');
      const bTime = String(b?.created_at || '');
      return aTime.localeCompare(bTime);
    });
  }, [videos, sequenceMap]);

  return (
    <div>
      <div className="section-header">
        <h2>👁️ 视频预览</h2>
        <div className="section-divider" />
        <span className={`status-badge ${orderedVideos.length ? 'status-done' : 'status-pending'}`}>
          {orderedVideos.length ? `✓ ${orderedVideos.length} 条视频` : '○ 暂无视频'}
        </span>
      </div>

      <div className="card">
        <div className="card-header"><span className="step-num">1</span>全部视频结果</div>
        <div className="card-body">
          <div style={{display:'flex', gap:'8px', marginBottom:'10px'}}>
            <button className="btn btn-ghost btn-sm" onClick={load} disabled={loading}>{loading ? '⏳ 刷新中...' : '↻ 刷新'}</button>
          </div>
          {!videos.length && !loading && (
            <div style={{padding:'14px', border:'1px dashed var(--border)', borderRadius:'8px', color:'var(--muted)'}}>
              还没有视频结果。请到「分镜脚本」页面在对应分镜卡片点击“生成视频”。
            </div>
          )}
          <div style={{display:'grid', gridTemplateColumns:'repeat(auto-fill,minmax(260px,1fr))', gap:'10px'}}>
            {orderedVideos.map(v => {
              const url = resolveVideoUrl(v);
              const frameMeta = sequenceMap[String(v?.frame_id || '').trim()] || {};
              return (
                <div key={v.id} style={{border:'1px solid var(--border)', borderRadius:'10px', padding:'8px', background:'var(--paper2)'}}>
                  <div style={{fontSize:'12px', marginBottom:'6px'}}>
                    frame_id：<b>{v.frame_id || '-'}</b>
                    {frameMeta.chapter && (
                      <span style={{marginLeft:'6px', color:'var(--muted)'}}>
                        · {frameMeta.chapter} · #{frameMeta.sequence || '-'}
                      </span>
                    )}
                  </div>
                  {url ? (
                    <video src={url} controls preload="metadata" style={{width:'100%', borderRadius:'6px', background:'#000'}} />
                  ) : (
                    <div style={{height:'140px', display:'grid', placeItems:'center', border:'1px dashed var(--border)', borderRadius:'6px', color:'var(--muted)'}}>
                      视频地址不可用
                    </div>
                  )}
                  <div style={{display:'flex', gap:'6px', marginTop:'8px'}}>
                    {url && (
                      <a className="btn btn-ghost btn-sm" href={url} target="_blank" rel="noreferrer" download={v.filename || 'video.mp4'}>
                        ⬇️ 下载
                      </a>
                    )}
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={() => removeVideo(v.id)}
                      disabled={!!deleting[v.id]}
                    >
                      {deleting[v.id] ? '删除中...' : '🗑️ 删除'}
                    </button>
                    <span style={{fontSize:'11px', color:'var(--muted)', alignSelf:'center'}}>{v.status || ''}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
