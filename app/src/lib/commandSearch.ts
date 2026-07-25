/** ⌘K 命令面板：纯查询/排序，不碰 IPC */

export type CommandHitKind = 'action' | 'case' | 'person' | 'project' | 'idea';

export type CommandHit = {
  id: string;
  kind: CommandHitKind;
  title: string;
  subtitle?: string;
  /** 排序分：越高越靠前 */
  score: number;
};

export type SearchCatalog = {
  cases: { id: string; title: string; goal?: string; status?: string }[];
  persons: { id: string; name: string; roleHint?: string }[];
  projects: { id: string; name: string; goalOneLiner?: string }[];
  ideas: { id: string; title: string; body?: string; scene?: string }[];
};

const ACTIONS: { id: string; title: string; keywords: string[] }[] = [
  { id: 'action:rescue', title: '救个急', keywords: ['救', '急', '新建', '破事', 'rescue', 'new'] },
  { id: 'action:today', title: '今天', keywords: ['今天', 'today', '队列'] },
  {
    id: 'action:cases',
    title: '事情',
    keywords: ['事情', '列表', 'cases', '日历', 'calendar', '会议', '日程'],
  },
  {
    id: 'action:calendar',
    title: '事情 · 日历',
    keywords: ['日历', 'calendar', '会议', '日程'],
  },
  { id: 'action:people', title: '人物', keywords: ['人物', '人', 'people'] },
  { id: 'action:projects', title: '项目', keywords: ['项目', 'projects'] },
  { id: 'action:battlefield', title: '战场', keywords: ['战场', '三问', '环境', 'battlefield', 'who'] },
  { id: 'action:ideas', title: '主意库', keywords: ['主意', 'ideas'] },
  {
    id: 'action:settingsModels',
    title: '设置 · 模型',
    keywords: ['设置', 'key', 'settings', 'byok', '模型', 'api', '密钥'],
  },
  {
    id: 'action:settingsIm',
    title: '设置 · IM',
    keywords: ['im', '飞书', 'telegram', 'slack', '机器人', '对接', '连接器'],
  },
  {
    id: 'action:settingsCalendar',
    title: '设置 · 日历',
    keywords: ['日历连接', 'google', 'outlook', '云日历', 'calendar'],
  },
  {
    id: 'action:settingsPrivacy',
    title: '设置 · 隐私',
    keywords: ['隐私', '脱敏', '本地'],
  },
  {
    id: 'action:settingsBackup',
    title: '设置 · 备份',
    keywords: ['备份', '导出', 'json'],
  },
  {
    id: 'action:settingsDesktop',
    title: '设置 · 桌面',
    keywords: ['托盘', '开机', '自启', '桌面'],
  },
  {
    id: 'action:settingsEgress',
    title: '设置 · 出域',
    keywords: ['出域', '审计', '记录'],
  },
  { id: 'action:idealMage', title: '你心目中的马哥', keywords: ['马哥', '语气', '风格', 'tone'] },
];

function norm(s: string): string {
  return s.trim().toLowerCase();
}

/** 子串命中分：标题全等 > 前缀 > 包含；空 query 给默认分 */
export function scoreMatch(query: string, ...fields: (string | undefined)[]): number {
  const q = norm(query);
  if (!q) return 1;
  let best = 0;
  for (const f of fields) {
    if (!f) continue;
    const t = norm(f);
    if (!t) continue;
    if (t === q) best = Math.max(best, 100);
    else if (t.startsWith(q)) best = Math.max(best, 80);
    else if (t.includes(q)) best = Math.max(best, 50);
    else {
      // 多 token：全部 token 都出现才算
      const tokens = q.split(/\s+/).filter(Boolean);
      if (tokens.length > 1 && tokens.every((tok) => t.includes(tok))) {
        best = Math.max(best, 40);
      }
    }
  }
  return best;
}

/**
 * 过滤并按分数排序。空 query 时展示动作 + 最近事情/人物/项目摘要。
 */
export function filterCommandHits(query: string, catalog: SearchCatalog, limit = 24): CommandHit[] {
  const hits: CommandHit[] = [];
  const q = norm(query);

  for (const a of ACTIONS) {
    const s = q
      ? Math.max(scoreMatch(q, a.title), ...a.keywords.map((k) => scoreMatch(q, k)))
      : a.id === 'action:rescue'
        ? 10
        : 5;
    if (s > 0) {
      hits.push({
        id: a.id,
        kind: 'action',
        title: a.title,
        subtitle: a.id === 'action:rescue' ? '⌘N · 新建破事' : undefined,
        score: s + (a.id === 'action:rescue' ? 5 : 0),
      });
    }
  }

  for (const c of catalog.cases) {
    const s = scoreMatch(q, c.title, c.goal, c.status);
    if (s > 0 || !q) {
      hits.push({
        id: c.id,
        kind: 'case',
        title: c.title || '未命名事情',
        subtitle: c.goal || c.status || '事情',
        score: q ? s + 2 : 3,
      });
    }
  }

  for (const p of catalog.persons) {
    const s = scoreMatch(q, p.name, p.roleHint);
    if (s > 0 || !q) {
      hits.push({
        id: p.id,
        kind: 'person',
        title: p.name,
        subtitle: p.roleHint || '人物',
        score: q ? s + 1 : 2,
      });
    }
  }

  for (const p of catalog.projects) {
    const s = scoreMatch(q, p.name, p.goalOneLiner);
    if (s > 0 || !q) {
      hits.push({
        id: p.id,
        kind: 'project',
        title: p.name,
        subtitle: p.goalOneLiner || '项目',
        score: q ? s + 1 : 2,
      });
    }
  }

  for (const idea of catalog.ideas) {
    const s = scoreMatch(q, idea.title, idea.body, idea.scene);
    if (s > 0 || !q) {
      hits.push({
        id: idea.id,
        kind: 'idea',
        title: idea.title,
        subtitle: idea.scene || '主意',
        score: q ? s : 2,
      });
    }
  }

  hits.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, 'zh'));
  // 空 query 时限制实体数量，动作全保留
  if (!q) {
    const actions = hits.filter((h) => h.kind === 'action');
    const rest = hits.filter((h) => h.kind !== 'action').slice(0, 12);
    return [...actions, ...rest].slice(0, limit);
  }
  return hits.filter((h) => h.score > 0).slice(0, limit);
}

export function hitKindLabel(kind: CommandHitKind): string {
  switch (kind) {
    case 'action':
      return '跳转';
    case 'case':
      return '事情';
    case 'person':
      return '人物';
    case 'project':
      return '项目';
    case 'idea':
      return '主意';
  }
}
