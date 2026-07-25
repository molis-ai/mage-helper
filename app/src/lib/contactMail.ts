/**
 * 联系作者：mailto / Gmail / Outlook365 等多通道。
 * Tauri WebView 里裸 <a href="mailto:"> 经常无反应，需走 opener。
 */

export const AUTHOR_EMAIL = 'kimmyyoung1991@163.com';

export type MailClientId = 'system' | 'gmail' | 'outlook365' | 'outlookLive' | 'copy';

export type MailClientOption = {
  id: MailClientId;
  label: string;
  short: string;
  /** 是否依赖浏览器登录 */
  needsWebLogin: boolean;
};

export type ComposeMailInput = {
  to: string;
  subject?: string;
  body?: string;
};

export const MAIL_CLIENTS: MailClientOption[] = [
  {
    id: 'system',
    label: '系统邮件',
    short: '本机默认客户端（Mail / 网易等）',
    needsWebLogin: false,
  },
  {
    id: 'gmail',
    label: 'Gmail',
    short: '浏览器写邮件（需已登录 Google）',
    needsWebLogin: true,
  },
  {
    id: 'outlook365',
    label: 'Outlook 365',
    short: '工作/学校账号（office.com）',
    needsWebLogin: true,
  },
  {
    id: 'outlookLive',
    label: 'Outlook.com',
    short: '个人 Microsoft 账号',
    needsWebLogin: true,
  },
  {
    id: 'copy',
    label: '复制邮箱',
    short: '自己粘贴到任意客户端',
    needsWebLogin: false,
  },
];

const PREF_KEY = 'mage-helper.mail-client-pref';

export function getPreferredMailClient(): MailClientId | null {
  try {
    const v = localStorage.getItem(PREF_KEY);
    if (v && MAIL_CLIENTS.some((c) => c.id === v)) return v as MailClientId;
  } catch {
    /* ignore */
  }
  return null;
}

export function setPreferredMailClient(id: MailClientId) {
  try {
    localStorage.setItem(PREF_KEY, id);
  } catch {
    /* ignore */
  }
}

/** 检测运行环境，用于文案（无法探测 Gmail 是否已登录） */
export function detectMailEnvironment(): {
  isTauri: boolean;
  platform: 'macos' | 'windows' | 'linux' | 'unknown';
  hint: string;
} {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isTauri =
    typeof window !== 'undefined' &&
    // @ts-expect-error tauri internals
    (!!window.__TAURI_INTERNALS__ || !!(window as { __TAURI__?: unknown }).__TAURI__);

  let platform: 'macos' | 'windows' | 'linux' | 'unknown' = 'unknown';
  if (/Mac/i.test(ua)) platform = 'macos';
  else if (/Win/i.test(ua)) platform = 'windows';
  else if (/Linux/i.test(ua)) platform = 'linux';

  let hint = '可选用系统邮件或网页邮箱。';
  if (isTauri) {
    if (platform === 'macos') {
      hint =
        '桌面端：优先「系统邮件」（macOS 邮件 / 你设置的默认客户端）。Gmail·Outlook 会打开浏览器，需已登录。';
    } else if (platform === 'windows') {
      hint =
        '桌面端：优先「系统邮件」（Outlook 桌面 / 默认客户端）。也可在浏览器打开 Gmail 或 Outlook 365。';
    } else {
      hint = '桌面端：系统 mailto 或网页邮箱二选一。';
    }
  } else {
    hint = '浏览器里系统邮件可能被拦截，推荐 Gmail / Outlook 网页或复制邮箱。';
  }

  return { isTauri, platform, hint };
}

/** 按客户端拼打开 URL（copy 返回空） */
export function buildComposeUrl(client: MailClientId, input: ComposeMailInput): string | null {
  const to = encodeURIComponent(input.to.trim());
  const subject = encodeURIComponent(input.subject || '');
  const body = encodeURIComponent(input.body || '');
  switch (client) {
    case 'system':
      return `mailto:${input.to.trim()}?subject=${subject}&body=${body}`;
    case 'gmail':
      return `https://mail.google.com/mail/?view=cm&fs=1&to=${to}&su=${subject}&body=${body}`;
    case 'outlook365':
      // 工作/学校 Microsoft 365
      return `https://outlook.office.com/mail/deeplink/compose?to=${to}&subject=${subject}&body=${body}`;
    case 'outlookLive':
      return `https://outlook.live.com/mail/0/deeplink/compose?to=${to}&subject=${subject}&body=${body}`;
    case 'copy':
      return null;
    default:
      return null;
  }
}

export type OpenMailResult = {
  ok: boolean;
  client: MailClientId;
  method: string;
  message: string;
};

/**
 * 打开写信界面。Tauri 用 plugin-opener；失败再 window.open / 复制。
 */
export async function openComposeMail(
  client: MailClientId,
  input: ComposeMailInput = { to: AUTHOR_EMAIL },
): Promise<OpenMailResult> {
  const to = input.to.trim() || AUTHOR_EMAIL;
  const payload: ComposeMailInput = {
    to,
    subject: input.subject ?? '关于「马哥的馊主意」',
    body:
      input.body ??
      '你好，我是马哥用户，想反馈：\n\n（请写下你的想法 / bug / 想加的风格）\n',
  };

  if (client === 'copy') {
    try {
      await navigator.clipboard.writeText(to);
      setPreferredMailClient('copy');
      return {
        ok: true,
        client,
        method: 'clipboard',
        message: `已复制 ${to}，可粘贴到任意邮箱`,
      };
    } catch {
      return {
        ok: false,
        client,
        method: 'clipboard',
        message: '复制失败，请手动抄写邮箱',
      };
    }
  }

  const url = buildComposeUrl(client, payload);
  if (!url) {
    return { ok: false, client, method: 'none', message: '无法构造邮件链接' };
  }

  // 1) Tauri opener（系统默认处理 mailto: 与 https:）
  try {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(url);
    setPreferredMailClient(client);
    const label = MAIL_CLIENTS.find((c) => c.id === client)?.label || client;
    return {
      ok: true,
      client,
      method: 'tauri-opener',
      message:
        client === 'system'
          ? `已请求打开系统邮件（${label}）。若无反应，请换 Gmail / Outlook 或复制邮箱。`
          : `已在浏览器打开 ${label}。若未登录会跳到登录页，登录后即可写信。`,
    };
  } catch {
    /* fall through */
  }

  // 2) window.open
  try {
    const w = window.open(url, '_blank', 'noopener,noreferrer');
    if (w) {
      setPreferredMailClient(client);
      return {
        ok: true,
        client,
        method: 'window.open',
        message: '已尝试打开邮件窗口',
      };
    }
  } catch {
    /* fall through */
  }

  // 3) location for mailto only
  if (client === 'system') {
    try {
      window.location.href = url;
      setPreferredMailClient(client);
      return {
        ok: true,
        client,
        method: 'location.href',
        message: '已触发系统 mailto',
      };
    } catch {
      /* fall through */
    }
  }

  // 4) 复制邮箱兜底
  try {
    await navigator.clipboard.writeText(to);
    return {
      ok: false,
      client,
      method: 'clipboard-fallback',
      message: `无法打开邮件客户端，已复制 ${to} 到剪贴板`,
    };
  } catch {
    return {
      ok: false,
      client,
      method: 'none',
      message: `无法打开邮件。请手动发信至 ${to}`,
    };
  }
}

/** 智能默认：有偏好用偏好；Tauri 桌面优先系统邮件，否则 Gmail */
export function suggestDefaultMailClient(): MailClientId {
  const pref = getPreferredMailClient();
  if (pref) return pref;
  const env = detectMailEnvironment();
  if (env.isTauri) return 'system';
  return 'gmail';
}
