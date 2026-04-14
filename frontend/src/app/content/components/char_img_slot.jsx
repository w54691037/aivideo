function CharImgSlot({ charId, charName, view, viewLabel, imgUrl, onUpload, isMain=false, isLocked=false, onLock, outputAspect='16:9' }) {
  const [zoomed, setZoomed] = useState(false);
  const filename = `${charId}_${charName}_${viewLabel}.png`;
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
      <div className={`img-slot ${fullUrl ? 'has-img' : ''}`} style={isMain ? {border:'1.5px solid #d4a017',borderRadius:'6px'} : {}}>
        {fullUrl ? (
          <>
            {isLocked && <div className="img-lock-badge">已锁定引用</div>}
            <img
              src={fullUrl}
              alt={viewLabel}
              style={{cursor:'zoom-in', aspectRatio: ratio}}
              onClick={() => setZoomed(true)}
            />
            <div className="img-slot-label">{viewLabel}{isMain && ' ★'}</div>
            <div className="img-actions">
              <button className="img-action-btn" onClick={onUpload} title="重新上传">↑换</button>
              <button className="img-action-btn" onClick={download} title="下载">↓存</button>
              <button className="img-action-btn" onClick={onLock} title="锁定为分镜引用图">{isLocked ? '🔒已锁' : '🔒锁定'}</button>
              <button className="img-action-btn" onClick={copyName} title="复制文件名">📋名</button>
            </div>
          </>
        ) : (
          <div className="img-slot-empty" onClick={onUpload}>
            <span>＋</span>
            <small>{viewLabel}</small>
            <small>点击上传</small>
          </div>
        )}
      </div>
    </>
  );
}

