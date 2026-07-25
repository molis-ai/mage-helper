//! 进程内可写日历源：单测与无云凭证时的 CRUD 真路径。

use super::types::{
    CalendarEvent, EventInput, SourceCapabilities, SOURCE_FIXTURE,
};
use std::sync::Mutex;
use uuid::Uuid;

static STORE: Mutex<Vec<CalendarEvent>> = Mutex::new(Vec::new());

/// 单测串行化（进程内全局 store）
#[cfg(test)]
pub fn test_lock() -> std::sync::MutexGuard<'static, ()> {
    static LOCK: Mutex<()> = Mutex::new(());
    LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn source_label() -> &'static str {
    "本地可写（演示）"
}

pub fn capabilities() -> SourceCapabilities {
    SourceCapabilities {
        can_list: true,
        can_create: true,
        can_update: true,
        can_delete: true,
    }
}

#[cfg(test)]
pub fn clear() {
    if let Ok(mut g) = STORE.lock() {
        g.clear();
    }
}

pub fn list_all() -> Result<Vec<CalendarEvent>, String> {
    let g = STORE.lock().map_err(|_| "fixture 锁异常".to_string())?;
    Ok(g.clone())
}

#[allow(dead_code)]
pub fn get(id: &str) -> Result<CalendarEvent, String> {
    let g = STORE.lock().map_err(|_| "fixture 锁异常".to_string())?;
    g.iter()
        .find(|e| e.id == id)
        .cloned()
        .ok_or_else(|| format!("fixture 事件不存在: {id}"))
}

pub fn create(input: EventInput) -> Result<CalendarEvent, String> {
    let mut g = STORE.lock().map_err(|_| "fixture 锁异常".to_string())?;
    let ev = CalendarEvent {
        id: format!("fix-{}", Uuid::new_v4()),
        title: input.title.trim().to_string(),
        start: input.start,
        end: input.end,
        meeting_url: input.meeting_url,
        attendees: input.attendees,
        location: input.location,
        source_id: SOURCE_FIXTURE.into(),
        description: input.description,
        all_day: input.all_day,
        source_label: source_label().into(),
    };
    if ev.title.is_empty() {
        return Err("标题不能为空".into());
    }
    g.push(ev.clone());
    Ok(ev)
}

pub fn update(id: &str, input: EventInput) -> Result<CalendarEvent, String> {
    let mut g = STORE.lock().map_err(|_| "fixture 锁异常".to_string())?;
    let pos = g
        .iter()
        .position(|e| e.id == id)
        .ok_or_else(|| format!("fixture 事件不存在: {id}"))?;
    if input.title.trim().is_empty() {
        return Err("标题不能为空".into());
    }
    g[pos].title = input.title.trim().to_string();
    g[pos].start = input.start;
    g[pos].end = input.end;
    g[pos].location = input.location;
    g[pos].meeting_url = input.meeting_url;
    g[pos].attendees = input.attendees;
    g[pos].description = input.description;
    g[pos].all_day = input.all_day;
    g[pos].source_label = source_label().into();
    Ok(g[pos].clone())
}

pub fn delete(id: &str) -> Result<(), String> {
    let mut g = STORE.lock().map_err(|_| "fixture 锁异常".to_string())?;
    let before = g.len();
    g.retain(|e| e.id != id);
    if g.len() == before {
        return Err(format!("fixture 事件不存在: {id}"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crud_roundtrip() {
        let _g = test_lock();
        clear();
        let created = create(EventInput {
            title: "Fixture 会".into(),
            start: "2026-07-25T10:00:00Z".into(),
            end: "2026-07-25T11:00:00Z".into(),
            location: Some("A".into()),
            meeting_url: None,
            attendees: vec!["我".into()],
            description: Some("desc".into()),
            all_day: false,
        })
        .unwrap();
        assert!(created.id.starts_with("fix-"));
        let listed = list_all().unwrap();
        assert_eq!(listed.len(), 1);
        let upd = update(
            &created.id,
            EventInput {
                title: "改名会".into(),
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
        assert_eq!(upd.title, "改名会");
        delete(&created.id).unwrap();
        assert!(list_all().unwrap().is_empty());
    }
}
