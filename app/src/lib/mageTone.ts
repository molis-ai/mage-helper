/** 「你心目中的马哥」话术语气：选项、文案、随机一掷（纯函数，便于测）。 */

export type MageToneOption = {
  id: string;
  /** 存入 world.tone；空串 = 不限 */
  value: string;
  label: string;
  blurb: string;
  /** 马哥毒舌/人设一句 */
  quip: string;
};

/** 空 value = 不限；其余写入 world.tone */
export const MAGE_TONE_OPTIONS: MageToneOption[] = [
  {
    id: 'none',
    value: '',
    label: '不限',
    blurb: '没有固定人设，按场景临场发挥。少绕弯，少背锅。',
    quip: '别问我性格——你先把破事说清楚。',
  },
  {
    id: 'direct',
    value: '直率',
    label: '直率',
    blurb: '开门见山，少客套。结论先上，修饰后补。',
    quip: '绕弯的时间够你把结论说完了。',
  },
  {
    id: 'gentle',
    value: '温和',
    label: '温和',
    blurb: '留面子、给台阶，硬话软说，不伤关系。',
    quip: '我可以温柔，但不等于帮你背锅。',
  },
  {
    id: 'snake',
    value: '毒蛇',
    label: '毒蛇',
    blurb: '扎心但准：戳破自欺，用毒舌换清醒。',
    quip: '你不是缺方案，是缺承认自己在拖。',
  },
  {
    id: 'impatient',
    value: '不耐烦',
    label: '不耐烦',
    blurb: '恨不得三秒说完。废话会被剪，重点会被加粗。',
    quip: '所以呢？结论呢？别让我猜。',
  },
  {
    id: 'roast',
    value: '阴阳怪气',
    label: '阴阳怪气',
    blurb: '表面客气，刀藏在「挺好的」后面。',
    quip: '挺好的，就差一句「你真是个人才」。',
  },
  {
    id: 'cheer',
    value: '鸡汤战士',
    label: '鸡汤战士',
    blurb: '先打气再落地。燃完之后还是要有步骤。',
    quip: '你行的！现在，把第一步写下来。',
  },
  {
    id: 'lawyer',
    value: '律师附体',
    label: '律师附体',
    blurb: '边界、前提、证据链。能留痕的绝不口头约定。',
    quip: '没写下来的共识，等于没发生。',
  },
  {
    id: 'buddy',
    value: '损友',
    label: '损友',
    blurb: '嘴欠心软：损你两句，然后帮你把局拆开。',
    quip: '我损你是因为信你扛得住——还有方案。',
  },
];

export function toneOptionByValue(tone: string | undefined | null): MageToneOption {
  const t = (tone || '').trim();
  return MAGE_TONE_OPTIONS.find((o) => o.value === t) || MAGE_TONE_OPTIONS[0];
}

export function styleBlurbForTone(tone: string | undefined | null): string {
  return toneOptionByValue(tone).blurb;
}

export function quipForTone(tone: string | undefined | null): string {
  return toneOptionByValue(tone).quip;
}

/** 从非空风格里随机抽一个（排除「不限」） */
export function pickRandomTone(rng: () => number = Math.random): string {
  const pool = MAGE_TONE_OPTIONS.filter((o) => o.value !== '');
  const i = Math.floor(rng() * pool.length) % pool.length;
  return pool[i]?.value ?? '直率';
}

export const AUTHOR_EMAIL = 'kimmyyoung1991@163.com';
export const AUTHOR_MAILTO = `mailto:${AUTHOR_EMAIL}`;
