import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const r = spawnSync(
  'npx',
  [
    '--yes',
    'tsx',
    '-e',
    `
import assert from 'node:assert/strict';
import {
  IM_ADAPTER_GUIDES,
  IM_EXTERNAL_URLS,
  adapterHasExternalLinks,
  feishuGuideCoversRequiredTopics,
  slackGuideCoversRequiredTopics,
  guideForAdapter,
  imStatusBadge,
  FEISHU_CUSTOM_BOT_WARNING,
} from './src/lib/imSetupGuide.ts';

assert.ok(feishuGuideCoversRequiredTopics());
assert.ok(slackGuideCoversRequiredTopics());
assert.ok(adapterHasExternalLinks('feishu'));
assert.ok(adapterHasExternalLinks('telegram'));
assert.ok(adapterHasExternalLinks('slack'));
assert.equal(adapterHasExternalLinks('forward'), false);
assert.ok(Object.keys(IM_ADAPTER_GUIDES).includes('slack'));

const fs = guideForAdapter('feishu');
assert.ok(fs.steps.some(s => s.externalUrl?.includes('open.feishu.cn')));
assert.ok(fs.steps.some(s => (s.title+s.body).includes('im.message.receive_v1')));
assert.ok(FEISHU_CUSTOM_BOT_WARNING.includes('自定义机器人'));
assert.ok(FEISHU_CUSTOM_BOT_WARNING.includes('不能'));

const tg = guideForAdapter('telegram');
assert.ok(tg.steps.some(s => s.externalUrl?.includes('t.me/BotFather') || s.externalUrl?.includes('telegram')));

assert.equal(imStatusBadge({ enabled: false }, 'feishu').includes('未启用'), true);
assert.equal(imStatusBadge({ enabled: true, hasFeishuCreds: false }, 'feishu').includes('尚未'), true);
assert.equal(imStatusBadge({ enabled: true, hasFeishuCreds: true }, 'feishu').includes('已存'), true);
assert.equal(imStatusBadge({ enabled: true, hasToken: true }, 'telegram').includes('Token'), true);

assert.ok(IM_EXTERNAL_URLS.feishuConsole.startsWith('https://'));
assert.ok(Object.keys(IM_ADAPTER_GUIDES).includes('feishu'));
console.log('im-setup-guide OK', fs.steps.length, 'feishu steps');
`,
  ],
  { cwd: appRoot, encoding: 'utf8' },
);
process.stdout.write(r.stdout || '');
process.stderr.write(r.stderr || '');
process.exit(r.status || 0);
