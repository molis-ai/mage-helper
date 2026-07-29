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
import {
  formatWaitingAgeLabel,
  isWaitingStale,
  waitingAgeHours,
} from '../lib/waitingAge';
import { resolveTodayPrimaryActions, TODAY_PRIMARY_MAX } from '../lib/todayActions';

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

  const primaryActions = resolveTodayPrimaryActions(dash);
  const waiting = dash?.waiting || [];
  const pending = dash?.pendingPersonCases || [];
  const pendingCount = dash?.pendingPersonCount ?? pending.length;
  const staleIds = new Set(dash?.waitingStaleIds || []);
  const emptyCopy =
    dash?.emptyActionCopy || '今天没有要你立刻动的事';
  const meetings = dash?.meetingCases || [];
  const riskHints = dash?.projectRiskHints || [];
  const idea = dash?.ideaOfDay;
  const nextEvent = events[0];
  const hasSecondary = waiting.length > 0 || pending.length > 0;

  return (
    <div className="page today" data-testid="today-page">
      <header className="page-header">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 2 }}>
            <h1>今天</h1>
            <Sticker rotate={-4}>注意力已排好</Sticker>
            {pendingCount > 0 && (
              <span className="today-pending-badge" data-testid="today-pending-badge">
                待确认 {pendingCount}
              </span>
            )}
          </div>
          <p className="sub">先办要紧的，最多 {TODAY_PRIMARY_MAX} 条。没有就空着。</p>
        </div>
        <Btn variant="primary" onClick={() => navigate({ name: 'rescue' })}>
          救个急
        </Btn>
      </header>

      <MageBubble mood={primaryActions.length ? 'smirk' : 'wink'}>
        {primaryActions.length
          ? `今天该你动 ${primaryActions.length} 件。点右侧按钮就是下一步，不是瞎逛列表。`
          : `${emptyCopy}。舒服吗？不爽就丢件破事给我。`}
      </MageBubble>

      <div className="today-quick-links" data-testid="today-quick-links">
        <button type="button" className="chip" onClick={() => navigate({ name: 'rescue' })}>
          救个急
        </button>
        <button
          type="button"
          className="chip"
          onClick={() => navigate({ name: 'cases', tab: 'list' })}
        >
          事情
        </button>
        <button
          type="button"
          className="chip"
          onClick={() => navigate({ name: 'cases', tab: 'calendar' })}
        >
          日历
        </button>
        <button type="button" className="chip" onClick={() => navigate({ name: 'battlefield' })}>
          战场
        </button>
        <button type="button" className="chip" onClick={() => navigate({ name: 'settingsModels' })}>
          设置
        </button>
      </div>

      <div className="composer composer-today">
        <label>一秒捕获</label>
        <textarea
          rows={2}
          value={capture}
          onChange={(e) => setCapture(e.target.value)}
          placeholder="粘贴聊天、会议纪要，或一句话破事… ⌘/Ctrl+Enter 丢给马哥"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && capture.trim()) {
              navigate({ name: 'rescue', prefill: capture.trim() });
            }
          }}
        />
        <div className="composer-bar">
          <span className="muted small">也可全局粘贴 / 拖文件 · ⌘K</span>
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

      {/* 主区双栏：左主清单（≤3 + 主动作）· 右会/主意/风险 */}
      <div className="today-board" data-testid="today-board">
        <div className="today-board-main">
          <section
            className="panel panel-primary"
            style={{ paddingTop: 10 }}
            data-testid="today-primary-actions"
          >
            <h2>今天该你动 · 最多 {TODAY_PRIMARY_MAX} 条</h2>
            {primaryActions.length === 0 ? (
              <div className="empty today-empty-enhanced" data-testid="today-queue-empty">
                <MageAvatar mood="cheer" size={56} bounce />
                <p style={{ fontWeight: 800, marginTop: 6 }} data-testid="today-empty-copy">
                  {emptyCopy}
                </p>
                <p className="muted small" style={{ fontWeight: 600, maxWidth: 320, margin: '4px auto 8px' }}>
                  暂时没事要办。上栏丢一句破事就行；配好模型后拆局更准。
                </p>
                <div className="row-actions" style={{ justifyContent: 'center' }}>
                  <Btn
                    size="sm"
                    variant="primary"
                    data-testid="today-empty-rescue"
                    onClick={() => navigate({ name: 'rescue' })}
                  >
                    救个急
                  </Btn>
                  <Btn size="sm" variant="ghost" onClick={() => navigate({ name: 'cases' })}>
                    看全部
                  </Btn>
                </div>
              </div>
            ) : (
              <ul className="today-action-list" data-testid="today-action-list">
                {primaryActions.map((a, idx) => (
                  <li
                    key={a.caseId}
                    className="today-action-item"
                    data-testid="today-action-item"
                    data-action-kind={a.actionKind}
                    data-rank={idx + 1}
                  >
                    <button
                      type="button"
                      className="today-action-hit"
                      data-testid="today-action-open"
                      onClick={() => navigate({ name: 'case', id: a.caseId })}
                    >
                      <div className="today-action-main">
                        <div className="today-action-meta">
                          <span className="today-action-rank" aria-hidden>
                            {idx + 1}
                          </span>
                          <StatusLabel status={a.status} />
                          {a.source === 'meeting' && (
                            <span className="today-action-source">会</span>
                          )}
                        </div>
                        <strong className="today-action-title">{a.title || '未命名'}</strong>
                        {a.goal ? (
                          <span className="muted today-action-goal">{a.goal}</span>
                        ) : a.hint ? (
                          <span className="muted today-action-goal">{a.hint}</span>
                        ) : null}
                      </div>
                      <span
                        className="today-action-cta btn primary sm"
                        data-testid="today-action-cta"
                      >
                        {a.actionLabel || '打开事情'}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <div className="today-board-side">
          <section className="panel" data-testid="today-meeting-panel">
            <h2>
              下一场会{' '}
              {calLoading || calHint ? (
                <span className="muted small">· {calHint || '…'}</span>
              ) : null}
              <button
                type="button"
                className="linkish"
                style={{ marginLeft: 8, fontSize: 12 }}
                onClick={() => navigate({ name: 'cases', tab: 'calendar' })}
                data-testid="today-open-calendar"
              >
                打开日历 →
              </button>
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
                  <Btn size="sm" disabled={meetingBusy} onClick={() => prepMeeting(nextEvent)}>
                    {meetingBusy ? '…' : '会前准备'}
                  </Btn>
                </div>
                {meetings.length > 0 && (
                  <ul className="case-queue" style={{ marginTop: 8 }}>
                    {meetings.slice(0, 2).map((c) => (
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
                )}
              </>
            ) : (
              <div data-testid="today-cal-empty">
                <p className="muted small" style={{ fontWeight: 600, margin: 0 }}>
                  {calHint || '近几小时没有会议'}
                </p>
              </div>
            )}
          </section>

          {idea && (
            <section className="panel idea-card today-idea-compact" data-testid="today-idea">
              <h2>今日馊主意</h2>
              <strong style={{ fontSize: 14.5, fontWeight: 800 }}>{idea.title}</strong>
              <p className="idea-body">{idea.body}</p>
              <div className="row-actions" style={{ marginTop: 0 }}>
                <Btn
                  size="sm"
                  variant="primary"
                  onClick={() =>
                    navigate({ name: 'rescue', prefill: idea.rescuePrefill, ideaId: idea.id })
                  }
                >
                  按我的情况改
                </Btn>
                <Btn
                  size="sm"
                  variant="ghost"
                  onClick={() => navigate({ name: 'ideasDetail', id: idea.id })}
                >
                  详情
                </Btn>
              </div>
            </section>
          )}

          {riskHints.length > 0 && (
            <section className="panel">
              <h2>项目风险</h2>
              <ul className="today-risk-list">
                {riskHints.slice(0, 3).map((h, i) => (
                  <li key={i}>
                    {h}{' '}
                    <button
                      type="button"
                      className="linkish"
                      onClick={() => navigate({ name: 'projects' })}
                    >
                      看
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>

      {hasSecondary && (
        <div className="today-secondary" data-testid="today-secondary">
          {waiting.length > 0 && (
            <section className="panel" data-testid="today-waiting-panel">
              <h2>
                等回应
                {staleIds.size > 0 && (
                  <span className="today-stale-hint" data-testid="today-waiting-stale-hint">
                    {' '}
                   · {staleIds.size} 条过久
                  </span>
                )}
              </h2>
              <ul className="case-queue">
                {waiting.slice(0, 3).map((c) => {
                  const hours = waitingAgeHours(c.updatedAt);
                  const stale = staleIds.has(c.id) || isWaitingStale(hours);
                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        className={`case-queue-item${stale ? ' is-stale-wait' : ''}`}
                        data-testid="today-waiting-item"
                        data-stale={stale ? '1' : '0'}
                        onClick={() => navigate({ name: 'case', id: c.id })}
                      >
                        <StatusLabel status={c.status} />
                        <strong>{c.title}</strong>
                        <span className={stale ? 'muted wait-age stale' : 'muted wait-age'}>
                          {formatWaitingAgeLabel(hours)}
                          {stale ? ' · 可贴回复跟进' : ' · 可贴回复'}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          {pending.length > 0 && (
            <section className="panel" data-testid="today-pending-panel">
              <h2>
                待确认人物{' '}
                <span className="today-pending-badge sm" data-testid="today-pending-count">
                  {pendingCount}
                </span>
              </h2>
              <ul className="case-queue">
                {pending.slice(0, 3).map((c) => (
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
        </div>
      )}
    </div>
  );
}
