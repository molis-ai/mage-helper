//! Case / entity / idea / share / followup commands.

use super::common::*;
use super::prompts::*;
use crate::domain::{
    abandon_case, add_material, apply_fact_updates, apply_reply_revision, build_share_from_case,
    edit_speech, extract_sensitive_tokens, group_cases, mark_sent, new_draft, resolve_case,
    restore_speech_from_history, set_goal, Advice, Case, CaseGroups, CaseStatus, CaseSummary,
    EgressAuditEntry, EntityEnrichment, Fact, Material, Person, PersonCandidate, PersonDetail,
    Project, ProjectDetail, ResolveAnswers, ShareSnapshot, ShareTier,
};
use crate::llm::{self, case_prompts, parse, skills, CanonicalRequest, Message};
use crate::state::AppState;
use crate::store::Store;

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
    case.facts = analysis
        .facts
        .into_iter()
        .map(|mut f| {
            f.status = crate::domain::normalize_fact_status(&f.status);
            f
        })
        .collect();
    case.needs_intent = analysis.needs_intent;
    case.intent_options = analysis.intent_options;
    if !analysis.draft_goal.is_empty() {
        case.goal = analysis.draft_goal;
    }
    case.status = if analysis.needs_intent && case.goal.is_empty() {
        CaseStatus::NeedIntent
    } else if case.facts.iter().any(|f| crate::domain::fact_is_missing(&f.status)) {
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

pub fn update_case_materials(
    case_id: &str,
    materials: Vec<Material>,
) -> Result<Case, String> {
    with_store(|_, data| {
        let case = data
            .cases
            .iter_mut()
            .find(|c| c.id == case_id)
            .ok_or_else(|| format!("case not found: {case_id}"))?;
        let mut mats = materials;
        for mat in mats.iter_mut() {
            if mat.kind == "chat"
                || mat.parsed.as_deref().map(|p| p.starts_with("speaker:")).unwrap_or(false)
            {
                crate::domain::normalize_material_speaker(mat);
            }
        }
        crate::domain::replace_materials(case, mats, &now_iso());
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


