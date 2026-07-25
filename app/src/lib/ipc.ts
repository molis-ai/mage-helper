import { Channel, invoke } from '@tauri-apps/api/core';
import type {
  CalendarEvent,
  CalendarEventInput,
  CalendarSourceStatus,
  Case,
  CaseGroups,
  Fact,
  Idea,
  Material,
  Person,
  PersonCandidate,
  PersonDetail,
  PersonRelation,
  PersonRelationView,
  Project,
  ProjectDetail,
  ProviderInfo,
  ResolveAnswers,
  ShareSnapshot,
  TodayDashboard,
  WorldProfile,
  EntityEnrichment,
  EgressAuditEntry,
} from './types';

export type {
  CalendarEvent,
  CalendarEventInput,
  CalendarSourceStatus,
  ProviderInfo,
  Case,
  WorldProfile,
  Person,
  PersonDetail,
  PersonRelation,
  PersonRelationView,
  Project,
  ProjectDetail,
  Idea,
  ShareSnapshot,
  CaseGroups,
  TodayDashboard,
  Fact,
  EntityEnrichment,
  EgressAuditEntry,
};

export const getUpcomingEvents = (minutes: number) =>
  invoke<CalendarEvent[]>('get_upcoming_events', { minutes });

export const calendarListRange = (
  start: string,
  end: string,
  sourceId?: string | null,
) =>
  invoke<CalendarEvent[]>('calendar_list_range', {
    start,
    end,
    sourceId: sourceId ?? null,
  });

export const calendarSourceStatus = () =>
  invoke<CalendarSourceStatus[]>('calendar_source_status');

export const calendarCreateEvent = (sourceId: string, event: CalendarEventInput) =>
  invoke<CalendarEvent>('calendar_create_event', {
    sourceId,
    event: {
      title: event.title,
      start: event.start,
      end: event.end,
      location: event.location ?? null,
      meetingUrl: event.meetingUrl ?? null,
      attendees: event.attendees ?? [],
      description: event.description ?? null,
      allDay: event.allDay ?? false,
    },
  });

export const calendarUpdateEvent = (
  eventId: string,
  event: CalendarEventInput,
  sourceId?: string | null,
) =>
  invoke<CalendarEvent>('calendar_update_event', {
    eventId,
    sourceId: sourceId ?? null,
    event: {
      title: event.title,
      start: event.start,
      end: event.end,
      location: event.location ?? null,
      meetingUrl: event.meetingUrl ?? null,
      attendees: event.attendees ?? [],
      description: event.description ?? null,
      allDay: event.allDay ?? false,
    },
  });

export const calendarDeleteEvent = (eventId: string, sourceId?: string | null) =>
  invoke<void>('calendar_delete_event', {
    eventId,
    sourceId: sourceId ?? null,
  });

export const calendarSaveToken = (
  sourceId: string,
  token: string,
  extra?: string | null,
) =>
  invoke<void>('calendar_save_token', {
    sourceId,
    token,
    extra: extra ?? null,
  });

export const calendarClearToken = (sourceId: string) =>
  invoke<void>('calendar_clear_token', { sourceId });

export const calendarProbeSource = (sourceId: string) =>
  invoke<string>('calendar_probe_source', { sourceId });

export type CalendarConnectGuide = {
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
};

export const calendarConnectGuide = (sourceId: string) =>
  invoke<CalendarConnectGuide>('calendar_connect_guide', { sourceId });

export const calendarConnectGuides = () =>
  invoke<CalendarConnectGuide[]>('calendar_connect_guides');

export const saveApiKey = (provider: string, key: string) =>
  invoke<void>('save_api_key', { provider, key });

export const deleteApiKey = (provider: string) =>
  invoke<void>('delete_api_key', { provider });

export const listProviders = () => invoke<ProviderInfo[]>('list_providers');

export const testApiKey = (provider: string) => invoke<boolean>('test_api_key', { provider });

export const getWorld = () => invoke<WorldProfile>('get_world');

export const saveWorld = (world: WorldProfile) =>
  invoke<WorldProfile>('save_world', { world });

export const listCases = () => invoke<Case[]>('list_cases');

export const getCase = (id: string) => invoke<Case>('get_case', { id });

export const getTodayDashboard = () => invoke<TodayDashboard>('get_today_dashboard');

export const listCaseGroups = () => invoke<CaseGroups>('list_case_groups');

/** 同时传 camelCase / snake_case，兼容不同 Tauri 2 参数转换配置 */
export const deleteCase = (caseId: string) =>
  invoke<void>('delete_case', { caseId, case_id: caseId });

export const abandonCase = (caseId: string) => invoke<Case>('abandon_case', { caseId });

export const setCaseGoal = (caseId: string, goal: string) =>
  invoke<Case>('set_case_goal', { caseId, goal });

export const editCaseSpeech = (caseId: string, speech: string) =>
  invoke<Case>('edit_case_speech', { caseId, speech });

export const restoreSpeech = (caseId: string, historyIndex: number) =>
  invoke<Case>('restore_speech', { caseId, historyIndex });

export const updateCaseFacts = (caseId: string, facts: Fact[]) =>
  invoke<Case>('update_case_facts', { caseId, facts });

export const addCaseMaterial = (caseId: string, material: Material) =>
  invoke<Case>('add_case_material', { caseId, material });

export const listEgressAudits = (limit?: number) =>
  invoke<EgressAuditEntry[]>('list_egress_audits', { limit: limit ?? 40 });

export const clearEgressAudits = () => invoke<void>('clear_egress_audits');

export const linkPersonToCase = (caseId: string, personId: string) =>
  invoke<Case>('link_person_to_case', { caseId, personId });

export const linkProjectToCase = (caseId: string, projectId: string) =>
  invoke<Case>('link_project_to_case', { caseId, projectId });

export const getPersonDetail = (id: string) => invoke<PersonDetail>('get_person_detail', { id });

export const upsertPerson = (person: Person) => invoke<Person>('upsert_person', { person });

export const getProjectDetail = (id: string) => invoke<ProjectDetail>('get_project_detail', { id });

export const ensureProjectForCase = (
  caseId: string,
  name: string,
  goal?: string | null,
) =>
  invoke<[Case, Project]>('ensure_project_for_case', {
    caseId,
    name,
    goal: goal ?? null,
  });

export const updateShareText = (
  shareId: string,
  sit?: string | null,
  think?: string | null,
  sol?: string | null,
) =>
  invoke<ShareSnapshot>('update_share_text', {
    shareId,
    sit: sit ?? null,
    think: think ?? null,
    sol: sol ?? null,
  });

export const exportShareH5Payload = (shareId: string) =>
  invoke<string>('export_share_h5_payload', { shareId });

export const buildShareH5Link = (shareId: string) =>
  invoke<string>('build_share_h5_link', { shareId });

export type ImDaemonStatus = {
  wanted: boolean;
  autoLoop?: boolean;
  auto_loop?: boolean;
  autoTickCount?: number;
  auto_tick_count?: number;
  runningNote?: string;
  running_note?: string;
  adapter: string;
  lastIngestNote?: string;
  last_ingest_note?: string;
};

export const imDaemonSet = (wanted: boolean) =>
  invoke<ImDaemonStatus>('im_daemon_set', { wanted });

export const imDaemonStatus = () => invoke<ImDaemonStatus>('im_daemon_status');

export const imDaemonTick = () =>
  invoke<{ processed: number; note: string }>('im_daemon_tick');

/** 工作台流式追问：token 经 Channel 累加；无 Key 时后端离线分块 */
export const caseFollowupStream = (
  caseId: string,
  question: string,
  provider: string | null | undefined,
  model: string | null | undefined,
  onToken: (chunk: string) => void,
) => {
  const channel = new Channel<{ content: string }>();
  channel.onmessage = (c) => {
    if (c?.content) onToken(c.content);
  };
  return invoke<void>('case_followup_stream', {
    caseId,
    question,
    provider: provider ?? null,
    model: model ?? null,
    onToken: channel,
  });
};

export const getIdea = (id: string) => invoke<Idea>('get_idea', { id });

export const setCaseIdeaRef = (caseId: string, ideaId?: string | null) =>
  invoke<Case>('set_case_idea_ref', { caseId, ideaId: ideaId ?? null });

export const createRescueCase = (
  input: string,
  materials: Material[],
  chip?: string | null,
  ideaId?: string | null,
) =>
  invoke<Case>('create_rescue_case', {
    input,
    materials,
    chip: chip ?? null,
    ideaId: ideaId ?? null,
  });

export const listIdeasFiltered = (opts?: {
  who?: string | null;
  what?: string | null;
  situation?: string | null;
  favoritesOnly?: boolean;
}) =>
  invoke<Idea[]>('list_ideas_filtered', {
    who: opts?.who ?? null,
    what: opts?.what ?? null,
    situation: opts?.situation ?? null,
    favoritesOnly: opts?.favoritesOnly ?? false,
  });

export const listFavoriteIdeaIds = () => invoke<string[]>('list_favorite_idea_ids');

export const toggleFavoriteIdea = (ideaId: string) =>
  invoke<string[]>('toggle_favorite_idea', { ideaId });

export const createManualCase = (
  title: string,
  goal: string,
  userNotes: string,
  input: string,
) => invoke<Case>('create_manual_case', { title, goal, userNotes, input });

export const setCaseUserNotes = (caseId: string, notes: string) =>
  invoke<Case>('set_case_user_notes', { caseId, notes });

export const createPersonManual = (
  name: string,
  roleHint: string,
  howToWork: string,
  caresAbout: string,
  notes: string,
) =>
  invoke<Person>('create_person_manual', {
    name,
    roleHint,
    howToWork,
    caresAbout,
    notes,
  });

export const createProjectManual = (
  name: string,
  goal: string,
  risks: string[],
  blockers: string[],
  decisions: string[],
) =>
  invoke<Project>('create_project_manual', {
    name,
    goal,
    risks,
    blockers,
    decisions,
  });

export const deletePerson = (personId: string) =>
  invoke<void>('delete_person', { personId, person_id: personId });

export const deleteProject = (projectId: string) =>
  invoke<void>('delete_project', { projectId, project_id: projectId });

export const unlinkPersonFromCase = (caseId: string, personId: string) =>
  invoke<Case>('unlink_person_from_case', { caseId, personId });

export const unlinkProjectFromCase = (caseId: string, projectId: string) =>
  invoke<Case>('unlink_project_from_case', { caseId, projectId });

export const suggestEntityEnrichment = (
  caseId: string,
  provider?: string | null,
  model?: string | null,
) =>
  invoke<EntityEnrichment>('suggest_entity_enrichment', {
    caseId,
    provider: provider ?? null,
    model: model ?? null,
  });

export const applyEntityEnrichment = (caseId: string, enrich: EntityEnrichment) =>
  invoke<[Case, EntityEnrichment]>('apply_entity_enrichment', { caseId, enrich });

export const analyzeCase = (caseId: string, provider?: string | null, model?: string | null) =>
  invoke<Case>('analyze_case', {
    caseId,
    provider: provider ?? null,
    model: model ?? null,
  });

export const generateAdvice = (
  caseId: string,
  goal?: string | null,
  provider?: string | null,
  model?: string | null,
) =>
  invoke<Case>('generate_advice', {
    caseId,
    goal: goal ?? null,
    provider: provider ?? null,
    model: model ?? null,
  });

export const rewriteSpeech = (
  caseId: string,
  style: string,
  provider?: string | null,
  model?: string | null,
) =>
  invoke<Case>('rewrite_speech', {
    caseId,
    style,
    provider: provider ?? null,
    model: model ?? null,
  });

export const markCaseSent = (caseId: string) =>
  invoke<Case>('mark_case_sent', { caseId });

export const reviseCaseWithReply = (
  caseId: string,
  reply: string,
  provider?: string | null,
  model?: string | null,
) =>
  invoke<Case>('revise_case_with_reply', {
    caseId,
    reply,
    provider: provider ?? null,
    model: model ?? null,
  });

export const resolveCase = (caseId: string, answers: ResolveAnswers) =>
  invoke<Case>('resolve_case', { caseId, answers });

export const listPersons = () => invoke<Person[]>('list_persons');

export const listPersonRelations = (personId?: string | null) =>
  invoke<import('./types').PersonRelationView[]>('list_person_relations', {
    personId: personId ?? null,
  });

export const upsertPersonRelation = (
  fromId: string,
  toId: string,
  kind: string,
  note?: string | null,
) =>
  invoke<import('./types').PersonRelationView>('upsert_person_relation', {
    fromId,
    toId,
    kind,
    note: note ?? null,
  });

export const deletePersonRelation = (relationId: string) =>
  invoke<void>('delete_person_relation', { relationId });

export const applyPersonCandidate = (caseId: string, candidate: PersonCandidate) =>
  invoke<Person>('apply_person_candidate', { caseId, candidate });

export const buildShareCard = (
  caseId: string,
  tier: string,
  provider?: string | null,
  model?: string | null,
) =>
  invoke<ShareSnapshot>('build_share_card', {
    caseId,
    tier,
    provider: provider ?? null,
    model: model ?? null,
  });

export const listProjects = () => invoke<Project[]>('list_projects');

export const upsertProject = (project: Project) =>
  invoke<Project>('upsert_project', { project });

export const listIdeas = () => invoke<Idea[]>('list_ideas');

export const attachMeetingCase = (
  provider: string,
  model: string | null,
  event: CalendarEvent,
) => invoke<Case>('attach_meeting_case', { provider, model, event });

export interface ImStatus {
  enabled: boolean;
  adapter: string;
  hasToken?: boolean;
  has_token?: boolean;
  hasFeishuCreds?: boolean;
  has_feishu_creds?: boolean;
  hasSlackCreds?: boolean;
  has_slack_creds?: boolean;
  lastUpdateId?: number;
  last_update_id?: number;
  lastIngestNote?: string;
  last_ingest_note?: string;
  authHint?: string;
  auth_hint?: string;
  feishuSetupHint?: string;
  feishu_setup_hint?: string;
  slackSetupHint?: string;
  slack_setup_hint?: string;
}

export interface ImSettings {
  enabled: boolean;
  adapter: string;
  lastUpdateId?: number;
  lastIngestNote?: string;
}

export const imStatus = () => invoke<ImStatus>('im_status');
export const imSetEnabled = (enabled: boolean) =>
  invoke<ImSettings>('im_set_enabled', { enabled });
export const imSaveToken = (adapter: string, token: string) =>
  invoke<void>('im_save_token', { adapter, token });
export const imClearToken = (adapter: string) =>
  invoke<void>('im_clear_token', { adapter });
export const imIngestForward = (text: string, caseId?: string | null) =>
  invoke<Case>('im_ingest_forward', { text, caseId: caseId ?? null });
export const imIngestTelegramJson = (updatesJson: string, caseId?: string | null) =>
  invoke<Case>('im_ingest_telegram_json', {
    updatesJson,
    caseId: caseId ?? null,
  });
export const imSetAdapter = (adapter: string) =>
  invoke<ImSettings>('im_set_adapter', { adapter });
export const imSaveFeishuCreds = (appId: string, appSecret: string) =>
  invoke<void>('im_save_feishu_creds', { appId, appSecret });
export const imIngestFeishuJson = (eventJson: string, caseId?: string | null) =>
  invoke<Case>('im_ingest_feishu_json', {
    eventJson,
    caseId: caseId ?? null,
  });
export const imProbeFeishu = () => invoke<string>('im_probe_feishu');
export const imSaveSlackCreds = (botToken: string, appToken?: string | null) =>
  invoke<void>('im_save_slack_creds', {
    botToken,
    appToken: appToken ?? null,
  });
export const imIngestSlackJson = (eventJson: string, caseId?: string | null) =>
  invoke<Case>('im_ingest_slack_json', {
    eventJson,
    caseId: caseId ?? null,
  });
export const imProbeSlack = () => invoke<string>('im_probe_slack');

export const ocrImageToCase = (
  caseId: string,
  imageBase64: string,
  source?: string | null,
  provider?: string | null,
  model?: string | null,
) =>
  invoke<Case>('ocr_image_to_case', {
    caseId,
    imageBase64,
    source: source ?? 'image',
    provider: provider ?? null,
    model: model ?? null,
  });

const ACTIVE_PROVIDER_KEY = 'mage-helper.active-provider';
const ACTIVE_MODEL_KEY = 'mage-helper.active-model';
/** 按 provider 记住用户手输的模型 id（JSON map） */
const MODEL_BY_PROVIDER_KEY = 'mage-helper.model-by-provider';

export function getStoredProvider(): string {
  return localStorage.getItem(ACTIVE_PROVIDER_KEY) || 'minimax-cn';
}

export function setStoredProvider(id: string) {
  localStorage.setItem(ACTIVE_PROVIDER_KEY, id);
}

function readModelMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(MODEL_BY_PROVIDER_KEY);
    if (!raw) return {};
    const v = JSON.parse(raw) as unknown;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const out: Record<string, string> = {};
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        if (typeof val === 'string' && val.trim()) out[k] = val.trim();
      }
      return out;
    }
  } catch {
    /* ignore */
  }
  return {};
}

function writeModelMap(map: Record<string, string>) {
  try {
    localStorage.setItem(MODEL_BY_PROVIDER_KEY, JSON.stringify(map));
  } catch {
    /* ignore */
  }
}

/** 当前激活的模型 id（全局指针，与 active provider 同步写入） */
export function getStoredModel(): string | null {
  return localStorage.getItem(ACTIVE_MODEL_KEY);
}

export function setStoredModel(model: string | null) {
  if (model && model.trim()) localStorage.setItem(ACTIVE_MODEL_KEY, model.trim());
  else localStorage.removeItem(ACTIVE_MODEL_KEY);
}

/**
 * 读某 provider 下用户手输/保存的模型；没有则 null（调用方可用厂商推荐 default_model 作占位）。
 */
export function getStoredModelForProvider(providerId: string): string | null {
  const map = readModelMap();
  const v = map[providerId]?.trim();
  if (v) return v;
  // 兼容旧版：仅有全局 active-model 且当前就是该 provider
  if (getStoredProvider() === providerId) {
    const g = getStoredModel();
    if (g?.trim()) return g.trim();
  }
  return null;
}

/** 写入用户手输模型，并同步为当前激活模型 */
export function setStoredModelForProvider(providerId: string, model: string | null) {
  const map = readModelMap();
  const t = model?.trim() || '';
  if (t) {
    map[providerId] = t;
    writeModelMap(map);
    setStoredModel(t);
  } else {
    delete map[providerId];
    writeModelMap(map);
    // 若全局指针还是该 provider 的旧值，清掉
    if (getStoredProvider() === providerId) setStoredModel(null);
  }
}

/**
 * 解析实际调用用的模型：用户手输 > 全局存档 > 厂商推荐 default。
 * `catalogDefault` 来自 list_providers 的 default_model，仅作兜底。
 */
export function resolveModelForProvider(
  providerId: string,
  catalogDefault?: string | null,
): string | null {
  const custom = getStoredModelForProvider(providerId);
  if (custom) return custom;
  const g = getStoredModel()?.trim();
  if (g) return g;
  const d = catalogDefault?.trim();
  return d || null;
}

/** 导出本地全库 JSON（不含钥匙串 Key） */
export const exportAppData = () => invoke<string>('export_app_data');

export type DesktopShellStatus = {
  trayShipped?: boolean;
  tray_shipped?: boolean;
  trayNote?: string;
  tray_note?: string;
  autostartSupported?: boolean;
  autostart_supported?: boolean;
  autostartEnabled?: boolean | null;
  autostart_enabled?: boolean | null;
  autostartNote?: string;
  autostart_note?: string;
};

export const desktopShellStatus = () => invoke<DesktopShellStatus>('desktop_shell_status');

export const desktopAutostartSet = (enabled: boolean) =>
  invoke<DesktopShellStatus>('desktop_autostart_set', { enabled });

/** 主窗缩成桌宠 */
export const desktopHideToPet = () => invoke<void>('desktop_hide_to_pet');
/** 从桌宠回到主窗 */
export const desktopShowMain = () => invoke<void>('desktop_show_main');
/** 仅显示桌宠 */
export const desktopShowPet = () => invoke<void>('desktop_show_pet');
/** 桌宠 compact | open（后端改窗口尺寸，可靠） */
export const desktopPetSetMode = (mode: 'compact' | 'open') =>
  invoke<void>('desktop_pet_set_mode', { mode });

