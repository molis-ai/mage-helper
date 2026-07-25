import { useCallback, useEffect, useState } from 'react';
import {
  addCaseMaterial,
  getCase,
  getStoredModel,
  getStoredProvider,
  desktopHideToPet,
  getWorld,
  imStatus,
  listProviders,
  ocrImageToCase,
  resolveModelForProvider,
  setStoredModelForProvider,
  setStoredProvider,
  type ImStatus,
  type ProviderInfo,
  type WorldProfile,
} from './lib/ipc';
import type { Route } from './lib/types';
import {
  dispositionForCapture,
  extractTextFromDataTransfer,
  shouldCaptureText,
} from './lib/captureMaterial';
import { Onboarding } from './pages/Onboarding';
import { Today } from './pages/Today';
import { Rescue } from './pages/Rescue';
import { CaseWorkbench } from './pages/CaseWorkbench';
import { MattersPage } from './pages/MattersPage';
import { People } from './pages/People';
import { Projects } from './pages/Projects';
import { Ideas } from './pages/Ideas';
import { SettingsPage, settingsSectionFromRoute } from './pages/SettingsPage';
import { IdealMagePage } from './pages/IdealMagePage';
import { BattlefieldPage } from './pages/BattlefieldPage';
import { MageAvatar } from './components/MageAvatar';
import { CommandPalette } from './components/CommandPalette';
import {
  peopleDetailIdFromRoute,
  routeContentKey,
} from './lib/routeKeys';
import './App.css';

/** 人事物：事情 / 人物 / 项目 / 战场 */
const NAV_WORK: { id: string; label: string; route: Route }[] = [
  { id: 'cases', label: '事情', route: { name: 'cases', tab: 'list' } },
  { id: 'people', label: '人物', route: { name: 'people' } },
  { id: 'projects', label: '项目', route: { name: 'projects' } },
  { id: 'battlefield', label: '战场', route: { name: 'battlefield' } },
];

/** 灵感：贴主列表底部 */
const NAV_INSPIRE: { id: string; label: string; route: Route }[] = [
  { id: 'ideas', label: '主意库', route: { name: 'ideas' } },
  { id: 'idealMage', label: '你心目中的马哥', route: { name: 'idealMage' } },
];

function isEditableTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  const tag = t.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return !!t.closest('input, textarea, select, [contenteditable="true"]');
}

function App() {
  const [ready, setReady] = useState(false);
  const [world, setWorld] = useState<WorldProfile | null>(null);
  const [route, setRoute] = useState<Route>({ name: 'today' });
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [activeProvider, setActiveProvider] = useState(getStoredProvider());
  const [activeModel, setActiveModel] = useState<string | null>(getStoredModel());
  const [cmdOpen, setCmdOpen] = useState(false);
  const [captureNote, setCaptureNote] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [materialBump, setMaterialBump] = useState(0);
  const [im, setIm] = useState<ImStatus | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const list = await listProviders();
        setProviders(list);
        const currentHasKey = list.find((p) => p.id === activeProvider)?.has_key;
        const preferred =
          list.find((p) => p.id === 'minimax-cn' && p.has_key) ||
          list.find((p) => p.has_key);
        if (preferred && !currentHasKey) {
          setActiveProvider(preferred.id);
          setStoredProvider(preferred.id);
          const m = resolveModelForProvider(preferred.id, preferred.default_model);
          if (m) {
            setActiveModel(m);
            setStoredModelForProvider(preferred.id, m);
          }
        } else {
          const pid = getStoredProvider();
          const cat = list.find((p) => p.id === pid)?.default_model;
          const m = resolveModelForProvider(pid, cat);
          if (m) setActiveModel(m);
        }
        const w = await getWorld();
        setWorld(w);
        if (!w.skipped && !w.completed) {
          setRoute({ name: 'onboarding' });
        }
        try {
          setIm(await imStatus());
        } catch {
          setIm(null);
        }
      } catch {
        setWorld({
          who: '',
          where: '',
          with: [],
          skipped: true,
          completed: false,
          updatedAt: '',
          tone: '',
        });
      } finally {
        setReady(true);
      }
    })();
  }, []);

  const navigate = useCallback((r: Route) => {
    // 旧日历入口 → 事情·日历 Tab
    if (r.name === 'calendar') {
      setRoute({ name: 'cases', tab: 'calendar' });
      return;
    }
    setRoute(r);
  }, []);

  const flashCapture = (msg: string) => {
    setCaptureNote(msg);
    window.setTimeout(() => setCaptureNote(null), 2200);
  };

  const applyCaptureText = useCallback(
    async (text: string, source: 'paste' | 'drop' | 'file') => {
      const caseId = route.name === 'case' ? route.id : null;
      const d = dispositionForCapture(text, source, caseId);
      if (d.action === 'ignore') return;
      if (d.action === 'rescue_prefill') {
        navigate({ name: 'rescue', prefill: d.prefill });
        flashCapture('已带到「救个急」· 可继续编辑后拆局');
        return;
      }
      try {
        if (!caseId) return;
        await addCaseMaterial(caseId, d.material);
        const c = await getCase(caseId);
        const ok = (c.materials || []).some((m) => m.raw === d.material.raw);
        if (!ok) throw new Error('材料未写入');
        setMaterialBump((n) => n + 1);
        flashCapture('已加入当前事情的材料');
      } catch (e) {
        flashCapture(`加入材料失败：${e}`);
      }
    },
    [route, navigate],
  );

  const fileToBase64 = (file: File) =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error || new Error('read fail'));
      reader.readAsDataURL(file);
    });

  const applyCaptureImage = useCallback(
    async (file: File) => {
      const caseId = route.name === 'case' ? route.id : null;
      if (!caseId) {
        flashCapture('请先打开一件事情，再拖入/粘贴截图识别');
        return;
      }
      try {
        flashCapture('正在识别截图…');
        const b64 = await fileToBase64(file);
        await ocrImageToCase(caseId, b64, 'image', activeProvider, activeModel);
        setMaterialBump((n) => n + 1);
        flashCapture('✓ 图片已识别并写入当前事情材料');
      } catch (e) {
        flashCapture(`识别失败：${e}`);
      }
    },
    [route, activeProvider, activeModel],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen(true);
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'n') {
        if (isEditableTarget(e.target)) return;
        e.preventDefault();
        navigate({ name: 'rescue' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate]);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (isEditableTarget(e.target)) return;
      const items = e.clipboardData?.items;
      if (items) {
        for (const it of items) {
          if (it.type.startsWith('image/')) {
            const f = it.getAsFile();
            if (f) {
              e.preventDefault();
              void applyCaptureImage(f);
              return;
            }
          }
        }
      }
      const text = e.clipboardData?.getData('text/plain')?.trim();
      if (!text || !shouldCaptureText(text)) return;
      e.preventDefault();
      void applyCaptureText(text, 'paste');
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [applyCaptureText, applyCaptureImage]);

  // 进出设置时刷新 IM 状态（叹号/引导用）— 必须在任何 early return 之前
  useEffect(() => {
    if (
      route.name === 'settings' ||
      route.name === 'settingsModels' ||
      route.name === 'settingsIm' ||
      route.name === 'settingsCalendar' ||
      route.name === 'settingsPrivacy' ||
      route.name === 'settingsBackup' ||
      route.name === 'settingsDesktop' ||
      route.name === 'settingsEgress' ||
      route.name === 'settingsMore' ||
      route.name === 'today'
    ) {
      void imStatus()
        .then(setIm)
        .catch(() => {
          /* ignore */
        });
    }
  }, [route.name]);

  const onWorldDone = (w: WorldProfile) => {
    setWorld(w);
    navigate({ name: 'today' });
  };

  if (!ready) {
    return (
      <div className="boot">
        <MageAvatar size={96} mood="cheer" bounce />
        <p>马哥在开门…</p>
      </div>
    );
  }

  const needsOnboarding = world && !world.skipped && !world.completed;
  if (route.name === 'onboarding' || needsOnboarding) {
    return <Onboarding onDone={onWorldDone} />;
  }

  const navActive = (id: string) => {
    if (route.name === 'case' || route.name === 'cases' || route.name === 'calendar') {
      return id === 'cases';
    }
    if (route.name === 'rescue') return id === 'rescue';
    if (route.name === 'peopleDetail') return id === 'people';
    if (route.name === 'projectsDetail') return id === 'projects';
    if (route.name === 'ideasDetail') return id === 'ideas';
    if (
      route.name === 'settings' ||
      route.name === 'settingsModels' ||
      route.name === 'settingsIm' ||
      route.name === 'settingsCalendar' ||
      route.name === 'settingsPrivacy' ||
      route.name === 'settingsBackup' ||
      route.name === 'settingsDesktop' ||
      route.name === 'settingsEgress' ||
      route.name === 'settingsMore'
    ) {
      return id === 'settings';
    }
    return route.name === id;
  };

  const isSettingsRoute =
    route.name === 'settings' ||
    route.name === 'settingsModels' ||
    route.name === 'settingsIm' ||
    route.name === 'settingsCalendar' ||
    route.name === 'settingsPrivacy' ||
    route.name === 'settingsBackup' ||
    route.name === 'settingsDesktop' ||
    route.name === 'settingsEgress' ||
    route.name === 'settingsMore';

  const activePreset = providers.find((p) => p.id === activeProvider);
  const keyReady = activePreset?.has_key ?? false;
  const anyKey = providers.some((p) => p.has_key);
  const imReady = !!(
    im?.enabled &&
    (im.hasToken ||
      im.has_token ||
      im.hasFeishuCreds ||
      im.has_feishu_creds ||
      im.hasSlackCreds ||
      im.has_slack_creds)
  );
  const battlefieldReady = !!(world?.completed || world?.skipped);
  const setupNeedsAttention = !anyKey || !imReady;
  const settingsAlertCount = (!anyKey ? 1 : 0) + (!imReady ? 1 : 0);

  return (
    <div
      className={dragOver ? 'app drop-target' : 'app'}
      onDragEnter={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        void (async () => {
          const files = e.dataTransfer?.files;
          if (files && files.length > 0) {
            const f = files[0];
            if (f.type.startsWith('image/')) {
              await applyCaptureImage(f);
              return;
            }
          }
          const extracted = await extractTextFromDataTransfer(e.dataTransfer);
          if (!extracted) {
            flashCapture('支持文本 / .txt.md / 聊天截图图片');
            return;
          }
          if (!shouldCaptureText(extracted.text)) {
            flashCapture('内容太短，当材料不够');
            return;
          }
          await applyCaptureText(extracted.text, extracted.source);
        })();
      }}
    >
      <aside className="nav-rail" aria-label="主导航">
        <div className="brand">
          <MageAvatar size={42} mood="idle" className="sm" />
          <div>
            <span className="brand-name">马哥的馊主意</span>
            <div className="brand-sub">少绕弯，少背锅</div>
          </div>
        </div>
        <nav className="nav-rail-body">
          {/* 最上方：救个急 */}
          <button
            type="button"
            className={navActive('rescue') ? 'nav-item nav-cta active' : 'nav-item nav-cta'}
            data-nav="rescue"
            onClick={() => navigate({ name: 'rescue' })}
          >
            ⚡ 救个急
          </button>
          <button
            type="button"
            className={navActive('today') ? 'nav-item active' : 'nav-item'}
            data-nav="today"
            onClick={() => navigate({ name: 'today' })}
          >
            今天
          </button>

          {/* 人事物：事情 / 人物 / 项目 / 战场 */}
          <div className="nav-section" data-testid="nav-section-work">
            <div className="nav-section-label">人事物</div>
            {NAV_WORK.map((item) => (
              <button
                key={item.id}
                type="button"
                className={navActive(item.id) ? 'nav-item active' : 'nav-item'}
                data-nav={item.id}
                onClick={() => navigate(item.route)}
              >
                <span className="nav-item-label">{item.label}</span>
                {item.id === 'battlefield' && !battlefieldReady && (
                  <span className="nav-badge" title="建议填写战场" aria-label="待设置">
                    !
                  </span>
                )}
              </button>
            ))}
          </div>

          {/* 灵感：主意库 + 心目中的马哥（贴底于主列表） */}
          <div className="nav-section nav-section-tail" data-testid="nav-section-inspire">
            <div className="nav-section-label">灵感</div>
            {NAV_INSPIRE.map((item) => (
              <button
                key={item.id}
                type="button"
                className={
                  navActive(item.id) ? 'nav-item nav-item-soft active' : 'nav-item nav-item-soft'
                }
                data-nav={item.id}
                onClick={() => navigate(item.route)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </nav>

        <div className="nav-foot">
          <button
            type="button"
            className="nav-item nav-search"
            data-testid="nav-hide-to-pet"
            onClick={() => {
              void desktopHideToPet().catch(() => {
                /* 非桌面壳时忽略 */
              });
            }}
            title="缩成桌面桌宠，快速救个急"
          >
            🐱 缩成桌宠
          </button>
          <button
            type="button"
            className="nav-item nav-search"
            onClick={() => setCmdOpen(true)}
            title="⌘K / Ctrl+K"
          >
            搜索 ⌘K
          </button>
          <button
            type="button"
            className={navActive('settings') ? 'nav-item active' : 'nav-item'}
            data-nav="settings"
            data-testid="nav-settings"
            onClick={() => navigate({ name: 'settingsModels' })}
          >
            <span className="nav-item-label">设置</span>
            {setupNeedsAttention && (
              <span className="nav-badge" title="有配置待完成" aria-label="待配置">
                {settingsAlertCount > 1 ? settingsAlertCount : '!'}
              </span>
            )}
          </button>
          {setupNeedsAttention && (
            <div className="nav-setup-hints" data-testid="nav-setup-hints">
              {!anyKey && (
                <button
                  type="button"
                  className="nav-setup-hint"
                  onClick={() => navigate({ name: 'settingsModels' })}
                >
                  <span className="nav-badge sm">!</span>
                  模型密钥未配
                </button>
              )}
              {!imReady && (
                <button
                  type="button"
                  className="nav-setup-hint"
                  onClick={() => navigate({ name: 'settingsIm' })}
                >
                  <span className="nav-badge sm">!</span>
                  IM 未启用
                </button>
              )}
            </div>
          )}
          <div className={keyReady ? 'nav-status ok' : 'nav-status warn'}>
            {keyReady ? '本地 · 模型已配' : '本地 · 未配模型'}
          </div>
        </div>
      </aside>

      <div className="app-main">
        {!keyReady && (
          <div className="banner no-key-banner">
            <MageAvatar size={28} mood="smirk" className="sm" />
            <span>
              还没配模型密钥 —— 照样能拆局，给的是本地馊主意。想更准请到
              <button
                type="button"
                className="linkish"
                onClick={() => navigate({ name: 'settingsModels' })}
              >
                设置 · 模型
              </button>
              贴上密钥。
            </span>
          </div>
        )}
        {captureNote && (
          <div className="banner capture-banner" data-testid="capture-banner">
            {captureNote}
          </div>
        )}
        {dragOver && (
          <div className="drop-overlay" data-testid="drop-overlay">
            松开：{route.name === 'case' ? '加入当前事情材料' : '带到「救个急」'}
          </div>
        )}
        <div className="app-content" key={routeContentKey(route)}>
          {route.name === 'today' && (
            <Today provider={activeProvider} model={activeModel} navigate={navigate} />
          )}
          {(route.name === 'cases' || route.name === 'calendar') && (
            <MattersPage
              tab={
                route.name === 'calendar'
                  ? 'calendar'
                  : route.tab === 'calendar'
                    ? 'calendar'
                    : 'list'
              }
              provider={activeProvider}
              model={activeModel}
              navigate={navigate}
            />
          )}
          {route.name === 'rescue' && (
            <Rescue
              prefill={route.prefill}
              ideaId={route.ideaId}
              provider={activeProvider}
              model={activeModel}
              navigate={navigate}
            />
          )}
          {route.name === 'case' && (
            <CaseWorkbench
              id={route.id}
              provider={activeProvider}
              model={activeModel}
              navigate={navigate}
              materialBump={materialBump}
            />
          )}
          {(route.name === 'people' || route.name === 'peopleDetail') && (
            <People
              detailId={peopleDetailIdFromRoute(route)}
              fromCaseId={route.name === 'peopleDetail' ? route.fromCaseId : undefined}
              fromTitle={route.name === 'peopleDetail' ? route.fromTitle : undefined}
              navigate={navigate}
            />
          )}
          {(route.name === 'projects' || route.name === 'projectsDetail') && (
            <Projects
              detailId={route.name === 'projectsDetail' ? route.id : undefined}
              fromCaseId={route.name === 'projectsDetail' ? route.fromCaseId : undefined}
              fromTitle={route.name === 'projectsDetail' ? route.fromTitle : undefined}
              navigate={navigate}
            />
          )}
          {(route.name === 'ideas' || route.name === 'ideasDetail') && (
            <Ideas
              detailId={route.name === 'ideasDetail' ? route.id : undefined}
              navigate={navigate}
            />
          )}
          {route.name === 'idealMage' && (
            <IdealMagePage
              onWorldChange={(w) => {
                setWorld(w);
              }}
            />
          )}
          {route.name === 'battlefield' && (
            <BattlefieldPage
              navigate={navigate}
              onWorldChange={(w) => {
                setWorld(w);
              }}
            />
          )}
          {isSettingsRoute && (
            <SettingsPage
              section={settingsSectionFromRoute(route.name)}
              navigate={navigate}
              onProvidersChange={(list, id, model) => {
                setProviders(list);
                setActiveProvider(id);
                setStoredProvider(id);
                setActiveModel(model);
                if (model) setStoredModelForProvider(id, model);
              }}
              onWorldChange={(w) => {
                setWorld(w);
                if (!w.skipped && !w.completed) setRoute({ name: 'onboarding' });
              }}
            />
          )}
        </div>
      </div>

      <CommandPalette
        open={cmdOpen}
        onClose={() => {
          setCmdOpen(false);
          void imStatus()
            .then(setIm)
            .catch(() => {
              /* ignore */
            });
        }}
        navigate={navigate}
      />
    </div>
  );
}

export default App;
