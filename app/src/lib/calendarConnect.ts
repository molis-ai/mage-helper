/**
 * 云日历连接文案 / 授权 URL（与后端 oauth_guide 对齐的前端兜底，便于纯函数测）。
 */

export type ClientConnectGuide = {
  sourceId: string;
  label: string;
  authUrl: string;
  authLabel: string;
  scopes: string;
  steps: string[];
  requiresCalendarId: boolean;
  tokenHint: string;
};

const GUIDES: Record<string, ClientConnectGuide> = {
  google: {
    sourceId: 'google',
    label: 'Google 日历',
    authUrl: 'https://developers.google.com/oauthplayground/',
    authLabel: '打开 Google OAuth Playground',
    scopes: 'https://www.googleapis.com/auth/calendar',
    steps: [
      '打开 OAuth Playground（或你自己的 Google Cloud 授权页）',
      '勾选日历权限并授权',
      '登录 Google 并同意',
      '换取访问令牌并复制',
      '回到本应用粘贴保存，再点「测试连接」',
    ],
    requiresCalendarId: false,
    tokenHint: '粘贴 Google 访问令牌',
  },
  outlook: {
    sourceId: 'outlook',
    label: 'Outlook / Microsoft 365',
    authUrl: 'https://developer.microsoft.com/en-us/graph/graph-explorer',
    authLabel: '打开 Microsoft Graph Explorer',
    scopes: 'Calendars.ReadWrite offline_access',
    steps: [
      '打开 Graph Explorer 并登录 Microsoft 账号',
      '在权限里同意日历读写',
      '复制访问令牌',
      '回到本应用粘贴保存，再点「测试连接」',
    ],
    requiresCalendarId: false,
    tokenHint: '粘贴 Microsoft 访问令牌',
  },
  feishu: {
    sourceId: 'feishu',
    label: '飞书日历',
    authUrl: 'https://open.feishu.cn/app',
    authLabel: '打开飞书开放平台',
    scopes: 'calendar:calendar / calendar:calendar.event',
    steps: [
      '创建企业自建应用并开通日历权限',
      '获取访问令牌',
      '在开放平台查真实日历 ID（不要填 primary）',
      '回到本应用粘贴令牌和日历 ID，保存后点「测试连接」',
    ],
    requiresCalendarId: true,
    tokenHint: '粘贴飞书访问令牌',
  },
};

export function clientConnectGuide(sourceId: string): ClientConnectGuide | null {
  return GUIDES[sourceId] ?? null;
}

export function normalizeGuide(g: {
  sourceId?: string;
  source_id?: string;
  label: string;
  authUrl?: string;
  auth_url?: string;
  authLabel?: string;
  auth_label?: string;
  scopes: string;
  steps: string[];
  requiresCalendarId?: boolean;
  requires_calendar_id?: boolean;
  tokenHint?: string;
  token_hint?: string;
}): ClientConnectGuide {
  const sourceId = g.sourceId || g.source_id || '';
  const fallback = clientConnectGuide(sourceId);
  return {
    sourceId,
    label: g.label || fallback?.label || sourceId,
    authUrl: g.authUrl || g.auth_url || fallback?.authUrl || '',
    authLabel: g.authLabel || g.auth_label || fallback?.authLabel || '打开授权页',
    scopes: g.scopes || fallback?.scopes || '',
    steps: g.steps?.length ? g.steps : fallback?.steps || [],
    requiresCalendarId: g.requiresCalendarId ?? g.requires_calendar_id ?? fallback?.requiresCalendarId ?? false,
    tokenHint: g.tokenHint || g.token_hint || fallback?.tokenHint || '粘贴访问令牌',
  };
}

/** 无凭证时不得视为已连接 */
export function isCloudConnected(s: {
  id: string;
  connected?: boolean;
  hasCredentials?: boolean;
  has_credentials?: boolean;
}): boolean {
  if (s.id === 'local' || s.id === 'fixture') return true;
  return !!(s.connected && (s.hasCredentials ?? s.has_credentials));
}
