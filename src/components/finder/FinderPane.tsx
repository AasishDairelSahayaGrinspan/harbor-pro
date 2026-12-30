import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  RiAddLine,
  RiArrowLeftRightLine,
  RiArrowLeftSLine,
  RiArrowRightSLine,
  RiArrowUpDownLine,
  RiCheckLine,
  RiCloseLine,
  RiDeleteBinLine,
  RiEditLine,
  RiEjectLine,
  RiEyeLine,
  RiFileCopy2Line,
  RiFileCopyLine,
  RiFolderAddLine,
  RiFolder3Line,
  RiGalleryView2,
  RiGridLine,
  RiHardDrive2Line,
  RiInformationLine,
  RiLayoutColumnLine,
  RiLayoutRightLine,
  RiListCheck,
  RiMoreLine,
  RiPieChart2Line,
  RiRestartLine,
  RiShareBoxLine,
  RiTerminalBoxLine,
} from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { Chip } from "@/components/base/badges/chip";
import {
  Dropdown,
  DropdownDivider,
  DropdownGroup,
  DropdownItem,
  DropdownPopover,
  DropdownTrigger,
} from "@/components/base/dropdown/dropdown";
import { Input } from "@/components/base/input/input";
import {
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from "@/components/base/modal/modal";
import { SearchField } from "@/components/base/search-field/search-field";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/base/segmented-control/segmented-control";
import { Slider } from "@/components/base/slider/slider";
import { toast } from "@/components/base/toast/toast";
import { FinderPreviewPane } from "@/components/finder/FinderPreviewPane";
import {
  FinderColumnView,
  FinderGalleryView,
  FinderIconView,
  FinderListView,
} from "@/components/finder/FinderViews";
import type { FinderItemActions } from "@/components/finder/FinderContextMenu";
import { useHarborStore } from "@/store/useHarborStore";
import { harborApi } from "@/lib/tauri";
import {
  displayFinderPathTitle,
  formatBytes,
  isAppBundleEntry,
  isDiskImageExt,
  isPathInBin,
  isTrashFinderPath,
  isVirtualFinderPath,
  parentDir,
} from "@/lib/format";
import { FAST_TRANSITION, PANE_SPRING, PANEL_TRANSITION } from "@/lib/motion";
import { cx } from "@/utils/cx";
import type {
  FinderEntry,
  FinderViewMode,
  ParsedFilterChip,
  SortField,
  VolumeInfo,
} from "@shared/types";

const DRAG_MIME = "application/x-pier-paths";

function readDraggedPaths(dt: DataTransfer): string[] {
  const raw = dt.getData(DRAG_MIME);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

interface FinderTabState {
  id: string;
  entries: string[];
  index: number;
  direction: number;
}

interface FinderPaneProps {
  paneId: "left" | "right";
  initialPath: string;
  externalPath?: string;
  externalNavNonce?: number;
  isActivePane: boolean;
  showWindowChromeControls: boolean;
  otherPanePath?: string | null;
  onFocusPane: () => void;
  onPathChange: (path: string) => void;
  onOpenBatchRename: (paths: string[]) => void;
  onTriggerScan: (path: string) => void;
}

export function FinderPane({
  paneId,
  initialPath,
  externalPath,
  externalNavNonce = 0,
  isActivePane,
  showWindowChromeControls,
  otherPanePath,
  onFocusPane,
  onPathChange,
  onOpenBatchRename,
  onTriggerScan,
}: FinderPaneProps) {
  const homeDir = useHarborStore((s) => s.homeDir);
  const homeReady = useHarborStore((s) => s.homeReady);
  const activeScanId = useHarborStore((s) => s.activeScanId);
  const volumes = useHarborStore((s) => s.volumes);
  const trashInfo = useHarborStore((s) => s.trashInfo);
  const setTrashInfo = useHarborStore((s) => s.setTrashInfo);
  const viewMode = useHarborStore((s) => s.finderViewMode);
  const setViewMode = useHarborStore((s) => s.setFinderViewMode);
  const showHidden = useHarborStore((s) => s.finderShowHidden);
  const setShowHidden = useHarborStore((s) => s.setFinderShowHidden);
  const showPathBar = useHarborStore((s) => s.finderShowPathBar);
  const setShowPathBar = useHarborStore((s) => s.setFinderShowPathBar);
  const showStatusBar = useHarborStore((s) => s.finderShowStatusBar);
  const setShowStatusBar = useHarborStore((s) => s.setFinderShowStatusBar);
  const iconSize = useHarborStore((s) => s.finderIconSize);
  const setIconSize = useHarborStore((s) => s.setFinderIconSize);
  const dualPane = useHarborStore((s) => s.finderDualPane);
  const setDualPane = useHarborStore((s) => s.setFinderDualPane);
  const finderClipboard = useHarborStore((s) => s.finderClipboard);
  const setFinderClipboard = useHarborStore((s) => s.setFinderClipboard);
  const recordRecentFinderPath = useHarborStore((s) => s.recordRecentFinderPath);
  const recentFinderPaths = useHarborStore((s) => s.recentFinderPaths);
  const refreshNonce = useHarborStore((s) => s.finderRefreshNonce);
  const bumpFinderRefresh = useHarborStore((s) => s.bumpFinderRefresh);
  const setInspectorEntry = useHarborStore((s) => s.setInspectorEntry);
  const setVolumes = useHarborStore((s) => s.setVolumes);
  const openAppInstall = useHarborStore((s) => s.openAppInstall);
  const openAppUninstall = useHarborStore((s) => s.openAppUninstall);
  const setScanState = useHarborStore((s) => s.setScanState);
  const commandPaletteOpen = useHarborStore((s) => s.commandPaletteOpen);
  const permanentDeleteOpen = useHarborStore((s) => s.permanentDeleteOpen);
  const appInstallOpen = useHarborStore((s) => s.appInstallPath !== null);
  const appUninstallOpen = useHarborStore((s) => s.appUninstallPath !== null);

  const tabSeqRef = useRef(1);
  const [tabs, setTabs] = useState<FinderTabState[]>([
    { id: "tab-0", entries: [initialPath], index: 0, direction: 1 },
  ]);
  const [activeTabId, setActiveTabId] = useState("tab-0");
  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0],
    [activeTabId, tabs],
  );
  const path = activeTab.entries[activeTab.index] ?? initialPath;

  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const searchWrapRef = useRef<HTMLDivElement>(null);
  const [searchRecursive, setSearchRecursive] = useState(false);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setDebouncedQuery("");
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedQuery(trimmed);
    }, 160);
    return () => window.clearTimeout(timer);
  }, [query]);
  const [sortBy, setSortBy] = useState<SortField>("name");
  const [sortAsc, setSortAsc] = useState(true);
  const [entries, setEntries] = useState<FinderEntry[]>([]);
  const [chips, setChips] = useState<ParsedFilterChip[]>([]);
  const [folderKnownTotal, setFolderKnownTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [localRefreshNonce, setLocalRefreshNonce] = useState(0);
  const silentRefreshRef = useRef(false);

  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [lastSelectedPath, setLastSelectedPath] = useState<string | null>(null);
  const [columnSelectedEntry, setColumnSelectedEntry] = useState<FinderEntry | null>(null);
  const [showPreviewPane, setShowPreviewPane] = useState(false);

  // Inline rename & modals (replaces broken WKWebView window.prompt!)
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const renameHandledRef = useRef(false);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("untitled folder");
  const [newFolderError, setNewFolderError] = useState<string | null>(null);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [modalRenameEntry, setModalRenameEntry] = useState<FinderEntry | null>(null);
  const [modalRenameValue, setModalRenameValue] = useState("");
  const [modalRenameError, setModalRenameError] = useState<string | null>(null);
  const [modalRenaming, setModalRenaming] = useState(false);
  const [goToOpen, setGoToOpen] = useState(false);
  const [goToValue, setGoToValue] = useState("");
  const [emptyBinOpen, setEmptyBinOpen] = useState(false);
  const [emptyingBin, setEmptyingBin] = useState(false);
  const [dropSegmentPath, setDropSegmentPath] = useState<string | null>(null);
  const [paneDropActive, setPaneDropActive] = useState(false);

  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [actionMenuOpen, setActionMenuOpen] = useState(false);

  const lastExternalNonceRef = useRef(externalNavNonce);
  const typeAheadRef = useRef<{ buffer: string; ts: number }>({ buffer: "", ts: 0 });

  const clearSelectionState = useCallback(() => {
    setSelectedPaths(new Set());
    setLastSelectedPath(null);
    setColumnSelectedEntry(null);
    setRenamingPath(null);
  }, []);

  const navigateTo = useCallback(
    (nextPath: string) => {
      if (!nextPath) return;
      setTabs((prev) =>
        prev.map((tab) => {
          if (tab.id !== activeTabId) return tab;
          if (tab.entries[tab.index] === nextPath) return tab;
          const truncated = tab.entries.slice(0, tab.index + 1);
          truncated.push(nextPath);
          return { ...tab, entries: truncated, index: truncated.length - 1, direction: 1 };
        }),
      );
      clearSelectionState();
      recordRecentFinderPath(nextPath);
      onPathChange(nextPath);
    },
    [activeTabId, clearSelectionState, onPathChange, recordRecentFinderPath],
  );

  const openNewTab = useCallback(
    (target?: string) => {
      const dest = target ?? path ?? homeDir;
      const id = `tab-${tabSeqRef.current++}`;
      setTabs((prev) => [...prev, { id, entries: [dest], index: 0, direction: 1 }]);
      setActiveTabId(id);
      clearSelectionState();
      recordRecentFinderPath(dest);
      onPathChange(dest);
    },
    [clearSelectionState, homeDir, onPathChange, path, recordRecentFinderPath],
  );

  const closeTab = useCallback(
    (id: string) => {
      if (tabs.length <= 1) return;
      const idx = tabs.findIndex((t) => t.id === id);
      if (idx === -1) return;
      const next = tabs.filter((t) => t.id !== id);
      setTabs(next);
      if (id === activeTabId) {
        const fallback = next[Math.max(0, idx - 1)] ?? next[0];
        setActiveTabId(fallback.id);
        clearSelectionState();
        onPathChange(fallback.entries[fallback.index]);
      }
    },
    [activeTabId, clearSelectionState, onPathChange, tabs],
  );

  const selectTab = useCallback(
    (id: string) => {
      if (id === activeTabId) return;
      const target = tabs.find((t) => t.id === id);
      if (!target) return;
      setActiveTabId(id);
      clearSelectionState();
      onPathChange(target.entries[target.index]);
    },
    [activeTabId, clearSelectionState, onPathChange, tabs],
  );

  // Sync external navigation from Sidebar / Disk Map / Command Palette
  useEffect(() => {
    if (
      externalPath &&
      externalNavNonce !== lastExternalNonceRef.current
    ) {
      lastExternalNonceRef.current = externalNavNonce;
      navigateTo(externalPath);
    }
  }, [externalPath, externalNavNonce, navigateTo]);

  // Replace initial placeholder "~" once getHomeDir() finishes
  useEffect(() => {
    if (!homeReady || homeDir === "~") return;
    const baseHome = homeDir.replace(/\/+$/, "");
    const resolveHome = (p: string) =>
      p === "~" ? homeDir : p.startsWith("~/") ? `${baseHome}${p.slice(1)}` : p;
    const hasTilde = tabs.some((t) => t.entries.some((e) => e === "~" || e.startsWith("~/")));
    if (!hasTilde) return;
    const nextTabs = tabs.map((t) => ({
      ...t,
      entries: t.entries.map(resolveHome),
    }));
    setTabs(nextTabs);
    const nextActive = nextTabs.find((t) => t.id === activeTabId) ?? nextTabs[0];
    const resolvedActive = nextActive.entries[nextActive.index];
    if (resolvedActive !== path) {
      onPathChange(resolvedActive);
    }
  }, [activeTabId, homeDir, homeReady, onPathChange, path, tabs]);

  const canGoBack = activeTab.index > 0;
  const canGoForward = activeTab.index < activeTab.entries.length - 1;
  const isVirtual = isVirtualFinderPath(path);
  const isTrash = isTrashFinderPath(path);
  const inBin = isPathInBin(path);
  const canGoUp = !isVirtual && path !== "/" && path !== "~";

  const goBack = useCallback(() => {
    if (activeTab.index <= 0) return;
    const nextIdx = activeTab.index - 1;
    const target = activeTab.entries[nextIdx];
    setTabs((prev) =>
      prev.map((t) => (t.id === activeTabId ? { ...t, index: nextIdx, direction: -1 } : t)),
    );
    clearSelectionState();
    onPathChange(target);
  }, [activeTab.entries, activeTab.index, activeTabId, clearSelectionState, onPathChange]);

  const goForward = useCallback(() => {
    if (activeTab.index >= activeTab.entries.length - 1) return;
    const nextIdx = activeTab.index + 1;
    const target = activeTab.entries[nextIdx];
    setTabs((prev) =>
      prev.map((t) => (t.id === activeTabId ? { ...t, index: nextIdx, direction: 1 } : t)),
    );
    clearSelectionState();
    onPathChange(target);
  }, [activeTab.entries, activeTab.index, activeTabId, clearSelectionState, onPathChange]);

  // Live FSEvents directory watcher
  useEffect(() => {
    const watchPath = isVirtual ? "" : path;
    void harborApi.watchDirectory(paneId, watchPath).catch(() => {});
    return () => {
      void harborApi.watchDirectory(paneId, "").catch(() => {});
    };
  }, [isVirtual, paneId, path]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void harborApi
      .onFsChanged((ev) => {
        if (ev.paneId === paneId || (!isVirtual && ev.path === path)) {
          silentRefreshRef.current = true;
          setLocalRefreshNonce((n) => n + 1);
        }
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      unlisten?.();
    };
  }, [isVirtual, paneId, path]);

  // Load directory contents with stale-request cancellation
  useEffect(() => {
    if (!homeReady && path.startsWith("~")) return;
    let cancelled = false;
    const silent = silentRefreshRef.current;
    silentRefreshRef.current = false;
    if (!silent) setLoading(true);
    void harborApi
      .finderListDirectory({
        path,
        scanId: activeScanId,
        query: debouncedQuery || null,
        includeHidden: showHidden,
        sortBy,
        sortAsc,
        offset: 0,
        limit: 2500,
        recursive: Boolean(debouncedQuery && searchRecursive && !isVirtual),
      })
      .then((res) => {
        if (cancelled) return;
        setEntries(res.entries);
        setChips(res.parsedChips);
        setFolderKnownTotal(res.folderKnownTotalSize);
        const validSet = new Set(res.entries.map((e) => e.path));
        setSelectedPaths((prev) => {
          let changed = false;
          const next = new Set<string>();
          for (const p of prev) {
            if (validSet.has(p)) next.add(p);
            else changed = true;
          }
          return changed ? next : prev;
        });
      })
      .catch((err) => {
        if (cancelled) return;
        if (!silent) {
          toast.error("Couldn't read folder", {
            description: err instanceof Error ? err.message : String(err),
          });
        }
      })
      .finally(() => {
        if (!cancelled && !silent) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeScanId, debouncedQuery, homeReady, isVirtual, localRefreshNonce, path, refreshNonce, searchRecursive, showHidden, sortAsc, sortBy]);

  const selectedEntries = useMemo(() => {
    if (viewMode === "columns" && columnSelectedEntry) {
      return [columnSelectedEntry];
    }
    return entries.filter((e) => selectedPaths.has(e.path));
  }, [columnSelectedEntry, entries, selectedPaths, viewMode]);

  const activeEntry = useMemo(() => {
    if (viewMode === "columns" && columnSelectedEntry) {
      return columnSelectedEntry;
    }
    if (lastSelectedPath) {
      const found = entries.find((e) => e.path === lastSelectedPath);
      if (found) return found;
    }
    return selectedEntries[0] ?? null;
  }, [columnSelectedEntry, entries, lastSelectedPath, selectedEntries, viewMode]);

  const selectedBytes = useMemo(
    () =>
      selectedEntries.reduce(
        (sum, e) =>
          sum + (e.isDir && e.sizeIsEstimated ? 0 : Math.max(e.allocatedSize, e.size)),
        0,
      ),
    [selectedEntries],
  );

  const handleSelect = useCallback(
    (entry: FinderEntry, opts: { meta: boolean; shift: boolean }) => {
      onFocusPane();
      if (opts.shift && lastSelectedPath) {
        const a = entries.findIndex((e) => e.path === lastSelectedPath);
        const b = entries.findIndex((e) => e.path === entry.path);
        if (a !== -1 && b !== -1) {
          const [start, end] = a < b ? [a, b] : [b, a];
          const range = new Set(entries.slice(start, end + 1).map((e) => e.path));
          setSelectedPaths(range);
          return;
        }
      }
      setSelectedPaths((prev) => {
        if (opts.meta) {
          const next = new Set(prev);
          if (next.has(entry.path)) next.delete(entry.path);
          else next.add(entry.path);
          return next;
        }
        return new Set([entry.path]);
      });
      setLastSelectedPath(entry.path);
    },
    [entries, lastSelectedPath, onFocusPane],
  );

  const handleToggleSort = useCallback(
    (field: SortField) => {
      if (sortBy === field) {
        setSortAsc((a) => !a);
      } else {
        setSortBy(field);
        setSortAsc(field === "name" || field === "kind");
      }
    },
    [sortBy],
  );

  const startRenameFor = useCallback(
    (entry: FinderEntry) => {
      if (inBin) {
        toast.info("Already in Bin", {
          description: "Put items back before renaming them.",
        });
        return;
      }
      if (entry.riskTier === "protected") {
        toast.info("Protected by Pier", {
          description: entry.riskReason ?? "Protected items cannot be renamed.",
        });
        return;
      }
      if (viewMode === "list" || viewMode === "icons") {
        renameHandledRef.current = false;
        setRenamingPath(entry.path);
        setRenameDraft(entry.name);
      } else {
        setModalRenameEntry(entry);
        setModalRenameValue(entry.name);
        setModalRenameError(null);
      }
    },
    [inBin, viewMode],
  );

  const cancelInlineRename = useCallback(() => {
    renameHandledRef.current = true;
    setRenamingPath(null);
  }, []);

  const commitInlineRename = useCallback(
    async (entry: FinderEntry) => {
      if (renameHandledRef.current) return;
      renameHandledRef.current = true;
      const nextName = renameDraft.trim();
      setRenamingPath(null);
      if (!nextName || nextName === entry.name) return;
      try {
        const nextPath = await harborApi.finderRenameItem(entry.path, nextName);
        setSelectedPaths(new Set([nextPath]));
        setLastSelectedPath(nextPath);
        bumpFinderRefresh();
      } catch (err) {
        toast.error("Couldn't rename item", {
          description: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [bumpFinderRefresh, renameDraft],
  );

  const commitModalRename = useCallback(async () => {
    if (!modalRenameEntry || modalRenaming) return;
    const nextName = modalRenameValue.trim();
    if (!nextName) {
      setModalRenameError("Enter a filename.");
      return;
    }
    if (nextName === modalRenameEntry.name) {
      setModalRenameEntry(null);
      return;
    }
    setModalRenaming(true);
    try {
      const nextPath = await harborApi.finderRenameItem(modalRenameEntry.path, nextName);
      setModalRenameEntry(null);
      setSelectedPaths(new Set([nextPath]));
      setLastSelectedPath(nextPath);
      bumpFinderRefresh();
      toast.success(`Renamed to "${nextName}"`);
    } catch (err) {
      setModalRenameError(err instanceof Error ? err.message : String(err));
    } finally {
      setModalRenaming(false);
    }
  }, [bumpFinderRefresh, modalRenameEntry, modalRenameValue, modalRenaming]);

  const handleCreateNewFolder = useCallback(async () => {
    if (creatingFolder) return;
    if (isVirtual || inBin) {
      setNewFolderError("Choose a real folder outside Bin to create a new subfolder.");
      return;
    }
    const name = newFolderName.trim();
    if (!name) {
      setNewFolderError("Folder name cannot be empty.");
      return;
    }
    setCreatingFolder(true);
    try {
      const created = await harborApi.finderCreateEntry(path, name, true);
      setNewFolderOpen(false);
      setNewFolderName("untitled folder");
      setNewFolderError(null);
      setSelectedPaths(new Set([created]));
      setLastSelectedPath(created);
      bumpFinderRefresh();
      toast.success(`Created "${name}"`);
    } catch (err) {
      setNewFolderError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreatingFolder(false);
    }
  }, [bumpFinderRefresh, creatingFolder, inBin, isVirtual, newFolderName, path]);

  const refreshTrashInfo = useCallback(() => {
    void harborApi
      .getTrashInfo()
      .then(setTrashInfo)
      .catch(() => {});
  }, [setTrashInfo]);

  const handleTrashEntries = useCallback(
    async (targets: FinderEntry[]) => {
      if (inBin) {
        toast.info("Already in Bin", {
          description: "Use Put Back to restore or Empty Bin to permanently remove.",
        });
        return;
      }
      const allowed = targets.filter((e) => e.riskTier !== "protected");
      const blockedCount = targets.length - allowed.length;
      if (allowed.length === 0) {
        toast.info("Protected by Pier", {
          description: "System, Keychain, and app bundles cannot be moved to Bin.",
        });
        return;
      }
      try {
        const res = await harborApi.executeCleanup({
          items: allowed.map((e) => ({
            id: e.path,
            path: e.path,
            riskTier: e.riskTier,
            sizeBytes: Math.max(e.allocatedSize, e.size),
          })),
          mode: "MoveToTrash",
          label: `Finder (${allowed.length} item${allowed.length === 1 ? "" : "s"})`,
        });
        const history = await harborApi.getAuditHistory();
        setScanState({
          auditHistory: history,
          ...(res.succeededCount > 0 ? { lastTrashBatchId: res.batchId } : {}),
        });
        setSelectedPaths(new Set());
        bumpFinderRefresh();
        refreshTrashInfo();

        const firstErr = res.outcomes.find((o) => o.error)?.error;
        if (res.failedCount > 0 && res.succeededCount === 0) {
          toast.error(`Couldn't move ${res.failedCount} item(s) to Bin`, {
            description: firstErr ?? undefined,
          });
          return;
        }

        const undoActions = [
          {
            label: "Undo",
            onClick: () => {
              void harborApi
                .restoreFromTrash(res.batchId)
                .then(async (rr) => {
                  if (rr.restoredCount > 0 && rr.errors.length === 0) {
                    toast.success(`Restored ${rr.restoredCount} item(s)`);
                    const h = await harborApi.getAuditHistory();
                    setScanState({ auditHistory: h, lastTrashBatchId: null });
                    bumpFinderRefresh();
                    refreshTrashInfo();
                  } else if (rr.restoredCount > 0) {
                    toast.info(
                      `Restored ${rr.restoredCount} item(s), ${rr.errors.length} failed`,
                      { description: rr.errors[0] },
                    );
                    const h = await harborApi.getAuditHistory();
                    setScanState({ auditHistory: h, lastTrashBatchId: null });
                    bumpFinderRefresh();
                    refreshTrashInfo();
                  } else if (rr.errors.length > 0) {
                    toast.error("Couldn't restore from Bin", { description: rr.errors[0] });
                  }
                })
                .catch((err) => {
                  toast.error("Couldn't restore from Bin", {
                    description: err instanceof Error ? err.message : String(err),
                  });
                });
            },
          },
        ];

        if (res.failedCount > 0) {
          toast.info(`Moved ${res.succeededCount} item(s), ${res.failedCount} failed`, {
            description: firstErr ?? "Undo moved items anytime with ⌘Z.",
            actions: undoActions,
          });
        } else {
          toast.success(`Moved ${res.succeededCount} item(s) to Bin`, {
            description:
              blockedCount > 0
                ? `${blockedCount} protected item(s) skipped. Undo with ⌘Z.`
                : "Undo anytime with ⌘Z.",
            actions: undoActions,
          });
        }
      } catch (err) {
        toast.error("Couldn't move to Bin", {
          description: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [bumpFinderRefresh, inBin, refreshTrashInfo, setScanState],
  );

  const handleDuplicateEntries = useCallback(
    async (targets: FinderEntry[]) => {
      if (inBin) {
        toast.info("Already in Bin", {
          description: "Put items back before duplicating them.",
        });
        return;
      }
      const allowed = targets.filter((e) => e.riskTier !== "protected");
      if (allowed.length === 0) return;
      try {
        const created = await harborApi.finderDuplicateItems(allowed.map((e) => e.path));
        setSelectedPaths(new Set(created));
        setLastSelectedPath(created[0] ?? null);
        bumpFinderRefresh();
        toast.success(`Duplicated ${created.length} item(s)`);
      } catch (err) {
        toast.error("Couldn't duplicate item", {
          description: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [bumpFinderRefresh, inBin],
  );

  const handleCopyEntries = useCallback(
    (targets: FinderEntry[]) => {
      if (targets.length === 0) return;
      setFinderClipboard({ paths: targets.map((e) => e.path), mode: "copy" });
      toast.info(`Copied ${targets.length} item${targets.length === 1 ? "" : "s"}`);
    },
    [setFinderClipboard],
  );

  const handlePasteEntries = useCallback(
    async (forceMove = false) => {
      if (isVirtual || inBin || !finderClipboard || finderClipboard.paths.length === 0) return;
      const shouldMove = forceMove || finderClipboard.mode === "cut";
      try {
        if (shouldMove) {
          const validPaths = finderClipboard.paths.filter((p) => {
            if (p === path || path.startsWith(`${p}/`)) return false;
            if (parentDir(p) === path) return false;
            return true;
          });
          if (validPaths.length === 0) {
            setFinderClipboard(null);
            return;
          }
          const moved = await harborApi.finderMoveItems(validPaths, path);
          setFinderClipboard(null);
          bumpFinderRefresh();
          toast.success(`Moved ${moved} item(s) here`);
        } else {
          const copied = await harborApi.finderCopyItems(finderClipboard.paths, path);
          setSelectedPaths(new Set(copied));
          setLastSelectedPath(copied[0] ?? null);
          bumpFinderRefresh();
          toast.success(`Pasted ${copied.length} item(s)`);
        }
      } catch (err) {
        toast.error(shouldMove ? "Couldn't move items" : "Couldn't paste items", {
          description: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [bumpFinderRefresh, finderClipboard, inBin, isVirtual, path, setFinderClipboard],
  );

  const handleDropOnTarget = useCallback(
    async (paths: string[], targetDir: string, copy: boolean) => {
      if (paths.length === 0) return;
      if (isTrashFinderPath(targetDir)) {
        try {
          const res = await harborApi.executeCleanup({
            items: paths.map((p) => ({
              id: p,
              path: p,
              riskTier: "review" as const,
              sizeBytes: 0,
            })),
            mode: "MoveToTrash",
            label: `Drag to Bin (${paths.length} item${paths.length === 1 ? "" : "s"})`,
          });
          const history = await harborApi.getAuditHistory();
          setScanState({
            auditHistory: history,
            ...(res.succeededCount > 0 ? { lastTrashBatchId: res.batchId } : {}),
          });
          bumpFinderRefresh();
          refreshTrashInfo();
          const firstErr = res.outcomes.find((o) => o.error)?.error;
          if (res.failedCount > 0 && res.succeededCount === 0) {
            toast.error(`Couldn't move ${res.failedCount} item(s) to Bin`, {
              description: firstErr ?? undefined,
            });
          } else if (res.failedCount > 0) {
            toast.info(`Moved ${res.succeededCount} item(s), ${res.failedCount} failed`, {
              description: firstErr ?? undefined,
            });
          } else {
            toast.success(`Moved ${res.succeededCount} item(s) to Bin`);
          }
        } catch (err) {
          toast.error("Couldn't move to Bin", {
            description: err instanceof Error ? err.message : String(err),
          });
        }
        return;
      }
      if (isVirtualFinderPath(targetDir)) return;
      const filtered = paths.filter((p) => {
        if (p === targetDir) return false;
        if (targetDir.startsWith(`${p}/`)) return false;
        if (!copy && parentDir(p) === targetDir) return false;
        return true;
      });
      if (filtered.length === 0) return;
      try {
        if (copy) {
          const copied = await harborApi.finderCopyItems(filtered, targetDir);
          toast.success(
            `Copied ${copied.length} item(s) to ${displayFinderPathTitle(targetDir, homeDir)}`,
          );
        } else {
          const moved = await harborApi.finderMoveItems(filtered, targetDir);
          toast.success(
            `Moved ${moved} item(s) to ${displayFinderPathTitle(targetDir, homeDir)}`,
          );
        }
        bumpFinderRefresh();
      } catch (err) {
        toast.error(copy ? "Couldn't copy items" : "Couldn't move items", {
          description: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [bumpFinderRefresh, homeDir, refreshTrashInfo, setScanState],
  );

  const handleCompressEntries = useCallback(
    async (targets: FinderEntry[]) => {
      if (inBin) {
        toast.info("Already in Bin", {
          description: "Put items back before compressing them.",
        });
        return;
      }
      const allowed = targets.filter((e) => e.riskTier !== "protected");
      if (allowed.length === 0) {
        toast.info("Protected by Pier", {
          description: "Protected items cannot be compressed.",
        });
        return;
      }
      try {
        const archivePath = await harborApi.finderCompressItems(allowed.map((e) => e.path));
        setSelectedPaths(new Set([archivePath]));
        setLastSelectedPath(archivePath);
        bumpFinderRefresh();
        toast.success(`Created archive`, {
          description: archivePath.split("/").pop(),
        });
      } catch (err) {
        toast.error("Couldn't compress items", {
          description: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [bumpFinderRefresh, inBin],
  );

  const handleExtractEntry = useCallback(
    async (entry: FinderEntry) => {
      try {
        const extracted = await harborApi.finderExtractArchive(entry.path);
        bumpFinderRefresh();
        toast.success(`Extracted ${entry.name}`, {
          description: extracted,
        });
      } catch (err) {
        toast.error(`Couldn't extract ${entry.name}`, {
          description: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [bumpFinderRefresh],
  );

  const handlePutBackEntries = useCallback(
    async (targets: FinderEntry[]) => {
      if (targets.length === 0) return;
      try {
        const res = await harborApi.putBackTrashItems(targets.map((e) => e.path));
        if (res.restoredCount > 0 && res.errors.length > 0) {
          toast.info(
            `Put back ${res.restoredCount} item(s), ${res.errors.length} failed`,
            { description: res.errors[0] },
          );
        } else if (res.restoredCount > 0) {
          toast.success(`Put back ${res.restoredCount} item(s)`);
        } else if (res.errors.length > 0) {
          toast.error("Some items couldn't be restored", {
            description: res.errors[0],
          });
        }
        setSelectedPaths(new Set());
        bumpFinderRefresh();
        refreshTrashInfo();
        void harborApi
          .getAuditHistory()
          .then((h) => setScanState({ auditHistory: h }))
          .catch(() => {});
      } catch (err) {
        toast.error("Couldn't put back items", {
          description: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [bumpFinderRefresh, refreshTrashInfo, setScanState],
  );

  const handleEmptyBin = useCallback(async () => {
    if (emptyingBin) return;
    setEmptyingBin(true);
    try {
      const reclaimed = await harborApi.emptyTrash();
      setEmptyBinOpen(false);
      setSelectedPaths(new Set());
      bumpFinderRefresh();
      refreshTrashInfo();
      toast.success("Emptied Bin", {
        description: reclaimed > 0 ? `${formatBytes(reclaimed)} freed.` : "Bin is now empty.",
      });
    } catch (err) {
      toast.error("Couldn't empty Bin", {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setEmptyingBin(false);
    }
  }, [bumpFinderRefresh, emptyingBin, refreshTrashInfo]);

  const handleMoveToOtherPane = useCallback(async () => {
    if (!otherPanePath || isVirtualFinderPath(otherPanePath) || selectedEntries.length === 0) {
      return;
    }
    const validPaths = selectedEntries
      .map((e) => e.path)
      .filter((p) => {
        if (p === otherPanePath || otherPanePath.startsWith(`${p}/`)) return false;
        if (parentDir(p) === otherPanePath) return false;
        return true;
      });
    if (validPaths.length === 0) return;
    try {
      const moved = await harborApi.finderMoveItems(validPaths, otherPanePath);
      setSelectedPaths(new Set());
      bumpFinderRefresh();
      toast.success(`Moved ${moved} item(s) to ${displayFinderPathTitle(otherPanePath, homeDir)}`);
    } catch (err) {
      toast.error("Couldn't move items", {
        description: err instanceof Error ? err.message : String(err),
      });
    }
  }, [bumpFinderRefresh, homeDir, otherPanePath, selectedEntries]);

  const currentEjectableVolume = useMemo(
    () =>
      volumes.find(
        (v) =>
          !v.isSystem &&
          (path === v.mountPoint || path.startsWith(`${v.mountPoint}/`)),
      ) ?? null,
    [path, volumes],
  );

  const handleEjectCurrentVolume = useCallback(
    async (force = false) => {
      const vol = currentEjectableVolume;
      if (!vol) return;
      try {
        await harborApi.unmountVolume(vol.mountPoint, force);
        navigateTo(homeDir);
        const vols = await harborApi.getDiskVolumes().catch(() => null);
        if (vols) setVolumes(vols);
        bumpFinderRefresh();
        toast.success(`Ejected ${vol.name}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!force) {
          toast.error(`Couldn't eject ${vol.name}`, {
            description: msg,
            actions: [
              {
                label: "Force Eject",
                onClick: () => {
                  void handleEjectCurrentVolume(true);
                },
              },
            ],
          });
        } else {
          toast.error(`Couldn't force eject ${vol.name}`, { description: msg });
        }
      }
    },
    [bumpFinderRefresh, currentEjectableVolume, homeDir, navigateTo, setVolumes],
  );

  const handleMountImage = useCallback(
    async (entry: FinderEntry) => {
      const loadingToast = toast.info(`Mounting ${entry.name}…`);
      try {
        const res = await harborApi.mountDiskImage(entry.path);
        void loadingToast;
        const vols = await harborApi.getDiskVolumes().catch(() => null);
        if (vols) setVolumes(vols);
        navigateTo(res.primaryMountPoint);
        toast.success(`Mounted ${entry.name}`, {
          description: res.primaryMountPoint,
          actions:
            entry.extension.toLowerCase() === "dmg"
              ? [
                  {
                    label: "Install App…",
                    onClick: () => openAppInstall(entry.path),
                  },
                ]
              : undefined,
        });
      } catch (err) {
        void loadingToast;
        toast.error(`Couldn't mount ${entry.name}`, {
          description: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [navigateTo, openAppInstall, setVolumes],
  );

  const handleGoToSubmit = useCallback(() => {
    const raw = goToValue.trim();
    if (!raw) return;
    let resolved = raw;
    if (raw === "~") {
      resolved = homeDir;
    } else if (raw.startsWith("~/")) {
      resolved = `${homeDir.replace(/\/+$/, "")}${raw.slice(1)}`;
    }
    if (resolved.length > 1 && !isVirtualFinderPath(resolved)) {
      resolved = resolved.replace(/\/+$/, "") || "/";
    }
    setGoToOpen(false);
    setGoToValue("");
    navigateTo(resolved);
  }, [goToValue, homeDir, navigateTo]);

  const itemActions: FinderItemActions = useMemo(
    () => ({
      onOpen: (entry) => {
        if (entry.isDir && !isAppBundleEntry(entry)) navigateTo(entry.path);
        else if (inBin) {
          toast.info("Item is in Bin", {
            description: "Put items back before opening or mounting them.",
          });
        } else if (isDiskImageExt(entry.extension)) void handleMountImage(entry);
        else void harborApi.openWithDefault(entry.path).catch((err) => toast.error(String(err)));
      },
      onShowPackageContents: (entry) => {
        navigateTo(entry.path);
      },
      onQuickLook: (entry) => {
        void harborApi.triggerQuickLook(entry.path).catch((err) => toast.error(String(err)));
      },
      onGetInfo: (entry) => setInspectorEntry(entry),
      onRename: (entry) => startRenameFor(entry),
      onBatchRename: (entry) => {
        const batch = selectedPaths.has(entry.path)
          ? [...selectedPaths]
          : [entry.path];
        onOpenBatchRename(batch);
      },
      onCopy: (entry) => {
        const targets = selectedPaths.has(entry.path) ? selectedEntries : [entry];
        handleCopyEntries(targets);
      },
      onDuplicate: (entry) => {
        const targets = selectedPaths.has(entry.path) ? selectedEntries : [entry];
        void handleDuplicateEntries(targets);
      },
      onCompress: (entry) => {
        const targets = selectedPaths.has(entry.path) ? selectedEntries : [entry];
        void handleCompressEntries(targets);
      },
      onExtract: (entry) => {
        void handleExtractEntry(entry);
      },
      onCopyPath: (entry) => {
        if (!navigator.clipboard?.writeText) {
          toast.error("Clipboard unavailable");
          return;
        }
        void navigator.clipboard
          .writeText(entry.path)
          .then(() => toast.success("Copied path"))
          .catch((err) =>
            toast.error("Couldn't copy path", {
              description: err instanceof Error ? err.message : String(err),
            }),
          );
      },
      onToggleTag: (entry, tagLabel, colorIndex) => {
        const exists = entry.tags.some((t) => t.colorIndex === colorIndex);
        const nextTags = exists
          ? entry.tags.filter((t) => t.colorIndex !== colorIndex)
          : [...entry.tags, { name: tagLabel, colorIndex }];
        void harborApi
          .setFinderTags(entry.path, nextTags)
          .then(() => {
            bumpFinderRefresh();
            toast.success(exists ? `Removed ${tagLabel} tag` : `Added ${tagLabel} tag`);
          })
          .catch((err) => toast.error(String(err)));
      },
      onScanFolder: (entry) => {
        onTriggerScan(entry.isDir ? entry.path : parentDir(entry.path));
      },
      onOpenTerminal: (entry) => {
        void harborApi.openInTerminal(entry.path).catch((err) => toast.error(String(err)));
      },
      onRevealInFinder: (entry) => {
        void harborApi.revealInFinder(entry.path).catch((err) => toast.error(String(err)));
      },
      onMoveToTrash: (entry) => {
        const targets = selectedPaths.has(entry.path) ? selectedEntries : [entry];
        void handleTrashEntries(targets);
      },
      onPutBack: (entry) => {
        const targets = selectedPaths.has(entry.path) ? selectedEntries : [entry];
        void handlePutBackEntries(targets);
      },
      onMountImage: (entry) => {
        void handleMountImage(entry);
      },
      onInstallApp: (entry) => {
        openAppInstall(entry.path);
      },
      onOpenPkgInstaller: (entry) => {
        openAppInstall(entry.path);
      },
      onUninstallApp: (entry) => {
        openAppUninstall(entry.path);
      },
    }),
    [
      bumpFinderRefresh,
      handleCompressEntries,
      handleCopyEntries,
      handleDuplicateEntries,
      handleExtractEntry,
      handleMountImage,
      handlePutBackEntries,
      handleTrashEntries,
      navigateTo,
      onOpenBatchRename,
      onTriggerScan,
      openAppInstall,
      openAppUninstall,
      selectedEntries,
      selectedPaths,
      setInspectorEntry,
      startRenameFor,
    ],
  );

  // Authentic macOS Finder keyboard shortcuts (active on focused pane)
  useEffect(() => {
    if (
      !isActivePane ||
      commandPaletteOpen ||
      permanentDeleteOpen ||
      appInstallOpen ||
      appUninstallOpen ||
      newFolderOpen ||
      modalRenameEntry ||
      goToOpen ||
      emptyBinOpen ||
      renamingPath
    ) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.isContentEditable;

      // Escape clears search query even when typing inside the search field, else clears selection
      if (e.key === "Escape") {
        if (query) {
          e.preventDefault();
          setQuery("");
          setDebouncedQuery("");
          return;
        }
        if (!typing && selectedPaths.size > 0) {
          e.preventDefault();
          clearSelectionState();
          return;
        }
      }

      if (e.metaKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        const input = searchWrapRef.current?.querySelector<HTMLInputElement>("input");
        input?.focus();
        input?.select();
        return;
      }

      if (typing) return;

      // View mode & Finder shortcuts ⌘...
      if (e.metaKey && !e.shiftKey && !e.altKey) {
        if (e.key === "1") { e.preventDefault(); setViewMode("icons"); return; }
        if (e.key === "2") { e.preventDefault(); setViewMode("list"); return; }
        if (e.key === "3") { e.preventDefault(); setViewMode("columns"); return; }
        if (e.key === "4") { e.preventDefault(); setViewMode("gallery"); return; }
        if (e.key.toLowerCase() === "t") { e.preventDefault(); openNewTab(); return; }
        if (e.key.toLowerCase() === "w" && tabs.length > 1) {
          e.preventDefault();
          closeTab(activeTabId);
          return;
        }
        if (e.key.toLowerCase() === "a") {
          e.preventDefault();
          setSelectedPaths(new Set(entries.map((it) => it.path)));
          return;
        }
        if (e.key.toLowerCase() === "c" && selectedEntries.length > 0) {
          e.preventDefault();
          handleCopyEntries(selectedEntries);
          return;
        }
        if (e.key.toLowerCase() === "v" && finderClipboard && !isVirtual && !inBin) {
          e.preventDefault();
          void handlePasteEntries(false);
          return;
        }
        if (e.key === "[") { e.preventDefault(); goBack(); return; }
        if (e.key === "]") { e.preventDefault(); goForward(); return; }
        if (e.key.toLowerCase() === "e" && currentEjectableVolume) {
          e.preventDefault();
          void handleEjectCurrentVolume();
          return;
        }
        if (e.key === "ArrowUp" && canGoUp) { e.preventDefault(); navigateTo(parentDir(path)); return; }
        if (e.key === "ArrowDown" && activeEntry) { e.preventDefault(); itemActions.onOpen(activeEntry); return; }
        if (e.key.toLowerCase() === "o" && activeEntry) { e.preventDefault(); itemActions.onOpen(activeEntry); return; }
        if (e.key.toLowerCase() === "i" && activeEntry) { e.preventDefault(); setInspectorEntry(activeEntry); return; }
        if (e.key.toLowerCase() === "r" && activeEntry && !inBin) { e.preventDefault(); startRenameFor(activeEntry); return; }
        if (e.key.toLowerCase() === "d" && selectedEntries.length > 0 && !inBin) {
          e.preventDefault();
          void handleDuplicateEntries(selectedEntries);
          return;
        }
        if (e.key === "Backspace" && selectedEntries.length > 0 && !inBin) {
          e.preventDefault();
          void handleTrashEntries(selectedEntries);
          return;
        }
      }

      if (e.metaKey && e.shiftKey && !e.altKey) {
        const homeJoin = (sub: string) => (homeDir === "~" ? `~/${sub}` : `${homeDir}/${sub}`);
        if (e.key.toLowerCase() === "d") { e.preventDefault(); navigateTo(homeJoin("Desktop")); return; }
        if (e.key.toLowerCase() === "o") { e.preventDefault(); navigateTo(homeJoin("Documents")); return; }
        if (e.key.toLowerCase() === "a") { e.preventDefault(); navigateTo("/Applications"); return; }
        if (e.key.toLowerCase() === "h") { e.preventDefault(); navigateTo(homeDir); return; }
        if (e.key.toLowerCase() === "n" && !isVirtual && !inBin) {
          e.preventDefault();
          setNewFolderName("untitled folder");
          setNewFolderError(null);
          setNewFolderOpen(true);
          return;
        }
        if (e.key.toLowerCase() === "g") {
          e.preventDefault();
          setGoToValue(isVirtual ? homeDir : path);
          setGoToOpen(true);
          return;
        }
        if (e.key === ".") {
          e.preventDefault();
          setShowHidden(!showHidden);
          return;
        }
        if (e.key.toLowerCase() === "p") {
          e.preventDefault();
          setShowPreviewPane((v) => !v);
          return;
        }
      }

      if (e.metaKey && e.altKey) {
        if (e.key.toLowerCase() === "l") {
          e.preventDefault();
          navigateTo(homeDir === "~" ? "~/Downloads" : `${homeDir}/Downloads`);
          return;
        }
        if (e.key.toLowerCase() === "c" && activeEntry) {
          e.preventDefault();
          itemActions.onCopyPath(activeEntry);
          return;
        }
        if (e.key.toLowerCase() === "v" && finderClipboard && !isVirtual && !inBin) {
          e.preventDefault();
          void handlePasteEntries(true);
          return;
        }
        if (e.key.toLowerCase() === "t" && !isVirtual) {
          e.preventDefault();
          void harborApi.openInTerminal(path).catch((err) => toast.error(String(err)));
          return;
        }
      }

      // Enter -> Rename active entry (macOS Finder convention)
      if (e.key === "Enter" && activeEntry && !isVirtual && !inBin && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        startRenameFor(activeEntry);
        return;
      }

      // Space -> Native macOS Quick Look
      if (e.code === "Space" && activeEntry && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        itemActions.onQuickLook(activeEntry);
        return;
      }

      // Arrow navigation (Up/Down everywhere; Left/Right in Icons & Gallery)
      const isHorizontalStep =
        (viewMode === "icons" || viewMode === "gallery") &&
        (e.key === "ArrowLeft" || e.key === "ArrowRight");
      if (
        (e.key === "ArrowDown" || e.key === "ArrowUp" || isHorizontalStep) &&
        entries.length > 0 &&
        !e.metaKey
      ) {
        e.preventDefault();
        const curIdx = activeEntry ? entries.findIndex((x) => x.path === activeEntry.path) : -1;
        const delta = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : -1;
        const nextIdx =
          curIdx === -1
            ? 0
            : Math.max(0, Math.min(entries.length - 1, curIdx + delta));
        const nextEntry = entries[nextIdx];
        if (nextEntry) {
          setSelectedPaths(new Set([nextEntry.path]));
          setLastSelectedPath(nextEntry.path);
        }
        return;
      }

      // 750ms Finder type-ahead selection
      if (
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        e.key.length === 1 &&
        e.key !== " " &&
        entries.length > 0
      ) {
        const now = Date.now();
        const prev = typeAheadRef.current;
        const nextBuffer = now - prev.ts > 750 ? e.key.toLowerCase() : prev.buffer + e.key.toLowerCase();
        typeAheadRef.current = { buffer: nextBuffer, ts: now };
        const matched = entries.find((it) => it.name.toLowerCase().startsWith(nextBuffer));
        if (matched) {
          setSelectedPaths(new Set([matched.path]));
          setLastSelectedPath(matched.path);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeEntry,
    activeTabId,
    appInstallOpen,
    appUninstallOpen,
    canGoUp,
    clearSelectionState,
    closeTab,
    commandPaletteOpen,
    currentEjectableVolume,
    emptyBinOpen,
    entries,
    finderClipboard,
    goBack,
    goForward,
    goToOpen,
    handleCopyEntries,
    handleDuplicateEntries,
    handleEjectCurrentVolume,
    handlePasteEntries,
    handleTrashEntries,
    homeDir,
    inBin,
    isActivePane,
    isVirtual,
    itemActions,
    modalRenameEntry,
    navigateTo,
    newFolderOpen,
    openNewTab,
    path,
    query,
    selectedPaths,
    viewMode,
    permanentDeleteOpen,
    renamingPath,
    selectedEntries,
    setInspectorEntry,
    setShowHidden,
    setViewMode,
    showHidden,
    startRenameFor,
    tabs.length,
  ]);

  // Build macOS Path Bar segments ("/", "Users", "dairel", "Downloads")
  const bootVolumeName =
    volumes.find((v) => v.isSystem)?.name || volumes[0]?.name || "Macintosh HD";
  const pathSegments = useMemo(() => {
    if (isVirtual || path === "~") return [];
    const parts = path.split("/").filter(Boolean);
    const segs: Array<{ label: string; fullPath: string; isRoot: boolean }> = [
      { label: bootVolumeName, fullPath: "/", isRoot: true },
    ];
    let acc = "";
    for (const part of parts) {
      acc += `/${part}`;
      segs.push({ label: part, fullPath: acc, isRoot: false });
    }
    return segs;
  }, [bootVolumeName, isVirtual, path]);

  const removeParsedChip = (chip: ParsedFilterChip) => {
    const escaped = chip.raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const prefix = /^\w/.test(chip.raw) ? "\\b" : "";
    const suffix = /\w$/.test(chip.raw) ? "\\b" : "";
    const next = query
      .replace(new RegExp(`${prefix}${escaped}${suffix}`, "i"), "")
      .replace(/\s+/g, " ")
      .trim();
    setQuery(next);
  };

  const primaryVol: VolumeInfo | null = useMemo(() => {
    if (volumes.length === 0) return null;
    if (!isVirtual) {
      const normalized = path.replace(/\/+$/, "") || "/";
      const matched = volumes
        .filter((v) => {
          const mp = v.mountPoint.replace(/\/+$/, "") || "/";
          return mp === "/"
            ? normalized.startsWith("/")
            : normalized === mp || normalized.startsWith(`${mp}/`);
        })
        .sort((a, b) => b.mountPoint.length - a.mountPoint.length)[0];
      if (matched) return matched;
    }
    return volumes.find((v) => v.isSystem) ?? volumes[0] ?? null;
  }, [isVirtual, path, volumes]);
  const title = displayFinderPathTitle(path, homeDir);

  return (
    <div
      onMouseDown={onFocusPane}
      className={cx(
        "flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-background-primary-default",
        dualPane && isActivePane && "ring-1 ring-inset ring-accent-300",
      )}
    >
      {/* 1-to-1 macOS Finder Unified Toolbar */}
      <header
        data-tauri-drag-region={showWindowChromeControls ? true : undefined}
        className="flex h-13 shrink-0 items-center justify-between gap-2.5 border-b border-separator-border bg-background-primary-default px-3.5"
      >
        {/* Left: Back / Forward + Folder Title */}
        <div className="flex min-w-0 items-center gap-1.5">
          <div className="flex items-center">
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiArrowLeftSLine}
              aria-label="Back"
              disabled={!canGoBack}
              onClick={goBack}
            />
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiArrowRightSLine}
              aria-label="Forward"
              disabled={!canGoForward}
              onClick={goForward}
            />
          </div>

          <AnimatePresence mode="wait" initial={false}>
            <motion.h1
              key={path}
              initial={{ opacity: 0, x: activeTab.direction * 6 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: activeTab.direction * -6 }}
              transition={FAST_TRANSITION}
              className="truncate text-headline-medium text-text-primary"
            >
              {title}
            </motion.h1>
          </AnimatePresence>

          {folderKnownTotal !== null && (
            <Chip variant="caption" color="neutral">
              {formatBytes(folderKnownTotal)}
            </Chip>
          )}

          {currentEjectableVolume && (
            <Button
              size="xs"
              variant="secondary"
              leadingIcon={RiEjectLine}
              onClick={() => void handleEjectCurrentVolume()}
              title={`Eject ${currentEjectableVolume.name} (⌘E)`}
            >
              Eject
            </Button>
          )}

          {inBin && selectedEntries.length > 0 && (
            <Button
              size="xs"
              variant="secondary"
              leadingIcon={RiRestartLine}
              onClick={() => void handlePutBackEntries(selectedEntries)}
            >
              Put Back
            </Button>
          )}
          {isTrash && (
            <Button
              size="xs"
              variant="danger"
              leadingIcon={RiDeleteBinLine}
              disabled={(trashInfo?.itemCount ?? entries.length) === 0}
              onClick={() => setEmptyBinOpen(true)}
            >
              Empty Bin…
            </Button>
          )}
        </div>

        {/* Center: macOS Finder 4-View Mode Switcher (Icons / List / Columns / Gallery) */}
        {showWindowChromeControls && (
          <div className="hidden shrink-0 md:block">
            <SegmentedControl
              aria-label="View mode"
              selectedKeys={new Set([viewMode])}
              onSelectionChange={(keys) => {
                const first = [...keys][0];
                if (first) setViewMode(first as FinderViewMode);
              }}
            >
              <SegmentedControlItem id="icons" aria-label="Icons view (⌘1)">
                <RiGridLine className="size-4" aria-hidden />
              </SegmentedControlItem>
              <SegmentedControlItem id="list" aria-label="List view (⌘2)">
                <RiListCheck className="size-4" aria-hidden />
              </SegmentedControlItem>
              <SegmentedControlItem id="columns" aria-label="Columns view (⌘3)">
                <RiLayoutColumnLine className="size-4" aria-hidden />
              </SegmentedControlItem>
              <SegmentedControlItem id="gallery" aria-label="Gallery view (⌘4)">
                <RiGalleryView2 className="size-4" aria-hidden />
              </SegmentedControlItem>
            </SegmentedControl>
          </div>
        )}

        {/* Right: Sort Dropdown, Action Menu, Preview/Dual toggles, Plain-English Search */}
        <div className="flex shrink-0 items-center gap-1.5">
          {/* Sort & View Options Menu */}
          <Dropdown isOpen={sortMenuOpen} onOpenChange={setSortMenuOpen}>
            <DropdownTrigger
              aria-label="Sort and view options"
              className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-body-2-medium text-text-secondary transition-colors hover:bg-background-primary-hover hover:text-text-primary"
            >
              <RiArrowUpDownLine className="size-4" aria-hidden />
            </DropdownTrigger>
            <DropdownPopover aria-label="Sort and view options" variant="compact" placement="bottom end" className="w-52">
              <DropdownGroup label="Sort by">
                {(
                  [
                    { id: "name", label: "Name" },
                    { id: "modified", label: "Date Modified" },
                    { id: "size", label: "Size" },
                    { id: "kind", label: "Kind" },
                  ] as Array<{ id: SortField; label: string }>
                ).map((opt) => (
                  <DropdownItem
                    key={opt.id}
                    selected={sortBy === opt.id}
                    onSelect={() => {
                      handleToggleSort(opt.id);
                      setSortMenuOpen(false);
                    }}
                  >
                    <span className="flex-1 text-start">{opt.label}</span>
                    {sortBy === opt.id && (
                      <span className="text-caption-1-regular text-text-tertiary">
                        {sortAsc ? "Asc" : "Desc"}
                      </span>
                    )}
                  </DropdownItem>
                ))}
              </DropdownGroup>
              <DropdownDivider />
              <DropdownGroup label="View">
                <DropdownItem
                  onSelect={() => {
                    setShowHidden(!showHidden);
                    setSortMenuOpen(false);
                  }}
                >
                  <span className="flex-1 text-start">Hidden Files</span>
                  {showHidden && <RiCheckLine className="size-4 text-accent-600" aria-hidden />}
                </DropdownItem>
                <DropdownItem
                  onSelect={() => {
                    setShowPathBar(!showPathBar);
                    setSortMenuOpen(false);
                  }}
                >
                  <span className="flex-1 text-start">Path Bar</span>
                  {showPathBar && <RiCheckLine className="size-4 text-accent-600" aria-hidden />}
                </DropdownItem>
                <DropdownItem
                  onSelect={() => {
                    setShowStatusBar(!showStatusBar);
                    setSortMenuOpen(false);
                  }}
                >
                  <span className="flex-1 text-start">Status Bar</span>
                  {showStatusBar && <RiCheckLine className="size-4 text-accent-600" aria-hidden />}
                </DropdownItem>
                {(viewMode === "list" || viewMode === "icons") && (
                  <DropdownItem
                    onSelect={() => {
                      setShowPreviewPane((v) => !v);
                      setSortMenuOpen(false);
                    }}
                  >
                    <span className="flex-1 text-start">Preview Pane</span>
                    {showPreviewPane && <RiCheckLine className="size-4 text-accent-600" aria-hidden />}
                  </DropdownItem>
                )}
              </DropdownGroup>
            </DropdownPopover>
          </Dropdown>

          {/* Action Menu (⋯) */}
          <Dropdown isOpen={actionMenuOpen} onOpenChange={setActionMenuOpen}>
            <DropdownTrigger
              aria-label="Folder and selection actions"
              className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-body-2-medium text-text-secondary transition-colors hover:bg-background-primary-hover hover:text-text-primary"
            >
              <RiMoreLine className="size-4" aria-hidden />
            </DropdownTrigger>
            <DropdownPopover aria-label="Actions" variant="compact" placement="bottom end" className="w-56">
              <DropdownGroup>
                <DropdownItem
                  onSelect={() => {
                    setActionMenuOpen(false);
                    openNewTab();
                  }}
                >
                  <RiAddLine className="size-4 text-foreground-icon-secondary" aria-hidden />
                  <span className="flex-1 text-start">New Tab</span>
                  <span className="text-caption-1-regular text-text-tertiary">⌘T</span>
                </DropdownItem>
                <DropdownItem
                  onSelect={() => {
                    setActionMenuOpen(false);
                    setGoToValue(isVirtual ? homeDir : path);
                    setGoToOpen(true);
                  }}
                >
                  <RiFolder3Line className="size-4 text-foreground-icon-secondary" aria-hidden />
                  <span className="flex-1 text-start">Go to Folder…</span>
                  <span className="text-caption-1-regular text-text-tertiary">⇧⌘G</span>
                </DropdownItem>
                {!isVirtual && !inBin && (
                  <DropdownItem
                    onSelect={() => {
                      setActionMenuOpen(false);
                      setNewFolderName("untitled folder");
                      setNewFolderError(null);
                      setNewFolderOpen(true);
                    }}
                  >
                    <RiFolderAddLine className="size-4 text-foreground-icon-secondary" aria-hidden />
                    <span className="flex-1 text-start">New Folder</span>
                    <span className="text-caption-1-regular text-text-tertiary">⇧⌘N</span>
                  </DropdownItem>
                )}
                {!isVirtual && !inBin && finderClipboard && finderClipboard.paths.length > 0 && (
                  <>
                    <DropdownItem
                      onSelect={() => {
                        setActionMenuOpen(false);
                        void handlePasteEntries(false);
                      }}
                    >
                      <RiFileCopyLine className="size-4 text-foreground-icon-secondary" aria-hidden />
                      <span className="flex-1 text-start">
                        Paste {finderClipboard.paths.length} Item(s)
                      </span>
                      <span className="text-caption-1-regular text-text-tertiary">⌘V</span>
                    </DropdownItem>
                    <DropdownItem
                      onSelect={() => {
                        setActionMenuOpen(false);
                        void handlePasteEntries(true);
                      }}
                    >
                      <RiArrowLeftRightLine className="size-4 text-foreground-icon-secondary" aria-hidden />
                      <span className="flex-1 text-start">
                        Move {finderClipboard.paths.length} Item(s) Here
                      </span>
                      <span className="text-caption-1-regular text-text-tertiary">⌥⌘V</span>
                    </DropdownItem>
                  </>
                )}
                {activeEntry && (
                  <>
                    <DropdownItem
                      onSelect={() => {
                        setActionMenuOpen(false);
                        setInspectorEntry(activeEntry);
                      }}
                    >
                      <RiInformationLine className="size-4 text-foreground-icon-secondary" aria-hidden />
                      <span className="flex-1 text-start">Get Info</span>
                      <span className="text-caption-1-regular text-text-tertiary">⌘I</span>
                    </DropdownItem>
                    <DropdownItem
                      onSelect={() => {
                        setActionMenuOpen(false);
                        itemActions.onQuickLook(activeEntry);
                      }}
                    >
                      <RiEyeLine className="size-4 text-foreground-icon-secondary" aria-hidden />
                      <span className="flex-1 text-start">Quick Look</span>
                      <span className="text-caption-1-regular text-text-tertiary">Space</span>
                    </DropdownItem>
                    {!inBin && (
                      <>
                        <DropdownItem
                          onSelect={() => {
                            setActionMenuOpen(false);
                            startRenameFor(activeEntry);
                          }}
                        >
                          <RiEditLine className="size-4 text-foreground-icon-secondary" aria-hidden />
                          <span className="flex-1 text-start">Rename</span>
                          <span className="text-caption-1-regular text-text-tertiary">⌘R</span>
                        </DropdownItem>
                        <DropdownItem
                          onSelect={() => {
                            setActionMenuOpen(false);
                            void handleDuplicateEntries(selectedEntries);
                          }}
                        >
                          <RiFileCopy2Line className="size-4 text-foreground-icon-secondary" aria-hidden />
                          <span className="flex-1 text-start">Duplicate</span>
                          <span className="text-caption-1-regular text-text-tertiary">⌘D</span>
                        </DropdownItem>
                      </>
                    )}
                  </>
                )}
                {!inBin && selectedEntries.length > 0 && (
                  <DropdownItem
                    onSelect={() => {
                      setActionMenuOpen(false);
                      onOpenBatchRename(selectedEntries.map((e) => e.path));
                    }}
                  >
                    <RiEditLine className="size-4 text-foreground-icon-secondary" aria-hidden />
                    <span className="flex-1 text-start">
                      Batch Rename ({selectedEntries.length})…
                    </span>
                  </DropdownItem>
                )}
                {!inBin && dualPane && otherPanePath && !isVirtualFinderPath(otherPanePath) && selectedEntries.length > 0 && (
                  <DropdownItem
                    onSelect={() => {
                      setActionMenuOpen(false);
                      void handleMoveToOtherPane();
                    }}
                  >
                    <RiArrowLeftRightLine className="size-4 text-foreground-icon-secondary" aria-hidden />
                    <span className="flex-1 text-start">Move to Other Pane</span>
                  </DropdownItem>
                )}
              </DropdownGroup>

              {!isVirtual && (
                <>
                  <DropdownDivider />
                  <DropdownGroup label="Pier">
                    <DropdownItem
                      onSelect={() => {
                        setActionMenuOpen(false);
                        onTriggerScan(path);
                      }}
                    >
                      <RiPieChart2Line className="size-4 text-accent-600" aria-hidden />
                      <span className="flex-1 text-start">Scan Folder Size</span>
                    </DropdownItem>
                    <DropdownItem
                      onSelect={() => {
                        setActionMenuOpen(false);
                        void harborApi.openInTerminal(path).catch((err) => toast.error(String(err)));
                      }}
                    >
                      <RiTerminalBoxLine className="size-4 text-foreground-icon-secondary" aria-hidden />
                      <span className="flex-1 text-start">Open in Terminal</span>
                    </DropdownItem>
                    <DropdownItem
                      onSelect={() => {
                        setActionMenuOpen(false);
                        void harborApi.revealInFinder(path).catch((err) => toast.error(String(err)));
                      }}
                    >
                      <RiShareBoxLine className="size-4 text-foreground-icon-secondary" aria-hidden />
                      <span className="flex-1 text-start">Reveal in macOS Finder</span>
                    </DropdownItem>
                  </DropdownGroup>
                </>
              )}

              {selectedEntries.length > 0 && (
                <>
                  <DropdownDivider />
                  {inBin ? (
                    <DropdownItem
                      onSelect={() => {
                        setActionMenuOpen(false);
                        void handlePutBackEntries(selectedEntries);
                      }}
                    >
                      <RiRestartLine className="size-4 text-foreground-icon-secondary" aria-hidden />
                      <span className="flex-1 text-start">Put Back</span>
                    </DropdownItem>
                  ) : (
                    <DropdownItem
                      className="text-text-destructive"
                      onSelect={() => {
                        setActionMenuOpen(false);
                        void handleTrashEntries(selectedEntries);
                      }}
                    >
                      <RiDeleteBinLine className="size-4" aria-hidden />
                      <span className="flex-1 text-start">Move to Bin</span>
                      <span className="text-caption-1-regular opacity-75">⌘⌫</span>
                    </DropdownItem>
                  )}
                </>
              )}
            </DropdownPopover>
          </Dropdown>

          {/* Preview Pane Toggle (for List & Icons views) */}
          {(viewMode === "list" || viewMode === "icons") && (
            <Button
              variant={showPreviewPane ? "secondary" : "ghost"}
              size="xs"
              iconOnly
              leadingIcon={RiLayoutRightLine}
              aria-label="Toggle Preview Pane (⇧⌘P)"
              onClick={() => setShowPreviewPane((v) => !v)}
            />
          )}

          {/* Dual Pane Toggle (Pier power feature) */}
          {showWindowChromeControls && (
            <Button
              variant={dualPane ? "secondary" : "ghost"}
              size="xs"
              iconOnly
              leadingIcon={RiArrowLeftRightLine}
              aria-label="Toggle Dual Pane"
              onClick={() => setDualPane(!dualPane)}
            />
          )}

          {/* macOS Finder Search Field (powered by Pier plain-English parser) */}
          <div ref={searchWrapRef} className="w-[180px] sm:w-[216px]">
            <SearchField
              aria-label="Search folder"
              size="small"
              value={query}
              onChange={setQuery}
              placeholder='Search or "pdfs over 5 mb"'
            />
          </div>
        </div>
      </header>

      {/* Finder Tab Bar (shown when 2+ tabs are open) */}
      <AnimatePresence initial={false}>
        {tabs.length > 1 && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 32, opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={FAST_TRANSITION}
            className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-separator-border bg-background-secondary-default/70 px-2"
          >
            {tabs.map((tab) => {
              const tabPath = tab.entries[tab.index] ?? homeDir;
              const isSelected = tab.id === activeTabId;
              return (
                <div
                  key={tab.id}
                  className={cx(
                    "group flex h-6 max-w-[200px] min-w-[96px] flex-1 items-center gap-1.5 rounded-md px-2 text-caption-1-medium transition-colors",
                    isSelected
                      ? "bg-background-primary-default text-text-primary shadow-2xs ring-1 ring-separator-border"
                      : "text-text-secondary hover:bg-background-primary-hover/70 hover:text-text-primary",
                  )}
                >
                  <button
                    type="button"
                    aria-current={isSelected ? "page" : undefined}
                    onClick={() => selectTab(tab.id)}
                    className="min-w-0 flex-1 cursor-pointer truncate text-start outline-none"
                  >
                    {displayFinderPathTitle(tabPath, homeDir)}
                  </button>
                  <button
                    type="button"
                    aria-label={`Close tab ${displayFinderPathTitle(tabPath, homeDir)}`}
                    onClick={() => closeTab(tab.id)}
                    className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded opacity-60 transition-opacity hover:bg-background-tertiary-default hover:opacity-100 outline-none focus-visible:ring-1 focus-visible:ring-border-focus-ring"
                  >
                    <RiCloseLine className="size-3" aria-hidden />
                  </button>
                </div>
              );
            })}
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiAddLine}
              aria-label="New tab (⌘T)"
              onClick={() => openNewTab()}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Pier Plain-English Parsed Query Chips & Recursive Search Scope */}
      <AnimatePresence initial={false}>
        {(chips.length > 0 || (query.trim().length > 0 && !isVirtual)) && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={FAST_TRANSITION}
            className="shrink-0 overflow-hidden border-b border-separator-border bg-background-secondary-default/45"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {chips.length > 0 && (
                  <>
                    <span className="text-caption-1-medium text-text-tertiary">Filters:</span>
                    <AnimatePresence mode="popLayout">
                      {chips.map((c) => (
                        <motion.span
                          key={c.id}
                          layout
                          initial={{ opacity: 0, scale: 0.88 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={{ opacity: 0, scale: 0.88 }}
                          transition={FAST_TRANSITION}
                        >
                          <Chip variant="caption" color="blue" className="gap-1">
                            <span>{c.label}</span>
                            <button
                              type="button"
                              aria-label={`Remove ${c.label} filter`}
                              onClick={() => removeParsedChip(c)}
                              className="cursor-pointer rounded-sm opacity-75 hover:opacity-100 outline-none focus-visible:ring-1 focus-visible:ring-border-focus-ring"
                            >
                              <RiCloseLine className="size-3" aria-hidden />
                            </button>
                          </Chip>
                        </motion.span>
                      ))}
                    </AnimatePresence>
                  </>
                )}
              </div>
              {query.trim().length > 0 && !isVirtual && (
                <SegmentedControl
                  aria-label="Search scope"
                  selectedKeys={new Set([searchRecursive ? "subfolders" : "folder"])}
                  onSelectionChange={(keys) => {
                    const first = [...keys][0];
                    if (first) setSearchRecursive(first === "subfolders");
                  }}
                >
                  <SegmentedControlItem id="folder">This Folder</SegmentedControlItem>
                  <SegmentedControlItem id="subfolders">Subfolders</SegmentedControlItem>
                </SegmentedControl>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Active Finder View Canvas with smooth view-mode & preview transitions */}
      <div
        onDragOver={(e) => {
          if (isVirtual || inBin || !e.dataTransfer.types.includes(DRAG_MIME)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = e.altKey ? "copy" : "move";
          setPaneDropActive(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setPaneDropActive(false);
        }}
        onDrop={(e) => {
          setPaneDropActive(false);
          const paths = readDraggedPaths(e.dataTransfer);
          if (!isVirtual && !inBin && paths.length > 0) {
            e.preventDefault();
            void handleDropOnTarget(paths, path, e.altKey);
          }
        }}
        className={cx(
          "flex min-h-0 flex-1 overflow-hidden",
          paneDropActive && "ring-2 ring-inset ring-accent-500",
        )}
      >
        <AnimatePresence mode="wait" initial={false}>
          {viewMode === "list" && (
            <motion.div
              key="view-list"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={FAST_TRANSITION}
              className="flex min-h-0 min-w-0 flex-1 overflow-hidden"
            >
              <FinderListView
                entries={entries}
                loading={loading}
                selectedPaths={selectedPaths}
                activePath={activeEntry?.path ?? null}
                renamingPath={renamingPath}
                renameDraft={renameDraft}
                onRenameDraftChange={setRenameDraft}
                onRenameCommit={(e) => void commitInlineRename(e)}
                onRenameCancel={cancelInlineRename}
                onSelect={handleSelect}
                onClearSelection={() => {
                  setSelectedPaths(new Set());
                  setLastSelectedPath(null);
                }}
                onDoubleClick={itemActions.onOpen}
                onDropOnFolder={handleDropOnTarget}
                inTrash={inBin}
                actions={itemActions}
                sortBy={sortBy}
                sortAsc={sortAsc}
                onToggleSort={handleToggleSort}
              />
            </motion.div>
          )}

          {viewMode === "icons" && (
            <motion.div
              key="view-icons"
              initial={{ opacity: 0, scale: 0.99 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.99 }}
              transition={FAST_TRANSITION}
              className="flex min-h-0 min-w-0 flex-1 overflow-hidden"
            >
              <FinderIconView
                entries={entries}
                loading={loading}
                selectedPaths={selectedPaths}
                activePath={activeEntry?.path ?? null}
                renamingPath={renamingPath}
                renameDraft={renameDraft}
                onRenameDraftChange={setRenameDraft}
                onRenameCommit={(e) => void commitInlineRename(e)}
                onRenameCancel={cancelInlineRename}
                onSelect={handleSelect}
                onClearSelection={() => {
                  setSelectedPaths(new Set());
                  setLastSelectedPath(null);
                }}
                onDoubleClick={itemActions.onOpen}
                onDropOnFolder={handleDropOnTarget}
                inTrash={inBin}
                actions={itemActions}
                iconSize={iconSize}
              />
            </motion.div>
          )}

          {viewMode === "columns" && (
            <motion.div
              key="view-columns"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={FAST_TRANSITION}
              className="flex min-h-0 min-w-0 flex-1 overflow-hidden"
            >
              <FinderColumnView
                rootPath={path}
                rootEntries={entries}
                scanId={activeScanId}
                includeHidden={showHidden}
                sortBy={sortBy}
                sortAsc={sortAsc}
                refreshNonce={refreshNonce}
                activeEntry={activeEntry}
                selectedCount={selectedEntries.length}
                selectedBytes={selectedBytes}
                actions={itemActions}
                inTrash={inBin}
                onSelectSingle={(entry) => {
                  onFocusPane();
                  setColumnSelectedEntry(entry);
                  setSelectedPaths(entry ? new Set([entry.path]) : new Set());
                  setLastSelectedPath(entry ? entry.path : null);
                }}
                onNavigate={navigateTo}
                onDropOnFolder={handleDropOnTarget}
              />
            </motion.div>
          )}

          {viewMode === "gallery" && (
            <motion.div
              key="view-gallery"
              initial={{ opacity: 0, scale: 0.99 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.99 }}
              transition={FAST_TRANSITION}
              className="flex min-h-0 min-w-0 flex-1 overflow-hidden"
            >
              <FinderGalleryView
                entries={entries}
                selectedPaths={selectedPaths}
                activeEntry={activeEntry}
                selectedCount={selectedEntries.length}
                selectedBytes={selectedBytes}
                onSelect={handleSelect}
                onDoubleClick={itemActions.onOpen}
                onDropOnFolder={handleDropOnTarget}
                inTrash={inBin}
                actions={itemActions}
              />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Animated Preview Pane Slide-In (List & Icons views) */}
        <AnimatePresence initial={false}>
          {(viewMode === "list" || viewMode === "icons") && showPreviewPane && (
            <motion.div
              key="side-preview"
              initial={{ width: 0, opacity: 0 }}
              animate={{ width: 268, opacity: 1 }}
              exit={{ width: 0, opacity: 0 }}
              transition={PANE_SPRING}
              className="flex shrink-0 overflow-hidden"
            >
              <FinderPreviewPane
                entry={activeEntry}
                selectedCount={selectedEntries.length}
                selectedBytes={selectedBytes}
                onQuickLook={itemActions.onQuickLook}
                onOpen={itemActions.onOpen}
                onGetInfo={itemActions.onGetInfo}
                onMoveToTrash={itemActions.onMoveToTrash}
                onPutBack={itemActions.onPutBack}
                onMountImage={itemActions.onMountImage}
                onInstallApp={itemActions.onInstallApp}
                onOpenPkgInstaller={itemActions.onOpenPkgInstaller}
                onUninstallApp={itemActions.onUninstallApp}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* 1-to-1 macOS Finder Bottom Path Bar */}
      <AnimatePresence initial={false}>
        {showPathBar && pathSegments.length > 0 && (
          <motion.nav
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 28, opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={PANEL_TRANSITION}
            aria-label="Path bar"
            className="flex shrink-0 items-center gap-0.5 overflow-x-auto overflow-y-hidden border-t border-separator-border bg-background-primary-default px-3 text-caption-1-regular text-text-secondary"
          >
            {pathSegments.map((seg, idx) => {
              const isLast = idx === pathSegments.length - 1;
              const isDropTarget = dropSegmentPath === seg.fullPath;
              return (
                <span key={seg.fullPath} className="inline-flex shrink-0 items-center gap-0.5">
                  {idx > 0 && (
                    <RiArrowRightSLine
                      className="size-3.5 text-foreground-icon-tertiary rtl:-scale-x-100"
                      aria-hidden
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => navigateTo(seg.fullPath)}
                    onDragOver={(e) => {
                      if (!e.dataTransfer.types.includes(DRAG_MIME)) return;
                      e.preventDefault();
                      e.stopPropagation();
                      e.dataTransfer.dropEffect = e.altKey ? "copy" : "move";
                      setDropSegmentPath(seg.fullPath);
                    }}
                    onDragLeave={() => {
                      if (dropSegmentPath === seg.fullPath) setDropSegmentPath(null);
                    }}
                    onDrop={(e) => {
                      const paths = readDraggedPaths(e.dataTransfer);
                      if (paths.length === 0) return;
                      e.preventDefault();
                      e.stopPropagation();
                      setDropSegmentPath(null);
                      void handleDropOnTarget(paths, seg.fullPath, e.altKey);
                    }}
                    className={cx(
                      "inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-background-primary-hover hover:text-text-primary outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                      isLast && "font-medium text-text-primary",
                      isDropTarget && "bg-accent-50 ring-2 ring-accent-500",
                    )}
                  >
                    {seg.isRoot ? (
                      <RiHardDrive2Line className="size-3.5 text-foreground-icon-secondary" aria-hidden />
                    ) : (
                      <RiFolder3Line className="size-3.5 text-accent-500" aria-hidden />
                    )}
                    <span>{seg.label}</span>
                  </button>
                </span>
              );
            })}
          </motion.nav>
        )}
      </AnimatePresence>

      {/* 1-to-1 macOS Finder Bottom Status Bar */}
      <AnimatePresence initial={false}>
        {showStatusBar && (
          <motion.footer
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 28, opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={PANEL_TRANSITION}
            className="flex shrink-0 items-center justify-between gap-3 overflow-hidden border-t border-separator-border bg-background-secondary-default/55 px-3.5 text-caption-1-regular text-text-secondary"
          >
            <div className="min-w-0 truncate tabular-nums">
              {selectedEntries.length > 0 ? (
                <>
                  {selectedEntries.length} of {entries.length} selected
                  {selectedBytes > 0 && <> ({formatBytes(selectedBytes)})</>}
                </>
              ) : (
                <>
                  {entries.length} {entries.length === 1 ? "item" : "items"}
                  {folderKnownTotal !== null && folderKnownTotal > 0 && (
                    <> ({formatBytes(folderKnownTotal)})</>
                  )}
                </>
              )}
              {primaryVol && <>, {formatBytes(primaryVol.availableBytes)} available</>}
            </div>

            <div className="flex shrink-0 items-center gap-3">
              {finderClipboard && finderClipboard.paths.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full border border-separator-border bg-background-primary-default px-2 py-0.5 text-[11px] font-medium text-text-secondary">
                  <span>
                    {finderClipboard.paths.length} copied · ⌘V / ⌥⌘V
                  </span>
                  <button
                    type="button"
                    aria-label="Clear Finder clipboard"
                    onClick={() => setFinderClipboard(null)}
                    className="cursor-pointer rounded-sm text-foreground-icon-tertiary hover:text-text-primary outline-none focus-visible:ring-1 focus-visible:ring-border-focus-ring"
                  >
                    <RiCloseLine className="size-3" aria-hidden />
                  </button>
                </span>
              )}
              {showHidden && (
                <span className="text-caption-1-medium text-accent-600">
                  Showing hidden
                </span>
              )}
              {viewMode === "icons" && (
                <div className="w-24">
                  <Slider
                    aria-label="Icon size"
                    thumbLabel="Icon size"
                    showTooltip={false}
                    minValue={40}
                    maxValue={128}
                    step={4}
                    value={iconSize}
                    onChange={setIconSize}
                  />
                </div>
              )}
            </div>
          </motion.footer>
        )}
      </AnimatePresence>

      {/* New Folder Modal (replaces unsupported WKWebView window.prompt) */}
      <Modal
        isOpen={newFolderOpen}
        onOpenChange={(open) => {
          if (!open && !creatingFolder) setNewFolderOpen(false);
        }}
        size="sm"
        isDismissable={!creatingFolder}
      >
        <ModalHeader
          title="New Folder"
          description={`Create a folder inside ${title}.`}
        />
        <ModalBody>
          <Input
            label="Folder name"
            autoFocus
            value={newFolderName}
            onChange={(v) => {
              setNewFolderName(v);
              setNewFolderError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !creatingFolder) void handleCreateNewFolder();
            }}
            isInvalid={!!newFolderError}
            errorMessage={newFolderError ?? undefined}
          />
        </ModalBody>
        <ModalFooter>
          <Button
            variant="secondary"
            disabled={creatingFolder}
            onClick={() => setNewFolderOpen(false)}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={creatingFolder}
            onClick={() => void handleCreateNewFolder()}
          >
            {creatingFolder ? "Creating…" : "Create"}
          </Button>
        </ModalFooter>
      </Modal>

      {/* Rename Modal (used in Columns & Gallery views) */}
      <Modal
        isOpen={!!modalRenameEntry}
        onOpenChange={(open) => {
          if (!open && !modalRenaming) setModalRenameEntry(null);
        }}
        size="sm"
        isDismissable={!modalRenaming}
      >
        <ModalHeader
          title="Rename Item"
          description={modalRenameEntry?.name}
        />
        <ModalBody>
          <Input
            label="New name"
            autoFocus
            value={modalRenameValue}
            onChange={(v) => {
              setModalRenameValue(v);
              setModalRenameError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !modalRenaming) void commitModalRename();
            }}
            isInvalid={!!modalRenameError}
            errorMessage={modalRenameError ?? undefined}
          />
        </ModalBody>
        <ModalFooter>
          <Button
            variant="secondary"
            disabled={modalRenaming}
            onClick={() => setModalRenameEntry(null)}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={modalRenaming}
            onClick={() => void commitModalRename()}
          >
            {modalRenaming ? "Renaming…" : "Rename"}
          </Button>
        </ModalFooter>
      </Modal>

      {/* Go to Folder Modal (⇧⌘G) */}
      <Modal
        isOpen={goToOpen}
        onOpenChange={setGoToOpen}
        size="sm"
      >
        <ModalHeader
          title="Go to Folder"
          description="Jump directly to any path on your Mac."
        />
        <ModalBody className="flex flex-col gap-3">
          <Input
            label="Folder path"
            autoFocus
            placeholder="~/Downloads or /Applications"
            value={goToValue}
            onChange={setGoToValue}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleGoToSubmit();
            }}
          />
          <div className="flex flex-wrap gap-1.5">
            {[
              "~",
              "~/Desktop",
              "~/Documents",
              "~/Downloads",
              "/Applications",
              "/Volumes",
              "~/Library/Caches",
            ].map((target) => (
              <Button
                key={target}
                variant="secondary"
                size="xs"
                onClick={() => {
                  const resolved =
                    target === "~"
                      ? homeDir
                      : target.startsWith("~/")
                        ? `${homeDir.replace(/\/+$/, "")}${target.slice(1)}`
                        : target;
                  setGoToOpen(false);
                  setGoToValue("");
                  navigateTo(resolved);
                }}
              >
                {target}
              </Button>
            ))}
          </div>
          {recentFinderPaths.length > 0 && (
            <div className="space-y-1.5 border-t border-separator-border pt-2.5">
              <div className="text-caption-1-semibold text-text-secondary">Recent</div>
              <div className="flex flex-wrap gap-1.5">
                {recentFinderPaths.slice(0, 4).map((rp) => (
                  <Button
                    key={rp}
                    variant="ghost"
                    size="xs"
                    title={rp}
                    onClick={() => {
                      setGoToOpen(false);
                      setGoToValue("");
                      navigateTo(rp);
                    }}
                  >
                    {displayFinderPathTitle(rp, homeDir)}
                  </Button>
                ))}
              </div>
            </div>
          )}
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" onClick={() => setGoToOpen(false)}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!goToValue.trim()} onClick={handleGoToSubmit}>
            Go
          </Button>
        </ModalFooter>
      </Modal>

      {/* Empty Bin Confirmation Modal */}
      <Modal
        isOpen={emptyBinOpen}
        onOpenChange={(open) => {
          if (!open && !emptyingBin) setEmptyBinOpen(false);
        }}
        role="alertdialog"
        size="sm"
        isDismissable={!emptyingBin}
      >
        <ModalHeader
          title="Empty Bin permanently?"
          description={`${trashInfo?.itemCount ?? entries.length} item(s) · ${formatBytes(trashInfo?.totalBytes ?? 0)} will be permanently erased and cannot be undone.`}
        />
        <ModalFooter>
          <Button variant="secondary" disabled={emptyingBin} onClick={() => setEmptyBinOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            leadingIcon={RiDeleteBinLine}
            disabled={emptyingBin}
            onClick={() => void handleEmptyBin()}
          >
            {emptyingBin ? "Emptying…" : "Empty Bin"}
          </Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}
