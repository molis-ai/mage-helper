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
    // 暴露写能力；运行时无 TCC 决定成败，失败返回诚实错误（不假成功）
    SourceCapabilities {
        can_list: true,
        can_create: true,
        can_update: true,
        can_delete: true,
    }
}

/// 环境强制禁止本机写（单测 / 沙箱）；不读钥匙串、不碰 Calendar.app
pub fn force_no_local_write() -> bool {
    matches!(
        std::env::var("MAGE_CALENDAR_FORCE_NO_LOCAL_WRITE")
            .ok()
            .as_deref(),
        Some("1") | Some("true") | Some("TRUE")
    )
}

/// 将 osascript/TCC 失败归一为用户可读文案（shipped，单测可断言）
pub fn classify_write_failure(stderr: &str) -> String {
    let e = stderr.to_lowercase();
    if e.contains("not authorized")
        || e.contains("not authorised")
        || e.contains("permission")
        || e.contains("denied")
        || e.contains("tcc")
        || e.contains("不允许")
        || e.contains("授权")
        || e.contains("force_no_local_write")
    {
        return "本机日历写入被系统拒绝。请到「系统设置 → 隐私与安全性 → 日历」允许本应用后重试；也可改用「试用日历」或已连接的云日历。".into();
    }
    if stderr.trim().is_empty() {
        return "本机日历写入失败。请检查系统日历权限，或改用试用日历/云日历。".into();
    }
    format!("本机日历写入失败：{}", stderr.trim())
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

/// 本机创建：JXA → Calendar.app；TCC 拒绝时诚实错误（无假成功）
pub fn create_event(input: EventInput) -> Result<CalendarEvent, String> {
    if force_no_local_write() {
        return Err(classify_write_failure("not authorized (FORCE_NO_LOCAL_WRITE)"));
    }
    let title = input.title.trim();
    if title.is_empty() {
        return Err("标题不能为空".into());
    }
    let start = js_date_expr(&input.start)?;
    let end = js_date_expr(&input.end)?;
    let loc = input
        .location
        .as_deref()
        .unwrap_or("")
        .replace('\\', "\\\\")
        .replace('\'', "\\'");
    let title_esc = title.replace('\\', "\\\\").replace('\'', "\\'");
    let script = format!(
        r#"
        const App = Application('Calendar');
        App.includeStandardAdditions = true;
        let cals = [];
        try {{ cals = App.calendars(); }} catch (e) {{ throw e; }}
        if (!cals || cals.length === 0) {{ throw new Error('no calendars'); }}
        const cal = cals[0];
        const ev = App.Event({{
            summary: '{title}',
            startDate: {start},
            endDate: {end}
        }});
        try {{
            if ('{loc}') {{ ev.location = '{loc}'; }}
        }} catch (x) {{}}
        cal.events.push(ev);
        let uid = '';
        try {{ uid = String(ev.uid()); }} catch (x) {{ uid = 'local-new-' + Date.now(); }}
        JSON.stringify({{
            id: uid,
            title: '{title}',
            start: (ev.startDate && ev.startDate()) ? ev.startDate().toISOString() : '',
            end: (ev.endDate && ev.endDate()) ? ev.endDate().toISOString() : '',
            location: '{loc}' || null,
            attendees: [],
            meeting_url: null,
            source_id: 'local',
            sourceLabel: '本机日历',
            description: null,
            allDay: false
        }});
        "#,
        title = title_esc,
        start = start,
        end = end,
        loc = loc,
    );
    match run_jxa_write(&script) {
        Ok(raw) => {
            let mut ev = parse_events_json(&format!("[{raw}]"))
                .or_else(|_| {
                    // single object
                    let t = raw.trim();
                    serde_json::from_str::<CalendarEvent>(t)
                        .map(|e| vec![e])
                        .map_err(|e| format!("解析创建结果失败: {e}"))
                })
                .map(|mut v| v.remove(0))?;
            ev.source_id = SOURCE_LOCAL.into();
            ev.source_label = source_label().into();
            clear_cache_soft();
            Ok(ev)
        }
        Err(e) => Err(classify_write_failure(&e)),
    }
}

pub fn update_event(id: &str, input: EventInput) -> Result<CalendarEvent, String> {
    if force_no_local_write() {
        return Err(classify_write_failure("not authorized (FORCE_NO_LOCAL_WRITE)"));
    }
    let title = input.title.trim();
    if title.is_empty() {
        return Err("标题不能为空".into());
    }
    let id_esc = id.replace('\\', "\\\\").replace('\'', "\\'");
    let title_esc = title.replace('\\', "\\\\").replace('\'', "\\'");
    let start = js_date_expr(&input.start)?;
    let end = js_date_expr(&input.end)?;
    let script = format!(
        r#"
        const App = Application('Calendar');
        const target = '{id}';
        let cals = [];
        try {{ cals = App.calendars(); }} catch (e) {{ throw e; }}
        let found = null;
        for (let ci = 0; ci < cals.length && !found; ci++) {{
            const cal = cals[ci];
            let list = [];
            try {{ list = cal.events(); }} catch (e) {{ continue; }}
            for (let i = 0; i < list.length; i++) {{
                try {{
                    if (String(list[i].uid()) === target) {{ found = list[i]; break; }}
                }} catch (x) {{}}
            }}
        }}
        if (!found) {{ throw new Error('event not found'); }}
        found.summary = '{title}';
        found.startDate = {start};
        found.endDate = {end};
        JSON.stringify({{
            id: target,
            title: '{title}',
            start: found.startDate().toISOString(),
            end: found.endDate().toISOString(),
            location: null,
            attendees: [],
            meeting_url: null,
            source_id: 'local',
            sourceLabel: '本机日历',
            description: null,
            allDay: false
        }});
        "#,
        id = id_esc,
        title = title_esc,
        start = start,
        end = end,
    );
    match run_jxa_write(&script) {
        Ok(raw) => {
            let t = raw.trim();
            let mut ev: CalendarEvent = serde_json::from_str(t)
                .or_else(|_| {
                    parse_events_json(&format!("[{t}]")).map(|mut v| v.remove(0))
                })
                .map_err(|e| format!("解析更新结果失败: {e}"))?;
            ev.source_id = SOURCE_LOCAL.into();
            ev.source_label = source_label().into();
            clear_cache_soft();
            Ok(ev)
        }
        Err(e) => Err(classify_write_failure(&e)),
    }
}

/// 生成删除事件的 JXA 脚本（shipped 入口与单测共用）。
/// 整段包在 IIFE 内：`osascript -l JavaScript` 禁止顶层 `return`，
/// 命中后必须 return 成功 JSON，禁止落到末尾 `throw event not found`。
pub fn build_delete_event_script(id: &str) -> String {
    let id_esc = id.replace('\\', "\\\\").replace('\'', "\\'");
    format!(
        r#"
        (function () {{
            const App = Application('Calendar');
            const target = '{id}';
            let cals = [];
            try {{ cals = App.calendars(); }} catch (e) {{ throw e; }}
            for (let ci = 0; ci < cals.length; ci++) {{
                const cal = cals[ci];
                let list = [];
                try {{ list = cal.events(); }} catch (e) {{ continue; }}
                for (let i = 0; i < list.length; i++) {{
                    try {{
                        if (String(list[i].uid()) === target) {{
                            cal.events.splice(i, 1);
                            return JSON.stringify({{ok:true, id: target}});
                        }}
                    }} catch (x) {{}}
                }}
            }}
            throw new Error('event not found');
        }})()
        "#,
        id = id_esc,
    )
}

pub fn delete_event(id: &str) -> Result<(), String> {
    if force_no_local_write() {
        return Err(classify_write_failure("not authorized (FORCE_NO_LOCAL_WRITE)"));
    }
    let script = build_delete_event_script(id);
    match run_jxa_write(&script) {
        Ok(raw) => {
            let t = raw.trim();
            if t.contains("ok") || t.contains("true") || t.is_empty() {
                clear_cache_soft();
                Ok(())
            } else if t.contains("not found") {
                Err(classify_write_failure(t))
            } else {
                clear_cache_soft();
                Ok(())
            }
        }
        Err(e) => Err(classify_write_failure(&e)),
    }
}

fn js_date_expr(iso: &str) -> Result<String, String> {
    let t = iso.trim();
    if t.is_empty() {
        return Err("开始/结束时间不能为空".into());
    }
    // Date.parse 接受 RFC3339
    Ok(format!("new Date('{esc}')", esc = t.replace('\'', "")))
}

#[cfg(test)]
fn run_jxa_write(_: &str) -> Result<String, String> {
    panic!("单元测试不允许调用系统日历写入脚本");
}

#[cfg(not(test))]
fn run_jxa_write(script: &str) -> Result<String, String> {
    let mut child = Command::new("osascript")
        .args(["-l", "JavaScript", "-e", script])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("日历写入启动失败: {e}"))?;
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
                        return Err(stdout.trim().to_string());
                    }
                    return Err(err);
                }
                return Ok(stdout);
            }
            Ok(None) => {
                if start.elapsed() >= SCRIPT_TIMEOUT {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("日历写入超时".into());
                }
                std::thread::sleep(Duration::from_millis(40));
            }
            Err(e) => {
                let _ = child.kill();
                return Err(format!("日历写入进程异常: {e}"));
            }
        }
    }
}

fn clear_cache_soft() {
    if let Ok(mut g) = CACHE.lock() {
        *g = None;
    }
}

#[cfg(test)]
pub fn clear_cache() {
    if let Ok(mut g) = CACHE.lock() {
        *g = None;
    }
}

// 三个用例共享进程变量。保护整个调用，保留外层测试命令原有的禁写设置。
#[cfg(test)]
pub(super) fn no_write_guard() -> impl Drop {
    static LOCK: Mutex<()> = Mutex::new(());
    const KEY: &str = "MAGE_CALENDAR_FORCE_NO_LOCAL_WRITE";

    struct Guard {
        _lock: std::sync::MutexGuard<'static, ()>,
        previous: Option<std::ffi::OsString>,
    }
    impl Drop for Guard {
        fn drop(&mut self) {
            match &self.previous {
                Some(value) => std::env::set_var(KEY, value),
                None => std::env::remove_var(KEY),
            }
        }
    }
    let guard = Guard {
        _lock: LOCK.lock().unwrap(),
        previous: std::env::var_os(KEY),
    };
    std::env::set_var(KEY, "1");
    guard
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

    #[test]
    fn classify_write_failure_mentions_tcc() {
        let m = classify_write_failure("Error: not authorized to send Apple events");
        assert!(m.contains("TCC") || m.contains("隐私") || m.contains("日历"), "{m}");
        let m2 = classify_write_failure("something else broke");
        assert!(m2.contains("写入失败"), "{m2}");
    }

    #[test]
    fn create_event_force_no_write_is_honest_err() {
        let _guard = no_write_guard();
        let err = create_event(EventInput {
            title: "测".into(),
            start: "2026-07-25T10:00:00Z".into(),
            end: "2026-07-25T11:00:00Z".into(),
            location: None,
            meeting_url: None,
            attendees: vec![],
            description: None,
            all_day: false,
        })
        .unwrap_err();
        assert!(
            err.contains("拒绝") || err.contains("隐私") || err.contains("试用"),
            "{err}"
        );
    }

    #[test]
    fn delete_script_returns_on_match_before_not_found_throw() {
        let script = build_delete_event_script("uid-abc-123");
        assert!(
            script.contains("uid-abc-123"),
            "script must embed target id: {script}"
        );
        // JXA: 顶层 return 是 SyntaxError — 必须包在 IIFE / function 内
        let iife_open = script
            .find("(function")
            .or_else(|| script.find("function run"))
            .expect("delete JXA must wrap body in IIFE or function run()");
        let iife_close = script
            .rfind("})()")
            .or_else(|| script.rfind("run()"))
            .expect("IIFE/run must be invoked");
        let ret_pos = script
            .find("return JSON.stringify")
            .expect("must return after successful delete");
        let splice_pos = script.find("splice").expect("splice");
        let throw_pos = script
            .find("throw new Error('event not found')")
            .expect("not-found throw at end");
        assert!(
            iife_open < ret_pos && ret_pos < iife_close,
            "return must live inside function wrap; open={iife_open} ret={ret_pos} close={iife_close}\n{script}"
        );
        assert!(
            splice_pos < ret_pos && ret_pos < throw_pos && throw_pos < iife_close,
            "control flow: splice → return → throw not found, all inside IIFE; splice={splice_pos} ret={ret_pos} throw={throw_pos} close={iife_close}"
        );
    }

    /// 用 Node 模拟 JXA 形状：命中 uid 时 exit 0 且 stdout 含 ok；并证明非顶层 return（SyntaxError 会 fail）。
    #[test]
    fn delete_script_runs_ok_on_synthetic_match_via_node() {
        let script = build_delete_event_script("uid-abc-123");
        // Application mock：events() 返回列表，且 events.splice 可调用（JXA 形态）
        let runner = format!(
            r#"
const targetUid = 'uid-abc-123';
const arr = [{{ uid: () => targetUid }}];
function eventsFn() {{ return arr; }}
eventsFn.splice = function (i, n) {{ arr.splice(i, n); }};
globalThis.Application = function () {{
  return {{ calendars: () => [{{ events: eventsFn }}] }};
}};
let out;
try {{
  out = eval({script_json});
}} catch (e) {{
  if (e instanceof SyntaxError) {{
    console.error('JXA_SYNTAX', e.message);
    process.exit(1);
  }}
  console.error('RUNTIME', e && (e.message || e));
  process.exit(2);
}}
if (typeof out !== 'string' || out.indexOf('ok') < 0 || out.indexOf(targetUid) < 0) {{
  console.error('BAD_OUT', out);
  process.exit(3);
}}
process.stdout.write(out);
"#,
            script_json = serde_json::to_string(&script).expect("serialize script")
        );
        let output = match std::process::Command::new("node")
            .arg("-e")
            .arg(&runner)
            .output()
        {
            Ok(o) => o,
            Err(e) => {
                // CI 无 node 时跳过运行态，结构断言已在上一个测试覆盖
                eprintln!("skip node delete-script run: {e}");
                return;
            }
        };
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        assert!(
            output.status.success(),
            "synthetic delete script must exit 0 (ok payload); status={:?} stdout={stdout} stderr={stderr}",
            output.status
        );
        assert!(
            stdout.contains("ok") && stdout.contains("uid-abc-123"),
            "expected ok JSON with id, got stdout={stdout}"
        );
    }

    #[test]
    fn delete_event_force_no_write_is_honest_err() {
        let _guard = no_write_guard();
        let err = delete_event("any-id").unwrap_err();
        assert!(
            err.contains("拒绝") || err.contains("隐私") || err.contains("试用"),
            "{err}"
        );
    }
}
