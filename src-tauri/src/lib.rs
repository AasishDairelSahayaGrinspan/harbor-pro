pub mod apps;
pub mod cleaner;
pub mod commands;
pub mod db;
pub mod duplicates;
pub mod executor;
pub mod finder;
pub mod macos;
pub mod models;
pub mod scanner;
pub mod thumbs;

use commands::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let state = AppState::new().expect("failed to initialize Pier state");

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
            commands::cancel_duplicate_scan,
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
            commands::finder_copy_items,
            commands::finder_compress_items,
            commands::finder_extract_archive,
            commands::finder_create_entry,
            commands::finder_rename_item,
            commands::finder_duplicate_items,
            commands::finder_read_preview,
            commands::get_file_thumbnail,
            commands::get_path_size,
            commands::watch_directory,
            commands::get_trash_info,
            commands::empty_trash,
            commands::put_back_trash_items,
            commands::list_installed_apps,
            commands::mount_disk_image,
            commands::unmount_volume,
            commands::inspect_app_installer,
            commands::install_app,
            commands::open_pkg_installer,
            commands::inspect_app_uninstall,
            commands::uninstall_app,
            commands::compute_file_hash,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Pier");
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
        fs::write(&src, "# Pier\nHello Finder").unwrap();

        let prev = finder::read_file_preview(&src.to_string_lossy()).unwrap();
        assert_eq!(prev.kind, "text");
        assert!(prev.text_snippet.unwrap().contains("Pier"));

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

    #[test]
    fn classify_node_risk_fast_matches_protected_and_sip_flag() {
        const UF_RESTRICTED: u32 = 0x0008_0000;

        let (sys_tier, _) =
            cleaner::classify_node_risk_fast(Path::new("/System/Library/CoreServices"), true, 0, 0);
        assert_eq!(sys_tier, RiskTier::Protected);

        let (kc_tier, _) = cleaner::classify_node_risk_fast(
            Path::new("/Users/me/Library/Keychains/login.keychain-db"),
            false,
            100,
            0,
        );
        assert_eq!(kc_tier, RiskTier::Protected);

        let (app_tier, _) =
            cleaner::classify_node_risk_fast(Path::new("/Applications/Demo.app"), true, 0, 0);
        assert_eq!(app_tier, RiskTier::Protected);

        let (git_tier, _) = cleaner::classify_node_risk_fast(
            Path::new("/Users/me/project/.git/HEAD"),
            false,
            40,
            0,
        );
        assert_eq!(git_tier, RiskTier::Protected);

        let (sip_tier, sip_reason) = cleaner::classify_node_risk_fast(
            Path::new("/Users/me/restricted_file"),
            false,
            12,
            UF_RESTRICTED,
        );
        assert_eq!(sip_tier, RiskTier::Protected);
        assert!(sip_reason.unwrap_or_default().contains("UF_RESTRICTED"));

        let (cache_tier, _) = cleaner::classify_node_risk_fast(
            Path::new("/Users/me/Library/Caches/com.example.demo"),
            true,
            0,
            0,
        );
        assert_eq!(cache_tier, RiskTier::Safe);
    }

    #[test]
    fn scanner_default_includes_hidden_dev_caches_while_protecting_git() {
        let dir = TempDir::new().unwrap();
        let next_dir = dir.path().join(".next");
        let venv_dir = dir.path().join(".venv");
        let git_dir = dir.path().join(".git");
        fs::create_dir(&next_dir).unwrap();
        fs::create_dir(&venv_dir).unwrap();
        fs::create_dir(&git_dir).unwrap();
        fs::write(next_dir.join("cache.bin"), vec![1u8; 2048]).unwrap();
        fs::write(venv_dir.join("lib.bin"), vec![2u8; 4096]).unwrap();
        fs::write(git_dir.join("HEAD"), b"ref: refs/heads/main\n").unwrap();

        let opts = ScanOptions::default();
        assert!(opts.include_hidden, "ScanOptions::default() should include hidden entries");

        let idx = scanner::scan_directory_sync(
            "hidden-scan".into(),
            dir.path().to_path_buf(),
            &opts,
            None,
            None,
        )
        .unwrap();

        let next_node = idx.nodes.iter().find(|n| n.name == ".next").expect(".next should be scanned");
        let venv_node = idx.nodes.iter().find(|n| n.name == ".venv").expect(".venv should be scanned");
        let git_node = idx.nodes.iter().find(|n| n.name == ".git").expect(".git should be seen");

        assert_eq!(next_node.risk_tier, RiskTier::Safe);
        assert_eq!(venv_node.risk_tier, RiskTier::Safe);
        assert_eq!(git_node.risk_tier, RiskTier::Protected);
    }

    #[test]
    fn hdiutil_attach_plist_parses_with_eula_preamble() {
        let sample = concat!(
            "Software License Agreement\n",
            "By mounting this image you agree to the terms.\n",
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n",
            "<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" ",
            "\"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n",
            "<plist version=\"1.0\">\n",
            "<dict>\n",
            "  <key>system-entities</key>\n",
            "  <array>\n",
            "    <dict>\n",
            "      <key>dev-entry</key><string>/dev/disk4</string>\n",
            "    </dict>\n",
            "    <dict>\n",
            "      <key>dev-entry</key><string>/dev/disk4s1</string>\n",
            "      <key>mount-point</key><string>/Volumes/Harbor Installer</string>\n",
            "    </dict>\n",
            "  </array>\n",
            "</dict>\n",
            "</plist>\n"
        );

        let (mount_points, dev_id) = macos::parse_hdiutil_attach_plist(sample.as_bytes()).unwrap();
        assert_eq!(mount_points, vec!["/Volumes/Harbor Installer".to_string()]);
        assert_eq!(dev_id.as_deref(), Some("/dev/disk4"));
    }

    #[test]
    fn app_bundle_metadata_and_leftover_discovery_work() {
        let tmp = TempDir::new().unwrap();
        let app_dir = tmp.path().join("Demo.app");
        let contents = app_dir.join("Contents");
        fs::create_dir_all(&contents).unwrap();
        fs::write(
            contents.join("Info.plist"),
            concat!(
                "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n",
                "<plist version=\"1.0\"><dict>\n",
                "  <key>CFBundleDisplayName</key><string>Demo</string>\n",
                "  <key>CFBundleIdentifier</key><string>com.example.demo</string>\n",
                "  <key>CFBundleShortVersionString</key><string>2.4.1</string>\n",
                "  <key>LSMinimumSystemVersion</key><string>13.0</string>\n",
                "</dict></plist>\n"
            ),
        )
        .unwrap();
        fs::write(contents.join("binary.bin"), vec![b'a'; 1024]).unwrap();

        let meta = apps::read_app_bundle_meta(&app_dir).unwrap();
        assert_eq!(meta.name, "Demo");
        assert_eq!(meta.bundle_id.as_deref(), Some("com.example.demo"));
        assert_eq!(meta.version.as_deref(), Some("2.4.1"));
        assert_eq!(meta.min_macos.as_deref(), Some("13.0"));
        assert!(meta.size_bytes >= 1024);

        let lib = tmp.path().join("Library");
        let app_sup = lib.join("Application Support/Demo");
        let cache_match = lib.join("Caches/com.example.demo");
        let cache_other = lib.join("Caches/com.other.app");
        let prefs = lib.join("Preferences");
        let saved = lib.join("Saved Application State/com.example.demo.savedState");
        fs::create_dir_all(&app_sup).unwrap();
        fs::create_dir_all(&cache_match).unwrap();
        fs::create_dir_all(&cache_other).unwrap();
        fs::create_dir_all(&prefs).unwrap();
        fs::create_dir_all(&saved).unwrap();
        fs::write(app_sup.join("data.db"), vec![1u8; 512]).unwrap();
        fs::write(cache_match.join("c.dat"), vec![2u8; 256]).unwrap();
        fs::write(cache_other.join("c.dat"), vec![3u8; 256]).unwrap();
        fs::write(prefs.join("com.example.demo.plist"), b"plist").unwrap();
        fs::write(prefs.join("com.other.app.plist"), b"other").unwrap();

        let leftovers = apps::find_app_leftovers(&lib, "Demo", Some("com.example.demo"));
        let names: Vec<&str> = leftovers.iter().map(|i| i.name.as_str()).collect();
        assert!(names.contains(&"Demo"));
        assert!(names.contains(&"com.example.demo"));
        assert!(names.contains(&"com.example.demo.plist"));
        assert!(names.contains(&"com.example.demo.savedState"));
        assert!(!names.contains(&"com.other.app"));
        assert!(!names.contains(&"com.other.app.plist"));

        assert!(apps::is_uninstallable_app(Path::new("/System/Applications/Safari.app")).is_err());
    }

    #[test]
    fn finder_copy_and_compress_extract_zip_work() {
        let tmp = TempDir::new().unwrap();
        let src_dir = tmp.path().join("src");
        let dst_dir = tmp.path().join("dst");
        fs::create_dir_all(&src_dir).unwrap();
        fs::create_dir_all(&dst_dir).unwrap();
        let src_file = src_dir.join("hello.txt");
        fs::write(&src_file, b"hello pier").unwrap();

        let src_vec = vec![src_file.to_string_lossy().to_string()];
        let dst_str = dst_dir.to_string_lossy().to_string();
        let first = finder::copy_items(&src_vec, &dst_str).unwrap();
        let second = finder::copy_items(&src_vec, &dst_str).unwrap();
        assert_eq!(first.len(), 1);
        assert_eq!(second.len(), 1);
        assert!(dst_dir.join("hello.txt").exists());
        assert!(dst_dir.join("hello copy.txt").exists());

        let zip_path = finder::compress_items(&src_vec).unwrap();
        assert!(zip_path.ends_with(".zip"));
        assert!(Path::new(&zip_path).exists());

        let extracted_dir = finder::extract_archive(&zip_path).unwrap();
        let extracted_path = Path::new(&extracted_dir);
        assert!(extracted_path.is_dir());
        let extracted_file = extracted_path.join("hello.txt");
        assert!(
            extracted_file.is_file(),
            "Extracted archive should contain hello.txt"
        );
        assert_eq!(fs::read(&extracted_file).unwrap(), b"hello pier");
    }

    #[test]
    fn db_folder_sizes_persist_and_query_batch() {
        let database = db::Database::open_in_memory().unwrap();
        let entries = vec![
            ("/tmp/pier_a".to_string(), 1024u64, 4096u64),
            ("/tmp/pier_b".to_string(), 2048u64, 8192u64),
        ];
        database.save_folder_sizes(&entries).unwrap();

        let query = vec![
            "/tmp/pier_a/".to_string(),
            "/tmp/pier_b".to_string(),
            "/tmp/pier_missing".to_string(),
        ];
        let map = database.get_folder_sizes_batch(&query);
        assert_eq!(map.get("/tmp/pier_a"), Some(&(1024, 4096)));
        assert_eq!(map.get("/tmp/pier_b"), Some(&(2048, 8192)));
        assert!(!map.contains_key("/tmp/pier_missing"));
    }

    #[test]
    fn finder_recursive_search_finds_nested_matches() {
        let tmp = TempDir::new().unwrap();
        let nested = tmp.path().join("a/b");
        fs::create_dir_all(&nested).unwrap();
        fs::write(nested.join("report.pdf"), b"%PDF-1.4").unwrap();
        fs::write(tmp.path().join("top.txt"), b"note").unwrap();

        let res = finder::list_directory(
            models::FinderListRequest {
                path: tmp.path().to_string_lossy().to_string(),
                scan_id: None,
                query: Some("pdfs".into()),
                tag_color: None,
                include_hidden: false,
                recursive: Some(true),
                sort_by: None,
                sort_asc: None,
                offset: None,
                limit: None,
            },
            None,
            None,
        )
        .unwrap();

        assert_eq!(res.entries.len(), 1);
        assert_eq!(res.entries[0].name, "report.pdf");
    }

    #[test]
    fn app_icon_icns_resolution_from_info_plist() {
        let tmp = TempDir::new().unwrap();
        let app_dir = tmp.path().join("Sample.app");
        let contents = app_dir.join("Contents");
        let resources = contents.join("Resources");
        fs::create_dir_all(&resources).unwrap();
        fs::write(
            contents.join("Info.plist"),
            concat!(
                "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n",
                "<plist version=\"1.0\"><dict>\n",
                "  <key>CFBundleIconFile</key><string>AppIcon</string>\n",
                "</dict></plist>\n"
            ),
        )
        .unwrap();
        let expected_icns = resources.join("AppIcon.icns");
        fs::write(&expected_icns, b"icns").unwrap();

        let resolved = thumbs::resolve_app_icon_icns(&app_dir);
        assert_eq!(resolved.as_deref(), Some(expected_icns.as_path()));
    }

    #[test]
    fn batch_rename_handles_chained_and_swapped_renames_without_data_loss() {
        let dir = TempDir::new().unwrap();
        let a = dir.path().join("item_01.txt");
        let b = dir.path().join("item_02.txt");
        fs::write(&a, b"first").unwrap();
        fs::write(&b, b"second").unwrap();
        let paths = vec![
            a.to_string_lossy().to_string(),
            b.to_string_lossy().to_string(),
        ];

        let res = finder::execute_batch_rename(
            &paths,
            &RenameRule::Sequential {
                prefix: "item_".into(),
                start: 2,
                padding: 2,
                suffix: String::new(),
            },
        );
        assert_eq!(res.renamed_count, 2);
        assert_eq!(res.failed_count, 0);
        assert!(!dir.path().join("item_01.txt").exists());
        assert_eq!(fs::read(dir.path().join("item_02.txt")).unwrap(), b"first");
        assert_eq!(fs::read(dir.path().join("item_03.txt")).unwrap(), b"second");
    }

    #[test]
    fn custom_cleanup_rules_respect_safe_and_review_tiers() {
        let dir = TempDir::new().unwrap();
        let safe_file = dir.path().join("safe_cache.tmp");
        let review_file = dir.path().join("review_dump.bak");
        fs::write(&safe_file, vec![b's'; 2048]).unwrap();
        fs::write(&review_file, vec![b'r'; 4096]).unwrap();

        let idx = scanner::scan_directory_sync(
            "custom-rules-scan".into(),
            dir.path().to_path_buf(),
            &ScanOptions::default(),
            None,
            None,
        )
        .unwrap();

        let rules = vec![
            models::CustomCleanupRule {
                id: "r-safe".into(),
                name: "Temp files".into(),
                pattern: "**/*.tmp".into(),
                risk_tier: RiskTier::Safe,
                min_age_days: None,
                min_size_bytes: None,
                enabled: true,
            },
            models::CustomCleanupRule {
                id: "r-review".into(),
                name: "Backup dumps".into(),
                pattern: "**/*.bak".into(),
                risk_tier: RiskTier::Review,
                min_age_days: None,
                min_size_bytes: None,
                enabled: true,
            },
        ];

        let report = cleaner::run_cleanup_classifier(&idx, &rules);
        assert!(report.safe_count >= 1);
        assert!(report.safe_bytes >= 2048);

        let safe_group = report
            .groups
            .iter()
            .find(|g| g.id == "custom-rules-safe")
            .expect("custom-rules-safe group should exist");
        assert_eq!(safe_group.risk_tier, RiskTier::Safe);
        assert!(safe_group.items.iter().any(|i| i.name == "safe_cache.tmp" && i.auto_selected));

        let review_group = report
            .groups
            .iter()
            .find(|g| g.id == "custom-rules-review")
            .expect("custom-rules-review group should exist");
        assert_eq!(review_group.risk_tier, RiskTier::Review);
        assert!(review_group.items.iter().any(|i| i.name == "review_dump.bak" && !i.auto_selected));
    }

    #[test]
    fn natural_query_parser_respects_word_boundaries_and_sources() {
        let q1 = finder::parse_natural_query("today_notes");
        assert!(q1.max_age_days.is_none());
        assert!(q1.text_terms.contains(&"today_notes".to_string()));

        let q2 = finder::parse_natural_query("pdfs today from slack over 2 mb");
        assert_eq!(q2.max_age_days, Some(1));
        assert_eq!(q2.source_contains.as_deref(), Some("slack"));
        assert_eq!(q2.min_size_bytes, Some(2 * 1_048_576));
        assert!(q2.extensions.contains(&"pdf".to_string()));
    }

    #[test]
    fn finder_identifies_app_bundles_as_application_kind() {
        let tmp = TempDir::new().unwrap();
        let contents = tmp.path().join("Sample.app/Contents");
        fs::create_dir_all(&contents).unwrap();
        fs::write(
            contents.join("Info.plist"),
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?><plist version=\"1.0\"><dict/></plist>",
        )
        .unwrap();

        let res = finder::list_directory(
            models::FinderListRequest {
                path: tmp.path().to_string_lossy().to_string(),
                scan_id: None,
                query: None,
                tag_color: None,
                include_hidden: false,
                recursive: Some(false),
                sort_by: None,
                sort_asc: None,
                offset: None,
                limit: None,
            },
            None,
            None,
        )
        .unwrap();

        let entry = res
            .entries
            .iter()
            .find(|e| e.name == "Sample.app")
            .expect("Sample.app entry should exist");
        assert!(entry.is_dir);
        assert_eq!(entry.extension, "app");
        assert_eq!(entry.kind, "Application");
    }

    #[test]
    fn duplicate_scan_cancellation_sets_cancelled_flag() {
        let dir = TempDir::new().unwrap();
        let payload = vec![b'd'; 2048];
        fs::write(dir.path().join("copy_a.bin"), &payload).unwrap();
        fs::write(dir.path().join("copy_b.bin"), &payload).unwrap();

        let idx = scanner::scan_directory_sync(
            "dup-cancel-scan".into(),
            dir.path().to_path_buf(),
            &ScanOptions::default(),
            None,
            None,
        )
        .unwrap();

        let flag = std::sync::atomic::AtomicBool::new(true);
        let res = duplicates::find_duplicates_sync_cancellable(
            "cancel-job".into(),
            &idx,
            1024,
            Some(&flag),
            |_| {},
        );
        assert!(res.cancelled);
        assert_eq!(res.total_groups, 0);
        assert!(res.groups.is_empty());
    }

    #[test]
    fn compute_file_hash_matches_blake3_digest() {
        let dir = TempDir::new().unwrap();
        let f = dir.path().join("sample.bin");
        let data = b"Pier BLAKE3 checksum test payload!";
        fs::write(&f, data).unwrap();

        let expected = blake3::hash(data).to_hex().to_string();
        let actual = finder::compute_file_hash(&f.to_string_lossy()).unwrap();
        assert_eq!(actual, expected);
        assert!(finder::compute_file_hash(&dir.path().to_string_lossy()).is_err());
    }

    #[test]
    fn compress_items_handles_multi_folder_sources() {
        let dir = TempDir::new().unwrap();
        let dir_a = dir.path().join("dir_a");
        let dir_b = dir.path().join("dir_b");
        fs::create_dir_all(&dir_a).unwrap();
        fs::create_dir_all(&dir_b).unwrap();
        let a = dir_a.join("alpha.txt");
        let b = dir_b.join("beta.txt");
        fs::write(&a, b"alpha data").unwrap();
        fs::write(&b, b"beta data").unwrap();

        let zip_path = finder::compress_items(&[
            a.to_string_lossy().to_string(),
            b.to_string_lossy().to_string(),
        ])
        .unwrap();
        assert!(Path::new(&zip_path).exists());

        let extracted = finder::extract_archive(&zip_path).unwrap();
        let ext_path = Path::new(&extracted);
        assert_eq!(fs::read(ext_path.join("dir_a/alpha.txt")).unwrap(), b"alpha data");
        assert_eq!(fs::read(ext_path.join("dir_b/beta.txt")).unwrap(), b"beta data");
    }

    #[test]
    fn move_and_create_reject_dangling_symlink_collision() {
        let dir = TempDir::new().unwrap();
        let src_file = dir.path().join("moved.txt");
        fs::write(&src_file, b"payload").unwrap();

        let dest_dir = dir.path().join("dest");
        fs::create_dir(&dest_dir).unwrap();
        let dangling = dest_dir.join("moved.txt");
        std::os::unix::fs::symlink(dir.path().join("does_not_exist"), &dangling).unwrap();
        assert!(!dangling.exists());
        assert!(fs::symlink_metadata(&dangling).is_ok());

        let mv = finder::move_items(
            &[src_file.to_string_lossy().to_string()],
            &dest_dir.to_string_lossy(),
        );
        assert!(mv.is_err());
        assert!(src_file.exists());
        assert!(fs::symlink_metadata(&dangling).is_ok());

        let cr = finder::create_entry(&dest_dir.to_string_lossy(), "moved.txt", false);
        assert!(cr.is_err());
        assert!(fs::symlink_metadata(&dangling).is_ok());
    }

    #[test]
    fn copy_items_blocks_copying_folder_into_itself() {
        let dir = TempDir::new().unwrap();
        let parent = dir.path().join("parent");
        let child = parent.join("child");
        let sibling = dir.path().join("sibling");
        fs::create_dir_all(&child).unwrap();
        fs::create_dir_all(&sibling).unwrap();
        fs::write(child.join("note.txt"), b"hi").unwrap();

        let self_copy = finder::copy_items(
            &[parent.to_string_lossy().to_string()],
            &child.to_string_lossy(),
        );
        assert!(self_copy.is_err());

        let ok1 = finder::copy_items(
            &[child.to_string_lossy().to_string()],
            &sibling.to_string_lossy(),
        )
        .unwrap();
        assert_eq!(ok1.len(), 1);
        assert!(sibling.join("child/note.txt").exists());

        let ok2 = finder::copy_items(
            &[child.to_string_lossy().to_string()],
            &sibling.to_string_lossy(),
        )
        .unwrap();
        assert_eq!(ok2.len(), 1);
        assert_ne!(ok1[0], ok2[0]);
        assert!(Path::new(&ok2[0]).join("note.txt").exists());
    }

    #[test]
    fn scanner_cancellation_stops_cleanly() {
        let dir = TempDir::new().unwrap();
        fs::write(dir.path().join("one.bin"), vec![1u8; 512]).unwrap();
        fs::write(dir.path().join("two.bin"), vec![2u8; 512]).unwrap();

        let ctrl = Arc::new(scanner::ScanControl::new());
        ctrl.cancel();
        let idx = scanner::scan_directory_sync(
            "cancelled-scan".into(),
            dir.path().to_path_buf(),
            &ScanOptions::default(),
            Some(ctrl.clone()),
            None,
        )
        .unwrap();
        assert!(ctrl.is_cancelled());
        assert_eq!(idx.id, "cancelled-scan");
    }

    #[test]
    fn install_app_rejects_invalid_destination() {
        let dir = TempDir::new().unwrap();
        let contents = dir.path().join("Demo.app/Contents");
        fs::create_dir_all(&contents).unwrap();
        fs::write(
            contents.join("Info.plist"),
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?><plist version=\"1.0\"><dict/></plist>",
        )
        .unwrap();
        let bad_dest = dir.path().join("RandomFolder");
        fs::create_dir_all(&bad_dest).unwrap();

        let database = Arc::new(db::Database::open_in_memory().unwrap());
        let res = apps::install_app(
            &database,
            models::AppInstallRequest {
                app_source_path: dir.path().join("Demo.app").to_string_lossy().to_string(),
                destination_dir: bad_dest.to_string_lossy().to_string(),
                replace_existing: false,
                eject_mount_point: None,
                trash_installer_path: None,
            },
        );
        let msg = res.unwrap_err().to_string();
        assert!(msg.contains("/Applications"), "Unexpected error: {}", msg);
    }

    #[test]
    fn db_audit_batch_roundtrip_and_restore_guards() {
        let database = db::Database::open_in_memory().unwrap();
        let batch = models::CleanupBatch {
            id: "b1".into(),
            timestamp_ms: 1_700_000_000_000,
            mode: DeletionMode::MoveToTrash,
            label: "Test batch".into(),
            item_count: 3,
            reclaimed_bytes: 300,
            restored: false,
            restored_at_ms: None,
            items: vec![
                models::AuditItemRecord {
                    id: "i1".into(),
                    batch_id: "b1".into(),
                    original_path: "/tmp/a.txt".into(),
                    trash_path: Some("/Users/me/.Trash/a.txt".into()),
                    size_bytes: 100,
                    risk_tier: RiskTier::Safe,
                    restored: false,
                    error: None,
                },
                models::AuditItemRecord {
                    id: "i2".into(),
                    batch_id: "b1".into(),
                    original_path: "/tmp/b.txt".into(),
                    trash_path: Some("/Users/me/.Trash/b.txt".into()),
                    size_bytes: 200,
                    risk_tier: RiskTier::Review,
                    restored: false,
                    error: None,
                },
                models::AuditItemRecord {
                    id: "i3".into(),
                    batch_id: "b1".into(),
                    original_path: "/tmp/c.txt".into(),
                    trash_path: None,
                    size_bytes: 50,
                    risk_tier: RiskTier::Safe,
                    restored: false,
                    error: Some("permission denied".into()),
                },
            ],
        };
        database.insert_audit_batch(&batch).unwrap();

        let found = database.find_audit_original_for_trash("/Users/me/.Trash/a.txt");
        assert_eq!(
            found,
            Some(("b1".into(), "i1".into(), "/tmp/a.txt".into()))
        );

        // Partial restore must NOT mark the batch restored
        database.mark_items_restored("b1", &["i1".into()]).unwrap();
        assert!(!database.get_audit_batch("b1").unwrap().unwrap().restored);

        // Restoring the failed item ID must NOT mark the batch restored
        database.mark_items_restored("b1", &["i3".into()]).unwrap();
        assert!(!database.get_audit_batch("b1").unwrap().unwrap().restored);

        // Restoring the final valid item marks the whole batch restored
        database.mark_items_restored("b1", &["i2".into()]).unwrap();
        assert!(database.get_audit_batch("b1").unwrap().unwrap().restored);
        assert!(database.find_audit_original_for_trash("/Users/me/.Trash/a.txt").is_none());
    }

    #[test]
    fn thumbs_png_magic_and_base64_vectors() {
        assert_eq!(thumbs::encode_base64(b""), "");
        assert_eq!(thumbs::encode_base64(b"f"), "Zg==");
        assert_eq!(thumbs::encode_base64(b"fo"), "Zm8=");
        assert_eq!(thumbs::encode_base64(b"foo"), "Zm9v");
        assert_eq!(thumbs::encode_base64(b"foobar"), "Zm9vYmFy");

        assert!(thumbs::is_valid_png_bytes(b"\x89PNG\r\n\x1a\n\x00\x00"));
        assert!(!thumbs::is_valid_png_bytes(b""));
        assert!(!thumbs::is_valid_png_bytes(b"not a png file"));
    }

    #[test]
    fn executor_trash_collision_matching_rejects_unrelated_prefixes() {
        assert!(executor::is_finder_trash_collision_name("report.txt", "report.txt"));
        assert!(executor::is_finder_trash_collision_name("report.txt", "report 2.txt"));
        assert!(executor::is_finder_trash_collision_name("report.txt", "report 10.42.11 AM.txt"));
        assert!(executor::is_finder_trash_collision_name("Makefile", "Makefile 2"));
        assert!(!executor::is_finder_trash_collision_name("report.txt", "report_backup.txt"));
        assert!(!executor::is_finder_trash_collision_name("report.txt", "report2.txt"));
        assert!(!executor::is_finder_trash_collision_name("report.txt", "report 2.pdf"));
        assert!(!executor::is_finder_trash_collision_name("Makefile", "Makefile.bak"));
    }

    #[test]
    fn executor_put_back_rejects_parent_dir_traversal() {
        let database = Arc::new(db::Database::open_in_memory().unwrap());
        let bad = if let Some(home) = dirs::home_dir() {
            home.join(".Trash/../definitely_not_in_trash.txt")
                .to_string_lossy()
                .to_string()
        } else {
            "/tmp/.Trash/../definitely_not_in_trash.txt".to_string()
        };
        let res = executor::put_back_trash_items(&database, &[bad]).unwrap();
        assert_eq!(res.restored_count, 0);
        assert_eq!(res.failed_count, 1);
        assert!(!res.errors.is_empty());
    }

    #[test]
    fn duplicates_smart_selection_tie_breaks_deterministically_and_respects_protected() {
        let group = models::DuplicateGroup {
            id: "g1".into(),
            hash: "abc".into(),
            file_size: 1024,
            reclaimable_bytes: 0,
            files: vec![
                models::DuplicateFile {
                    id: "f1".into(),
                    path: "/Users/me/deep/nested/folder/copy.bin".into(),
                    name: "copy.bin".into(),
                    size: 1024,
                    allocated_size: 1024,
                    modified_ms: 5000,
                    selected: false,
                    is_protected: false,
                },
                models::DuplicateFile {
                    id: "f2".into(),
                    path: "/Users/me/copy.bin".into(),
                    name: "copy.bin".into(),
                    size: 1024,
                    allocated_size: 1024,
                    modified_ms: 5000,
                    selected: false,
                    is_protected: false,
                },
                models::DuplicateFile {
                    id: "f3".into(),
                    path: "/Applications/Locked.app/Contents/copy.bin".into(),
                    name: "copy.bin".into(),
                    size: 1024,
                    allocated_size: 1024,
                    modified_ms: 9000,
                    selected: false,
                    is_protected: true,
                },
            ],
        };

        let newest = duplicates::apply_smart_selection(
            vec![group.clone()],
            SmartSelectionStrategy::KeepNewest,
        );
        // Protected file must never be selected for deletion
        assert!(!newest[0].files[2].selected);
        assert!(newest[0].files.iter().filter(|f| !f.selected).count() >= 1);

        let oldest = duplicates::apply_smart_selection(
            vec![group],
            SmartSelectionStrategy::KeepOldest,
        );
        // Tie on modified_ms = 5000 must deterministically keep the shorter path (f2)
        assert!(!oldest[0].files[1].selected);
        assert!(oldest[0].files[0].selected);
        assert!(!oldest[0].files[2].selected);
    }

    #[test]
    fn preview_cleanup_prunes_expired_confirm_tokens() {
        let tokens = DashMap::new();
        let scans = DashMap::new();
        tokens.insert(
            "expired-token".to_string(),
            cleaner::PendingConfirmToken {
                token: "expired-token".to_string(),
                expires_at_ms: 1,
                allowed_paths: std::collections::HashSet::new(),
            },
        );
        let dir = TempDir::new().unwrap();
        let target = dir.path().join("cache.tmp");
        fs::write(&target, b"abc").unwrap();

        let summary = cleaner::preview_cleanup(
            &tokens,
            &scans,
            &[target.to_string_lossy().to_string()],
        );
        assert!(!tokens.contains_key("expired-token"));
        assert!(tokens.contains_key(&summary.confirm_token));
    }

    #[test]
    fn apps_pgrep_pattern_escapes_regex_metacharacters() {
        let pat = apps::pgrep_pattern_for_app("/Applications/C++ Builder (Beta).app/");
        assert_eq!(pat, r"/Applications/C\+\+ Builder \(Beta\)\.app/Contents/MacOS/");
    }

    #[test]
    fn macos_normalize_finder_tags_trims_and_dedupes() {
        let tags = vec![
            models::FinderTag { name: "  Work ".into(), color_index: 4 },
            models::FinderTag { name: "work".into(), color_index: 4 },
            models::FinderTag { name: "   ".into(), color_index: 2 },
            models::FinderTag { name: "Work".into(), color_index: 6 },
        ];
        let norm = macos::normalize_finder_tags(tags);
        assert_eq!(norm.len(), 2);
        assert_eq!(norm[0].name, "Work");
        assert_eq!(norm[0].color_index, 4);
        assert_eq!(norm[1].name, "Work");
        assert_eq!(norm[1].color_index, 6);
    }

    #[test]
    fn scanner_treemap_category_risk_aggregates_conservatively() {
        let make_node = |id: usize, name: &str, category: &str, tier: RiskTier, size: u64| {
            scanner::FileNode {
                id,
                parent_id: Some(0),
                name: name.into(),
                path: format!("/tmp/{}", name),
                is_dir: false,
                is_symlink: false,
                logical_size: size,
                allocated_size: size,
                file_count: 1,
                dir_count: 0,
                modified_ms: 0,
                dev: 1,
                ino: id as u64,
                nlink: 1,
                risk_tier: tier,
                risk_reason: None,
                category: category.into(),
                children: Vec::new(),
            }
        };
        let root = scanner::FileNode {
            id: 0,
            parent_id: None,
            name: "root".into(),
            path: "/tmp".into(),
            is_dir: true,
            is_symlink: false,
            logical_size: 400,
            allocated_size: 400,
            file_count: 4,
            dir_count: 0,
            modified_ms: 0,
            dev: 1,
            ino: 0,
            nlink: 1,
            risk_tier: RiskTier::Review,
            risk_reason: None,
            category: "other".into(),
            children: vec![1, 2, 3, 4],
        };
        let idx = scanner::ScanIndex {
            id: "risk-agg".into(),
            root_path: "/tmp".into(),
            root_node_id: 0,
            nodes: vec![
                root,
                make_node(1, "a.tmp", "mixed", RiskTier::Safe, 100),
                make_node(2, "b.tmp", "mixed", RiskTier::Review, 100),
                make_node(3, "c.cache", "safe-only", RiskTier::Safe, 100),
                make_node(4, "d.sys", "prot-only", RiskTier::Protected, 100),
            ],
            path_to_id: std::collections::HashMap::new(),
            total_files: 4,
            total_dirs: 0,
            total_logical_bytes: 400,
            total_allocated_bytes: 400,
            hardlinks_deduped: 0,
            skipped_errors: 0,
            elapsed_ms: 1,
        };
        let payload = scanner::get_treemap_buckets(&idx, 0, 2, 0.5).unwrap();
        let tier_for = |cat: &str| {
            payload
                .categories
                .iter()
                .find(|c| c.category == cat)
                .map(|c| c.risk_tier)
        };
        assert_eq!(tier_for("mixed"), Some(RiskTier::Review));
        assert_eq!(tier_for("safe-only"), Some(RiskTier::Safe));
        assert_eq!(tier_for("prot-only"), Some(RiskTier::Protected));
    }

    #[test]
    fn scanner_tree_node_sort_tie_breaks_by_name() {
        let make_file = |id: usize, name: &str| scanner::FileNode {
            id,
            parent_id: Some(0),
            name: name.into(),
            path: format!("/tmp/{}", name),
            is_dir: false,
            is_symlink: false,
            logical_size: 512,
            allocated_size: 512,
            file_count: 1,
            dir_count: 0,
            modified_ms: 1000,
            dev: 1,
            ino: id as u64,
            nlink: 1,
            risk_tier: RiskTier::Review,
            risk_reason: None,
            category: "other".into(),
            children: Vec::new(),
        };
        let root = scanner::FileNode {
            id: 0,
            parent_id: None,
            name: "root".into(),
            path: "/tmp".into(),
            is_dir: true,
            is_symlink: false,
            logical_size: 1024,
            allocated_size: 1024,
            file_count: 2,
            dir_count: 0,
            modified_ms: 1000,
            dev: 1,
            ino: 0,
            nlink: 1,
            risk_tier: RiskTier::Review,
            risk_reason: None,
            category: "other".into(),
            children: vec![1, 2],
        };
        let idx = scanner::ScanIndex {
            id: "tie-sort".into(),
            root_path: "/tmp".into(),
            root_node_id: 0,
            nodes: vec![root, make_file(1, "zeta.txt"), make_file(2, "alpha.txt")],
            path_to_id: std::collections::HashMap::new(),
            total_files: 2,
            total_dirs: 0,
            total_logical_bytes: 1024,
            total_allocated_bytes: 1024,
            hardlinks_deduped: 0,
            skipped_errors: 0,
            elapsed_ms: 1,
        };
        let page = scanner::get_tree_node(&idx, 0, models::SortField::Size, 0, 50).unwrap();
        assert_eq!(page.children[0].name, "alpha.txt");
        assert_eq!(page.children[1].name, "zeta.txt");
    }

    #[test]
    fn rename_item_rejects_dangling_symlink_collision() {
        let dir = TempDir::new().unwrap();
        let src = dir.path().join("source.txt");
        fs::write(&src, b"hello").unwrap();
        let dangling = dir.path().join("target.txt");
        std::os::unix::fs::symlink(dir.path().join("missing_target"), &dangling).unwrap();
        assert!(!dangling.exists());
        assert!(fs::symlink_metadata(&dangling).is_ok());

        let err = finder::rename_item(&src.to_string_lossy(), "target.txt");
        assert!(err.is_err());
        assert!(src.exists());
        assert!(fs::symlink_metadata(&dangling).is_ok());
    }

    #[test]
    fn create_and_rename_reject_null_bytes_and_slashes() {
        let dir = TempDir::new().unwrap();
        let file = dir.path().join("valid.txt");
        fs::write(&file, b"ok").unwrap();

        assert!(finder::create_entry(&dir.path().to_string_lossy(), "bad\0name", false).is_err());
        assert!(finder::create_entry(&dir.path().to_string_lossy(), "a/b", true).is_err());
        assert!(finder::rename_item(&file.to_string_lossy(), "bad\0name.txt").is_err());
        assert!(finder::rename_item(&file.to_string_lossy(), "../escape.txt").is_err());
    }

    #[test]
    fn archive_member_validation_blocks_traversal_and_absolute_paths() {
        assert!(finder::validate_archive_member_paths(&[
            "folder/file.txt".into(),
            "./safe.md".into(),
        ])
        .is_ok());
        assert!(finder::validate_archive_member_paths(&["../evil.txt".into()]).is_err());
        assert!(finder::validate_archive_member_paths(&["folder/../../evil.txt".into()]).is_err());
        assert!(finder::validate_archive_member_paths(&["/etc/passwd".into()]).is_err());
    }

    #[test]
    fn extract_archive_handles_uppercase_tar_gz_extension() {
        let dir = TempDir::new().unwrap();
        let src_file = dir.path().join("hello.txt");
        fs::write(&src_file, b"uppercase tar").unwrap();
        let archive = dir.path().join("Bundle.TAR.GZ");

        let status = std::process::Command::new("tar")
            .args([
                "-czf",
                &archive.to_string_lossy(),
                "-C",
                &dir.path().to_string_lossy(),
                "hello.txt",
            ])
            .status()
            .unwrap();
        assert!(status.success());

        let extracted = finder::extract_archive(&archive.to_string_lossy()).unwrap();
        let ext_path = Path::new(&extracted);
        assert_eq!(ext_path.file_name().unwrap().to_string_lossy(), "Bundle");
        assert_eq!(fs::read(ext_path.join("hello.txt")).unwrap(), b"uppercase tar");
    }

    #[test]
    fn read_file_preview_skips_binary_content_with_nul_bytes() {
        let dir = TempDir::new().unwrap();
        let bin_log = dir.path().join("dump.log");
        fs::write(&bin_log, b"header\x00binary\x00tail").unwrap();

        let prev = finder::read_file_preview(&bin_log.to_string_lossy()).unwrap();
        assert_eq!(prev.kind, "none");
        assert!(prev.text_snippet.is_none());
    }

    #[test]
    fn natural_query_parser_supports_size_ranges_dates_and_sources() {
        let q1 = finder::parse_natural_query("videos over 10 mb under 500 mb from firefox");
        assert_eq!(q1.min_size_bytes, Some(10 * 1_048_576));
        assert_eq!(q1.max_size_bytes, Some(500 * 1_048_576));
        assert_eq!(q1.source_contains.as_deref(), Some("firefox"));
        assert!(q1.extensions.contains(&"mp4".to_string()));
        assert!(q1.text_terms.is_empty());

        let q2 = finder::parse_natural_query("archives yesterday from github");
        assert_eq!(q2.max_age_days, Some(2));
        assert_eq!(q2.source_contains.as_deref(), Some("github"));
        assert!(q2.extensions.contains(&"tgz".to_string()));
        assert!(q2.extensions.contains(&"bz2".to_string()));

        let q3 = finder::parse_natural_query("docs this year");
        assert_eq!(q3.max_age_days, Some(365));
        assert!(q3.extensions.contains(&"rtf".to_string()));
        assert!(q3.extensions.contains(&"markdown".to_string()));
        assert!(q3.text_terms.is_empty());
    }

    #[test]
    fn list_directory_enforces_max_size_and_min_size_filters() {
        let tmp = TempDir::new().unwrap();
        fs::write(tmp.path().join("tiny.txt"), vec![b'a'; 128]).unwrap();
        fs::write(tmp.path().join("large.txt"), vec![b'b'; 32 * 1024]).unwrap();

        let make_req = |q: &str| models::FinderListRequest {
            path: tmp.path().to_string_lossy().to_string(),
            scan_id: None,
            query: Some(q.into()),
            tag_color: None,
            include_hidden: false,
            recursive: Some(false),
            sort_by: None,
            sort_asc: None,
            offset: None,
            limit: None,
        };

        let small = finder::list_directory(make_req("under 10 kb"), None, None).unwrap();
        assert_eq!(small.entries.len(), 1);
        assert_eq!(small.entries[0].name, "tiny.txt");

        let big = finder::list_directory(make_req("over 10 kb"), None, None).unwrap();
        assert_eq!(big.entries.len(), 1);
        assert_eq!(big.entries[0].name, "large.txt");
    }

    #[test]
    fn kind_label_maps_extended_media_code_and_archive_types() {
        assert_eq!(finder::kind_label(false, false, "tgz"), "Archive");
        assert_eq!(finder::kind_label(false, false, "bz2"), "Archive");
        assert_eq!(finder::kind_label(false, false, "heif"), "Image");
        assert_eq!(finder::kind_label(false, false, "gif"), "Image");
        assert_eq!(finder::kind_label(false, false, "rb"), "Source Code");
        assert_eq!(finder::kind_label(false, false, "vue"), "Source Code");
        assert_eq!(finder::kind_label(false, false, "xip"), "Installer");
        assert_eq!(finder::kind_label(false, false, "cdr"), "Installer");
        assert_eq!(finder::kind_label(false, false, "markdown"), "Text Document");
        assert_eq!(finder::kind_label(true, false, "app"), "Application");
        assert_eq!(finder::kind_label(false, true, "pdf"), "Symlink");
    }

    #[test]
    fn natural_query_parser_replaces_only_matched_size_span_once() {
        let q = finder::parse_natural_query("report under 10 mb over 1 mb");
        assert_eq!(q.min_size_bytes, Some(1_048_576));
        assert_eq!(q.max_size_bytes, Some(10 * 1_048_576));
        assert_eq!(q.text_terms, vec!["report".to_string()]);

        let q_cover = finder::parse_natural_query("cover 5 mb");
        assert!(q_cover.min_size_bytes.is_none());
        assert!(q_cover.text_terms.contains(&"cover".to_string()));

        let q_last = finder::parse_natural_query("pdfs last");
        assert!(q_last.extensions.contains(&"pdf".to_string()));
        assert_eq!(q_last.text_terms, vec!["last".to_string()]);
    }

    #[test]
    fn preview_cleanup_skips_missing_paths_without_creating_zero_byte_items() {
        let dir = TempDir::new().unwrap();
        let existing = dir.path().join("cache.tmp");
        fs::write(&existing, vec![b'c'; 2048]).unwrap();
        let missing = dir.path().join("vanished.tmp");

        let tokens = DashMap::new();
        let scans = DashMap::new();
        let summary = cleaner::preview_cleanup(
            &tokens,
            &scans,
            &[
                existing.to_string_lossy().to_string(),
                missing.to_string_lossy().to_string(),
            ],
        );
        assert_eq!(summary.item_count, 1);
        assert_eq!(summary.items[0].name, "cache.tmp");
        assert!(summary.total_logical_bytes >= 2048);
    }

    #[test]
    fn cleanup_classifier_tie_breaks_items_deterministically_and_matches_mpkg() {
        let dir = TempDir::new().unwrap();
        fs::write(dir.path().join("zeta.mpkg"), vec![b'z'; 1_200_000]).unwrap();
        fs::write(dir.path().join("alpha.mpkg"), vec![b'a'; 1_200_000]).unwrap();

        let idx = scanner::scan_directory_sync(
            "mpkg-tie-scan".into(),
            dir.path().to_path_buf(),
            &ScanOptions::default(),
            None,
            None,
        )
        .unwrap();

        let report = cleaner::run_cleanup_classifier(&idx, &[]);
        let group = report
            .groups
            .iter()
            .find(|g| g.id == "installers")
            .expect("installers group should contain .mpkg files");
        assert_eq!(group.items.len(), 2);
        assert_eq!(group.items[0].name, "alpha.mpkg");
        assert_eq!(group.items[1].name, "zeta.mpkg");
    }

    #[test]
    fn trigger_quick_look_errors_cleanly_on_missing_path() {
        let ql = std::sync::Mutex::new(None);
        let res = macos::trigger_quick_look(&ql, "/nonexistent/pier/missing-file.txt");
        assert!(res.is_err());
    }

    #[test]
    fn permanent_delete_removes_dangling_symlink_cleanly() {
        let dir = TempDir::new().unwrap();
        let dangling = dir.path().join("broken_link");
        std::os::unix::fs::symlink(dir.path().join("missing_target"), &dangling).unwrap();
        assert!(!dangling.exists());
        assert!(fs::symlink_metadata(&dangling).is_ok());

        let db = Arc::new(db::Database::open_in_memory().unwrap());
        let tokens = DashMap::new();
        let scans = DashMap::new();
        let path_str = dangling.to_string_lossy().to_string();
        let summary = cleaner::preview_cleanup(&tokens, &scans, &[path_str.clone()]);
        assert_eq!(summary.item_count, 1);

        let res = executor::execute_cleanup(
            &db,
            &tokens,
            models::CleanupExecutionRequest {
                items: vec![models::CleanupExecutionItem {
                    id: "dangling-1".into(),
                    path: path_str,
                    risk_tier: RiskTier::Review,
                    size_bytes: 0,
                }],
                mode: models::DeletionMode::PermanentDelete,
                confirm_token: Some(summary.confirm_token),
                label: Some("Dangling link test".into()),
            },
        )
        .unwrap();
        assert_eq!(res.succeeded_count, 1);
        assert_eq!(res.failed_count, 0);
        assert!(fs::symlink_metadata(&dangling).is_err());
    }

    #[test]
    fn is_finder_trash_collision_name_handles_spaces_and_no_extension_edge_cases() {
        assert!(executor::is_finder_trash_collision_name("doc.pdf", "doc.pdf"));
        assert!(executor::is_finder_trash_collision_name("doc.pdf", "doc 10.42.11 AM.pdf"));
        assert!(executor::is_finder_trash_collision_name("README", "README 2"));
        assert!(!executor::is_finder_trash_collision_name("README", "README_old"));
        assert!(!executor::is_finder_trash_collision_name("report.txt", "report.txt "));
        assert!(!executor::is_finder_trash_collision_name("report.txt", "report .txt"));
        assert!(!executor::is_finder_trash_collision_name("", " 2"));
    }

    #[test]
    fn expand_tilde_resolves_home_and_preserves_absolute_paths() {
        assert_eq!(scanner::expand_tilde("/Applications"), "/Applications");
        assert_eq!(scanner::expand_tilde("~other"), "~other");
        if let Some(home) = dirs::home_dir() {
            assert_eq!(scanner::expand_tilde("~"), home.to_string_lossy());
            assert_eq!(
                scanner::expand_tilde("~/Downloads"),
                home.join("Downloads").to_string_lossy()
            );
        }
    }

    #[test]
    fn db_save_folder_sizes_normalizes_trailing_slashes_without_duplicates() {
        let database = db::Database::open_in_memory().unwrap();
        database
            .save_folder_sizes(&[
                ("/tmp/pier_norm/".to_string(), 100, 4096),
                ("/tmp/pier_norm".to_string(), 250, 8192),
            ])
            .unwrap();

        assert_eq!(
            database.get_folder_size("/tmp/pier_norm"),
            Some((250, 8192))
        );
        assert_eq!(
            database.get_folder_size("/tmp/pier_norm/"),
            Some((250, 8192))
        );
    }

    #[test]
    fn duplicate_groups_sort_deterministically_by_reclaimable_bytes_and_hash() {
        let dir = TempDir::new().unwrap();
        let a1 = dir.path().join("a1.bin");
        let a2 = dir.path().join("a2.bin");
        let b1 = dir.path().join("b1.bin");
        let b2 = dir.path().join("b2.bin");
        let pa = vec![b'a'; 2048];
        let pb = vec![b'b'; 2048];
        fs::write(&a1, &pa).unwrap();
        fs::write(&a2, &pa).unwrap();
        fs::write(&b1, &pb).unwrap();
        fs::write(&b2, &pb).unwrap();

        let idx = scanner::scan_directory_sync(
            "dup-tie-sort".into(),
            dir.path().to_path_buf(),
            &ScanOptions::default(),
            None,
            None,
        )
        .unwrap();

        let res = duplicates::find_duplicates_sync("tie-job".into(), &idx, 1024, |_| {});
        assert_eq!(res.groups.len(), 2);
        assert_eq!(res.groups[0].reclaimable_bytes, res.groups[1].reclaimable_bytes);
        assert!(res.groups[0].hash <= res.groups[1].hash);
    }

    #[test]
    fn thumbs_encode_base64_and_png_signature_validation_work() {
        assert_eq!(thumbs::encode_base64(b"Pier"), "UGllcg==");
        assert!(thumbs::is_valid_png_bytes(b"\x89PNG\r\n\x1a\nrest"));
        assert!(!thumbs::is_valid_png_bytes(b"not-a-png"));
        assert!(!thumbs::is_valid_png_bytes(b"\x89PNG"));
    }

    #[test]
    fn batch_rename_rejects_nul_byte_and_dangling_symlink_collision() {
        let dir = TempDir::new().unwrap();
        let src = dir.path().join("alpha.txt");
        let dangling = dir.path().join("beta.txt");
        fs::write(&src, b"hello").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(dir.path().join("missing-target"), &dangling).unwrap();

        let src_str = src.to_string_lossy().to_string();
        let nul_preview = finder::compute_rename_preview(
            &[src_str.clone()],
            &models::RenameRule::Affix {
                prefix: "bad\0".into(),
                suffix: String::new(),
            },
        );
        assert!(!nul_preview.valid);
        assert!(nul_preview.items[0].error.is_some());

        let ws_preview = finder::compute_rename_preview(
            &[src_str.clone()],
            &models::RenameRule::Regex {
                pattern: r"^alpha\.txt$".into(),
                replacement: "   ".into(),
                case_insensitive: false,
            },
        );
        assert!(!ws_preview.valid);
        assert!(ws_preview.items[0].error.is_some());

        let collision_preview = finder::compute_rename_preview(
            &[src_str],
            &models::RenameRule::Regex {
                pattern: "alpha".into(),
                replacement: "beta".into(),
                case_insensitive: false,
            },
        );
        assert!(!collision_preview.valid);
        assert_eq!(collision_preview.conflict_count, 1);
        assert!(collision_preview.items[0].conflict);
    }

    #[test]
    fn categorize_path_handles_case_insensitive_app_and_extended_types() {
        assert_eq!(
            scanner::categorize_path(Path::new("/tmp/setup.mpkg"), false),
            "installers"
        );
        assert_eq!(
            scanner::categorize_path(Path::new("/tmp/disc.cdr"), false),
            "installers"
        );
        assert_eq!(
            scanner::categorize_path(Path::new("/tmp/photo.heif"), false),
            "photos"
        );
        assert_eq!(
            scanner::categorize_path(Path::new("/tmp/anim.gif"), false),
            "photos"
        );
        assert_eq!(
            scanner::categorize_path(Path::new("/tmp/icon.svg"), false),
            "photos"
        );
        assert_eq!(
            scanner::categorize_path(Path::new("/tmp/archive.tgz"), false),
            "archives"
        );
        assert_eq!(
            scanner::categorize_path(Path::new("/tmp/archive.bz2"), false),
            "archives"
        );
        assert_eq!(
            scanner::categorize_path(Path::new("/tmp/notes.markdown"), false),
            "documents"
        );
        assert_eq!(
            scanner::categorize_path(Path::new("/tmp/data.csv"), false),
            "documents"
        );
        assert_eq!(
            scanner::categorize_path(Path::new("/system/Library/CoreServices/foo.bin"), false),
            "system"
        );
        assert_eq!(
            scanner::categorize_path(Path::new("/custom/Demo.APP/Contents/MacOS/demo"), false),
            "system"
        );
    }

    #[test]
    fn extract_archive_rejects_corrupt_archive_without_creating_dest_dir() {
        let dir = TempDir::new().unwrap();
        let bad_zip = dir.path().join("bad.zip");
        fs::write(&bad_zip, b"not a valid zip").unwrap();

        let res = finder::extract_archive(&bad_zip.to_string_lossy());
        assert!(res.is_err());
        assert!(!dir.path().join("bad").exists());
    }

    #[test]
    fn batch_rename_case_and_affix_rules_preserve_extensions() {
        let dir = TempDir::new().unwrap();
        let file = dir.path().join("My Report_v1.pdf");
        fs::write(&file, b"pdf").unwrap();
        let raw = vec![file.to_string_lossy().to_string()];

        let kebab = finder::compute_rename_preview(
            &raw,
            &models::RenameRule::Case {
                mode: "kebab".into(),
            },
        );
        assert!(kebab.valid);
        assert_eq!(kebab.items[0].new_name, "my-report-v1.pdf");

        let title = finder::compute_rename_preview(
            &raw,
            &models::RenameRule::Case {
                mode: "title".into(),
            },
        );
        assert!(title.valid);
        assert_eq!(title.items[0].new_name, "My Report V1.pdf");

        let affix = finder::compute_rename_preview(
            &raw,
            &models::RenameRule::Affix {
                prefix: "2026_".into(),
                suffix: "_final".into(),
            },
        );
        assert!(affix.valid);
        assert_eq!(affix.items[0].new_name, "2026_My Report_v1_final.pdf");
    }

    #[test]
    fn scanner_build_breadcrumbs_orders_root_to_leaf() {
        let make_dir = |id: usize, parent_id: Option<usize>, name: &str, path: &str, children: Vec<usize>| {
            scanner::FileNode {
                id,
                parent_id,
                name: name.into(),
                path: path.into(),
                is_dir: true,
                is_symlink: false,
                logical_size: 0,
                allocated_size: 0,
                file_count: 0,
                dir_count: 0,
                modified_ms: 0,
                dev: 1,
                ino: id as u64,
                nlink: 1,
                risk_tier: RiskTier::Review,
                risk_reason: None,
                category: "other".into(),
                children,
            }
        };
        let idx = scanner::ScanIndex {
            id: "crumbs-test".into(),
            root_path: "/tmp/root".into(),
            root_node_id: 0,
            nodes: vec![
                make_dir(0, None, "root", "/tmp/root", vec![1]),
                make_dir(1, Some(0), "mid", "/tmp/root/mid", vec![2]),
                make_dir(2, Some(1), "leaf", "/tmp/root/mid/leaf", vec![]),
            ],
            path_to_id: std::collections::HashMap::new(),
            total_files: 0,
            total_dirs: 3,
            total_logical_bytes: 0,
            total_allocated_bytes: 0,
            hardlinks_deduped: 0,
            skipped_errors: 0,
            elapsed_ms: 1,
        };
        let crumbs = scanner::build_breadcrumbs(&idx, 2);
        assert_eq!(crumbs.len(), 3);
        assert_eq!(crumbs.iter().map(|c| c.id).collect::<Vec<_>>(), vec![0, 1, 2]);
        assert_eq!(crumbs[0].name, "root");
        assert_eq!(crumbs[1].path, "/tmp/root/mid");
        assert_eq!(crumbs[2].name, "leaf");
    }

    #[test]
    fn compress_items_rejects_protected_parent_directory() {
        let res = finder::compress_items(&["/System/test_nonexistent.txt".to_string()]);
        let msg = res.unwrap_err().to_string();
        assert!(msg.contains("Protected"), "Unexpected error: {}", msg);
    }

    #[test]
    fn executor_find_trashed_candidate_skips_preexisting_direct_entry() {
        let trash_dir = TempDir::new().unwrap();
        let direct = trash_dir.path().join("report.txt");
        let collision = trash_dir.path().join("report 2.txt");
        fs::write(&direct, b"old").unwrap();
        fs::write(&collision, b"new").unwrap();
        let orig = Path::new("/tmp/report.txt");

        let keep_direct =
            executor::find_trashed_candidate_in_dir(trash_dir.path(), orig, None, false);
        assert_eq!(keep_direct, Some(direct));

        let skip_direct =
            executor::find_trashed_candidate_in_dir(trash_dir.path(), orig, None, true);
        assert_eq!(skip_direct, Some(collision));
    }

    #[test]
    fn executor_put_back_rejects_trash_root_itself() {
        let database = Arc::new(db::Database::open_in_memory().unwrap());
        let trash_root = dirs::home_dir()
            .map(|h| h.join(".Trash"))
            .unwrap_or_else(|| std::path::PathBuf::from("/tmp/.Trash"));
        let res = executor::put_back_trash_items(
            &database,
            &[trash_root.to_string_lossy().to_string()],
        )
        .unwrap();
        assert_eq!(res.restored_count, 0);
        assert_eq!(res.failed_count, 1);
    }

    #[test]
    fn macos_open_helpers_reject_missing_paths() {
        let dir = TempDir::new().unwrap();
        let missing = dir.path().join("does-not-exist.txt");
        let missing_str = missing.to_string_lossy();
        assert!(macos::reveal_in_finder(&missing_str).is_err());
        assert!(macos::open_with_default(&missing_str).is_err());
        assert!(macos::open_in_terminal(&missing_str).is_err());
    }

    #[test]
    fn finder_mutations_block_protected_destinations_and_allow_symlink_move() {
        let dir = TempDir::new().unwrap();
        let file = dir.path().join("file.txt");
        fs::write(&file, b"data").unwrap();
        let file_str = file.to_string_lossy().to_string();

        let mv_sys = finder::move_items(&[file_str.clone()], "/System");
        assert!(mv_sys.is_err());
        assert!(mv_sys.unwrap_err().to_string().contains("Protected"));

        let rn_git = finder::rename_item(&file_str, ".git");
        assert!(rn_git.is_err());
        assert!(rn_git.unwrap_err().to_string().contains("Protected"));

        let preview = finder::compute_rename_preview(
            &[file_str],
            &models::RenameRule::Regex {
                pattern: r"^file\.txt$".into(),
                replacement: ".git".into(),
                case_insensitive: false,
            },
        );
        assert!(!preview.valid);
        assert!(preview.items[0].protected_blocked);

        let parent = dir.path().join("parent");
        let sub = parent.join("sub");
        fs::create_dir_all(&sub).unwrap();
        let link = dir.path().join("link_to_parent");
        #[cfg(unix)]
        std::os::unix::fs::symlink(&parent, &link).unwrap();
        let moved = finder::move_items(
            &[link.to_string_lossy().to_string()],
            &sub.to_string_lossy(),
        )
        .unwrap();
        assert_eq!(moved, 1);
        let moved_link = sub.join("link_to_parent");
        assert!(fs::symlink_metadata(&moved_link)
            .unwrap()
            .file_type()
            .is_symlink());
    }

    #[test]
    fn thumbs_prune_cache_with_limits_evicts_oldest_pngs_only() {
        let dir = TempDir::new().unwrap();
        let keep = dir.path().join("keep.txt");
        fs::write(&keep, b"stay").unwrap();
        for name in ["a.png", "b.png", "c.png", "d.png"] {
            fs::write(dir.path().join(name), b"\x89PNG\r\n\x1a\n1234").unwrap();
            std::thread::sleep(std::time::Duration::from_millis(15));
        }

        thumbs::prune_cache_with_limits(dir.path(), 10_000, 10_000, 2, 2);

        let png_count = fs::read_dir(dir.path())
            .unwrap()
            .flatten()
            .filter(|e| e.path().extension().and_then(|x| x.to_str()) == Some("png"))
            .count();
        assert_eq!(png_count, 2);
        assert!(keep.exists());
    }

    #[test]
    fn db_find_audit_original_for_trash_normalizes_trailing_slash() {
        let database = db::Database::open_in_memory().unwrap();
        let batch = models::CleanupBatch {
            id: "slash-batch".into(),
            timestamp_ms: 1_700_000_000_000,
            mode: DeletionMode::MoveToTrash,
            label: "Slash test".into(),
            item_count: 1,
            reclaimed_bytes: 64,
            restored: false,
            restored_at_ms: None,
            items: vec![models::AuditItemRecord {
                id: "slash-item".into(),
                batch_id: "slash-batch".into(),
                original_path: "/tmp/Folder".into(),
                trash_path: Some("/Users/me/.Trash/Folder".into()),
                size_bytes: 64,
                risk_tier: RiskTier::Review,
                restored: false,
                error: None,
            }],
        };
        database.insert_audit_batch(&batch).unwrap();
        let found = database.find_audit_original_for_trash("/Users/me/.Trash/Folder/");
        assert_eq!(
            found,
            Some(("slash-batch".into(), "slash-item".into(), "/tmp/Folder".into()))
        );
    }

    #[test]
    fn preview_cleanup_deduplicates_duplicate_and_trailing_slash_paths() {
        let dir = TempDir::new().unwrap();
        let file = dir.path().join("a.bin");
        let sub = dir.path().join("sub");
        fs::write(&file, vec![0u8; 1024]).unwrap();
        fs::create_dir_all(&sub).unwrap();
        fs::write(sub.join("nested.bin"), vec![1u8; 512]).unwrap();

        let tokens = DashMap::new();
        let scans = DashMap::new();
        let file_str = file.to_string_lossy().to_string();
        let sub_no_slash = sub.to_string_lossy().to_string();
        let sub_with_slash = format!("{}/", sub_no_slash);

        let summary = cleaner::preview_cleanup(
            &tokens,
            &scans,
            &[file_str.clone(), file_str, sub_with_slash, sub_no_slash],
        );
        assert_eq!(summary.item_count, 2);
    }

    #[test]
    fn cleaner_custom_rule_expands_tilde_pattern_and_classifies_cdr() {
        let (tier, reason) = cleaner::classify_node_risk(Path::new("/tmp/disc.cdr"), false, 1024);
        assert_eq!(tier, RiskTier::Review);
        assert!(reason.is_some());

        let matcher = cleaner::compile_custom_rule_glob("~/Downloads/*.dmg").unwrap();
        if let Some(home) = dirs::home_dir() {
            assert!(matcher.is_match(home.join("Downloads/app.dmg")));
            assert!(!matcher.is_match(home.join("Documents/app.dmg")));
        }
    }

    #[test]
    fn execute_cleanup_accepts_normalized_trailing_slash_from_preview() {
        let dir = TempDir::new().unwrap();
        let sub = dir.path().join("sub");
        fs::create_dir_all(&sub).unwrap();
        fs::write(sub.join("tmp.log"), b"x").unwrap();

        let sub_slash = format!("{}/", sub.to_string_lossy());
        let tokens = DashMap::new();
        let scans = DashMap::new();
        let db = Arc::new(db::Database::open_in_memory().unwrap());

        let summary = cleaner::preview_cleanup(&tokens, &scans, &[sub_slash.clone()]);
        assert_eq!(summary.item_count, 1);

        let res = executor::execute_cleanup(
            &db,
            &tokens,
            models::CleanupExecutionRequest {
                items: vec![models::CleanupExecutionItem {
                    id: "slash-del".into(),
                    path: sub_slash,
                    risk_tier: RiskTier::Review,
                    size_bytes: 1,
                }],
                mode: DeletionMode::PermanentDelete,
                confirm_token: Some(summary.confirm_token),
                label: Some("Trailing slash test".into()),
            },
        )
        .unwrap();
        assert_eq!(res.succeeded_count, 1);
        assert_eq!(res.failed_count, 0);
        assert!(!sub.exists());
    }

    #[test]
    fn cleaner_container_guard_allows_home_and_finder_copy_blocks_protected_dest_and_sort_ties() {
        if let Some(home) = dirs::home_dir() {
            assert!(cleaner::is_protected_path(&home).is_some());
            assert!(cleaner::is_protected_container_dir(&home).is_none());
        }
        assert!(cleaner::is_protected_container_dir(Path::new("/System")).is_some());
        assert!(cleaner::is_protected_container_dir(Path::new("/Library")).is_some());

        let dir = TempDir::new().unwrap();
        let zeta = dir.path().join("zeta.txt");
        let alpha = dir.path().join("alpha.txt");
        fs::write(&zeta, b"12345").unwrap();
        fs::write(&alpha, b"12345").unwrap();

        let resp = finder::list_directory(
            models::FinderListRequest {
                path: dir.path().to_string_lossy().to_string(),
                scan_id: None,
                query: None,
                tag_color: None,
                include_hidden: false,
                recursive: Some(false),
                sort_by: Some(models::SortField::Size),
                sort_asc: Some(false),
                offset: None,
                limit: None,
            },
            None,
            None,
        )
        .unwrap();
        assert_eq!(resp.entries.len(), 2);
        assert_eq!(resp.entries[0].name, "alpha.txt");
        assert_eq!(resp.entries[1].name, "zeta.txt");

        let fake_zip_dir = dir.path().join("fake.zip");
        fs::create_dir(&fake_zip_dir).unwrap();
        assert!(finder::extract_archive(&fake_zip_dir.to_string_lossy()).is_err());

        let note = dir.path().join("note.txt");
        fs::write(&note, b"hi").unwrap();
        let cp_err = finder::copy_items(&[note.to_string_lossy().to_string()], "/System");
        assert!(cp_err.is_err());
        assert!(cp_err.unwrap_err().to_string().contains("Protected"));
    }

    #[test]
    fn natural_query_dedupes_terms_and_max_size_skips_unestimated_dirs() {
        let dup = finder::parse_natural_query("report report");
        assert_eq!(dup.text_terms, vec!["report".to_string()]);
        let txt_chips: Vec<_> = dup.chips.iter().filter(|c| c.id == "txt-report").collect();
        assert_eq!(txt_chips.len(), 1);

        assert!(finder::parse_natural_query("docs").extensions.contains(&"csv".to_string()));
        assert!(finder::parse_natural_query("installers").extensions.contains(&"cdr".to_string()));
        assert!(finder::parse_natural_query("images").extensions.contains(&"tif".to_string()));
        assert_eq!(finder::kind_label(false, false, "aac"), "Audio");

        let dir = TempDir::new().unwrap();
        let unscanned = dir.path().join("unscanned_dir");
        fs::create_dir(&unscanned).unwrap();
        fs::write(unscanned.join("nested.bin"), vec![b'x'; 1024]).unwrap();
        fs::write(dir.path().join("tiny.txt"), vec![b'a'; 128]).unwrap();

        let resp = finder::list_directory(
            models::FinderListRequest {
                path: dir.path().to_string_lossy().to_string(),
                scan_id: None,
                query: Some("under 10 kb".into()),
                tag_color: None,
                include_hidden: false,
                recursive: Some(false),
                sort_by: None,
                sort_asc: None,
                offset: None,
                limit: None,
            },
            None,
            None,
        )
        .unwrap();
        assert_eq!(resp.entries.len(), 1);
        assert_eq!(resp.entries[0].name, "tiny.txt");
    }

    #[test]
    fn scanner_rejects_regular_file_root_and_handles_nan_min_percent() {
        let dir = TempDir::new().unwrap();
        let file = dir.path().join("single.txt");
        fs::write(&file, b"hello world").unwrap();
        assert!(scanner::scan_directory_sync(
            "bad-root".into(),
            file,
            &ScanOptions::default(),
            None,
            None,
        )
        .is_err());

        fs::write(dir.path().join("second.txt"), vec![b'b'; 2048]).unwrap();
        let idx = scanner::scan_directory_sync(
            "nan-test".into(),
            dir.path().to_path_buf(),
            &ScanOptions::default(),
            None,
            None,
        )
        .unwrap();
        let payload = scanner::get_treemap_buckets(&idx, 0, 2, f64::NAN).unwrap();
        assert!(!payload.buckets.is_empty());
    }

    #[test]
    fn apps_library_leftover_validator_blocks_library_root_and_top_level_subdirs() {
        let tmp = TempDir::new().unwrap();
        let lib_root = tmp.path().join("Library");
        let cache_item = lib_root.join("Caches/com.example.demo");
        let app_sup_item = lib_root.join("Application Support/Demo");
        let unknown_item = lib_root.join("Unknown/item");
        let outside = tmp.path().join("outside.txt");
        fs::create_dir_all(&cache_item).unwrap();
        fs::create_dir_all(&app_sup_item).unwrap();
        fs::create_dir_all(&unknown_item).unwrap();
        fs::write(&outside, b"safe").unwrap();

        assert!(!apps::is_valid_library_leftover_path(&lib_root, &lib_root));
        assert!(!apps::is_valid_library_leftover_path(&lib_root, &lib_root.join("Caches")));
        assert!(!apps::is_valid_library_leftover_path(
            &lib_root,
            &lib_root.join("Application Support")
        ));
        assert!(!apps::is_valid_library_leftover_path(&lib_root, &unknown_item));
        assert!(!apps::is_valid_library_leftover_path(&lib_root, &outside));
        assert!(!apps::is_valid_library_leftover_path(
            &lib_root,
            &lib_root.join("Caches/../Caches/com.example.demo")
        ));
        assert!(apps::is_valid_library_leftover_path(&lib_root, &cache_item));
        assert!(apps::is_valid_library_leftover_path(&lib_root, &app_sup_item));
    }

    #[test]
    fn macos_unmount_rejects_boot_volume_and_set_finder_tags_rejects_missing_path() {
        assert!(macos::unmount_volume("/", false).is_err());
        assert!(macos::unmount_volume("/Volumes/..", false).is_err());
        assert!(macos::unmount_volume("/Volumes/bad\0name", false).is_err());

        if let Ok(entries) = fs::read_dir("/Volumes") {
            for entry in entries.flatten() {
                let p = entry.path();
                if fs::canonicalize(&p).ok().as_deref() == Some(Path::new("/")) {
                    let res = macos::unmount_volume(&p.to_string_lossy(), false);
                    assert!(res.is_err());
                    assert!(res.unwrap_err().to_string().contains("Refused"));
                }
            }
        }

        let dir = TempDir::new().unwrap();
        let missing = dir.path().join("missing.txt");
        assert!(macos::set_finder_tags(&missing.to_string_lossy(), vec![]).is_err());
    }

    #[test]
    fn db_insert_audit_batch_normalizes_trailing_slash_in_trash_path() {
        let database = db::Database::open_in_memory().unwrap();
        let batch = models::CleanupBatch {
            id: "insert-norm-batch".into(),
            timestamp_ms: 1_700_000_000_001,
            mode: DeletionMode::MoveToTrash,
            label: "Insert slash norm".into(),
            item_count: 1,
            reclaimed_bytes: 128,
            restored: false,
            restored_at_ms: None,
            items: vec![models::AuditItemRecord {
                id: "insert-norm-item".into(),
                batch_id: "insert-norm-batch".into(),
                original_path: "/tmp/Bundle".into(),
                trash_path: Some("/Users/me/.Trash/Bundle/".into()),
                size_bytes: 128,
                risk_tier: RiskTier::Review,
                restored: false,
                error: None,
            }],
        };
        database.insert_audit_batch(&batch).unwrap();
        let found = database.find_audit_original_for_trash("/Users/me/.Trash/Bundle");
        assert_eq!(
            found,
            Some((
                "insert-norm-batch".into(),
                "insert-norm-item".into(),
                "/tmp/Bundle".into()
            ))
        );
    }
}
