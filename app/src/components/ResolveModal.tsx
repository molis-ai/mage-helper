import { useState } from 'react';
import { applyPersonCandidate, resolveCase } from '../lib/ipc';
import type { Case, PersonCandidate } from '../lib/types';
import { MageBubble } from './MageAvatar';
import { Btn } from './ui';

export function ResolveModal({
  caseObj,
  onDone,
  onClose,
  onShare,
}: {
  caseObj: Case;
  onDone: (c: Case) => void;
  onClose: () => void;
  onShare: () => void;
}) {
  const [used, setUsed] = useState('用了');
  const [counterpart, setCounterpart] = useState('');
  const [outcome, setOutcome] = useState('管用');
  const [result, setResult] = useState<Case | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [joined, setJoined] = useState<string[]>([]);

  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      const c = await resolveCase(caseObj.id, { used, counterpart, outcome });
      setResult(c);
      onDone(c);
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  const join = async (cand: PersonCandidate) => {
    try {
      await applyPersonCandidate(caseObj.id, cand);
      setJoined((j) => [...j, cand.name]);
    } catch (e) {
      setErr(String(e));
    }
  };

  const chipRow = (
    opts: string[],
    value: string,
    set: (v: string) => void,
  ) => (
    <div className="chip-grid" style={{ margin: '6px 0 12px' }}>
      {opts.map((o) => (
        <button
          key={o}
          type="button"
          className={value === o ? 'chip active' : 'chip'}
          onClick={() => set(o)}
        >
          {o}
        </button>
      ))}
    </div>
  );

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>结束沉淀</h2>
          <Btn variant="ghost" size="sm" onClick={onClose}>
            ×
          </Btn>
        </div>
        <div className="modal-body">
          {!result ? (
            <>
              <MageBubble mood="idle">办完了？三句话收尾，不写小作文。</MageBubble>
              <div className="q">
                <div className="ql" style={{ fontWeight: 800, fontSize: 13, marginBottom: 4 }}>
                  用了吗？
                </div>
                {chipRow(['用了', '改了再用', '没敢用'], used, setUsed)}
              </div>
              <label className="field">
                对方怎样？
                <input
                  value={counterpart}
                  onChange={(e) => setCounterpart(e.target.value)}
                  placeholder="同意 / 继续压 / 没回…"
                />
              </label>
              <div className="q">
                <div className="ql" style={{ fontWeight: 800, fontSize: 13, marginBottom: 4 }}>
                  结果？
                </div>
                {chipRow(['管用', '一般', '翻车', '没敢用'], outcome, setOutcome)}
              </div>
              {err && <div className="error">{err}</div>}
              <Btn variant="primary" disabled={busy} onClick={submit}>
                {busy ? '结算中…' : '结束这件事'}
              </Btn>
            </>
          ) : (
            <>
              <MageBubble mood="cheer">
                收工。人物候选只在你点「加入画像」后才写入——我不背锅偷记。
              </MageBubble>
              {(result.personCandidates || []).length === 0 && (
                <p className="muted">这次没捞到明确人物候选。</p>
              )}
              <ul className="candidate-list">
                {(result.personCandidates || []).map((cand) => (
                  <li key={cand.name}>
                    <div>
                      <strong style={{ fontWeight: 800 }}>{cand.name}</strong>
                      {cand.roleHint && (
                        <span className="muted"> · {cand.roleHint}</span>
                      )}
                      {cand.note && <div className="muted small">{cand.note}</div>}
                    </div>
                    <Btn
                      size="sm"
                      variant={joined.includes(cand.name) ? 'ghost' : 'primary'}
                      disabled={joined.includes(cand.name)}
                      onClick={() => join(cand)}
                    >
                      {joined.includes(cand.name) ? '已加入' : '加入画像'}
                    </Btn>
                  </li>
                ))}
              </ul>
              <div className="row-actions">
                <Btn variant="primary" onClick={onShare}>
                  生成分享卡
                </Btn>
                <Btn variant="ghost" onClick={onClose}>
                  回今天
                </Btn>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
