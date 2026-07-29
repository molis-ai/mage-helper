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
import { speakerParsedTag, speakerLabelZh } from './src/lib/speakerLabel.ts';
import { formatWaitingAgeLabel, isWaitingStale, waitingAgeHours } from './src/lib/waitingAge.ts';
import {
  graphStaysOpenAcrossPersonNav,
  peopleDetailIdFromRoute,
  routeContentKey,
} from './src/lib/routeKeys.ts';
import {
  datetimeLocalToIso,
  formatDatetimeLocal,
  isoToDatetimeLocal,
} from './src/lib/datetimeLocal.ts';
import {
  clientConnectGuide,
  isCloudConnected,
  normalizeGuide,
} from './src/lib/calendarConnect.ts';
import { pipelineNoteForUi, pipelineNoteIsLocalFallback } from './src/lib/pipelineNoteUi.ts';
import { analyzeGate, canAutoGenerateAdvice, needsUserConfirm } from './src/lib/caseStatus.ts';
import { judgeForUi, speechForUi, strategyForUi } from './src/lib/adviceUi.ts';
import {
  filterEnrichForApply,
  personEnrichHasSubstance,
  projectEnrichHasSubstance,
} from './src/lib/enrichUi.ts';
import {
  buildPrimaryActionsFromCases,
  primaryActionLabelForStatus,
  resolveTodayPrimaryActions,
  TODAY_PRIMARY_MAX,
} from './src/lib/todayActions.ts';

// 可抄话与策略不得整段同文
{
  const same =
    '先停一下，我现在带着气，不想因为这股气说错话。给你 48 小时，我自己先把这事拆开看清楚。';
  const a = { judge: same, speech: same, steps: [same], caution: '' };
  assert.equal(speechForUi(a), same);
  assert.equal(judgeForUi(a), '');
  const st = strategyForUi(a);
  assert.ok(!st.includes('带着气') || st.startsWith('策略'), 'strategy=' + st);
  assert.notEqual(st.trim(), same.trim());
}

// 拆局后禁止因 goal 抢跑：仅 need_action 可自动给方案；analyzeGate 与三端共用
{
  assert.equal(canAutoGenerateAdvice('need_action'), true);
  assert.equal(canAutoGenerateAdvice('need_input'), false);
  assert.equal(canAutoGenerateAdvice('need_intent'), false);
  assert.equal(needsUserConfirm('need_input'), true);
  assert.equal(needsUserConfirm('need_intent'), true);
  assert.equal(needsUserConfirm('need_action'), false);
  assert.equal(analyzeGate({ status: 'need_input' }), 'need_input');
  assert.equal(analyzeGate({ status: 'need_intent' }), 'need_intent');
  assert.equal(analyzeGate({ status: 'need_action', goal: 'x' }), 'auto_advice');
  assert.equal(analyzeGate({ status: 'draft', needsIntent: true, goal: '' }), 'need_intent');
  assert.equal(analyzeGate({ status: 'waiting' }), 'passthrough');
}

// 沉淀：空壳检测 + 勾选过滤
{
  assert.equal(personEnrichHasSubstance({ name: '张' }), false);
  assert.equal(personEnrichHasSubstance({ name: '张', roleHint: '老板' }), true);
  assert.equal(projectEnrichHasSubstance({ name: '凤' }), false);
  assert.equal(projectEnrichHasSubstance({ name: '凤', goalOneLiner: '交付' }), true);
  const { ready, skipped } = filterEnrichForApply(
    {
      persons: [
        { name: '空', roleHint: '' },
        { name: '满', roleHint: '产品', howToWork: '要数据' },
      ],
      projects: [{ name: '空项' }],
      summary: 't',
    },
    new Set(['p-1']),
  );
  assert.equal(ready.persons.length, 1);
  assert.equal(ready.persons[0].name, '空');
  assert.ok(skipped.some((s) => s.includes('空')));
}

// 今天主清单：状态动作差异、≤3、waiting 不入队
{
  assert.equal(TODAY_PRIMARY_MAX, 3);
  assert.equal(primaryActionLabelForStatus('need_action').label, '出可抄方案');
  assert.equal(primaryActionLabelForStatus('need_input').label, '补关键信息');
  assert.equal(primaryActionLabelForStatus('need_intent').label, '确认意图');
  assert.equal(primaryActionLabelForStatus('need_action', true).kind, 'meeting');
  const built = buildPrimaryActionsFromCases(
    [
      { id: '1', title: 'a', status: 'need_action', goal: 'g' },
      { id: '2', title: 'b', status: 'need_input', goal: '' },
      { id: '3', title: 'c', status: 'waiting', goal: '' },
      { id: '4', title: 'd', status: 'need_intent', goal: '' },
      { id: '5', title: 'e', status: 'analyzing', goal: '' },
    ],
    3,
  );
  assert.ok(built.length <= 3);
  assert.ok(!built.some((x) => x.status === 'waiting'));
  assert.notEqual(built[0].actionLabel, built[1]?.actionLabel);
  const fromBe = resolveTodayPrimaryActions({
    priorityActions: [
      {
        caseId: 'x',
        title: 'x',
        status: 'need_action',
        actionLabel: '出可抄方案',
        actionKind: 'need_action',
      },
    ],
    actionQueue: [],
  });
  assert.equal(fromBe.length, 1);
  assert.equal(fromBe[0].caseId, 'x');
}

// pipeline note 用户可读：藏起 Tool / 模型 id
{
  const tech =
    '技能(Tool)：1.2 穿透表面找真实问题 · 4.1 请求轻重判断 · 实体Tool:get_case,list_persons,final失败,load_skills:1.2+4.1 · 已用 minimax-cn · MiniMax-M3 · Tool2轮';
  const ui = pipelineNoteForUi(tech);
  assert.ok(!/Tool|load_skills|get_case|minimax-cn|1\\.2/.test(ui), 'ui=' + ui);
  assert.ok(ui.includes('用了') || ui.includes('穿透') || ui.includes('MiniMax'), 'ui=' + ui);
  assert.equal(pipelineNoteIsLocalFallback('本地拆局（模型没连上）：x'), true);
}

// 日历 OAuth 连接指南：https 入口 + 无凭证不假装已连接
{
  const g = clientConnectGuide('google');
  assert.ok(g && g.authUrl.startsWith('https://'));
  assert.ok(g.steps.length >= 3);
  const fs = clientConnectGuide('feishu');
  assert.equal(fs?.requiresCalendarId, true);
  assert.equal(isCloudConnected({ id: 'google', connected: false, hasCredentials: false }), false);
  assert.equal(isCloudConnected({ id: 'fixture', connected: true }), true);
  const n = normalizeGuide({
    source_id: 'outlook',
    label: 'Outlook',
    auth_url: 'https://example.com',
    scopes: 'x',
    steps: ['a'],
  });
  assert.equal(n.sourceId, 'outlook');
  assert.equal(n.authUrl, 'https://example.com');
}

// datetime-local：本地墙钟 roundtrip（不走 toISOString().slice 错时区）
{
  const d = new Date(2026, 6, 25, 10, 30, 0, 0); // local July 25 10:30
  const local = formatDatetimeLocal(d);
  assert.equal(local, '2026-07-25T10:30');
  const iso = datetimeLocalToIso(local);
  const back = isoToDatetimeLocal(iso);
  assert.equal(back, '2026-07-25T10:30', 'edit roundtrip must keep wall clock');
  // 禁止 UTC slice 陷阱：对东八区 10:30 本地，UTC slice 会变成 02:30
  const wrongUtcSlice = d.toISOString().slice(0, 16);
  assert.notEqual(local, wrongUtcSlice, 'must not use UTC slice as datetime-local');
}

// 关系全图点人：people → peopleDetail 必须同 content key，showGraph 才不丢
assert.equal(routeContentKey({ name: 'people' }), 'people');
assert.equal(routeContentKey({ name: 'peopleDetail', id: 'p1' }), 'people');
assert.equal(routeContentKey({ name: 'peopleDetail', id: 'p2' }), 'people');
assert.equal(routeContentKey({ name: 'peopleDetail', id: 'p1' }), routeContentKey({ name: 'peopleDetail', id: 'p2' }));
assert.equal(peopleDetailIdFromRoute({ name: 'people' }), undefined);
assert.equal(peopleDetailIdFromRoute({ name: 'peopleDetail', id: 'p9' }), 'p9');
assert.equal(
  graphStaysOpenAcrossPersonNav(
    routeContentKey({ name: 'people' }),
    routeContentKey({ name: 'peopleDetail', id: 'p1' }),
    true,
  ),
  true,
);
// 旧错误 key 形态不得再出现（含 person id 会 remount）
assert.equal(routeContentKey({ name: 'peopleDetail', id: 'p1' }).includes('p1'), false);

assert.equal(speakerParsedTag('me'), 'speaker:me');
assert.equal(speakerParsedTag('对方'), 'speaker:other');
assert.equal(speakerLabelZh('speaker:me'), '主要是我');
assert.equal(waitingAgeHours('2026-07-25T10:00:00Z', Date.parse('2026-07-25T12:00:00Z')), 2);
assert.equal(isWaitingStale(2), false);
assert.equal(isWaitingStale(24), true);
assert.ok(formatWaitingAgeLabel(2).includes('2'));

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
