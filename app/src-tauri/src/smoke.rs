//! 本机真 Key / 真 IM 烟测（shipped 探测路径）。
//! 无凭证时诚实 SKIP，不伪造成功；有凭证时做最小真实出站。
//!
//! 入口：`cargo run --bin smoke_key_im` 或 `scripts/smoke-key-im.sh`

use crate::im;
use crate::llm::{self, CanonicalRequest, Message};
use crate::secrets;
use crate::state::{find_provider, normalize_model, AppState, PROVIDERS};
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SmokeReport {
    pub key_status: String,
    pub key_detail: String,
    pub im_status: String,
    pub im_detail: String,
    /// true 仅当「有 Key 且探测成功」或「有 IM 凭证且探测/拉取成功」；全 skip 为 false
    pub any_real_success: bool,
    /// 意外失败（有凭证但调用失败）
    pub hard_fail: bool,
    pub lines: Vec<String>,
}

impl SmokeReport {
    pub fn print_human(&self) {
        for line in &self.lines {
            println!("{line}");
        }
        println!(
            "SUMMARY key={} im={} any_real_success={} hard_fail={}",
            self.key_status, self.im_status, self.any_real_success, self.hard_fail
        );
    }
}

fn force_offline() -> bool {
    std::env::var("MAGE_FORCE_OFFLINE").ok().as_deref() == Some("1")
        || std::env::var("MAGE_HELPER_FORCE_OFFLINE").ok().as_deref() == Some("1")
}

/// 同步入口：内部起 current_thread runtime
pub fn run_smoke_blocking() -> SmokeReport {
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .expect("smoke runtime");
    rt.block_on(run_smoke())
}

pub async fn run_smoke() -> SmokeReport {
    let mut lines = Vec::new();
    let mut any_real_success = false;
    let mut hard_fail = false;

    if force_offline() {
        let r = SmokeReport {
            key_status: "skip".into(),
            key_detail: "FORCE_OFFLINE".into(),
            im_status: "skip".into(),
            im_detail: "FORCE_OFFLINE".into(),
            any_real_success: false,
            hard_fail: false,
            lines: vec![
                "SMOKE_SKIP key: FORCE_OFFLINE set — 不发起真出站".into(),
                "SMOKE_SKIP im: FORCE_OFFLINE set — 不发起真拉取".into(),
            ],
        };
        return r;
    }

    let state = AppState::new();

    // ── Key / LLM ────────────────────────────────────────────
    let mut key_status = "skip".to_string();
    let mut key_detail = "缺少凭证".to_string();
    let mut found_provider: Option<&str> = None;
    for p in PROVIDERS {
        match secrets::get_key(p.id) {
            Ok(Some(k)) if !k.trim().is_empty() => {
                found_provider = Some(p.id);
                break;
            }
            _ => {}
        }
    }

    if let Some(pid) = found_provider {
        let preset = find_provider(pid).expect("provider");
        match secrets::get_key(pid) {
            Ok(Some(api_key)) => {
                let model = normalize_model(preset.default_model);
                let req = CanonicalRequest {
                    base_url: preset.base_url.to_string(),
                    api_key,
                    model: model.clone(),
                    messages: vec![Message::user("只回复两个字母：OK")],
                    system_prompt: None,
                    temperature: Some(0.0),
                    max_tokens: Some(64),
                    tools: None,
                    tool_choice: None,
                };
                match llm::openai_compat::chat(&state.http, req).await {
                    Ok(content) => {
                        key_status = "ok".into();
                        key_detail = format!(
                            "provider={pid} model={model} chars={}",
                            content.trim().chars().count()
                        );
                        lines.push(format!("SMOKE_OK key: {key_detail}"));
                        any_real_success = true;
                    }
                    Err(e) => {
                        key_status = "fail".into();
                        key_detail = format!("provider={pid} err={e}");
                        lines.push(format!("SMOKE_FAIL key: {key_detail}"));
                        hard_fail = true;
                    }
                }
            }
            _ => {
                lines.push(format!(
                    "SMOKE_SKIP key: provider={pid} 钥匙串读取失败或空"
                ));
            }
        }
    } else {
        lines.push(
            "SMOKE_SKIP key: 缺少凭证 — 未在钥匙串找到任何 provider API Key".into(),
        );
        key_detail = "缺少凭证".into();
    }

    // ── IM ───────────────────────────────────────────────────
    let mut im_status = "skip".to_string();
    let im_detail: String;

    let im_st = im::status().unwrap_or_else(|e| {
        lines.push(format!("SMOKE_SKIP im: status 失败 {e}"));
        im::ImStatus {
            enabled: false,
            adapter: "telegram".into(),
            has_token: false,
            has_feishu_creds: false,
            has_slack_creds: false,
            last_update_id: 0,
            last_ingest_note: String::new(),
            auth_hint: e,
            feishu_setup_hint: String::new(),
            slack_setup_hint: String::new(),
        }
    });

    let adapter = im_st.adapter.clone();
    let has_creds = match adapter.as_str() {
        "feishu" => im_st.has_feishu_creds,
        "slack" => im_st.has_slack_creds,
        _ => im_st.has_token,
    };

    let tg = im::get_token("telegram")
        .ok()
        .flatten()
        .map(|t| !t.trim().is_empty())
        .unwrap_or(false);
    let any_im_creds = has_creds || tg || im_st.has_feishu_creds || im_st.has_slack_creds;

    if !any_im_creds {
        im_detail = format!(
            "缺少凭证 adapter={adapter} enabled={} has_token={}",
            im_st.enabled, im_st.has_token
        );
        lines.push(format!("SMOKE_SKIP im: {im_detail}"));
    } else {
        match try_im_probe_or_tick(&state, &im_st).await {
            Ok(detail) => {
                im_status = "ok".into();
                im_detail = detail.clone();
                lines.push(format!("SMOKE_OK im: {detail}"));
                any_real_success = true;
            }
            Err(e) => {
                if e.starts_with("SKIP:") {
                    im_detail = e.trim_start_matches("SKIP:").trim().to_string();
                    lines.push(format!("SMOKE_SKIP im: {im_detail}"));
                } else {
                    im_status = "fail".into();
                    im_detail = e.clone();
                    lines.push(format!("SMOKE_FAIL im: {e}"));
                    hard_fail = true;
                }
            }
        }
    }

    SmokeReport {
        key_status,
        key_detail,
        im_status,
        im_detail,
        any_real_success,
        hard_fail,
        lines,
    }
}

async fn try_im_probe_or_tick(
    state: &AppState,
    st: &im::ImStatus,
) -> Result<String, String> {
    if st.adapter == "feishu" && st.has_feishu_creds {
        let msg = im::probe_feishu_connection(&state.http).await?;
        return Ok(format!("feishu probe: {msg}"));
    }
    if st.adapter == "slack" && st.has_slack_creds {
        let msg = im::probe_slack_connection(&state.http).await?;
        return Ok(format!("slack probe: {msg}"));
    }
    let has_tg = st.has_token
        || im::get_token("telegram")
            .ok()
            .flatten()
            .map(|t| !t.trim().is_empty())
            .unwrap_or(false);
    if has_tg || st.adapter == "telegram" {
        let r = im::tick_resident()?;
        return Ok(format!(
            "im tick processed={} note={}",
            r.processed, r.note
        ));
    }
    if st.has_feishu_creds {
        let msg = im::probe_feishu_connection(&state.http).await?;
        return Ok(format!("feishu probe: {msg}"));
    }
    if st.has_slack_creds {
        let msg = im::probe_slack_connection(&state.http).await?;
        return Ok(format!("slack probe: {msg}"));
    }
    Err("SKIP: 无可用 IM 适配器凭证".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 离线默认：无假 Key 时必须诚实 skip，不 panic
    #[test]
    fn smoke_offline_or_no_key_is_honest_skip() {
        // 强制 skip 网络路径
        std::env::set_var("MAGE_FORCE_OFFLINE", "1");
        let r = run_smoke_blocking();
        std::env::remove_var("MAGE_FORCE_OFFLINE");
        assert!(!r.hard_fail);
        assert!(!r.any_real_success);
        assert_eq!(r.key_status, "skip");
        assert_eq!(r.im_status, "skip");
        assert!(r.lines.iter().any(|l| l.contains("SMOKE_SKIP")));
        assert!(r.lines.iter().any(|l| l.contains("缺少凭证") || l.contains("FORCE_OFFLINE")));
    }
}
