/**
 * 基础 UI 组件：CopyBox（点击复制文本）+ Toasts（通知列表）。
 * 供 App 和 AppShell 顶层使用。
 */

function CopyBox({ text, label, compact = false, hint = '点击复制' }) {
  const [copied, setCopied] = useState(false);
  function copy() {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    });
  }
  return (
    <div>
      {label && <div className="vp-label">{label}</div>}
      <div className={`prompt-box ${compact ? 'compact' : ''}`} onClick={copy} style={{position:'relative'}}>
        {text}
        {copied && <div className="copied-flash">✓ 已复制</div>}
      </div>
      <div className="copy-hint">{hint}</div>
    </div>
  );
}

function Toasts({ toasts }) {
  return (
    <div className="toast-wrap">
      {toasts.map(t => (
        <div key={t.id} className={`toast ${t.type}`}>{t.msg}</div>
      ))}
    </div>
  );
}
