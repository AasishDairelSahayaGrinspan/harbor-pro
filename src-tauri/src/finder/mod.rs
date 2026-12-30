use crate::cleaner::{classify_node_risk_fast, is_protected_container_dir, is_protected_path};
use crate::db::Database;
use crate::macos::{get_finder_tags, get_where_froms, is_macos_alias};
use crate::models::{
    FilePreviewPayload, FinderEntry, FinderListRequest, FinderListResponse, ParsedFilterChip,
    PathSizeResult, RenamePreview, RenamePreviewItem, RenameResult, RenameRule, SortField,
};
use crate::scanner::{expand_tilde, should_skip_pseudo_fs, ScanIndex};
use anyhow::{anyhow, Result};
use chrono::Utc;
use jwalk::WalkDir;
use regex::{Regex, RegexBuilder};
use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::os::macos::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

const DAY_MS: i64 = 86_400_000;

fn time_ms(t: std::io::Result<SystemTime>) -> i64 {
    t.ok()
        .and_then(|st| st.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn format_mode(mode: u32) -> String {
    let mut s = String::with_capacity(9);
    let flags = [
        (0o400, 'r'),
        (0o200, 'w'),
        (0o100, 'x'),
        (0o040, 'r'),
        (0o020, 'w'),
        (0o010, 'x'),
        (0o004, 'r'),
        (0o002, 'w'),
        (0o001, 'x'),
    ];
    for (bit, ch) in flags {
        s.push(if mode & bit != 0 { ch } else { '-' });
    }
    s
}

#[derive(Default)]
pub struct QueryFilter {
    pub extensions: Vec<String>,
    pub min_size_bytes: Option<u64>,
    pub max_size_bytes: Option<u64>,
    pub max_age_days: Option<i64>,
    pub source_contains: Option<String>,
    pub text_terms: Vec<String>,
    pub chips: Vec<ParsedFilterChip>,
}

fn size_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?:\b(?:over|above)|>=|>)\s*(\d+(?:\.\d+)?)\s*(kb|mb|gb|b)\b").unwrap()
    })
}

fn max_size_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?:\b(?:under|below)|<=|<)\s*(\d+(?:\.\d+)?)\s*(kb|mb|gb|b)\b").unwrap()
    })
}

fn source_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"\bfrom\s+(slack|chrome|safari|gmail|chatgpt|discord|figma|arc|brave|firefox|edge|telegram|notion|dropbox|drive|linear|github)\b",
        )
        .unwrap()
    })
}

fn type_regexes() -> &'static [(Vec<(&'static str, Regex)>, &'static [&'static str], &'static str)] {
    static LIST: OnceLock<Vec<(Vec<(&'static str, Regex)>, &'static [&'static str], &'static str)>> =
        OnceLock::new();
    LIST.get_or_init(|| {
        let raw: &[(&[&str], &[&str], &str)] = &[
            (&["pdf", "pdfs"], &["pdf"], "PDF"),
            (
                &["image", "images", "photo", "photos"],
                &["png", "jpg", "jpeg", "heic", "heif", "webp", "gif", "tiff", "tif", "bmp", "svg"],
                "Images",
            ),
            (
                &["video", "videos", "movie", "movies"],
                &["mp4", "mov", "mkv", "avi", "m4v", "webm"],
                "Videos",
            ),
            (
                &["installer", "installers", "dmg"],
                &["dmg", "pkg", "iso", "xip", "mpkg", "cdr"],
                "Installers",
            ),
            (
                &["archive", "archives", "zip"],
                &["zip", "tar", "gz", "tgz", "bz2", "xz", "7z", "rar"],
                "Archives",
            ),
            (
                &["doc", "docs", "document", "documents"],
                &["pdf", "doc", "docx", "pages", "md", "markdown", "txt", "rtf", "csv"],
                "Docs",
            ),
        ];
        raw.iter()
            .map(|(words, exts, label)| {
                let compiled = words
                    .iter()
                    .map(|w| (*w, Regex::new(&format!(r"\b{}\b", regex::escape(w))).unwrap()))
                    .collect();
                (compiled, *exts, *label)
            })
            .collect()
    })
}

fn date_today_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\btoday\b").unwrap())
}

fn date_yesterday_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\byesterday\b").unwrap())
}

fn date_week_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\b(?:last|past)\s+week\b").unwrap())
}

fn date_month_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\b(?:last|past)\s+month\b").unwrap())
}

fn date_year_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\b(?:this|last|past)\s+year\b").unwrap())
}

fn size_unit_multiplier(unit: &str) -> f64 {
    match unit {
        "gb" => 1_073_741_824.0,
        "mb" => 1_048_576.0,
        "kb" => 1024.0,
        _ => 1.0,
    }
}

/// Parses Harbor-style natural language queries like "pdfs from last week over 5 mb under 50 mb"
pub fn parse_natural_query(query: &str) -> QueryFilter {
    let mut qf = QueryFilter::default();
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return qf;
    }
    let lower = trimmed.to_ascii_lowercase();

    // Size filters: "over 5 mb", "> 100kb", "under 20 mb", "<= 1 gb"
    let mut consumed = lower.clone();
    if let Some(cap) = size_regex().captures(&consumed.clone()) {
        let num: f64 = cap[1].parse().unwrap_or(0.0);
        let bytes = (num * size_unit_multiplier(&cap[2])) as u64;
        qf.min_size_bytes = Some(bytes);
        qf.chips.push(ParsedFilterChip {
            id: "size-min".into(),
            kind: "size".into(),
            label: format!("> {} {}", &cap[1], cap[2].to_ascii_uppercase()),
            raw: cap[0].to_string(),
        });
        consumed = consumed.replacen(&cap[0], " ", 1);
    }
    if let Some(cap) = max_size_regex().captures(&consumed.clone()) {
        let num: f64 = cap[1].parse().unwrap_or(0.0);
        let bytes = (num * size_unit_multiplier(&cap[2])) as u64;
        qf.max_size_bytes = Some(bytes);
        qf.chips.push(ParsedFilterChip {
            id: "size-max".into(),
            kind: "size".into(),
            label: format!("< {} {}", &cap[1], cap[2].to_ascii_uppercase()),
            raw: cap[0].to_string(),
        });
        consumed = consumed.replacen(&cap[0], " ", 1);
    }

    // Date filter: "today", "yesterday", "last week", "last month", "this year" (word-boundary matched)
    if let Some(m) = date_today_regex().find(&consumed.clone()) {
        qf.max_age_days = Some(1);
        qf.chips.push(ParsedFilterChip {
            id: "date-today".into(),
            kind: "date".into(),
            label: "Today".into(),
            raw: m.as_str().to_string(),
        });
        consumed = date_today_regex().replace_all(&consumed, " ").to_string();
    } else if let Some(m) = date_yesterday_regex().find(&consumed.clone()) {
        qf.max_age_days = Some(2);
        qf.chips.push(ParsedFilterChip {
            id: "date-yesterday".into(),
            kind: "date".into(),
            label: "Yesterday".into(),
            raw: m.as_str().to_string(),
        });
        consumed = date_yesterday_regex().replace_all(&consumed, " ").to_string();
    } else if let Some(m) = date_week_regex().find(&consumed.clone()) {
        qf.max_age_days = Some(7);
        qf.chips.push(ParsedFilterChip {
            id: "date-week".into(),
            kind: "date".into(),
            label: "Last 7 days".into(),
            raw: m.as_str().to_string(),
        });
        consumed = date_week_regex().replace_all(&consumed, " ").to_string();
    } else if let Some(m) = date_month_regex().find(&consumed.clone()) {
        qf.max_age_days = Some(30);
        qf.chips.push(ParsedFilterChip {
            id: "date-month".into(),
            kind: "date".into(),
            label: "Last 30 days".into(),
            raw: m.as_str().to_string(),
        });
        consumed = date_month_regex().replace_all(&consumed, " ").to_string();
    } else if let Some(m) = date_year_regex().find(&consumed.clone()) {
        qf.max_age_days = Some(365);
        qf.chips.push(ParsedFilterChip {
            id: "date-year".into(),
            kind: "date".into(),
            label: "Last year".into(),
            raw: m.as_str().to_string(),
        });
        consumed = date_year_regex().replace_all(&consumed, " ").to_string();
    }

    // Source filter: "from slack", "from chrome", "from firefox", etc.
    if let Some(cap) = source_regex().captures(&consumed.clone()) {
        qf.source_contains = Some(cap[1].to_string());
        qf.chips.push(ParsedFilterChip {
            id: format!("src-{}", &cap[1]),
            kind: "source".into(),
            label: format!("Source: {}", &cap[1]),
            raw: cap[0].to_string(),
        });
        consumed = consumed.replacen(&cap[0], " ", 1);
    }

    // Friendly type keywords
    for (words, exts, label) in type_regexes() {
        for (w, re) in words {
            if re.is_match(&consumed) {
                for e in *exts {
                    if !qf.extensions.contains(&e.to_string()) {
                        qf.extensions.push(e.to_string());
                    }
                }
                qf.chips.push(ParsedFilterChip {
                    id: format!("type-{}", label.to_ascii_lowercase()),
                    kind: "type".into(),
                    label: (*label).to_string(),
                    raw: (*w).to_string(),
                });
                consumed = re.replace_all(&consumed, " ").to_string();
                break;
            }
        }
    }

    // Drop connector noise words only when structured filters were parsed
    let has_structured = !qf.chips.is_empty();
    for word in consumed.split_whitespace() {
        if has_structured
            && matches!(
                word,
                "from" | "in" | "the" | "and" | "files" | "file" | "with" | "over" | "under" | "above" | "below"
            )
        {
            continue;
        }
        if !qf.text_terms.iter().any(|t| t == word) {
            qf.text_terms.push(word.to_string());
            qf.chips.push(ParsedFilterChip {
                id: format!("txt-{}", word),
                kind: "text".into(),
                label: format!("\"{}\"", word),
                raw: word.to_string(),
            });
        }
    }

    qf
}

pub fn kind_label(is_dir: bool, is_symlink: bool, ext: &str) -> String {
    if is_symlink {
        return "Symlink".into();
    }
    if ext.eq_ignore_ascii_case("app") {
        return "Application".into();
    }
    if is_dir {
        return "Folder".into();
    }
    match ext.to_ascii_lowercase().as_str() {
        "pdf" => "PDF Document".into(),
        "png" | "jpg" | "jpeg" | "heic" | "heif" | "webp" | "gif" | "tiff" | "tif" | "bmp"
        | "svg" => "Image".into(),
        "mp4" | "mov" | "mkv" | "avi" | "m4v" | "webm" => "Video".into(),
        "mp3" | "wav" | "flac" | "m4a" | "aac" => "Audio".into(),
        "dmg" | "pkg" | "iso" | "xip" | "mpkg" | "cdr" => "Installer".into(),
        "zip" | "tar" | "gz" | "tgz" | "bz2" | "xz" | "7z" | "rar" => "Archive".into(),
        "ts" | "tsx" | "js" | "jsx" | "rs" | "py" | "swift" | "go" | "rb" | "java" | "kt"
        | "vue" | "svelte" | "css" | "html" | "sh" | "zsh" | "sql" | "xml" | "json" | "toml"
        | "yaml" | "yml" | "graphql" | "prisma" | "tf" | "ini" | "conf" | "cfg" | "lock" => {
            "Source Code".into()
        }
        "md" | "markdown" | "txt" | "rtf" | "log" | "csv" => "Text Document".into(),
        "app" => "Application".into(),
        "" => "File".into(),
        other => format!("{} File", other.to_ascii_uppercase()),
    }
}

fn build_finder_entry(
    path: &Path,
    name: String,
    scan_index: Option<&ScanIndex>,
    db_sizes: Option<&HashMap<String, (u64, u64)>>,
    query_filter: &QueryFilter,
    tag_color: Option<u8>,
    now_ms: i64,
    include_hidden: bool,
) -> Option<FinderEntry> {
    let is_hidden = name.starts_with('.');
    if is_hidden && !include_hidden {
        return None;
    }
    let meta = std::fs::symlink_metadata(path).ok()?;
    let is_symlink = meta.file_type().is_symlink();
    let is_dir = !is_symlink && meta.is_dir();
    let is_alias = !is_symlink && is_macos_alias(path);
    let p_str = path.to_string_lossy().to_string();

    let mut size = if is_dir { 0 } else { meta.st_size() };
    let mut allocated = if is_dir {
        0
    } else {
        meta.st_blocks().saturating_mul(512)
    };
    let mut size_is_estimated = is_dir;
    if let Some(idx) = scan_index {
        if let Some(&nid) = idx.path_to_id.get(&p_str) {
            let n = &idx.nodes[nid];
            size = n.logical_size;
            allocated = n.allocated_size;
            size_is_estimated = false;
        }
    }
    if size_is_estimated {
        if let Some(map) = db_sizes {
            let norm = if p_str.len() > 1 {
                p_str.trim_end_matches('/')
            } else {
                p_str.as_str()
            };
            if let Some(&(log_sz, alloc_sz)) = map.get(norm) {
                size = log_sz;
                allocated = alloc_sz;
                size_is_estimated = false;
            }
        }
    }

    let modified_ms = time_ms(meta.modified());
    let created_ms = time_ms(meta.created());
    let ext = if is_dir {
        path.extension()
            .and_then(|e| e.to_str())
            .filter(|e| e.eq_ignore_ascii_case("app"))
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default()
    } else {
        path.extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default()
    };

    if !query_filter.extensions.is_empty() && !query_filter.extensions.contains(&ext) {
        return None;
    }
    if let Some(min_sz) = query_filter.min_size_bytes {
        if allocated.max(size) < min_sz {
            return None;
        }
    }
    if let Some(max_sz) = query_filter.max_size_bytes {
        if size_is_estimated || allocated.max(size) > max_sz {
            return None;
        }
    }
    if let Some(max_days) = query_filter.max_age_days {
        if modified_ms <= 0
            || now_ms.saturating_sub(modified_ms) > max_days.saturating_mul(DAY_MS)
        {
            return None;
        }
    }
    let where_froms = if !is_dir
        && (query_filter.source_contains.is_some()
            || p_str.to_ascii_lowercase().contains("/downloads/"))
    {
        get_where_froms(&p_str)
    } else {
        Vec::new()
    };
    if let Some(ref src) = query_filter.source_contains {
        if !where_froms
            .iter()
            .any(|w| w.to_ascii_lowercase().contains(src))
        {
            return None;
        }
    }
    if !query_filter.text_terms.is_empty() {
        let nl = name.to_ascii_lowercase();
        if !query_filter.text_terms.iter().all(|t| nl.contains(t)) {
            return None;
        }
    }

    let tags = get_finder_tags(&p_str);
    if let Some(color) = tag_color {
        if !tags.iter().any(|t| t.color_index == color) {
            return None;
        }
    }

    let (risk_tier, risk_reason) = classify_node_risk_fast(path, is_dir, size, meta.st_flags());
    let symlink_target = if is_symlink {
        std::fs::read_link(path)
            .ok()
            .map(|t| t.to_string_lossy().to_string())
    } else {
        None
    };

    Some(FinderEntry {
        name,
        path: p_str,
        is_dir,
        is_symlink,
        is_alias,
        is_hidden,
        size,
        allocated_size: allocated,
        size_is_estimated,
        modified_ms,
        created_ms,
        kind: kind_label(is_dir, is_symlink, &ext),
        extension: ext,
        permissions: format_mode(meta.st_mode()),
        risk_tier,
        risk_reason,
        tags,
        where_froms,
        symlink_target,
    })
}

pub fn list_directory(
    req: FinderListRequest,
    scan_index: Option<&ScanIndex>,
    db: Option<&Database>,
) -> Result<FinderListResponse> {
    let query_filter = req
        .query
        .as_deref()
        .map(parse_natural_query)
        .unwrap_or_default();
    let has_query = req.query.as_deref().map(|q| !q.trim().is_empty()).unwrap_or(false);
    let now_ms = Utc::now().timestamp_millis();

    // Virtual Bin view (pier://trash or legacy harbor://trash)
    if req.path == "pier://trash" || req.path == "harbor://trash" {
        let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("/"));
        let trash_dir = home.join(".Trash");
        let mut entries = Vec::new();
        if let Ok(read) = std::fs::read_dir(&trash_dir) {
            for item in read.flatten() {
                let path = item.path();
                let name = item.file_name().to_string_lossy().to_string();
                if name == ".DS_Store" {
                    continue;
                }
                if let Some(entry) = build_finder_entry(
                    &path,
                    name,
                    scan_index,
                    None,
                    &query_filter,
                    req.tag_color,
                    now_ms,
                    true,
                ) {
                    entries.push(entry);
                }
            }
        }
        let folder_known_total_size = if entries.len() <= 200 {
            for entry in &mut entries {
                if entry.is_dir && entry.size_is_estimated {
                    let sz = crate::apps::dir_size_bytes(Path::new(&entry.path));
                    entry.size = sz;
                    entry.allocated_size = sz;
                    entry.size_is_estimated = false;
                }
            }
            Some(entries.iter().map(|e| e.allocated_size.max(e.size)).sum())
        } else {
            None
        };
        let sort_by = req.sort_by.unwrap_or(SortField::Modified);
        let sort_asc = req.sort_asc.unwrap_or(false);
        sort_entries(&mut entries, sort_by, sort_asc);
        let total_entries = entries.len();
        let offset = req.offset.unwrap_or(0);
        let limit = req.limit.unwrap_or(500).clamp(1, 5000);
        let paged = entries.into_iter().skip(offset).take(limit).collect();
        return Ok(FinderListResponse {
            path: "pier://trash".into(),
            parent_path: None,
            entries: paged,
            total_entries,
            parsed_chips: query_filter.chips,
            folder_known_total_size,
        });
    }

    // Virtual Tag smart folder (matches macOS Finder sidebar Tags)
    let tag_color_str = req
        .path
        .strip_prefix("pier://tag/")
        .or_else(|| req.path.strip_prefix("harbor://tag/"));
    if let Some(color_str) = tag_color_str {
        let target_color = color_str.parse::<u8>().ok().or(req.tag_color);
        let mut candidate_paths: Vec<PathBuf> = Vec::new();
        let mut seen = HashSet::new();

        // Instant macOS Spotlight lookup for tagged files across the user's home directory
        if let Some(home) = dirs::home_dir() {
            if let Ok(out) = Command::new("mdfind")
                .args(["-onlyin", &home.to_string_lossy(), "kMDItemUserTags == '*'"])
                .output()
            {
                if out.status.success() {
                    let stdout = String::from_utf8_lossy(&out.stdout);
                    for line in stdout.lines().take(500) {
                        let trimmed = line.trim();
                        if !trimmed.is_empty() && seen.insert(trimmed.to_string()) {
                            candidate_paths.push(PathBuf::from(trimmed));
                        }
                    }
                }
            }
            // Fallback scan of common user folders in case Spotlight indexing lags behind a freshly written xattr
            for dir in [
                home.clone(),
                home.join("Desktop"),
                home.join("Documents"),
                home.join("Downloads"),
                home.join("Pictures"),
            ] {
                if let Ok(read) = std::fs::read_dir(&dir) {
                    for item in read.flatten() {
                        let p = item.path();
                        let s = p.to_string_lossy().to_string();
                        if seen.insert(s) {
                            candidate_paths.push(p);
                        }
                    }
                }
            }
        }

        let mut entries = Vec::new();
        for path in candidate_paths {
            let Some(name) = path.file_name().map(|n| n.to_string_lossy().to_string()) else {
                continue;
            };
            if let Some(entry) = build_finder_entry(
                &path,
                name,
                scan_index,
                None,
                &query_filter,
                target_color,
                now_ms,
                req.include_hidden,
            ) {
                entries.push(entry);
            }
        }
        let sort_by = req.sort_by.unwrap_or(SortField::Name);
        let sort_asc = req.sort_asc.unwrap_or(sort_by == SortField::Name || sort_by == SortField::Kind);
        sort_entries(&mut entries, sort_by, sort_asc);
        let total_entries = entries.len();
        let offset = req.offset.unwrap_or(0);
        let limit = req.limit.unwrap_or(500).clamp(1, 5000);
        let paged = entries.into_iter().skip(offset).take(limit).collect();
        return Ok(FinderListResponse {
            path: format!("pier://tag/{}", color_str),
            parent_path: None,
            entries: paged,
            total_entries,
            parsed_chips: query_filter.chips,
            folder_known_total_size: None,
        });
    }

    // Virtual Recents view (matches macOS Finder Recents sidebar item)
    if req.path == "pier://recents" || req.path == "harbor://recents" {
        let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("/"));
        let roots = [
            home.join("Desktop"),
            home.join("Documents"),
            home.join("Downloads"),
            home.join("Pictures"),
        ];
        let mut entries = Vec::new();
        let mut seen = HashSet::new();
        for dir in roots {
            let Ok(read) = std::fs::read_dir(&dir) else {
                continue;
            };
            for item in read.flatten() {
                let path = item.path();
                if item.file_type().map(|t| t.is_dir()).unwrap_or(false) {
                    continue;
                }
                let p_str = path.to_string_lossy().to_string();
                if !seen.insert(p_str) {
                    continue;
                }
                let name = item.file_name().to_string_lossy().to_string();
                if let Some(entry) = build_finder_entry(
                    &path,
                    name,
                    scan_index,
                    None,
                    &query_filter,
                    req.tag_color,
                    now_ms,
                    req.include_hidden,
                ) {
                    entries.push(entry);
                }
            }
        }
        let sort_by = req.sort_by.unwrap_or(SortField::Modified);
        let sort_asc = req.sort_asc.unwrap_or(false);
        sort_entries(&mut entries, sort_by, sort_asc);
        let total_entries = entries.len();
        let offset = req.offset.unwrap_or(0);
        let limit = req.limit.unwrap_or(200).clamp(1, 5000);
        let paged = entries.into_iter().skip(offset).take(limit).collect();
        return Ok(FinderListResponse {
            path: "pier://recents".into(),
            parent_path: None,
            entries: paged,
            total_entries,
            parsed_chips: query_filter.chips,
            folder_known_total_size: None,
        });
    }

    let raw_req_path = if req.path.trim().is_empty() {
        "~"
    } else {
        req.path.as_str()
    };
    let expanded = expand_tilde(raw_req_path);
    let normalized = if expanded.len() > 1 {
        expanded.trim_end_matches('/').to_string()
    } else {
        expanded
    };
    let dir = PathBuf::from(&normalized);
    if !dir.exists() {
        return Err(anyhow!("Directory does not exist: {}", normalized));
    }
    if !dir.is_dir() {
        return Err(anyhow!("Path is not a directory: {}", normalized));
    }
    let dir_str = dir.to_string_lossy().to_string();
    let parent_path = dir.parent().map(|p| p.to_string_lossy().to_string());

    let mut entries: Vec<FinderEntry> = Vec::new();
    let mut dir_paths_for_db: Vec<String> = Vec::new();

    if req.recursive == Some(true) && has_query {
        let mut matched_from_scan = false;
        if let Some(idx) = scan_index {
            if let Some(&root_id) = idx.path_to_id.get(&dir_str) {
                matched_from_scan = true;
                let mut stack = vec![root_id];
                while let Some(nid) = stack.pop() {
                    if entries.len() >= 500 {
                        break;
                    }
                    let node = &idx.nodes[nid];
                    if nid != root_id {
                        let np = PathBuf::from(&node.path);
                        if let Some(entry) = build_finder_entry(
                            &np,
                            node.name.clone(),
                            scan_index,
                            None,
                            &query_filter,
                            req.tag_color,
                            now_ms,
                            req.include_hidden,
                        ) {
                            if entry.is_dir && entry.size_is_estimated {
                                dir_paths_for_db.push(entry.path.clone());
                            }
                            entries.push(entry);
                        }
                    }
                    for &cid in &node.children {
                        stack.push(cid);
                    }
                }
            }
        }
        if !matched_from_scan {
            let scanning_root = dir == Path::new("/");
            let walker = WalkDir::new(&dir)
                .max_depth(5)
                .skip_hidden(!req.include_hidden)
                .follow_links(false)
                .sort(false);
            let mut visited = 0usize;
            for entry in walker.into_iter().flatten() {
                if visited >= 5000 || entries.len() >= 500 {
                    break;
                }
                let p = entry.path();
                if p == dir || should_skip_pseudo_fs(&p, scanning_root) {
                    continue;
                }
                visited += 1;
                let name = entry.file_name().to_string_lossy().to_string();
                if let Some(built) = build_finder_entry(
                    &p,
                    name,
                    scan_index,
                    None,
                    &query_filter,
                    req.tag_color,
                    now_ms,
                    req.include_hidden,
                ) {
                    if built.is_dir && built.size_is_estimated {
                        dir_paths_for_db.push(built.path.clone());
                    }
                    entries.push(built);
                }
            }
        }
        if let Some(d) = db {
            if !dir_paths_for_db.is_empty() {
                let db_sizes = d.get_folder_sizes_batch(&dir_paths_for_db);
                for entry in &mut entries {
                    if entry.is_dir && entry.size_is_estimated {
                        let norm = if entry.path.len() > 1 {
                            entry.path.trim_end_matches('/')
                        } else {
                            entry.path.as_str()
                        };
                        if let Some(&(log_sz, alloc_sz)) = db_sizes.get(norm) {
                            entry.size = log_sz;
                            entry.allocated_size = alloc_sz;
                            entry.size_is_estimated = false;
                        }
                    }
                }
            }
        }
    } else {
        let mut raw_items: Vec<(PathBuf, String)> = Vec::new();
        let read = std::fs::read_dir(&dir)
            .map_err(|e| anyhow!("Cannot read {}: {}", normalized, e))?;
        for item in read.flatten() {
            let path = item.path();
            let name = item.file_name().to_string_lossy().to_string();
            if item.file_type().map(|t| t.is_dir()).unwrap_or(false) {
                dir_paths_for_db.push(path.to_string_lossy().to_string());
            }
            raw_items.push((path, name));
        }
        let db_sizes = db.map(|d| d.get_folder_sizes_batch(&dir_paths_for_db));
        for (path, name) in raw_items {
            if let Some(entry) = build_finder_entry(
                &path,
                name,
                scan_index,
                db_sizes.as_ref(),
                &query_filter,
                req.tag_color,
                now_ms,
                req.include_hidden,
            ) {
                entries.push(entry);
            }
        }
    }

    let sort_by = req.sort_by.unwrap_or(SortField::Name);
    let sort_asc = req.sort_asc.unwrap_or(sort_by == SortField::Name || sort_by == SortField::Kind);
    sort_entries(&mut entries, sort_by, sort_asc);

    let total_entries = entries.len();
    let offset = req.offset.unwrap_or(0);
    let limit = req.limit.unwrap_or(2000).clamp(1, 5000);
    let paged = entries.into_iter().skip(offset).take(limit).collect();
    let folder_known_total_size = scan_index
        .and_then(|idx| {
            idx.path_to_id
                .get(&dir_str)
                .copied()
                .map(|nid| idx.nodes[nid].allocated_size.max(idx.nodes[nid].logical_size))
        })
        .or_else(|| db.and_then(|d| d.get_folder_size(&dir_str)).map(|(l, a)| a.max(l)));

    Ok(FinderListResponse {
        path: dir_str,
        parent_path,
        entries: paged,
        total_entries,
        parsed_chips: query_filter.chips,
        folder_known_total_size,
    })
}

fn sort_entries(entries: &mut [FinderEntry], sort_by: SortField, sort_asc: bool) {
    entries.sort_by(|a, b| {
        if sort_by == SortField::Name {
            let primary = a.name.to_lowercase().cmp(&b.name.to_lowercase());
            let ordered = if sort_asc { primary } else { primary.reverse() };
            return ordered
                .then_with(|| a.name.cmp(&b.name))
                .then_with(|| a.path.cmp(&b.path));
        }
        let primary = match sort_by {
            SortField::Size => a
                .allocated_size
                .max(a.size)
                .cmp(&b.allocated_size.max(b.size)),
            SortField::LogicalSize => a.size.cmp(&b.size),
            SortField::Modified => a.modified_ms.cmp(&b.modified_ms),
            SortField::Kind => a.kind.to_lowercase().cmp(&b.kind.to_lowercase()),
            SortField::Files => a.is_dir.cmp(&b.is_dir),
            SortField::Name => unreachable!(),
        };
        let ordered = if sort_asc { primary } else { primary.reverse() };
        ordered
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.path.cmp(&b.path))
    });
}

fn transform_case(stem: &str, mode: &str) -> String {
    match mode {
        "lower" => stem.to_lowercase(),
        "upper" => stem.to_uppercase(),
        "title" => stem
            .split(|c: char| c.is_whitespace() || c == '_' || c == '-')
            .filter(|w| !w.is_empty())
            .map(|w| {
                let mut ch = w.chars();
                match ch.next() {
                    Some(first) => format!("{}{}", first.to_uppercase(), ch.as_str().to_lowercase()),
                    None => String::new(),
                }
            })
            .collect::<Vec<_>>()
            .join(" "),
        "kebab" => stem
            .split(|c: char| c.is_whitespace() || c == '_' || c == '-')
            .filter(|w| !w.is_empty())
            .map(|w| w.to_lowercase())
            .collect::<Vec<_>>()
            .join("-"),
        "snake" => stem
            .split(|c: char| c.is_whitespace() || c == '_' || c == '-')
            .filter(|w| !w.is_empty())
            .map(|w| w.to_lowercase())
            .collect::<Vec<_>>()
            .join("_"),
        _ => stem.to_string(),
    }
}

pub fn compute_rename_preview(paths: &[String], rule: &RenameRule) -> RenamePreview {
    let compiled_re = match rule {
        RenameRule::Regex {
            pattern,
            case_insensitive,
            ..
        } => {
            if pattern.is_empty() {
                return RenamePreview {
                    valid: false,
                    error: Some("Regex pattern cannot be empty".into()),
                    items: Vec::new(),
                    changed_count: 0,
                    conflict_count: 0,
                };
            }
            match RegexBuilder::new(pattern)
                .case_insensitive(*case_insensitive)
                .build()
            {
                Ok(r) => Some(r),
                Err(e) => {
                    return RenamePreview {
                        valid: false,
                        error: Some(format!("Invalid regex: {}", e)),
                        items: Vec::new(),
                        changed_count: 0,
                        conflict_count: 0,
                    };
                }
            }
        }
        _ => None,
    };

    let expanded_paths: Vec<String> = paths.iter().map(|s| expand_tilde(s)).collect();
    let mut target_counts: HashMap<String, usize> = HashMap::new();
    let mut items = Vec::with_capacity(expanded_paths.len());

    for (idx, raw) in expanded_paths.iter().enumerate() {
        let p = Path::new(raw);
        let original_name = p
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| raw.clone());
        let parent = p.parent().unwrap_or_else(|| Path::new("/"));
        let protected_blocked = is_protected_path(p).is_some();

        let is_real_dir = std::fs::symlink_metadata(p)
            .map(|m| !m.file_type().is_symlink() && m.is_dir())
            .unwrap_or(false);
        let (stem, ext) = if is_real_dir {
            (original_name.clone(), String::new())
        } else {
            let s = p
                .file_stem()
                .map(|x| x.to_string_lossy().to_string())
                .unwrap_or_else(|| original_name.clone());
            let e = p
                .extension()
                .map(|x| format!(".{}", x.to_string_lossy()))
                .unwrap_or_default();
            (s, e)
        };

        let new_name = match rule {
            RenameRule::Regex { replacement, .. } => {
                if let Some(ref re) = compiled_re {
                    re.replace_all(&original_name, replacement.as_str()).to_string()
                } else {
                    original_name.clone()
                }
            }
            RenameRule::Sequential {
                prefix,
                start,
                padding,
                suffix,
            } => {
                let num = start.saturating_add(idx as u32);
                let width = (*padding).clamp(1, 8);
                format!("{}{:0width$}{}{}", prefix, num, suffix, ext, width = width)
            }
            RenameRule::Case { mode } => format!("{}{}", transform_case(&stem, mode), ext),
            RenameRule::Affix { prefix, suffix } => {
                format!("{}{}{}{}", prefix, stem, suffix, ext)
            }
        };

        let invalid_name = new_name.trim().is_empty()
            || new_name == "."
            || new_name == ".."
            || new_name.contains('/')
            || new_name.contains('\0');
        let new_path = parent.join(&new_name).to_string_lossy().to_string();
        let dest_protected = !invalid_name && is_protected_path(Path::new(&new_path)).is_some();
        let protected_blocked = protected_blocked || dest_protected;
        let changed = new_name != original_name;
        *target_counts.entry(new_path.to_ascii_lowercase()).or_insert(0) += 1;

        items.push(RenamePreviewItem {
            original_path: raw.clone(),
            original_name,
            new_name,
            new_path,
            changed,
            conflict: false,
            protected_blocked,
            error: if invalid_name {
                Some("Invalid filename (empty, '.', '..', '/', or NUL)".into())
            } else if protected_blocked {
                Some("Protected path cannot be renamed".into())
            } else {
                None
            },
        });
    }

    let original_set_lower: HashSet<String> = expanded_paths
        .iter()
        .map(|s| s.to_ascii_lowercase())
        .collect();
    let mut changed_count = 0usize;
    let mut conflict_count = 0usize;
    for item in &mut items {
        let lower_new = item.new_path.to_ascii_lowercase();
        let dup_target = target_counts.get(&lower_new).copied().unwrap_or(0) > 1;
        // On case-insensitive macOS APFS, case-only renames (foo.txt -> FOO.txt) share the same inode and are NOT conflicts
        let exists_outside = item.changed
            && !original_set_lower.contains(&lower_new)
            && std::fs::symlink_metadata(&item.new_path).is_ok();
        if dup_target || exists_outside {
            item.conflict = true;
            item.error = Some("Destination filename conflict".into());
            conflict_count += 1;
        }
        if item.changed {
            changed_count += 1;
        }
    }

    RenamePreview {
        valid: conflict_count == 0 && items.iter().all(|i| !i.protected_blocked && i.error.is_none()),
        error: if conflict_count > 0 {
            Some(format!("{} filename collision(s) detected", conflict_count))
        } else {
            None
        },
        items,
        changed_count,
        conflict_count,
    }
}

pub fn execute_batch_rename(paths: &[String], rule: &RenameRule) -> RenameResult {
    let preview = compute_rename_preview(paths, rule);
    if !preview.valid {
        return RenameResult {
            renamed_count: 0,
            failed_count: preview.items.len(),
            errors: vec![preview
                .error
                .clone()
                .unwrap_or_else(|| "Rename validation failed".into())],
            preview,
        };
    }

    let changed_indices: Vec<usize> = preview
        .items
        .iter()
        .enumerate()
        .filter_map(|(idx, item)| item.changed.then_some(idx))
        .collect();
    if changed_indices.is_empty() {
        return RenameResult {
            renamed_count: 0,
            failed_count: 0,
            errors: Vec::new(),
            preview,
        };
    }

    // Detect chained or swapped renames (e.g. a->b, b->a or 1->2, 2->3) case-insensitively for APFS
    let orig_set: HashSet<String> = changed_indices
        .iter()
        .map(|&idx| preview.items[idx].original_path.to_ascii_lowercase())
        .collect();
    let needs_staging = changed_indices.iter().any(|&idx| {
        let item = &preview.items[idx];
        let new_l = item.new_path.to_ascii_lowercase();
        new_l != item.original_path.to_ascii_lowercase() && orig_set.contains(&new_l)
    });

    let mut renamed = 0usize;
    let mut failed = 0usize;
    let mut errors = Vec::new();

    if needs_staging {
        let batch_tag = uuid::Uuid::new_v4().simple().to_string();
        let mut staged: Vec<(usize, PathBuf)> = Vec::with_capacity(changed_indices.len());
        let mut stage_failed = false;

        for (seq, &item_idx) in changed_indices.iter().enumerate() {
            let item = &preview.items[item_idx];
            let orig = Path::new(&item.original_path);
            let parent = orig.parent().unwrap_or_else(|| Path::new("."));
            let temp = parent.join(format!(".pier-batch-{}-{}", batch_tag, seq));
            match std::fs::rename(orig, &temp) {
                Ok(()) => staged.push((item_idx, temp)),
                Err(e) => {
                    errors.push(format!("{}: {}", item.original_name, e));
                    stage_failed = true;
                    break;
                }
            }
        }

        if stage_failed {
            // Roll back any items already moved to temp paths
            for (item_idx, temp) in staged.into_iter().rev() {
                let _ = std::fs::rename(&temp, &preview.items[item_idx].original_path);
            }
            return RenameResult {
                renamed_count: 0,
                failed_count: changed_indices.len(),
                errors,
                preview,
            };
        }

        for (item_idx, temp) in staged {
            let item = &preview.items[item_idx];
            match std::fs::rename(&temp, &item.new_path) {
                Ok(()) => renamed += 1,
                Err(e) => {
                    let _ = std::fs::rename(&temp, &item.original_path);
                    failed += 1;
                    errors.push(format!("{}: {}", item.original_name, e));
                }
            }
        }
    } else {
        for &item_idx in &changed_indices {
            let item = &preview.items[item_idx];
            match std::fs::rename(&item.original_path, &item.new_path) {
                Ok(()) => renamed += 1,
                Err(e) => {
                    failed += 1;
                    errors.push(format!("{}: {}", item.original_name, e));
                }
            }
        }
    }

    RenameResult {
        renamed_count: renamed,
        failed_count: failed,
        errors,
        preview,
    }
}

pub fn move_items(sources: &[String], target_dir: &str) -> Result<usize> {
    let dest = PathBuf::from(expand_tilde(target_dir));
    if let Some(reason) = is_protected_container_dir(&dest) {
        return Err(anyhow!("Protected destination blocked: {}", reason));
    }
    if !dest.is_dir() {
        return Err(anyhow!("Destination is not a directory: {}", target_dir));
    }
    let dest_canon = std::fs::canonicalize(&dest).unwrap_or_else(|_| dest.clone());
    let mut moved = 0usize;
    for src in sources {
        let src_expanded = expand_tilde(src);
        let p = Path::new(&src_expanded);
        if let Some(reason) = is_protected_path(p) {
            return Err(anyhow!("Protected path blocked: {}", reason));
        }
        let is_real_dir = std::fs::symlink_metadata(p)
            .map(|m| !m.file_type().is_symlink() && m.is_dir())
            .unwrap_or(false);
        if is_real_dir {
            if let Ok(src_canon) = std::fs::canonicalize(p) {
                if dest_canon == src_canon || dest_canon.starts_with(&src_canon) {
                    return Err(anyhow!("Cannot move a folder into itself"));
                }
            }
        }
        let name = p.file_name().ok_or_else(|| anyhow!("Invalid source path"))?;
        let target = dest.join(name);
        if let Some(reason) = is_protected_path(&target) {
            return Err(anyhow!("Protected destination blocked: {}", reason));
        }
        if target == p {
            continue;
        }
        if target.exists() || std::fs::symlink_metadata(&target).is_ok() {
            return Err(anyhow!("Destination already exists: {}", target.display()));
        }
        match std::fs::rename(p, &target) {
            Ok(()) => {
                moved += 1;
            }
            Err(err) if err.raw_os_error() == Some(libc::EXDEV) => {
                // Cross-volume move fallback (e.g., Macintosh HD -> external USB drive)
                let meta = std::fs::symlink_metadata(p)?;
                if meta.file_type().is_symlink() {
                    let link_target = std::fs::read_link(p)?;
                    std::os::unix::fs::symlink(link_target, &target)?;
                    std::fs::remove_file(p)?;
                } else if meta.is_dir() {
                    if let Err(e) = copy_dir_recursive(p, &target) {
                        let _ = std::fs::remove_dir_all(&target);
                        return Err(e);
                    }
                    std::fs::remove_dir_all(p)?;
                } else {
                    std::fs::copy(p, &target)?;
                    std::fs::remove_file(p)?;
                }
                moved += 1;
            }
            Err(err) => return Err(err.into()),
        }
    }
    Ok(moved)
}

pub fn create_entry(parent_dir: &str, name: &str, is_dir: bool) -> Result<String> {
    let trimmed = name.trim();
    if trimmed.is_empty()
        || trimmed == "."
        || trimmed == ".."
        || trimmed.contains('/')
        || trimmed.contains('\0')
    {
        return Err(anyhow!("Invalid entry name"));
    }
    let parent = PathBuf::from(expand_tilde(parent_dir));
    if let Some(reason) = is_protected_container_dir(&parent) {
        return Err(anyhow!("Protected destination blocked: {}", reason));
    }
    if !parent.is_dir() {
        return Err(anyhow!("Parent folder does not exist: {}", parent_dir));
    }
    let target = parent.join(trimmed);
    if let Some(reason) = is_protected_path(&target) {
        return Err(anyhow!("Protected path blocked: {}", reason));
    }
    if target.exists() || std::fs::symlink_metadata(&target).is_ok() {
        return Err(anyhow!("Already exists: {}", target.display()));
    }
    if is_dir {
        std::fs::create_dir(&target)?;
    } else {
        std::fs::File::create(&target)?;
    }
    Ok(target.to_string_lossy().to_string())
}

fn is_same_inode(a: &Path, b: &Path) -> bool {
    match (std::fs::symlink_metadata(a), std::fs::symlink_metadata(b)) {
        (Ok(ma), Ok(mb)) => ma.st_dev() == mb.st_dev() && ma.st_ino() == mb.st_ino(),
        _ => false,
    }
}

pub fn rename_item(path: &str, new_name: &str) -> Result<String> {
    let trimmed = new_name.trim();
    if trimmed.is_empty()
        || trimmed == "."
        || trimmed == ".."
        || trimmed.contains('/')
        || trimmed.contains('\0')
    {
        return Err(anyhow!("Filename cannot be empty or contain '/'"));
    }
    let expanded = expand_tilde(path);
    let src = Path::new(&expanded);
    if let Some(reason) = is_protected_path(src) {
        return Err(anyhow!("Protected path blocked: {}", reason));
    }
    let parent = src.parent().ok_or_else(|| anyhow!("Cannot rename root"))?;
    let dest = parent.join(trimmed);
    if dest == src {
        return Ok(expanded);
    }
    if let Some(reason) = is_protected_path(&dest) {
        return Err(anyhow!("Protected destination blocked: {}", reason));
    }
    // Allow case-only renames on case-insensitive macOS APFS (same dev+ino),
    // while blocking overwrites of existing files or dangling symlinks.
    if (dest.exists() || std::fs::symlink_metadata(&dest).is_ok()) && !is_same_inode(src, &dest) {
        return Err(anyhow!("An item named '{}' already exists", trimmed));
    }
    std::fs::rename(src, &dest)?;
    Ok(dest.to_string_lossy().to_string())
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<()> {
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let ty = entry.file_type()?;
        let dst_path = dst.join(entry.file_name());
        if ty.is_symlink() {
            let link_target = std::fs::read_link(entry.path())?;
            std::os::unix::fs::symlink(link_target, &dst_path)?;
        } else if ty.is_dir() {
            copy_dir_recursive(&entry.path(), &dst_path)?;
        } else if ty.is_file() {
            std::fs::copy(entry.path(), dst_path)?;
        }
    }
    Ok(())
}

pub fn duplicate_items(sources: &[String]) -> Result<Vec<String>> {
    let mut created = Vec::new();
    for raw in sources {
        let expanded = expand_tilde(raw);
        let src = Path::new(&expanded);
        if let Some(reason) = is_protected_path(src) {
            return Err(anyhow!("Protected path blocked: {}", reason));
        }
        let parent = src.parent().ok_or_else(|| anyhow!("Invalid source path"))?;
        if let Some(reason) = is_protected_container_dir(parent) {
            return Err(anyhow!("Protected destination blocked: {}", reason));
        }
        let meta = std::fs::symlink_metadata(src)?;
        let is_symlink = meta.file_type().is_symlink();
        let is_dir = !is_symlink && meta.is_dir();
        let stem = if is_dir || is_symlink {
            src.file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "item".into())
        } else {
            src.file_stem()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "file".into())
        };
        let ext = if is_dir || is_symlink {
            String::new()
        } else {
            src.extension()
                .map(|e| format!(".{}", e.to_string_lossy()))
                .unwrap_or_default()
        };

        let mut candidate = parent.join(format!("{} copy{}", stem, ext));
        let mut n = 2u32;
        while candidate.exists() || std::fs::symlink_metadata(&candidate).is_ok() {
            candidate = parent.join(format!("{} copy {}{}", stem, n, ext));
            n += 1;
        }
        if let Some(reason) = is_protected_path(&candidate) {
            return Err(anyhow!("Protected destination blocked: {}", reason));
        }
        if is_symlink {
            let link_target = std::fs::read_link(src)?;
            std::os::unix::fs::symlink(link_target, &candidate)?;
        } else if is_dir {
            if let Err(e) = copy_dir_recursive(src, &candidate) {
                let _ = std::fs::remove_dir_all(&candidate);
                return Err(e);
            }
        } else {
            std::fs::copy(src, &candidate)?;
        }
        created.push(candidate.to_string_lossy().to_string());
    }
    Ok(created)
}

pub fn read_file_preview(path: &str) -> Result<FilePreviewPayload> {
    let expanded = expand_tilde(path);
    let p = Path::new(&expanded);
    let meta = std::fs::symlink_metadata(p)?;
    if meta.file_type().is_symlink() {
        return Ok(FilePreviewPayload {
            path: expanded,
            kind: "none".into(),
            mime_type: None,
            data_url: None,
            text_snippet: None,
            truncated: false,
        });
    }
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    if meta.is_dir() {
        if ext == "app" {
            if let Ok(Some(data_url)) = crate::thumbs::get_file_thumbnail(&expanded, 512) {
                return Ok(FilePreviewPayload {
                    path: expanded,
                    kind: "image".into(),
                    mime_type: Some("image/png".into()),
                    data_url: Some(data_url),
                    text_snippet: None,
                    truncated: false,
                });
            }
        }
        return Ok(FilePreviewPayload {
            path: expanded,
            kind: "none".into(),
            mime_type: None,
            data_url: None,
            text_snippet: None,
            truncated: false,
        });
    }

    let img_mime = match ext.as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        "svg" => Some("image/svg+xml"),
        _ => None,
    };
    if let Some(mime) = img_mime {
        const MAX_IMG: u64 = 6 * 1024 * 1024;
        if meta.st_size() <= MAX_IMG {
            let bytes = std::fs::read(p)?;
            let b64 = crate::thumbs::encode_base64(&bytes);
            return Ok(FilePreviewPayload {
                path: expanded,
                kind: "image".into(),
                mime_type: Some(mime.into()),
                data_url: Some(format!("data:{};base64,{}", mime, b64)),
                text_snippet: None,
                truncated: false,
            });
        }
    }

    if matches!(
        ext.as_str(),
        "png"
            | "jpg"
            | "jpeg"
            | "webp"
            | "gif"
            | "heic"
            | "heif"
            | "tiff"
            | "tif"
            | "bmp"
            | "pdf"
            | "mp4"
            | "mov"
            | "m4v"
            | "mkv"
            | "webm"
            | "avi"
    ) {
        if let Ok(Some(data_url)) = crate::thumbs::get_file_thumbnail(&expanded, 512) {
            return Ok(FilePreviewPayload {
                path: expanded,
                kind: "image".into(),
                mime_type: Some("image/png".into()),
                data_url: Some(data_url),
                text_snippet: None,
                truncated: false,
            });
        }
    }

    let fname_l = p
        .file_name()
        .and_then(|n| n.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    let is_text = matches!(
        ext.as_str(),
        "txt"
            | "md"
            | "markdown"
            | "json"
            | "toml"
            | "yaml"
            | "yml"
            | "xml"
            | "csv"
            | "ts"
            | "tsx"
            | "js"
            | "jsx"
            | "mjs"
            | "cjs"
            | "rs"
            | "py"
            | "go"
            | "swift"
            | "c"
            | "h"
            | "cpp"
            | "css"
            | "html"
            | "sh"
            | "zsh"
            | "env"
            | "log"
            | "sql"
            | "gitignore"
            | "rb"
            | "java"
            | "kt"
            | "vue"
            | "svelte"
            | "graphql"
            | "prisma"
            | "tf"
            | "ini"
            | "conf"
            | "cfg"
            | "lock"
    ) || matches!(
        fname_l.as_str(),
        "readme" | "license" | "makefile" | "dockerfile" | ".gitignore" | ".env" | ".zshrc" | ".bashrc"
    );
    if is_text {
        const MAX_TEXT: usize = 6144;
        let mut f = std::fs::File::open(p)?;
        let mut buf = vec![0u8; MAX_TEXT];
        let n = f.read(&mut buf)?;
        buf.truncate(n);
        if buf.contains(&0) {
            return Ok(FilePreviewPayload {
                path: expanded,
                kind: "none".into(),
                mime_type: None,
                data_url: None,
                text_snippet: None,
                truncated: false,
            });
        }
        let snippet = String::from_utf8_lossy(&buf).to_string();
        return Ok(FilePreviewPayload {
            path: expanded,
            kind: "text".into(),
            mime_type: Some("text/plain".into()),
            data_url: None,
            text_snippet: Some(snippet),
            truncated: meta.st_size() > n as u64,
        });
    }

    Ok(FilePreviewPayload {
        path: expanded,
        kind: "none".into(),
        mime_type: None,
        data_url: None,
        text_snippet: None,
        truncated: false,
    })
}

fn non_colliding_path(parent: &Path, stem: &str, ext: &str) -> PathBuf {
    let mut candidate = parent.join(format!("{}{}", stem, ext));
    if !candidate.exists() && std::fs::symlink_metadata(&candidate).is_err() {
        return candidate;
    }
    candidate = parent.join(format!("{} copy{}", stem, ext));
    let mut n = 2u32;
    while candidate.exists() || std::fs::symlink_metadata(&candidate).is_ok() {
        candidate = parent.join(format!("{} copy {}{}", stem, n, ext));
        n += 1;
    }
    candidate
}

pub fn copy_items(sources: &[String], target_dir: &str) -> Result<Vec<String>> {
    let dest_root = PathBuf::from(expand_tilde(target_dir));
    if let Some(reason) = is_protected_container_dir(&dest_root) {
        return Err(anyhow!("Protected destination blocked: {}", reason));
    }
    if !dest_root.exists() || !dest_root.is_dir() {
        return Err(anyhow!("Destination folder does not exist: {}", target_dir));
    }
    let dest_canon = std::fs::canonicalize(&dest_root).unwrap_or_else(|_| dest_root.clone());
    let mut created = Vec::new();

    for raw in sources {
        let src_expanded = expand_tilde(raw);
        let src = Path::new(&src_expanded);
        if let Some(reason) = is_protected_path(src) {
            return Err(anyhow!("Protected path blocked: {}", reason));
        }
        let meta = std::fs::symlink_metadata(src)?;
        let is_symlink = meta.file_type().is_symlink();
        let is_dir = !is_symlink && meta.is_dir();

        if is_dir {
            if let Ok(src_canon) = std::fs::canonicalize(src) {
                if dest_canon.starts_with(&src_canon) {
                    return Err(anyhow!("Cannot copy a folder into itself: {}", raw));
                }
            }
        }

        let stem = if is_dir || is_symlink {
            src.file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "item".into())
        } else {
            src.file_stem()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "file".into())
        };
        let ext = if is_dir || is_symlink {
            String::new()
        } else {
            src.extension()
                .map(|e| format!(".{}", e.to_string_lossy()))
                .unwrap_or_default()
        };

        let candidate = non_colliding_path(&dest_root, &stem, &ext);
        if let Some(reason) = is_protected_path(&candidate) {
            return Err(anyhow!("Protected destination blocked: {}", reason));
        }
        if is_symlink {
            let link_target = std::fs::read_link(src)?;
            std::os::unix::fs::symlink(link_target, &candidate)?;
        } else if is_dir {
            if let Err(e) = copy_dir_recursive(src, &candidate) {
                let _ = std::fs::remove_dir_all(&candidate);
                return Err(e);
            }
        } else {
            std::fs::copy(src, &candidate)?;
        }
        created.push(candidate.to_string_lossy().to_string());
    }
    Ok(created)
}

pub fn compress_items(sources: &[String]) -> Result<String> {
    if sources.is_empty() {
        return Err(anyhow!("Select at least one item to compress."));
    }
    let expanded_sources: Vec<String> = sources.iter().map(|s| expand_tilde(s)).collect();
    let first = Path::new(&expanded_sources[0]);
    let parent = first
        .parent()
        .ok_or_else(|| anyhow!("Invalid source path: {}", expanded_sources[0]))?;
    if let Some(reason) = is_protected_container_dir(parent) {
        return Err(anyhow!("Protected destination blocked: {}", reason));
    }
    for raw in &expanded_sources {
        let p = Path::new(raw);
        if let Some(reason) = is_protected_path(p) {
            return Err(anyhow!("Protected path blocked: {}", reason));
        }
        if !p.exists() && std::fs::symlink_metadata(p).is_err() {
            return Err(anyhow!("Path does not exist: {}", raw));
        }
    }

    if expanded_sources.len() == 1 {
        let stem = first
            .file_stem()
            .or_else(|| first.file_name())
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| "Archive".into());
        let zip_path = non_colliding_path(parent, &stem, ".zip");
        let is_dir = std::fs::symlink_metadata(first)
            .map(|m| !m.file_type().is_symlink() && m.is_dir())
            .unwrap_or(false);
        let out = if is_dir {
            Command::new("ditto")
                .args([
                    "-c",
                    "-k",
                    "--sequesterRsrc",
                    "--keepParent",
                    &expanded_sources[0],
                    &zip_path.to_string_lossy(),
                ])
                .output()
                .map_err(|e| anyhow!("Failed to run ditto: {}", e))?
        } else {
            let name = first
                .file_name()
                .ok_or_else(|| anyhow!("Invalid item name: {}", expanded_sources[0]))?
                .to_string_lossy()
                .to_string();
            Command::new("zip")
                .current_dir(parent)
                .args(["-y", &zip_path.to_string_lossy(), &name])
                .output()
                .map_err(|e| anyhow!("Failed to run zip: {}", e))?
        };
        if !out.status.success() {
            return Err(anyhow!(
                "Compression failed: {}",
                String::from_utf8_lossy(&out.stderr).trim()
            ));
        }
        return Ok(zip_path.to_string_lossy().to_string());
    }

    let same_parent = expanded_sources
        .iter()
        .all(|s| Path::new(s).parent() == Some(parent));
    let (zip_path, out) = if same_parent {
        let zp = non_colliding_path(parent, "Archive", ".zip");
        let mut args = vec![
            "-r".to_string(),
            "-y".to_string(),
            zp.to_string_lossy().to_string(),
        ];
        for raw in &expanded_sources {
            let name = Path::new(raw)
                .file_name()
                .ok_or_else(|| anyhow!("Invalid item name: {}", raw))?
                .to_string_lossy()
                .to_string();
            args.push(name);
        }
        let res = Command::new("zip")
            .current_dir(parent)
            .args(&args)
            .output()
            .map_err(|e| anyhow!("Failed to run zip: {}", e))?;
        (zp, res)
    } else {
        let mut anc = parent.to_path_buf();
        while !expanded_sources.iter().all(|s| Path::new(s).starts_with(&anc)) {
            let Some(next) = anc.parent() else {
                break;
            };
            anc = next.to_path_buf();
        }
        if anc != Path::new("/")
            && is_protected_container_dir(&anc).is_none()
            && expanded_sources.iter().all(|s| Path::new(s).starts_with(&anc))
        {
            let zp = non_colliding_path(&anc, "Archive", ".zip");
            let mut args = vec![
                "-r".to_string(),
                "-y".to_string(),
                zp.to_string_lossy().to_string(),
            ];
            for raw in &expanded_sources {
                let rel = Path::new(raw)
                    .strip_prefix(&anc)
                    .map_err(|_| anyhow!("Invalid source path: {}", raw))?;
                args.push(rel.to_string_lossy().to_string());
            }
            let res = Command::new("zip")
                .current_dir(&anc)
                .args(&args)
                .output()
                .map_err(|e| anyhow!("Failed to run zip: {}", e))?;
            (zp, res)
        } else {
            let zp = non_colliding_path(parent, "Archive", ".zip");
            let mut args = vec![
                "-j".to_string(),
                "-r".to_string(),
                "-y".to_string(),
                zp.to_string_lossy().to_string(),
            ];
            for raw in &expanded_sources {
                args.push(raw.clone());
            }
            let res = Command::new("zip")
                .args(&args)
                .output()
                .map_err(|e| anyhow!("Failed to run zip: {}", e))?;
            (zp, res)
        }
    };
    if !out.status.success() {
        return Err(anyhow!(
            "Compression failed: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    Ok(zip_path.to_string_lossy().to_string())
}

pub fn compute_file_hash(path: &str) -> Result<String> {
    let expanded = expand_tilde(path);
    let p = Path::new(&expanded);
    let meta = std::fs::metadata(p)?;
    if !meta.is_file() {
        return Err(anyhow!("Can only hash regular files"));
    }
    let mut f = std::fs::File::open(p)?;
    let mut hasher = blake3::Hasher::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hasher.finalize().to_hex().to_string())
}

/// Rejects archive member paths that attempt directory traversal (`..`) or use absolute paths (`/`).
pub fn validate_archive_member_paths(members: &[String]) -> Result<()> {
    for raw in members {
        let member = raw.trim();
        if member.is_empty() {
            continue;
        }
        if member.starts_with('/') || member.starts_with('\\') {
            return Err(anyhow!("Archive contains unsafe absolute path: {}", member));
        }
        if Path::new(member)
            .components()
            .any(|c| matches!(c, std::path::Component::ParentDir))
        {
            return Err(anyhow!("Archive contains unsafe traversal path: {}", member));
        }
    }
    Ok(())
}

pub fn extract_archive(archive_path: &str) -> Result<String> {
    let expanded = expand_tilde(archive_path);
    let p = Path::new(&expanded);
    let meta = std::fs::metadata(p)
        .map_err(|_| anyhow!("Archive does not exist: {}", expanded))?;
    if !meta.is_file() {
        return Err(anyhow!("Archive path is not a regular file: {}", expanded));
    }
    let parent = p
        .parent()
        .ok_or_else(|| anyhow!("Invalid archive path: {}", expanded))?;
    if let Some(reason) = is_protected_container_dir(parent) {
        return Err(anyhow!("Protected destination blocked: {}", reason));
    }
    let raw_name = p
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "Extracted".into());
    let fname_l = raw_name.to_ascii_lowercase();

    let is_zip = fname_l.ends_with(".zip");
    let is_tar = fname_l.ends_with(".tar")
        || fname_l.ends_with(".tar.gz")
        || fname_l.ends_with(".tgz")
        || fname_l.ends_with(".tar.bz2")
        || fname_l.ends_with(".tar.xz");
    if !is_zip && !is_tar {
        return Err(anyhow!("Unsupported archive format: {}", expanded));
    }

    // Validate archive entries before creating dest_dir or extracting (fail closed)
    let listing = if is_zip {
        Command::new("unzip")
            .args(["-Z1", &expanded])
            .output()
            .map_err(|e| anyhow!("Failed to inspect zip archive: {}", e))?
    } else {
        Command::new("tar")
            .args(["-tf", &expanded])
            .output()
            .map_err(|e| anyhow!("Failed to inspect tar archive: {}", e))?
    };
    if !listing.status.success() {
        let stderr = String::from_utf8_lossy(&listing.stderr);
        let detail = stderr.trim();
        return Err(anyhow!(
            "Failed to inspect archive before extraction: {}",
            if detail.is_empty() {
                "invalid or corrupted archive"
            } else {
                detail
            }
        ));
    }
    let members: Vec<String> = String::from_utf8_lossy(&listing.stdout)
        .lines()
        .map(|l| l.to_string())
        .collect();
    validate_archive_member_paths(&members)?;

    let suffix_len = if fname_l.ends_with(".tar.gz") || fname_l.ends_with(".tar.xz") {
        ".tar.gz".len()
    } else if fname_l.ends_with(".tar.bz2") {
        ".tar.bz2".len()
    } else {
        0
    };
    let stem = if suffix_len > 0 && raw_name.len() > suffix_len {
        raw_name[..raw_name.len() - suffix_len].to_string()
    } else {
        p.file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| "Extracted".into())
    };

    let dest_dir = non_colliding_path(parent, &stem, "");
    if let Some(reason) = is_protected_path(&dest_dir) {
        return Err(anyhow!("Protected destination blocked: {}", reason));
    }
    std::fs::create_dir_all(&dest_dir)?;

    let out = if is_zip {
        Command::new("ditto")
            .args(["-x", "-k", &expanded, &dest_dir.to_string_lossy()])
            .output()
            .map_err(|e| anyhow!("Failed to run ditto: {}", e))?
    } else {
        Command::new("tar")
            .args(["-xf", &expanded, "-C", &dest_dir.to_string_lossy()])
            .output()
            .map_err(|e| anyhow!("Failed to run tar: {}", e))?
    };

    if !out.status.success() {
        let _ = std::fs::remove_dir_all(&dest_dir);
        return Err(anyhow!(
            "Extraction failed: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    Ok(dest_dir.to_string_lossy().to_string())
}

pub fn get_path_size(path: &str) -> Result<PathSizeResult> {
    let expanded = expand_tilde(path);
    let p = Path::new(&expanded);
    let meta = std::fs::symlink_metadata(p)?;
    if meta.file_type().is_symlink() {
        return Ok(PathSizeResult {
            path: expanded,
            logical_bytes: meta.st_size(),
            allocated_bytes: meta.st_blocks().saturating_mul(512),
            file_count: 1,
        });
    }
    if !meta.is_dir() {
        return Ok(PathSizeResult {
            path: expanded,
            logical_bytes: meta.st_size(),
            allocated_bytes: meta.st_blocks().saturating_mul(512),
            file_count: 1,
        });
    }

    let scanning_root = p == Path::new("/");
    let mut logical_bytes = 0u64;
    let mut allocated_bytes = 0u64;
    let mut file_count = 0u64;
    let mut seen_inodes: HashSet<(u64, u64)> = HashSet::new();
    let walker = WalkDir::new(p)
        .skip_hidden(false)
        .follow_links(false)
        .sort(false);
    for entry in walker.into_iter().flatten() {
        let ep = entry.path();
        if ep == p || should_skip_pseudo_fs(&ep, scanning_root) {
            continue;
        }
        let Ok(m) = entry.metadata() else {
            continue;
        };
        if !m.is_dir() && !entry.file_type().is_symlink() {
            if m.st_nlink() > 1 && !seen_inodes.insert((m.st_dev(), m.st_ino())) {
                continue;
            }
            logical_bytes = logical_bytes.saturating_add(m.st_size());
            allocated_bytes = allocated_bytes.saturating_add(m.st_blocks().saturating_mul(512));
            file_count += 1;
        }
    }

    Ok(PathSizeResult {
        path: expanded,
        logical_bytes,
        allocated_bytes,
        file_count,
    })
}
