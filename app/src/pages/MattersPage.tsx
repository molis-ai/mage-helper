import type { Route } from '../lib/types';
import { Cases } from './Cases';
import { CalendarPage } from './CalendarPage';

export type MattersTab = 'list' | 'calendar';

/** 事情：列表 + 日历同一入口，顶栏切换 */
export function MattersPage({
  tab = 'list',
  provider,
  model,
  navigate,
}: {
  tab?: MattersTab;
  provider: string;
  model: string | null;
  navigate: (r: Route) => void;
}) {
  const active: MattersTab = tab === 'calendar' ? 'calendar' : 'list';

  const go = (next: MattersTab) => {
    navigate({ name: 'cases', tab: next });
  };

  return (
    <div className="page matters-page" data-testid="matters-page">
      <div className="matters-tabs" role="tablist" aria-label="事情视图">
        <button
          type="button"
          role="tab"
          aria-selected={active === 'list'}
          className={active === 'list' ? 'matters-tab on' : 'matters-tab'}
          data-testid="matters-tab-list"
          onClick={() => go('list')}
        >
          列表
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={active === 'calendar'}
          className={active === 'calendar' ? 'matters-tab on' : 'matters-tab'}
          data-testid="matters-tab-calendar"
          onClick={() => go('calendar')}
        >
          日历
        </button>
      </div>
      {active === 'list' ? (
        <Cases navigate={navigate} embedded />
      ) : (
        <CalendarPage
          provider={provider}
          model={model}
          navigate={navigate}
          embedded
        />
      )}
    </div>
  );
}
