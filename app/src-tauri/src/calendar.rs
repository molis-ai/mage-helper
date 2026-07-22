use serde::{Deserialize, Serialize};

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

/// 读取未来 N 分钟内的日历事件。
/// M0 用 osascript (JXA) 调 Calendar.app 读取，避免 eventkit crate 的 Swift 运行时依赖问题。
/// 首次会触发自动化权限（控制 Calendar.app）——在系统设置 > 隐私 > 自动化中允许。
pub fn upcoming_events(minutes_ahead: i64) -> Result<Vec<CalendarEvent>, String> {
    let script = format!(
        r#"
        const App = Application('Calendar');
        const now = new Date();
        const later = new Date(now.getTime() + {minutes} * 60000);
        const out = [];
        const cals = App.calendars();
        for (const cal of cals) {{
            let list = [];
            try {{ list = cal.events.whose({{startDate: {{_greaterThan: now, _lessThan: later}}}})(); }} catch (e) {{ continue; }}
            for (const e of list) {{
                let url = null;
                try {{ const u = e.url(); if (u) url = String(u); }} catch (x) {{}}
                let loc = null;
                try {{ loc = e.location(); }} catch (x) {{}}
                let atts = [];
                try {{ atts = (e.attendees() || []).map(function(a) {{ try {{ return a.name(); }} catch (x) {{ return null; }} }}).filter(Boolean); }} catch (x) {{}}
                out.push({{
                    id: 'evt-' + out.length,
                    title: e.summary(),
                    start: e.startDate().toISOString(),
                    end: e.endDate().toISOString(),
                    meeting_url: url,
                    location: loc,
                    attendees: atts
                }});
            }}
        }}
        JSON.stringify(out);
        "#,
        minutes = minutes_ahead
    );
    let out = std::process::Command::new("osascript")
        .args(["-l", "JavaScript", "-e", &script])
        .output()
        .map_err(|e| format!("osascript 调用失败: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let raw = String::from_utf8_lossy(&out.stdout);
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    serde_json::from_str::<Vec<CalendarEvent>>(trimmed)
        .map_err(|e| format!("解析日历输出失败: {e}"))
}
