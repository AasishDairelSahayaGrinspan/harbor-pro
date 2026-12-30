# Harbor Pro — macOS Build, Permissions & Notarization Guide

## 1. Prerequisites
- **macOS 13+** (Ventura, Sonoma, Sequoia, or later; Apple Silicon `aarch64-apple-darwin` or Intel `x86_64-apple-darwin`)
- **Xcode Command Line Tools:** `xcode-select --install` (full Xcode recommended for code signing & notarization)
- **Rust toolchain (stable):** `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`
- **Node.js 20+ & pnpm 10+:** `corepack enable && corepack prepare pnpm@latest --activate`

---

## 2. Project Architecture Tree

```
file-exp/
├── shared/
│   └── types.ts                     # Single TypeScript IPC contract
├── src/
│   ├── components/
│   │   ├── evilcharts/              # Installed @evilcharts (Recharts SVG + ECharts Canvas)
│   │   ├── motion/                  # Installed @beui MIT motion primitives
│   │   ├── originkit/               # Free OriginKit Canvas/WebGL2/SVG sources
│   │   ├── shell/                   # FdaBanner, CommandPalette, InspectorDrawer, PermanentDeleteModal
│   │   ├── transitions/             # Typed wrappers for Transitions.dev recipes
│   │   └── ui/sound.tsx             # Installed @kobra/sound Web Audio engine
│   ├── lib/
│   │   ├── format.ts                # Byte, duration, relative date & Finder tag helpers
│   │   ├── harbor-sound.ts          # Imperative Kobra-synced sound cue helper
│   │   ├── preview-data.ts          # Browser-only read-only preview dataset
│   │   ├── tauri.ts                 # Typed Tauri v2 invoke/listen wrappers
│   │   └── utils.ts                 # Tailwind cn() helper
│   ├── store/useHarborStore.ts      # Zustand application state
│   ├── styles/transitions.css       # Verbatim Transitions.dev tokens & reduced-motion guards
│   ├── workspaces/                  # DiskMap, SmartClean, Duplicates, Finder, Snapshots, Settings
│   ├── App.tsx                      # Titlebar, sidebar, PreviewRail, global shortcuts
│   ├── index.css                    # Tailwind v4 + theme tokens + Kobra & Transitions CSS
│   └── main.tsx                     # Entry point
├── src-tauri/
│   ├── capabilities/default.json    # Tauri v2 permissions
│   ├── icons/                       # RGBA PNGs + icon.icns
│   ├── src/
│   │   ├── cleaner/mod.rs           # Protected guard, Safe/Review classifier, Git hygiene, Dry-run
│   │   ├── commands.rs              # Tauri IPC command registry & AppState
│   │   ├── db.rs                    # Bundled SQLite (audit batches, snapshots, daily churn)
│   │   ├── duplicates/mod.rs        # 3-stage BLAKE3 + perceptual dHash + Keep>=1 invariant
│   │   ├── executor/mod.rs          # Trash / double-token Permanent Delete + restore_from_trash
│   │   ├── finder/mod.rs            # Directory listing, NL query parser, batch rename, move/create
│   │   ├── macos/mod.rs             # FDA probe, Quick Look, Finder tags xattr, statvfs volumes
│   │   ├── models.rs                # Serde camelCase structs matching shared/types.ts
│   │   ├── scanner/mod.rs           # Parallel jwalk scanner, (dev,ino) hardlink dedup, treemap
│   │   ├── snapshots/mod.rs         # Snapshot save & diff ("What Ate My Disk?")
│   │   ├── lib.rs                   # App builder + 6 unit tests
│   │   └── main.rs                  # Binary entrypoint
│   ├── Cargo.toml
│   └── tauri.conf.json
├── SOURCE_MANIFEST.md
└── MACOS_BUILD_AND_PERMISSIONS.md
```

---

## 3. Development & Verification Commands

```bash
# Install frontend dependencies
pnpm install

# Type-check & build frontend bundle
pnpm exec tsc --noEmit
pnpm run build

# Run Rust backend unit tests (6 suites: protected guard, hardlink dedup, BLAKE3, executor, snapshots, batch rename)
cargo test --manifest-path src-tauri/Cargo.toml

# Launch desktop app in dev mode (hot-reloads React + compiles Rust)
pnpm tauri dev

# Build production macOS .app + .dmg installer
pnpm tauri build
```

Output bundles are written to:
- `src-tauri/target/release/bundle/macos/Harbor Pro.app`
- `src-tauri/target/release/bundle/dmg/Harbor Pro_1.0.0_<arch>.dmg`

---

## 4. Full Disk Access (FDA) Setup & Testing

Harbor Pro probes TCC-protected locations (`~/Library/Safari/Bookmarks.plist`, `~/Library/Mail`, `~/Library/Application Support/com.apple.TCC/TCC.db`) via `check_full_disk_access()`.

1. Launch **Harbor Pro** (or dev binary).
2. If the amber **Full Disk Access recommended** banner appears, click **Open Settings** (launches `x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles`).
3. Toggle **Harbor Pro** ON in **System Settings → Privacy & Security → Full Disk Access** (during `pnpm tauri dev`, add your terminal app or `src-tauri/target/debug/harbor-pro`).
4. Return to Harbor Pro and click **Recheck**.

### Resetting TCC Permission for Testing
```bash
tccutil reset SystemPolicyAllFiles com.harborpro.app
```

---

## 5. Code Signing & DMG Notarization (Distribution)

Set your Apple Developer credentials before running `pnpm tauri build`:

```bash
export APPLE_SIGNING_IDENTITY="Developer ID Application: Your Name (TEAMID)"
export APPLE_ID="you@example.com"
export APPLE_PASSWORD="app-specific-password"
export APPLE_TEAM_ID="TEAMID"

# Build signed & notarized universal or native DMG
pnpm tauri build --target aarch64-apple-darwin
# Or universal binary (requires both rustup targets installed):
# rustup target add aarch64-apple-darwin x86_64-apple-darwin
# pnpm tauri build --target universal-apple-darwin
```

### Manual Notarization Check (if signing separately)
```bash
codesign --force --deep --options runtime --timestamp \
  --sign "$APPLE_SIGNING_IDENTITY" \
  "src-tauri/target/release/bundle/macos/Harbor Pro.app"

xcrun notarytool submit \
  "src-tauri/target/release/bundle/dmg/Harbor Pro_1.0.0_aarch64.dmg" \
  --apple-id "$APPLE_ID" --password "$APPLE_PASSWORD" --team-id "$APPLE_TEAM_ID" --wait

xcrun stapler staple "src-tauri/target/release/bundle/dmg/Harbor Pro_1.0.0_aarch64.dmg"
spctl --assess --verbose --type open --context context:primary-signature \
  "src-tauri/target/release/bundle/dmg/Harbor Pro_1.0.0_aarch64.dmg"
```

---

## 6. Security & Safety Notes
- All **Protected** path rules (`/System`, `/usr`, `/bin`, `/sbin`, `/Library/Apple`, Keychains, TCC databases, `.app` bundles, `.git` internals, and `UF_RESTRICTED` SIP flags) are enforced **inside Rust** (`cleaner::is_protected_path` and `executor::execute_cleanup`), never only in the UI.
- **Permanent Delete** requires a valid, unexpired, single-use confirmation token generated by `preview_cleanup`.
- File trees are kept in Rust memory + SQLite (`~/Library/Application Support/com.harborpro.app/harbor_pro.sqlite`) and served via paginated slices and aggregated treemap rollups so 1M+ file indexes never saturate Tauri IPC.
