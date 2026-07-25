/**
 * 把后端 pipeline_note 收成用户可读短句。
 * 兼容历史技术文案（Tool / load_skills / provider id 等）。
 */

export function pipelineNoteForUi(raw: string | null | undefined): string {
  if (!raw) return '';
  let s = raw.trim();
  if (!s) return '';

  // 离线 / 本地
  if (s.includes('本地拆局') || s.includes('离线拆局')) {
    return '未连上模型，已用本地套路拆局';
  }
  if (s.includes('本地方案') || s.includes('离线方案')) {
    return '未连上模型，已给本地方案';
  }
  if (s.includes('FORCE_OFFLINE') || s.includes('FORCE')) {
    return '当前为本地模式';
  }

  // 历史：技能(Tool)：1.2 穿透… · 4.1 …
  s = s.replace(/技能\(Tool）?：?/g, '用了：');
  s = s.replace(/技能：未加载/g, '按常规套路');
  s = s.replace(/\b\d+\.\d+\s+/g, ''); // 去掉 1.2 编号前缀

  // 实体Tool:get_case,list_persons,final失败,load_skills:…
  s = s.replace(/实体Tool:[^·]*/g, (chunk) => {
    if (/失败|fail/i.test(chunk)) return '人物/项目有部分未写上';
    if (/create|link|upsert|新建|挂/i.test(chunk)) return '已顺手更新人物/项目';
    return ''; // 纯读取不展示
  });

  // load_skills:1.2+4.1
  s = s.replace(/load_skills:[^\s·]*/gi, '');
  s = s.replace(/Tool\d+轮/gi, '');
  s = s.replace(/JSON修复\d+/gi, '已自动重试对齐格式');
  s = s.replace(/（JSON 修复重试 \d+ 次）/g, ' · 已自动重试对齐格式');

  // 已用 minimax-cn · MiniMax-M3
  s = s.replace(/已用\s*minimax-cn\b[^\s·]*/gi, '已用 MiniMax 国内');
  s = s.replace(/已用\s*minimax\b[^\s·]*/gi, '已用 MiniMax 国际');
  s = s.replace(/已用\s*deepseek\b[^\s·]*/gi, '已用 DeepSeek');
  s = s.replace(/已用\s*kimi\b[^\s·]*/gi, '已用 Kimi');
  s = s.replace(/已用\s*glm\b[^\s·]*/gi, '已用 智谱');
  s = s.replace(/已用\s*openai\b[^\s·]*/gi, '已用 OpenAI');
  // 去掉裸模型 id 段（MiniMax-M3 等可保留口语时：已用 X · model → 只留厂商）
  s = s.replace(/·\s*MiniMax-M[\w.-]*/gi, '');
  s = s.replace(/·\s*deepseek-[\w.-]*/gi, '');
  s = s.replace(/·\s*gpt-[\w.-]*/gi, '');

  // 清理标点与空段
  s = s
    .split('·')
    .map((p) => p.trim())
    .filter((p) => p.length > 0 && !/^[,:：\s]*$/.test(p))
    .join(' · ');
  s = s.replace(/\s{2,}/g, ' ').replace(/^[·\s]+|[·\s]+$/g, '').trim();

  if (!s) return '拆局完成';
  return s;
}

/** 是否应强调为「本地/降级」提示 */
export function pipelineNoteIsLocalFallback(raw: string | null | undefined): boolean {
  if (!raw) return false;
  return /本地|离线|FORCE|未连上模型/.test(raw);
}
