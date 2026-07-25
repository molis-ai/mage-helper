import { useEffect, useState } from 'react';
import {
  clearEgressAudits,
  deleteApiKey,
  desktopAutostartSet,
  desktopHideToPet,
  desktopShellStatus,
  exportAppData,
  getStoredModel,
  getStoredModelForProvider,
  getStoredProvider,
  listEgressAudits,
  listProviders,
  resolveModelForProvider,
  saveApiKey,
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

/** 设置铺平分区：每项目录职责明确 */
export type SettingsSection =
  | 'models'
  | 'im'
  | 'calendar'
  | 'privacy'
  | 'backup'
  | 'desktop'
  | 'egress';

const SETTINGS_TABS: { id: SettingsSection; label: string; to: Route }[] = [
  { id: 'models', label: '模型', to: { name: 'settingsModels' } },
  { id: 'im', label: 'IM', to: { name: 'settingsIm' } },
  { id: 'calendar', label: '日历', to: { name: 'settingsCalendar' } },
  { id: 'privacy', label: '隐私', to: { name: 'settingsPrivacy' } },
  { id: 'backup', label: '备份', to: { name: 'settingsBackup' } },
  { id: 'desktop', label: '桌面', to: { name: 'settingsDesktop' } },
  { id: 'egress', label: '出域', to: { name: 'settingsEgress' } },
];

type ConfirmSpec = {
  title: string;
  body?: string;
  confirmLabel?: string;
  onConfirm: () => Promise<void> | void;
};

export function SettingsPage({
  section = 'models',
  onProvidersChange,
  onWorldChange: _onWorldChange,
  navigate,
}: {
  section?: SettingsSection;
  onProvidersChange: (p: ProviderInfo[], active: string, model: string | null) => void;
  /** 兼容旧调用；战场已迁到 BattlefieldPage */
  onWorldChange?: (w: WorldProfile) => void;
  navigate?: (r: Route) => void;
}) {
  void _onWorldChange;
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [active, setActive] = useState(getStoredProvider());
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [testing, setTesting] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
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
        autostartNote: '开机自启暂不可用，可稍后重试',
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
      setStatus('已导出本地备份（不含模型密钥与聊天凭证）');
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
    if (section === 'models') void refresh();
    if (section === 'desktop') void refreshShell();
    if (section === 'egress') {
      setAuditOpen(true);
      void refreshAudits();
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
          ? 'MiniMax 国内 · 连接成功 ✓'
          : id === 'minimax'
            ? 'MiniMax 国际连接成功 ✓（国内密钥请改用「MiniMax 国内」）'
            : `${id} 密钥验证通过 ✓`,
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
            ? ' —— 若是国内密钥，请改选「MiniMax 国内」再测。'
            : id === 'minimax-cn'
              ? ' —— 确认密钥来自 platform.minimaxi.com，并检查下方模型名。'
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

  const SECTION_META: Record<SettingsSection, { title: string; sub: string }> = {
    models: { title: '模型', sub: '自备密钥 · 手输模型 · 本地钥匙串' },
    im: { title: 'IM', sub: '飞书 / Slack / Telegram / 转发 · 授权后只读写材料' },
    calendar: { title: '日历', sub: '本机与云日历连接 · 访问令牌存钥匙串' },
    privacy: { title: '隐私', sub: '本地优先 · 出域最小化 · 分享脱敏' },
    backup: { title: '备份', sub: '导出本机数据 · 不含密钥与 IM 凭证' },
    desktop: { title: '桌面', sub: '菜单栏托盘 · 开机自启' },
    egress: { title: '出域', sub: '发给模型的摘要记录 · 本地拆局不写入' },
  };
  const { title, sub } = SECTION_META[section] || SECTION_META.models;

  const goSection = (s: SettingsSection) => {
    if (!navigate) return;
    const tab = SETTINGS_TABS.find((t) => t.id === s);
    if (tab) navigate(tab.to);
  };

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
          <h1>设置 · {title}</h1>
          <p className="sub">{sub}</p>
        </div>
      </header>
      {navigate && (
        <div className="settings-section-tabs settings-section-tabs-flat" role="tablist" aria-label="设置分区">
          {SETTINGS_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={section === t.id}
              className={section === t.id ? 'settings-tab on' : 'settings-tab'}
              data-testid={`settings-tab-${t.id}`}
              onClick={() => goSection(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      {section === 'models' && (
        <>
          <MageBubble mood="idle">
            密钥存在本机钥匙串。模型名可手输保存（按厂商分别记住）。下方「厂商推荐」可一键填入，随时能改。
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
                {providers.find((p) => p.id === active)?.has_key ? '● 密钥已配' : '○ 未配密钥'}
              </span>
            </div>
            <div className="field" style={{ marginTop: 12 }}>
              <Select
                label="切换厂商"
                value={active}
                onChange={(e) => setActiveProvider(e.target.value)}
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} {p.has_key ? '✓' : '（未配密钥）'} · 推荐 {p.default_model}
                  </option>
                ))}
              </Select>
            </div>
            <div className="field" style={{ marginTop: 12 }} data-testid="model-id-field">
              <label htmlFor="user-model-id">模型名</label>
              <input
                id="user-model-id"
                type="text"
                autoComplete="off"
                spellCheck={false}
                placeholder={
                  catalogDefault(active)
                    ? `例如 ${catalogDefault(active)}`
                    : '填写该厂商文档中的模型名'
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
                拆局时用你保存的模型名。旧名称会自动映射到新款（例如 deepseek-chat → v4-pro），列表不锁死。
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
            <h2>模型密钥</h2>
            <p className="muted small" style={{ marginBottom: 8 }}>
              材料默认留在本机。调用模型时只发送分析必需内容。保存后可点「测试连接」确认可用。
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
                        已存密钥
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
                  placeholder={p.has_key ? '已保存（输入新值覆盖）' : '粘贴 API 密钥'}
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
                    {testing === p.id ? '测试中…' : '测试连接'}
                  </Btn>
                  {p.has_key && (
                    <Btn
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setConfirm({
                          title: `删除「${p.name}」的密钥？`,
                          body: '删除后该厂商模型不可用，需重新保存密钥。',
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
              <button type="button" className="chip" onClick={() => navigate({ name: 'today' })}>
                ← 回今天
              </button>
              <button type="button" className="chip" onClick={() => navigate({ name: 'battlefield' })}>
                战场 →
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
              需要配模型？→{' '}
              <button type="button" className="linkish" onClick={() => navigate({ name: 'settingsModels' })}>
                模型设定
              </button>
            </p>
          )}
        </>
      )}

      {section === 'calendar' && (
        <>
          <MageBubble mood="idle">
            连接本机或云日历。令牌只存本机钥匙串；没配不会假装已连接。
          </MageBubble>
          <CalendarConnectPanel onStatus={(msg) => setStatus(msg)} />
          {status && <div className="status">{status}</div>}
        </>
      )}

      {section === 'privacy' && (
        <>
          <MageBubble mood="guide">数据默认留在本机；只有你主动拆局时才会按需出域。</MageBubble>
          <section className="panel" data-testid="settings-privacy-panel">
            <h2>隐私原则</h2>
            <ul className="settings-plain-list">
              <li>材料、事情、人物默认只存在本机。</li>
              <li>调用模型时只发送分析必需内容。</li>
              <li>模型密钥与 IM 凭证存在系统钥匙串。</li>
              <li>分享默认强脱敏；战场三问在左侧「战场」。</li>
            </ul>
            {navigate && (
              <div className="row-actions" style={{ marginTop: 12 }}>
                <Btn size="sm" onClick={() => navigate({ name: 'battlefield' })}>
                  打开战场 →
                </Btn>
                <Btn size="sm" variant="ghost" onClick={() => goSection('egress')}>
                  看出域记录 →
                </Btn>
              </div>
            )}
          </section>
        </>
      )}

      {section === 'backup' && (
        <>
          <MageBubble mood="idle">定期导出一份本地备份。密钥不会写进备份文件。</MageBubble>
          <section className="panel" data-testid="settings-data-export">
            <h2>导出备份</h2>
            <p className="muted small" style={{ fontWeight: 600, lineHeight: 1.5 }}>
              包含战场、事情、人物、项目、主意、分享等。不含模型密钥与 IM 凭证（钥匙串）。
            </p>
            <Btn
              size="sm"
              variant="primary"
              disabled={exportBusy}
              onClick={doExportBackup}
              data-testid="export-backup-btn"
            >
              {exportBusy ? '导出中…' : '导出备份'}
            </Btn>
            {status && <div className="status" style={{ marginTop: 10 }}>{status}</div>}
          </section>
        </>
      )}

      {section === 'desktop' && (
        <>
          <MageBubble mood="idle">
            托盘常驻；关掉或最小化主窗会变成桌宠（头像 4），点一下就能快速救个急。
          </MageBubble>
          <section className="panel" data-testid="settings-desktop-shell">
            <h2>桌面常驻</h2>
            <p className="muted small" style={{ fontWeight: 600, lineHeight: 1.5 }} data-testid="tray-note">
              {shell?.trayNote || shell?.tray_note || '菜单栏托盘 · 最小化/关闭主窗 → 桌宠'}
            </p>
            <p className="muted small" style={{ fontWeight: 600, lineHeight: 1.5 }} data-testid="autostart-note">
              {shell?.autostartNote ||
                shell?.autostart_note ||
                '开机自启：若暂不可用，可稍后在本机重试'}
            </p>
            <div className="row-actions" style={{ marginTop: 8 }}>
              <Btn
                size="sm"
                variant="primary"
                data-testid="hide-to-pet-btn"
                onClick={() => {
                  void desktopHideToPet()
                    .then(() => setStatus('已缩成桌宠'))
                    .catch((e) => setStatus(`桌宠：${e}`));
                }}
              >
                缩成桌宠
              </Btn>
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
            {status && <div className="status" style={{ marginTop: 10 }}>{status}</div>}
          </section>
        </>
      )}

      {section === 'egress' && (
        <>
          <MageBubble mood="guide">
            这里是发给模型的摘要（已截断）。本地拆局不会产生记录。
          </MageBubble>
          <section className="panel" data-testid="egress-audit-panel">
            <div className="page-header" style={{ marginBottom: 8 }}>
              <div>
                <h2 style={{ margin: 0 }}>出域记录</h2>
                <p className="muted small" style={{ margin: '4px 0 0' }}>
                  不含密钥。配好密钥并成功拆局/给方案后会出现条目。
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
            {audits.length === 0 && !auditErr && (
              <p className="muted" style={{ fontWeight: 600 }}>
                {auditOpen ? '暂无出域记录。' : '加载中或暂无记录。'}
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
                        <span className="muted small">事情 {a.caseId.slice(0, 12)}…</span>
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
        </>
      )}
    </div>
  );
}

/** 路由名 → 设置分区（旧 settings / settingsMore 兼容） */
export function settingsSectionFromRoute(name: string): SettingsSection {
  if (name === 'settingsIm') return 'im';
  if (name === 'settingsCalendar' || name === 'settingsMore') return 'calendar';
  if (name === 'settingsPrivacy') return 'privacy';
  if (name === 'settingsBackup') return 'backup';
  if (name === 'settingsDesktop') return 'desktop';
  if (name === 'settingsEgress') return 'egress';
  return 'models';
}
