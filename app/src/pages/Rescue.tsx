import { useEffect, useRef, useState } from 'react';
import { analyzeCase, createRescueCase, generateAdvice } from '../lib/ipc';
import type { Material, Route } from '../lib/types';
import { MageAvatar, MageBubble } from '../components/MageAvatar';
import { Btn, Sticker } from '../components/ui';
import { speakerParsedTag } from '../lib/speakerLabel';
import { analyzeGate } from '../lib/caseStatus';

const CHIPS = ['被催', '要汇报', '被怼', '推不动', '会前慌', '跟进没回'];
const PHASES = ['读材料', '对人盘局', '找冲突', '出可抄方案'];

export function Rescue({
  prefill,
  ideaId,
  provider,
  model,
  navigate,
}: {
  prefill?: string;
  ideaId?: string;
  provider: string;
  model: string | null;
  navigate: (r: Route) => void;
}) {
  const [chip, setChip] = useState<string | null>(null);
  const [input, setInput] = useState(prefill || '');
  const [paste, setPaste] = useState('');
  const [speaker, setSpeaker] = useState<'me' | 'other' | ''>('');
  const [busy, setBusy] = useState(false);
  const [phaseIdx, setPhaseIdx] = useState(-1);
  const [err, setErr] = useState<string | null>(null);
  const cancelledRef = useRef(false);

  useEffect(() => {
    cancelledRef.current = false;
    return () => {
      cancelledRef.current = true;
    };
  }, []);

  const submit = async () => {
    if (!input.trim() && !paste.trim()) return;
    setBusy(true);
    setErr(null);
    setPhaseIdx(0);
    try {
      const materials: Material[] = [];
      if (paste.trim()) {
        materials.push({
          id: `mat-${Date.now()}`,
          kind: 'chat',
          raw: paste.trim(),
          parsed: speakerParsedTag(speaker || 'unlabeled'),
          localOnly: true,
        });
      }
      const draft = await createRescueCase(input.trim(), materials, chip, ideaId || null);
      setPhaseIdx(1);
      let c = await analyzeCase(draft.id, provider, model);
      setPhaseIdx(2);
      // 与桌宠/工作台共用 analyzeGate：待补充/意图进工作台，仅 auto_advice 出方案
      const gate = analyzeGate(c);
      if (gate === 'need_input' || gate === 'need_intent') {
        setPhaseIdx(3);
        if (!cancelledRef.current) navigate({ name: 'case', id: c.id });
        return;
      }
      if (gate === 'auto_advice') {
        setPhaseIdx(3);
        c = await generateAdvice(c.id, c.goal || null, provider, model);
      }
      // surface offline note briefly if present
      if (
        c.pipelineNote?.includes('本地') ||
        c.pipelineNote?.includes('离线')
      ) {
        setErr(c.pipelineNote);
      }
      if (!cancelledRef.current) navigate({ name: 'case', id: c.id });
    } catch (e) {
      setErr(String(e));
      setPhaseIdx(-1);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page rescue">
      <header className="page-header">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h1>救个急</h1>
            <Sticker rotate={2}>3 分钟抄到话</Sticker>
          </div>
          <p className="sub">一句话破事 + 能贴聊天。先出可抄的，再磨细节。</p>
        </div>
      </header>

      <MageBubble mood={busy ? 'think' : 'smirk'}>
        {busy
          ? '别刷新，我在拆。黑盒转圈那套我看不上，阶段给你看。'
          : '越原汁越好。老板语音转文字也行，我帮你找真实议题。'}
      </MageBubble>

      <div className="chip-grid">
        {CHIPS.map((c) => (
          <button
            key={c}
            type="button"
            className={chip === c ? 'chip active' : 'chip'}
            onClick={() => setChip(chip === c ? null : c)}
            disabled={busy}
          >
            {c}
          </button>
        ))}
      </div>

      <div className="composer">
        <label>眼前这破事</label>
        <textarea
          rows={4}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="比如：老板周五要 demo，张伟一直催凤凰项目…"
          disabled={busy}
        />
        <div className="composer-bar">
          <span className="muted small">本地草稿 · 出域最小必要</span>
        </div>
      </div>

      <div className="composer">
        <label>粘贴聊天材料（可选）</label>
        <textarea
          rows={5}
          value={paste}
          onChange={(e) => setPaste(e.target.value)}
          placeholder="对话原样贴进来，越原汁越好"
          disabled={busy}
        />
        <div className="composer-bar">
          {paste.trim() ? (
            <span className="mat">
              <b>材料</b> 聊天 · {paste.trim().length} 字 · 本地
            </span>
          ) : (
            <span className="muted small">大段粘贴自动当材料，不塞单行框</span>
          )}
          <div className="chip-grid" style={{ margin: 0 }} data-testid="speaker-role-chips">
            <button
              type="button"
              className={speaker === 'me' ? 'chip active' : 'chip'}
              data-testid="speaker-me"
              onClick={() => setSpeaker(speaker === 'me' ? '' : 'me')}
              disabled={busy}
            >
              主要是我
            </button>
            <button
              type="button"
              className={speaker === 'other' ? 'chip active' : 'chip'}
              data-testid="speaker-other"
              onClick={() => setSpeaker(speaker === 'other' ? '' : 'other')}
              disabled={busy}
            >
              主要是对方
            </button>
          </div>
        </div>
      </div>

      {phaseIdx >= 0 && (
        <div className="panel" style={{ maxWidth: 440 }}>
          <div className="mage-row" style={{ marginBottom: 8 }}>
            <MageAvatar mood="think" size={40} bounce />
            <strong style={{ fontWeight: 800 }}>拆局中…</strong>
          </div>
          <ol className="analyze-phases">
            {PHASES.map((p, i) => (
              <li
                key={p}
                className={i < phaseIdx ? 'done' : i === phaseIdx ? 'now' : ''}
              >
                <span className="tick">{i < phaseIdx ? '好' : i + 1}</span>
                {p}
              </li>
            ))}
          </ol>
        </div>
      )}

      {err && <div className="error">{err}</div>}

      <Btn
        variant="primary"
        size="lg"
        disabled={busy || (!input.trim() && !paste.trim())}
        onClick={submit}
      >
        {busy ? '马哥在拆局…' : '开拆'}
      </Btn>
    </div>
  );
}
