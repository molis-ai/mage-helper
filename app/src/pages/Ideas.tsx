import { useEffect, useState } from 'react';
import { getIdea, listIdeas, type Idea } from '../lib/ipc';
import type { Route } from '../lib/types';
import { MageBubble } from '../components/MageAvatar';
import { Btn, Sticker } from '../components/ui';

export function Ideas({
  detailId,
  navigate,
}: {
  detailId?: string;
  navigate: (r: Route) => void;
}) {
  const [ideas, setIdeas] = useState<Idea[]>([]);
  const [detail, setDetail] = useState<Idea | null>(null);

  useEffect(() => {
    listIdeas().then(setIdeas).catch(() => setIdeas([]));
  }, []);

  useEffect(() => {
    if (detailId) {
      getIdea(detailId).then(setDetail).catch(() => setDetail(null));
    } else {
      setDetail(null);
    }
  }, [detailId]);

  if (detail) {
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
        <Btn
          variant="primary"
          size="lg"
          onClick={() => navigate({ name: 'rescue', prefill: detail.rescuePrefill })}
        >
          按我的情况改
        </Btn>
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
          <p className="sub">场景 · 结论 · 信号。按我的情况改 → 预填救个急。</p>
        </div>
      </header>
      <MageBubble mood="wink">别当知识库刷。看上一条就拿去改。</MageBubble>
      <div className="idea-grid">
        {ideas.map((idea, i) => (
          <article
            key={idea.id}
            className="panel idea-card"
            style={{ animationDelay: `${i * 0.05}s` }}
          >
            <h2>{idea.title}</h2>
            {idea.scene && (
              <div className="muted small" style={{ fontWeight: 700, marginBottom: 4 }}>
                {idea.scene}
              </div>
            )}
            <p style={{ fontWeight: 600, color: 'var(--muted)', marginBottom: 12 }}>
              {idea.body}
            </p>
            <div className="row-actions" style={{ marginTop: 0 }}>
              <Btn
                variant="primary"
                size="sm"
                onClick={() => navigate({ name: 'rescue', prefill: idea.rescuePrefill })}
              >
                按我的情况改
              </Btn>
              <Btn size="sm" variant="ghost" onClick={() => navigate({ name: 'ideasDetail', id: idea.id })}>
                详情
              </Btn>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
