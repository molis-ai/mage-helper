//! Microsoft Graph calendar（Bearer token 存 `calendar.outlook`）。

use super::types::{
    CalendarEvent, EventInput, SourceCapabilities, SOURCE_OUTLOOK,
};
use crate::secrets;

const SECRET: &str = "calendar.outlook";
const API: &str = "https://graph.microsoft.com/v1.0";

pub fn source_label() -> &'static str {
    "Outlook / Microsoft 365"
}

pub fn has_credentials() -> bool {
    secrets::get_key(SECRET)
        .ok()
        .flatten()
        .map(|t| !t.trim().is_empty())
        .unwrap_or(false)
}

pub fn save_token(token: &str) -> Result<(), String> {
    let t = token.trim();
    if t.is_empty() {
        return Err("Outlook token 不能为空".into());
    }
    secrets::save_key(SECRET, t)
}

pub fn clear_token() -> Result<(), String> {
    secrets::delete_key(SECRET)
}

pub fn capabilities() -> SourceCapabilities {
    let has = has_credentials();
    SourceCapabilities {
        can_list: has,
        can_create: has,
        can_update: has,
        can_delete: has,
    }
}

fn token() -> Result<String, String> {
    secrets::get_key(SECRET)?
        .filter(|t| !t.trim().is_empty())
        .ok_or_else(|| "未配置 Outlook 日历凭证（Graph access token）".into())
}

pub async fn list_range(
    http: &reqwest::Client,
    time_min: &str,
    time_max: &str,
) -> Result<Vec<CalendarEvent>, String> {
    let tok = token()?;
    let url = format!(
        "{API}/me/calendarView?startDateTime={}&endDateTime={}&$orderby=start/dateTime&$top=50",
        urlencoding_lite(time_min),
        urlencoding_lite(time_max)
    );
    let resp = http
        .get(&url)
        .bearer_auth(&tok)
        .header("Prefer", "outlook.timezone=\"UTC\"")
        .send()
        .await
        .map_err(|e| format!("Outlook 请求失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!(
            "Outlook 列表 HTTP {}: {}",
            resp.status(),
            resp.text().await.unwrap_or_default()
        ));
    }
    let v: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let items = v["value"].as_array().cloned().unwrap_or_default();
    Ok(items.iter().map(parse_item).collect())
}

pub async fn create(http: &reqwest::Client, input: EventInput) -> Result<CalendarEvent, String> {
    let tok = token()?;
    let body = serde_json::json!({
        "subject": input.title,
        "body": { "contentType": "text", "content": input.description.unwrap_or_default() },
        "start": { "dateTime": strip_z(&input.start), "timeZone": "UTC" },
        "end": { "dateTime": strip_z(&input.end), "timeZone": "UTC" },
        "location": { "displayName": input.location.unwrap_or_default() },
    });
    let resp = http
        .post(format!("{API}/me/events"))
        .bearer_auth(&tok)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Outlook 创建失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!(
            "Outlook 创建 HTTP {}: {}",
            resp.status(),
            resp.text().await.unwrap_or_default()
        ));
    }
    let v: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    Ok(parse_item(&v))
}

pub async fn update(
    http: &reqwest::Client,
    id: &str,
    input: EventInput,
) -> Result<CalendarEvent, String> {
    let tok = token()?;
    let body = serde_json::json!({
        "subject": input.title,
        "start": { "dateTime": strip_z(&input.start), "timeZone": "UTC" },
        "end": { "dateTime": strip_z(&input.end), "timeZone": "UTC" },
    });
    let resp = http
        .patch(format!("{API}/me/events/{id}"))
        .bearer_auth(&tok)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Outlook 更新失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!(
            "Outlook 更新 HTTP {}: {}",
            resp.status(),
            resp.text().await.unwrap_or_default()
        ));
    }
    let v: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    Ok(parse_item(&v))
}

pub async fn delete(http: &reqwest::Client, id: &str) -> Result<(), String> {
    let tok = token()?;
    let resp = http
        .delete(format!("{API}/me/events/{id}"))
        .bearer_auth(&tok)
        .send()
        .await
        .map_err(|e| format!("Outlook 删除失败: {e}"))?;
    if !resp.status().is_success() && resp.status().as_u16() != 204 {
        return Err(format!(
            "Outlook 删除 HTTP {}: {}",
            resp.status(),
            resp.text().await.unwrap_or_default()
        ));
    }
    Ok(())
}

fn parse_item(it: &serde_json::Value) -> CalendarEvent {
    let start = it["start"]["dateTime"]
        .as_str()
        .unwrap_or("")
        .to_string();
    let end = it["end"]["dateTime"].as_str().unwrap_or("").to_string();
    CalendarEvent {
        id: it["id"].as_str().unwrap_or("").to_string(),
        title: it["subject"].as_str().unwrap_or("（无标题）").to_string(),
        start,
        end,
        meeting_url: it["onlineMeeting"]["joinUrl"]
            .as_str()
            .or_else(|| it["webLink"].as_str())
            .map(|s| s.to_string()),
        attendees: it["attendees"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|x| {
                        x["emailAddress"]["name"]
                            .as_str()
                            .or_else(|| x["emailAddress"]["address"].as_str())
                            .map(|s| s.to_string())
                    })
                    .collect()
            })
            .unwrap_or_default(),
        location: it["location"]["displayName"]
            .as_str()
            .map(|s| s.to_string()),
        source_id: SOURCE_OUTLOOK.into(),
        description: it["bodyPreview"].as_str().map(|s| s.to_string()),
        all_day: it["isAllDay"].as_bool().unwrap_or(false),
        source_label: source_label().into(),
    }
}

fn strip_z(s: &str) -> String {
    s.trim_end_matches('Z').replace('T', "T")
}

fn urlencoding_lite(s: &str) -> String {
    s.replace(':', "%3A").replace('+', "%2B")
}
