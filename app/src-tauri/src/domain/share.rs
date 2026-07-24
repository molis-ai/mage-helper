use serde::{Deserialize, Serialize};

/// 分享脱敏档：pub = 可公开强脱敏；friends = 仅好友（更具体）
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ShareTier {
    Pub,
    Friends,
}

impl ShareTier {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Pub => "pub",
            Self::Friends => "friends",
        }
    }

    pub fn parse(s: &str) -> Result<Self, String> {
        match s {
            "pub" | "public" => Ok(Self::Pub),
            "friends" | "friend" => Ok(Self::Friends),
            other => Err(format!("unknown share tier: {other}")),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ShareSnapshot {
    pub id: String,
    pub case_id: String,
    pub tier: ShareTier,
    /// 情景
    pub sit: String,
    /// 思路
    pub think: String,
    /// 方案
    pub sol: String,
    pub created_at: String,
}

/// Sensitive tokens that should not appear in pub-tier share cards.
/// Rule-based redaction used for offline path + validation tests.
pub fn redact_public_text(text: &str, sensitive: &[String]) -> String {
    let mut out = text.to_string();
    // Always harvest *项目 substrings from the text itself (LLM may reintroduce codes)
    let mut tokens: Vec<String> = sensitive
        .iter()
        .filter(|s| !s.trim().is_empty())
        .cloned()
        .collect();
    let chars: Vec<char> = out.chars().collect();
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
                if (3..=12).contains(&n) && name != "某项目" {
                    push_unique(&mut tokens, name);
                }
            }
            i += 2;
        } else {
            i += 1;
        }
    }
    for demo in ["张伟", "李娜", "王强", "赵敏", "小王", "小李", "刘总"] {
        if out.contains(demo) {
            push_unique(&mut tokens, demo.to_string());
        }
    }
    tokens.sort_by_key(|s| std::cmp::Reverse(s.chars().count()));
    for token in tokens {
        if out.contains(token.as_str()) {
            let replacement = if token.ends_with("项目") {
                "某项目"
            } else {
                "某同事"
            };
            out = out.replace(token.as_str(), replacement);
        }
    }
    out
}

/// Build share card fields from case advice without LLM (deterministic offline).
pub fn build_share_from_case(
    case_title: &str,
    goal: &str,
    judge: &str,
    speech: &str,
    steps: &[String],
    tier: ShareTier,
    sensitive: &[String],
) -> (String, String, String) {
    let sit_raw = if goal.is_empty() {
        format!("遇到一件职场破事：{case_title}")
    } else {
        format!("目标是「{goal}」。场景：{case_title}")
    };
    let think_raw = if judge.is_empty() {
        "先对齐真实意图，再给可执行下一步。".to_string()
    } else {
        judge.to_string()
    };
    let sol_raw = {
        let mut parts = Vec::new();
        if !speech.is_empty() {
            parts.push(format!("话术：{speech}"));
        }
        if !steps.is_empty() {
            parts.push(format!("步骤：{}", steps.join(" → ")));
        }
        if parts.is_empty() {
            "先确认对方真实诉求，再给边界清晰的方案。".to_string()
        } else {
            parts.join("\n")
        }
    };

    match tier {
        ShareTier::Pub => (
            redact_public_text(&sit_raw, sensitive),
            redact_public_text(&think_raw, sensitive),
            redact_public_text(&sol_raw, sensitive),
        ),
        ShareTier::Friends => (sit_raw, think_raw, sol_raw),
    }
}

/// Extract naive sensitive tokens from case text for pub redaction.
pub fn extract_sensitive_tokens(input: &str, materials: &[String], known_names: &[String]) -> Vec<String> {
    let mut tokens: Vec<String> = known_names.to_vec();
    let blob = format!("{input}\n{}", materials.join("\n"));
    for name in known_names {
        if !tokens.iter().any(|t| t == name) {
            tokens.push(name.clone());
        }
    }
    // Whole-token …项目 after punctuation split
    for part in blob.split(|c: char| c.is_whitespace() || "，。、；：！？,.!?;:\"'()[]{}【】".contains(c)) {
        let p = part.trim();
        if p.ends_with("项目") && p.chars().count() >= 3 && p.chars().count() <= 12 {
            push_unique(&mut tokens, p.to_string());
        }
    }
    // Substring scan: 「凤凰项目周报」still yields 凤凰项目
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
                if (3..=12).contains(&n) {
                    push_unique(&mut tokens, name);
                }
            }
            i += 2;
        } else {
            i += 1;
        }
    }
    // Explicit common demo names used in fixtures
    for demo in ["张伟", "李娜", "王强", "赵敏", "小王", "小李", "刘总"] {
        if blob.contains(demo) {
            push_unique(&mut tokens, demo.to_string());
        }
    }
    tokens
}

fn push_unique(tokens: &mut Vec<String>, s: String) {
    if !tokens.iter().any(|t| t == &s) {
        tokens.push(s);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pub_tier_strips_real_names_and_project_codes() {
        let sensitive = vec!["张伟".into(), "凤凰项目".into()];
        let (sit, think, sol) = build_share_from_case(
            "张伟催凤凰项目进度",
            "稳住张伟情绪并给出排期",
            "张伟在用催进度施压",
            "张伟，凤凰项目本周先交里程碑 A",
            &["对齐范围".into()],
            ShareTier::Pub,
            &sensitive,
        );
        for part in [&sit, &think, &sol] {
            assert!(!part.contains("张伟"), "leaked name in: {part}");
            assert!(!part.contains("凤凰项目"), "leaked project in: {part}");
        }
        let blob = format!("{sit}{think}{sol}");
        assert!(
            blob.contains("某同事") || blob.contains("某项目"),
            "expected redaction markers in {blob}"
        );
    }

    #[test]
    fn friends_tier_keeps_detail() {
        let sensitive = vec!["张伟".into()];
        let (sit, _, _) = build_share_from_case(
            "张伟催进度",
            "稳住",
            "判断",
            "话术",
            &[],
            ShareTier::Friends,
            &sensitive,
        );
        assert!(sit.contains("张伟"));
    }
}
