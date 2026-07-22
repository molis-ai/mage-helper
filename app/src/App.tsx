import { useEffect, useState } from 'react';
import { CalendarEvent, getUpcomingEvents, listProviders, ProviderInfo } from './lib/ipc';
import { MeetingPrepCard } from './components/MeetingPrepCard';
import { Chat } from './components/Chat';
import { Settings } from './components/Settings';
import './App.css';

const ACTIVE_PROVIDER_KEY = 'workplace-assistant.active-provider';
const ACTIVE_MODEL_KEY = 'workplace-assistant.active-model';

function App() {
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [activeProvider, setActiveProvider] = useState<string>(
    () => localStorage.getItem(ACTIVE_PROVIDER_KEY) || 'deepseek',
  );
  const [activeModel, setActiveModel] = useState<string | null>(
    () => localStorage.getItem(ACTIVE_MODEL_KEY) || null,
  );
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const refreshProviders = async () => setProviders(await listProviders());

  const refreshEvents = async () => {
    try {
      const evs = await getUpcomingEvents(60 * 24); // 未来 24 小时
      setEvents(evs);
      setEventsError(null);
    } catch (e) {
      setEventsError(String(e));
      setEvents([]);
    }
  };

  useEffect(() => {
    refreshProviders();
    refreshEvents();
  }, []);

  useEffect(() => {
    localStorage.setItem(ACTIVE_PROVIDER_KEY, activeProvider);
  }, [activeProvider]);
  useEffect(() => {
    if (activeModel) localStorage.setItem(ACTIVE_MODEL_KEY, activeModel);
    else localStorage.removeItem(ACTIVE_MODEL_KEY);
  }, [activeModel]);

  const activePreset = providers.find((p) => p.id === activeProvider);
  const keyReady = activePreset?.has_key ?? false;

  return (
    <div className="app">
      <header className="topbar">
        <h1>职场助理</h1>
        <div className="topbar-right">
          <select
            value={activeProvider}
            onChange={(e) => {
              setActiveProvider(e.target.value);
              const p = providers.find((x) => x.id === e.target.value);
              setActiveModel(p?.default_model ?? null);
            }}
          >
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} {p.has_key ? '✓' : '✗'}
              </option>
            ))}
          </select>
          <button onClick={refreshEvents}>刷新日程</button>
          <button onClick={() => setSettingsOpen(true)}>设置</button>
        </div>
      </header>

      <div className="body">
        <aside className="sidebar">
          <h2>今日日程</h2>
          {eventsError && <div className="error">{eventsError}</div>}
          {events.length === 0 && !eventsError && (
            <div className="muted">未来 24 小时无事件</div>
          )}
          <ul className="event-list">
            {events.map((e) => (
              <li
                key={e.id}
                className={selectedEvent?.id === e.id ? 'event selected' : 'event'}
                onClick={() => setSelectedEvent(e)}
              >
                <div className="event-title">{e.title || '（无标题）'}</div>
                <div className="event-meta">
                  {e.start} · {e.attendees.length} 人
                </div>
              </li>
            ))}
          </ul>
        </aside>

        <main className="main">
          {!keyReady && (
            <div className="banner">当前 provider 未配置 API Key，请先到设置中添加。</div>
          )}
          {selectedEvent ? (
            <>
              <MeetingPrepCard event={selectedEvent} provider={activeProvider} model={activeModel} />
              <Chat provider={activeProvider} model={activeModel} />
            </>
          ) : (
            <div className="placeholder">从左侧选择一个会议，生成会前准备卡片</div>
          )}
        </main>
      </div>

      {settingsOpen && (
        <Settings
          providers={providers}
          onClose={() => {
            setSettingsOpen(false);
            refreshProviders();
          }}
        />
      )}
    </div>
  );
}

export default App;
