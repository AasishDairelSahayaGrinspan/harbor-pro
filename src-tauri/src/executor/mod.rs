use crate::cleaner::{is_protected_path, PendingConfirmToken};
use crate::db::Database;
use crate::models::{
    AuditItemRecord, CleanupBatch, CleanupExecutionRequest, CleanupItemOutcome, CleanupResult,
    DeletionMode, RestoreResult,
};
use anyhow::{anyhow, Result};
use chrono::Utc;
use dashmap::DashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use uuid::Uuid;

fn find_trashed_candidate(original_path: &Path, known_trash: Option<&str>) -> Option<PathBuf> {
    if let Some(tp) = known_trash {
        let p = PathBuf::from(tp);
        if p.exists() {
            return Some(p);
        }
    }
    let home = dirs::home_dir()?;
    let trash_dir = home.join(".Trash");
    let fname = original_path.file_name()?.to_string_lossy().to_string();
    let direct = trash_dir.join(&fname);
    if direct.exists() {
        return Some(direct);
    }
    // Check Finder collision-renamed files in ~/.Trash (e.g. "foo 2.txt" or "foo 10.42.11 AM.txt")
    let stem = original_path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| fname.clone());
    let ext = original_path
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();

    let entries = std::fs::read_dir(&trash_dir).ok()?;
    let mut best: Option<(std::time::SystemTime, PathBuf)> = None;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let matches = name == fname
            || (name.starts_with(&stem) && (ext.is_empty() || name.ends_with(&ext)));
        if matches {
            if let Ok(m) = entry.metadata() {
                if let Ok(mt) = m.modified() {
                    if best.as_ref().map(|(bt, _)| mt > *bt).unwrap_or(true) {
                        best = Some((mt, entry.path()));
                    }
                }
            }
        }
    }
    best.map(|(_, p)| p)
}

pub fn execute_cleanup(
    db: &Arc<Database>,
    confirm_tokens: &DashMap<String, PendingConfirmToken>,
    req: CleanupExecutionRequest,
) -> Result<CleanupResult> {
    let now_ms = Utc::now().timestamp_millis();

    // 1. Hard-reject ANY Protected path at the Rust layer before deleting anything
    for item in &req.items {
        if let Some(reason) = is_protected_path(Path::new(&item.path)) {
            return Err(anyhow!(
                "Refused to delete protected path '{}': {}",
                item.path,
                reason
            ));
        }
    }

    // 2. Permanent Delete strictly requires a valid, unexpired single-use confirm token
    if req.mode == DeletionMode::PermanentDelete {
        let tok = req
            .confirm_token
            .as_deref()
            .ok_or_else(|| anyhow!("PermanentDelete requires a double-confirm token from preview_cleanup"))?;
        let (_, pending) = confirm_tokens
            .remove(tok)
            .ok_or_else(|| anyhow!("Invalid or already-used confirm token"))?;
        if now_ms > pending.expires_at_ms {
            return Err(anyhow!("Confirm token expired; run dry-run preview again"));
        }
        for item in &req.items {
            if !pending.allowed_paths.contains(&item.path) {
                return Err(anyhow!(
                    "Path '{}' was not approved by dry-run preview token",
                    item.path
                ));
            }
        }
    }

    let batch_id = Uuid::new_v4().to_string();
    let mut outcomes = Vec::with_capacity(req.items.len());
    let mut audit_items = Vec::with_capacity(req.items.len());
    let mut succeeded = 0usize;
    let mut failed = 0usize;
    let mut reclaimed = 0u64;

    for item in &req.items {
        let path = Path::new(&item.path);
        if !path.exists() && std::fs::symlink_metadata(path).is_err() {
            let err_msg = "Path no longer exists".to_string();
            outcomes.push(CleanupItemOutcome {
                path: item.path.clone(),
                success: false,
                reclaimed_bytes: 0,
                trash_path: None,
                error: Some(err_msg.clone()),
            });
            audit_items.push(AuditItemRecord {
                id: Uuid::new_v4().to_string(),
                batch_id: batch_id.clone(),
                original_path: item.path.clone(),
                trash_path: None,
                size_bytes: item.size_bytes,
                risk_tier: item.risk_tier,
                restored: false,
                error: Some(err_msg),
            });
            failed += 1;
            continue;
        }

        match req.mode {
            DeletionMode::MoveToTrash => {
                let trash_dir = dirs::home_dir().map(|h| h.join(".Trash"));
                let direct_preexisted = trash_dir
                    .as_ref()
                    .and_then(|td| path.file_name().map(|f| td.join(f).exists()))
                    .unwrap_or(false);
                match trash::delete(path) {
                    Ok(()) => {
                        let resolved_trash = if !direct_preexisted {
                            trash_dir
                                .as_ref()
                                .and_then(|td| path.file_name().map(|f| td.join(f)))
                                .filter(|p| p.exists())
                                .map(|p| p.to_string_lossy().to_string())
                        } else {
                            find_trashed_candidate(path, None)
                                .map(|p| p.to_string_lossy().to_string())
                        };
                        succeeded += 1;
                        reclaimed = reclaimed.saturating_add(item.size_bytes);
                        outcomes.push(CleanupItemOutcome {
                            path: item.path.clone(),
                            success: true,
                            reclaimed_bytes: item.size_bytes,
                            trash_path: resolved_trash.clone(),
                            error: None,
                        });
                        audit_items.push(AuditItemRecord {
                            id: Uuid::new_v4().to_string(),
                            batch_id: batch_id.clone(),
                            original_path: item.path.clone(),
                            trash_path: resolved_trash,
                            size_bytes: item.size_bytes,
                            risk_tier: item.risk_tier,
                            restored: false,
                            error: None,
                        });
                    }
                    Err(err) => {
                        failed += 1;
                        let msg = err.to_string();
                        outcomes.push(CleanupItemOutcome {
                            path: item.path.clone(),
                            success: false,
                            reclaimed_bytes: 0,
                            trash_path: None,
                            error: Some(msg.clone()),
                        });
                        audit_items.push(AuditItemRecord {
                            id: Uuid::new_v4().to_string(),
                            batch_id: batch_id.clone(),
                            original_path: item.path.clone(),
                            trash_path: None,
                            size_bytes: item.size_bytes,
                            risk_tier: item.risk_tier,
                            restored: false,
                            error: Some(msg),
                        });
                    }
                }
            }
            DeletionMode::PermanentDelete => {
                let is_real_dir = std::fs::symlink_metadata(path)
                    .map(|m| m.is_dir() && !m.file_type().is_symlink())
                    .unwrap_or(false);
                let res = if is_real_dir {
                    std::fs::remove_dir_all(path)
                } else {
                    std::fs::remove_file(path)
                };
                match res {
                    Ok(()) => {
                        succeeded += 1;
                        reclaimed = reclaimed.saturating_add(item.size_bytes);
                        outcomes.push(CleanupItemOutcome {
                            path: item.path.clone(),
                            success: true,
                            reclaimed_bytes: item.size_bytes,
                            trash_path: None,
                            error: None,
                        });
                        audit_items.push(AuditItemRecord {
                            id: Uuid::new_v4().to_string(),
                            batch_id: batch_id.clone(),
                            original_path: item.path.clone(),
                            trash_path: None,
                            size_bytes: item.size_bytes,
                            risk_tier: item.risk_tier,
                            restored: false,
                            error: None,
                        });
                    }
                    Err(err) => {
                        failed += 1;
                        let msg = err.to_string();
                        outcomes.push(CleanupItemOutcome {
                            path: item.path.clone(),
                            success: false,
                            reclaimed_bytes: 0,
                            trash_path: None,
                            error: Some(msg.clone()),
                        });
                        audit_items.push(AuditItemRecord {
                            id: Uuid::new_v4().to_string(),
                            batch_id: batch_id.clone(),
                            original_path: item.path.clone(),
                            trash_path: None,
                            size_bytes: item.size_bytes,
                            risk_tier: item.risk_tier,
                            restored: false,
                            error: Some(msg),
                        });
                    }
                }
            }
        }
    }

    let label = req.label.unwrap_or_else(|| {
        format!(
            "{} ({} items)",
            match req.mode {
                DeletionMode::MoveToTrash => "Moved to Trash",
                DeletionMode::PermanentDelete => "Permanent Delete",
            },
            succeeded
        )
    });

    let batch = CleanupBatch {
        id: batch_id.clone(),
        timestamp_ms: now_ms,
        mode: req.mode,
        label,
        item_count: req.items.len(),
        reclaimed_bytes: reclaimed,
        restored: false,
        restored_at_ms: None,
        items: audit_items,
    };
    let _ = db.insert_audit_batch(&batch);

    let ssd_note = if req.mode == DeletionMode::PermanentDelete {
        Some("Deleted permanently. APFS local snapshots and SSD TRIM/wear-leveling govern physical block release.".into())
    } else {
        None
    };

    Ok(CleanupResult {
        batch_id,
        mode: req.mode,
        timestamp_ms: now_ms,
        succeeded_count: succeeded,
        failed_count: failed,
        reclaimed_bytes: reclaimed,
        outcomes,
        ssd_note,
    })
}

pub fn restore_from_trash(db: &Arc<Database>, batch_id: &str) -> Result<RestoreResult> {
    let batch = db
        .get_audit_batch(batch_id)?
        .ok_or_else(|| anyhow!("Audit batch {} not found", batch_id))?;
    if batch.mode != DeletionMode::MoveToTrash {
        return Err(anyhow!(
            "Only MoveToTrash batches can be restored from macOS Trash"
        ));
    }

    let mut restored_ids = Vec::new();
    let mut errors = Vec::new();
    let mut restored_count = 0usize;
    let mut failed_count = 0usize;

    for item in &batch.items {
        if item.restored || item.error.is_some() {
            continue;
        }
        let orig = Path::new(&item.original_path);
        if orig.exists() {
            errors.push(format!("Destination already exists: {}", item.original_path));
            failed_count += 1;
            continue;
        }
        let Some(trash_path) = find_trashed_candidate(orig, item.trash_path.as_deref()) else {
            errors.push(format!("Item not found in ~/.Trash: {}", item.original_path));
            failed_count += 1;
            continue;
        };
        if let Some(parent) = orig.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        match std::fs::rename(&trash_path, orig) {
            Ok(()) => {
                restored_ids.push(item.id.clone());
                restored_count += 1;
            }
            Err(err) => {
                errors.push(format!("Failed to restore {}: {}", item.original_path, err));
                failed_count += 1;
            }
        }
    }

    if !restored_ids.is_empty() {
        let _ = db.mark_items_restored(batch_id, &restored_ids);
    }

    Ok(RestoreResult {
        batch_id: batch_id.to_string(),
        restored_count,
        failed_count,
        errors,
    })
}
