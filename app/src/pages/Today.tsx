import { useEffect, useState } from 'react';
import {
  attachMeetingCase,
  getTodayDashboard,
  getUpcomingEvents,
  type CalendarEvent,
  type TodayDashboard,
} from '../lib/ipc';
import { MageAvatar, MageBubble } from '../components/MageAvatar';
import { Btn, StatusLabel, Sticker } from '../components/ui';
import type { Route } from '../lib/types';

export function Today({
  provider,
  model,
  navigate,
}: {
  provider: string;
  model: string | null;
  navigate: (r: Route) => void;
}) {
  const [dash, setDash] = useState<TodayDashboard | null>(null);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [calLoading, setCalLoading] = useState(true);
  const [calHint, setCalHint] = useState<string | null>('日历后台加载…');
  const [err, setErr] = useState<string | null>(null);
  const [meetingBusy, setMeetingBusy] = useState(false);
  const [capture, setCapture] = useState('');

  // 本地 dashboard 先出屏；日历完全后台、不阻塞渲染
  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const d = await getTodayDashboard();
        if (!cancelled) setDash(d);
      } catch (e) {
        if (!cancelled) setErr(String(e));
      }
    })();

    // 下一帧再拉日历，保证主队列先 paint
    const t = window.setTimeout(() => {
      setCalLoading(true);
      getUpcomingEvents(60 * 3)
        .then((e) => {
          if (cancelled) return;
          setEvents(e || []);
          setCalHint(null);
        })
        .catch(() => {
          if (!cancelled) {
            setEvents([]);
            setCalHint('日历暂不可用（可忽略，本地待办已就绪）');
          }
        })
        .finally(() => {
          if (!cancelled) setCalLoading(false);
        });
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, []);

  const prepMeeting = async (ev: CalendarEvent) => {
    setMeetingBusy(true);
    try {
      const c = await attachMeetingCase(provider, model, ev);
      navigate({ name: 'case', id: c.id });
    } catch (e) {
      setErr(String(e));
    } finally {
      setMeetingBusy(false);
    }
  };

  const cases = dash?.actionQueue || [];
  const waiting = dash?.waiting || [];
  const pending = dash?.pendingPersonCases || [];
  const meetings = dash?.meetingCases || [];
  const riskHints = dash?.projectRiskHints || [];
  const idea = dash?.ideaOfDay;
  const nextEvent = events[0];

  return (
    <div className="page today">
      <header className="page-header">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
            <h1>今天</h1>
            <Sticker rotate={-4}>注意力已排好</Sticker>
          </div>
          <p className="sub">先办要紧的。没有假待办。</p>
        </div>
        <Btn variant="primary" onClick={() => navigate({ name: 'rescue' })}>
          ⚡ 救个急
        </Btn>
      </header>

      <MageBubble mood={cases.length ? 'smirk' : 'wink'}>
        {cases.length
          ? `有 ${cases.length} 件需要你动一下。点进去就是工作台。`
          : '今天没有要你立刻动的事。舒服吗？不爽就丢件破事给我。'}
      </MageBubble>

      <div className="composer">
        <label>一秒捕获</label>
        <textarea
          rows={2}
          value={capture}
          onChange={(e) => setCapture(e.target.value)}
          placeholder="今天又遇到什么破事了？"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && capture.trim()) {
              navigate({ name: 'rescue', prefill: capture.trim() });
            }
          }}
        />
        <div className="composer-bar">
          <span className="muted small">⌘/Ctrl + Enter 进救个急</span>
          <Btn
            size="sm"
            variant="primary"
            disabled={!capture.trim()}
            onClick={() => navigate({ name: 'rescue', prefill: capture.trim() })}
          >
            丢给马哥
          </Btn>
        </div>
      </div>

      {err && <div className="error">{err}</div>}
      {!dash && !err && <p className="muted">加载本地待办…</p>}

      <section className="panel panel-primary" style={{ paddingTop: 10 }}>
        <h2>主队列 · 最多 3 条</h2>
        {cases.length === 0 ? (
          <div className="empty" data-testid="today-queue-empty">
            <MageAvatar mood="cheer" size={72} bounce />
            <p>主队列空着——没有要你立刻动的事。</p>
            <div className="row-actions" style={{ justifyContent: 'center' }}>
              <Btn variant="primary" onClick={() => navigate({ name: 'rescue' })}>
                ⚡ 救个急
              </Btn>
              <Btn variant="ghost" onClick={() => navigate({ name: 'cases' })}>
                看全部事情
              </Btn>
            </div>
          </div>
        ) : (
          <ul className="case-queue">
            {cases.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className="case-queue-item"
                  onClick={() => navigate({ name: 'case', id: c.id })}
                >
                  <StatusLabel status={c.status} />
                  <strong>{c.title || '未命名'}</strong>
                  {c.goal && <span className="muted">{c.goal}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {waiting.length > 0 && (
        <section className="panel">
          <h2>等回应 · 可轻问结果</h2>
          <ul className="case-queue">
            {waiting.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className="case-queue-item"
                  onClick={() => navigate({ name: 'case', id: c.id })}
                >
                  <StatusLabel status={c.status} />
                  <strong>{c.title}</strong>
                  <span className="muted">点进可贴回复</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {pending.length > 0 && (
        <section className="panel">
          <h2>待确认人物 · 角标不抢主列</h2>
          <ul className="case-queue">
            {pending.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className="case-queue-item"
                  onClick={() => navigate({ name: 'case', id: c.id })}
                >
                  <StatusLabel status="resolved" />
                  <strong>{c.title}</strong>
                  <span className="muted">
                    {(c.personCandidates || []).map((p) => p.name).join('、') || '有候选'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="panel">
        <h2>
          下一场会{' '}
          {calLoading || calHint ? (
            <span className="muted small">· {calHint || '…'}</span>
          ) : null}
        </h2>
        {nextEvent ? (
          <>
            <div className="meeting-row">
              <div>
                <strong style={{ fontWeight: 800 }}>{nextEvent.title || '（无标题）'}</strong>
                <div className="muted small">
                  {nextEvent.start} · {nextEvent.attendees?.length || 0} 人
                </div>
              </div>
              <Btn disabled={meetingBusy} onClick={() => prepMeeting(nextEvent)}>
                {meetingBusy ? '准备中…' : '会前准备 · 挂 Case'}
              </Btn>
            </div>
            <p className="muted small" style={{ marginTop: 8 }}>
              会前会建成「会前：…」Case，可进工作台继续跟进。
            </p>
          </>
        ) : (
          <div data-testid="today-cal-empty">
            <p className="muted" style={{ fontWeight: 600, marginBottom: 8 }}>
              {calHint || '近几小时暂无日历事件（未授权/超时也不挡主队列）'}
            </p>
            {!calLoading && (
              <p className="muted small">
                有会时点「会前准备」会挂 Case。也可从
                <button type="button" className="linkish" onClick={() => navigate({ name: 'rescue' })}>
                  救个急
                </button>
                手记一件。
              </p>
            )}
          </div>
        )}
      </section>

      {meetings.length > 0 && (
        <section className="panel">
          <h2>进行中的会前 Case</h2>
          <ul className="case-queue">
            {meetings.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className="case-queue-item"
                  onClick={() => navigate({ name: 'case', id: c.id })}
                >
                  <StatusLabel status={c.status} />
                  <strong>{c.title}</strong>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {riskHints.length > 0 && (
        <section className="panel">
          <h2>项目风险轻提示</h2>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {riskHints.map((h, i) => (
              <li key={i} style={{ fontWeight: 600 }}>
                {h}{' '}
                <button type="button" className="linkish" onClick={() => navigate({ name: 'projects' })}>
                  看项目
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {idea && (
        <section className="panel idea-card">
          <h2>今日馊主意</h2>
          <strong style={{ fontSize: 16, fontWeight: 800 }}>{idea.title}</strong>
          <p className="muted" style={{ fontWeight: 600, margin: '6px 0 10px' }}>
            {idea.body}
          </p>
          <Btn
            size="sm"
            variant="primary"
            onClick={() => navigate({ name: 'rescue', prefill: idea.rescuePrefill })}
          >
            按我的情况改
          </Btn>
          <Btn size="sm" variant="ghost" onClick={() => navigate({ name: 'ideasDetail', id: idea.id })}>
            看详情
          </Btn>
        </section>
      )}
    </div>
  );
}
