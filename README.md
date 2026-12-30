<img src="assets/icon.svg" width="64" height="64" alt="Pier">

# Pier

A native **macOS Disk Cleaner & 1-to-1 Finder Alternative** built with **Tauri v2 (Rust)**, **React 19**, **TypeScript**, **Tailwind CSS v4**, **BoardUI (Light / Dark / System)**, and **Motion**.

- **Repository:** [https://github.com/AasishDairelSahayaGrinspan/harbor-pro](https://github.com/AasishDairelSahayaGrinspan/harbor-pro)
- **macOS build & permissions guide:** [MACOS_BUILD_AND_PERMISSIONS.md](MACOS_BUILD_AND_PERMISSIONS.md)

---

## Features

### 1-to-1 macOS Finder
- **All 4 macOS Finder views:** Icons (`⌘1`), virtualized List (`⌘2`), Miller Columns (`⌘3`), and Gallery (`⌘4`) with real native `.app` bundle icons, HEIC/PDF/video thumbnails (`sips` / `qlmanage`), and persistent SQLite folder sizes.
- **Tabs & Everyday Shortcuts:** Open/close tabs (`⌘T` / `⌘W`), `⌘A` Select All, `Enter` rename, `⌘C` / `⌘V` / `⌥⌘V` Copy/Paste/Move, `⇧⌘G` Go to Folder modal, 750ms type-ahead selection, auto-scroll list rows on arrow keys, and live **FSEvents** directory watching (`notify`).
- **Native macOS sidebar:** Favorites (*Recents, Applications, Desktop, Documents, Downloads, Home*), **Pier Tools** (*Disk Map, Smart Clean, Duplicates, App Manager*), Locations (mounted volumes with capacity bars & hover-to-scan/eject), all 7 Finder Tags, **Bin** (`pier://trash`) with live size badge, and Light/System/Dark theme switcher.
- **Drag-and-Drop & Archives:** Drag items onto folders, Path Bar segments, the opposite split pane, sidebar Favorites, or the Bin. Compress to `.zip` and extract `.zip`, `.tar`, `.tar.gz`, `.tgz`, `.tar.bz2`, and `.tar.xz` archives right from the context menu.
- **Unified toolbar & chrome:** Per-tab Back/Forward history (`⌘[` / `⌘]`), Sort & View Options menu, Action (`⋯`) menu, Preview Pane (`⇧⌘P`) with live async folder sizing, Dual-Pane split mode, clickable Path Bar, Status Bar with Icon Size slider, and plain-English SearchField (`"pdfs from last week over 5 mb"`, `"from slack"`) with **This Folder | Subfolders** recursive search toggle and removable filter chips.
- **Power tools:** Right-click Context Menu, inline/modal Rename (`⌘R` / `Enter`), Finder-style Duplicate (`⌘D`), Batch Rename Drawer (regex w/ case-insensitive, sequential w/ start & padding, case, affix + live dry-run preview), Get Info Inspector (`⌘I`) with live async folder sizing, Quick Look (`Space`), macOS Finder Tags, and Command Palette (`⌘K`).

### Disk Cleaner, App Manager & Native Rust Engine
- **Universal macOS Binary:** Built for both Apple Silicon (`arm64`) and Intel (`x86_64`) via `universal-apple-darwin` in GitHub Actions CI (`Pier-macOS.zip`).
- **Parallel Disk Scanner:** `jwalk` + `rayon`, hardlink deduplication by `(dev, ino)`, APFS allocated vs. logical sizes (`st_blocks * 512`), APFS `/` firmlink double-count protection, pause/resume/cancel, SQLite `folder_sizes` persistence, and interactive treemap.
- **Risk-Tiered Smart Clean:** `Safe` (caches, logs, Xcode `DerivedData` / Simulators, `node_modules`, Cargo `target/`, `.next`, `.gradle`, `.venv`), `Review` (old Downloads, `.dmg`/`.pkg`/`.iso`, large videos >500 MB, iOS backups, Docker images), `Protected` (hard-blocked macOS system paths, SIP, `.app` bundles, Keychain, TCC, `.git`), per-group Select/Deselect All, row Quick Look & Open in Finder, plus **Custom Cleanup Rules** glob UI.
- **App Manager & Disk Images:** Browse `/Applications` and `~/Applications` with real icons and sizes, mount/unmount `.dmg`/`.iso` images (`⌘E`), install `.dmg`/`.app`/`.pkg` apps, and cleanly uninstall apps with `~/Library` leftover discovery.
- **3-Stage Exact Duplicate Finder:** Byte-size grouping → partial **BLAKE3** (head/mid/tail 16 KB) → full streaming **BLAKE3**, with mid-scan **Cancel**, row Quick Look & Open in Finder, and smart selection keeping at least one copy.
- **Bin View & Safe Deletion:** Browse `pier://trash` (`~/.Trash`) with **Put Back** and **Empty Bin…**, plus SQLite audit log (`com.pier.app/pier.sqlite`), 1-click **Restore** (`⌘Z`), single-use confirmation token enforcement for **Permanent Delete**, and open-handle checks (`lsof`).

---

## Tech Stack

- **Backend:** Tauri v2, Rust (`jwalk`, `rayon`, `blake3`, `notify`, `rusqlite`, `trash`, `xattr`, `plist`, `globset`, `regex`, `dashmap`, `libc`)
- **Frontend:** React 19, TypeScript, Vite 6, Tailwind CSS v4, Zustand (`persist`), `@tanstack/react-virtual`, `motion`
- **Design System:** Source-owned [BoardUI](https://www.boardui.com) components (`boardui.json`, semantic tokens only, Light/Dark/System `.dark` mode, composite typography, `DirectionProvider`, `ScrollFade`, `@remixicon/react`)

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
pnpm run build

# Build Universal macOS .app bundle (arm64 + x86_64)
rustup target add aarch64-apple-darwin x86_64-apple-darwin
./node_modules/.bin/tauri build --target universal-apple-darwin --bundles app
```

See [MACOS_BUILD_AND_PERMISSIONS.md](MACOS_BUILD_AND_PERMISSIONS.md) for Full Disk Access setup, ad-hoc/Developer ID signing, and `/Applications/Pier.app` installation details.

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `⌘1` / `⌘2` / `⌘3` / `⌘4` | Switch Icons / List / Columns / Gallery view |
| `⌘T` / `⌘W` | New Finder tab / Close tab |
| `⌘[` / `⌘]` | Navigate Back / Forward |
| `⌘↑` / `⌘↓` / `⌘O` | Parent folder / Open selected item |
| `⇧⌘G` | Go to Folder… |
| `⌘A` | Select All items in folder |
| `⌘C` / `⌘V` / `⌥⌘V` | Copy / Paste / Move items |
| `Space` | Toggle native macOS Quick Look |
| `⌘I` | Open Get Info Inspector Drawer |
| `⌘R` / `Enter` | Rename selected item |
| `⌘D` | Duplicate selected item(s) |
| `⌘E` | Eject currently browsed volume |
| `⇧⌘N` | Create New Folder |
| `⇧⌘.` | Show / Hide hidden files |
| `⇧⌘P` | Toggle Preview Pane (List & Icons views) |
| `⌥⌘C` / `⌥⌘T` | Copy Path / Open in Terminal |
| `⌘⌫` / `⌘Z` | Move to Bin / Undo last Bin batch |
| `⌘K` | Open Command Palette |
