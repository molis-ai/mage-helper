import { useCallback, useEffect, useState } from 'react';
import {
  addCaseMaterial,
  getCase,
  getStoredModel,
  getStoredProvider,
  getWorld,
  listProviders,
  ocrImageToCase,
  resolveModelForProvider,
  setStoredModelForProvider,
  setStoredProvider,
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
import { Cases } from './pages/Cases';
import { People } from './pages/People';
import { Projects } from './pages/Projects';
import { Ideas } from './pages/Ideas';
import { SettingsPage, settingsSectionFromRoute } from './pages/SettingsPage';
import { IdealMagePage } from './pages/IdealMagePage';
import { CalendarPage } from './pages/CalendarPage';
import { MageAvatar } from './components/MageAvatar';
import { CommandPalette } from './components/CommandPalette';
import {
  peopleDetailIdFromRoute,
  routeContentKey,
} from './lib/routeKeys';
import './App.css';

const NAV_MAIN: { id: string; label: string; route: Route }[] = [
  { id: 'today', label: '今天', route: { name: 'today' } },
  { id: 'calendar', label: '日历', route: { name: 'calendar' } },
  { id: 'cases', label: '事情', route: { name: 'cases' } },
  { id: 'people', label: '人物', route: { name: 'people' } },
  { id: 'projects', label: '项目', route: { name: 'projects' } },
  { id: 'ideas', label: '主意库', route: { name: 'ideas' } },
  { id: 'idealMage', label: '你心目中的马哥', route: { name: 'idealMage' } },
];

/** 系统区：与主导航平铺，缩短设置路径 */
const NAV_SYSTEM: { id: string; label: string; route: Route }[] = [
  { id: 'settingsModels', label: '模型设定', route: { name: 'settingsModels' } },
  { id: 'settingsIm', label: 'IM 对接', route: { name: 'settingsIm' } },
  { id: 'settingsMore', label: '更多设置', route: { name: 'settingsMore' } },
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
  /** 通知 CaseWorkbench 材料已从壳层加入 */
  const [materialBump, setMaterialBump] = useState(0);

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const navigate = useCallback((r: Route) => {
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
        flashCapture('正在识别截图…（有 Key 走视觉模型）');
        const b64 = await fileToBase64(file);
        await ocrImageToCase(caseId, b64, 'image', activeProvider, activeModel);
        setMaterialBump((n) => n + 1);
        flashCapture('✓ 图片已识别并写入当前事情材料');
      } catch (e) {
        flashCapture(`图片识别失败（事情保留，可粘贴文字继续）：${e}`);
      }
    },
    [route, activeProvider, activeModel],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen(true);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setRoute({ name: 'rescue' });
        return;
      }
      if (e.key === 'Escape' && cmdOpen) {
        e.preventDefault();
        setCmdOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cmdOpen]);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (cmdOpen) return;
      if (isEditableTarget(e.target)) return;
      const items = e.clipboardData?.items;
      if (items) {
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          if (it.type.startsWith('image/')) {
            const file = it.getAsFile();
            if (file) {
              e.preventDefault();
              void applyCaptureImage(file);
              return;
            }
          }
        }
      }
      const text = e.clipboardData?.getData('text/plain') || '';
      if (!shouldCaptureText(text)) return;
      e.preventDefault();
      void applyCaptureText(text, 'paste');
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [applyCaptureText, applyCaptureImage, cmdOpen]);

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
    if (route.name === 'case') return id === 'cases';
    if (route.name === 'rescue') return id === 'rescue';
    if (route.name === 'peopleDetail') return id === 'people';
    if (route.name === 'projectsDetail') return id === 'projects';
    if (route.name === 'ideasDetail') return id === 'ideas';
    if (route.name === 'settings') return id === 'settingsModels';
    return route.name === id;
  };

  const isSettingsRoute =
    route.name === 'settings' ||
    route.name === 'settingsModels' ||
    route.name === 'settingsIm' ||
    route.name === 'settingsMore';

  const activePreset = providers.find((p) => p.id === activeProvider);
  const keyReady = activePreset?.has_key ?? false;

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
        <nav>
          <button
            type="button"
            className={navActive('today') ? 'nav-item active' : 'nav-item'}
            onClick={() => navigate({ name: 'today' })}
          >
            今天
          </button>
          <button
            type="button"
            className={navActive('rescue') ? 'nav-item nav-cta active' : 'nav-item nav-cta'}
            onClick={() => navigate({ name: 'rescue' })}
          >
            ⚡ 救个急
          </button>
          {NAV_MAIN.filter((n) => n.id !== 'today').map((item) => (
            <button
              key={item.id}
              type="button"
              className={navActive(item.id) ? 'nav-item active' : 'nav-item'}
              onClick={() => navigate(item.route)}
            >
              {item.label}
            </button>
          ))}
          <div className="nav-section-label" aria-hidden>
            系统
          </div>
          {NAV_SYSTEM.map((item) => (
            <button
              key={item.id}
              type="button"
              className={navActive(item.id) ? 'nav-item active' : 'nav-item'}
              data-nav={item.id}
              onClick={() => navigate(item.route)}
            >
              {item.label}
            </button>
          ))}
        </nav>
        <div className="nav-foot">
          <div className={keyReady ? 'ok' : 'warn'}>
            {keyReady ? '● 本地 · Key 已配' : '● 本地 · 离线拆局'}
          </div>
          <button
            type="button"
            className="nav-item"
            style={{ marginTop: 8, fontSize: 12, padding: '6px 10px' }}
            onClick={() => setCmdOpen(true)}
            title="⌘K / Ctrl+K"
          >
            搜索 ⌘K
          </button>
        </div>
      </aside>

      <div className="app-main">
        {!keyReady && (
          <div className="banner no-key-banner">
            <MageAvatar size={28} mood="smirk" className="sm" />
            <span>
              还没配 API Key —— 照样能拆局（离线馊主意）。要更聪明请到
              <button
                type="button"
                className="linkish"
                onClick={() => navigate({ name: 'settingsModels' })}
              >
                模型设定
              </button>
              贴上你的 Key。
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
          {route.name === 'calendar' && (
            <CalendarPage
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
          {route.name === 'cases' && <Cases navigate={navigate} />}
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

      <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} navigate={navigate} />
    </div>
  );
}

export default App;
