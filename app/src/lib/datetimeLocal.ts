/**
 * datetime-local 与 ISO 的本地时区互转（禁止 toISOString().slice 再当本地）。
 */

/** Date → `YYYY-MM-DDTHH:mm`（本地墙钟） */
export function formatDatetimeLocal(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const h = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day}T${h}:${min}`;
}

/** ISO/任意可 parse 字符串 → datetime-local 本地墙钟 */
export function isoToDatetimeLocal(iso: string): string {
  if (!iso) return formatDatetimeLocal(new Date());
  const t = Date.parse(iso);
  if (Number.isNaN(t)) {
    // 已是 datetime-local 形态
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(iso)) return iso.slice(0, 16);
    return formatDatetimeLocal(new Date());
  }
  return formatDatetimeLocal(new Date(t));
}

/**
 * datetime-local 值按**本地**年月日时分解为 Date，再 toISOString 出 RFC3339 UTC。
 * 不用 `new Date(localString)` 的实现依赖差异。
 */
export function datetimeLocalToIso(local: string): string {
  if (!local || !local.trim()) return new Date().toISOString();
  const m = local
    .trim()
    .match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) {
    const d = new Date(local);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
    return new Date().toISOString();
  }
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  const day = Number(m[3]);
  const h = Number(m[4]);
  const min = Number(m[5]);
  const sec = m[6] ? Number(m[6]) : 0;
  const d = new Date(y, mo, day, h, min, sec, 0);
  return d.toISOString();
}
