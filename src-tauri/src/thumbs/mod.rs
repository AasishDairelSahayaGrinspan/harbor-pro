use anyhow::Result;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::UNIX_EPOCH;
use uuid::Uuid;

pub fn encode_base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((triple >> 6) & 0x3F) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(triple & 0x3F) as usize] as char
        } else {
            '='
        });
    }
    out
}

fn cache_dir() -> Option<PathBuf> {
    let base = dirs::cache_dir().or_else(|| dirs::home_dir().map(|h| h.join("Library/Caches")))?;
    let dir = base.join("com.pier.app").join("thumbs");
    std::fs::create_dir_all(&dir).ok()?;
    Some(dir)
}

pub fn resolve_app_icon_icns(app_path: &Path) -> Option<PathBuf> {
    let resources = app_path.join("Contents/Resources");
    if !resources.is_dir() {
        return None;
    }

    let plist_path = app_path.join("Contents/Info.plist");
    if let Ok(val) = plist::Value::from_file(&plist_path) {
        if let Some(dict) = val.as_dictionary() {
            for key in ["CFBundleIconFile", "CFBundleIconName"] {
                if let Some(raw_name) = dict.get(key).and_then(|v| v.as_string()) {
                    let trimmed = raw_name.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    let direct = resources.join(trimmed);
                    if direct.is_file() {
                        return Some(direct);
                    }
                    if !trimmed.to_ascii_lowercase().ends_with(".icns") {
                        let with_ext = resources.join(format!("{}.icns", trimmed));
                        if with_ext.is_file() {
                            return Some(with_ext);
                        }
                    }
                }
            }
        }
    }

    if let Ok(entries) = std::fs::read_dir(&resources) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_file()
                && p.extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.eq_ignore_ascii_case("icns"))
                    .unwrap_or(false)
            {
                return Some(p);
            }
        }
    }
    None
}

fn read_png_data_url(path: &Path) -> Option<String> {
    let bytes = std::fs::read(path).ok()?;
    if bytes.is_empty() {
        return None;
    }
    Some(format!("data:image/png;base64,{}", encode_base64(&bytes)))
}

fn generate_with_qlmanage(source: &Path, max_size: u32, out_png: &Path) -> bool {
    let Some(parent) = out_png.parent() else {
        return false;
    };
    let tmp_dir = parent.join(format!("ql_{}", Uuid::new_v4()));
    if std::fs::create_dir_all(&tmp_dir).is_err() {
        return false;
    }
    let size_arg = max_size.to_string();
    let status = Command::new("qlmanage")
        .args([
            "-t",
            "-s",
            &size_arg,
            "-o",
            &tmp_dir.to_string_lossy(),
            &source.to_string_lossy(),
        ])
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status();

    let mut ok = false;
    if matches!(status, Ok(s) if s.success()) {
        if let Ok(read) = std::fs::read_dir(&tmp_dir) {
            for entry in read.flatten() {
                let p = entry.path();
                if p.is_file()
                    && p.extension()
                        .and_then(|e| e.to_str())
                        .map(|e| e.eq_ignore_ascii_case("png"))
                        .unwrap_or(false)
                {
                    if std::fs::rename(&p, out_png).is_ok()
                        || (std::fs::copy(&p, out_png).is_ok() && std::fs::remove_file(&p).is_ok())
                    {
                        ok = true;
                        break;
                    }
                }
            }
        }
    }
    let _ = std::fs::remove_dir_all(&tmp_dir);
    ok
}

fn generate_with_sips(source: &Path, max_size: u32, out_png: &Path) -> bool {
    let size_arg = max_size.to_string();
    let status = Command::new("sips")
        .args([
            "-s",
            "format",
            "png",
            "-Z",
            &size_arg,
            &source.to_string_lossy(),
            "--out",
            &out_png.to_string_lossy(),
        ])
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status();
    matches!(status, Ok(s) if s.success()) && out_png.is_file()
}

pub fn get_file_thumbnail(path: &str, max_size: u32) -> Result<Option<String>> {
    let p = Path::new(path);
    let Ok(meta) = std::fs::symlink_metadata(p) else {
        return Ok(None);
    };
    if meta.file_type().is_symlink() {
        return Ok(None);
    }

    let size = max_size.clamp(32, 512);
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    let is_app = meta.is_dir() && ext == "app";
    let is_sips_img = !meta.is_dir()
        && matches!(
            ext.as_str(),
            "heic" | "heif" | "tiff" | "tif" | "bmp" | "png" | "jpg" | "jpeg" | "webp" | "gif"
        );
    let is_ql_doc = !meta.is_dir()
        && matches!(ext.as_str(), "pdf" | "mp4" | "mov" | "m4v" | "mkv" | "webm" | "avi");

    if !is_app && !is_sips_img && !is_ql_doc {
        return Ok(None);
    }

    let Some(dir) = cache_dir() else {
        return Ok(None);
    };
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let mut hasher = blake3::Hasher::new();
    hasher.update(path.as_bytes());
    hasher.update(&mtime.to_le_bytes());
    hasher.update(&size.to_le_bytes());
    let key = hasher.finalize().to_hex().to_string();
    let cache_png = dir.join(format!("{}.png", key));

    if let Some(url) = read_png_data_url(&cache_png) {
        return Ok(Some(url));
    }

    let generated = if is_app {
        if let Some(icns) = resolve_app_icon_icns(p) {
            generate_with_sips(&icns, size, &cache_png)
                || generate_with_qlmanage(p, size, &cache_png)
        } else {
            generate_with_qlmanage(p, size, &cache_png)
        }
    } else if is_sips_img {
        generate_with_sips(p, size, &cache_png)
    } else {
        generate_with_qlmanage(p, size, &cache_png)
    };

    if generated {
        Ok(read_png_data_url(&cache_png))
    } else {
        Ok(None)
    }
}
