<img src="assets/icon.svg" width="64" height="64" alt="Harbor Pro">

# Harbor Pro

A native **macOS Disk Cleaner & 1-to-1 Finder Alternative** built with **Tauri v2 (Rust)**, **React 19**, **TypeScript**, **Tailwind CSS v4**, **BoardUI (Light Mode)**, and **Motion**.

- **Repository:** [https://github.com/AasishDairelSahayaGrinspan/harbor-pro](https://github.com/AasishDairelSahayaGrinspan/harbor-pro)
- **Detailed session changelog:** [WORK_SUMMARY.md](WORK_SUMMARY.md)
- **macOS build & permissions guide:** [MACOS_BUILD_AND_PERMISSIONS.md](MACOS_BUILD_AND_PERMISSIONS.md)

---

## Features

### 1-to-1 macOS Finder (Light Mode)
- **All 4 macOS Finder views:** Icons (`⌘1`), virtualized List (`⌘2`), Miller Columns (`⌘3`), and Gallery (`⌘4`) with real recursive folder sizes from parallel scans.
- **Native macOS sidebar:** Favorites (*Recents, Applications, Desktop, Documents, Downloads, Home*), Harbor Tools (*Disk Map, Smart Clean, Duplicates*), Locations (mounted volumes with capacity bars & hover-to-scan), and all 7 Finder Tags.
- **Unified toolbar & chrome:** Per-pane Back/Forward history (`⌘[` / `⌘]`), Sort & View Options menu, Action (`⋯`) menu, Preview Pane (`⇧⌘P`), Dual-Pane split mode, clickable Path Bar, Status Bar with Icon Size slider, and plain-English SearchField (`"pdfs from last week over 5 mb"`, `"from slack"`) with removable filter chips.
- **Power tools:** Right-click Context Menu, inline/modal Rename (`⌘R`), Finder-style Duplicate (`⌘D`), Batch Rename Drawer (regex/sequential/case/affix with live dry-run preview), Get Info Inspector (`⌘I`), Quick Look (`Space`), macOS Finder Tags, and Command Palette (`⌘K`).

### Disk Cleaner & Native Rust Engine
- **Parallel Disk Scanner:** `jwalk` + `rayon`, hardlink deduplication by `(dev, ino)`, APFS allocated vs. logical sizes (`st_blocks * 512`), APFS `/` firmlink double-count protection, pause/resume/cancel, and interactive treemap.
- **Risk-Tiered Smart Clean:** `Safe` (caches, logs, Xcode `DerivedData` / Simulators, `node_modules`, Cargo `target/`, `.next`, `.gradle`, `.venv`), `Review` (old Downloads, `.dmg`/`.pkg`/`.iso`, large videos >500 MB, iOS backups, Docker images), and `Protected` (hard-blocked macOS system paths, SIP, `.app` bundles, Keychain, TCC, `.git`).
- **3-Stage Exact Duplicate Finder:** Byte-size grouping → partial **BLAKE3** (head/mid/tail 16 KB) → full streaming **BLAKE3**, with smart selection that guarantees at least one copy always stays kept.
- **Safe Deletion & SQLite Audit Log:** Finder-compatible **Move to Bin** (default) with 1-click **Restore** (`⌘Z`), plus single-use confirmation token enforcement for **Permanent Delete** and open-handle checks (`lsof`).

### Smooth macOS-Calibrated Animations
- Shared springs and easing presets (`src/lib/motion.tsx`) wrapped in `<MotionConfig reducedMotion="user">`.
- Shared-element spring active pill in the sidebar and Gallery filmstrip, collapsible sections, directional folder title transitions, spring slide-ins for Preview/Dual/Miller panes, staggered icon tiles, treemap zoom transitions, rolling `AnimatedCount` / `AnimatedBytes` counters, and error-shake feedback on Protected locks.

---

## Tech Stack

- **Backend:** Tauri v2, Rust (`jwalk`, `rayon`, `blake3`, `rusqlite`, `trash`, `xattr`, `plist`, `globset`, `regex`, `dashmap`, `libc`)
- **Frontend:** React 19, TypeScript, Vite 6, Tailwind CSS v4, Zustand, `@tanstack/react-virtual`, `motion`
- **Design System:** Source-owned [BoardUI](https://www.boardui.com) components (`boardui.json`, semantic tokens only, composite typography, `DirectionProvider`, `ScrollFade`, `@remixicon/react`)

---

## Getting Started

```bash
# Clone the repository
git clone https://github.com/AasishDairelSahayaGrinspan/harbor-pro.git
cd harbor-pro

# Install dependencies
pnpm install

# Run Rust tests
cargo test --manifest-path src-tauri/Cargo.toml

# Typecheck & build frontend
pnpm typecheck && pnpm build

# Build macOS .app bundle
./node_modules/.bin/tauri build --bundles app
```

See [MACOS_BUILD_AND_PERMISSIONS.md](MACOS_BUILD_AND_PERMISSIONS.md) for Full Disk Access setup, ad-hoc signing, and `/Applications/Harbor Pro.app` installation details.

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `⌘1` / `⌘2` / `⌘3` / `⌘4` | Switch Icons / List / Columns / Gallery view |
| `⌘[` / `⌘]` | Navigate Back / Forward |
| `⌘↑` / `⌘↓` / `⌘O` | Parent folder / Open selected item |
| `Space` | Toggle native macOS Quick Look |
| `⌘I` | Open Get Info Inspector Drawer |
| `⌘R` | Rename selected item |
| `⌘D` | Duplicate selected item(s) |
| `⇧⌘N` | Create New Folder |
| `⇧⌘.` | Show / Hide hidden files |
| `⇧⌘P` | Toggle Preview Pane (List & Icons views) |
| `⌥⌘C` / `⌥⌘T` | Copy Path / Open in Terminal |
| `⌘⌫` / `⌘Z` | Move to Bin / Undo last Bin batch |
| `⌘K` | Open Command Palette |
