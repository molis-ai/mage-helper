//! 原子 Skill：全量目录（name/trigger/inputs）交给 LLM，通过 Tool `load_skills` 拉详情。
//!
//! 多轮逻辑（有 Key 时）：
//! 1. system 注入 40 卡目录摘要 + tool 定义
//! 2. 模型调用 load_skills(ids) 加载 thinking/output
//! 3. 本地执行 tool → 回注 tool 结果
//! 4. 模型产出最终结构化 JSON
//!
//! 不再做关键词相关性筛选。离线无 Key 时：固定加载 1.2（穿透）+ 可选 4.1。

#[path = "skills_catalog.rs"]
mod skills_catalog;

use crate::domain::{Person, Project, WorldProfile};
use serde_json::{json, Value};

/// 一张原子 Skill 卡（字段对齐 SKILLS.md）
#[derive(Debug, Clone, Copy)]
pub struct SkillCard {
    pub id: &'static str,
    pub name: &'static str,
    pub group: u8,
    pub trigger: &'static str,
    pub inputs: &'static str,
    /// thinkingFramework 全文
    pub thinking: &'static str,
    /// outputTemplate 全文
    pub output: &'static str,
}

/// 来自本地实体的上下文信号（给 user prompt，不用于关键词打分）
/// 人物/项目字段与 `person_names` / `project_names` **下标对齐**，避免风险池串项目。
#[derive(Debug, Clone, Default)]
pub struct EntitySignals {
    pub world_who: String,
    pub world_where: String,
    pub world_tone: String,
    pub world_with: Vec<String>,
    pub person_roles: Vec<String>,
    pub person_names: Vec<String>,
    pub person_how: Vec<String>,
    pub person_cares: Vec<String>,
    /// 与 person_names 对齐的备注
    pub person_notes: Vec<String>,
    /// 与 person_names 对齐：是否本案挂接
    pub person_linked: Vec<bool>,
    pub project_names: Vec<String>,
    /// 与 project_names 对齐：目标 / 风险 / 卡点 / 决策（各自已 join）
    pub project_goals: Vec<String>,
    pub project_risks: Vec<String>,
    pub project_blockers: Vec<String>,
    pub project_decisions: Vec<String>,
    /// 与 project_names 对齐：是否本案挂接
    pub project_linked: Vec<bool>,
}

fn take_join(items: &[String], max_items: usize, max_chars: usize) -> String {
    let joined = items
        .iter()
        .take(max_items)
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("；");
    if joined.chars().count() <= max_chars {
        joined
    } else {
        let t: String = joined.chars().take(max_chars).collect();
        format!("{t}…")
    }
}

impl EntitySignals {
    pub fn from_store(
        world: &WorldProfile,
        persons: &[Person],
        projects: &[Project],
        prefer_person_ids: &[String],
        prefer_project_ids: &[String],
    ) -> Self {
        let mut s = Self {
            world_who: world.who.clone(),
            world_where: world.where_.clone(),
            world_tone: world.tone.clone(),
            world_with: world.with.clone(),
            ..Default::default()
        };

        let mut plist: Vec<&Person> = persons.iter().collect();
        if !prefer_person_ids.is_empty() {
            plist.sort_by_key(|p| {
                if prefer_person_ids.iter().any(|id| id == &p.id) {
                    0
                } else {
                    1
                }
            });
        }
        // 挂接优先：最多 12 人，给画像更完整的空间
        for p in plist.into_iter().take(12) {
            s.person_names.push(p.name.clone());
            s.person_roles.push(p.role_hint.clone());
            s.person_how.push(p.how_to_work.clone());
            s.person_cares.push(p.cares_about.clone());
            s.person_linked
                .push(prefer_person_ids.iter().any(|id| id == &p.id));
            let mut note = p.notes.clone();
            if !p.candidate_updates.is_empty() {
                let last = p.candidate_updates.last().map(|x| x.as_str()).unwrap_or("");
                if !last.is_empty() {
                    if note.is_empty() {
                        note = format!("近况:{last}");
                    } else {
                        note = format!("{note}；近况:{last}");
                    }
                }
            }
            s.person_notes.push(note);
        }

        let mut jlist: Vec<&Project> = projects.iter().collect();
        if !prefer_project_ids.is_empty() {
            jlist.sort_by_key(|p| {
                if prefer_project_ids.iter().any(|id| id == &p.id) {
                    0
                } else {
                    1
                }
            });
        }
        for p in jlist.into_iter().take(10) {
            s.project_names.push(p.name.clone());
            s.project_goals.push(p.goal_one_liner.clone());
            s.project_risks
                .push(take_join(&p.risks, 6, 160));
            s.project_blockers
                .push(take_join(&p.blockers, 6, 160));
            s.project_decisions
                .push(take_join(&p.decisions, 5, 140));
            s.project_linked
                .push(prefer_project_ids.iter().any(|id| id == &p.id));
        }
        s
    }

    pub fn to_prompt_blob(&self) -> String {
        let mut parts = Vec::new();
        if !self.world_who.is_empty()
            || !self.world_where.is_empty()
            || !self.world_tone.is_empty()
            || !self.world_with.is_empty()
        {
            parts.push(format!(
                "战场：who={} where={} with={:?} tone={}",
                self.world_who, self.world_where, self.world_with, self.world_tone
            ));
        }
        if !self.person_names.is_empty() {
            let lines: Vec<String> = self
                .person_names
                .iter()
                .enumerate()
                .map(|(i, n)| {
                    let role = self.person_roles.get(i).map(|s| s.as_str()).unwrap_or("");
                    let how = self.person_how.get(i).map(|s| s.as_str()).unwrap_or("");
                    let cares = self.person_cares.get(i).map(|s| s.as_str()).unwrap_or("");
                    let notes = self.person_notes.get(i).map(|s| s.as_str()).unwrap_or("");
                    let mark = if self.person_linked.get(i).copied().unwrap_or(false) {
                        "[本案]"
                    } else {
                        ""
                    };
                    if notes.is_empty() {
                        format!("- {mark}{n}（{role}）合作:{how} 关心:{cares}")
                    } else {
                        format!("- {mark}{n}（{role}）合作:{how} 关心:{cares} 备注:{notes}")
                    }
                })
                .collect();
            parts.push(format!(
                "已知人物（写话术请适配「合作/关心」；缺画像可用 get_person 补全）：\n{}",
                lines.join("\n")
            ));
        }
        if !self.project_names.is_empty() {
            let lines: Vec<String> = self
                .project_names
                .iter()
                .enumerate()
                .map(|(i, n)| {
                    let goal = self.project_goals.get(i).map(|s| s.as_str()).unwrap_or("");
                    let risks = self.project_risks.get(i).map(|s| s.as_str()).unwrap_or("");
                    let blockers = self
                        .project_blockers
                        .get(i)
                        .map(|s| s.as_str())
                        .unwrap_or("");
                    let decisions = self
                        .project_decisions
                        .get(i)
                        .map(|s| s.as_str())
                        .unwrap_or("");
                    let mark = if self.project_linked.get(i).copied().unwrap_or(false) {
                        "[本案]"
                    } else {
                        ""
                    };
                    format!(
                        "- {mark}{n} 目标:{goal} 风险:[{risks}] 卡点:[{blockers}] 决策:[{decisions}]"
                    )
                })
                .collect();
            parts.push(format!(
                "已知项目（方案 caution 须吸收卡点/待决策；可用 get_project 深化）：\n{}",
                lines.join("\n")
            ));
        }
        parts.join("\n")
    }
}

pub fn intent_preface() -> &'static str {
    r#"【意图穿透前置 · 三秒原则】
张嘴前先花三秒想：对方真正想要什么？表面那句话几乎从来不是全部。
同一瞬间做三件事：①揣摩动机 ②专业判断 ③回应策略。
给不了确定结果就给确定框架（buffer/阶段/前提）。不替用户做选择，只给框架。"#
}

pub fn catalog() -> &'static [SkillCard] {
    &skills_catalog::CATALOG
}

pub fn find_skill(id: &str) -> Option<&'static SkillCard> {
    catalog().iter().find(|c| c.id == id)
}

/// 全量目录：仅 name / trigger / inputs（轻量，给第一轮）
pub fn catalog_index_prompt() -> String {
    let mut s = String::from("【Skill 全量目录 · 仅摘要】共 40 张。按 trigger 判断是否相关，再用 tool 加载详情。\n");
    let mut last_g = 0u8;
    for c in catalog() {
        if c.group != last_g {
            last_g = c.group;
            s.push_str(&format!("\n## 组{}\n", c.group));
        }
        s.push_str(&format!(
            "- id=`{}` | **{}**\n  trigger: {}\n  inputs: {}\n",
            c.id, c.name, c.trigger, c.inputs
        ));
    }
    s
}

/// OpenAI-compatible tool 定义：load_skills
pub fn load_skills_tool_def() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "load_skills",
            "description": "按 skill id 加载一张或多张原子 Skill 的完整方法论（thinkingFramework + outputTemplate）。在给出最终职场建议/拆局 JSON 之前，必须先调用本工具加载 1～5 张最相关的 Skill。",
            "parameters": {
                "type": "object",
                "properties": {
                    "skill_ids": {
                        "type": "array",
                        "items": { "type": "string" },
                        "description": "Skill id 列表，如 [\"1.2\",\"1.4\",\"2.4\"]，1～5 个",
                        "minItems": 1,
                        "maxItems": 5
                    },
                    "reason": {
                        "type": "string",
                        "description": "为何选择这些 skill（简短中文）"
                    }
                },
                "required": ["skill_ids"]
            }
        }
    })
}

/// 执行 tool：返回详情文本 + 解析到的卡
pub fn execute_load_skills_tool(arguments_json: &str) -> (String, Vec<&'static SkillCard>) {
    let ids = parse_skill_ids_from_tool_args(arguments_json);
    load_skill_details(&ids)
}

pub fn parse_skill_ids_from_tool_args(arguments_json: &str) -> Vec<String> {
    let v: Value = serde_json::from_str(arguments_json.trim()).unwrap_or(json!({}));
    let mut ids: Vec<String> = Vec::new();
    if let Some(arr) = v.get("skill_ids").and_then(|x| x.as_array()) {
        for item in arr {
            if let Some(s) = item.as_str() {
                let t = s.trim();
                if !t.is_empty() {
                    ids.push(t.to_string());
                }
            }
        }
    }
    // 兼容 skillIds / ids
    if ids.is_empty() {
        for key in ["skillIds", "ids", "skills"] {
            if let Some(arr) = v.get(key).and_then(|x| x.as_array()) {
                for item in arr {
                    if let Some(s) = item.as_str() {
                        ids.push(s.trim().to_string());
                    }
                }
            }
        }
    }
    // 兼容纯数组
    if ids.is_empty() {
        if let Ok(arr) = serde_json::from_str::<Vec<String>>(arguments_json.trim()) {
            ids = arr;
        }
    }
    ids.into_iter()
        .filter(|s| !s.is_empty())
        .take(5)
        .collect()
}

/// 若模型不走原生 tool，而输出 JSON 选择，也支持
pub fn parse_skill_ids_from_content(content: &str) -> Option<Vec<String>> {
    let t = content.trim();
    // 找 {"skill_ids":...} 或 {"load_skills":...}
    if let Some(start) = t.find('{') {
        if let Some(end) = t.rfind('}') {
            let blob = &t[start..=end];
            if let Ok(v) = serde_json::from_str::<Value>(blob) {
                if v.get("skill_ids").is_some() || v.get("load_skills").is_some() {
                    let ids = if let Some(arr) = v.get("skill_ids").or_else(|| v.get("load_skills"))
                    {
                        arr.as_array()
                            .map(|a| {
                                a.iter()
                                    .filter_map(|x| x.as_str().map(|s| s.to_string()))
                                    .collect::<Vec<_>>()
                            })
                            .unwrap_or_default()
                    } else {
                        vec![]
                    };
                    if !ids.is_empty() {
                        return Some(ids.into_iter().take(5).collect());
                    }
                }
            }
        }
    }
    None
}

pub fn load_skill_details(ids: &[String]) -> (String, Vec<&'static SkillCard>) {
    let mut cards: Vec<&'static SkillCard> = Vec::new();
    let mut body = String::from("【已加载 Skill 详情】\n");
    for id in ids {
        if let Some(c) = find_skill(id.trim()) {
            if cards.iter().any(|x| x.id == c.id) {
                continue;
            }
            cards.push(c);
            body.push_str(&format!(
                "\n—— Skill {} · {} ——\ntrigger: {}\ninputs: {}\n方法论(thinkingFramework):\n{}\n输出骨架(outputTemplate):\n{}\n",
                c.id, c.name, c.trigger, c.inputs, c.thinking, c.output
            ));
        } else {
            body.push_str(&format!("\n（未知 skill id: {id}，已忽略）\n"));
        }
    }
    if cards.is_empty() {
        // 兜底穿透
        if let Some(c) = find_skill("1.2") {
            cards.push(c);
            body.push_str(&format!(
                "\n—— Skill {} · {} ——\n方法论:\n{}\n输出骨架:\n{}\n",
                c.id, c.name, c.thinking, c.output
            ));
        }
    }
    (body, cards)
}

pub fn skills_prompt_block(selected: &[&SkillCard]) -> String {
    let mut s = String::from(intent_preface());
    s.push_str("\n\n【本局已加载的马哥方法论（Tool load_skills）】\n");
    s.push_str("请严格用下列技能的判断逻辑组织输出：\n");
    for card in selected {
        s.push_str(&format!(
            "\n—— Skill {} · {} ——\n方法论：{}\n输出骨架：{}\n",
            card.id, card.name, card.thinking, card.output
        ));
    }
    s
}

/// 用户可见的本局方法摘要（不含 Tool/编号/内部 id）
pub fn route_summary(selected: &[&SkillCard]) -> String {
    if selected.is_empty() {
        return "按常规职场套路拆局".into();
    }
    let parts: Vec<&str> = selected.iter().map(|c| c.name).collect();
    format!("用了：{}", parts.join(" · "))
}

/// 离线默认：不猜关键词，固定穿透 + 请求轻重
pub fn offline_default_skills() -> Vec<&'static SkillCard> {
    let mut v = Vec::new();
    if let Some(c) = find_skill("1.2") {
        v.push(c);
    }
    if let Some(c) = find_skill("4.1") {
        v.push(c);
    }
    v
}

/// 第一轮 system：Skill 目录 + 实体 tools 协议 + 任务提示
pub fn system_skill_routing_preamble(task_hint: &str) -> String {
    format!(
        r#"你是「马哥」——年轻损友型职场参谋。
{preface}

{catalog}

{entity_protocol}

【Skill Tool 协议】
1. 阅读全量目录的 name / trigger / inputs，用理解力判断相关 Skill（勿机械关键词匹配）。
2. **优先调用** `load_skills`（1～5 个 id）加载方法论，再组织判断与话术。
3. 需要维护本地人物/项目/关系时，使用实体 tools（先 list/get 再写）。
4. 可多轮、可并行多个 tool_calls。
5. 全部工具做完后，最后只输出业务 JSON。
6. 任务：{task_hint}

无 function call 时可用：
{{"tool_calls":[{{"name":"load_skills","arguments":{{"skill_ids":["1.2","1.4"]}}}}]}}
或单条 {{"tool":"list_persons","arguments":{{}}}}
选卡/改实体阶段不要输出最终业务 JSON。"#,
        preface = intent_preface(),
        catalog = catalog_index_prompt(),
        entity_protocol = crate::llm::entity_tools::entity_tool_protocol_prompt(),
        task_hint = task_hint
    )
}

pub fn system_final_with_loaded_skills(task_format: &str, selected: &[&SkillCard]) -> String {
    format!(
        "{skills}\n\n{task_format}",
        skills = skills_prompt_block(selected),
        task_format = task_format
    )
}

/// 会前准备：固定组合（仍可用 tool 路径，但会前场景直接装）
pub fn system_prompt_for_meeting_prep() -> String {
    let cards: Vec<&SkillCard> = ["1.1", "1.4", "2.1"]
        .iter()
        .filter_map(|id| find_skill(id))
        .collect();
    format!(
        "你是一位资深职场助理（马哥调性）。\n{}\n\n基于会议信息生成会前准备卡片，markdown 结构化。信息不全写「需要补充」。",
        skills_prompt_block(&cards)
    )
}

pub fn offline_advice_from_skills(
    goal: &str,
    input: &str,
    selected: &[&SkillCard],
) -> crate::domain::Advice {
    let g = if goal.trim().is_empty() {
        "推进这件事"
    } else {
        goal.trim()
    };
    let names: Vec<&str> = selected.iter().map(|c| c.name).collect();
    let primary = selected.first().copied();
    let judge = format!(
        "目标是「{g}」。材料还粗，先对齐再硬承诺。参考：{}。",
        if names.is_empty() {
            "常规拆局".into()
        } else {
            names.join("、")
        }
    );
    let mut steps: Vec<String> = selected
        .iter()
        .take(3)
        .map(|c| format!("按「{}」想清楚再开口", c.name))
        .collect();
    if steps.len() < 2 {
        steps.push("确认对方真实诉求（一句话）".into());
        steps.push("给出边界清晰的方案或时间表".into());
    }
    // speech：可直接发给对方的澄清/对齐（不是内心独白）
    let speech = format!(
        "想先跟你对齐一下：关于「{}」，你那边最卡的点是什么？我按「{g}」准备一版，我们约个短会一次说清。",
        input.trim().chars().take(28).collect::<String>()
    );
    let caution = primary
        .map(|c| format!("注意：{} 时别替对方做决定。", c.name))
        .unwrap_or_else(|| "不替对方做决定；信息不全时先问再承诺。".into());
    crate::domain::sanitize_advice(crate::domain::Advice {
        judge,
        speech,
        steps,
        branches: vec![
            "若对方加压：重申约束，给替代方案".into(),
            "若对方同意：书面确认结论与下一步".into(),
        ],
        caution,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_has_40_with_triggers() {
        assert_eq!(catalog().len(), 40);
        assert!(find_skill("1.1").unwrap().trigger.contains("上级"));
        assert!(!find_skill("1.2").unwrap().thinking.is_empty());
        assert!(!find_skill("8.5").unwrap().inputs.is_empty());
    }

    #[test]
    fn catalog_index_lists_all_ids() {
        let idx = catalog_index_prompt();
        for c in catalog() {
            assert!(idx.contains(c.id), "missing {}", c.id);
            assert!(idx.contains(c.name));
        }
        assert!(!idx.contains("thinkingFramework")); // 目录不含详情
    }

    #[test]
    fn load_skills_tool_args_and_details() {
        let (body, cards) =
            execute_load_skills_tool(r#"{"skill_ids":["1.4","2.4"],"reason":"汇报+跨团队"}"#);
        assert_eq!(cards.len(), 2);
        assert!(body.contains("向上汇报") || body.contains("1.4"));
        assert!(body.contains("thinkingFramework") || body.contains("方法论"));
        assert!(cards.iter().any(|c| c.id == "1.4"));
    }

    #[test]
    fn parse_content_skill_selection_fallback() {
        let ids = parse_skill_ids_from_content(
            "先选卡：\n{\"skill_ids\":[\"1.2\",\"3.2\"],\"reason\":\"穿透+甩锅\"}\n",
        )
        .unwrap();
        assert_eq!(ids, vec!["1.2".to_string(), "3.2".to_string()]);
    }

    #[test]
    fn tool_def_is_load_skills() {
        let t = load_skills_tool_def();
        assert_eq!(t["function"]["name"], "load_skills");
    }

    #[test]
    fn offline_default_no_keyword_route() {
        let d = offline_default_skills();
        assert!(!d.is_empty());
        assert_eq!(d[0].id, "1.2");
    }

    #[test]
    fn meeting_prep_loads_details() {
        let p = system_prompt_for_meeting_prep();
        assert!(p.contains("1.1") || p.contains("会前"));
    }
}
