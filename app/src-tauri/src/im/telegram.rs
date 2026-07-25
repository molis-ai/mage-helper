//! Telegram Bot API 风格：长轮询 getUpdates（全出站，契合纯本地）。
//! 文档参考：https://core.telegram.org/bots/api#getupdates
//! 与 IM_CONNECTOR_RESEARCH.md 中 Telegram 结论一致。

use super::ImChatMessage;
use serde_json::Value;

/// 适配器声明的 API 风格（验收/文档用）
pub const TELEGRAM_API_STYLE: &str =
    "Telegram Bot API long-poll getUpdates (outbound HTTPS, BotFather token)";

/// 解析 getUpdates 响应 JSON → 消息列表 + 最大 update_id
pub fn parse_telegram_get_updates(json: &str) -> Result<(Vec<ImChatMessage>, i64), String> {
    let v: Value = serde_json::from_str(json).map_err(|e| format!("telegram JSON: {e}"))?;
    let result = v
        .get("result")
        .and_then(|r| r.as_array())
        .ok_or_else(|| "telegram: 缺少 result 数组".to_string())?;

    let mut messages = Vec::new();
    let mut max_id: i64 = 0;

    for item in result {
        if let Some(uid) = item.get("update_id").and_then(|x| x.as_i64()) {
            if uid > max_id {
                max_id = uid;
            }
        }
        let msg = item
            .get("message")
            .or_else(|| item.get("channel_post"))
            .or_else(|| item.get("edited_message"));
        let Some(msg) = msg else { continue };

        let text = msg
            .get("text")
            .or_else(|| msg.get("caption"))
            .and_then(|t| t.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if text.is_empty() {
            continue;
        }

        let sender = msg
            .get("from")
            .and_then(|f| {
                f.get("first_name")
                    .and_then(|n| n.as_str())
                    .map(|n| {
                        let last = f.get("last_name").and_then(|x| x.as_str()).unwrap_or("");
                        if last.is_empty() {
                            n.to_string()
                        } else {
                            format!("{n} {last}")
                        }
                    })
                    .or_else(|| {
                        f.get("username")
                            .and_then(|u| u.as_str())
                            .map(|s| s.to_string())
                    })
            })
            .unwrap_or_else(|| "对方".into());

        let chat_id = msg
            .get("chat")
            .and_then(|c| c.get("id"))
            .map(|id| match id {
                Value::Number(n) => n.to_string(),
                Value::String(s) => s.clone(),
                _ => String::new(),
            })
            .unwrap_or_default();

        let at = msg
            .get("date")
            .and_then(|d| d.as_i64())
            .map(|ts| ts.to_string())
            .unwrap_or_default();

        messages.push(ImChatMessage {
            chat_id,
            sender,
            text,
            at,
        });
    }

    // 轮询允许空结果；入库路径可自行判断 empty
    Ok((messages, max_id))
}

/// 出站 HTTPS：getUpdates（offset = last_update_id+1）
pub async fn fetch_telegram_updates(
    http: &reqwest::Client,
    bot_token: &str,
    last_update_id: i64,
) -> Result<(Vec<ImChatMessage>, i64), String> {
    let token = bot_token.trim();
    if token.is_empty() {
        return Err("Telegram token 为空".into());
    }
    let offset = if last_update_id > 0 {
        last_update_id + 1
    } else {
        0
    };
    let url = format!(
        "https://api.telegram.org/bot{token}/getUpdates?timeout=0&limit=50&offset={offset}"
    );
    let resp = http
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("telegram getUpdates 网络失败: {e}"))?;
    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("telegram HTTP {status}: {body}"));
    }
    let text = resp
        .text()
        .await
        .map_err(|e| format!("telegram 读 body: {e}"))?;
    parse_telegram_get_updates(&text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_get_updates_fixture() {
        let j = r#"{"ok":true,"result":[{"update_id":9,"message":{"text":"hi","from":{"first_name":"A"},"chat":{"id":1}}}]}"#;
        let (msgs, mid) = parse_telegram_get_updates(j).unwrap();
        assert_eq!(msgs.len(), 1);
        assert_eq!(msgs[0].text, "hi");
        assert_eq!(mid, 9);
        assert!(TELEGRAM_API_STYLE.contains("getUpdates"));
        let empty = r#"{"ok":true,"result":[]}"#;
        let (m0, id0) = parse_telegram_get_updates(empty).unwrap();
        assert!(m0.is_empty());
        assert_eq!(id0, 0);
    }
}
