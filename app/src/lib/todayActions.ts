/**
 * 今天页主清单：状态 → 主动作文案（与 domain::primary_action_for_status 对齐）。
 * 主清单数据以 dashboard.priorityActions 为准；本模块供 UI 兜底与 pure-lib 检查。
 */
import type { Case, TodayPriorityAction } from './types';

export const TODAY_PRIMARY_MAX = 3;

export function primaryActionLabelForStatus(
  status: string | null | undefined,
  hasCalendar = false,
): { label: string; kind: string } {
  switch (status) {
    case 'need_input':
      return { label: '补关键信息', kind: 'need_input' };
    case 'need_intent':
      return { label: '确认意图', kind: 'need_intent' };
    case 'need_action':
      return hasCalendar
        ? { label: '会前准备', kind: 'meeting' }
        : { label: '出可抄方案', kind: 'need_action' };
    case 'analyzing':
      return { label: '继续拆局', kind: 'analyzing' };
    case 'draft':
      return hasCalendar
        ? { label: '会前准备', kind: 'meeting' }
        : { label: '继续处理', kind: 'draft' };
    case 'waiting':
      return { label: '跟进回应', kind: 'followup' };
    case 'resolved':
    case 'abandoned':
      return { label: '查看沉淀', kind: 'done' };
    default:
      return { label: '打开事情', kind: 'open' };
  }
}

/** 从 case 列表构造主清单（前端兜底；正常路径用后端 priorityActions） */
export function buildPrimaryActionsFromCases(
  actionQueue: Case[],
  max = TODAY_PRIMARY_MAX,
): TodayPriorityAction[] {
  const cap = Math.min(Math.max(max, 1), TODAY_PRIMARY_MAX);
  const out: TodayPriorityAction[] = [];
  for (const c of actionQueue) {
    if (out.length >= cap) break;
    if (c.status === 'waiting' || c.status === 'resolved' || c.status === 'abandoned') {
      continue;
    }
    const hasCal = Boolean(c.calendarEventId);
    const { label, kind } = primaryActionLabelForStatus(c.status, hasCal);
    out.push({
      caseId: c.id,
      title: c.title || '未命名事情',
      status: c.status,
      goal: c.goal || '',
      actionLabel: label,
      actionKind: kind,
      source: hasCal ? 'meeting' : 'case',
      hint: '',
    });
  }
  return out;
}

/** 消费 dashboard：优先后端合成，否则用 actionQueue 兜底 */
export function resolveTodayPrimaryActions(dash: {
  priorityActions?: TodayPriorityAction[] | null;
  actionQueue?: Case[] | null;
} | null | undefined): TodayPriorityAction[] {
  const fromBe = dash?.priorityActions;
  if (fromBe && fromBe.length > 0) {
    return fromBe.slice(0, TODAY_PRIMARY_MAX);
  }
  return buildPrimaryActionsFromCases(dash?.actionQueue || [], TODAY_PRIMARY_MAX);
}
