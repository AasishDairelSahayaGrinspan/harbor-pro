use crate::models::{AuditItemRecord, CleanupBatch, DeletionMode, RiskTier};
use anyhow::{Context, Result};
use chrono::Utc;
use rusqlite::{params, Connection};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub struct Database {
    conn: Mutex<Connection>,
}

impl Database {
    pub fn open_default() -> Result<Self> {
        let base = dirs::data_local_dir()
            .or_else(dirs::home_dir)
            .unwrap_or_else(|| PathBuf::from("."));
        let dir = base.join("com.pier.app");
        std::fs::create_dir_all(&dir)
            .with_context(|| format!("failed to create app data dir {}", dir.display()))?;
        Self::open_at(&dir.join("pier.sqlite"))
    }

    pub fn open_at(path: &Path) -> Result<Self> {
        let conn = Connection::open(path)
            .with_context(|| format!("failed to open sqlite db at {}", path.display()))?;
        let db = Self {
            conn: Mutex::new(conn),
        };
        db.init_schema()?;
        Ok(db)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        let db = Self {
            conn: Mutex::new(conn),
        };
        db.init_schema()?;
        Ok(db)
    }

    fn init_schema(&self) -> Result<()> {
        let conn = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        conn.execute_batch(
            r#"
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            PRAGMA busy_timeout = 5000;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS audit_batches (
                id TEXT PRIMARY KEY,
                timestamp_ms INTEGER NOT NULL,
                mode TEXT NOT NULL,
                label TEXT NOT NULL,
                item_count INTEGER NOT NULL,
                reclaimed_bytes INTEGER NOT NULL,
                restored INTEGER NOT NULL DEFAULT 0,
                restored_at_ms INTEGER
            );

            CREATE TABLE IF NOT EXISTS audit_items (
                id TEXT PRIMARY KEY,
                batch_id TEXT NOT NULL REFERENCES audit_batches(id) ON DELETE CASCADE,
                original_path TEXT NOT NULL,
                trash_path TEXT,
                size_bytes INTEGER NOT NULL,
                risk_tier TEXT NOT NULL,
                restored INTEGER NOT NULL DEFAULT 0,
                error TEXT
            );

            CREATE TABLE IF NOT EXISTS folder_sizes (
                path TEXT PRIMARY KEY,
                logical_size INTEGER NOT NULL,
                allocated_size INTEGER NOT NULL,
                updated_at_ms INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_audit_items_batch_id ON audit_items(batch_id);
            CREATE INDEX IF NOT EXISTS idx_audit_items_trash_path ON audit_items(trash_path);
            CREATE INDEX IF NOT EXISTS idx_folder_sizes_updated_at ON folder_sizes(updated_at_ms DESC);
            "#,
        )?;
        Ok(())
    }

    pub fn insert_audit_batch(&self, batch: &CleanupBatch) -> Result<()> {
        let mut conn = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let tx = conn.transaction()?;
        let mode_str = match batch.mode {
            DeletionMode::MoveToTrash => "MoveToTrash",
            DeletionMode::PermanentDelete => "PermanentDelete",
        };
        tx.execute(
            "INSERT INTO audit_batches (id, timestamp_ms, mode, label, item_count, reclaimed_bytes, restored, restored_at_ms)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                batch.id,
                batch.timestamp_ms,
                mode_str,
                batch.label,
                (batch.item_count as u64).min(i64::MAX as u64) as i64,
                batch.reclaimed_bytes.min(i64::MAX as u64) as i64,
                if batch.restored { 1 } else { 0 },
                batch.restored_at_ms,
            ],
        )?;
        for item in &batch.items {
            let tier_str = match item.risk_tier {
                RiskTier::Safe => "safe",
                RiskTier::Review => "review",
                RiskTier::Protected => "protected",
            };
            let norm_trash = item.trash_path.as_deref().map(|tp| {
                if tp.len() > 1 {
                    tp.trim_end_matches('/')
                } else {
                    tp
                }
            });
            tx.execute(
                "INSERT INTO audit_items (id, batch_id, original_path, trash_path, size_bytes, risk_tier, restored, error)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    item.id,
                    item.batch_id,
                    item.original_path,
                    norm_trash,
                    item.size_bytes.min(i64::MAX as u64) as i64,
                    tier_str,
                    if item.restored { 1 } else { 0 },
                    item.error,
                ],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn list_audit_batches(&self) -> Result<Vec<CleanupBatch>> {
        let conn = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let mut stmt = conn.prepare(
            "SELECT id, timestamp_ms, mode, label, item_count, reclaimed_bytes, restored, restored_at_ms
             FROM audit_batches ORDER BY timestamp_ms DESC LIMIT 200",
        )?;
        let rows = stmt.query_map([], |row| {
            let mode_str: String = row.get(2)?;
            let mode = if mode_str == "PermanentDelete" {
                DeletionMode::PermanentDelete
            } else {
                DeletionMode::MoveToTrash
            };
            Ok(CleanupBatch {
                id: row.get(0)?,
                timestamp_ms: row.get(1)?,
                mode,
                label: row.get(3)?,
                item_count: row.get::<_, i64>(4)?.max(0) as usize,
                reclaimed_bytes: row.get::<_, i64>(5)?.max(0) as u64,
                restored: row.get::<_, i64>(6)? != 0,
                restored_at_ms: row.get(7)?,
                items: Vec::new(),
            })
        })?;
        let mut batches = Vec::new();
        for b in rows {
            batches.push(b?);
        }

        let mut item_stmt = conn.prepare(
            "SELECT id, batch_id, original_path, trash_path, size_bytes, risk_tier, restored, error
             FROM audit_items WHERE batch_id = ?1",
        )?;
        for batch in &mut batches {
            let items = item_stmt
                .query_map(params![batch.id], |row| {
                    let tier_str: String = row.get(5)?;
                    let risk_tier = match tier_str.as_str() {
                        "safe" => RiskTier::Safe,
                        "protected" => RiskTier::Protected,
                        _ => RiskTier::Review,
                    };
                    Ok(AuditItemRecord {
                        id: row.get(0)?,
                        batch_id: row.get(1)?,
                        original_path: row.get(2)?,
                        trash_path: row.get(3)?,
                        size_bytes: row.get::<_, i64>(4)?.max(0) as u64,
                        risk_tier,
                        restored: row.get::<_, i64>(6)? != 0,
                        error: row.get(7)?,
                    })
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            batch.items = items;
        }
        Ok(batches)
    }

    pub fn get_audit_batch(&self, batch_id: &str) -> Result<Option<CleanupBatch>> {
        let conn = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let mut stmt = conn.prepare(
            "SELECT id, timestamp_ms, mode, label, item_count, reclaimed_bytes, restored, restored_at_ms
             FROM audit_batches WHERE id = ?1",
        )?;
        let mut batch = match stmt.query_row(params![batch_id], |row| {
            let mode_str: String = row.get(2)?;
            let mode = if mode_str == "PermanentDelete" {
                DeletionMode::PermanentDelete
            } else {
                DeletionMode::MoveToTrash
            };
            Ok(CleanupBatch {
                id: row.get(0)?,
                timestamp_ms: row.get(1)?,
                mode,
                label: row.get(3)?,
                item_count: row.get::<_, i64>(4)?.max(0) as usize,
                reclaimed_bytes: row.get::<_, i64>(5)?.max(0) as u64,
                restored: row.get::<_, i64>(6)? != 0,
                restored_at_ms: row.get(7)?,
                items: Vec::new(),
            })
        }) {
            Ok(b) => b,
            Err(rusqlite::Error::QueryReturnedNoRows) => return Ok(None),
            Err(e) => return Err(e.into()),
        };

        let mut item_stmt = conn.prepare(
            "SELECT id, batch_id, original_path, trash_path, size_bytes, risk_tier, restored, error
             FROM audit_items WHERE batch_id = ?1",
        )?;
        batch.items = item_stmt
            .query_map(params![batch.id], |row| {
                let tier_str: String = row.get(5)?;
                let risk_tier = match tier_str.as_str() {
                    "safe" => RiskTier::Safe,
                    "protected" => RiskTier::Protected,
                    _ => RiskTier::Review,
                };
                Ok(AuditItemRecord {
                    id: row.get(0)?,
                    batch_id: row.get(1)?,
                    original_path: row.get(2)?,
                    trash_path: row.get(3)?,
                    size_bytes: row.get::<_, i64>(4)?.max(0) as u64,
                    risk_tier,
                    restored: row.get::<_, i64>(6)? != 0,
                    error: row.get(7)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(Some(batch))
    }

    pub fn mark_items_restored(&self, batch_id: &str, restored_ids: &[String]) -> Result<()> {
        if restored_ids.is_empty() {
            return Ok(());
        }
        let mut conn = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let tx = conn.transaction()?;
        let mut updated = 0usize;
        for id in restored_ids {
            updated += tx.execute(
                "UPDATE audit_items SET restored = 1 WHERE id = ?1 AND batch_id = ?2 AND error IS NULL",
                params![id, batch_id],
            )?;
        }
        if updated > 0 {
            let remaining: i64 = tx.query_row(
                "SELECT COUNT(*) FROM audit_items WHERE batch_id = ?1 AND error IS NULL AND restored = 0",
                params![batch_id],
                |row| row.get(0),
            )?;
            if remaining == 0 {
                let now = Utc::now().timestamp_millis();
                tx.execute(
                    "UPDATE audit_batches SET restored = 1, restored_at_ms = ?1 WHERE id = ?2",
                    params![now, batch_id],
                )?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn save_folder_sizes(&self, entries: &[(String, u64, u64)]) -> Result<()> {
        if entries.is_empty() {
            return Ok(());
        }
        let mut conn = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let tx = conn.transaction()?;
        let now = Utc::now().timestamp_millis();
        {
            let mut stmt = tx.prepare(
                "INSERT INTO folder_sizes (path, logical_size, allocated_size, updated_at_ms)
                 VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(path) DO UPDATE SET
                   logical_size = excluded.logical_size,
                   allocated_size = excluded.allocated_size,
                   updated_at_ms = excluded.updated_at_ms",
            )?;
            for (path, logical, allocated) in entries.iter().take(50_000) {
                let norm = if path.len() > 1 {
                    path.trim_end_matches('/')
                } else {
                    path.as_str()
                };
                stmt.execute(params![
                    norm,
                    (*logical).min(i64::MAX as u64) as i64,
                    (*allocated).min(i64::MAX as u64) as i64,
                    now
                ])?;
            }
        }
        let total_rows: i64 =
            tx.query_row("SELECT COUNT(*) FROM folder_sizes", [], |row| row.get(0))?;
        if total_rows > 110_000 {
            tx.execute(
                "DELETE FROM folder_sizes
                 WHERE path NOT IN (
                   SELECT path FROM folder_sizes
                   ORDER BY updated_at_ms DESC
                   LIMIT 100000
                 )",
                [],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn get_folder_size(&self, path: &str) -> Option<(u64, u64)> {
        let conn = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let normalized = if path.len() > 1 {
            path.trim_end_matches('/')
        } else {
            path
        };
        conn.query_row(
            "SELECT logical_size, allocated_size FROM folder_sizes WHERE path = ?1",
            params![normalized],
            |row| {
                Ok((
                    row.get::<_, i64>(0)?.max(0) as u64,
                    row.get::<_, i64>(1)?.max(0) as u64,
                ))
            },
        )
        .ok()
    }

    pub fn get_folder_sizes_batch(&self, paths: &[String]) -> HashMap<String, (u64, u64)> {
        let mut out = HashMap::new();
        if paths.is_empty() {
            return out;
        }
        let conn = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let Ok(mut stmt) = conn.prepare(
            "SELECT logical_size, allocated_size FROM folder_sizes WHERE path = ?1",
        ) else {
            return out;
        };
        for raw in paths {
            let norm = if raw.len() > 1 {
                raw.trim_end_matches('/')
            } else {
                raw.as_str()
            };
            if let Ok(pair) = stmt.query_row(params![norm], |row| {
                Ok((
                    row.get::<_, i64>(0)?.max(0) as u64,
                    row.get::<_, i64>(1)?.max(0) as u64,
                ))
            }) {
                out.insert(norm.to_string(), pair);
            }
        }
        out
    }

    pub fn find_audit_original_for_trash(&self, trash_path: &str) -> Option<(String, String, String)> {
        let norm = if trash_path.len() > 1 {
            trash_path.trim_end_matches('/')
        } else {
            trash_path
        };
        let conn = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        conn.query_row(
            "SELECT batch_id, id, original_path
             FROM audit_items
             WHERE trash_path = ?1 AND restored = 0 AND error IS NULL
             ORDER BY rowid DESC
             LIMIT 1",
            params![norm],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .ok()
    }
}
