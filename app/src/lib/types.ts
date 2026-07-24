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

export interface PersonDetail {
  person: Person;
  relatedCases: CaseSummary[];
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

export interface TodayDashboard {
  actionQueue: Case[];
  waiting: Case[];
  pendingPersonCases: Case[];
  ideaOfDay: Idea | null;
  meetingCases?: Case[];
  projectRiskHints?: string[];
}

export interface CalendarEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  meeting_url: string | null;
  attendees: string[];
  location: string | null;
}

export interface ProviderInfo {
  id: string;
  name: string;
  base_url: string;
  default_model: string;
  has_key: boolean;
}

export type Route =
  | { name: 'onboarding' }
  | { name: 'today' }
  | { name: 'rescue'; prefill?: string }
  | { name: 'cases' }
  | { name: 'case'; id: string; from?: string }
  | { name: 'people' }
  | { name: 'peopleDetail'; id: string; fromCaseId?: string; fromTitle?: string }
  | { name: 'projects' }
  | { name: 'projectsDetail'; id: string; fromCaseId?: string; fromTitle?: string }
  | { name: 'ideas' }
  | { name: 'ideasDetail'; id: string }
  | { name: 'idealMage' }
  | { name: 'settings' };
