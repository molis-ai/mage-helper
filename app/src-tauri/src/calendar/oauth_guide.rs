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
                "打开 OAuth Playground（或你自己的 Google Cloud 授权页）".into(),
                "勾选日历权限并授权".into(),
                "用自己的 Google 账号登录并同意".into(),
                "换取访问令牌并复制".into(),
                "回到本应用粘贴并保存；点「测试连接」确认可用".into(),
            ],
            requires_calendar_id: false,
            token_hint: "粘贴 Google 访问令牌".into(),
        }),
        "outlook" => Some(CalendarConnectGuide {
            source_id: "outlook".into(),
            label: "Outlook / Microsoft 365".into(),
            auth_url: "https://developer.microsoft.com/en-us/graph/graph-explorer".into(),
            auth_label: "打开 Microsoft Graph Explorer".into(),
            scopes: "Calendars.ReadWrite offline_access".into(),
            steps: vec![
                "打开 Graph Explorer 并登录 Microsoft 账号".into(),
                "在权限里同意日历读写".into(),
                "复制访问令牌".into(),
                "回到本应用粘贴并保存；点「测试连接」".into(),
            ],
            requires_calendar_id: false,
            token_hint: "粘贴 Microsoft 访问令牌".into(),
        }),
        "feishu" => Some(CalendarConnectGuide {
            source_id: "feishu".into(),
            label: "飞书日历".into(),
            auth_url: "https://open.feishu.cn/app".into(),
            auth_label: "打开飞书开放平台".into(),
            scopes: "calendar:calendar / calendar:calendar.event".into(),
            steps: vec![
                "在飞书开放平台创建企业自建应用并开通日历权限".into(),
                "获取访问令牌".into(),
                "在开放平台查询真实日历 ID（不要填 primary）".into(),
                "回到本应用：粘贴令牌与日历 ID，保存后点「测试连接」".into(),
            ],
            requires_calendar_id: true,
            token_hint: "粘贴飞书访问令牌".into(),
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
