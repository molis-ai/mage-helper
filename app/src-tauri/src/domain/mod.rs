//! Pure domain types and Case state machine. No I/O, no LLM.

pub mod case;
pub mod person;
pub mod project;
pub mod share;
pub mod world;

pub use case::*;
pub use person::*;
pub use project::*;
pub use share::*;
pub use world::*;

use serde::{Deserialize, Serialize};

/// LLM or user-proposed entity graph updates (preview before apply).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct EntityEnrichment {
    #[serde(default)]
    pub persons: Vec<PersonEnrichItem>,
    #[serde(default)]
    pub projects: Vec<ProjectEnrichItem>,
    #[serde(default)]
    pub case_user_notes: String,
    #[serde(default)]
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct PersonEnrichItem {
    pub name: String,
    #[serde(default)]
    pub role_hint: String,
    #[serde(default)]
    pub how_to_work: String,
    #[serde(default)]
    pub cares_about: String,
    #[serde(default)]
    pub notes: String,
    /// link to current case if true
    #[serde(default = "default_true_enrich")]
    pub link: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct ProjectEnrichItem {
    pub name: String,
    #[serde(default)]
    pub goal_one_liner: String,
    #[serde(default)]
    pub risks: Vec<String>,
    #[serde(default)]
    pub blockers: Vec<String>,
    #[serde(default = "default_true_enrich")]
    pub link: bool,
}

fn default_true_enrich() -> bool {
    true
}

/// 一次发给 LLM 的最小必要摘要（出域知情 / 可审计）
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EgressAuditEntry {
    pub id: String,
    /// ISO time
    pub at: String,
    /// analyze | advice | revise | rewrite | share | enrich | followup | other
    pub purpose: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub case_id: Option<String>,
    #[serde(default)]
    pub provider: String,
    #[serde(default)]
    pub model: String,
    /// 截断后的出域文本摘要（不含 API Key）
    pub summary: String,
    /// 摘要字符数（截断前估算）
    #[serde(default)]
    pub char_count: usize,
}

/// Root aggregate persisted as JSON.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct AppData {
    pub world: WorldProfile,
    pub cases: Vec<Case>,
    pub persons: Vec<Person>,
    pub projects: Vec<Project>,
    pub shares: Vec<ShareSnapshot>,
    #[serde(default)]
    pub ideas: Vec<Idea>,
    /// 出域审计（最近 N 条，本地）
    #[serde(default)]
    pub egress_audits: Vec<EgressAuditEntry>,
    /// IM 连接器设置（token 在钥匙串，不进此字段）
    #[serde(default)]
    pub im: ImSettings,
}

/// IM 本地设置（凭证走钥匙串，不落 JSON）
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct ImSettings {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_im_adapter")]
    pub adapter: String,
    #[serde(default)]
    pub last_update_id: i64,
    #[serde(default)]
    pub last_ingest_note: String,
}

fn default_im_adapter() -> String {
    "telegram".into()
}

/// Static idea library entry (also seedable from code).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Idea {
    pub id: String,
    pub title: String,
    pub body: String,
    /// Prefill text for 救个急
    pub rescue_prefill: String,
    #[serde(default)]
    pub scene: String,
    #[serde(default)]
    pub signal: String,
    /// 拆局 / 照着做 / 照抄 / 别乱用
    #[serde(default)]
    pub do_steps: Vec<String>,
    #[serde(default)]
    pub caution: String,
}

impl AppData {
    pub fn with_default_ideas(mut self) -> Self {
        if self.ideas.is_empty() {
            self.ideas = default_ideas();
        }
        self
    }
}

pub fn default_ideas() -> Vec<Idea> {
    vec![
        Idea {
            id: "idea-upward-brief".into(),
            title: "向上三句汇报".into(),
            body: "结论一句 → 风险一句 → 要什么一句。不讲过程。".into(),
            rescue_prefill: "我要给老板汇报一件事，对方可能只给我 30 秒：".into(),
            scene: "向上同步 / 短会".into(),
            signal: "对方只给很短窗口".into(),
            do_steps: vec![
                "先说结论".into(),
                "点一个关键风险".into(),
                "明确要什么决策或资源".into(),
            ],
            caution: "别从过程流水账讲起。".into(),
        },
        Idea {
            id: "idea-pushback".into(),
            title: "温和顶回去".into(),
            body: "先对齐目标，再给边界与替代方案，避免硬怼。".into(),
            rescue_prefill: "对方压过来一个不合理请求，我需要温和但坚定地顶回去：".into(),
            scene: "被加塞 / 被压".into(),
            signal: "请求超出能力或优先级".into(),
            do_steps: vec![
                "复述对方目标以示听懂".into(),
                "亮出真实约束".into(),
                "给 1～2 个可替代方案".into(),
            ],
            caution: "硬怼会赢一局、输关系。".into(),
        },
        Idea {
            id: "idea-align-intent".into(),
            title: "先问真实意图".into(),
            body: "对方要的可能不是表面那句话。用确认式提问摸底。".into(),
            rescue_prefill: "同事/老板提了个需求，我怀疑表面诉求不是真意图：".into(),
            scene: "需求含糊 / 多目标".into(),
            signal: "对方说法前后不一或过宽".into(),
            do_steps: vec![
                "复述你理解的目标".into(),
                "问「成功长什么样」".into(),
                "再给方案，别先干活".into(),
            ],
            caution: "别替对方做完再发现做偏。".into(),
        },
        Idea {
            id: "idea-meeting-open".into(),
            title: "会前开场结论".into(),
            body: "先抛结论与决策点，再补背景，别从流水账讲起。".into(),
            rescue_prefill: "马上有一场会，我需要准备开场结论与可能被问点：".into(),
            scene: "会前准备".into(),
            signal: "会议主题模糊或参会人多".into(),
            do_steps: vec![
                "写一句开场结论".into(),
                "列 3 个可能被问点".into(),
                "准备上中下方案取舍".into(),
            ],
            caution: "信息不全就标「需补充」，别编。".into(),
        },
        Idea {
            id: "idea-followup".into(),
            title: "跟进不刷存在感".into(),
            body: "超时跟进：进度 + 卡点 + 需要对方拍板的一点。".into(),
            rescue_prefill: "我发过消息对方一直没回，需要跟进又不显得催：".into(),
            scene: "等待回应超时".into(),
            signal: "已发出去但沉默过久".into(),
            do_steps: vec![
                "一句话提旧结论".into(),
                "说清你卡在哪".into(),
                "给一个明确的拍板选项".into(),
            ],
            caution: "连发「在吗」最废。".into(),
        },
    ]
}
