import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { firstDraft, followUp, lookup, plays, restyle, shortOf } from '../src/lib/engine';
import { countLines } from '../src/lib/layout';
import {
  addReply, changeScene, closeThread, currentSpeech, groupThreads, isStale, lastSent, markSent, reopen, startThread, undoSent, waitingLabel,
} from '../src/lib/threads';

const HOUR = 3_600_000;

test('场景识别与桌面版 Rust 用例一致', () => {
  for (const [input, expected] of [
    ['临下班又加活', '临时加活'],
    ['老板一直催我', '被催进度'],
    ['出了问题又怪我', '突然背锅'],
    ['同事两天没回复', '消息没回'],
    ['明天要汇报', '要做汇报'],
    ['下午开会', '开会前救急'],
    ['老板催交材料\n会议资料要发了', '被催进度'],
  ]) assert.equal(lookup(input)?.label, expected, input);
  assert.equal(lookup('部门团建地点怎么选'), undefined);
});

test('只有明确同意才按谈妥处理', () => {
  assert.match(followUp('临时加活', '没问题！').slips[0].speech, /刚才确认/);
  for (const reply of ['不同意', '没同意', '同意吗', '同意，不过先等一下', '可以的？']) {
    assert.match(followUp('临时加活', reply).slips[0].speech, /分担/, reply);
  }
});

test('换语气不叠加，自己写的话不硬截', () => {
  const { speech, short } = plays[0].options[0];
  assert.equal(restyle(restyle(speech, '软一点'), '硬一点'), '需要明确一点：' + speech);
  assert.equal(restyle(restyle(speech, '软一点'), '短一点'), short);
  assert.equal(restyle('我自己写的一句话', '短一点'), '我自己写的一句话');
  assert.equal(shortOf('我自己写的一句话'), undefined);
});

test('没认出场景也有两种能发的回法', () => {
  assert.equal(firstDraft(null).slips.length, 2);
});

test('一件事从起因走到结束', () => {
  let t = startThread('  老板又让我顺手改一版 ', '临时加活', 0);
  assert.equal(t.turns[0].text, '老板又让我顺手改一版');
  t = { ...t, pick: 1, edits: { 1: '今晚真排不开' }, copiedAt: 1 };
  t = markSent(t, HOUR);
  assert.equal(t.status, 'waiting');
  assert.equal(lastSent(t), '今晚真排不开');
  assert.equal(t.copiedAt, undefined);

  const back = undoSent(t, HOUR);
  assert.equal(back.turns.length, 1);
  assert.equal(currentSpeech(back), '今晚真排不开');

  assert.equal(isStale(t, 24 * HOUR), false);
  assert.equal(isStale(t, 25 * HOUR), true);
  assert.equal(waitingLabel(t, 3 * HOUR), '等了 2 小时');

  t = addReply(t, '那明早行吗', 26 * HOUR);
  assert.equal(t.status, 'draft');
  assert.deepEqual([t.pick, t.edits], [0, {}]);
  assert.equal(changeScene(t, '消息没回', 27 * HOUR), t, '发出过以后不能再换场景');

  t = closeThread(t, '管用', 28 * HOUR);
  assert.equal(reopen(t, 29 * HOUR).status, 'draft');
  assert.equal(reopen(closeThread(markSent(t, 30 * HOUR), '一般', 31 * HOUR), 32 * HOUR).status, 'waiting');
});

test('等得最久的排最前', () => {
  const a = markSent(startThread('a', null, 0), 5 * HOUR);
  const b = markSent(startThread('b', null, 0), 2 * HOUR);
  assert.deepEqual(groupThreads([a, b]).waiting.map((t) => t.turns[0].text), ['b', 'a']);
});

test('纸条行数按字宽估', () => {
  assert.equal(countLines('一二三四五六七八九十一二三四五', 14), 2);
  assert.equal(countLines('一\n\n二', 14), 3);
});

test('主意库和桌面版同步', () => {
  execFileSync('node', ['scripts/sync-ideas.mjs', '--check']);
});
