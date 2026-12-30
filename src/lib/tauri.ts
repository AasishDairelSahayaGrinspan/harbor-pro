import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  AppInstallInspection,
  AppInstallRequest,
  AppInstallResult,
  AppUninstallInspection,
  AppUninstallRequest,
  AppUninstallResult,
  CleanupBatch,
  CleanupExecutionRequest,
  CleanupReport,
  CleanupResult,
  CustomCleanupRule,
  DryRunSummary,
  DuplicateGroup,
  DuplicateProgressEvent,
  DuplicateScanResult,
  FilePreviewPayload,
  FinderListRequest,
  FinderListResponse,
  FinderTag,
  MountImageResult,
  PagedChildren,
  PermissionStatus,
  RenamePreview,
  RenameResult,
  RenameRule,
  RestoreResult,
  ScanCompleteEvent,
  ScanOptions,
  ScanProgressEvent,
  SmartSelectionStrategy,
  SortField,
  TreemapPayload,
  VolumeInfo,
} from "@shared/types";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export const harborApi = {
  async getHomeDir(): Promise<string> {
    if (!isTauriRuntime()) return "/";
    return invoke<string>("get_home_dir");
  },

  async startScan(targetPath: string, options: ScanOptions): Promise<string> {
    if (!isTauriRuntime()) throw new Error("Scanning requires the Harbor Pro desktop app.");
    return invoke<string>("start_scan", { targetPath, options });
  },

  async pauseScan(jobId: string): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("pause_scan", { jobId });
  },

  async resumeScan(jobId: string): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("resume_scan", { jobId });
  },

  async cancelScan(jobId: string): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("cancel_scan", { jobId });
  },

  async getTreeNode(
    scanId: string,
    nodeId: number,
    sortBy: SortField = "size",
    offset = 0,
    limit = 100,
  ): Promise<PagedChildren> {
    return invoke<PagedChildren>("get_tree_node", {
      scanId,
      nodeId,
      sortBy,
      offset,
      limit,
    });
  },

  async getTreemapBuckets(
    scanId: string,
    rootNodeId = 0,
    depth = 2,
    minPercent = 1.5,
  ): Promise<TreemapPayload> {
    return invoke<TreemapPayload>("get_treemap_buckets", {
      scanId,
      rootNodeId,
      depth,
      minPercent,
    });
  },

  async runCleanupClassifier(
    scanId: string,
    customRules: CustomCleanupRule[] = [],
  ): Promise<CleanupReport> {
    return invoke<CleanupReport>("run_cleanup_classifier", { scanId, customRules });
  },

  async previewCleanup(paths: string[]): Promise<DryRunSummary> {
    return invoke<DryRunSummary>("preview_cleanup", { paths });
  },

  async startDuplicateScan(scanId: string, minSizeBytes: number): Promise<string> {
    return invoke<string>("start_duplicate_scan", { scanId, minSizeBytes });
  },

  async applySmartSelection(
    groups: DuplicateGroup[],
    strategy: SmartSelectionStrategy,
  ): Promise<DuplicateGroup[]> {
    return invoke<DuplicateGroup[]>("apply_smart_selection", { groups, strategy });
  },

  async executeCleanup(request: CleanupExecutionRequest): Promise<CleanupResult> {
    return invoke<CleanupResult>("execute_cleanup", { request });
  },

  async getAuditHistory(): Promise<CleanupBatch[]> {
    if (!isTauriRuntime()) return [];
    return invoke<CleanupBatch[]>("get_audit_history");
  },

  async restoreFromTrash(batchId: string): Promise<RestoreResult> {
    return invoke<RestoreResult>("restore_from_trash", { batchId });
  },

  async checkFullDiskAccess(): Promise<PermissionStatus> {
    if (!isTauriRuntime()) {
      return {
        fullDiskAccess: false,
        checkedPaths: [],
        guidance: "Open Harbor Pro desktop app to check macOS Full Disk Access.",
      };
    }
    return invoke<PermissionStatus>("check_full_disk_access");
  },

  async openFdaSettings(): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("open_fda_settings");
  },

  async triggerQuickLook(path: string): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("trigger_quick_look", { path });
  },

  async revealInFinder(path: string): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("reveal_in_finder", { path });
  },

  async openWithDefault(path: string): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("open_with_default", { path });
  },

  async openInTerminal(path: string): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("open_in_terminal", { path });
  },

  async getFinderTags(path: string): Promise<FinderTag[]> {
    if (!isTauriRuntime()) return [];
    return invoke<FinderTag[]>("get_finder_tags", { path });
  },

  async setFinderTags(path: string, tags: FinderTag[]): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("set_finder_tags", { path, tags });
  },

  async getDiskVolumes(): Promise<VolumeInfo[]> {
    if (!isTauriRuntime()) return [];
    return invoke<VolumeInfo[]>("get_disk_volumes");
  },

  async finderListDirectory(request: FinderListRequest): Promise<FinderListResponse> {
    if (!isTauriRuntime()) {
      return {
        path: request.path,
        parentPath: null,
        entries: [],
        totalEntries: 0,
        parsedChips: [],
        folderKnownTotalSize: null,
      };
    }
    return invoke<FinderListResponse>("finder_list_directory", { request });
  },

  async batchRenamePreview(paths: string[], rule: RenameRule): Promise<RenamePreview> {
    return invoke<RenamePreview>("batch_rename_preview", { paths, rule });
  },

  async batchRenameExecute(paths: string[], rule: RenameRule): Promise<RenameResult> {
    return invoke<RenameResult>("batch_rename_execute", { paths, rule });
  },

  async finderMoveItems(sources: string[], targetDir: string): Promise<number> {
    return invoke<number>("finder_move_items", { sources, targetDir });
  },

  async finderCreateEntry(parentDir: string, name: string, isDir: boolean): Promise<string> {
    return invoke<string>("finder_create_entry", { parentDir, name, isDir });
  },

  async finderRenameItem(path: string, newName: string): Promise<string> {
    return invoke<string>("finder_rename_item", { path, newName });
  },

  async finderDuplicateItems(sources: string[]): Promise<string[]> {
    return invoke<string[]>("finder_duplicate_items", { sources });
  },

  async finderReadPreview(path: string): Promise<FilePreviewPayload> {
    if (!isTauriRuntime()) {
      return {
        path,
        kind: "none",
        mimeType: null,
        dataUrl: null,
        textSnippet: null,
        truncated: false,
      };
    }
    return invoke<FilePreviewPayload>("finder_read_preview", { path });
  },

  async mountDiskImage(imagePath: string): Promise<MountImageResult> {
    if (!isTauriRuntime()) {
      throw new Error("Mounting disk images requires the Harbor Pro desktop app.");
    }
    return invoke<MountImageResult>("mount_disk_image", { imagePath });
  },

  async unmountVolume(mountPoint: string, force = false): Promise<string> {
    if (!isTauriRuntime()) {
      throw new Error("Ejecting volumes requires the Harbor Pro desktop app.");
    }
    return invoke<string>("unmount_volume", { mountPoint, force });
  },

  async inspectAppInstaller(path: string): Promise<AppInstallInspection> {
    if (!isTauriRuntime()) {
      throw new Error("Inspecting installers requires the Harbor Pro desktop app.");
    }
    return invoke<AppInstallInspection>("inspect_app_installer", { path });
  },

  async installApp(request: AppInstallRequest): Promise<AppInstallResult> {
    if (!isTauriRuntime()) {
      throw new Error("Installing apps requires the Harbor Pro desktop app.");
    }
    return invoke<AppInstallResult>("install_app", { request });
  },

  async openPkgInstaller(path: string): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("open_pkg_installer", { path });
  },

  async inspectAppUninstall(appPath: string): Promise<AppUninstallInspection> {
    if (!isTauriRuntime()) {
      throw new Error("Uninstalling apps requires the Harbor Pro desktop app.");
    }
    return invoke<AppUninstallInspection>("inspect_app_uninstall", { appPath });
  },

  async uninstallApp(request: AppUninstallRequest): Promise<AppUninstallResult> {
    if (!isTauriRuntime()) {
      throw new Error("Uninstalling apps requires the Harbor Pro desktop app.");
    }
    return invoke<AppUninstallResult>("uninstall_app", { request });
  },

  async onScanProgress(cb: (ev: ScanProgressEvent) => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) return () => {};
    return listen<ScanProgressEvent>("scan:progress", (e) => cb(e.payload));
  },

  async onScanComplete(cb: (ev: ScanCompleteEvent) => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) return () => {};
    return listen<ScanCompleteEvent>("scan:complete", (e) => cb(e.payload));
  },

  async onDuplicateProgress(cb: (ev: DuplicateProgressEvent) => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) return () => {};
    return listen<DuplicateProgressEvent>("duplicates:progress", (e) => cb(e.payload));
  },

  async onDuplicateComplete(cb: (ev: DuplicateScanResult) => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) return () => {};
    return listen<DuplicateScanResult>("duplicates:complete", (e) => cb(e.payload));
  },
};
