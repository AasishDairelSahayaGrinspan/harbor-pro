use crate::cleaner::{is_protected_path, PendingConfirmToken};
use crate::db::Database;
use crate::models::{
    AuditItemRecord, CleanupBatch, CleanupExecutionRequest, CleanupItemOutcome, CleanupResult,
    DeletionMode, RestoreResult, TrashInfo,
};
use anyhow::{anyhow, Result};
use chrono::Utc;
use dashmap::DashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use uuid::Uuid;

fn copy_dir_recursive_exec(src: &Path, dst: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let ty = entry.file_type()?;
        let dst_path = dst.join(entry.file_name());
        if ty.is_symlink() {
            let link_target = std::fs::read_link(entry.path())?;
            std::os::unix::fs::symlink(link_target, &dst_path)?;
        } else if ty.is_dir() {
            copy_dir_recursive_exec(&entry.path(), &dst_path)?;
        } else if ty.is_file() {
            std::fs::copy(entry.path(), dst_path)?;
        }
    }
    Ok(())
}

fn move_path_with_exdev_fallback(src: &Path, dst: &Path) -> std::io::Result<()> {
    match std::fs::rename(src, dst) {
        Ok(()) => Ok(()),
        Err(err) if err.raw_os_error() == Some(libc::EXDEV) => {
            let meta = std::fs::symlink_metadata(src)?;
            if meta.file_type().is_symlink() {
                let link_target = std::fs::read_link(src)?;
                std::os::unix::fs::symlink(link_target, dst)?;
                std::fs::remove_file(src)?;
            } else if meta.is_dir() {
                copy_dir_recursive_exec(src, dst)?;
                std::fs::remove_dir_all(src)?;
            } else {
                std::fs::copy(src, dst)?;
                std::fs::remove_file(src)?;
            }
            Ok(())
        }
        Err(err) => Err(err),
    }
}

/// Matches either the exact filename or macOS Finder collision suffixes
/// (e.g. "report.txt" -> "report 2.txt" or "report 10.42.11 AM.txt"),
/// without matching unrelated prefixes like "report_backup.txt".
pub fn is_finder_trash_collision_name(original_name: &str, candidate_name: &str) -> bool {
    if candidate_name == original_name {
        return true;
    }
    let orig_path = Path::new(original_name);
    let stem = orig_path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| original_name.to_string());
    if stem.is_empty() {
        return false;
    }
    let ext = orig_path
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();
    let Some(after_stem) = candidate_name.strip_prefix(&stem) else {
        return false;
    };
    if !after_stem.starts_with(' ') {
        return false;
    }
    if ext.is_empty() {
        !after_stem.trim().is_empty()
    } else {
        after_stem
            .strip_suffix(&ext)
            .map(|mid| !mid.trim().is_empty())
            .unwrap_or(false)
    }
}

pub fn find_trashed_candidate_in_dir(
    trash_dir: &Path,
    original_path: &Path,
    known_trash: Option<&str>,
    skip_direct: bool,
) -> Option<PathBuf> {
    if let Some(tp) = known_trash {
        let p = PathBuf::from(tp);
        if std::fs::symlink_metadata(&p).is_ok() {
            return Some(p);
        }
    }
    let fname = original_path.file_name()?.to_string_lossy().to_string();
    let direct = trash_dir.join(&fname);
    if !skip_direct && std::fs::symlink_metadata(&direct).is_ok() {
        return Some(direct);
    }

    let entries = std::fs::read_dir(trash_dir).ok()?;
    let mut best: Option<(std::time::SystemTime, PathBuf)> = None;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if skip_direct && name == fname {
            continue;
        }
        if is_finder_trash_collision_name(&fname, &name) {
            if let Ok(m) = std::fs::symlink_metadata(entry.path()) {
                if let Ok(mt) = m.modified() {
                    if best.as_ref().map(|(bt, _)| mt > *bt).unwrap_or(true) {
                        best = Some((mt, entry.path()));
                    }
                }
            }
        }
    }
    if best.is_some() {
        best.map(|(_, p)| p)
    } else if skip_direct && std::fs::symlink_metadata(&direct).is_ok() {
        Some(direct)
    } else {
        None
    }
}

fn find_trashed_candidate(
    original_path: &Path,
    known_trash: Option<&str>,
    skip_direct: bool,
) -> Option<PathBuf> {
    let home = dirs::home_dir()?;
    let trash_dir = home.join(".Trash");
    find_trashed_candidate_in_dir(&trash_dir, original_path, known_trash, skip_direct)
}

pub fn trash_direct_entry_exists(original_path: &Path) -> bool {
    let Some(home) = dirs::home_dir() else {
        return false;
    };
    let Some(fname) = original_path.file_name() else {
        return false;
    };
    std::fs::symlink_metadata(home.join(".Trash").join(fname)).is_ok()
}

pub fn resolve_trashed_path_after_delete(
    original_path: &Path,
    direct_preexisted: bool,
) -> Option<String> {
    find_trashed_candidate(original_path, None, direct_preexisted)
        .map(|p| p.to_string_lossy().to_string())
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
            let expanded = crate::scanner::expand_tilde(&item.path);
            let norm = if expanded.len() > 1 {
                expanded.trim_end_matches('/')
            } else {
                expanded.as_str()
            };
            if !pending.allowed_paths.contains(&item.path) && !pending.allowed_paths.contains(norm) {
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
                let already_in_trash = trash_dir
                    .as_ref()
                    .map(|td| {
                        let canon_td =
                            std::fs::canonicalize(td).unwrap_or_else(|_| td.clone());
                        path.starts_with(td) || path.starts_with(&canon_td)
                    })
                    .unwrap_or(false);
                if already_in_trash {
                    failed += 1;
                    let msg = "Item is already in Bin".to_string();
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
                    continue;
                }
                let direct_preexisted = trash_direct_entry_exists(path);
                match trash::delete(path) {
                    Ok(()) => {
                        let resolved_trash =
                            resolve_trashed_path_after_delete(path, direct_preexisted);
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
        if orig.exists() || std::fs::symlink_metadata(orig).is_ok() {
            errors.push(format!("Destination already exists: {}", item.original_path));
            failed_count += 1;
            continue;
        }
        let Some(trash_path) = find_trashed_candidate(orig, item.trash_path.as_deref(), false) else {
            errors.push(format!("Item not found in ~/.Trash: {}", item.original_path));
            failed_count += 1;
            continue;
        };
        if let Some(parent) = orig.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        match move_path_with_exdev_fallback(&trash_path, orig) {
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

pub fn get_trash_info() -> TrashInfo {
    let Some(home) = dirs::home_dir() else {
        return TrashInfo {
            item_count: 0,
            total_bytes: 0,
        };
    };
    let trash_dir = home.join(".Trash");
    let Ok(entries) = std::fs::read_dir(&trash_dir) else {
        return TrashInfo {
            item_count: 0,
            total_bytes: 0,
        };
    };
    let mut item_count = 0usize;
    let mut total_bytes = 0u64;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if name == ".DS_Store" {
            continue;
        }
        item_count += 1;
        total_bytes = total_bytes.saturating_add(crate::apps::dir_size_bytes(&entry.path()));
    }
    TrashInfo {
        item_count,
        total_bytes,
    }
}

pub fn empty_trash() -> Result<u64> {
    let home = dirs::home_dir().ok_or_else(|| anyhow!("Couldn't determine home directory"))?;
    let trash_dir = home.join(".Trash");
    if !trash_dir.exists() {
        return Ok(0);
    }
    let canon_trash = std::fs::canonicalize(&trash_dir).unwrap_or_else(|_| trash_dir.clone());
    let mut reclaimed = 0u64;
    let entries = std::fs::read_dir(&trash_dir)
        .map_err(|e| anyhow!("Cannot read ~/.Trash: {}", e))?;

    for entry in entries.flatten() {
        let p = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if name == ".DS_Store" {
            continue;
        }
        if p.parent() != Some(trash_dir.as_path()) && p.parent() != Some(canon_trash.as_path()) {
            continue;
        }
        let size = crate::apps::dir_size_bytes(&p);
        let Ok(meta) = std::fs::symlink_metadata(&p) else {
            continue;
        };
        let res = if meta.is_dir() && !meta.file_type().is_symlink() {
            std::fs::remove_dir_all(&p)
        } else {
            std::fs::remove_file(&p)
        };
        if res.is_ok() {
            reclaimed = reclaimed.saturating_add(size);
        }
    }
    Ok(reclaimed)
}

pub fn put_back_trash_items(db: &Arc<Database>, trash_paths: &[String]) -> Result<RestoreResult> {
    let home = dirs::home_dir().ok_or_else(|| anyhow!("Couldn't determine home directory"))?;
    let trash_dir = home.join(".Trash");
    let canon_trash = std::fs::canonicalize(&trash_dir).unwrap_or_else(|_| trash_dir.clone());
    let desktop = home.join("Desktop");

    let mut restored_count = 0usize;
    let mut failed_count = 0usize;
    let mut errors = Vec::new();
    let mut batch_ids = Vec::new();

    for raw in trash_paths {
        let expanded = crate::scanner::expand_tilde(raw);
        let tp = Path::new(&expanded);
        let has_parent_dir = tp
            .components()
            .any(|c| matches!(c, std::path::Component::ParentDir));
        let is_trash_root = tp == trash_dir || tp == canon_trash;
        let in_trash = !has_parent_dir
            && !is_trash_root
            && (tp.starts_with(&trash_dir) || tp.starts_with(&canon_trash));
        if !in_trash || std::fs::symlink_metadata(tp).is_err() {
            errors.push(format!("Item not found in Bin: {}", raw));
            failed_count += 1;
            continue;
        }

        if let Some((batch_id, item_id, original_path)) = db
            .find_audit_original_for_trash(&expanded)
            .or_else(|| db.find_audit_original_for_trash(raw))
        {
            let orig = Path::new(&original_path);
            if orig.exists() || std::fs::symlink_metadata(orig).is_ok() {
                errors.push(format!("Destination already exists: {}", original_path));
                failed_count += 1;
                continue;
            }
            if let Some(parent) = orig.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            match move_path_with_exdev_fallback(tp, orig) {
                Ok(()) => {
                    restored_count += 1;
                    let _ = db.mark_items_restored(&batch_id, &[item_id]);
                    if !batch_ids.contains(&batch_id) {
                        batch_ids.push(batch_id);
                    }
                }
                Err(err) => {
                    errors.push(format!("Couldn't restore {}: {}", original_path, err));
                    failed_count += 1;
                }
            }
        } else {
            let Some(fname) = tp.file_name() else {
                failed_count += 1;
                continue;
            };
            let dest = desktop.join(fname);
            if dest.exists() || std::fs::symlink_metadata(&dest).is_ok() {
                errors.push(format!(
                    "{} already exists on Desktop (original path unknown)",
                    fname.to_string_lossy()
                ));
                failed_count += 1;
                continue;
            }
            let _ = std::fs::create_dir_all(&desktop);
            match move_path_with_exdev_fallback(tp, &dest) {
                Ok(()) => {
                    restored_count += 1;
                }
                Err(err) => {
                    errors.push(format!("Couldn't move {} to Desktop: {}", fname.to_string_lossy(), err));
                    failed_count += 1;
                }
            }
        }
    }

    Ok(RestoreResult {
        batch_id: batch_ids.into_iter().next().unwrap_or_else(|| "trash".into()),
        restored_count,
        failed_count,
        errors,
    })
}
