pub mod cleaner;
pub mod commands;
pub mod db;
pub mod duplicates;
pub mod executor;
pub mod finder;
pub mod macos;
pub mod models;
pub mod scanner;

use commands::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let state = AppState::new().expect("failed to initialize Harbor Pro state");

    tauri::Builder::default()
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            commands::start_scan,
            commands::pause_scan,
            commands::resume_scan,
            commands::cancel_scan,
            commands::get_tree_node,
            commands::get_treemap_buckets,
            commands::run_cleanup_classifier,
            commands::preview_cleanup,
            commands::start_duplicate_scan,
            commands::apply_smart_selection,
            commands::execute_cleanup,
            commands::get_audit_history,
            commands::restore_from_trash,
            commands::check_full_disk_access,
            commands::open_fda_settings,
            commands::trigger_quick_look,
            commands::reveal_in_finder,
            commands::open_with_default,
            commands::open_in_terminal,
            commands::get_finder_tags,
            commands::set_finder_tags,
            commands::get_disk_volumes,
            commands::get_home_dir,
            commands::finder_list_directory,
            commands::batch_rename_preview,
            commands::batch_rename_execute,
            commands::finder_move_items,
            commands::finder_create_entry,
            commands::finder_rename_item,
            commands::finder_duplicate_items,
            commands::finder_read_preview,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Harbor Pro");
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{
        CleanupExecutionItem, CleanupExecutionRequest, DeletionMode, RenameRule, RiskTier,
        ScanOptions, SmartSelectionStrategy,
    };
    use dashmap::DashMap;
    use std::fs;
    use std::path::Path;
    use std::sync::Arc;
    use tempfile::TempDir;

    #[test]
    fn protected_paths_are_hard_blocked() {
        assert!(cleaner::is_protected_path(Path::new("/System/Library/CoreServices")).is_some());
        assert!(cleaner::is_protected_path(Path::new("/usr/bin/env")).is_some());
        assert!(cleaner::is_protected_path(Path::new("/bin/zsh")).is_some());
        assert!(cleaner::is_protected_path(Path::new("/sbin/mount")).is_some());
        assert!(
            cleaner::is_protected_path(Path::new("/Users/me/Library/Keychains/login.keychain-db"))
                .is_some()
        );
        assert!(cleaner::is_protected_path(Path::new("/Applications/Safari.app")).is_some());
        assert!(cleaner::is_protected_path(Path::new("/Users/me/code/repo/.git/HEAD")).is_some());
        assert!(cleaner::is_protected_path(Path::new("/Users/me/Library/Caches/com.example")).is_none());
    }

    #[test]
    fn scanner_dedupes_hardlinks_and_aggregates_sizes() {
        let dir = TempDir::new().unwrap();
        let sub = dir.path().join("sub");
        fs::create_dir(&sub).unwrap();
        let f1 = sub.join("a.bin");
        let f2 = sub.join("a_hardlink.bin");
        let payload = vec![42u8; 64 * 1024];
        fs::write(&f1, &payload).unwrap();
        fs::hard_link(&f1, &f2).unwrap();

        let idx = scanner::scan_directory_sync(
            "test-scan".into(),
            dir.path().to_path_buf(),
            &ScanOptions::default(),
            None,
            None,
        )
        .unwrap();

        assert_eq!(idx.total_files, 2);
        assert_eq!(idx.hardlinks_deduped, 1);
        assert_eq!(idx.total_logical_bytes, 128 * 1024);
        assert!(idx.total_allocated_bytes >= 64 * 1024);
        assert!(idx.total_allocated_bytes < 110 * 1024);
    }

    #[test]
    fn duplicates_blake3_and_keep_one_invariant() {
        let dir = TempDir::new().unwrap();
        let data = vec![7u8; 4096];
        let a = dir.path().join("copy1.dat");
        let b = dir.path().join("copy2.dat");
        let c = dir.path().join("unique.dat");
        fs::write(&a, &data).unwrap();
        fs::write(&b, &data).unwrap();
        fs::write(&c, vec![9u8; 4096]).unwrap();

        let idx = scanner::scan_directory_sync(
            "dup-scan".into(),
            dir.path().to_path_buf(),
            &ScanOptions::default(),
            None,
            None,
        )
        .unwrap();

        let res = duplicates::find_duplicates_sync("j1".into(), &idx, 1024, |_| {});
        assert_eq!(res.total_groups, 1);
        assert_eq!(res.groups[0].files.len(), 2);

        let updated = duplicates::apply_smart_selection(
            res.groups,
            SmartSelectionStrategy::KeepShortestPath,
        );
        let kept = updated[0].files.iter().filter(|f| !f.selected).count();
        assert!(kept >= 1, "At least 1 original must always remain unselected");
    }

    #[test]
    fn executor_rejects_protected_and_missing_confirm_token() {
        let db = Arc::new(db::Database::open_in_memory().unwrap());
        let tokens = DashMap::new();

        let prot_res = executor::execute_cleanup(
            &db,
            &tokens,
            CleanupExecutionRequest {
                items: vec![CleanupExecutionItem {
                    id: "1".into(),
                    path: "/System/Library/CoreServices/Finder.app".into(),
                    risk_tier: RiskTier::Protected,
                    size_bytes: 100,
                }],
                mode: DeletionMode::MoveToTrash,
                confirm_token: None,
                label: None,
            },
        );
        assert!(prot_res.is_err());

        let dir = TempDir::new().unwrap();
        let target = dir.path().join("temp.log");
        fs::write(&target, b"hello").unwrap();

        let no_tok = executor::execute_cleanup(
            &db,
            &tokens,
            CleanupExecutionRequest {
                items: vec![CleanupExecutionItem {
                    id: "2".into(),
                    path: target.to_string_lossy().to_string(),
                    risk_tier: RiskTier::Safe,
                    size_bytes: 5,
                }],
                mode: DeletionMode::PermanentDelete,
                confirm_token: None,
                label: None,
            },
        );
        assert!(no_tok.is_err());
        assert!(target.exists(), "File must remain untouched without confirm token");
    }

    #[test]
    fn batch_rename_handles_regex_sequential_collision_and_invalid() {
        let dir = TempDir::new().unwrap();
        let a = dir.path().join("alpha_01.txt");
        let b = dir.path().join("beta_02.txt");
        fs::write(&a, b"a").unwrap();
        fs::write(&b, b"b").unwrap();
        let paths = vec![
            a.to_string_lossy().to_string(),
            b.to_string_lossy().to_string(),
        ];

        let bad = finder::compute_rename_preview(
            &paths,
            &RenameRule::Regex {
                pattern: "[unclosed".into(),
                replacement: "x".into(),
                case_insensitive: false,
            },
        );
        assert!(!bad.valid);
        assert!(bad.error.is_some());

        let collide = finder::compute_rename_preview(
            &paths,
            &RenameRule::Regex {
                pattern: ".*\\.txt".into(),
                replacement: "same.txt".into(),
                case_insensitive: false,
            },
        );
        assert!(!collide.valid);
        assert!(collide.conflict_count >= 1);

        let res = finder::execute_batch_rename(
            &paths,
            &RenameRule::Sequential {
                prefix: "doc_".into(),
                start: 1,
                padding: 3,
                suffix: String::new(),
            },
        );
        assert_eq!(res.renamed_count, 2);
        assert!(dir.path().join("doc_001.txt").exists());
        assert!(dir.path().join("doc_002.txt").exists());
    }

    #[test]
    fn finder_rename_duplicate_and_preview_work() {
        let dir = TempDir::new().unwrap();
        let src = dir.path().join("notes.md");
        fs::write(&src, "# Harbor Pro\nHello Finder").unwrap();

        let prev = finder::read_file_preview(&src.to_string_lossy()).unwrap();
        assert_eq!(prev.kind, "text");
        assert!(prev.text_snippet.unwrap().contains("Harbor Pro"));

        let dupes = finder::duplicate_items(&[src.to_string_lossy().to_string()]).unwrap();
        assert_eq!(dupes.len(), 1);
        assert!(dir.path().join("notes copy.md").exists());

        let renamed = finder::rename_item(&dupes[0], "notes_final.md").unwrap();
        assert!(Path::new(&renamed).exists());
        assert!(dir.path().join("notes_final.md").exists());

        // Case-only rename must succeed on case-insensitive macOS APFS
        let case_renamed = finder::rename_item(&renamed, "NOTES_FINAL.md").unwrap();
        assert!(Path::new(&case_renamed).exists());
    }

    #[test]
    fn preview_cleanup_reports_real_folder_size_and_blocks_protected_case_insensitively() {
        assert!(cleaner::is_protected_path(Path::new("/system/library")).is_some());
        assert!(cleaner::is_protected_path(Path::new("/Applications/Foo.APP")).is_some());
        assert!(cleaner::is_protected_path(Path::new("/")).is_some());

        let dir = TempDir::new().unwrap();
        let folder = dir.path().join("node_modules");
        fs::create_dir(&folder).unwrap();
        fs::write(folder.join("bundle.js"), vec![b'x'; 20_000]).unwrap();

        let tokens = DashMap::new();
        let scans = DashMap::new();
        let summary = cleaner::preview_cleanup(
            &tokens,
            &scans,
            &[folder.to_string_lossy().to_string()],
        );
        assert_eq!(summary.item_count, 1);
        assert!(
            summary.total_logical_bytes >= 20_000,
            "Directory size should reflect contents, not inode size"
        );
    }
}
