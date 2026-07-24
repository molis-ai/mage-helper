//! 飞书企业自建应用 · 只读接收消息
//!
//! 官方路径（用户需自行配置）：
//! 1. 开放平台创建**企业自建应用**（非「自定义机器人」webhook——后者只能往群推，不能读群聊）
//! 2. 应用能力 → 开启**机器人**
//! 3. 权限：至少其一  
//!    - `im:message.p2p_msg:readonly` 私聊发给机器人  
//!    - `im:message.group_at_msg:readonly` 群里 @ 机器人  
//!    - `im:message.group_msg` / `im:message.group_msg:readonly` 关联群全部消息（敏感）
//! 4. 事件与回调 → 订阅 `im.message.receive_v1`（接收消息）
//! 5. 订阅方式优先选 **使用长连接接收事件**（出站 WebSocket，免公网 webhook）
//! 6. 发布版本 + 管理员审批权限 → 把机器人拉进目标群
//!
//! 文档：
//! - 接收消息事件：https://open.feishu.cn/document/server-docs/im-v1/message/events/receive
//! - 长连接：https://open.feishu.cn/document/server-docs/event-subscription-guide/event-subscription-configure-/request-url-configuration-case
//! - tenant_access_token：https://open.feishu.cn/document/server-docs/authentication-management/access-token/tenant_access_token_internal

use super::ImChatMessage;
use serde_json::Value;

pub const FEISHU_API_STYLE: &str =
    "Feishu enterprise custom app · im.message.receive_v1 · long-connection preferred (outbound WS)";

pub const FEISHU_SETUP_HINT: &str = r#"飞书配置要点（企业自建应用，不是自定义机器人 webhook）：
1. open.feishu.cn → 创建企业自建应用 → 凭证里复制 App ID / App Secret
2. 应用能力 → 开启「机器人」
3. 权限管理 → 申请读消息相关权限（私聊/群 @ / 群全部消息任选所需）并等管理员审批
4. 事件与回调 → 添加「接收消息」im.message.receive_v1
5. 订阅方式选「使用长连接接收事件」（纯出站，无需公网 URL）
6. 创建版本并发布 → 把机器人拉进群（或私聊机器人）
注意：群里的「自定义机器人」只能 webhook 往外推消息，不能读取群聊，请勿当作收消息方案。"#;

/// 解析飞书「接收消息」事件 JSON（schema 2.0 或 v1 信封）
pub fn parse_feishu_receive_event(json: &str) -> Result<Vec<ImChatMessage>, String> {
    let v: Value = serde_json::from_str(json).map_err(|e| format!("feishu JSON: {e}"))?;

    // 批量：{ "events": [ ... ] } 或数组
    if let Some(arr) = v.get("events").and_then(|a| a.as_array()) {
        let mut out = Vec::new();
        for item in arr {
            out.extend(parse_one_event(item)?);
        }
        if out.is_empty() {
            return Err("feishu: events 中无文本消息".into());
        }
        return Ok(out);
    }
    if let Some(arr) = v.as_array() {
        let mut out = Vec::new();
        for item in arr {
            out.extend(parse_one_event(item)?);
        }
        if out.is_empty() {
            return Err("feishu: 数组中无文本消息".into());
        }
        return Ok(out);
    }

    let msgs = parse_one_event(&v)?;
    if msgs.is_empty() {
        return Err("feishu: 无文本消息可入库（需 im.message.receive_v1 且 content 含 text）".into());
    }
    Ok(msgs)
}

fn parse_one_event(v: &Value) -> Result<Vec<ImChatMessage>, String> {
    // 跳过 url_verification
    if v.get("type").and_then(|t| t.as_str()) == Some("url_verification") {
        return Ok(vec![]);
    }

    let header = v.get("header");
    let event_type = header
        .and_then(|h| h.get("event_type"))
        .and_then(|t| t.as_str())
        .or_else(|| v.get("event_type").and_then(|t| t.as_str()))
        .unwrap_or("");

    // 旧版可能用 event.type
    let legacy_type = v
        .get("event")
        .and_then(|e| e.get("type"))
        .and_then(|t| t.as_str())
        .unwrap_or("");

    let is_receive = event_type == "im.message.receive_v1"
        || event_type.contains("message.receive")
        || legacy_type == "message"
        || v.get("event")
            .and_then(|e| e.get("message"))
            .is_some();

    if !is_receive && event_type.is_empty() && v.get("event").is_none() {
        return Ok(vec![]);
    }

    let event = v.get("event").unwrap_or(v);
    let message = match event.get("message") {
        Some(m) => m,
        None => return Ok(vec![]),
    };

    let content_raw = message
        .get("content")
        .and_then(|c| c.as_str())
        .unwrap_or("");
    let text = extract_text_from_content(content_raw, message);
    if text.trim().is_empty() {
        return Ok(vec![]);
    }

    let chat_id = message
        .get("chat_id")
        .and_then(|c| c.as_str())
        .unwrap_or("")
        .to_string();

    let sender = event
        .get("sender")
        .map(|s| {
            let st = s
                .get("sender_type")
                .and_then(|t| t.as_str())
                .unwrap_or("user");
            let oid = s
                .get("sender_id")
                .and_then(|id| {
                    id.get("open_id")
                        .or_else(|| id.get("user_id"))
                        .or_else(|| id.get("union_id"))
                        .and_then(|x| x.as_str())
                })
                .unwrap_or("");
            if oid.is_empty() {
                st.to_string()
            } else {
                format!("{st}:{oid}")
            }
        })
        .unwrap_or_else(|| "对方".into());

    let at = message
        .get("create_time")
        .and_then(|t| t.as_str())
        .or_else(|| {
            header
                .and_then(|h| h.get("create_time"))
                .and_then(|t| t.as_str())
        })
        .unwrap_or("")
        .to_string();

    // 附带 mentions 名字提示
    let mut body = text;
    if let Some(ments) = message.get("mentions").and_then(|m| m.as_array()) {
        let names: Vec<&str> = ments
            .iter()
            .filter_map(|m| m.get("name").and_then(|n| n.as_str()))
            .collect();
        if !names.is_empty() {
            body = format!("{body} （提及: {}）", names.join(", "));
        }
    }

    Ok(vec![ImChatMessage {
        chat_id,
        sender,
        text: body,
        at,
    }])
}

fn extract_text_from_content(content_raw: &str, message: &Value) -> String {
    if content_raw.trim().is_empty() {
        // 有时 content 已是对象
        if let Some(obj) = message.get("content").filter(|c| c.is_object()) {
            if let Some(t) = obj.get("text").and_then(|t| t.as_str()) {
                return t.to_string();
            }
        }
        return String::new();
    }
    if let Ok(c) = serde_json::from_str::<Value>(content_raw) {
        if let Some(t) = c.get("text").and_then(|t| t.as_str()) {
            return t.to_string();
        }
        // post 富文本：粗提取
        if let Some(title) = c.get("title").and_then(|t| t.as_str()) {
            return title.to_string();
        }
    }
    content_raw.to_string()
}

/// 用 App ID/Secret 换 tenant_access_token（出站 HTTPS）
pub async fn fetch_tenant_access_token(
    http: &reqwest::Client,
    app_id: &str,
    app_secret: &str,
) -> Result<String, String> {
    let app_id = app_id.trim();
    let app_secret = app_secret.trim();
    if app_id.is_empty() || app_secret.is_empty() {
        return Err("飞书 App ID / App Secret 不能为空".into());
    }
    let url = "https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal";
    let body = serde_json::json!({
        "app_id": app_id,
        "app_secret": app_secret,
    });
    let resp = http
        .post(url)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("飞书 token 请求失败（需可访问 open.feishu.cn）: {e}"))?;
    let status = resp.status();
    let v: Value = resp
        .json()
        .await
        .map_err(|e| format!("飞书 token 响应解析失败: {e}"))?;
    let code = v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
    if !status.is_success() || code != 0 {
        let msg = v
            .get("msg")
            .and_then(|m| m.as_str())
            .unwrap_or("unknown");
        return Err(format!(
            "飞书 tenant_access_token 失败 code={code} msg={msg}。请检查 App ID/Secret、应用是否已发布。"
        ));
    }
    v.get("tenant_access_token")
        .and_then(|t| t.as_str())
        .map(|s| s.to_string())
        .ok_or_else(|| "飞书响应无 tenant_access_token".to_string())
}

/// 探测凭证是否可用：成功拿 token 即认为可连开放平台。
/// 完整长连接需官方 SDK（Go/Python/Java/Node）；Rust 侧在此做诚实连通性检查，
/// 实时事件以 fixture 入库 / 后续接 SDK 网关为准。
pub async fn probe_feishu_credentials(
    http: &reqwest::Client,
    app_id: &str,
    app_secret: &str,
) -> Result<String, String> {
    let tok = fetch_tenant_access_token(http, app_id, app_secret).await?;
    let preview: String = tok.chars().take(8).collect();
    Ok(format!(
        "tenant_access_token 获取成功（{preview}…）。长连接请在开放平台选「使用长连接接收事件」；本机可粘贴事件 JSON 入库，或后续接官方 WS SDK。"
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_official_receive_v1_fixture() {
        let j = r#"{
    "schema": "2.0",
    "header": {
        "event_id": "5e3702a84e847582be8db7fb73283c02",
        "event_type": "im.message.receive_v1",
        "create_time": "1608725989000",
        "token": "rvaYgkND1GOiu5MM0E1rncYC6PLtF7JV",
        "app_id": "cli_9f5343c580712544",
        "tenant_key": "2ca1d211f64f6438"
    },
    "event": {
        "sender": {
            "sender_id": {
                "union_id": "on_8ed6aa67826108097d9ee143816345",
                "user_id": "e33ggbyz",
                "open_id": "ou_84aad35d084aa403a838cf73ee18467"
            },
            "sender_type": "user",
            "tenant_key": "736588c9260f175e"
        },
        "message": {
            "message_id": "om_5ce6d572455d361153b7cb51da133945",
            "create_time": "1609073151345",
            "chat_id": "oc_5ce6d572455d361153b7xx51da133945",
            "chat_type": "group",
            "message_type": "text",
            "content": "{\"text\":\"@_user_1 周三前给一版凤凰进度\"}",
            "mentions": [
                {
                    "key": "@_user_1",
                    "id": { "open_id": "ou_xxx" },
                    "mentioned_type": "user",
                    "name": "Tom"
                }
            ]
        }
    }
}"#;
        let msgs = parse_feishu_receive_event(j).unwrap();
        assert_eq!(msgs.len(), 1);
        assert!(msgs[0].text.contains("凤凰") || msgs[0].text.contains("周三"));
        assert!(msgs[0].chat_id.starts_with("oc_"));
        assert!(msgs[0].sender.contains("user"));
        assert!(FEISHU_API_STYLE.contains("im.message.receive_v1"));
        assert!(FEISHU_SETUP_HINT.contains("企业自建应用"));
        assert!(FEISHU_SETUP_HINT.contains("自定义机器人"));
        assert!(FEISHU_SETUP_HINT.contains("不能读取"));
    }
}
