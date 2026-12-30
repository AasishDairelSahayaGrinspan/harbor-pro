use crate::cleaner::is_protected_path;
use crate::db::Database;
use crate::macos;
use crate::models::{
    AppBundleMeta, AppInstallInspection, AppInstallRequest, AppInstallResult, AppLeftoverItem,
    AppUninstallInspection, AppUninstallRequest, AppUninstallResult, AuditItemRecord, CleanupBatch,
    DeletionMode, InstalledAppInfo, RiskTier,
};
use anyhow::{anyhow, Result};
use chrono::Utc;
use rayon::prelude::*;
use std::collections::HashSet;
use std::os::macos::fs::MetadataExt;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::sync::Arc;
use std::time::Duration;
use uuid::Uuid;

const UF_RESTRICTED: u32 = 0x0008_0000;

fn is_app_bundle_dir(path: &Path) -> bool {
    let Ok(meta) = std::fs::symlink_metadata(path) else {
        return false;
    };
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return false;
    }
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("app"))
        .unwrap_or(false)
}

fn is_pkg_path(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("pkg") || e.eq_ignore_ascii_case("mpkg"))
        .unwrap_or(false)
}

pub fn dir_size_bytes(path: &Path) -> u64 {
    let Ok(meta) = std::fs::symlink_metadata(path) else {
        return 0;
    };
    if meta.file_type().is_symlink() {
        return 0;
    }
    if !meta.is_dir() {
        return meta.st_size();
    }
    let mut total: u64 = 0;
    let mut seen_inodes: HashSet<(u64, u64)> = HashSet::new();
    let mut stack = vec![path.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            let Ok(m) = std::fs::symlink_metadata(&p) else {
                continue;
            };
            if m.file_type().is_symlink() {
                continue;
            }
            if m.is_dir() {
                stack.push(p);
            } else {
                if m.st_nlink() > 1 && !seen_inodes.insert((m.st_dev(), m.st_ino())) {
                    continue;
                }
                total = total.saturating_add(m.st_size());
            }
        }
    }
    total
}

fn read_info_plist_fields(app_path: &Path) -> (Option<String>, Option<String>, Option<String>, Option<String>) {
    let plist_path = app_path.join("Contents/Info.plist");
    let Ok(val) = plist::Value::from_file(&plist_path) else {
        return (None, None, None, None);
    };
    let Some(dict) = val.as_dictionary() else {
        return (None, None, None, None);
    };
    let name = dict
        .get("CFBundleDisplayName")
        .or_else(|| dict.get("CFBundleName"))
        .and_then(|v| v.as_string())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let bundle_id = dict
        .get("CFBundleIdentifier")
        .and_then(|v| v.as_string())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let version = dict
        .get("CFBundleShortVersionString")
        .or_else(|| dict.get("CFBundleVersion"))
        .and_then(|v| v.as_string())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let min_macos = dict
        .get("LSMinimumSystemVersion")
        .and_then(|v| v.as_string())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    (name, bundle_id, version, min_macos)
}

pub fn read_app_bundle_meta(app_path: &Path) -> Result<AppBundleMeta> {
    if !is_app_bundle_dir(app_path) {
        return Err(anyhow!("Not a valid .app bundle: {}", app_path.display()));
    }
    let bundle_filename = app_path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .ok_or_else(|| anyhow!("Invalid app bundle path"))?;
    let stem = app_path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| bundle_filename.clone());

    let (plist_name, bundle_id, version, min_macos) = read_info_plist_fields(app_path);
    let name = plist_name.unwrap_or(stem);
    let size_bytes = dir_size_bytes(app_path);
    let src_canon = std::fs::canonicalize(app_path).ok();

    let mut candidate_installs = vec![PathBuf::from("/Applications").join(&bundle_filename)];
    if let Some(home) = dirs::home_dir() {
        candidate_installs.push(home.join("Applications").join(&bundle_filename));
    }

    let mut existing_install_path = None;
    let mut existing_version = None;
    for cand in candidate_installs {
        if !cand.exists() {
            continue;
        }
        let cand_canon = std::fs::canonicalize(&cand).ok();
        if src_canon.is_some() && src_canon == cand_canon {
            continue;
        }
        let (_, _, ex_ver, _) = read_info_plist_fields(&cand);
        existing_install_path = Some(cand.to_string_lossy().to_string());
        existing_version = ex_ver;
        break;
    }

    Ok(AppBundleMeta {
        name,
        bundle_filename,
        source_path: app_path.to_string_lossy().to_string(),
        bundle_id,
        version,
        min_macos,
        size_bytes,
        existing_install_path,
        existing_version,
    })
}

pub fn is_uninstallable_app(app_path: &Path) -> Result<()> {
    let meta = std::fs::symlink_metadata(app_path)
        .map_err(|_| anyhow!("App bundle does not exist: {}", app_path.display()))?;
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return Err(anyhow!("Not a real .app bundle directory: {}", app_path.display()));
    }
    let ext_ok = app_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("app"))
        .unwrap_or(false);
    if !ext_ok {
        return Err(anyhow!("Target is not a .app bundle: {}", app_path.display()));
    }
    if (meta.st_flags() & UF_RESTRICTED) != 0 {
        return Err(anyhow!("SIP-protected system app cannot be uninstalled."));
    }

    let canon = std::fs::canonicalize(app_path)
        .map_err(|e| anyhow!("Cannot resolve app bundle path: {}", e))?;
    let canon_str = canon.to_string_lossy();
    let canon_lower = canon_str.to_ascii_lowercase();

    if canon_lower.starts_with("/system/") || canon_lower.starts_with("/library/apple/") {
        return Err(anyhow!("macOS system applications cannot be uninstalled."));
    }

    let in_sys_apps = canon.starts_with("/Applications");
    let in_user_apps = dirs::home_dir()
        .map(|h| {
            let ua = h.join("Applications");
            let ua_canon = std::fs::canonicalize(&ua).unwrap_or(ua);
            canon.starts_with(&ua_canon)
        })
        .unwrap_or(false);
    if !in_sys_apps && !in_user_apps {
        return Err(anyhow!(
            "Only apps installed in /Applications or ~/Applications can be uninstalled."
        ));
    }

    let (_, bundle_id, _, _) = read_info_plist_fields(&canon);
    if let Some(ref bid) = bundle_id {
        let bid_l = bid.to_ascii_lowercase();
        if bid_l.starts_with("com.apple.") {
            return Err(anyhow!("Apple system app ({}) cannot be uninstalled.", bid));
        }
        if bid_l == "com.pier.app" || bid_l == "com.harborpro.app" {
            return Err(anyhow!("Pier cannot uninstall itself while running."));
        }
    }

    Ok(())
}

fn scan_volume_for_installers(root: &Path) -> (Vec<AppBundleMeta>, Vec<String>) {
    let mut apps = Vec::new();
    let mut pkgs = Vec::new();
    let mut seen_apps = HashSet::new();
    let mut subdirs_to_scan = Vec::new();

    if let Ok(read) = std::fs::read_dir(root) {
        for entry in read.flatten() {
            let p = entry.path();
            let Ok(meta) = std::fs::symlink_metadata(&p) else {
                continue;
            };
            // Always skip symlinks (e.g. DMG shortcut pointing to /Applications)
            if meta.file_type().is_symlink() {
                continue;
            }
            if is_app_bundle_dir(&p) {
                let s = p.to_string_lossy().to_string();
                if seen_apps.insert(s) {
                    if let Ok(bm) = read_app_bundle_meta(&p) {
                        apps.push(bm);
                    }
                }
            } else if is_pkg_path(&p) {
                pkgs.push(p.to_string_lossy().to_string());
            } else if meta.is_dir() {
                let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
                if !name.starts_with('.') {
                    subdirs_to_scan.push(p);
                }
            }
        }
    }

    // Check one nested folder level (some DMGs wrap the .app in a subfolder)
    for sub in subdirs_to_scan {
        if let Ok(read) = std::fs::read_dir(&sub) {
            for entry in read.flatten() {
                let p = entry.path();
                let Ok(meta) = std::fs::symlink_metadata(&p) else {
                    continue;
                };
                if meta.file_type().is_symlink() {
                    continue;
                }
                if is_app_bundle_dir(&p) {
                    let s = p.to_string_lossy().to_string();
                    if seen_apps.insert(s) {
                        if let Ok(bm) = read_app_bundle_meta(&p) {
                            apps.push(bm);
                        }
                    }
                } else if is_pkg_path(&p) {
                    pkgs.push(p.to_string_lossy().to_string());
                }
            }
        }
    }

    apps.sort_by(|a, b| {
        a.name
            .to_lowercase()
            .cmp(&b.name.to_lowercase())
            .then_with(|| a.source_path.cmp(&b.source_path))
    });
    pkgs.sort();
    (apps, pkgs)
}

pub fn inspect_app_installer(path: &str) -> Result<AppInstallInspection> {
    let expanded = crate::scanner::expand_tilde(path);
    let p = Path::new(&expanded);
    if !p.exists() {
        return Err(anyhow!("Installer path does not exist: {}", expanded));
    }
    let source_size_bytes = dir_size_bytes(p);

    if macos::is_disk_image_path(p) {
        let canon_target = std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
        let mut mounted_volume_path: Option<String> = None;
        let mut mounted_by_harbor = false;

        for img in macos::list_attached_disk_images() {
            if let Some(ref ip) = img.image_path {
                let ip_canon =
                    std::fs::canonicalize(ip).unwrap_or_else(|_| Path::new(ip).to_path_buf());
                if ip_canon == canon_target && !img.mount_points.is_empty() {
                    mounted_volume_path = Some(img.mount_points[0].clone());
                    break;
                }
            }
        }

        if mounted_volume_path.is_none() {
            let mounted = macos::mount_disk_image(&expanded)?;
            mounted_volume_path = Some(mounted.primary_mount_point);
            mounted_by_harbor = true;
        }

        let mp = mounted_volume_path
            .clone()
            .ok_or_else(|| anyhow!("Disk image has no mount point"))?;
        let (apps, pkg_paths) = scan_volume_for_installers(Path::new(&mp));
        return Ok(AppInstallInspection {
            source_path: expanded,
            source_kind: "dmg".into(),
            mounted_volume_path,
            mounted_by_harbor,
            apps,
            pkg_paths,
            source_size_bytes,
        });
    }

    if is_pkg_path(p) {
        return Ok(AppInstallInspection {
            source_path: expanded.clone(),
            source_kind: "pkg".into(),
            mounted_volume_path: None,
            mounted_by_harbor: false,
            apps: Vec::new(),
            pkg_paths: vec![expanded],
            source_size_bytes,
        });
    }

    if is_app_bundle_dir(p) {
        let meta = read_app_bundle_meta(p)?;
        let canon_app = std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
        let mut mounted_volume_path = None;
        for img in macos::list_attached_disk_images() {
            for mp in img.mount_points {
                if canon_app.starts_with(Path::new(&mp)) {
                    mounted_volume_path = Some(mp);
                    break;
                }
            }
            if mounted_volume_path.is_some() {
                break;
            }
        }
        return Ok(AppInstallInspection {
            source_path: expanded,
            source_kind: "app".into(),
            mounted_volume_path,
            mounted_by_harbor: false,
            apps: vec![meta],
            pkg_paths: Vec::new(),
            source_size_bytes,
        });
    }

    Err(anyhow!("Unsupported installer file: {}", expanded))
}

fn is_permission_error_text(msg: &str) -> bool {
    let lower = msg.to_ascii_lowercase();
    lower.contains("permission denied")
        || lower.contains("operation not permitted")
        || lower.contains("not writable")
        || lower.contains("errno 13")
        || lower.contains("errno 1")
}

pub fn install_app(db: &Arc<Database>, req: AppInstallRequest) -> Result<AppInstallResult> {
    let src_expanded = crate::scanner::expand_tilde(&req.app_source_path);
    let src = Path::new(&src_expanded);
    if !is_app_bundle_dir(src) {
        return Err(anyhow!("Source is not a valid .app bundle: {}", src_expanded));
    }
    let meta = read_app_bundle_meta(src)?;

    let home = dirs::home_dir();
    let user_apps_dir = home.as_ref().map(|h| h.join("Applications"));
    let expanded_dest = crate::scanner::expand_tilde(&req.destination_dir);
    let dest_trimmed = expanded_dest.trim_end_matches('/');
    let dest_dir_raw = Path::new(dest_trimmed);
    let dest_dir = if dest_dir_raw == Path::new("/Applications") {
        PathBuf::from("/Applications")
    } else if user_apps_dir
        .as_ref()
        .map(|u| u.as_path() == dest_dir_raw)
        .unwrap_or(false)
    {
        let u = user_apps_dir.unwrap();
        std::fs::create_dir_all(&u)
            .map_err(|e| anyhow!("Failed to create ~/Applications: {}", e))?;
        u
    } else {
        return Err(anyhow!(
            "Destination must be /Applications or ~/Applications."
        ));
    };

    let dest_path = dest_dir.join(&meta.bundle_filename);
    let dest_str = dest_path.to_string_lossy().to_string();
    let dest_lower = dest_str.to_ascii_lowercase();
    if dest_lower.starts_with("/system/") || dest_lower.starts_with("/library/apple/") {
        return Err(anyhow!("Cannot install into protected system location."));
    }
    if let Ok(m) = std::fs::symlink_metadata(&dest_path) {
        if (m.st_flags() & UF_RESTRICTED) != 0 {
            return Err(anyhow!("Destination app is SIP-protected."));
        }
        let (_, dest_bid, _, _) = read_info_plist_fields(&dest_path);
        if let Some(ref bid) = dest_bid {
            if bid.to_ascii_lowercase().starts_with("com.apple.") {
                return Err(anyhow!("Cannot overwrite Apple system app ({}).", bid));
            }
        }
    }

    if let (Ok(sc), Ok(dc)) = (std::fs::canonicalize(src), std::fs::canonicalize(&dest_path)) {
        if sc == dc {
            return Err(anyhow!("Source and destination are the same app bundle."));
        }
    }

    let batch_id = Uuid::new_v4().to_string();
    let mut audit_items: Vec<AuditItemRecord> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();
    let mut replaced_previous = false;
    let mut need_admin_replace = false;

    if std::fs::symlink_metadata(&dest_path).is_ok() {
        if !req.replace_existing {
            return Err(anyhow!(
                "{} already exists at {}. Enable replace to upgrade it.",
                meta.bundle_filename,
                dest_str
            ));
        }
        let old_size = dir_size_bytes(&dest_path);
        let direct_preexisted = crate::executor::trash_direct_entry_exists(&dest_path);
        match trash::delete(&dest_path) {
            Ok(()) => {
                replaced_previous = true;
                audit_items.push(AuditItemRecord {
                    id: Uuid::new_v4().to_string(),
                    batch_id: batch_id.clone(),
                    original_path: dest_str.clone(),
                    trash_path: crate::executor::resolve_trashed_path_after_delete(
                        &dest_path,
                        direct_preexisted,
                    ),
                    size_bytes: old_size,
                    risk_tier: RiskTier::Review,
                    restored: false,
                    error: None,
                });
            }
            Err(err) => {
                let msg = err.to_string();
                if is_permission_error_text(&msg) {
                    need_admin_replace = true;
                } else {
                    return Err(anyhow!("Couldn't move existing app to Bin: {}", msg));
                }
            }
        }
    }

    let mut installed_ok = false;
    if !need_admin_replace {
        let out = Command::new("ditto")
            .args([&src_expanded, &dest_str])
            .output()
            .map_err(|e| anyhow!("Failed to run ditto: {}", e))?;
        if out.status.success() {
            installed_ok = true;
        } else {
            let stderr = String::from_utf8_lossy(&out.stderr).to_string();
            if !is_permission_error_text(&stderr) {
                return Err(anyhow!("Failed to copy app bundle: {}", stderr.trim()));
            }
        }
    }

    if !installed_ok {
        let replace_flag = if need_admin_replace
            && req.replace_existing
            && std::fs::symlink_metadata(&dest_path).is_ok()
        {
            "1"
        } else {
            "0"
        };
        let script = r#"on run argv
  set srcApp to item 1 of argv
  set dstApp to item 2 of argv
  set shouldReplace to item 3 of argv
  if shouldReplace is "1" then
    set stageApp to dstApp & ".pier-staging"
    set backupApp to dstApp & ".pier-backup"
    do shell script "rm -rf " & quoted form of stageApp & " " & quoted form of backupApp & " && ditto " & quoted form of srcApp & " " & quoted form of stageApp & " && mv " & quoted form of dstApp & " " & quoted form of backupApp & " && (mv " & quoted form of stageApp & " " & quoted form of dstApp & " || (mv " & quoted form of backupApp & " " & quoted form of dstApp & " && exit 1)) && rm -rf " & quoted form of backupApp with administrator privileges
  else
    do shell script "ditto " & quoted form of srcApp & " " & quoted form of dstApp with administrator privileges
  end if
end run"#;
        let out = Command::new("osascript")
            .args(["-e", script, "--", &src_expanded, &dest_str, replace_flag])
            .output()
            .map_err(|e| anyhow!("Failed to launch macOS permission prompt: {}", e))?;
        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(anyhow!(
                "Administrator installation cancelled or failed: {}",
                if stderr.is_empty() {
                    "osascript exited with an error".to_string()
                } else {
                    stderr
                }
            ));
        }
        if replace_flag == "1" {
            replaced_previous = true;
            warnings.push("Replaced with administrator privileges (previous copy was overwritten directly).".into());
        }
    }

    let mut ejected_volume = false;
    if let Some(ref mp) = req.eject_mount_point {
        match macos::unmount_volume(mp, false) {
            Ok(_) => {
                ejected_volume = true;
            }
            Err(_) => {
                std::thread::sleep(Duration::from_millis(400));
                match macos::unmount_volume(mp, false) {
                    Ok(_) => {
                        ejected_volume = true;
                    }
                    Err(e) => {
                        warnings.push(format!("Installed, but couldn't eject {}: {}", mp, e));
                    }
                }
            }
        }
    }

    let mut trashed_installer = false;
    if let Some(ref installer_path) = req.trash_installer_path {
        let ip_expanded = crate::scanner::expand_tilde(installer_path);
        let ip = Path::new(&ip_expanded);
        if ip.exists() && is_protected_path(ip).is_none() {
            let size = dir_size_bytes(ip);
            let direct_preexisted = crate::executor::trash_direct_entry_exists(ip);
            match trash::delete(ip) {
                Ok(()) => {
                    trashed_installer = true;
                    audit_items.push(AuditItemRecord {
                        id: Uuid::new_v4().to_string(),
                        batch_id: batch_id.clone(),
                        original_path: ip_expanded,
                        trash_path: crate::executor::resolve_trashed_path_after_delete(
                            ip,
                            direct_preexisted,
                        ),
                        size_bytes: size,
                        risk_tier: RiskTier::Review,
                        restored: false,
                        error: None,
                    });
                }
                Err(e) => {
                    warnings.push(format!("Installed, but couldn't trash installer: {}", e));
                }
            }
        }
    }

    let audit_batch_id = if !audit_items.is_empty() {
        let reclaimed: u64 = audit_items.iter().map(|i| i.size_bytes).sum();
        let batch = CleanupBatch {
            id: batch_id.clone(),
            timestamp_ms: Utc::now().timestamp_millis(),
            mode: DeletionMode::MoveToTrash,
            label: format!("Installed {}", meta.name),
            item_count: audit_items.len(),
            reclaimed_bytes: reclaimed,
            restored: false,
            restored_at_ms: None,
            items: audit_items,
        };
        let _ = db.insert_audit_batch(&batch);
        Some(batch_id)
    } else {
        None
    };

    Ok(AppInstallResult {
        installed_path: dest_str,
        app_name: meta.name,
        replaced_previous,
        ejected_volume,
        trashed_installer,
        audit_batch_id,
        warnings,
    })
}

pub fn open_pkg_installer(path: &str) -> Result<()> {
    let expanded = crate::scanner::expand_tilde(path);
    let p = Path::new(&expanded);
    if !p.exists() {
        return Err(anyhow!("Installer package does not exist: {}", expanded));
    }
    if !is_pkg_path(p) {
        return Err(anyhow!("Not a .pkg or .mpkg installer: {}", expanded));
    }
    Command::new("open")
        .args(["-a", "Installer", &expanded])
        .spawn()
        .map_err(|e| anyhow!("Failed to open macOS Installer: {}", e))?;
    Ok(())
}

type LibraryIndex = Vec<(&'static str, &'static str, PathBuf, String, String)>;

const LIBRARY_SUBDIRS: &[(&str, &str)] = &[
    ("Application Support", "Application Support"),
    ("Caches", "Cache"),
    ("Preferences", "Preferences"),
    ("Containers", "Container"),
    ("Group Containers", "Group Container"),
    ("Saved Application State", "Saved State"),
    ("Logs", "Logs"),
    ("HTTPStorages", "HTTP Storage"),
    ("WebKit", "WebKit Data"),
    ("Application Scripts", "App Scripts"),
];

fn scan_library_index(library_root: &Path) -> LibraryIndex {
    let mut entries_out = Vec::new();
    for (subdir, kind_label) in LIBRARY_SUBDIRS {
        let dir = library_root.join(subdir);
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let entry_path = entry.path();
            if is_protected_path(&entry_path).is_some() {
                continue;
            }
            let entry_name = entry.file_name().to_string_lossy().to_string();
            let el = entry_name.to_ascii_lowercase();
            entries_out.push((*subdir, *kind_label, entry_path, entry_name, el));
        }
    }
    entries_out
}

/// Validates that a leftover deletion candidate is strictly an item *inside*
/// one of `LIBRARY_SUBDIRS` (at least two path components below `lib_root`),
/// never `lib_root` itself or a top-level subdirectory like `~/Library/Caches`.
pub fn is_valid_library_leftover_path(lib_root: &Path, candidate: &Path) -> bool {
    if candidate
        .components()
        .any(|c| matches!(c, Component::ParentDir))
    {
        return false;
    }
    let Ok(meta) = std::fs::symlink_metadata(candidate) else {
        return false;
    };
    let lib_canon = std::fs::canonicalize(lib_root).unwrap_or_else(|_| lib_root.to_path_buf());
    let rel = if meta.file_type().is_symlink() {
        let Some(parent) = candidate.parent() else {
            return false;
        };
        let Ok(parent_canon) = std::fs::canonicalize(parent) else {
            return false;
        };
        if !parent_canon.starts_with(&lib_canon) {
            return false;
        }
        let Ok(r) = candidate
            .strip_prefix(lib_root)
            .or_else(|_| candidate.strip_prefix(&lib_canon))
        else {
            return false;
        };
        r.to_path_buf()
    } else {
        let Ok(canon) = std::fs::canonicalize(candidate) else {
            return false;
        };
        let Ok(r) = canon.strip_prefix(&lib_canon) else {
            return false;
        };
        r.to_path_buf()
    };

    let comps: Vec<String> = rel
        .components()
        .filter_map(|c| match c {
            Component::Normal(s) => Some(s.to_string_lossy().to_string()),
            _ => None,
        })
        .collect();
    if comps.len() < 2 {
        return false;
    }
    let subdir_ok = LIBRARY_SUBDIRS
        .iter()
        .any(|(sub, _)| sub.eq_ignore_ascii_case(&comps[0]));
    if !subdir_ok {
        return false;
    }
    is_protected_path(candidate).is_none()
}

fn find_app_leftovers_from_index(
    index: &LibraryIndex,
    app_name: &str,
    bundle_id: Option<&str>,
) -> Vec<AppLeftoverItem> {
    let name_trim = app_name.trim();
    let name_lower = if name_trim.len() >= 3 {
        Some(name_trim.to_ascii_lowercase())
    } else {
        None
    };
    let bid_lower = bundle_id
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| s.len() >= 4);

    let mut seen = HashSet::new();
    let mut items = Vec::new();

    for (subdir, kind_label, entry_path, entry_name, el) in index {
        let matched = match *subdir {
            "Application Support" | "Logs" | "Caches" => {
                let bid_match = bid_lower
                    .as_deref()
                    .map(|b| el == b || el.starts_with(&format!("{}.", b)))
                    .unwrap_or(false);
                let name_match = name_lower
                    .as_deref()
                    .map(|n| el == n)
                    .unwrap_or(false);
                bid_match || name_match
            }
            "Preferences" => {
                let bid_match = bid_lower
                    .as_deref()
                    .map(|b| {
                        el == &format!("{}.plist", b)
                            || (el.starts_with(&format!("{}.", b)) && el.ends_with(".plist"))
                    })
                    .unwrap_or(false);
                let name_match = bid_lower.is_none()
                    && name_trim.len() >= 4
                    && name_lower
                        .as_deref()
                        .map(|n| el == &format!("{}.plist", n))
                        .unwrap_or(false);
                bid_match || name_match
            }
            "Containers" | "WebKit" | "Application Scripts" => bid_lower
                .as_deref()
                .map(|b| el == b)
                .unwrap_or(false),
            "Group Containers" => bid_lower
                .as_deref()
                .filter(|b| b.len() >= 6)
                .map(|b| el.ends_with(&format!(".{}", b)))
                .unwrap_or(false),
            "Saved Application State" => bid_lower
                .as_deref()
                .map(|b| el == &format!("{}.savedstate", b))
                .unwrap_or(false),
            "HTTPStorages" => bid_lower
                .as_deref()
                .map(|b| el == b || el == &format!("{}.binarycookies", b))
                .unwrap_or(false),
            _ => false,
        };

        if !matched {
            continue;
        }
        let path_str = entry_path.to_string_lossy().to_string();
        if !seen.insert(path_str.clone()) {
            continue;
        }
        let size_bytes = dir_size_bytes(entry_path);
        items.push(AppLeftoverItem {
            id: path_str.clone(),
            path: path_str,
            name: entry_name.clone(),
            kind: (*kind_label).to_string(),
            size_bytes,
            selected: true,
        });
    }

    items.sort_by(|a, b| {
        b.size_bytes
            .cmp(&a.size_bytes)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.path.cmp(&b.path))
    });
    items
}

pub fn find_app_leftovers(
    library_root: &Path,
    app_name: &str,
    bundle_id: Option<&str>,
) -> Vec<AppLeftoverItem> {
    let index = scan_library_index(library_root);
    find_app_leftovers_from_index(&index, app_name, bundle_id)
}

pub fn pgrep_pattern_for_app(app_path: &str) -> String {
    format!("{}/Contents/MacOS/", regex::escape(app_path.trim_end_matches('/')))
}

pub fn find_running_pids(app_path: &str) -> Vec<u32> {
    let pattern = pgrep_pattern_for_app(app_path);
    let Ok(out) = Command::new("pgrep").args(["-f", &pattern]).output() else {
        return Vec::new();
    };
    if !out.status.success() {
        return Vec::new();
    }
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|line| line.trim().parse::<u32>().ok())
        .collect()
}

pub fn inspect_app_uninstall(app_path: &str) -> Result<AppUninstallInspection> {
    let expanded = crate::scanner::expand_tilde(app_path);
    let p = Path::new(&expanded);
    is_uninstallable_app(p)?;
    let meta = read_app_bundle_meta(p)?;
    let running_pids = find_running_pids(&expanded);
    let is_running = !running_pids.is_empty();

    let leftovers = dirs::home_dir()
        .map(|h| find_app_leftovers(&h.join("Library"), &meta.name, meta.bundle_id.as_deref()))
        .unwrap_or_default();

    let leftover_bytes: u64 = leftovers.iter().map(|i| i.size_bytes).sum();
    let total_reclaimable_bytes = meta.size_bytes.saturating_add(leftover_bytes);

    Ok(AppUninstallInspection {
        app_path: expanded,
        app_name: meta.name,
        bundle_id: meta.bundle_id,
        version: meta.version,
        is_running,
        running_pids,
        app_size_bytes: meta.size_bytes,
        leftovers,
        total_reclaimable_bytes,
    })
}

pub fn uninstall_app(db: &Arc<Database>, req: AppUninstallRequest) -> Result<AppUninstallResult> {
    let app_expanded = crate::scanner::expand_tilde(&req.app_path);
    let app_path = Path::new(&app_expanded);
    is_uninstallable_app(app_path)?;

    let home = dirs::home_dir().ok_or_else(|| anyhow!("Couldn't determine home directory"))?;
    let lib_root = home.join("Library");

    let mut validated_leftovers: Vec<PathBuf> = Vec::new();
    let mut seen_leftovers: HashSet<String> = HashSet::new();
    for raw in &req.leftover_paths {
        let expanded = crate::scanner::expand_tilde(raw);
        let norm = if expanded.len() > 1 {
            expanded.trim_end_matches('/')
        } else {
            expanded.as_str()
        };
        let lp = Path::new(norm);
        if lp.components().any(|c| matches!(c, Component::ParentDir)) {
            return Err(anyhow!(
                "Refused to remove invalid or non-Library path: {}",
                raw
            ));
        }
        let Ok(meta) = std::fs::symlink_metadata(lp) else {
            continue;
        };
        if !is_valid_library_leftover_path(&lib_root, lp) {
            return Err(anyhow!(
                "Refused to remove invalid or non-Library path: {}",
                raw
            ));
        }
        let dedup_key = if meta.file_type().is_symlink() {
            norm.to_string()
        } else {
            std::fs::canonicalize(lp)
                .map(|c| c.to_string_lossy().to_string())
                .unwrap_or_else(|_| norm.to_string())
        };
        if seen_leftovers.insert(dedup_key) {
            validated_leftovers.push(lp.to_path_buf());
        }
    }

    if !find_running_pids(&app_expanded).is_empty() {
        if !req.quit_if_running {
            return Err(anyhow!(
                "{} is currently running. Quit the app before uninstalling.",
                req.app_name
            ));
        }
        let script = r#"on run argv
  tell application (item 1 of argv) to quit
end run"#;
        let _ = Command::new("osascript")
            .args(["-e", script, "--", &req.app_name])
            .output();
        for _ in 0..6 {
            std::thread::sleep(Duration::from_millis(250));
            if find_running_pids(&app_expanded).is_empty() {
                break;
            }
        }
        if !find_running_pids(&app_expanded).is_empty() {
            return Err(anyhow!(
                "{} is still running. Please quit it manually and try again.",
                req.app_name
            ));
        }
    }

    let batch_id = Uuid::new_v4().to_string();
    let mut audit_items = Vec::new();
    let mut errors = Vec::new();
    let mut removed_count = 0usize;
    let mut failed_count = 0usize;
    let mut reclaimed_bytes = 0u64;

    let app_size = dir_size_bytes(app_path);
    let app_str = app_path.to_string_lossy().to_string();
    let app_direct_preexisted = crate::executor::trash_direct_entry_exists(app_path);
    if let Err(err) = trash::delete(app_path) {
        return Err(anyhow!(
            "Couldn't move {} to Bin ({}). No Library data was removed.",
            req.app_name,
            err
        ));
    }
    removed_count += 1;
    reclaimed_bytes = reclaimed_bytes.saturating_add(app_size);
    audit_items.push(AuditItemRecord {
        id: Uuid::new_v4().to_string(),
        batch_id: batch_id.clone(),
        original_path: app_str,
        trash_path: crate::executor::resolve_trashed_path_after_delete(
            app_path,
            app_direct_preexisted,
        ),
        size_bytes: app_size,
        risk_tier: RiskTier::Review,
        restored: false,
        error: None,
    });

    for target in validated_leftovers {
        let size = dir_size_bytes(&target);
        let t_str = target.to_string_lossy().to_string();
        let direct_preexisted = crate::executor::trash_direct_entry_exists(&target);
        match trash::delete(&target) {
            Ok(()) => {
                removed_count += 1;
                reclaimed_bytes = reclaimed_bytes.saturating_add(size);
                audit_items.push(AuditItemRecord {
                    id: Uuid::new_v4().to_string(),
                    batch_id: batch_id.clone(),
                    original_path: t_str,
                    trash_path: crate::executor::resolve_trashed_path_after_delete(
                        &target,
                        direct_preexisted,
                    ),
                    size_bytes: size,
                    risk_tier: RiskTier::Review,
                    restored: false,
                    error: None,
                });
            }
            Err(err) => {
                failed_count += 1;
                let msg = format!("Failed to remove {}: {}", t_str, err);
                errors.push(msg.clone());
                audit_items.push(AuditItemRecord {
                    id: Uuid::new_v4().to_string(),
                    batch_id: batch_id.clone(),
                    original_path: t_str,
                    trash_path: None,
                    size_bytes: size,
                    risk_tier: RiskTier::Review,
                    restored: false,
                    error: Some(msg),
                });
            }
        }
    }

    let batch = CleanupBatch {
        id: batch_id.clone(),
        timestamp_ms: Utc::now().timestamp_millis(),
        mode: DeletionMode::MoveToTrash,
        label: format!("Uninstall {}", req.app_name),
        item_count: audit_items.len(),
        reclaimed_bytes,
        restored: false,
        restored_at_ms: None,
        items: audit_items,
    };
    let _ = db.insert_audit_batch(&batch);

    Ok(AppUninstallResult {
        batch_id,
        app_name: req.app_name,
        removed_count,
        failed_count,
        reclaimed_bytes,
        errors,
    })
}

pub fn list_installed_apps() -> Result<Vec<InstalledAppInfo>> {
    let mut roots = vec![PathBuf::from("/Applications")];
    let home = dirs::home_dir();
    if let Some(ref h) = home {
        roots.push(h.join("Applications"));
    }
    let library_index = home
        .as_ref()
        .map(|h| scan_library_index(&h.join("Library")));

    let mut seen = HashSet::new();
    let mut candidates: Vec<(PathBuf, String, u32, i64)> = Vec::new();

    for root in roots {
        let Ok(read) = std::fs::read_dir(&root) else {
            continue;
        };
        for entry in read.flatten() {
            let p = entry.path();
            let Ok(meta) = std::fs::symlink_metadata(&p) else {
                continue;
            };
            if meta.file_type().is_symlink() || !meta.is_dir() {
                continue;
            }
            let is_app = p
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("app"))
                .unwrap_or(false);
            if !is_app {
                continue;
            }
            let path_str = p.to_string_lossy().to_string();
            if !seen.insert(path_str.clone()) {
                continue;
            }
            let st_flags = meta.st_flags();
            let modified_ms = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0);
            candidates.push((p, path_str, st_flags, modified_ms));
        }
    }

    let mut apps: Vec<InstalledAppInfo> = candidates
        .into_par_iter()
        .filter_map(|(p, path_str, st_flags, modified_ms)| {
            let bm = read_app_bundle_meta(&p).ok()?;
            let bid_l = bm
                .bundle_id
                .as_deref()
                .map(|s| s.to_ascii_lowercase())
                .unwrap_or_default();
            let is_sip = (st_flags & UF_RESTRICTED) != 0;
            let is_system_app = is_sip || bid_l.starts_with("com.apple.");
            let is_self = bid_l == "com.pier.app" || bid_l == "com.harborpro.app";

            let (leftovers_count, leftovers_bytes) = if !is_system_app {
                if let Some(ref index) = library_index {
                    let lo = find_app_leftovers_from_index(index, &bm.name, bm.bundle_id.as_deref());
                    let b: u64 = lo.iter().map(|i| i.size_bytes).sum();
                    (lo.len(), b)
                } else {
                    (0, 0)
                }
            } else {
                (0, 0)
            };

            Some(InstalledAppInfo {
                name: bm.name,
                bundle_filename: bm.bundle_filename,
                path: path_str,
                bundle_id: bm.bundle_id,
                version: bm.version,
                min_macos: bm.min_macos,
                app_size_bytes: bm.size_bytes,
                leftovers_count,
                leftovers_bytes,
                total_size_bytes: bm.size_bytes.saturating_add(leftovers_bytes),
                modified_ms,
                is_system_app,
                is_self,
            })
        })
        .collect();

    apps.sort_by(|a, b| {
        b.total_size_bytes
            .cmp(&a.total_size_bytes)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.path.cmp(&b.path))
    });
    Ok(apps)
}
