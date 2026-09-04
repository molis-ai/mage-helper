//! LLM context / prompt assembly. No network.

use super::common::{clip_chars, tone_preference_line};
use crate::domain::{today_priority, AppData, Case, WorldProfile};
use crate::llm::skills;
use crate::store::Store;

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

pub(crate) fn person_name_map(data: &AppData) -> std::collections::HashMap<String, String> {
    data.persons
        .iter()
        .map(|p| (p.id.clone(), p.name.clone()))
        .collect()
}

pub(crate) fn relation_views_involving(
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

pub(crate) fn relation_to_view(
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

