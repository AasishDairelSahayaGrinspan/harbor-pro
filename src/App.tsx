import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  RiApps2Line,
  RiArrowDownSLine,
  RiComputerLine,
  RiDiscLine,
  RiDownload2Line,
  RiEjectLine,
  RiFileCopyLine,
  RiFileTextLine,
  RiFolder3Line,
  RiHardDrive2Line,
  RiHome5Line,
  RiPieChart2Line,
  RiSearchLine,
  RiShieldLine,
  RiSparklingLine,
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
import { AppInstallModal } from "@/components/shell/AppInstallModal";
import { AppUninstallModal } from "@/components/shell/AppUninstallModal";
import { InspectorDrawer } from "@/components/shell/InspectorDrawer";
import { PermanentDeleteModal } from "@/components/shell/PermanentDeleteModal";
import { DiskMapWorkspace } from "@/workspaces/DiskMapWorkspace";
import { SmartCleanWorkspace } from "@/workspaces/SmartCleanWorkspace";
import { DuplicatesWorkspace } from "@/workspaces/DuplicatesWorkspace";
import { FinderWorkspace } from "@/workspaces/FinderWorkspace";
import { useHarborStore } from "@/store/useHarborStore";
import { harborApi, isTauriRuntime } from "@/lib/tauri";
import { FINDER_TAG_COLORS, formatBytes, formatCount } from "@/lib/format";
import { AnimatedCount, FAST_TRANSITION, MAC_EASE, MAC_SPRING, PANEL_TRANSITION } from "@/lib/motion";
import { cx } from "@/utils/cx";
import type { VolumeInfo, WorkspaceId } from "@shared/types";

const TOOL_TITLES: Record<WorkspaceId, string> = {
  finder: "Finder",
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
      layoutId="finder-sidebar-pill"
      transition={MAC_SPRING}
      aria-hidden
      className="pointer-events-none absolute inset-0 rounded-lg bg-background-tertiary-default shadow-2xs"
    />
  );
}

export default function App() {
  const workspace = useHarborStore((s) => s.workspace);
  const setWorkspace = useHarborStore((s) => s.setWorkspace);
  const homeDir = useHarborStore((s) => s.homeDir);
  const setHomeDir = useHarborStore((s) => s.setHomeDir);
  const volumes = useHarborStore((s) => s.volumes);
  const setVolumes = useHarborStore((s) => s.setVolumes);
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
  const finderPath = useHarborStore((s) => s.finderPath);
  const navigateFinder = useHarborStore((s) => s.navigateFinder);
  const bumpFinderRefresh = useHarborStore((s) => s.bumpFinderRefresh);

  const sidebarFade = useScrollFade();

  const [secFavorites, setSecFavorites] = useState(true);
  const [secHarbor, setSecHarbor] = useState(true);
  const [secLocations, setSecLocations] = useState(true);
  const [secTags, setSecTags] = useState(true);

  const hydrateFromScan = useCallback(
    async (scanId: string) => {
      try {
        const [tm, report, audit, vols] = await Promise.all([
          harborApi.getTreemapBuckets(scanId, 0, 2, 1.5),
          harborApi.runCleanupClassifier(scanId, []),
          harborApi.getAuditHistory(),
          harborApi.getDiskVolumes(),
        ]);
        const autoStaged = new Set<string>();
        for (const g of report.groups) {
          if (g.riskTier === "safe") {
            for (const it of g.items) {
              if (it.autoSelected) autoStaged.add(it.id);
            }
          }
        }
        setStagedItemIds(autoStaged);
        setVolumes(vols);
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
    [bumpFinderRefresh, setScanState, setStagedItemIds, setVolumes],
  );

  const hydrateRef = useRef(hydrateFromScan);
  hydrateRef.current = hydrateFromScan;

  useEffect(() => {
    let active = true;
    const unlisteners: Array<() => void> = [];

    const init = async () => {
      const [home, vols, perms, audit] = await Promise.all([
        harborApi.getHomeDir(),
        harborApi.getDiskVolumes(),
        harborApi.checkFullDiskAccess(),
        harborApi.getAuditHistory(),
      ]);
      if (!active) return;
      setHomeDir(home);
      setVolumes(vols);
      setPermissions(perms);
      setScanState({ auditHistory: audit });

      const un1 = await harborApi.onScanProgress((ev) => {
        setScanState({
          scanProgress: ev,
          isScanning: ev.phase === "walking" || ev.phase === "aggregating",
        });
      });
      const un2 = await harborApi.onScanComplete(async (ev) => {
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
        setScanState({ dupProgress: ev });
      });
      const un4 = await harborApi.onDuplicateComplete((res) => {
        setScanState({ isScanningDuplicates: false, dupResult: res });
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
  }, [setHomeDir, setPermissions, setScanState, setVolumes]);

  const refreshVolumes = useCallback(async () => {
    try {
      const vols = await harborApi.getDiskVolumes();
      setVolumes(vols);
    } catch {
      // Ignore transient volume read errors
    }
  }, [setVolumes]);

  useEffect(() => {
    const onFocus = () => {
      void refreshVolumes();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refreshVolumes]);

  const handleEjectVolume = useCallback(
    async (vol: VolumeInfo, force = false) => {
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
      }
    },
    [bumpFinderRefresh, homeDir, navigateFinder, refreshVolumes],
  );

  const handleStartScan = useCallback(
    async (target?: string) => {
      const dest = target ?? homeDir;
      if (!isTauriRuntime()) {
        toast.info("Open the Harbor Pro desktop app to scan local disks.");
        return;
      }
      setScanState({ isScanning: true, isScanPaused: false, scanTarget: dest });
      try {
        const jobId = await harborApi.startScan(dest, {
          includeHidden: true,
          skipCloudUnmaterialized: true,
          followSymlinks: false,
        });
        setScanState({ scanJobId: jobId });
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
      if (e.metaKey && !e.shiftKey && e.key.toLowerCase() === "z" && !typing && lastTrashBatchId) {
        e.preventDefault();
        void harborApi
          .restoreFromTrash(lastTrashBatchId)
          .then(async (res) => {
            if (res.restoredCount > 0) {
              toast.success(`Restored ${res.restoredCount} item(s) from Bin`);
              const [h, vols] = await Promise.all([
                harborApi.getAuditHistory(),
                harborApi.getDiskVolumes(),
              ]);
              setVolumes(vols);
              setScanState({ auditHistory: h, lastTrashBatchId: null });
              bumpFinderRefresh();
            } else if (res.errors.length > 0) {
              toast.error("Couldn't restore from Bin", { description: res.errors[0] });
            }
          })
          .catch((err) => toast.error(String(err)));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [bumpFinderRefresh, lastTrashBatchId, setCommandPaletteOpen, setScanState, setVolumes]);

  const favorites = useMemo(
    () => [
      { id: "recents", label: "Recents", path: "harbor://recents", icon: RiTimeLine },
      { id: "apps", label: "Applications", path: "/Applications", icon: RiApps2Line },
      { id: "desktop", label: "Desktop", path: homeDir === "~" ? "~/Desktop" : `${homeDir}/Desktop`, icon: RiComputerLine },
      { id: "documents", label: "Documents", path: homeDir === "~" ? "~/Documents" : `${homeDir}/Documents`, icon: RiFileTextLine },
      { id: "downloads", label: "Downloads", path: homeDir === "~" ? "~/Downloads" : `${homeDir}/Downloads`, icon: RiDownload2Line },
      { id: "home", label: homeDir === "~" ? "Home" : homeDir.split("/").pop() || "Home", path: homeDir, icon: RiHome5Line },
    ],
    [homeDir],
  );

  const harborTools: Array<{
    id: Exclude<WorkspaceId, "finder">;
    label: string;
    icon: typeof RiPieChart2Line;
  }> = [
    { id: "disk-map", label: "Disk Map", icon: RiPieChart2Line },
    { id: "smart-clean", label: "Smart Clean", icon: RiSparklingLine },
    { id: "duplicates", label: "Duplicates", icon: RiFileCopyLine },
  ];

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-background-primary-default">
      {/* 1-to-1 macOS Finder Left Sidebar */}
      <aside className="flex w-[224px] shrink-0 flex-col border-e border-separator-border bg-background-secondary-default select-none">
        {/* Native macOS Overlay traffic-lights drag clearance */}
        <div
          data-tauri-drag-region
          className="flex h-11 shrink-0 items-center justify-end px-3"
        >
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
                const active = workspace === "finder" && finderPath === fav.path;
                return (
                  <button
                    key={fav.id}
                    type="button"
                    onClick={() => navigateFinder(fav.path)}
                    className={cx(
                      "relative flex h-7 w-full cursor-pointer items-center gap-2 rounded-lg px-2 text-body-2-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                      active
                        ? "text-text-primary"
                        : "text-text-primary hover:bg-background-secondary-hover/70",
                    )}
                  >
                    {active && <SidebarActivePill />}
                    <Icon
                      className="relative z-10 size-4 shrink-0 text-accent-500"
                      aria-hidden
                    />
                    <span className="relative z-10 truncate">{fav.label}</span>
                  </button>
                );
              })}
            </SidebarSection>

            {/* Harbor Pro Tools */}
            <SidebarSection
              label="Harbor Tools"
              open={secHarbor}
              onToggle={() => setSecHarbor((v) => !v)}
            >
              {harborTools.map((tool) => {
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
                  return (
                    <div
                      key={v.mountPoint}
                      className={cx(
                        "group relative rounded-lg transition-colors",
                        !active && "hover:bg-background-secondary-hover/70",
                      )}
                    >
                      {active && <SidebarActivePill />}
                      <div className="relative z-10 flex items-center justify-between gap-1 px-2 py-1">
                        <button
                          type="button"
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
                const tagPath = `harbor://tag/${tag.index}`;
                const active = workspace === "finder" && finderPath === tagPath;
                return (
                  <button
                    key={tag.index}
                    type="button"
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
                      void harborApi.checkFullDiskAccess().then((s) => {
                        setPermissions(s);
                        if (s.fullDiskAccess) toast.success("Full Disk Access active");
                      });
                    }}
                  >
                    Recheck
                  </Button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </aside>

      {/* Main Content Surface with smooth workspace transitions */}
      <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-background-primary-default">
        <AnimatePresence mode="wait" initial={false}>
          {workspace === "finder" ? (
            <motion.div
              key="ws-finder"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={FAST_TRANSITION}
              className="flex min-h-0 flex-1 flex-col overflow-hidden"
            >
              <FinderWorkspace
                onTriggerScan={(target) => {
                  setWorkspace("disk-map");
                  void handleStartScan(target);
                }}
              />
            </motion.div>
          ) : (
            <motion.div
              key={`ws-${workspace}`}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={PANEL_TRANSITION}
              className="flex min-h-0 flex-1 flex-col overflow-hidden"
            >
              {/* Unified macOS Toolbar for Harbor Tools Workspaces */}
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
                      if (activeScanId) void hydrateFromScan(activeScanId);
                    }}
                  />
                )}
                {workspace === "duplicates" && <DuplicatesWorkspace />}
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
      />
      <InspectorDrawer />
      <PermanentDeleteModal
        onExecuted={() => {
          bumpFinderRefresh();
          if (activeScanId) void hydrateFromScan(activeScanId);
        }}
      />
      <AppInstallModal
        onRefreshVolumes={() => void refreshVolumes()}
        onCompleted={(auditBatchId) => {
          bumpFinderRefresh();
          void refreshVolumes();
          if (auditBatchId) {
            void harborApi.getAuditHistory().then((h) => {
              setScanState({ auditHistory: h, lastTrashBatchId: auditBatchId });
            });
          }
          if (activeScanId) void hydrateFromScan(activeScanId);
        }}
      />
      <AppUninstallModal
        onCompleted={(batchId) => {
          bumpFinderRefresh();
          void harborApi.getAuditHistory().then((h) => {
            setScanState({
              auditHistory: h,
              ...(batchId ? { lastTrashBatchId: batchId } : {}),
            });
          });
          if (activeScanId) void hydrateFromScan(activeScanId);
        }}
      />
      <Toaster position="bottom-end" />
    </div>
  );
}
