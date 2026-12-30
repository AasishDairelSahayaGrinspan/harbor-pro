use crate::cleaner::is_protected_path;
use crate::models::{
    DuplicateFile, DuplicateGroup, DuplicateProgressEvent, DuplicateScanResult, DuplicateStage,
    SmartSelectionStrategy,
};
use crate::scanner::ScanIndex;
use anyhow::Result;
use dashmap::DashMap;
use rayon::prelude::*;
use std::cmp::Reverse;
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Instant;
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

const CHUNK_SIZE: usize = 16 * 1024;
const STREAM_BUF: usize = 64 * 1024;
const PROGRESS_STEP: u64 = 25;

fn partial_blake3(path: &Path, file_size: u64) -> Option<String> {
    let mut f = File::open(path).ok()?;
    let mut hasher = blake3::Hasher::new();
    let mut buf = vec![0u8; CHUNK_SIZE];

    let n = f.read(&mut buf).ok()?;
    hasher.update(&buf[..n]);

    if file_size > (CHUNK_SIZE * 2) as u64 {
        let mid = (file_size / 2).saturating_sub((CHUNK_SIZE / 2) as u64);
        f.seek(SeekFrom::Start(mid)).ok()?;
        let n = f.read(&mut buf).ok()?;
        hasher.update(&buf[..n]);
    }

    if file_size > CHUNK_SIZE as u64 {
        let tail = file_size.saturating_sub(CHUNK_SIZE as u64);
        f.seek(SeekFrom::Start(tail)).ok()?;
        let n = f.read(&mut buf).ok()?;
        hasher.update(&buf[..n]);
    }

    hasher.update(&file_size.to_le_bytes());
    Some(hasher.finalize().to_hex().to_string())
}

fn full_blake3(path: &Path) -> Option<String> {
    let mut f = File::open(path).ok()?;
    let mut hasher = blake3::Hasher::new();
    let mut buf = [0u8; STREAM_BUF];
    loop {
        let n = f.read(&mut buf).ok()?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Some(hasher.finalize().to_hex().to_string())
}

pub fn find_duplicates_sync(
    job_id: String,
    index: &ScanIndex,
    min_size_bytes: u64,
    on_progress: impl Fn(DuplicateProgressEvent) + Sync,
) -> DuplicateScanResult {
    find_duplicates_sync_cancellable(job_id, index, min_size_bytes, None, on_progress)
}

pub fn find_duplicates_sync_cancellable(
    job_id: String,
    index: &ScanIndex,
    min_size_bytes: u64,
    cancel_flag: Option<&AtomicBool>,
    on_progress: impl Fn(DuplicateProgressEvent) + Sync,
) -> DuplicateScanResult {
    let start = Instant::now();
    let min_sz = min_size_bytes.max(1);
    let cancelled = || cancel_flag.map(|f| f.load(Ordering::Relaxed)).unwrap_or(false);

    let cancelled_result = |job_id: String, on_progress: &(dyn Fn(DuplicateProgressEvent) + Sync)| {
        on_progress(DuplicateProgressEvent {
            job_id: job_id.clone(),
            stage: DuplicateStage::Failed,
            processed: 0,
            total: 0,
            groups_found: 0,
            reclaimable_bytes: 0,
            message: "Duplicate scan cancelled".into(),
        });
        DuplicateScanResult {
            job_id,
            scan_id: index.id.clone(),
            total_groups: 0,
            total_duplicate_files: 0,
            total_reclaimable_bytes: 0,
            elapsed_ms: start.elapsed().as_millis() as u64,
            cancelled: true,
            groups: Vec::new(),
        }
    };

    // Stage 1: Exact byte size grouping (exclude hardlink twins sharing (dev, ino))
    let mut seen_inodes: HashSet<(u64, u64)> = HashSet::new();
    let mut by_size: HashMap<u64, Vec<usize>> = HashMap::new();

    for node in &index.nodes {
        if node.is_dir || node.is_symlink || node.logical_size < min_sz {
            continue;
        }
        if node.risk_tier == crate::models::RiskTier::Protected {
            continue;
        }
        if node.nlink > 1 && !seen_inodes.insert((node.dev, node.ino)) {
            continue;
        }
        by_size.entry(node.logical_size).or_default().push(node.id);
    }

    let size_candidates: Vec<(u64, Vec<usize>)> = by_size
        .into_iter()
        .filter(|(_, ids)| ids.len() >= 2)
        .collect();

    let total_size_files: u64 = size_candidates.iter().map(|(_, v)| v.len() as u64).sum();
    on_progress(DuplicateProgressEvent {
        job_id: job_id.clone(),
        stage: DuplicateStage::SizeGrouping,
        processed: total_size_files,
        total: total_size_files,
        groups_found: 0,
        reclaimable_bytes: 0,
        message: format!(
            "Grouped {} size-matched files across {} buckets",
            total_size_files,
            size_candidates.len()
        ),
    });

    if cancelled() {
        return cancelled_result(job_id, &on_progress);
    }

    // Stage 2: Partial BLAKE3 (first/middle/last 16KB)
    let partial_input: Vec<usize> = size_candidates
        .into_iter()
        .flat_map(|(_, ids)| ids)
        .collect();
    let partial_total = partial_input.len() as u64;
    let partial_done = AtomicU64::new(0);
    let partial_results: Vec<(String, usize)> = partial_input
        .par_iter()
        .filter_map(|&id| {
            if cancelled() {
                return None;
            }
            let n = &index.nodes[id];
            let res = partial_blake3(Path::new(&n.path), n.logical_size).map(|h| (h, id));
            let done = partial_done.fetch_add(1, Ordering::Relaxed) + 1;
            if !cancelled() && (done == partial_total || done % PROGRESS_STEP == 0) {
                on_progress(DuplicateProgressEvent {
                    job_id: job_id.clone(),
                    stage: DuplicateStage::PartialBlake3,
                    processed: done,
                    total: partial_total,
                    groups_found: 0,
                    reclaimable_bytes: 0,
                    message: format!("Partial hashing {} / {}", done, partial_total),
                });
            }
            res
        })
        .collect();

    if cancelled() {
        return cancelled_result(job_id, &on_progress);
    }

    let mut by_partial: HashMap<String, Vec<usize>> = HashMap::new();
    for (h, id) in partial_results {
        by_partial.entry(h).or_default().push(id);
    }
    let full_input: Vec<usize> = by_partial
        .into_values()
        .filter(|ids| ids.len() >= 2)
        .flatten()
        .collect();

    on_progress(DuplicateProgressEvent {
        job_id: job_id.clone(),
        stage: DuplicateStage::PartialBlake3,
        processed: partial_total,
        total: partial_total,
        groups_found: 0,
        reclaimable_bytes: 0,
        message: format!("Partial hash narrowed to {} candidates", full_input.len()),
    });

    if cancelled() {
        return cancelled_result(job_id, &on_progress);
    }

    // Stage 3: Full streaming BLAKE3
    let full_total = full_input.len() as u64;
    let full_done = AtomicU64::new(0);
    let full_results: Vec<(String, usize)> = full_input
        .par_iter()
        .filter_map(|&id| {
            if cancelled() {
                return None;
            }
            let n = &index.nodes[id];
            let res = full_blake3(Path::new(&n.path)).map(|h| (h, id));
            let done = full_done.fetch_add(1, Ordering::Relaxed) + 1;
            if !cancelled() && (done == full_total || done % PROGRESS_STEP == 0) {
                on_progress(DuplicateProgressEvent {
                    job_id: job_id.clone(),
                    stage: DuplicateStage::FullBlake3,
                    processed: done,
                    total: full_total,
                    groups_found: 0,
                    reclaimable_bytes: 0,
                    message: format!("Verifying full BLAKE3 {} / {}", done, full_total),
                });
            }
            res
        })
        .collect();

    if cancelled() {
        return cancelled_result(job_id, &on_progress);
    }

    let mut by_full: HashMap<String, Vec<usize>> = HashMap::new();
    for (h, id) in full_results {
        by_full.entry(h).or_default().push(id);
    }

    let mut groups: Vec<DuplicateGroup> = Vec::new();
    for (hash, ids) in by_full {
        if ids.len() < 2 {
            continue;
        }
        let mut files: Vec<DuplicateFile> = ids
            .into_iter()
            .filter_map(|id| {
                let n = &index.nodes[id];
                if is_protected_path(Path::new(&n.path)).is_some() {
                    return None;
                }
                Some(DuplicateFile {
                    id: Uuid::new_v4().to_string(),
                    path: n.path.clone(),
                    name: n.name.clone(),
                    size: n.logical_size,
                    allocated_size: n.allocated_size.max(n.logical_size),
                    modified_ms: n.modified_ms,
                    selected: false,
                    is_protected: false,
                })
            })
            .collect();
        if files.len() < 2 {
            continue;
        }
        files.sort_by(|a, b| {
            b.modified_ms
                .cmp(&a.modified_ms)
                .then_with(|| a.path.len().cmp(&b.path.len()))
                .then_with(|| a.path.cmp(&b.path))
        });
        for f in files.iter_mut().skip(1) {
            f.selected = true;
        }
        let file_size = files[0].size;
        let reclaimable_bytes = files.iter().skip(1).map(|f| f.allocated_size).sum();
        groups.push(DuplicateGroup {
            id: Uuid::new_v4().to_string(),
            hash,
            file_size,
            reclaimable_bytes,
            files,
        });
    }

    groups.sort_by(|a, b| {
        b.reclaimable_bytes
            .cmp(&a.reclaimable_bytes)
            .then_with(|| a.hash.cmp(&b.hash))
    });
    let total_duplicate_files: usize = groups.iter().map(|g| g.files.len()).sum();
    let total_reclaimable_bytes: u64 = groups.iter().map(|g| g.reclaimable_bytes).sum();

    let result = DuplicateScanResult {
        job_id: job_id.clone(),
        scan_id: index.id.clone(),
        total_groups: groups.len(),
        total_duplicate_files,
        total_reclaimable_bytes,
        elapsed_ms: start.elapsed().as_millis() as u64,
        cancelled: false,
        groups,
    };

    on_progress(DuplicateProgressEvent {
        job_id,
        stage: DuplicateStage::Completed,
        processed: total_duplicate_files as u64,
        total: total_duplicate_files as u64,
        groups_found: result.total_groups,
        reclaimable_bytes: result.total_reclaimable_bytes,
        message: format!("Verified {} duplicate group(s)", result.total_groups),
    });

    result
}

pub fn start_duplicate_scan_job(
    app: AppHandle,
    dup_results: Arc<DashMap<String, DuplicateScanResult>>,
    dup_cancels: Arc<DashMap<String, Arc<AtomicBool>>>,
    index: Arc<ScanIndex>,
    min_size_bytes: u64,
) -> Result<String> {
    let job_id = Uuid::new_v4().to_string();
    let jid = job_id.clone();
    let cancel_flag = Arc::new(AtomicBool::new(false));
    dup_cancels.insert(job_id.clone(), cancel_flag.clone());

    std::thread::spawn(move || {
        let res = find_duplicates_sync_cancellable(
            jid.clone(),
            &index,
            min_size_bytes,
            Some(cancel_flag.as_ref()),
            |ev| {
                let _ = app.emit("duplicates:progress", ev);
            },
        );
        let was_cancelled = cancel_flag.load(Ordering::Relaxed);
        dup_cancels.remove(&jid);
        if !was_cancelled {
            if dup_results.len() >= 4 {
                dup_results.clear();
            }
            dup_results.insert(jid, res.clone());
        }
        let _ = app.emit("duplicates:complete", res);
    });
    Ok(job_id)
}

/// Applies smart selection and HARD-GUARANTEES >= 1 original stays unselected in every group.
pub fn apply_smart_selection(
    mut groups: Vec<DuplicateGroup>,
    strategy: SmartSelectionStrategy,
) -> Vec<DuplicateGroup> {
    for group in &mut groups {
        if group.files.is_empty() {
            continue;
        }
        let keep_idx = match strategy {
            SmartSelectionStrategy::KeepNewest => group
                .files
                .iter()
                .enumerate()
                .max_by(|(_, a), (_, b)| {
                    a.modified_ms
                        .cmp(&b.modified_ms)
                        .then_with(|| Reverse(a.path.len()).cmp(&Reverse(b.path.len())))
                        .then_with(|| Reverse(&a.path).cmp(&Reverse(&b.path)))
                })
                .map(|(i, _)| i)
                .unwrap_or(0),
            SmartSelectionStrategy::KeepOldest => group
                .files
                .iter()
                .enumerate()
                .min_by(|(_, a), (_, b)| {
                    a.modified_ms
                        .cmp(&b.modified_ms)
                        .then_with(|| a.path.len().cmp(&b.path.len()))
                        .then_with(|| a.path.cmp(&b.path))
                })
                .map(|(i, _)| i)
                .unwrap_or(0),
            SmartSelectionStrategy::KeepShortestPath => group
                .files
                .iter()
                .enumerate()
                .min_by(|(_, a), (_, b)| {
                    a.path
                        .len()
                        .cmp(&b.path.len())
                        .then_with(|| Reverse(a.modified_ms).cmp(&Reverse(b.modified_ms)))
                        .then_with(|| a.path.cmp(&b.path))
                })
                .map(|(i, _)| i)
                .unwrap_or(0),
        };

        for (i, file) in group.files.iter_mut().enumerate() {
            file.selected = !file.is_protected && i != keep_idx;
        }

        if group.files.iter().all(|f| f.selected) {
            group.files[0].selected = false;
        }

        group.reclaimable_bytes = group
            .files
            .iter()
            .filter(|f| f.selected)
            .map(|f| f.allocated_size)
            .sum();
    }
    groups
}
