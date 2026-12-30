import { create } from "zustand";
import { persist } from "zustand/middleware";
import type {
  CleanupBatch,
  CleanupReport,
  CustomCleanupRule,
  DryRunSummary,
  DuplicateProgressEvent,
  DuplicateScanResult,
  FinderEntry,
  FinderViewMode,
  PermissionStatus,
  ScanProgressEvent,
  ThemeMode,
  TrashInfo,
  TreemapPayload,
  VolumeInfo,
  WorkspaceId,
} from "@shared/types";

export interface FinderClipboard {
  paths: string[];
  mode: "copy" | "cut";
}

interface HarborState {
  workspace: WorkspaceId;
  homeDir: string;
  homeReady: boolean;

  themeMode: ThemeMode;
  volumes: VolumeInfo[];
  permissions: PermissionStatus | null;
  trashInfo: TrashInfo | null;

  scanJobId: string | null;
  activeScanId: string | null;
  scanTarget: string;
  isScanning: boolean;
  isScanPaused: boolean;
  scanProgress: ScanProgressEvent | null;
  treemap: TreemapPayload | null;
  cleanupReport: CleanupReport | null;
  stagedItemIds: Set<string>;
  customCleanupRules: CustomCleanupRule[];

  isScanningDuplicates: boolean;
  dupJobId: string | null;
  dupProgress: DuplicateProgressEvent | null;
  dupResult: DuplicateScanResult | null;

  auditHistory: CleanupBatch[];
  lastTrashBatchId: string | null;

  // 1-to-1 macOS Finder state
  finderPath: string;
  finderNavNonce: number;
  finderRefreshNonce: number;
  finderViewMode: FinderViewMode;
  finderShowHidden: boolean;
  finderShowPathBar: boolean;
  finderShowStatusBar: boolean;
  finderIconSize: number;
  finderDualPane: boolean;
  finderClipboard: FinderClipboard | null;
  recentFinderPaths: string[];

  commandPaletteOpen: boolean;
  inspectorEntry: FinderEntry | null;
  permanentDeleteOpen: boolean;
  permanentDeleteSummary: DryRunSummary | null;
  permanentDeletePayload: Array<{
    id: string;
    path: string;
    riskTier: "safe" | "review" | "protected";
    sizeBytes: number;
  }>;
  appInstallPath: string | null;
  appUninstallPath: string | null;

  setWorkspace: (w: WorkspaceId) => void;
  setThemeMode: (mode: ThemeMode) => void;
  setHomeDir: (dir: string) => void;
  setVolumes: (v: VolumeInfo[]) => void;
  setPermissions: (p: PermissionStatus) => void;
  setTrashInfo: (t: TrashInfo | null) => void;
  setScanTarget: (p: string) => void;
  setScanState: (partial: Partial<HarborState>) => void;
  setStagedItemIds: (ids: Set<string>) => void;
  toggleStagedItem: (id: string) => void;
  addCustomCleanupRule: (rule: CustomCleanupRule) => void;
  toggleCustomCleanupRule: (id: string) => void;
  removeCustomCleanupRule: (id: string) => void;
  setFinderPath: (p: string) => void;
  syncFinderPath: (p: string) => void;
  navigateFinder: (p: string) => void;
  bumpFinderRefresh: () => void;
  setFinderViewMode: (m: FinderViewMode) => void;
  setFinderShowHidden: (v: boolean) => void;
  setFinderShowPathBar: (v: boolean) => void;
  setFinderShowStatusBar: (v: boolean) => void;
  setFinderIconSize: (px: number) => void;
  setFinderDualPane: (v: boolean) => void;
  setFinderClipboard: (c: FinderClipboard | null) => void;
  recordRecentFinderPath: (p: string) => void;
  clearRecentFinderPaths: () => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setInspectorEntry: (entry: FinderEntry | null) => void;
  openPermanentDelete: (
    summary: DryRunSummary,
    items: Array<{ id: string; path: string; riskTier: "safe" | "review" | "protected"; sizeBytes: number }>,
  ) => void;
  closePermanentDelete: () => void;
  openAppInstall: (path: string) => void;
  closeAppInstall: () => void;
  openAppUninstall: (path: string) => void;
  closeAppUninstall: () => void;
}

function appendRecentPath(prev: string[], raw: string): string[] {
  const p = raw.trim();
  if (!p || p === "~" || p === "/" || p.startsWith("pier://") || p.startsWith("harbor://")) {
    return prev;
  }
  const normalized = p.length > 1 ? p.replace(/\/+$/, "") : p;
  if (prev[0] === normalized) return prev;
  return [normalized, ...prev.filter((item) => item !== normalized)].slice(0, 8);
}

export const useHarborStore = create<HarborState>()(
  persist(
    (set) => ({
      workspace: "finder",
      homeDir: "~",
      homeReady: false,

      themeMode: "system",
      volumes: [],
      permissions: null,
      trashInfo: null,

      scanJobId: null,
      activeScanId: null,
      scanTarget: "~",
      isScanning: false,
      isScanPaused: false,
      scanProgress: null,
      treemap: null,
      cleanupReport: null,
      stagedItemIds: new Set(),
      customCleanupRules: [],

      isScanningDuplicates: false,
      dupJobId: null,
      dupProgress: null,
      dupResult: null,

      auditHistory: [],
      lastTrashBatchId: null,

      finderPath: "~",
      finderNavNonce: 0,
      finderRefreshNonce: 0,
      finderViewMode: "list",
      finderShowHidden: false,
      finderShowPathBar: true,
      finderShowStatusBar: true,
      finderIconSize: 64,
      finderDualPane: false,
      finderClipboard: null,
      recentFinderPaths: [],

      commandPaletteOpen: false,
      inspectorEntry: null,
      permanentDeleteOpen: false,
      permanentDeleteSummary: null,
      permanentDeletePayload: [],
      appInstallPath: null,
      appUninstallPath: null,

      setWorkspace: (w) => set({ workspace: w }),
      setThemeMode: (mode) => set({ themeMode: mode }),
      setHomeDir: (dir) =>
        set((s) => {
          const base = dir.replace(/\/+$/, "");
          const expand = (p: string) =>
            p === "~" ? dir : p.startsWith("~/") ? `${base}${p.slice(1)}` : p;
          const nextFinderPath = expand(s.finderPath);
          const nextRecent: string[] = [];
          const seen = new Set<string>();
          for (const raw of s.recentFinderPaths) {
            const expanded = expand(raw);
            if (!expanded || expanded === "~" || expanded === "/") continue;
            const norm = expanded.length > 1 ? expanded.replace(/\/+$/, "") : expanded;
            if (!seen.has(norm)) {
              seen.add(norm);
              nextRecent.push(norm);
            }
            if (nextRecent.length >= 8) break;
          }
          return {
            homeDir: dir,
            homeReady: true,
            scanTarget: expand(s.scanTarget),
            finderPath: nextFinderPath,
            recentFinderPaths: nextRecent,
            finderNavNonce:
              nextFinderPath !== s.finderPath ? s.finderNavNonce + 1 : s.finderNavNonce,
          };
        }),
      setVolumes: (v) => set({ volumes: v }),
      setPermissions: (p) => set({ permissions: p }),
      setTrashInfo: (t) => set({ trashInfo: t }),
      setScanTarget: (p) => set({ scanTarget: p }),
      setScanState: (partial) => set(partial),
      setStagedItemIds: (ids) => set({ stagedItemIds: ids }),
      toggleStagedItem: (id) =>
        set((s) => {
          const next = new Set(s.stagedItemIds);
          if (next.has(id)) next.delete(id);
          else next.add(id);
          return { stagedItemIds: next };
        }),
      addCustomCleanupRule: (rule) =>
        set((s) => ({ customCleanupRules: [...s.customCleanupRules, rule] })),
      toggleCustomCleanupRule: (id) =>
        set((s) => ({
          customCleanupRules: s.customCleanupRules.map((r) =>
            r.id === id ? { ...r, enabled: !r.enabled } : r,
          ),
        })),
      removeCustomCleanupRule: (id) =>
        set((s) => ({
          customCleanupRules: s.customCleanupRules.filter((r) => r.id !== id),
        })),
      setFinderPath: (p) =>
        set((s) => ({
          finderPath: p,
          finderNavNonce: s.finderNavNonce + 1,
          recentFinderPaths: appendRecentPath(s.recentFinderPaths, p),
        })),
      syncFinderPath: (p) => set({ finderPath: p }),
      navigateFinder: (p) =>
        set((s) => ({
          workspace: "finder",
          finderPath: p,
          finderNavNonce: s.finderNavNonce + 1,
          recentFinderPaths: appendRecentPath(s.recentFinderPaths, p),
        })),
      bumpFinderRefresh: () =>
        set((s) => ({ finderRefreshNonce: s.finderRefreshNonce + 1 })),
      setFinderViewMode: (m) => set({ finderViewMode: m }),
      setFinderShowHidden: (v) => set({ finderShowHidden: v }),
      setFinderShowPathBar: (v) => set({ finderShowPathBar: v }),
      setFinderShowStatusBar: (v) => set({ finderShowStatusBar: v }),
      setFinderIconSize: (px) =>
        set({
          finderIconSize: Math.max(
            40,
            Math.min(128, Number.isFinite(px) ? Math.round(px) : 64),
          ),
        }),
      setFinderDualPane: (v) => set({ finderDualPane: v }),
      setFinderClipboard: (c) => set({ finderClipboard: c }),
      recordRecentFinderPath: (p) =>
        set((s) => {
          const next = appendRecentPath(s.recentFinderPaths, p);
          return next === s.recentFinderPaths ? s : { recentFinderPaths: next };
        }),
      clearRecentFinderPaths: () => set({ recentFinderPaths: [] }),
      setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
      setInspectorEntry: (entry) => set({ inspectorEntry: entry }),
      openPermanentDelete: (summary, items) =>
        set({
          permanentDeleteOpen: true,
          permanentDeleteSummary: summary,
          permanentDeletePayload: items,
        }),
      closePermanentDelete: () =>
        set({
          permanentDeleteOpen: false,
          permanentDeleteSummary: null,
          permanentDeletePayload: [],
        }),
      openAppInstall: (path) => set({ appInstallPath: path }),
      closeAppInstall: () => set({ appInstallPath: null }),
      openAppUninstall: (path) => set({ appUninstallPath: path }),
      closeAppUninstall: () => set({ appUninstallPath: null }),
    }),
    {
      name: "pier-prefs-v1",
      partialize: (state) => ({
        finderViewMode: state.finderViewMode,
        finderShowHidden: state.finderShowHidden,
        finderShowPathBar: state.finderShowPathBar,
        finderShowStatusBar: state.finderShowStatusBar,
        finderIconSize: state.finderIconSize,
        finderDualPane: state.finderDualPane,
        themeMode: state.themeMode,
        customCleanupRules: state.customCleanupRules,
        recentFinderPaths: state.recentFinderPaths,
      }),
    },
  ),
);
