import { useCallback, useRef, useState } from 'react';
import {
  LogicalPosition,
  LogicalSize,
  getCurrentWindow,
} from '@tauri-apps/api/window';
import {
  analyzeCase,
  createRescueCase,
  desktopShowMain,
  generateAdvice,
  getStoredModel,
  getStoredProvider,
  setCaseGoal,
} from '../lib/ipc';
import type { Case } from '../lib/types';
import './PetApp.css';

const PET_AVATAR = '/avatars/mage-4.jpg';
/** 紧凑：仅圆头 */
const COMPACT = { w: 100, h: 100 };
/** 展开：左侧漫画对话框 + 右下角圆头（头像不消失） */
const OPEN = { w: 400, h: 460 };
const AVATAR = 84;
const PAD = 8;

type Mode = 'compact' | 'open';

async function layoutWindow(mode: Mode) {
  try {
    const win = getCurrentWindow();
    const scale = await win.scaleFactor();
    const outer = await win.outerPosition();
    // 物理 → 逻辑
    const lx = outer.x / scale;
    const ly = outer.y / scale;
    const size = await win.outerSize();
    const lw = size.width / scale;
    const lh = size.height / scale;

    // 圆头在窗口右下角：记录当前屏幕位置，改尺寸后对齐
    const avatarScreenX = lx + lw - PAD - AVATAR;
    const avatarScreenY = ly + lh - PAD - AVATAR;

    if (mode === 'open') {
      await win.setSize(new LogicalSize(OPEN.w, OPEN.h));
      const nx = avatarScreenX - (OPEN.w - PAD - AVATAR);
      const ny = avatarScreenY - (OPEN.h - PAD - AVATAR);
      await win.setPosition(new LogicalPosition(Math.max(8, nx), Math.max(8, ny)));
    } else {
      await win.setSize(new LogicalSize(COMPACT.w, COMPACT.h));
      await win.setPosition(
        new LogicalPosition(Math.max(8, avatarScreenX - PAD), Math.max(8, avatarScreenY - PAD)),
      );
    }
  } catch {
    /* 浏览器预览 */
  }
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      return true;
    } catch {
      return false;
    }
  }
}

/** 桌宠：圆头始终在；点击弹出漫画对话框（不替换头像） */
export function PetApp() {
  const [mode, setMode] = useState<Mode>('compact');
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [result, setResult] = useState<Case | null>(null);
  const [stage, setStage] = useState('');

  /** 区分拖动 / 单击 / 双击 */
  const dragRef = useRef<{
    x: number;
    y: number;
    moved: boolean;
    pointerId: number | null;
  }>({ x: 0, y: 0, moved: false, pointerId: null });
  const lastClickRef = useRef(0);

  const openBubble = useCallback(async () => {
    setMode('open');
    await layoutWindow('open');
    try {
      await getCurrentWindow().setFocus();
    } catch {
      /* */
    }
  }, []);

  const closeBubble = useCallback(async () => {
    setMode('compact');
    setErr(null);
    setNote(null);
    await layoutWindow('compact');
  }, []);

  const openMain = useCallback(async () => {
    try {
      await desktopShowMain();
    } catch (e) {
      setErr(String(e));
      // 紧凑态也要能看见失败：先弹开对话框
      setMode('open');
      await layoutWindow('open');
    }
  }, []);

  const onAvatarPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    dragRef.current = {
      x: e.clientX,
      y: e.clientY,
      moved: false,
      pointerId: e.pointerId,
    };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };

  const onAvatarPointerMove = async (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && dx * dx + dy * dy > 25) {
      d.moved = true;
      try {
        await getCurrentWindow().startDragging();
      } catch {
        /* */
      }
    }
  };

  const onAvatarPointerUp = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (d.pointerId !== e.pointerId) return;
    const wasDrag = d.moved;
    d.pointerId = null;
    d.moved = false;
    if (wasDrag) return;

    const now = Date.now();
    // 双击：回主窗
    if (now - lastClickRef.current < 380) {
      lastClickRef.current = 0;
      void openMain();
      return;
    }
    lastClickRef.current = now;
    // 单击：开/关漫画对话框
    if (mode === 'compact') void openBubble();
    else void closeBubble();
  };

  const runRescue = async () => {
    const text = input.trim();
    if (!text || busy) return;
    setBusy(true);
    setErr(null);
    setNote(null);
    setResult(null);
    setStage('建档…');
    const provider = getStoredProvider();
    const model = getStoredModel();
    try {
      const draft = await createRescueCase(text, [], null, null);
      setStage('拆局…');
      let c = await analyzeCase(draft.id, provider, model);
      let goal = c.goal?.trim() || '';
      if (c.status === 'need_intent' || !goal) {
        goal =
          c.intentOptions?.[0]?.trim() ||
          goal ||
          '把眼前这事推进到可执行的下一步';
        setStage('对齐目标…');
        c = await setCaseGoal(c.id, goal);
        goal = c.goal || goal;
      }
      setStage('出可抄方案…');
      c = await generateAdvice(c.id, goal || null, provider, model);
      setResult(c);
      setStage('');
      if (c.pipelineNote?.includes('本地') || c.pipelineNote?.includes('离线')) {
        setNote(c.pipelineNote);
      }
    } catch (e) {
      setErr(String(e));
      setStage('');
    } finally {
      setBusy(false);
    }
  };

  const speech = result?.advice?.speech?.trim() || '';
  const judge = result?.advice?.judge?.trim() || '';
  const steps = result?.advice?.steps || [];
  const strategy = [judge, ...steps.map((s, i) => `${i + 1}. ${s}`)]
    .filter(Boolean)
    .join('\n');

  const onCopy = async (label: string, text: string) => {
    if (!text) return;
    const ok = await copyText(text);
    setNote(ok ? `已复制「${label}」` : '复制失败，请手动选中');
  };

  return (
    <div
      className={mode === 'open' ? 'pet-root pet-open' : 'pet-root pet-compact'}
      data-testid="pet-root"
      data-mode={mode}
    >
      {/* 紧凑态也提供「回主窗」：贴在头像左上，不挡拖动主体 */}
      {mode === 'compact' && (
        <button
          type="button"
          className="pet-home-fab"
          data-testid="pet-home-fab"
          title="回到完整页面"
          aria-label="回到主窗口"
          onClick={(e) => {
            e.stopPropagation();
            void openMain();
          }}
        >
          主窗
        </button>
      )}

      {/* 漫画对话框：叠在头像左侧上方，不替换头像 */}
      {mode === 'open' && (
        <div className="pet-bubble" data-testid="pet-bubble" role="dialog" aria-label="救个急">
          <div className="pet-bubble-card">
            <div className="pet-bubble-title">
              <span className="pet-bubble-who">马哥</span>
              <span className="pet-bubble-sub">单击头像收起 · 双击回主窗</span>
              <button
                type="button"
                className="pet-home-inline"
                onClick={() => void openMain()}
                title="回到完整页面"
              >
                主窗口
              </button>
              <button
                type="button"
                className="pet-x"
                onClick={() => void closeBubble()}
                title="收起对话框"
                aria-label="关闭"
              >
                ×
              </button>
            </div>

            <label className="pet-label" htmlFor="pet-input">
              眼前这破事
            </label>
            <textarea
              id="pet-input"
              className="pet-input"
              rows={3}
              value={input}
              disabled={busy}
              placeholder="一句话破事，或粘贴聊天…"
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void runRescue();
                }
              }}
            />

            <div className="pet-actions">
              <button
                type="button"
                className="pet-primary"
                disabled={busy || !input.trim()}
                onClick={() => void runRescue()}
              >
                {busy ? stage || '拆局中…' : '开拆 ⚡'}
              </button>
              <button
                type="button"
                className="pet-ghost pet-ghost-home"
                disabled={busy}
                onClick={() => void openMain()}
              >
                回主窗
              </button>
            </div>

            {err && <div className="pet-err">{err}</div>}
            {note && <div className="pet-note">{note}</div>}

            {result && (
              <div className="pet-result" data-testid="pet-result">
                <div className="pet-block">
                  <div className="pet-block-head">
                    <span>可抄话</span>
                    <button
                      type="button"
                      className="pet-copy"
                      disabled={!speech}
                      onClick={() => void onCopy('可抄话', speech)}
                    >
                      复制
                    </button>
                  </div>
                  <p className="pet-speech">{speech || '（暂无话术）'}</p>
                </div>
                <div className="pet-block">
                  <div className="pet-block-head">
                    <span>策略建议</span>
                    <button
                      type="button"
                      className="pet-copy"
                      disabled={!strategy}
                      onClick={() => void onCopy('策略建议', strategy)}
                    >
                      复制
                    </button>
                  </div>
                  {judge && <p className="pet-judge">{judge}</p>}
                  {steps.length > 0 && (
                    <ol className="pet-steps">
                      {steps.map((s, i) => (
                        <li key={i}>{s}</li>
                      ))}
                    </ol>
                  )}
                  {!judge && steps.length === 0 && (
                    <p className="pet-judge muted">（暂无策略，可打开主窗口继续）</p>
                  )}
                </div>
                <button
                  type="button"
                  className="pet-copy pet-copy-all"
                  disabled={!speech && !strategy}
                  onClick={() =>
                    void onCopy(
                      '全部',
                      [
                        speech && `【可抄话】\n${speech}`,
                        strategy && `【策略】\n${strategy}`,
                      ]
                        .filter(Boolean)
                        .join('\n\n'),
                    )
                  }
                >
                  复制全部
                </button>
              </div>
            )}
          </div>
          {/* 漫画尾巴指向右下角头像 */}
          <div className="pet-bubble-tail" aria-hidden />
        </div>
      )}

      {/* 圆头始终存在：拖 = 改位置；点 = 开/关对话框 */}
      <button
        type="button"
        className="pet-avatar-btn"
        data-testid="pet-avatar"
        title="拖=改位置 · 单击=对话框 · 双击=回主窗"
        aria-label={mode === 'compact' ? '打开救个急' : '收起对话框'}
        onPointerDown={onAvatarPointerDown}
        onPointerMove={(e) => void onAvatarPointerMove(e)}
        onPointerUp={onAvatarPointerUp}
        onPointerCancel={() => {
          dragRef.current.pointerId = null;
          dragRef.current.moved = false;
        }}
      >
        <img src={PET_AVATAR} alt="马哥桌宠" draggable={false} />
      </button>
    </div>
  );
}
