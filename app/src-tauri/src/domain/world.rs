use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct WorldProfile {
    /// 我是谁
    #[serde(default)]
    pub who: String,
    /// 我在哪（团队/公司语境）
    #[serde(default, rename = "where")]
    pub where_: String,
    /// 常跟谁
    #[serde(default)]
    pub with: Vec<String>,
    #[serde(default)]
    pub skipped: bool,
    #[serde(default)]
    pub completed: bool,
    #[serde(default)]
    pub updated_at: String,
    /// 话术语气 / 人设：直率|温和|毒蛇|不耐烦|… 或空=不限；影响默认调性，不锁死结论
    #[serde(default)]
    pub tone: String,
}

impl WorldProfile {
    #[allow(dead_code)]
    pub fn is_onboarding_done(&self) -> bool {
        self.skipped || self.completed
    }

    #[allow(dead_code)]
    pub fn skip(now: &str) -> Self {
        Self {
            who: String::new(),
            where_: String::new(),
            with: Vec::new(),
            skipped: true,
            completed: false,
            updated_at: now.to_string(),
            tone: String::new(),
        }
    }

    #[allow(dead_code)]
    pub fn complete(who: String, where_: String, with: Vec<String>, now: &str) -> Self {
        Self {
            who,
            where_,
            with,
            skipped: false,
            completed: true,
            updated_at: now.to_string(),
            tone: String::new(),
        }
    }
}

// serde field `where` is a keyword; map with rename
// We used where_ with rename_all camelCase → "where_" which is ugly.
// Fix: explicit rename for where field.

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn skip_marks_onboarding_done() {
        let w = WorldProfile::skip("t0");
        assert!(w.is_onboarding_done());
        assert!(w.skipped);
    }

    #[test]
    fn complete_marks_done() {
        let w = WorldProfile::complete(
            "研发".into(),
            "大厂业务线".into(),
            vec!["老板".into(), "产品".into()],
            "t0",
        );
        assert!(w.is_onboarding_done());
        assert!(!w.skipped);
        assert_eq!(w.with.len(), 2);
    }

    #[test]
    fn json_roundtrip_uses_where_field() {
        // Ensure we serialize with a sensible key — re-export via custom if needed
        let w = WorldProfile::complete("a".into(), "b".into(), vec![], "t");
        let s = serde_json::to_string(&w).unwrap();
        let back: WorldProfile = serde_json::from_str(&s).unwrap();
        assert_eq!(back.where_, "b");
    }
}
