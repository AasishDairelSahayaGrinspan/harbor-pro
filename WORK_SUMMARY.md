# Harbor Pro — Work Summary

Everything built, redesigned, fixed, animated, and shipped during this session for **Harbor Pro** — a native macOS Disk Cleaner & 1-to-1 Finder Alternative built with **Tauri v2 (Rust)**, **React 19**, **TypeScript**, **Tailwind CSS v4**, **BoardUI (Light Mode)**, and **Motion**.

---

## Tech Stack

- **Desktop & Native Core:** Tauri v2 (`src-tauri/`) with Rust (`jwalk`, `rayon`, `blake3`, `rusqlite` bundled SQLite, `trash`, `xattr`, `plist`, `globset`, `regex`, `dashmap`, `libc`)
- **Frontend:** React 19, TypeScript, Vite 6, Tailwind CSS v4, Zustand, `@tanstack/react-virtual`
- **Design System:** Source-owned [BoardUI](https://www.boardui.com) components (`boardui.json`, light-mode semantic tokens only, composite typography, `DirectionProvider`, `ScrollFade`, `@remixicon/react`)
- **Motion:** `motion` (`framer-motion` v12) wrapped in `<MotionConfig reducedMotion="user">`

---

## What Was Done (Chronological Breakdown)

### 1. Core Rust Backend & Tauri IPC Architecture
Built a full local Rust engine in `src-tauri/src/` keeping the entire file index in Rust memory and local SQLite (never shipping 1M raw nodes over IPC):
- **Parallel Disk Scanner (`src-tauri/src/scanner/mod.rs`):** Multi-threaded walk with `jwalk`, hardlink deduplication by `(dev, ino)`, APFS logical vs. allocated (`st_blocks * 512`) tracking, pause/resume/cancel controls, throttled `scan:progress` / `scan:complete` events, paginated tree queries, and treemap bucket rollups.
- **Risk-Tiered Cleanup Classifier (`src-tauri/src/cleaner/mod.rs`):** Classifies targets into `Safe` (caches, logs, Xcode `DerivedData` / Simulators, `node_modules`, Cargo `target/`, `.next`, `.gradle`, `.venv`), `Review` (old Downloads, `.dmg`/`.pkg`/`.iso`, large videos >500 MB, iOS backups, Docker images), and `Protected` (hard-blocked macOS system paths, SIP `UF_RESTRICTED`, `.app` bundles, Keychain, TCC, `.git`).
- **3-Stage Exact Duplicate Engine (`src-tauri/src/duplicates/mod.rs`):** Byte-size grouping → parallel partial **BLAKE3** (head/mid/tail 16 KB) → full streaming **BLAKE3**, plus smart selection strategies (`KeepNewest`, `KeepOldest`, `KeepShortestPath`) that hard-guarantee at least one copy stays unselected per group.
- **Safe Deletion, Trash & SQLite Audit Log (`src-tauri/src/executor/mod.rs`, `src-tauri/src/db.rs`):** Finder-compatible `MoveToTrash` (default) with 1-click `restore_from_trash`, single-use expiring confirmation tokens for `PermanentDelete`, open file handle checks (`lsof`), and persistent SQLite batch history.
- **macOS Native Bridge (`src-tauri/src/macos/mod.rs`):** Full Disk Access check & System Settings deep-link, Quick Look (`qlmanage`), Reveal in Finder, Open with default app, Open in Terminal, macOS Finder Tags (`com.apple.metadata:_kMDItemUserTags`), Download sources (`kMDItemWhereFroms`), Alias detection (`com.apple.FinderInfo`), and live mounted disk volumes (`statvfs`).
- **Finder Operations (`src-tauri/src/finder/mod.rs`):** Directory listing with plain-English query parsing (`"pdfs from last week over 5 mb"`, `"from slack"`), virtual `harbor://recents` and Spotlight-backed `harbor://tag/<color>` views, single rename, Finder-style duplication (`foo copy.ext`), batch rename (regex, sequential, case, affix) with dry-run conflict checks, move, create folder, and inline image/text file previews (`finder_read_preview`).

---

### 2. Full UI Revamp to BoardUI (Light Mode Only) & Bloat Removal
- Replaced the initial UI completely with **BoardUI** (`npx boardui@latest init` + source-owned components under `src/components/base/`, `src/components/application/`, `src/components/foundations/`).
- Stripped unused dependencies and workspaces (`echarts`, `recharts`, `lucide-react`, `@web-kits/audio`, `@floating-ui/dom`, sound engine, preview mock data, Snapshots & Settings workspaces, and Rust `snapshots/` + `image` dHash) for a clean, focused light-mode app.
- Enforced BoardUI design rules across every component: semantic color tokens only (zero raw Tailwind palette classes or hex literals), composite typography utilities, `cx()`, logical directional utilities (`ms`/`me`/`ps`/`pe`/`text-start`/`text-end`/`border-s`/`border-e`), `DirectionProvider locale="en-US"`, and `ScrollFade` + `useScrollFade` on every internal vertical scroll container.

---

### 3. 1-to-1 macOS Finder Redesign with Harbor Pro Features
Redesigned the application shell and Finder workspace to match macOS Sequoia/Sonoma light-mode Finder while embedding Harbor Pro's power features directly into the Finder chrome:
- **Full-Bleed Split Window (`src/App.tsx`):**
  - Left macOS Finder Sidebar with collapsible sections:
    - **Favorites:** Recents, Applications, Desktop, Documents, Downloads, Home
    - **Harbor Tools:** Disk Map (with live scan spinner), Smart Clean (with safe item counter), Duplicates
    - **Locations:** Mounted volumes with inline capacity bars and hover-to-scan button
    - **Tags:** All 7 macOS tag colors (Red, Orange, Yellow, Green, Blue, Purple, Gray)
    - **Full Disk Access** banner when FDA is not yet granted
- **Unified macOS Finder Toolbar (`src/components/finder/FinderPane.tsx`):**
  - Per-pane Back/Forward history (`⌘[` / `⌘]`), folder title + scanned folder size chip, 4-View Segmented Control (`⌘1`–`⌘4`), Sort & View Options `Dropdown`, Action (`⋯`) `Dropdown`, Preview Pane toggle (`⇧⌘P`), Dual-Pane toggle, and Plain-English `SearchField` with removable parsed filter chips.
- **All 4 macOS Finder Views (`src/components/finder/FinderViews.tsx`):**
  - **Icons View (`⌘1`):** Responsive grid controlled by the Status Bar Icon Size `Slider` (`40px`–`128px`), macOS blue filename pills, inline rename, and real folder size labels.
  - **List View (`⌘2`):** 60fps virtualized macOS table (**Name, Date Modified, Size, Kind**) with sortable column headers, zebra striping, Finder tag dots, and Safe/Protected micro-badges.
  - **Columns View (`⌘3`):** Horizontal Miller Columns with parent gray selection, active blue selection, and a live right-hand Preview/Information pane.
  - **Gallery View (`⌘4`):** Large centered image/code/icon hero preview stage, horizontal thumbnail filmstrip, and right-hand Preview/Information pane.
- **Authentic Finder Chrome & Tools:**
  - Vector macOS folders, special folder glyphs, folded-corner documents, and alias arrows (`src/components/finder/FinderFileIcon.tsx`).
  - Right-click `ContextMenu` (`src/components/finder/FinderContextMenu.tsx`) with Open, Quick Look, Get Info, Rename, Batch Rename, Duplicate, Copy Path, 7-color Tags submenu, Scan Folder in Disk Map, Open in Terminal, Reveal in macOS Finder, and Move to Bin.
  - Right-hand `FinderPreviewPane` (`src/components/finder/FinderPreviewPane.tsx`) with real image/text previews, macOS Information metadata table, and quick actions.
  - Clickable Bottom Path Bar and Status Bar (`N items, X GB available` + Icon Size slider).
  - Dual-Pane split mode, Batch Rename Drawer with live dry-run preview, Get Info Inspector Drawer (`⌘I`), `⌘K` Command Palette, and double-confirm Permanent Delete Modal.

---

### 4. Codebase-Wide Bug Fixes

#### Rust Backend Fixes
- **APFS `/` double-counting & cycles (`scanner/mod.rs`):** Skipped `/System/Volumes/Data`, `/Volumes`, and virtual system subvolumes when scanning `/`, added directory `(dev, ino)` deduplication, fixed `scan:progress` racing after `scan:complete`, and bounded cached scans in memory.
- **Smart Clean performance, ghost items & folder sizes (`cleaner/mod.rs`):** Replaced $O(N \cdot K)$ subtree `format!` checks with an $O(N)$ top-down traversal, filtered already-deleted items out of re-runs, fixed custom-rule fallthrough, made `is_protected_path` case-insensitive + canonicalization-aware, and fixed `preview_cleanup` reporting `64 B` directory inode sizes instead of real recursive directory sizes.
- **macOS APFS case-only renames, cross-volume moves & symlinks (`finder/mod.rs`):** Allowed same-inode case-only renames (`readme.md` → `README.md`) in both single rename and Batch Rename, added `EXDEV` cross-volume move fallback and self-nesting guards, preserved symlinks in `duplicate_items`, cached query regexes with `OnceLock`, and normalized trailing slashes for scan size lookups.
- **Trash restore, DB lookup & Quick Look toggle (`executor/mod.rs`, `db.rs`, `macos/mod.rs`):** Resolved collision-renamed files in `~/.Trash`, used `symlink_metadata` for `PermanentDelete`, marked batches restored only when all non-error items succeed, replaced `get_audit_batch` 200-row scan with a direct `WHERE id = ?1` SQL query, and made `Space` toggle Quick Look off when pressed on the same open file.

#### Frontend Fixes
- Replaced unsupported WKWebView `window.prompt()` calls with BoardUI `<Modal>` dialogs for **New Folder** and **Rename** (plus inline editing in List/Icons views).
- Added `finderRefreshNonce` / `bumpFinderRefresh()` so renames, duplicates, moves, deletes, tag edits, and finished scans refresh open Finder panes immediately.
- Fixed Columns View sub-column selection so Preview Pane, Quick Look, Get Info, Rename, Duplicate, and Move to Bin work on items selected in any column.
- Fixed React 19 StrictMode history updater bug with atomic `navState`, synced sidebar active highlights via `syncFinderPath`, resolved `~` startup race with `homeReady`, and cleared stale selection on folder navigation.
- Fixed `DuplicatesWorkspace` stale summary totals after trashing copies, added error handling for cleanup previews and Trash restore failures, replaced raw `<select>` elements with BoardUI `<Select>`, and removed all raw color classes/hex literals.

---

### 5. Smooth macOS-Calibrated Animations
Added GPU-composited, reduced-motion-aware animations across the app (`src/lib/motion.tsx`):
- **Sidebar & Workspaces:** Shared-element spring active pill (`layoutId="finder-sidebar-pill"`), collapsible sidebar sections with rotating chevrons, animated volume capacity bars, and clean workspace transitions.
- **Finder:** Directional folder-title transitions on Back/Forward navigation, spring-animated filter chips, smooth 4-view crossfades, spring slide-ins for the Preview Pane (`⇧⌘P`), Dual Pane, and Miller Columns, staggered hover-lifting icon tiles, crossfading Gallery hero previews with a gliding filmstrip ring (`layoutId="gallery-filmstrip-active"`), and smooth Path Bar / Status Bar toggles.
- **Harbor Tools & Inspector:** Treemap drill-down zoom transitions, rolling `AnimatedCount` / `AnimatedBytes` counters during scans and cleanup staging, subtle horizontal error-shake on Protected locks, animated duplicate card removal, and spring tag pills in Get Info.

---

### 6. Verification, Release Build & macOS Installation
- **Rust Unit Tests:** `cargo test --manifest-path src-tauri/Cargo.toml` — **7 passed, 0 failed, 0 warnings** (including tests for case-only rename, case-insensitive protected blocking, real directory dry-run sizing, hardlink deduplication, BLAKE3 duplicates + keep-one invariant, protected deletion rejection, and batch rename collisions).
- **TypeScript & Frontend Build:** `./node_modules/.bin/tsc --noEmit && pnpm build` — **0 errors, 0 CSS warnings**.
- **Release Bundle & Install:** Built with `./node_modules/.bin/tauri build --bundles app` (`15.39 MiB` / `16M` `x86_64`), installed cleanly to `/Applications/Harbor Pro.app`, ad-hoc signed (`codesign --force --deep --sign -`), and verified with `codesign --verify --deep --strict`.

---

## Project Structure

```text
├── shared/
│   └── types.ts                         # Shared TS ↔ Rust IPC contract
├── src/
│   ├── main.tsx                         # MotionConfig + DirectionProvider root
│   ├── App.tsx                          # 1-to-1 macOS Finder sidebar & shell
│   ├── store/useHarborStore.ts          # Zustand global state
│   ├── lib/
│   │   ├── tauri.ts                     # Typed Tauri invoke & event wrappers
│   │   ├── format.ts                    # Byte/date/path/tag formatters
│   │   └── motion.tsx                   # Shared springs & animated counters
│   ├── components/
│   │   ├── finder/                      # FinderFileIcon, ContextMenu, PreviewPane, Views, Pane
│   │   ├── shell/                       # AppCommandPalette, InspectorDrawer, PermanentDeleteModal
│   │   ├── base/                        # Installed BoardUI primitives
│   │   ├── application/                 # Installed BoardUI dashboard cards
│   │   └── foundations/                 # DirectionProvider, ScrollFade, icons
│   └── workspaces/                      # Finder, DiskMap, SmartClean, Duplicates
└── src-tauri/src/
    ├── lib.rs                           # Tauri builder & unit test suite
    ├── commands.rs                      # 30 registered Tauri IPC commands
    ├── models.rs                        # Serde data structures
    ├── db.rs                            # SQLite audit log
    ├── scanner/mod.rs                   # Parallel APFS/hardlink disk scanner
    ├── cleaner/mod.rs                   # Risk classifier & dry-run engine
    ├── duplicates/mod.rs                # 3-stage BLAKE3 duplicate finder
    ├── executor/mod.rs                  # Safe Trash, Permanent Delete & Undo
    ├── finder/mod.rs                    # Finder directory, search, rename, preview
    └── macos/mod.rs                     # FDA, Quick Look, Tags, Volumes, Terminal
```

---

## Finder Keyboard Shortcuts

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
