import { useCallback, useRef, useState } from 'react';
import { PhysicalPosition, getCurrentWindow } from '@tauri-apps/api/window';
import {
  addCaseMaterial,
  analyzeCase,
  createRescueCase,
  desktopPetSetMode,
  desktopShowMain,
  generateAdvice,
  getStoredModel,
  getStoredProvider,
  setCaseGoal,
  updateCaseFacts,
} from '../lib/ipc';
import { pipelineNoteForUi } from '../lib/pipelineNoteUi';
import type { Case, Fact } from '../lib/types';
import './PetApp.css';

const PET_AVATAR = '/avatars/mage-4.jpg';

type Mode = 'compact' | 'open';
/**
 * 桌宠路径（对齐主窗能力，交互在气泡里完成）：
 * 输入 → 拆局 →（可选）补充信息 / 确认意图 → 方案结果
 */
type Phase = 'input' | 'busy' | 'supplement' | 'intent' | 'result';

/** 拖动会话：用物理像素跟手移动（透明无边框窗比 startDragging 更稳） */
type DragSession = {
  pointerId: number;
  /** 指针起点（screen） */
  sx: number;
  sy: number;
  /** 窗口起点（physical） */
  wx: number;
  wy: number;
  moved: boolean;
};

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
  /** 待补充：缺的事实文案 + 用户补充输入 */
  const [missingHints, setMissingHints] = useState<string[]>([]);
  const [caseFacts, setCaseFacts] = useState<Fact[]>([]);
  const [supplement, setSupplement] = useState('');

  const dragRef = useRef<DragSession | null>(null);
  const lastClickRef = useRef(0);
  const draggingRef = useRef(false);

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
    setMissingHints([]);
    setCaseFacts([]);
    setSupplement('');
    setErr(null);
    setNote(null);
    setStage('');
  };

  const applyNote = (c: Case) => {
    const ui = pipelineNoteForUi(c.pipelineNote);
    if (ui) setNote(ui);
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
      applyNote(c);
    } catch (e) {
      setErr(String(e));
      setPhase('input');
    } finally {
      setBusy(false);
      setStage('');
    }
  };

  /** 拆局结果分支：待补充 / 待确认意图 / 直接出方案（不改主窗，仅桌宠内完成） */
  const branchAfterAnalyze = async (c: Case) => {
    setDraftTitle(c.title || '');
    setCaseId(c.id);
    setCaseFacts(c.facts || []);

    // 1) 内容不够 → 桌宠内补充入口（主窗工作台路径不变）
    if (c.status === 'need_input') {
      const missing = (c.facts || [])
        .filter((f) => f.status === 'missing' || f.status === 'unknown')
        .map((f) => f.text)
        .filter(Boolean);
      setMissingHints(missing);
      setSupplement('');
      setCustomGoal(
        c.goal?.trim() ||
          c.intentOptions?.[0] ||
          '把眼前这事推进到可执行的下一步',
      );
      setPhase('supplement');
      setNote(
        missing.length
          ? '还差一点关键信息。在下面补一句即可，不必回主窗。'
          : '材料偏少。可再补一句，或先按现有情况出方案。',
      );
      setBusy(false);
      setStage('');
      return;
    }

    // 2) 意图不清 → 确认目标
    if (c.status === 'need_intent' || (c.needsIntent && !c.goal?.trim())) {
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

    // 3) 可直接出方案
    const goal = c.goal?.trim() || '把眼前这事推进到可执行的下一步';
    if (!c.goal?.trim()) {
      await setCaseGoal(c.id, goal);
    }
    await finishWithAdvice(c.id, goal);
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
      await branchAfterAnalyze(c);
    } catch (e) {
      setErr(String(e));
      setPhase('input');
      setBusy(false);
      setStage('');
    }
  };

  /** 桌宠内补充：写入材料 → 重拆 → 再分支 */
  const submitSupplement = async () => {
    const text = supplement.trim();
    if (!text || !caseId || busy) return;
    setBusy(true);
    setErr(null);
    setNote(null);
    setPhase('busy');
    setStage('记下补充…');
    const provider = getStoredProvider();
    const model = getStoredModel();
    try {
      await addCaseMaterial(caseId, {
        id: `mat-pet-${Date.now()}`,
        kind: 'note',
        raw: text,
        parsed: null,
        localOnly: true,
      });
      // 缺项事实标成已确认（用户已补上下文）
      if (caseFacts.some((f) => f.status === 'missing' || f.status === 'unknown')) {
        const facts = caseFacts.map((f) =>
          f.status === 'missing' || f.status === 'unknown'
            ? { ...f, status: 'confirmed' }
            : f,
        );
        facts.push({ status: 'confirmed', text: text });
        await updateCaseFacts(caseId, facts);
      }
      setStage('根据补充再拆…');
      const c = await analyzeCase(caseId, provider, model);
      setSupplement('');
      await branchAfterAnalyze(c);
    } catch (e) {
      setErr(String(e));
      setPhase('supplement');
      setBusy(false);
      setStage('');
    }
  };

  /** 不补了，按现有情况出方案 */
  const skipSupplementAndAdvise = async () => {
    if (!caseId || busy) return;
    const goal =
      customGoal.trim() || '把眼前这事推进到可执行的下一步';
    setBusy(true);
    setErr(null);
    try {
      if (!customGoal.trim()) {
        await setCaseGoal(caseId, goal);
      } else {
        await setCaseGoal(caseId, goal);
      }
      await finishWithAdvice(caseId, goal);
    } catch (e) {
      setErr(String(e));
      setPhase('supplement');
      setBusy(false);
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
      setPhase('busy');
      await setCaseGoal(caseId, g);
      await finishWithAdvice(caseId, g);
    } catch (e) {
      setErr(String(e));
      setPhase('intent');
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
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture?.(e.pointerId);
    draggingRef.current = false;

    // 同步记下指针；窗口坐标异步补上
    dragRef.current = {
      pointerId: e.pointerId,
      sx: e.screenX,
      sy: e.screenY,
      wx: 0,
      wy: 0,
      moved: false,
    };

    void (async () => {
      try {
        const win = getCurrentWindow();
        const pos = await win.outerPosition(); // physical
        const d = dragRef.current;
        if (!d || d.pointerId !== e.pointerId) return;
        d.wx = pos.x;
        d.wy = pos.y;
      } catch {
        /* 非 Tauri */
      }
    })();
  };

  const onAvatarPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = e.screenX - d.sx;
    const dy = e.screenY - d.sy;
    // 超过阈值才算拖
    if (!d.moved) {
      if (dx * dx + dy * dy < 36) return;
      d.moved = true;
      draggingRef.current = true;
    }
    // 还没拿到初始窗口坐标时跳过本帧
    if (d.wx === 0 && d.wy === 0 && d.sx === e.screenX) return;

    // 跟手：物理像素（与 outerPosition 一致）
    void getCurrentWindow()
      .setPosition(new PhysicalPosition(Math.round(d.wx + dx), Math.round(d.wy + dy)))
      .catch(() => {
        /* */
      });
  };

  const onAvatarPointerUp = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const wasDrag = d.moved;
    dragRef.current = null;
    draggingRef.current = false;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
    } catch {
      /* */
    }
    if (wasDrag) return;

    // 单击 / 双击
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

  const onAvatarPointerCancel = (e: React.PointerEvent) => {
    if (dragRef.current?.pointerId === e.pointerId) {
      dragRef.current = null;
      draggingRef.current = false;
    }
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
                {phase === 'supplement'
                  ? '还差一点信息'
                  : phase === 'intent'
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

            {/* 待补充：桌宠内补一句，不必回主窗 */}
            {phase === 'supplement' && (
              <div className="pet-supplement" data-testid="pet-supplement">
                {draftTitle && (
                  <p className="pet-draft-title">关于：{draftTitle}</p>
                )}
                <p className="pet-label">还差这些（补一句就行）</p>
                {missingHints.length > 0 ? (
                  <ul className="pet-missing-list">
                    {missingHints.slice(0, 4).map((h) => (
                      <li key={h}>{h}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="pet-judge muted">材料有点薄，再补一句更准。</p>
                )}
                <label className="pet-label" htmlFor="pet-supplement">
                  补充内容
                </label>
                <textarea
                  id="pet-supplement"
                  className="pet-input"
                  rows={3}
                  value={supplement}
                  disabled={busy}
                  placeholder="例如：对方是谁、deadline、你卡在哪…"
                  onChange={(e) => setSupplement(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && supplement.trim()) {
                      e.preventDefault();
                      void submitSupplement();
                    }
                  }}
                />
                <div className="pet-actions">
                  <button
                    type="button"
                    className="pet-primary"
                    disabled={busy || !supplement.trim()}
                    onClick={() => void submitSupplement()}
                  >
                    {busy ? stage || '处理中…' : '补上并继续'}
                  </button>
                  <button
                    type="button"
                    className="pet-ghost"
                    disabled={busy}
                    onClick={() => void skipSupplementAndAdvise()}
                  >
                    先不管，直接出方案
                  </button>
                </div>
                <button
                  type="button"
                  className="pet-linkish"
                  disabled={busy}
                  onClick={() => {
                    setPhase('input');
                    setNote(null);
                  }}
                >
                  返回改原文
                </button>
              </div>
            )}

            {/* 待确认意图 */}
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
                      onClick={() => void confirmIntent(opt)}
                    >
                      {opt}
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
        onPointerMove={onAvatarPointerMove}
        onPointerUp={onAvatarPointerUp}
        onPointerCancel={onAvatarPointerCancel}
      >
        <img src={PET_AVATAR} alt="马哥桌宠" draggable={false} />
      </button>
    </div>
  );
}
