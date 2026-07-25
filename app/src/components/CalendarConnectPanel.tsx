import { useEffect, useState } from 'react';
import {
  calendarClearToken,
  calendarConnectGuides,
  calendarProbeSource,
  calendarSaveToken,
  calendarSourceStatus,
  type CalendarConnectGuide,
  type CalendarSourceStatus,
} from '../lib/ipc';
import { openExternalUrl } from '../lib/openExternal';
import {
  clientConnectGuide,
  isCloudConnected,
  normalizeGuide,
  type ClientConnectGuide,
} from '../lib/calendarConnect';
import { Btn } from './ui';

/** 设置页：多源日历连接（OAuth 入口 + token 进钥匙串） */
export function CalendarConnectPanel({ onStatus }: { onStatus?: (msg: string) => void }) {
  const [sources, setSources] = useState<CalendarSourceStatus[]>([]);
  const [guides, setGuides] = useState<Record<string, ClientConnectGuide>>({});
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
    (async () => {
      try {
        const list = await calendarConnectGuides();
        const map: Record<string, ClientConnectGuide> = {};
        for (const g of list || []) {
          const n = normalizeGuide(g as CalendarConnectGuide);
          map[n.sourceId] = n;
        }
        // 兜底：后端未返回时用前端纯数据
        for (const id of ['google', 'outlook', 'feishu']) {
          if (!map[id]) {
            const c = clientConnectGuide(id);
            if (c) map[id] = c;
          }
        }
        setGuides(map);
      } catch {
        const map: Record<string, ClientConnectGuide> = {};
        for (const id of ['google', 'outlook', 'feishu']) {
          const c = clientConnectGuide(id);
          if (c) map[id] = c;
        }
        setGuides(map);
      }
    })();
  }, []);

  const save = async (id: string) => {
    const t = tokens[id]?.trim();
    if (!t) {
      setErr('请粘贴 token');
      return;
    }
    if (id === 'feishu' && !feishuCalId.trim()) {
      setErr('飞书需填写真实 calendar_id（勿填 primary）');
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
      if (msg.startsWith('SKIP') || msg.includes('缺少')) {
        /* honest skip — do not claim connected */
      }
      await refresh();
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(null);
    }
  };

  const openAuth = async (id: string) => {
    const g = guides[id] || clientConnectGuide(id);
    if (!g?.authUrl) {
      setErr('无授权入口链接');
      return;
    }
    const r = await openExternalUrl(g.authUrl);
    if (r.ok) onStatus?.(`已打开 ${g.authLabel}`);
    else setErr(r.error || '无法打开授权页');
  };

  const cloud = sources.filter((s) => ['google', 'outlook', 'feishu'].includes(s.id));

  return (
    <section className="panel" data-testid="calendar-connect-panel">
      <h2>日历连接</h2>
      <p className="muted small" style={{ fontWeight: 600, lineHeight: 1.5 }}>
        本机日历可读可写（需系统「隐私 → 日历」授权）。云日历：先打开授权页获取 token，再粘贴保存到钥匙串。无 token
        时用「本地可写（演示）」做 CRUD；探测不会在无凭证时假装已连接。
      </p>
      {err && <div className="error">{err}</div>}
      <ul className="master-list" style={{ marginTop: 8 }}>
        {sources
          .filter((s) => s.id === 'local' || s.id === 'fixture')
          .map((s) => (
            <li key={s.id}>
              <div className="side-card">
                <strong>{s.label}</strong>
                <span
                  className={`im-status-badge ${s.connected ? 'on' : 'off'}`}
                  style={{ marginLeft: 8 }}
                >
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
        const has = !!(s.hasCredentials ?? s.has_credentials);
        const connected = isCloudConnected(s);
        const g = guides[s.id] || clientConnectGuide(s.id);
        return (
          <div key={s.id} className="provider-row" data-testid={`cal-source-${s.id}`}>
            <div className="provider-info">
              <strong style={{ fontWeight: 800 }}>
                {s.label}
                <span className="pill" style={{ marginLeft: 8, opacity: connected ? 1 : 0.7 }}>
                  {connected ? '已连接' : has ? '凭证不完整' : '未配'}
                </span>
              </strong>
              <div className="muted small">{s.note}</div>
              {g && (
                <ol
                  className="calendar-oauth-steps"
                  data-testid={`cal-oauth-steps-${s.id}`}
                  style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 12, fontWeight: 600 }}
                >
                  {g.steps.map((step, i) => (
                    <li key={i}>{step}</li>
                  ))}
                </ol>
              )}
              {g?.scopes && (
                <p className="muted small" style={{ margin: '4px 0 0', fontWeight: 600 }}>
                  范围：<code>{g.scopes}</code>
                </p>
              )}
            </div>
            <div className="provider-actions" style={{ marginBottom: 6 }}>
              <Btn
                size="sm"
                variant="primary"
                data-testid={`cal-open-auth-${s.id}`}
                onClick={() => openAuth(s.id)}
              >
                {g?.authLabel || '打开授权页'}
              </Btn>
            </div>
            <input
              type="password"
              placeholder={g?.tokenHint || (has ? '已保存（输入新值覆盖）' : '粘贴 access token')}
              value={tokens[s.id] ?? ''}
              onChange={(e) => setTokens({ ...tokens, [s.id]: e.target.value })}
              data-testid={`cal-token-${s.id}`}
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
                保存凭证
              </Btn>
              <Btn size="sm" disabled={busy === s.id} onClick={() => probe(s.id)} data-testid={`cal-probe-${s.id}`}>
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
