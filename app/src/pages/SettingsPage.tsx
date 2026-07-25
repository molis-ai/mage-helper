import { useEffect, useState } from 'react';
import {
  clearEgressAudits,
  deleteApiKey,
  desktopAutostartSet,
  desktopShellStatus,
  exportAppData,
  getStoredModel,
  getStoredModelForProvider,
  getStoredProvider,
  getWorld,
  listEgressAudits,
  listProviders,
  resolveModelForProvider,
  saveApiKey,
  saveWorld,
  setStoredModelForProvider,
  setStoredProvider,
  testApiKey,
  type DesktopShellStatus,
  type EgressAuditEntry,
  type ProviderInfo,
  type WorldProfile,
} from '../lib/ipc';
import { MageBubble } from '../components/MageAvatar';
import { Btn, Select } from '../components/ui';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ImConnectorPanel } from '../components/ImConnectorPanel';
import { CalendarConnectPanel } from '../components/CalendarConnectPanel';
import type { Route } from '../lib/types';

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

export type SettingsSection = 'models' | 'im' | 'more';

type ConfirmSpec = {
  title: string;
  body?: string;
  confirmLabel?: string;
  onConfirm: () => Promise<void> | void;
};

export function SettingsPage({
  section = 'models',
  onProvidersChange,
  onWorldChange,
  navigate,
}: {
  section?: SettingsSection;
  onProvidersChange: (p: ProviderInfo[], active: string, model: string | null) => void;
  onWorldChange?: (w: WorldProfile) => void;
  navigate?: (r: Route) => void;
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
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [shell, setShell] = useState<DesktopShellStatus | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [autoBusy, setAutoBusy] = useState(false);
  /** 用户手输的模型 id（当前 active provider） */
  const [modelDraft, setModelDraft] = useState(() => {
    const pid = getStoredProvider();
    return getStoredModelForProvider(pid) || getStoredModel() || '';
  });

  const catalogDefault = (providerId: string) =>
    providers.find((p) => p.id === providerId)?.default_model ?? null;

  const resolvedModel = (providerId: string) =>
    resolveModelForProvider(providerId, catalogDefault(providerId));

  const refresh = async () => {
    const list = await listProviders();
    setProviders(list);
    const m = resolveModelForProvider(
      active,
      list.find((p) => p.id === active)?.default_model,
    );
    if (m && !modelDraft.trim()) setModelDraft(m);
    onProvidersChange(list, active, m);
  };

  const refreshShell = async () => {
    try {
      setShell(await desktopShellStatus());
    } catch {
      setShell({
        trayShipped: true,
        trayNote: '托盘状态暂不可读（非桌面壳或权限限制）',
        autostartSupported: false,
        autostartEnabled: null,
        autostartNote: '开机自启探测失败，已诚实降级',
      });
    }
  };

  const doExportBackup = async () => {
    setExportBusy(true);
    setStatus(null);
    try {
      const json = await exportAppData();
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const day = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `mage-helper-backup-${day}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setStatus('已导出本地备份 JSON（不含钥匙串 Key）');
    } catch (e) {
      setStatus(`导出失败：${String(e)}`);
    } finally {
      setExportBusy(false);
    }
  };

  const toggleAutostart = async (on: boolean) => {
    setAutoBusy(true);
    try {
      const next = await desktopAutostartSet(on);
      setShell(next);
      setStatus(on ? '已请求开启开机自启' : '已关闭开机自启');
    } catch (e) {
      setStatus(`开机自启：${String(e)}`);
      await refreshShell();
    } finally {
      setAutoBusy(false);
    }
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

  useEffect(() => {
    if (section === 'models') refresh();
    if (section === 'more') {
      getWorld().then(setWorld).catch(() => setWorld(null));
      refreshShell();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section]);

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
      setActive(id);
      setStoredProvider(id);
      const p = providers.find((x) => x.id === id);
      const model = resolveModelForProvider(id, p?.default_model);
      if (model) setStoredModelForProvider(id, model);
      setModelDraft(model || p?.default_model || '');
      onProvidersChange(await listProviders(), id, model);
    } catch (e) {
      const msg = String(e);
      setStatus(
        `${id} 验证失败：${msg}${
          id === 'minimax'
            ? ' —— 若是国内 Key，请改选「MiniMax 国内」再测。'
            : id === 'minimax-cn'
              ? ' —— 确认 Key 来自 platform.minimaxi.com，并检查下方手输模型 id。'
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
    // 切换 provider：用该 provider 已保存的手输模型，否则填入推荐默认供编辑
    const model = resolveModelForProvider(id, p?.default_model);
    if (model) setStoredModelForProvider(id, model);
    setModelDraft(model || p?.default_model || '');
    onProvidersChange(providers, id, model);
  };

  const saveActiveModel = () => {
    const t = modelDraft.trim();
    if (!t) {
      setStatus('请输入模型 id（不能为空）');
      return;
    }
    setStoredModelForProvider(active, t);
    setModelDraft(t);
    onProvidersChange(providers, active, t);
    setStatus(`已保存模型：${t}（${providers.find((p) => p.id === active)?.name || active}）`);
  };

  const useCatalogDefault = () => {
    const d = catalogDefault(active);
    if (!d) {
      setStatus('该 provider 无推荐默认');
      return;
    }
    setModelDraft(d);
    setStoredModelForProvider(active, d);
    onProvidersChange(providers, active, d);
    setStatus(`已填入厂商推荐：${d}（可再改）`);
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

  const title =
    section === 'im' ? 'IM 对接' : section === 'more' ? '更多设置' : '模型设定';
  const sub =
    section === 'im'
      ? '飞书 / Slack / Telegram / 转发 · 授权后只读写材料'
      : section === 'more'
        ? '战场三问 · 日历连接 · 隐私 · 出域审计'
        : 'BYOK · 手输模型 · 本地钥匙串'

  return (
    <div className="page settings" data-settings-section={section}>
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
          <h1>{title}</h1>
          <p className="sub">{sub}</p>
        </div>
      </header>

      {section === 'models' && (
        <>
          <MageBubble mood="idle">
            Key 在本地钥匙串。模型 id 由你手输保存（按厂商分别记住）。下方「厂商推荐」可一键填入参考值，随时可改。
          </MageBubble>

          <section className="panel models-hero" data-testid="settings-models-panel">
            <div className="models-hero-row">
              <div>
                <h2 style={{ margin: 0 }}>当前使用</h2>
                <p className="muted small" style={{ margin: '6px 0 0', fontWeight: 600 }}>
                  {providers.find((p) => p.id === active)?.name || active}
                  {' · '}
                  <code className="model-id-chip" data-testid="active-model-chip">
                    {resolvedModel(active) || modelDraft.trim() || '—'}
                  </code>
                </p>
              </div>
              <span
                className={`im-status-badge ${providers.find((p) => p.id === active)?.has_key ? 'on' : 'off'}`}
                data-testid="models-key-badge"
              >
                {providers.find((p) => p.id === active)?.has_key ? '● Key 已配' : '○ 未配 Key · 离线'}
              </span>
            </div>
            <div className="field" style={{ marginTop: 12 }}>
              <Select
                label="切换 provider"
                value={active}
                onChange={(e) => setActiveProvider(e.target.value)}
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} {p.has_key ? '✓' : '（未配 Key）'} · 推荐 {p.default_model}
                  </option>
                ))}
              </Select>
            </div>
            <div className="field" style={{ marginTop: 12 }} data-testid="model-id-field">
              <label htmlFor="user-model-id">模型 id（手输）</label>
              <input
                id="user-model-id"
                type="text"
                autoComplete="off"
                spellCheck={false}
                placeholder={
                  catalogDefault(active)
                    ? `例如 ${catalogDefault(active)}`
                    : '填写该厂商 API 文档中的 model 名'
                }
                value={modelDraft}
                onChange={(e) => setModelDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    saveActiveModel();
                  }
                }}
                data-testid="model-id-input"
              />
              <div className="row-actions" style={{ marginTop: 8 }}>
                <Btn size="sm" variant="primary" onClick={saveActiveModel} data-testid="save-model-btn">
                  保存模型
                </Btn>
                <Btn size="sm" variant="ghost" onClick={useCatalogDefault} data-testid="use-catalog-default-btn">
                  填入厂商推荐
                </Btn>
              </div>
              <p className="muted small" style={{ margin: '8px 0 0', fontWeight: 600 }}>
                调用 LLM 时使用你保存的 id；后端只做旧名归一（如 deepseek-chat → v4-pro），不会锁死可选列表。
              </p>
            </div>
            {(() => {
              const activeProv = providers.find((p) => p.id === active);
              const hint = activeProv?.model_hint?.trim();
              if (!hint) return null;
              return (
                <p
                  className="models-hint"
                  data-testid={active === 'deepseek' ? 'deepseek-v4-hint' : 'model-hint'}
                >
                  厂商提示：{hint}
                </p>
              );
            })()}
          </section>

          <section className="panel">
            <h2>API Key（BYOK）</h2>
            <p className="muted small" style={{ marginBottom: 8 }}>
              数据本地处理。调用 LLM 时仅发送分析必需内容。保存后可「测试」验证连通。
            </p>
            {providers.map((p) => (
              <div
                key={p.id}
                className={`provider-row ${p.id === active ? 'provider-row-active' : ''}`}
              >
                <div className="provider-info">
                  <strong style={{ fontWeight: 800 }}>
                    {p.name}
                    {p.has_key ? (
                      <span className="pill" style={{ marginLeft: 8 }}>
                        已存 Key
                      </span>
                    ) : (
                      <span className="pill" style={{ marginLeft: 8, opacity: 0.7 }}>
                        未配
                      </span>
                    )}
                  </strong>
                  <div className="muted small">{p.base_url}</div>
                  <div className="muted small">
                    厂商推荐：<code>{p.default_model}</code>
                    {getStoredModelForProvider(p.id) ? (
                      <>
                        {' · 你已设：'}
                        <code>{getStoredModelForProvider(p.id)}</code>
                      </>
                    ) : null}
                  </div>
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
                    {testing === p.id ? '测试中…' : '测试连通'}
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
            {status && (
              <div className="status" data-testid="models-status">
                {status}
              </div>
            )}
          </section>

          {navigate && (
            <div className="settings-cross-links" data-testid="models-cross-links">
              <button type="button" className="chip" onClick={() => navigate({ name: 'settingsIm' })}>
                IM 对接 →
              </button>
              <button type="button" className="chip" onClick={() => navigate({ name: 'settingsMore' })}>
                更多设置 →
              </button>
              <button type="button" className="chip" onClick={() => navigate({ name: 'today' })}>
                ← 回今天
              </button>
            </div>
          )}
        </>
      )}

      {section === 'im' && (
        <>
          <MageBubble mood="guide">
            把飞书/Telegram 聊天只读写进事情材料。默认关闭，按步骤配置即可。
          </MageBubble>
          <ImConnectorPanel onStatus={(msg) => setStatus(msg)} />
          {status && <div className="status">{status}</div>}
          {navigate && (
            <p className="muted small" style={{ fontWeight: 600, marginTop: 12 }}>
              需要 API Key？→{' '}
              <button type="button" className="linkish" onClick={() => navigate({ name: 'settingsModels' })}>
                模型设定
              </button>
            </p>
          )}
        </>
      )}

      {section === 'more' && (
        <>
          <MageBubble mood="idle">战场三问、日历连接、隐私与出域——不常改的放这里。</MageBubble>

          <CalendarConnectPanel onStatus={(msg) => setStatus(msg)} />

          <section className="panel" data-testid="settings-more-panel">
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

          <section className="panel" data-testid="settings-data-export">
            <h2>数据备份</h2>
            <p className="muted small" style={{ fontWeight: 600, lineHeight: 1.5 }}>
              导出本地 world / cases / 人物项目 / 主意 / 分享等 JSON。不含 API Key 与 IM
              token（钥匙串）。
            </p>
            <Btn
              size="sm"
              variant="primary"
              disabled={exportBusy}
              onClick={doExportBackup}
              data-testid="export-backup-btn"
            >
              {exportBusy ? '导出中…' : '导出备份 JSON'}
            </Btn>
          </section>

          <section className="panel" data-testid="settings-desktop-shell">
            <h2>桌面常驻</h2>
            <p className="muted small" style={{ fontWeight: 600, lineHeight: 1.5 }} data-testid="tray-note">
              {shell?.trayNote || shell?.tray_note || '菜单栏托盘：显示窗口 / 退出（App 启动时注册）'}
            </p>
            <p className="muted small" style={{ fontWeight: 600, lineHeight: 1.5 }} data-testid="autostart-note">
              {shell?.autostartNote ||
                shell?.autostart_note ||
                '开机自启：探测中或需桌面壳权限'}
            </p>
            <div className="row-actions" style={{ marginTop: 8 }}>
              <Btn size="sm" variant="ghost" onClick={refreshShell}>
                刷新状态
              </Btn>
              {(shell?.autostartSupported ?? shell?.autostart_supported) && (
                <Btn
                  size="sm"
                  variant="primary"
                  disabled={autoBusy}
                  data-testid="autostart-toggle"
                  onClick={() =>
                    toggleAutostart(!(shell?.autostartEnabled ?? shell?.autostart_enabled))
                  }
                >
                  {autoBusy
                    ? '…'
                    : shell?.autostartEnabled || shell?.autostart_enabled
                      ? '关闭开机自启'
                      : '开启开机自启'}
                </Btn>
              )}
            </div>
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
                      {a.caseId && (
                        <span className="muted small">case:{a.caseId.slice(0, 12)}…</span>
                      )}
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
          {status && <div className="status">{status}</div>}
        </>
      )}
    </div>
  );
}

/** 路由名 → 设置分区（旧 settings 落到模型设定） */
export function settingsSectionFromRoute(
  name: string,
): SettingsSection {
  if (name === 'settingsIm') return 'im';
  if (name === 'settingsMore') return 'more';
  return 'models';
}
