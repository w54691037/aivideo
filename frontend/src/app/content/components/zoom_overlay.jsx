function ZoomOverlay({ src, filename, onClose }) {
  return (
    <div className="img-zoom-overlay" onClick={onClose}>
      <img src={src} alt={filename} onClick={e => e.stopPropagation()} />
      <div className="img-zoom-info">{filename}</div>
    </div>
  );
}

