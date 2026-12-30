use crate::models::{
    CleanupCategoryGroup, CleanupItem, CleanupReport, CustomCleanupRule, DryRunSummary,
    OpenHandleWarning, RiskTier,
};
use crate::scanner::ScanIndex;
use chrono::Utc;
use dashmap::DashMap;
use globset::Glob;
use std::collections::{HashMap, HashSet};
use std::os::macos::fs::MetadataExt;
use std::path::Path;
use std::process::Command;
use std::sync::{Arc, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
use uuid::Uuid;

const UF_RESTRICTED: u32 = 0x0008_0000;
const DAY_MS: i64 = 86_400_000;
const LARGE_VIDEO_BYTES: u64 = 500 * 1024 * 1024;

#[derive(Clone, Debug)]
pub struct PendingConfirmToken {
    pub token: String,
    pub expires_at_ms: i64,
    pub allowed_paths: HashSet<String>,
}

fn home_dir_lower() -> Option<&'static str> {
    static HOME: OnceLock<Option<String>> = OnceLock::new();
    HOME.get_or_init(|| {
        dirs::home_dir().map(|h| {
            h.to_string_lossy()
                .trim_end_matches('/')
                .to_ascii_lowercase()
        })
    })
    .as_deref()
}

fn check_protected_string(path: &Path) -> Option<String> {
    let raw = path.to_string_lossy();
    let trimmed = if raw.len() > 1 {
        raw.trim_end_matches('/')
    } else {
        raw.as_ref()
    };
    let lower = trimmed.to_ascii_lowercase();

    if matches!(
        lower.as_str(),
        "/" | "/users" | "/library" | "/private" | "/var" | "/etc" | "/volumes"
    ) {
        return Some(format!("Protected macOS root directory ({})", trimmed));
    }
    if let Some(home_l) = home_dir_lower() {
        if lower == home_l {
            return Some("Home directory root is protected".into());
        }
    }

    let system_prefixes = [
        "/system",
        "/usr",
        "/bin",
        "/sbin",
        "/library/apple",
        "/private/var/db/tcc",
        "/private/var/protected",
        "/system/volumes/data/system",
    ];
    for prefix in system_prefixes {
        if lower == prefix || lower.starts_with(&format!("{}/", prefix)) {
            return Some(format!("Protected macOS system path ({})", prefix));
        }
    }

    if lower == "/applications" || lower == "/system/applications" {
        return Some("Protected Applications root directory".into());
    }
    if lower.contains("/library/keychains") {
        return Some("macOS Keychain database is protected".into());
    }
    if lower.contains("/application support/com.apple.tcc") || lower.ends_with("tcc.db") {
        return Some("macOS TCC permissions database is protected".into());
    }
    for comp in path.components() {
        if comp.as_os_str().to_string_lossy().eq_ignore_ascii_case(".git") {
            return Some("Git repository internals (.git) are protected".into());
        }
    }
    if lower.contains(".app/") || lower.ends_with(".app") {
        return Some("Application bundle (.app) is protected".into());
    }
    None
}

pub fn is_protected_path(path: &Path) -> Option<String> {
    if let Some(reason) = check_protected_string(path) {
        return Some(reason);
    }
    if let Ok(canon) = std::fs::canonicalize(path) {
        if canon != path {
            if let Some(reason) = check_protected_string(&canon) {
                return Some(reason);
            }
        }
    }
    if let Ok(meta) = std::fs::symlink_metadata(path) {
        if (meta.st_flags() & UF_RESTRICTED) != 0 {
            return Some("SIP-restricted (UF_RESTRICTED) item".into());
        }
    }
    None
}

fn is_home_root(path: &Path) -> bool {
    let Some(home_l) = home_dir_lower() else {
        return false;
    };
    if home_l == "/" {
        return false;
    }
    let norm = |p: &Path| {
        let raw = p.to_string_lossy();
        let trimmed = if raw.len() > 1 {
            raw.trim_end_matches('/')
        } else {
            raw.as_ref()
        };
        trimmed.to_ascii_lowercase()
    };
    if norm(path) == home_l {
        return true;
    }
    if let Ok(canon) = std::fs::canonicalize(path) {
        if norm(&canon) == home_l {
            return true;
        }
    }
    false
}

/// Checks whether a directory is protected as a destination/parent container.
/// Allows the user's home directory root (`~`) to contain files/folders while
/// keeping `is_protected_path` blocking direct deletion, rename, or move of `~`.
pub fn is_protected_container_dir(dir: &Path) -> Option<String> {
    if is_home_root(dir) {
        return None;
    }
    is_protected_path(dir)
}

fn classify_non_protected_risk(path: &Path, is_dir: bool, size_bytes: u64) -> (RiskTier, Option<String>) {
    let s = path.to_string_lossy();
    let lower = s.to_ascii_lowercase();
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();

    if lower.contains("/library/caches/") {
        return (RiskTier::Safe, Some("Application cache (regenerates automatically)".into()));
    }
    if lower.contains("/library/logs/") {
        return (RiskTier::Safe, Some("Diagnostic log file".into()));
    }
    if lower.contains("/xcode/deriveddata/") || name == "deriveddata" {
        return (RiskTier::Safe, Some("Xcode DerivedData build cache".into()));
    }
    if lower.contains("/coresimulator/caches")
        || lower.contains("/coresimulator/devices")
        || lower.contains("/xcode/ios devicesupport")
    {
        return (RiskTier::Safe, Some("Xcode Simulator or device cache".into()));
    }
    if name == "node_modules" && is_dir {
        return (RiskTier::Safe, Some("Node.js dependencies (reinstallable)".into()));
    }
    if name == "target"
        && is_dir
        && path.parent().map(|p| p.join("Cargo.toml").exists()).unwrap_or(false)
    {
        return (RiskTier::Safe, Some("Cargo build artifacts (regenerable)".into()));
    }
    if (name == ".next" || name == ".gradle" || name == ".venv" || name == "__pycache__") && is_dir {
        return (RiskTier::Safe, Some("Regenerable build/environment cache".into()));
    }
    if lower.contains("/.npm/_cacache")
        || lower.contains("/.cargo/registry/cache")
        || lower.contains("/.cargo/registry/src")
        || lower.contains("/.yarn/cache")
        || lower.contains("/.pnpm-store")
        || lower.contains("/library/caches/homebrew")
        || lower.contains("/library/caches/pnpm")
        || lower.contains("/library/caches/yarn")
        || lower.contains("/library/caches/pip")
    {
        return (RiskTier::Safe, Some("Package manager download cache".into()));
    }

    if lower.contains("/mobilesync/backup") {
        return (RiskTier::Review, Some("Local iPhone/iPad backup — verify iCloud first".into()));
    }
    if lower.contains("/docker") && (lower.ends_with(".raw") || lower.ends_with(".qcow2")) {
        return (RiskTier::Review, Some("Docker virtual disk image".into()));
    }
    if !is_dir {
        if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
            let ext_l = ext.to_ascii_lowercase();
            if matches!(ext_l.as_str(), "dmg" | "pkg" | "mpkg" | "iso" | "cdr" | "xip") {
                return (RiskTier::Review, Some("Installer image or package".into()));
            }
            if matches!(ext_l.as_str(), "mp4" | "mov" | "mkv" | "avi" | "m4v")
                && size_bytes >= LARGE_VIDEO_BYTES
            {
                return (RiskTier::Review, Some("Large video file (>500 MB)".into()));
            }
        }
    }
    if lower.contains("/downloads/") {
        return (RiskTier::Review, Some("Item inside Downloads".into()));
    }
    (RiskTier::Review, None)
}

pub fn classify_node_risk(path: &Path, is_dir: bool, size_bytes: u64) -> (RiskTier, Option<String>) {
    if let Some(reason) = is_protected_path(path) {
        return (RiskTier::Protected, Some(reason));
    }
    classify_non_protected_risk(path, is_dir, size_bytes)
}

/// Fast path for disk scanning: reuses already-fetched `st_flags` and skips per-file `canonicalize`/`symlink_metadata`.
/// Deletion and rename guards must continue using `is_protected_path`.
pub fn classify_node_risk_fast(
    path: &Path,
    is_dir: bool,
    size_bytes: u64,
    st_flags: u32,
) -> (RiskTier, Option<String>) {
    if let Some(reason) = check_protected_string(path) {
        return (RiskTier::Protected, Some(reason));
    }
    if (st_flags & UF_RESTRICTED) != 0 {
        return (RiskTier::Protected, Some("SIP-restricted (UF_RESTRICTED) item".into()));
    }
    classify_non_protected_risk(path, is_dir, size_bytes)
}

fn age_days_from_ms(modified_ms: i64, now_ms: i64) -> u64 {
    if modified_ms <= 0 || now_ms <= modified_ms {
        0
    } else {
        ((now_ms - modified_ms) / DAY_MS) as u64
    }
}

pub fn compile_custom_rule_glob(pattern: &str) -> Result<globset::GlobMatcher, globset::Error> {
    let expanded = crate::scanner::expand_tilde(pattern);
    Glob::new(&expanded).map(|g| g.compile_matcher())
}

pub fn run_cleanup_classifier(
    index: &ScanIndex,
    custom_rules: &[CustomCleanupRule],
) -> CleanupReport {
    let now_ms = Utc::now().timestamp_millis();
    let compiled_rules: Vec<(&CustomCleanupRule, globset::GlobMatcher)> = custom_rules
        .iter()
        .filter(|r| r.enabled)
        .filter_map(|r| compile_custom_rule_glob(&r.pattern).ok().map(|m| (r, m)))
        .collect();

    let mut groups_map: HashMap<&'static str, Vec<CleanupItem>> = HashMap::new();
    let mut custom_safe_items: Vec<CleanupItem> = Vec::new();
    let mut custom_review_items: Vec<CleanupItem> = Vec::new();

    // Top-down traversal guarantees parent-before-child ordering in O(N) without subtree string scans.
    let mut stack: Vec<usize> = Vec::with_capacity(256);
    if let Some(root) = index.nodes.get(index.root_node_id) {
        stack.extend(root.children.iter().copied());
    }

    while let Some(node_id) = stack.pop() {
        let Some(node) = index.nodes.get(node_id) else {
            continue;
        };

        let p = Path::new(&node.path);
        // Skip entries that were already deleted since the scan ran
        let Ok(meta) = std::fs::symlink_metadata(p) else {
            continue;
        };
        let lower = node.path.to_ascii_lowercase();
        let name_l = node.name.to_ascii_lowercase();
        let size = node.allocated_size.max(node.logical_size);
        let age = age_days_from_ms(node.modified_ms, now_ms);

        let protected_reason = check_protected_string(p).or_else(|| {
            ((meta.st_flags() & UF_RESTRICTED) != 0)
                .then(|| "SIP-restricted (UF_RESTRICTED) item".into())
        });
        if let Some(reason) = protected_reason {
            let prot_vec = groups_map.entry("protected-system").or_default();
            if prot_vec.len() < 40 && (node.is_dir || size > 10 * 1024 * 1024) {
                prot_vec.push(CleanupItem {
                    id: Uuid::new_v4().to_string(),
                    path: node.path.clone(),
                    name: node.name.clone(),
                    category: "protected-system".into(),
                    risk_tier: RiskTier::Protected,
                    reason,
                    logical_size: node.logical_size,
                    allocated_size: node.allocated_size,
                    file_count: node.file_count,
                    modified_ms: node.modified_ms,
                    age_days: age,
                    auto_selected: false,
                    source_hint: None,
                });
            }
            // Do not descend into protected subtrees
            continue;
        }

        let mut matched_custom = false;
        for (rule, matcher) in &compiled_rules {
            if matcher.is_match(&node.path) {
                let age_ok = rule.min_age_days.map(|d| age >= d).unwrap_or(true);
                let size_ok = rule.min_size_bytes.map(|b| size >= b).unwrap_or(true);
                if age_ok && size_ok {
                    let is_safe = rule.risk_tier == RiskTier::Safe;
                    let item = CleanupItem {
                        id: Uuid::new_v4().to_string(),
                        path: node.path.clone(),
                        name: node.name.clone(),
                        category: if is_safe {
                            "custom-rules-safe".into()
                        } else {
                            "custom-rules-review".into()
                        },
                        risk_tier: rule.risk_tier,
                        reason: format!("Matched rule: {}", rule.name),
                        logical_size: node.logical_size,
                        allocated_size: node.allocated_size,
                        file_count: node.file_count,
                        modified_ms: node.modified_ms,
                        age_days: age,
                        auto_selected: is_safe,
                        source_hint: None,
                    };
                    if is_safe {
                        custom_safe_items.push(item);
                    } else {
                        custom_review_items.push(item);
                    }
                    matched_custom = true;
                    break;
                }
            }
        }
        if matched_custom {
            continue;
        }

        if node.is_dir && name_l == "node_modules" && size > 0 {
            groups_map.entry("node-modules").or_default().push(CleanupItem {
                id: Uuid::new_v4().to_string(),
                path: node.path.clone(),
                name: node.name.clone(),
                category: "node-modules".into(),
                risk_tier: RiskTier::Safe,
                reason: "Node.js dependency folder".into(),
                logical_size: node.logical_size,
                allocated_size: node.allocated_size,
                file_count: node.file_count,
                modified_ms: node.modified_ms,
                age_days: age,
                auto_selected: true,
                source_hint: None,
            });
            continue;
        }

        if node.is_dir
            && ((name_l == "target" && p.parent().map(|pr| pr.join("Cargo.toml").exists()).unwrap_or(false))
                || matches!(name_l.as_str(), ".next" | ".gradle" | ".venv" | "__pycache__" | "deriveddata"))
            && size > 0
        {
            let cat = if name_l == "deriveddata" {
                "xcode-derived"
            } else {
                "build-outputs"
            };
            groups_map.entry(cat).or_default().push(CleanupItem {
                id: Uuid::new_v4().to_string(),
                path: node.path.clone(),
                name: node.name.clone(),
                category: cat.into(),
                risk_tier: RiskTier::Safe,
                reason: if cat == "xcode-derived" {
                    "Xcode DerivedData build cache".into()
                } else {
                    "Regenerable build output".into()
                },
                logical_size: node.logical_size,
                allocated_size: node.allocated_size,
                file_count: node.file_count,
                modified_ms: node.modified_ms,
                age_days: age,
                auto_selected: true,
                source_hint: None,
            });
            continue;
        }

        let parent_lower = p
            .parent()
            .map(|pr| pr.to_string_lossy().to_ascii_lowercase())
            .unwrap_or_default();
        if node.is_dir
            && size > 0
            && (lower.ends_with("/coresimulator/caches")
                || parent_lower.ends_with("/coresimulator/devices")
                || parent_lower.ends_with("/xcode/ios devicesupport"))
        {
            groups_map.entry("xcode-derived").or_default().push(CleanupItem {
                id: Uuid::new_v4().to_string(),
                path: node.path.clone(),
                name: node.name.clone(),
                category: "xcode-derived".into(),
                risk_tier: RiskTier::Safe,
                reason: "Xcode Simulator or device cache".into(),
                logical_size: node.logical_size,
                allocated_size: node.allocated_size,
                file_count: node.file_count,
                modified_ms: node.modified_ms,
                age_days: age,
                auto_selected: true,
                source_hint: None,
            });
            continue;
        }

        let is_cache_child = lower.contains("/library/caches/")
            && parent_lower.ends_with("/library/caches");
        if (is_cache_child
            || (node.is_dir
                && (lower.ends_with("/.npm/_cacache")
                    || lower.ends_with("/.cargo/registry/cache")
                    || lower.ends_with("/.cargo/registry/src")
                    || lower.ends_with("/.yarn/cache")
                    || lower.ends_with("/.pnpm-store")
                    || lower.ends_with("/library/caches/homebrew")
                    || lower.ends_with("/library/caches/pnpm")
                    || lower.ends_with("/library/caches/yarn")
                    || lower.ends_with("/library/caches/pip"))))
            && size > 0
        {
            groups_map.entry("caches").or_default().push(CleanupItem {
                id: Uuid::new_v4().to_string(),
                path: node.path.clone(),
                name: node.name.clone(),
                category: "caches".into(),
                risk_tier: RiskTier::Safe,
                reason: "Application or package manager cache".into(),
                logical_size: node.logical_size,
                allocated_size: node.allocated_size,
                file_count: node.file_count,
                modified_ms: node.modified_ms,
                age_days: age,
                auto_selected: true,
                source_hint: None,
            });
            continue;
        }

        let is_log_child = lower.contains("/library/logs/")
            && p.parent()
                .map(|pr| pr.to_string_lossy().to_ascii_lowercase().ends_with("/library/logs"))
                .unwrap_or(false);
        if is_log_child && size > 0 {
            groups_map.entry("logs").or_default().push(CleanupItem {
                id: Uuid::new_v4().to_string(),
                path: node.path.clone(),
                name: node.name.clone(),
                category: "logs".into(),
                risk_tier: RiskTier::Safe,
                reason: "Diagnostic log".into(),
                logical_size: node.logical_size,
                allocated_size: node.allocated_size,
                file_count: node.file_count,
                modified_ms: node.modified_ms,
                age_days: age,
                auto_selected: true,
                source_hint: None,
            });
            continue;
        }

        if node.is_dir
            && lower.contains("/mobilesync/backup/")
            && p.parent()
                .map(|pr| pr.to_string_lossy().to_ascii_lowercase().ends_with("/mobilesync/backup"))
                .unwrap_or(false)
        {
            groups_map.entry("ios-backups").or_default().push(CleanupItem {
                id: Uuid::new_v4().to_string(),
                path: node.path.clone(),
                name: node.name.clone(),
                category: "ios-backups".into(),
                risk_tier: RiskTier::Review,
                reason: "Local iPhone/iPad backup".into(),
                logical_size: node.logical_size,
                allocated_size: node.allocated_size,
                file_count: node.file_count,
                modified_ms: node.modified_ms,
                age_days: age,
                auto_selected: false,
                source_hint: None,
            });
            continue;
        }

        if node.is_dir {
            stack.extend(node.children.iter().copied());
            continue;
        }

        if let Some(ext) = p.extension().and_then(|e| e.to_str()) {
            let ext_l = ext.to_ascii_lowercase();
            if matches!(ext_l.as_str(), "dmg" | "pkg" | "mpkg" | "iso" | "cdr" | "xip") && size > 1_000_000 {
                groups_map.entry("installers").or_default().push(CleanupItem {
                    id: Uuid::new_v4().to_string(),
                    path: node.path.clone(),
                    name: node.name.clone(),
                    category: "installers".into(),
                    risk_tier: RiskTier::Review,
                    reason: "Installer image or package".into(),
                    logical_size: node.logical_size,
                    allocated_size: node.allocated_size,
                    file_count: 1,
                    modified_ms: node.modified_ms,
                    age_days: age,
                    auto_selected: false,
                    source_hint: crate::macos::get_where_froms(&node.path).into_iter().next(),
                });
                continue;
            }
            if matches!(ext_l.as_str(), "mp4" | "mov" | "mkv" | "avi" | "m4v")
                && size >= LARGE_VIDEO_BYTES
            {
                groups_map.entry("large-videos").or_default().push(CleanupItem {
                    id: Uuid::new_v4().to_string(),
                    path: node.path.clone(),
                    name: node.name.clone(),
                    category: "large-videos".into(),
                    risk_tier: RiskTier::Review,
                    reason: "Large video (>500 MB)".into(),
                    logical_size: node.logical_size,
                    allocated_size: node.allocated_size,
                    file_count: 1,
                    modified_ms: node.modified_ms,
                    age_days: age,
                    auto_selected: false,
                    source_hint: None,
                });
                continue;
            }
        }
        if lower.contains("/downloads/") && age >= 30 && size > 5_000_000 {
            groups_map.entry("old-downloads").or_default().push(CleanupItem {
                id: Uuid::new_v4().to_string(),
                path: node.path.clone(),
                name: node.name.clone(),
                category: "old-downloads".into(),
                risk_tier: RiskTier::Review,
                reason: format!("Downloaded {} days ago", age),
                logical_size: node.logical_size,
                allocated_size: node.allocated_size,
                file_count: 1,
                modified_ms: node.modified_ms,
                age_days: age,
                auto_selected: false,
                source_hint: crate::macos::get_where_froms(&node.path).into_iter().next(),
            });
            continue;
        }
        if lower.contains("/docker")
            && (lower.ends_with(".raw") || lower.ends_with(".qcow2"))
            && size > 10_000_000
        {
            groups_map.entry("docker-images").or_default().push(CleanupItem {
                id: Uuid::new_v4().to_string(),
                path: node.path.clone(),
                name: node.name.clone(),
                category: "docker-images".into(),
                risk_tier: RiskTier::Review,
                reason: "Docker Desktop disk image".into(),
                logical_size: node.logical_size,
                allocated_size: node.allocated_size,
                file_count: 1,
                modified_ms: node.modified_ms,
                age_days: age,
                auto_selected: false,
                source_hint: None,
            });
        }
    }

    if !custom_safe_items.is_empty() {
        groups_map.insert("custom-rules-safe", custom_safe_items);
    }
    if !custom_review_items.is_empty() {
        groups_map.insert("custom-rules-review", custom_review_items);
    }

    let meta: &[(&str, &str, &str, RiskTier)] = &[
        ("caches", "App & Package Caches", "Temporary files apps rebuild automatically", RiskTier::Safe),
        ("logs", "Diagnostic Logs", "System and app logs safe to clear", RiskTier::Safe),
        ("xcode-derived", "Xcode DerivedData & Simulators", "Compiled intermediates & simulator caches", RiskTier::Safe),
        ("node-modules", "Node.js Dependencies", "Project node_modules folders reinstallable from lockfiles", RiskTier::Safe),
        ("build-outputs", "Build Outputs & Virtual Envs", "Rust target/, .next, .gradle, and .venv folders", RiskTier::Safe),
        ("custom-rules-safe", "Custom Safe Rules", "Items matching your Safe custom cleanup rules", RiskTier::Safe),
        ("custom-rules-review", "Custom Review Rules", "Items matching your Review custom cleanup rules", RiskTier::Review),
        ("old-downloads", "Stale Downloads (30+ days)", "Older files sitting in ~/Downloads", RiskTier::Review),
        ("installers", "Installers & Disk Images", ".dmg, .pkg, .mpkg, .iso, .cdr, and .xip files", RiskTier::Review),
        ("large-videos", "Large Videos (>500 MB)", "High-bitrate movies and recordings", RiskTier::Review),
        ("ios-backups", "iPhone & iPad Backups", "Local MobileSync device backups", RiskTier::Review),
        ("docker-images", "Docker Disk Images", "Virtual disk images used by Docker", RiskTier::Review),
        ("protected-system", "Protected System & Keychain", "Hard-blocked by Rust safety guard", RiskTier::Protected),
    ];

    let mut groups = Vec::new();
    let mut safe_bytes = 0u64;
    let mut review_bytes = 0u64;
    let mut protected_bytes = 0u64;
    let mut safe_count = 0usize;
    let mut review_count = 0usize;
    let mut protected_count = 0usize;

    for (id, label, desc, tier) in meta {
        if let Some(mut items) = groups_map.remove(*id) {
            if items.is_empty() {
                continue;
            }
            items.sort_by(|a, b| {
                b.allocated_size
                    .max(b.logical_size)
                    .cmp(&a.allocated_size.max(a.logical_size))
                    .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            });
            let total: u64 = items.iter().map(|i| i.allocated_size.max(i.logical_size)).sum();
            let count = items.len();
            match tier {
                RiskTier::Safe => {
                    safe_bytes = safe_bytes.saturating_add(total);
                    safe_count += count;
                }
                RiskTier::Review => {
                    review_bytes = review_bytes.saturating_add(total);
                    review_count += count;
                }
                RiskTier::Protected => {
                    protected_bytes = protected_bytes.saturating_add(total);
                    protected_count += count;
                }
            }
            groups.push(CleanupCategoryGroup {
                id: (*id).to_string(),
                label: (*label).to_string(),
                description: (*desc).to_string(),
                risk_tier: *tier,
                total_bytes: total,
                item_count: count,
                items,
            });
        }
    }

    CleanupReport {
        scan_id: index.id.clone(),
        generated_at_ms: now_ms,
        safe_bytes,
        review_bytes,
        protected_bytes,
        safe_count,
        review_count,
        protected_count,
        groups,
    }
}

fn check_open_handles(paths: &[String]) -> Vec<OpenHandleWarning> {
    let mut warnings = Vec::new();
    let sample: Vec<&str> = paths.iter().take(24).map(|s| s.as_str()).collect();
    if sample.is_empty() {
        return warnings;
    }
    let output = Command::new("lsof")
        .arg("-Fpcn")
        .arg("--")
        .args(&sample)
        .output();
    let Ok(out) = output else {
        return warnings;
    };
    let text = String::from_utf8_lossy(&out.stdout);
    let mut pid: u32 = 0;
    let mut cmd = String::new();
    let mut seen_handles: HashSet<(u32, String)> = HashSet::new();
    for line in text.lines() {
        if let Some(rest) = line.strip_prefix('p') {
            pid = rest.parse().unwrap_or(0);
        } else if let Some(rest) = line.strip_prefix('c') {
            cmd = rest.to_string();
        } else if let Some(rest) = line.strip_prefix('n') {
            if !cmd.is_empty() && pid > 0 && seen_handles.insert((pid, rest.to_string())) {
                warnings.push(OpenHandleWarning {
                    path: rest.to_string(),
                    process_name: cmd.clone(),
                    pid,
                });
                if warnings.len() >= 15 {
                    break;
                }
            }
        }
    }
    warnings
}

fn compute_dir_size_fast(path: &Path) -> (u64, u64, u64) {
    let mut logical = 0u64;
    let mut allocated = 0u64;
    let mut files = 0u64;
    let mut seen = HashSet::new();
    for entry in jwalk::WalkDir::new(path)
        .skip_hidden(false)
        .follow_links(false)
        .into_iter()
        .flatten()
    {
        if entry.file_type().is_dir() || entry.file_type().is_symlink() {
            continue;
        }
        if let Ok(m) = entry.metadata() {
            files += 1;
            logical = logical.saturating_add(m.st_size());
            if m.st_nlink() <= 1 || seen.insert((m.st_dev(), m.st_ino())) {
                allocated = allocated.saturating_add(m.st_blocks().saturating_mul(512));
            }
        }
    }
    (logical, allocated.max(logical), files.max(1))
}

pub fn preview_cleanup(
    confirm_tokens: &DashMap<String, PendingConfirmToken>,
    scans: &DashMap<String, Arc<ScanIndex>>,
    paths: &[String],
) -> DryRunSummary {
    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    let expires_at_ms = now_ms + 5 * 60 * 1000;
    let mut blocked = Vec::new();
    let mut allowed_paths = HashSet::new();
    let mut seen_paths: HashSet<String> = HashSet::new();
    let mut items = Vec::new();
    let mut total_logical = 0u64;
    let mut total_alloc = 0u64;
    let mut safe_count = 0usize;
    let mut review_count = 0usize;

    for raw in paths {
        let expanded = crate::scanner::expand_tilde(raw);
        let norm = if expanded.len() > 1 {
            expanded.trim_end_matches('/').to_string()
        } else {
            expanded
        };
        if !seen_paths.insert(norm.clone()) {
            continue;
        }
        let p = Path::new(&norm);
        if let Some(reason) = is_protected_path(p) {
            blocked.push(format!("{} — {}", norm, reason));
            continue;
        }
        let Ok(meta) = std::fs::symlink_metadata(p) else {
            continue;
        };
        let is_symlink = meta.file_type().is_symlink();
        let is_dir = !is_symlink && meta.is_dir();
        let modified_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);

        // Prefer cached scan sizes for directories (avoids tiny 64 B directory inode sizes)
        let mut from_scan: Option<(u64, u64, u64)> = None;
        for entry in scans.iter() {
            if let Some(&nid) = entry.value().path_to_id.get(&norm) {
                let n = &entry.value().nodes[nid];
                from_scan = Some((
                    n.logical_size,
                    n.allocated_size.max(n.logical_size),
                    n.file_count.max(1),
                ));
                break;
            }
        }

        let (size, alloc, file_count) = if let Some(s) = from_scan {
            s
        } else if is_dir {
            compute_dir_size_fast(p)
        } else {
            let l = meta.st_size();
            let a = meta.st_blocks().saturating_mul(512);
            (l, a.max(l), 1)
        };
        let (tier, reason) = classify_node_risk(p, is_dir, size);
        if tier == RiskTier::Protected {
            blocked.push(norm.clone());
            continue;
        }
        if tier == RiskTier::Safe {
            safe_count += 1;
        } else {
            review_count += 1;
        }
        total_logical = total_logical.saturating_add(size);
        total_alloc = total_alloc.saturating_add(alloc);
        allowed_paths.insert(norm.clone());
        items.push(CleanupItem {
            id: Uuid::new_v4().to_string(),
            path: norm.clone(),
            name: p
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| norm.clone()),
            category: "staged".into(),
            risk_tier: tier,
            reason: reason.unwrap_or_else(|| "Selected by user".into()),
            logical_size: size,
            allocated_size: alloc,
            file_count,
            modified_ms,
            age_days: age_days_from_ms(modified_ms, now_ms),
            auto_selected: false,
            source_hint: None,
        });
    }

    let check_paths: Vec<String> = allowed_paths.iter().cloned().collect();
    let open_handles = check_open_handles(&check_paths);
    let token = Uuid::new_v4().to_string();
    confirm_tokens.retain(|_, v| v.expires_at_ms > now_ms);
    confirm_tokens.insert(
        token.clone(),
        PendingConfirmToken {
            token: token.clone(),
            expires_at_ms,
            allowed_paths,
        },
    );

    DryRunSummary {
        confirm_token: token,
        expires_at_ms,
        item_count: items.len(),
        total_logical_bytes: total_logical,
        total_allocated_bytes: total_alloc,
        safe_count,
        review_count,
        blocked_protected_paths: blocked,
        open_handles,
        items,
        ssd_note: "Permanent Delete removes files immediately and cannot be undone via Trash. Prefer Move to Bin when unsure.".into(),
    }
}
