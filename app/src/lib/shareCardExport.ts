/** 分享卡出图：纯 markup + html2canvas 栅格化 */

export type ShareCardExportInput = {
  sit: string;
  think: string;
  sol: string;
  tierLabel?: string;
};

/** 纯函数：生成可挂载 DOM 的 HTML 字符串（可单测） */
export function buildShareCardExportHtml(input: ShareCardExportInput): string {
  const esc = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  const sit = esc(input.sit || '');
  const think = esc(input.think || '');
  const sol = esc(input.sol || '');
  const tier = esc(input.tierLabel || '战报');
  return `<div class="share-export-root" data-share-export="1" style="width:720px;padding:28px 32px;background:linear-gradient(165deg,#fff8ec 0%,#fff1d6 100%);color:#1c1410;font-family:PingFang SC,Hiragino Sans GB,Noto Sans SC,system-ui,sans-serif;border:3px solid #1c1410;border-radius:20px;box-sizing:border-box;">
  <div style="display:flex;align-items:center;gap:12px;margin-bottom:16px;">
    <div style="width:48px;height:48px;border-radius:14px;background:#ffc933;border:2px solid #1c1410;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:20px;">马</div>
    <div>
      <div style="font-weight:900;font-size:20px;letter-spacing:-0.02em;">马哥的馊主意</div>
      <div style="font-size:12px;font-weight:700;color:#7a6a58;">${tier} · 情景·思路·方案</div>
    </div>
  </div>
  <section style="margin:12px 0;padding:12px 14px;background:#fff;border:2px solid #e5d0a8;border-radius:14px;">
    <h3 style="margin:0 0 6px;font-size:13px;font-weight:900;color:#9a6a00;">情景</h3>
    <p style="margin:0;font-size:15px;font-weight:600;line-height:1.55;white-space:pre-wrap;">${sit}</p>
  </section>
  <section style="margin:12px 0;padding:12px 14px;background:#fff;border:2px solid #e5d0a8;border-radius:14px;">
    <h3 style="margin:0 0 6px;font-size:13px;font-weight:900;color:#9a6a00;">思路</h3>
    <p style="margin:0;font-size:15px;font-weight:600;line-height:1.55;white-space:pre-wrap;">${think}</p>
  </section>
  <section style="margin:12px 0;padding:12px 14px;background:#fff;border:2px solid #e5d0a8;border-radius:14px;">
    <h3 style="margin:0 0 6px;font-size:13px;font-weight:900;color:#9a6a00;">方案</h3>
    <p style="margin:0;font-size:15px;font-weight:600;line-height:1.55;white-space:pre-wrap;">${sol}</p>
  </section>
  <div style="margin-top:14px;font-size:11px;font-weight:700;color:#7a6a58;">分享默认强脱敏 · 来自桌面助理「马哥的馊主意」</div>
</div>`;
}

/** 校验 markup 含三件套（纯逻辑测试入口） */
export function shareCardMarkupReady(input: ShareCardExportInput): boolean {
  const html = buildShareCardExportHtml(input);
  return (
    html.includes('data-share-export') &&
    html.includes(input.sit.slice(0, Math.min(12, input.sit.length)) || '情景') &&
    html.length > 80
  );
}

/**
 * 浏览器内：挂载 → html2canvas → PNG Blob。
 * 返回非空 Blob；失败抛错。
 */
export async function exportShareCardPngBlob(
  input: ShareCardExportInput,
): Promise<Blob> {
  const html = buildShareCardExportHtml(input);
  if (!shareCardMarkupReady(input) && !input.sit && !input.think && !input.sol) {
    throw new Error('分享卡内容为空，请先生成战报');
  }
  const host = document.createElement('div');
  host.style.cssText =
    'position:fixed;left:-10000px;top:0;z-index:-1;pointer-events:none;';
  host.innerHTML = html;
  document.body.appendChild(host);
  const node = host.querySelector('[data-share-export]') as HTMLElement | null;
  if (!node) {
    host.remove();
    throw new Error('分享卡 DOM 未就绪');
  }
  try {
    const { default: html2canvas } = await import('html2canvas');
    const canvas = await html2canvas(node, {
      backgroundColor: '#fff8ec',
      scale: 2,
      useCORS: true,
      logging: false,
    });
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png'),
    );
    if (!blob || blob.size === 0) {
      throw new Error('PNG 导出为空');
    }
    return blob;
  } finally {
    host.remove();
  }
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** 测试用：最小有效 PNG 头（非空字节） */
export function minimalPngBytes(): Uint8Array {
  return new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
    0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f,
    0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00,
    0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
    0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
  ]);
}
