import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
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
  isDiskImageExt,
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
} from "@shared/types";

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

  const [navState, setNavState] = useState<{
    entries: string[];
    index: number;
    direction: number;
  }>({
    entries: [initialPath],
    index: 0,
    direction: 1,
  });
  const path = navState.entries[navState.index] ?? initialPath;

  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<SortField>("name");
  const [sortAsc, setSortAsc] = useState(true);
  const [entries, setEntries] = useState<FinderEntry[]>([]);
  const [chips, setChips] = useState<ParsedFilterChip[]>([]);
  const [folderKnownTotal, setFolderKnownTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);

  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [lastSelectedPath, setLastSelectedPath] = useState<string | null>(null);
  const [columnSelectedEntry, setColumnSelectedEntry] = useState<FinderEntry | null>(null);
  const [showPreviewPane, setShowPreviewPane] = useState(false);

  // Inline rename & modal state (replaces broken WKWebView window.prompt!)
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("untitled folder");
  const [newFolderError, setNewFolderError] = useState<string | null>(null);
  const [modalRenameEntry, setModalRenameEntry] = useState<FinderEntry | null>(null);
  const [modalRenameValue, setModalRenameValue] = useState("");
  const [modalRenameError, setModalRenameError] = useState<string | null>(null);

  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [actionMenuOpen, setActionMenuOpen] = useState(false);

  const lastExternalNonceRef = useRef(externalNavNonce);

  const navigateTo = useCallback(
    (nextPath: string) => {
      if (!nextPath) return;
      setNavState((prev) => {
        if (prev.entries[prev.index] === nextPath) return prev;
        const truncated = prev.entries.slice(0, prev.index + 1);
        truncated.push(nextPath);
        return { entries: truncated, index: truncated.length - 1, direction: 1 };
      });
      setSelectedPaths(new Set());
      setLastSelectedPath(null);
      setColumnSelectedEntry(null);
      setRenamingPath(null);
      onPathChange(nextPath);
    },
    [onPathChange],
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
    if (paneId === "left" && navState.entries.length === 1 && navState.entries[0] === "~") {
      setNavState({ entries: [homeDir], index: 0, direction: 1 });
      onPathChange(homeDir);
    } else if (
      paneId === "right" &&
      navState.entries.length === 1 &&
      navState.entries[0].startsWith("~")
    ) {
      const resolved =
        navState.entries[0] === "~" ? homeDir : navState.entries[0].replace("~", homeDir);
      setNavState({ entries: [resolved], index: 0, direction: 1 });
      onPathChange(resolved);
    }
  }, [homeDir, homeReady, navState.entries, onPathChange, paneId]);

  const canGoBack = navState.index > 0;
  const canGoForward = navState.index < navState.entries.length - 1;
  const isVirtual = isVirtualFinderPath(path);
  const canGoUp = !isVirtual && path !== "/" && path !== "~";

  const goBack = useCallback(() => {
    if (navState.index <= 0) return;
    const nextIdx = navState.index - 1;
    const target = navState.entries[nextIdx];
    setNavState((prev) => ({ ...prev, index: nextIdx, direction: -1 }));
    setSelectedPaths(new Set());
    setLastSelectedPath(null);
    setColumnSelectedEntry(null);
    setRenamingPath(null);
    onPathChange(target);
  }, [navState.entries, navState.index, onPathChange]);

  const goForward = useCallback(() => {
    if (navState.index >= navState.entries.length - 1) return;
    const nextIdx = navState.index + 1;
    const target = navState.entries[nextIdx];
    setNavState((prev) => ({ ...prev, index: nextIdx, direction: 1 }));
    setSelectedPaths(new Set());
    setLastSelectedPath(null);
    setColumnSelectedEntry(null);
    setRenamingPath(null);
    onPathChange(target);
  }, [navState.entries, navState.index, onPathChange]);

  // Load directory contents with stale-request cancellation
  useEffect(() => {
    if (!homeReady && path.startsWith("~")) return;
    let cancelled = false;
    setLoading(true);
    void harborApi
      .finderListDirectory({
        path,
        scanId: activeScanId,
        query: query.trim() || null,
        includeHidden: showHidden,
        sortBy,
        sortAsc,
        offset: 0,
        limit: 2500,
      })
      .then((res) => {
        if (cancelled) return;
        setEntries(res.entries);
        setChips(res.parsedChips);
        setFolderKnownTotal(res.folderKnownTotalSize);
        // Prune any selection that no longer exists after delete/rename/refresh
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
        toast.error("Couldn't read folder", {
          description: err instanceof Error ? err.message : String(err),
        });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeScanId, homeReady, path, query, refreshNonce, showHidden, sortAsc, sortBy]);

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
        (sum, e) => sum + (e.isDir && e.sizeIsEstimated ? 0 : e.allocatedSize || e.size),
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
      if (entry.riskTier === "protected") {
        toast.info("Protected by Harbor Pro", {
          description: entry.riskReason ?? "Protected items cannot be renamed.",
        });
        return;
      }
      if (viewMode === "list" || viewMode === "icons") {
        setRenamingPath(entry.path);
        setRenameDraft(entry.name);
      } else {
        setModalRenameEntry(entry);
        setModalRenameValue(entry.name);
        setModalRenameError(null);
      }
    },
    [viewMode],
  );

  const commitInlineRename = useCallback(
    async (entry: FinderEntry) => {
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
    if (!modalRenameEntry) return;
    const nextName = modalRenameValue.trim();
    if (!nextName) {
      setModalRenameError("Enter a filename.");
      return;
    }
    if (nextName === modalRenameEntry.name) {
      setModalRenameEntry(null);
      return;
    }
    try {
      const nextPath = await harborApi.finderRenameItem(modalRenameEntry.path, nextName);
      setModalRenameEntry(null);
      setSelectedPaths(new Set([nextPath]));
      setLastSelectedPath(nextPath);
      bumpFinderRefresh();
      toast.success(`Renamed to "${nextName}"`);
    } catch (err) {
      setModalRenameError(err instanceof Error ? err.message : String(err));
    }
  }, [bumpFinderRefresh, modalRenameEntry, modalRenameValue]);

  const handleCreateNewFolder = useCallback(async () => {
    if (isVirtual) {
      setNewFolderError("Choose a real folder to create a new subfolder.");
      return;
    }
    const name = newFolderName.trim();
    if (!name) {
      setNewFolderError("Folder name cannot be empty.");
      return;
    }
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
    }
  }, [bumpFinderRefresh, isVirtual, newFolderName, path]);

  const handleTrashEntries = useCallback(
    async (targets: FinderEntry[]) => {
      const allowed = targets.filter((e) => e.riskTier !== "protected");
      const blockedCount = targets.length - allowed.length;
      if (allowed.length === 0) {
        toast.info("Protected by Harbor Pro", {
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
            sizeBytes: e.allocatedSize || e.size,
          })),
          mode: "MoveToTrash",
          label: `Finder (${allowed.length} item${allowed.length === 1 ? "" : "s"})`,
        });
        const history = await harborApi.getAuditHistory();
        setScanState({ auditHistory: history, lastTrashBatchId: res.batchId });
        setSelectedPaths(new Set());
        bumpFinderRefresh();

        toast.success(`Moved ${res.succeededCount} item(s) to Bin`, {
          description:
            blockedCount > 0
              ? `${blockedCount} protected item(s) skipped. Undo with ⌘Z.`
              : "Undo anytime with ⌘Z.",
          actions: [
            {
              label: "Undo",
              onClick: () => {
                void harborApi.restoreFromTrash(res.batchId).then(async (rr) => {
                  if (rr.restoredCount > 0) {
                    toast.success(`Restored ${rr.restoredCount} item(s)`);
                    const h = await harborApi.getAuditHistory();
                    setScanState({ auditHistory: h, lastTrashBatchId: null });
                    bumpFinderRefresh();
                  } else if (rr.errors.length > 0) {
                    toast.error("Couldn't restore from Bin", {
                      description: rr.errors[0],
                    });
                  }
                });
              },
            },
          ],
        });
      } catch (err) {
        toast.error("Couldn't move to Bin", {
          description: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [bumpFinderRefresh, setScanState],
  );

  const handleDuplicateEntries = useCallback(
    async (targets: FinderEntry[]) => {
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
    [bumpFinderRefresh],
  );

  const handleMoveToOtherPane = useCallback(async () => {
    if (!otherPanePath || isVirtualFinderPath(otherPanePath) || selectedEntries.length === 0) {
      return;
    }
    try {
      const moved = await harborApi.finderMoveItems(
        selectedEntries.map((e) => e.path),
        otherPanePath,
      );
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

  const itemActions: FinderItemActions = useMemo(
    () => ({
      onOpen: (entry) => {
        if (entry.isDir) navigateTo(entry.path);
        else if (isDiskImageExt(entry.extension)) void handleMountImage(entry);
        else void harborApi.openWithDefault(entry.path);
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
      onDuplicate: (entry) => {
        const targets = selectedPaths.has(entry.path) ? selectedEntries : [entry];
        void handleDuplicateEntries(targets);
      },
      onCopyPath: (entry) => {
        void navigator.clipboard?.writeText(entry.path);
        toast.success("Copied path");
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
      handleDuplicateEntries,
      handleMountImage,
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
      modalRenameEntry
    ) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.isContentEditable;
      if (typing) return;

      // View mode shortcuts ⌘1..⌘4
      if (e.metaKey && !e.shiftKey && !e.altKey) {
        if (e.key === "1") { e.preventDefault(); setViewMode("icons"); return; }
        if (e.key === "2") { e.preventDefault(); setViewMode("list"); return; }
        if (e.key === "3") { e.preventDefault(); setViewMode("columns"); return; }
        if (e.key === "4") { e.preventDefault(); setViewMode("gallery"); return; }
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
        if (e.key.toLowerCase() === "r" && activeEntry) { e.preventDefault(); startRenameFor(activeEntry); return; }
        if (e.key.toLowerCase() === "d" && selectedEntries.length > 0) {
          e.preventDefault();
          void handleDuplicateEntries(selectedEntries);
          return;
        }
        if (e.key === "Backspace" && selectedEntries.length > 0) {
          e.preventDefault();
          void handleTrashEntries(selectedEntries);
          return;
        }
      }

      if (e.metaKey && e.shiftKey && !e.altKey) {
        if (e.key.toLowerCase() === "n" && !isVirtual) {
          e.preventDefault();
          setNewFolderName("untitled folder");
          setNewFolderError(null);
          setNewFolderOpen(true);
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
        if (e.key.toLowerCase() === "c" && activeEntry) {
          e.preventDefault();
          itemActions.onCopyPath(activeEntry);
          return;
        }
        if (e.key.toLowerCase() === "t" && !isVirtual) {
          e.preventDefault();
          void harborApi.openInTerminal(path);
          return;
        }
      }

      // Space -> Native macOS Quick Look
      if (e.code === "Space" && activeEntry && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        itemActions.onQuickLook(activeEntry);
        return;
      }

      // Up / Down row navigation
      if ((e.key === "ArrowDown" || e.key === "ArrowUp") && entries.length > 0 && !e.metaKey) {
        e.preventDefault();
        const curIdx = activeEntry ? entries.findIndex((x) => x.path === activeEntry.path) : -1;
        const delta = e.key === "ArrowDown" ? 1 : -1;
        const nextIdx =
          curIdx === -1
            ? 0
            : Math.max(0, Math.min(entries.length - 1, curIdx + delta));
        const nextEntry = entries[nextIdx];
        if (nextEntry) {
          setSelectedPaths(new Set([nextEntry.path]));
          setLastSelectedPath(nextEntry.path);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeEntry,
    appInstallOpen,
    appUninstallOpen,
    canGoUp,
    commandPaletteOpen,
    currentEjectableVolume,
    entries,
    goBack,
    goForward,
    handleDuplicateEntries,
    handleEjectCurrentVolume,
    handleTrashEntries,
    isActivePane,
    isVirtual,
    itemActions,
    modalRenameEntry,
    navigateTo,
    newFolderOpen,
    path,
    permanentDeleteOpen,
    selectedEntries,
    setInspectorEntry,
    setShowHidden,
    setViewMode,
    showHidden,
    startRenameFor,
  ]);

  // Build macOS Path Bar segments ("/", "Users", "dairel", "Downloads")
  const pathSegments = useMemo(() => {
    if (isVirtual || path === "~") return [];
    const parts = path.split("/").filter(Boolean);
    const segs: Array<{ label: string; fullPath: string; isRoot: boolean }> = [
      { label: "Macintosh HD", fullPath: "/", isRoot: true },
    ];
    let acc = "";
    for (const part of parts) {
      acc += `/${part}`;
      segs.push({ label: part, fullPath: acc, isRoot: false });
    }
    return segs;
  }, [isVirtual, path]);

  const removeParsedChip = (chip: ParsedFilterChip) => {
    const next = query
      .replace(new RegExp(chip.raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), "")
      .replace(/\s+/g, " ")
      .trim();
    setQuery(next);
  };

  const primaryVol = volumes[0];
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
              initial={{ opacity: 0, x: navState.direction * 6 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: navState.direction * -6 }}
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
                {!isVirtual && (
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
                {selectedEntries.length > 0 && (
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
                {dualPane && otherPanePath && !isVirtualFinderPath(otherPanePath) && selectedEntries.length > 0 && (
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
                  <DropdownGroup label="Harbor Pro">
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
                        void harborApi.openInTerminal(path);
                      }}
                    >
                      <RiTerminalBoxLine className="size-4 text-foreground-icon-secondary" aria-hidden />
                      <span className="flex-1 text-start">Open in Terminal</span>
                    </DropdownItem>
                    <DropdownItem
                      onSelect={() => {
                        setActionMenuOpen(false);
                        void harborApi.revealInFinder(path);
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

          {/* Dual Pane Toggle (Harbor Pro power feature) */}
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

          {/* macOS Finder Search Field (powered by Harbor Pro plain-English parser) */}
          <div className="w-[180px] sm:w-[216px]">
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

      {/* Harbor Pro Plain-English Parsed Query Chips */}
      <AnimatePresence initial={false}>
        {chips.length > 0 && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={FAST_TRANSITION}
            className="shrink-0 overflow-hidden border-b border-separator-border bg-background-secondary-default/45"
          >
            <div className="flex flex-wrap items-center gap-1.5 px-3.5 py-1.5">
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
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Active Finder View Canvas with smooth view-mode & preview transitions */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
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
                renamingPath={renamingPath}
                renameDraft={renameDraft}
                onRenameDraftChange={setRenameDraft}
                onRenameCommit={(e) => void commitInlineRename(e)}
                onRenameCancel={() => setRenamingPath(null)}
                onSelect={handleSelect}
                onClearSelection={() => {
                  setSelectedPaths(new Set());
                  setLastSelectedPath(null);
                }}
                onDoubleClick={itemActions.onOpen}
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
                renamingPath={renamingPath}
                renameDraft={renameDraft}
                onRenameDraftChange={setRenameDraft}
                onRenameCommit={(e) => void commitInlineRename(e)}
                onRenameCancel={() => setRenamingPath(null)}
                onSelect={handleSelect}
                onClearSelection={() => {
                  setSelectedPaths(new Set());
                  setLastSelectedPath(null);
                }}
                onDoubleClick={itemActions.onOpen}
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
                onSelectSingle={(entry) => {
                  onFocusPane();
                  setColumnSelectedEntry(entry);
                  setSelectedPaths(entry ? new Set([entry.path]) : new Set());
                  setLastSelectedPath(entry ? entry.path : null);
                }}
                onNavigate={navigateTo}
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
                    className={cx(
                      "inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-background-primary-hover hover:text-text-primary outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                      isLast && "font-medium text-text-primary",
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
                </>
              )}
              {primaryVol && <>, {formatBytes(primaryVol.availableBytes)} available</>}
            </div>

            <div className="flex shrink-0 items-center gap-3">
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
        onOpenChange={setNewFolderOpen}
        size="sm"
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
              if (e.key === "Enter") void handleCreateNewFolder();
            }}
            isInvalid={!!newFolderError}
            errorMessage={newFolderError ?? undefined}
          />
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" onClick={() => setNewFolderOpen(false)}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void handleCreateNewFolder()}>
            Create
          </Button>
        </ModalFooter>
      </Modal>

      {/* Rename Modal (used in Columns & Gallery views) */}
      <Modal
        isOpen={!!modalRenameEntry}
        onOpenChange={(open) => {
          if (!open) setModalRenameEntry(null);
        }}
        size="sm"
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
              if (e.key === "Enter") void commitModalRename();
            }}
            isInvalid={!!modalRenameError}
            errorMessage={modalRenameError ?? undefined}
          />
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" onClick={() => setModalRenameEntry(null)}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void commitModalRename()}>
            Rename
          </Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}
