use serde::{Deserialize, Serialize};
use std::io::Read;
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[derive(Serialize, Deserialize, Clone)]
pub struct CalendarEvent {
    pub id: String,
    pub title: String,
    pub start: String,
    pub end: String,
    pub meeting_url: Option<String>,
    pub attendees: Vec<String>,
    pub location: Option<String>,
}

struct CacheEntry {
    at: Instant,
    minutes: i64,
    events: Vec<CalendarEvent>,
}

static CACHE: Mutex<Option<CacheEntry>> = Mutex::new(None);
/// 单飞：避免连续点「今天」叠多个 osascript
static FETCH_LOCK: Mutex<()> = Mutex::new(());

const CACHE_TTL: Duration = Duration::from_secs(120);
const SCRIPT_TIMEOUT: Duration = Duration::from_millis(2800);

/// 读取未来 N 分钟内的日历事件。
/// 短超时杀进程 + 内存缓存 + 单飞，避免每次进「今天」卡死。
pub fn upcoming_events(minutes_ahead: i64) -> Result<Vec<CalendarEvent>, String> {
    let minutes_ahead = minutes_ahead.clamp(30, 60 * 12);

    if let Ok(guard) = CACHE.lock() {
        if let Some(ref c) = *guard {
            if c.minutes == minutes_ahead && c.at.elapsed() < CACHE_TTL {
                return Ok(c.events.clone());
            }
        }
    }

    // 单飞：别人正在查则等其结束，再读缓存/结果
    let _flight = FETCH_LOCK
        .lock()
        .map_err(|_| "日历锁异常".to_string())?;

    // 双检
    if let Ok(guard) = CACHE.lock() {
        if let Some(ref c) = *guard {
            if c.minutes == minutes_ahead && c.at.elapsed() < CACHE_TTL {
                return Ok(c.events.clone());
            }
        }
    }

    match fetch_events_kill_on_timeout(minutes_ahead) {
        Ok(events) => {
            if let Ok(mut guard) = CACHE.lock() {
                *guard = Some(CacheEntry {
                    at: Instant::now(),
                    minutes: minutes_ahead,
                    events: events.clone(),
                });
            }
            Ok(events)
        }
        Err(e) => {
            if let Ok(guard) = CACHE.lock() {
                if let Some(ref c) = *guard {
                    if c.minutes == minutes_ahead {
                        return Ok(c.events.clone());
                    }
                }
            }
            Err(e)
        }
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
        for (let ci = 0; ci < maxCal && out.length < 10; ci++) {{
            const cal = cals[ci];
            let list = [];
            try {{
                list = cal.events.whose({{startDate: {{_greaterThan: now, _lessThan: later}}}})();
            }} catch (e) {{ continue; }}
            const maxEv = Math.min(list.length, 5);
            for (let i = 0; i < maxEv && out.length < 10; i++) {{
                const e = list[i];
                let title = '';
                try {{ title = String(e.summary() || ''); }} catch (x) {{ title = '（无标题）'; }}
                let start = '';
                let end = '';
                try {{ start = e.startDate().toISOString(); }} catch (x) {{}}
                try {{ end = e.endDate().toISOString(); }} catch (x) {{}}
                let loc = null;
                try {{ loc = e.location() || null; }} catch (x) {{}}
                out.push({{
                    id: 'evt-' + out.length,
                    title: title,
                    start: start,
                    end: end,
                    meeting_url: null,
                    location: loc,
                    attendees: []
                }});
            }}
        }}
        JSON.stringify(out);
        "#,
        minutes = minutes_ahead
    );

    let mut child = Command::new("osascript")
        .args(["-l", "JavaScript", "-e", &script])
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

fn parse_events_json(raw: &str) -> Result<Vec<CalendarEvent>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let json_start = trimmed.find('[').unwrap_or(0);
    let json = &trimmed[json_start..];
    serde_json::from_str::<Vec<CalendarEvent>>(json)
        .map_err(|e| format!("解析日历输出失败: {e}"))
}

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
    }

    #[test]
    fn clear_cache_ok() {
        clear_cache();
    }
}
