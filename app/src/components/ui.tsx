import { ButtonHTMLAttributes, ReactNode } from 'react';

export function Btn({
  variant = 'default',
  size = 'md',
  className = '',
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'default' | 'primary' | 'coral' | 'ink' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`btn ${variant} ${size} ${className}`.trim()}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Pill({
  tone = 'default',
  children,
}: {
  tone?: 'default' | 'hot' | 'wait' | 'ok' | 'hi';
  children: ReactNode;
}) {
  return <span className={`pill ${tone === 'default' ? '' : tone}`.trim()}>{children}</span>;
}

export function Sticker({ children, rotate }: { children: ReactNode; rotate?: number }) {
  return (
    <span className="sticker" style={rotate != null ? { transform: `rotate(${rotate}deg)` } : undefined}>
      {children}
    </span>
  );
}

export function Toast({ show, children }: { show: boolean; children: ReactNode }) {
  return <div className={`toast ${show ? 'on' : ''}`}>{children}</div>;
}

export function StatusLabel({ status }: { status: string }) {
  const map: Record<string, { tone: 'hot' | 'wait' | 'ok' | 'hi' | 'default'; label: string }> = {
    need_action: { tone: 'hot', label: '需要你行动' },
    need_intent: { tone: 'hi', label: '待确认意图' },
    need_input: { tone: 'hi', label: '待补充' },
    analyzing: { tone: 'wait', label: '拆局中' },
    waiting: { tone: 'wait', label: '等对方回应' },
    draft: { tone: 'default', label: '草稿' },
    resolved: { tone: 'ok', label: '已收工' },
    abandoned: { tone: 'default', label: '已搁置' },
  };
  const m = map[status] || { tone: 'default' as const, label: status };
  return <Pill tone={m.tone}>{m.label}</Pill>;
}
