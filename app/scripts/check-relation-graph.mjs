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
import { runRelationGraphLayoutTests } from './src/lib/relationGraphLayout.test.ts';
const errs = runRelationGraphLayoutTests();
if (errs.length) {
  console.error('FAIL', errs);
  process.exit(1);
}
console.log('relation-graph layout OK', errs.length);
`,
  ],
  { cwd: appRoot, encoding: 'utf8' },
);
process.stdout.write(r.stdout || '');
process.stderr.write(r.stderr || '');
process.exit(r.status || 0);
