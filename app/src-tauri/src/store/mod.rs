//! Local persistence：优先 SQLite，兼容 JSON 迁移。

mod sqlite_store;

use crate::domain::AppData;
use std::fs;
use std::path::PathBuf;

const DATA_FILE: &str = "mage_data.json";

#[allow(unused_imports)]
pub use sqlite_store::{db_path, json_path, load_sqlite, migrate_json_to_sqlite, save_sqlite};

#[derive(Clone, Debug)]
pub struct Store {
    root: PathBuf,
}

impl Store {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    /// Prefer `MAGE_HELPER_DATA_DIR`, else platform app data dir / mage-helper.
    pub fn default_from_env() -> Result<Self, String> {
        if let Ok(dir) = std::env::var("MAGE_HELPER_DATA_DIR") {
            return Ok(Self::new(dir));
        }
        let base = dirs_path()?;
        Ok(Self::new(base.join("mage-helper")))
    }

    pub fn data_path(&self) -> PathBuf {
        self.root.join(DATA_FILE)
    }

    pub fn ensure_dir(&self) -> Result<(), String> {
        fs::create_dir_all(&self.root).map_err(|e| format!("create data dir: {e}"))
    }

    pub fn load(&self) -> Result<AppData, String> {
        self.ensure_dir()?;
        // 1) SQLite 优先
        if let Some(data) = sqlite_store::load_sqlite(&self.root)? {
            return Ok(data);
        }
        // 2) 尝试 JSON → SQLite 迁移
        if sqlite_store::migrate_json_to_sqlite(&self.root)? {
            if let Some(data) = sqlite_store::load_sqlite(&self.root)? {
                return Ok(data);
            }
        }
        // 3) 纯 JSON（迁移失败或仅有 JSON 读路径）
        let path = self.data_path();
        if !path.exists() {
            return Ok(AppData::default().with_default_ideas());
        }
        let raw = fs::read_to_string(&path).map_err(|e| format!("read data: {e}"))?;
        if raw.trim().is_empty() {
            return Ok(AppData::default().with_default_ideas());
        }
        let mut data: AppData =
            serde_json::from_str(&raw).map_err(|e| format!("parse data: {e}"))?;
        if data.ideas.is_empty() {
            data.ideas = crate::domain::default_ideas();
        } else {
            merge_idea_tags_from_defaults(&mut data.ideas);
            crate::domain::merge_missing_default_ideas(&mut data.ideas);
        }
        Ok(data)
    }

    pub fn save(&self, data: &AppData) -> Result<(), String> {
        // 同一份序列化结果先提交主存，再原子替换兼容备份。
        let raw = serde_json::to_string(data).map_err(|e| format!("serialize: {e}"))?;
        sqlite_store::save_serialized(&self.root, &raw)?;
        // 兼容备份 JSON（双写，便于回滚/调试）
        let path = self.data_path();
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, raw).map_err(|e| format!("write tmp: {e}"))?;
        fs::rename(&tmp, &path).map_err(|e| format!("rename data: {e}"))?;
        Ok(())
    }
}

pub(crate) fn merge_idea_tags_from_defaults(ideas: &mut [crate::domain::Idea]) {
    let defaults = crate::domain::idea_defaults();
    for idea in ideas.iter_mut() {
        if !idea.who_tags.is_empty() || !idea.what_tags.is_empty() || !idea.situation_tags.is_empty()
        {
            continue;
        }
        if let Some(d) = defaults.iter().find(|d| d.id == idea.id) {
            idea.who_tags = d.who_tags.clone();
            idea.what_tags = d.what_tags.clone();
            idea.situation_tags = d.situation_tags.clone();
        }
    }
}

fn dirs_path() -> Result<PathBuf, String> {
    // Avoid extra crate: macOS ~/Library/Application Support
    if let Some(home) = std::env::var_os("HOME") {
        #[cfg(target_os = "macos")]
        {
            return Ok(PathBuf::from(home).join("Library/Application Support"));
        }
        #[cfg(target_os = "linux")]
        {
            return Ok(PathBuf::from(home).join(".local/share"));
        }
        #[cfg(target_os = "windows")]
        {
            if let Some(ad) = std::env::var_os("APPDATA") {
                return Ok(PathBuf::from(ad));
            }
            return Ok(PathBuf::from(home).join("AppData/Roaming"));
        }
        #[allow(unreachable_code)]
        Ok(PathBuf::from(home).join(".mage-helper-data"))
    } else {
        Err("HOME not set; set MAGE_HELPER_DATA_DIR".into())
    }
}

/// 测试用：串行化所有改 `MAGE_HELPER_DATA_DIR` 的用例，避免并行互删目录。
#[cfg(test)]
pub mod test_env {
    use std::sync::{Mutex, MutexGuard};
    use uuid::Uuid;

    static LOCK: Mutex<()> = Mutex::new(());

    pub fn with_temp_data_dir<F: FnOnce()>(f: F) {
        let _g: MutexGuard<()> = LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let dir = std::env::temp_dir().join(format!("mage-test-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::env::set_var("MAGE_HELPER_DATA_DIR", &dir);
        std::env::set_var("MAGE_HELPER_FORCE_OFFLINE", "1");
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(f));
        std::env::remove_var("MAGE_HELPER_DATA_DIR");
        std::env::remove_var("MAGE_HELPER_FORCE_OFFLINE");
        let _ = std::fs::remove_dir_all(&dir);
        if let Err(p) = result {
            std::panic::resume_unwind(p);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::{new_draft, CaseStatus, WorldProfile};

    #[test]
    fn save_load_world_and_case_roundtrip() {
        let dir = std::env::temp_dir().join(format!("mage-store-test-{}", uuid::Uuid::new_v4()));
        let store = Store::new(&dir);
        let mut data = AppData::default().with_default_ideas();
        data.world = WorldProfile::complete(
            "工程师".into(),
            "互联网".into(),
            vec!["老板".into()],
            "2026-01-01T00:00:00Z",
        );
        let mut c = new_draft("case-1", "要加班", "2026-01-01T00:00:00Z");
        c.status = CaseStatus::NeedAction;
        c.goal = "保住周末".into();
        data.cases.push(c);
        store.save(&data).unwrap();

        let backup = fs::read(store.data_path()).unwrap();
        let loaded = store.load().unwrap();
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&backup).unwrap(),
            serde_json::to_value(&loaded).unwrap()
        );
        assert_eq!(loaded.world.who, "工程师");
        assert_eq!(loaded.world.where_, "互联网");
        assert_eq!(loaded.cases.len(), 1);
        assert_eq!(loaded.cases[0].id, "case-1");
        assert_eq!(loaded.cases[0].status, CaseStatus::NeedAction);
        assert_eq!(loaded.cases[0].goal, "保住周末");
        assert!(!loaded.ideas.is_empty());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn load_missing_returns_defaults() {
        let dir = std::env::temp_dir().join(format!("mage-store-empty-{}", uuid::Uuid::new_v4()));
        let store = Store::new(&dir);
        let data = store.load().unwrap();
        assert!(data.cases.is_empty());
        assert!(!data.world.is_onboarding_done());
        let _ = fs::remove_dir_all(&dir);
    }
}
