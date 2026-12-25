/**
 * 本地回话引擎，规则与桌面版 app/src-tauri/src/llm/local_replies.rs 一致。
 * 输入只用来挑模板，不会拼进要发出去的话里。
 */
import plays from '../../../app/src/lib/rescuePlays.json';

export type Play = (typeof plays)[number];
export type Slip = { goal: string; speech: string };
export type Draft = { judge: string; step: string; slips: Slip[] };

export { plays };

/** 场景印章，列表和九宫格里代替图标 */
export const STAMPS: Record<string, string> = {
  临时加活: '加',
  被催进度: '催',
  突然背锅: '锅',
  消息没回: '等',
  要做汇报: '报',
  开会前救急: '会',
};

export function playOf(label: string | null | undefined): Play | undefined {
  return plays.find((play) => play.label === label);
}

/** 逐行找，先出现的行优先。同一行里长词优先，“进度”这类泛词靠后。 */
export function lookup(text: string): Play | undefined {
  for (const line of text.split('\n')) {
    let best: Play | undefined;
    let length = 0;
    for (const play of plays) {
      for (const tag of play.tags) {
        if (tag.length >= length && line.includes(tag)) {
          best = play;
          length = tag.length;
        }
      }
    }
    if (best) return best;
  }
  return undefined;
}

const GENERAL: Draft = {
  judge: '现有信息还不够。先问清对方要的结果和时间，再决定怎么答应。',
  step: '核对自己的时间和权限，不确定的地方留到确认后再回。',
  slips: [
    { goal: '先问清楚', speech: '我想先弄清楚，你希望最后拿到什么结果，最晚什么时候要？我确认一下能配合到哪一步。' },
    { goal: '这次不接', speech: '这件事我现在没法接下来，先跟你说一声，免得耽误你后面的安排。' },
  ],
};

export function firstDraft(label: string | null): Draft {
  const play = playOf(label);
  if (!play) return GENERAL;
  return {
    judge: play.judge,
    step: play.step,
    slips: play.options.map(({ goal, speech }) => ({ goal, speech })),
  };
}

const AGREED = ['同意', '就这么定', '就按这个', '没问题', '可以的', '好的，没问题'];
const CHECK: Slip = { goal: '先确认一步', speech: '收到。我再确认一下，接下来你最希望我先处理哪一部分？' };
const FOLLOW_STEP = '对照新回复，把已经定下的和还要确认的分开。';

export function followUp(label: string | null, reply: string): Draft {
  const answer = reply.trim().replace(/[。！!.]+$/, '');
  if (AGREED.includes(answer)) {
    return {
      judge: '对方似乎认可了方向，趁现在把下一步说清。',
      step: FOLLOW_STEP,
      slips: [{ goal: '把安排定下来', speech: '好，那我把刚才确认的安排整理一下，咱们就按这个方向往下走。' }],
    };
  }
  const play = playOf(label);
  if (!play) return { judge: '先确认双方对下一步的理解一致。', step: FOLLOW_STEP, slips: [CHECK] };
  return {
    judge: '先看这条回复改变了什么，再决定要不要继续追问。',
    step: FOLLOW_STEP,
    slips: [{ goal: '接着往下推', speech: play.follow }, CHECK],
  };
}

export type Tone = '短一点' | '软一点' | '硬一点';
const PREFIX = { 软一点: '想跟您商量一下：', 硬一点: '需要明确一点：' };

/** 换语气。只有内置的句子有手写短版，用户自己写的话不硬截。 */
export function restyle(text: string, tone: Tone): string {
  const bare = Object.values(PREFIX).reduce((s, p) => (s.startsWith(p) ? s.slice(p.length) : s), text);
  if (tone !== '短一点') return PREFIX[tone] + bare;
  return shortOf(bare) ?? text;
}

export function shortOf(text: string): string | undefined {
  const bare = Object.values(PREFIX).reduce((s, p) => (s.startsWith(p) ? s.slice(p.length) : s), text);
  return plays.flatMap((play) => play.options).find((o) => o.speech === bare)?.short;
}
