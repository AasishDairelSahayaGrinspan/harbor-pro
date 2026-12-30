import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  RiApps2Line,
  RiArrowDownSLine,
  RiComputerLine,
  RiDeleteBinLine,
  RiDiscLine,
  RiDownload2Line,
  RiEjectLine,
  RiFileCopyLine,
  RiFileTextLine,
  RiFolder3Line,
  RiHardDrive2Line,
  RiHome5Line,
  RiMoonLine,
  RiPieChart2Line,
  RiSearchLine,
  RiShieldLine,
  RiSparklingLine,
  RiSunLine,
  RiTimeLine,
  RiUsbLine,
} from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { Counter } from "@/components/base/badges/counter";
import { Kbd } from "@/components/base/kbd/kbd";
import { Spinner } from "@/components/base/spinner/spinner";
import { Toaster, toast } from "@/components/base/toast/toast";
import { ScrollFade, useScrollFade } from "@/components/foundations/scroll-fade/scroll-fade";
import { AppCommandPalette } from "@/components/shell/AppCommandPalette";
import { FinderWorkspace } from "@/workspaces/FinderWorkspace";
import { useHarborStore } from "@/store/useHarborStore";
import { harborApi, isTauriRuntime } from "@/lib/tauri";
import {
  FINDER_TAG_COLORS,
  formatBytes,
  formatCount,
  isTrashFinderPath,
  isVirtualFinderPath,
} from "@/lib/format";
import { AnimatedCount, FAST_TRANSITION, MAC_EASE, MAC_SPRING, PANEL_TRANSITION } from "@/lib/motion";
import { cx } from "@/utils/cx";
import type { ThemeMode, VolumeInfo, WorkspaceId } from "@shared/types";

const AppsWorkspace = lazy(() =>
  import("@/workspaces/AppsWorkspace").then((m) => ({ default: m.AppsWorkspace })),
);
const DiskMapWorkspace = lazy(() =>
  import("@/workspaces/DiskMapWorkspace").then((m) => ({ default: m.DiskMapWorkspace })),
);
const SmartCleanWorkspace = lazy(() =>
  import("@/workspaces/SmartCleanWorkspace").then((m) => ({ default: m.SmartCleanWorkspace })),
);
const DuplicatesWorkspace = lazy(() =>
  import("@/workspaces/DuplicatesWorkspace").then((m) => ({ default: m.DuplicatesWorkspace })),
);
const InspectorDrawer = lazy(() =>
  import("@/components/shell/InspectorDrawer").then((m) => ({ default: m.InspectorDrawer })),
);
const PermanentDeleteModal = lazy(() =>
  import("@/components/shell/PermanentDeleteModal").then((m) => ({ default: m.PermanentDeleteModal })),
);
const AppInstallModal = lazy(() =>
  import("@/components/shell/AppInstallModal").then((m) => ({ default: m.AppInstallModal })),
);
const AppUninstallModal = lazy(() =>
  import("@/components/shell/AppUninstallModal").then((m) => ({ default: m.AppUninstallModal })),
);

const TOOL_TITLES: Record<WorkspaceId, string> = {
  finder: "Finder",
  apps: "App Manager",
  "disk-map": "Disk Map",
  "smart-clean": "Smart Clean",
  duplicates: "Duplicates",
};

function SidebarSection({
  label,
  open,
  onToggle,
  children,
}: {
  label: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <section className="space-y-0.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="group flex w-full cursor-pointer items-center justify-between px-2 py-1 text-start text-[11px] font-semibold tracking-wide text-text-tertiary transition-colors hover:text-text-secondary outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
      >
        <span>{label}</span>
        <motion.span
          animate={{ rotate: open ? 0 : -90 }}
          transition={FAST_TRANSITION}
          className="inline-flex opacity-0 transition-opacity group-hover:opacity-100"
          style={open ? undefined : { opacity: 0.7 }}
        >
          <RiArrowDownSLine className="size-3.5" aria-hidden />
        </motion.span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="section-body"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={PANEL_TRANSITION}
            className="overflow-hidden"
          >
            <div className="space-y-0.5 pt-0.5">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

function SidebarActivePill() {
  return (
    <motion.span
      layoutId="pier-sidebar-pill"
      transition={MAC_SPRING}
      aria-hidden
      className="pointer-events-none absolute inset-0 rounded-lg bg-background-tertiary-default shadow-2xs"
    />
  );
}

export default function App() {
  const workspace = useHarborStore((s) => s.workspace);
  const setWorkspace = useHarborStore((s) => s.setWorkspace);
  const themeMode = useHarborStore((s) => s.themeMode);
  const setThemeMode = useHarborStore((s) => s.setThemeMode);
  const homeDir = useHarborStore((s) => s.homeDir);
  const setHomeDir = useHarborStore((s) => s.setHomeDir);
  const volumes = useHarborStore((s) => s.volumes);
  const setVolumes = useHarborStore((s) => s.setVolumes);
  const trashInfo = useHarborStore((s) => s.trashInfo);
  const setTrashInfo = useHarborStore((s) => s.setTrashInfo);
  const permissions = useHarborStore((s) => s.permissions);
  const setPermissions = useHarborStore((s) => s.setPermissions);
  const activeScanId = useHarborStore((s) => s.activeScanId);
  const isScanning = useHarborStore((s) => s.isScanning);
  const scanProgress = useHarborStore((s) => s.scanProgress);
  const setScanState = useHarborStore((s) => s.setScanState);
  const setStagedItemIds = useHarborStore((s) => s.setStagedItemIds);
  const setCommandPaletteOpen = useHarborStore((s) => s.setCommandPaletteOpen);
  const lastTrashBatchId = useHarborStore((s) => s.lastTrashBatchId);
  const cleanupReport = useHarborStore((s) => s.cleanupReport);
  const customCleanupRules = useHarborStore((s) => s.customCleanupRules);
  const finderPath = useHarborStore((s) => s.finderPath);
  const navigateFinder = useHarborStore((s) => s.navigateFinder);
  const finderRefreshNonce = useHarborStore((s) => s.finderRefreshNonce);
  const bumpFinderRefresh = useHarborStore((s) => s.bumpFinderRefresh);

  const sidebarFade = useScrollFade();

  const [secFavorites, setSecFavorites] = useState(true);
  const [secTools, setSecTools] = useState(true);
  const [secLocations, setSecLocations] = useState(true);
  const [secTags, setSecTags] = useState(true);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [appsRefreshNonce, setAppsRefreshNonce] = useState(0);

  // Sync .dark class with themeMode & OS appearance
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const dark = themeMode === "dark" || (themeMode === "system" && mq.matches);
      document.documentElement.classList.toggle("dark", dark);
    };
    apply();
    if (themeMode === "system") {
      mq.addEventListener("change", apply);
      return () => mq.removeEventListener("change", apply);
    }
  }, [themeMode]);

  const refreshVolumes = useCallback(async () => {
    try {
      const vols = await harborApi.getDiskVolumes();
      setVolumes(vols);
    } catch {
      // Ignore transient volume errors
    }
  }, [setVolumes]);

  const refreshTrashInfo = useCallback(async () => {
    try {
      const info = await harborApi.getTrashInfo();
      setTrashInfo(info);
    } catch {
      // Ignore transient trash read errors
    }
  }, [setTrashInfo]);

  const lastHydratedRulesSigRef = useRef<string | null>(null);
  const ejectingMountsRef = useRef<Set<string>>(new Set());
  const restoringUndoRef = useRef(false);

  const hydrateFromScan = useCallback(
    async (scanId: string) => {
      try {
        const rules = useHarborStore.getState().customCleanupRules;
        const hydratedSig = `${scanId}:${JSON.stringify(rules)}`;
        const [tm, report, audit, vols, trash] = await Promise.all([
          harborApi.getTreemapBuckets(scanId, 0, 2, 1.5),
          harborApi.runCleanupClassifier(scanId, rules),
          harborApi.getAuditHistory(),
          harborApi.getDiskVolumes(),
          harborApi.getTrashInfo(),
        ]);
        const autoStaged = new Set<string>();
        for (const g of report.groups) {
          if (g.riskTier === "safe") {
            for (const it of g.items) {
              if (it.autoSelected) autoStaged.add(it.id);
            }
          }
        }
        lastHydratedRulesSigRef.current = hydratedSig;
        setStagedItemIds(autoStaged);
        setVolumes(vols);
        setTrashInfo(trash);
        setScanState({
          activeScanId: scanId,
          treemap: tm,
          cleanupReport: report,
          auditHistory: audit,
        });
        bumpFinderRefresh();
      } catch (err) {
        toast.error("Couldn't load scan summary", {
          description: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [bumpFinderRefresh, setScanState, setStagedItemIds, setTrashInfo, setVolumes],
  );

  // Re-run classifier automatically when custom rules change on an active scan
  const rulesSig = useMemo(
    () => JSON.stringify(customCleanupRules),
    [customCleanupRules],
  );
  useEffect(() => {
    if (!activeScanId) return;
    const currentSig = `${activeScanId}:${rulesSig}`;
    if (lastHydratedRulesSigRef.current === currentSig) return;
    let cancelled = false;
    void harborApi
      .runCleanupClassifier(activeScanId, customCleanupRules)
      .then((report) => {
        if (cancelled) return;
        lastHydratedRulesSigRef.current = currentSig;
        const validIds = new Set<string>();
        const autoSafeIds: string[] = [];
        for (const g of report.groups) {
          if (g.riskTier === "protected") continue;
          for (const it of g.items) {
            validIds.add(it.id);
            if (g.id === "custom-rules-safe" && it.autoSelected) {
              autoSafeIds.push(it.id);
            }
          }
        }
        const prevStaged = useHarborStore.getState().stagedItemIds;
        const nextStaged = new Set<string>();
        for (const id of prevStaged) {
          if (validIds.has(id)) nextStaged.add(id);
        }
        for (const id of autoSafeIds) {
          nextStaged.add(id);
        }
        setStagedItemIds(nextStaged);
        setScanState({ cleanupReport: report });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeScanId, rulesSig]); // eslint-disable-line react-hooks/exhaustive-deps

  const hydrateRef = useRef(hydrateFromScan);
  hydrateRef.current = hydrateFromScan;

  useEffect(() => {
    let active = true;
    const unlisteners: Array<() => void> = [];

    const init = async () => {
      const [homeRes, volsRes, permsRes, auditRes, trashRes] = await Promise.allSettled([
        harborApi.getHomeDir(),
        harborApi.getDiskVolumes(),
        harborApi.checkFullDiskAccess(),
        harborApi.getAuditHistory(),
        harborApi.getTrashInfo(),
      ]);
      if (!active) return;
      if (homeRes.status === "fulfilled") setHomeDir(homeRes.value);
      if (volsRes.status === "fulfilled") setVolumes(volsRes.value);
      if (permsRes.status === "fulfilled") setPermissions(permsRes.value);
      if (trashRes.status === "fulfilled") setTrashInfo(trashRes.value);
      if (auditRes.status === "fulfilled") setScanState({ auditHistory: auditRes.value });

      const un1 = await harborApi.onScanProgress((ev) => {
        const cur = useHarborStore.getState();
        if (cur.scanJobId && ev.jobId !== cur.scanJobId) return;
        if (!cur.isScanning && !cur.scanJobId) return;
        setScanState({
          scanProgress: ev,
          isScanning:
            ev.phase === "walking" ||
            ev.phase === "aggregating" ||
            ev.phase === "paused",
          isScanPaused: ev.phase === "paused",
        });
      });
      const un2 = await harborApi.onScanComplete(async (ev) => {
        const cur = useHarborStore.getState();
        if (cur.scanJobId && ev.jobId !== cur.scanJobId) return;
        setScanState({ isScanning: false, isScanPaused: false, scanJobId: null });
        if (ev.error) {
          toast.error("Scan failed", { description: ev.error });
          return;
        }
        if (ev.cancelled) {
          toast("Scan cancelled");
          return;
        }
        toast.success(`Mapped ${formatCount(ev.totalFiles)} files`, {
          description: `${formatBytes(ev.totalAllocatedBytes)} in ${(ev.elapsedMs / 1000).toFixed(1)}s`,
        });
        await hydrateRef.current(ev.jobId);
      });
      const un3 = await harborApi.onDuplicateProgress((ev) => {
        const cur = useHarborStore.getState();
        if (!cur.isScanningDuplicates) return;
        if (cur.dupJobId && ev.jobId !== cur.dupJobId) return;
        setScanState({ dupProgress: ev });
      });
      const un4 = await harborApi.onDuplicateComplete((res) => {
        const cur = useHarborStore.getState();
        if (cur.dupJobId && res.jobId !== cur.dupJobId) return;
        setScanState({ isScanningDuplicates: false, dupJobId: null });
        if (res.cancelled) {
          return;
        }
        setScanState({ dupResult: res });
        if (res.totalGroups === 0) {
          toast.info("No duplicate files found");
          return;
        }
        toast.success(`Found ${res.totalGroups} duplicate group(s)`, {
          description: `${formatBytes(res.totalReclaimableBytes)} reclaimable`,
        });
      });
      unlisteners.push(un1, un2, un3, un4);
    };

    void init();
    return () => {
      active = false;
      for (const u of unlisteners) u();
    };
  }, [setHomeDir, setPermissions, setScanState, setTrashInfo, setVolumes]);

  useEffect(() => {
    const onFocus = () => {
      void refreshVolumes();
      void refreshTrashInfo();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refreshTrashInfo, refreshVolumes]);

  useEffect(() => {
    if (finderRefreshNonce > 0) {
      void refreshTrashInfo();
    }
  }, [finderRefreshNonce, refreshTrashInfo]);

  const handleEjectVolume = useCallback(
    async (vol: VolumeInfo, force = false) => {
      if (ejectingMountsRef.current.has(vol.mountPoint)) return;
      ejectingMountsRef.current.add(vol.mountPoint);
      try {
        await harborApi.unmountVolume(vol.mountPoint, force);
        const curPath = useHarborStore.getState().finderPath;
        if (curPath === vol.mountPoint || curPath.startsWith(`${vol.mountPoint}/`)) {
          navigateFinder(homeDir);
        }
        await refreshVolumes();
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
                  void handleEjectVolume(vol, true);
                },
              },
            ],
          });
        } else {
          toast.error(`Couldn't force eject ${vol.name}`, { description: msg });
        }
      } finally {
        ejectingMountsRef.current.delete(vol.mountPoint);
      }
    },
    [bumpFinderRefresh, homeDir, navigateFinder, refreshVolumes],
  );

  const handleStartScan = useCallback(
    async (target?: string) => {
      const dest = target ?? homeDir;
      if (!isTauriRuntime()) {
        toast.info("Open the Pier desktop app to scan local disks.");
        return;
      }
      const prevJobId = useHarborStore.getState().scanJobId;
      if (prevJobId) {
        void harborApi.cancelScan(prevJobId).catch(() => {});
      }
      setScanState({ isScanning: true, isScanPaused: false, scanJobId: null, scanTarget: dest });
      try {
        const jobId = await harborApi.startScan(dest, {
          includeHidden: true,
          skipCloudUnmaterialized: true,
          followSymlinks: false,
        });
        if (useHarborStore.getState().isScanning) {
          setScanState({ scanJobId: jobId });
        }
      } catch (err) {
        setScanState({ isScanning: false });
        toast.error("Couldn't start scan", {
          description: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [homeDir, setScanState],
  );

  const handleDrillDown = useCallback(
    async (nodeId: number) => {
      if (!activeScanId) return;
      try {
        const tm = await harborApi.getTreemapBuckets(activeScanId, nodeId, 2, 1.5);
        setScanState({ treemap: tm });
      } catch (err) {
        toast.error(String(err));
      }
    },
    [activeScanId, setScanState],
  );

  // Global shortcuts: ⌘K Command Palette, ⌘Z Undo last Bin batch
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.isContentEditable;

      if (e.metaKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandPaletteOpen(!useHarborStore.getState().commandPaletteOpen);
        return;
      }
      const s = useHarborStore.getState();
      const modalOpen =
        s.commandPaletteOpen ||
        s.permanentDeleteOpen ||
        s.appInstallPath !== null ||
        s.appUninstallPath !== null;
      if (
        e.metaKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === "z" &&
        !typing &&
        !modalOpen &&
        lastTrashBatchId &&
        !restoringUndoRef.current
      ) {
        e.preventDefault();
        restoringUndoRef.current = true;
        void harborApi
          .restoreFromTrash(lastTrashBatchId)
          .then(async (res) => {
            if (res.restoredCount > 0) {
              if (res.errors.length > 0) {
                toast.info(
                  `Restored ${res.restoredCount} item(s), ${res.errors.length} failed`,
                  { description: res.errors[0] },
                );
              } else {
                toast.success(`Restored ${res.restoredCount} item(s) from Bin`);
              }
              const [h, vols, trash] = await Promise.all([
                harborApi.getAuditHistory(),
                harborApi.getDiskVolumes(),
                harborApi.getTrashInfo(),
              ]);
              setVolumes(vols);
              setTrashInfo(trash);
              setScanState({ auditHistory: h, lastTrashBatchId: null });
              bumpFinderRefresh();
            } else if (res.errors.length > 0) {
              toast.error("Couldn't restore from Bin", { description: res.errors[0] });
            }
          })
          .catch((err) => toast.error(String(err)))
          .finally(() => {
            restoringUndoRef.current = false;
          });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [bumpFinderRefresh, lastTrashBatchId, setCommandPaletteOpen, setScanState, setTrashInfo, setVolumes]);

  const handleDropOnFavorite = async (
    favId: string,
    targetPath: string,
    e: React.DragEvent,
  ) => {
    e.preventDefault();
    setDropTargetId(null);
    const raw = e.dataTransfer.getData("application/x-pier-paths");
    if (!raw) return;
    let paths: string[] = [];
    try {
      paths = JSON.parse(raw) as string[];
    } catch {
      return;
    }
    if (paths.length === 0) return;

    if (isTrashFinderPath(targetPath)) {
      try {
        const res = await harborApi.executeCleanup({
          items: paths.map((p) => ({
            id: p,
            path: p,
            riskTier: "review",
            sizeBytes: 0,
          })),
          mode: "MoveToTrash",
          label: `Bin (${paths.length} item${paths.length === 1 ? "" : "s"})`,
        });
        const [h, trash] = await Promise.all([
          harborApi.getAuditHistory(),
          harborApi.getTrashInfo(),
        ]);
        setTrashInfo(trash);
        setScanState({
          auditHistory: h,
          ...(res.succeededCount > 0 ? { lastTrashBatchId: res.batchId } : {}),
        });
        bumpFinderRefresh();
        const firstErr = res.outcomes.find((o) => o.error)?.error;
        if (res.failedCount > 0 && res.succeededCount === 0) {
          toast.error(`Couldn't move ${res.failedCount} item(s) to Bin`, {
            description: firstErr ?? undefined,
          });
        } else if (res.failedCount > 0) {
          toast.info(`Moved ${res.succeededCount} item(s) to Bin, ${res.failedCount} failed`, {
            description: firstErr ?? undefined,
          });
        } else if (res.succeededCount > 0) {
          toast.success(`Moved ${res.succeededCount} item(s) to Bin`);
        }
      } catch (err) {
        toast.error("Couldn't move to Bin", {
          description: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }

    if (isVirtualFinderPath(targetPath)) return;
    const normTarget = targetPath.length > 1 ? targetPath.replace(/\/+$/, "") : targetPath;
    const filteredPaths = paths.filter((rawPath) => {
      const p = rawPath.length > 1 ? rawPath.replace(/\/+$/, "") : rawPath;
      if (p === normTarget || normTarget.startsWith(`${p}/`)) return false;
      const lastSlash = p.lastIndexOf("/");
      const parent = lastSlash > 0 ? p.slice(0, lastSlash) : "/";
      if (!e.altKey && parent === normTarget) return false;
      return true;
    });
    if (filteredPaths.length === 0) return;

    try {
      if (e.altKey) {
        const created = await harborApi.finderCopyItems(filteredPaths, targetPath);
        if (created.length > 0) {
          toast.success(`Copied ${created.length} item(s) to ${favId}`);
        } else {
          toast.info("No items were copied");
        }
      } else {
        const moved = await harborApi.finderMoveItems(filteredPaths, targetPath);
        if (moved > 0) {
          toast.success(`Moved ${moved} item(s) to ${favId}`);
        } else {
          toast.info("No items were moved");
        }
      }
      bumpFinderRefresh();
    } catch (err) {
      toast.error("Couldn't transfer items", {
        description: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const favorites = useMemo(
    () => [
      { id: "recents", label: "Recents", path: "pier://recents", icon: RiTimeLine },
      { id: "apps", label: "Applications", path: "/Applications", icon: RiApps2Line },
      { id: "desktop", label: "Desktop", path: homeDir === "~" ? "~/Desktop" : `${homeDir}/Desktop`, icon: RiComputerLine },
      { id: "documents", label: "Documents", path: homeDir === "~" ? "~/Documents" : `${homeDir}/Documents`, icon: RiFileTextLine },
      { id: "downloads", label: "Downloads", path: homeDir === "~" ? "~/Downloads" : `${homeDir}/Downloads`, icon: RiDownload2Line },
      { id: "home", label: homeDir === "~" ? "Home" : homeDir.split("/").pop() || "Home", path: homeDir, icon: RiHome5Line },
      { id: "bin", label: "Bin", path: "pier://trash", icon: RiDeleteBinLine },
    ],
    [homeDir],
  );

  const pierTools: Array<{
    id: Exclude<WorkspaceId, "finder">;
    label: string;
    icon: typeof RiPieChart2Line;
  }> = [
    { id: "disk-map", label: "Disk Map", icon: RiPieChart2Line },
    { id: "smart-clean", label: "Smart Clean", icon: RiSparklingLine },
    { id: "duplicates", label: "Duplicates", icon: RiFileCopyLine },
    { id: "apps", label: "App Manager", icon: RiApps2Line },
  ];

  const themeOptions: Array<{ id: ThemeMode; label: string; icon: typeof RiSunLine }> = [
    { id: "light", label: "Light theme", icon: RiSunLine },
    { id: "system", label: "System theme", icon: RiComputerLine },
    { id: "dark", label: "Dark theme", icon: RiMoonLine },
  ];

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-background-primary-default">
      {/* 1-to-1 macOS Finder Left Sidebar */}
      <aside className="flex w-[228px] shrink-0 flex-col border-e border-separator-border bg-background-secondary-default select-none">
        {/* Native macOS Overlay traffic-lights drag clearance */}
        <div
          data-tauri-drag-region
          className="flex h-11 shrink-0 items-center justify-between px-3"
        >
          <span className="ps-14 text-caption-1-semibold text-text-secondary">Pier</span>
          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            title="Command Palette (⌘K)"
            onClick={() => setCommandPaletteOpen(true)}
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-caption-1-regular text-text-tertiary transition-colors hover:bg-background-secondary-hover hover:text-text-secondary outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
          >
            <RiSearchLine className="size-3.5" aria-hidden />
            <Kbd>⌘K</Kbd>
          </motion.button>
        </div>

        {/* Scrollable Finder Sidebar Sections with BoardUI ScrollFade */}
        <div className="relative min-h-0 flex-1">
          <nav
            aria-label="Finder sidebar"
            onScroll={sidebarFade.onScroll}
            className="flex h-full flex-col gap-3.5 overflow-y-auto overscroll-contain px-2.5 pb-4"
          >
            {/* Favorites */}
            <SidebarSection
              label="Favorites"
              open={secFavorites}
              onToggle={() => setSecFavorites((v) => !v)}
            >
              {favorites.map((fav) => {
                const Icon = fav.icon;
                const active =
                  workspace === "finder" &&
                  (finderPath === fav.path ||
                    (fav.id === "recents" && finderPath === "harbor://recents") ||
                    (fav.id === "bin" && isTrashFinderPath(finderPath)));
                const isDropAllowed =
                  fav.id === "bin" || !isVirtualFinderPath(fav.path);
                const isDropping = dropTargetId === fav.id;
                const binBadge =
                  fav.id === "bin" && trashInfo && trashInfo.itemCount > 0
                    ? formatBytes(trashInfo.totalBytes)
                    : null;

                return (
                  <button
                    key={fav.id}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => navigateFinder(fav.path)}
                    onDragOver={(e) => {
                      if (!isDropAllowed) return;
                      if (e.dataTransfer.types.includes("application/x-pier-paths")) {
                        e.preventDefault();
                        e.dataTransfer.dropEffect =
                          fav.id === "bin" ? "move" : e.altKey ? "copy" : "move";
                        setDropTargetId(fav.id);
                      }
                    }}
                    onDragLeave={() => {
                      if (dropTargetId === fav.id) setDropTargetId(null);
                    }}
                    onDrop={(e) => {
                      if (!isDropAllowed) return;
                      void handleDropOnFavorite(fav.label, fav.path, e);
                    }}
                    className={cx(
                      "relative flex h-7 w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 text-body-2-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                      active
                        ? "text-text-primary"
                        : "text-text-primary hover:bg-background-secondary-hover/70",
                      isDropping && "ring-2 ring-accent-500 bg-accent-50/40",
                    )}
                  >
                    {active && <SidebarActivePill />}
                    <span className="relative z-10 flex min-w-0 items-center gap-2">
                      <Icon className="size-4 shrink-0 text-accent-500" aria-hidden />
                      <span className="truncate">{fav.label}</span>
                    </span>
                    {binBadge && (
                      <span className="relative z-10 font-mono text-[10px] text-text-tertiary tabular-nums">
                        {binBadge}
                      </span>
                    )}
                  </button>
                );
              })}
            </SidebarSection>

            {/* Pier Tools */}
            <SidebarSection
              label="Pier Tools"
              open={secTools}
              onToggle={() => setSecTools((v) => !v)}
            >
              {pierTools.map((tool) => {
                const Icon = tool.icon;
                const active = workspace === tool.id;
                const safeCount =
                  tool.id === "smart-clean" && cleanupReport && cleanupReport.safeCount > 0
                    ? cleanupReport.safeCount
                    : null;
                return (
                  <button
                    key={tool.id}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => setWorkspace(tool.id)}
                    className={cx(
                      "relative flex h-7 w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 text-body-2-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                      active
                        ? "text-text-primary"
                        : "text-text-primary hover:bg-background-secondary-hover/70",
                    )}
                  >
                    {active && <SidebarActivePill />}
                    <span className="relative z-10 flex min-w-0 items-center gap-2">
                      <Icon className="size-4 shrink-0 text-accent-500" aria-hidden />
                      <span className="truncate">{tool.label}</span>
                    </span>
                    <span className="relative z-10">
                      {tool.id === "disk-map" && isScanning ? (
                        <Spinner size="xs" />
                      ) : safeCount !== null ? (
                        <Counter color="primary">{safeCount}</Counter>
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </SidebarSection>

            {/* Locations (Mounted macOS Volumes) */}
            <SidebarSection
              label="Locations"
              open={secLocations}
              onToggle={() => setSecLocations((v) => !v)}
            >
              {volumes.length === 0 ? (
                <p className="px-2 py-1 text-caption-1-regular text-text-tertiary">
                  No volumes
                </p>
              ) : (
                volumes.map((v) => {
                  const active = workspace === "finder" && finderPath === v.mountPoint;
                  const pct = Math.min(
                    100,
                    Math.round((v.usedBytes / Math.max(1, v.totalBytes)) * 100),
                  );
                  const VolIcon = v.isDiskImage
                    ? RiDiscLine
                    : v.isRemovable
                      ? RiUsbLine
                      : RiHardDrive2Line;
                  const dropKey = `vol:${v.mountPoint}`;
                  const isDroppingVol = dropTargetId === dropKey;
                  return (
                    <div
                      key={v.mountPoint}
                      onDragOver={(e) => {
                        if (e.dataTransfer.types.includes("application/x-pier-paths")) {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = e.altKey ? "copy" : "move";
                          setDropTargetId(dropKey);
                        }
                      }}
                      onDragLeave={() => {
                        if (dropTargetId === dropKey) setDropTargetId(null);
                      }}
                      onDrop={(e) => {
                        void handleDropOnFavorite(v.name, v.mountPoint, e);
                      }}
                      className={cx(
                        "group relative rounded-lg transition-colors",
                        !active && "hover:bg-background-secondary-hover/70",
                        isDroppingVol && "ring-2 ring-accent-500 bg-accent-50/40",
                      )}
                    >
                      {active && <SidebarActivePill />}
                      <div className="relative z-10 flex items-center justify-between gap-1 px-2 py-1">
                        <button
                          type="button"
                          aria-current={active ? "page" : undefined}
                          onClick={() => navigateFinder(v.mountPoint)}
                          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-start text-body-2-medium text-text-primary outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                        >
                          <VolIcon
                            className="size-4 shrink-0 text-foreground-icon-secondary"
                            aria-hidden
                          />
                          <span className="truncate">{v.name}</span>
                        </button>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            title={`Scan ${v.name} in Disk Map`}
                            onClick={() => {
                              setWorkspace("disk-map");
                              void handleStartScan(v.mountPoint);
                            }}
                            className="cursor-pointer rounded p-0.5 text-foreground-icon-tertiary opacity-0 transition-opacity group-hover:opacity-100 hover:bg-background-tertiary-hover hover:text-accent-600 focus-visible:opacity-100 outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                            aria-label={`Scan ${v.name}`}
                          >
                            <RiPieChart2Line className="size-3.5" aria-hidden />
                          </button>
                          {!v.isSystem && (
                            <button
                              type="button"
                              title={`Eject ${v.name} (⌘E)`}
                              onClick={() => void handleEjectVolume(v)}
                              className="cursor-pointer rounded p-0.5 text-foreground-icon-tertiary opacity-70 transition-opacity group-hover:opacity-100 hover:bg-background-tertiary-hover hover:text-text-primary focus-visible:opacity-100 outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                              aria-label={`Eject ${v.name}`}
                            >
                              <RiEjectLine className="size-3.5" aria-hidden />
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="relative z-10 px-2 pb-1.5">
                        <div className="h-1 w-full overflow-hidden rounded-full bg-background-tertiary-default">
                          <motion.div
                            initial={{ width: 0 }}
                            animate={{ width: `${pct}%` }}
                            transition={{ duration: 0.55, ease: MAC_EASE }}
                            className={cx(
                              "h-full rounded-full",
                              pct > 85
                                ? "bg-status-rose-text"
                                : pct > 70
                                  ? "bg-status-orange-text"
                                  : "bg-accent-500",
                            )}
                          />
                        </div>
                        <div className="mt-0.5 flex justify-between font-mono text-[10px] text-text-tertiary tabular-nums">
                          <span>{formatBytes(v.availableBytes)} free</span>
                          <span>{pct}%</span>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </SidebarSection>

            {/* macOS Finder Tags */}
            <SidebarSection
              label="Tags"
              open={secTags}
              onToggle={() => setSecTags((v) => !v)}
            >
              {FINDER_TAG_COLORS.map((tag) => {
                const tagPath = `pier://tag/${tag.index}`;
                const active =
                  workspace === "finder" &&
                  (finderPath === tagPath || finderPath === `harbor://tag/${tag.index}`);
                return (
                  <button
                    key={tag.index}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => navigateFinder(tagPath)}
                    className={cx(
                      "relative flex h-7 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 text-body-2-regular transition-colors outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                      active
                        ? "font-medium text-text-primary"
                        : "text-text-primary hover:bg-background-secondary-hover/70",
                    )}
                  >
                    {active && <SidebarActivePill />}
                    <span className={cx("relative z-10 size-2.5 shrink-0 rounded-full", tag.dotClass)} />
                    <span className="relative z-10 truncate">{tag.label}</span>
                  </button>
                );
              })}
            </SidebarSection>
          </nav>
          <ScrollFade
            progress={sidebarFade.progress}
            surfaceClassName="from-background-secondary-default"
          />
        </div>

        {/* Full Disk Access Footer Prompt */}
        <AnimatePresence initial={false}>
          {permissions && !permissions.fullDiskAccess && isTauriRuntime() && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={PANEL_TRANSITION}
              className="shrink-0 overflow-hidden border-t border-separator-border"
            >
              <div className="space-y-2 p-3">
                <div className="flex items-center gap-1.5 text-caption-1-semibold text-text-primary">
                  <RiShieldLine className="size-3.5 text-status-yellow-text" aria-hidden />
                  Full Disk Access
                </div>
                <p className="text-caption-1-regular text-text-secondary">
                  Allow access to measure caches and protected Library folders.
                </p>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="primary"
                    onClick={() => void harborApi.openFdaSettings()}
                  >
                    Grant
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      void harborApi
                        .checkFullDiskAccess()
                        .then((s) => {
                          setPermissions(s);
                          if (s.fullDiskAccess) toast.success("Full Disk Access active");
                        })
                        .catch((err) => toast.error(String(err)));
                    }}
                  >
                    Recheck
                  </Button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Compact Theme Switcher Footer */}
        <div className="flex shrink-0 items-center justify-between border-t border-separator-border px-3 py-2">
          <span className="text-caption-1-regular text-text-tertiary">Appearance</span>
          <div className="flex items-center gap-0.5 rounded-lg bg-theme-toggle-sidebar-background p-0.5">
            {themeOptions.map((opt) => {
              const Icon = opt.icon;
              const selected = themeMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  title={opt.label}
                  aria-label={opt.label}
                  aria-pressed={selected}
                  onClick={() => setThemeMode(opt.id)}
                  className={cx(
                    "flex size-6 cursor-pointer items-center justify-center rounded-md transition-colors outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                    selected
                      ? "bg-theme-toggle-sidebar-selected-background text-text-primary shadow-2xs"
                      : "text-foreground-icon-tertiary hover:text-text-primary",
                  )}
                >
                  <Icon className="size-3.5" aria-hidden />
                </button>
              );
            })}
          </div>
        </div>
      </aside>

      {/* Main Content Surface with kept-alive FinderWorkspace and lazy Pier Tools */}
      <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-background-primary-default">
        <div
          className={cx(
            "flex min-h-0 flex-1 flex-col overflow-hidden",
            workspace !== "finder" && "hidden",
          )}
        >
          <FinderWorkspace
            isActiveWorkspace={workspace === "finder"}
            onTriggerScan={(target) => {
              setWorkspace("disk-map");
              void handleStartScan(target);
            }}
          />
        </div>

        <AnimatePresence mode="wait" initial={false}>
          {workspace !== "finder" && (
            <motion.div
              key={`ws-${workspace}`}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={PANEL_TRANSITION}
              className="flex min-h-0 flex-1 flex-col overflow-hidden"
            >
              {/* Unified macOS Toolbar for Pier Tools Workspaces */}
              <header
                data-tauri-drag-region
                className="flex h-13 shrink-0 items-center justify-between gap-3 border-b border-separator-border bg-background-primary-default px-5"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <h1 className="text-headline-medium text-text-primary">
                    {TOOL_TITLES[workspace]}
                  </h1>
                  <AnimatePresence>
                    {isScanning && scanProgress && (
                      <motion.div
                        initial={{ opacity: 0, scale: 0.92 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.92 }}
                        transition={FAST_TRANSITION}
                        className="inline-flex items-center gap-2 rounded-full border border-separator-border bg-background-secondary-default px-2.5 py-0.5 text-caption-1-medium text-text-secondary"
                      >
                        <Spinner size="xs" />
                        <span>
                          <AnimatedCount count={scanProgress.filesScanned} /> files
                        </span>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    size="xs"
                    variant="secondary"
                    leadingIcon={RiFolder3Line}
                    onClick={() => setWorkspace("finder")}
                  >
                    Back to Finder
                  </Button>
                  <button
                    type="button"
                    onClick={() => setCommandPaletteOpen(true)}
                    className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-lg border border-border-button-default bg-background-primary-default px-2.5 text-body-2-regular text-text-tertiary transition-colors hover:bg-background-primary-hover hover:text-text-secondary outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                  >
                    <RiSearchLine className="size-3.5" aria-hidden />
                    <span>Quick search…</span>
                    <Kbd>⌘K</Kbd>
                  </button>
                </div>
              </header>

              <div className="min-h-0 flex-1 overflow-hidden">
                <Suspense
                  fallback={
                    <div className="flex h-full items-center justify-center">
                      <Spinner size="md" />
                    </div>
                  }
                >
                  {workspace === "apps" && (
                    <AppsWorkspace refreshNonce={appsRefreshNonce} />
                  )}
                  {workspace === "disk-map" && (
                    <DiskMapWorkspace
                      onStartScan={(t) => void handleStartScan(t)}
                      onDrillDown={(nid) => void handleDrillDown(nid)}
                    />
                  )}
                  {workspace === "smart-clean" && (
                    <SmartCleanWorkspace
                      onRefreshAfterCleanup={() => {
                        bumpFinderRefresh();
                        void refreshVolumes();
                        void refreshTrashInfo();
                        if (activeScanId) void hydrateFromScan(activeScanId);
                      }}
                    />
                  )}
                  {workspace === "duplicates" && (
                    <DuplicatesWorkspace
                      onRefreshAfterTrash={() => {
                        bumpFinderRefresh();
                        void refreshVolumes();
                        void refreshTrashInfo();
                      }}
                    />
                  )}
                </Suspense>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      <AppCommandPalette
        onTriggerScan={(t) => {
          setWorkspace("disk-map");
          void handleStartScan(t);
        }}
        onEjectVolume={(vol) => void handleEjectVolume(vol)}
      />
      <Suspense fallback={null}>
        <InspectorDrawer
          onTriggerScan={(t) => {
            setWorkspace("disk-map");
            void handleStartScan(t);
          }}
        />
        <PermanentDeleteModal
          onExecuted={() => {
            bumpFinderRefresh();
            void refreshVolumes();
            void refreshTrashInfo();
            if (activeScanId) void hydrateFromScan(activeScanId);
          }}
        />
        <AppInstallModal
          onRefreshVolumes={refreshVolumes}
          onCompleted={(auditBatchId) => {
            bumpFinderRefresh();
            setAppsRefreshNonce((n) => n + 1);
            void refreshVolumes();
            void refreshTrashInfo();
            if (auditBatchId) {
              void harborApi
                .getAuditHistory()
                .then((h) => {
                  setScanState({ auditHistory: h, lastTrashBatchId: auditBatchId });
                })
                .catch(() => {});
            }
            if (activeScanId) void hydrateFromScan(activeScanId);
          }}
        />
        <AppUninstallModal
          onRestored={() => {
            bumpFinderRefresh();
            setAppsRefreshNonce((n) => n + 1);
            void refreshVolumes();
            void refreshTrashInfo();
          }}
          onCompleted={(batchId) => {
            bumpFinderRefresh();
            setAppsRefreshNonce((n) => n + 1);
            void refreshVolumes();
            void refreshTrashInfo();
            void harborApi
              .getAuditHistory()
              .then((h) => {
                setScanState({
                  auditHistory: h,
                  ...(batchId ? { lastTrashBatchId: batchId } : {}),
                });
              })
              .catch(() => {});
            if (activeScanId) void hydrateFromScan(activeScanId);
          }}
        />
      </Suspense>
      <Toaster position="bottom-end" />
    </div>
  );
}
