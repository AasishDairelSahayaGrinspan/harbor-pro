import { create } from "zustand";
import type {
  CleanupBatch,
  CleanupReport,
  DryRunSummary,
  DuplicateProgressEvent,
  DuplicateScanResult,
  FinderEntry,
  FinderViewMode,
  PermissionStatus,
  ScanProgressEvent,
  TreemapPayload,
  VolumeInfo,
  WorkspaceId,
} from "@shared/types";

interface HarborState {
  workspace: WorkspaceId;
  homeDir: string;
  homeReady: boolean;

  volumes: VolumeInfo[];
  permissions: PermissionStatus | null;

  scanJobId: string | null;
  activeScanId: string | null;
  scanTarget: string;
  isScanning: boolean;
  isScanPaused: boolean;
  scanProgress: ScanProgressEvent | null;
  treemap: TreemapPayload | null;
  cleanupReport: CleanupReport | null;
  stagedItemIds: Set<string>;

  isScanningDuplicates: boolean;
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
  setHomeDir: (dir: string) => void;
  setVolumes: (v: VolumeInfo[]) => void;
  setPermissions: (p: PermissionStatus) => void;
  setScanTarget: (p: string) => void;
  setScanState: (partial: Partial<HarborState>) => void;
  setStagedItemIds: (ids: Set<string>) => void;
  toggleStagedItem: (id: string) => void;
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

export const useHarborStore = create<HarborState>((set) => ({
  workspace: "finder",
  homeDir: "~",
  homeReady: false,

  volumes: [],
  permissions: null,

  scanJobId: null,
  activeScanId: null,
  scanTarget: "~",
  isScanning: false,
  isScanPaused: false,
  scanProgress: null,
  treemap: null,
  cleanupReport: null,
  stagedItemIds: new Set(),

  isScanningDuplicates: false,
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

  commandPaletteOpen: false,
  inspectorEntry: null,
  permanentDeleteOpen: false,
  permanentDeleteSummary: null,
  permanentDeletePayload: [],
  appInstallPath: null,
  appUninstallPath: null,

  setWorkspace: (w) => set({ workspace: w }),
  setHomeDir: (dir) =>
    set((s) => ({
      homeDir: dir,
      homeReady: true,
      scanTarget: s.scanTarget === "~" ? dir : s.scanTarget,
      finderPath: s.finderPath === "~" ? dir : s.finderPath,
      finderNavNonce: s.finderPath === "~" ? s.finderNavNonce + 1 : s.finderNavNonce,
    })),
  setVolumes: (v) => set({ volumes: v }),
  setPermissions: (p) => set({ permissions: p }),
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
  setFinderPath: (p) =>
    set((s) => ({
      finderPath: p,
      finderNavNonce: s.finderNavNonce + 1,
    })),
  syncFinderPath: (p) => set({ finderPath: p }),
  navigateFinder: (p) =>
    set((s) => ({
      workspace: "finder",
      finderPath: p,
      finderNavNonce: s.finderNavNonce + 1,
    })),
  bumpFinderRefresh: () =>
    set((s) => ({ finderRefreshNonce: s.finderRefreshNonce + 1 })),
  setFinderViewMode: (m) => set({ finderViewMode: m }),
  setFinderShowHidden: (v) => set({ finderShowHidden: v }),
  setFinderShowPathBar: (v) => set({ finderShowPathBar: v }),
  setFinderShowStatusBar: (v) => set({ finderShowStatusBar: v }),
  setFinderIconSize: (px) => set({ finderIconSize: Math.max(40, Math.min(128, px)) }),
  setFinderDualPane: (v) => set({ finderDualPane: v }),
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
}));
