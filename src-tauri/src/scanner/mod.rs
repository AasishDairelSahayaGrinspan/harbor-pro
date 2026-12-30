use crate::cleaner::classify_node_risk_fast;
use crate::db::Database;
use crate::models::{
    BreadcrumbItem, CategoryBreakdown, FileNodeSummary, PagedChildren, RiskTier,
    ScanCompleteEvent, ScanOptions, ScanPhase, ScanProgressEvent, SortField, TreemapBucket,
    TreemapPayload,
};
use anyhow::{anyhow, Result};
use dashmap::DashMap;
use jwalk::WalkDir;
use std::collections::{HashMap, HashSet};
use std::os::macos::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

#[derive(Debug, Clone)]
pub struct FileNode {
    pub id: usize,
    pub parent_id: Option<usize>,
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub is_symlink: bool,
    pub logical_size: u64,
    pub allocated_size: u64,
    pub file_count: u64,
    pub dir_count: u64,
    pub modified_ms: i64,
    pub dev: u64,
    pub ino: u64,
    pub nlink: u64,
    pub risk_tier: RiskTier,
    pub risk_reason: Option<String>,
    pub category: String,
    pub children: Vec<usize>,
}

impl FileNode {
    pub fn to_summary(&self) -> FileNodeSummary {
        FileNodeSummary {
            id: self.id,
            parent_id: self.parent_id,
            name: self.name.clone(),
            path: self.path.clone(),
            is_dir: self.is_dir,
            is_symlink: self.is_symlink,
            logical_size: self.logical_size,
            allocated_size: self.allocated_size,
            file_count: self.file_count,
            dir_count: self.dir_count,
            modified_ms: self.modified_ms,
            risk_tier: self.risk_tier,
            risk_reason: self.risk_reason.clone(),
            category: self.category.clone(),
        }
    }
}

pub struct ScanIndex {
    pub id: String,
    pub root_path: String,
    pub root_node_id: usize,
    pub nodes: Vec<FileNode>,
    pub path_to_id: HashMap<String, usize>,
    pub total_files: u64,
    pub total_dirs: u64,
    pub total_logical_bytes: u64,
    pub total_allocated_bytes: u64,
    pub hardlinks_deduped: u64,
    pub skipped_errors: u64,
    pub elapsed_ms: u64,
}

pub struct ScanControl {
    paused: Mutex<bool>,
    cvar: Condvar,
    cancelled: AtomicBool,
}

impl ScanControl {
    pub fn new() -> Self {
        Self {
            paused: Mutex::new(false),
            cvar: Condvar::new(),
            cancelled: AtomicBool::new(false),
        }
    }

    pub fn pause(&self) {
        let mut p = self.paused.lock().unwrap_or_else(|e| e.into_inner());
        *p = true;
    }

    pub fn resume(&self) {
        let mut p = self.paused.lock().unwrap_or_else(|e| e.into_inner());
        *p = false;
        self.cvar.notify_all();
    }

    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        self.resume();
    }

    pub fn is_paused(&self) -> bool {
        *self.paused.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }

    pub fn wait_if_paused(&self) {
        let mut p = self.paused.lock().unwrap_or_else(|e| e.into_inner());
        while *p && !self.cancelled.load(Ordering::SeqCst) {
            p = self.cvar.wait(p).unwrap_or_else(|e| e.into_inner());
        }
    }
}

#[derive(Default)]
pub struct SharedCounters {
    files: AtomicU64,
    dirs: AtomicU64,
    logical: AtomicU64,
    allocated: AtomicU64,
    skipped: AtomicU64,
    hardlinks: AtomicU64,
    aggregating: AtomicBool,
    done: AtomicBool,
    current_path: Mutex<String>,
}

fn system_time_ms(t: std::io::Result<SystemTime>) -> i64 {
    t.ok()
        .and_then(|st| st.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn should_skip_pseudo_fs(path: &Path, scanning_root: bool) -> bool {
    let s = path.to_string_lossy();
    let always_skip = s == "/dev"
        || s.starts_with("/dev/")
        || s == "/System/Volumes/VM"
        || s.starts_with("/System/Volumes/VM/")
        || s == "/System/Volumes/Preboot"
        || s.starts_with("/System/Volumes/Preboot/")
        || s == "/System/Volumes/Update"
        || s.starts_with("/System/Volumes/Update/")
        || s == "/System/Volumes/Recovery"
        || s.starts_with("/System/Volumes/Recovery/")
        || s == "/System/Volumes/Hardware"
        || s.starts_with("/System/Volumes/Hardware/")
        || s == "/System/Volumes/iSCPreboot"
        || s.starts_with("/System/Volumes/iSCPreboot/")
        || s == "/System/Volumes/xarts"
        || s.starts_with("/System/Volumes/xarts/")
        || s == "/System/Volumes/FieldService"
        || s.starts_with("/System/Volumes/FieldService/");
    if always_skip {
        return true;
    }
    if scanning_root {
        // Avoid double-counting APFS firmlinked Data volume and separate mounted external drives
        return s == "/System/Volumes/Data"
            || s.starts_with("/System/Volumes/Data/")
            || s == "/Volumes"
            || s.starts_with("/Volumes/");
    }
    false
}

pub fn categorize_path(path: &Path, is_dir: bool) -> String {
    let s = path.to_string_lossy();
    let lower = s.to_ascii_lowercase();
    if lower.contains("/deriveddata")
        || lower.contains("/coresimulator")
        || lower.contains("/xcode/")
    {
        return "xcode".into();
    }
    if lower.contains("/node_modules")
        || lower.ends_with("/target")
        || lower.contains("/target/")
        || lower.contains("/.next")
        || lower.contains("/.gradle")
        || lower.contains("/.venv")
    {
        return "dev-build".into();
    }
    if lower.contains("/library/caches")
        || lower.contains("/.npm")
        || lower.contains("/.cargo/registry")
        || lower.contains("/homebrew")
        || lower.contains("/pnpm")
        || lower.contains("/.yarn")
    {
        return "caches".into();
    }
    if lower.contains("/library/logs") || lower.ends_with(".log") {
        return "logs".into();
    }
    if lower.contains("/mobilesync/backup") {
        return "ios-backup".into();
    }
    if lower.contains("/downloads/") || lower.ends_with("/downloads") {
        return "downloads".into();
    }
    if lower.contains("/docker") || lower.ends_with("docker.raw") || lower.ends_with(".qcow2") {
        return "docker".into();
    }
    if lower.contains("/library/application support") {
        return "app-support".into();
    }
    if !is_dir {
        if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
            match ext.to_ascii_lowercase().as_str() {
                "dmg" | "pkg" | "mpkg" | "iso" | "xip" | "cdr" => return "installers".into(),
                "mp4" | "mov" | "mkv" | "avi" | "m4v" | "webm" => return "videos".into(),
                "jpg" | "jpeg" | "png" | "heic" | "heif" | "webp" | "gif" | "bmp" | "svg"
                | "raw" | "dng" | "tiff" | "tif" => return "photos".into(),
                "zip" | "tar" | "gz" | "tgz" | "bz2" | "7z" | "rar" | "xz" => {
                    return "archives".into()
                }
                "pdf" | "doc" | "docx" | "rtf" | "csv" | "pages" | "key" | "xls" | "xlsx"
                | "md" | "markdown" | "txt" => return "documents".into(),
                "mp3" | "wav" | "flac" | "m4a" | "aac" => return "audio".into(),
                _ => {}
            }
        }
    }
    if lower.starts_with("/system")
        || lower.starts_with("/usr")
        || lower.starts_with("/bin")
        || lower.starts_with("/sbin")
        || lower.contains(".app/")
        || lower.ends_with(".app")
    {
        return "system".into();
    }
    "other".into()
}

pub fn category_label(cat: &str) -> &'static str {
    match cat {
        "caches" => "Caches",
        "logs" => "Logs",
        "xcode" => "Xcode & Simulators",
        "dev-build" => "Dev Build Artifacts",
        "ios-backup" => "iOS Backups",
        "downloads" => "Downloads",
        "docker" => "Docker Images",
        "app-support" => "App Support",
        "installers" => "Installers",
        "videos" => "Videos",
        "photos" => "Photos",
        "archives" => "Archives",
        "documents" => "Documents",
        "audio" => "Audio",
        "system" => "System & Apps",
        _ => "Other Files",
    }
}

pub fn scan_directory_sync(
    job_id: String,
    root_path: PathBuf,
    options: &ScanOptions,
    control: Option<Arc<ScanControl>>,
    counters: Option<Arc<SharedCounters>>,
) -> Result<ScanIndex> {
    let start = Instant::now();
    let canonical_root = std::fs::canonicalize(&root_path).unwrap_or_else(|_| root_path.clone());
    if !canonical_root.exists() {
        return Err(anyhow!(
            "Target path does not exist: {}",
            canonical_root.display()
        ));
    }

    let mut nodes: Vec<FileNode> = Vec::with_capacity(4096);
    let mut path_to_id: HashMap<String, usize> = HashMap::with_capacity(4096);
    let mut seen_hardlinks: HashSet<(u64, u64)> = HashSet::new();
    let mut seen_dirs: HashSet<(u64, u64)> = HashSet::new();
    let scanning_root = canonical_root == Path::new("/");

    let root_meta = std::fs::metadata(&canonical_root)?;
    if !root_meta.is_dir() {
        return Err(anyhow!(
            "Target path is not a directory: {}",
            canonical_root.display()
        ));
    }
    let is_root_symlink = std::fs::symlink_metadata(&canonical_root)
        .map(|m| m.file_type().is_symlink())
        .unwrap_or(false);
    seen_dirs.insert((root_meta.st_dev(), root_meta.st_ino()));
    let root_str = canonical_root.to_string_lossy().to_string();
    let root_name = canonical_root
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| root_str.clone());
    let (root_risk, root_reason) = classify_node_risk_fast(&canonical_root, true, 0, root_meta.st_flags());

    nodes.push(FileNode {
        id: 0,
        parent_id: None,
        name: root_name,
        path: root_str.clone(),
        is_dir: true,
        is_symlink: is_root_symlink,
        logical_size: 0,
        allocated_size: 0,
        file_count: 0,
        dir_count: 0,
        modified_ms: system_time_ms(root_meta.modified()),
        dev: root_meta.st_dev(),
        ino: root_meta.st_ino(),
        nlink: root_meta.st_nlink(),
        risk_tier: root_risk,
        risk_reason: root_reason,
        category: categorize_path(&canonical_root, true),
        children: Vec::new(),
    });
    path_to_id.insert(root_str.clone(), 0);

    let mut walker = WalkDir::new(&canonical_root)
        .skip_hidden(!options.include_hidden)
        .follow_links(options.follow_symlinks)
        .sort(false);
    if let Some(depth) = options.max_depth {
        walker = walker.max_depth(depth);
    }

    let mut total_files: u64 = 0;
    let mut total_dirs: u64 = 0;
    let mut total_logical: u64 = 0;
    let mut total_allocated: u64 = 0;
    let mut hardlinks_deduped: u64 = 0;
    let mut skipped_errors: u64 = 0;

    let walker = walker.process_read_dir(move |_depth, _path, _state, children| {
        children.retain(|res| match res {
            Ok(entry) => !should_skip_pseudo_fs(&entry.path(), scanning_root),
            Err(_) => true,
        });
    });

    let mut was_cancelled = false;
    for (idx, entry_res) in walker.into_iter().enumerate() {
        if let Some(ref ctrl) = control {
            if idx % 256 == 0 {
                ctrl.wait_if_paused();
                if ctrl.is_cancelled() {
                    was_cancelled = true;
                    break;
                }
            }
        }

        let entry = match entry_res {
            Ok(e) => e,
            Err(_) => {
                skipped_errors += 1;
                if let Some(ref c) = counters {
                    c.skipped.fetch_add(1, Ordering::Relaxed);
                }
                continue;
            }
        };

        let path = entry.path();
        if path == canonical_root || should_skip_pseudo_fs(&path, scanning_root) {
            continue;
        }

        let meta = match entry.metadata() {
            Ok(m) => m,
            Err(_) => {
                skipped_errors += 1;
                if let Some(ref c) = counters {
                    c.skipped.fetch_add(1, Ordering::Relaxed);
                }
                continue;
            }
        };

        let is_symlink = entry.file_type().is_symlink();
        let is_dir = !is_symlink && meta.is_dir();

        const SF_DATALESS: u32 = 0x4000_0000;
        let is_dataless = (meta.st_flags() & SF_DATALESS) != 0;
        if options.skip_cloud_unmaterialized && is_dataless && !is_dir {
            continue;
        }

        let logical_size = if is_dir { 0 } else { meta.st_size() };
        let mut allocated_size = if is_dir {
            0
        } else {
            meta.st_blocks().saturating_mul(512)
        };
        let dev = meta.st_dev();
        let ino = meta.st_ino();
        let nlink = meta.st_nlink();

        if is_dir && !seen_dirs.insert((dev, ino)) {
            continue;
        }
        if !is_dir && !is_symlink && nlink > 1 && !seen_hardlinks.insert((dev, ino)) {
            allocated_size = 0;
            hardlinks_deduped += 1;
            if let Some(ref c) = counters {
                c.hardlinks.fetch_add(1, Ordering::Relaxed);
            }
        }

        let path_str = path.to_string_lossy().to_string();
        if path_to_id.contains_key(&path_str) {
            continue;
        }

        let parent_id = path
            .parent()
            .and_then(|p| path_to_id.get(&p.to_string_lossy().to_string()).copied())
            .unwrap_or(0);

        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| path_str.clone());
        let modified_ms = system_time_ms(meta.modified());
        let (risk_tier, risk_reason) = classify_node_risk_fast(&path, is_dir, logical_size, meta.st_flags());
        let category = categorize_path(&path, is_dir);

        let node_id = nodes.len();
        nodes.push(FileNode {
            id: node_id,
            parent_id: Some(parent_id),
            name,
            path: path_str.clone(),
            is_dir,
            is_symlink,
            logical_size,
            allocated_size,
            file_count: if is_dir { 0 } else { 1 },
            dir_count: 0,
            modified_ms,
            dev,
            ino,
            nlink,
            risk_tier,
            risk_reason,
            category,
            children: Vec::new(),
        });
        path_to_id.insert(path_str.clone(), node_id);
        nodes[parent_id].children.push(node_id);

        if is_dir {
            total_dirs += 1;
            if let Some(ref c) = counters {
                c.dirs.fetch_add(1, Ordering::Relaxed);
            }
        } else {
            total_files += 1;
            total_logical = total_logical.saturating_add(logical_size);
            total_allocated = total_allocated.saturating_add(allocated_size);
            if let Some(ref c) = counters {
                c.files.fetch_add(1, Ordering::Relaxed);
                c.logical.fetch_add(logical_size, Ordering::Relaxed);
                c.allocated.fetch_add(allocated_size, Ordering::Relaxed);
            }
        }

        if idx % 512 == 0 {
            if let Some(ref c) = counters {
                if let Ok(mut cur) = c.current_path.try_lock() {
                    *cur = path_str;
                }
            }
        }
    }

    // Bottom-up iterative aggregation (skip when cancelled)
    if !was_cancelled {
        if let Some(ref c) = counters {
            c.aggregating.store(true, Ordering::Release);
        }
        let mut order = Vec::with_capacity(nodes.len());
        let mut stack = vec![0usize];
        while let Some(id) = stack.pop() {
            order.push(id);
            for &child in &nodes[id].children {
                if nodes[child].is_dir {
                    stack.push(child);
                }
            }
        }
        for &id in order.iter().rev() {
            let mut lsum = 0u64;
            let mut asum = 0u64;
            let mut fsum = 0u64;
            let mut dsum = 0u64;
            for &child_id in &nodes[id].children {
                let c = &nodes[child_id];
                lsum = lsum.saturating_add(c.logical_size);
                asum = asum.saturating_add(c.allocated_size);
                fsum = fsum.saturating_add(c.file_count);
                dsum = dsum.saturating_add(c.dir_count + if c.is_dir { 1 } else { 0 });
            }
            nodes[id].logical_size = lsum;
            nodes[id].allocated_size = asum;
            nodes[id].file_count = fsum;
            nodes[id].dir_count = dsum;
        }
    }

    Ok(ScanIndex {
        id: job_id,
        root_path: root_str,
        root_node_id: 0,
        nodes,
        path_to_id,
        total_files,
        total_dirs,
        total_logical_bytes: total_logical,
        total_allocated_bytes: total_allocated,
        hardlinks_deduped,
        skipped_errors,
        elapsed_ms: start.elapsed().as_millis() as u64,
    })
}

pub fn start_scan_job(
    app: AppHandle,
    db: Arc<Database>,
    scans: Arc<DashMap<String, Arc<ScanIndex>>>,
    controls: Arc<DashMap<String, Arc<ScanControl>>>,
    target_path: String,
    options: ScanOptions,
) -> Result<String> {
    let job_id = Uuid::new_v4().to_string();
    let expanded = expand_tilde(&target_path);
    let root_path = PathBuf::from(&expanded);
    if !root_path.exists() {
        return Err(anyhow!("Path does not exist: {}", expanded));
    }
    if !root_path.is_dir() {
        return Err(anyhow!("Target path is not a directory: {}", expanded));
    }

    let ctrl = Arc::new(ScanControl::new());
    controls.insert(job_id.clone(), ctrl.clone());

    let counters = Arc::new(SharedCounters::default());
    let start = Instant::now();

    let app_emit = app.clone();
    let jid_emit = job_id.clone();
    let root_emit = expanded.clone();
    let ctrl_emit = ctrl.clone();
    let counters_emit = counters.clone();
    std::thread::spawn(move || {
        while !counters_emit.done.load(Ordering::Acquire) {
            let phase = if ctrl_emit.is_cancelled() {
                ScanPhase::Cancelled
            } else if ctrl_emit.is_paused() {
                ScanPhase::Paused
            } else if counters_emit.aggregating.load(Ordering::Acquire) {
                ScanPhase::Aggregating
            } else {
                ScanPhase::Walking
            };
            let current_path = counters_emit
                .current_path
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .clone();
            if counters_emit.done.load(Ordering::Acquire) {
                break;
            }
            let _ = app_emit.emit(
                "scan:progress",
                ScanProgressEvent {
                    job_id: jid_emit.clone(),
                    root_path: root_emit.clone(),
                    phase,
                    files_scanned: counters_emit.files.load(Ordering::Relaxed),
                    dirs_scanned: counters_emit.dirs.load(Ordering::Relaxed),
                    logical_bytes: counters_emit.logical.load(Ordering::Relaxed),
                    allocated_bytes: counters_emit.allocated.load(Ordering::Relaxed),
                    current_path,
                    elapsed_ms: start.elapsed().as_millis() as u64,
                    skipped_errors: counters_emit.skipped.load(Ordering::Relaxed),
                    hardlinks_deduped: counters_emit.hardlinks.load(Ordering::Relaxed),
                },
            );
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
    });

    let jid_work = job_id.clone();
    std::thread::spawn(move || {
        let result = scan_directory_sync(
            jid_work.clone(),
            root_path,
            &options,
            Some(ctrl.clone()),
            Some(counters.clone()),
        );
        counters.done.store(true, Ordering::Release);
        let cancelled = ctrl.is_cancelled();
        controls.remove(&jid_work);

        match result {
            Ok(index) => {
                let complete = ScanCompleteEvent {
                    job_id: jid_work.clone(),
                    root_path: index.root_path.clone(),
                    root_node_id: index.root_node_id,
                    total_files: index.total_files,
                    total_dirs: index.total_dirs,
                    total_logical_bytes: index.total_logical_bytes,
                    total_allocated_bytes: index.total_allocated_bytes,
                    hardlinks_deduped: index.hardlinks_deduped,
                    skipped_errors: index.skipped_errors,
                    elapsed_ms: index.elapsed_ms,
                    cancelled,
                    error: None,
                };
                if !cancelled {
                    // Keep memory bounded: evict older scans if 2 or more are already cached
                    if scans.len() >= 2 {
                        scans.clear();
                    }
                    let idx_arc = Arc::new(index);
                    scans.insert(jid_work, idx_arc.clone());
                    let _ = app.emit("scan:complete", complete);

                    let db_bg = db;
                    std::thread::spawn(move || {
                        let mut entries: Vec<(String, u64, u64)> = idx_arc
                            .nodes
                            .iter()
                            .filter(|n| n.is_dir && (n.allocated_size > 0 || n.logical_size > 0))
                            .map(|n| (n.path.clone(), n.logical_size, n.allocated_size))
                            .collect();
                        if entries.len() > 50_000 {
                            entries.select_nth_unstable_by(50_000, |a, b| {
                                b.2.max(b.1).cmp(&a.2.max(a.1))
                            });
                            entries.truncate(50_000);
                        }
                        let _ = db_bg.save_folder_sizes(&entries);
                    });
                } else {
                    let _ = app.emit("scan:complete", complete);
                }
            }
            Err(err) => {
                let _ = app.emit(
                    "scan:complete",
                    ScanCompleteEvent {
                        job_id: jid_work,
                        root_path: expanded,
                        root_node_id: 0,
                        total_files: 0,
                        total_dirs: 0,
                        total_logical_bytes: 0,
                        total_allocated_bytes: 0,
                        hardlinks_deduped: 0,
                        skipped_errors: 0,
                        elapsed_ms: start.elapsed().as_millis() as u64,
                        cancelled,
                        error: Some(err.to_string()),
                    },
                );
            }
        }
    });

    Ok(job_id)
}

pub fn expand_tilde(path: &str) -> String {
    if path == "~" {
        return dirs::home_dir()
            .map(|h| h.to_string_lossy().to_string())
            .unwrap_or_else(|| path.to_string());
    }
    if let Some(rest) = path.strip_prefix("~/") {
        if let Some(home) = dirs::home_dir() {
            return home.join(rest).to_string_lossy().to_string();
        }
    }
    path.to_string()
}

pub fn build_breadcrumbs(index: &ScanIndex, mut node_id: usize) -> Vec<BreadcrumbItem> {
    let mut crumbs = Vec::new();
    let mut guard = 0;
    while guard < 128 {
        if let Some(n) = index.nodes.get(node_id) {
            crumbs.push(BreadcrumbItem {
                id: n.id,
                name: n.name.clone(),
                path: n.path.clone(),
            });
            if let Some(pid) = n.parent_id {
                node_id = pid;
                guard += 1;
            } else {
                break;
            }
        } else {
            break;
        }
    }
    crumbs.reverse();
    crumbs
}

pub fn get_tree_node(
    index: &ScanIndex,
    node_id: usize,
    sort_by: SortField,
    offset: usize,
    limit: usize,
) -> Result<PagedChildren> {
    let node = index
        .nodes
        .get(node_id)
        .ok_or_else(|| anyhow!("Node id {} not found", node_id))?;

    let mut child_ids = node.children.clone();
    child_ids.sort_by(|&a, &b| {
        let na = &index.nodes[a];
        let nb = &index.nodes[b];
        match sort_by {
            SortField::Size => nb
                .allocated_size
                .cmp(&na.allocated_size)
                .then_with(|| nb.logical_size.cmp(&na.logical_size))
                .then_with(|| na.name.to_lowercase().cmp(&nb.name.to_lowercase()))
                .then_with(|| na.name.cmp(&nb.name))
                .then_with(|| na.id.cmp(&nb.id)),
            SortField::LogicalSize => nb
                .logical_size
                .cmp(&na.logical_size)
                .then_with(|| na.name.to_lowercase().cmp(&nb.name.to_lowercase()))
                .then_with(|| na.name.cmp(&nb.name))
                .then_with(|| na.id.cmp(&nb.id)),
            SortField::Name => na
                .name
                .to_lowercase()
                .cmp(&nb.name.to_lowercase())
                .then_with(|| na.name.cmp(&nb.name))
                .then_with(|| na.id.cmp(&nb.id)),
            SortField::Modified => nb
                .modified_ms
                .cmp(&na.modified_ms)
                .then_with(|| na.name.to_lowercase().cmp(&nb.name.to_lowercase()))
                .then_with(|| na.name.cmp(&nb.name))
                .then_with(|| na.id.cmp(&nb.id)),
            SortField::Files => nb
                .file_count
                .cmp(&na.file_count)
                .then_with(|| na.name.to_lowercase().cmp(&nb.name.to_lowercase()))
                .then_with(|| na.name.cmp(&nb.name))
                .then_with(|| na.id.cmp(&nb.id)),
            SortField::Kind => na
                .category
                .cmp(&nb.category)
                .then_with(|| na.name.to_lowercase().cmp(&nb.name.to_lowercase()))
                .then_with(|| na.name.cmp(&nb.name))
                .then_with(|| na.id.cmp(&nb.id)),
        }
    });

    let total_children = child_ids.len();
    let page_limit = limit.clamp(1, 500);
    let children = child_ids
        .into_iter()
        .skip(offset)
        .take(page_limit)
        .map(|id| index.nodes[id].to_summary())
        .collect();

    Ok(PagedChildren {
        scan_id: index.id.clone(),
        node: node.to_summary(),
        breadcrumbs: build_breadcrumbs(index, node_id),
        children,
        total_children,
        offset,
        limit: page_limit,
    })
}

fn build_treemap_children(
    index: &ScanIndex,
    parent_id: usize,
    depth: usize,
    min_percent: f64,
) -> Vec<TreemapBucket> {
    if depth == 0 {
        return Vec::new();
    }
    let parent = &index.nodes[parent_id];
    let total = parent.allocated_size.max(parent.logical_size).max(1);
    let mut ids = parent.children.clone();
    ids.sort_by(|&a, &b| {
        let sa = index.nodes[a]
            .allocated_size
            .max(index.nodes[a].logical_size);
        let sb = index.nodes[b]
            .allocated_size
            .max(index.nodes[b].logical_size);
        sb.cmp(&sa)
            .then_with(|| index.nodes[a].name.to_lowercase().cmp(&index.nodes[b].name.to_lowercase()))
            .then_with(|| index.nodes[a].name.cmp(&index.nodes[b].name))
            .then_with(|| a.cmp(&b))
    });

    let mut buckets = Vec::new();
    let mut other_alloc = 0u64;
    let mut other_logic = 0u64;
    let mut other_files = 0u64;
    let mut other_count = 0usize;

    for cid in ids {
        let child = &index.nodes[cid];
        let size = child.allocated_size.max(child.logical_size);
        if size == 0 {
            continue;
        }
        let pct = (size as f64 / total as f64) * 100.0;
        if pct < min_percent || buckets.len() >= 20 {
            other_alloc = other_alloc.saturating_add(child.allocated_size);
            other_logic = other_logic.saturating_add(child.logical_size);
            other_files = other_files.saturating_add(child.file_count);
            other_count += 1;
        } else {
            let sub = if child.is_dir && depth > 1 {
                build_treemap_children(index, cid, depth - 1, min_percent.max(2.0))
            } else {
                Vec::new()
            };
            buckets.push(TreemapBucket {
                node_id: child.id,
                name: child.name.clone(),
                path: child.path.clone(),
                is_dir: child.is_dir,
                is_other_bucket: false,
                logical_size: child.logical_size,
                allocated_size: child.allocated_size,
                percent_of_parent: pct,
                file_count: child.file_count,
                risk_tier: child.risk_tier,
                category: child.category.clone(),
                children: sub,
            });
        }
    }

    if other_count > 0 && (other_alloc > 0 || other_logic > 0) {
        let size = other_alloc.max(other_logic);
        buckets.push(TreemapBucket {
            node_id: usize::MAX - parent_id,
            name: format!("Other ({} items)", other_count),
            path: parent.path.clone(),
            is_dir: false,
            is_other_bucket: true,
            logical_size: other_logic,
            allocated_size: other_alloc,
            percent_of_parent: (size as f64 / total as f64) * 100.0,
            file_count: other_files,
            risk_tier: RiskTier::Review,
            category: "other".into(),
            children: Vec::new(),
        });
    }

    buckets
}

pub fn get_treemap_buckets(
    index: &ScanIndex,
    root_node_id: usize,
    depth: usize,
    min_percent: f64,
) -> Result<TreemapPayload> {
    let root = index
        .nodes
        .get(root_node_id)
        .ok_or_else(|| anyhow!("Root node {} not found", root_node_id))?;

    let safe_min_percent = if min_percent.is_finite() {
        min_percent.clamp(0.2, 25.0)
    } else {
        1.5
    };
    let buckets = build_treemap_children(
        index,
        root_node_id,
        depth.clamp(1, 4),
        safe_min_percent,
    );

    let mut cat_map: HashMap<String, (u64, u64, u64, bool, bool)> = HashMap::new();
    let mut safe_bytes = 0u64;
    let mut review_bytes = 0u64;
    let mut protected_bytes = 0u64;

    let mut stack = vec![root_node_id];
    while let Some(id) = stack.pop() {
        let n = &index.nodes[id];
        if n.is_dir {
            for &cid in &n.children {
                stack.push(cid);
            }
        } else {
            let b = n.allocated_size.max(n.logical_size);
            match n.risk_tier {
                RiskTier::Safe => safe_bytes = safe_bytes.saturating_add(b),
                RiskTier::Review => review_bytes = review_bytes.saturating_add(b),
                RiskTier::Protected => protected_bytes = protected_bytes.saturating_add(b),
            }
            let entry = cat_map
                .entry(n.category.clone())
                .or_insert((0, 0, 0, false, false));
            entry.0 = entry.0.saturating_add(b);
            if n.risk_tier != RiskTier::Protected {
                entry.1 = entry.1.saturating_add(b);
            }
            entry.2 = entry.2.saturating_add(1);
            match n.risk_tier {
                RiskTier::Safe => entry.3 = true,
                RiskTier::Review => entry.4 = true,
                RiskTier::Protected => {}
            }
        }
    }

    let mut categories: Vec<CategoryBreakdown> = cat_map
        .into_iter()
        .map(|(cat, (bytes, reclaim, count, has_safe, has_review))| {
            let tier = if !has_safe && !has_review {
                RiskTier::Protected
            } else if has_safe && !has_review {
                RiskTier::Safe
            } else {
                RiskTier::Review
            };
            CategoryBreakdown {
                label: category_label(&cat).to_string(),
                category: cat,
                bytes,
                reclaimable_bytes: reclaim,
                file_count: count,
                risk_tier: tier,
            }
        })
        .collect();
    categories.sort_by(|a, b| b.bytes.cmp(&a.bytes).then_with(|| a.label.cmp(&b.label)));

    Ok(TreemapPayload {
        scan_id: index.id.clone(),
        root: root.to_summary(),
        breadcrumbs: build_breadcrumbs(index, root_node_id),
        buckets,
        categories,
        reclaimable_safe_bytes: safe_bytes,
        reclaimable_review_bytes: review_bytes,
        protected_bytes,
    })
}
