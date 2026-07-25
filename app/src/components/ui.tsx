import {
  ButtonHTMLAttributes,
  Children,
  CSSProperties,
  isValidElement,
  ReactElement,
  ReactNode,
  SelectHTMLAttributes,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';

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

type OptionItem = { value: string; label: string; disabled?: boolean };

function parseOptionChildren(children: ReactNode): OptionItem[] {
  const out: OptionItem[] = [];
  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return;
    const el = child as ReactElement<{
      value?: string | number;
      children?: ReactNode;
      disabled?: boolean;
    }>;
    if (el.type !== 'option') return;
    const value = el.props.value != null ? String(el.props.value) : '';
    const label = Children.toArray(el.props.children)
      .map((c) => (typeof c === 'string' || typeof c === 'number' ? String(c) : ''))
      .join('')
      .trim();
    out.push({ value, label: label || value, disabled: !!el.props.disabled });
  });
  return out;
}

type MageSelectProps = Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size' | 'children'> & {
  size?: 'sm' | 'md';
  label?: string;
  children: ReactNode;
};

type MenuPos = { top: number; left: number; width: number; maxHeight: number; openUp: boolean };

/**
 * 漫画风下拉：菜单 portal 到 body + fixed 定位，避免被 panel/overflow 裁切。
 */
export function Select({
  className = '',
  size = 'md',
  label,
  children,
  id: idProp,
  value: valueProp,
  defaultValue,
  disabled,
  onChange,
  onBlur,
  name,
  required,
}: MageSelectProps) {
  const autoId = useId();
  const id = idProp || autoId;
  const listId = `${id}-listbox`;
  const rootRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<MenuPos | null>(null);
  const options = useMemo(() => parseOptionChildren(children), [children]);

  const isControlled = valueProp !== undefined;
  const [inner, setInner] = useState(() =>
    String(valueProp ?? defaultValue ?? options[0]?.value ?? ''),
  );

  useEffect(() => {
    if (isControlled) setInner(String(valueProp));
  }, [isControlled, valueProp]);

  const value = isControlled ? String(valueProp) : inner;
  const current = options.find((o) => o.value === value) || options[0];
  const display = current?.label ?? '请选择';

  const updatePos = useCallback(() => {
    const btn = btnRef.current;
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    const gap = 4;
    const preferDown = window.innerHeight - r.bottom;
    const preferUp = r.top;
    const openUp = preferDown < 160 && preferUp > preferDown;
    const space = openUp ? preferUp - 8 : preferDown - 8;
    const maxHeight = Math.min(280, Math.max(120, space));
    const width = Math.max(r.width, 120);
    let left = r.left;
    if (left + width > window.innerWidth - 8) {
      left = Math.max(8, window.innerWidth - width - 8);
    }
    if (left < 8) left = 8;
    setPos({
      top: openUp ? r.top - gap : r.bottom + gap,
      left,
      width,
      maxHeight,
      openUp,
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    updatePos();
    const onReposition = () => updatePos();
    window.addEventListener('resize', onReposition);
    // 捕获阶段监听滚动，父级 overflow 滚动也会触发
    window.addEventListener('scroll', onReposition, true);
    return () => {
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
  }, [open, updatePos, options.length]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (rootRef.current?.contains(t)) return;
      if (menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        btnRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const emitChange = (next: string) => {
    if (!isControlled) {
      setInner(next);
      if (String(defaultValue ?? '') === '' && defaultValue !== undefined) {
        queueMicrotask(() => setInner(''));
      }
    }
    const fake = {
      target: { value: next, name: name || '', id },
      currentTarget: { value: next, name: name || '', id },
      type: 'change',
      bubbles: true,
      preventDefault() {},
      stopPropagation() {},
    } as unknown as React.ChangeEvent<HTMLSelectElement>;
    onChange?.(fake);
  };

  const pick = (next: string) => {
    if (disabled) return;
    const opt = options.find((o) => o.value === next);
    if (opt?.disabled) return;
    emitChange(next);
    setOpen(false);
    btnRef.current?.focus();
  };

  const menuStyle: CSSProperties | undefined = pos
    ? {
        position: 'fixed',
        zIndex: 10000,
        left: pos.left,
        width: pos.width,
        maxHeight: pos.maxHeight,
        ...(pos.openUp
          ? { bottom: window.innerHeight - pos.top, top: 'auto' }
          : { top: pos.top, bottom: 'auto' }),
      }
    : undefined;

  const menu =
    open &&
    pos &&
    typeof document !== 'undefined' &&
    createPortal(
      <ul
        ref={menuRef}
        id={listId}
        className={`select-menu select-menu-portal ${size === 'sm' ? 'is-sm' : ''}`.trim()}
        role="listbox"
        aria-labelledby={`${id}-btn`}
        style={menuStyle}
        data-testid="mage-select-menu"
      >
        {options.map((o) => {
          const selected = o.value === value;
          return (
            <li key={`${o.value}::${o.label}`} role="presentation">
              <button
                type="button"
                role="option"
                aria-selected={selected}
                disabled={o.disabled}
                className={`select-option ${selected ? 'is-selected' : ''}`.trim()}
                onMouseDown={(e) => {
                  // 避免先 blur/关闭导致点不到
                  e.preventDefault();
                  pick(o.value);
                }}
              >
                {selected && (
                  <span className="select-option-check" aria-hidden>
                    ·
                  </span>
                )}
                <span>{o.label}</span>
              </button>
            </li>
          );
        })}
        {options.length === 0 && <li className="select-option is-empty">暂无选项</li>}
      </ul>,
      document.body,
    );

  const body = (
    <div
      ref={rootRef}
      className={`select-wrap mage-select ${size} ${open ? 'is-open' : ''} ${className}`.trim()}
      data-testid="mage-select"
    >
      <select
        id={id}
        className="select-native-sr"
        tabIndex={-1}
        aria-hidden
        name={name}
        required={required}
        disabled={disabled}
        value={value}
        onChange={() => {}}
      >
        {options.map((o) => (
          <option key={`${o.value}::${o.label}`} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
      <button
        ref={btnRef}
        type="button"
        id={`${id}-btn`}
        className="select-trigger"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => {
          if (!disabled) setOpen((v) => !v);
        }}
        onBlur={(e) => {
          onBlur?.(e as unknown as React.FocusEvent<HTMLSelectElement>);
        }}
      >
        <span className="select-trigger-label">{display}</span>
        <span className="select-chevron" aria-hidden>
          {open ? '▴' : '▾'}
        </span>
      </button>
      {menu}
    </div>
  );

  if (!label) return body;
  return (
    <div className="select-field">
      <span className="select-field-label" id={`${id}-label`}>
        {label}
      </span>
      {body}
    </div>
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
