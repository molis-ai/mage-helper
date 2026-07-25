//! macOS 系统日历（Calendar.app / EventKit via JXA）。
//! 读：upcoming / range；写：权限常受限，失败诚实报错。

use super::types::{CalendarEvent, EventInput, SourceCapabilities, SOURCE_LOCAL};
use std::io::Read;
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

struct CacheEntry {
    at: Instant,
    key: String,
    events: Vec<CalendarEvent>,
}

static CACHE: Mutex<Option<CacheEntry>> = Mutex::new(None);
static FETCH_LOCK: Mutex<()> = Mutex::new(());

const CACHE_TTL: Duration = Duration::from_secs(120);
const SCRIPT_TIMEOUT: Duration = Duration::from_millis(2800);

pub fn source_label() -> &'static str {
    "本机日历"
}

pub fn capabilities() -> SourceCapabilities {
    SourceCapabilities {
        can_list: true,
        can_create: false, // 默认只读；写走 fixture 或云
        can_update: false,
        can_delete: false,
    }
}

pub fn list_ahead_minutes(minutes_ahead: i64) -> Result<Vec<CalendarEvent>, String> {
    let key = format!("m:{minutes_ahead}");
    if let Some(hit) = cache_get(&key) {
        return Ok(hit);
    }
    let _flight = FETCH_LOCK
        .lock()
        .map_err(|_| "日历锁异常".to_string())?;
    if let Some(hit) = cache_get(&key) {
        return Ok(hit);
    }
    match fetch_events_kill_on_timeout(minutes_ahead) {
        Ok(mut events) => {
            for e in &mut events {
                e.source_id = SOURCE_LOCAL.into();
                e.source_label = source_label().into();
            }
            cache_put(key, events.clone());
            Ok(events)
        }
        Err(e) => {
            if let Some(hit) = cache_get(&format!("m:{minutes_ahead}")) {
                return Ok(hit);
            }
            Err(e)
        }
    }
}

/// 按时间窗列出（用分钟跨度近似：从 now 到 end 若 end 在未来）
pub fn list_range_iso(start_iso: &str, end_iso: &str) -> Result<Vec<CalendarEvent>, String> {
    // JXA 脚本按 start/end Date 过滤
    let key = format!("r:{start_iso}:{end_iso}");
    if let Some(hit) = cache_get(&key) {
        return Ok(hit);
    }
    let _flight = FETCH_LOCK
        .lock()
        .map_err(|_| "日历锁异常".to_string())?;
    if let Some(hit) = cache_get(&key) {
        return Ok(hit);
    }
    match fetch_range_kill_on_timeout(start_iso, end_iso) {
        Ok(mut events) => {
            for e in &mut events {
                e.source_id = SOURCE_LOCAL.into();
                e.source_label = source_label().into();
            }
            cache_put(key, events.clone());
            Ok(events)
        }
        Err(e) => Err(e),
    }
}

fn cache_get(key: &str) -> Option<Vec<CalendarEvent>> {
    let guard = CACHE.lock().ok()?;
    let c = guard.as_ref()?;
    if c.key == key && c.at.elapsed() < CACHE_TTL {
        Some(c.events.clone())
    } else {
        None
    }
}

fn cache_put(key: String, events: Vec<CalendarEvent>) {
    if let Ok(mut guard) = CACHE.lock() {
        *guard = Some(CacheEntry {
            at: Instant::now(),
            key,
            events,
        });
    }
}

fn fetch_events_kill_on_timeout(minutes_ahead: i64) -> Result<Vec<CalendarEvent>, String> {
    let script = format!(
        r#"
        const App = Application('Calendar');
        const now = new Date();
        const later = new Date(now.getTime() + {minutes} * 60000);
        const out = [];
        let cals = [];
        try {{ cals = App.calendars(); }} catch (e) {{ JSON.stringify([]); }}
        const maxCal = Math.min(cals.length, 6);
        for (let ci = 0; ci < maxCal && out.length < 20; ci++) {{
            const cal = cals[ci];
            let list = [];
            try {{
                list = cal.events.whose({{startDate: {{_greaterThan: now, _lessThan: later}}}})();
            }} catch (e) {{ continue; }}
            const maxEv = Math.min(list.length, 8);
            for (let i = 0; i < maxEv && out.length < 20; i++) {{
                const e = list[i];
                let title = '';
                try {{ title = String(e.summary() || ''); }} catch (x) {{ title = '（无标题）'; }}
                let start = '';
                let end = '';
                try {{ start = e.startDate().toISOString(); }} catch (x) {{}}
                try {{ end = e.endDate().toISOString(); }} catch (x) {{}}
                let loc = null;
                try {{ loc = e.location() || null; }} catch (x) {{}}
                let uid = 'local-' + out.length;
                try {{ uid = String(e.uid() || uid); }} catch (x) {{}}
                out.push({{
                    id: uid,
                    title: title,
                    start: start,
                    end: end,
                    meetingUrl: null,
                    meeting_url: null,
                    location: loc,
                    attendees: [],
                    sourceId: 'local',
                    source_id: 'local',
                    sourceLabel: '本机日历',
                    description: null,
                    allDay: false
                }});
            }}
        }}
        JSON.stringify(out);
        "#,
        minutes = minutes_ahead
    );
    run_jxa(&script)
}

fn fetch_range_kill_on_timeout(start_iso: &str, end_iso: &str) -> Result<Vec<CalendarEvent>, String> {
    let script = format!(
        r#"
        const App = Application('Calendar');
        const rangeStart = new Date('{start}');
        const rangeEnd = new Date('{end}');
        const out = [];
        let cals = [];
        try {{ cals = App.calendars(); }} catch (e) {{ JSON.stringify([]); }}
        const maxCal = Math.min(cals.length, 8);
        for (let ci = 0; ci < maxCal && out.length < 40; ci++) {{
            const cal = cals[ci];
            let list = [];
            try {{
                list = cal.events.whose({{startDate: {{_greaterThan: rangeStart, _lessThan: rangeEnd}}}})();
            }} catch (e) {{ continue; }}
            const maxEv = Math.min(list.length, 15);
            for (let i = 0; i < maxEv && out.length < 40; i++) {{
                const e = list[i];
                let title = '';
                try {{ title = String(e.summary() || ''); }} catch (x) {{ title = '（无标题）'; }}
                let start = '';
                let end = '';
                try {{ start = e.startDate().toISOString(); }} catch (x) {{}}
                try {{ end = e.endDate().toISOString(); }} catch (x) {{}}
                let loc = null;
                try {{ loc = e.location() || null; }} catch (x) {{}}
                let uid = 'local-' + out.length;
                try {{ uid = String(e.uid() || uid); }} catch (x) {{}}
                out.push({{
                    id: uid,
                    title: title,
                    start: start,
                    end: end,
                    meeting_url: null,
                    location: loc,
                    attendees: [],
                    source_id: 'local',
                    sourceLabel: '本机日历',
                    description: null,
                    allDay: false
                }});
            }}
        }}
        JSON.stringify(out);
        "#,
        start = start_iso.replace('\'', ""),
        end = end_iso.replace('\'', ""),
    );
    run_jxa(&script)
}

fn run_jxa(script: &str) -> Result<Vec<CalendarEvent>, String> {
    let mut child = Command::new("osascript")
        .args(["-l", "JavaScript", "-e", script])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("日历查询启动失败: {e}"))?;

    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let mut stdout = String::new();
                let mut stderr = String::new();
                if let Some(mut out) = child.stdout.take() {
                    let _ = out.read_to_string(&mut stdout);
                }
                if let Some(mut err) = child.stderr.take() {
                    let _ = err.read_to_string(&mut stderr);
                }
                if !status.success() {
                    let err = stderr.trim().to_string();
                    if err.is_empty() {
                        return Err("日历查询失败或无权限".into());
                    }
                    return Err(err);
                }
                return parse_events_json(&stdout);
            }
            Ok(None) => {
                if start.elapsed() >= SCRIPT_TIMEOUT {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("日历查询超时（已跳过，本地待办不受影响）".into());
                }
                std::thread::sleep(Duration::from_millis(40));
            }
            Err(e) => {
                let _ = child.kill();
                return Err(format!("日历进程异常: {e}"));
            }
        }
    }
}

pub fn parse_events_json(raw: &str) -> Result<Vec<CalendarEvent>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let json_start = trimmed.find('[').unwrap_or(0);
    let json = &trimmed[json_start..];
    let mut events: Vec<CalendarEvent> =
        serde_json::from_str(json).map_err(|e| format!("解析日历输出失败: {e}"))?;
    for e in &mut events {
        if e.source_id.is_empty() {
            e.source_id = SOURCE_LOCAL.into();
        }
        if e.source_label.is_empty() {
            e.source_label = source_label().into();
        }
    }
    Ok(events)
}

/// 本机写：当前环境 TCC 常失败，返回明确错误（写路径用 fixture/云）
pub fn create_event(_input: EventInput) -> Result<CalendarEvent, String> {
    Err("本机日历写入需系统授权，当前版本请用「本地可写（演示）」或已连接的云日历创建事件".into())
}

pub fn update_event(_id: &str, _input: EventInput) -> Result<CalendarEvent, String> {
    Err("本机日历更新未开放：请用可写源（演示/云）".into())
}

pub fn delete_event(_id: &str) -> Result<(), String> {
    Err("本机日历删除未开放：请用可写源（演示/云）".into())
}

#[cfg(test)]
pub fn clear_cache() {
    if let Ok(mut g) = CACHE.lock() {
        *g = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_empty_and_array() {
        assert!(parse_events_json("").unwrap().is_empty());
        assert!(parse_events_json("[]").unwrap().is_empty());
        let sample = r#"[{"id":"evt-0","title":"站会","start":"2026-01-01T10:00:00.000Z","end":"2026-01-01T10:30:00.000Z","meeting_url":null,"location":null,"attendees":[]}]"#;
        let v = parse_events_json(sample).unwrap();
        assert_eq!(v.len(), 1);
        assert_eq!(v[0].title, "站会");
        assert_eq!(v[0].source_id, SOURCE_LOCAL);
    }

    #[test]
    fn clear_cache_ok() {
        clear_cache();
    }
}
