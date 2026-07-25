//! 云日历 OAuth 导向连接说明与授权入口 URL（纯数据，无网）。

use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CalendarConnectGuide {
    pub source_id: String,
    pub label: String,
    /// 打开以开始授权 / 取 token 的官方入口
    pub auth_url: String,
    pub auth_label: String,
    /// 需要的权限范围说明
    pub scopes: String,
    pub steps: Vec<String>,
    /// 是否必须额外填 calendar_id
    pub requires_calendar_id: bool,
    pub token_hint: String,
}

pub fn connect_guide(source_id: &str) -> Option<CalendarConnectGuide> {
    match source_id {
        "google" => Some(CalendarConnectGuide {
            source_id: "google".into(),
            label: "Google 日历".into(),
            // OAuth Playground：用户自带项目也可换自己的 client
            auth_url: "https://developers.google.com/oauthplayground/".into(),
            auth_label: "打开 Google OAuth Playground".into(),
            scopes: "https://www.googleapis.com/auth/calendar".into(),
            steps: vec![
                "打开 OAuth Playground（或你的 Google Cloud OAuth 客户端）".into(),
                "勾选 Calendar API 范围（calendar / calendar.events）并 Authorize".into(),
                "用自己的 Google 账号登录并同意".into(),
                "Exchange authorization code for tokens，复制 Access token".into(),
                "回到本应用粘贴并保存；点「探测」确认列表可用".into(),
            ],
            requires_calendar_id: false,
            token_hint: "粘贴 Google OAuth access token（Bearer）".into(),
        }),
        "outlook" => Some(CalendarConnectGuide {
            source_id: "outlook".into(),
            label: "Outlook / Microsoft 365".into(),
            auth_url: "https://developer.microsoft.com/en-us/graph/graph-explorer".into(),
            auth_label: "打开 Microsoft Graph Explorer".into(),
            scopes: "Calendars.ReadWrite offline_access".into(),
            steps: vec![
                "打开 Graph Explorer 并登录工作/学校或个人 Microsoft 账号".into(),
                "在 Permissions 中同意 Calendars.ReadWrite".into(),
                "从 Access token 面板复制 token（或以你的 Azure 应用完成 OAuth 后复制 access_token）".into(),
                "回到本应用粘贴并保存；点「探测」".into(),
            ],
            requires_calendar_id: false,
            token_hint: "粘贴 Microsoft Graph access token".into(),
        }),
        "feishu" => Some(CalendarConnectGuide {
            source_id: "feishu".into(),
            label: "飞书日历".into(),
            auth_url: "https://open.feishu.cn/app".into(),
            auth_label: "打开飞书开放平台".into(),
            scopes: "calendar:calendar / calendar:calendar.event".into(),
            steps: vec![
                "在飞书开放平台创建企业自建应用并开通日历权限".into(),
                "获取 tenant_access_token 或 user_access_token".into(),
                "在日历 API 中查询真实 calendar_id（形如 feishu.cn_…@group.calendar.feishu.cn，勿填 primary）".into(),
                "回到本应用：粘贴 token + 必填 calendar_id，保存后探测".into(),
            ],
            requires_calendar_id: true,
            token_hint: "粘贴飞书 access token".into(),
        }),
        _ => None,
    }
}

pub fn all_cloud_guides() -> Vec<CalendarConnectGuide> {
    ["google", "outlook", "feishu"]
        .into_iter()
        .filter_map(connect_guide)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guides_have_https_and_steps() {
        let all = all_cloud_guides();
        assert_eq!(all.len(), 3);
        for g in all {
            assert!(g.auth_url.starts_with("https://"), "{}", g.auth_url);
            assert!(!g.steps.is_empty());
            assert!(!g.scopes.is_empty());
        }
        let fs = connect_guide("feishu").unwrap();
        assert!(fs.requires_calendar_id);
        assert!(connect_guide("google").unwrap().auth_url.contains("google"));
    }
}
