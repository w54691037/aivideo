/**
 * 目标创作页子组件：结果卡片、上传来源选择、资产网格。
 * 由 AssetTargetStudioPage 内嵌使用。
 */

const normalizeAssetUrl = (url) => targetStudioNormalizeAssetUrl(url, API);
const rowResultKey = targetStudioRowResultKey;

function TargetResultCards({ rows, mode, selectedKey, onSelect, onLightbox }) {
  if (!rows.length) {
    return <div className="slot-empty" style={{gridColumn:'1 / -1'}}>暂无结果</div>;
  }
  return rows.slice(0, 24).map((row) => {
    const result = row.result || {};
    const key = rowResultKey(row);
    const assetUrl = normalizeAssetUrl(result.url || '');
    const status = String(result.status || 'draft');
    const isSelected = key === selectedKey;
    return (
      <div
        className={`studio-result-card studio-result-card-selectable ${isSelected ? 'is-selected' : ''}`}
        key={key}
        onClick={() => onSelect(key)}
      >
        {assetUrl ? (
          <img src={assetUrl} alt={result.asset_id || result.id} className="studio-result-image"
            onClick={(e) => { e.stopPropagation(); onLightbox(assetUrl); }}
            style={{cursor:'zoom-in'}}
          />
        ) : (
          <div className="slot-empty">失败/无图</div>
        )}
        <div className="studio-result-meta">
          <div className="studio-result-id">{result.asset_id || result.id}</div>
          <div style={{fontSize:'11px', color:'var(--muted)'}}>
            状态：{status} · {mode === 'text' ? '文生图' : '图生图'}
          </div>
        </div>
      </div>
    );
  });
}

function TargetUploadSourcePicker({ slot, onClose, onChooseSource }) {
  if (!slot) return null;
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{maxWidth:'420px'}} onClick={e => e.stopPropagation()}>
        <div className="modal-head">选择图片来源（槽位{slot}）</div>
        <div className="modal-body">
          <div style={{fontSize:'13px', color:'var(--muted)', marginBottom:'10px'}}>
            你可以从本地上传，或者从资产库中选择已有图片。
          </div>
          <div style={{display:'grid', gap:'8px'}}>
            <button className="btn btn-ghost" onClick={() => onChooseSource('local')}>本地图片</button>
            <button className="btn btn-ghost" onClick={() => onChooseSource('library')}>资产库图片</button>
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn btn-primary" onClick={onClose}>取消</button>
        </div>
      </div>
    </div>
  );
}

function TargetApprovedAssetsGrid({ assets, lightboxUrl, onLightbox, onLock, onDelete, lockingId, deletingId, onImportExternal, importingExternal }) {
  return (
    <div className="card" style={{marginTop:'12px'}}>
      <div className="card-header" style={{display:'flex', justifyContent:'space-between', alignItems:'center'}}>
        <span>当前目标资产库（仅本目标分镜/形象）</span>
        {onImportExternal && (
          <button className="btn btn-ghost btn-sm" onClick={onImportExternal} disabled={importingExternal}>
            {importingExternal ? '⏳ 导入中...' : '+ 导入外部图片'}
          </button>
        )}
      </div>
      <div className="card-body">
        <div style={{fontSize:'11px', color:'var(--muted)', marginBottom:'8px'}}>
          这里是已经放入资产库的图片，可继续锁定分镜引用或删除。
        </div>
        <div className="studio-assets-grid">
          {assets.map((asset) => {
            const assetUrl = normalizeAssetUrl(asset.url || '');
            const aid = String(asset.asset_id || '');
            const usedInFrames = Array.isArray(asset?.used_in_frames) ? asset.used_in_frames : [];
            return (
              <div className="studio-asset-card" key={aid || asset.url}>
                {assetUrl ? (
                  <img src={assetUrl} alt={aid} className="studio-asset-image"
                    onClick={() => onLightbox(assetUrl)} style={{cursor:'zoom-in'}}
                  />
                ) : (
                  <div className="slot-empty">无图</div>
                )}
                <div className="studio-asset-meta">
                  <div className="studio-asset-id">{aid}</div>
                  <div style={{fontSize:'11px', color:'var(--muted)'}}>{formatApprovedAssetLabel(asset)}</div>
                  <div style={{fontSize:'11px', color:'var(--muted)'}}>
                    绑定分镜：{usedInFrames.length ? usedInFrames.join('、') : '未绑定'}
                  </div>
                </div>
                <div className="studio-asset-actions">
                  <button className="btn btn-ghost btn-sm" disabled={lockingId === aid} onClick={() => onLock(aid)}>
                    {lockingId === aid ? '锁定中...' : '锁定分镜引用'}
                  </button>
                  <button className="btn btn-ghost btn-sm" disabled={deletingId === aid} onClick={() => onDelete(aid)}>
                    {deletingId === aid ? '删除中...' : '删除资产'}
                  </button>
                </div>
              </div>
            );
          })}
          {!assets.length && (
            <div className="slot-empty" style={{gridColumn:'1 / -1'}}>
              该目标还没有入库素材。点击上方「生成」按钮生成候选图并通过「放入资产库」入库。
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
