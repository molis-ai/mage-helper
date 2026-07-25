import { useEffect, useState } from 'react';
import {
  calendarClearToken,
  calendarProbeSource,
  calendarSaveToken,
  calendarSourceStatus,
  type CalendarSourceStatus,
} from '../lib/ipc';
import { Btn } from './ui';

/** 设置页：多源日历连接（token 进钥匙串） */
export function CalendarConnectPanel({ onStatus }: { onStatus?: (msg: string) => void }) {
  const [sources, setSources] = useState<CalendarSourceStatus[]>([]);
  const [tokens, setTokens] = useState<Record<string, string>>({});
  const [feishuCalId, setFeishuCalId] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const refresh = async () => {
    try {
      setSources(await calendarSourceStatus());
      setErr(null);
    } catch (e) {
      setErr(String(e));
    }
  };

  useEffect(() => {
    refresh();
  }, []);

  const save = async (id: string) => {
    const t = tokens[id]?.trim();
    if (!t) {
      setErr('请粘贴 token');
      return;
    }
    setBusy(id);
    setErr(null);
    try {
      await calendarSaveToken(id, t, id === 'feishu' ? feishuCalId || null : null);
      setTokens({ ...tokens, [id]: '' });
      onStatus?.(`${id} 凭证已保存到钥匙串`);
      await refresh();
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(null);
    }
  };

  const clear = async (id: string) => {
    setBusy(id);
    try {
      await calendarClearToken(id);
      onStatus?.(`${id} 凭证已清除`);
      await refresh();
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(null);
    }
  };

  const probe = async (id: string) => {
    setBusy(id);
    setErr(null);
    try {
      const msg = await calendarProbeSource(id);
      onStatus?.(msg);
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(null);
    }
  };

  const cloud = sources.filter((s) => ['google', 'outlook', 'feishu'].includes(s.id));

  return (
    <section className="panel" data-testid="calendar-connect-panel">
      <h2>日历连接</h2>
      <p className="muted small" style={{ fontWeight: 600, lineHeight: 1.5 }}>
        本机日历自动只读。Google / Outlook / 飞书：粘贴 OAuth access token（与 IM 一样进钥匙串）。无 token
        时用「本地可写（演示）」做 CRUD。完整 OAuth 浏览器流可后置。
      </p>
      {err && <div className="error">{err}</div>}
      <ul className="master-list" style={{ marginTop: 8 }}>
        {sources
          .filter((s) => s.id === 'local' || s.id === 'fixture')
          .map((s) => (
            <li key={s.id}>
              <div className="side-card">
                <strong>{s.label}</strong>
                <span className={`im-status-badge ${s.connected ? 'on' : 'off'}`} style={{ marginLeft: 8 }}>
                  {s.connected ? '可用' : '不可用'}
                </span>
                <p className="muted small" style={{ margin: '6px 0 0', fontWeight: 600 }}>
                  {s.note}
                </p>
              </div>
            </li>
          ))}
      </ul>
      {cloud.map((s) => {
        const has = s.hasCredentials ?? s.has_credentials;
        return (
          <div key={s.id} className="provider-row" data-testid={`cal-source-${s.id}`}>
            <div className="provider-info">
              <strong style={{ fontWeight: 800 }}>
                {s.label}
                <span className="pill" style={{ marginLeft: 8, opacity: has ? 1 : 0.7 }}>
                  {has ? '已存 token' : '未配'}
                </span>
              </strong>
              <div className="muted small">{s.note}</div>
            </div>
            <input
              type="password"
              placeholder={has ? '已保存（输入新值覆盖）' : '粘贴 access token'}
              value={tokens[s.id] ?? ''}
              onChange={(e) => setTokens({ ...tokens, [s.id]: e.target.value })}
            />
            {s.id === 'feishu' && (
              <input
                type="text"
                placeholder="必填 calendar_id（feishu.cn_…@group.calendar.feishu.cn，勿填 primary）"
                value={feishuCalId}
                onChange={(e) => setFeishuCalId(e.target.value)}
                data-testid="feishu-calendar-id-input"
              />
            )}
            <div className="provider-actions">
              <Btn size="sm" variant="primary" disabled={busy === s.id} onClick={() => save(s.id)}>
                保存
              </Btn>
              <Btn size="sm" disabled={busy === s.id || !has} onClick={() => probe(s.id)}>
                探测
              </Btn>
              {has && (
                <Btn size="sm" variant="ghost" disabled={busy === s.id} onClick={() => clear(s.id)}>
                  清除
                </Btn>
              )}
            </div>
          </div>
        );
      })}
    </section>
  );
}
