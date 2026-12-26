// 在浏览器版上走一遍主动线。只验证界面和流程，微信自己的能力（分享菜单、键盘、授权）要真机试。
// CHROME=测试用 Chromium 路径 SHOTS=截图目录（可选） node scripts/ui-check.mjs
import assert from 'node:assert/strict';
import { createReadStream, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('../dist-h5/', import.meta.url));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png' };
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  const file = join(root, path === '/' ? 'index.html' : path);
  if (!file.startsWith(root) || !existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' });
  createReadStream(file).pipe(res);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}/`;

const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
const context = await browser.newContext({
  viewport: { width: 375, height: 760 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true,
  permissions: ['clipboard-read', 'clipboard-write'],
});
const page = await context.newPage();
page.setDefaultTimeout(5000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

let shot = 0;
async function snap(name) {
  await page.waitForTimeout(420);
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${String(++shot).padStart(2, '0')}-${name}.png`) });
}
/** Taro 会把打开过的页面都留在 DOM 里，只认最上面那页 */
const on = (selector, text) => page.locator(selector + ':visible', text ? { hasText: text } : undefined).last();
const clipboard = () => page.evaluate(() => navigator.clipboard.readText());

try {
  await page.goto(base);
  await on('.hero').waitFor();
  await snap('home');

  await on('.composer-field textarea').fill('快下班了，老板又让我顺手改一版');
  await on('.composer .btn-primary', '按「临时加活」想两句').waitFor();
  await snap('home-filled');
  await on('.composer .btn-primary').click();

  await on('.slip', '你看先保哪一件').waitFor();
  await snap('thread-draft');
  await on('.goal', '守住原排期').click();
  await page.waitForTimeout(400);
  await on('.chip', '短一点').click();
  await on('.slip', '这次没法插单').waitFor();
  await on('.chip', '自己改').click();
  await on('.sheet textarea').fill('我得先保原定交付，今晚真插不进来。');
  await snap('edit');
  await on('.sheet .btn-primary').click();
  await on('.dock .btn-primary', '复制这句').click();
  await on('.dock .btn-primary', '我发出去了').waitFor();
  assert.equal(await clipboard(), '我得先保原定交付，今晚真插不进来。');

  // 切去聊天再回来
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await on('.sheet-title', '发出去了吗').waitFor();
  await snap('sent');
  await on('.sheet .btn-primary', '发了').click();
  await on('.waiting-line', '刚发出').waitFor();
  await snap('waiting');

  await on('.dock .btn-primary', '对方回我了').click();
  await on('.sheet textarea').fill('那明早给我行不行');
  await on('.sheet .btn-primary').click();
  await on('.slip', '分担一部分').waitFor();
  await snap('follow-up');

  await page.goto(base + '#/pages/threads/index');
  await on('.item', '老板又让我').waitFor();
  await snap('threads');
  await on('.item').click();
  await on('.dock .btn', '不用回了').click();
  await on('.pick', '管用').click();
  await on('.closing-title', '管用').waitFor();
  await snap('closed');
  await on('.dock .btn-primary', '做张分享卡').click();
  await on('.card-image').waitFor();
  await snap('card');

  await on('.card-row .taro-switch, .card-row input').first().click().catch(() => undefined);
  await snap('card-hidden');

  await page.goto(base + '#/pages/play/index?s=3&o=1');
  await on('.goal.on', '约个明确时间').waitFor();
  await snap('play');
  await on('.link', '换成我自己的事').click();
  await on('.composer-tag', '消息没回').waitFor();

  // 没认出场景时先给通用回法，进去再换
  await on('.composer-tag .chip').click();
  await on('.composer-field textarea').fill('部门团建地点怎么选');
  await on('.composer .btn-primary', '帮我想两句').click();
  await on('.scene-line', '没认出').click();
  await on('.pick', '要做汇报').click();
  await on('.slip', '我按结果、风险').waitFor();
  await on('.dock .btn-primary').click();
  await on('.dock .btn-primary', '我发出去了').click();
  await on('.waiting-line').waitFor();

  // 首页贴进来的话可以直接接到等回应的事后面，写到一半的字重开还在
  await page.goto(base + '#/pages/home/index');
  await page.reload();
  await on('.paste', '粘贴').click();
  await page.waitForFunction(() => [...document.querySelectorAll('.composer-field textarea')].some((t) => t.value.startsWith('我按结果')));
  // 网页版的粘贴读的是 Taro 自己存的副本，这里换成对方的回复
  await on('.composer-field textarea').fill('就按这个。');
  await page.goto(base + '#/pages/ideas/index');
  await on('.idea').waitFor();
  await page.goto(base + '#/pages/home/index');
  await page.reload();
  await page.waitForFunction(() => [...document.querySelectorAll('.composer-field textarea')].some((t) => t.value === '就按这个。'));
  await on('.chip', '要做汇报的回复').click();
  await snap('home-join');
  await on('.composer .btn-primary', '接着想下一句').click();
  await on('.slip', '刚才确认的安排').waitFor();

  // 左滑删除
  await page.goto(base + '#/pages/threads/index');
  const item = on('.item', '部门团建');
  const box = await item.boundingBox();
  const cdp = await context.newCDPSession(page);
  const y = box.y + box.height / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 300, y }] });
  for (const x of [260, 220, 180]) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await on('.item.swiped').waitFor();
  await snap('threads-swiped');
  await on('.row-delete').click({ position: { x: 60, y: 30 } });
  await page.getByText('删掉', { exact: true }).last().click();
  await on('.item', '部门团建').waitFor({ state: 'detached' });

  await page.goto(base + '#/pages/ideas/index');
  await on('.chip', '对客户').click();
  assert.equal(await page.locator('.idea:visible').count(), 5);
  await snap('ideas');
  await on('.idea', '客户加需求').click();
  await on('.idea-head', '客户加需求').waitFor();
  await snap('idea');
  await page.goto(base + '#/pages/about/index');
  await snap('about');

  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(wide <= 0, '页面横向溢出 ' + wide);
  assert.deepEqual(errors, []);
  console.log('动线走通');
} catch (error) {
  await snap('failed').catch(() => undefined);
  console.error(errors);
  throw error;
} finally {
  await browser.close();
  server.close();
}
