/**
 * IM 连接器分步引导（纯数据，便于测）。
 * 飞书 / Telegram / 转发共用同一模型；UI 只负责渲染与 IPC。
 */

export type ImAdapterId = 'feishu' | 'telegram' | 'slack' | 'forward';

export type ImSetupStep = {
  id: string;
  /** 步骤序号展示用 1..n */
  n: number;
  title: string;
  body: string;
  /** 需跳转外站时的官方 URL */
  externalUrl?: string;
  externalLabel?: string;
  /** 警示级别 */
  tone?: 'default' | 'warn' | 'danger';
};

export type ImAdapterGuide = {
  id: ImAdapterId;
  label: string;
  short: string;
  /** 即将支持标记 */
  comingSoon?: boolean;
  steps: ImSetupStep[];
  /** 表单区标题 */
  credsTitle: string;
  ingestPlaceholder: string;
  ingestLabel: string;
};

/** 集中外链，便于审计 */
export const IM_EXTERNAL_URLS = {
  feishuConsole: 'https://open.feishu.cn/app',
  feishuCreateApp:
    'https://open.feishu.cn/document/home/introduction-to-custom-app-development/self-built-application-development-process',
  feishuBotAbility:
    'https://open.feishu.cn/document/uAjLw4CM/ugTN1YjL4UTN24CO1UjN/trouble-shooting/how-to-enable-bot-ability',
  feishuReceiveEvent:
    'https://open.feishu.cn/document/server-docs/im-v1/message/events/receive',
  feishuLongConnection:
    'https://open.feishu.cn/document/server-docs/event-subscription-guide/event-subscription-configure-/request-url-configuration-case?lang=zh-CN',
  feishuEventOverview:
    'https://open.feishu.cn/document/server-docs/event-subscription-guide/event-subscription-configure-/request-url-configuration-case',
  telegramBotFather: 'https://t.me/BotFather',
  telegramBotApi: 'https://core.telegram.org/bots/api#getupdates',
  telegramBotsIntro: 'https://core.telegram.org/bots',
  slackApps: 'https://api.slack.com/apps',
  slackSocketMode: 'https://api.slack.com/apis/connections/socket',
  slackEventsApi: 'https://docs.slack.dev/apis/events-api/',
  slackBotScopes: 'https://api.slack.com/scopes',
  slackAuthTest: 'https://api.slack.com/methods/auth.test',
} as const;

export const FEISHU_CUSTOM_BOT_WARNING =
  '群里的「自定义机器人」只能 webhook 往外推消息，不能读取群聊，请勿当作收消息方案。必须使用企业自建应用 + 机器人能力 + 事件订阅。';

export const IM_ADAPTER_GUIDES: Record<ImAdapterId, ImAdapterGuide> = {
  feishu: {
    id: 'feishu',
    label: '飞书',
    short: '企业自建应用 · 只读入库',
    credsTitle: '粘贴开放平台凭证（存系统钥匙串）',
    ingestLabel: '事件 JSON 入库（im.message.receive_v1）',
    ingestPlaceholder:
      '{"schema":"2.0","header":{"event_type":"im.message.receive_v1"},"event":{...}}',
    steps: [
      {
        id: 'fs-1',
        n: 1,
        title: '打开飞书开放平台并创建企业自建应用',
        body: '登录开放平台 → 创建企业「自建应用」。不要用群里的「自定义机器人」（那种只能往群推消息）。',
        externalUrl: IM_EXTERNAL_URLS.feishuConsole,
        externalLabel: '打开开放平台控制台',
      },
      {
        id: 'fs-2',
        n: 2,
        title: '开启机器人能力',
        body: '应用能力 → 开启「机器人」，便于进群、收私聊/群消息事件。',
        externalUrl: IM_EXTERNAL_URLS.feishuBotAbility,
        externalLabel: '如何开启机器人能力',
      },
      {
        id: 'fs-3',
        n: 3,
        title: '申请读消息权限并等管理员审批',
        body: '权限管理中申请私聊/群 @ / 群消息等只读权限（按你需要勾选）。企业版通常需管理员审批。',
        externalUrl: IM_EXTERNAL_URLS.feishuConsole,
        externalLabel: '回控制台申请权限',
      },
      {
        id: 'fs-4',
        n: 4,
        title: '订阅接收消息事件 im.message.receive_v1',
        body: '事件与回调 → 添加「接收消息」事件。事件类型名：im.message.receive_v1。',
        externalUrl: IM_EXTERNAL_URLS.feishuReceiveEvent,
        externalLabel: '查看接收消息事件文档',
      },
      {
        id: 'fs-5',
        n: 5,
        title: '订阅方式优先选「使用长连接接收事件」',
        body: '长连接为出站 WebSocket，无需公网 webhook URL，更适合本机桌面。商店应用不支持长连接时改用自建应用。',
        externalUrl: IM_EXTERNAL_URLS.feishuLongConnection,
        externalLabel: '长连接配置说明',
      },
      {
        id: 'fs-6',
        n: 6,
        title: '创建版本、发布，并把机器人拉进群',
        body: '创建应用版本并发布后，在目标群添加该应用机器人（或先私聊机器人测通）。',
        externalUrl: IM_EXTERNAL_URLS.feishuConsole,
        externalLabel: '回控制台发布版本',
      },
      {
        id: 'fs-7',
        n: 7,
        title: '在下方粘贴 App ID / App Secret 并保存',
        body: '凭证页复制 App ID 与 App Secret，仅存本机钥匙串，不会上传到马哥服务器。',
      },
      {
        id: 'fs-8',
        n: 8,
        title: '显式「授权启用 IM」，再探测连通或入库',
        body: '默认关闭。启用后可用「探测连通」验证 tenant_access_token；也可粘贴事件 JSON 写入事情材料。',
        tone: 'warn',
      },
      {
        id: 'fs-warn',
        n: 0,
        title: '重要：自定义机器人 ≠ 可读群聊',
        body: FEISHU_CUSTOM_BOT_WARNING,
        tone: 'danger',
      },
    ],
  },
  telegram: {
    id: 'telegram',
    label: 'Telegram',
    short: 'Bot API · getUpdates 长轮询',
    credsTitle: 'Bot Token（BotFather，存系统钥匙串）',
    ingestLabel: 'getUpdates JSON 或转发文本入库',
    ingestPlaceholder: '{"ok":true,"result":[...]} 或直接粘贴聊天文本',
    steps: [
      {
        id: 'tg-1',
        n: 1,
        title: '在 Telegram 打开 BotFather',
        body: '搜索 @BotFather，发送 /newbot 按提示创建机器人，拿到 HTTP API Token。',
        externalUrl: IM_EXTERNAL_URLS.telegramBotFather,
        externalLabel: '打开 BotFather',
      },
      {
        id: 'tg-2',
        n: 2,
        title: '（可选）了解 getUpdates 只读拉取',
        body: '桌面端用出站 HTTPS 长轮询收消息，无需公网 webhook。也可把 getUpdates 响应 JSON 粘贴入库。',
        externalUrl: IM_EXTERNAL_URLS.telegramBotApi,
        externalLabel: 'Bot API · getUpdates',
      },
      {
        id: 'tg-3',
        n: 3,
        title: '把 Bot 拉进群或先私聊测试',
        body: '群聊需关闭隐私模式或 @ 机器人后才能收群消息（视 BotFather 设置而定）。',
        externalUrl: IM_EXTERNAL_URLS.telegramBotsIntro,
        externalLabel: 'Telegram Bots 简介',
      },
      {
        id: 'tg-4',
        n: 4,
        title: '粘贴 Token 保存，并「授权启用 IM」',
        body: 'Token 进本机钥匙串。未启用授权时不会入库。',
        tone: 'warn',
      },
      {
        id: 'tg-5',
        n: 5,
        title: '粘贴 getUpdates JSON 或转发文本入库',
        body: '下方「授权后入库」会写入当前 caseId 或新建救急事情。',
      },
    ],
  },
  slack: {
    id: 'slack',
    label: 'Slack',
    short: 'Socket Mode · 只读入库',
    credsTitle: 'Bot Token（及可选 App-Level Token）',
    ingestLabel: 'Events API 事件 JSON 入库（message / app_mention）',
    ingestPlaceholder:
      '{"type":"event_callback","event":{"type":"message","text":"…","channel":"C…","user":"U…"}}',
    steps: [
      {
        id: 'sl-1',
        n: 1,
        title: '在 Slack API 创建 App',
        body: '打开 api.slack.com/apps → Create New App → From scratch，选中目标 workspace。',
        externalUrl: IM_EXTERNAL_URLS.slackApps,
        externalLabel: '打开 Slack Apps',
      },
      {
        id: 'sl-2',
        n: 2,
        title: '开启 Socket Mode（推荐，免公网 URL）',
        body: 'Settings → Socket Mode → Enable，生成 App-Level Token（connections:write，前缀 xapp-）。纯出站，适合桌面本地。',
        externalUrl: IM_EXTERNAL_URLS.slackSocketMode,
        externalLabel: 'Socket Mode 文档',
      },
      {
        id: 'sl-3',
        n: 3,
        title: '配置 Bot Token Scopes（只读相关）',
        body: 'OAuth & Permissions → Bot Token Scopes：channels:history、groups:history、im:history、app_mentions:read 等按需勾选。本应用不向频道发消息，可不加 chat:write。',
        externalUrl: IM_EXTERNAL_URLS.slackBotScopes,
        externalLabel: 'Scopes 一览',
      },
      {
        id: 'sl-4',
        n: 4,
        title: '订阅消息事件',
        body: 'Event Subscriptions → Enable Events → Subscribe to bot events：message.channels、message.im、app_mention 等。',
        externalUrl: IM_EXTERNAL_URLS.slackEventsApi,
        externalLabel: 'Events API 说明',
      },
      {
        id: 'sl-5',
        n: 5,
        title: 'Install to Workspace 并复制 xoxb- Token',
        body: '安装到工作区后，复制 Bot User OAuth Token（xoxb-…）。可选同时保存 xapp- App Token。',
        externalUrl: IM_EXTERNAL_URLS.slackApps,
        externalLabel: '回 Apps 控制台',
      },
      {
        id: 'sl-6',
        n: 6,
        title: '把 bot 邀请进频道',
        body: '在目标频道 /invite @你的bot。私聊 bot 也可测 message.im。',
      },
      {
        id: 'sl-7',
        n: 7,
        title: '下方保存凭证 → 授权启用 IM → 探测或入库',
        body: '「探测连通」会调用 auth.test。也可粘贴 event_callback 事件 JSON 直接写入事情材料。',
        externalUrl: IM_EXTERNAL_URLS.slackAuthTest,
        externalLabel: 'auth.test 文档',
        tone: 'warn',
      },
    ],
  },
  forward: {
    id: 'forward',
    label: '转发文本',
    short: '任意 IM 复制粘贴',
    credsTitle: '无需平台凭证',
    ingestLabel: '粘贴聊天记录入库',
    ingestPlaceholder: '从飞书/微信/Slack 等复制一段聊天，粘贴到这里…',
    steps: [
      {
        id: 'fw-1',
        n: 1,
        title: '在任意 IM 里复制聊天片段',
        body: '飞书、微信、Slack、邮件均可。适合零配置、先用起来。',
      },
      {
        id: 'fw-2',
        n: 2,
        title: '「授权启用 IM」后粘贴并入库',
        body: '即使只转发文本，也需显式授权，避免静默写入。可填 caseId 挂到已有事情，否则新建救急。',
        tone: 'warn',
      },
      {
        id: 'fw-3',
        n: 3,
        title: '或在事情工作台直接粘贴/拖放材料',
        body: '工作台侧栏「材料」、全局大段粘贴同样可进 Case，不必经过本页。',
      },
    ],
  },
};

export function guideForAdapter(id: string | undefined | null): ImAdapterGuide {
  if (id === 'telegram') return IM_ADAPTER_GUIDES.telegram;
  if (id === 'slack') return IM_ADAPTER_GUIDES.slack;
  if (id === 'forward') return IM_ADAPTER_GUIDES.forward;
  return IM_ADAPTER_GUIDES.feishu;
}

/** Slack 引导是否覆盖关键点 */
export function slackGuideCoversRequiredTopics(): boolean {
  const g = IM_ADAPTER_GUIDES.slack;
  const blob = g.steps.map((s) => s.title + s.body).join('\n');
  return (
    blob.includes('Socket Mode') &&
    blob.includes('xoxb') &&
    g.steps.some((s) => s.externalUrl?.includes('slack.com') || s.externalUrl?.includes('slack.dev'))
  );
}

/** 步骤是否包含可点击外链（单测用） */
export function adapterHasExternalLinks(id: ImAdapterId): boolean {
  return IM_ADAPTER_GUIDES[id].steps.some((s) => !!s.externalUrl?.startsWith('https://'));
}

/** 飞书引导是否覆盖关键点 */
export function feishuGuideCoversRequiredTopics(): boolean {
  const g = IM_ADAPTER_GUIDES.feishu;
  const blob = g.steps.map((s) => s.title + s.body).join('\n');
  return (
    blob.includes('im.message.receive_v1') &&
    blob.includes('企业') &&
    blob.includes('长连接') &&
    g.steps.some((s) => s.tone === 'danger' && s.body.includes('自定义机器人')) &&
    g.steps.some((s) => s.externalUrl?.includes('open.feishu.cn'))
  );
}

export type ImStatusLike = {
  enabled?: boolean;
  hasToken?: boolean;
  has_token?: boolean;
  hasFeishuCreds?: boolean;
  has_feishu_creds?: boolean;
  hasSlackCreds?: boolean;
  has_slack_creds?: boolean;
  adapter?: string;
};

/** 状态徽章文案：未启用 / 已启用无凭证 / 已启用有凭证 */
export function imStatusBadge(im: ImStatusLike | null | undefined, adapter: ImAdapterId): string {
  if (!im?.enabled) return '未启用 · 默认关闭';
  const hasFs = !!(im.hasFeishuCreds || im.has_feishu_creds);
  const hasTok = !!(im.hasToken || im.has_token);
  const hasSl = !!(im.hasSlackCreds || (im as { has_slack_creds?: boolean }).has_slack_creds);
  if (adapter === 'feishu') {
    return hasFs ? '已启用 · 飞书凭证已存' : '已启用 · 尚未保存 App ID/Secret';
  }
  if (adapter === 'telegram') {
    return hasTok ? '已启用 · Token 已存' : '已启用 · 尚未保存 Token';
  }
  if (adapter === 'slack') {
    return hasSl || hasTok ? '已启用 · Slack Token 已存' : '已启用 · 尚未保存 Bot Token';
  }
  return '已启用 · 转发模式（无需平台凭证）';
}
