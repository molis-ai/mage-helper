import { useEffect, useState } from 'react';
import {
  clearEgressAudits,
  deleteApiKey,
  getStoredModel,
  getStoredProvider,
  getWorld,
  imClearToken,
  imIngestFeishuJson,
  imIngestForward,
  imIngestTelegramJson,
  imProbeFeishu,
  imSaveFeishuCreds,
  imSaveToken,
  imSetAdapter,
  imSetEnabled,
  imStatus,
  listEgressAudits,
  listProviders,
  saveApiKey,
  saveWorld,
  setStoredModel,
  setStoredProvider,
  testApiKey,
  type EgressAuditEntry,
  type ImStatus,
  type ProviderInfo,
  type WorldProfile,
} from '../lib/ipc';
import { MageBubble } from '../components/MageAvatar';
import { Btn } from '../components/ui';
import { ConfirmDialog } from '../components/ConfirmDialog';

const PURPOSE_LABEL: Record<string, string> = {
  analyze: '拆局',
  advice: '给方案',
  revise: '贴回复重算',
  rewrite: '改写话术',
  share: '分享卡',
  enrich: '实体更新',
  followup: '追问',
  other: '其他',
};

type ConfirmSpec = {
  title: string;
  body?: string;
  confirmLabel?: string;
  onConfirm: () => Promise<void> | void;
};

export function SettingsPage({
  onProvidersChange,
  onWorldChange,
}: {
  onProvidersChange: (p: ProviderInfo[], active: string, model: string | null) => void;
  onWorldChange?: (w: WorldProfile) => void;
}) {
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [active, setActive] = useState(getStoredProvider());
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [testing, setTesting] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [world, setWorld] = useState<WorldProfile | null>(null);
  const [audits, setAudits] = useState<EgressAuditEntry[]>([]);
  const [auditErr, setAuditErr] = useState<string | null>(null);
  const [auditOpen, setAuditOpen] = useState(false);
  const [im, setIm] = useState<ImStatus | null>(null);
  const [imToken, setImToken] = useState('');
  const [imFixture, setImFixture] = useState('');
  const [imCaseId, setImCaseId] = useState('');
  const [feishuAppId, setFeishuAppId] = useState('');
  const [feishuSecret, setFeishuSecret] = useState('');
  const [imAdapter, setImAdapterLocal] = useState<'telegram' | 'feishu' | 'forward'>('feishu');
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const refresh = async () => {
    const list = await listProviders();
    setProviders(list);
    onProvidersChange(list, active, getStoredModel());
  };

  const refreshAudits = async () => {
    try {
      setAudits(await listEgressAudits(40));
      setAuditErr(null);
    } catch (e) {
      setAuditErr(String(e));
      setAudits([]);
    }
  };

  const refreshIm = async () => {
    try {
      setIm(await imStatus());
    } catch {
      setIm(null);
    }
  };

  useEffect(() => {
    refresh();
    getWorld().then(setWorld).catch(() => setWorld(null));
    refreshIm();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = async (id: string) => {
    const key = keys[id];
    if (!key) return;
    await saveApiKey(id, key);
    setStatus(`${id} 已保存 ✓`);
    setKeys({});
    await refresh();
  };

  const remove = async (id: string) => {
    await deleteApiKey(id);
    setStatus(`${id} 已删除`);
    await refresh();
  };

  const test = async (id: string) => {
    setTesting(id);
    setStatus(null);
    try {
      await testApiKey(id);
      setStatus(
        id === 'minimax-cn'
          ? 'MiniMax 国内 · MiniMax-M3 测连通过 ✓'
          : id === 'minimax'
            ? 'MiniMax 国际测连通过 ✓（国内 Key 请改用「MiniMax 国内」）'
            : `${id} Key 验证通过 ✓`,
      );
      // 测连成功后自动切到该 provider
      setActive(id);
      setStoredProvider(id);
      const p = providers.find((x) => x.id === id);
      const model = p?.default_model ?? null;
      setStoredModel(model);
      onProvidersChange(await listProviders(), id, model);
    } catch (e) {
      const msg = String(e);
      setStatus(
        `${id} 验证失败：${msg}${
          id === 'minimax'
            ? ' —— 若是国内 Key，请改选「MiniMax 国内」再测。'
            : id === 'minimax-cn'
              ? ' —— 确认 Key 来自 platform.minimaxi.com，模型 MiniMax-M3。'
              : ''
        }`,
      );
    } finally {
      setTesting(null);
    }
  };

  const setActiveProvider = (id: string) => {
    setActive(id);
    setStoredProvider(id);
    const p = providers.find((x) => x.id === id);
    const model = p?.default_model ?? null;
    setStoredModel(model);
    onProvidersChange(providers, id, model);
  };

  const resetWorld = async () => {
    const w = await saveWorld({
      who: '',
      where: '',
      with: [],
      skipped: false,
      completed: false,
      updatedAt: new Date().toISOString(),
      tone: world?.tone || '',
    });
    setWorld(w);
    onWorldChange?.(w);
    setStatus('战场三问已重置，将重新走欢迎');
  };

  const clearAudits = async () => {
    try {
      await clearEgressAudits();
      setAudits([]);
      setStatus('出域记录已清空');
    } catch (e) {
      setAuditErr(String(e));
    }
  };

  const runConfirm = async () => {
    if (!confirm) return;
    setConfirmBusy(true);
    try {
      await confirm.onConfirm();
      setConfirm(null);
    } catch (e) {
      setStatus(`操作失败：${String(e)}`);
    } finally {
      setConfirmBusy(false);
    }
  };

  return (
    <div className="page settings">
      <ConfirmDialog
        open={!!confirm}
        title={confirm?.title ?? ''}
        body={confirm?.body}
        confirmLabel={confirm?.confirmLabel}
        busy={confirmBusy}
        onCancel={() => setConfirm(null)}
        onConfirm={runConfirm}
      />
      <header className="page-header">
        <div>
          <h1>设置</h1>
          <p className="sub">BYOK · 本地钥匙串 · 最小必要出域</p>
        </div>
      </header>
      <MageBubble mood="idle">
        Key 在你系统钥匙串里。没 Key 也能离线拆局；有 Key 我更聪明一点。
      </MageBubble>

      <section className="panel">
        <h2>当前模型</h2>
        <select value={active} onChange={(e) => setActiveProvider(e.target.value)}>
          {providers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} {p.has_key ? '✓' : '（未配 Key）'}
            </option>
          ))}
        </select>
      </section>

      <section className="panel">
        <h2>API Key（BYOK）</h2>
        <p className="muted small" style={{ marginBottom: 8 }}>
          数据本地处理。调用 LLM 时仅发送分析必需内容。
          MiniMax 国内 Key 请选「MiniMax 国内」（api.minimaxi.com + MiniMax-M3），
          国际站 Key 才选「MiniMax 国际」——混用会 401。
        </p>
        {providers.map((p) => (
          <div key={p.id} className="provider-row">
            <div className="provider-info">
              <strong style={{ fontWeight: 800 }}>{p.name}</strong>
              <div className="muted small">{p.base_url}</div>
              <div className="muted small">默认模型：{p.default_model}</div>
            </div>
            <input
              type="password"
              placeholder={p.has_key ? '已保存（输入新值覆盖）' : '粘贴 API Key'}
              value={keys[p.id] ?? ''}
              onChange={(e) => setKeys({ ...keys, [p.id]: e.target.value })}
            />
            <div className="provider-actions">
              <Btn size="sm" variant="primary" onClick={() => save(p.id)} disabled={!keys[p.id]}>
                保存
              </Btn>
              <Btn
                size="sm"
                onClick={() => test(p.id)}
                disabled={testing === p.id || !p.has_key}
              >
                {testing === p.id ? '测试中…' : '测试'}
              </Btn>
              {p.has_key && (
                <Btn
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setConfirm({
                      title: `删除「${p.name}」的 API Key？`,
                      body: '删除后该模型不可用，需重新保存 Key。',
                      confirmLabel: '确认删除',
                      onConfirm: () => remove(p.id),
                    })
                  }
                >
                  删除
                </Btn>
              )}
            </div>
          </div>
        ))}
        {status && <div className="status">{status}</div>}
      </section>

      <section className="panel" data-testid="im-connector-panel">
        <h2>IM 机器人 / 连接器</h2>
        <p className="muted small" style={{ marginBottom: 8, fontWeight: 600, lineHeight: 1.55 }}>
          默认关闭。需你显式授权后，才把机器人收到的聊天写入材料（只读入库，不替你往群里发话）。
          已支持：<b>飞书企业自建应用</b>（事件 <code>im.message.receive_v1</code>）、Telegram、转发纯文本。
          Slack 仍后置。参考 <code>IM_CONNECTOR_RESEARCH.md</code>。
        </p>
        {im && (
          <p className="muted" style={{ fontWeight: 700, marginBottom: 8 }}>
            {im.enabled ? '● 已授权启用' : '○ 未启用'}
            {' · '}
            适配器：{im.adapter || '—'}
            {im.hasFeishuCreds || im.has_feishu_creds
              ? ' · 飞书凭证已存'
              : im.hasToken || im.has_token
                ? ' · Token 已存'
                : ' · 未存凭证'}
            <br />
            <span className="small">{im.authHint || im.auth_hint}</span>
            {(im.lastIngestNote || im.last_ingest_note) && (
              <>
                <br />
                <span className="small">最近：{im.lastIngestNote || im.last_ingest_note}</span>
              </>
            )}
          </p>
        )}
        <div className="row-actions">
          <Btn
            size="sm"
            variant={im?.enabled ? 'ghost' : 'primary'}
            onClick={async () => {
              try {
                await imSetEnabled(!im?.enabled);
                await refreshIm();
                setStatus(im?.enabled ? 'IM 已关闭' : 'IM 已授权启用');
              } catch (e) {
                setStatus(String(e));
              }
            }}
          >
            {im?.enabled ? '关闭授权' : '授权启用 IM'}
          </Btn>
        </div>

        <div className="chip-grid" style={{ marginTop: 12 }} data-testid="im-adapter-picker">
          {(
            [
              ['feishu', '飞书'],
              ['telegram', 'Telegram'],
              ['forward', '仅转发文本'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={imAdapter === id ? 'chip active' : 'chip'}
              onClick={async () => {
                setImAdapterLocal(id);
                try {
                  await imSetAdapter(id);
                  await refreshIm();
                } catch (e) {
                  setStatus(String(e));
                }
              }}
            >
              {label}
            </button>
          ))}
        </div>

        {imAdapter === 'feishu' && (
          <div data-testid="feishu-connector" style={{ marginTop: 12 }}>
            <h3 style={{ fontSize: 14, fontWeight: 800, margin: '0 0 8px' }}>飞书 · 企业自建应用</h3>
            <p className="muted small" style={{ fontWeight: 600, lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>
              {im?.feishuSetupHint ||
                im?.feishu_setup_hint ||
                '请配置企业自建应用 App ID / Secret（不是自定义机器人 webhook）。'}
            </p>
            <p className="muted small" style={{ fontWeight: 700, color: 'var(--coral, #c44)' }}>
              注意：群里的「自定义机器人」只能 webhook 往外推消息，不能读取群聊，请勿当作收消息方案。
            </p>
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
              App Secret（存系统钥匙串）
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
                disabled={!feishuAppId.trim() || !feishuSecret.trim()}
                onClick={async () => {
                  try {
                    await imSaveFeishuCreds(feishuAppId.trim(), feishuSecret.trim());
                    setFeishuSecret('');
                    await refreshIm();
                    setStatus('飞书 App ID/Secret 已保存');
                  } catch (e) {
                    setStatus(String(e));
                  }
                }}
              >
                保存飞书凭证
              </Btn>
              <Btn
                size="sm"
                variant="ghost"
                onClick={async () => {
                  try {
                    await imClearToken('feishu');
                    await refreshIm();
                    setStatus('飞书凭证已清除');
                  } catch (e) {
                    setStatus(String(e));
                  }
                }}
              >
                清除飞书凭证
              </Btn>
              <Btn
                size="sm"
                onClick={async () => {
                  try {
                    const note = await imProbeFeishu();
                    await refreshIm();
                    setStatus(note);
                  } catch (e) {
                    await refreshIm();
                    setStatus(String(e));
                  }
                }}
              >
                探测连通（tenant_access_token）
              </Btn>
            </div>
          </div>
        )}

        {imAdapter === 'telegram' && (
          <>
            <label className="field" style={{ marginTop: 12 }}>
              Telegram Bot Token（BotFather，存系统钥匙串）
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
                disabled={!imToken.trim()}
                onClick={async () => {
                  try {
                    await imSaveToken('telegram', imToken.trim());
                    setImToken('');
                    await refreshIm();
                    setStatus('Telegram token 已保存');
                  } catch (e) {
                    setStatus(String(e));
                  }
                }}
              >
                保存 Token
              </Btn>
              <Btn
                size="sm"
                variant="ghost"
                onClick={async () => {
                  try {
                    await imClearToken('telegram');
                    await refreshIm();
                    setStatus('Token 已清除');
                  } catch (e) {
                    setStatus(String(e));
                  }
                }}
              >
                清除 Token
              </Btn>
            </div>
          </>
        )}

        <label className="field" style={{ marginTop: 12 }}>
          可选：写入已有 caseId（空=新建救急）
          <input
            value={imCaseId}
            onChange={(e) => setImCaseId(e.target.value)}
            placeholder="case-…"
          />
        </label>
        <label className="field">
          {imAdapter === 'feishu'
            ? '飞书接收消息事件 JSON（im.message.receive_v1 fixture）'
            : imAdapter === 'telegram'
              ? 'Telegram getUpdates JSON 或转发纯文本'
              : '转发聊天纯文本'}
          <textarea
            rows={5}
            value={imFixture}
            onChange={(e) => setImFixture(e.target.value)}
            placeholder={
              imAdapter === 'feishu'
                ? '{"schema":"2.0","header":{"event_type":"im.message.receive_v1"},"event":{...}}'
                : '粘贴群聊转发，或平台 JSON'
            }
          />
        </label>
        <div className="row-actions">
          <Btn
            size="sm"
            onClick={async () => {
              try {
                const t = imFixture.trim();
                if (!t) return;
                const cid = imCaseId.trim() || null;
                if (imAdapter === 'feishu' || (t.includes('im.message.receive_v1') && t.startsWith('{'))) {
                  await imIngestFeishuJson(t, cid);
                } else if (t.startsWith('{') && t.includes('result')) {
                  await imIngestTelegramJson(t, cid);
                } else if (t.startsWith('{')) {
                  await imIngestFeishuJson(t, cid);
                } else {
                  await imIngestForward(t, cid);
                }
                setImFixture('');
                await refreshIm();
                setStatus('已入库为材料（需已授权启用）');
              } catch (e) {
                setStatus(String(e));
              }
            }}
          >
            授权后入库
          </Btn>
        </div>
      </section>

      <section className="panel">
        <h2>生存环境三问</h2>
        {world && (
          <p className="muted" style={{ fontWeight: 600 }}>
            {world.completed
              ? `已设置：${world.who || '—'} · ${world.where || '—'} · ${(world.with || []).join('、') || '—'}`
              : world.skipped
                ? '已跳过'
                : '尚未完成'}
          </p>
        )}
        <Btn
          onClick={() =>
            setConfirm({
              title: '重设生存环境三问？',
              body: '将清空当前战场设置，下次进入重新走欢迎引导。',
              confirmLabel: '确认重设',
              onConfirm: resetWorld,
            })
          }
        >
          重设三问
        </Btn>
      </section>

      <section className="panel">
        <h2>隐私与出域</h2>
        <p className="muted" style={{ fontWeight: 600, lineHeight: 1.55 }}>
          材料默认本地。调用 LLM 时仅发送分析必需内容。Key 存系统钥匙串。分享默认强脱敏。
        </p>
      </section>

      <section className="panel" data-testid="egress-audit-panel">
        <div className="page-header" style={{ marginBottom: 8 }}>
          <div>
            <h2 style={{ margin: 0 }}>出域审计</h2>
            <p className="muted small" style={{ margin: '4px 0 0' }}>
              查看某次调用发给 LLM 的摘要（截断、无 Key）。离线拆局不产生记录。
            </p>
          </div>
          <div className="row-actions" style={{ marginTop: 0 }}>
            <Btn
              size="sm"
              onClick={async () => {
                setAuditOpen(true);
                await refreshAudits();
              }}
            >
              刷新列表
            </Btn>
            <Btn
              size="sm"
              variant="ghost"
              onClick={() =>
                setConfirm({
                  title: '清空全部出域记录？',
                  body: '不可恢复。',
                  confirmLabel: '清空',
                  onConfirm: clearAudits,
                })
              }
            >
              清空
            </Btn>
          </div>
        </div>
        {auditErr && <div className="error">{auditErr}</div>}
        {!auditOpen && audits.length === 0 && (
          <p className="muted" style={{ fontWeight: 600 }}>
            点「刷新列表」加载。有 Key 并成功拆局/给方案后会出现条目。
          </p>
        )}
        {audits.length === 0 && auditOpen && !auditErr && (
          <p className="muted" style={{ fontWeight: 600 }}>
            暂无出域记录（离线路径不写）。
          </p>
        )}
        <ul className="master-list" style={{ marginTop: 8 }}>
          {audits.map((a) => (
            <li key={a.id}>
              <div className="side-card" style={{ marginBottom: 8 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                  <span className="pill">{PURPOSE_LABEL[a.purpose] || a.purpose}</span>
                  <span className="muted small">{a.at}</span>
                  <span className="muted small">
                    {a.provider} · {a.model}
                  </span>
                  {a.caseId && <span className="muted small">case:{a.caseId.slice(0, 12)}…</span>}
                  <span className="muted small">约 {a.charCount} 字</span>
                </div>
                <pre
                  className="pre"
                  style={{
                    margin: '8px 0 0',
                    fontSize: 12,
                    fontWeight: 600,
                    maxHeight: 120,
                    overflow: 'auto',
                    whiteSpace: 'pre-wrap',
                  }}
                >
                  {a.summary}
                </pre>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
