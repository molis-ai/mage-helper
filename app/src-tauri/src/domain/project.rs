use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub goal_one_liner: String,
    #[serde(default)]
    pub risks: Vec<String>,
    /// 卡点
    #[serde(default)]
    pub blockers: Vec<String>,
    /// 待决策点
    #[serde(default)]
    pub decisions: Vec<String>,
    #[serde(default)]
    pub case_ids: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
}

impl Project {
    pub fn new(id: &str, name: &str, goal: &str, now: &str) -> Self {
        Self {
            id: id.to_string(),
            name: name.to_string(),
            goal_one_liner: goal.to_string(),
            risks: Vec::new(),
            blockers: Vec::new(),
            decisions: Vec::new(),
            case_ids: Vec::new(),
            created_at: now.to_string(),
            updated_at: now.to_string(),
        }
    }

    pub fn link_case(&mut self, case_id: &str, now: &str) {
        if !self.case_ids.iter().any(|id| id == case_id) {
            self.case_ids.push(case_id.to_string());
        }
        self.updated_at = now.to_string();
    }

    pub fn add_risk(&mut self, risk: &str, now: &str) {
        let t = risk.trim();
        if t.is_empty() {
            return;
        }
        if !self.risks.iter().any(|r| r == t) {
            self.risks.push(t.to_string());
        }
        self.updated_at = now.to_string();
    }
}

/// 项目详情：目标/风险/卡点 + 关联 Case 进展
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectDetail {
    pub project: Project,
    pub related_cases: Vec<crate::domain::CaseSummary>,
    /// 开放中的 Case 数
    pub open_count: usize,
    pub resolved_count: usize,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn link_and_risk() {
        let mut p = Project::new("pr1", "凤凰", "按期交付", "t0");
        p.link_case("c1", "t1");
        p.add_risk("排期紧", "t1");
        assert_eq!(p.case_ids.len(), 1);
        assert_eq!(p.risks.len(), 1);
    }
}
