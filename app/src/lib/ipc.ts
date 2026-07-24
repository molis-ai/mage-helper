import { Channel, invoke } from '@tauri-apps/api/core';
import type {
  CalendarEvent,
  Case,
  CaseGroups,
  Fact,
  Idea,
  Material,
  Person,
  PersonCandidate,
  PersonDetail,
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
  ProviderInfo,
  Case,
  WorldProfile,
  Person,
  PersonDetail,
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

export interface ChatMessage {
  role: string;
  content: string;
}

export interface TokenChunk {
  content: string;
}

export const getUpcomingEvents = (minutes: number) =>
  invoke<CalendarEvent[]>('get_upcoming_events', { minutes });

export const prepareMeeting = (
  provider: string,
  model: string | null,
  event: CalendarEvent,
) => invoke<string>('prepare_meeting', { provider, model, event });

export const chatStream = (
  provider: string,
  model: string | null,
  message: string,
  history: ChatMessage[],
  onToken: (c: TokenChunk) => void,
) => {
  const channel = new Channel<TokenChunk>();
  channel.onmessage = onToken;
  return invoke<void>('chat_stream', { provider, model, message, history, onToken: channel });
};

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

export const upsertCase = (caseObj: Case) => invoke<Case>('upsert_case', { case: caseObj });

export const listTodayCases = () => invoke<Case[]>('list_today_cases');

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

export const getPerson = (id: string) => invoke<Person>('get_person', { id });

export const getPersonDetail = (id: string) => invoke<PersonDetail>('get_person_detail', { id });

export const upsertPerson = (person: Person) => invoke<Person>('upsert_person', { person });

export const getProject = (id: string) => invoke<Project>('get_project', { id });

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

export const listShares = () => invoke<ShareSnapshot[]>('list_shares');

export const getShare = (id: string) => invoke<ShareSnapshot>('get_share', { id });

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

export const caseFollowup = (
  caseId: string,
  question: string,
  provider?: string | null,
  model?: string | null,
) =>
  invoke<string>('case_followup', {
    caseId,
    question,
    provider: provider ?? null,
    model: model ?? null,
  });

export const casesForPerson = (personId: string) =>
  invoke<Case[]>('cases_for_person', { personId });

export const casesForProject = (projectId: string) =>
  invoke<Case[]>('cases_for_project', { projectId });

export const getIdea = (id: string) => invoke<Idea>('get_idea', { id });

export const createRescueCase = (
  input: string,
  materials: Material[],
  chip?: string | null,
) => invoke<Case>('create_rescue_case', { input, materials, chip: chip ?? null });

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
  lastUpdateId?: number;
  last_update_id?: number;
  lastIngestNote?: string;
  last_ingest_note?: string;
  authHint?: string;
  auth_hint?: string;
  feishuSetupHint?: string;
  feishu_setup_hint?: string;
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
export const imFeishuSetupHint = () => invoke<string>('im_feishu_setup_hint');

export const ocrImageToCase = (
  caseId: string,
  imageBase64: string,
  source?: string | null,
) =>
  invoke<Case>('ocr_image_to_case', {
    caseId,
    imageBase64,
    source: source ?? 'image',
  });

export const ocrImagePreview = (imageBase64: string) =>
  invoke<string>('ocr_image_preview', { imageBase64 });

const ACTIVE_PROVIDER_KEY = 'mage-helper.active-provider';
const ACTIVE_MODEL_KEY = 'mage-helper.active-model';

export function getStoredProvider(): string {
  return localStorage.getItem(ACTIVE_PROVIDER_KEY) || 'minimax-cn';
}

export function setStoredProvider(id: string) {
  localStorage.setItem(ACTIVE_PROVIDER_KEY, id);
}

export function getStoredModel(): string | null {
  return localStorage.getItem(ACTIVE_MODEL_KEY);
}

export function setStoredModel(model: string | null) {
  if (model) localStorage.setItem(ACTIVE_MODEL_KEY, model);
  else localStorage.removeItem(ACTIVE_MODEL_KEY);
}
