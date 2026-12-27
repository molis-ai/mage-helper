//! SQLite 持久化：整包 AppData JSON 存于单表，支持从 mage_data.json 迁移。

use crate::domain::AppData;
use rusqlite::{params, Connection};
use std::path::{Path, PathBuf};

const DB_FILE: &str = "mage_data.sqlite";
const JSON_FILE: &str = "mage_data.json";

pub fn db_path(root: &Path) -> PathBuf {
    root.join(DB_FILE)
}

pub fn json_path(root: &Path) -> PathBuf {
    root.join(JSON_FILE)
}

fn open_db(path: &Path) -> Result<Connection, String> {
    let conn = Connection::open(path).map_err(|e| format!("open sqlite: {e}"))?;
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS app_blob (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            json TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );",
    )
    .map_err(|e| format!("sqlite schema: {e}"))?;
    Ok(conn)
}

/// 从 SQLite 读；无行则 Ok(None)
pub fn load_sqlite(root: &Path) -> Result<Option<AppData>, String> {
    let path = db_path(root);
    if !path.exists() {
        return Ok(None);
    }
    let conn = open_db(&path)?;
    let mut stmt = conn
        .prepare("SELECT json FROM app_blob WHERE id = 1")
        .map_err(|e| format!("sqlite prepare: {e}"))?;
    let mut rows = stmt
        .query([])
        .map_err(|e| format!("sqlite query: {e}"))?;
    if let Some(row) = rows.next().map_err(|e| format!("sqlite row: {e}"))? {
        let raw = row.get_ref(0).map_err(|e| format!("sqlite get: {e}"))?;
        let raw = raw.as_str().map_err(|e| format!("sqlite text: {e}"))?;
        let mut data: AppData =
            serde_json::from_str(raw).map_err(|e| format!("parse sqlite json: {e}"))?;
        if data.ideas.is_empty() {
            data.ideas = crate::domain::default_ideas();
        } else {
            super::merge_idea_tags_from_defaults(&mut data.ideas);
            crate::domain::merge_missing_default_ideas(&mut data.ideas);
        }
        return Ok(Some(data));
    }
    Ok(None)
}

pub fn save_sqlite(root: &Path, data: &AppData) -> Result<(), String> {
    let raw = serde_json::to_string(data).map_err(|e| format!("serialize: {e}"))?;
    save_serialized(root, &raw)
}

pub(super) fn save_serialized(root: &Path, raw: &str) -> Result<(), String> {
    std::fs::create_dir_all(root).map_err(|e| format!("create data dir: {e}"))?;
    let path = db_path(root);
    let conn = open_db(&path)?;
    let now = chrono::Utc::now().to_rfc3339();
    conn.execute(
        "INSERT INTO app_blob (id, json, updated_at) VALUES (1, ?1, ?2)
         ON CONFLICT(id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at",
        params![raw, now],
    )
    .map_err(|e| format!("sqlite write: {e}"))?;
    Ok(())
}

/// 若有 JSON 且无 SQLite（或 SQLite 空），导入后写入 SQLite。返回是否做了迁移。
pub fn migrate_json_to_sqlite(root: &Path) -> Result<bool, String> {
    if load_sqlite(root)?.is_some() {
        return Ok(false);
    }
    let jp = json_path(root);
    if !jp.exists() {
        return Ok(false);
    }
    let raw = std::fs::read_to_string(&jp).map_err(|e| format!("read json: {e}"))?;
    if raw.trim().is_empty() {
        return Ok(false);
    }
    let mut data: AppData =
        serde_json::from_str(&raw).map_err(|e| format!("parse json migrate: {e}"))?;
    if data.ideas.is_empty() {
        data.ideas = crate::domain::default_ideas();
    } else {
        super::merge_idea_tags_from_defaults(&mut data.ideas);
    }
    save_sqlite(root, &data)?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::{CaseStatus, new_draft};
    use uuid::Uuid;

    #[test]
    fn sqlite_roundtrip_and_json_migrate() {
        let dir = std::env::temp_dir().join(format!("mage-sqlite-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();

        // 先写旧 JSON
        let mut data = AppData::default().with_default_ideas();
        let c = new_draft("case-sql-1", "sqlite 迁移测", "t0");
        assert_eq!(c.status, CaseStatus::Draft);
        data.cases.push(c);
        let jp = json_path(&dir);
        std::fs::write(&jp, serde_json::to_string_pretty(&data).unwrap()).unwrap();

        assert!(migrate_json_to_sqlite(&dir).unwrap());
        assert!(db_path(&dir).exists());

        let loaded = load_sqlite(&dir).unwrap().expect("sqlite data");
        assert_eq!(loaded.cases.len(), 1);
        assert_eq!(loaded.cases[0].id, "case-sql-1");

        // 更新再写
        let mut d2 = loaded;
        d2.world.who = "我".into();
        save_sqlite(&dir, &d2).unwrap();
        let again = load_sqlite(&dir).unwrap().unwrap();
        assert_eq!(again.world.who, "我");

        let _ = std::fs::remove_dir_all(&dir);
    }
}
