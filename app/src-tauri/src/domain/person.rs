use serde::{Deserialize, Serialize};

/// Person portrait — grows from cases; never auto-written without confirm.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Person {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub role_hint: String,
    /// 怎么合作
    #[serde(default)]
    pub how_to_work: String,
    /// 现在关心什么 / 状态
    #[serde(default)]
    pub cares_about: String,
    #[serde(default)]
    pub notes: String,
    /// 候选/依据更新流水（旧→新叙事）
    #[serde(default)]
    pub candidate_updates: Vec<String>,
    /// 关联 Case ids（冗余索引，便于人物侧查询）
    #[serde(default)]
    pub case_ids: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
}

impl Person {
    pub fn new(id: &str, name: &str, role_hint: &str, notes: &str, now: &str) -> Self {
        Self {
            id: id.to_string(),
            name: name.to_string(),
            role_hint: role_hint.to_string(),
            how_to_work: String::new(),
            cares_about: String::new(),
            notes: notes.to_string(),
            candidate_updates: Vec::new(),
            case_ids: Vec::new(),
            created_at: now.to_string(),
            updated_at: now.to_string(),
        }
    }

    pub fn append_update(&mut self, line: &str, now: &str) {
        let t = line.trim();
        if t.is_empty() {
            return;
        }
        self.candidate_updates.push(t.to_string());
        self.updated_at = now.to_string();
    }

    pub fn link_case(&mut self, case_id: &str, now: &str) {
        if !self.case_ids.iter().any(|id| id == case_id) {
            self.case_ids.push(case_id.to_string());
        }
        self.updated_at = now.to_string();
    }
}

/// 人物详情聚合：三块叙事 + 关联事情摘要
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PersonDetail {
    pub person: Person,
    pub related_cases: Vec<crate::domain::CaseSummary>,
    /// 与本人物相关的关系边（含对端姓名）
    #[serde(default)]
    pub relations: Vec<PersonRelationView>,
}

/// 人物↔人物有向关系：from 对 to 的关系类型（如 汇报/平级/客户）
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PersonRelation {
    pub id: String,
    pub from_id: String,
    pub to_id: String,
    /// 汇报 | 平级 | 下属 | 客户 | 合作 | 其他
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub note: String,
    pub created_at: String,
    pub updated_at: String,
}

/// UI/详情用：关系 + 双方姓名
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PersonRelationView {
    pub relation: PersonRelation,
    pub from_name: String,
    pub to_name: String,
}

impl PersonRelation {
    pub fn involves(&self, person_id: &str) -> bool {
        self.from_id == person_id || self.to_id == person_id
    }

    /// 同一对 (from,to) 只保留一条边（有向）
    pub fn same_pair(&self, from_id: &str, to_id: &str) -> bool {
        self.from_id == from_id && self.to_id == to_id
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn append_and_link_case() {
        let mut p = Person::new("p1", "小王", "产品", "", "t0");
        p.append_update("从 Case-1：好说话", "t1");
        p.link_case("case-1", "t1");
        assert_eq!(p.candidate_updates.len(), 1);
        assert_eq!(p.case_ids, vec!["case-1".to_string()]);
    }
}
