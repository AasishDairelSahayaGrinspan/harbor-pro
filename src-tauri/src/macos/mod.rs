use crate::models::{FinderTag, MountImageResult, PathCheckResult, PermissionStatus, VolumeInfo};
use anyhow::{anyhow, Result};
use std::collections::HashMap;
use std::ffi::CString;
use std::io::{Cursor, Write};
use std::path::{Component, Path};
use std::process::{Child, Command, Stdio};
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
        "Full Disk Access is active. Pier can inspect Mail, Safari, Time Machine, and protected Library folders.".into()
    } else {
        "Grant Full Disk Access in System Settings → Privacy & Security → Full Disk Access so Pier can map caches, iOS backups, and Bin accurately.".into()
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
    let mut guard = ql_child.lock().unwrap_or_else(|e| e.into_inner());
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
    Ok(())
}

pub fn reveal_in_finder(path: &str) -> Result<()> {
    let expanded = crate::scanner::expand_tilde(path);
    if std::fs::symlink_metadata(&expanded).is_err() {
        return Err(anyhow!("Path does not exist: {}", expanded));
    }
    Command::new("open")
        .args(["-R", &expanded])
        .spawn()
        .map_err(|e| anyhow!("Failed to reveal in Finder: {}", e))?;
    Ok(())
}

pub fn open_with_default(path: &str) -> Result<()> {
    let expanded = crate::scanner::expand_tilde(path);
    if std::fs::symlink_metadata(&expanded).is_err() {
        return Err(anyhow!("Path does not exist: {}", expanded));
    }
    Command::new("open")
        .arg(&expanded)
        .spawn()
        .map_err(|e| anyhow!("Failed to open path: {}", e))?;
    Ok(())
}

pub fn open_in_terminal(path: &str) -> Result<()> {
    let expanded = crate::scanner::expand_tilde(path);
    if std::fs::symlink_metadata(&expanded).is_err() {
        return Err(anyhow!("Path does not exist: {}", expanded));
    }
    let expanded_path = Path::new(&expanded);
    let target = if expanded_path.is_dir() {
        expanded
    } else {
        expanded_path
            .parent()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or(expanded)
    };
    if !Path::new(&target).exists() {
        return Err(anyhow!("Folder does not exist: {}", target));
    }
    Command::new("open")
        .args(["-a", "Terminal", &target])
        .spawn()
        .map_err(|e| anyhow!("Failed to open Terminal: {}", e))?;
    Ok(())
}

pub fn get_finder_tags(path: &str) -> Vec<FinderTag> {
    let expanded = crate::scanner::expand_tilde(path);
    let Ok(Some(bytes)) = xattr::get(&expanded, USER_TAGS_XATTR) else {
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

pub fn normalize_finder_tags(tags: Vec<FinderTag>) -> Vec<FinderTag> {
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for t in tags {
        let trimmed = t.name.trim();
        if trimmed.is_empty() {
            continue;
        }
        let key = (t.color_index, trimmed.to_ascii_lowercase());
        if seen.insert(key) {
            out.push(FinderTag {
                name: trimmed.to_string(),
                color_index: t.color_index,
            });
        }
    }
    out
}

pub fn set_finder_tags(path: &str, tags: Vec<FinderTag>) -> Result<()> {
    let expanded = crate::scanner::expand_tilde(path);
    if std::fs::symlink_metadata(&expanded).is_err() {
        return Err(anyhow!("Path does not exist: {}", expanded));
    }
    let arr: Vec<plist::Value> = normalize_finder_tags(tags)
        .into_iter()
        .map(|t| plist::Value::String(format!("{}\n{}", t.name, t.color_index)))
        .collect();
    if arr.is_empty() {
        let _ = xattr::remove(&expanded, USER_TAGS_XATTR);
        return Ok(());
    }
    let val = plist::Value::Array(arr);
    let mut buf = Vec::new();
    val.to_writer_binary(&mut buf)
        .map_err(|e| anyhow!("Failed to encode Finder tags plist: {}", e))?;
    xattr::set(&expanded, USER_TAGS_XATTR, &buf)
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

pub fn is_disk_image_path(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|ext| {
            matches!(
                ext.to_ascii_lowercase().as_str(),
                "dmg" | "iso" | "img" | "cdr" | "sparsebundle" | "sparseimage"
            )
        })
        .unwrap_or(false)
}

#[derive(Debug, Clone)]
pub struct AttachedDiskImage {
    pub image_path: Option<String>,
    pub mount_points: Vec<String>,
    pub device_identifier: Option<String>,
}

fn find_xml_slice(raw: &[u8]) -> &[u8] {
    if let Some(pos) = raw.windows(5).position(|w| w == b"<?xml") {
        &raw[pos..]
    } else {
        raw
    }
}

pub fn parse_hdiutil_attach_plist(raw: &[u8]) -> Result<(Vec<String>, Option<String>)> {
    let xml = find_xml_slice(raw);
    let val = plist::Value::from_reader(Cursor::new(xml))
        .map_err(|e| anyhow!("Failed to parse hdiutil plist output: {}", e))?;
    let dict = val
        .as_dictionary()
        .ok_or_else(|| anyhow!("Unexpected hdiutil plist format (expected dictionary)"))?;
    let entities = dict
        .get("system-entities")
        .and_then(|v| v.as_array())
        .ok_or_else(|| anyhow!("hdiutil plist missing system-entities"))?;

    let mut mount_points = Vec::new();
    let mut device_identifier = None;
    for entity in entities {
        let Some(ed) = entity.as_dictionary() else {
            continue;
        };
        if device_identifier.is_none() {
            if let Some(dev) = ed.get("dev-entry").and_then(|v| v.as_string()) {
                device_identifier = Some(dev.to_string());
            }
        }
        if let Some(mp) = ed.get("mount-point").and_then(|v| v.as_string()) {
            let trimmed = mp.trim();
            if !trimmed.is_empty() && !mount_points.iter().any(|existing| existing == trimmed) {
                mount_points.push(trimmed.to_string());
            }
        }
    }
    Ok((mount_points, device_identifier))
}

pub fn list_attached_disk_images() -> Vec<AttachedDiskImage> {
    let Ok(out) = Command::new("hdiutil")
        .args(["info", "-plist"])
        .output()
    else {
        return Vec::new();
    };
    if !out.status.success() {
        return Vec::new();
    }
    let xml = find_xml_slice(&out.stdout);
    let Ok(val) = plist::Value::from_reader(Cursor::new(xml)) else {
        return Vec::new();
    };
    let Some(images) = val
        .as_dictionary()
        .and_then(|d| d.get("images"))
        .and_then(|v| v.as_array())
    else {
        return Vec::new();
    };

    let mut results = Vec::new();
    for img in images {
        let Some(id) = img.as_dictionary() else {
            continue;
        };
        let image_path = id
            .get("image-path")
            .and_then(|v| v.as_string())
            .map(|s| s.to_string());
        let mut mount_points = Vec::new();
        let mut device_identifier = None;
        if let Some(entities) = id.get("system-entities").and_then(|v| v.as_array()) {
            for entity in entities {
                let Some(ed) = entity.as_dictionary() else {
                    continue;
                };
                if device_identifier.is_none() {
                    if let Some(dev) = ed.get("dev-entry").and_then(|v| v.as_string()) {
                        device_identifier = Some(dev.to_string());
                    }
                }
                if let Some(mp) = ed.get("mount-point").and_then(|v| v.as_string()) {
                    let trimmed = mp.trim();
                    if !trimmed.is_empty() && !mount_points.iter().any(|e| e == trimmed) {
                        mount_points.push(trimmed.to_string());
                    }
                }
            }
        }
        if !mount_points.is_empty() || image_path.is_some() {
            results.push(AttachedDiskImage {
                image_path,
                mount_points,
                device_identifier,
            });
        }
    }
    results
}

pub fn mount_disk_image(image_path: &str) -> Result<MountImageResult> {
    let expanded = crate::scanner::expand_tilde(image_path);
    let p = Path::new(&expanded);
    if !p.exists() {
        return Err(anyhow!("Disk image does not exist: {}", expanded));
    }
    if !is_disk_image_path(p) {
        return Err(anyhow!("Not a supported disk image file: {}", expanded));
    }

    let canon_target = std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    for img in list_attached_disk_images() {
        if let Some(ref ip) = img.image_path {
            let ip_canon = std::fs::canonicalize(ip).unwrap_or_else(|_| Path::new(ip).to_path_buf());
            if ip_canon == canon_target && !img.mount_points.is_empty() {
                let primary = img.mount_points[0].clone();
                return Ok(MountImageResult {
                    image_path: canon_target.to_string_lossy().to_string(),
                    mount_points: img.mount_points,
                    primary_mount_point: primary,
                    device_identifier: img.device_identifier,
                });
            }
        }
    }

    let mut child = Command::new("hdiutil")
        .args(["attach", "-plist", "-noautoopen", &expanded])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| anyhow!("Failed to run hdiutil attach: {}", e))?;

    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(b"Y\n");
    }

    let out = child
        .wait_with_output()
        .map_err(|e| anyhow!("Failed to wait for hdiutil attach: {}", e))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(anyhow!(
            "Couldn't mount disk image: {}",
            if stderr.is_empty() {
                "hdiutil exited with an error".to_string()
            } else {
                stderr
            }
        ));
    }

    let (mount_points, device_identifier) = parse_hdiutil_attach_plist(&out.stdout)?;
    let primary_mount_point = mount_points
        .first()
        .cloned()
        .ok_or_else(|| anyhow!("Disk image attached, but no mountable volume was found."))?;

    Ok(MountImageResult {
        image_path: canon_target.to_string_lossy().to_string(),
        mount_points,
        primary_mount_point,
        device_identifier,
    })
}

fn friendly_unmount_error(stderr: &str) -> String {
    let lower = stderr.to_ascii_lowercase();
    if lower.contains("resource busy")
        || lower.contains("in use")
        || lower.contains("couldn't be unmounted")
        || lower.contains("failed to unmount")
        || lower.contains("busy")
    {
        "Volume is in use by another app. Close open files or use Force Eject.".to_string()
    } else if stderr.trim().is_empty() {
        "Failed to eject volume.".to_string()
    } else {
        stderr.trim().to_string()
    }
}

pub fn unmount_volume(mount_point: &str, force: bool) -> Result<String> {
    let trimmed = mount_point.trim().trim_end_matches('/');
    if trimmed.is_empty()
        || trimmed.contains('\0')
        || trimmed == "/Volumes"
        || !trimmed.starts_with("/Volumes/")
    {
        return Err(anyhow!("Refused to eject non-volume path: {}", mount_point));
    }
    let mp_path = Path::new(trimmed);
    if mp_path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(anyhow!("Invalid volume path: {}", mount_point));
    }
    if let Ok(canon) = std::fs::canonicalize(mp_path) {
        if canon == Path::new("/") {
            return Err(anyhow!("Refused to eject system boot volume: {}", mount_point));
        }
    }

    let attached = list_attached_disk_images();
    let is_disk_image = attached
        .iter()
        .any(|img| img.mount_points.iter().any(|mp| mp.trim_end_matches('/') == trimmed));

    if is_disk_image {
        let mut cmd = Command::new("hdiutil");
        cmd.arg("detach");
        if force {
            cmd.arg("-force");
        }
        cmd.arg(trimmed);
        let out = cmd
            .output()
            .map_err(|e| anyhow!("Failed to run hdiutil detach: {}", e))?;
        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr);
            return Err(anyhow!("{}", friendly_unmount_error(&stderr)));
        }
        return Ok(trimmed.to_string());
    }

    if force {
        let out = Command::new("diskutil")
            .args(["unmount", "force", trimmed])
            .output()
            .map_err(|e| anyhow!("Failed to run diskutil unmount force: {}", e))?;
        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr);
            return Err(anyhow!("{}", friendly_unmount_error(&stderr)));
        }
        let _ = Command::new("diskutil").args(["eject", trimmed]).output();
        return Ok(trimmed.to_string());
    }

    let out = Command::new("diskutil")
        .args(["eject", trimmed])
        .output()
        .map_err(|e| anyhow!("Failed to run diskutil eject: {}", e))?;
    if out.status.success() {
        return Ok(trimmed.to_string());
    }

    let eject_err = String::from_utf8_lossy(&out.stderr).to_string();
    let lower = eject_err.to_ascii_lowercase();
    if lower.contains("not ejectable")
        || lower.contains("cannot eject")
        || lower.contains("does not support")
        || lower.contains("unable to eject")
    {
        let um_out = Command::new("diskutil")
            .args(["unmount", trimmed])
            .output()
            .map_err(|e| anyhow!("Failed to run diskutil unmount: {}", e))?;
        if um_out.status.success() {
            return Ok(trimmed.to_string());
        }
        let um_err = String::from_utf8_lossy(&um_out.stderr);
        return Err(anyhow!("{}", friendly_unmount_error(&um_err)));
    }

    Err(anyhow!("{}", friendly_unmount_error(&eject_err)))
}

pub fn get_disk_volumes() -> Vec<VolumeInfo> {
    let mut vols = Vec::new();
    let root = Path::new("/");
    let vol_entries: Vec<std::path::PathBuf> = std::fs::read_dir("/Volumes")
        .map(|rd| rd.flatten().map(|e| e.path()).collect())
        .unwrap_or_default();

    let root_name = vol_entries
        .iter()
        .find(|p| std::fs::canonicalize(p).ok().as_deref() == Some(root))
        .and_then(|p| p.file_name())
        .map(|n| n.to_string_lossy().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Macintosh HD".into());

    if let Some((total, avail)) = statvfs_bytes(root) {
        vols.push(VolumeInfo {
            name: root_name,
            mount_point: "/".into(),
            fs_type: "APFS".into(),
            total_bytes: total,
            available_bytes: avail,
            used_bytes: total.saturating_sub(avail),
            is_removable: false,
            is_system: true,
            is_disk_image: false,
            device_identifier: None,
        });
    }

    let mut image_map: HashMap<String, Option<String>> = HashMap::new();
    for img in list_attached_disk_images() {
        for mp in img.mount_points {
            image_map.insert(mp.trim_end_matches('/').to_string(), img.device_identifier.clone());
        }
    }

    for p in vol_entries {
        if !p.is_dir() {
            continue;
        }
        if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
            if name.starts_with('.') {
                continue;
            }
        }
        if let Ok(canon) = std::fs::canonicalize(&p) {
            if canon == root {
                continue;
            }
        }
        if let Some((total, avail)) = statvfs_bytes(&p) {
            let name = p
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| p.to_string_lossy().to_string());
            let mount_str = p.to_string_lossy().trim_end_matches('/').to_string();
            let image_dev = image_map.get(&mount_str).cloned();
            let is_disk_image = image_dev.is_some();
            vols.push(VolumeInfo {
                name,
                mount_point: p.to_string_lossy().to_string(),
                fs_type: if is_disk_image {
                    "Disk Image".into()
                } else {
                    "External".into()
                },
                total_bytes: total,
                available_bytes: avail,
                used_bytes: total.saturating_sub(avail),
                is_removable: true,
                is_system: false,
                is_disk_image,
                device_identifier: image_dev.flatten(),
            });
        }
    }
    vols.sort_by(|a, b| {
        b.is_system
            .cmp(&a.is_system)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.mount_point.cmp(&b.mount_point))
    });
    vols
}
