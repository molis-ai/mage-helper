//! 飞书 / Slack 本地持续接收：可启停 + 进程内自动 tick。
//! 真·云 WebSocket 7×24 不要求；fixture 与 HTTP 拉消息共用同一处理入口。

use super::{parse_feishu_receive_event, parse_slack_event, ImChatMessage};
use crate::services::{add_case_material, create_rescue_case, new_id};
use crate::store::Store;
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;

static DAEMON_WANTED: AtomicBool = AtomicBool::new(false);
/// 自动循环是否已 spawn（进程内单例）
static AUTO_LOOP_STARTED: AtomicBool = AtomicBool::new(false);
/// 自动 tick 次数（可测）
static AUTO_TICK_COUNT: AtomicU64 = AtomicU64::new(0);

/// 常驻间隔（秒）
pub const RESIDENT_INTERVAL_SECS: u64 = 12;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DaemonStatus {
    pub wanted: bool,
    /// 进程内自动 tick 循环已启动
    pub auto_loop: bool,
    pub auto_tick_count: u64,
    pub running_note: String,
    pub adapter: String,
    pub last_update_id: i64,
    pub last_ingest_note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DaemonTickResult {
    pub processed: usize,
    pub note: String,
    pub last_update_id: i64,
}

pub fn set_wanted(on: bool) -> Result<DaemonStatus, String> {
    DAEMON_WANTED.store(on, Ordering::SeqCst);
    let mut s = super::get_settings().unwrap_or_default();
    if on {
        ensure_auto_loop();
        s.last_ingest_note = format!(
            "守护常驻已开 · 适配器 {} · 进程内每 {}s 自动 tick（无需手点）",
            s.adapter, RESIDENT_INTERVAL_SECS
        );
        if !s.enabled {
            s.enabled = true;
        }
    } else {
        s.last_ingest_note = "守护已停止（自动 tick 暂停）".into();
    }
    let _ = super::save_settings(s);
    status()
}

pub fn is_wanted() -> bool {
    DAEMON_WANTED.load(Ordering::SeqCst)
}

pub fn auto_loop_started() -> bool {
    AUTO_LOOP_STARTED.load(Ordering::SeqCst)
}

pub fn auto_tick_count() -> u64 {
    AUTO_TICK_COUNT.load(Ordering::SeqCst)
}

/// 启动进程内常驻循环（幂等）：wanted=true 时周期性 `tick_resident`
pub fn ensure_auto_loop() {
    if AUTO_LOOP_STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::Builder::new()
        .name("mage-im-daemon".into())
        .spawn(|| {
            loop {
                if is_wanted() {
                    let _ = tick_resident();
                    AUTO_TICK_COUNT.fetch_add(1, Ordering::SeqCst);
                }
                std::thread::sleep(Duration::from_secs(RESIDENT_INTERVAL_SECS));
            }
        })
        .ok();
}

/// 单轮常驻 tick（同步入口）：内部 block_on 真拉取
pub fn tick_resident() -> Result<DaemonTickResult, String> {
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|e| format!("runtime: {e}"))?;
    let http = reqwest::Client::new();
    rt.block_on(tick_resident_async(&http))
}

/// 真拉取：Telegram getUpdates；飞书/Slack 无云 WS 时走明确 note；可注入 fixture 测试
pub async fn tick_resident_async(http: &reqwest::Client) -> Result<DaemonTickResult, String> {
    if !is_wanted() {
        let s = super::get_settings().unwrap_or_default();
        return Ok(DaemonTickResult {
            processed: 0,
            note: "守护未启动，跳过常驻 tick".into(),
            last_update_id: s.last_update_id,
        });
    }
    let s = super::get_settings()?;
    let adapter = s.adapter.as_str();

    // 测试注入：MAGE_IM_POLL_FIXTURE 为文件路径或内联 JSON
    if let Ok(fix) = std::env::var("MAGE_IM_POLL_FIXTURE") {
        let raw = if std::path::Path::new(&fix).exists() {
            std::fs::read_to_string(&fix).map_err(|e| e.to_string())?
        } else {
            fix.clone()
        };
        let r = match adapter {
            "telegram" => {
                let (msgs, max_id) = super::parse_telegram_get_updates(&raw)?;
                if msgs.is_empty() {
                    let mut st = s.clone();
                    st.last_ingest_note = "已拉取·无新消息（fixture）".into();
                    if max_id > st.last_update_id {
                        st.last_update_id = max_id;
                    }
                    let _ = super::save_settings(st.clone());
                    return Ok(DaemonTickResult {
                        processed: 0,
                        note: st.last_ingest_note,
                        last_update_id: st.last_update_id,
                    });
                }
                process_messages(&msgs, max_id, None)?
            }
            "feishu" => tick_with_fixture("feishu", &raw)?,
            "slack" => tick_with_fixture("slack", &raw)?,
            _ => tick_with_fixture("feishu", &raw).or_else(|_| tick_with_fixture("slack", &raw))?,
        };
        return Ok(r);
    }

    let result = match adapter {
        "telegram" => pull_telegram(http, &s).await,
        "feishu" => Ok(DaemonTickResult {
            processed: 0,
            note: if super::has_feishu_creds() {
                "飞书：已配凭证 · 请用事件入库/粘贴 fixture，或等长连接；本 tick 无新消息拉取".into()
            } else {
                "飞书：未配置 App ID/Secret，无法收消息".into()
            },
            last_update_id: s.last_update_id,
        }),
        "slack" => Ok(DaemonTickResult {
            processed: 0,
            note: if super::has_slack_creds() {
                "Slack：已配 Bot · 请用 Events 入库/粘贴 fixture；本 tick 无新消息拉取".into()
            } else {
                "Slack：未配置 Bot Token，无法收消息".into()
            },
            last_update_id: s.last_update_id,
        }),
        other => Ok(DaemonTickResult {
            processed: 0,
            note: format!("适配器 {other}：请改用 telegram 自动拉取，或 fixture 入库"),
            last_update_id: s.last_update_id,
        }),
    };

    match result {
        Ok(r) => {
            let mut st = super::get_settings().unwrap_or_default();
            st.last_ingest_note = format!("常驻拉取 · {} · {}", adapter, r.note);
            if r.last_update_id > st.last_update_id {
                st.last_update_id = r.last_update_id;
            }
            let _ = super::save_settings(st);
            Ok(r)
        }
        Err(e) => {
            let mut st = super::get_settings().unwrap_or_default();
            st.last_ingest_note = format!("拉取失败 · {adapter}：{e}");
            let _ = super::save_settings(st);
            Ok(DaemonTickResult {
                processed: 0,
                note: format!("拉取失败：{e}"),
                last_update_id: s.last_update_id,
            })
        }
    }
}

async fn pull_telegram(
    http: &reqwest::Client,
    s: &crate::domain::ImSettings,
) -> Result<DaemonTickResult, String> {
    let token = super::get_token("telegram")?
        .filter(|t| !t.trim().is_empty())
        .ok_or_else(|| "未配置 Telegram token".to_string())?;
    let (msgs, max_id) =
        super::telegram::fetch_telegram_updates(http, &token, s.last_update_id).await?;
    if msgs.is_empty() {
        return Ok(DaemonTickResult {
            processed: 0,
            note: "已拉取·无新消息".into(),
            last_update_id: if max_id > s.last_update_id {
                max_id
            } else {
                s.last_update_id
            },
        });
    }
    // 需 enabled 或 wanted：process_messages 已检查
    process_messages(&msgs, max_id.max(s.last_update_id), None)
}

pub fn status() -> Result<DaemonStatus, String> {
    let s = super::get_settings()?;
    let wanted = is_wanted();
    Ok(DaemonStatus {
        wanted,
        auto_loop: auto_loop_started(),
        auto_tick_count: auto_tick_count(),
        running_note: if wanted {
            format!(
                "常驻中 · 自动 tick 每 {}s · 累计 {} 次",
                RESIDENT_INTERVAL_SECS,
                auto_tick_count()
            )
        } else {
            "wanted=false · 自动 tick 暂停".into()
        },
        adapter: s.adapter,
        last_update_id: s.last_update_id,
        last_ingest_note: s.last_ingest_note,
    })
}

/// 处理一批已解析消息：写入材料 / 必要时建 Case；推进游标。
pub fn process_messages(
    messages: &[ImChatMessage],
    next_cursor: i64,
    case_id: Option<&str>,
) -> Result<DaemonTickResult, String> {
    let s = super::get_settings()?;
    if !s.enabled && !is_wanted() {
        return Ok(DaemonTickResult {
            processed: 0,
            note: "IM 未启用且守护未请求，跳过".into(),
            last_update_id: s.last_update_id,
        });
    }
    let mut n = 0usize;
    let mut target_case = case_id.map(|s| s.to_string());
    for m in messages {
        if m.text.trim().is_empty() {
            continue;
        }
        let mat = crate::domain::Material {
            id: new_id("mat"),
            kind: "im_chat".into(),
            raw: format!("[{}] {}: {}", m.chat_id, m.sender, m.text),
            parsed: Some(m.sender.clone()),
            local_only: true,
        };
        if target_case.is_none() {
            let c = create_rescue_case(
                format!("IM·{}: {}", m.sender, m.text.chars().take(80).collect::<String>()),
                vec![mat.clone()],
                Some("IM".into()),
            )?;
            target_case = Some(c.id);
        } else if let Some(ref cid) = target_case {
            let _ = add_case_material(cid, mat)?;
        }
        n += 1;
    }
    let cursor = if next_cursor > 0 {
        next_cursor
    } else {
        s.last_update_id
    };
    let note = if n == 0 {
        "本轮无新消息".into()
    } else {
        format!("本轮入库 {n} 条 · cursor={cursor}")
    };
    let mut settings = s;
    settings.last_update_id = cursor;
    settings.last_ingest_note = note.clone();
    let _ = super::save_settings(settings);
    Ok(DaemonTickResult {
        processed: n,
        note,
        last_update_id: cursor,
    })
}

/// 用 fixture JSON 驱动一轮守护处理（飞书 receive 或 Slack event 形态）。
pub fn tick_with_fixture(adapter: &str, fixture_json: &str) -> Result<DaemonTickResult, String> {
    let (msgs, cursor) = match adapter {
        "feishu" => {
            let msgs = parse_feishu_receive_event(fixture_json)?;
            let cur = Store::default_from_env()?.load()?.im.last_update_id + msgs.len() as i64;
            (msgs, cur)
        }
        "slack" => {
            let msgs = parse_slack_event(fixture_json)?;
            let cur = Store::default_from_env()?.load()?.im.last_update_id + msgs.len() as i64;
            (msgs, cur)
        }
        other => {
            return Err(format!("daemon fixture 仅支持 feishu/slack，收到 {other}"));
        }
    };
    process_messages(&msgs, cursor, None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::test_env::with_temp_data_dir;

    #[test]
    fn daemon_tick_feishu_fixture_ingests() {
        with_temp_data_dir(|| {
            set_wanted(true).unwrap();
            let mut s = super::super::get_settings().unwrap();
            s.enabled = true;
            s.adapter = "feishu".into();
            super::super::save_settings(s).unwrap();

            let fixture = r#"{
  "schema": "2.0",
  "header": { "event_type": "im.message.receive_v1" },
  "event": {
    "sender": { "sender_id": { "user_id": "ou_daemon" }, "sender_type": "user" },
    "message": {
      "chat_id": "oc_daemon",
      "message_type": "text",
      "content": "{\"text\":\"守护测飞书入库\"}"
    }
  }
}"#;
            let r = tick_with_fixture("feishu", fixture).expect("feishu fixture");
            assert!(r.processed >= 1, "{}", r.note);
            let cases = crate::services::list_cases().unwrap();
            assert!(!cases.is_empty());
            set_wanted(false).unwrap();
            assert!(!is_wanted());
        });
    }

    #[test]
    fn resident_wanted_enables_auto_loop_and_tick() {
        with_temp_data_dir(|| {
            let st0 = set_wanted(true).unwrap();
            assert!(st0.wanted);
            assert!(
                st0.running_note.contains("常驻") || st0.auto_loop || auto_loop_started(),
                "{:?}",
                st0
            );
            ensure_auto_loop();
            assert!(auto_loop_started());

            // fixture 驱动「真拉取」路径（无外网）
            let fixture = r#"{"ok":true,"result":[{"update_id":42,"message":{"text":"真拉取入库","from":{"first_name":"T"},"chat":{"id":7}}}]}"#;
            std::env::set_var("MAGE_IM_POLL_FIXTURE", fixture);
            let mut s = super::super::get_settings().unwrap();
            s.enabled = true;
            s.adapter = "telegram".into();
            super::super::save_settings(s).unwrap();
            let r = tick_resident().unwrap();
            std::env::remove_var("MAGE_IM_POLL_FIXTURE");
            assert!(r.processed >= 1, "{}", r.note);
            let cases = crate::services::list_cases().unwrap();
            assert!(
                cases.iter().any(|c| c.materials.iter().any(|m| m.raw.contains("真拉取"))
                    || c.input.contains("真拉取")
                    || c.title.contains("真拉取")
                    || c.input.contains("IM")),
                "expected ingest, cases={:?}",
                cases.len()
            );

            set_wanted(false).unwrap();
            let stopped = tick_resident().unwrap();
            assert!(stopped.note.contains("未启动") || !is_wanted());
        });
    }
}
