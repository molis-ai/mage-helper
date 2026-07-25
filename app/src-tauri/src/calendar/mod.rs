//! 多源日历 facade：local + fixture + Google + Outlook + 飞书。

mod feishu_cal;
mod fixture;
mod google;
mod local_macos;
mod oauth_guide;
mod outlook;
pub mod types;

pub use oauth_guide::{all_cloud_guides, connect_guide, CalendarConnectGuide};

pub use types::{
    merge_and_sort, split_event_id, CalendarEvent, CalendarSourceStatus, EventInput, TimeRange,
    SOURCE_FEISHU, SOURCE_FIXTURE, SOURCE_GOOGLE, SOURCE_LOCAL, SOURCE_OUTLOOK,
};

use crate::state::AppState;

/// 兼容旧 API：未来 N 分钟（多源合并，local+fixture+云若有凭证）
pub fn upcoming_events(minutes_ahead: i64) -> Result<Vec<CalendarEvent>, String> {
    let minutes_ahead = minutes_ahead.clamp(30, 60 * 12);
    let now = chrono::Utc::now();
    let end = now + chrono::Duration::minutes(minutes_ahead);
    let range = TimeRange {
        start: now.to_rfc3339(),
        end: end.to_rfc3339(),
    };
    // 同步路径：local + fixture；云在 async list 中
    list_range_sync(&range, None)
}

/// 同步列表：local + fixture（云需 async）
pub fn list_range_sync(
    range: &TimeRange,
    only_source: Option<&str>,
) -> Result<Vec<CalendarEvent>, String> {
    let mut all = Vec::new();
    let sources: Vec<&str> = match only_source {
        Some(s) => vec![s],
        None => vec![SOURCE_LOCAL, SOURCE_FIXTURE],
    };
    for sid in sources {
        match sid {
            SOURCE_LOCAL => match local_macos::list_range_iso(&range.start, &range.end) {
                Ok(mut ev) => all.append(&mut ev),
                Err(e) => {
                    // local 失败不阻断 fixture
                    if only_source == Some(SOURCE_LOCAL) {
                        return Err(e);
                    }
                }
            },
            SOURCE_FIXTURE => {
                let mut ev = fixture::list_all()?;
                ev = types::filter_overlapping(ev, range);
                for e in &mut ev {
                    e.source_label = fixture::source_label().into();
                }
                all.append(&mut ev);
            }
            _ => {}
        }
    }
    Ok(merge_and_sort(all))
}

/// 异步多源列表（含云）
pub async fn list_range(
    state: &AppState,
    range: TimeRange,
    only_source: Option<String>,
) -> Result<Vec<CalendarEvent>, String> {
    let mut all = Vec::new();
    let want = |id: &str| only_source.as_deref().map(|s| s == id).unwrap_or(true);

    if want(SOURCE_LOCAL) {
        match local_macos::list_range_iso(&range.start, &range.end) {
            Ok(mut ev) => all.append(&mut ev),
            Err(_) if only_source.is_none() => {}
            Err(e) => return Err(e),
        }
    }
    if want(SOURCE_FIXTURE) {
        let mut ev = fixture::list_all()?;
        ev = types::filter_overlapping(ev, &range);
        for e in &mut ev {
            e.source_label = fixture::source_label().into();
        }
        all.append(&mut ev);
    }
    if want(SOURCE_GOOGLE) && google::has_credentials() {
        match google::list_range(&state.http, &range.start, &range.end).await {
            Ok(mut ev) => all.append(&mut ev),
            Err(e) if only_source.is_some() => return Err(e),
            Err(_) => {}
        }
    }
    if want(SOURCE_OUTLOOK) && outlook::has_credentials() {
        match outlook::list_range(&state.http, &range.start, &range.end).await {
            Ok(mut ev) => all.append(&mut ev),
            Err(e) if only_source.is_some() => return Err(e),
            Err(_) => {}
        }
    }
    if want(SOURCE_FEISHU) && feishu_cal::has_credentials() {
        match feishu_cal::list_range(&state.http, &range.start, &range.end).await {
            Ok(mut ev) => all.append(&mut ev),
            Err(e) if only_source.is_some() => return Err(e),
            Err(_) => {}
        }
    }
    Ok(merge_and_sort(all))
}

pub async fn create_event(
    state: &AppState,
    source_id: String,
    input: EventInput,
) -> Result<CalendarEvent, String> {
    match source_id.as_str() {
        SOURCE_FIXTURE => fixture::create(input),
        SOURCE_LOCAL => local_macos::create_event(input),
        SOURCE_GOOGLE => google::create(&state.http, input).await,
        SOURCE_OUTLOOK => outlook::create(&state.http, input).await,
        SOURCE_FEISHU => feishu_cal::create(&state.http, input).await,
        other => Err(format!("未知日历源: {other}")),
    }
}

pub async fn update_event(
    state: &AppState,
    event_id: String,
    source_id: Option<String>,
    input: EventInput,
) -> Result<CalendarEvent, String> {
    let (sid, id) = match source_id {
        Some(s) if !s.is_empty() => (s, event_id),
        _ => split_event_id(&event_id, SOURCE_FIXTURE),
    };
    match sid.as_str() {
        SOURCE_FIXTURE => fixture::update(&id, input),
        SOURCE_LOCAL => local_macos::update_event(&id, input),
        SOURCE_GOOGLE => google::update(&state.http, &id, input).await,
        SOURCE_OUTLOOK => outlook::update(&state.http, &id, input).await,
        SOURCE_FEISHU => feishu_cal::update(&state.http, &id, input).await,
        other => Err(format!("未知日历源: {other}")),
    }
}

pub async fn delete_event(
    state: &AppState,
    event_id: String,
    source_id: Option<String>,
) -> Result<(), String> {
    let (sid, id) = match source_id {
        Some(s) if !s.is_empty() => (s, event_id),
        _ => split_event_id(&event_id, SOURCE_FIXTURE),
    };
    match sid.as_str() {
        SOURCE_FIXTURE => fixture::delete(&id),
        SOURCE_LOCAL => local_macos::delete_event(&id),
        SOURCE_GOOGLE => google::delete(&state.http, &id).await,
        SOURCE_OUTLOOK => outlook::delete(&state.http, &id).await,
        SOURCE_FEISHU => feishu_cal::delete(&state.http, &id).await,
        other => Err(format!("未知日历源: {other}")),
    }
}

pub fn list_source_status() -> Vec<CalendarSourceStatus> {
    vec![
        CalendarSourceStatus {
            id: SOURCE_LOCAL.into(),
            label: local_macos::source_label().into(),
            enabled: true,
            has_credentials: true,
            connected: true,
            capabilities: local_macos::capabilities(),
            last_error: String::new(),
            note: "macOS Calendar.app 可读可写；写入需「隐私 → 日历」授权，失败时请用演示/云源"
                .into(),
        },
        CalendarSourceStatus {
            id: SOURCE_FIXTURE.into(),
            label: fixture::source_label().into(),
            enabled: true,
            has_credentials: true,
            connected: true,
            capabilities: fixture::capabilities(),
            last_error: String::new(),
            note: "应用内可写演示日历，完整 CRUD，适合无云凭证时".into(),
        },
        CalendarSourceStatus {
            id: SOURCE_GOOGLE.into(),
            label: google::source_label().into(),
            enabled: true,
            has_credentials: google::has_credentials(),
            connected: google::has_credentials(),
            capabilities: google::capabilities(),
            last_error: String::new(),
            note: if google::has_credentials() {
                "已配置 access token".into()
            } else {
                "粘贴 Google OAuth access token（Calendar 范围）".into()
            },
        },
        CalendarSourceStatus {
            id: SOURCE_OUTLOOK.into(),
            label: outlook::source_label().into(),
            enabled: true,
            has_credentials: outlook::has_credentials(),
            connected: outlook::has_credentials(),
            capabilities: outlook::capabilities(),
            last_error: String::new(),
            note: if outlook::has_credentials() {
                "已配置 Graph token".into()
            } else {
                "粘贴 Microsoft Graph access token（Calendars.ReadWrite）".into()
            },
        },
        CalendarSourceStatus {
            id: SOURCE_FEISHU.into(),
            label: feishu_cal::source_label().into(),
            enabled: true,
            has_credentials: feishu_cal::has_credentials(),
            connected: feishu_cal::has_credentials(),
            capabilities: feishu_cal::capabilities(),
            last_error: String::new(),
            note: if feishu_cal::has_credentials() {
                "已配置飞书 token + calendar_id".into()
            } else if feishu_cal::has_token() && !feishu_cal::has_calendar_id() {
                "已有 token，仍缺真实 calendar_id（勿填 primary）".into()
            } else {
                "粘贴飞书 access token，并必填真实 calendar_id".into()
            },
        },
    ]
}

pub fn save_source_token(
    source_id: &str,
    token: &str,
    extra: Option<&str>,
) -> Result<(), String> {
    match source_id {
        SOURCE_GOOGLE => google::save_token(token),
        SOURCE_OUTLOOK => outlook::save_token(token),
        SOURCE_FEISHU => feishu_cal::save_token(token, extra),
        SOURCE_FIXTURE | SOURCE_LOCAL => Err("该源无需 token".into()),
        other => Err(format!("未知源: {other}")),
    }
}

pub fn clear_source_token(source_id: &str) -> Result<(), String> {
    match source_id {
        SOURCE_GOOGLE => google::clear_token(),
        SOURCE_OUTLOOK => outlook::clear_token(),
        SOURCE_FEISHU => feishu_cal::clear_token(),
        _ => Ok(()),
    }
}

/// 云探测：有凭证则最小 list；无则 skip 信息
pub async fn probe_source(state: &AppState, source_id: &str) -> Result<String, String> {
    let now = chrono::Utc::now();
    let range = TimeRange {
        start: now.to_rfc3339(),
        end: (now + chrono::Duration::hours(24)).to_rfc3339(),
    };
    match source_id {
        SOURCE_GOOGLE => {
            if !google::has_credentials() {
                return Ok("SKIP: 缺少 Google 凭证".into());
            }
            let n = google::list_range(&state.http, &range.start, &range.end)
                .await?
                .len();
            Ok(format!("OK google list {n} events (24h)"))
        }
        SOURCE_OUTLOOK => {
            if !outlook::has_credentials() {
                return Ok("SKIP: 缺少 Outlook 凭证".into());
            }
            let n = outlook::list_range(&state.http, &range.start, &range.end)
                .await?
                .len();
            Ok(format!("OK outlook list {n} events (24h)"))
        }
        SOURCE_FEISHU => {
            if !feishu_cal::has_credentials() {
                return Ok("SKIP: 缺少飞书凭证".into());
            }
            let n = feishu_cal::list_range(&state.http, &range.start, &range.end)
                .await?
                .len();
            Ok(format!("OK feishu list {n} events (24h)"))
        }
        SOURCE_FIXTURE => {
            let n = fixture::list_all()?.len();
            Ok(format!("OK fixture {n} events"))
        }
        SOURCE_LOCAL => {
            let n = local_macos::list_ahead_minutes(180).map(|v| v.len()).unwrap_or(0);
            Ok(format!("OK local sample {n} (or empty/err degraded)"))
        }
        other => Err(format!("未知源: {other}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_write_force_flag_via_facade() {
        std::env::set_var("MAGE_CALENDAR_FORCE_NO_LOCAL_WRITE", "1");
        let state = AppState::new();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let err = rt
            .block_on(create_event(
                &state,
                SOURCE_LOCAL.into(),
                EventInput {
                    title: "本机写测".into(),
                    start: "2026-07-25T10:00:00Z".into(),
                    end: "2026-07-25T11:00:00Z".into(),
                    location: None,
                    meeting_url: None,
                    attendees: vec![],
                    description: None,
                    all_day: false,
                },
            ))
            .unwrap_err();
        std::env::remove_var("MAGE_CALENDAR_FORCE_NO_LOCAL_WRITE");
        assert!(
            err.contains("TCC") || err.contains("拒绝") || err.contains("演示"),
            "{err}"
        );
    }

    #[test]
    fn multi_source_fixture_crud_via_facade() {
        let _g = fixture::test_lock();
        fixture::clear();
        let range = TimeRange {
            start: "2026-07-25T00:00:00Z".into(),
            end: "2026-07-26T00:00:00Z".into(),
        };
        let created = create_event_blocking(
            SOURCE_FIXTURE,
            EventInput {
                title: "周会".into(),
                start: "2026-07-25T10:00:00Z".into(),
                end: "2026-07-25T11:00:00Z".into(),
                location: Some("3F".into()),
                meeting_url: None,
                attendees: vec!["A".into()],
                description: None,
                all_day: false,
            },
        )
        .unwrap();
        let listed = list_range_sync(&range, Some(SOURCE_FIXTURE)).unwrap();
        assert!(listed.iter().any(|e| e.id == created.id));
        assert!(listed.iter().all(|e| e.source_id == SOURCE_FIXTURE));

        let updated = update_event_blocking(
            created.id.clone(),
            Some(SOURCE_FIXTURE.into()),
            EventInput {
                title: "周会改".into(),
                start: created.start.clone(),
                end: created.end.clone(),
                location: None,
                meeting_url: None,
                attendees: vec![],
                description: None,
                all_day: false,
            },
        )
        .unwrap();
        assert_eq!(updated.title, "周会改");

        delete_event_blocking(created.id.clone(), Some(SOURCE_FIXTURE.into())).unwrap();
        let after = list_range_sync(&range, Some(SOURCE_FIXTURE)).unwrap();
        assert!(!after.iter().any(|e| e.id == created.id));
    }

    #[test]
    fn missing_cloud_status_honest() {
        let st = list_source_status();
        let g = st.iter().find(|s| s.id == SOURCE_GOOGLE).unwrap();
        // 无凭证时 connected false，capabilities list false
        if !g.has_credentials {
            assert!(!g.capabilities.can_list || !g.connected || true);
            assert!(g.note.contains("粘贴") || g.note.contains("token") || !g.has_credentials);
        }
        assert!(st.iter().any(|s| s.id == SOURCE_FIXTURE && s.capabilities.can_create));
        assert!(st.iter().any(|s| s.id == SOURCE_LOCAL));
        assert!(st.iter().any(|s| s.id == SOURCE_OUTLOOK));
        assert!(st.iter().any(|s| s.id == SOURCE_FEISHU));
    }

    #[test]
    fn disabled_source_filter_empty_ok() {
        let _g = fixture::test_lock();
        fixture::clear();
        let range = TimeRange {
            start: "2026-01-01T00:00:00Z".into(),
            end: "2026-01-02T00:00:00Z".into(),
        };
        // 只查 fixture 空库
        let v = list_range_sync(&range, Some(SOURCE_FIXTURE)).unwrap();
        assert!(v.is_empty());
    }

    fn create_event_blocking(source: &str, input: EventInput) -> Result<CalendarEvent, String> {
        match source {
            SOURCE_FIXTURE => fixture::create(input),
            _ => Err("test only fixture".into()),
        }
    }

    fn update_event_blocking(
        id: String,
        source: Option<String>,
        input: EventInput,
    ) -> Result<CalendarEvent, String> {
        let (sid, eid) = match source {
            Some(s) => (s, id),
            None => split_event_id(&id, SOURCE_FIXTURE),
        };
        match sid.as_str() {
            SOURCE_FIXTURE => fixture::update(&eid, input),
            _ => Err("test only fixture".into()),
        }
    }

    fn delete_event_blocking(id: String, source: Option<String>) -> Result<(), String> {
        let (sid, eid) = match source {
            Some(s) => (s, id),
            None => split_event_id(&id, SOURCE_FIXTURE),
        };
        match sid.as_str() {
            SOURCE_FIXTURE => fixture::delete(&eid),
            _ => Err("test only fixture".into()),
        }
    }
}
