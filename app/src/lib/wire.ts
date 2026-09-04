/**
 * IPC 线格式：后端 serde camelCase 为正式字段。
 * 读值时仍兼容偶发 snake_case，避免调用点到处写 `a || b`。
 */

type Dict = Record<string, unknown>;

function snakeOf(camel: string): string {
  return camel.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`);
}

export function wirePick(
  obj: object | null | undefined,
  camel: string,
): unknown {
  if (!obj) return undefined;
  const o = obj as Dict;
  const a = o[camel];
  if (a !== undefined && a !== null && a !== '') return a;
  return o[snakeOf(camel)];
}

export function wireStr(obj: object | null | undefined, camel: string): string {
  const v = wirePick(obj, camel);
  return typeof v === 'string' ? v : v == null ? '' : String(v);
}

export function wireBool(obj: object | null | undefined, camel: string): boolean {
  return !!wirePick(obj, camel);
}

/** 区分「没给」和「显式 false」 */
export function wireOptBool(
  obj: object | null | undefined,
  camel: string,
): boolean | undefined {
  const v = wirePick(obj, camel);
  if (v === undefined || v === null || v === '') return undefined;
  return !!v;
}
