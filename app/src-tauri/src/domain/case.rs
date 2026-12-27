use serde::{Deserialize, Serialize};

/// Case lifecycle (aligned with PRODUCT_UX / IMPLEMENTATION_PLAN).
///
/// `draft → analyzing → need_input ⇄ analyzing → need_action → waiting ⇄ need_action → resolved | abandoned`
/// `need_intent` is a UX sub-state of need_input (user must pick a goal).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CaseStatus {
    Draft,
    Analyzing,
    NeedInput,
    NeedIntent,
    NeedAction,
    Waiting,
    Resolved,
    Abandoned,
}

impl CaseStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Draft => "draft",
            Self::Analyzing => "analyzing",
            Self::NeedInput => "need_input",
            Self::NeedIntent => "need_intent",
            Self::NeedAction => "need_action",
            Self::Waiting => "waiting",
            Self::Resolved => "resolved",
            Self::Abandoned => "abandoned",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Fact {
    /// confirmed | guessed | missing
    pub status: String,
    pub text: String,
    /// 分析阶段生成的候选确认答案；旧数据没有该字段时按空数组处理。
    #[serde(default)]
    pub options: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Advice {
    /// 写给用户看的局势判断（不是发给对方的话）
    pub judge: String,
    /// 用户可直接复制、发给职场对方的话术
    pub speech: String,
    pub steps: Vec<String>,
    pub branches: Vec<String>,
    pub caution: String,
}

fn similar_blob(a: &str, b: &str) -> bool {
    let a = a.trim();
    let b = b.trim();
    if a.is_empty() || b.is_empty() {
        return false;
    }
    if a == b {
        return true;
    }
    let head: String = a.chars().take(36).collect();
    !head.is_empty() && (b.starts_with(&head) || a.starts_with(&b.chars().take(36).collect::<String>()))
}

/// 清洗方案字段：speech=可发给对方；judge/steps=给用户；禁止三字段同文复读。
pub fn sanitize_advice(mut a: Advice) -> Advice {
    a.speech = a.speech.trim().to_string();
    a.judge = a.judge.trim().to_string();
    a.caution = a.caution.trim().to_string();
    a.steps = a
        .steps
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    a.branches = a
        .branches
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();

    // judge 整段等于/包含 speech → 改成给用户看的短判断
    if similar_blob(&a.judge, &a.speech) {
        a.judge = "先对齐事实再开口；下面「可抄话」是发给对方的，步骤是你自己的动作。".into();
    }

    // steps 里整段复读 speech → 丢掉
    a.steps
        .retain(|s| !similar_blob(s, &a.speech) && s.chars().count() < a.speech.chars().count().saturating_mul(9) / 10 + 20);

    if a.steps.is_empty() {
        a.steps = vec![
            "确认对方真实诉求（一句话）".into(),
            "发出可抄话，或约短会对齐".into(),
            "约定下一次同步点".into(),
        ];
    }

    // speech 像「对自己/系统说」的元旁白：压成可发给对方的澄清话
    let meta = a.speech.contains("我现在带着气")
        || a.speech.contains("带着气")
        || a.speech.contains("拆开看清楚")
        || a.speech.contains("用证据说话")
        || a.speech.contains("这之前我不会回他")
        || (a.speech.contains("我自己先") && a.speech.contains("小时"));
    if meta {
        if a.caution.is_empty() {
            a.caution = "信息未齐前先稳住节奏，别带着气硬回。".into();
        }
        a.speech =
            "想先跟你对齐一下：目前卡点是什么、期望我这边怎么配合？我整理清楚后再约你一次说透。"
                .into();
        if a.judge.contains("可抄话是发给对方") || a.judge.starts_with("先对齐") {
            a.judge = "材料还不全。可抄话是向对方要对齐，不是自言自语；补信息后再改硬话。".into();
        }
    }

    a
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Material {
    pub id: String,
    /// chat | text | image | other
    pub kind: String,
    pub raw: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parsed: Option<String>,
    #[serde(default = "default_true")]
    pub local_only: bool,
}

fn default_true() -> bool {
    true
}

/// 拖放/粘贴捕获阈值：多行≥12 字，单行≥48 字（与前端 captureMaterial 对齐）
#[allow(dead_code)]
pub fn should_capture_text(text: &str) -> bool {
    let t = text.replace("\r\n", "\n").trim().to_string();
    if t.is_empty() {
        return false;
    }
    if t.contains('\n') {
        return t.chars().count() >= 12;
    }
    t.chars().count() >= 48
}

/// 构造可写入 Case.materials 的捕获材料（shipped helper，供 FE 同源语义 + 测试）
#[allow(dead_code)]
pub fn material_from_capture(raw: &str, source: &str, id: &str) -> Material {
    let kind = match source {
        "file" => "file",
        "drop" => "drop",
        "paste" => "paste",
        _ => "text",
    };
    Material {
        id: id.to_string(),
        kind: kind.into(),
        raw: raw.replace("\r\n", "\n").trim().to_string(),
        parsed: Some(format!("capture:{source}")),
        local_only: true,
    }
}

/// 等待回应超过该小时数视为「过久」，今日台提示轻跟进
pub const WAITING_STALE_HOURS: i64 = 24;

/// 空主队列固定文案（与 FE 对齐，单测可断言）
pub const TODAY_EMPTY_ACTION_COPY: &str = "今天没有要你立刻动的事";

/// 解析 Case 时间戳（ISO / 宽松 RFC3339）；失败返回 None
pub fn parse_case_time(iso: &str) -> Option<chrono::DateTime<chrono::Utc>> {
    let t = iso.trim();
    if t.is_empty() {
        return None;
    }
    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(t) {
        return Some(dt.with_timezone(&chrono::Utc));
    }
    // 无时区：按 UTC 试
    if let Ok(naive) = chrono::NaiveDateTime::parse_from_str(t, "%Y-%m-%dT%H:%M:%S%.f") {
        return Some(naive.and_utc());
    }
    if let Ok(naive) = chrono::NaiveDateTime::parse_from_str(t, "%Y-%m-%dT%H:%M:%S") {
        return Some(naive.and_utc());
    }
    if let Ok(naive) = chrono::NaiveDateTime::parse_from_str(t, "%Y-%m-%d %H:%M:%S") {
        return Some(naive.and_utc());
    }
    None
}

/// 自 updated_at 起已等待的整小时数（下限 0）
pub fn waiting_age_hours(updated_at: &str, now: chrono::DateTime<chrono::Utc>) -> Option<i64> {
    let t = parse_case_time(updated_at)?;
    Some(now.signed_duration_since(t).num_hours().max(0))
}

pub fn is_waiting_stale(hours: Option<i64>) -> bool {
    hours.map(|h| h >= WAITING_STALE_HOURS).unwrap_or(false)
}

/// 今日「等回应」行标签
pub fn format_waiting_age_label(hours: Option<i64>) -> String {
    match hours {
        None => "等待中".into(),
        Some(h) if h < 1 => "刚发出".into(),
        Some(h) if h < WAITING_STALE_HOURS => format!("已等 {h} 小时"),
        Some(h) if h < 48 => "等了较久 · 可跟进".into(),
        Some(h) => format!("已等约 {} 天 · 建议贴回复", (h / 24).max(2)),
    }
}

/// 聊天材料说话人标签：写入 material.parsed（FE 同源约定；单测 + 服务层入库）
pub fn speaker_parsed_tag(role: &str) -> String {
    match role.trim() {
        "me" | "我" | "主要是我" => "speaker:me".into(),
        "other" | "对方" | "主要是对方" => "speaker:other".into(),
        "unlabeled" | "" => "speaker:unlabeled".into(),
        s if s.starts_with("speaker:") => s.to_string(),
        s => format!("speaker:{s}"),
    }
}

pub fn speaker_label_zh(parsed: Option<&str>) -> &'static str {
    match parsed.unwrap_or("") {
        "speaker:me" | "me" => "主要是我",
        "speaker:other" | "other" => "主要是对方",
        "speaker:unlabeled" | "unlabeled" | "" => "未标注说话人",
        _ => "材料",
    }
}

/// 构造带说话人标注的聊天材料（救急/工作台/单测共用）
pub fn material_from_chat_with_speaker(raw: &str, role: &str, id: &str) -> Material {
    let mut m = Material {
        id: id.to_string(),
        kind: "chat".into(),
        raw: raw.replace("\r\n", "\n").trim().to_string(),
        parsed: Some(speaker_parsed_tag(role)),
        local_only: true,
    };
    normalize_material_speaker(&mut m);
    m
}

/// 规范化材料上的说话人标签（空/旧值 → speaker:*）
pub fn normalize_material_speaker(mat: &mut Material) {
    let tag = speaker_parsed_tag(mat.parsed.as_deref().unwrap_or("unlabeled"));
    let _label = speaker_label_zh(Some(tag.as_str()));
    debug_assert!(!_label.is_empty());
    mat.parsed = Some(tag);
}

/// 服务/单测别名（与 material_from_chat_with_speaker 同源）
#[allow(dead_code)]
pub fn chat_material(raw: &str, role: &str, id: &str) -> Material {
    material_from_chat_with_speaker(raw, role, id)
}

/// 工作台忙碌阶段文案（与前端 busyStage 对齐）
#[allow(dead_code)]
pub fn busy_stage_label(stage: &str) -> &'static str {
    match stage {
        "idle" | "" => "",
        "loading" => "加载事情…",
        "analyze" => "拆局中：穿透表面、对齐事实…",
        "advice" => "给方案中：组织判断与可抄话术…",
        "confirm" => "记录确认：同步事实与目标…",
        "revise" => "根据对方回复重算方案…",
        "rewrite" => "改写话术中…",
        "enrich" => "从材料提炼人物/项目…",
        "material" => "写入材料…",
        "asset" => "更新人物/项目挂接…",
        "delete" => "删除中…",
        _ => "马哥处理中…",
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SpeechHistoryItem {
    pub version: u32,
    pub speech: String,
    pub at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ResolveAnswers {
    /// 用了吗
    pub used: String,
    /// 对方怎样
    pub counterpart: String,
    /// 管用·一般·翻车·没敢用
    pub outcome: String,
}

/// Lightweight case row for person/project side panels.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CaseSummary {
    pub id: String,
    pub title: String,
    pub status: CaseStatus,
    pub goal: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Case {
    pub id: String,
    pub title: String,
    pub status: CaseStatus,
    #[serde(default)]
    pub goal: String,
    #[serde(default)]
    pub goal_key: String,
    #[serde(default)]
    pub input: String,
    #[serde(default)]
    pub materials: Vec<Material>,
    #[serde(default)]
    pub facts: Vec<Fact>,
    #[serde(default)]
    pub intent_options: Vec<String>,
    #[serde(default)]
    pub needs_intent: bool,
    #[serde(default)]
    pub advice: Advice,
    #[serde(default)]
    pub speech_history: Vec<SpeechHistoryItem>,
    #[serde(default)]
    pub version: u32,
    #[serde(default)]
    pub person_ids: Vec<String>,
    #[serde(default)]
    pub project_ids: Vec<String>,
    /// Candidate person names extracted at resolve; not written until user confirms.
    #[serde(default)]
    pub person_candidates: Vec<PersonCandidate>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resolve_answers: Option<ResolveAnswers>,
    pub created_at: String,
    pub updated_at: String,
    /// Optional link to calendar event id
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub calendar_event_id: Option<String>,
    /// Pipeline feedback for UI: used LLM / offline fallback / error hint
    #[serde(default)]
    pub pipeline_note: String,
    /// 用户对手头这件事的主观判断/需求（可手写，可被 LLM 建议后采纳）
    #[serde(default)]
    pub user_notes: String,
    /// 主意库方法参考（从「按我的情况改」挂上）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub idea_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PersonCandidate {
    pub name: String,
    #[serde(default)]
    pub role_hint: String,
    #[serde(default)]
    pub note: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TransitionError {
    Invalid { from: CaseStatus, to: CaseStatus, reason: &'static str },
}

impl std::fmt::Display for TransitionError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Invalid { from, to, reason } => {
                write!(f, "invalid transition {} → {}: {}", from.as_str(), to.as_str(), reason)
            }
        }
    }
}

/// Allowed direct transitions. Higher-level ops call these.
pub fn can_transition(from: CaseStatus, to: CaseStatus) -> bool {
    use CaseStatus::*;
    matches!(
        (from, to),
        (Draft, Analyzing)
            | (Analyzing, NeedInput)
            | (Analyzing, NeedIntent)
            | (Analyzing, NeedAction)
            | (NeedInput, Analyzing)
            | (NeedIntent, Analyzing)
            | (NeedIntent, NeedAction)
            | (NeedInput, NeedAction)
            | (NeedInput, NeedIntent)
            | (NeedAction, Waiting)
            | (Waiting, NeedAction)
            | (NeedAction, Resolved)
            | (Waiting, Resolved)
            | (Draft, Abandoned)
            | (NeedInput, Abandoned)
            | (NeedIntent, Abandoned)
            | (NeedAction, Abandoned)
            | (Waiting, Abandoned)
            // allow re-analyze from need_action
            | (NeedAction, Analyzing)
            | (Waiting, Analyzing)
    )
}

pub fn transition(case: &mut Case, to: CaseStatus, now: &str) -> Result<(), TransitionError> {
    if !can_transition(case.status, to) {
        return Err(TransitionError::Invalid {
            from: case.status,
            to,
            reason: "not in allowed graph",
        });
    }
    case.status = to;
    case.updated_at = now.to_string();
    Ok(())
}

/// mark_sent: need_action → waiting
pub fn mark_sent(case: &mut Case, now: &str) -> Result<(), TransitionError> {
    if case.status != CaseStatus::NeedAction {
        return Err(TransitionError::Invalid {
            from: case.status,
            to: CaseStatus::Waiting,
            reason: "mark_sent requires need_action",
        });
    }
    if case.advice.speech.trim().is_empty() {
        return Err(TransitionError::Invalid {
            from: case.status,
            to: CaseStatus::Waiting,
            reason: "mark_sent requires speech",
        });
    }
    transition(case, CaseStatus::Waiting, now)
}

/// After paste reply: waiting → need_action, version++
pub fn apply_reply_revision(
    case: &mut Case,
    new_advice: Advice,
    now: &str,
) -> Result<(), TransitionError> {
    if case.status != CaseStatus::Waiting && case.status != CaseStatus::NeedAction {
        return Err(TransitionError::Invalid {
            from: case.status,
            to: CaseStatus::NeedAction,
            reason: "revise requires waiting or need_action",
        });
    }
    if !case.advice.speech.is_empty() {
        case.speech_history.push(SpeechHistoryItem {
            version: case.version,
            speech: case.advice.speech.clone(),
            at: case.updated_at.clone(),
        });
    }
    case.advice = new_advice;
    case.version = case.version.saturating_add(1);
    case.status = CaseStatus::NeedAction;
    case.updated_at = now.to_string();
    Ok(())
}

/// resolve: end case with ≤3 answers; attach person candidates (not yet written to roster)
pub fn resolve_case(
    case: &mut Case,
    answers: ResolveAnswers,
    candidates: Vec<PersonCandidate>,
    now: &str,
) -> Result<(), TransitionError> {
    if !matches!(
        case.status,
        CaseStatus::NeedAction | CaseStatus::Waiting | CaseStatus::NeedInput | CaseStatus::NeedIntent
    ) {
        return Err(TransitionError::Invalid {
            from: case.status,
            to: CaseStatus::Resolved,
            reason: "resolve requires an open case",
        });
    }
    case.resolve_answers = Some(answers);
    case.person_candidates = candidates;
    case.status = CaseStatus::Resolved;
    case.updated_at = now.to_string();
    Ok(())
}

/// abandon open case
pub fn abandon_case(case: &mut Case, now: &str) -> Result<(), TransitionError> {
    if matches!(case.status, CaseStatus::Resolved | CaseStatus::Abandoned) {
        return Err(TransitionError::Invalid {
            from: case.status,
            to: CaseStatus::Abandoned,
            reason: "already closed",
        });
    }
    if !can_transition(case.status, CaseStatus::Abandoned)
        && !matches!(
            case.status,
            CaseStatus::Draft | CaseStatus::Analyzing | CaseStatus::NeedInput | CaseStatus::NeedIntent
                | CaseStatus::NeedAction | CaseStatus::Waiting
        )
    {
        return Err(TransitionError::Invalid {
            from: case.status,
            to: CaseStatus::Abandoned,
            reason: "cannot abandon",
        });
    }
    case.status = CaseStatus::Abandoned;
    case.updated_at = now.to_string();
    Ok(())
}

/// 事实状态归一：模型偶发 unknown/todo 与前端待确认同义。
pub fn normalize_fact_status(status: &str) -> String {
    match status.trim().to_ascii_lowercase().as_str() {
        "confirmed" | "ok" => "confirmed".into(),
        "missing" | "unknown" | "todo" | "pending" => "missing".into(),
        _ => "guessed".into(),
    }
}

pub fn fact_is_missing(status: &str) -> bool {
    normalize_fact_status(status) == "missing"
}

/// User edits goal without wiping advice history; may mark need re-advice via flag in caller.
pub fn set_goal(case: &mut Case, goal: &str, now: &str) {
    case.goal = goal.trim().to_string();
    case.needs_intent = false;
    if case.status == CaseStatus::NeedIntent {
        case.status = if case.facts.iter().any(|f| fact_is_missing(&f.status)) {
            CaseStatus::NeedInput
        } else {
            CaseStatus::NeedAction
        };
    }
    case.updated_at = now.to_string();
}

/// Edit speech in place; push old to history if non-empty and different.
pub fn edit_speech(case: &mut Case, speech: &str, now: &str) {
    let s = speech.trim().to_string();
    if s.is_empty() || s == case.advice.speech {
        case.updated_at = now.to_string();
        return;
    }
    if !case.advice.speech.is_empty() {
        case.speech_history.push(SpeechHistoryItem {
            version: case.version,
            speech: case.advice.speech.clone(),
            at: case.updated_at.clone(),
        });
        case.version = case.version.saturating_add(1);
    }
    case.advice.speech = s;
    case.updated_at = now.to_string();
}

/// Restore a historical speech as current (version++).
pub fn restore_speech_from_history(case: &mut Case, history_index: usize, now: &str) -> Result<(), String> {
    let item = case
        .speech_history
        .get(history_index)
        .ok_or_else(|| "history index out of range".to_string())?
        .clone();
    if !case.advice.speech.is_empty() {
        case.speech_history.push(SpeechHistoryItem {
            version: case.version,
            speech: case.advice.speech.clone(),
            at: case.updated_at.clone(),
        });
    }
    case.advice.speech = item.speech;
    case.version = case.version.saturating_add(1);
    case.updated_at = now.to_string();
    Ok(())
}

/// Update facts; if any missing remain → need_input, else can go need_action/need_intent.
pub fn apply_fact_updates(case: &mut Case, facts: Vec<Fact>, now: &str) {
    case.facts = facts
        .into_iter()
        .map(|mut f| {
            f.status = normalize_fact_status(&f.status);
            f
        })
        .collect();
    let has_missing = case.facts.iter().any(|f| fact_is_missing(&f.status));
    if has_missing {
        case.status = CaseStatus::NeedInput;
    } else if case.needs_intent && case.goal.is_empty() {
        case.status = CaseStatus::NeedIntent;
    } else if !matches!(
        case.status,
        CaseStatus::Resolved | CaseStatus::Abandoned | CaseStatus::Waiting
    ) {
        case.status = CaseStatus::NeedAction;
    }
    case.updated_at = now.to_string();
}

pub fn add_material(case: &mut Case, material: Material, now: &str) {
    case.materials.push(material);
    case.updated_at = now.to_string();
}

pub fn replace_materials(case: &mut Case, materials: Vec<Material>, now: &str) {
    case.materials = materials;
    case.updated_at = now.to_string();
}

/// Group cases for /cases list page.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct CaseGroups {
    pub need_action: Vec<Case>,
    pub waiting: Vec<Case>,
    pub need_input: Vec<Case>,
    pub recently_resolved: Vec<Case>,
    pub other: Vec<Case>,
}

pub fn group_cases(cases: &[Case], resolved_limit: usize) -> CaseGroups {
    let mut g = CaseGroups::default();
    let mut resolved = Vec::new();
    for c in cases {
        match c.status {
            CaseStatus::NeedAction => g.need_action.push(c.clone()),
            CaseStatus::Waiting => g.waiting.push(c.clone()),
            CaseStatus::NeedInput | CaseStatus::NeedIntent | CaseStatus::Analyzing => {
                g.need_input.push(c.clone())
            }
            CaseStatus::Resolved => resolved.push(c),
            _ => g.other.push(c.clone()),
        }
    }
    let sort_updated = |a: &Case, b: &Case| b.updated_at.cmp(&a.updated_at);
    g.need_action.sort_by(sort_updated);
    g.waiting.sort_by(sort_updated);
    g.need_input.sort_by(sort_updated);
    resolved.sort_by(|a, b| sort_updated(a, b));
    g.other.sort_by(sort_updated);
    g.recently_resolved = resolved.into_iter().take(resolved_limit).cloned().collect();
    g
}

/// 今天页主清单条目：标题 + 状态感知主动作（≤3 条合成结果的一项）
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct TodayPriorityAction {
    pub case_id: String,
    pub title: String,
    /// CaseStatus::as_str
    pub status: String,
    #[serde(default)]
    pub goal: String,
    /// 主动作按钮文案（补关键信息 / 确认意图 / 出可抄方案 / 会前准备…）
    pub action_label: String,
    /// need_input | need_intent | need_action | analyzing | draft | meeting | followup | open
    pub action_kind: String,
    /// case | meeting
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub hint: String,
}

/// Dashboard bundle for 今天 page.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct TodayDashboard {
    pub action_queue: Vec<Case>,
    pub waiting: Vec<Case>,
    pub pending_person_cases: Vec<Case>,
    pub idea_of_day: Option<crate::domain::Idea>,
    /// 会前相关 Case（有 calendar_event_id）
    #[serde(default)]
    pub meeting_cases: Vec<Case>,
    /// 开放项目上的风险角标（名字 + 风险条数）
    #[serde(default)]
    pub project_risk_hints: Vec<String>,
    /// 待确认人物角标数（与 pending_person_cases 同源）
    #[serde(default)]
    pub pending_person_count: usize,
    /// 等待过久（≥ WAITING_STALE_HOURS）的 case id
    #[serde(default)]
    pub waiting_stale_ids: Vec<String>,
    /// 与 waiting 同序的时长文案
    #[serde(default)]
    pub waiting_age_labels: Vec<String>,
    /// 今天列表为空时的提示文案
    #[serde(default)]
    pub empty_action_copy: String,
    /// 主区「今天该你动」≤3：已排序并带状态主动作
    #[serde(default)]
    pub priority_actions: Vec<TodayPriorityAction>,
}

pub fn new_draft(id: &str, input: &str, now: &str) -> Case {
    Case {
        id: id.to_string(),
        title: draft_title(input),
        status: CaseStatus::Draft,
        goal: String::new(),
        goal_key: String::new(),
        input: input.to_string(),
        materials: Vec::new(),
        facts: Vec::new(),
        intent_options: Vec::new(),
        needs_intent: false,
        advice: Advice::default(),
        speech_history: Vec::new(),
        version: 1,
        person_ids: Vec::new(),
        project_ids: Vec::new(),
        person_candidates: Vec::new(),
        resolve_answers: None,
        created_at: now.to_string(),
        updated_at: now.to_string(),
        calendar_event_id: None,
        pipeline_note: String::new(),
        user_notes: String::new(),
        idea_id: None,
    }
}

fn draft_title(input: &str) -> String {
    let t = input.trim().replace('\n', " ");
    if t.is_empty() {
        return "未命名事情".into();
    }
    let mut chars = t.chars();
    let head: String = chars.by_ref().take(24).collect();
    if chars.next().is_some() {
        format!("{head}…")
    } else {
        head
    }
}

/// Sort key for 「今天」queue: lower = more urgent.
pub fn today_priority(status: CaseStatus) -> u8 {
    match status {
        CaseStatus::NeedAction => 0,
        CaseStatus::NeedIntent | CaseStatus::NeedInput => 1,
        CaseStatus::Analyzing => 2,
        CaseStatus::Waiting => 3,
        CaseStatus::Draft => 4,
        CaseStatus::Resolved | CaseStatus::Abandoned => 99,
    }
}

/// 状态 → 主动作文案与 kind（纯函数，供 dashboard / 单测）。
/// 有会期且状态允许时：need_action/draft 优先「会前准备」。
pub fn primary_action_for_status(
    status: CaseStatus,
    has_calendar: bool,
) -> (&'static str, &'static str) {
    match status {
        CaseStatus::NeedInput => ("补关键信息", "need_input"),
        CaseStatus::NeedIntent => ("确认意图", "need_intent"),
        CaseStatus::NeedAction if has_calendar => ("会前准备", "meeting"),
        CaseStatus::NeedAction => ("出可抄方案", "need_action"),
        CaseStatus::Analyzing => ("继续拆局", "analyzing"),
        CaseStatus::Draft if has_calendar => ("会前准备", "meeting"),
        CaseStatus::Draft => ("继续处理", "draft"),
        CaseStatus::Waiting => ("跟进回应", "followup"),
        CaseStatus::Resolved | CaseStatus::Abandoned => ("查看沉淀", "done"),
    }
}

/// 单条 case → 今天主清单条目
pub fn primary_action_for_case(c: &Case) -> TodayPriorityAction {
    let has_cal = c.calendar_event_id.as_ref().is_some_and(|s| !s.is_empty());
    let (label, kind) = primary_action_for_status(c.status, has_cal);
    let hint = match kind {
        "need_input" => "材料或事实不够，补一句再拆",
        "need_intent" => "先锁定你最想保住什么",
        "need_action" => "目标已齐，可出可抄话与策略",
        "meeting" => "会前对齐人与议题",
        "analyzing" => "拆局未完成，点进去继续",
        "draft" => "草稿未拆，点进去处理",
        "followup" => "可在工作台贴对方回复",
        _ => "",
    };
    TodayPriorityAction {
        case_id: c.id.clone(),
        title: if c.title.trim().is_empty() {
            "未命名事情".into()
        } else {
            c.title.clone()
        },
        status: c.status.as_str().to_string(),
        goal: c.goal.clone(),
        action_label: label.into(),
        action_kind: kind.into(),
        source: if has_cal { "meeting".into() } else { "case".into() },
        hint: hint.into(),
    }
}

/// 主清单合成：以行动队列为主（已按紧迫度排序），不足时用开放会前 case 补位。
/// **waiting 永不入主清单**（次级「等回应」区展示）。长度 ≤ max。
pub fn build_today_priority_actions(
    action_queue: &[Case],
    meeting_cases: &[Case],
    max: usize,
) -> Vec<TodayPriorityAction> {
    let max = max.max(1).min(3); // 产品约束：主清单最多 3
    let mut out: Vec<TodayPriorityAction> = Vec::new();
    let mut seen = std::collections::HashSet::new();

    for c in action_queue {
        if out.len() >= max {
            break;
        }
        // 防御：waiting 不得进主清单
        if c.status == CaseStatus::Waiting {
            continue;
        }
        if today_priority(c.status) >= 99 {
            continue;
        }
        if !seen.insert(c.id.clone()) {
            continue;
        }
        out.push(primary_action_for_case(c));
    }

    for c in meeting_cases {
        if out.len() >= max {
            break;
        }
        if c.status == CaseStatus::Waiting || today_priority(c.status) >= 99 {
            continue;
        }
        if !seen.insert(c.id.clone()) {
            continue;
        }
        let mut a = primary_action_for_case(c);
        a.source = "meeting".into();
        // 会前补位：若状态已是补信息/意图，保留状态动作；否则统一会前准备
        if a.action_kind != "need_input" && a.action_kind != "need_intent" {
            a.action_label = "会前准备".into();
            a.action_kind = "meeting".into();
            a.hint = "会前对齐人与议题".into();
        }
        out.push(a);
    }

    out
}

pub fn build_today_dashboard(
    cases: &[Case],
    ideas: &[crate::domain::Idea],
    projects: &[crate::domain::Project],
    action_max: usize,
) -> TodayDashboard {
    let action_max = action_max.max(1).min(3);
    // Main queue: only things that need the user to act (not waiting-on-other)
    // 仅复制最终展示的条目。稳定排序保留同一时间戳下的原始顺序。
    let mut action_queue: Vec<&Case> = cases
        .iter()
        .filter(|c| {
            matches!(
                c.status,
                CaseStatus::NeedAction
                    | CaseStatus::NeedIntent
                    | CaseStatus::NeedInput
                    | CaseStatus::Analyzing
            )
        })
        .collect();
    action_queue.sort_by(|a, b| {
        today_priority(a.status)
            .cmp(&today_priority(b.status))
            .then_with(|| b.updated_at.cmp(&a.updated_at))
    });
    let action_queue: Vec<Case> = action_queue.into_iter().take(action_max).cloned().collect();

    let mut waiting: Vec<&Case> = cases
        .iter()
        .filter(|c| c.status == CaseStatus::Waiting)
        .collect();
    waiting.sort_by(|a, b| a.updated_at.cmp(&b.updated_at)); // older first = waited longer
    let waiting: Vec<Case> = waiting.into_iter().take(5).cloned().collect();

    // Only cases that still have unapplied person candidates (apply removes them)
    let pending_person_cases: Vec<Case> = cases
        .iter()
        .filter(|c| {
            matches!(c.status, CaseStatus::Resolved | CaseStatus::NeedAction | CaseStatus::Waiting)
                && !c.person_candidates.is_empty()
        })
        .take(5)
        .cloned()
        .collect();

    let mut meeting_cases: Vec<&Case> = cases
        .iter()
        .filter(|c| c.calendar_event_id.is_some() && today_priority(c.status) < 99)
        .collect();
    meeting_cases.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    let meeting_cases: Vec<Case> = meeting_cases.into_iter().take(3).cloned().collect();

    let priority_actions =
        build_today_priority_actions(&action_queue, &meeting_cases, action_max);

    let project_risk_hints: Vec<String> = projects
        .iter()
        .filter(|p| !p.risks.is_empty() || !p.blockers.is_empty())
        .take(5)
        .map(|p| {
            format!(
                "{} · {} 风险 / {} 卡点",
                p.name,
                p.risks.len(),
                p.blockers.len()
            )
        })
        .collect();

    let idea_of_day = if ideas.is_empty() {
        None
    } else {
        use chrono::Datelike;
        let day = chrono::Utc::now().num_days_from_ce() as usize;
        Some(ideas[day % ideas.len()].clone())
    };

    let now = chrono::Utc::now();
    let mut waiting_age_labels = Vec::with_capacity(waiting.len());
    let mut waiting_stale_ids = Vec::new();
    for c in &waiting {
        let hours = waiting_age_hours(&c.updated_at, now);
        waiting_age_labels.push(format_waiting_age_label(hours));
        if is_waiting_stale(hours) {
            waiting_stale_ids.push(c.id.clone());
        }
    }
    let pending_person_count = pending_person_cases.len();

    TodayDashboard {
        action_queue,
        waiting,
        pending_person_cases,
        idea_of_day,
        meeting_cases,
        project_risk_hints,
        pending_person_count,
        waiting_stale_ids,
        waiting_age_labels,
        empty_action_copy: TODAY_EMPTY_ACTION_COPY.into(),
        priority_actions,
    }
}

impl CaseSummary {
    pub fn from_case(c: &Case) -> Self {
        Self {
            id: c.id.clone(),
            title: c.title.clone(),
            status: c.status,
            goal: c.goal.clone(),
            updated_at: c.updated_at.clone(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn capture_helpers_and_busy_labels() {
        assert!(!should_capture_text("短"));
        let long_line = "这是一段足够长的单行粘贴文本，用来模拟大块聊天或纪要导入捕获路径，再补几个字确保超过四十八个字符阈值。再多一点。";
        assert!(
            long_line.chars().count() >= 48,
            "fixture too short: {}",
            long_line.chars().count()
        );
        assert!(should_capture_text(long_line));
        let multi = "第一行内容\n第二行也有内容足够";
        assert!(multi.contains('\n') && multi.chars().count() >= 12);
        assert!(should_capture_text(multi));
        let m = material_from_capture("hello drop body text", "drop", "m1");
        assert_eq!(m.kind, "drop");
        assert_eq!(m.raw, "hello drop body text");
        assert_eq!(m.parsed.as_deref(), Some("capture:drop"));
        assert!(busy_stage_label("analyze").contains("拆局"));
        assert!(busy_stage_label("advice").contains("方案"));
        assert_eq!(busy_stage_label("idle"), "");
    }

    #[test]
    fn mark_sent_then_reply_increments_version() {
        let mut c = new_draft("c1", "老板要我周末加班", "t0");
        c.status = CaseStatus::NeedAction;
        c.advice.speech = "我先确认优先级再回复".into();
        c.version = 1;
        mark_sent(&mut c, "t1").unwrap();
        assert_eq!(c.status, CaseStatus::Waiting);
        apply_reply_revision(
            &mut c,
            Advice {
                judge: "对方在加压".into(),
                speech: "这周交付 A，周末加班需要换资源".into(),
                steps: vec!["对齐范围".into()],
                branches: vec![],
                caution: "别硬顶".into(),
            },
            "t2",
        )
        .unwrap();
        assert_eq!(c.status, CaseStatus::NeedAction);
        assert_eq!(c.version, 2);
        assert_eq!(c.speech_history.len(), 1);
        assert_eq!(c.speech_history[0].speech, "我先确认优先级再回复");
    }

    #[test]
    fn mark_sent_from_draft_fails() {
        let mut c = new_draft("c1", "x", "t0");
        assert!(mark_sent(&mut c, "t1").is_err());
    }

    #[test]
    fn mark_sent_without_speech_fails() {
        let mut c = new_draft("c1", "x", "t0");
        c.status = CaseStatus::NeedAction;
        assert!(mark_sent(&mut c, "t1").is_err());
        c.advice.speech = "今晚给三句话".into();
        mark_sent(&mut c, "t2").unwrap();
        assert_eq!(c.status, CaseStatus::Waiting);
    }

    #[test]
    fn set_goal_keeps_need_input_when_facts_missing() {
        let mut c = new_draft("c1", "x", "t0");
        c.status = CaseStatus::NeedIntent;
        c.facts = vec![Fact {
            status: "unknown".into(),
            text: "给谁看".into(),
            options: vec![],
        }];
        set_goal(&mut c, "保住周末", "t1");
        assert_eq!(c.goal, "保住周末");
        assert_eq!(c.status, CaseStatus::NeedInput);
        assert!(!c.needs_intent);
    }

    #[test]
    fn normalize_fact_status_maps_aliases() {
        assert_eq!(normalize_fact_status("TODO"), "missing");
        assert_eq!(normalize_fact_status("ok"), "confirmed");
        assert_eq!(normalize_fact_status("maybe"), "guessed");
    }

    #[test]
    fn resolve_sets_candidates_without_person_ids() {
        let mut c = new_draft("c1", "跟小王对齐需求", "t0");
        c.status = CaseStatus::NeedAction;
        resolve_case(
            &mut c,
            ResolveAnswers {
                used: "用了".into(),
                counterpart: "同意了".into(),
                outcome: "管用".into(),
            },
            vec![PersonCandidate {
                name: "小王".into(),
                role_hint: "产品".into(),
                note: "好说话".into(),
            }],
            "t1",
        )
        .unwrap();
        assert_eq!(c.status, CaseStatus::Resolved);
        assert_eq!(c.person_candidates.len(), 1);
        assert!(c.person_ids.is_empty());
    }

    #[test]
    fn today_queue_prefers_need_action() {
        let mut a = new_draft("a", "a", "t1");
        a.status = CaseStatus::Waiting;
        let mut b = new_draft("b", "b", "t2");
        b.status = CaseStatus::NeedAction;
        let mut c = new_draft("c", "c", "t3");
        c.status = CaseStatus::Resolved;
        // 行动队列不含 waiting；NeedAction 优先；已结束不入队
        let dash = build_today_dashboard(&[a, b, c], &[], &[], 3);
        assert_eq!(dash.action_queue.len(), 1);
        assert_eq!(dash.action_queue[0].id, "b");
        assert_eq!(dash.waiting.len(), 1);
        assert_eq!(dash.waiting[0].id, "a");
        // 主清单 ≤3、动作标签差异、waiting 不进主清单
        assert_eq!(dash.priority_actions.len(), 1);
        assert_eq!(dash.priority_actions[0].case_id, "b");
        assert_eq!(dash.priority_actions[0].action_kind, "need_action");
        assert!(dash.priority_actions[0].action_label.contains("方案"));
        assert!(!dash.priority_actions.iter().any(|x| x.case_id == "a"));
    }

    #[test]
    fn today_priority_actions_order_labels_cap_and_exclude_waiting() {
        let mut need_act = new_draft("na", "出方案", "t5");
        need_act.status = CaseStatus::NeedAction;
        need_act.title = "催交付".into();
        need_act.goal = "本周锁定".into();

        let mut need_in = new_draft("ni", "缺信息", "t4");
        need_in.status = CaseStatus::NeedInput;
        need_in.title = "材料不够".into();

        let mut need_int = new_draft("nt", "意图", "t3");
        need_int.status = CaseStatus::NeedIntent;
        need_int.title = "要确认目标".into();

        let mut wait = new_draft("w", "等回复", "t0");
        wait.status = CaseStatus::Waiting;
        wait.title = "已发出".into();

        let mut done = new_draft("r", "已完", "t9");
        done.status = CaseStatus::Resolved;

        // 第四个可行动项：验证截断 3
        let mut analyzing = new_draft("an", "拆中", "t2");
        analyzing.status = CaseStatus::Analyzing;
        analyzing.title = "还在拆".into();

        let dash = build_today_dashboard(
            &[
                need_in,
                wait.clone(),
                need_act,
                need_int,
                done,
                analyzing,
            ],
            &[],
            &[],
            3,
        );

        assert!(
            dash.priority_actions.len() <= 3,
            "cap 3: {:?}",
            dash.priority_actions
        );
        assert_eq!(
            dash.priority_actions.len(),
            3,
            "three actionable open cases: {:?}",
            dash.priority_actions
        );
        // need_action 优先于 need_input/intent
        assert_eq!(dash.priority_actions[0].case_id, "na");
        assert_eq!(dash.priority_actions[0].action_kind, "need_action");
        assert_eq!(dash.priority_actions[0].action_label, "出可抄方案");

        // 另两条为 need_input / need_intent（同优先级，按 updated_at 新→旧）
        let kinds: Vec<&str> = dash
            .priority_actions
            .iter()
            .map(|a| a.action_kind.as_str())
            .collect();
        assert!(kinds.contains(&"need_input") || kinds.contains(&"need_intent"));
        // 动作文案不得千篇一律
        let labels: Vec<&str> = dash
            .priority_actions
            .iter()
            .map(|a| a.action_label.as_str())
            .collect();
        assert!(
            labels.iter().any(|l| l.contains("补") || *l == "补关键信息"),
            "need_input label: {:?}",
            labels
        );
        assert!(
            labels
                .iter()
                .any(|l| l.contains("意图") || l.contains("方案")),
            "diverse labels: {:?}",
            labels
        );
        // waiting / resolved 不进主清单
        assert!(!dash.priority_actions.iter().any(|a| a.case_id == "w"));
        assert!(!dash.priority_actions.iter().any(|a| a.case_id == "r"));
        assert!(dash.waiting.iter().any(|c| c.id == "w"));

        // 纯函数标签差异
        assert_eq!(
            primary_action_for_status(CaseStatus::NeedInput, false).0,
            "补关键信息"
        );
        assert_eq!(
            primary_action_for_status(CaseStatus::NeedIntent, false).0,
            "确认意图"
        );
        assert_eq!(
            primary_action_for_status(CaseStatus::NeedAction, true).0,
            "会前准备"
        );
        assert_ne!(
            primary_action_for_status(CaseStatus::NeedAction, false).1,
            primary_action_for_status(CaseStatus::NeedInput, false).1
        );

        // waiting 不得被 build_today_priority_actions 塞进主清单
        let only_wait = build_today_priority_actions(&[], std::slice::from_ref(&wait), 3);
        assert!(only_wait.is_empty(), "waiting must not fill primary: {:?}", only_wait);
    }

    #[test]
    fn today_priority_actions_meeting_fill_and_label() {
        let mut meet = new_draft("m1", "评审会", "t8");
        meet.status = CaseStatus::Draft;
        meet.calendar_event_id = Some("cal-1".into());
        meet.title = "Q3 评审".into();
        let acts = build_today_priority_actions(&[], &[meet], 3);
        assert_eq!(acts.len(), 1);
        assert_eq!(acts[0].action_kind, "meeting");
        assert_eq!(acts[0].action_label, "会前准备");
        assert_eq!(acts[0].source, "meeting");
    }

    #[test]
    fn today_priority_action_json_is_camel_case_for_frontend() {
        let mut c = new_draft("fe1", "催进度", "t1");
        c.status = CaseStatus::NeedInput;
        c.title = "材料不够".into();
        let a = primary_action_for_case(&c);
        let v = serde_json::to_value(&a).expect("serialize");
        assert_eq!(v["caseId"], "fe1");
        assert_eq!(v["actionLabel"], "补关键信息");
        assert_eq!(v["actionKind"], "need_input");
        assert!(v.get("case_id").is_none(), "must not emit snake_case keys");
        // dashboard 整包字段
        let dash = build_today_dashboard(&[c], &[], &[], 3);
        let dv = serde_json::to_value(&dash).unwrap();
        assert!(dv.get("priorityActions").is_some());
        assert!(dv.get("actionQueue").is_some());
        assert!(dv.get("emptyActionCopy").is_some());
    }

    #[test]
    fn waiting_age_and_stale_and_empty_copy() {
        // 相对 Utc::now() 构造时间戳：dashboard 内部用 wall clock 算 stale
        let now = chrono::Utc::now();
        let recent = (now - chrono::Duration::hours(2)).to_rfc3339();
        let stale = (now - chrono::Duration::hours(48)).to_rfc3339();
        assert_eq!(waiting_age_hours(&recent, now), Some(2));
        assert!(!is_waiting_stale(waiting_age_hours(&recent, now)));
        assert_eq!(waiting_age_hours(&stale, now), Some(48));
        assert!(is_waiting_stale(waiting_age_hours(&stale, now)));
        assert!(format_waiting_age_label(Some(2)).contains("2"));
        assert!(format_waiting_age_label(Some(48)).contains("天") || format_waiting_age_label(Some(48)).contains("久"));

        let mut w_old = new_draft("w1", "等很久", &stale);
        w_old.status = CaseStatus::Waiting;
        let mut w_new = new_draft("w2", "刚发", &recent);
        w_new.status = CaseStatus::Waiting;
        let cand_t = (now - chrono::Duration::hours(1)).to_rfc3339();
        let mut cand = new_draft("p1", "有候选", &cand_t);
        cand.status = CaseStatus::Resolved;
        cand.person_candidates = vec![PersonCandidate {
            name: "张三".into(),
            role_hint: "同事".into(),
            note: "".into(),
        }];
        let dash = build_today_dashboard(&[w_old, w_new, cand], &[], &[], 3);
        assert!(dash.action_queue.is_empty(), "waiting must not fake action queue");
        assert!(dash.priority_actions.is_empty(), "waiting must not enter primary");
        assert_eq!(dash.waiting.len(), 2);
        assert_eq!(dash.waiting[0].id, "w1"); // older first
        assert!(dash.waiting_stale_ids.contains(&"w1".into()));
        assert!(!dash.waiting_stale_ids.contains(&"w2".into()));
        assert_eq!(dash.pending_person_count, 1);
        assert_eq!(dash.pending_person_cases.len(), 1);
        assert_eq!(dash.empty_action_copy, TODAY_EMPTY_ACTION_COPY);
        assert!(dash.empty_action_copy.contains("没有要你立刻动的事"));
        assert_eq!(dash.waiting_age_labels.len(), dash.waiting.len());
        assert!(!dash.waiting_age_labels[0].is_empty());
    }

    #[test]
    fn speaker_tag_and_chat_material() {
        assert_eq!(speaker_parsed_tag("me"), "speaker:me");
        assert_eq!(speaker_parsed_tag("对方"), "speaker:other");
        assert_eq!(speaker_parsed_tag(""), "speaker:unlabeled");
        let m = chat_material("老板：周五交\n我：好", "other", "mat-1");
        assert_eq!(m.kind, "chat");
        assert_eq!(m.parsed.as_deref(), Some("speaker:other"));
        assert_eq!(speaker_label_zh(m.parsed.as_deref()), "主要是对方");
        let mut m2 = m.clone();
        m2.parsed = Some("me".into());
        normalize_material_speaker(&mut m2);
        assert_eq!(m2.parsed.as_deref(), Some("speaker:me"));
    }

    #[test]
    fn illegal_transition_rejected() {
        let mut c = new_draft("c1", "x", "t0");
        assert!(transition(&mut c, CaseStatus::Resolved, "t1").is_err());
    }

    #[test]
    fn abandon_and_edit_speech_history() {
        let mut c = new_draft("c1", "x", "t0");
        c.status = CaseStatus::NeedAction;
        c.advice.speech = "原话".into();
        edit_speech(&mut c, "我改过的话", "t1");
        assert_eq!(c.advice.speech, "我改过的话");
        assert_eq!(c.speech_history.len(), 1);
        restore_speech_from_history(&mut c, 0, "t2").unwrap();
        assert_eq!(c.advice.speech, "原话");
        abandon_case(&mut c, "t3").unwrap();
        assert_eq!(c.status, CaseStatus::Abandoned);
    }

    #[test]
    fn limited_queues_keep_priority_and_stable_order() {
        let mut cases = Vec::new();
        for (i, updated) in ["t3", "t2", "t1", "t4", "t4", "t0"].iter().enumerate() {
            for status in [CaseStatus::NeedAction, CaseStatus::Waiting, CaseStatus::Resolved] {
                let mut c = new_draft(&format!("{}-{i}", status.as_str()), "事项", updated);
                c.status = status;
                cases.push(c);
            }
        }
        let today = build_today_dashboard(&cases, &[], &[], 3);
        let ids = |rows: &[Case]| rows.iter().map(|row| row.id.clone()).collect::<Vec<_>>();
        assert_eq!(ids(&today.action_queue), ["need_action-3", "need_action-4", "need_action-0"]);
        assert_eq!(ids(&today.waiting), ["waiting-5", "waiting-2", "waiting-1", "waiting-0", "waiting-3"]);
        assert_eq!(ids(&group_cases(&cases, 2).recently_resolved), ["resolved-3", "resolved-4"]);
        assert!(group_cases(&cases, 0).recently_resolved.is_empty());
    }

    #[test]
    fn group_cases_splits_queues() {
        let mut a = new_draft("a", "a", "t1");
        a.status = CaseStatus::NeedAction;
        let mut b = new_draft("b", "b", "t2");
        b.status = CaseStatus::Waiting;
        let mut c = new_draft("c", "c", "t3");
        c.status = CaseStatus::Resolved;
        let g = group_cases(&[a, b, c], 10);
        assert_eq!(g.need_action.len(), 1);
        assert_eq!(g.waiting.len(), 1);
        assert_eq!(g.recently_resolved.len(), 1);
    }

    #[test]
    fn sanitize_advice_splits_speech_and_strategy() {
        let mono = "先停一下，我现在带着气，不想因为这股气说错话。给你 48 小时，我自己先把这事拆开看清楚。".to_string();
        let a = sanitize_advice(Advice {
            judge: mono.clone(),
            speech: mono.clone(),
            steps: vec![mono.clone()],
            branches: vec![],
            caution: String::new(),
        });
        assert_ne!(a.judge, a.speech);
        assert!(!a.steps.iter().any(|s| s == &mono));
        assert!(!a.speech.is_empty());
        // 元旁白应被压成可发给对方的短句
        assert!(!a.speech.contains("带着气"));
    }

    #[test]
    fn fact_updates_drive_need_input() {
        let mut c = new_draft("c1", "x", "t0");
        c.status = CaseStatus::NeedAction;
        apply_fact_updates(
            &mut c,
            vec![Fact {
                status: "missing".into(),
                text: "截止日期？".into(),
                options: vec![],
            }],
            "t1",
        );
        assert_eq!(c.status, CaseStatus::NeedInput);
        apply_fact_updates(
            &mut c,
            vec![Fact {
                status: "confirmed".into(),
                text: "周五".into(),
                options: vec![],
            }],
            "t2",
        );
        assert_eq!(c.status, CaseStatus::NeedAction);
        apply_fact_updates(
            &mut c,
            vec![Fact {
                status: "todo".into(),
                text: "还不清楚".into(),
                options: vec![],
            }],
            "t3",
        );
        assert_eq!(c.facts[0].status, "missing");
        assert_eq!(c.status, CaseStatus::NeedInput);
    }

    #[test]
    fn replace_materials_overwrites_list() {
        let mut c = new_draft("c1", "x", "t0");
        add_material(
            &mut c,
            Material {
                id: "m1".into(),
                kind: "chat".into(),
                raw: "旧".into(),
                parsed: None,
                local_only: true,
            },
            "t1",
        );
        assert_eq!(c.materials.len(), 1);
        replace_materials(
            &mut c,
            vec![Material {
                id: "m2".into(),
                kind: "chat".into(),
                raw: "新".into(),
                parsed: Some("speaker:me".into()),
                local_only: true,
            }],
            "t2",
        );
        assert_eq!(c.materials.len(), 1);
        assert_eq!(c.materials[0].id, "m2");
        assert_eq!(c.materials[0].raw, "新");
        replace_materials(&mut c, vec![], "t3");
        assert!(c.materials.is_empty());
    }
}
