import { Btn } from './ui';

/** 应用内确认框，替代 window.confirm（Tauri WebView 里 confirm 经常无响应） */
export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel = '确认删除',
  cancelLabel = '取消',
  busy,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  body?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <div className="confirm-overlay" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
      <div className="confirm-card panel">
        <h2 id="confirm-title">{title}</h2>
        {body && <p className="muted" style={{ fontWeight: 600, margin: '8px 0 16px' }}>{body}</p>}
        <div className="row-actions" style={{ marginTop: 4, justifyContent: 'flex-end' }}>
          <Btn size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
            {cancelLabel}
          </Btn>
          <Btn size="sm" variant="coral" disabled={busy} onClick={onConfirm}>
            {busy ? '处理中…' : confirmLabel}
          </Btn>
        </div>
      </div>
    </div>
  );
}
