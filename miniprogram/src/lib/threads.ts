/** 一件事 = 一段来回。这里只有纯函数，读写存储在 store.ts。 */
import { firstDraft, followUp, type Draft } from './engine';

export type Turn = { who: 'them' | 'me' | 'mage'; text: string; at: number };
export type Status = 'draft' | 'waiting' | 'closed';
export type Outcome = '管用' | '一般' | '翻车' | '没发';

export type Thread = {
  id: string;
  /** 命中的场景名，null 表示通用回法 */
  scene: string | null;
  status: Status;
  turns: Turn[];
  draft: Draft;
  /** 正在看第几张纸条 */
  pick: number;
  /** 改过的话，按纸条下标存 */
  edits: Record<number, string>;
  /** 复制了但还没确认发没发 */
  copiedAt?: number;
  ideaId?: string;
  outcome?: Outcome;
  createdAt: number;
  updatedAt: number;
};

export const MAX_INPUT = 1000;

function fresh(t: Thread, draft: Draft, now: number): Thread {
  return { ...t, status: 'draft', draft, pick: 0, edits: {}, copiedAt: undefined, updatedAt: now };
}

export function startThread(text: string, scene: string | null, now: number, ideaId?: string): Thread {
  return {
    id: now.toString(36) + Math.random().toString(36).slice(2, 6),
    scene,
    status: 'draft',
    turns: [{ who: 'them', text: text.trim(), at: now }],
    draft: firstDraft(scene),
    pick: 0,
    edits: {},
    ideaId,
    createdAt: now,
    updatedAt: now,
  };
}

/** 换场景只影响还没发出去的第一轮 */
export function canChangeScene(t: Thread): boolean {
  return t.status === 'draft' && t.turns.length === 1;
}

export function changeScene(t: Thread, scene: string | null, now: number): Thread {
  if (!canChangeScene(t) || t.scene === scene) return t;
  return { ...fresh(t, firstDraft(scene), now), scene };
}

export function currentSpeech(t: Thread): string {
  return t.edits[t.pick] ?? t.draft.slips[t.pick].speech;
}

export function markSent(t: Thread, now: number): Thread {
  const turns: Turn[] = [
    ...t.turns,
    { who: 'mage', text: t.draft.judge, at: now },
    { who: 'me', text: currentSpeech(t), at: now },
  ];
  return { ...t, status: 'waiting', turns, copiedAt: undefined, updatedAt: now };
}

/** 点早了，其实还没发 */
export function undoSent(t: Thread, now: number): Thread {
  if (t.status !== 'waiting') return t;
  return { ...t, status: 'draft', turns: t.turns.slice(0, -2), updatedAt: now };
}

export function addReply(t: Thread, reply: string, now: number): Thread {
  const turns: Turn[] = [...t.turns, { who: 'them', text: reply.trim(), at: now }];
  return { ...fresh(t, followUp(t.scene, reply), now), turns };
}

export function closeThread(t: Thread, outcome: Outcome, now: number): Thread {
  return { ...t, status: 'closed', outcome, copiedAt: undefined, updatedAt: now };
}

export function reopen(t: Thread, now: number): Thread {
  const sent = t.turns[t.turns.length - 1]?.who === 'me';
  return { ...t, status: sent ? 'waiting' : 'draft', outcome: undefined, updatedAt: now };
}

export function lastSent(t: Thread): string | undefined {
  return [...t.turns].reverse().find((turn) => turn.who === 'me')?.text;
}

export function titleOf(t: Thread): string {
  return t.turns[0].text.replace(/\s+/g, ' ');
}

const HOUR = 3_600_000;
/** 与桌面版一致，等满 24 小时算久 */
export function isStale(t: Thread, now: number): boolean {
  return t.status === 'waiting' && now - t.updatedAt >= 24 * HOUR;
}

export function ago(at: number, now: number): string {
  const hours = Math.floor((now - at) / HOUR);
  if (hours < 1) {
    const minutes = Math.floor((now - at) / 60_000);
    return minutes < 1 ? '刚刚' : minutes + ' 分钟前';
  }
  return hours < 24 ? hours + ' 小时前' : Math.floor(hours / 24) + ' 天前';
}

export function waitingLabel(t: Thread, now: number): string {
  const hours = Math.floor((now - t.updatedAt) / HOUR);
  if (hours < 1) return '刚发出';
  return hours < 24 ? `等了 ${hours} 小时` : `等了 ${Math.floor(hours / 24)} 天，可以催一下`;
}

/** 等得越久越靠前，草稿和已结束的按最近动过排 */
export function groupThreads(list: Thread[]) {
  const recent = (a: Thread, b: Thread) => b.updatedAt - a.updatedAt;
  return {
    draft: list.filter((t) => t.status === 'draft').sort(recent),
    waiting: list.filter((t) => t.status === 'waiting').sort((a, b) => a.updatedAt - b.updatedAt),
    closed: list.filter((t) => t.status === 'closed').sort(recent),
  };
}
