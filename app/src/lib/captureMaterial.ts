/** 拖放 / 粘贴 → 材料 payload 或救个急 prefill（纯函数） */

import type { Material } from './types';

/** 粘贴短文本不拦截（留给输入框）；多行或较长视为「大块捕获」 */
export const CAPTURE_MIN_CHARS = 48;

export type CaptureSource = 'paste' | 'drop' | 'file';

export type CaptureDisposition =
  | { action: 'ignore'; reason: string }
  | { action: 'add_material'; material: Material }
  | { action: 'rescue_prefill'; prefill: string; material?: Material };

export function shouldCaptureText(text: string): boolean {
  const t = text.replace(/\r\n/g, '\n').trim();
  if (!t) return false;
  if (t.includes('\n')) return t.length >= 12;
  return t.length >= CAPTURE_MIN_CHARS;
}

/** 生成可交给 addCaseMaterial / createRescueCase 的材料 */
export function materialFromCapturedText(
  text: string,
  source: CaptureSource,
  id?: string,
): Material {
  const raw = text.replace(/\r\n/g, '\n').trim();
  const kind = source === 'file' ? 'file' : source === 'drop' ? 'drop' : 'paste';
  return {
    id: id || `mat-cap-${Date.now()}`,
    kind,
    raw,
    parsed: `capture:${source}`,
    localOnly: true,
  };
}

/**
 * 有 caseId → 加材料；无 case → 救个急 prefill（同文也附 material 供创建时写入）。
 */
export function dispositionForCapture(
  text: string,
  source: CaptureSource,
  caseId: string | null | undefined,
  idFactory?: () => string,
): CaptureDisposition {
  if (!shouldCaptureText(text)) {
    return { action: 'ignore', reason: 'too_short' };
  }
  const mat = materialFromCapturedText(text, source, idFactory?.());
  if (caseId && caseId.trim()) {
    return { action: 'add_material', material: mat };
  }
  return { action: 'rescue_prefill', prefill: mat.raw, material: mat };
}

/** 从 DataTransfer 抽文本：优先 text/plain，再读 .txt/.md/.csv 等文本文件 */
export async function extractTextFromDataTransfer(
  dt: DataTransfer | null,
): Promise<{ text: string; source: CaptureSource } | null> {
  if (!dt) return null;
  const plain = dt.getData('text/plain');
  if (plain && plain.trim()) {
    return { text: plain, source: 'drop' };
  }
  const files = dt.files;
  if (!files || files.length === 0) return null;
  const file = files[0];
  const name = (file.name || '').toLowerCase();
  const type = (file.type || '').toLowerCase();
  const looksText =
    type.startsWith('text/') ||
    type === 'application/json' ||
    /\.(txt|md|markdown|csv|log|json|html|htm|xml|yml|yaml)$/i.test(name);
  if (!looksText) return null;
  try {
    const text = await file.text();
    if (!text.trim()) return null;
    return { text, source: 'file' };
  } catch {
    return null;
  }
}
