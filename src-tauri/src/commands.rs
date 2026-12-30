use crate::apps;
use crate::cleaner::{self, PendingConfirmToken};
use crate::db::Database;
use crate::duplicates;
use crate::executor;
use crate::finder;
use crate::macos;
use crate::models::*;
use crate::scanner::{self, ScanControl, ScanIndex};
use crate::thumbs;
use chrono::Utc;
use dashmap::DashMap;
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::HashMap;
use std::path::Path;
use std::process::Child;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, State};

pub struct AppState {
    pub db: Arc<Database>,
    pub scans: Arc<DashMap<String, Arc<ScanIndex>>>,
    pub scan_controls: Arc<DashMap<String, Arc<ScanControl>>>,
    pub dup_results: Arc<DashMap<String, DuplicateScanResult>>,
    pub dup_cancels: Arc<DashMap<String, Arc<AtomicBool>>>,
    pub confirm_tokens: Arc<DashMap<String, PendingConfirmToken>>,
    pub ql_child: Mutex<Option<(String, Child)>>,
    pub fs_watchers: Mutex<HashMap<String, RecommendedWatcher>>,
}

impl AppState {
    pub fn new() -> anyhow::Result<Self> {
        Ok(Self {
            db: Arc::new(Database::open_default()?),
            scans: Arc::new(DashMap::new()),
            scan_controls: Arc::new(DashMap::new()),
            dup_results: Arc::new(DashMap::new()),
            dup_cancels: Arc::new(DashMap::new()),
            confirm_tokens: Arc::new(DashMap::new()),
            ql_child: Mutex::new(None),
            fs_watchers: Mutex::new(HashMap::new()),
        })
    }
}

#[tauri::command]
pub fn start_scan(
    app: AppHandle,
    state: State<'_, AppState>,
    target_path: String,
    options: Option<ScanOptions>,
) -> Result<String, String> {
    scanner::start_scan_job(
        app,
        state.db.clone(),
        state.scans.clone(),
        state.scan_controls.clone(),
        target_path,
        options.unwrap_or_default(),
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pause_scan(state: State<'_, AppState>, job_id: String) -> Result<(), String> {
    if let Some(ctrl) = state.scan_controls.get(&job_id) {
        ctrl.pause();
    }
    Ok(())
}

#[tauri::command]
pub fn resume_scan(state: State<'_, AppState>, job_id: String) -> Result<(), String> {
    if let Some(ctrl) = state.scan_controls.get(&job_id) {
        ctrl.resume();
    }
    Ok(())
}

#[tauri::command]
pub fn cancel_scan(state: State<'_, AppState>, job_id: String) -> Result<(), String> {
    if let Some(ctrl) = state.scan_controls.get(&job_id) {
        ctrl.cancel();
    }
    Ok(())
}

#[tauri::command]
pub async fn get_tree_node(
    state: State<'_, AppState>,
    scan_id: String,
    node_id: usize,
    sort_by: Option<SortField>,
    offset: Option<usize>,
    limit: Option<usize>,
) -> Result<PagedChildren, String> {
    let idx = state
        .scans
        .get(&scan_id)
        .ok_or_else(|| format!("Scan '{}' not found", scan_id))?
        .clone();
    let sort = sort_by.unwrap_or(SortField::Size);
    let off = offset.unwrap_or(0);
    let lim = limit.unwrap_or(100);
    tauri::async_runtime::spawn_blocking(move || {
        scanner::get_tree_node(&idx, node_id, sort, off, lim)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_treemap_buckets(
    state: State<'_, AppState>,
    scan_id: String,
    root_node_id: Option<usize>,
    depth: Option<usize>,
    min_percent: Option<f64>,
) -> Result<TreemapPayload, String> {
    let idx = state
        .scans
        .get(&scan_id)
        .ok_or_else(|| format!("Scan '{}' not found", scan_id))?
        .clone();
    let root_id = root_node_id.unwrap_or(0);
    let d = depth.unwrap_or(2);
    let mp = min_percent.unwrap_or(1.5);
    tauri::async_runtime::spawn_blocking(move || {
        scanner::get_treemap_buckets(&idx, root_id, d, mp)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn run_cleanup_classifier(
    state: State<'_, AppState>,
    scan_id: String,
    custom_rules: Option<Vec<CustomCleanupRule>>,
) -> Result<CleanupReport, String> {
    let idx = state
        .scans
        .get(&scan_id)
        .ok_or_else(|| format!("Scan '{}' not found", scan_id))?
        .clone();
    let rules = custom_rules.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || cleaner::run_cleanup_classifier(&idx, &rules))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn preview_cleanup(
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<DryRunSummary, String> {
    let confirm_tokens = state.confirm_tokens.clone();
    let scans = state.scans.clone();
    tauri::async_runtime::spawn_blocking(move || {
        cleaner::preview_cleanup(&confirm_tokens, &scans, &paths)
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn start_duplicate_scan(
    app: AppHandle,
    state: State<'_, AppState>,
    scan_id: String,
    min_size_bytes: Option<u64>,
) -> Result<String, String> {
    let idx = state
        .scans
        .get(&scan_id)
        .ok_or_else(|| format!("Scan '{}' not found", scan_id))?
        .clone();
    duplicates::start_duplicate_scan_job(
        app,
        state.dup_results.clone(),
        state.dup_cancels.clone(),
        idx,
        min_size_bytes.unwrap_or(1024 * 1024),
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn cancel_duplicate_scan(state: State<'_, AppState>, job_id: String) -> Result<(), String> {
    if let Some(flag) = state.dup_cancels.get(&job_id) {
        flag.store(true, Ordering::Relaxed);
    }
    Ok(())
}

#[tauri::command]
pub fn apply_smart_selection(
    groups: Vec<DuplicateGroup>,
    strategy: SmartSelectionStrategy,
) -> Result<Vec<DuplicateGroup>, String> {
    Ok(duplicates::apply_smart_selection(groups, strategy))
}

#[tauri::command]
pub async fn execute_cleanup(
    state: State<'_, AppState>,
    request: CleanupExecutionRequest,
) -> Result<CleanupResult, String> {
    let db = state.db.clone();
    let confirm_tokens = state.confirm_tokens.clone();
    tauri::async_runtime::spawn_blocking(move || {
        executor::execute_cleanup(&db, &confirm_tokens, request)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_audit_history(state: State<'_, AppState>) -> Result<Vec<CleanupBatch>, String> {
    state.db.list_audit_batches().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn restore_from_trash(
    state: State<'_, AppState>,
    batch_id: String,
) -> Result<RestoreResult, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || executor::restore_from_trash(&db, &batch_id))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn check_full_disk_access() -> PermissionStatus {
    macos::check_full_disk_access()
}

#[tauri::command]
pub fn open_fda_settings() -> Result<(), String> {
    macos::open_fda_settings().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn trigger_quick_look(state: State<'_, AppState>, path: String) -> Result<(), String> {
    let expanded = scanner::expand_tilde(&path);
    macos::trigger_quick_look(&state.ql_child, &expanded).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn reveal_in_finder(path: String) -> Result<(), String> {
    macos::reveal_in_finder(&path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn open_with_default(path: String) -> Result<(), String> {
    macos::open_with_default(&path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn open_in_terminal(path: String) -> Result<(), String> {
    macos::open_in_terminal(&path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_finder_tags(path: String) -> Vec<FinderTag> {
    let expanded = scanner::expand_tilde(&path);
    macos::get_finder_tags(&expanded)
}

#[tauri::command]
pub fn set_finder_tags(path: String, tags: Vec<FinderTag>) -> Result<(), String> {
    let expanded = scanner::expand_tilde(&path);
    macos::set_finder_tags(&expanded, tags).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_disk_volumes() -> Result<Vec<VolumeInfo>, String> {
    tauri::async_runtime::spawn_blocking(macos::get_disk_volumes)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_home_dir() -> String {
    dirs::home_dir()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|| "/".into())
}

#[tauri::command]
pub async fn finder_list_directory(
    state: State<'_, AppState>,
    request: FinderListRequest,
) -> Result<FinderListResponse, String> {
    let idx = request
        .scan_id
        .as_ref()
        .and_then(|id| state.scans.get(id).map(|r| r.clone()));
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        finder::list_directory(request, idx.as_deref(), Some(db.as_ref()))
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn batch_rename_preview(paths: Vec<String>, rule: RenameRule) -> RenamePreview {
    finder::compute_rename_preview(&paths, &rule)
}

#[tauri::command]
pub async fn batch_rename_execute(paths: Vec<String>, rule: RenameRule) -> Result<RenameResult, String> {
    tauri::async_runtime::spawn_blocking(move || finder::execute_batch_rename(&paths, &rule))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn finder_move_items(
    sources: Vec<String>,
    target_dir: String,
) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || finder::move_items(&sources, &target_dir))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn finder_copy_items(
    sources: Vec<String>,
    target_dir: String,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || finder::copy_items(&sources, &target_dir))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn finder_compress_items(sources: Vec<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || finder::compress_items(&sources))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn finder_extract_archive(archive_path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || finder::extract_archive(&archive_path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn finder_create_entry(
    parent_dir: String,
    name: String,
    is_dir: bool,
) -> Result<String, String> {
    finder::create_entry(&parent_dir, &name, is_dir).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn finder_rename_item(path: String, new_name: String) -> Result<String, String> {
    finder::rename_item(&path, &new_name).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn finder_duplicate_items(sources: Vec<String>) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || finder::duplicate_items(&sources))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn finder_read_preview(path: String) -> Result<FilePreviewPayload, String> {
    tauri::async_runtime::spawn_blocking(move || finder::read_file_preview(&path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_file_thumbnail(
    path: String,
    max_size: Option<u32>,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        thumbs::get_file_thumbnail(&path, max_size.unwrap_or(128))
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_path_size(path: String) -> Result<PathSizeResult, String> {
    tauri::async_runtime::spawn_blocking(move || finder::get_path_size(&path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn watch_directory(
    app: AppHandle,
    state: State<'_, AppState>,
    pane_id: String,
    path: String,
) -> Result<(), String> {
    let mut watchers = state
        .fs_watchers
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    watchers.remove(&pane_id);

    if path.is_empty() || path.starts_with("pier://") || path.starts_with("harbor://") {
        return Ok(());
    }
    let expanded = scanner::expand_tilde(&path);
    let watch_path = Path::new(&expanded);
    if !watch_path.exists() || !watch_path.is_dir() {
        return Ok(());
    }

    let last_emit = Arc::new(AtomicI64::new(0));
    let app_clone = app.clone();
    let pane_clone = pane_id.clone();
    let path_clone = expanded.clone();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        if res.is_err() {
            return;
        }
        let now = Utc::now().timestamp_millis();
        let prev = last_emit.load(Ordering::Relaxed);
        if now - prev < 250 {
            return;
        }
        last_emit.store(now, Ordering::Relaxed);
        let _ = app_clone.emit(
            "finder:fs-changed",
            FsChangeEvent {
                pane_id: pane_clone.clone(),
                path: path_clone.clone(),
            },
        );
    })
    .map_err(|e| e.to_string())?;

    if watcher.watch(watch_path, RecursiveMode::NonRecursive).is_ok() {
        watchers.insert(pane_id, watcher);
    }
    Ok(())
}

#[tauri::command]
pub async fn get_trash_info() -> Result<TrashInfo, String> {
    tauri::async_runtime::spawn_blocking(executor::get_trash_info)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn empty_trash() -> Result<u64, String> {
    tauri::async_runtime::spawn_blocking(executor::empty_trash)
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn put_back_trash_items(
    state: State<'_, AppState>,
    trash_paths: Vec<String>,
) -> Result<RestoreResult, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || executor::put_back_trash_items(&db, &trash_paths))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn list_installed_apps() -> Result<Vec<InstalledAppInfo>, String> {
    tauri::async_runtime::spawn_blocking(apps::list_installed_apps)
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn mount_disk_image(image_path: String) -> Result<MountImageResult, String> {
    tauri::async_runtime::spawn_blocking(move || macos::mount_disk_image(&image_path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn unmount_volume(
    mount_point: String,
    force: Option<bool>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        macos::unmount_volume(&mount_point, force.unwrap_or(false))
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn inspect_app_installer(path: String) -> Result<AppInstallInspection, String> {
    tauri::async_runtime::spawn_blocking(move || apps::inspect_app_installer(&path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn install_app(
    state: State<'_, AppState>,
    request: AppInstallRequest,
) -> Result<AppInstallResult, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || apps::install_app(&db, request))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn open_pkg_installer(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || apps::open_pkg_installer(&path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn inspect_app_uninstall(app_path: String) -> Result<AppUninstallInspection, String> {
    tauri::async_runtime::spawn_blocking(move || apps::inspect_app_uninstall(&app_path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn uninstall_app(
    state: State<'_, AppState>,
    request: AppUninstallRequest,
) -> Result<AppUninstallResult, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || apps::uninstall_app(&db, request))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn compute_file_hash(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || finder::compute_file_hash(&path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}
