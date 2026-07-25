import { useCallback, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  analyzeCase,
  createRescueCase,
  desktopPetSetMode,
  desktopShowMain,
  generateAdvice,
  getStoredModel,
  getStoredProvider,
  setCaseGoal,
} from '../lib/ipc';
import { pipelineNoteForUi, pipelineNoteIsLocalFallback } from '../lib/pipelineNoteUi';
import type { Case } from '../lib/types';
import './PetApp.css';

const PET_AVATAR = '/avatars/mage-4.jpg';

type Mode = 'compact' | 'open';
/** 桌宠完整产品路径：输入 → 拆局 →（可选）确认意图 → 方案结果 */
type Phase = 'input' | 'busy' | 'intent' | 'result';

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

const DEFAULT_INTENTS = [
  '稳住关系，温和推进',
  '保住边界，明确拒绝',
  '先摸清对方真实意图',
];

/** 桌宠：圆头 + 漫画对话框；可确认意图并拿到可抄结果 */
export function PetApp() {
  const [mode, setMode] = useState<Mode>('compact');
  const [phase, setPhase] = useState<Phase>('input');
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [stage, setStage] = useState('');
  const [caseId, setCaseId] = useState<string | null>(null);
  const [intentOpts, setIntentOpts] = useState<string[]>([]);
  const [customGoal, setCustomGoal] = useState('');
  const [result, setResult] = useState<Case | null>(null);
  const [draftTitle, setDraftTitle] = useState('');

  const dragRef = useRef<{
    x: number;
    y: number;
    moved: boolean;
    pointerId: number | null;
  }>({ x: 0, y: 0, moved: false, pointerId: null });
  const lastClickRef = useRef(0);

  const applyMode = useCallback(async (next: Mode) => {
    setMode(next);
    try {
      await desktopPetSetMode(next);
    } catch (e) {
      setErr(`窗口布局失败：${e}`);
    }
  }, []);

  const openBubble = useCallback(async () => {
    setErr(null);
    await applyMode('open');
  }, [applyMode]);

  const closeBubble = useCallback(async () => {
    setErr(null);
    // 收起不丢结果，再开仍可见
    await applyMode('compact');
  }, [applyMode]);

  const openMain = useCallback(async () => {
    try {
      await desktopShowMain();
    } catch (e) {
      setErr(String(e));
      await applyMode('open');
    }
  }, [applyMode]);

  const resetFlow = () => {
    setPhase('input');
    setInput('');
    setResult(null);
    setCaseId(null);
    setIntentOpts([]);
    setCustomGoal('');
    setDraftTitle('');
    setErr(null);
    setNote(null);
    setStage('');
  };

  const finishWithAdvice = async (id: string, goal: string | null) => {
    setPhase('busy');
    setBusy(true);
    setStage('正在出可抄话和策略…');
    const provider = getStoredProvider();
    const model = getStoredModel();
    try {
      const c = await generateAdvice(id, goal, provider, model);
      setResult(c);
      setPhase('result');
      const ui = pipelineNoteForUi(c.pipelineNote);
      if (ui && pipelineNoteIsLocalFallback(c.pipelineNote)) {
        setNote(ui);
      } else if (ui) {
        setNote(ui);
      }
    } catch (e) {
      setErr(String(e));
      setPhase('input');
    } finally {
      setBusy(false);
      setStage('');
    }
  };

  const runRescue = async () => {
    const text = input.trim();
    if (!text || busy) return;
    setBusy(true);
    setErr(null);
    setNote(null);
    setResult(null);
    setPhase('busy');
    setStage('记下破事…');
    if (mode !== 'open') await applyMode('open');
    const provider = getStoredProvider();
    const model = getStoredModel();
    try {
      const draft = await createRescueCase(text, [], null, null);
      setCaseId(draft.id);
      setStage('正在拆局…');
      const c = await analyzeCase(draft.id, provider, model);
      setDraftTitle(c.title || '');
      setCaseId(c.id);

      // 需要用户确认意图 → 停住给选项（不再自动替用户选）
      if (c.status === 'need_intent' || c.needsIntent) {
        const opts =
          c.intentOptions?.length && c.intentOptions.some((x) => x.trim())
            ? c.intentOptions.filter((x) => x.trim())
            : DEFAULT_INTENTS;
        setIntentOpts(opts);
        setCustomGoal(c.goal || '');
        setPhase('intent');
        setNote('请确认你最想保住什么，确认后出可抄方案。');
        setBusy(false);
        setStage('');
        return;
      }

      // 还缺关键输入：允许「就这些，继续」或回去改
      if (c.status === 'need_input') {
        const missing = (c.facts || [])
          .filter((f) => f.status === 'missing' || f.status === 'unknown')
          .map((f) => f.text)
          .filter(Boolean);
        setIntentOpts(
          missing.length
            ? missing.map((t) => `补充：${t}`)
            : ['信息还不全，但我先按现有情况出方案'],
        );
        // 把「继续出方案」做成可选意图
        const continueGoal =
          c.goal?.trim() ||
          c.intentOptions?.[0] ||
          '把眼前这事推进到可执行的下一步';
        setCustomGoal(continueGoal);
        setPhase('intent');
        setNote(
          missing.length
            ? `还缺一些信息（可先不管）：${missing.slice(0, 2).join('；')}`
            : '材料偏少。可补一句，或直接按现有情况出方案。',
        );
        setBusy(false);
        setStage('');
        return;
      }

      // 已有目标 → 直接出方案
      const goal = c.goal?.trim() || '把眼前这事推进到可执行的下一步';
      if (!c.goal?.trim()) {
        await setCaseGoal(c.id, goal);
      }
      await finishWithAdvice(c.id, goal);
    } catch (e) {
      setErr(String(e));
      setPhase('input');
      setBusy(false);
      setStage('');
    }
  };

  const confirmIntent = async (goal: string) => {
    const g = goal.trim();
    if (!g || !caseId || busy) return;
    setBusy(true);
    setErr(null);
    setNote(null);
    try {
      setStage('锁定目标…');
      await setCaseGoal(caseId, g);
      await finishWithAdvice(caseId, g);
    } catch (e) {
      setErr(String(e));
      setBusy(false);
      setStage('');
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
    if (now - lastClickRef.current < 380) {
      lastClickRef.current = 0;
      void openMain();
      return;
    }
    lastClickRef.current = now;
    if (mode === 'compact') void openBubble();
    else void closeBubble();
  };

  return (
    <div
      className={mode === 'open' ? 'pet-root pet-open' : 'pet-root pet-compact'}
      data-testid="pet-root"
      data-mode={mode}
      data-phase={phase}
    >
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

      {mode === 'open' && (
        <div className="pet-bubble" data-testid="pet-bubble" role="dialog" aria-label="救个急">
          <div className="pet-bubble-card">
            <div className="pet-bubble-title">
              <span className="pet-bubble-who">马哥</span>
              <span className="pet-bubble-sub">
                {phase === 'intent'
                  ? '请确认后再出方案'
                  : phase === 'result'
                    ? '可抄话 + 策略'
                    : phase === 'busy'
                      ? stage || '处理中…'
                      : '说完破事，我给你可抄的'}
              </span>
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

            {/* 输入阶段 */}
            {phase === 'input' && (
              <>
                <label className="pet-label" htmlFor="pet-input">
                  眼前这破事
                </label>
                <textarea
                  id="pet-input"
                  className="pet-input"
                  rows={4}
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
                    开拆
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
              </>
            )}

            {/* 处理中 */}
            {phase === 'busy' && (
              <div className="pet-busy" data-testid="pet-busy">
                <p className="pet-busy-line">{stage || '处理中…'}</p>
                <p className="pet-busy-hint">别关，马上好。</p>
              </div>
            )}

            {/* 待确认意图 / 继续 */}
            {phase === 'intent' && (
              <div className="pet-intent" data-testid="pet-intent">
                {draftTitle && (
                  <p className="pet-draft-title">关于：{draftTitle}</p>
                )}
                <p className="pet-label">你最想保住什么？点一项确认</p>
                <div className="pet-intent-list">
                  {intentOpts.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      className="pet-intent-opt"
                      disabled={busy}
                      onClick={() =>
                        void confirmIntent(
                          opt.startsWith('补充：')
                            ? customGoal || '把眼前这事推进到可执行的下一步'
                            : opt,
                        )
                      }
                    >
                      {opt.startsWith('补充：')
                        ? `先不管，直接出方案`
                        : opt}
                    </button>
                  ))}
                </div>
                <label className="pet-label" htmlFor="pet-goal">
                  或自己写目标
                </label>
                <input
                  id="pet-goal"
                  className="pet-goal-input"
                  value={customGoal}
                  disabled={busy}
                  placeholder="一句话目标"
                  onChange={(e) => setCustomGoal(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && customGoal.trim()) {
                      e.preventDefault();
                      void confirmIntent(customGoal);
                    }
                  }}
                />
                <div className="pet-actions">
                  <button
                    type="button"
                    className="pet-primary"
                    disabled={busy || !customGoal.trim()}
                    onClick={() => void confirmIntent(customGoal)}
                  >
                    {busy ? stage || '出方案中…' : '确认并出方案'}
                  </button>
                  <button
                    type="button"
                    className="pet-ghost"
                    disabled={busy}
                    onClick={() => {
                      setPhase('input');
                      setNote(null);
                    }}
                  >
                    返回修改
                  </button>
                </div>
              </div>
            )}

            {/* 最终结果 */}
            {phase === 'result' && result && (
              <div className="pet-result" data-testid="pet-result">
                {(result.title || draftTitle) && (
                  <p className="pet-draft-title">{result.title || draftTitle}</p>
                )}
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
                    <p className="pet-judge muted">（暂无策略）</p>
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
                <div className="pet-actions">
                  <button type="button" className="pet-ghost" onClick={resetFlow}>
                    再救一单
                  </button>
                  <button
                    type="button"
                    className="pet-ghost pet-ghost-home"
                    onClick={() => void openMain()}
                  >
                    主窗口细看
                  </button>
                </div>
              </div>
            )}

            {err && <div className="pet-err">{err}</div>}
            {note && phase !== 'busy' && <div className="pet-note">{note}</div>}
          </div>
          <div className="pet-bubble-tail" aria-hidden />
        </div>
      )}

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
