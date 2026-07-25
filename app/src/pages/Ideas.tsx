import { useEffect, useState } from 'react';
import {
  getIdea,
  listFavoriteIdeaIds,
  listIdeasFiltered,
  toggleFavoriteIdea,
  type Idea,
} from '../lib/ipc';
import type { Route } from '../lib/types';
import { MageBubble } from '../components/MageAvatar';
import { Btn, Select, Sticker } from '../components/ui';

/** 与后端 IDEA_*_OPTIONS / default_ideas 标签对齐 */
const WHO = ['', '老板', '同事', '下属', '跨团队', '客户'];
const WHAT = ['', '汇报', '推动', '拒绝', '决策', '留痕', '开会', '处理冲突'];
const SIT = ['', '时间不够', '目标不清', '被质疑', '被甩锅', '推不动', '情绪上头', '不知道怎么说'];

export function Ideas({
  detailId,
  navigate,
}: {
  detailId?: string;
  navigate: (r: Route) => void;
}) {
  const [ideas, setIdeas] = useState<Idea[]>([]);
  const [detail, setDetail] = useState<Idea | null>(null);
  const [who, setWho] = useState('');
  const [what, setWhat] = useState('');
  const [situation, setSituation] = useState('');
  const [favOnly, setFavOnly] = useState(false);
  const [favIds, setFavIds] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);

  const refresh = async () => {
    try {
      const [list, favs] = await Promise.all([
        listIdeasFiltered({
          who: who || null,
          what: what || null,
          situation: situation || null,
          favoritesOnly: favOnly,
        }),
        listFavoriteIdeaIds().catch(() => [] as string[]),
      ]);
      setIdeas(list);
      setFavIds(favs);
      setErr(null);
    } catch (e) {
      setIdeas([]);
      setErr(String(e));
    }
  };

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [who, what, situation, favOnly]);

  useEffect(() => {
    if (detailId) {
      getIdea(detailId).then(setDetail).catch(() => setDetail(null));
    } else {
      setDetail(null);
    }
  }, [detailId]);

  const goRescue = (idea: Idea) => {
    navigate({ name: 'rescue', prefill: idea.rescuePrefill, ideaId: idea.id });
  };

  const onToggleFav = async (id: string) => {
    try {
      const next = await toggleFavoriteIdea(id);
      setFavIds(next);
      if (favOnly) await refresh();
    } catch (e) {
      setErr(String(e));
    }
  };

  if (detail) {
    const isFav = favIds.includes(detail.id);
    return (
      <div className="page">
        <button type="button" className="btn ghost sm" onClick={() => navigate({ name: 'ideas' })}>
          ← 主意库
        </button>
        <header className="page-header">
          <div>
            <h1>{detail.title}</h1>
            <p className="sub">
              {detail.scene || '通用场景'}
              {detail.signal ? ` · 信号：${detail.signal}` : ''}
            </p>
          </div>
        </header>
        <MageBubble mood="wink">通用方法不是结论。补上你的真实情况再拆。</MageBubble>
        <section className="panel">
          <h2>一句结论</h2>
          <p style={{ fontWeight: 700 }}>{detail.body}</p>
          <div className="idea-tag-row" style={{ marginTop: 10 }}>
            {(detail.whoTags || []).map((t) => (
              <span key={t} className="chip sm">
                {t}
              </span>
            ))}
            {(detail.whatTags || []).map((t) => (
              <span key={`w-${t}`} className="chip sm">
                {t}
              </span>
            ))}
            {(detail.situationTags || []).map((t) => (
              <span key={`s-${t}`} className="chip sm">
                {t}
              </span>
            ))}
          </div>
        </section>
        {(detail.doSteps || []).length > 0 && (
          <section className="panel">
            <h2>照着做</h2>
            <ol className="steps-list">
              {detail.doSteps!.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
          </section>
        )}
        {detail.caution && (
          <div className="caution">
            <b>别乱用</b>
            {detail.caution}
          </div>
        )}
        <div className="row-actions">
          <Btn variant="primary" size="lg" onClick={() => goRescue(detail)}>
            按我的情况改
          </Btn>
          <Btn size="lg" variant="ghost" onClick={() => onToggleFav(detail.id)}>
            {isFav ? '★ 已收藏' : '☆ 收藏'}
          </Btn>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h1>主意库</h1>
            <Sticker rotate={3}>今日馊主意</Sticker>
          </div>
          <p className="sub">
            和谁 · 做什么 · 处境筛选（每项都有内容）。收藏后可快速找。按我的情况改会挂方法参考。
          </p>
        </div>
      </header>
      <MageBubble mood="wink">别当知识库刷。看上一条就拿去改。</MageBubble>
      {err && <div className="error">{err}</div>}

      <section className="panel idea-filters" data-testid="idea-filters">
        <div className="idea-filter-grid">
          <Select label="和谁" size="sm" value={who} onChange={(e) => setWho(e.target.value)}>
            {WHO.map((w) => (
              <option key={w || 'all'} value={w}>
                {w || '全部'}
              </option>
            ))}
          </Select>
          <Select label="做什么" size="sm" value={what} onChange={(e) => setWhat(e.target.value)}>
            {WHAT.map((w) => (
              <option key={w || 'all'} value={w}>
                {w || '全部'}
              </option>
            ))}
          </Select>
          <Select
            label="处境"
            size="sm"
            value={situation}
            onChange={(e) => setSituation(e.target.value)}
          >
            {SIT.map((w) => (
              <option key={w || 'all'} value={w}>
                {w || '全部'}
              </option>
            ))}
          </Select>
          <label className="idea-fav-toggle">
            <input type="checkbox" checked={favOnly} onChange={(e) => setFavOnly(e.target.checked)} />
            仅收藏
          </label>
        </div>
      </section>

      <p className="muted small" style={{ fontWeight: 700, marginBottom: 8 }} data-testid="idea-count">
        共 {ideas.length} 条
        {(who || what || situation || favOnly) && '（已筛选）'}
      </p>
      <div className="idea-grid">
        {ideas.length === 0 && <p className="muted">没有匹配的主意。放宽筛选或去收藏几条。</p>}
        {ideas.map((idea, i) => {
          const isFav = favIds.includes(idea.id);
          return (
            <article
              key={idea.id}
              className="panel idea-card"
              style={{ animationDelay: `${i * 0.05}s` }}
              data-testid="idea-card"
            >
              <h2>{idea.title}</h2>
              {idea.scene && (
                <div className="muted small" style={{ fontWeight: 700, marginBottom: 4 }}>
                  {idea.scene}
                </div>
              )}
              <p style={{ fontWeight: 600, color: 'var(--muted)', marginBottom: 12 }}>{idea.body}</p>
              <div className="row-actions" style={{ marginTop: 0 }}>
                <Btn variant="primary" size="sm" onClick={() => goRescue(idea)}>
                  按我的情况改
                </Btn>
                <Btn size="sm" variant="ghost" onClick={() => navigate({ name: 'ideasDetail', id: idea.id })}>
                  详情
                </Btn>
                <Btn size="sm" variant="ghost" onClick={() => onToggleFav(idea.id)}>
                  {isFav ? '★' : '☆'}
                </Btn>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
