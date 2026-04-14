function SceneImgSlot({ sceneId, sceneName, imgUrl, onUpload, isLocked=false, onLock, outputAspect='16:9' }) {
  const [zoomed, setZoomed] = useState(false);
  const filename = `${sceneId}_${sceneName}_场景.png`;
  const fullUrl = imgUrl ? `${API}${imgUrl}` : null;
  const ratio = getAspectRatioStyle(outputAspect);

  function download() {
    if (!fullUrl) return;
    const a = document.createElement('a');
    a.href = fullUrl;
    a.download = filename;
    a.click();
  }
  function copyName() {
    navigator.clipboard.writeText(filename);
  }

  return (
    <>
      {zoomed && fullUrl && (
        <ZoomOverlay src={fullUrl} filename={filename} onClose={() => setZoomed(false)} />
      )}
      <div className={`scene-img-slot ${fullUrl ? 'has-img' : ''}`}>
        {fullUrl ? (
          <>
            {isLocked && <div className="img-lock-badge">已锁定引用</div>}
            <img
              src={fullUrl}
              alt={sceneName}
              style={{cursor:'zoom-in', width:'100%', aspectRatio: ratio}}
              onClick={() => setZoomed(true)}
            />
            <div className="img-actions" style={{width:'100%'}}>
              <button className="img-action-btn" onClick={onUpload}>↑ 换图</button>
              <button className="img-action-btn" onClick={download}>↓ 下载</button>
              <button className="img-action-btn" onClick={onLock}>{isLocked ? '🔒已锁' : '🔒锁定'}</button>
              <button className="img-action-btn" onClick={copyName}>📋 复制名</button>
            </div>
          </>
        ) : (
          <div className="img-slot-empty" onClick={onUpload} style={{padding:'16px'}}>
            <span>＋</span>
            <small>点击上传场景图片</small>
          </div>
        )}
      </div>
    </>
  );
}

