# Pier — macOS Build, Permissions & Notarization Guide

## 1. Prerequisites
- **macOS 13+** (Ventura, Sonoma, Sequoia, or later; Universal binary supports both Apple Silicon `aarch64-apple-darwin` and Intel `x86_64-apple-darwin`)
- **Xcode Command Line Tools:** `xcode-select --install` (full Xcode recommended for code signing & notarization)
- **Rust toolchain (stable):** `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`
- **Rust universal targets:** `rustup target add aarch64-apple-darwin x86_64-apple-darwin`
- **Node.js 22+ & pnpm 10+:** `corepack enable && corepack prepare pnpm@latest --activate`

---

## 2. Project Architecture Tree

```text
harbor-pro/
├── .github/workflows/macos-ci.yml   # Universal (arm64 + x86_64) build, test, lipo & codesign CI
├── shared/
│   └── types.ts                     # Single TypeScript IPC contract
├── src/
│   ├── components/
│   │   ├── application/             # Installed BoardUI app-shell primitives
│   │   ├── base/                    # Installed BoardUI components
│   │   ├── finder/                  # FinderPane, FinderViews, FinderFileIcon, FinderContextMenu, FinderPreviewPane
│   │   ├── foundations/             # ScrollFade & BoardUI foundations
│   │   └── shell/                   # AppCommandPalette, InspectorDrawer, PermanentDeleteModal, AppInstallModal, AppUninstallModal
│   ├── hooks/
│   │   └── use-file-thumbnail.ts    # LRU-cached (400 entries, 4 concurrent) thumbnail loader
│   ├── lib/
│   │   ├── format.ts                # Byte, date, archive, virtual URI & Finder tag helpers
│   │   ├── motion.tsx               # Shared macOS-calibrated Motion presets & counters
│   │   └── tauri.ts                 # Typed Tauri v2 invoke/listen wrappers
│   ├── store/useHarborStore.ts      # Persisted Zustand state ("pier-prefs-v1")
│   ├── styles/                      # Tailwind v4 + BoardUI semantic light/dark tokens
│   ├── workspaces/                  # Finder, DiskMap, SmartClean, Duplicates, Apps
│   ├── App.tsx                      # Sidebar, Bin badge, theme switcher, global shortcuts & listeners
│   └── main.tsx                     # Entry point
├── src-tauri/
│   ├── capabilities/default.json    # Tauri v2 permissions
│   ├── icons/                       # RGBA PNGs + icon.icns
│   ├── src/
│   │   ├── apps/mod.rs              # Installed apps list, DMG/PKG installer & clean uninstaller
│   │   ├── cleaner/mod.rs           # Protected guard, Safe/Review classifier, custom rules, dry-run
│   │   ├── commands.rs              # Tauri IPC command registry & AppState (watchers, dup cancels)
│   │   ├── db.rs                    # Indexed SQLite (WAL, audit batches, folder_sizes)
│   │   ├── duplicates/mod.rs        # Cancellable 3-stage BLAKE3 duplicate finder + live progress
│   │   ├── executor/mod.rs          # Move to Bin, Empty Bin, collision-safe Put Back, double-token delete
│   │   ├── finder/mod.rs            # Listing, NL search, copy, multi-folder zip/tar, atomic batch rename, BLAKE3 hash
│   │   ├── macos/mod.rs             # FDA probe, Quick Look, deduped Finder tags, statvfs volumes, hdiutil mount/eject
│   │   ├── models.rs                # Serde camelCase structs matching shared/types.ts
│   │   ├── scanner/mod.rs           # Parallel jwalk scanner, (dev,ino) hardlink dedup, aggregating phase, folder_sizes
│   │   ├── thumbs/mod.rs            # blake3-cached .app icon (.icns -> PNG), atomic sips & qlmanage thumbnails + PNG check
│   │   ├── lib.rs                   # App builder + 36 unit tests
│   │   └── main.rs                  # Binary entrypoint
│   ├── Cargo.toml                   # Package "pier", notify watcher, thin-LTO release profile
│   └── tauri.conf.json              # productName "Pier", identifier "com.pier.app"
└── MACOS_BUILD_AND_PERMISSIONS.md
```

---

## 3. Development & Verification Commands

```bash
# Install frontend dependencies
pnpm install --frozen-lockfile

# Type-check & build frontend bundle
pnpm run build

# Run Rust backend unit tests (36 tests)
cargo test --manifest-path src-tauri/Cargo.toml

# Launch desktop app in dev mode
pnpm tauri dev

# Build Universal macOS .app bundle (Apple Silicon + Intel)
./node_modules/.bin/tauri build --target universal-apple-darwin --bundles app
```

Universal output bundle:
- `src-tauri/target/universal-apple-darwin/release/bundle/macos/Pier.app`

Verify both architectures are present:
```bash
lipo -archs "src-tauri/target/universal-apple-darwin/release/bundle/macos/Pier.app/Contents/MacOS/pier"
# Expected: x86_64 arm64
```

GitHub Actions (`macos-ci.yml`) automatically runs tests, builds the universal bundle, verifies `lipo -archs` and `codesign --verify --deep --strict`, and uploads **`Pier-macOS.zip`**.

---

## 4. Full Disk Access (FDA) Setup & Testing

Pier probes TCC-protected locations (`~/Library/Safari/Bookmarks.plist`, `~/Library/Mail`, `~/Library/Application Support/com.apple.TCC/TCC.db`) via `check_full_disk_access()`.

1. Launch **Pier** (or copy `Pier.app` to `/Applications/Pier.app`).
2. If **Full Disk Access recommended** appears, click **Open Settings** (opens `x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles`).
3. Toggle **Pier** ON in **System Settings → Privacy & Security → Full Disk Access** (during `pnpm tauri dev`, add your terminal app or `src-tauri/target/debug/pier`).
4. Return to Pier and click **Recheck**.

### Resetting TCC Permission for Testing
```bash
tccutil reset SystemPolicyAllFiles com.pier.app
```

---

## 5. Code Signing & DMG Notarization (Distribution)

Set your Apple Developer credentials before running `tauri build`:

```bash
export APPLE_SIGNING_IDENTITY="Developer ID Application: Your Name (TEAMID)"
export APPLE_ID="you@example.com"
export APPLE_PASSWORD="app-specific-password"
export APPLE_TEAM_ID="TEAMID"

./node_modules/.bin/tauri build --target universal-apple-darwin
```

### Manual Ad-Hoc Signing (Local / CI)
```bash
codesign --force --deep --sign - "src-tauri/target/universal-apple-darwin/release/bundle/macos/Pier.app"
codesign --verify --deep --strict "src-tauri/target/universal-apple-darwin/release/bundle/macos/Pier.app"
```

---

## 6. Security & Safety Notes
- All **Protected** path rules (`/System`, `/usr`, `/bin`, `/sbin`, `/Library/Apple`, Keychains, TCC databases, `.app` bundles, `.git` internals, `UF_RESTRICTED` SIP flags, and self-uninstall guards for `com.pier.app` / `com.harborpro.app`) are enforced **inside Rust**.
- **Permanent Delete** requires a valid, unexpired, single-use confirmation token generated by `preview_cleanup`.
- SQLite state lives at `~/Library/Application Support/com.pier.app/pier.sqlite` (audit batches & persisted `folder_sizes`). Thumbnail cache lives at `~/Library/Caches/com.pier.app/thumbs/`.
