import { missingFactIndexes } from './workbenchChapter';

/**
 * 拆局后状态闸门：主窗救个急 / 工作台 / 桌宠共用，避免三处硬编码 status 字符串。
 *
 * - need_input / need_intent：等用户确认（主窗进工作台；桌宠可内嵌补全）
 * - auto_advice：仅 need_action 且无待确认事实时可自动出方案
 * - passthrough：其它状态不抢跑出方案
 */

export type AnalyzeGate =
  | 'need_input'
  | 'need_intent'
  | 'auto_advice'
  | 'passthrough';

/** 拆局后是否可自动「给方案」。仅 need_action。 */
export function canAutoGenerateAdvice(
  status: string | null | undefined,
): boolean {
  return status === 'need_action';
}

/** 需要用户确认（意图或补充）——主窗禁止因已有 goal 抢跑 */
export function needsUserConfirm(
  status: string | null | undefined,
): boolean {
  return status === 'need_intent' || status === 'need_input';
}

/**
 * 统一解读 analyze 后的 case。
 * needsIntent && 无 goal 视为待确认意图（桌宠/主窗对齐）。
 * 有待确认事实时，即使 status 已是 need_action 也不自动出方案。
 */
export function analyzeGate(c: {
  status?: string | null;
  goal?: string | null;
  needsIntent?: boolean;
  facts?: { status: string }[] | null;
}): AnalyzeGate {
  const status = c.status || '';
  if (status === 'waiting' || status === 'resolved' || status === 'abandoned') {
    return 'passthrough';
  }
  if (status === 'need_input' || missingFactIndexes(c.facts).length > 0) {
    return 'need_input';
  }
  if (status === 'need_intent' || (Boolean(c.needsIntent) && !(c.goal || '').trim())) {
    return 'need_intent';
  }
  if (canAutoGenerateAdvice(status)) return 'auto_advice';
  return 'passthrough';
}

/** 拆局后是否应自动给方案（闸门 + 无待确认事实） */
export function shouldAutoGenerateAdvice(c: {
  status?: string | null;
  goal?: string | null;
  needsIntent?: boolean;
  facts?: { status: string }[] | null;
}): boolean {
  return analyzeGate(c) === 'auto_advice';
}
