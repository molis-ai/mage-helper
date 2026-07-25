//! IM 只读接入：用户显式授权后，将聊天内容写入 Case material。
//!
//! 设计对齐 `IM_CONNECTOR_RESEARCH.md`：
//! - 默认关闭；token 走钥匙串
//! - 只读 / 转发入库，不主动向群发话术
//! - 适配器：Telegram、飞书、Slack Events、通用转发

mod daemon;
mod feishu;
mod slack;
mod telegram;

pub use daemon::{
    set_wanted as daemon_set_wanted, status as daemon_status, tick_resident, DaemonStatus,
    DaemonTickResult,
};

use crate::domain::{ImSettings, Material};
use crate::secrets;
use crate::services::{self, add_case_material, create_rescue_case, new_id, now_iso};
use crate::store::Store;
use serde::{Deserialize, Serialize};

pub use feishu::{
    parse_feishu_receive_event, probe_feishu_credentials, FEISHU_API_STYLE, FEISHU_SETUP_HINT,
};
pub use slack::{parse_slack_event, probe_slack_bot_token, SLACK_API_STYLE, SLACK_SETUP_HINT};
pub use telegram::{parse_telegram_get_updates, TELEGRAM_API_STYLE};

const SECRET_TELEGRAM: &str = "im.telegram";
const SECRET_FEISHU_APP_ID: &str = "im.feishu.app_id";
const SECRET_FEISHU_APP_SECRET: &str = "im.feishu.app_secret";
const SECRET_SLACK_BOT: &str = "im.slack.bot_token";
const SECRET_SLACK_APP: &str = "im.slack.app_token";
const SECRET_GENERIC: &str = "im.token";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ImChatMessage {
    pub chat_id: String,
    pub sender: String,
    pub text: String,
    #[serde(default)]
    pub at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ImStatus {
    pub enabled: bool,
    pub adapter: String,
    pub has_token: bool,
    /// 飞书：是否同时具备 App ID + Secret
    #[serde(default)]
    pub has_feishu_creds: bool,
    /// Slack：是否有 Bot Token
    #[serde(default)]
    pub has_slack_creds: bool,
    pub last_update_id: i64,
    pub last_ingest_note: String,
    /// 人类可读说明
    pub auth_hint: String,
    /// 飞书开放平台配置步骤（UI 展示）
    #[serde(default)]
    pub feishu_setup_hint: String,
    /// Slack 配置步骤
    #[serde(default)]
    pub slack_setup_hint: String,
}

// Note: camelCase → hasToken, lastUpdateId, lastIngestNote, authHint

pub fn get_settings() -> Result<ImSettings, String> {
    let data = Store::default_from_env()?.load()?;
    Ok(data.im)
}

pub fn save_settings(settings: ImSettings) -> Result<ImSettings, String> {
    services::with_store(|_, data| {
        data.im = settings.clone();
        Ok(settings)
    })
}

pub fn set_enabled(enabled: bool) -> Result<ImSettings, String> {
    let mut s = get_settings().unwrap_or_default();
    s.enabled = enabled;
    if !enabled {
        s.last_ingest_note = "已关闭 IM 接入（不会再自动拉取）".into();
    } else {
        s.last_ingest_note = "已授权启用 · 仅在用户触发入库/拉取时写入材料".into();
    }
    save_settings(s)
}

pub fn set_adapter(adapter: &str) -> Result<ImSettings, String> {
    let mut s = get_settings().unwrap_or_default();
    s.adapter = adapter.trim().to_string();
    if s.adapter.is_empty() {
        s.adapter = "telegram".into();
    }
    save_settings(s)
}

pub fn save_token(adapter: &str, token: &str) -> Result<(), String> {
    let key = match adapter {
        "telegram" => SECRET_TELEGRAM,
        "feishu" => SECRET_FEISHU_APP_SECRET, // 单字段时当 secret；优先用 save_feishu_creds
        "slack" => SECRET_SLACK_BOT,
        _ => SECRET_GENERIC,
    };
    secrets::save_key(key, token.trim())?;
    let mut s = get_settings().unwrap_or_default();
    s.adapter = adapter.to_string();
    s.last_ingest_note = format!("已保存 {adapter} 凭证到系统钥匙串（未自动开启拉取）");
    let _ = save_settings(s);
    Ok(())
}

/// Slack：Bot Token (xoxb-) 必填；App-Level Token (xapp-) 可选（Socket Mode）
pub fn save_slack_creds(bot_token: &str, app_token: Option<&str>) -> Result<(), String> {
    let bot = bot_token.trim();
    if bot.is_empty() {
        return Err("Slack Bot Token 不能为空".into());
    }
    secrets::save_key(SECRET_SLACK_BOT, bot)?;
    if let Some(app) = app_token.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        secrets::save_key(SECRET_SLACK_APP, app)?;
    }
    let mut s = get_settings().unwrap_or_default();
    s.adapter = "slack".into();
    s.last_ingest_note =
        "已保存 Slack Bot Token 到钥匙串（可选 App Token 用于 Socket Mode）".into();
    let _ = save_settings(s);
    Ok(())
}

pub fn save_feishu_creds(app_id: &str, app_secret: &str) -> Result<(), String> {
    let id = app_id.trim();
    let secret = app_secret.trim();
    if id.is_empty() || secret.is_empty() {
        return Err("飞书 App ID 与 App Secret 均不能为空".into());
    }
    secrets::save_key(SECRET_FEISHU_APP_ID, id)?;
    secrets::save_key(SECRET_FEISHU_APP_SECRET, secret)?;
    let mut s = get_settings().unwrap_or_default();
    s.adapter = "feishu".into();
    s.last_ingest_note =
        "已保存飞书 App ID/Secret 到钥匙串（需在设置里授权启用后才入库）".into();
    let _ = save_settings(s);
    Ok(())
}

pub fn clear_token(adapter: &str) -> Result<(), String> {
    match adapter {
        "telegram" => secrets::delete_key(SECRET_TELEGRAM)?,
        "feishu" => {
            secrets::delete_key(SECRET_FEISHU_APP_ID)?;
            secrets::delete_key(SECRET_FEISHU_APP_SECRET)?;
        }
        "slack" => {
            secrets::delete_key(SECRET_SLACK_BOT)?;
            secrets::delete_key(SECRET_SLACK_APP)?;
        }
        _ => secrets::delete_key(SECRET_GENERIC)?,
    }
    Ok(())
}

pub fn get_token(adapter: &str) -> Result<Option<String>, String> {
    let key = match adapter {
        "telegram" => SECRET_TELEGRAM,
        "feishu" => SECRET_FEISHU_APP_SECRET,
        "slack" => SECRET_SLACK_BOT,
        _ => SECRET_GENERIC,
    };
    secrets::get_key(key)
}

pub fn get_slack_creds() -> Result<(Option<String>, Option<String>), String> {
    Ok((
        secrets::get_key(SECRET_SLACK_BOT)?,
        secrets::get_key(SECRET_SLACK_APP)?,
    ))
}

pub fn has_slack_creds() -> bool {
    get_token("slack")
        .ok()
        .and_then(|t| t)
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false)
}

pub fn get_feishu_creds() -> Result<(Option<String>, Option<String>), String> {
    Ok((
        secrets::get_key(SECRET_FEISHU_APP_ID)?,
        secrets::get_key(SECRET_FEISHU_APP_SECRET)?,
    ))
}

pub fn has_feishu_creds() -> bool {
    get_feishu_creds()
        .ok()
        .map(|(id, sec)| {
            id.map(|s| !s.trim().is_empty()).unwrap_or(false)
                && sec.map(|s| !s.trim().is_empty()).unwrap_or(false)
        })
        .unwrap_or(false)
}

pub fn status() -> Result<ImStatus, String> {
    let s = get_settings()?;
    let has_tg = get_token("telegram")?
        .map(|t| !t.trim().is_empty())
        .unwrap_or(false);
    let has_fs = has_feishu_creds();
    let has_sl = has_slack_creds();
    let has = match s.adapter.as_str() {
        "feishu" => has_fs,
        "telegram" => has_tg,
        "slack" => has_sl,
        _ => has_tg || has_fs || has_sl,
    };
    let auth_hint = if !s.enabled {
        "默认关闭。开启后才会把机器人收到的聊天写入材料。".into()
    } else if s.adapter == "feishu" {
        if !has_fs {
            "已启用飞书但未存 App ID/Secret：请到开放平台创建企业自建应用后粘贴。".into()
        } else {
            format!("已授权 · 飞书 · {FEISHU_API_STYLE}")
        }
    } else if s.adapter == "telegram" {
        if !has_tg {
            "已启用但未存 token：Telegram 请在 BotFather 创建 bot 后粘贴 token。".into()
        } else {
            format!("已授权 · Telegram · {TELEGRAM_API_STYLE}")
        }
    } else if s.adapter == "slack" {
        if !has_sl {
            "已启用 Slack 但未存 Bot Token：请到 api.slack.com/apps 创建 App 并 Install 后粘贴 xoxb-。".into()
        } else {
            format!("已授权 · Slack · {SLACK_API_STYLE}")
        }
    } else {
        format!("已授权 · 适配器 {} · 可入库转发文本", s.adapter)
    };
    Ok(ImStatus {
        enabled: s.enabled,
        adapter: s.adapter.clone(),
        has_token: has,
        has_feishu_creds: has_fs,
        has_slack_creds: has_sl,
        last_update_id: s.last_update_id,
        last_ingest_note: s.last_ingest_note,
        auth_hint,
        feishu_setup_hint: FEISHU_SETUP_HINT.into(),
        slack_setup_hint: SLACK_SETUP_HINT.into(),
    })
}

/// 将消息列表规范为一条 material.raw
pub fn messages_to_material_raw(messages: &[ImChatMessage], source: &str) -> String {
    let mut lines = vec![format!("【IM·{source}】用户授权入库的对话")];
    for m in messages {
        let who = if m.sender.trim().is_empty() {
            "对方"
        } else {
            m.sender.trim()
        };
        let t = m.text.trim();
        if t.is_empty() {
            continue;
        }
        if m.at.is_empty() {
            lines.push(format!("{who}：{t}"));
        } else {
            lines.push(format!("[{}] {who}：{t}", m.at));
        }
    }
    lines.join("\n")
}

pub fn material_from_im_messages(messages: &[ImChatMessage], source: &str) -> Material {
    Material {
        id: new_id("mat-im"),
        kind: "im".into(),
        raw: messages_to_material_raw(messages, source),
        parsed: Some(format!("im:{source}")),
        local_only: true,
    }
}

/// 授权门闩：未 enabled 拒绝入库
pub fn require_authorized() -> Result<ImSettings, String> {
    let s = get_settings()?;
    if !s.enabled {
        return Err("IM 接入未授权启用。请到设置显式打开后再入库。".into());
    }
    Ok(s)
}

/// 用户授权后：把 fixture/转发聊天写入已有 Case 材料
pub fn ingest_messages_to_case(
    case_id: &str,
    messages: Vec<ImChatMessage>,
    source: &str,
) -> Result<crate::domain::Case, String> {
    let _ = require_authorized()?;
    if messages.is_empty() {
        return Err("没有可入库的消息".into());
    }
    let mat = material_from_im_messages(&messages, source);
    let case = add_case_material(case_id, mat)?;
    let mut s = get_settings()?;
    s.last_ingest_note = format!(
        "{} 已写入 case {} · {} 条消息",
        now_iso(),
        case_id,
        messages.len()
    );
    let _ = save_settings(s);
    Ok(case)
}

/// 无 case：新建救急 Case 并带材料
pub fn ingest_messages_as_rescue(
    messages: Vec<ImChatMessage>,
    source: &str,
) -> Result<crate::domain::Case, String> {
    let _ = require_authorized()?;
    if messages.is_empty() {
        return Err("没有可入库的消息".into());
    }
    let mat = material_from_im_messages(&messages, source);
    let input = mat.raw.chars().take(200).collect::<String>();
    let case = create_rescue_case(input, vec![mat], Some(format!("im:{source}")))?;
    let mut s = get_settings()?;
    s.last_ingest_note = format!("{} 已新建救急 case {}", now_iso(), case.id);
    let _ = save_settings(s);
    Ok(case)
}

/// 解析 Telegram getUpdates JSON 并入库（fixture 或真实响应）
pub fn ingest_telegram_updates_json(
    case_id: Option<&str>,
    updates_json: &str,
) -> Result<crate::domain::Case, String> {
    let _ = require_authorized()?;
    let (messages, max_id) = parse_telegram_get_updates(updates_json)?;
    if max_id > 0 {
        let mut s = get_settings()?;
        if max_id > s.last_update_id {
            s.last_update_id = max_id;
            let _ = save_settings(s);
        }
    }
    if messages.is_empty() {
        return Err("telegram: 无新文本消息可入库".into());
    }
    match case_id {
        Some(id) => ingest_messages_to_case(id, messages, "telegram"),
        None => ingest_messages_as_rescue(messages, "telegram"),
    }
}

/// 解析飞书 im.message.receive_v1 事件 JSON 并入库
pub fn ingest_feishu_event_json(
    case_id: Option<&str>,
    event_json: &str,
) -> Result<crate::domain::Case, String> {
    let _ = require_authorized()?;
    let messages = parse_feishu_receive_event(event_json)?;
    match case_id {
        Some(id) => ingest_messages_to_case(id, messages, "feishu"),
        None => ingest_messages_as_rescue(messages, "feishu"),
    }
}

/// 探测飞书凭证（tenant_access_token）；无凭证或网络失败返回可见错误
pub async fn probe_feishu_connection(http: &reqwest::Client) -> Result<String, String> {
    let _ = require_authorized()?;
    let (id, secret) = get_feishu_creds()?;
    let id = id.filter(|s| !s.trim().is_empty()).ok_or("未配置飞书 App ID")?;
    let secret = secret
        .filter(|s| !s.trim().is_empty())
        .ok_or("未配置飞书 App Secret")?;
    match probe_feishu_credentials(http, &id, &secret).await {
        Ok(note) => {
            let mut s = get_settings().unwrap_or_default();
            s.last_ingest_note = note.clone();
            let _ = save_settings(s);
            Ok(note)
        }
        Err(e) => {
            let mut s = get_settings().unwrap_or_default();
            s.last_ingest_note = format!("飞书连通失败：{e}");
            let _ = save_settings(s);
            Err(e)
        }
    }
}

/// 解析 Slack Events API JSON 并入库
pub fn ingest_slack_event_json(
    case_id: Option<&str>,
    event_json: &str,
) -> Result<crate::domain::Case, String> {
    let _ = require_authorized()?;
    let messages = parse_slack_event(event_json)?;
    match case_id {
        Some(id) => ingest_messages_to_case(id, messages, "slack"),
        None => ingest_messages_as_rescue(messages, "slack"),
    }
}

/// 探测 Slack Bot Token（auth.test）
pub async fn probe_slack_connection(http: &reqwest::Client) -> Result<String, String> {
    let _ = require_authorized()?;
    let (bot, _) = get_slack_creds()?;
    let bot = bot
        .filter(|s| !s.trim().is_empty())
        .ok_or("未配置 Slack Bot Token")?;
    match probe_slack_bot_token(http, &bot).await {
        Ok(note) => {
            let mut s = get_settings().unwrap_or_default();
            s.last_ingest_note = note.clone();
            let _ = save_settings(s);
            Ok(note)
        }
        Err(e) => {
            let mut s = get_settings().unwrap_or_default();
            s.last_ingest_note = format!("Slack 连通失败：{e}");
            let _ = save_settings(s);
            Err(e)
        }
    }
}

/// 通用转发文本（用户把群聊转发给 bot 后的纯文本）
pub fn ingest_forward_text(case_id: Option<&str>, text: &str) -> Result<crate::domain::Case, String> {
    let _ = require_authorized()?;
    let t = text.trim();
    if t.is_empty() {
        return Err("转发内容为空".into());
    }
    let msg = ImChatMessage {
        chat_id: "forward".into(),
        sender: "转发".into(),
        text: t.to_string(),
        at: now_iso(),
    };
    match case_id {
        Some(id) => ingest_messages_to_case(id, vec![msg], "forward"),
        None => ingest_messages_as_rescue(vec![msg], "forward"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::test_env::with_temp_data_dir;

    #[test]
    fn unauthorized_ingest_blocked() {
        with_temp_data_dir(|| {
            let _ = set_enabled(false);
            let err = ingest_forward_text(None, "hello chat").unwrap_err();
            assert!(err.contains("未授权") || err.contains("启用"), "{err}");
        });
    }

    #[test]
    fn authorized_fixture_telegram_to_material() {
        with_temp_data_dir(|| {
            set_enabled(true).unwrap();
            let fixture = r#"{
              "ok": true,
              "result": [
                {
                  "update_id": 1001,
                  "message": {
                    "message_id": 1,
                    "from": {"id": 1, "first_name": "刘总"},
                    "chat": {"id": -100, "title": "项目群"},
                    "date": 1700000000,
                    "text": "周三前给一版凤凰进度"
                  }
                },
                {
                  "update_id": 1002,
                  "message": {
                    "message_id": 2,
                    "from": {"id": 2, "first_name": "我"},
                    "chat": {"id": -100, "title": "项目群"},
                    "text": "收到，我先对齐范围"
                  }
                }
              ]
            }"#;
            let case = ingest_telegram_updates_json(None, fixture).unwrap();
            assert!(!case.materials.is_empty());
            let raw = &case.materials[0].raw;
            assert!(raw.contains("周三前") || raw.contains("凤凰"), "{raw}");
            assert!(raw.contains("IM"), "{raw}");
            let st = status().unwrap();
            assert!(st.enabled);
            assert!(st.last_update_id >= 1002);
        });
    }

    #[test]
    fn feishu_unauthorized_blocked() {
        with_temp_data_dir(|| {
            let _ = set_enabled(false);
            let fixture = r#"{"schema":"2.0","header":{"event_type":"im.message.receive_v1"},"event":{"sender":{"sender_type":"user","sender_id":{"open_id":"ou_x"}},"message":{"chat_id":"oc_x","content":"{\"text\":\"hi\"}"}}}"#;
            let err = ingest_feishu_event_json(None, fixture).unwrap_err();
            assert!(err.contains("未授权") || err.contains("启用"), "{err}");
        });
    }

    #[test]
    fn slack_unauthorized_blocked() {
        with_temp_data_dir(|| {
            let _ = set_enabled(false);
            let fixture = r#"{"type":"event_callback","event":{"type":"message","user":"U1","text":"hi","channel":"C1"}}"#;
            let err = ingest_slack_event_json(None, fixture).unwrap_err();
            assert!(err.contains("未授权") || err.contains("启用"), "{err}");
        });
    }

    #[test]
    fn authorized_fixture_slack_to_material() {
        with_temp_data_dir(|| {
            set_enabled(true).unwrap();
            let _ = set_adapter("slack");
            save_slack_creds("xoxb-test-bot-token-not-real", Some("xapp-test")).unwrap();
            assert!(has_slack_creds());
            let st = status().unwrap();
            assert!(st.has_slack_creds);
            assert!(!st.slack_setup_hint.is_empty());

            let fixture = r#"{
  "type": "event_callback",
  "team_id": "T1",
  "event": {
    "type": "message",
    "channel": "C0G9QF9GZ",
    "user": "U061F7AUR",
    "text": "周三前给一版凤凰进度",
    "ts": "1525215129.000001"
  },
  "event_id": "Ev1"
}"#;
            let case = ingest_slack_event_json(None, fixture).unwrap();
            assert!(!case.materials.is_empty());
            let raw = &case.materials[0].raw;
            assert!(raw.contains("凤凰") || raw.contains("周三"), "{raw}");
            let reloaded = crate::services::get_case(&case.id).unwrap();
            assert!(reloaded
                .materials
                .iter()
                .any(|m| m.raw.contains("凤凰") || m.raw.contains("周三")));

            clear_token("slack").unwrap();
            assert!(!has_slack_creds());
        });
    }

    #[test]
    fn authorized_fixture_feishu_to_material() {
        with_temp_data_dir(|| {
            set_enabled(true).unwrap();
            let _ = set_adapter("feishu");
            let fixture = r#"{
    "schema": "2.0",
    "header": {
        "event_id": "evt_test",
        "event_type": "im.message.receive_v1",
        "create_time": "1608725989000",
        "app_id": "cli_test"
    },
    "event": {
        "sender": {
            "sender_id": { "open_id": "ou_boss" },
            "sender_type": "user"
        },
        "message": {
            "message_id": "om_1",
            "create_time": "1609073151345",
            "chat_id": "oc_project_group",
            "chat_type": "group",
            "message_type": "text",
            "content": "{\"text\":\"周三前给一版凤凰进度\"}"
        }
    }
}"#;
            let case = ingest_feishu_event_json(None, fixture).unwrap();
            assert!(!case.materials.is_empty());
            let raw = &case.materials[0].raw;
            assert!(raw.contains("凤凰") || raw.contains("周三"), "{raw}");
            assert!(raw.contains("feishu") || raw.contains("IM"), "{raw}");
            let reloaded = crate::services::get_case(&case.id).unwrap();
            assert!(reloaded.materials.iter().any(|m| m.raw.contains("凤凰") || m.raw.contains("周三")));

            // 凭证状态字段
            let st = status().unwrap();
            assert!(st.enabled);
            assert!(!st.feishu_setup_hint.is_empty());
            assert!(st.feishu_setup_hint.contains("企业自建应用"));
            assert!(st.feishu_setup_hint.contains("自定义机器人"));
        });
    }
}
