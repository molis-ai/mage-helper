/**
 * Pure-lib self checks (no vitest). Run: node scripts/check-pure-libs.mjs
 * Mirrors shipped logic in src/lib/*.ts — fails if algorithm drifts from expected behavior.
 * For TypeScript source of truth, also run after tsc build.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.join(__dirname, '..');

// Prefer tsx to load TS sources directly (shipped pure modules)
function loadWithTsx() {
  const r = spawnSync(
    'npx',
    [
      '--yes',
      'tsx',
      '-e',
      `
import assert from 'node:assert/strict';
import { filterCommandHits, scoreMatch } from './src/lib/commandSearch.ts';
import { shouldCaptureText, materialFromCapturedText, dispositionForCapture } from './src/lib/captureMaterial.ts';
import { busyStageLabel, isBusyVisible } from './src/lib/busyStage.ts';

assert.ok(scoreMatch('刘总', '刘总催进度') >= 50);
assert.ok(scoreMatch('凤凰', '凤凰项目', '目标') >= 50);

const hits = filterCommandHits('救', {
  cases: [{ id: 'c1', title: '刘总催进度', goal: '保住边界', status: 'need_action' }],
  persons: [{ id: 'p1', name: '刘总', roleHint: '老板' }],
  projects: [{ id: 'j1', name: '凤凰项目', goalOneLiner: '上线' }],
  ideas: [{ id: 'i1', title: '向上汇报', body: '结论风险资源', scene: '汇报' }],
});
assert.ok(hits.some(h => h.kind === 'action' && h.title.includes('救')));
const liu = filterCommandHits('刘总', {
  cases: [{ id: 'c1', title: '刘总催进度', goal: 'x' }],
  persons: [{ id: 'p1', name: '刘总', roleHint: '老板' }],
  projects: [],
  ideas: [],
});
assert.ok(liu.some(h => h.kind === 'person' && h.title === '刘总'));
assert.ok(liu.some(h => h.kind === 'case'));

assert.equal(shouldCaptureText('短'), false);
const long = '老板说这个需求必须本周做完，没有商量余地，你自己看着办吧，还要再补一截字数确保超过四十八个字符阈值。';
assert.ok(long.length >= 48, 'fixture len ' + long.length);
assert.equal(shouldCaptureText(long), true, 'long single-line should capture');
const mat = materialFromCapturedText(long, 'drop', 'mat-1');
assert.equal(mat.kind, 'drop');
assert.ok(mat.parsed.includes('capture:drop'));

const d1 = dispositionForCapture(long, 'paste', 'case-1', () => 'mat-x');
assert.equal(d1.action, 'add_material');
assert.equal(d1.material.id, 'mat-x');
const d2 = dispositionForCapture(long, 'paste', null, () => 'mat-y');
assert.equal(d2.action, 'rescue_prefill');
assert.ok(d2.prefill.includes('老板'));

assert.ok(busyStageLabel('analyze').includes('拆局'));
assert.ok(busyStageLabel('advice').includes('方案'));
assert.equal(busyStageLabel('idle'), '');
assert.equal(isBusyVisible('analyze'), true);
assert.equal(isBusyVisible('idle'), false);
console.log('pure-lib checks OK');
`,
    ],
    { cwd: appRoot, encoding: 'utf8' },
  );
  return r;
}

const result = loadWithTsx();
process.stdout.write(result.stdout || '');
process.stderr.write(result.stderr || '');
if (result.status !== 0) {
  console.error('pure-lib check failed, status', result.status);
  process.exit(result.status || 1);
}
