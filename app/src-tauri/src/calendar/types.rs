//! 统一日历事件与源状态模型。

use serde::{Deserialize, Serialize};

/// 源 id：local | fixture | google | outlook | feishu
pub const SOURCE_LOCAL: &str = "local";
pub const SOURCE_FIXTURE: &str = "fixture";
pub const SOURCE_GOOGLE: &str = "google";
pub const SOURCE_OUTLOOK: &str = "outlook";
pub const SOURCE_FEISHU: &str = "feishu";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct CalendarEvent {
    pub id: String,
    pub title: String,
    pub start: String,
    pub end: String,
    #[serde(default, alias = "meeting_url")]
    pub meeting_url: Option<String>,
    #[serde(default)]
    pub attendees: Vec<String>,
    #[serde(default)]
    pub location: Option<String>,
    /// 来源：local / google / outlook / feishu / fixture
    #[serde(default = "default_source_local", alias = "source_id")]
    pub source_id: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default, alias = "all_day")]
    pub all_day: bool,
    /// 展示用源标签
    #[serde(default, alias = "source_label")]
    pub source_label: String,
}

fn default_source_local() -> String {
    SOURCE_LOCAL.into()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TimeRange {
    /// RFC3339
    pub start: String,
    pub end: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EventInput {
    pub title: String,
    pub start: String,
    pub end: String,
    #[serde(default)]
    pub location: Option<String>,
    #[serde(default)]
    pub meeting_url: Option<String>,
    #[serde(default)]
    pub attendees: Vec<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub all_day: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct SourceCapabilities {
    pub can_list: bool,
    pub can_create: bool,
    pub can_update: bool,
    pub can_delete: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CalendarSourceStatus {
    pub id: String,
    pub label: String,
    pub enabled: bool,
    pub has_credentials: bool,
    pub connected: bool,
    pub capabilities: SourceCapabilities,
    pub last_error: String,
    pub note: String,
}

impl CalendarEvent {
    #[allow(dead_code)]
    pub fn with_source(mut self, id: &str, label: &str) -> Self {
        self.source_id = id.into();
        self.source_label = label.into();
        self
    }
}

/// 解析 `source:id` 或裸 id（默认 source）
pub fn split_event_id(raw: &str, default_source: &str) -> (String, String) {
    if let Some((s, rest)) = raw.split_once(':') {
        if !s.is_empty() && !rest.is_empty() && !s.contains(' ') {
            return (s.to_string(), rest.to_string());
        }
    }
    (default_source.to_string(), raw.to_string())
}

/// 按 start 升序合并多源事件
pub fn merge_and_sort(mut events: Vec<CalendarEvent>) -> Vec<CalendarEvent> {
    events.sort_by(|a, b| a.start.cmp(&b.start).then_with(|| a.id.cmp(&b.id)));
    events
}

/// 过滤 [range.start, range.end) 与事件区间有重叠的项
pub fn filter_overlapping(events: Vec<CalendarEvent>, range: &TimeRange) -> Vec<CalendarEvent> {
    events
        .into_iter()
        .filter(|e| ranges_overlap(&e.start, &e.end, &range.start, &range.end))
        .collect()
}

fn ranges_overlap(a0: &str, a1: &str, b0: &str, b1: &str) -> bool {
    // 字符串 ISO 比较在同格式下可用；非法则保留
    if a0.is_empty() || b0.is_empty() {
        return true;
    }
    a0 < b1 && b0 < a1
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merge_sorts_by_start() {
        let a = CalendarEvent {
            id: "2".into(),
            title: "b".into(),
            start: "2026-07-25T11:00:00Z".into(),
            end: "2026-07-25T12:00:00Z".into(),
            source_id: "fixture".into(),
            ..Default::default()
        };
        let b = CalendarEvent {
            id: "1".into(),
            title: "a".into(),
            start: "2026-07-25T09:00:00Z".into(),
            end: "2026-07-25T10:00:00Z".into(),
            source_id: "google".into(),
            ..Default::default()
        };
        let m = merge_and_sort(vec![a, b]);
        assert_eq!(m[0].title, "a");
        assert_eq!(m[1].title, "b");
    }

    #[test]
    fn split_composite() {
        assert_eq!(
            split_event_id("google:abc", "local"),
            ("google".into(), "abc".into())
        );
        assert_eq!(
            split_event_id("plain", "local"),
            ("local".into(), "plain".into())
        );
    }
}
