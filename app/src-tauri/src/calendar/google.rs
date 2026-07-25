//! Google Calendar API v3（Bearer access token 存钥匙串 `calendar.google`）。

use super::types::{
    CalendarEvent, EventInput, SourceCapabilities, SOURCE_GOOGLE,
};
use crate::secrets;

const SECRET: &str = "calendar.google";
const API: &str = "https://www.googleapis.com/calendar/v3";

pub fn source_label() -> &'static str {
    "Google 日历"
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
        return Err("Google token 不能为空".into());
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
        .ok_or_else(|| "未配置 Google 日历凭证（设置中粘贴 OAuth access token）".into())
}

pub async fn list_range(
    http: &reqwest::Client,
    time_min: &str,
    time_max: &str,
) -> Result<Vec<CalendarEvent>, String> {
    let tok = token()?;
    let url = format!(
        "{API}/calendars/primary/events?singleEvents=true&orderBy=startTime&timeMin={}&timeMax={}&maxResults=50",
        urlencoding_lite(time_min),
        urlencoding_lite(time_max)
    );
    let resp = http
        .get(&url)
        .bearer_auth(&tok)
        .send()
        .await
        .map_err(|e| format!("Google 请求失败: {e}"))?;
    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Google 列表失败 HTTP {status}: {body}"));
    }
    let v: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Google 解析失败: {e}"))?;
    let items = v["items"].as_array().cloned().unwrap_or_default();
    let mut out = Vec::new();
    for it in items {
        out.push(parse_item(&it));
    }
    Ok(out)
}

pub async fn create(http: &reqwest::Client, input: EventInput) -> Result<CalendarEvent, String> {
    let tok = token()?;
    let body = serde_json::json!({
        "summary": input.title,
        "location": input.location,
        "description": input.description,
        "start": { "dateTime": input.start },
        "end": { "dateTime": input.end },
    });
    let resp = http
        .post(format!("{API}/calendars/primary/events"))
        .bearer_auth(&tok)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Google 创建失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!(
            "Google 创建 HTTP {}: {}",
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
        "summary": input.title,
        "location": input.location,
        "description": input.description,
        "start": { "dateTime": input.start },
        "end": { "dateTime": input.end },
    });
    let resp = http
        .put(format!("{API}/calendars/primary/events/{id}"))
        .bearer_auth(&tok)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Google 更新失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!(
            "Google 更新 HTTP {}: {}",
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
        .delete(format!("{API}/calendars/primary/events/{id}"))
        .bearer_auth(&tok)
        .send()
        .await
        .map_err(|e| format!("Google 删除失败: {e}"))?;
    if !resp.status().is_success() && resp.status().as_u16() != 204 {
        return Err(format!(
            "Google 删除 HTTP {}: {}",
            resp.status(),
            resp.text().await.unwrap_or_default()
        ));
    }
    Ok(())
}

fn parse_item(it: &serde_json::Value) -> CalendarEvent {
    let start = it["start"]["dateTime"]
        .as_str()
        .or_else(|| it["start"]["date"].as_str())
        .unwrap_or("")
        .to_string();
    let end = it["end"]["dateTime"]
        .as_str()
        .or_else(|| it["end"]["date"].as_str())
        .unwrap_or("")
        .to_string();
    let hangouts = it["hangoutLink"].as_str().map(|s| s.to_string());
    let conf = it["conferenceData"]["entryPoints"]
        .as_array()
        .and_then(|a| {
            a.iter()
                .find_map(|e| e["uri"].as_str().map(|s| s.to_string()))
        });
    CalendarEvent {
        id: it["id"].as_str().unwrap_or("").to_string(),
        title: it["summary"].as_str().unwrap_or("（无标题）").to_string(),
        start,
        end,
        meeting_url: hangouts.or(conf),
        attendees: it["attendees"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|x| {
                        x["email"]
                            .as_str()
                            .or_else(|| x["displayName"].as_str())
                            .map(|s| s.to_string())
                    })
                    .collect()
            })
            .unwrap_or_default(),
        location: it["location"].as_str().map(|s| s.to_string()),
        source_id: SOURCE_GOOGLE.into(),
        description: it["description"].as_str().map(|s| s.to_string()),
        all_day: it["start"]["date"].is_string(),
        source_label: source_label().into(),
    }
}

fn urlencoding_lite(s: &str) -> String {
    s.replace(':', "%3A").replace('+', "%2B")
}
