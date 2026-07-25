import { useCallback, useState } from 'react';
import { LogicalSize, getCurrentWindow } from '@tauri-apps/api/window';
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
const COMPACT = { w: 96, h: 96 };
const PANEL = { w: 380, h: 520 };

type Mode = 'compact' | 'panel';

async function setPetSize(w: number, h: number) {
  try {
    const win = getCurrentWindow();
    await win.setSize(new LogicalSize(w, h));
  } catch {
    /* browser preview */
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

/** 桌宠：最小化后的快速救个急入口（头像 4） */
export function PetApp() {
  const [mode, setMode] = useState<Mode>('compact');
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [result, setResult] = useState<Case | null>(null);
  const [stage, setStage] = useState('');

  const expand = useCallback(async () => {
    setMode('panel');
    await setPetSize(PANEL.w, PANEL.h);
    try {
      await getCurrentWindow().setFocus();
    } catch {
      /* */
    }
  }, []);

  const collapse = useCallback(async () => {
    setMode('compact');
    setErr(null);
    setNote(null);
    await setPetSize(COMPACT.w, COMPACT.h);
  }, []);

  const openMain = async () => {
    try {
      await desktopShowMain();
    } catch (e) {
      setErr(String(e));
    }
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

  if (mode === 'compact') {
    return (
      <div className="pet-root pet-compact" data-testid="pet-compact">
        <button
          type="button"
          className="pet-avatar-btn"
          onClick={() => void expand()}
          title="点我救个急"
          aria-label="打开救个急"
        >
          <img src={PET_AVATAR} alt="马哥桌宠" draggable={false} />
        </button>
        <div className="pet-drag-hint" data-tauri-drag-region />
      </div>
    );
  }

  return (
    <div className="pet-root pet-panel" data-testid="pet-panel">
      <header className="pet-panel-head" data-tauri-drag-region>
        <img src={PET_AVATAR} alt="" className="pet-panel-face" draggable={false} />
        <div className="pet-panel-titles" data-tauri-drag-region>
          <strong>马哥 · 救个急</strong>
          <span>快速拆 · 可抄话 + 策略</span>
        </div>
        <button type="button" className="pet-icon-btn" onClick={() => void collapse()} title="收起">
          −
        </button>
      </header>

      <div className="pet-panel-body">
        <label className="pet-label">眼前这破事</label>
        <textarea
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
            {busy ? stage || '拆局中…' : '开拆 ⚡'}
          </button>
          <button type="button" className="pet-ghost" disabled={busy} onClick={() => void openMain()}>
            主窗口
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
                  [speech && `【可抄话】\n${speech}`, strategy && `【策略】\n${strategy}`]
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
    </div>
  );
}
