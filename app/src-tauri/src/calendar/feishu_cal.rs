//! 飞书日历（tenant_access_token 或 user_access_token 存 `calendar.feishu`）。
//! 列表 start_time/end_time 用 **Unix 秒**；事件时间解析回 RFC3339。
//! calendar_id 必填真实 id（如 feishu.cn_…@group.calendar.feishu.cn），禁止假 primary。

use super::types::{
    CalendarEvent, EventInput, SourceCapabilities, SOURCE_FEISHU,
};
use crate::secrets;
use chrono::{TimeZone, Utc};

const SECRET: &str = "calendar.feishu";
const SECRET_CAL_ID: &str = "calendar.feishu.calendar_id";
const API: &str = "https://open.feishu.cn/open-apis";

pub fn source_label() -> &'static str {
    "飞书日历"
}

pub fn has_token() -> bool {
    secrets::get_key(SECRET)
        .ok()
        .flatten()
        .map(|t| !t.trim().is_empty())
        .unwrap_or(false)
}

pub fn has_calendar_id() -> bool {
    secrets::get_key(SECRET_CAL_ID)
        .ok()
        .flatten()
        .map(|s| !s.trim().is_empty() && s.trim() != "primary")
        .unwrap_or(false)
}

/// 完整连接：token + 真实 calendar_id
pub fn has_credentials() -> bool {
    has_token() && has_calendar_id()
}

pub fn save_token(token: &str, calendar_id: Option<&str>) -> Result<(), String> {
    let t = token.trim();
    if t.is_empty() {
        return Err("飞书 token 不能为空".into());
    }
    // 必须带真实 calendar_id（飞书无 Google 式 primary）
    let cid = calendar_id
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            "飞书日历需同时填写 calendar_id（开放平台日历列表中的 id，勿填 primary）".to_string()
        })?;
    if cid == "primary" {
        return Err(
            "飞书 calendar_id 不能用 Google 风格的 primary，请填真实 id（形如 feishu.cn_…@group.calendar.feishu.cn）"
                .into(),
        );
    }
    secrets::save_key(SECRET, t)?;
    secrets::save_key(SECRET_CAL_ID, cid)?;
    Ok(())
}

pub fn clear_token() -> Result<(), String> {
    secrets::delete_key(SECRET)?;
    let _ = secrets::delete_key(SECRET_CAL_ID);
    Ok(())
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
        .ok_or_else(|| "未配置飞书日历 token（tenant/user access token）".into())
}

/// 必须显式配置；不用 Google 的 primary 默认
fn calendar_id() -> Result<String, String> {
    let cid = secrets::get_key(SECRET_CAL_ID)?
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            "未配置飞书 calendar_id。请在设置中粘贴真实日历 id（开放平台日历列表可见，勿填 primary）"
                .to_string()
        })?;
    if cid == "primary" {
        return Err(
            "飞书 calendar_id 不能为 primary。请填写 feishu.cn_…@group.calendar.feishu.cn 等形式"
                .into(),
        );
    }
    Ok(cid)
}

/// 将 RFC3339 / 已是秒数字符串 → Unix 秒字符串（飞书 list/create 参数）
pub fn to_unix_seconds_param(time: &str) -> Result<String, String> {
    let t = time.trim();
    if t.is_empty() {
        return Err("时间不能为空".into());
    }
    // 已是纯数字时间戳
    if t.chars().all(|c| c.is_ascii_digit()) {
        return Ok(t.to_string());
    }
    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(t) {
        return Ok(dt.timestamp().to_string());
    }
    // 宽松：带空格
    if let Ok(naive) = chrono::NaiveDateTime::parse_from_str(t, "%Y-%m-%dT%H:%M:%S") {
        return Ok(naive.and_utc().timestamp().to_string());
    }
    Err(format!("无法解析时间为 Unix 秒: {t}"))
}

/// 飞书事件时间字段 → RFC3339（供 FE 排序/显示）
pub fn feishu_time_to_rfc3339(raw: &str) -> String {
    let t = raw.trim();
    if t.is_empty() {
        return String::new();
    }
    // 已是 RFC3339
    if chrono::DateTime::parse_from_rfc3339(t).is_ok() {
        return t.to_string();
    }
    // 纯秒
    if let Ok(sec) = t.parse::<i64>() {
        if let Some(dt) = Utc.timestamp_opt(sec, 0).single() {
            return dt.to_rfc3339();
        }
    }
    // 日期 only YYYY-MM-DD
    if let Ok(d) = chrono::NaiveDate::parse_from_str(t, "%Y-%m-%d") {
        if let Some(dt) = d.and_hms_opt(0, 0, 0) {
            return dt.and_utc().to_rfc3339();
        }
    }
    t.to_string()
}

pub async fn list_range(
    http: &reqwest::Client,
    time_min: &str,
    time_max: &str,
) -> Result<Vec<CalendarEvent>, String> {
    let tok = token()?;
    let cid = calendar_id()?;
    let start_ts = to_unix_seconds_param(time_min)?;
    let end_ts = to_unix_seconds_param(time_max)?;
    let url = format!(
        "{API}/calendar/v4/calendars/{}/events?start_time={}&end_time={}&page_size=50",
        urlencoding_path(&cid),
        start_ts,
        end_ts
    );
    let resp = http
        .get(&url)
        .header("Authorization", format!("Bearer {tok}"))
        .send()
        .await
        .map_err(|e| format!("飞书日历请求失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!(
            "飞书日历列表 HTTP {}: {}",
            resp.status(),
            resp.text().await.unwrap_or_default()
        ));
    }
    let v: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let code = v["code"].as_i64().unwrap_or(-1);
    if code != 0 {
        return Err(format!(
            "飞书日历业务错误 code={code}: {}",
            v["msg"].as_str().unwrap_or("")
        ));
    }
    let items = v["data"]["items"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    Ok(items.iter().map(parse_item).collect())
}

pub async fn create(http: &reqwest::Client, input: EventInput) -> Result<CalendarEvent, String> {
    let tok = token()?;
    let cid = calendar_id()?;
    let body = serde_json::json!({
        "summary": input.title,
        "description": input.description.unwrap_or_default(),
        "start_time": { "timestamp": to_unix_seconds_param(&input.start)? },
        "end_time": { "timestamp": to_unix_seconds_param(&input.end)? },
    });
    let resp = http
        .post(format!(
            "{API}/calendar/v4/calendars/{}/events",
            urlencoding_path(&cid)
        ))
        .header("Authorization", format!("Bearer {tok}"))
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("飞书创建失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!(
            "飞书创建 HTTP {}: {}",
            resp.status(),
            resp.text().await.unwrap_or_default()
        ));
    }
    let v: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    if v["code"].as_i64().unwrap_or(-1) != 0 {
        return Err(format!(
            "飞书创建业务错误: {}",
            v["msg"].as_str().unwrap_or("")
        ));
    }
    Ok(parse_item(&v["data"]["event"]))
}

pub async fn update(
    http: &reqwest::Client,
    id: &str,
    input: EventInput,
) -> Result<CalendarEvent, String> {
    let tok = token()?;
    let cid = calendar_id()?;
    let body = serde_json::json!({
        "summary": input.title,
        "start_time": { "timestamp": to_unix_seconds_param(&input.start)? },
        "end_time": { "timestamp": to_unix_seconds_param(&input.end)? },
    });
    let resp = http
        .patch(format!(
            "{API}/calendar/v4/calendars/{}/events/{}",
            urlencoding_path(&cid),
            urlencoding_path(id)
        ))
        .header("Authorization", format!("Bearer {tok}"))
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("飞书更新失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!(
            "飞书更新 HTTP {}: {}",
            resp.status(),
            resp.text().await.unwrap_or_default()
        ));
    }
    let v: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    Ok(parse_item(&v["data"]["event"]))
}

pub async fn delete(http: &reqwest::Client, id: &str) -> Result<(), String> {
    let tok = token()?;
    let cid = calendar_id()?;
    let resp = http
        .delete(format!(
            "{API}/calendar/v4/calendars/{}/events/{}",
            urlencoding_path(&cid),
            urlencoding_path(id)
        ))
        .header("Authorization", format!("Bearer {tok}"))
        .send()
        .await
        .map_err(|e| format!("飞书删除失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!(
            "飞书删除 HTTP {}: {}",
            resp.status(),
            resp.text().await.unwrap_or_default()
        ));
    }
    Ok(())
}

fn parse_item(it: &serde_json::Value) -> CalendarEvent {
    let start_raw = it["start_time"]["timestamp"]
        .as_str()
        .or_else(|| it["start_time"]["date"].as_str())
        .unwrap_or("");
    let end_raw = it["end_time"]["timestamp"]
        .as_str()
        .or_else(|| it["end_time"]["date"].as_str())
        .unwrap_or("");
    CalendarEvent {
        id: it["event_id"]
            .as_str()
            .or_else(|| it["id"].as_str())
            .unwrap_or("")
            .to_string(),
        title: it["summary"].as_str().unwrap_or("（无标题）").to_string(),
        start: feishu_time_to_rfc3339(start_raw),
        end: feishu_time_to_rfc3339(end_raw),
        meeting_url: it["vchat"]["meeting_url"]
            .as_str()
            .map(|s| s.to_string()),
        attendees: vec![],
        location: it["location"]["name"].as_str().map(|s| s.to_string()),
        source_id: SOURCE_FEISHU.into(),
        description: it["description"].as_str().map(|s| s.to_string()),
        all_day: it["start_time"]["date"].is_string(),
        source_label: source_label().into(),
    }
}

fn urlencoding_path(s: &str) -> String {
    // calendar_id 含 @ 等字符
    s.replace('@', "%40")
        .replace(':', "%3A")
        .replace('/', "%2F")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso_to_unix_and_back_rfc3339() {
        let iso = "2026-07-25T10:00:00+00:00";
        let sec = to_unix_seconds_param(iso).unwrap();
        assert!(sec.chars().all(|c| c.is_ascii_digit()), "{sec}");
        let back = feishu_time_to_rfc3339(&sec);
        let a = chrono::DateTime::parse_from_rfc3339(iso).unwrap().timestamp();
        let b = chrono::DateTime::parse_from_rfc3339(&back)
            .unwrap()
            .timestamp();
        assert_eq!(a, b);
    }

    #[test]
    fn pure_unix_param_passthrough() {
        assert_eq!(to_unix_seconds_param("1631777271").unwrap(), "1631777271");
    }

    #[test]
    fn feishu_parse_item_normalizes_unix() {
        let v = serde_json::json!({
            "event_id": "e1",
            "summary": "飞书会",
            "start_time": { "timestamp": "1631777271" },
            "end_time": { "timestamp": "1631780871" },
        });
        let ev = parse_item(&v);
        assert_eq!(ev.title, "飞书会");
        assert!(
            ev.start.contains('T') || ev.start.contains('+') || ev.start.ends_with('Z'),
            "expected RFC3339 start, got {}",
            ev.start
        );
        let _ = chrono::DateTime::parse_from_rfc3339(&ev.start)
            .expect("start should parse as RFC3339");
        let _ = chrono::DateTime::parse_from_rfc3339(&ev.end).expect("end should parse as RFC3339");
    }

    #[test]
    fn reject_primary_calendar_id_on_save() {
        // 不触碰真实钥匙串：直接测校验分支
        let err = save_token("tok", Some("primary")).unwrap_err();
        assert!(err.contains("primary") || err.contains("calendar_id"), "{err}");
    }
}
