export type CaseStatus =
  | 'draft'
  | 'analyzing'
  | 'need_input'
  | 'need_intent'
  | 'need_action'
  | 'waiting'
  | 'resolved'
  | 'abandoned';

export interface Fact {
  status: string;
  text: string;
  /** 分析阶段给出的可选确认答案，旧数据缺失时为空。 */
  options?: string[];
}

export interface Advice {
  judge: string;
  speech: string;
  steps: string[];
  branches: string[];
  caution: string;
}

export interface Material {
  id: string;
  kind: string;
  raw: string;
  parsed?: string | null;
  localOnly?: boolean;
}

/** 出域审计：某次发给 LLM 的最小摘要 */
export interface EgressAuditEntry {
  id: string;
  at: string;
  purpose: string;
  caseId?: string | null;
  provider: string;
  model: string;
  summary: string;
  charCount: number;
}

export interface PersonCandidate {
  name: string;
  roleHint: string;
  note: string;
}

export interface ResolveAnswers {
  used: string;
  counterpart: string;
  outcome: string;
}

export interface Case {
  id: string;
  title: string;
  status: CaseStatus;
  goal: string;
  goalKey: string;
  input: string;
  materials: Material[];
  facts: Fact[];
  intentOptions: string[];
  needsIntent: boolean;
  advice: Advice;
  speechHistory: { version: number; speech: string; at: string }[];
  version: number;
  personIds: string[];
  projectIds: string[];
  personCandidates: PersonCandidate[];
  resolveAnswers?: ResolveAnswers | null;
  createdAt: string;
  updatedAt: string;
  calendarEventId?: string | null;
  /** LLM / offline pipeline feedback for UI banners */
  pipelineNote?: string;
  /** 用户对手头这件事的主观判断/需求 */
  userNotes?: string;
  /** 主意库方法参考 id */
  ideaId?: string | null;
}

export interface PersonEnrichItem {
  name: string;
  roleHint?: string;
  howToWork?: string;
  caresAbout?: string;
  notes?: string;
  link?: boolean;
}

export interface ProjectEnrichItem {
  name: string;
  goalOneLiner?: string;
  risks?: string[];
  blockers?: string[];
  link?: boolean;
}

export interface EntityEnrichment {
  persons: PersonEnrichItem[];
  projects: ProjectEnrichItem[];
  caseUserNotes?: string;
  summary?: string;
}

export interface WorldProfile {
  who: string;
  where: string;
  with: string[];
  skipped: boolean;
  completed: boolean;
  updatedAt: string;
  tone?: string;
}

export interface Person {
  id: string;
  name: string;
  roleHint: string;
  howToWork?: string;
  caresAbout?: string;
  notes: string;
  candidateUpdates: string[];
  caseIds?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CaseSummary {
  id: string;
  title: string;
  status: CaseStatus;
  goal: string;
  updatedAt: string;
}

export interface PersonRelation {
  id: string;
  fromId: string;
  toId: string;
  kind: string;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface PersonRelationView {
  relation: PersonRelation;
  fromName: string;
  toName: string;
}

export interface PersonDetail {
  person: Person;
  relatedCases: CaseSummary[];
  relations?: PersonRelationView[];
}

export interface Project {
  id: string;
  name: string;
  goalOneLiner: string;
  risks: string[];
  blockers?: string[];
  decisions?: string[];
  caseIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ProjectDetail {
  project: Project;
  relatedCases: CaseSummary[];
  openCount: number;
  resolvedCount: number;
}

export interface Idea {
  id: string;
  title: string;
  body: string;
  rescuePrefill: string;
  scene?: string;
  signal?: string;
  doSteps?: string[];
  caution?: string;
  whoTags?: string[];
  whatTags?: string[];
  situationTags?: string[];
}

export interface ShareSnapshot {
  id: string;
  caseId: string;
  tier: 'pub' | 'friends';
  sit: string;
  think: string;
  sol: string;
  createdAt: string;
}

export interface CaseGroups {
  needAction: Case[];
  waiting: Case[];
  needInput: Case[];
  recentlyResolved: Case[];
  other: Case[];
}

/** 今天主清单条目（后端 build_today_priority_actions） */
export interface TodayPriorityAction {
  caseId: string;
  title: string;
  status: string;
  goal?: string;
  actionLabel: string;
  actionKind: string;
  source?: string;
  hint?: string;
}

export interface TodayDashboard {
  actionQueue: Case[];
  waiting: Case[];
  pendingPersonCases: Case[];
  ideaOfDay: Idea | null;
  meetingCases?: Case[];
  projectRiskHints?: string[];
  /** 待确认人物角标数 */
  pendingPersonCount?: number;
  /** 等待过久的 case id */
  waitingStaleIds?: string[];
  /** 空主队列文案 */
  emptyActionCopy?: string;
  /** 主区「今天该你动」≤3，带状态主动作 */
  priorityActions?: TodayPriorityAction[];
}

export interface CalendarEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  meeting_url?: string | null;
  meetingUrl?: string | null;
  attendees: string[];
  location: string | null;
  sourceId?: string;
  source_id?: string;
  sourceLabel?: string;
  source_label?: string;
  description?: string | null;
  allDay?: boolean;
}

export interface CalendarEventInput {
  title: string;
  start: string;
  end: string;
  location?: string | null;
  meetingUrl?: string | null;
  attendees?: string[];
  description?: string | null;
  allDay?: boolean;
}

export interface CalendarSourceStatus {
  id: string;
  label: string;
  enabled: boolean;
  hasCredentials?: boolean;
  has_credentials?: boolean;
  connected: boolean;
  capabilities: {
    canList?: boolean;
    can_list?: boolean;
    canCreate?: boolean;
    can_create?: boolean;
    canUpdate?: boolean;
    can_update?: boolean;
    canDelete?: boolean;
    can_delete?: boolean;
  };
  lastError?: string;
  last_error?: string;
  note: string;
}

export interface ProviderInfo {
  id: string;
  name: string;
  base_url: string;
  default_model: string;
  /** 设置页模型说明（后端 provider_model_hint） */
  model_hint?: string;
  has_key: boolean;
}

export type Route =
  | { name: 'onboarding' }
  | { name: 'today' }
  /** @deprecated 请用 cases + tab=calendar；App 仍兼容 */
  | { name: 'calendar' }
  | { name: 'rescue'; prefill?: string; ideaId?: string }
  /** 事情 = 列表 + 日历 */
  | { name: 'cases'; tab?: 'list' | 'calendar' }
  | { name: 'case'; id: string; from?: string }
  | { name: 'people' }
  | { name: 'peopleDetail'; id: string; fromCaseId?: string; fromTitle?: string }
  | { name: 'projects' }
  | { name: 'projectsDetail'; id: string; fromCaseId?: string; fromTitle?: string }
  | { name: 'ideas' }
  | { name: 'ideasDetail'; id: string }
  | { name: 'idealMage' }
  /** 战场：生存环境三问 */
  | { name: 'battlefield' }
  /** @deprecated 使用 settingsModels；兼容旧跳转 */
  | { name: 'settings' }
  | { name: 'settingsModels' }
  | { name: 'settingsIm' }
  | { name: 'settingsCalendar' }
  | { name: 'settingsPrivacy' }
  | { name: 'settingsBackup' }
  | { name: 'settingsDesktop' }
  | { name: 'settingsEgress' }
  /** @deprecated 落到 settingsCalendar */
  | { name: 'settingsMore' };
