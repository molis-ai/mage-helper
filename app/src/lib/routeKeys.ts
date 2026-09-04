/**
 * App 内容区 remount key：身份变化才 remount。
 * people / peopleDetail 必须同一 key，否则关系全图点人 navigate 会丢 showGraph。
 */
import type { Route } from './types';

const SETTINGS_ROUTE_NAMES = new Set<Route['name']>([
  'settings',
  'settingsModels',
  'settingsIm',
  'settingsCalendar',
  'settingsPrivacy',
  'settingsBackup',
  'settingsDesktop',
  'settingsEgress',
  'settingsMore',
]);

export function isSettingsRouteName(name: Route['name'] | string): boolean {
  return SETTINGS_ROUTE_NAMES.has(name as Route['name']);
}

export function routeContentKey(route: Route): string {
  switch (route.name) {
    case 'case':
      return `case:${route.id}`;
    case 'people':
    case 'peopleDetail':
      // 列表↔详情、图内点人：同一 People 实例，详情仅靠 props.detailId
      return 'people';
    case 'projects':
    case 'projectsDetail':
      return 'projects';
    case 'ideas':
    case 'ideasDetail':
      return 'ideas';
    case 'rescue':
      return `rescue:${route.prefill || ''}:${route.ideaId || ''}`;
    case 'settings':
    case 'settingsModels':
    case 'settingsIm':
    case 'settingsCalendar':
    case 'settingsPrivacy':
    case 'settingsBackup':
    case 'settingsDesktop':
    case 'settingsEgress':
    case 'settingsMore':
      return 'settings';
    case 'calendar':
      return 'matters';
    case 'cases':
      // 列表↔日历 Tab 同实例，避免整页闪
      return 'matters';
    default:
      return route.name;
  }
}

/** 从路由取人物详情 id（列表页无 id） */
export function peopleDetailIdFromRoute(route: Route): string | undefined {
  return route.name === 'peopleDetail' ? route.id : undefined;
}

/**
 * 关系全图「点人」后：路由已切到 peopleDetail，但 content key 仍为 people
 * → 不 remount，showGraph 等本地 state 应保留。
 */
export function graphStaysOpenAcrossPersonNav(
  keyBefore: string,
  keyAfter: string,
  graphWasOpen: boolean,
): boolean {
  return graphWasOpen && keyBefore === keyAfter && keyBefore === 'people';
}
