import type { Fact } from '../../lib/types';
import { Btn } from '../../components/ui';
import { factFallbackOptions, factQuestion } from '../../lib/factUi';

export const DEFAULT_INTENT_OPTIONS = [
  '两件都做，帮我排先后',
  '保住核心目标，其他可以降级',
  '我不想接这件事',
  '先比较不同选择',
];

export { factFallbackOptions, factQuestion };

export function CaseConfirmPanel({
  isIntent,
  requiredRemaining,
  confirmationProgress,
  needsGoalConfirmation,
  intentOptions,
  goalDraft,
  setGoalDraft,
  pickIntent,
  busy,
  missingFacts,
  factAnswerDrafts,
  setFactAnswerDrafts,
  confirmFactAnswer,
  hasAdvice,
  caseGoal,
  generateFromConfirmation,
}: {
  isIntent: boolean;
  requiredRemaining: number;
  confirmationProgress: number;
  needsGoalConfirmation: boolean;
  intentOptions: string[];
  goalDraft: string;
  setGoalDraft: (v: string) => void;
  pickIntent: (v: string) => void;
  busy: boolean;
  missingFacts: { fact: Fact; index: number }[];
  factAnswerDrafts: Record<number, string>;
  setFactAnswerDrafts: (fn: (prev: Record<number, string>) => Record<number, string>) => void;
  confirmFactAnswer: (index: number, draft: string) => void;
  hasAdvice: boolean;
  caseGoal: string;
  generateFromConfirmation: () => void;
}) {
  return (
    <section className="confirmation-panel" data-testid="confirmation-workbench">
      <div className="confirmation-head">
        <div>
          <div className="confirmation-kicker">先把这件事对齐</div>
          <h2>需要你确认</h2>
          <p>
            {isIntent
              ? '我知道事情发生了什么，但你想保住什么还不明确。点一个最接近的，后面的方案和话术会完全不同。'
              : '右边卡片里的待确认信息，我先搬到这里。大多数直接点选，只有没有合适答案时才需要输入。'}
          </p>
        </div>
        <span className={requiredRemaining ? 'confirmation-count pending' : 'confirmation-count done'}>
          {requiredRemaining ? `还差 ${requiredRemaining} 项` : '已对齐'}
        </span>
      </div>

      <div className="confirmation-progress" aria-hidden="true">
        <span
          style={{
            width: `${Math.max(8, Math.min(100, confirmationProgress))}%`,
          }}
        />
      </div>

      {needsGoalConfirmation && (
        <div className="confirmation-item" id="confirm-goal">
          <div className="confirmation-item-meta">
            <span className="confirmation-index">目标</span>
            <span className="confirmation-required">必须确认</span>
          </div>
          <h3>你这次最想保住什么？</h3>
          <p className="confirmation-help">这会决定马哥是帮你排先后、争取降级，还是准备拒绝边界。</p>
          <div className="confirmation-options">
            {intentOptions.map((opt) => (
              <button
                key={opt}
                type="button"
                className={goalDraft === opt ? 'confirm-option selected' : 'confirm-option'}
                disabled={busy}
                aria-pressed={goalDraft === opt}
                onClick={() => setGoalDraft(opt)}
              >
                {opt}
              </button>
            ))}
          </div>
          <div className="confirmation-custom">
            <input
              value={intentOptions.includes(goalDraft) ? '' : goalDraft}
              onChange={(e) => setGoalDraft(e.target.value)}
              placeholder="都不是？补一句你的底线或顾虑…"
              disabled={busy}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && goalDraft.trim() && !busy) {
                  e.preventDefault();
                  void pickIntent(goalDraft);
                }
              }}
            />
            <Btn
              size="sm"
              variant="primary"
              disabled={busy || !goalDraft.trim()}
              onClick={() => pickIntent(goalDraft)}
            >
              用这个目标
            </Btn>
          </div>
        </div>
      )}

      {missingFacts.map(({ fact, index }) => {
        const options = fact.options?.length ? fact.options : factFallbackOptions(fact.text);
        const draft = factAnswerDrafts[index] || '';
        return (
          <div className="confirmation-item" id={`confirm-fact-${index}`} key={`confirm-${index}`}>
            <div className="confirmation-item-meta">
              <span className="confirmation-index">事实 {index + 1}</span>
              <span className="confirmation-required">必须确认</span>
            </div>
            <h3>{factQuestion(fact.text)}</h3>
            <p className="confirmation-help">选一个最接近的；这条答案会同步更新右侧事实卡片。</p>
            <div className="confirmation-options">
              {options.map((option) => (
                <button
                  key={option}
                  type="button"
                  className={draft === option ? 'confirm-option selected' : 'confirm-option'}
                  disabled={busy}
                  aria-pressed={draft === option}
                  onClick={() => {
                    setFactAnswerDrafts((prev) => ({ ...prev, [index]: option }));
                  }}
                >
                  {option}
                </button>
              ))}
            </div>
            <div className="confirmation-custom">
              <input
                value={draft}
                onChange={(e) =>
                  setFactAnswerDrafts((prev) => ({ ...prev, [index]: e.target.value }))
                }
                placeholder="没有合适选项，补一句…"
                disabled={busy}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && draft.trim() && !busy) {
                    e.preventDefault();
                    void confirmFactAnswer(index, draft);
                  }
                }}
              />
              <Btn
                size="sm"
                variant="primary"
                disabled={busy || !draft.trim()}
                onClick={() => confirmFactAnswer(index, draft)}
              >
                确认这一项
              </Btn>
            </div>
          </div>
        );
      })}

      <div className="confirmation-footer">
        <span className="muted small">
          {requiredRemaining
            ? `还差 ${requiredRemaining} 项必须确认，完成后才会出最终方案。`
            : '信息已对齐，可以让马哥出最终方案。'}
        </span>
        {!hasAdvice && (
          <Btn
            variant="primary"
            disabled={busy || requiredRemaining > 0 || !(caseGoal || goalDraft).trim()}
            onClick={generateFromConfirmation}
          >
            确认完毕，出方案和话术
          </Btn>
        )}
      </div>
    </section>
  );
}
