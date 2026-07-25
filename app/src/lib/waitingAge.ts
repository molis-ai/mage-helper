/**
 * 今日「等回应」时长标签（与后端 domain::format_waiting_age_label 对齐的前端纯函数）
 * 后端已在 dashboard.waitingStaleIds 标记过久；此函数供 UI 展示小时文案。
 */

export const WAITING_STALE_HOURS = 24;

export function waitingAgeHours(
  updatedAt: string | undefined | null,
  nowMs: number = Date.now(),
): number | null {
  if (!updatedAt) return null;
  const t = Date.parse(updatedAt);
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.floor((nowMs - t) / 3_600_000));
}

export function isWaitingStale(hours: number | null): boolean {
  return hours !== null && hours >= WAITING_STALE_HOURS;
}

export function formatWaitingAgeLabel(hours: number | null): string {
  if (hours === null) return '等待中';
  if (hours < 1) return '刚发出';
  if (hours < WAITING_STALE_HOURS) return `已等 ${hours} 小时`;
  if (hours < 48) return '等了较久 · 可跟进';
  return `已等约 ${Math.max(2, Math.floor(hours / 24))} 天 · 建议贴回复`;
}
