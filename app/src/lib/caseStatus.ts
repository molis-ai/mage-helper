/**
 * 拆局后是否可自动「给方案」。
 * 仅 need_action：有 goal 但 need_input / need_intent 不得抢跑。
 */
export function canAutoGenerateAdvice(
  status: string | null | undefined,
): boolean {
  return status === 'need_action';
}

/** 需要用户在工作台确认（意图或补充） */
export function needsUserConfirm(
  status: string | null | undefined,
): boolean {
  return status === 'need_intent' || status === 'need_input';
}
