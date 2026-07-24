//! Case pipeline orchestration (domain + store + optional LLM).
//! Testable with temp Store and offline parse path.

use crate::domain::{
    abandon_case, add_material, apply_fact_updates, apply_reply_revision, build_share_from_case,
    build_today_dashboard, edit_speech, extract_sensitive_tokens, group_cases, list_today_cases,
    mark_sent, new_draft, resolve_case, restore_speech_from_history, set_goal, Advice, AppData,
    Case, CaseGroups, CaseStatus, CaseSummary, EgressAuditEntry, EntityEnrichment, Fact, Material,
    Person, PersonCandidate, PersonDetail, PersonEnrichItem, Project, ProjectDetail,
    ProjectEnrichItem, ResolveAnswers, ShareSnapshot, ShareTier, TodayDashboard, WorldProfile,
};
use crate::llm::{self, case_prompts, parse, skills, CanonicalRequest, Message};
use crate::state::AppState;
use crate::store::Store;
use uuid::Uuid;

pub fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339()
}

pub fn new_id(prefix: &str) -> String {
    format!("{prefix}-{}", Uuid::new_v4())
}

pub fn with_store<F, T>(f: F) -> Result<T, String>
where
    F: FnOnce(&Store, &mut AppData) -> Result<T, String>,
{
    let store = Store::default_from_env()?;
    let mut data = store.load()?;
    let out = f(&store, &mut data)?;
    store.save(&data)?;
    Ok(out)
}

pub fn get_world() -> Result<WorldProfile, String> {
    let store = Store::default_from_env()?;
    Ok(store.load()?.world)
}

pub fn save_world(world: WorldProfile) -> Result<WorldProfile, String> {
    with_store(|_, data| {
        data.world = world.clone();
        Ok(world)
    })
}

/// LLM user 提示中的语气行；空 tone 不注入。
pub fn tone_preference_line(tone: &str) -> Option<String> {
    let t = tone.trim();
    if t.is_empty() {
        None
    } else {
        Some(format!("语气偏好：{t}"))
    }
}

/// 离线话术按任意非空风格调性加前缀（不锁死结论，仅调口吻）。
pub fn apply_speech_tone(speech: &str, tone: &str) -> String {
    let t = tone.trim();
    if t.is_empty() {
        return speech.to_string();
    }
    match t {
        "温和" => format!("想跟您商量一下：{speech}"),
        "直率" => format!("直接说：{speech}"),
        "毒蛇" => format!("扎心一句：{speech}"),
        "不耐烦" => format!("说重点：{speech}"),
        "阴阳怪气" => format!("挺好的——{speech}"),
        "鸡汤战士" => format!("你行的！{speech}"),
        "律师附体" => format!("先对齐前提：{speech}"),
        "损友" => format!("损你一句再说正事：{speech}"),
        other => format!("【{other}】{speech}"),
    }
}

pub fn list_cases() -> Result<Vec<Case>, String> {
    let store = Store::default_from_env()?;
    Ok(store.load()?.cases)
}

pub fn get_case(id: &str) -> Result<Case, String> {
    let store = Store::default_from_env()?;
    store
        .load()?
        .cases
        .into_iter()
        .find(|c| c.id == id)
        .ok_or_else(|| format!("case not found: {id}"))
}

pub fn upsert_case(case: Case) -> Result<Case, String> {
    with_store(|_, data| {
        if let Some(slot) = data.cases.iter_mut().find(|c| c.id == case.id) {
            *slot = case.clone();
        } else {
            data.cases.push(case.clone());
        }
        Ok(case)
    })
}

pub fn list_persons() -> Result<Vec<Person>, String> {
    Ok(Store::default_from_env()?.load()?.persons)
}

pub fn list_projects() -> Result<Vec<Project>, String> {
    Ok(Store::default_from_env()?.load()?.projects)
}

pub fn list_ideas() -> Result<Vec<crate::domain::Idea>, String> {
    Ok(Store::default_from_env()?.load()?.ideas)
}

pub fn list_today() -> Result<Vec<Case>, String> {
    let data = Store::default_from_env()?.load()?;
    Ok(list_today_cases(&data.cases, 3))
}

pub fn get_today_dashboard() -> Result<TodayDashboard, String> {
    let data = Store::default_from_env()?.load()?;
    Ok(build_today_dashboard(
        &data.cases,
        &data.ideas,
        &data.projects,
        3,
    ))
}

/// Build world+persons+projects context snippet for LLM prompts.
pub fn entity_context_blob() -> String {
    entity_signals_global().to_prompt_blob()
}

/// 全局实体信号（无 case 优先）
pub fn entity_signals_global() -> skills::EntitySignals {
    let Ok(data) = Store::default_from_env().and_then(|s| s.load()) else {
        return skills::EntitySignals::default();
    };
    skills::EntitySignals::from_store(&data.world, &data.persons, &data.projects, &[], &[])
}

/// 当前事情优先挂接的人物/项目，再补全局
pub fn entity_signals_for_case(case: &Case) -> skills::EntitySignals {
    let Ok(data) = Store::default_from_env().and_then(|s| s.load()) else {
        return skills::EntitySignals::default();
    };
    skills::EntitySignals::from_store(
        &data.world,
        &data.persons,
        &data.projects,
        &case.person_ids,
        &case.project_ids,
    )
}

/// 关联历史条数上限（同人物/同项目其它 Case）
pub const RELATED_HISTORY_N: usize = 5;

/// 纯函数：选与当前 Case 共享人物或项目的其它事情，按 updated_at 新→旧，最多 n 条。
pub fn select_related_cases<'a>(
    current: &Case,
    all: &'a [Case],
    n: usize,
) -> Vec<&'a Case> {
    if n == 0 {
        return vec![];
    }
    if current.person_ids.is_empty() && current.project_ids.is_empty() {
        return vec![];
    }
    let mut related: Vec<&Case> = all
        .iter()
        .filter(|c| c.id != current.id)
        .filter(|c| {
            c.person_ids.iter().any(|id| current.person_ids.contains(id))
                || c.project_ids
                    .iter()
                    .any(|id| current.project_ids.contains(id))
        })
        .collect();
    related.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    related.truncate(n);
    related
}

/// 格式化为 prompt 段落；无关联时返回空串（不塞库）。
pub fn format_related_history(related: &[&Case]) -> String {
    if related.is_empty() {
        return String::new();
    }
    let mut lines = vec!["【关联历史事情】（同人物/同项目，最近）".to_string()];
    for c in related {
        let goal = if c.goal.trim().is_empty() {
            "—"
        } else {
            c.goal.trim()
        };
        let goal_short: String = goal.chars().take(40).collect();
        let status = format!("{:?}", c.status).to_lowercase();
        lines.push(format!(
            "- {} · 状态:{} · 目标:{}",
            if c.title.trim().is_empty() {
                "未命名"
            } else {
                c.title.trim()
            },
            status,
            goal_short
        ));
    }
    lines.join("\n")
}

/// 从 store 取关联历史摘要（shipped 入口，analyze/advice 共用）。
pub fn related_history_blob_for_case(case: &Case) -> String {
    let Ok(data) = Store::default_from_env().and_then(|s| s.load()) else {
        return String::new();
    };
    let related = select_related_cases(case, &data.cases, RELATED_HISTORY_N);
    format_related_history(&related)
}

/// 战场/人物/项目 + 关联历史，拼成 LLM user 前缀。
pub fn case_llm_context_blob(case: &Case) -> String {
    let base = entity_signals_for_case(case).to_prompt_blob();
    let hist = related_history_blob_for_case(case);
    if hist.is_empty() {
        base
    } else if base.is_empty() {
        hist
    } else {
        format!("{base}\n\n{hist}")
    }
}

/// 离线兜底技能（无 Key 时）；有 Key 时由 LLM Tool `load_skills` 多轮选择。
pub fn offline_skills_for_case(_case: &Case) -> Vec<&'static skills::SkillCard> {
    skills::offline_default_skills()
}

pub fn list_case_groups() -> Result<CaseGroups, String> {
    let data = Store::default_from_env()?.load()?;
    Ok(group_cases(&data.cases, 20))
}

/// 手动记一件事（不强制立刻拆局）
pub fn create_manual_case(
    title: String,
    goal: String,
    user_notes: String,
    input: String,
) -> Result<Case, String> {
    let now = now_iso();
    let body = if input.trim().is_empty() {
        user_notes.clone()
    } else {
        input
    };
    let mut case = new_draft(&new_id("case"), &body, &now);
    if !title.trim().is_empty() {
        case.title = title.trim().to_string();
    }
    case.goal = goal.trim().to_string();
    case.user_notes = user_notes.trim().to_string();
    case.status = if case.goal.is_empty() {
        CaseStatus::Draft
    } else {
        CaseStatus::NeedAction
    };
    case.pipeline_note = "手动创建 · 可随时拆局或挂人物/项目".into();
    upsert_case(case)
}

pub fn set_case_user_notes(case_id: &str, notes: String) -> Result<Case, String> {
    with_store(|_, data| {
        let case = data
            .cases
            .iter_mut()
            .find(|c| c.id == case_id)
            .ok_or_else(|| format!("case not found: {case_id}"))?;
        case.user_notes = notes.trim().to_string();
        case.updated_at = now_iso();
        Ok(case.clone())
    })
}

pub fn create_person_manual(
    name: String,
    role_hint: String,
    how_to_work: String,
    cares_about: String,
    notes: String,
) -> Result<Person, String> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("人物姓名不能为空".into());
    }
    with_store(|_, data| {
        if data.persons.iter().any(|p| p.name == name) {
            return Err(format!("已存在同名人物：{name}"));
        }
        let now = now_iso();
        let mut p = Person::new(&new_id("person"), &name, &role_hint, &notes, &now);
        p.how_to_work = how_to_work.trim().to_string();
        p.cares_about = cares_about.trim().to_string();
        if !notes.trim().is_empty() {
            p.append_update(&format!("手动创建：{}", notes.trim()), &now);
        } else {
            p.append_update("手动创建人物", &now);
        }
        data.persons.push(p.clone());
        Ok(p)
    })
}

pub fn create_project_manual(
    name: String,
    goal: String,
    risks: Vec<String>,
    blockers: Vec<String>,
    decisions: Vec<String>,
) -> Result<Project, String> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("项目名不能为空".into());
    }
    with_store(|_, data| {
        if data.projects.iter().any(|p| p.name == name) {
            return Err(format!("已存在同名项目：{name}"));
        }
        let now = now_iso();
        let mut p = Project::new(&new_id("project"), &name, goal.trim(), &now);
        p.risks = risks.into_iter().filter(|s| !s.trim().is_empty()).collect();
        p.blockers = blockers.into_iter().filter(|s| !s.trim().is_empty()).collect();
        p.decisions = decisions.into_iter().filter(|s| !s.trim().is_empty()).collect();
        data.projects.push(p.clone());
        Ok(p)
    })
}

pub fn delete_person(person_id: &str) -> Result<(), String> {
    with_store(|_, data| {
        let before = data.persons.len();
        data.persons.retain(|p| p.id != person_id);
        if data.persons.len() == before {
            return Err(format!("person not found: {person_id}"));
        }
        for c in data.cases.iter_mut() {
            c.person_ids.retain(|id| id != person_id);
        }
        Ok(())
    })
}

pub fn delete_project(project_id: &str) -> Result<(), String> {
    with_store(|_, data| {
        let before = data.projects.len();
        data.projects.retain(|p| p.id != project_id);
        if data.projects.len() == before {
            return Err(format!("project not found: {project_id}"));
        }
        for c in data.cases.iter_mut() {
            c.project_ids.retain(|id| id != project_id);
        }
        Ok(())
    })
}

pub fn unlink_person_from_case(case_id: &str, person_id: &str) -> Result<Case, String> {
    with_store(|_, data| {
        let now = now_iso();
        if let Some(p) = data.persons.iter_mut().find(|p| p.id == person_id) {
            p.case_ids.retain(|id| id != case_id);
            p.updated_at = now.clone();
        }
        let case = data
            .cases
            .iter_mut()
            .find(|c| c.id == case_id)
            .ok_or_else(|| format!("case not found: {case_id}"))?;
        case.person_ids.retain(|id| id != person_id);
        case.updated_at = now;
        Ok(case.clone())
    })
}

pub fn unlink_project_from_case(case_id: &str, project_id: &str) -> Result<Case, String> {
    with_store(|_, data| {
        let now = now_iso();
        if let Some(p) = data.projects.iter_mut().find(|p| p.id == project_id) {
            p.case_ids.retain(|id| id != case_id);
            p.updated_at = now.clone();
        }
        let case = data
            .cases
            .iter_mut()
            .find(|c| c.id == case_id)
            .ok_or_else(|| format!("case not found: {case_id}"))?;
        case.project_ids.retain(|id| id != project_id);
        case.updated_at = now;
        Ok(case.clone())
    })
}

/// Suggest person/project updates from a case (LLM or offline). Does not write until apply.
pub async fn suggest_entity_enrichment(
    state: &AppState,
    case_id: &str,
    provider: Option<String>,
    model: Option<String>,
) -> Result<EntityEnrichment, String> {
    let case = get_case(case_id)?;
    let mats: Vec<String> = case.materials.iter().map(|m| m.raw.clone()).collect();
    let ctx = entity_context_blob();
    let user = format!(
        "{ctx}\n\n当前事情标题：{}\n目标：{}\n用户判断：{}\n输入：{}\n材料：\n{}",
        case.title,
        case.goal,
        case.user_notes,
        case.input,
        mats.join("\n---\n")
    );
    match llm::structured::resolve_endpoint(provider.as_deref(), model.as_deref()) {
        Ok(endpoint) => {
            match llm::structured::chat_structured(
                &state.http,
                &endpoint,
                &case_prompts::system_entity_enrich(),
                &user,
                0.3,
                2048,
                parse::parse_entity_enrichment_json,
            )
            .await
            {
                Ok((e, _)) => Ok(e),
                Err(_) => Ok(parse::offline_entity_enrichment(
                    &case.input,
                    &case.goal,
                    &mats,
                )),
            }
        }
        Err(_) => Ok(parse::offline_entity_enrichment(
            &case.input,
            &case.goal,
            &mats,
        )),
    }
}

/// Apply enrichment: create/update persons & projects and wire links.
pub fn apply_entity_enrichment(
    case_id: &str,
    enrich: EntityEnrichment,
) -> Result<(Case, EntityEnrichment), String> {
    with_store(|_, data| {
        let now = now_iso();
        if !data.cases.iter().any(|c| c.id == case_id) {
            return Err(format!("case not found: {case_id}"));
        }
        if !enrich.case_user_notes.trim().is_empty() {
            if let Some(c) = data.cases.iter_mut().find(|c| c.id == case_id) {
                if c.user_notes.trim().is_empty() {
                    c.user_notes = enrich.case_user_notes.trim().to_string();
                } else if !c.user_notes.contains(enrich.case_user_notes.trim()) {
                    c.user_notes = format!(
                        "{}\n——\n{}",
                        c.user_notes.trim(),
                        enrich.case_user_notes.trim()
                    );
                }
                c.updated_at = now.clone();
            }
        }

        for item in &enrich.persons {
            let name = item.name.trim();
            if name.is_empty() {
                continue;
            }
            let person_id = if let Some(p) = data.persons.iter_mut().find(|p| p.name == name) {
                if !item.role_hint.is_empty() && p.role_hint.is_empty() {
                    p.role_hint = item.role_hint.clone();
                }
                if !item.how_to_work.is_empty() {
                    p.how_to_work = item.how_to_work.clone();
                }
                if !item.cares_about.is_empty() {
                    p.cares_about = item.cares_about.clone();
                }
                if !item.notes.is_empty() {
                    p.notes = format!("{}\n{}", p.notes, item.notes).trim().to_string();
                    p.append_update(&format!("LLM/enrich：{}", item.notes), &now);
                } else {
                    p.append_update("LLM/enrich：更新画像", &now);
                }
                if item.link {
                    p.link_case(case_id, &now);
                }
                p.id.clone()
            } else {
                let mut p = Person::new(
                    &new_id("person"),
                    name,
                    &item.role_hint,
                    &item.notes,
                    &now,
                );
                p.how_to_work = item.how_to_work.clone();
                p.cares_about = item.cares_about.clone();
                p.append_update("LLM/enrich：新建人物", &now);
                if item.link {
                    p.link_case(case_id, &now);
                }
                let id = p.id.clone();
                data.persons.push(p);
                id
            };
            if item.link {
                if let Some(c) = data.cases.iter_mut().find(|c| c.id == case_id) {
                    if !c.person_ids.contains(&person_id) {
                        c.person_ids.push(person_id);
                    }
                    c.updated_at = now.clone();
                }
            }
        }

        for item in &enrich.projects {
            let name = item.name.trim();
            if name.is_empty() {
                continue;
            }
            let project_id = if let Some(p) = data.projects.iter_mut().find(|p| p.name == name) {
                if !item.goal_one_liner.is_empty() && p.goal_one_liner.is_empty() {
                    p.goal_one_liner = item.goal_one_liner.clone();
                }
                for r in &item.risks {
                    p.add_risk(r, &now);
                }
                for b in &item.blockers {
                    if !b.trim().is_empty() && !p.blockers.iter().any(|x| x == b) {
                        p.blockers.push(b.clone());
                    }
                }
                p.updated_at = now.clone();
                if item.link {
                    p.link_case(case_id, &now);
                }
                p.id.clone()
            } else {
                let mut p = Project::new(&new_id("project"), name, &item.goal_one_liner, &now);
                p.risks = item.risks.clone();
                p.blockers = item.blockers.clone();
                if item.link {
                    p.link_case(case_id, &now);
                }
                let id = p.id.clone();
                data.projects.push(p);
                id
            };
            if item.link {
                if let Some(c) = data.cases.iter_mut().find(|c| c.id == case_id) {
                    if !c.project_ids.contains(&project_id) {
                        c.project_ids.push(project_id);
                    }
                    c.updated_at = now.clone();
                }
            }
        }

        // 清理已采纳同名候选，避免「待确认人物」残留
        if let Some(c) = data.cases.iter_mut().find(|c| c.id == case_id) {
            let applied_names: Vec<String> = enrich
                .persons
                .iter()
                .map(|p| p.name.trim().to_string())
                .filter(|n| !n.is_empty())
                .collect();
            c.person_candidates
                .retain(|cand| !applied_names.iter().any(|n| n == &cand.name));
            c.pipeline_note = if enrich.summary.is_empty() {
                format!(
                    "已应用人物/项目更新（+{}人 +{}项）",
                    enrich.persons.len(),
                    enrich.projects.len()
                )
            } else {
                format!("已应用实体更新：{}", enrich.summary)
            };
            c.updated_at = now;
        }

        let case = data
            .cases
            .iter()
            .find(|c| c.id == case_id)
            .cloned()
            .ok_or_else(|| format!("case not found: {case_id}"))?;
        Ok((case, enrich))
    })
}

pub fn create_rescue_case(input: String, materials: Vec<Material>, chip: Option<String>) -> Result<Case, String> {
    let now = now_iso();
    let mut text = input;
    if let Some(c) = chip {
        if !c.is_empty() {
            text = if text.is_empty() {
                c
            } else {
                format!("[{c}] {text}")
            };
        }
    }
    let mut case = new_draft(&new_id("case"), &text, &now);
    case.materials = materials;
    upsert_case(case)
}

/// Prefer LLM when key present; else offline structured path (usable without key).
pub async fn analyze_case(
    state: &AppState,
    case_id: &str,
    provider: Option<String>,
    model: Option<String>,
) -> Result<Case, String> {
    let mut case = get_case(case_id)?;
    let now = now_iso();
    case.status = CaseStatus::Analyzing;
    case.updated_at = now.clone();
    case.pipeline_note = "拆局中…".into();
    upsert_case(case.clone())?;

    let mats: Vec<String> = case.materials.iter().map(|m| m.raw.clone()).collect();
    let (analysis, note) =
        match try_llm_analysis(state, provider.as_deref(), model.as_deref(), &case, &mats).await {
            Ok((a, note)) => (a, note),
            Err(e) => {
                let offline = parse::offline_analyze(&case.input, &mats);
                let skill_note = skills::route_summary(&offline_skills_for_case(&case));
                (
                    offline,
                    format!(
                        "{skill_note} · 离线拆局（云端未用上）：{}",
                        shorten_err(&e)
                    ),
                )
            }
        };

    case.title = analysis.title;
    case.facts = analysis.facts;
    case.needs_intent = analysis.needs_intent;
    case.intent_options = analysis.intent_options;
    if !analysis.draft_goal.is_empty() {
        case.goal = analysis.draft_goal;
    }
    case.status = if analysis.needs_intent && case.goal.is_empty() {
        CaseStatus::NeedIntent
    } else if case.facts.iter().any(|f| f.status == "missing") {
        CaseStatus::NeedInput
    } else {
        CaseStatus::NeedAction
    };
    if case.status == CaseStatus::NeedAction && case.goal.is_empty() {
        case.goal = "把眼前这事推进到可执行的下一步".into();
    }
    case.pipeline_note = note;
    case.updated_at = now_iso();
    upsert_case(case)
}

async fn try_llm_analysis(
    state: &AppState,
    provider: Option<&str>,
    model: Option<&str>,
    case: &Case,
    mats: &[String],
) -> Result<(parse::AnalysisResult, String), String> {
    let endpoint = llm::structured::resolve_endpoint(provider, model)?;
    let ctx = case_llm_context_blob(case);
    let user = format!(
        "{ctx}\n\n破事：\n{}\n用户判断：{}\n材料：\n{}",
        case.input,
        case.user_notes,
        mats.join("\n---\n")
    );
    let tool_ctx = llm::entity_tools::ToolContext {
        case_id: Some(case.id.clone()),
        allow_writes: true,
    };
    let (analysis, note, _loaded) = llm::structured::chat_structured_with_tools(
        &state.http,
        &endpoint,
        "本任务是「拆局」：先 load_skills；若文中出现人物/项目可 create/link；最后输出拆局 JSON（title/facts/needs_intent/intent_options/draft_goal）。",
        &case_prompts::format_analyze(),
        &user,
        0.25,
        4096,
        &tool_ctx,
        parse::parse_analysis_json,
    )
    .await?;
    let _ = record_egress_audit(
        "analyze",
        Some(&case.id),
        &endpoint.provider_id,
        &endpoint.model,
        &user,
    );
    Ok((analysis, note))
}

pub async fn generate_advice(
    state: &AppState,
    case_id: &str,
    goal: Option<String>,
    provider: Option<String>,
    model: Option<String>,
) -> Result<Case, String> {
    let mut case = get_case(case_id)?;
    if let Some(g) = goal {
        if !g.trim().is_empty() {
            case.goal = g;
        }
    }
    if case.goal.trim().is_empty() {
        return Err("请先确认意图/目标".into());
    }
    let tone = get_world().ok().map(|w| w.tone).unwrap_or_default();
    let (advice, note) =
        match try_llm_advice(state, provider.as_deref(), model.as_deref(), &case, &tone).await
        {
            Ok(pair) => pair,
            Err(e) => {
                let selected = offline_skills_for_case(&case);
                let skill_note = skills::route_summary(&selected);
                let mut a = skills::offline_advice_from_skills(&case.goal, &case.input, &selected);
                a.speech = apply_speech_tone(&a.speech, &tone);
                (
                    a,
                    format!(
                        "{skill_note} · 离线方案（云端未用上）：{}",
                        shorten_err(&e)
                    ),
                )
            }
        };
    case.advice = advice;
    case.needs_intent = false;
    case.status = CaseStatus::NeedAction;
    case.pipeline_note = note;
    case.updated_at = now_iso();
    upsert_case(case)
}

async fn try_llm_advice(
    state: &AppState,
    provider: Option<&str>,
    model: Option<&str>,
    case: &Case,
    tone: &str,
) -> Result<(Advice, String), String> {
    let endpoint = llm::structured::resolve_endpoint(provider, model)?;
    let facts = case
        .facts
        .iter()
        .map(|f| format!("[{}] {}", f.status, f.text))
        .collect::<Vec<_>>()
        .join("\n");
    let tone_line = tone_preference_line(tone)
        .map(|s| format!("\n{s}"))
        .unwrap_or_default();
    let ctx = case_llm_context_blob(case);
    let user = format!(
        "{ctx}\n\n目标：{}\n输入：{}\n用户判断：{}\n事实：\n{}{}",
        case.goal, case.input, case.user_notes, facts, tone_line
    );
    let tool_ctx = llm::entity_tools::ToolContext {
        case_id: Some(case.id.clone()),
        allow_writes: true,
    };
    let (advice, note, _loaded) = llm::structured::chat_structured_with_tools(
        &state.http,
        &endpoint,
        "本任务是「给方案」：先 load_skills；可按需 list/create/link 人物项目；最后输出 judge/speech/steps/branches/caution JSON。",
        &case_prompts::format_advice(),
        &user,
        0.4,
        4096,
        &tool_ctx,
        parse::parse_advice_json,
    )
    .await?;
    let _ = record_egress_audit(
        "advice",
        Some(&case.id),
        &endpoint.provider_id,
        &endpoint.model,
        &user,
    );
    Ok((advice, note))
}

fn shorten_err(e: &str) -> String {
    let line = e.lines().next().unwrap_or(e);
    let t: String = line.chars().take(160).collect();
    if line.chars().count() > 160 {
        format!("{t}…")
    } else {
        t
    }
}

pub async fn rewrite_speech(
    state: &AppState,
    case_id: &str,
    style: String,
    provider: Option<String>,
    model: Option<String>,
) -> Result<Case, String> {
    let mut case = get_case(case_id)?;
    if case.advice.speech.is_empty() {
        return Err("尚无话术可改写".into());
    }
    let new_speech = match try_llm_rewrite(
        state,
        provider.as_deref(),
        model.as_deref(),
        &case.advice.speech,
        &style,
    )
    .await
    {
        Ok(s) => s,
        Err(_) => parse::offline_rewrite_speech(&case.advice.speech, &style),
    };
    case.speech_history.push(crate::domain::SpeechHistoryItem {
        version: case.version,
        speech: case.advice.speech.clone(),
        at: case.updated_at.clone(),
    });
    case.advice.speech = new_speech;
    case.version = case.version.saturating_add(1);
    case.updated_at = now_iso();
    upsert_case(case)
}

async fn try_llm_rewrite(
    state: &AppState,
    provider: Option<&str>,
    model: Option<&str>,
    speech: &str,
    style: &str,
) -> Result<String, String> {
    let endpoint = llm::structured::resolve_endpoint(provider, model)?;
    let (speech_out, _note) = llm::structured::chat_structured(
        &state.http,
        &endpoint,
        &case_prompts::system_rewrite(style),
        speech,
        0.5,
        1024,
        |raw| {
            if let Ok(a) = parse::parse_advice_json(raw) {
                return Ok(a.speech);
            }
            let blob = parse::extract_json_blob(raw);
            let v: serde_json::Value =
                serde_json::from_str(blob).map_err(|e| format!("rewrite JSON: {e}"))?;
            v.get("speech")
                .and_then(|x| x.as_str())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .ok_or_else(|| "rewrite missing speech".into())
        },
    )
    .await?;
    Ok(speech_out)
}

pub fn mark_case_sent(case_id: &str) -> Result<Case, String> {
    with_store(|_, data| {
        let case = data
            .cases
            .iter_mut()
            .find(|c| c.id == case_id)
            .ok_or_else(|| format!("case not found: {case_id}"))?;
        mark_sent(case, &now_iso()).map_err(|e| e.to_string())?;
        Ok(case.clone())
    })
}

pub async fn revise_case_with_reply(
    state: &AppState,
    case_id: &str,
    reply: String,
    provider: Option<String>,
    model: Option<String>,
) -> Result<Case, String> {
    let mut case = get_case(case_id)?;
    let mat = Material {
        id: new_id("mat"),
        kind: "chat".into(),
        raw: format!("【对方回复】{reply}"),
        parsed: None,
        local_only: true,
    };
    case.materials.push(mat);
    let goal = case.goal.clone();
    let input = format!("{}\n对方回复：{reply}", case.input);
    let advice = match try_llm_advice_for_revise(
        state,
        provider.as_deref(),
        model.as_deref(),
        &goal,
        &input,
        &reply,
        &case,
    )
    .await
    {
        Ok((a, note)) => {
            case.pipeline_note = format!("{note} · 已根据新回复更新（目标未变）");
            a
        }
        Err(_) => {
            let selected = offline_skills_for_case(&case);
            let mut a = skills::offline_advice_from_skills(&goal, &input, &selected);
            a.judge = format!("已根据新回复更新（目标未变）：{}", a.judge);
            a.speech = format!(
                "收到。{}——基于你刚说的，我建议：{}",
                reply.chars().take(20).collect::<String>(),
                a.speech
            );
            case.pipeline_note = format!(
                "{} · 已根据新回复更新（目标未变·离线）",
                skills::route_summary(&selected)
            );
            a
        }
    };
    apply_reply_revision(&mut case, advice, &now_iso()).map_err(|e| e.to_string())?;
    upsert_case(case)
}

async fn try_llm_advice_for_revise(
    state: &AppState,
    provider: Option<&str>,
    model: Option<&str>,
    goal: &str,
    input: &str,
    reply: &str,
    case: &Case,
) -> Result<(Advice, String), String> {
    let endpoint = llm::structured::resolve_endpoint(provider, model)?;
    let signals = entity_signals_for_case(case);
    let user = format!(
        "{}\n\n目标（勿擅自改）：{goal}\n上下文：{input}\n对方最新回复：{reply}\n请更新判断/话术/步骤，目标保持不变。",
        signals.to_prompt_blob()
    );
    let tool_ctx = llm::entity_tools::ToolContext {
        case_id: Some(case.id.clone()),
        allow_writes: true,
    };
    let (advice, note, _) = llm::structured::chat_structured_with_tools(
        &state.http,
        &endpoint,
        "本任务是「根据对方回复修订方案」：先 load_skills；可更新实体；最后输出 advice JSON。",
        &case_prompts::format_advice(),
        &user,
        0.4,
        4096,
        &tool_ctx,
        parse::parse_advice_json,
    )
    .await?;
    let _ = record_egress_audit(
        "revise",
        Some(&case.id),
        &endpoint.provider_id,
        &endpoint.model,
        &user,
    );
    Ok((advice, note))
}

pub fn resolve_case_cmd(
    case_id: &str,
    answers: ResolveAnswers,
) -> Result<Case, String> {
    with_store(|_, data| {
        let case = data
            .cases
            .iter_mut()
            .find(|c| c.id == case_id)
            .ok_or_else(|| format!("case not found: {case_id}"))?;
        let mats: Vec<String> = case.materials.iter().map(|m| m.raw.clone()).collect();
        let candidates = parse::offline_person_candidates(&case.input, &mats);
        resolve_case(case, answers, candidates, &now_iso()).map_err(|e| e.to_string())?;
        Ok(case.clone())
    })
}

/// Only after user confirms — write person into roster and link case (bidirectional).
pub fn apply_person_candidate(
    case_id: &str,
    candidate: PersonCandidate,
) -> Result<Person, String> {
    with_store(|_, data| {
        let now = now_iso();
        let case_title = data
            .cases
            .iter()
            .find(|c| c.id == case_id)
            .map(|c| c.title.clone())
            .unwrap_or_default();
        let case_goal = data
            .cases
            .iter()
            .find(|c| c.id == case_id)
            .map(|c| c.goal.clone())
            .unwrap_or_default();
        let update_line = format!(
            "从事情「{}」确认：{}{}",
            case_title,
            if candidate.note.is_empty() {
                "加入画像".to_string()
            } else {
                candidate.note.clone()
            },
            if case_goal.is_empty() {
                String::new()
            } else {
                format!(" · 目标「{case_goal}」")
            }
        );

        let person_id = if let Some(p) = data.persons.iter_mut().find(|p| p.name == candidate.name)
        {
            if !candidate.note.is_empty() {
                p.notes = format!("{}\n{}", p.notes, candidate.note).trim().to_string();
                if p.how_to_work.is_empty() {
                    p.how_to_work = candidate.note.clone();
                }
            }
            if !candidate.role_hint.is_empty() {
                if p.role_hint.is_empty() {
                    p.role_hint = candidate.role_hint.clone();
                }
            }
            p.append_update(&update_line, &now);
            p.link_case(case_id, &now);
            p.id.clone()
        } else {
            let mut p = Person::new(
                &new_id("person"),
                &candidate.name,
                &candidate.role_hint,
                &candidate.note,
                &now,
            );
            p.how_to_work = candidate.note.clone();
            p.cares_about = case_goal.clone();
            p.append_update(&update_line, &now);
            p.link_case(case_id, &now);
            let id = p.id.clone();
            data.persons.push(p);
            id
        };

        if let Some(case) = data.cases.iter_mut().find(|c| c.id == case_id) {
            if !case.person_ids.contains(&person_id) {
                case.person_ids.push(person_id.clone());
            }
            // Applied candidates leave the pending queue (Today 待确认人物)
            let applied_name = candidate.name.clone();
            case.person_candidates
                .retain(|c| c.name != applied_name);
            case.updated_at = now;
        }
        data.persons
            .iter()
            .find(|p| p.id == person_id)
            .cloned()
            .ok_or_else(|| "person write failed".to_string())
    })
}

pub async fn build_share_card(
    state: &AppState,
    case_id: &str,
    tier: String,
    provider: Option<String>,
    model: Option<String>,
) -> Result<ShareSnapshot, String> {
    let case = get_case(case_id)?;
    let tier = ShareTier::parse(&tier)?;
    let data = Store::default_from_env()?.load()?;
    let known: Vec<String> = data.persons.iter().map(|p| p.name.clone()).collect();
    let mats: Vec<String> = case.materials.iter().map(|m| m.raw.clone()).collect();
    let sensitive = extract_sensitive_tokens(&case.input, &mats, &known);

    let (sit, think, sol) = match try_llm_share(
        state,
        provider.as_deref(),
        model.as_deref(),
        &case,
        tier,
    )
    .await
    {
        Ok(triple) => {
            if tier == ShareTier::Pub {
                (
                    crate::domain::redact_public_text(&triple.0, &sensitive),
                    crate::domain::redact_public_text(&triple.1, &sensitive),
                    crate::domain::redact_public_text(&triple.2, &sensitive),
                )
            } else {
                triple
            }
        }
        Err(_) => build_share_from_case(
            &case.title,
            &case.goal,
            &case.advice.judge,
            &case.advice.speech,
            &case.advice.steps,
            tier,
            &sensitive,
        ),
    };

    let snap = ShareSnapshot {
        id: new_id("share"),
        case_id: case.id.clone(),
        tier,
        sit,
        think,
        sol,
        created_at: now_iso(),
    };
    with_store(|_, data| {
        data.shares.push(snap.clone());
        Ok(snap)
    })
}

async fn try_llm_share(
    state: &AppState,
    provider: Option<&str>,
    model: Option<&str>,
    case: &Case,
    tier: ShareTier,
) -> Result<(String, String, String), String> {
    let endpoint = llm::structured::resolve_endpoint(provider, model)?;
    let user = format!(
        "标题：{}\n目标：{}\n判断：{}\n话术：{}\n步骤：{:?}",
        case.title, case.goal, case.advice.judge, case.advice.speech, case.advice.steps
    );
    let (triple, _) = llm::structured::chat_structured(
        &state.http,
        &endpoint,
        &case_prompts::system_share(tier.as_str()),
        &user,
        0.35,
        2048,
        parse::parse_share_json,
    )
    .await?;
    Ok(triple)
}

/// 更新项目字段。**不会**用空 `case_ids` 覆盖已有关联。
pub fn upsert_project(project: Project) -> Result<Project, String> {
    with_store(|_, data| {
        if let Some(slot) = data.projects.iter_mut().find(|p| p.id == project.id) {
            let preserved_cases = if project.case_ids.is_empty() && !slot.case_ids.is_empty() {
                slot.case_ids.clone()
            } else {
                project.case_ids.clone()
            };
            slot.name = project.name.trim().to_string();
            if slot.name.is_empty() {
                return Err("项目名不能为空".into());
            }
            slot.goal_one_liner = project.goal_one_liner;
            slot.risks = project.risks;
            slot.blockers = project.blockers;
            slot.decisions = project.decisions;
            slot.case_ids = preserved_cases;
            slot.updated_at = if project.updated_at.trim().is_empty() {
                now_iso()
            } else {
                project.updated_at
            };
            Ok(slot.clone())
        } else {
            let mut p = project;
            if p.name.trim().is_empty() {
                return Err("项目名不能为空".into());
            }
            if p.updated_at.trim().is_empty() {
                p.updated_at = now_iso();
            }
            if p.created_at.trim().is_empty() {
                p.created_at = p.updated_at.clone();
            }
            data.projects.push(p.clone());
            Ok(p)
        }
    })
}

pub fn delete_case(case_id: &str) -> Result<(), String> {
    with_store(|_, data| {
        let before = data.cases.len();
        data.cases.retain(|c| c.id != case_id);
        if data.cases.len() == before {
            return Err(format!("case not found: {case_id}"));
        }
        data.shares.retain(|s| s.case_id != case_id);
        for p in data.persons.iter_mut() {
            p.case_ids.retain(|id| id != case_id);
        }
        for p in data.projects.iter_mut() {
            p.case_ids.retain(|id| id != case_id);
        }
        Ok(())
    })
}

pub fn abandon_case_cmd(case_id: &str) -> Result<Case, String> {
    with_store(|_, data| {
        let case = data
            .cases
            .iter_mut()
            .find(|c| c.id == case_id)
            .ok_or_else(|| format!("case not found: {case_id}"))?;
        abandon_case(case, &now_iso()).map_err(|e| e.to_string())?;
        Ok(case.clone())
    })
}

pub fn set_case_goal(case_id: &str, goal: String) -> Result<Case, String> {
    with_store(|_, data| {
        let case = data
            .cases
            .iter_mut()
            .find(|c| c.id == case_id)
            .ok_or_else(|| format!("case not found: {case_id}"))?;
        set_goal(case, &goal, &now_iso());
        Ok(case.clone())
    })
}

pub fn edit_case_speech(case_id: &str, speech: String) -> Result<Case, String> {
    with_store(|_, data| {
        let case = data
            .cases
            .iter_mut()
            .find(|c| c.id == case_id)
            .ok_or_else(|| format!("case not found: {case_id}"))?;
        edit_speech(case, &speech, &now_iso());
        Ok(case.clone())
    })
}

pub fn restore_speech(case_id: &str, history_index: usize) -> Result<Case, String> {
    with_store(|_, data| {
        let case = data
            .cases
            .iter_mut()
            .find(|c| c.id == case_id)
            .ok_or_else(|| format!("case not found: {case_id}"))?;
        restore_speech_from_history(case, history_index, &now_iso())?;
        Ok(case.clone())
    })
}

pub fn update_case_facts(case_id: &str, facts: Vec<Fact>) -> Result<Case, String> {
    with_store(|_, data| {
        let case = data
            .cases
            .iter_mut()
            .find(|c| c.id == case_id)
            .ok_or_else(|| format!("case not found: {case_id}"))?;
        apply_fact_updates(case, facts, &now_iso());
        Ok(case.clone())
    })
}

pub fn add_case_material(case_id: &str, material: Material) -> Result<Case, String> {
    with_store(|_, data| {
        let case = data
            .cases
            .iter_mut()
            .find(|c| c.id == case_id)
            .ok_or_else(|| format!("case not found: {case_id}"))?;
        add_material(case, material, &now_iso());
        Ok(case.clone())
    })
}

const EGRESS_MAX: usize = 80;
const EGRESS_SUMMARY_CHARS: usize = 480;

/// 记录一次最小必要出域摘要（仅在真实 LLM 成功路径调用；离线不写）。
pub fn record_egress_audit(
    purpose: &str,
    case_id: Option<&str>,
    provider: &str,
    model: &str,
    outbound_preview: &str,
) -> Result<EgressAuditEntry, String> {
    let preview = outbound_preview.trim();
    let char_count = preview.chars().count();
    let summary: String = preview.chars().take(EGRESS_SUMMARY_CHARS).collect();
    let summary = if char_count > EGRESS_SUMMARY_CHARS {
        format!("{summary}…")
    } else {
        summary
    };
    let entry = EgressAuditEntry {
        id: new_id("egress"),
        at: now_iso(),
        purpose: purpose.trim().to_string(),
        case_id: case_id.map(|s| s.to_string()).filter(|s| !s.is_empty()),
        provider: provider.to_string(),
        model: model.to_string(),
        summary,
        char_count,
    };
    with_store(|_, data| {
        data.egress_audits.insert(0, entry.clone());
        if data.egress_audits.len() > EGRESS_MAX {
            data.egress_audits.truncate(EGRESS_MAX);
        }
        Ok(entry)
    })
}

/// 列出出域审计（新→旧）
pub fn list_egress_audits(limit: usize) -> Result<Vec<EgressAuditEntry>, String> {
    let data = Store::default_from_env()?.load()?;
    let n = limit.clamp(1, EGRESS_MAX);
    Ok(data.egress_audits.into_iter().take(n).collect())
}

pub fn clear_egress_audits() -> Result<(), String> {
    with_store(|_, data| {
        data.egress_audits.clear();
        Ok(())
    })
}

pub fn link_person_to_case(case_id: &str, person_id: &str) -> Result<Case, String> {
    with_store(|_, data| {
        let now = now_iso();
        let person = data
            .persons
            .iter_mut()
            .find(|p| p.id == person_id)
            .ok_or_else(|| format!("person not found: {person_id}"))?;
        person.link_case(case_id, &now);
        let case = data
            .cases
            .iter_mut()
            .find(|c| c.id == case_id)
            .ok_or_else(|| format!("case not found: {case_id}"))?;
        if !case.person_ids.contains(&person_id.to_string()) {
            case.person_ids.push(person_id.to_string());
        }
        case.updated_at = now;
        Ok(case.clone())
    })
}

pub fn link_project_to_case(case_id: &str, project_id: &str) -> Result<Case, String> {
    with_store(|_, data| {
        let now = now_iso();
        let proj = data
            .projects
            .iter_mut()
            .find(|p| p.id == project_id)
            .ok_or_else(|| format!("project not found: {project_id}"))?;
        proj.link_case(case_id, &now);
        let case = data
            .cases
            .iter_mut()
            .find(|c| c.id == case_id)
            .ok_or_else(|| format!("case not found: {case_id}"))?;
        if !case.project_ids.contains(&project_id.to_string()) {
            case.project_ids.push(project_id.to_string());
        }
        case.updated_at = now;
        Ok(case.clone())
    })
}

pub fn get_person_detail(id: &str) -> Result<PersonDetail, String> {
    let data = Store::default_from_env()?.load()?;
    let person = data
        .persons
        .iter()
        .find(|p| p.id == id)
        .cloned()
        .ok_or_else(|| format!("person not found: {id}"))?;
    let related: Vec<CaseSummary> = data
        .cases
        .iter()
        .filter(|c| {
            c.person_ids.contains(&person.id) || person.case_ids.iter().any(|cid| cid == &c.id)
        })
        .map(CaseSummary::from_case)
        .collect();
    Ok(PersonDetail {
        person,
        related_cases: related,
    })
}

pub fn get_project_detail(id: &str) -> Result<ProjectDetail, String> {
    let data = Store::default_from_env()?.load()?;
    let project = data
        .projects
        .iter()
        .find(|p| p.id == id)
        .cloned()
        .ok_or_else(|| format!("project not found: {id}"))?;
    let related: Vec<Case> = data
        .cases
        .iter()
        .filter(|c| {
            c.project_ids.contains(&project.id) || project.case_ids.iter().any(|cid| cid == &c.id)
        })
        .cloned()
        .collect();
    let open_count = related
        .iter()
        .filter(|c| !matches!(c.status, CaseStatus::Resolved | CaseStatus::Abandoned))
        .count();
    let resolved_count = related
        .iter()
        .filter(|c| c.status == CaseStatus::Resolved)
        .count();
    Ok(ProjectDetail {
        project,
        related_cases: related.iter().map(CaseSummary::from_case).collect(),
        open_count,
        resolved_count,
    })
}

/// 从 Case 目标/标题快速建项目并双向挂接
pub fn ensure_project_for_case(
    case_id: &str,
    name: String,
    goal: Option<String>,
) -> Result<(Case, Project), String> {
    with_store(|_, data| {
        let now = now_iso();
        let case = data
            .cases
            .iter()
            .find(|c| c.id == case_id)
            .ok_or_else(|| format!("case not found: {case_id}"))?
            .clone();
        let goal = goal.unwrap_or_else(|| case.goal.clone());
        // reuse by name
        let project = if let Some(p) = data.projects.iter_mut().find(|p| p.name == name) {
            p.link_case(case_id, &now);
            if p.goal_one_liner.is_empty() && !goal.is_empty() {
                p.goal_one_liner = goal;
            }
            p.clone()
        } else {
            let mut p = Project::new(&new_id("project"), &name, &goal, &now);
            p.link_case(case_id, &now);
            data.projects.push(p.clone());
            p
        };
        let case = data
            .cases
            .iter_mut()
            .find(|c| c.id == case_id)
            .ok_or_else(|| format!("case not found: {case_id}"))?;
        if !case.project_ids.contains(&project.id) {
            case.project_ids.push(project.id.clone());
        }
        case.updated_at = now;
        Ok((case.clone(), project))
    })
}

pub fn get_person(id: &str) -> Result<Person, String> {
    Store::default_from_env()?
        .load()?
        .persons
        .into_iter()
        .find(|p| p.id == id)
        .ok_or_else(|| format!("person not found: {id}"))
}

/// 更新人物画像字段。**不会**用空 `case_ids` 覆盖已有关联（防前端漏传导致关系被抹掉）。
pub fn upsert_person(person: Person) -> Result<Person, String> {
    with_store(|_, data| {
        if let Some(slot) = data.persons.iter_mut().find(|p| p.id == person.id) {
            let preserved_cases = if person.case_ids.is_empty() && !slot.case_ids.is_empty() {
                slot.case_ids.clone()
            } else {
                person.case_ids.clone()
            };
            let preserved_updates = if person.candidate_updates.is_empty()
                && !slot.candidate_updates.is_empty()
            {
                slot.candidate_updates.clone()
            } else {
                person.candidate_updates.clone()
            };
            slot.name = person.name.trim().to_string();
            if slot.name.is_empty() {
                return Err("人物姓名不能为空".into());
            }
            slot.role_hint = person.role_hint;
            slot.how_to_work = person.how_to_work;
            slot.cares_about = person.cares_about;
            slot.notes = person.notes;
            slot.candidate_updates = preserved_updates;
            slot.case_ids = preserved_cases;
            slot.updated_at = if person.updated_at.trim().is_empty() {
                now_iso()
            } else {
                person.updated_at
            };
            Ok(slot.clone())
        } else {
            let mut p = person;
            if p.name.trim().is_empty() {
                return Err("人物姓名不能为空".into());
            }
            if p.updated_at.trim().is_empty() {
                p.updated_at = now_iso();
            }
            if p.created_at.trim().is_empty() {
                p.created_at = p.updated_at.clone();
            }
            data.persons.push(p.clone());
            Ok(p)
        }
    })
}

pub fn get_project(id: &str) -> Result<Project, String> {
    Store::default_from_env()?
        .load()?
        .projects
        .into_iter()
        .find(|p| p.id == id)
        .ok_or_else(|| format!("project not found: {id}"))
}

pub fn list_shares() -> Result<Vec<ShareSnapshot>, String> {
    Ok(Store::default_from_env()?.load()?.shares)
}

pub fn get_share(id: &str) -> Result<ShareSnapshot, String> {
    Store::default_from_env()?
        .load()?
        .shares
        .into_iter()
        .find(|s| s.id == id)
        .ok_or_else(|| format!("share not found: {id}"))
}

pub fn update_share_text(
    share_id: &str,
    sit: Option<String>,
    think: Option<String>,
    sol: Option<String>,
) -> Result<ShareSnapshot, String> {
    with_store(|_, data| {
        let snap = data
            .shares
            .iter_mut()
            .find(|s| s.id == share_id)
            .ok_or_else(|| format!("share not found: {share_id}"))?;
        if let Some(s) = sit {
            snap.sit = s;
        }
        if let Some(t) = think {
            snap.think = t;
        }
        if let Some(s) = sol {
            snap.sol = s;
        }
        Ok(snap.clone())
    })
}

/// Base64url payload for share-h5 `?s=`
pub fn export_share_h5_payload(share_id: &str) -> Result<String, String> {
    let snap = get_share(share_id)?;
    let json = serde_json::json!({
        "sit": snap.sit,
        "think": snap.think,
        "sol": snap.sol,
        "tier": snap.tier.as_str(),
    });
    let raw = serde_json::to_vec(&json).map_err(|e| e.to_string())?;
    Ok(base64url_encode(&raw))
}

fn base64url_encode(data: &[u8]) -> String {
    const T: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for chunk in data.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = chunk.get(1).copied().unwrap_or(0) as u32;
        let b2 = chunk.get(2).copied().unwrap_or(0) as u32;
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(T[((n >> 18) & 63) as usize] as char);
        out.push(T[((n >> 12) & 63) as usize] as char);
        if chunk.len() > 1 {
            out.push(T[((n >> 6) & 63) as usize] as char);
        }
        if chunk.len() > 2 {
            out.push(T[(n & 63) as usize] as char);
        }
    }
    out.replace('+', "-").replace('/', "_")
}

/// Follow-up Q&A on a case — keeps context, does not create new case.
pub async fn case_followup(
    state: &AppState,
    case_id: &str,
    question: String,
    provider: Option<String>,
    model: Option<String>,
) -> Result<String, String> {
    let case = get_case(case_id)?;
    let world = get_world().unwrap_or_default();
    let ctx = format!(
        "目标：{}\n标题：{}\n判断：{}\n话术：{}\n步骤：{:?}\n输入：{}\n战场：who={} where={} tone={}",
        case.goal,
        case.title,
        case.advice.judge,
        case.advice.speech,
        case.advice.steps,
        case.input,
        world.who,
        world.where_,
        world.tone
    );
    if let Ok(ans) = try_llm_followup(state, provider.as_deref(), model.as_deref(), &ctx, &question).await
    {
        return Ok(ans);
    }
    // offline
    Ok(format!(
        "围绕目标「{}」：{}\n\n建议仍先看当前话术与步骤；若对方情况变了，用「贴回复」更新整案，别另开一单。",
        if case.goal.is_empty() { "推进这件事" } else { &case.goal },
        question.trim()
    ))
}

async fn try_llm_followup(
    state: &AppState,
    provider: Option<&str>,
    model: Option<&str>,
    ctx: &str,
    question: &str,
) -> Result<String, String> {
    let endpoint = llm::structured::resolve_endpoint(provider, model)?;
    let req = CanonicalRequest {
        base_url: endpoint.base_url.clone(),
        api_key: endpoint.api_key.clone(),
        model: endpoint.model.clone(),
        messages: vec![Message::user(format!(
            "【Case 上下文】\n{ctx}\n\n【追问】{question}\n请简短直接回答，说人话，可给一句可复制补充。"
        ))],
        system_prompt: Some(
            "你是马哥，职场损友参谋。基于已有 Case 追问，不另起炉灶，不编造未给事实。不要输出 think 标签。"
                .into(),
        ),
        temperature: Some(0.5),
        max_tokens: Some(1024),
        tools: None,
        tool_choice: None,
    };
    llm::openai_compat::chat(&state.http, req)
        .await
        .map_err(|e| llm::structured::classify_llm_error(&e))
}

/// List cases linked to a person.
pub fn cases_for_person(person_id: &str) -> Result<Vec<Case>, String> {
    let data = Store::default_from_env()?.load()?;
    Ok(data
        .cases
        .into_iter()
        .filter(|c| c.person_ids.iter().any(|id| id == person_id))
        .collect())
}

pub fn cases_for_project(project_id: &str) -> Result<Vec<Case>, String> {
    let data = Store::default_from_env()?.load()?;
    Ok(data
        .cases
        .into_iter()
        .filter(|c| c.project_ids.iter().any(|id| id == project_id))
        .collect())
}

pub fn get_idea(id: &str) -> Result<crate::domain::Idea, String> {
    Store::default_from_env()?
        .load()?
        .ideas
        .into_iter()
        .find(|i| i.id == id)
        .ok_or_else(|| format!("idea not found: {id}"))
}

pub fn attach_meeting_case(
    event_id: String,
    title: String,
    prep_markdown: String,
) -> Result<Case, String> {
    let now = now_iso();
    let input = format!("会前准备：{title}\n\n{prep_markdown}");
    let mut case = new_draft(&new_id("case"), &input, &now);
    case.title = format!("会前：{title}");
    case.calendar_event_id = Some(event_id);
    case.goal = "会前准备充分，开场有结论".into();
    case.advice = Advice {
        judge: "会前先画全景，别从流水账讲起。".into(),
        speech: prep_markdown.chars().take(200).collect(),
        steps: vec![
            "确认会议要解决什么".into(),
            "准备可能被问点".into(),
            "准备开场结论".into(),
        ],
        branches: vec![],
        caution: "信息不全处标注需补充，不编造。".into(),
    };
    case.status = CaseStatus::NeedAction;
    case.facts = vec![crate::domain::Fact {
        status: "confirmed".into(),
        text: format!("关联会议：{title}"),
    }];
    upsert_case(case)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::Material;
    use std::sync::Mutex;

    fn with_temp_env<F: FnOnce()>(f: F) {
        crate::store::test_env::with_temp_data_dir(f);
    }

    #[test]
    fn path_d_offline_pipeline() {
        with_temp_env(|| {
            let case = create_rescue_case(
                "张伟催我交凤凰项目周报，还说要抄送刘总".into(),
                vec![Material {
                    id: "m1".into(),
                    kind: "chat".into(),
                    raw: "张伟：周报呢？刘总在问。".into(),
                    parsed: None,
                    local_only: true,
                }],
                Some("被催".into()),
            )
            .unwrap();
            assert_eq!(case.status, CaseStatus::Draft);

            // offline analyze via direct parse + upsert (sync path for test)
            let mats: Vec<String> = case.materials.iter().map(|m| m.raw.clone()).collect();
            let analysis = parse::offline_analyze(&case.input, &mats);
            let mut c = case;
            c.title = analysis.title;
            c.facts = analysis.facts;
            c.goal = if analysis.draft_goal.is_empty() {
                "稳住催进度压力并给出排期".into()
            } else {
                analysis.draft_goal
            };
            c.status = CaseStatus::NeedAction;
            c.advice = parse::offline_advice(&c.goal, &c.input);
            let c = upsert_case(c).unwrap();
            assert!(!c.advice.speech.is_empty());

            let c = mark_case_sent(&c.id).unwrap();
            assert_eq!(c.status, CaseStatus::Waiting);

            // revise offline
            let mut c = get_case(&c.id).unwrap();
            let adv = parse::offline_advice(&c.goal, "对方回复：那你周三前给一版");
            apply_reply_revision(&mut c, adv, &now_iso()).unwrap();
            let c = upsert_case(c).unwrap();
            assert_eq!(c.status, CaseStatus::NeedAction);
            assert_eq!(c.version, 2);

            let c = resolve_case_cmd(
                &c.id,
                ResolveAnswers {
                    used: "用了".into(),
                    counterpart: "接受了".into(),
                    outcome: "管用".into(),
                },
            )
            .unwrap();
            assert_eq!(c.status, CaseStatus::Resolved);
            assert!(!c.person_candidates.is_empty());
            // candidates not auto-written
            assert!(list_persons().unwrap().is_empty());

            let p = apply_person_candidate(
                &c.id,
                c.person_candidates[0].clone(),
            )
            .unwrap();
            assert_eq!(list_persons().unwrap().len(), 1);
            assert_eq!(p.name, c.person_candidates[0].name);

            // share pub redaction
            let state = AppState::new();
            let rt = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            let snap = rt
                .block_on(build_share_card(
                    &state,
                    &c.id,
                    "pub".into(),
                    None,
                    None,
                ))
                .unwrap();
            let blob = format!("{}{}{}", snap.sit, snap.think, snap.sol);
            assert!(!blob.contains("张伟"), "pub card leaked 张伟: {blob}");
            assert!(!blob.contains("凤凰项目"), "pub card leaked 凤凰项目: {blob}");
            assert!(!blob.contains("刘总"), "pub card leaked 刘总: {blob}");

            // persistence
            let loaded = get_case(&c.id).unwrap();
            assert_eq!(loaded.status, CaseStatus::Resolved);
            let world = save_world(WorldProfile::complete(
                "研发".into(),
                "大厂".into(),
                vec!["老板".into()],
                &now_iso(),
            ))
            .unwrap();
            assert_eq!(get_world().unwrap().who, world.who);
        });
    }

    #[test]
    fn world_and_case_commands_persist() {
        with_temp_env(|| {
            save_world(WorldProfile::skip(&now_iso())).unwrap();
            assert!(get_world().unwrap().skipped);
            let c = create_rescue_case("测试".into(), vec![], None).unwrap();
            let got = get_case(&c.id).unwrap();
            assert_eq!(got.input, "测试");
            let list = list_cases().unwrap();
            assert_eq!(list.len(), 1);
        });
    }

    /// 关联历史：同人物/同项目 Case 摘要进入 LLM context
    #[test]
    fn related_history_injected_for_linked_cases() {
        with_temp_env(|| {
            let p = create_person_manual(
                "刘总".into(),
                "老板".into(),
                "".into(),
                "".into(),
                "".into(),
            )
            .unwrap();
            let mut older = create_rescue_case(
                "上次凤凰周报被怼了节奏".into(),
                vec![],
                None,
            )
            .unwrap();
            older.title = "凤凰周报翻车".into();
            older.goal = "稳住节奏".into();
            older = upsert_case(older).unwrap();
            older = link_person_to_case(&older.id, &p.id).unwrap();

            let mut current = create_rescue_case(
                "刘总又催凤凰进度".into(),
                vec![],
                None,
            )
            .unwrap();
            current.title = "本周凤凰催更".into();
            current.goal = "给结论与 buffer".into();
            current = upsert_case(current).unwrap();
            current = link_person_to_case(&current.id, &p.id).unwrap();

            let hist = related_history_blob_for_case(&current);
            assert!(
                hist.contains("凤凰周报翻车") || hist.contains("上次凤凰"),
                "related history missing older title: {hist}"
            );
            assert!(hist.contains("关联历史"), "{hist}");

            let ctx = case_llm_context_blob(&current);
            assert!(
                ctx.contains("凤凰周报翻车") || ctx.contains("关联历史"),
                "llm context missing history: {ctx}"
            );

            // 无挂接 → 不强行塞库
            let lone = create_rescue_case("无关破事".into(), vec![], None).unwrap();
            let empty = related_history_blob_for_case(&lone);
            assert!(empty.is_empty(), "expected empty hist, got: {empty}");

            // pure select caps at N
            let data = Store::default_from_env().unwrap().load().unwrap();
            let picked = select_related_cases(&current, &data.cases, RELATED_HISTORY_N);
            assert!(picked.iter().any(|c| c.id == older.id));
            assert!(!picked.iter().any(|c| c.id == current.id));
        });
    }

    /// 拖放/粘贴捕获：shipped material_from_capture + add_case_material 落盘
    #[test]
    fn capture_text_adds_material_via_shipped_path() {
        with_temp_env(|| {
            let blob = "老板：这个项目周三前必须给一版，你看着办，别跟我说资源不够。\n我：收到，我先对齐范围。";
            assert!(crate::domain::should_capture_text(blob));
            assert!(!crate::domain::should_capture_text("短"));

            let c = create_rescue_case("捕获测试".into(), vec![], None).unwrap();
            let mat = crate::domain::material_from_capture(blob, "drop", "mat-drop-1");
            assert_eq!(mat.kind, "drop");
            assert!(mat.parsed.as_deref().unwrap_or("").contains("capture:drop"));

            let updated = add_case_material(&c.id, mat.clone()).unwrap();
            assert!(
                updated.materials.iter().any(|m| m.raw.contains("周三前")),
                "material not on case: {:?}",
                updated.materials
            );
            let reloaded = get_case(&c.id).unwrap();
            assert!(reloaded.materials.iter().any(|m| m.id == "mat-drop-1"));
            assert!(reloaded.materials.iter().any(|m| m.raw == mat.raw));

            // 无现有 case 时：create_rescue 带 materials（救个急 prefill 路径）
            let paste = crate::domain::material_from_capture(
                "对方压过来一个不合理请求，我需要温和但坚定地顶回去，并留 buffer。",
                "paste",
                "mat-paste-1",
            );
            let c2 = create_rescue_case(paste.raw.clone(), vec![paste.clone()], None).unwrap();
            let got = get_case(&c2.id).unwrap();
            assert!(
                got.materials.iter().any(|m| m.raw.contains("不合理请求")),
                "rescue materials missing"
            );
        });
    }

    #[test]
    fn busy_stage_labels_are_human_readable() {
        assert!(crate::domain::busy_stage_label("analyze").contains("拆局"));
        assert!(crate::domain::busy_stage_label("advice").contains("方案"));
        assert!(crate::domain::busy_stage_label("idle").is_empty());
        assert!(!crate::domain::busy_stage_label("other").is_empty());
    }

    /// 你心目中的马哥：quirky tone 经 save_world / get_world 落盘
    #[test]
    fn world_tone_quirky_styles_persist() {
        with_temp_env(|| {
            let mut w = WorldProfile::complete(
                "研发".into(),
                "大厂".into(),
                vec!["老板".into()],
                &now_iso(),
            );
            w.tone = "毒蛇".into();
            save_world(w).unwrap();
            assert_eq!(get_world().unwrap().tone, "毒蛇");

            let mut w2 = get_world().unwrap();
            w2.tone = "不耐烦".into();
            w2.updated_at = now_iso();
            save_world(w2).unwrap();
            assert_eq!(get_world().unwrap().tone, "不耐烦");

            let mut w3 = get_world().unwrap();
            w3.tone = String::new();
            save_world(w3).unwrap();
            assert!(get_world().unwrap().tone.is_empty());
        });
    }

    #[test]
    fn apply_speech_tone_modulates_any_non_empty() {
        let base = "关于这件事我想先确认目标。";
        assert_eq!(apply_speech_tone(base, ""), base);
        assert_eq!(apply_speech_tone(base, "   "), base);
        let mild = apply_speech_tone(base, "温和");
        assert!(mild.starts_with("想跟您商量一下："), "{mild}");
        let snake = apply_speech_tone(base, "毒蛇");
        assert!(snake.contains("扎心"), "{snake}");
        assert!(snake.contains(base));
        let imp = apply_speech_tone(base, "不耐烦");
        assert!(imp.starts_with("说重点："), "{imp}");
        let custom = apply_speech_tone(base, "赛博朋克");
        assert!(custom.starts_with("【赛博朋克】"), "{custom}");
        // LLM 注入行
        assert_eq!(
            tone_preference_line("毒蛇").as_deref(),
            Some("语气偏好：毒蛇")
        );
        assert!(tone_preference_line("").is_none());
        assert!(tone_preference_line("  ").is_none());
    }

    #[test]
    fn offline_advice_with_world_tone_uses_apply_speech() {
        with_temp_env(|| {
            let mut w = WorldProfile::complete(
                "IC".into(),
                "业务线".into(),
                vec![],
                &now_iso(),
            );
            w.tone = "毒蛇".into();
            save_world(w).unwrap();
            let tone = get_world().unwrap().tone;
            let selected = skills::offline_default_skills();
            let mut a =
                skills::offline_advice_from_skills("推进排期", "老板催进度", &selected);
            a.speech = apply_speech_tone(&a.speech, &tone);
            assert!(
                a.speech.contains("扎心") || a.speech.starts_with("【毒蛇】"),
                "speech not modulated: {}",
                a.speech
            );
            assert_eq!(
                tone_preference_line(&tone).unwrap(),
                "语气偏好：毒蛇"
            );
        });
    }

    #[test]
    fn extended_ops_goal_facts_groups_abandon() {
        with_temp_env(|| {
            let c = create_rescue_case("补事实场景".into(), vec![], None).unwrap();
            let c = set_case_goal(&c.id, "保住边界".into()).unwrap();
            assert_eq!(c.goal, "保住边界");
            let c = update_case_facts(
                &c.id,
                vec![Fact {
                    status: "missing".into(),
                    text: "截止？".into(),
                }],
            )
            .unwrap();
            assert_eq!(c.status, CaseStatus::NeedInput);
            let c = update_case_facts(
                &c.id,
                vec![Fact {
                    status: "confirmed".into(),
                    text: "周五".into(),
                }],
            )
            .unwrap();
            assert_eq!(c.status, CaseStatus::NeedAction);
            let c = edit_case_speech(&c.id, "改过的话术".into()).unwrap();
            assert_eq!(c.advice.speech, "改过的话术");
            let c = add_case_material(
                &c.id,
                Material {
                    id: "m2".into(),
                    kind: "text".into(),
                    raw: "补充一句".into(),
                    parsed: Some("me".into()),
                    local_only: true,
                },
            )
            .unwrap();
            assert_eq!(c.materials.len(), 1);
            let groups = list_case_groups().unwrap();
            assert!(!groups.need_action.is_empty() || !groups.need_input.is_empty() || !groups.other.is_empty());
            let dash = get_today_dashboard().unwrap();
            assert!(dash.idea_of_day.is_some());
            abandon_case_cmd(&c.id).unwrap();
            assert_eq!(get_case(&c.id).unwrap().status, CaseStatus::Abandoned);
            delete_case(&c.id).unwrap();
            assert!(get_case(&c.id).is_err());
        });
    }

    #[test]
    fn entity_loops_person_project_meeting_bidirectional() {
        with_temp_env(|| {
            let c = create_rescue_case(
                "跟张伟对齐凤凰项目排期".into(),
                vec![],
                Some("被催".into()),
            )
            .unwrap();
            let mut c = c;
            c.status = CaseStatus::NeedAction;
            c.goal = "稳住排期".into();
            c.advice = parse::offline_advice(&c.goal, &c.input);
            let c = upsert_case(c).unwrap();

            // need_action visible in today + groups
            let dash0 = get_today_dashboard().unwrap();
            assert!(
                dash0.action_queue.iter().any(|x| x.id == c.id),
                "need_action should appear in today action_queue"
            );
            let g0 = list_case_groups().unwrap();
            assert!(g0.need_action.iter().any(|x| x.id == c.id));

            // mark_sent → waiting queue
            let c = mark_case_sent(&c.id).unwrap();
            assert_eq!(c.status, CaseStatus::Waiting);
            let dash_w = get_today_dashboard().unwrap();
            assert!(
                dash_w.waiting.iter().any(|x| x.id == c.id),
                "waiting case in today.waiting"
            );
            assert!(!dash_w.action_queue.iter().any(|x| x.id == c.id));
            let g_w = list_case_groups().unwrap();
            assert!(g_w.waiting.iter().any(|x| x.id == c.id));

            // revise keeps same id, version++
            let mut c = get_case(&c.id).unwrap();
            let adv = parse::offline_advice(&c.goal, "对方回复：周三前给一版");
            apply_reply_revision(&mut c, adv, &now_iso()).unwrap();
            let c = upsert_case(c).unwrap();
            assert_eq!(c.status, CaseStatus::NeedAction);
            assert_eq!(c.version, 2);

            // project bidirectional
            let (c, proj) =
                ensure_project_for_case(&c.id, "凤凰项目".into(), Some("按期交付".into())).unwrap();
            assert!(c.project_ids.contains(&proj.id));
            let pd = get_project_detail(&proj.id).unwrap();
            assert_eq!(pd.open_count, 1);
            assert!(pd.related_cases.iter().any(|x| x.id == c.id));

            // resolve → candidates pending on today
            let c = resolve_case_cmd(
                &c.id,
                ResolveAnswers {
                    used: "用了".into(),
                    counterpart: "ok".into(),
                    outcome: "管用".into(),
                },
            )
            .unwrap();
            assert_eq!(c.status, CaseStatus::Resolved);
            assert!(!c.person_candidates.is_empty());
            assert!(list_persons().unwrap().is_empty());
            let dash_pending = get_today_dashboard().unwrap();
            assert!(
                dash_pending
                    .pending_person_cases
                    .iter()
                    .any(|x| x.id == c.id),
                "resolved with candidates should show as 待确认人物"
            );
            let g_r = list_case_groups().unwrap();
            assert!(g_r.recently_resolved.iter().any(|x| x.id == c.id));
            assert!(!g_r.need_action.iter().any(|x| x.id == c.id));

            // apply candidates one by one → each removed; when empty, leave 待确认
            let cand_names: Vec<String> = c
                .person_candidates
                .iter()
                .map(|x| x.name.clone())
                .collect();
            assert!(!cand_names.is_empty());
            let first_name = cand_names[0].clone();
            let first = c
                .person_candidates
                .iter()
                .find(|x| x.name == first_name)
                .cloned()
                .unwrap();
            let p = apply_person_candidate(&c.id, first).unwrap();
            assert!(!p.case_ids.is_empty());
            let mid = get_case(&c.id).unwrap();
            assert!(
                !mid.person_candidates.iter().any(|x| x.name == first_name),
                "applied candidate must be removed from case.person_candidates"
            );
            // remaining candidates (if any) keep pending; clear all
            let rest: Vec<_> = mid.person_candidates.clone();
            for cand in rest {
                apply_person_candidate(&c.id, cand).unwrap();
            }
            let after = get_case(&c.id).unwrap();
            assert!(
                after.person_candidates.is_empty(),
                "all applied → candidates empty"
            );
            let dash_clear = get_today_dashboard().unwrap();
            assert!(
                !dash_clear
                    .pending_person_cases
                    .iter()
                    .any(|x| x.id == c.id),
                "after all applies, case must leave 待确认人物"
            );
            let detail = get_person_detail(&p.id).unwrap();
            assert!(detail.related_cases.iter().any(|x| x.id == c.id));
            assert!(!detail.person.candidate_updates.is_empty());

            // meeting case on dashboard
            let meet = attach_meeting_case(
                "evt-1".into(),
                "周会".into(),
                "开场结论：本周交付 A".into(),
            )
            .unwrap();
            assert_eq!(meet.calendar_event_id.as_deref(), Some("evt-1"));
            assert_eq!(get_case(&meet.id).unwrap().title, "会前：周会");
            let dash_m = get_today_dashboard().unwrap();
            assert!(
                dash_m.meeting_cases.iter().any(|x| x.id == meet.id),
                "meeting Case must appear in today.meeting_cases"
            );
            assert!(dash_m.idea_of_day.is_some());

            // pipeline offline note
            let state = AppState::new();
            let rt = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            let draft = create_rescue_case("再来一单".into(), vec![], None).unwrap();
            let analyzed = rt
                .block_on(analyze_case(&state, &draft.id, None, None))
                .unwrap();
            assert!(
                !analyzed.pipeline_note.is_empty(),
                "pipeline_note should be set on offline path"
            );
            assert!(
                analyzed.pipeline_note.contains("离线")
                    || analyzed.pipeline_note.contains("FORCE")
                    || analyzed.pipeline_note.contains("技能"),
                "note={}",
                analyzed.pipeline_note
            );
        });
    }

    #[test]
    fn egress_audit_and_material_store_roundtrip() {
        with_temp_env(|| {
            let c = create_manual_case(
                "出域测".into(),
                "目标".into(),
                "判断".into(),
                "原材料一段较长的聊天记录用来测截断".into(),
            )
            .unwrap();
            // 离线路径不应自动写 egress；手动 record 模拟在线成功
            let entry = record_egress_audit(
                "analyze",
                Some(&c.id),
                "minimax-cn",
                "MiniMax-M3",
                &format!(
                    "system:…\nuser:破事：{}\n目标：{}",
                    c.input,
                    c.goal
                ),
            )
            .unwrap();
            assert_eq!(entry.purpose, "analyze");
            assert_eq!(entry.case_id.as_deref(), Some(c.id.as_str()));
            assert!(!entry.summary.is_empty());
            assert!(entry.char_count > 0);

            let list = list_egress_audits(10).unwrap();
            assert_eq!(list.len(), 1);
            assert_eq!(list[0].id, entry.id);

            // 二次 load
            let again = Store::default_from_env().unwrap().load().unwrap();
            assert_eq!(again.egress_audits.len(), 1);
            assert_eq!(again.egress_audits[0].provider, "minimax-cn");

            // 材料闭环
            let c2 = add_case_material(
                &c.id,
                Material {
                    id: "mat-x".into(),
                    kind: "chat".into(),
                    raw: "对方：周三前给一版".into(),
                    parsed: Some("peer".into()),
                    local_only: true,
                },
            )
            .unwrap();
            assert_eq!(c2.materials.len(), 1);
            assert!(c2.materials[0].raw.contains("周三"));
            let reloaded = get_case(&c.id).unwrap();
            assert_eq!(reloaded.materials.len(), 1);

            clear_egress_audits().unwrap();
            assert!(list_egress_audits(5).unwrap().is_empty());
        });
    }

    /// SKILLS 全量目录 + Tool 详情：离线走默认 load；有目录/tool 定义可测
    #[test]
    fn skills_tool_catalog_and_offline_advice_path() {
        with_temp_env(|| {
            // 全量目录含 name/trigger/inputs
            let idx = skills::catalog_index_prompt();
            assert!(idx.contains("1.4"));
            assert!(idx.contains("向上汇报") || idx.contains("trigger"));
            assert_eq!(skills::catalog().len(), 40);

            // Tool 加载详情
            let (detail, cards) =
                skills::execute_load_skills_tool(r#"{"skill_ids":["1.4","1.2"]}"#);
            assert!(detail.contains("方法论") || detail.contains("thinking"));
            assert_eq!(cards.len(), 2);

            let routing = skills::system_skill_routing_preamble("测试任务");
            assert!(routing.contains("load_skills"));
            assert!(routing.contains("1.1"));

            let case = create_rescue_case(
                "刘总让我明天汇报凤凰项目进度".into(),
                vec![],
                None,
            )
            .unwrap();
            let mut case = get_case(&case.id).unwrap();
            case.goal = "把结论风险资源说清楚".into();
            case.status = CaseStatus::NeedAction;
            upsert_case(case.clone()).unwrap();

            let state = AppState::new();
            let rt = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            // FORCE_OFFLINE → 默认 skill 塑形
            let advised = rt
                .block_on(generate_advice(
                    &state,
                    &case.id,
                    Some(case.goal.clone()),
                    None,
                    None,
                ))
                .unwrap();

            assert!(
                advised.pipeline_note.contains("技能") || advised.pipeline_note.contains("离线"),
                "note={}",
                advised.pipeline_note
            );
            assert!(!advised.advice.speech.is_empty());
            assert!(!advised.advice.judge.is_empty());
        });
    }

    #[test]
    fn manual_crud_and_enrich_relationships() {
        with_temp_env(|| {
            let c = create_manual_case(
                "手动记的事".into(),
                "要个结果".into(),
                "我觉得对方在试压".into(),
                "张伟催凤凰项目".into(),
            )
            .unwrap();
            assert_eq!(c.title, "手动记的事");
            assert!(c.user_notes.contains("试压"));
            assert_eq!(c.status, CaseStatus::NeedAction);

            let person = create_person_manual(
                "手动王".into(),
                "老板".into(),
                "要结论".into(),
                "在意风险".into(),
                "我的判断：难搞但专业".into(),
            )
            .unwrap();
            assert_eq!(person.name, "手动王");

            let project = create_project_manual(
                "手建项目".into(),
                "交付".into(),
                vec!["缺人".into()],
                vec![],
                vec![],
            )
            .unwrap();

            let c = link_person_to_case(&c.id, &person.id).unwrap();
            let c = link_project_to_case(&c.id, &project.id).unwrap();
            assert!(c.person_ids.contains(&person.id));
            assert!(c.project_ids.contains(&project.id));

            let c = unlink_person_from_case(&c.id, &person.id).unwrap();
            assert!(!c.person_ids.contains(&person.id));
            assert!(!get_person(&person.id).unwrap().case_ids.contains(&c.id));

            // offline enrich + apply links 张伟 / 凤凰项目
            let enrich = parse::offline_entity_enrichment(&c.input, &c.goal, &[]);
            assert!(!enrich.persons.is_empty() || !enrich.projects.is_empty());
            let (c2, _) = apply_entity_enrichment(&c.id, enrich).unwrap();
            assert!(
                !c2.person_ids.is_empty() || !c2.project_ids.is_empty(),
                "enrich should link something"
            );

            set_case_user_notes(&c.id, "更新后的判断".into()).unwrap();
            assert_eq!(get_case(&c.id).unwrap().user_notes, "更新后的判断");

            delete_person(&person.id).unwrap();
            assert!(get_person(&person.id).is_err());
            delete_project(&project.id).unwrap();
            assert!(get_project(&project.id).is_err());
        });
    }

    #[test]
    fn progressive_notes_risks_reload_roundtrip() {
        with_temp_env(|| {
            let now = now_iso();
            let mut person = Person::new("p-note", "赵敏", "产品", "初记", &now);
            person.how_to_work = "先对齐目标再排期".into();
            person.cares_about = "本周评审".into();
            upsert_person(person).unwrap();

            let mut project = Project::new("pr-risk", "北极星", "Q3 上线", &now);
            project.risks = vec!["人力不足".into()];
            project.blockers = vec!["依赖法务".into()];
            upsert_project(project).unwrap();

            // mutate via upsert (real path)
            let mut p = get_person("p-note").unwrap();
            p.notes = "补充：偏好书面确认".into();
            p.how_to_work = "邮件确认范围".into();
            upsert_person(p).unwrap();

            let mut pr = get_project("pr-risk").unwrap();
            pr.risks.push("排期被砍".into());
            upsert_project(pr).unwrap();

            // reload detail APIs
            let pd = get_person_detail("p-note").unwrap();
            assert!(pd.person.notes.contains("书面确认"));
            assert_eq!(pd.person.how_to_work, "邮件确认范围");

            let prd = get_project_detail("pr-risk").unwrap();
            assert!(prd.project.risks.iter().any(|r| r.contains("排期")));
            assert!(prd.project.blockers.iter().any(|b| b.contains("法务")));

            let dash = get_today_dashboard().unwrap();
            assert!(
                dash.project_risk_hints.iter().any(|h| h.contains("北极星")),
                "risks should surface on today: {:?}",
                dash.project_risk_hints
            );
        });
    }

    /// 端到端：create → link → upsert(模拟前端漏传 caseIds) → enrich apply → unlink → delete
    /// 二次 load 后双向 id 一致。驱动真实 services 入口。
    #[test]
    fn entity_crud_link_enrich_delete_store_roundtrip() {
        with_temp_env(|| {
            let c = create_manual_case(
                "关系端到端".into(),
                "挂上人与项目".into(),
                "判断：对方在加压".into(),
                "张伟催凤凰项目，还要抄送刘总".into(),
            )
            .unwrap();

            let person = create_person_manual(
                "张伟".into(),
                "同事".into(),
                "要书面".into(),
                "进度".into(),
                "初建".into(),
            )
            .unwrap();
            let project = create_project_manual(
                "凤凰项目".into(),
                "交付".into(),
                vec!["延期风险".into()],
                vec!["资源紧".into()],
                vec![],
            )
            .unwrap();

            // link 双向
            let c = link_person_to_case(&c.id, &person.id).unwrap();
            let c = link_project_to_case(&c.id, &project.id).unwrap();
            assert!(c.person_ids.contains(&person.id));
            assert!(c.project_ids.contains(&project.id));
            assert!(get_person(&person.id).unwrap().case_ids.contains(&c.id));
            assert!(get_project(&project.id).unwrap().case_ids.contains(&c.id));

            // 模拟前端 upsert 漏传 case_ids=[] —— 不得抹掉关联
            let mut p_wipe = get_person(&person.id).unwrap();
            p_wipe.how_to_work = "改成先对齐再排期".into();
            p_wipe.case_ids = vec![]; // 前端 optional 漏传
            let p_saved = upsert_person(p_wipe).unwrap();
            assert!(
                p_saved.case_ids.contains(&c.id),
                "upsert must preserve case_ids when client sends empty: {:?}",
                p_saved.case_ids
            );
            assert_eq!(p_saved.how_to_work, "改成先对齐再排期");

            let mut pr_wipe = get_project(&project.id).unwrap();
            pr_wipe.goal_one_liner = "本周交付".into();
            pr_wipe.case_ids = vec![];
            let pr_saved = upsert_project(pr_wipe).unwrap();
            assert!(
                pr_saved.case_ids.contains(&c.id),
                "project upsert must preserve case_ids"
            );

            // detail 两侧可读
            let pd = get_person_detail(&person.id).unwrap();
            assert!(pd.related_cases.iter().any(|x| x.id == c.id));
            let prd = get_project_detail(&project.id).unwrap();
            assert!(prd.related_cases.iter().any(|x| x.id == c.id));

            // enrichment apply：新建刘总 + 挂接 + 画像
            let enrich = EntityEnrichment {
                persons: vec![
                    PersonEnrichItem {
                        name: "刘总".into(),
                        role_hint: "老板".into(),
                        how_to_work: "要结论".into(),
                        cares_about: "风险".into(),
                        notes: "enrich新建".into(),
                        link: true,
                    },
                    PersonEnrichItem {
                        name: "张伟".into(),
                        role_hint: "接口人".into(),
                        how_to_work: "enrich后合作".into(),
                        cares_about: "deadline".into(),
                        notes: "enrich更新".into(),
                        link: true,
                    },
                ],
                projects: vec![ProjectEnrichItem {
                    name: "凤凰项目".into(),
                    goal_one_liner: "Q3".into(),
                    risks: vec!["合规".into()],
                    blockers: vec![],
                    link: true,
                }],
                case_user_notes: "enrich补充判断".into(),
                summary: "挂老板+更新张伟".into(),
            };
            // 先放一个候选，apply 后应清掉同名
            with_store(|_, data| {
                if let Some(case) = data.cases.iter_mut().find(|x| x.id == c.id) {
                    case.person_candidates.push(PersonCandidate {
                        name: "刘总".into(),
                        role_hint: "老板".into(),
                        note: "候选".into(),
                    });
                }
                Ok(())
            })
            .unwrap();

            let (c2, _) = apply_entity_enrichment(&c.id, enrich).unwrap();
            assert!(
                c2.person_ids.len() >= 2,
                "should link 张伟+刘总: {:?}",
                c2.person_ids
            );
            assert!(c2.user_notes.contains("enrich补充判断") || c2.user_notes.contains("加压"));
            assert!(
                !c2.person_candidates.iter().any(|x| x.name == "刘总"),
                "applied name cleared from candidates"
            );
            let liu = list_persons()
                .unwrap()
                .into_iter()
                .find(|p| p.name == "刘总")
                .expect("刘总 created");
            assert!(c2.person_ids.contains(&liu.id));
            assert!(liu.case_ids.contains(&c.id));
            let zhang = get_person(&person.id).unwrap();
            assert!(zhang.how_to_work.contains("enrich") || zhang.notes.contains("enrich"));

            // unlink 双向
            let c3 = unlink_person_from_case(&c.id, &liu.id).unwrap();
            assert!(!c3.person_ids.contains(&liu.id));
            assert!(!get_person(&liu.id).unwrap().case_ids.contains(&c.id));

            let c4 = unlink_project_from_case(&c.id, &project.id).unwrap();
            assert!(!c4.project_ids.contains(&project.id));
            assert!(!get_project(&project.id).unwrap().case_ids.contains(&c.id));

            // re-link then delete person → case 引用清
            link_person_to_case(&c.id, &liu.id).unwrap();
            delete_person(&liu.id).unwrap();
            assert!(get_person(&liu.id).is_err());
            assert!(!get_case(&c.id).unwrap().person_ids.contains(&liu.id));
            assert!(!list_persons().unwrap().iter().any(|p| p.id == liu.id));

            // delete project
            link_project_to_case(&c.id, &project.id).unwrap();
            delete_project(&project.id).unwrap();
            assert!(get_project(&project.id).is_err());
            assert!(!get_case(&c.id).unwrap().project_ids.contains(&project.id));

            // delete case → person reverse case_ids 清
            link_person_to_case(&c.id, &person.id).unwrap();
            delete_case(&c.id).unwrap();
            assert!(get_case(&c.id).is_err());
            assert!(!get_person(&person.id).unwrap().case_ids.contains(&c.id));

            // 二次 load 整库
            let data = Store::default_from_env().unwrap().load().unwrap();
            assert!(!data.cases.iter().any(|x| x.id == c.id));
            assert!(data.persons.iter().any(|p| p.id == person.id));
            assert!(!data.persons.iter().any(|p| p.id == liu.id));
            assert!(!data.projects.iter().any(|p| p.id == project.id));
        });
    }
}
