import { useEffect, useMemo, useState } from 'react';
import {
  imClearToken,
  imDaemonSet,
  imDaemonStatus,
  imDaemonTick,
  imIngestFeishuJson,
  imIngestForward,
  imIngestSlackJson,
  imIngestTelegramJson,
  imProbeFeishu,
  imProbeSlack,
  imSaveFeishuCreds,
  imSaveSlackCreds,
  imSaveToken,
  imSetAdapter,
  imSetEnabled,
  imStatus,
  type ImStatus,
} from '../lib/ipc';
import {
  guideForAdapter,
  imStatusBadge,
  type ImAdapterId,
  IM_ADAPTER_GUIDES,
  FEISHU_CUSTOM_BOT_WARNING,
} from '../lib/imSetupGuide';
import { openExternalUrl } from '../lib/openExternal';
import { Btn } from './ui';

export function ImConnectorPanel({
  onStatus,
}: {
  onStatus?: (msg: string) => void;
}) {
  const [im, setIm] = useState<ImStatus | null>(null);
  const [adapter, setAdapter] = useState<ImAdapterId>('feishu');
  const [feishuAppId, setFeishuAppId] = useState('');
  const [feishuSecret, setFeishuSecret] = useState('');
  const [imToken, setImToken] = useState('');
  const [slackBot, setSlackBot] = useState('');
  const [slackApp, setSlackApp] = useState('');
  const [imFixture, setImFixture] = useState('');
  const [imCaseId, setImCaseId] = useState('');
  const [busy, setBusy] = useState(false);
  const [localErr, setLocalErr] = useState<string | null>(null);
  const [localOk, setLocalOk] = useState<string | null>(null);
  const [stepsOpen, setStepsOpen] = useState(true);
  const [daemonWanted, setDaemonWanted] = useState(false);
  const [daemonNote, setDaemonNote] = useState('');

  const guide = useMemo(() => guideForAdapter(adapter), [adapter]);
  const badge = imStatusBadge(im, adapter);

  const flash = (msg: string, isErr = false) => {
    if (isErr) {
      setLocalErr(msg);
      setLocalOk(null);
    } else {
      setLocalOk(msg);
      setLocalErr(null);
    }
    onStatus?.(msg);
  };

  const refreshIm = async () => {
    try {
      const st = await imStatus();
      setIm(st);
      const a = (st.adapter || 'feishu') as ImAdapterId;
      if (a === 'telegram' || a === 'forward' || a === 'feishu' || a === 'slack') {
        setAdapter(a);
      }
      try {
        const d = await imDaemonStatus();
        setDaemonWanted(!!d.wanted);
        const note =
          d.runningNote ||
          d.running_note ||
          d.lastIngestNote ||
          d.last_ingest_note ||
          '';
        const auto =
          d.autoLoop ?? d.auto_loop
            ? ` · 自动循环已开${
                d.autoTickCount != null || d.auto_tick_count != null
                  ? `（${d.autoTickCount ?? d.auto_tick_count} ticks）`
                  : ''
              }`
            : '';
        setDaemonNote(note + auto);
      } catch {
        /* daemon optional */
      }
    } catch {
      setIm(null);
    }
  };

  useEffect(() => {
    void refreshIm();
  }, []);

  // 前端常驻：wanted 时周期 tick（与 Rust 后台线程双保险）
  useEffect(() => {
    if (!daemonWanted) return;
    const id = window.setInterval(() => {
      void imDaemonTick()
        .then((t) => {
          if (t.note) setDaemonNote(t.note);
        })
        .catch(() => {
          /* 静默 */
        });
    }, 12_000);
    return () => window.clearInterval(id);
  }, [daemonWanted]);

  const openLink = async (url: string, label?: string) => {
    const r = await openExternalUrl(url);
    if (r.ok) {
      flash(`已打开：${label || url}`);
    } else {
      flash(r.error || '打开链接失败', true);
    }
  };

  const switchAdapter = async (id: ImAdapterId) => {
    setAdapter(id);
    setLocalErr(null);
    try {
      await imSetAdapter(id);
      await refreshIm();
    } catch (e) {
      flash(String(e), true);
    }
  };

  const orderedSteps = useMemo(() => {
    const danger = guide.steps.filter((s) => s.tone === 'danger');
    const rest = guide.steps.filter((s) => s.tone !== 'danger');
    return [...rest, ...danger];
  }, [guide]);

  return (
    <section className="panel im-connector" data-testid="im-connector-panel">
      <header className="im-connector-head">
        <div>
          <h2>IM 机器人 / 连接器</h2>
          <p className="sub" style={{ margin: '4px 0 0' }}>
            把群聊只读写进事情材料。默认关闭，需你显式授权。不替你往群里发话。
          </p>
        </div>
        <span
          className={`im-status-badge ${im?.enabled ? 'on' : 'off'}`}
          data-testid="im-status-badge"
        >
          {badge}
        </span>
      </header>

      {im && (
        <p className="muted small im-auth-hint" style={{ fontWeight: 600, lineHeight: 1.5 }}>
          {im.authHint || im.auth_hint}
          {(im.lastIngestNote || im.last_ingest_note) && (
            <>
              <br />
              最近：{im.lastIngestNote || im.last_ingest_note}
            </>
          )}
        </p>
      )}

      <div className="row-actions im-enable-row">
        <Btn
          size="sm"
          variant={im?.enabled ? 'ghost' : 'primary'}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await imSetEnabled(!im?.enabled);
              await refreshIm();
              flash(im?.enabled ? 'IM 已关闭' : 'IM 已授权启用');
            } catch (e) {
              flash(String(e), true);
            } finally {
              setBusy(false);
            }
          }}
        >
          {im?.enabled ? '关闭授权' : '① 授权启用 IM'}
        </Btn>
      </div>

      <div className="row-actions im-daemon-row" data-testid="im-daemon-controls">
        <Btn
          size="sm"
          variant={daemonWanted ? 'ghost' : 'primary'}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const d = await imDaemonSet(!daemonWanted);
              setDaemonWanted(!!d.wanted);
              setDaemonNote(
                d.runningNote || d.running_note || (d.wanted ? '常驻自动 tick 中' : '已停'),
              );
              flash(
                d.wanted
                  ? '常驻已开：Telegram 将自动 getUpdates 拉消息；飞书/Slack 可粘贴事件 fixture'
                  : '守护已停止（自动拉取暂停）',
              );
              await refreshIm();
            } catch (e) {
              flash(String(e), true);
            } finally {
              setBusy(false);
            }
          }}
        >
          {daemonWanted ? '停止飞书/Slack 常驻' : '启动持续接收常驻'}
        </Btn>
        <Btn
          size="sm"
          variant="ghost"
          disabled={busy || !daemonWanted}
          onClick={async () => {
            setBusy(true);
            try {
              const t = await imDaemonTick();
              flash(t.note || `tick processed=${t.processed}`);
              setDaemonNote(t.note || '');
            } catch (e) {
              flash(String(e), true);
            } finally {
              setBusy(false);
            }
          }}
        >
          立即 tick（调试）
        </Btn>
        {daemonNote && (
          <span
            className="muted small"
            style={{ fontWeight: 600 }}
            data-testid="im-daemon-running-note"
          >
            {daemonWanted ? '● 常驻自动接收 · ' : '○ '}
            {daemonNote}
          </span>
        )}
      </div>

      <div className="chip-grid" data-testid="im-adapter-picker">
        {(Object.keys(IM_ADAPTER_GUIDES) as ImAdapterId[]).map((id) => {
          const g = IM_ADAPTER_GUIDES[id];
          return (
            <button
              key={id}
              type="button"
              className={adapter === id ? 'chip active' : 'chip'}
              data-adapter={id}
              onClick={() => void switchAdapter(id)}
            >
              {g.label}
              <span className="im-chip-sub">{g.short}</span>
            </button>
          );
        })}
      </div>

      <div className="im-guide-toolbar">
        <h3 className="im-guide-title">
          {guide.label} · 配置步骤
          <button
            type="button"
            className="linkish"
            style={{ marginLeft: 10, fontSize: 12 }}
            onClick={() => setStepsOpen((o) => !o)}
          >
            {stepsOpen ? '收起' : '展开'}
          </button>
        </h3>
      </div>

      {stepsOpen && (
        <ol className="im-setup-steps" data-testid={`im-steps-${adapter}`}>
          {orderedSteps.map((step) => (
            <li
              key={step.id}
              className={`im-setup-step ${step.tone === 'danger' ? 'danger' : step.tone === 'warn' ? 'warn' : ''}`}
              data-step={step.id}
            >
              <div className="im-step-n">{step.n > 0 ? step.n : '!'}</div>
              <div className="im-step-body">
                <strong>{step.title}</strong>
                <p>{step.body}</p>
                {step.externalUrl && (
                  <div className="im-step-links">
                    <button
                      type="button"
                      className="btn sm primary"
                      onClick={() => void openLink(step.externalUrl!, step.externalLabel)}
                    >
                      {step.externalLabel || '打开链接'} ↗
                    </button>
                    <button
                      type="button"
                      className="btn sm ghost"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(step.externalUrl!);
                          flash('链接已复制');
                        } catch {
                          flash('复制失败', true);
                        }
                      }}
                    >
                      复制链接
                    </button>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}

      {adapter === 'feishu' && (
        <div className="im-warn-banner" data-testid="feishu-custom-bot-warning">
          {FEISHU_CUSTOM_BOT_WARNING}
        </div>
      )}

      <div className="im-creds" data-testid={`im-creds-${adapter}`}>
        <h3 style={{ fontSize: 14, fontWeight: 800, margin: '12px 0 8px' }}>{guide.credsTitle}</h3>

        {adapter === 'feishu' && (
          <>
            <label className="field">
              App ID
              <input
                value={feishuAppId}
                onChange={(e) => setFeishuAppId(e.target.value)}
                placeholder="cli_…"
                autoComplete="off"
              />
            </label>
            <label className="field">
              App Secret
              <input
                type="password"
                value={feishuSecret}
                onChange={(e) => setFeishuSecret(e.target.value)}
                placeholder="应用凭证 Secret"
                autoComplete="off"
              />
            </label>
            <div className="row-actions">
              <Btn
                size="sm"
                variant="primary"
                disabled={!feishuAppId.trim() || !feishuSecret.trim() || busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await imSaveFeishuCreds(feishuAppId.trim(), feishuSecret.trim());
                    setFeishuSecret('');
                    await refreshIm();
                    flash('飞书凭证已保存到钥匙串');
                  } catch (e) {
                    flash(String(e), true);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                保存飞书凭证
              </Btn>
              <Btn
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await imClearToken('feishu');
                    await refreshIm();
                    flash('飞书凭证已清除');
                  } catch (e) {
                    flash(String(e), true);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                清除
              </Btn>
              <Btn
                size="sm"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const note = await imProbeFeishu();
                    await refreshIm();
                    flash(note);
                  } catch (e) {
                    await refreshIm();
                    flash(String(e), true);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                探测连通
              </Btn>
            </div>
          </>
        )}

        {adapter === 'telegram' && (
          <>
            <label className="field">
              Bot Token
              <input
                type="password"
                placeholder="123456:ABC…"
                value={imToken}
                onChange={(e) => setImToken(e.target.value)}
              />
            </label>
            <div className="row-actions">
              <Btn
                size="sm"
                variant="primary"
                disabled={!imToken.trim() || busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await imSaveToken('telegram', imToken.trim());
                    setImToken('');
                    await refreshIm();
                    flash('Telegram Token 已保存');
                  } catch (e) {
                    flash(String(e), true);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                保存 Token
              </Btn>
              <Btn
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await imClearToken('telegram');
                    await refreshIm();
                    flash('Token 已清除');
                  } catch (e) {
                    flash(String(e), true);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                清除
              </Btn>
            </div>
          </>
        )}

        {adapter === 'slack' && (
          <>
            <label className="field">
              Bot User OAuth Token（xoxb-…）
              <input
                type="password"
                placeholder="xoxb-…"
                value={slackBot}
                onChange={(e) => setSlackBot(e.target.value)}
                autoComplete="off"
              />
            </label>
            <label className="field">
              App-Level Token（可选，Socket Mode xapp-…）
              <input
                type="password"
                placeholder="xapp-…（可选）"
                value={slackApp}
                onChange={(e) => setSlackApp(e.target.value)}
                autoComplete="off"
              />
            </label>
            <div className="row-actions">
              <Btn
                size="sm"
                variant="primary"
                disabled={!slackBot.trim() || busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await imSaveSlackCreds(slackBot.trim(), slackApp.trim() || null);
                    setSlackBot('');
                    setSlackApp('');
                    await refreshIm();
                    flash('Slack 凭证已保存到钥匙串');
                  } catch (e) {
                    flash(String(e), true);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                保存 Slack 凭证
              </Btn>
              <Btn
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await imClearToken('slack');
                    await refreshIm();
                    flash('Slack 凭证已清除');
                  } catch (e) {
                    flash(String(e), true);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                清除
              </Btn>
              <Btn
                size="sm"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const note = await imProbeSlack();
                    await refreshIm();
                    flash(note);
                  } catch (e) {
                    await refreshIm();
                    flash(String(e), true);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                探测连通
              </Btn>
            </div>
          </>
        )}

        {adapter === 'forward' && (
          <p className="muted small" style={{ fontWeight: 600 }}>
            转发模式无需平台 Token。完成上方「授权启用」后，直接粘贴聊天即可。
          </p>
        )}
      </div>

      <div className="im-ingest" data-testid="im-ingest">
        <label className="field">
          可选：写入已有 caseId（空 = 新建救急）
          <input
            value={imCaseId}
            onChange={(e) => setImCaseId(e.target.value)}
            placeholder="case-…"
          />
        </label>
        <label className="field">
          {guide.ingestLabel}
          <textarea
            rows={4}
            value={imFixture}
            onChange={(e) => setImFixture(e.target.value)}
            placeholder={guide.ingestPlaceholder}
          />
        </label>
        <div className="row-actions">
          <Btn
            size="sm"
            variant="primary"
            disabled={busy || !imFixture.trim()}
            onClick={async () => {
              setBusy(true);
              try {
                const t = imFixture.trim();
                const cid = imCaseId.trim() || null;
                if (adapter === 'feishu') {
                  await imIngestFeishuJson(t, cid);
                } else if (adapter === 'slack') {
                  await imIngestSlackJson(t, cid);
                } else if (adapter === 'telegram') {
                  if (t.startsWith('{') && t.includes('result')) {
                    await imIngestTelegramJson(t, cid);
                  } else {
                    await imIngestForward(t, cid);
                  }
                } else {
                  await imIngestForward(t, cid);
                }
                setImFixture('');
                await refreshIm();
                flash('已写入材料（需已授权启用）');
              } catch (e) {
                flash(String(e), true);
              } finally {
                setBusy(false);
              }
            }}
          >
            授权后入库
          </Btn>
        </div>
      </div>

      {localErr && (
        <div className="error" role="alert" data-testid="im-panel-error">
          {localErr}
        </div>
      )}
      {localOk && (
        <div className="status" data-testid="im-panel-ok">
          {localOk}
        </div>
      )}
    </section>
  );
}
