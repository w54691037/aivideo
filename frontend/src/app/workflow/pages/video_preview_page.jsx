function VideoPreviewPage({ project, toast }) {
  const [videos, setVideos] = useState([]);
  const [loading, setLoading] = useState(false);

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

  return (
    <div>
      <div className="section-header">
        <h2>👁️ 视频预览</h2>
        <div className="section-divider" />
        <span className={`status-badge ${videos.length ? 'status-done' : 'status-pending'}`}>
          {videos.length ? `✓ ${videos.length} 条视频` : '○ 暂无视频'}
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
            {videos.map(v => {
              const url = resolveVideoUrl(v);
              return (
                <div key={v.id} style={{border:'1px solid var(--border)', borderRadius:'10px', padding:'8px', background:'var(--paper2)'}}>
                  <div style={{fontSize:'12px', marginBottom:'6px'}}>frame_id：<b>{v.frame_id || '-'}</b></div>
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
