// 标签栏图标的源稿。改完后运行：CHROME=测试用 Chromium 路径 node scripts/tab-icons.mjs
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const out = fileURLToPath(new URL('../src/assets/tab/', import.meta.url));
const shapes = {
  reply: '<path class="f" d="M12 15h57v38H39L25 66V53H12z"/><path d="M26 29h29M26 40h18"/>',
  follow: '<circle class="f" cx="40.5" cy="40.5" r="28"/><path d="M40.5 24v17l12 8"/>',
  idea: '<path class="f" d="M29 53c0-7-9-11-9-23a20.500 20.500 0 0 1 41 0c0 12-9 16-9 23z"/><path d="M31 62h19M35 70h11"/>',
};

const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
const page = await browser.newPage({ viewport: { width: 81, height: 81 } });
for (const [name, body] of Object.entries(shapes)) {
  for (const [suffix, stroke, fill] of [['', '#756552', 'none'], ['-on', '#1c1410', '#ffc933']]) {
    await page.setContent(`<style>body{margin:0}svg{display:block;fill:none;stroke:${stroke};stroke-width:5;stroke-linecap:round;stroke-linejoin:round}.f{fill:${fill}}</style><svg width="81" height="81">${body}</svg>`);
    await page.screenshot({ path: out + name + suffix + '.png', omitBackground: true });
  }
}
await browser.close();
