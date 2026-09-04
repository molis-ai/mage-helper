//! Structured JSON parsing & validation for LLM case outputs.
//! Pure functions — no network. Missing fields → Err (no panic).

use crate::domain::{
    Advice, EntityEnrichment, Fact, PersonCandidate, PersonEnrichItem, ProjectEnrichItem,
};
use serde::Deserialize;
use serde_json::Value;

#[derive(Debug, Clone, PartialEq)]
pub struct AnalysisResult {
    pub title: String,
    pub facts: Vec<Fact>,
    pub needs_intent: bool,
    pub intent_options: Vec<String>,
    pub draft_goal: String,
}

#[derive(Debug, Deserialize)]
struct RawAnalysis {
    title: Option<String>,
    facts: Option<Vec<RawFact>>,
    needs_intent: Option<bool>,
    intent_options: Option<Vec<String>>,
    draft_goal: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawFact {
    status: Option<String>,
    text: Option<String>,
    options: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
struct RawAdvice {
    judge: Option<String>,
    speech: Option<String>,
    steps: Option<Vec<String>>,
    branches: Option<Vec<String>>,
    caution: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawShare {
    sit: Option<String>,
    think: Option<String>,
    sol: Option<String>,
}

/// Strip markdown fences if the model wraps JSON.
pub fn extract_json_blob(raw: &str) -> &str {
    let t = raw.trim();
    if let Some(start) = t.find("```") {
        let after = &t[start + 3..];
        let after = after
            .strip_prefix("json")
            .or_else(|| after.strip_prefix("JSON"))
            .unwrap_or(after)
            .trim_start();
        if let Some(end) = after.find("```") {
            return after[..end].trim();
        }
    }
    // find first { ... last }
    if let (Some(i), Some(j)) = (t.find('{'), t.rfind('}')) {
        if j > i {
            return &t[i..=j];
        }
    }
    t
}

pub fn parse_analysis_json(raw: &str) -> Result<AnalysisResult, String> {
    let blob = extract_json_blob(raw);
    let v: Value = serde_json::from_str(blob).map_err(|e| format!("analysis JSON invalid: {e}"))?;
    if !v.is_object() {
        return Err("analysis JSON must be an object".into());
    }
    let raw: RawAnalysis =
        serde_json::from_value(v).map_err(|e| format!("analysis shape: {e}"))?;

    let title = raw
        .title
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "analysis missing title".to_string())?;

    let facts = raw
        .facts
        .unwrap_or_default()
        .into_iter()
        .filter_map(|f| {
            let text = f.text.filter(|s| !s.trim().is_empty())?;
            let status = crate::domain::normalize_fact_status(
                &f.status.unwrap_or_else(|| "guessed".into()),
            );
            let options = f
                .options
                .unwrap_or_default()
                .into_iter()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .take(5)
                .collect();
            Some(Fact {
                status,
                text,
                options,
            })
        })
        .collect::<Vec<_>>();

    if facts.is_empty() {
        return Err("analysis missing facts".into());
    }

    Ok(AnalysisResult {
        title,
        facts,
        needs_intent: raw.needs_intent.unwrap_or(false),
        intent_options: raw.intent_options.unwrap_or_default(),
        draft_goal: raw.draft_goal.unwrap_or_default(),
    })
}

pub fn parse_advice_json(raw: &str) -> Result<Advice, String> {
    let blob = extract_json_blob(raw);
    let v: Value = serde_json::from_str(blob).map_err(|e| format!("advice JSON invalid: {e}"))?;
    if !v.is_object() {
        return Err("advice JSON must be an object".into());
    }
    let raw: RawAdvice = serde_json::from_value(v).map_err(|e| format!("advice shape: {e}"))?;
    let speech = raw
        .speech
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "advice missing speech".to_string())?;
    let judge = raw.judge.unwrap_or_default();
    let advice = Advice {
        judge,
        speech,
        steps: raw.steps.unwrap_or_default(),
        branches: raw.branches.unwrap_or_default(),
        caution: raw.caution.unwrap_or_default(),
    };
    Ok(crate::domain::sanitize_advice(advice))
}

pub fn parse_share_json(raw: &str) -> Result<(String, String, String), String> {
    let blob = extract_json_blob(raw);
    let v: Value = serde_json::from_str(blob).map_err(|e| format!("share JSON invalid: {e}"))?;
    let raw: RawShare = serde_json::from_value(v).map_err(|e| format!("share shape: {e}"))?;
    let sit = raw.sit.filter(|s| !s.trim().is_empty()).ok_or("share missing sit")?;
    let think = raw
        .think
        .filter(|s| !s.trim().is_empty())
        .ok_or("share missing think")?;
    let sol = raw.sol.filter(|s| !s.trim().is_empty()).ok_or("share missing sol")?;
    Ok((sit, think, sol))
}

/// Offline heuristic analysis when no API key / for tests.
pub fn offline_analyze(input: &str, material_texts: &[String]) -> AnalysisResult {
    let blob = format!("{input}\n{}", material_texts.join("\n"));
    let title = {
        let t = input.trim().replace('\n', " ");
        if t.chars().count() > 20 {
            format!("{}…", t.chars().take(20).collect::<String>())
        } else if t.is_empty() {
            "职场破事".into()
        } else {
            t
        }
    };
    let mut facts = vec![Fact {
        status: "confirmed".into(),
        text: if input.trim().is_empty() {
            "用户提供了材料".into()
        } else {
            format!("用户描述：{}", input.trim().chars().take(80).collect::<String>())
        },
        options: vec![],
    }];
    if !material_texts.is_empty() {
        facts.push(Fact {
            status: "confirmed".into(),
            text: format!("附带 {} 段材料", material_texts.len()),
            options: vec![],
        });
    }
    // Detect multi-goal ambiguity
    let needs_intent = blob.contains("还是") || blob.contains("或者") || blob.contains("？");
    let intent_options = if needs_intent {
        vec![
            "稳住关系，温和推进".into(),
            "保住边界，明确拒绝".into(),
            "先摸清对方真实意图".into(),
        ]
    } else {
        vec![]
    };
    let draft_goal = if needs_intent {
        String::new()
    } else if blob.contains("加班") {
        "在可接受成本内给出回应，保住边界".into()
    } else if blob.contains("汇报") {
        "用最短路径把结论与风险说清楚".into()
    } else {
        "把眼前这事推进到可执行的下一步".into()
    };
    AnalysisResult {
        title,
        facts,
        needs_intent,
        intent_options,
        draft_goal,
    }
}

/// 离线兜底建议（单测与 services 离线路径断言用；线上走 skills::offline_advice_from_skills）
#[cfg(test)]
pub fn offline_advice(goal: &str, input: &str) -> Advice {
    let g = if goal.trim().is_empty() {
        "推进这件事"
    } else {
        goal.trim()
    };
    crate::domain::sanitize_advice(Advice {
        judge: format!("围绕目标「{g}」，先对齐事实再给可抄方案。"),
        speech: format!(
            "想先跟你对齐：目标按「{g}」来，目前情况是「{}」。方便说下你最关心的点和时间要求吗？",
            input.trim().chars().take(40).collect::<String>()
        ),
        steps: vec![
            "确认对方真实诉求（一句话）".into(),
            "给出边界清晰的方案或时间表".into(),
            "约定下一次同步点".into(),
        ],
        branches: vec![
            "若对方加压：重申约束，给替代方案".into(),
            "若对方同意：书面确认结论".into(),
        ],
        caution: "不替对方做决定；信息不全时先问再承诺。".into(),
    })
}

pub fn offline_rewrite_speech(speech: &str, style: &str) -> String {
    match style {
        "更短" | "shorter" | "short" => {
            let t: String = speech.chars().take(48).collect();
            if speech.chars().count() > 48 {
                format!("{t}…请确认。")
            } else {
                speech.to_string()
            }
        }
        "更硬" | "firmer" | "firm" => format!("需要明确一点：{speech}"),
        "更软" | "softer" | "soft" => format!("想跟您商量一下：{speech}"),
        "更口语" | "casual" => format!("跟你说下哈——{speech}"),
        _ => speech.to_string(),
    }
}

/// Naive name extraction for resolve candidates.
pub fn parse_entity_enrichment_json(raw: &str) -> Result<EntityEnrichment, String> {
    let blob = extract_json_blob(raw);
    let v: Value =
        serde_json::from_str(blob).map_err(|e| format!("enrichment JSON invalid: {e}"))?;
    let persons = v
        .get("persons")
        .and_then(|x| x.as_array())
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|item| {
            let name = item.get("name")?.as_str()?.trim().to_string();
            if name.is_empty() {
                return None;
            }
            Some(PersonEnrichItem {
                name,
                role_hint: item
                    .get("roleHint")
                    .or_else(|| item.get("role_hint"))
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string(),
                how_to_work: item
                    .get("howToWork")
                    .or_else(|| item.get("how_to_work"))
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string(),
                cares_about: item
                    .get("caresAbout")
                    .or_else(|| item.get("cares_about"))
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string(),
                notes: item
                    .get("notes")
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string(),
                link: item.get("link").and_then(|x| x.as_bool()).unwrap_or(true),
            })
        })
        .collect();
    let projects = v
        .get("projects")
        .and_then(|x| x.as_array())
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|item| {
            let name = item.get("name")?.as_str()?.trim().to_string();
            if name.is_empty() {
                return None;
            }
            let risks = item
                .get("risks")
                .and_then(|x| x.as_array())
                .map(|a| {
                    a.iter()
                        .filter_map(|x| x.as_str().map(|s| s.to_string()))
                        .collect()
                })
                .unwrap_or_default();
            let blockers = item
                .get("blockers")
                .and_then(|x| x.as_array())
                .map(|a| {
                    a.iter()
                        .filter_map(|x| x.as_str().map(|s| s.to_string()))
                        .collect()
                })
                .unwrap_or_default();
            Some(ProjectEnrichItem {
                name,
                goal_one_liner: item
                    .get("goalOneLiner")
                    .or_else(|| item.get("goal_one_liner"))
                    .or_else(|| item.get("goal"))
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string(),
                risks,
                blockers,
                link: item.get("link").and_then(|x| x.as_bool()).unwrap_or(true),
            })
        })
        .collect();
    Ok(EntityEnrichment {
        persons,
        projects,
        case_user_notes: v
            .get("caseUserNotes")
            .or_else(|| v.get("case_user_notes"))
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string(),
        summary: v
            .get("summary")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string(),
    })
}

/// Heuristic offline enrichment from case text (no network).
pub fn offline_entity_enrichment(input: &str, goal: &str, materials: &[String]) -> EntityEnrichment {
    let cands = offline_person_candidates(input, materials);
    let persons: Vec<PersonEnrichItem> = cands
        .into_iter()
        .map(|c| {
            let role = if c.role_hint.trim().is_empty() {
                // 常见称呼给默认角色，避免空壳
                match c.name.as_str() {
                    "刘总" | "老板" => "上级/决策人".into(),
                    "张伟" | "李娜" | "王强" | "赵敏" | "小王" | "小李" => "同事/干系人".into(),
                    _ => "相关人".into(),
                }
            } else {
                c.role_hint
            };
            let notes = if c.note.trim().is_empty() {
                "从事情中识别".into()
            } else {
                c.note
            };
            PersonEnrichItem {
                name: c.name,
                role_hint: role,
                how_to_work: notes.clone(),
                cares_about: if goal.trim().is_empty() {
                    "与本案目标相关".into()
                } else {
                    goal.to_string()
                },
                notes,
                link: true,
            }
        })
        .collect();
    let mut projects = Vec::new();
    let blob = format!("{input}\n{goal}\n{}", materials.join("\n"));
    // reuse project token scan simply
    let chars: Vec<char> = blob.chars().collect();
    let mut i = 0;
    while i + 1 < chars.len() {
        if chars[i] == '项' && chars[i + 1] == '目' {
            let mut start = i;
            while start > 0 {
                let c = chars[start - 1];
                if c.is_ascii_alphanumeric() || ('\u{4e00}'..='\u{9fff}').contains(&c) {
                    start -= 1;
                } else {
                    break;
                }
            }
            if start < i {
                let name: String = chars[start..=i + 1].iter().collect();
                let n = name.chars().count();
                if (3..=12).contains(&n) && !projects.iter().any(|p: &ProjectEnrichItem| p.name == name)
                {
                    projects.push(ProjectEnrichItem {
                        name: name.clone(),
                        goal_one_liner: if goal.trim().is_empty() {
                            "从材料识别的项目目标".into()
                        } else {
                            goal.to_string()
                        },
                        risks: vec!["信息不全，需确认排期/范围".into()],
                        blockers: vec![],
                        link: true,
                    });
                }
            }
            i += 2;
        } else {
            i += 1;
        }
    }
    let summary = format!(
        "离线推断：{} 个人物、{} 个项目候选",
        persons.len(),
        projects.len()
    );
    EntityEnrichment {
        persons,
        projects,
        case_user_notes: if goal.is_empty() {
            String::new()
        } else {
            format!("用户目标侧写：{goal}")
        },
        summary,
    }
}

pub fn offline_person_candidates(input: &str, materials: &[String]) -> Vec<PersonCandidate> {
    let blob = format!("{input}\n{}", materials.join("\n"));
    let mut out = Vec::new();
    for name in ["张伟", "李娜", "王强", "赵敏", "小王", "小李", "刘总", "老板"] {
        if blob.contains(name) {
            out.push(PersonCandidate {
                name: name.into(),
                role_hint: String::new(),
                note: "从事情中识别".into(),
            });
        }
    }
    out.truncate(5);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_valid_analysis() {
        let raw = r#"{
          "title": "老板催进度",
          "facts": [{"status":"confirmed","text":"周五要demo","options":["保住周五","调整节点"]}],
          "needs_intent": true,
          "intent_options": ["保住质量","赶上节点"],
          "draft_goal": ""
        }"#;
        let a = parse_analysis_json(raw).unwrap();
        assert_eq!(a.title, "老板催进度");
        assert_eq!(a.facts.len(), 1);
        assert_eq!(a.facts[0].options, vec!["保住周五", "调整节点"]);
        assert!(a.needs_intent);
    }

    #[test]
    fn parse_analysis_from_fenced_json() {
        let raw = "好的：\n```json\n{\"title\":\"x\",\"facts\":[{\"status\":\"guessed\",\"text\":\"y\"}]}\n```\n";
        let a = parse_analysis_json(raw).unwrap();
        assert_eq!(a.title, "x");
    }

    #[test]
    fn reject_analysis_missing_title() {
        let raw = r#"{"facts":[{"status":"confirmed","text":"a"}]}"#;
        assert!(parse_analysis_json(raw).is_err());
    }

    #[test]
    fn reject_analysis_missing_facts() {
        let raw = r#"{"title":"t","facts":[]}"#;
        assert!(parse_analysis_json(raw).is_err());
    }

    #[test]
    fn reject_garbage_json_no_panic() {
        assert!(parse_analysis_json("not json at all").is_err());
        assert!(parse_advice_json("[]").is_err());
        assert!(parse_share_json("{}").is_err());
    }

    #[test]
    fn parse_advice_requires_speech() {
        let ok = r#"{"judge":"j","speech":"你好","steps":["1"]}"#;
        assert!(parse_advice_json(ok).is_ok());
        let bad = r#"{"judge":"j","speech":""}"#;
        assert!(parse_advice_json(bad).is_err());
    }

    #[test]
    fn offline_analyze_and_advice_usable() {
        let a = offline_analyze("老板让我周末加班还是延期交付？", &[]);
        assert!(a.needs_intent);
        assert!(!a.facts.is_empty());
        let adv = offline_advice("保住边界", "老板让加班");
        assert!(!adv.speech.is_empty());
    }
}
