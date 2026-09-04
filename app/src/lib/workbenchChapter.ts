/**
 * 工作台章节与对齐路径（纯函数，与 hifi 动线对齐）。
 */
import { factQuestion } from './factUi';

export type WorkbenchChapter = 'align' | 'act' | 'follow' | 'closed';

export type AlignStepKind = 'goal' | 'fact' | 'note';

export type AlignStep = {
  kind: AlignStepKind;
  title: string;
  help: string;
  /** facts[] 下标，仅 fact 步 */
  index?: number;
};

export type CaseLike = {
  status?: string | null;
  goal?: string | null;
  needsIntent?: boolean;
  facts?: { status: string; text: string; options?: string[] }[] | null;
  advice?: { speech?: string | null } | null;
};

export function needsGoalStep(c: CaseLike): boolean {
  const goal = (c.goal || '').trim();
  return !goal || Boolean(c.needsIntent) || c.status === 'need_intent';
}

/** 会挡住出话术的事实状态（含模型偶发的 unknown/todo） */
export function isBlockingFactStatus(status: string | null | undefined): boolean {
  const s = (status || '').trim().toLowerCase();
  return s === 'missing' || s === 'unknown' || s === 'todo' || s === 'pending';
}

export function missingFactIndexes(
  facts: { status: string }[] | null | undefined,
): number[] {
  return (facts || [])
    .map((f, i) => (isBlockingFactStatus(f.status) ? i : -1))
    .filter((i) => i >= 0);
}

export function requiredAlignRemaining(c: CaseLike): number {
  return (needsGoalStep(c) ? 1 : 0) + missingFactIndexes(c.facts).length;
}

export function workbenchChapter(c: CaseLike): WorkbenchChapter {
  const status = c.status || '';
  if (status === 'resolved' || status === 'abandoned') return 'closed';
  if (status === 'waiting') return 'follow';
  const speech = (c.advice?.speech || '').trim();
  if (status === 'need_action' && speech) return 'act';
  if (
    status === 'need_input' ||
    status === 'need_intent' ||
    status === 'analyzing' ||
    status === 'draft'
  ) {
    return 'align';
  }
  if (!speech) return 'align';
  return 'act';
}

export function buildAlignPath(c: CaseLike): AlignStep[] {
  const steps: AlignStep[] = [
    {
      kind: 'goal',
      title: '你这次最想保住什么？',
      help: '点一个，或在底栏用自己的话说。方向不同，后面是两套话。已选过的也可以回来改。',
    },
  ];
  for (const i of missingFactIndexes(c.facts)) {
    const f = c.facts![i];
    steps.push({
      kind: 'fact',
      index: i,
      title: factQuestion(f.text),
      help: '点最接近的；没有合适的就在底栏说一句，或在右侧直接改这条依据。',
    });
  }
  steps.push({
    kind: 'note',
    title: '还有要补的吗？',
    help: '底线、称呼、今晚绝对不能写进去的话。没有就出话术。',
  });
  return steps;
}

/** 路径条短标签，避免长事实句把动线撑断 */
export function alignStepLabel(s: AlignStep): string {
  if (s.kind === 'goal') return '保住什么';
  if (s.kind === 'note') return '补一句';
  const t = (s.title || '').replace(/[？?]+$/g, '').trim();
  if (!t) return '事实';
  return t.length <= 8 ? t : `${t.slice(0, 8)}…`;
}

/**
 * 展示用章节：缺必须项时拉回对齐；waiting/closed 不被覆盖打乱。
 * override 只用于「改对齐 / 回看可抄」这类显式跳转。
 */
export function resolveWorkbenchChapter(
  c: CaseLike,
  override: WorkbenchChapter | null,
): WorkbenchChapter {
  const derived = workbenchChapter(c);
  if (derived === 'closed') return 'closed';
  if (requiredAlignRemaining(c) > 0 && derived !== 'follow') return 'align';
  if (override === 'align') return 'align';
  if (override === 'act') {
    return (c.advice?.speech || '').trim() ? 'act' : derived;
  }
  if (override === 'follow' && (c.status === 'waiting' || derived === 'follow')) {
    return 'follow';
  }
  return derived;
}

/** 第一个未完成的必须步；必须项齐了则落在「补一句」 */
export function firstOpenAlignIndex(c: CaseLike, steps: AlignStep[]): number {
  const i = steps.findIndex((s) => {
    if (s.kind === 'goal') return needsGoalStep(c);
    if (s.kind === 'fact') return c.facts?.[s.index ?? -1]?.status === 'missing';
    return false;
  });
  return i < 0 ? Math.max(0, steps.length - 1) : i;
}

export function factStatusLabel(status: string): string {
  if (status === 'confirmed' || status === 'ok') return '已确认';
  if (isBlockingFactStatus(status)) return '待确认';
  return '推测';
}

export function factStatusTone(status: string): 'confirmed' | 'missing' | 'guessed' {
  if (status === 'confirmed' || status === 'ok') return 'confirmed';
  if (isBlockingFactStatus(status)) return 'missing';
  return 'guessed';
}
