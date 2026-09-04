//! Store helpers and shared service utilities.

use crate::domain::{
    build_today_dashboard, AppData, Case, Person, Project, TodayDashboard, WorldProfile,
};
use crate::store::Store;
use uuid::Uuid;

pub fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339()
}

pub fn new_id(prefix: &str) -> String {
    format!("{prefix}-{}", Uuid::new_v4())
}

pub fn with_store<F, T>(f: F) -> Result<T, String>
where
    F: FnOnce(&Store, &mut AppData) -> Result<T, String>,
{
    let store = Store::default_from_env()?;
    let mut data = store.load()?;
    let out = f(&store, &mut data)?;
    store.save(&data)?;
    Ok(out)
}

pub fn get_world() -> Result<WorldProfile, String> {
    let store = Store::default_from_env()?;
    Ok(store.load()?.world)
}

pub fn save_world(world: WorldProfile) -> Result<WorldProfile, String> {
    with_store(|_, data| {
        data.world = world.clone();
        Ok(world)
    })
}

/// LLM user 提示中的语气行；空 tone 不注入。
pub fn tone_preference_line(tone: &str) -> Option<String> {
    let t = tone.trim();
    if t.is_empty() {
        None
    } else {
        Some(format!("语气偏好：{t}"))
    }
}

/// 离线话术按任意非空风格调性加前缀（不锁死结论，仅调口吻）。
pub fn apply_speech_tone(speech: &str, tone: &str) -> String {
    let t = tone.trim();
    if t.is_empty() {
        return speech.to_string();
    }
    match t {
        "温和" => format!("想跟您商量一下：{speech}"),
        "直率" => format!("直接说：{speech}"),
        "毒蛇" => format!("扎心一句：{speech}"),
        "不耐烦" => format!("说重点：{speech}"),
        "阴阳怪气" => format!("挺好的——{speech}"),
        "鸡汤战士" => format!("你行的！{speech}"),
        "律师附体" => format!("先对齐前提：{speech}"),
        "损友" => format!("损你一句再说正事：{speech}"),
        other => format!("【{other}】{speech}"),
    }
}

pub fn list_cases() -> Result<Vec<Case>, String> {
    let store = Store::default_from_env()?;
    Ok(store.load()?.cases)
}

pub fn get_case(id: &str) -> Result<Case, String> {
    let store = Store::default_from_env()?;
    store
        .load()?
        .cases
        .into_iter()
        .find(|c| c.id == id)
        .ok_or_else(|| format!("case not found: {id}"))
}

pub fn upsert_case(case: Case) -> Result<Case, String> {
    with_store(|_, data| {
        if let Some(slot) = data.cases.iter_mut().find(|c| c.id == case.id) {
            *slot = case.clone();
        } else {
            data.cases.push(case.clone());
        }
        Ok(case)
    })
}

pub fn list_persons() -> Result<Vec<Person>, String> {
    Ok(Store::default_from_env()?.load()?.persons)
}

pub fn list_projects() -> Result<Vec<Project>, String> {
    Ok(Store::default_from_env()?.load()?.projects)
}

pub fn list_ideas() -> Result<Vec<crate::domain::Idea>, String> {
    Ok(Store::default_from_env()?.load()?.ideas)
}

pub fn get_today_dashboard() -> Result<TodayDashboard, String> {
    let data = Store::default_from_env()?.load()?;
    Ok(build_today_dashboard(
        &data.cases,
        &data.ideas,
        &data.projects,
        3,
    ))
}

pub(crate) fn clip_chars(s: &str, n: usize) -> String {
    let t = s.trim();
    if t.chars().count() <= n {
        t.to_string()
    } else {
        let head: String = t.chars().take(n).collect();
        format!("{head}…")
    }
}

pub(crate) fn shorten_err(e: &str) -> String {
    let line = e.lines().next().unwrap_or(e);
    let t: String = line.chars().take(160).collect();
    if line.chars().count() > 160 {
        format!("{t}…")
    } else {
        t
    }
}

