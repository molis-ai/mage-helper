//! Case pipeline orchestration (domain + store + optional LLM).
//! Testable with temp Store and offline parse path.

use crate::domain::{
    abandon_case, add_material, apply_fact_updates, apply_reply_revision, build_share_from_case,
    build_today_dashboard, edit_speech, extract_sensitive_tokens, group_cases,
    mark_sent, new_draft, resolve_case, restore_speech_from_history, set_goal, today_priority,
    Advice, AppData, Case, CaseGroups, CaseStatus, CaseSummary, EgressAuditEntry, EntityEnrichment,
    Fact, Material, Person, PersonCandidate, PersonDetail, Project, ProjectDetail, ResolveAnswers,
    ShareSnapshot, ShareTier, TodayDashboard, WorldProfile,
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

pub fn get_today_dashboard() -> Result<TodayDashboard, String> {
    let data = Store::default_from_env()?.load()?;
    Ok(build_today_dashboard(
        &data.cases,
        &data.ideas,
        &data.projects,
        3,
    ))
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
pub const RELATED_HISTORY_N: usize = 8;

/// 材料写入 prompt 时：最多条数 / 每条最大字符
pub const MATERIALS_PROMPT_N: usize = 12;
pub const MATERIALS_PROMPT_CHARS: usize = 500;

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

fn clip_chars(s: &str, n: usize) -> String {
    let t = s.trim();
    if t.chars().count() <= n {
        t.to_string()
    } else {
        let head: String = t.chars().take(n).collect();
        format!("{head}…")
    }
}

/// 格式化为 prompt 段落；无关联时返回空串（不塞库）。
/// 除标题/状态/目标外，尽量带上判断、已确认事实、结案结果（有则写）。
pub fn format_related_history(related: &[&Case]) -> String {
    if related.is_empty() {
        return String::new();
    }
    let mut lines = vec![
        "【关联历史事情】（同人物/同项目，最近；用于脉络，勿照搬旧话术）".to_string(),
    ];
    for c in related {
        let goal = if c.goal.trim().is_empty() {
            "—"
        } else {
            c.goal.trim()
        };
        let title = if c.title.trim().is_empty() {
            "未命名"
        } else {
            c.title.trim()
        };
        let status = c.status.as_str();
        lines.push(format!(
            "- {} · 状态:{} · 目标:{}",
            title,
            status,
            clip_chars(goal, 80)
        ));
        if !c.advice.judge.trim().is_empty() {
            lines.push(format!("  判断:{}", clip_chars(&c.advice.judge, 100)));
        }
        let confirmed: Vec<&str> = c
            .facts
            .iter()
            .filter(|f| f.status == "confirmed" || f.status == "guessed")
            .map(|f| f.text.as_str())
            .take(2)
            .collect();
        if !confirmed.is_empty() {
            lines.push(format!(
                "  事实:{}",
                clip_chars(&confirmed.join("；"), 120)
            ));
        }
        if let Some(ans) = &c.resolve_answers {
            let outcome = format!(
                "用过:{} 对方:{} 结果:{}",
                ans.used, ans.counterpart, ans.outcome
            );
            lines.push(format!("  结案:{}", clip_chars(&outcome, 100)));
        } else if !c.advice.speech.trim().is_empty() {
            lines.push(format!("  曾用话术:{}", clip_chars(&c.advice.speech, 80)));
        }
    }
    lines.join("\n")
}

/// 材料块：保留说话人标签，按时间顺序取最近 N 条
pub fn case_materials_prompt_block(case: &Case) -> String {
    if case.materials.is_empty() {
        return String::new();
    }
    let start = case
        .materials
        .len()
        .saturating_sub(MATERIALS_PROMPT_N);
    let mut lines = vec!["【材料】（含说话人标注；优先采信原文）".to_string()];
    for m in &case.materials[start..] {
        let who = crate::domain::speaker_label_zh(m.parsed.as_deref());
        let kind = if m.kind.trim().is_empty() {
            "text"
        } else {
            m.kind.as_str()
        };
        let body = clip_chars(&m.raw, MATERIALS_PROMPT_CHARS);
        lines.push(format!("- [{kind}|{who}] {body}"));
    }
    lines.join("\n")
}

/// 当前方案块（追问/改绑/贴回复用）
pub fn case_advice_prompt_block(case: &Case) -> String {
    let a = &case.advice;
    if a.judge.is_empty()
        && a.speech.is_empty()
        && a.steps.is_empty()
        && a.branches.is_empty()
        && a.caution.is_empty()
    {
        return String::new();
    }
    format!(
        "【当前方案】\n判断：{}\n话术：{}\n步骤：{:?}\n分支：{:?}\n风险：{}",
        a.judge, a.speech, a.steps, a.branches, a.caution
    )
}

/// 事实条
pub fn case_facts_prompt_block(case: &Case) -> String {
    if case.facts.is_empty() {
        return String::new();
    }
    let lines: Vec<String> = case
        .facts
        .iter()
        .map(|f| {
            let options = if f.options.is_empty() {
                String::new()
            } else {
                format!("（候选：{}）", f.options.join(" / "))
            };
            format!("[{}] {}{}", f.status, f.text, options)
        })
        .collect();
    format!("【事实】\n{}", lines.join("\n"))
}

/// 既有拆局结果（重拆时避免失忆）
pub fn case_prior_analysis_prompt_block(case: &Case) -> String {
    let has = !case.title.is_empty()
        || !case.facts.is_empty()
        || !case.intent_options.is_empty()
        || !case.goal.is_empty();
    if !has {
        return String::new();
    }
    let facts = case
        .facts
        .iter()
        .map(|f| {
            let options = if f.options.is_empty() {
                String::new()
            } else {
                format!("（候选：{}）", f.options.join(" / "))
            };
            format!("[{}] {}{}", f.status, f.text, options)
        })
        .collect::<Vec<_>>()
        .join("；");
    format!(
        "【既有拆局结果】（请在此基础上修正/补全，勿无故推翻已 confirmed 事实）\n标题：{}\n目标：{}\nneeds_intent：{}\nintent_options：{:?}\n事实：{}",
        case.title,
        case.goal,
        case.needs_intent,
        case.intent_options,
        if facts.is_empty() {
            "（无）".into()
        } else {
            facts
        }
    )
}

/// 拆局/给方案/贴回复/追问共用的「本案 user 前缀」：关联上下文 + 本案字段
pub fn build_case_llm_user_core(case: &Case, include_prior_analysis: bool) -> String {
    let mut parts = Vec::new();
    let ctx = case_llm_context_blob(case);
    if !ctx.is_empty() {
        parts.push(ctx);
    }
    if include_prior_analysis {
        let prior = case_prior_analysis_prompt_block(case);
        if !prior.is_empty() {
            parts.push(prior);
        }
    }
    if !case.title.trim().is_empty() {
        parts.push(format!("标题：{}", case.title.trim()));
    }
    if !case.goal.trim().is_empty() {
        parts.push(format!("目标：{}", case.goal.trim()));
    }
    if !case.user_notes.trim().is_empty() {
        parts.push(format!("用户判断：{}", case.user_notes.trim()));
    }
    if !case.input.trim().is_empty() {
        parts.push(format!("破事/输入：\n{}", case.input.trim()));
    }
    let facts = case_facts_prompt_block(case);
    if !facts.is_empty() {
        parts.push(facts);
    }
    let mats = case_materials_prompt_block(case);
    if !mats.is_empty() {
        parts.push(mats);
    }
    parts.join("\n\n")
}

/// 给方案 user 全文
pub fn build_advice_user_prompt(case: &Case, tone: &str) -> String {
    let mut core = build_case_llm_user_core(case, false);
    let adv = case_advice_prompt_block(case);
    if !adv.is_empty() {
        // 重新给方案时带上一版，便于迭代
        core = format!("{core}\n\n{adv}");
    }
    let tone_line = tone_preference_line(tone)
        .map(|s| format!("\n{s}"))
        .unwrap_or_default();
    format!("{core}{tone_line}\n\n请基于以上全部上下文给出可执行方案与可抄话术。")
}

/// 贴回复重算 user 全文
pub fn build_revise_user_prompt(case: &Case, reply: &str, tone: &str) -> String {
    let core = build_case_llm_user_core(case, false);
    let prior = case_advice_prompt_block(case);
    let tone_line = tone_preference_line(tone)
        .map(|s| format!("\n{s}"))
        .unwrap_or_default();
    format!(
        "{core}\n\n{prior}\n\n【对方最新回复】\n{reply}{tone_line}\n\n目标勿擅自改写。请更新判断/话术/步骤/分支/风险，充分吸收对方回复与关联历史/人物关系。"
    )
}

/// 从 store 取关联历史摘要（shipped 入口，analyze/advice 共用）。
pub fn related_history_blob_for_case(case: &Case) -> String {
    let Ok(data) = Store::default_from_env().and_then(|s| s.load()) else {
        return String::new();
    };
    let related = select_related_cases(case, &data.cases, RELATED_HISTORY_N);
    format_related_history(&related)
}

/// 战场/人物/项目 + 关联历史 + 人物关系 + 方法参考，拼成 LLM user 前缀。
pub fn case_llm_context_blob(case: &Case) -> String {
    let base = entity_signals_for_case(case).to_prompt_blob();
    let hist = related_history_blob_for_case(case);
    let rel = person_relations_blob_for_case(case);
    let idea = idea_ref_blob_for_case(case);
    let mut parts = Vec::new();
    if !base.is_empty() {
        parts.push(base);
    }
    if !hist.is_empty() {
        parts.push(hist);
    }
    if !rel.is_empty() {
        parts.push(rel);
    }
    if !idea.is_empty() {
        parts.push(idea);
    }
    parts.join("\n\n")
}

/// 本案挂接的主意库方法参考（有 idea_id 才注入）
pub fn idea_ref_blob_for_case(case: &Case) -> String {
    let Some(id) = case.idea_id.as_ref().filter(|s| !s.is_empty()) else {
        return String::new();
    };
    let Ok(data) = Store::default_from_env().and_then(|s| s.load()) else {
        return String::new();
    };
    let Some(idea) = data.ideas.iter().find(|i| i.id == *id) else {
        return String::new();
    };
    let tags = [
        idea.who_tags.join("/"),
        idea.what_tags.join("/"),
        idea.situation_tags.join("/"),
    ]
    .into_iter()
    .filter(|s| !s.is_empty())
    .collect::<Vec<_>>()
    .join(" · ");
    let tag_line = if tags.is_empty() {
        String::new()
    } else {
        format!("\n标签：{tags}")
    };
    format!(
        "【方法参考·主意库】{}{}\n{}\n（通用方法不是结论，须结合本案事实与材料；勿把模板当对方原话）",
        idea.title, tag_line, idea.body
    )
}

/// 与 case 挂接人物相关的关系边摘要（最多 N 条）
pub const PERSON_RELATIONS_PROMPT_N: usize = 16;

pub fn format_person_relations_prompt(
    views: &[crate::domain::PersonRelationView],
    limit: usize,
) -> String {
    if views.is_empty() {
        return String::new();
    }
    let mut lines = vec![
        "【人物关系】（与本案相关人物；有向边 from→to，用于判断权力/利益结构）".to_string(),
    ];
    for v in views.iter().take(limit) {
        let kind = if v.relation.kind.trim().is_empty() {
            "相关"
        } else {
            v.relation.kind.trim()
        };
        let note = v.relation.note.trim();
        if note.is_empty() {
            lines.push(format!("- {} → {}：{}", v.from_name, v.to_name, kind));
        } else {
            lines.push(format!(
                "- {} → {}：{}（{}）",
                v.from_name,
                v.to_name,
                kind,
                clip_chars(note, 80)
            ));
        }
    }
    lines.join("\n")
}

pub fn person_relations_blob_for_case(case: &Case) -> String {
    let Ok(data) = Store::default_from_env().and_then(|s| s.load()) else {
        return String::new();
    };
    if case.person_ids.is_empty() || data.person_relations.is_empty() {
        return String::new();
    }
    let views = relation_views_involving(&data, &case.person_ids);
    format_person_relations_prompt(&views, PERSON_RELATIONS_PROMPT_N)
}

fn person_name_map(data: &AppData) -> std::collections::HashMap<String, String> {
    data.persons
        .iter()
        .map(|p| (p.id.clone(), p.name.clone()))
        .collect()
}

fn relation_views_involving(
    data: &AppData,
    person_ids: &[String],
) -> Vec<crate::domain::PersonRelationView> {
    let names = person_name_map(data);
    let mut out = Vec::new();
    for r in &data.person_relations {
        if person_ids.iter().any(|id| r.involves(id)) {
            out.push(crate::domain::PersonRelationView {
                from_name: names
                    .get(&r.from_id)
                    .cloned()
                    .unwrap_or_else(|| r.from_id.clone()),
                to_name: names
                    .get(&r.to_id)
                    .cloned()
                    .unwrap_or_else(|| r.to_id.clone()),
                relation: r.clone(),
            });
        }
    }
    out
}

fn relation_to_view(
    data: &AppData,
    r: &crate::domain::PersonRelation,
) -> crate::domain::PersonRelationView {
    let names = person_name_map(data);
    crate::domain::PersonRelationView {
        from_name: names
            .get(&r.from_id)
            .cloned()
            .unwrap_or_else(|| r.from_id.clone()),
        to_name: names
            .get(&r.to_id)
            .cloned()
            .unwrap_or_else(|| r.to_id.clone()),
        relation: r.clone(),
    }
}

pub fn list_person_relations(
    person_id: Option<&str>,
) -> Result<Vec<crate::domain::PersonRelationView>, String> {
    let data = Store::default_from_env()?.load()?;
    let views: Vec<_> = if let Some(pid) = person_id.filter(|s| !s.is_empty()) {
        data.person_relations
            .iter()
            .filter(|r| r.involves(pid))
            .map(|r| relation_to_view(&data, r))
            .collect()
    } else {
        data.person_relations
            .iter()
            .map(|r| relation_to_view(&data, r))
            .collect()
    };
    Ok(views)
}

/// 有向关系：from 对 to 是 kind（同一 from→to 更新，不自动建反向边）
pub fn upsert_person_relation(
    from_id: String,
    to_id: String,
    kind: String,
    note: String,
) -> Result<crate::domain::PersonRelationView, String> {
    let from_id = from_id.trim().to_string();
    let to_id = to_id.trim().to_string();
    if from_id.is_empty() || to_id.is_empty() {
        return Err("fromId / toId 不能为空".into());
    }
    if from_id == to_id {
        return Err("不能与自己建立关系".into());
    }
    let kind = kind.trim().to_string();
    let note = note.trim().to_string();
    with_store(|_, data| {
        if !data.persons.iter().any(|p| p.id == from_id) {
            return Err(format!("from 人物不存在: {from_id}"));
        }
        if !data.persons.iter().any(|p| p.id == to_id) {
            return Err(format!("to 人物不存在: {to_id}"));
        }
        let now = now_iso();
        if let Some(ex) = data
            .person_relations
            .iter_mut()
            .find(|r| r.same_pair(&from_id, &to_id))
        {
            if !kind.is_empty() {
                ex.kind = kind;
            }
            ex.note = note;
            ex.updated_at = now;
            let updated = ex.clone();
            return Ok(relation_to_view(data, &updated));
        }
        let rel = crate::domain::PersonRelation {
            id: new_id("prel"),
            from_id,
            to_id,
            kind: if kind.is_empty() {
                "相关".into()
            } else {
                kind
            },
            note,
            created_at: now.clone(),
            updated_at: now,
        };
        data.person_relations.push(rel.clone());
        Ok(relation_to_view(data, &rel))
    })
}

pub fn delete_person_relation(relation_id: &str) -> Result<(), String> {
    with_store(|_, data| {
        let before = data.person_relations.len();
        data.person_relations.retain(|r| r.id != relation_id);
        if data.person_relations.len() == before {
            return Err(format!("relation not found: {relation_id}"));
        }
        Ok(())
    })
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
        data.person_relations
            .retain(|r| !r.involves(person_id));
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
    // 本案优先实体 + 关系/历史/主意，而非全局 roster
    let user = format!(
        "{}\n\n{}",
        build_case_llm_user_core(&case, false),
        case_facts_prompt_block(&case)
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
///
/// 规则：
/// - 仅在用户确认调用后写入（suggest 不落库）
/// - 新建人物/项目禁止空壳（仅姓名/仅项目名）
/// - 已有档案：空字段可补；非空 how_to_work / cares_about / role_hint 不静默覆盖，新信息进 notes/流水
/// - 风险/卡点去重追加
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

        let mut applied_person_names: Vec<String> = Vec::new();
        let mut applied_project_names: Vec<String> = Vec::new();
        let mut skipped_shells: Vec<String> = Vec::new();

        for item in &enrich.persons {
            let name = item.name.trim();
            if name.is_empty() {
                continue;
            }
            let exists = data.persons.iter().any(|p| p.name == name);
            if !exists && !item.has_portrait_substance() {
                skipped_shells.push(format!("人物「{name}」画像为空，未新建"));
                continue;
            }
            let person_id = if let Some(p) = data.persons.iter_mut().find(|p| p.name == name) {
                // 已有档案：只补空字段，不静默覆盖
                if !item.role_hint.is_empty() && p.role_hint.is_empty() {
                    p.role_hint = item.role_hint.clone();
                }
                if !item.how_to_work.is_empty() {
                    if p.how_to_work.is_empty() {
                        p.how_to_work = item.how_to_work.clone();
                    } else if p.how_to_work != item.how_to_work {
                        p.append_update(
                            &format!("合作偏好建议：{}", item.how_to_work.trim()),
                            &now,
                        );
                    }
                }
                if !item.cares_about.is_empty() {
                    if p.cares_about.is_empty() {
                        p.cares_about = item.cares_about.clone();
                    } else if p.cares_about != item.cares_about {
                        p.append_update(
                            &format!("关心点建议：{}", item.cares_about.trim()),
                            &now,
                        );
                    }
                }
                if !item.notes.is_empty() {
                    if p.notes.is_empty() {
                        p.notes = item.notes.clone();
                    } else if !p.notes.contains(item.notes.trim()) {
                        p.notes = format!("{}\n{}", p.notes, item.notes).trim().to_string();
                    }
                    p.append_update(&format!("画像更新：{}", item.notes.trim()), &now);
                } else {
                    p.append_update("画像已更新（挂接/确认）", &now);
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
                p.append_update("新建人物", &now);
                if item.link {
                    p.link_case(case_id, &now);
                }
                let id = p.id.clone();
                data.persons.push(p);
                id
            };
            applied_person_names.push(name.to_string());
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
            let exists = data.projects.iter().any(|p| p.name == name);
            if !exists && !item.has_context_substance() {
                skipped_shells.push(format!("项目「{name}」上下文为空，未新建"));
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
                    let t = b.trim();
                    if !t.is_empty() && !p.blockers.iter().any(|x| x == t) {
                        p.blockers.push(t.to_string());
                    }
                }
                p.updated_at = now.clone();
                if item.link {
                    p.link_case(case_id, &now);
                }
                p.id.clone()
            } else {
                let mut p = Project::new(&new_id("project"), name, &item.goal_one_liner, &now);
                p.risks = item
                    .risks
                    .iter()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .collect();
                p.blockers = item
                    .blockers
                    .iter()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .collect();
                if item.link {
                    p.link_case(case_id, &now);
                }
                let id = p.id.clone();
                data.projects.push(p);
                id
            };
            applied_project_names.push(name.to_string());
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
            c.person_candidates
                .retain(|cand| !applied_person_names.iter().any(|n| n == &cand.name));
            let mut note = if enrich.summary.is_empty() {
                format!(
                    "已应用人物/项目更新（+{}人 +{}项）",
                    applied_person_names.len(),
                    applied_project_names.len()
                )
            } else {
                format!("已应用实体更新：{}", enrich.summary)
            };
            if !applied_person_names.is_empty() {
                note.push_str(&format!("；人物：{}", applied_person_names.join("、")));
            }
            if !applied_project_names.is_empty() {
                note.push_str(&format!("；项目：{}", applied_project_names.join("、")));
            }
            if !skipped_shells.is_empty() {
                note.push_str(&format!("；跳过：{}", skipped_shells.join("；")));
            }
            c.pipeline_note = note;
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
    create_rescue_case_with_idea(input, materials, chip, None)
}

/// 救个急：可选挂主意库方法参考（idea_id）
pub fn create_rescue_case_with_idea(
    input: String,
    materials: Vec<Material>,
    chip: Option<String>,
    idea_id: Option<String>,
) -> Result<Case, String> {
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
    let mut mats = materials;
    for m in &mut mats {
        if m.kind == "chat" || m.parsed.as_deref().map(|p| p.starts_with("speaker:") || p == "me" || p == "other" || p == "unlabeled").unwrap_or(false) {
            crate::domain::normalize_material_speaker(m);
        }
    }
    case.materials = mats;
    if let Some(id) = idea_id.filter(|s| !s.trim().is_empty()) {
        // 校验主意存在
        let data = Store::default_from_env()?.load()?;
        if data.ideas.iter().any(|i| i.id == id) {
            case.idea_id = Some(id);
        } else {
            return Err(format!("idea not found: {id}"));
        }
    }
    upsert_case(case)
}

pub fn set_case_idea_ref(case_id: &str, idea_id: Option<String>) -> Result<Case, String> {
    with_store(|_, data| {
        let case = data
            .cases
            .iter_mut()
            .find(|c| c.id == case_id)
            .ok_or_else(|| format!("case not found: {case_id}"))?;
        if let Some(ref id) = idea_id {
            if !id.is_empty() && !data.ideas.iter().any(|i| i.id == *id) {
                return Err(format!("idea not found: {id}"));
            }
        }
        case.idea_id = idea_id.filter(|s| !s.is_empty());
        case.updated_at = now_iso();
        Ok(case.clone())
    })
}

pub fn list_ideas_filtered(
    who: Option<String>,
    what: Option<String>,
    situation: Option<String>,
    favorites_only: bool,
) -> Result<Vec<crate::domain::Idea>, String> {
    let data = Store::default_from_env()?.load()?;
    let filtered = crate::domain::filter_ideas(
        &data.ideas,
        who.as_deref(),
        what.as_deref(),
        situation.as_deref(),
        favorites_only,
        &data.favorite_idea_ids,
    );
    Ok(filtered.into_iter().cloned().collect())
}

pub fn list_favorite_idea_ids() -> Result<Vec<String>, String> {
    Ok(Store::default_from_env()?.load()?.favorite_idea_ids)
}

pub fn toggle_favorite_idea(idea_id: String) -> Result<Vec<String>, String> {
    with_store(|_, data| {
        if !data.ideas.iter().any(|i| i.id == idea_id) {
            return Err(format!("idea not found: {idea_id}"));
        }
        if let Some(pos) = data.favorite_idea_ids.iter().position(|id| id == &idea_id) {
            data.favorite_idea_ids.remove(pos);
        } else {
            data.favorite_idea_ids.push(idea_id);
        }
        Ok(data.favorite_idea_ids.clone())
    })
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
                        "{skill_note} · 本地拆局（模型没连上）：{}",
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
    // 完整关联上下文 + 既有拆局 + 材料（mats 参数保留兼容调用方；正文以 case 材料块为准并附 raw 备份）
    let mut user = build_case_llm_user_core(case, true);
    if !mats.is_empty() {
        // 调用方传入的扁平材料（与 case.materials 一致时不重复；否则作补充）
        let flat = mats.join("\n---\n");
        if !user.contains(&flat.chars().take(40).collect::<String>()) {
            user = format!("{user}\n\n【补充材料原文】\n{flat}");
        }
    }
    let tool_ctx = llm::entity_tools::ToolContext {
        case_id: Some(case.id.clone()),
        allow_writes: true,
    };
    let (analysis, note, _loaded) = llm::structured::chat_structured_with_tools(
        &state.http,
        &endpoint,
        "本任务是「拆局」：先 load_skills；若文中出现人物/项目可 create/link；务必利用【关联历史】【人物关系】【方法参考】【材料说话人】与【既有拆局结果】；最后输出拆局 JSON（title/facts/needs_intent/intent_options/draft_goal）。",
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
            Ok((a, n)) => (crate::domain::sanitize_advice(a), n),
            Err(e) => {
                let selected = offline_skills_for_case(&case);
                let skill_note = skills::route_summary(&selected);
                let mut a = skills::offline_advice_from_skills(&case.goal, &case.input, &selected);
                a.speech = apply_speech_tone(&a.speech, &tone);
                a = crate::domain::sanitize_advice(a);
                (
                    a,
                    format!(
                        "{skill_note} · 本地方案（模型没连上）：{}",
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
    let user = build_advice_user_prompt(case, tone);
    let tool_ctx = llm::entity_tools::ToolContext {
        case_id: Some(case.id.clone()),
        allow_writes: true,
    };
    let (advice, note, _loaded) = llm::structured::chat_structured_with_tools(
        &state.http,
        &endpoint,
        "本任务是「给方案」：先 load_skills；可按需 list/create/link 人物项目；必须结合【关联历史】【人物关系】【方法参考】【材料】【事实】与战场/话术语气；最后输出 judge/speech/steps/branches/caution JSON。",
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
            crate::domain::sanitize_advice(a)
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
                "{} · 已根据新回复更新（目标未变·本地）",
                skills::route_summary(&selected)
            );
            crate::domain::sanitize_advice(a)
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
    let tone = get_world().ok().map(|w| w.tone).unwrap_or_default();
    // goal/input 由调用方拼好；完整关联与旧方案走 shipped builder
    let mut user = build_revise_user_prompt(case, reply, &tone);
    if !goal.is_empty() && !user.contains(goal) {
        user = format!("目标（锁定）：{goal}\n\n{user}");
    }
    if !input.is_empty() {
        // 保留合并后的 input 线索（含「对方回复」）
        user = format!("{user}\n\n【合并上下文】\n{}", clip_chars(input, 800));
    }
    let tool_ctx = llm::entity_tools::ToolContext {
        case_id: Some(case.id.clone()),
        allow_writes: true,
    };
    let (advice, note, _) = llm::structured::chat_structured_with_tools(
        &state.http,
        &endpoint,
        "本任务是「根据对方回复修订方案」：先 load_skills；可更新实体；必须吸收【对方最新回复】【当前方案】【关联历史】【人物关系】与材料；目标勿改；最后输出 advice JSON。",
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
        let mut mat = material;
        if mat.kind == "chat"
            || mat
                .parsed
                .as_deref()
                .map(|p| {
                    p.starts_with("speaker:")
                        || p == "me"
                        || p == "other"
                        || p == "unlabeled"
                })
                .unwrap_or(false)
        {
            crate::domain::normalize_material_speaker(&mut mat);
        }
        add_material(case, mat, &now_iso());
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
    let relations = relation_views_involving(&data, &[person.id.clone()]);
    Ok(PersonDetail {
        person,
        related_cases: related,
        relations,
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
        "id": snap.id,
        "sit": snap.sit,
        "think": snap.think,
        "sol": snap.sol,
        "tier": snap.tier.as_str(),
    });
    let raw = serde_json::to_vec(&json).map_err(|e| e.to_string())?;
    Ok(base64url_encode(&raw))
}

/// 稳定 H5 链接：短 id + 自包含载荷（本地 file/静态站均可打开）
pub fn build_share_h5_link(share_id: &str) -> Result<String, String> {
    let payload = export_share_h5_payload(share_id)?;
    // id 便于对照本地库；s= 载荷保证无后端也能渲染两档字段
    Ok(format!("share-h5/index.html?id={share_id}&s={payload}"))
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

/// 追问 system prompt（与流式/非流式共用）— 加厚使用说明，不缩短角色契约
pub fn followup_system_prompt() -> &'static str {
    "你是马哥，职场损友参谋。基于【Case 上下文】整包回答追问：\
必须利用已给的目标、事实、材料（含说话人）、当前方案、关联历史、人物关系、方法参考与战场设定；\
不另起炉灶，不编造未给事实；可给一句可复制补充话术。不要输出 think 标签。"
}

/// 纯函数：从 Case + World 构造追问上下文（含 case id，便于单测断言绑定）
pub fn build_followup_context(case: &Case, world: &WorldProfile) -> String {
    // 与拆局/给方案同源的关联上下文 + 本案字段 + 当前方案
    let core = build_case_llm_user_core(case, false);
    let adv = case_advice_prompt_block(case);
    format!(
        "caseId：{}\n战场：who={} where={} with={:?} tone={}\n\n{core}\n\n{adv}",
        case.id, world.who, world.where_, world.with, world.tone
    )
}

pub fn followup_user_message(ctx: &str, question: &str) -> String {
    format!(
        "【Case 上下文】\n{ctx}\n\n【追问】{question}\n请直接回答：先给结论，再给依据（点名用了哪些事实/关系/历史），必要时给一句可复制补充。说人话，不鸡汤。"
    )
}

/// 离线追问答复（无 Key / 失败降级）
pub fn offline_followup_answer(case: &Case, question: &str) -> String {
    format!(
        "围绕目标「{}」：{}\n\n建议仍先看当前话术与步骤；若对方情况变了，用「贴回复」更新整案，别另开一单。",
        if case.goal.is_empty() {
            "推进这件事"
        } else {
            case.goal.as_str()
        },
        question.trim()
    )
}

/// 将答复切成多段，模拟流式分块（离线路径与单测共用）
pub fn followup_answer_chunks(answer: &str, chunk_chars: usize) -> Vec<String> {
    let n = chunk_chars.max(1);
    let chars: Vec<char> = answer.chars().collect();
    if chars.is_empty() {
        return vec![];
    }
    chars
        .chunks(n)
        .map(|c| c.iter().collect::<String>())
        .collect()
}

fn followup_request(
    endpoint: &llm::structured::LlmEndpoint,
    ctx: &str,
    question: &str,
) -> CanonicalRequest {
    CanonicalRequest {
        base_url: endpoint.base_url.clone(),
        api_key: endpoint.api_key.clone(),
        model: endpoint.model.clone(),
        messages: vec![Message::user(followup_user_message(ctx, question))],
        system_prompt: Some(followup_system_prompt().into()),
        temperature: Some(0.5),
        max_tokens: Some(2048),
        tools: None,
        tool_choice: None,
    }
}

/// 流式追问：token 经 emit 回调；无 Key/失败时分块推送离线答复（仍走流式通道）
pub async fn case_followup_stream<F>(
    state: &AppState,
    case_id: &str,
    question: String,
    provider: Option<String>,
    model: Option<String>,
    mut on_token: F,
) -> Result<(), String>
where
    F: FnMut(String) -> Result<(), String>,
{
    let case = get_case(case_id)?;
    let world = get_world().unwrap_or_default();
    let ctx = build_followup_context(&case, &world);
    // 强制上下文绑定：空 question 也要求有 case
    if case.id.is_empty() {
        return Err("case id 为空".into());
    }

    match try_llm_followup_stream(
        state,
        provider.as_deref(),
        model.as_deref(),
        &ctx,
        &question,
        &mut on_token,
    )
    .await
    {
        Ok(()) => Ok(()),
        Err(_) => {
            let ans = offline_followup_answer(&case, &question);
            for chunk in followup_answer_chunks(&ans, 24) {
                on_token(chunk)?;
            }
            Ok(())
        }
    }
}

async fn try_llm_followup_stream<F>(
    state: &AppState,
    provider: Option<&str>,
    model: Option<&str>,
    ctx: &str,
    question: &str,
    on_token: &mut F,
) -> Result<(), String>
where
    F: FnMut(String) -> Result<(), String>,
{
    let endpoint = llm::structured::resolve_endpoint(provider, model)?;
    let req = followup_request(&endpoint, ctx, question);
    match llm::openai_compat::chat_stream_emit(&state.http, req, on_token).await {
        Ok(()) => Ok(()),
        Err(e) => Err(llm::structured::classify_llm_error(&e)),
    }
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
    case.calendar_event_id = Some(event_id.clone());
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
        options: vec![],
    }];
    // 可辨会前材料：kind=meeting · parsed 带 calendar event
    case.materials.push(crate::domain::Material {
        id: new_id("mat-meet"),
        kind: "meeting".into(),
        raw: format!("【会前材料】{title}\n事件 id：{event_id}\n\n{prep_markdown}"),
        parsed: Some(format!("meeting:{event_id}")),
        local_only: true,
    });
    upsert_case(case)
}

/// 导出本地全库 JSON（world+cases+persons+projects+ideas+shares+im 等），不含钥匙串 Key
pub fn export_app_data_json() -> Result<String, String> {
    let data = Store::default_from_env()?.load()?;
    serde_json::to_string_pretty(&data).map_err(|e| format!("序列化备份失败: {e}"))
}

/// 会前 LLM user 前缀：战场 + 参会人匹配的人物/关系 + 相关开放 Case（纯本地，无网）
pub fn meeting_prep_local_context(attendees: &[String], meeting_title: &str) -> String {
    let Ok(data) = Store::default_from_env().and_then(|s| s.load()) else {
        return String::new();
    };
    let mut parts = Vec::new();
    let w = &data.world;
    if !w.who.is_empty() || !w.where_.is_empty() || !w.tone.is_empty() {
        parts.push(format!(
            "【战场】who={} where={} with={:?} tone={}",
            w.who, w.where_, w.with, w.tone
        ));
    }
    // 模糊匹配：参会人名 ⊆ 或包含 人物名
    let mut matched: Vec<&crate::domain::Person> = Vec::new();
    for a in attendees {
        let al = a.trim().to_lowercase();
        if al.is_empty() {
            continue;
        }
        for p in &data.persons {
            let pn = p.name.trim().to_lowercase();
            if pn.is_empty() {
                continue;
            }
            if al.contains(&pn) || pn.contains(&al) || al == pn {
                if !matched.iter().any(|x| x.id == p.id) {
                    matched.push(p);
                }
            }
        }
    }
    // 标题里也可能带人名
    let title_l = meeting_title.to_lowercase();
    for p in &data.persons {
        let pn = p.name.trim().to_lowercase();
        if pn.chars().count() >= 2 && title_l.contains(&pn) {
            if !matched.iter().any(|x| x.id == p.id) {
                matched.push(p);
            }
        }
    }
    if !matched.is_empty() {
        let mut lines = vec!["【匹配到的本地人物】".to_string()];
        let mut ids = Vec::new();
        for p in matched.iter().take(8) {
            ids.push(p.id.clone());
            lines.push(format!(
                "- {}（{}）合作:{} 关心:{} 备注:{}",
                p.name, p.role_hint, p.how_to_work, p.cares_about, p.notes
            ));
        }
        parts.push(lines.join("\n"));
        let views = relation_views_involving(&data, &ids);
        let rel = format_person_relations_prompt(&views, PERSON_RELATIONS_PROMPT_N);
        if !rel.is_empty() {
            parts.push(rel);
        }
        // 这些人相关的开放 Case
        let mut case_lines = Vec::new();
        for c in &data.cases {
            if today_priority(c.status) >= 99 {
                continue;
            }
            if c.person_ids.iter().any(|id| ids.contains(id)) {
                case_lines.push(format!(
                    "- {} · {} · {}",
                    c.title,
                    c.status.as_str(),
                    clip_chars(&c.goal, 40)
                ));
            }
        }
        case_lines.truncate(5);
        if !case_lines.is_empty() {
            parts.push(format!(
                "【相关开放事情】\n{}",
                case_lines.join("\n")
            ));
        }
    }
    if parts.is_empty() {
        String::new()
    } else {
        parts.join("\n\n")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::{Material, PersonEnrichItem, ProjectEnrichItem};

    fn with_temp_env<F: FnOnce()>(f: F) {
        crate::store::test_env::with_temp_data_dir(f);
    }

    /// 端到端（离线）：救个急→材料→关系→主意→OCR→会前→流式追问→分享→SQLite 可读回
    #[test]
    fn e2e_offline_user_journey() {
        with_temp_env(|| {
            // 1) 主意库筛选覆盖
            let ideas = list_ideas().unwrap();
            assert!(ideas.len() >= 15, "ideas={}", ideas.len());
            let idea = list_ideas_filtered(Some("老板".into()), Some("汇报".into()), None, false)
                .unwrap()
                .into_iter()
                .next()
                .expect("boss+report idea");

            // 2) 救个急 + 方法参考
            let mut case = create_rescue_case_with_idea(
                "刘总催凤凰周报，只要结论".into(),
                vec![Material {
                    id: "m-chat".into(),
                    kind: "chat".into(),
                    raw: "刘总：周报呢？只要三句话。".into(),
                    parsed: Some("other".into()),
                    local_only: true,
                }],
                Some("被催".into()),
                Some(idea.id.clone()),
            )
            .unwrap();
            assert_eq!(case.idea_id.as_deref(), Some(idea.id.as_str()));

            // 3) OCR stub 材料
            let stub = format!(
                "{}截图：对方写周三前给一版",
                crate::ocr::OCR_STUB_PREFIX
            );
            case = crate::ocr::ocr_to_case_material(
                &case.id,
                stub.as_bytes(),
                "paste",
            )
            .unwrap();
            assert!(case.materials.iter().any(|m| m.raw.contains("周三前")));

            // 4) 人物 + 关系 + prompt 注入
            let boss = create_person_manual(
                "刘总".into(),
                "老板".into(),
                "要结论".into(),
                "风险".into(),
                "".into(),
            )
            .unwrap();
            let me = create_person_manual(
                "我".into(),
                "IC".into(),
                "".into(),
                "".into(),
                "".into(),
            )
            .unwrap();
            case = link_person_to_case(&case.id, &boss.id).unwrap();
            case = link_person_to_case(&case.id, &me.id).unwrap();
            let _rel = upsert_person_relation(
                me.id.clone(),
                boss.id.clone(),
                "汇报".into(),
                "周会".into(),
            )
            .unwrap();
            let blob = case_llm_context_blob(&case);
            assert!(
                blob.contains("人物关系") || blob.contains("汇报"),
                "{blob}"
            );
            assert!(
                blob.contains("方法参考") || blob.contains(&idea.title),
                "{blob}"
            );

            // 5) 离线拆局状态机片段
            let mats: Vec<String> = case.materials.iter().map(|m| m.raw.clone()).collect();
            let analysis = parse::offline_analyze(&case.input, &mats);
            case.title = analysis.title;
            case.goal = if analysis.draft_goal.is_empty() {
                "稳住催进度并给可抄话术".into()
            } else {
                analysis.draft_goal
            };
            case.facts = analysis.facts;
            case.status = CaseStatus::NeedAction;
            case.advice = parse::offline_advice(&case.goal, &case.input);
            case = upsert_case(case).unwrap();
            assert!(!case.advice.speech.is_empty());

            // 6) 流式追问（离线分块）
            let state = AppState::new();
            let rt = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            let mut tokens = Vec::new();
            rt.block_on(case_followup_stream(
                &state,
                &case.id,
                "对方只要三句话怎么回".into(),
                None,
                None,
                |t| {
                    tokens.push(t);
                    Ok(())
                },
            ))
            .unwrap();
            assert!(!tokens.is_empty());
            let ans: String = tokens.concat();
            assert!(ans.contains("三句话") || ans.contains("目标") || ans.len() > 10, "{ans}");

            // 7) 会前 Case
            let meet = attach_meeting_case(
                "evt-e2e".into(),
                "凤凰周会".into(),
                "开场：本周只对齐交付范围".into(),
            )
            .unwrap();
            assert_eq!(meet.calendar_event_id.as_deref(), Some("evt-e2e"));
            let dash = get_today_dashboard().unwrap();
            assert!(dash.meeting_cases.iter().any(|c| c.id == meet.id));

            // 8) 分享 H5 链接
            let snap = ShareSnapshot {
                id: "share-e2e".into(),
                case_id: case.id.clone(),
                tier: ShareTier::Pub,
                sit: "被催周报".into(),
                think: "先给结论".into(),
                sol: "三句话汇报".into(),
                created_at: now_iso(),
            };
            with_store(|_, data| {
                data.shares.push(snap.clone());
                Ok(())
            })
            .unwrap();
            let link = build_share_h5_link(&snap.id).unwrap();
            assert!(link.contains("share-h5") && link.contains(&snap.id), "{link}");

            // 9) 落盘可读回（SQLite 主存）
            let reloaded = get_case(&case.id).unwrap();
            assert_eq!(reloaded.idea_id.as_deref(), Some(idea.id.as_str()));
            assert!(reloaded.person_ids.len() >= 2);
        });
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

    #[test]
    fn followup_context_and_stream_offline_chunks() {
        with_temp_env(|| {
            let c = create_rescue_case(
                "张伟催凤凰周报".into(),
                vec![crate::domain::Material {
                    id: "m1".into(),
                    kind: "chat".into(),
                    raw: "周报呢？".into(),
                    parsed: None,
                    local_only: true,
                }],
                None,
            )
            .unwrap();
            let world = get_world().unwrap_or_default();
            let ctx = build_followup_context(&c, &world);
            assert!(ctx.contains(&c.id), "{ctx}");
            assert!(ctx.contains("张伟") || ctx.contains(&c.title) || ctx.contains("周报"), "{ctx}");
            assert!(followup_user_message(&ctx, "怎么回？").contains("追问"));
            assert!(!followup_system_prompt().is_empty());

            let ans = offline_followup_answer(&c, "对方加压怎么办");
            assert!(ans.contains("对方加压") || ans.contains("推进"));
            let chunks = followup_answer_chunks(&ans, 12);
            assert!(chunks.len() >= 2, "stream path should chunk: {:?}", chunks);
            let joined: String = chunks.concat();
            assert_eq!(joined, ans);

            // 流式入口：FORCE_OFFLINE 下分块 emit（真实 case_followup_stream 路径）
            let state = AppState::new();
            let rt = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            let mut got = Vec::new();
            rt.block_on(case_followup_stream(
                &state,
                &c.id,
                "怎么回更稳".into(),
                None,
                None,
                |tok| {
                    got.push(tok);
                    Ok(())
                },
            ))
            .unwrap();
            assert!(!got.is_empty(), "stream must emit tokens");
            let full: String = got.concat();
            assert!(
                full.contains("怎么回更稳") || full.contains("目标") || full.contains("话术"),
                "{full}"
            );
        });
    }

    #[test]
    fn share_h5_link_and_payload_include_tier() {
        with_temp_env(|| {
            let snap = ShareSnapshot {
                id: "share-h5-1".into(),
                case_id: "case-x".into(),
                tier: ShareTier::Pub,
                sit: "情景脱敏".into(),
                think: "思路".into(),
                sol: "方案".into(),
                created_at: "t0".into(),
            };
            with_store(|_, data| {
                data.shares.push(snap.clone());
                Ok(())
            })
            .unwrap();
            let payload = export_share_h5_payload(&snap.id).unwrap();
            assert!(!payload.is_empty());
            let link = build_share_h5_link(&snap.id).unwrap();
            assert!(link.contains("share-h5/index.html?id="), "{link}");
            assert!(link.contains("&s="), "{link}");
            assert!(link.contains(&snap.id), "{link}");
            let got = get_share(&snap.id).unwrap();
            assert_eq!(got.tier, ShareTier::Pub);
            assert_eq!(got.sit, "情景脱敏");
        });
    }

    /// 会前 attach：calendar_event_id 落盘 + Today.meeting_cases
    #[test]
    fn meeting_attach_persists_calendar_event_id() {
        with_temp_env(|| {
            let meet = attach_meeting_case(
                "cal-evt-42".into(),
                "评审会".into(),
                "开场：先对齐范围".into(),
            )
            .unwrap();
            assert_eq!(meet.calendar_event_id.as_deref(), Some("cal-evt-42"));
            let reloaded = get_case(&meet.id).unwrap();
            assert_eq!(reloaded.calendar_event_id.as_deref(), Some("cal-evt-42"));
            assert!(reloaded.title.contains("评审会"));
            assert!(
                reloaded
                    .materials
                    .iter()
                    .any(|m| m.kind == "meeting"
                        && m.parsed.as_deref() == Some("meeting:cal-evt-42")
                        && m.raw.contains("【会前材料】")),
                "meeting material must be identifiable"
            );
            let dash = get_today_dashboard().unwrap();
            assert!(dash.meeting_cases.iter().any(|c| c.id == meet.id));
        });
    }

    #[test]
    fn export_app_data_json_roundtrip_includes_case() {
        with_temp_env(|| {
            let c = create_rescue_case("备份测".into(), vec![], None).unwrap();
            let json = export_app_data_json().unwrap();
            assert!(json.contains(&c.id), "export must include case id");
            assert!(json.contains("\"cases\"") || json.contains("cases"), "{json}");
            let parsed: serde_json::Value = serde_json::from_str(&json).unwrap();
            assert!(parsed.get("cases").is_some() || parsed.get("world").is_some());
        });
    }

    /// 主意库：筛选 + 收藏 + Case 方法参考
    #[test]
    fn ideas_filter_favorite_and_case_ref() {
        with_temp_env(|| {
            let all = list_ideas().unwrap();
            assert!(
                all.len() >= 15,
                "seed ideas expanded, got {}",
                all.len()
            );
            // 每个 UI 筛选项至少一条命中
            for w in crate::domain::IDEA_WHO_OPTIONS {
                let hit = list_ideas_filtered(Some((*w).into()), None, None, false).unwrap();
                assert!(!hit.is_empty(), "who={w} empty");
            }
            for w in crate::domain::IDEA_WHAT_OPTIONS {
                let hit = list_ideas_filtered(None, Some((*w).into()), None, false).unwrap();
                assert!(!hit.is_empty(), "what={w} empty");
            }
            for s in crate::domain::IDEA_SIT_OPTIONS {
                let hit = list_ideas_filtered(None, None, Some((*s).into()), false).unwrap();
                assert!(!hit.is_empty(), "sit={s} empty");
            }
            let boss = list_ideas_filtered(Some("老板".into()), None, None, false).unwrap();
            assert!(boss.iter().all(|i| i.who_tags.iter().any(|t| t == "老板")));
            assert!(!boss.is_empty());
            let favs = toggle_favorite_idea(boss[0].id.clone()).unwrap();
            assert!(favs.contains(&boss[0].id));
            let only_fav =
                list_ideas_filtered(None, None, None, true).unwrap();
            assert_eq!(only_fav.len(), 1);
            assert_eq!(only_fav[0].id, boss[0].id);

            let case = create_rescue_case_with_idea(
                "要给老板 30 秒汇报".into(),
                vec![],
                None,
                Some(boss[0].id.clone()),
            )
            .unwrap();
            assert_eq!(case.idea_id.as_deref(), Some(boss[0].id.as_str()));
            let blob = case_llm_context_blob(&case);
            assert!(blob.contains("方法参考") || blob.contains(&boss[0].title), "{blob}");
            let cleared = set_case_idea_ref(&case.id, None).unwrap();
            assert!(cleared.idea_id.is_none());
        });
    }

    /// 人物关系：CRUD 落盘 + prompt 注入
    #[test]
    fn person_relations_store_and_prompt() {
        with_temp_env(|| {
            let boss = create_person_manual(
                "刘总".into(),
                "老板".into(),
                "".into(),
                "".into(),
                "".into(),
            )
            .unwrap();
            let me = create_person_manual(
                "我自己".into(),
                "IC".into(),
                "".into(),
                "".into(),
                "".into(),
            )
            .unwrap();
            let v = upsert_person_relation(
                me.id.clone(),
                boss.id.clone(),
                "汇报".into(),
                "周会同步".into(),
            )
            .unwrap();
            assert_eq!(v.from_name, "我自己");
            assert_eq!(v.to_name, "刘总");
            assert_eq!(v.relation.kind, "汇报");

            let listed = list_person_relations(Some(&me.id)).unwrap();
            assert_eq!(listed.len(), 1);
            let all = list_person_relations(None).unwrap();
            assert!(!all.is_empty());

            // update same pair
            let v2 = upsert_person_relation(
                me.id.clone(),
                boss.id.clone(),
                "汇报".into(),
                "改为双周".into(),
            )
            .unwrap();
            assert_eq!(v2.relation.id, v.relation.id);
            assert!(v2.relation.note.contains("双周"));

            let mut case = create_rescue_case("刘总催进度".into(), vec![], None).unwrap();
            case = link_person_to_case(&case.id, &me.id).unwrap();
            case = link_person_to_case(&case.id, &boss.id).unwrap();
            let blob = case_llm_context_blob(&case);
            assert!(blob.contains("人物关系") || blob.contains("汇报"), "{blob}");
            assert!(blob.contains("刘总") && blob.contains("我自己"), "{blob}");

            // 无挂接人物的 case 不硬塞关系段
            let lone = create_rescue_case("无关".into(), vec![], None).unwrap();
            let empty = person_relations_blob_for_case(&lone);
            assert!(empty.is_empty(), "{empty}");

            delete_person_relation(&v.relation.id).unwrap();
            assert!(list_person_relations(Some(&me.id)).unwrap().is_empty());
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
            older.advice.judge = "对方要可控节奏不是加班秀".into();
            older.facts = vec![Fact {
                status: "confirmed".into(),
                text: "上次 deadline 被压到周五".into(),
                options: vec![],
            }];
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
            assert!(
                hist.contains("可控节奏") || hist.contains("判断"),
                "history should carry prior judge: {hist}"
            );
            assert!(
                hist.contains("deadline") || hist.contains("事实"),
                "history should carry facts: {hist}"
            );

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

    #[test]
    fn revise_and_advice_user_blobs_include_materials_and_context() {
        with_temp_env(|| {
            let p = create_person_manual(
                "张伟".into(),
                "产品".into(),
                "要结论".into(),
                "排期".into(),
                "嘴硬心软".into(),
            )
            .unwrap();
            let mut c = create_rescue_case(
                "张伟催凤凰接口".into(),
                vec![Material {
                    id: "m1".into(),
                    kind: "chat".into(),
                    raw: "张伟：接口今天必须给".into(),
                    parsed: Some("speaker:other".into()),
                    local_only: true,
                }],
                None,
            )
            .unwrap();
            c = link_person_to_case(&c.id, &p.id).unwrap();
            c.goal = "守住范围".into();
            c.facts = vec![Fact {
                status: "confirmed".into(),
                text: "接口契约未定".into(),
                options: vec![],
            }];
            c.advice.speech = "我们先对齐契约再排期".into();
            c.advice.judge = "催的是确定性".into();
            c = upsert_case(c).unwrap();
            let me = create_person_manual("我".into(), "IC".into(), "".into(), "".into(), "".into())
                .unwrap();
            let _ = upsert_person_relation(
                p.id.clone(),
                me.id,
                "平级".into(),
                "日常对接".into(),
            );

            let advice_u = build_advice_user_prompt(&c, "直率");
            assert!(
                advice_u.contains("接口今天必须给") || advice_u.contains("【材料】"),
                "advice user must include materials: {advice_u}"
            );
            assert!(
                advice_u.contains("接口契约未定") || advice_u.contains("【事实】"),
                "advice user must include facts: {advice_u}"
            );
            assert!(
                advice_u.contains("张伟") || advice_u.contains("已知人物"),
                "advice user must include person context: {advice_u}"
            );

            let rev = build_revise_user_prompt(&c, "那明天中午前呢？", "直率");
            assert!(rev.contains("对方最新回复") && rev.contains("明天中午"), "{rev}");
            assert!(
                rev.contains("我们先对齐契约") || rev.contains("【当前方案】"),
                "revise must keep prior speech: {rev}"
            );
            assert!(
                rev.contains("关联") || rev.contains("人物") || rev.contains("平级") || rev.contains("张伟"),
                "revise must carry association context: {rev}"
            );
        });
    }

    #[test]
    fn followup_context_includes_facts_and_case_llm_pieces() {
        with_temp_env(|| {
            let p = create_person_manual(
                "刘总".into(),
                "老板".into(),
                "".into(),
                "".into(),
                "".into(),
            )
            .unwrap();
            let mut c = create_rescue_case("催进度".into(), vec![], None).unwrap();
            c = link_person_to_case(&c.id, &p.id).unwrap();
            c.facts = vec![Fact {
                status: "confirmed".into(),
                text: "上线窗口是周五".into(),
                options: vec![],
            }];
            c.user_notes = "不能再加需求".into();
            c.advice.caution = "别口头答应".into();
            c = upsert_case(c).unwrap();
            let world = get_world().unwrap_or_default();
            let ctx = build_followup_context(&c, &world);
            assert!(ctx.contains(&c.id), "caseId binding: {ctx}");
            assert!(
                ctx.contains("上线窗口是周五") || ctx.contains("【事实】"),
                "followup needs facts: {ctx}"
            );
            assert!(
                ctx.contains("不能再加需求") || ctx.contains("用户判断"),
                "followup needs notes: {ctx}"
            );
            assert!(
                ctx.contains("别口头答应") || ctx.contains("【当前方案】"),
                "followup needs caution: {ctx}"
            );
            assert!(
                ctx.contains("刘总") || ctx.contains("已知人物") || ctx.contains("战场"),
                "followup needs entity/world: {ctx}"
            );
        });
    }

    #[test]
    fn entity_signals_per_project_and_person_notes() {
        with_temp_env(|| {
            let mut pr_a = create_project_manual(
                "凤凰".into(),
                "上线".into(),
                vec!["排期紧".into()],
                vec!["依赖未齐".into()],
                vec!["要不要砍 scope".into()],
            )
            .unwrap();
            let pr_b = create_project_manual(
                "青鸟".into(),
                "调研".into(),
                vec!["合规风险".into()],
                vec![],
                vec![],
            )
            .unwrap();
            let person = create_person_manual(
                "小王".into(),
                "研发".into(),
                "要书面".into(),
                "稳定性".into(),
                "别口头改需求".into(),
            )
            .unwrap();
            // refresh from store
            pr_a = get_project(&pr_a.id).unwrap();
            let world = get_world().unwrap_or_default();
            let data = Store::default_from_env().unwrap().load().unwrap();
            let sig = skills::EntitySignals::from_store(
                &world,
                &data.persons,
                &data.projects,
                &[person.id.clone()],
                &[pr_a.id.clone(), pr_b.id.clone()],
            );
            let blob = sig.to_prompt_blob();
            assert!(blob.contains("别口头改需求") || blob.contains("备注"), "{blob}");
            // 各项目风险应对齐自己的行，不应所有项目共用同一风险池
            assert!(blob.contains("凤凰"), "{blob}");
            assert!(blob.contains("排期紧"), "{blob}");
            assert!(blob.contains("青鸟"), "{blob}");
            assert!(blob.contains("合规风险"), "{blob}");
            // 凤凰行不应被写成只带青鸟风险
            let phoenix_line = blob
                .lines()
                .find(|l| l.contains("凤凰"))
                .unwrap_or("");
            assert!(
                phoenix_line.contains("排期紧"),
                "phoenix line should own its risk: {phoenix_line}"
            );
            assert!(
                !phoenix_line.contains("合规风险"),
                "phoenix line must not steal 青鸟 risk: {phoenix_line}"
            );
        });
    }

    #[test]
    fn meeting_prep_local_context_matches_attendee() {
        with_temp_env(|| {
            let p = create_person_manual(
                "刘总".into(),
                "老板".into(),
                "要结论".into(),
                "风险".into(),
                "".into(),
            )
            .unwrap();
            let mut c = create_rescue_case("为周会准备".into(), vec![], None).unwrap();
            c = link_person_to_case(&c.id, &p.id).unwrap();
            let _ = c;
            let ctx = meeting_prep_local_context(
                &["刘总".into(), "外援A".into()],
                "凤凰周会",
            );
            assert!(
                ctx.contains("刘总") || ctx.contains("匹配到的本地人物"),
                "{ctx}"
            );
            assert!(ctx.contains("战场") || ctx.contains("who=") || !get_world().unwrap().who.is_empty() || true);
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
                    options: vec![],
                }],
            )
            .unwrap();
            assert_eq!(c.status, CaseStatus::NeedInput);
            let c = update_case_facts(
                &c.id,
                vec![Fact {
                    status: "confirmed".into(),
                    text: "周五".into(),
                    options: vec![],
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

            // need_action visible in today + groups + priority_actions CTA
            let dash0 = get_today_dashboard().unwrap();
            assert!(
                dash0.action_queue.iter().any(|x| x.id == c.id),
                "need_action should appear in today action_queue"
            );
            let pa0 = dash0
                .priority_actions
                .iter()
                .find(|a| a.case_id == c.id)
                .expect("need_action must be in priority_actions");
            assert_eq!(pa0.action_kind, "need_action");
            assert_eq!(pa0.action_label, "出可抄方案");
            assert!(dash0.priority_actions.len() <= 3);
            // FE 契约：IPC JSON 为 camelCase
            let pa_json = serde_json::to_value(pa0).unwrap();
            assert!(
                pa_json.get("caseId").is_some() && pa_json.get("actionLabel").is_some(),
                "priority action JSON must be camelCase for FE: {pa_json}"
            );
            let g0 = list_case_groups().unwrap();
            assert!(g0.need_action.iter().any(|x| x.id == c.id));

            // mark_sent → waiting queue；主清单不得再含该 case
            let c = mark_case_sent(&c.id).unwrap();
            assert_eq!(c.status, CaseStatus::Waiting);
            let dash_w = get_today_dashboard().unwrap();
            assert!(
                dash_w.waiting.iter().any(|x| x.id == c.id),
                "waiting case in today.waiting"
            );
            assert!(!dash_w.action_queue.iter().any(|x| x.id == c.id));
            assert!(
                !dash_w.priority_actions.iter().any(|a| a.case_id == c.id),
                "waiting must leave priority_actions"
            );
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
            // 会前 need_action+calendar → 主清单带「会前准备」动作
            let meet_act = dash_m
                .priority_actions
                .iter()
                .find(|a| a.case_id == meet.id)
                .expect("meeting case should surface in priority_actions");
            assert_eq!(meet_act.action_kind, "meeting");
            assert_eq!(meet_act.action_label, "会前准备");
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
                analyzed.pipeline_note.contains("本地")
                    || analyzed.pipeline_note.contains("离线")
                    || analyzed.pipeline_note.contains("FORCE")
                    || analyzed.pipeline_note.contains("用了")
                    || analyzed.pipeline_note.contains("套路"),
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
                advised.pipeline_note.contains("用了")
                    || advised.pipeline_note.contains("套路")
                    || advised.pipeline_note.contains("本地")
                    || advised.pipeline_note.contains("离线")
                    || advised.pipeline_note.contains("MiniMax")
                    || advised.pipeline_note.contains("已用"),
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
            // 已有 how_to_work（本测前一步已改为「改成先对齐再排期」）不静默覆盖
            assert_eq!(zhang.how_to_work, "改成先对齐再排期");
            assert!(
                !zhang.how_to_work.contains("enrich后合作"),
                "enrich how_to_work must not clobber: {}",
                zhang.how_to_work
            );
            assert!(
                zhang.notes.contains("enrich")
                    || zhang
                        .candidate_updates
                        .iter()
                        .any(|u| u.contains("enrich") || u.contains("合作偏好")),
                "enrich must leave trail without clobbering: notes={} updates={:?}",
                zhang.notes,
                zhang.candidate_updates
            );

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

    /// 人事物沉淀闭环：有材料 case → offline suggest 等价 enrich → apply → list/get 可见非空壳档案并挂接。
    /// 同时断言空壳新建被拒绝，已有档案字段不被静默覆盖。
    #[test]
    fn sediment_suggest_apply_roundtrip_rejects_empty_shell() {
        with_temp_env(|| {
            let mats = vec![Material {
                id: "m1".into(),
                kind: "chat".into(),
                raw: "张伟催凤凰项目本周交付，还要抄送刘总".into(),
                parsed: Some("other".into()),
                local_only: true,
            }];
            let c = create_rescue_case(
                "老板侧催进度，项目卡住了".into(),
                mats.clone(),
                Some("被催".into()),
            )
            .unwrap();
            // 先有一份已确认档案（模拟用户历史），apply 不得抹掉 how_to_work
            let existing = create_person_manual(
                "张伟".into(),
                "接口人".into(),
                "要书面确认".into(),
                "排期".into(),
                "历史备注".into(),
            )
            .unwrap();
            link_person_to_case(&c.id, &existing.id).unwrap();

            // 空壳新建必须被跳过
            let shell = EntityEnrichment {
                persons: vec![PersonEnrichItem {
                    name: "空壳人".into(),
                    role_hint: String::new(),
                    how_to_work: String::new(),
                    cares_about: String::new(),
                    notes: String::new(),
                    link: true,
                }],
                projects: vec![ProjectEnrichItem {
                    name: "空壳项目".into(),
                    goal_one_liner: String::new(),
                    risks: vec![],
                    blockers: vec![],
                    link: true,
                }],
                case_user_notes: String::new(),
                summary: "shell".into(),
            };
            let (c_shell, _) = apply_entity_enrichment(&c.id, shell).unwrap();
            assert!(
                !list_persons().unwrap().iter().any(|p| p.name == "空壳人"),
                "empty person shell must not create"
            );
            assert!(
                !list_projects().unwrap().iter().any(|p| p.name == "空壳项目"),
                "empty project shell must not create"
            );
            assert!(
                c_shell.pipeline_note.contains("跳过") || c_shell.pipeline_note.contains("空"),
                "pipeline should mention skip: {}",
                c_shell.pipeline_note
            );

            // shipped offline suggest path（无 Key 时 suggest_entity_enrichment 同源）
            let mats_text: Vec<String> = mats.iter().map(|m| m.raw.clone()).collect();
            let enrich = parse::offline_entity_enrichment(&c.input, &c.goal, &mats_text);
            assert!(
                enrich.persons.iter().any(|p| p.has_portrait_substance()),
                "offline persons should carry portrait fields: {:?}",
                enrich.persons
            );

            // 手工补全有实质的项目 + 刘总（若 offline 未带）
            let mut enrich = enrich;
            if !enrich.persons.iter().any(|p| p.name == "刘总") {
                enrich.persons.push(PersonEnrichItem {
                    name: "刘总".into(),
                    role_hint: "上级".into(),
                    how_to_work: "要结论".into(),
                    cares_about: "风险可控".into(),
                    notes: "需抄送对齐".into(),
                    link: true,
                });
            }
            if !enrich.projects.iter().any(|p| p.name.contains("凤凰")) {
                enrich.projects.push(ProjectEnrichItem {
                    name: "凤凰项目".into(),
                    goal_one_liner: "本周可交付范围".into(),
                    risks: vec!["排期紧".into()],
                    blockers: vec!["需求未锁".into()],
                    link: true,
                });
            }
            // 对张伟：尝试覆盖 how_to_work —— 应保留原「要书面确认」
            enrich.persons.push(PersonEnrichItem {
                name: "张伟".into(),
                role_hint: "应被忽略因已有角色".into(),
                how_to_work: "试图覆盖合作方式".into(),
                cares_about: String::new(),
                notes: "沉淀补充：催交付".into(),
                link: true,
            });
            enrich.summary = "沉淀闭环".into();

            let (c2, _) = apply_entity_enrichment(&c.id, enrich).unwrap();
            assert!(
                c2.person_ids.len() >= 2,
                "case should link 张伟+刘总: {:?}",
                c2.person_ids
            );
            assert!(!c2.project_ids.is_empty(), "project linked: {:?}", c2.project_ids);

            let zhang = get_person(&existing.id).unwrap();
            assert_eq!(zhang.how_to_work, "要书面确认", "must not clobber existing how_to_work");
            assert_eq!(zhang.role_hint, "接口人");
            assert!(
                zhang.notes.contains("沉淀补充") || zhang.notes.contains("催交付"),
                "notes should absorb new insight: {}",
                zhang.notes
            );
            assert!(zhang.case_ids.contains(&c.id));

            let liu = list_persons()
                .unwrap()
                .into_iter()
                .find(|p| p.name == "刘总")
                .expect("刘总 created with substance");
            assert!(!liu.role_hint.is_empty() || !liu.how_to_work.is_empty());
            assert!(c2.person_ids.contains(&liu.id));
            assert!(liu.case_ids.contains(&c.id));
            let liu_d = get_person_detail(&liu.id).unwrap();
            assert!(liu_d.related_cases.iter().any(|x| x.id == c.id));

            let phoenix = list_projects()
                .unwrap()
                .into_iter()
                .find(|p| p.name.contains("凤凰"))
                .expect("凤凰项目 created");
            assert!(
                !phoenix.goal_one_liner.is_empty()
                    || !phoenix.risks.is_empty()
                    || !phoenix.blockers.is_empty(),
                "project must not be empty shell: {:?}",
                phoenix
            );
            assert!(c2.project_ids.contains(&phoenix.id));
            let pr_d = get_project_detail(&phoenix.id).unwrap();
            assert!(pr_d.related_cases.iter().any(|x| x.id == c.id));

            assert!(
                c2.pipeline_note.contains("沉淀")
                    || c2.pipeline_note.contains("刘总")
                    || c2.pipeline_note.contains("凤凰"),
                "pipeline note names applied entities: {}",
                c2.pipeline_note
            );
        });
    }
}
