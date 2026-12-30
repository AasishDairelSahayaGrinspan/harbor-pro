use crate::models::{FinderTag, PathCheckResult, PermissionStatus, VolumeInfo};
use anyhow::{anyhow, Result};
use std::ffi::CString;
use std::io::Cursor;
use std::path::Path;
use std::process::{Child, Command};
use std::sync::Mutex;

const USER_TAGS_XATTR: &str = "com.apple.metadata:_kMDItemUserTags";
const WHERE_FROMS_XATTR: &str = "com.apple.metadata:kMDItemWhereFroms";
const FINDER_INFO_XATTR: &str = "com.apple.FinderInfo";

pub fn check_full_disk_access() -> PermissionStatus {
    let home = dirs::home_dir().unwrap_or_default();
    let probes = [
        home.join("Library/Safari/Bookmarks.plist"),
        home.join("Library/Mail"),
        home.join("Library/Application Support/com.apple.TCC/TCC.db"),
        "/Library/Application Support/com.apple.TCC/TCC.db".into(),
    ];

    let mut checked = Vec::new();
    let mut any_readable = false;
    for p in probes {
        let readable = if p.is_dir() {
            std::fs::read_dir(&p).is_ok()
        } else {
            std::fs::File::open(&p).is_ok()
        };
        if readable {
            any_readable = true;
        }
        checked.push(PathCheckResult {
            path: p.to_string_lossy().to_string(),
            readable,
        });
    }

    let guidance = if any_readable {
        "Full Disk Access is active. Harbor Pro can inspect Mail, Safari, Time Machine, and protected Library folders.".into()
    } else {
        "Grant Full Disk Access in System Settings → Privacy & Security → Full Disk Access so Harbor Pro can map caches, iOS backups, and Trash accurately.".into()
    };

    PermissionStatus {
        full_disk_access: any_readable,
        checked_paths: checked,
        guidance,
    }
}

pub fn open_fda_settings() -> Result<()> {
    Command::new("open")
        .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles")
        .spawn()
        .map_err(|e| anyhow!("Failed to open System Settings: {}", e))?;
    Ok(())
}

pub fn trigger_quick_look(ql_child: &Mutex<Option<(String, Child)>>, path: &str) -> Result<()> {
    let p = Path::new(path);
    if !p.exists() {
        return Err(anyhow!("Path does not exist: {}", path));
    }
    if let Ok(mut guard) = ql_child.lock() {
        if let Some((old_path, mut old)) = guard.take() {
            let still_running = matches!(old.try_wait(), Ok(None));
            let _ = old.kill();
            let _ = old.wait();
            // Pressing Space on the same open Quick Look item closes it, matching macOS Finder
            if still_running && old_path == path {
                return Ok(());
            }
        }
        let child = Command::new("qlmanage")
            .args(["-p", path])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .map_err(|e| anyhow!("Failed to launch Quick Look: {}", e))?;
        *guard = Some((path.to_string(), child));
    }
    Ok(())
}

pub fn reveal_in_finder(path: &str) -> Result<()> {
    Command::new("open")
        .args(["-R", path])
        .spawn()
        .map_err(|e| anyhow!("Failed to reveal in Finder: {}", e))?;
    Ok(())
}

pub fn open_with_default(path: &str) -> Result<()> {
    Command::new("open")
        .arg(path)
        .spawn()
        .map_err(|e| anyhow!("Failed to open path: {}", e))?;
    Ok(())
}

pub fn open_in_terminal(path: &str) -> Result<()> {
    let target = if Path::new(path).is_dir() {
        path.to_string()
    } else {
        Path::new(path)
            .parent()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|| path.to_string())
    };
    Command::new("open")
        .args(["-a", "Terminal", &target])
        .spawn()
        .map_err(|e| anyhow!("Failed to open Terminal: {}", e))?;
    Ok(())
}

pub fn get_finder_tags(path: &str) -> Vec<FinderTag> {
    let Ok(Some(bytes)) = xattr::get(path, USER_TAGS_XATTR) else {
        return Vec::new();
    };
    let Ok(val) = plist::Value::from_reader(Cursor::new(bytes)) else {
        return Vec::new();
    };
    let Some(arr) = val.as_array() else {
        return Vec::new();
    };
    arr.iter()
        .filter_map(|item| {
            let s = item.as_string()?;
            let mut parts = s.splitn(2, '\n');
            let name = parts.next()?.to_string();
            let color_index = parts
                .next()
                .and_then(|c| c.parse::<u8>().ok())
                .unwrap_or(0);
            Some(FinderTag { name, color_index })
        })
        .collect()
}

pub fn set_finder_tags(path: &str, tags: Vec<FinderTag>) -> Result<()> {
    let arr: Vec<plist::Value> = tags
        .into_iter()
        .filter(|t| !t.name.trim().is_empty())
        .map(|t| plist::Value::String(format!("{}\n{}", t.name.trim(), t.color_index)))
        .collect();
    if arr.is_empty() {
        let _ = xattr::remove(path, USER_TAGS_XATTR);
        return Ok(());
    }
    let val = plist::Value::Array(arr);
    let mut buf = Vec::new();
    val.to_writer_binary(&mut buf)
        .map_err(|e| anyhow!("Failed to encode Finder tags plist: {}", e))?;
    xattr::set(path, USER_TAGS_XATTR, &buf)
        .map_err(|e| anyhow!("Failed to write Finder tags xattr: {}", e))?;
    Ok(())
}

pub fn get_where_froms(path: &str) -> Vec<String> {
    let Ok(Some(bytes)) = xattr::get(path, WHERE_FROMS_XATTR) else {
        return Vec::new();
    };
    let Ok(val) = plist::Value::from_reader(Cursor::new(bytes)) else {
        return Vec::new();
    };
    let Some(arr) = val.as_array() else {
        return Vec::new();
    };
    arr.iter()
        .filter_map(|v| v.as_string().map(|s| s.to_string()))
        .collect()
}

pub fn is_macos_alias(path: &Path) -> bool {
    // FinderInfo byte 8 bit 0x80 (kIsAlias) indicates a macOS Alias file
    if let Ok(Some(info)) = xattr::get(path, FINDER_INFO_XATTR) {
        if info.len() >= 10 && (info[8] & 0x80) != 0 {
            return true;
        }
    }
    false
}

fn statvfs_bytes(mount: &Path) -> Option<(u64, u64)> {
    let c_path = CString::new(mount.to_string_lossy().as_bytes()).ok()?;
    let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };
    let rc = unsafe { libc::statvfs(c_path.as_ptr(), &mut stat) };
    if rc != 0 {
        return None;
    }
    let frsize = if stat.f_frsize > 0 {
        stat.f_frsize as u64
    } else {
        stat.f_bsize as u64
    };
    let total = (stat.f_blocks as u64).saturating_mul(frsize);
    let avail = (stat.f_bavail as u64).saturating_mul(frsize);
    Some((total, avail))
}

pub fn get_disk_volumes() -> Vec<VolumeInfo> {
    let mut vols = Vec::new();
    let root = Path::new("/");
    if let Some((total, avail)) = statvfs_bytes(root) {
        vols.push(VolumeInfo {
            name: "Macintosh HD".into(),
            mount_point: "/".into(),
            fs_type: "APFS".into(),
            total_bytes: total,
            available_bytes: avail,
            used_bytes: total.saturating_sub(avail),
            is_removable: false,
            is_system: true,
        });
    }

    if let Ok(entries) = std::fs::read_dir("/Volumes") {
        for entry in entries.flatten() {
            let p = entry.path();
            if !p.is_dir() {
                continue;
            }
            if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                if name.starts_with('.') {
                    continue;
                }
            }
            if let Ok(canon) = std::fs::canonicalize(&p) {
                if canon == Path::new("/") {
                    continue;
                }
            }
            if let Some((total, avail)) = statvfs_bytes(&p) {
                let name = p
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_else(|| p.to_string_lossy().to_string());
                vols.push(VolumeInfo {
                    name,
                    mount_point: p.to_string_lossy().to_string(),
                    fs_type: "APFS/External".into(),
                    total_bytes: total,
                    available_bytes: avail,
                    used_bytes: total.saturating_sub(avail),
                    is_removable: true,
                    is_system: false,
                });
            }
        }
    }
    vols
}
