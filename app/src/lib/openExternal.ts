/** 打开外链：优先 Tauri opener，失败则 window.open，再失败可复制 */

export async function openExternalUrl(url: string): Promise<{ ok: boolean; method: string; error?: string }> {
  const u = url.trim();
  if (!u.startsWith('http://') && !u.startsWith('https://')) {
    return { ok: false, method: 'none', error: '非法链接' };
  }
  try {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(u);
    return { ok: true, method: 'tauri-opener' };
  } catch {
    try {
      const w = window.open(u, '_blank', 'noopener,noreferrer');
      if (w) return { ok: true, method: 'window.open' };
    } catch {
      /* fall through */
    }
  }
  try {
    await navigator.clipboard.writeText(u);
    return { ok: false, method: 'clipboard', error: '无法直接打开，链接已复制到剪贴板' };
  } catch (e) {
    return { ok: false, method: 'none', error: String(e) };
  }
}
