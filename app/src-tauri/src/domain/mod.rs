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

impl PersonEnrichItem {
    /// 新建档案至少要有一类画像字段，禁止只写姓名的空壳。
    pub fn has_portrait_substance(&self) -> bool {
        !self.role_hint.trim().is_empty()
            || !self.how_to_work.trim().is_empty()
            || !self.cares_about.trim().is_empty()
            || !self.notes.trim().is_empty()
    }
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

impl ProjectEnrichItem {
    /// 新建项目至少要有目标 / 风险 / 卡点之一。
    pub fn has_context_substance(&self) -> bool {
        !self.goal_one_liner.trim().is_empty()
            || self.risks.iter().any(|r| !r.trim().is_empty())
            || self.blockers.iter().any(|b| !b.trim().is_empty())
    }
}

fn default_true_enrich() -> bool {
    true
}

#[cfg(test)]
mod enrich_substance_tests {
    use super::*;

    #[test]
    fn empty_name_only_person_and_project_lack_substance() {
        assert!(!PersonEnrichItem {
            name: "张三".into(),
            ..Default::default()
        }
        .has_portrait_substance());
        assert!(PersonEnrichItem {
            name: "张三".into(),
            role_hint: "老板".into(),
            ..Default::default()
        }
        .has_portrait_substance());
        assert!(!ProjectEnrichItem {
            name: "凤凰".into(),
            ..Default::default()
        }
        .has_context_substance());
        assert!(ProjectEnrichItem {
            name: "凤凰".into(),
            goal_one_liner: "Q3 交付".into(),
            ..Default::default()
        }
        .has_context_substance());
    }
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
    /// 人物↔人物关系图边
    #[serde(default)]
    pub person_relations: Vec<PersonRelation>,
    /// 收藏的主意 id
    #[serde(default)]
    pub favorite_idea_ids: Vec<String>,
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
    /// 和谁有关：老板 / 同事 / 下属 / 跨团队 / 客户
    #[serde(default)]
    pub who_tags: Vec<String>,
    /// 要做什么：汇报 / 推动 / 拒绝 / 决策 / 留痕 / 开会 / 处理冲突
    #[serde(default)]
    pub what_tags: Vec<String>,
    /// 现在什么处境：时间不够 / 目标不清 / 被质疑 / 被甩锅 / 推不动 / 情绪上头 / 不知道怎么说
    #[serde(default)]
    pub situation_tags: Vec<String>,
}

impl AppData {
    pub fn with_default_ideas(mut self) -> Self {
        if self.ideas.is_empty() {
            self.ideas = default_ideas();
        }
        self
    }
}

/// 与前端 Ideas.tsx 筛选选项对齐（空串=全部）；单测断言种子覆盖
#[cfg(test)]
pub const IDEA_WHO_OPTIONS: &[&str] = &["老板", "同事", "下属", "跨团队", "客户"];
#[cfg(test)]
pub const IDEA_WHAT_OPTIONS: &[&str] =
    &["汇报", "推动", "拒绝", "决策", "留痕", "开会", "处理冲突"];
#[cfg(test)]
pub const IDEA_SIT_OPTIONS: &[&str] = &[
    "时间不够",
    "目标不清",
    "被质疑",
    "被甩锅",
    "推不动",
    "情绪上头",
    "不知道怎么说",
];

fn idea(
    id: &str,
    title: &str,
    body: &str,
    prefill: &str,
    scene: &str,
    signal: &str,
    steps: &[&str],
    caution: &str,
    who: &[&str],
    what: &[&str],
    sit: &[&str],
) -> Idea {
    Idea {
        id: id.into(),
        title: title.into(),
        body: body.into(),
        rescue_prefill: prefill.into(),
        scene: scene.into(),
        signal: signal.into(),
        do_steps: steps.iter().map(|s| (*s).into()).collect(),
        caution: caution.into(),
        who_tags: who.iter().map(|s| (*s).into()).collect(),
        what_tags: what.iter().map(|s| (*s).into()).collect(),
        situation_tags: sit.iter().map(|s| (*s).into()).collect(),
    }
}

pub fn default_ideas() -> Vec<Idea> {
    vec![
        idea(
            "idea-upward-brief",
            "向上三句汇报",
            "结论一句 → 风险一句 → 要什么一句。不讲过程。",
            "我要给老板汇报一件事，对方可能只给我 30 秒：",
            "向上同步 / 短会",
            "对方只给很短窗口",
            &["先说结论", "点一个关键风险", "明确要什么决策或资源"],
            "别从过程流水账讲起。",
            &["老板"],
            &["汇报"],
            &["时间不够", "不知道怎么说"],
        ),
        idea(
            "idea-pushback",
            "温和顶回去",
            "先对齐目标，再给边界与替代方案，避免硬怼。",
            "对方压过来一个不合理请求，我需要温和但坚定地顶回去：",
            "被加塞 / 被压",
            "请求超出能力或优先级",
            &["复述对方目标以示听懂", "亮出真实约束", "给 1～2 个可替代方案"],
            "硬怼会赢一局、输关系。",
            &["老板", "跨团队"],
            &["拒绝", "推动"],
            &["推不动", "被甩锅"],
        ),
        idea(
            "idea-align-intent",
            "先问真实意图",
            "对方要的可能不是表面那句话。用确认式提问摸底。",
            "同事/老板提了个需求，我怀疑表面诉求不是真意图：",
            "需求含糊 / 多目标",
            "对方说法前后不一或过宽",
            &["复述你理解的目标", "问「成功长什么样」", "再给方案，别先干活"],
            "别替对方做完再发现做偏。",
            &["同事", "老板"],
            &["决策", "推动"],
            &["目标不清"],
        ),
        idea(
            "idea-meeting-open",
            "会前开场结论",
            "先抛结论与决策点，再补背景，别从流水账讲起。",
            "马上有一场会，我需要准备开场结论与可能被问点：",
            "会前准备",
            "会议主题模糊或参会人多",
            &["写一句开场结论", "列 3 个可能被问点", "准备上中下方案取舍"],
            "信息不全就标「需补充」，别编。",
            &["老板", "跨团队"],
            &["开会", "汇报"],
            &["目标不清", "时间不够"],
        ),
        idea(
            "idea-followup",
            "跟进不刷存在感",
            "超时跟进：进度 + 卡点 + 需要对方拍板的一点。",
            "我发过消息对方一直没回，需要跟进又不显得催：",
            "等待回应超时",
            "已发出去但沉默过久",
            &["一句话提旧结论", "说清你卡在哪", "给一个明确的拍板选项"],
            "连发「在吗」最废。",
            &["同事", "客户"],
            &["推动", "留痕"],
            &["推不动"],
        ),
        idea(
            "idea-delegate-down",
            "给下属派活不甩锅",
            "目标 + 边界 + 检查点三件套；不微观管理，也不当甩手掌柜。",
            "我要把一件事交给下属，又怕对方理解偏或拖：",
            "向下布置",
            "任务要落人",
            &["说清成功标准", "写清不做清单", "约一个中间检查点"],
            "只丢目标不给资源=埋雷。",
            &["下属"],
            &["推动", "决策"],
            &["目标不清", "时间不够"],
        ),
        idea(
            "idea-1on1-feedback",
            "1:1 给反馈不伤人",
            "事实 → 影响 → 请求；对事不对人，给可改的下一步。",
            "下属最近表现有问题，我要在 1:1 里说清楚又不打垮对方：",
            "绩效沟通",
            "要给建设性批评",
            &["举具体例子", "说清业务影响", "一起定一个小改进"],
            "别堆「你总是」式标签。",
            &["下属"],
            &["处理冲突", "留痕"],
            &["不知道怎么说", "情绪上头"],
        ),
        idea(
            "idea-cross-team-block",
            "跨团队卡点升级",
            "先对齐共同目标，再列双方依赖与截止日期，必要时上升决策人。",
            "跨团队协作卡住了，对方不回/不认依赖，我要推动：",
            "跨组协作",
            "依赖方不动",
            &["写清阻塞与业务影响", "给对方两个可选路径", "抄送共同上级时不告状口吻"],
            "公开撕逼会赢场面输长期。",
            &["跨团队"],
            &["推动", "处理冲突"],
            &["推不动", "被甩锅"],
        ),
        idea(
            "idea-client-scope",
            "客户加需求先收口",
            "确认范围变更 → 影响排期/成本 → 书面确认；不口头答应。",
            "客户临时加需求，我怕答应了背锅：",
            "客户变更",
            "范围在漂",
            &["复述新增点", "说明对原承诺的影响", "请对方书面确认取舍"],
            "「先做了再算」最容易白做。",
            &["客户"],
            &["拒绝", "决策", "留痕"],
            &["被甩锅", "时间不够"],
        ),
        idea(
            "idea-challenged",
            "被质疑时稳住场",
            "先接住情绪与事实，再给数据/边界，最后给可验证下一步。",
            "会上/聊天里被质疑方案不靠谱，我需要稳住：",
            "被挑战",
            "权威或方案被打",
            &["复述对方疑虑", "用一个事实或数据回应", "约补充材料时间"],
            "别当场人身攻击或硬撑编数据。",
            &["老板", "同事", "跨团队"],
            &["汇报", "处理冲突"],
            &["被质疑", "情绪上头"],
        ),
        idea(
            "idea-blame-shift",
            "被甩锅时留痕脱身",
            "时间线 + 当时共识 + 你的动作；对事不对人，要书面闭环。",
            "出了问题有人把锅甩给我，我需要说清楚又不撕破脸：",
            "责任边界",
            "背锅风险",
            &["整理时间线与书面记录", "说明当时决策与自己的动作", "提出补救与防再发"],
            "群聊里对骂会把你也拖脏。",
            &["同事", "跨团队", "老板"],
            &["留痕", "处理冲突"],
            &["被甩锅", "被质疑"],
        ),
        idea(
            "idea-decide-fast",
            "信息不全也要拍板",
            "标假设 → 给可逆/不可逆 → 选默认路径并设回顾点。",
            "信息不全但必须今天给决策，我怕拍错：",
            "高压决策",
            "等不齐信息",
            &["列出已知/未知", "标出可逆决策", "写下假设与复查时间"],
            "假装信息齐全最危险。",
            &["老板", "下属"],
            &["决策"],
            &["时间不够", "目标不清"],
        ),
        idea(
            "idea-write-trace",
            "会后三行纪要",
            "决议 / 负责人 / 截止；当天发出，胜过长篇会议记录。",
            "会开完了没人记得结论，我要快速留痕：",
            "会后同步",
            "口头决议易蒸发",
            &["三行列决议", "标人名与日期", "群发并 @ 责任人"],
            "别写成小说。",
            &["同事", "跨团队", "客户"],
            &["留痕", "开会"],
            &["推不动", "被甩锅"],
        ),
        idea(
            "idea-emotion-cool",
            "情绪上头先降温",
            "停 10 分钟 → 写三句事实 → 再回；不当场回击。",
            "刚被怼得很火，又必须回复，我怕说砸：",
            "情绪管理",
            "想立刻回怼",
            &["离开屏幕几分钟", "只写可验证事实", "用「我建议」代替「你总是」"],
            "情绪回复会进截图。",
            &["老板", "同事", "下属"],
            &["处理冲突", "拒绝"],
            &["情绪上头", "不知道怎么说"],
        ),
        idea(
            "idea-say-no-soft",
            "软拒绝仍给出路",
            "肯定关系 → 说明约束 → 给替代时间/方案。",
            "同事要我帮忙但我实在排不开，需要拒绝：",
            "边界",
            "不好意思说不",
            &["肯定对方诉求", "说清当前优先级", "给一个可帮的边界（如 review 不执行）"],
            "假答应比直说更伤信任。",
            &["同事"],
            &["拒绝"],
            &["时间不够", "不知道怎么说"],
        ),
        idea(
            "idea-conflict-mediate",
            "两边撕起来怎么劝",
            "分开听 → 找共同目标 → 只谈可改行为与规则。",
            "两个同事/组在撕，我夹在中间要推动和解：",
            "冲突调解",
            "关系与进度双伤",
            &["分别倾听事实", "找共同业务目标", "约定一条协作规则"],
            "别当判官站队。",
            &["下属", "跨团队", "同事"],
            &["处理冲突", "推动"],
            &["情绪上头", "推不动"],
        ),
        idea(
            "idea-status-update",
            "周报不注水",
            "完成 / 风险 / 需要帮助；数字优先，形容词靠边。",
            "又到写周报/同步进度，怕写成流水账：",
            "周期同步",
            "要交周报",
            &["三条完成", "一条风险", "一条需要的决策或资源"],
            "「基本完成」等于没写。",
            &["老板", "客户"],
            &["汇报", "留痕"],
            &["时间不够", "被质疑"],
        ),
        idea(
            "idea-unclear-ask",
            "开口前先写清问题",
            "背景一句 + 问题一句 + 你需要的决策类型；降低对方回复成本。",
            "我有事要问人，但自己也没想清，怕问糊：",
            "提问设计",
            "问题说不清",
            &["用一句话写背景", "用一句话写问题", "标明要选项还是建议"],
            "「你怎么看」最难回。",
            &["老板", "同事", "客户"],
            &["决策", "推动"],
            &["不知道怎么说", "目标不清"],
        ),
    ]
}

// 模板不含用户数据，读取存档时只克隆缺失的条目或标签。
pub(crate) fn idea_defaults() -> &'static [Idea] {
    static IDEAS: std::sync::OnceLock<Vec<Idea>> = std::sync::OnceLock::new();
    IDEAS.get_or_init(default_ideas)
}

/// 将默认库中尚未存在的 id 并入用户库（升级扩容，不覆盖已有）
pub fn merge_missing_default_ideas(ideas: &mut Vec<Idea>) {
    for d in idea_defaults() {
        if !ideas.iter().any(|i| i.id == d.id) {
            ideas.push(d.clone());
        }
    }
}

/// 筛选主意：各维为空表示不限；收藏仅看 favorite 集合
pub fn filter_ideas<'a>(
    ideas: &'a [Idea],
    who: Option<&str>,
    what: Option<&str>,
    situation: Option<&str>,
    favorites_only: bool,
    favorite_ids: &[String],
) -> Vec<&'a Idea> {
    ideas
        .iter()
        .filter(|i| {
            if favorites_only && !favorite_ids.iter().any(|id| id == &i.id) {
                return false;
            }
            if let Some(w) = who.filter(|s| !s.is_empty()) {
                if !i.who_tags.iter().any(|t| t == w) {
                    return false;
                }
            }
            if let Some(w) = what.filter(|s| !s.is_empty()) {
                if !i.what_tags.iter().any(|t| t == w) {
                    return false;
                }
            }
            if let Some(s) = situation.filter(|s| !s.is_empty()) {
                if !i.situation_tags.iter().any(|t| t == s) {
                    return false;
                }
            }
            true
        })
        .collect()
}
