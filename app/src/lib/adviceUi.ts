/**
 * 可抄话 vs 策略 展示：禁止把同一段独白同时塞进两栏。
 */

export type AdviceLike = {
  judge?: string;
  speech?: string;
  steps?: string[];
  caution?: string;
  branches?: string[];
};

function similar(a: string, b: string): boolean {
  const x = a.trim();
  const y = b.trim();
  if (!x || !y) return false;
  if (x === y) return true;
  const head = [...x].slice(0, 36).join('');
  return head.length > 0 && (y.startsWith(head) || x.startsWith([...y].slice(0, 36).join('')));
}

/** 可抄话：仅 speech */
export function speechForUi(a: AdviceLike | null | undefined): string {
  return (a?.speech || '').trim();
}

/** 判断栏：与可抄话重复时不展示，避免两栏同一段独白 */
export function judgeForUi(a: AdviceLike | null | undefined): string {
  if (!a) return '';
  const speech = speechForUi(a);
  const judge = (a.judge || '').trim();
  if (!judge || similar(judge, speech)) return '';
  return judge;
}

/**
 * 策略建议：judge（若与 speech 不同）+ steps + caution
 * 不整段复读可抄话。
 */
export function strategyForUi(a: AdviceLike | null | undefined): string {
  if (!a) return '';
  const speech = speechForUi(a);
  const parts: string[] = [];
  const judge = judgeForUi(a);
  if (judge) parts.push(judge);
  const steps = a.steps || [];
  steps.forEach((s, i) => {
    const t = (s || '').trim();
    if (!t || similar(t, speech)) return;
    parts.push(`${i + 1}. ${t}`);
  });
  const caution = (a.caution || '').trim();
  if (caution && !similar(caution, speech)) {
    parts.push(`注意：${caution}`);
  }
  if (parts.length === 0) {
    return '策略：先确认对方要什么，再发可抄话；约好下一次同步点。';
  }
  return parts.join('\n');
}
