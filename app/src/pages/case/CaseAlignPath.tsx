import { Btn } from '../../components/ui';
import { MageAvatar } from '../../components/MageAvatar';
import { factFallbackOptions } from '../../lib/factUi';
import { alignStepLabel, type AlignStep } from '../../lib/workbenchChapter';
import type { Fact } from '../../lib/types';
import { DEFAULT_INTENT_OPTIONS } from './CaseConfirmPanel';

export type TalkTurn = { who: 'me' | 'mage'; text: string };

export function CaseAlignPath({
  steps,
  index,
  openIndex,
  onJump,
  caseGoal,
  goalDraft,
  setGoalDraft,
  intentOptions,
  onPickGoal,
  currentFact,
  factDraft,
  setFactDraft,
  onConfirmFact,
  userNotesDraft,
  setUserNotesDraft,
  onSaveNote,
  onGenerateAdvice,
  talk,
  busy,
  requiredRemaining,
}: {
  steps: AlignStep[];
  index: number;
  openIndex: number;
  onJump: (i: number) => void;
  caseGoal: string;
  goalDraft: string;
  setGoalDraft: (v: string) => void;
  intentOptions: string[];
  onPickGoal: (v: string) => void;
  currentFact?: Fact | null;
  factDraft: string;
  setFactDraft: (v: string) => void;
  onConfirmFact: (v: string) => void;
  userNotesDraft: string;
  setUserNotesDraft: (v: string) => void;
  onSaveNote: () => void;
  onGenerateAdvice: () => void;
  talk: TalkTurn[];
  busy: boolean;
  requiredRemaining: number;
}) {
  const step = steps[index] || steps[steps.length - 1];
  const opts = intentOptions.length ? intentOptions : DEFAULT_INTENT_OPTIONS;
  const factOpts = currentFact?.options?.length
    ? currentFact.options
    : factFallbackOptions(currentFact?.text || '');
  const noteIndex = Math.max(0, steps.length - 1);
  const cookLabel = userNotesDraft.trim() ? '按这句出话术' : '没有，出话术';
  const selectedGoal = goalDraft.trim() || caseGoal;

  const goOpen = () => onJump(Math.min(openIndex, steps.length - 1));
  const goCook = () => {
    if (requiredRemaining > 0) goOpen();
    else onJump(noteIndex);
  };

  return (
    <div data-testid="confirmation-workbench" className="align-path-root">
      <div className="bubble" style={{ maxWidth: 620 }}>
        <MageAvatar mood="guide" size={36} className="sm" />
        <div>
          <div className="who" style={{ fontSize: 11, fontWeight: 800, color: 'var(--hi2)' }}>
            马哥
          </div>
          <p style={{ margin: 0, fontWeight: 600 }}>
            {step?.kind === 'goal'
              ? caseGoal
                ? '目标可以改。改完继续走剩下的，或直接出话术。'
                : '先对齐方向。选项是捷径，说人话也行。'
              : step?.kind === 'fact'
                ? '点最接近的，或在底栏说一句，或在右侧直接改这条依据。'
                : requiredRemaining
                  ? `还差 ${requiredRemaining} 项必须确认，确认完就能出话术。`
                  : '必须项齐了。补一句可跳过，不挡你拿话术。'}
          </p>
        </div>
      </div>

      <div className="align-path-bar" aria-label="对齐路径">
        {steps.map((s, i) => (
          <span key={`${s.kind}-${s.index ?? i}`}>
            {i > 0 && <span className="align-path-sep">→</span>}
            <button
              type="button"
              className={
                i === index
                  ? 'align-path-step on'
                  : i < index || (s.kind === 'goal' && Boolean(caseGoal)) || (s.kind === 'fact' && i < openIndex)
                    ? 'align-path-step done'
                    : 'align-path-step'
              }
              onClick={() => onJump(i)}
            >
              {alignStepLabel(s)}
            </button>
          </span>
        ))}
        <span className="align-path-sep">→</span>
        <button
          type="button"
          className={index === noteIndex && requiredRemaining === 0 ? 'align-path-step on' : 'align-path-step'}
          onClick={goCook}
        >
          出话术
        </button>
      </div>

      {talk.length > 0 && (
        <div className="talk-thread" data-testid="align-talk">
          {talk.map((t, i) => (
            <div key={i} className={`talk-turn ${t.who}`}>
              {t.who === 'mage' && <MageAvatar mood="idle" size={28} className="sm" />}
              <div className="talk-said">{t.text}</div>
            </div>
          ))}
        </div>
      )}

      {step?.kind !== 'goal' && caseGoal && (
        <p className="goal-line">
          已对齐：<b>{caseGoal}</b>
          <button type="button" className="btn ghost sm" onClick={() => onJump(0)}>
            改目标
          </button>
        </p>
      )}

      {step?.kind === 'goal' && (
        <div className="qcard">
          <h2>{step.title}</h2>
          <p className="help">{step.help}</p>
          {caseGoal && (
            <p className="goal-line" style={{ marginBottom: 10 }}>
              当前：<b>{caseGoal}</b>
            </p>
          )}
          <div className="opts">
            {opts.map((opt) => (
              <button
                key={opt}
                type="button"
                className={selectedGoal === opt ? 'opt on' : 'opt'}
                disabled={busy}
                onClick={() => onPickGoal(opt)}
              >
                {opt}
              </button>
            ))}
          </div>
          <div className="confirmation-custom" style={{ marginTop: 10 }}>
            <input
              value={opts.includes(goalDraft) ? '' : goalDraft}
              onChange={(e) => setGoalDraft(e.target.value)}
              placeholder="都不是？补一句你的底线…"
              disabled={busy}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && goalDraft.trim() && !busy) {
                  e.preventDefault();
                  onPickGoal(goalDraft);
                }
              }}
            />
            <Btn
              size="sm"
              variant="primary"
              disabled={busy || !goalDraft.trim()}
              onClick={() => onPickGoal(goalDraft)}
            >
              用这个目标
            </Btn>
          </div>
          {caseGoal && requiredRemaining === 0 && (
            <div className="foot-cta">
              <span className="remain ok">必须项齐了</span>
              <Btn variant="primary" disabled={busy} onClick={onGenerateAdvice}>
                目标不用改，出话术
              </Btn>
            </div>
          )}
        </div>
      )}

      {step?.kind === 'fact' && currentFact && (
        <div className="qcard" id={`confirm-fact-${step.index}`}>
          <h2>{step.title}</h2>
          <p className="help">{step.help}</p>
          <div className="opts">
            {factOpts.map((opt) => (
              <button
                key={opt}
                type="button"
                className={factDraft === opt ? 'opt on' : 'opt'}
                disabled={busy}
                onClick={() => {
                  setFactDraft(opt);
                  onConfirmFact(opt);
                }}
              >
                {opt}
              </button>
            ))}
          </div>
          <div className="confirmation-custom" style={{ marginTop: 10 }}>
            <input
              value={factOpts.includes(factDraft) ? '' : factDraft}
              onChange={(e) => setFactDraft(e.target.value)}
              placeholder="没有合适选项，补一句…"
              disabled={busy}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && factDraft.trim() && !busy) {
                  e.preventDefault();
                  onConfirmFact(factDraft);
                }
              }}
            />
            <Btn
              size="sm"
              variant="primary"
              disabled={busy || !factDraft.trim()}
              onClick={() => onConfirmFact(factDraft)}
            >
              确认这一项
            </Btn>
          </div>
        </div>
      )}

      {step?.kind === 'fact' && !currentFact && (
        <div className="qcard">
          <h2>这项已经不在待确认里了</h2>
          <p className="help">可能刚在右侧改过。去当前要确认的那一步，或出话术。</p>
          <div className="foot-cta">
            <Btn size="sm" onClick={goOpen}>
              去当前项
            </Btn>
          </div>
        </div>
      )}

      {step?.kind === 'note' && (
        <div className="qcard">
          <h2>{step.title}</h2>
          <p className="help">{step.help}</p>
          <textarea
            rows={2}
            value={userNotesDraft}
            onChange={(e) => setUserNotesDraft(e.target.value)}
            placeholder="例如：别叫得太肉麻；今晚不能承诺加班…"
            disabled={busy}
          />
          <div className="foot-cta">
            <span className={requiredRemaining ? 'remain' : 'remain ok'}>
              {requiredRemaining ? `还差 ${requiredRemaining} 项必须确认` : '必须项齐了'}
            </span>
            <div className="row-actions" style={{ marginTop: 0 }}>
              {index > 0 && (
                <Btn size="sm" disabled={busy} onClick={() => onJump(index - 1)}>
                  上一步
                </Btn>
              )}
              {requiredRemaining > 0 && (
                <Btn size="sm" disabled={busy} onClick={goOpen}>
                  去确认剩下的
                </Btn>
              )}
              {userNotesDraft.trim() && (
                <Btn size="sm" disabled={busy} onClick={onSaveNote}>
                  先记下
                </Btn>
              )}
              <Btn
                variant="primary"
                disabled={busy || requiredRemaining > 0}
                onClick={onGenerateAdvice}
              >
                {cookLabel}
              </Btn>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
