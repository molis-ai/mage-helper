use crate::calendar::{self, CalendarEvent, CalendarSourceStatus, EventInput, TimeRange};
use crate::domain::{
    Case, CaseGroups, EgressAuditEntry, EntityEnrichment, Fact, Idea, Material, Person,
    PersonCandidate, PersonDetail, Project, ProjectDetail, ResolveAnswers, ShareSnapshot,
    TodayDashboard, WorldProfile,
};
use crate::llm::{self, CanonicalRequest, Message, TokenChunk};
use crate::secrets;
use crate::services;
use crate::state::{find_provider, is_minimax, normalize_model, AppState, ProviderInfo, PROVIDERS};
use tauri::ipc::Channel;
use tauri::State;

// ── Calendar / existing ──────────────────────────────────────────

/// 异步 + blocking 池，避免 osascript 堵死 Tauri 主 IPC 线程
#[tauri::command]
pub async fn get_upcoming_events(minutes: i64) -> Result<Vec<CalendarEvent>, String> {
    tokio::task::spawn_blocking(move || calendar::upcoming_events(minutes))
        .await
        .map_err(|e| format!("日历任务失败: {e}"))?
}

/// 按时间范围列出多源事件；`source_id` 可选过滤
#[tauri::command]
pub async fn calendar_list_range(
    state: State<'_, AppState>,
    start: String,
    end: String,
    source_id: Option<String>,
) -> Result<Vec<CalendarEvent>, String> {
    calendar::list_range(
        &state,
        TimeRange { start, end },
        source_id,
    )
    .await
}

#[tauri::command]
pub fn calendar_source_status() -> Vec<CalendarSourceStatus> {
    calendar::list_source_status()
}

#[tauri::command]
pub async fn calendar_create_event(
    state: State<'_, AppState>,
    source_id: String,
    event: EventInput,
) -> Result<CalendarEvent, String> {
    calendar::create_event(&state, source_id, event).await
}

#[tauri::command]
pub async fn calendar_update_event(
    state: State<'_, AppState>,
    event_id: String,
    source_id: Option<String>,
    event: EventInput,
) -> Result<CalendarEvent, String> {
    calendar::update_event(&state, event_id, source_id, event).await
}

#[tauri::command]
pub async fn calendar_delete_event(
    state: State<'_, AppState>,
    event_id: String,
    source_id: Option<String>,
) -> Result<(), String> {
    calendar::delete_event(&state, event_id, source_id).await
}

#[tauri::command]
pub fn calendar_save_token(
    source_id: String,
    token: String,
    extra: Option<String>,
) -> Result<(), String> {
    calendar::save_source_token(&source_id, &token, extra.as_deref())
}

#[tauri::command]
pub fn calendar_clear_token(source_id: String) -> Result<(), String> {
    calendar::clear_source_token(&source_id)
}

#[tauri::command]
pub async fn calendar_probe_source(
    state: State<'_, AppState>,
    source_id: String,
) -> Result<String, String> {
    calendar::probe_source(&state, &source_id).await
}

#[tauri::command]
pub fn calendar_connect_guide(
    source_id: String,
) -> Result<calendar::CalendarConnectGuide, String> {
    calendar::connect_guide(&source_id).ok_or_else(|| format!("无此源的连接指南: {source_id}"))
}

#[tauri::command]
pub fn calendar_connect_guides() -> Vec<calendar::CalendarConnectGuide> {
    calendar::all_cloud_guides()
}

#[tauri::command]
pub fn save_api_key(provider: String, key: String) -> Result<(), String> {
    secrets::save_key(&provider, &key)
}

#[tauri::command]
pub fn delete_api_key(provider: String) -> Result<(), String> {
    secrets::delete_key(&provider)
}

#[tauri::command]
pub fn list_providers() -> Vec<ProviderInfo> {
    PROVIDERS
        .iter()
        .map(|p| ProviderInfo {
            id: p.id.into(),
            name: p.name.into(),
            base_url: p.base_url.into(),
            default_model: p.default_model.into(),
            model_hint: crate::state::provider_model_hint(p.id).into(),
            has_key: secrets::get_key(p.id).unwrap_or(None).is_some(),
        })
        .collect()
}

#[tauri::command]
pub async fn test_api_key(state: State<'_, AppState>, provider: String) -> Result<bool, String> {
    let preset = find_provider(&provider).ok_or("provider 不存在")?;
    let api_key = secrets::get_key(&provider)?.ok_or_else(|| {
        if is_minimax(&provider) {
            format!(
                "未配置 {provider} 的 API Key。国内请选「MiniMax 国内」并保存 Key；\
                 若用脚本写入，请确保 account={provider} 且钥匙串允许本 App 读取。"
            )
        } else {
            "未配置该 provider 的 API Key".into()
        }
    })?;
    let model = normalize_model(preset.default_model);
    // MiniMax-M3：短请求 + 关 thinking + 限 token，避免测连被思考占满
    let req = CanonicalRequest {
        base_url: preset.base_url.to_string(),
        api_key,
        model,
        messages: vec![Message::user("只回复两个字母：OK")],
        system_prompt: None,
        temperature: Some(0.0),
        max_tokens: Some(64),
        tools: None,
        tool_choice: None,
    };
    let content = llm::openai_compat::chat(&state.http, req).await?;
    if content.trim().is_empty() {
        // HTTP 成功但无正文时仍视为连通（thinking 已剥离可能过狠）
        return Ok(true);
    }
    Ok(true)
}

// ── World / Case / Path D ────────────────────────────────────────

#[tauri::command]
pub fn get_world() -> Result<WorldProfile, String> {
    services::get_world()
}

#[tauri::command]
pub fn save_world(world: WorldProfile) -> Result<WorldProfile, String> {
    services::save_world(world)
}

#[tauri::command]
pub fn list_cases() -> Result<Vec<Case>, String> {
    services::list_cases()
}

#[tauri::command]
pub fn get_case(id: String) -> Result<Case, String> {
    services::get_case(&id)
}

#[tauri::command]
pub fn upsert_case(case: Case) -> Result<Case, String> {
    services::upsert_case(case)
}

#[tauri::command]
pub fn list_today_cases() -> Result<Vec<Case>, String> {
    services::list_today()
}

#[tauri::command]
pub fn get_today_dashboard() -> Result<TodayDashboard, String> {
    services::get_today_dashboard()
}

#[tauri::command]
pub fn list_case_groups() -> Result<CaseGroups, String> {
    services::list_case_groups()
}

/// 兼容前端 camelCase / snake_case 两种键名，避免「点了删除却参数解析失败」。
#[tauri::command]
#[allow(non_snake_case)]
pub fn delete_case(
    case_id: Option<String>,
    caseId: Option<String>,
) -> Result<(), String> {
    let id = case_id
        .or(caseId)
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "缺少 caseId".to_string())?;
    services::delete_case(&id)
}

#[tauri::command]
pub fn abandon_case(case_id: String) -> Result<Case, String> {
    services::abandon_case_cmd(&case_id)
}

#[tauri::command]
pub fn set_case_goal(case_id: String, goal: String) -> Result<Case, String> {
    services::set_case_goal(&case_id, goal)
}

#[tauri::command]
pub fn edit_case_speech(case_id: String, speech: String) -> Result<Case, String> {
    services::edit_case_speech(&case_id, speech)
}

#[tauri::command]
pub fn restore_speech(case_id: String, history_index: usize) -> Result<Case, String> {
    services::restore_speech(&case_id, history_index)
}

#[tauri::command]
pub fn update_case_facts(case_id: String, facts: Vec<Fact>) -> Result<Case, String> {
    services::update_case_facts(&case_id, facts)
}

#[tauri::command]
pub fn add_case_material(case_id: String, material: Material) -> Result<Case, String> {
    services::add_case_material(&case_id, material)
}

#[tauri::command]
pub fn list_egress_audits(limit: Option<usize>) -> Result<Vec<EgressAuditEntry>, String> {
    services::list_egress_audits(limit.unwrap_or(40))
}

#[tauri::command]
pub fn clear_egress_audits() -> Result<(), String> {
    services::clear_egress_audits()
}

#[tauri::command]
pub fn link_person_to_case(case_id: String, person_id: String) -> Result<Case, String> {
    services::link_person_to_case(&case_id, &person_id)
}

#[tauri::command]
pub fn link_project_to_case(case_id: String, project_id: String) -> Result<Case, String> {
    services::link_project_to_case(&case_id, &project_id)
}

#[tauri::command]
pub fn get_person(id: String) -> Result<Person, String> {
    services::get_person(&id)
}

#[tauri::command]
pub fn get_person_detail(id: String) -> Result<PersonDetail, String> {
    services::get_person_detail(&id)
}

#[tauri::command]
pub fn upsert_person(person: Person) -> Result<Person, String> {
    services::upsert_person(person)
}

#[tauri::command]
pub fn get_project(id: String) -> Result<Project, String> {
    services::get_project(&id)
}

#[tauri::command]
pub fn get_project_detail(id: String) -> Result<ProjectDetail, String> {
    services::get_project_detail(&id)
}

#[tauri::command]
pub fn ensure_project_for_case(
    case_id: String,
    name: String,
    goal: Option<String>,
) -> Result<(Case, Project), String> {
    services::ensure_project_for_case(&case_id, name, goal)
}

#[tauri::command]
pub fn list_shares() -> Result<Vec<ShareSnapshot>, String> {
    services::list_shares()
}

#[tauri::command]
pub fn get_share(id: String) -> Result<ShareSnapshot, String> {
    services::get_share(&id)
}

#[tauri::command]
pub fn update_share_text(
    share_id: String,
    sit: Option<String>,
    think: Option<String>,
    sol: Option<String>,
) -> Result<ShareSnapshot, String> {
    services::update_share_text(&share_id, sit, think, sol)
}

#[tauri::command]
pub fn export_share_h5_payload(share_id: String) -> Result<String, String> {
    services::export_share_h5_payload(&share_id)
}

/// 工作台流式追问：token 经 Channel 推送；无 Key 时离线分块降级
#[tauri::command]
pub async fn case_followup_stream(
    state: State<'_, AppState>,
    case_id: String,
    question: String,
    provider: Option<String>,
    model: Option<String>,
    on_token: Channel<TokenChunk>,
) -> Result<(), String> {
    services::case_followup_stream(
        &state,
        &case_id,
        question,
        provider,
        model,
        |content| {
            on_token
                .send(TokenChunk { content })
                .map_err(|e| format!("Channel 发送失败: {e}"))
        },
    )
    .await
}

#[tauri::command]
pub fn cases_for_person(person_id: String) -> Result<Vec<Case>, String> {
    services::cases_for_person(&person_id)
}

#[tauri::command]
pub fn cases_for_project(project_id: String) -> Result<Vec<Case>, String> {
    services::cases_for_project(&project_id)
}

#[tauri::command]
pub fn get_idea(id: String) -> Result<Idea, String> {
    services::get_idea(&id)
}

#[tauri::command]
pub fn create_rescue_case(
    input: String,
    materials: Vec<Material>,
    chip: Option<String>,
    idea_id: Option<String>,
) -> Result<Case, String> {
    services::create_rescue_case_with_idea(input, materials, chip, idea_id)
}

#[tauri::command]
pub fn set_case_idea_ref(case_id: String, idea_id: Option<String>) -> Result<Case, String> {
    services::set_case_idea_ref(&case_id, idea_id)
}

#[tauri::command]
pub fn list_ideas_filtered(
    who: Option<String>,
    what: Option<String>,
    situation: Option<String>,
    favorites_only: Option<bool>,
) -> Result<Vec<crate::domain::Idea>, String> {
    services::list_ideas_filtered(who, what, situation, favorites_only.unwrap_or(false))
}

#[tauri::command]
pub fn list_favorite_idea_ids() -> Result<Vec<String>, String> {
    services::list_favorite_idea_ids()
}

#[tauri::command]
pub fn toggle_favorite_idea(idea_id: String) -> Result<Vec<String>, String> {
    services::toggle_favorite_idea(idea_id)
}

#[tauri::command]
pub fn create_manual_case(
    title: String,
    goal: String,
    user_notes: String,
    input: String,
) -> Result<Case, String> {
    services::create_manual_case(title, goal, user_notes, input)
}

#[tauri::command]
pub fn set_case_user_notes(case_id: String, notes: String) -> Result<Case, String> {
    services::set_case_user_notes(&case_id, notes)
}

#[tauri::command]
pub fn create_person_manual(
    name: String,
    role_hint: String,
    how_to_work: String,
    cares_about: String,
    notes: String,
) -> Result<Person, String> {
    services::create_person_manual(name, role_hint, how_to_work, cares_about, notes)
}

#[tauri::command]
pub fn create_project_manual(
    name: String,
    goal: String,
    risks: Vec<String>,
    blockers: Vec<String>,
    decisions: Vec<String>,
) -> Result<Project, String> {
    services::create_project_manual(name, goal, risks, blockers, decisions)
}

#[tauri::command]
#[allow(non_snake_case)]
pub fn delete_person(
    person_id: Option<String>,
    personId: Option<String>,
) -> Result<(), String> {
    let id = person_id
        .or(personId)
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "缺少 personId".to_string())?;
    services::delete_person(&id)
}

#[tauri::command]
#[allow(non_snake_case)]
pub fn delete_project(
    project_id: Option<String>,
    projectId: Option<String>,
) -> Result<(), String> {
    let id = project_id
        .or(projectId)
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "缺少 projectId".to_string())?;
    services::delete_project(&id)
}

#[tauri::command]
pub fn unlink_person_from_case(case_id: String, person_id: String) -> Result<Case, String> {
    services::unlink_person_from_case(&case_id, &person_id)
}

#[tauri::command]
pub fn unlink_project_from_case(case_id: String, project_id: String) -> Result<Case, String> {
    services::unlink_project_from_case(&case_id, &project_id)
}

#[tauri::command]
pub async fn suggest_entity_enrichment(
    state: State<'_, AppState>,
    case_id: String,
    provider: Option<String>,
    model: Option<String>,
) -> Result<EntityEnrichment, String> {
    services::suggest_entity_enrichment(&state, &case_id, provider, model).await
}

#[tauri::command]
pub fn apply_entity_enrichment(
    case_id: String,
    enrich: EntityEnrichment,
) -> Result<(Case, EntityEnrichment), String> {
    services::apply_entity_enrichment(&case_id, enrich)
}

#[tauri::command]
pub async fn analyze_case(
    state: State<'_, AppState>,
    case_id: String,
    provider: Option<String>,
    model: Option<String>,
) -> Result<Case, String> {
    services::analyze_case(&state, &case_id, provider, model).await
}

#[tauri::command]
pub async fn generate_advice(
    state: State<'_, AppState>,
    case_id: String,
    goal: Option<String>,
    provider: Option<String>,
    model: Option<String>,
) -> Result<Case, String> {
    services::generate_advice(&state, &case_id, goal, provider, model).await
}

#[tauri::command]
pub async fn rewrite_speech(
    state: State<'_, AppState>,
    case_id: String,
    style: String,
    provider: Option<String>,
    model: Option<String>,
) -> Result<Case, String> {
    services::rewrite_speech(&state, &case_id, style, provider, model).await
}

#[tauri::command]
pub fn mark_case_sent(case_id: String) -> Result<Case, String> {
    services::mark_case_sent(&case_id)
}

#[tauri::command]
pub async fn revise_case_with_reply(
    state: State<'_, AppState>,
    case_id: String,
    reply: String,
    provider: Option<String>,
    model: Option<String>,
) -> Result<Case, String> {
    services::revise_case_with_reply(&state, &case_id, reply, provider, model).await
}

#[tauri::command]
pub fn resolve_case(case_id: String, answers: ResolveAnswers) -> Result<Case, String> {
    services::resolve_case_cmd(&case_id, answers)
}

#[tauri::command]
pub fn list_persons() -> Result<Vec<Person>, String> {
    services::list_persons()
}

#[tauri::command]
pub fn list_person_relations(
    person_id: Option<String>,
) -> Result<Vec<crate::domain::PersonRelationView>, String> {
    services::list_person_relations(person_id.as_deref())
}

#[tauri::command]
pub fn upsert_person_relation(
    from_id: String,
    to_id: String,
    kind: String,
    note: Option<String>,
) -> Result<crate::domain::PersonRelationView, String> {
    services::upsert_person_relation(from_id, to_id, kind, note.unwrap_or_default())
}

#[tauri::command]
pub fn delete_person_relation(relation_id: String) -> Result<(), String> {
    services::delete_person_relation(&relation_id)
}

#[tauri::command]
pub fn apply_person_candidate(
    case_id: String,
    candidate: PersonCandidate,
) -> Result<Person, String> {
    services::apply_person_candidate(&case_id, candidate)
}

#[tauri::command]
pub async fn build_share_card(
    state: State<'_, AppState>,
    case_id: String,
    tier: String,
    provider: Option<String>,
    model: Option<String>,
) -> Result<ShareSnapshot, String> {
    services::build_share_card(&state, &case_id, tier, provider, model).await
}

#[tauri::command]
pub fn list_projects() -> Result<Vec<Project>, String> {
    services::list_projects()
}

#[tauri::command]
pub fn upsert_project(project: Project) -> Result<Project, String> {
    services::upsert_project(project)
}

#[tauri::command]
pub fn list_ideas() -> Result<Vec<Idea>, String> {
    services::list_ideas()
}

#[tauri::command]
pub async fn attach_meeting_case(
    state: State<'_, AppState>,
    provider: String,
    model: Option<String>,
    event: CalendarEvent,
) -> Result<Case, String> {
    // Try LLM prep; fall back to stub card
    let prep = match prepare_meeting_inner(&state, &provider, model.as_deref(), &event).await {
        Ok(s) => s,
        Err(_) => format!(
            "会前速览\n- 标题：{}\n- 时间：{} → {}\n- 建议：先确认会议要解决什么，准备开场结论。\n- 需要补充：参会人意图、材料。",
            event.title, event.start, event.end
        ),
    };
    services::attach_meeting_case(event.id, event.title, prep)
}

async fn prepare_meeting_inner(
    state: &AppState,
    provider: &str,
    model: Option<&str>,
    event: &CalendarEvent,
) -> Result<String, String> {
    let preset = find_provider(provider).ok_or("provider 不存在")?;
    let api_key = secrets::get_key(provider)?.ok_or("未配置 Key")?;
    let model = model
        .map(|s| s.to_string())
        .unwrap_or_else(|| preset.default_model.to_string());
    let venue = event
        .meeting_url
        .as_ref()
        .or(event.location.as_ref())
        .map(|s| s.as_str())
        .unwrap_or("无");
    let attendees = if event.attendees.is_empty() {
        "无".to_string()
    } else {
        event.attendees.join("、")
    };
    // 战场 + 参会人模糊匹配本地人物/关系/开放事情
    let local_ctx = services::meeting_prep_local_context(&event.attendees, &event.title);
    let user_prompt = format!(
        "{local_ctx}\n\n会议信息：\n- 标题：{}\n- 时间：{} 至 {}\n- 参会人：{}\n- 地点/链接：{}\n\n请基于方法论与上方本地上下文生成会前准备卡片；点名权力结构与待确认事项；勿编造未给事实。",
        event.title, event.start, event.end, attendees, venue
    );
    let req = CanonicalRequest {
        base_url: preset.base_url.to_string(),
        api_key,
        model,
        messages: vec![Message::user(user_prompt)],
        system_prompt: Some(llm::skills::system_prompt_for_meeting_prep()),
        temperature: Some(0.7),
        max_tokens: Some(4096),
        tools: None,
        tool_choice: None,
    };
    llm::openai_compat::chat(&state.http, req).await
}

// ── IM connector (authorize + ingest) ────────────────────────────

#[tauri::command]
pub fn im_status() -> Result<crate::im::ImStatus, String> {
    crate::im::status()
}

#[tauri::command]
pub fn im_set_enabled(enabled: bool) -> Result<crate::domain::ImSettings, String> {
    crate::im::set_enabled(enabled)
}

#[tauri::command]
pub fn im_save_token(adapter: String, token: String) -> Result<(), String> {
    crate::im::save_token(&adapter, &token)
}

#[tauri::command]
pub fn im_clear_token(adapter: String) -> Result<(), String> {
    crate::im::clear_token(&adapter)
}

#[tauri::command]
pub fn im_ingest_forward(case_id: Option<String>, text: String) -> Result<Case, String> {
    crate::im::ingest_forward_text(case_id.as_deref(), &text)
}

#[tauri::command]
pub fn im_ingest_telegram_json(case_id: Option<String>, updates_json: String) -> Result<Case, String> {
    crate::im::ingest_telegram_updates_json(case_id.as_deref(), &updates_json)
}

#[tauri::command]
pub fn im_set_adapter(adapter: String) -> Result<crate::domain::ImSettings, String> {
    crate::im::set_adapter(&adapter)
}

#[tauri::command]
pub fn im_save_feishu_creds(app_id: String, app_secret: String) -> Result<(), String> {
    crate::im::save_feishu_creds(&app_id, &app_secret)
}

#[tauri::command]
pub fn im_ingest_feishu_json(case_id: Option<String>, event_json: String) -> Result<Case, String> {
    crate::im::ingest_feishu_event_json(case_id.as_deref(), &event_json)
}

#[tauri::command]
pub async fn im_probe_feishu(state: State<'_, AppState>) -> Result<String, String> {
    crate::im::probe_feishu_connection(&state.http).await
}

#[tauri::command]
pub fn im_save_slack_creds(bot_token: String, app_token: Option<String>) -> Result<(), String> {
    crate::im::save_slack_creds(&bot_token, app_token.as_deref())
}

#[tauri::command]
pub fn im_ingest_slack_json(case_id: Option<String>, event_json: String) -> Result<Case, String> {
    crate::im::ingest_slack_event_json(case_id.as_deref(), &event_json)
}

#[tauri::command]
pub async fn im_probe_slack(state: State<'_, AppState>) -> Result<String, String> {
    crate::im::probe_slack_connection(&state.http).await
}

#[tauri::command]
pub fn im_daemon_set(wanted: bool) -> Result<crate::im::DaemonStatus, String> {
    crate::im::daemon_set_wanted(wanted)
}

#[tauri::command]
pub fn im_daemon_status() -> Result<crate::im::DaemonStatus, String> {
    crate::im::daemon_status()
}

#[tauri::command]
pub fn im_daemon_tick() -> Result<crate::im::DaemonTickResult, String> {
    // 真拉取（Telegram getUpdates 等），非空心跳
    crate::im::tick_resident()
}

#[tauri::command]
pub fn build_share_h5_link(share_id: String) -> Result<String, String> {
    services::build_share_h5_link(&share_id)
}

// ── OCR ──────────────────────────────────────────────────────────

#[tauri::command]
pub async fn ocr_image_to_case(
    state: State<'_, AppState>,
    case_id: String,
    image_base64: String,
    source: Option<String>,
    provider: Option<String>,
    model: Option<String>,
) -> Result<Case, String> {
    crate::ocr::ocr_base64_to_case_smart(
        &state,
        &case_id,
        &image_base64,
        source.as_deref().unwrap_or("image"),
        provider,
        model,
    )
    .await
}

// ── 数据备份 / 桌面壳 ──────────────────────────────────────────

/// 导出本地全库 JSON（不含钥匙串 API Key）
#[tauri::command]
pub fn export_app_data() -> Result<String, String> {
    services::export_app_data_json()
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopShellStatus {
    pub tray_shipped: bool,
    pub tray_note: String,
    pub autostart_supported: bool,
    pub autostart_enabled: Option<bool>,
    pub autostart_note: String,
}

/// 托盘 / 开机自启状态（不可用时诚实说明）
#[tauri::command]
pub fn desktop_shell_status(app: tauri::AppHandle) -> DesktopShellStatus {
    use tauri_plugin_autostart::ManagerExt;
    let (autostart_supported, autostart_enabled, autostart_note) = match app.autolaunch().is_enabled()
    {
        Ok(on) => (
            true,
            Some(on),
            if on {
                "开机自启已开启（LaunchAgent）".to_string()
            } else {
                "开机自启已关闭，可在设置中开启".to_string()
            },
        ),
        Err(e) => (
            false,
            None,
            format!("开机自启暂不可用：{e}。可稍后在本机重试"),
        ),
    };
    DesktopShellStatus {
        tray_shipped: true,
        tray_note: "菜单栏托盘 · 最小化/关闭主窗 → 桌宠".into(),
        autostart_supported,
        autostart_enabled,
        autostart_note,
    }
}

#[tauri::command]
pub fn desktop_autostart_set(app: tauri::AppHandle, enabled: bool) -> Result<DesktopShellStatus, String> {
    use tauri_plugin_autostart::ManagerExt;
    let al = app.autolaunch();
    if enabled {
        al.enable()
            .map_err(|e| format!("开启开机自启失败: {e}"))?;
    } else {
        al.disable()
            .map_err(|e| format!("关闭开机自启失败: {e}"))?;
    }
    Ok(desktop_shell_status(app))
}

/// 主窗 → 桌宠：隐藏主窗，显示右下角桌宠（紧凑态）
#[tauri::command]
pub fn desktop_hide_to_pet(app: tauri::AppHandle) -> Result<(), String> {
    desktop_show_pet_inner(&app, true)
}

/// 桌宠 → 主窗（尽量可靠：解最小化 / 显示 / 置前）
#[tauri::command]
pub fn desktop_show_main(app: tauri::AppHandle) -> Result<(), String> {
    desktop_show_main_inner(&app)
}

pub fn desktop_show_main_inner(app: &tauri::AppHandle) -> Result<(), String> {
    use tauri::Manager;
    // 先收起桌宠，避免挡主窗
    if let Some(pet) = app.get_webview_window("pet") {
        let _ = pet.hide();
    }
    let main = app
        .get_webview_window("main")
        .ok_or_else(|| "主窗口未找到".to_string())?;
    // 若之前是最小化到桌宠，主窗可能仍是 minimized + hidden
    let _ = main.unminimize();
    let _ = main.show();
    let _ = main.set_focus();
    // 再催一次 focus（部分 macOS 会话第一次会丢）
    let _ = main.set_focus();
    Ok(())
}

/// 仅显示桌宠（可不隐藏主窗；默认用于托盘）
#[tauri::command]
pub fn desktop_show_pet(app: tauri::AppHandle) -> Result<(), String> {
    desktop_show_pet_inner(&app, false)
}

/// 桌宠窗口模式：compact = 仅圆头；open = 圆头 + 漫画对话框
#[tauri::command]
pub fn desktop_pet_set_mode(app: tauri::AppHandle, mode: String) -> Result<(), String> {
    desktop_pet_set_mode_inner(&app, mode.trim())
}

const PET_COMPACT_W: f64 = 110.0;
const PET_COMPACT_H: f64 = 110.0;
const PET_OPEN_W: f64 = 420.0;
const PET_OPEN_H: f64 = 500.0;
const PET_AVATAR: f64 = 84.0;
const PET_PAD: f64 = 10.0;

pub fn desktop_pet_set_mode_inner(app: &tauri::AppHandle, mode: &str) -> Result<(), String> {
    use tauri::{LogicalPosition, LogicalSize, Manager};
    let pet = app
        .get_webview_window("pet")
        .ok_or_else(|| "桌宠窗口未创建".to_string())?;

    let scale = pet.scale_factor().unwrap_or(1.0);
    let outer = pet
        .outer_position()
        .map_err(|e| format!("读桌宠位置失败: {e}"))?;
    let size = pet
        .outer_size()
        .map_err(|e| format!("读桌宠尺寸失败: {e}"))?;

    let lx = outer.x as f64 / scale;
    let ly = outer.y as f64 / scale;
    let lw = size.width as f64 / scale;
    let lh = size.height as f64 / scale;

    // 圆头锚定在窗口右下角：展开/收起时保持头像屏幕坐标
    let avatar_sx = lx + lw - PET_PAD - PET_AVATAR;
    let avatar_sy = ly + lh - PET_PAD - PET_AVATAR;

    let open = mode == "open" || mode == "panel";
    let (nw, nh) = if open {
        (PET_OPEN_W, PET_OPEN_H)
    } else {
        (PET_COMPACT_W, PET_COMPACT_H)
    };

    // 允许改尺寸（tauri.conf 中 resizable=true）
    pet.set_size(LogicalSize::new(nw, nh))
        .map_err(|e| format!("桌宠改尺寸失败: {e}"))?;

    let nx = avatar_sx - (nw - PET_PAD - PET_AVATAR);
    let ny = avatar_sy - (nh - PET_PAD - PET_AVATAR);
    let nx = nx.max(8.0);
    let ny = ny.max(8.0);
    pet.set_position(LogicalPosition::new(nx, ny))
        .map_err(|e| format!("桌宠改位置失败: {e}"))?;

    let _ = pet.set_always_on_top(true);
    let _ = pet.show();
    if open {
        let _ = pet.set_focus();
    }
    Ok(())
}

pub fn desktop_show_pet_inner(app: &tauri::AppHandle, hide_main: bool) -> Result<(), String> {
    use tauri::{LogicalPosition, LogicalSize, Manager};
    if hide_main {
        if let Some(main) = app.get_webview_window("main") {
            let _ = main.hide();
        }
    }
    let pet = app
        .get_webview_window("pet")
        .ok_or_else(|| "桌宠窗口未创建".to_string())?;

    let was_visible = pet.is_visible().unwrap_or(false);
    let scale = pet.scale_factor().unwrap_or(1.0);
    let prev_outer = pet.outer_position().ok();
    let prev_size = pet.outer_size().ok();

    // 强制紧凑态
    pet.set_size(LogicalSize::new(PET_COMPACT_W, PET_COMPACT_H))
        .map_err(|e| format!("桌宠紧凑尺寸失败: {e}"))?;

    if was_visible {
        // 已显示过：只缩尺寸，按右下圆头锚定，保留用户拖过的位置
        if let (Some(outer), Some(size)) = (prev_outer, prev_size) {
            let lx = outer.x as f64 / scale;
            let ly = outer.y as f64 / scale;
            let lw = size.width as f64 / scale;
            let lh = size.height as f64 / scale;
            let avatar_sx = lx + lw - PET_PAD - PET_AVATAR;
            let avatar_sy = ly + lh - PET_PAD - PET_AVATAR;
            let nx = (avatar_sx - (PET_COMPACT_W - PET_PAD - PET_AVATAR)).max(8.0);
            let ny = (avatar_sy - (PET_COMPACT_H - PET_PAD - PET_AVATAR)).max(8.0);
            let _ = pet.set_position(LogicalPosition::new(nx, ny));
        }
    } else if let Ok(Some(m)) = app.primary_monitor() {
        // 首次出现：默认右下角一次
        let size = m.size();
        let mscale = m.scale_factor();
        let w = size.width as f64 / mscale;
        let h = size.height as f64 / mscale;
        let _ = pet.set_position(LogicalPosition::new(w - 140.0, h - 180.0));
    }
    let _ = pet.set_always_on_top(true);
    let _ = pet.show();
    Ok(())
}
