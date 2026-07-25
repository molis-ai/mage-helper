import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  attachMeetingCase,
  calendarCreateEvent,
  calendarDeleteEvent,
  calendarListRange,
  calendarSourceStatus,
  calendarUpdateEvent,
  type CalendarEvent,
  type CalendarSourceStatus,
} from '../lib/ipc';
import { MageBubble } from '../components/MageAvatar';
import { Btn, Select } from '../components/ui';
import { ConfirmDialog } from '../components/ConfirmDialog';
import type { Route } from '../lib/types';
import {
  datetimeLocalToIso,
  formatDatetimeLocal,
  isoToDatetimeLocal,
} from '../lib/datetimeLocal';

function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

function addDays(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

function toIso(d: Date): string {
  return d.toISOString();
}

function fmtLocal(iso: string): string {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso.slice(0, 16);
  return new Date(t).toLocaleString(undefined, {
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function sourceOf(ev: CalendarEvent): string {
  return ev.sourceId || ev.source_id || 'local';
}

function labelOf(ev: CalendarEvent): string {
  return ev.sourceLabel || ev.source_label || sourceOf(ev);
}

function canCreate(st: CalendarSourceStatus | undefined): boolean {
  if (!st) return false;
  return !!(st.capabilities?.canCreate ?? st.capabilities?.can_create);
}

function canWrite(st: CalendarSourceStatus | undefined): boolean {
  if (!st) return false;
  return !!(
    (st.capabilities?.canUpdate ?? st.capabilities?.can_update) ||
    (st.capabilities?.canDelete ?? st.capabilities?.can_delete)
  );
}

type FormState = {
  title: string;
  start: string;
  end: string;
  location: string;
  description: string;
};

const emptyForm = (): FormState => {
  const s = new Date();
  s.setMinutes(0, 0, 0);
  s.setHours(s.getHours() + 1);
  const e = new Date(s.getTime() + 60 * 60 * 1000);
  return {
    title: '',
    start: formatDatetimeLocal(s),
    end: formatDatetimeLocal(e),
    location: '',
    description: '',
  };
};

export function CalendarPage({
  provider,
  model,
  navigate,
  embedded = false,
}: {
  provider: string;
  model: string | null;
  navigate: (r: Route) => void;
  /** 嵌在「事情」Tab 内 */
  embedded?: boolean;
}) {
  const [anchor, setAnchor] = useState(() => startOfDay(new Date()));
  const [rangeDays, setRangeDays] = useState(7);
  const [sourceFilter, setSourceFilter] = useState<string>('');
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [sources, setSources] = useState<CalendarSourceStatus[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<CalendarEvent | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editSource, setEditSource] = useState('fixture');
  const [form, setForm] = useState<FormState>(emptyForm);
  const [pendingDelete, setPendingDelete] = useState<CalendarEvent | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const range = useMemo(() => {
    const start = startOfDay(anchor);
    const end = addDays(start, rangeDays);
    return { start: toIso(start), end: toIso(end) };
  }, [anchor, rangeDays]);

  const refresh = useCallback(async () => {
    setBusy(true);
    setErr(null);
    try {
      const [st, list] = await Promise.all([
        calendarSourceStatus(),
        calendarListRange(range.start, range.end, sourceFilter || null),
      ]);
      setSources(st || []);
      setEvents(list || []);
    } catch (e) {
      setErr(String(e));
      setEvents([]);
    } finally {
      setBusy(false);
    }
  }, [range.start, range.end, sourceFilter]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const writableSources = sources.filter(
    (s) =>
      (s.connected || s.id === 'fixture') &&
      canCreate(s),
  );

  const openCreate = () => {
    setEditingId(null);
    setEditSource(writableSources[0]?.id || 'fixture');
    setForm(emptyForm());
    setFormOpen(true);
  };

  const openEdit = (ev: CalendarEvent) => {
    setEditingId(ev.id);
    setEditSource(sourceOf(ev));
    setForm({
      title: ev.title || '',
      start: isoToDatetimeLocal(ev.start),
      end: isoToDatetimeLocal(ev.end),
      location: ev.location || '',
      description: ev.description || '',
    });
    setFormOpen(true);
    setSelected(ev);
  };

  const saveForm = async () => {
    if (!form.title.trim()) {
      setErr('请填写标题');
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const payload = {
        title: form.title.trim(),
        start: datetimeLocalToIso(form.start),
        end: datetimeLocalToIso(form.end),
        location: form.location.trim() || null,
        description: form.description.trim() || null,
        attendees: [] as string[],
        allDay: false,
      };
      if (editingId) {
        await calendarUpdateEvent(editingId, payload, editSource);
        setNote('已更新事件');
      } else {
        await calendarCreateEvent(editSource, payload);
        setNote('已创建事件');
      }
      setFormOpen(false);
      await refresh();
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  const doDelete = async () => {
    if (!pendingDelete) return;
    setBusy(true);
    try {
      await calendarDeleteEvent(pendingDelete.id, sourceOf(pendingDelete));
      setPendingDelete(null);
      setSelected(null);
      setNote('已删除');
      await refresh();
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  const prepCase = async (ev: CalendarEvent) => {
    setBusy(true);
    setErr(null);
    try {
      const c = await attachMeetingCase(provider, model, {
        id: ev.id,
        title: ev.title,
        start: ev.start,
        end: ev.end,
        meeting_url: ev.meetingUrl ?? ev.meeting_url ?? null,
        attendees: ev.attendees || [],
        location: ev.location,
      });
      navigate({ name: 'case', id: c.id });
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  const disconnectedCloud = sources.filter(
    (s) =>
      (s.id === 'google' || s.id === 'outlook' || s.id === 'feishu') &&
      !(s.hasCredentials ?? s.has_credentials) &&
      !s.connected,
  );

  return (
    <div
      className={embedded ? 'matters-embed calendar-page' : 'page calendar-page'}
      data-testid="calendar-page"
    >
      <ConfirmDialog
        open={!!pendingDelete}
        title={pendingDelete ? `删除「${pendingDelete.title}」？` : ''}
        body="删除后无法恢复。"
        busy={busy}
        confirmLabel="删除"
        onCancel={() => setPendingDelete(null)}
        onConfirm={doDelete}
      />

      <header className="page-header">
        <div>
          <h1>{embedded ? '日程' : '日历'}</h1>
          <p className="sub">本机日历 · 试用日历 · Google / Outlook / 飞书</p>
        </div>
        <div className="row-actions" style={{ marginTop: 0 }}>
          {!embedded && (
            <Btn size="sm" variant="ghost" onClick={() => navigate({ name: 'today' })}>
              ← 今天
            </Btn>
          )}
          <Btn size="sm" variant="ghost" onClick={() => navigate({ name: 'settingsCalendar' })}>
            连接日历
          </Btn>
          <Btn
            size="sm"
            variant="primary"
            onClick={openCreate}
            disabled={!writableSources.length}
            data-testid="calendar-create-btn"
          >
            + 新建事件
          </Btn>
        </div>
      </header>

      <MageBubble mood="guide">
        先看一周会议，点一条可做会前准备。没连云日历时，可用「试用日历」增删改；本机日历需系统授权。
      </MageBubble>

      {note && (
        <div className="banner" data-testid="calendar-note">
          ✓ {note}
        </div>
      )}
      {err && <div className="error">{err}</div>}

      <div className="calendar-toolbar panel" data-testid="calendar-toolbar">
        <div className="row-actions" style={{ flexWrap: 'wrap' }}>
          <Btn size="sm" onClick={() => setAnchor(addDays(anchor, -rangeDays))} disabled={busy}>
            ← 上一段
          </Btn>
          <Btn size="sm" onClick={() => setAnchor(startOfDay(new Date()))} disabled={busy}>
            今天
          </Btn>
          <Btn size="sm" onClick={() => setAnchor(addDays(anchor, rangeDays))} disabled={busy}>
            下一段 →
          </Btn>
          <Select
            size="sm"
            label="范围"
            value={String(rangeDays)}
            onChange={(e) => setRangeDays(Number(e.target.value) || 7)}
          >
            <option value="1">日</option>
            <option value="7">周</option>
            <option value="14">两周</option>
          </Select>
          <Select
            size="sm"
            label="来源"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
          >
            <option value="">全部来源</option>
            {sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
                {s.connected || s.id === 'fixture' || s.id === 'local' ? '' : ' · 未连接'}
              </option>
            ))}
          </Select>
          <Btn size="sm" variant="ghost" onClick={refresh} disabled={busy}>
            {busy ? '…' : '刷新'}
          </Btn>
        </div>
        <p className="muted small" style={{ margin: '8px 0 0', fontWeight: 600 }}>
          {fmtLocal(range.start)} → {fmtLocal(range.end)} · {events.length} 条
        </p>
      </div>

      {disconnectedCloud.length > 0 && (
        <div className="panel calendar-disconnected" data-testid="calendar-disconnected">
          <h2>未连接的云日历</h2>
          <ul className="calendar-source-chips">
            {disconnectedCloud.map((s) => (
              <li key={s.id}>
                <span className="pill">{s.label}</span>
                <span className="muted small">{s.note}</span>
              </li>
            ))}
          </ul>
          <Btn size="sm" onClick={() => navigate({ name: 'settingsCalendar' })}>
            去设置连接云日历
          </Btn>
        </div>
      )}

      <div className="calendar-layout">
        <section className="panel calendar-list-panel" data-testid="calendar-event-list">
          <h2>日程</h2>
          {events.length === 0 && !busy && (
            <div className="empty" data-testid="calendar-empty">
              <p style={{ fontWeight: 800 }}>这段时间没有安排</p>
              <p className="muted small" style={{ fontWeight: 600 }}>
                可以换个范围、连上云日历，或新建一条。
              </p>
              {writableSources.length > 0 && (
                <Btn size="sm" variant="primary" onClick={openCreate}>
                  新建事件
                </Btn>
              )}
            </div>
          )}
          <ul className="case-queue">
            {events.map((ev) => (
              <li key={`${sourceOf(ev)}:${ev.id}`}>
                <button
                  type="button"
                  className={`case-queue-item${selected?.id === ev.id ? ' is-active' : ''}`}
                  data-testid="calendar-event-row"
                  onClick={() => setSelected(ev)}
                >
                  <span className="pill">{labelOf(ev)}</span>
                  <strong>{ev.title || '（无标题）'}</strong>
                  <span className="muted">{fmtLocal(ev.start)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section className="panel calendar-detail-panel" data-testid="calendar-detail">
          <h2>详情</h2>
          {!selected && (
            <p className="muted" style={{ fontWeight: 600 }}>
              点左侧一条查看；可会前准备、编辑或删除（视源能力）。
            </p>
          )}
          {selected && (
            <div data-testid="calendar-detail-body">
              <h3 style={{ marginTop: 0 }}>{selected.title}</h3>
              <p className="muted small" style={{ fontWeight: 600 }}>
                {labelOf(selected)} · {sourceOf(selected)}
              </p>
              <p>
                <strong>开始</strong> {fmtLocal(selected.start)}
              </p>
              <p>
                <strong>结束</strong> {fmtLocal(selected.end)}
              </p>
              {selected.location && (
                <p>
                  <strong>地点</strong> {selected.location}
                </p>
              )}
              {(selected.meetingUrl || selected.meeting_url) && (
                <p>
                  <strong>链接</strong>{' '}
                  <a href={selected.meetingUrl || selected.meeting_url || '#'} target="_blank" rel="noreferrer">
                    会议
                  </a>
                </p>
              )}
              {(selected.attendees || []).length > 0 && (
                <p>
                  <strong>参会</strong> {selected.attendees.join('、')}
                </p>
              )}
              <div className="row-actions" style={{ marginTop: 12 }}>
                <Btn size="sm" variant="primary" disabled={busy} onClick={() => prepCase(selected)}>
                  会前准备
                </Btn>
                {canWrite(sources.find((s) => s.id === sourceOf(selected))) && (
                  <>
                    <Btn size="sm" onClick={() => openEdit(selected)} disabled={busy}>
                      编辑
                    </Btn>
                    <Btn
                      size="sm"
                      variant="ghost"
                      onClick={() => setPendingDelete(selected)}
                      disabled={busy}
                      data-testid="calendar-delete-btn"
                    >
                      删除
                    </Btn>
                  </>
                )}
              </div>
            </div>
          )}
        </section>
      </div>

      {formOpen && (
        <div
          className="relation-graph-overlay"
          data-testid="calendar-event-form"
          role="dialog"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setFormOpen(false);
          }}
        >
          <div className="panel relation-graph-sheet" style={{ maxWidth: 480 }}>
            <div className="page-header" style={{ marginBottom: 8 }}>
              <h2 style={{ margin: 0 }}>{editingId ? '编辑事件' : '新建事件'}</h2>
              <Btn size="sm" variant="ghost" onClick={() => setFormOpen(false)}>
                关闭
              </Btn>
            </div>
            {!editingId && (
              <div className="field">
                <Select
                  label="写入源"
                  value={editSource}
                  onChange={(e) => setEditSource(e.target.value)}
                >
                  {writableSources.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </Select>
              </div>
            )}
            <div className="field">
              <label>标题</label>
              <input
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                data-testid="calendar-form-title"
              />
            </div>
            <div className="field">
              <label>开始</label>
              <input
                type="datetime-local"
                value={form.start}
                onChange={(e) => setForm({ ...form, start: e.target.value })}
              />
            </div>
            <div className="field">
              <label>结束</label>
              <input
                type="datetime-local"
                value={form.end}
                onChange={(e) => setForm({ ...form, end: e.target.value })}
              />
            </div>
            <div className="field">
              <label>地点</label>
              <input
                value={form.location}
                onChange={(e) => setForm({ ...form, location: e.target.value })}
              />
            </div>
            <div className="field">
              <label>备注</label>
              <textarea
                rows={2}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
              />
            </div>
            <div className="row-actions">
              <Btn size="sm" variant="primary" disabled={busy} onClick={saveForm} data-testid="calendar-form-save">
                保存
              </Btn>
              <Btn size="sm" variant="ghost" onClick={() => setFormOpen(false)}>
                取消
              </Btn>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
