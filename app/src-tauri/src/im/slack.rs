//! Slack 只读接入（Events API / Socket Mode 形状）
//!
//! 用户配置要点：
//! 1. https://api.slack.com/apps 创建 App
//! 2. Socket Mode 开启（出站 WS，免公网 Request URL）→ 生成 App-Level Token (xapp-)
//! 3. OAuth & Permissions → Bot Token Scopes：channels:history / groups:history / im:history / app_mentions:read 等
//! 4. Event Subscriptions → Subscribe to bot events：message.channels / message.im / app_mention 等
//! 5. Install to Workspace → 复制 Bot User OAuth Token (xoxb-)
//! 6. 把 bot 拉进频道
//!
//! 文档：
//! - Events API: https://docs.slack.dev/apis/events-api/
//! - Socket Mode: https://api.slack.com/apis/connections/socket
//! - auth.test: https://api.slack.com/methods/auth.test

use super::ImChatMessage;
use serde_json::Value;

pub const SLACK_API_STYLE: &str =
    "Slack Events API / Socket Mode envelope · message events · outbound preferred";

pub const SLACK_SETUP_HINT: &str = r#"Slack 配置要点（Socket Mode 优先，纯出站）：
1. api.slack.com/apps → Create New App → From scratch
2. Settings → Socket Mode → Enable → 生成 App-Level Token（connections:write，xapp-…）
3. OAuth & Permissions → Bot Token Scopes 加 channels:history / groups:history / im:history / app_mentions:read 等只读相关
4. Event Subscriptions → Enable → Subscribe to bot events：message.channels、message.im、app_mention 等
5. Install to Workspace → 复制 Bot User OAuth Token（xoxb-…）
6. 把 bot 邀请进目标频道
本应用只读入库、不向频道主动发话。也可粘贴 Events API 事件 JSON fixture 入库。"#;

/// 解析 Slack Events API / Socket Mode 消息相关 JSON
pub fn parse_slack_event(json: &str) -> Result<Vec<ImChatMessage>, String> {
    let v: Value = serde_json::from_str(json).map_err(|e| format!("slack JSON: {e}"))?;

    // 批量
    if let Some(arr) = v.get("events").and_then(|a| a.as_array()) {
        let mut out = Vec::new();
        for item in arr {
            out.extend(parse_one(&item)?);
        }
        if out.is_empty() {
            return Err("slack: events 中无文本消息".into());
        }
        return Ok(out);
    }
    if let Some(arr) = v.as_array() {
        let mut out = Vec::new();
        for item in arr {
            out.extend(parse_one(item)?);
        }
        if out.is_empty() {
            return Err("slack: 数组中无文本消息".into());
        }
        return Ok(out);
    }

    let msgs = parse_one(&v)?;
    if msgs.is_empty() {
        return Err(
            "slack: 无文本消息（需 event_callback + event.type=message/app_mention，且含 text）"
                .into(),
        );
    }
    Ok(msgs)
}

fn parse_one(v: &Value) -> Result<Vec<ImChatMessage>, String> {
    // url_verification 跳过
    if v.get("type").and_then(|t| t.as_str()) == Some("url_verification") {
        return Ok(vec![]);
    }

    // 标准 envelope: { type: event_callback, event: { type: message, text, user, channel } }
    let envelope_type = v.get("type").and_then(|t| t.as_str()).unwrap_or("");
    let event = if envelope_type == "event_callback" || v.get("event").is_some() {
        v.get("event").unwrap_or(v)
    } else if envelope_type == "message" || envelope_type == "app_mention" {
        v
    } else if v.get("text").is_some() && (v.get("channel").is_some() || v.get("user").is_some()) {
        // bare message object
        v
    } else {
        return Ok(vec![]);
    };

    let et = event.get("type").and_then(|t| t.as_str()).unwrap_or("");
    // subtype bot_message / message_changed 等：尽量抽 text
    if et != "message" && et != "app_mention" && !event.get("text").is_some() {
        return Ok(vec![]);
    }

    // 忽略纯 bot 自身无意义回环可在上层做；这里收所有带 text 的
    let text = event
        .get("text")
        .and_then(|t| t.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if text.is_empty() {
        return Ok(vec![]);
    }

    let channel = event
        .get("channel")
        .and_then(|c| c.as_str())
        .or_else(|| event.get("channel_id").and_then(|c| c.as_str()))
        .unwrap_or("")
        .to_string();

    let user = event
        .get("user")
        .and_then(|u| u.as_str())
        .or_else(|| {
            event
                .get("message")
                .and_then(|m| m.get("user"))
                .and_then(|u| u.as_str())
        })
        .unwrap_or("对方");

    let at = event
        .get("ts")
        .and_then(|t| t.as_str())
        .or_else(|| event.get("event_ts").and_then(|t| t.as_str()))
        .unwrap_or("")
        .to_string();

    Ok(vec![ImChatMessage {
        chat_id: channel,
        sender: user.to_string(),
        text,
        at,
    }])
}

/// auth.test 探测 Bot Token
pub async fn probe_slack_bot_token(http: &reqwest::Client, bot_token: &str) -> Result<String, String> {
    let tok = bot_token.trim();
    if tok.is_empty() {
        return Err("Slack Bot Token 为空".into());
    }
    if !tok.starts_with("xoxb-") && !tok.starts_with("xoxp-") {
        return Err("Bot Token 通常以 xoxb- 开头（请粘贴 Bot User OAuth Token）".into());
    }
    let resp = http
        .post("https://slack.com/api/auth.test")
        .bearer_auth(tok)
        .header("Content-Type", "application/x-www-form-urlencoded")
        .send()
        .await
        .map_err(|e| format!("Slack auth.test 请求失败（需可访问 slack.com）: {e}"))?;
    let v: Value = resp
        .json()
        .await
        .map_err(|e| format!("Slack 响应解析失败: {e}"))?;
    let ok = v.get("ok").and_then(|o| o.as_bool()).unwrap_or(false);
    if !ok {
        let err = v.get("error").and_then(|e| e.as_str()).unwrap_or("unknown");
        return Err(format!(
            "Slack auth.test 失败：{err}。请检查 Bot Token 与是否已 Install to Workspace。"
        ));
    }
    let team = v.get("team").and_then(|t| t.as_str()).unwrap_or("?");
    let user = v.get("user").and_then(|t| t.as_str()).unwrap_or("?");
    Ok(format!(
        "auth.test 成功 · team={team} · bot={user}。Socket Mode 长连接需本机持有 xapp- App Token；也可粘贴事件 JSON 入库。"
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_event_callback_message() {
        let j = r#"{
  "token": "XXYYZZ",
  "team_id": "T123",
  "api_app_id": "A123",
  "event": {
    "type": "message",
    "channel": "C0G9QF9GZ",
    "user": "U061F7AUR",
    "text": "周三前给一版凤凰进度",
    "ts": "1525215129.000001",
    "event_ts": "1525215129.000001",
    "channel_type": "channel"
  },
  "type": "event_callback",
  "event_id": "Ev123",
  "event_time": 1234567890
}"#;
        let msgs = parse_slack_event(j).unwrap();
        assert_eq!(msgs.len(), 1);
        assert!(msgs[0].text.contains("凤凰") || msgs[0].text.contains("周三"));
        assert_eq!(msgs[0].chat_id, "C0G9QF9GZ");
        assert_eq!(msgs[0].sender, "U061F7AUR");
        assert!(SLACK_API_STYLE.contains("Socket Mode") || SLACK_API_STYLE.contains("Events"));
        assert!(SLACK_SETUP_HINT.contains("xoxb"));
    }

    #[test]
    fn parses_app_mention() {
        let j = r#"{"type":"event_callback","event":{"type":"app_mention","user":"U1","text":"<@Ubot> 帮我拆局","channel":"C1","ts":"1.0"}}"#;
        let msgs = parse_slack_event(j).unwrap();
        assert!(msgs[0].text.contains("拆局"));
    }
}
