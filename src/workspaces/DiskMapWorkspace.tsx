import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  RiArrowUpLine,
  RiDatabase2Line,
  RiEyeLine,
  RiFileCopyLine,
  RiFileList3Line,
  RiFolderOpenLine,
  RiHardDrive2Line,
  RiLockLine,
  RiPauseLine,
  RiPlayLine,
  RiRefreshLine,
  RiShieldCheckLine,
  RiSparklingLine,
  RiStopLine,
} from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { Breadcrumb, BreadcrumbItem } from "@/components/base/breadcrumb/breadcrumb";
import { Chip } from "@/components/base/badges/chip";
import { Meter } from "@/components/base/meter/meter";
import { Select, SelectItem } from "@/components/base/select/select";
import { toast } from "@/components/base/toast/toast";
import { StatCards, type Stat } from "@/components/application/dashboard/stat-cards";
import { ScrollFade, useScrollFade } from "@/components/foundations/scroll-fade/scroll-fade";
import { useHarborStore } from "@/store/useHarborStore";
import { harborApi } from "@/lib/tauri";
import { formatBytes, formatCount, formatDurationMs, parentDir } from "@/lib/format";
import { AnimatedBytes, AnimatedCount, FAST_TRANSITION, MAC_EASE, PANEL_TRANSITION } from "@/lib/motion";
import { cx } from "@/utils/cx";
import type { TreemapBucket } from "@shared/types";

interface RectItem {
  bucket: TreemapBucket;
  x: number;
  y: number;
  w: number;
  h: number;
}

function layoutTreemap(
  buckets: TreemapBucket[],
  x: number,
  y: number,
  w: number,
  h: number,
): RectItem[] {
  const valid = buckets.filter((b) => Math.max(b.allocatedSize, b.logicalSize) > 0);
  if (valid.length === 0 || w <= 0 || h <= 0) return [];
  if (valid.length === 1) return [{ bucket: valid[0], x, y, w, h }];

  const total = valid.reduce((s, b) => s + Math.max(b.allocatedSize, b.logicalSize), 0);
  const horizontal = w >= h;
  const span = horizontal ? w : h;

  const halfTarget = total / 2;
  let running = 0;
  let splitIdx = 1;
  for (let i = 0; i < valid.length - 1; i++) {
    running += Math.max(valid[i].allocatedSize, valid[i].logicalSize);
    splitIdx = i + 1;
    if (running >= halfTarget) break;
  }
  const ratio = Math.max(0.16, Math.min(0.84, running / total));
  const leftSize = span * ratio;
  const rightSize = span - leftSize;

  if (horizontal) {
    return [
      ...layoutTreemap(valid.slice(0, splitIdx), x, y, leftSize, h),
      ...layoutTreemap(valid.slice(splitIdx), x + leftSize, y, rightSize, h),
    ];
  }
  return [
    ...layoutTreemap(valid.slice(0, splitIdx), x, y, w, leftSize),
    ...layoutTreemap(valid.slice(splitIdx), x, y + leftSize, w, rightSize),
  ];
}

function tileStyle(tier: TreemapBucket["riskTier"], isOther: boolean): string {
  if (isOther) {
    return "bg-background-secondary-default border-separator-border hover:bg-background-tertiary-default text-text-secondary";
  }
  if (tier === "safe") {
    return "bg-status-lime-background/55 border-separator-border hover:bg-status-lime-background/85 text-status-lime-text";
  }
  if (tier === "protected") {
    return "bg-status-rose-background/55 border-separator-border hover:bg-status-rose-background/85 text-status-rose-text";
  }
  return "bg-status-blue-background/55 border-separator-border hover:bg-status-blue-background/85 text-status-blue-text";
}

function meterToneForTier(tier: TreemapBucket["riskTier"]): "accent" | "success" | "error" {
  if (tier === "safe") return "success";
  if (tier === "protected") return "error";
  return "accent";
}

export function DiskMapWorkspace({
  onStartScan,
  onDrillDown,
}: {
  onStartScan: (target?: string) => void;
  onDrillDown: (nodeId: number) => void;
}) {
  const treemap = useHarborStore((s) => s.treemap);
  const volumes = useHarborStore((s) => s.volumes);
  const homeDir = useHarborStore((s) => s.homeDir);
  const scanTarget = useHarborStore((s) => s.scanTarget);
  const setScanTarget = useHarborStore((s) => s.setScanTarget);
  const isScanning = useHarborStore((s) => s.isScanning);
  const isPaused = useHarborStore((s) => s.isScanPaused);
  const scanJobId = useHarborStore((s) => s.scanJobId);
  const progress = useHarborStore((s) => s.scanProgress);
  const setScanState = useHarborStore((s) => s.setScanState);
  const navigateFinder = useHarborStore((s) => s.navigateFinder);
  const setWorkspace = useHarborStore((s) => s.setWorkspace);

  const [inspectedBucket, setInspectedBucket] = useState<TreemapBucket | null>(null);
  const [showAllCategories, setShowAllCategories] = useState(false);
  const fade = useScrollFade();

  useEffect(() => {
    setInspectedBucket(null);
  }, [treemap?.scanId, treemap?.root.id]);

  const bootVolumeName =
    volumes.find((v) => v.isSystem)?.name || volumes[0]?.name || "Macintosh HD";

  const targetOptions = useMemo(() => {
    const opts: Array<{ id: string; label: string }> = [
      { id: homeDir, label: `Home (${homeDir})` },
      { id: "/", label: `${bootVolumeName} (/)` },
    ];
    for (const v of volumes) {
      if (!v.isSystem && !opts.some((o) => o.id === v.mountPoint)) {
        opts.push({ id: v.mountPoint, label: `${v.name} (${v.mountPoint})` });
      }
    }
    if (scanTarget && !opts.some((o) => o.id === scanTarget)) {
      opts.unshift({ id: scanTarget, label: scanTarget });
    }
    return opts;
  }, [bootVolumeName, homeDir, scanTarget, volumes]);

  const rects = useMemo(
    () => layoutTreemap(treemap?.buckets ?? [], 0, 0, 100, 100),
    [treemap?.buckets],
  );

  const primaryVol = useMemo(() => {
    if (volumes.length === 0) return null;
    const rawTarget = treemap?.root.path ?? scanTarget;
    if (rawTarget) {
      const expandedTarget =
        rawTarget === "~"
          ? homeDir
          : rawTarget.startsWith("~/") && homeDir !== "~"
            ? `${homeDir.replace(/\/+$/, "")}${rawTarget.slice(1)}`
            : rawTarget;
      const normalized = expandedTarget.replace(/\/+$/, "") || "/";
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
  }, [homeDir, scanTarget, treemap?.root.path, volumes]);
  const totalFiles = isScanning
    ? progress?.filesScanned ?? 0
    : treemap?.root.fileCount ?? 0;
  const totalAllocated = isScanning
    ? progress?.allocatedBytes ?? 0
    : treemap?.root.allocatedSize ?? 0;
  const usedPct = primaryVol
    ? `${Math.round((primaryVol.usedBytes / Math.max(1, primaryVol.totalBytes)) * 100)}%`
    : "—";

  const stats: Stat[] = [
    {
      icon: RiHardDrive2Line,
      label: "Disk used",
      value: primaryVol ? formatBytes(primaryVol.usedBytes) : formatBytes(totalAllocated),
      delta: usedPct,
      deltaColor: "neutral",
      tone: "blue",
      caption: primaryVol ? primaryVol.name : "Primary volume",
    },
    {
      icon: RiDatabase2Line,
      label: "Available",
      value: primaryVol ? formatBytes(primaryVol.availableBytes) : "—",
      delta: primaryVol ? formatBytes(primaryVol.totalBytes) : "Total",
      deltaColor: "neutral",
      tone: "sky",
      caption: primaryVol ? `${primaryVol.fsType} volume` : "Select volume",
    },
    {
      icon: RiSparklingLine,
      label: "Safe to clean",
      value: treemap ? formatBytes(treemap.reclaimableSafeBytes) : "0 B",
      delta: treemap ? `${formatBytes(treemap.reclaimableReviewBytes)} review` : "Ready",
      deltaColor: treemap && treemap.reclaimableSafeBytes > 0 ? "lime" : "neutral",
      tone: "emerald",
      caption: "Caches, logs & build output",
    },
    {
      icon: RiFileList3Line,
      label: "Files indexed",
      value: formatCount(totalFiles),
      delta: isScanning && progress ? formatDurationMs(progress.elapsedMs) : treemap ? "Mapped" : "Idle",
      deltaColor: "neutral",
      tone: "purple",
      caption: treemap ? treemap.root.name : "Click Scan to begin",
    },
  ];

  const categoryTotal = useMemo(
    () => Math.max(1, ...(treemap?.categories ?? []).map((c) => c.bytes)),
    [treemap?.categories],
  );

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Sticky Workspace Toolbar outside scroll region */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-separator-border px-6 py-4">
        <div>
          <h2 className="text-title-3-semibold text-text-primary">Storage overview</h2>
          <p className="text-body-2-regular text-text-secondary">
            Scan your Home folder, entire Mac, or an external drive to map disk usage and unlock real folder sizes in Finder.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Select
            aria-label="Scan target"
            size="sm"
            className="w-56"
            selectedKey={scanTarget}
            onSelectionChange={(key) => {
              if (key != null) setScanTarget(String(key));
            }}
          >
            {targetOptions.map((opt) => (
              <SelectItem key={opt.id} id={opt.id} textValue={opt.label}>
                <span className="truncate">{opt.label}</span>
              </SelectItem>
            ))}
          </Select>

          {treemap && treemap.reclaimableSafeBytes > 0 && !isScanning && (
            <Button
              variant="secondary"
              size="small"
              leadingIcon={RiSparklingLine}
              onClick={() => setWorkspace("smart-clean")}
            >
              Clean Safe ({formatBytes(treemap.reclaimableSafeBytes)})
            </Button>
          )}
          {isScanning && scanJobId ? (
            <>
              <Button
                variant="secondary"
                size="small"
                leadingIcon={isPaused ? RiPlayLine : RiPauseLine}
                onClick={() => {
                  if (isPaused) {
                    void harborApi.resumeScan(scanJobId).catch((err) => toast.error(String(err)));
                    setScanState({ isScanPaused: false });
                  } else {
                    void harborApi.pauseScan(scanJobId).catch((err) => toast.error(String(err)));
                    setScanState({ isScanPaused: true });
                  }
                }}
              >
                {isPaused ? "Resume" : "Pause"}
              </Button>
              <Button
                variant="danger"
                size="small"
                leadingIcon={RiStopLine}
                onClick={() => {
                  void harborApi.cancelScan(scanJobId).catch(() => {});
                  setScanState({ isScanning: false, isScanPaused: false, scanJobId: null });
                }}
              >
                Stop
              </Button>
            </>
          ) : (
            <Button
              variant="primary"
              size="small"
              leadingIcon={RiRefreshLine}
              onClick={() => onStartScan(scanTarget)}
            >
              {treemap ? "Rescan" : "Scan Disk"}
            </Button>
          )}
        </div>
      </div>

      {/* Scrollable Body with BoardUI ScrollFade */}
      <div className="relative min-h-0 flex-1">
        <div
          onScroll={fade.onScroll}
          className="flex h-full flex-col gap-5 overflow-y-auto overscroll-contain p-6"
        >
          <AnimatePresence initial={false}>
            {isScanning && progress && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={PANEL_TRANSITION}
                className="overflow-hidden"
              >
                <div className="flex items-center justify-between gap-4 rounded-xl border border-separator-border bg-background-secondary-default px-4 py-2.5">
                  <div className="min-w-0">
                    <div className="text-body-2-medium text-text-primary">
                      {isPaused
                        ? "Paused at "
                        : progress.phase === "aggregating"
                          ? "Aggregating "
                          : "Scanning "}
                      <AnimatedCount count={progress.filesScanned} /> files ·{" "}
                      <AnimatedBytes bytes={progress.allocatedBytes} />
                    </div>
                    <div dir="ltr" className="truncate font-mono text-caption-1-regular text-text-tertiary">
                      {progress.phase === "aggregating"
                        ? "Calculating folder totals…"
                        : progress.currentPath || scanTarget}
                    </div>
                  </div>
                  <Chip variant="caption" color={isPaused ? "orange" : "blue"}>
                    {isPaused ? "Paused" : formatDurationMs(progress.elapsedMs)}
                  </Chip>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <StatCards stats={stats} variant="plain" />

          {/* Interactive Semantic-Token Treemap Card */}
          <section className="rounded-3xl border border-border-button-default bg-background-primary-default p-4 shadow-card">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                {treemap && treemap.breadcrumbs.length > 1 && (
                  <Button
                    variant="ghost"
                    size="xs"
                    iconOnly
                    leadingIcon={RiArrowUpLine}
                    aria-label="Go up one folder"
                    onClick={() =>
                      onDrillDown(treemap.breadcrumbs[treemap.breadcrumbs.length - 2].id)
                    }
                  />
                )}
                {treemap && treemap.breadcrumbs.length > 0 ? (
                  <Breadcrumb aria-label="Folder path">
                    {treemap.breadcrumbs.map((crumb, idx) => (
                      <BreadcrumbItem
                        key={crumb.id}
                        current={idx === treemap.breadcrumbs.length - 1}
                        onClick={() => onDrillDown(crumb.id)}
                      >
                        {crumb.name}
                      </BreadcrumbItem>
                    ))}
                  </Breadcrumb>
                ) : (
                  <span className="text-headline-medium text-text-primary">Disk map</span>
                )}
              </div>
              <div className="flex items-center gap-3 text-caption-1-medium text-text-secondary">
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2.5 rounded-sm border border-separator-border bg-status-lime-background" />
                  Safe
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2.5 rounded-sm border border-separator-border bg-status-blue-background" />
                  Review
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2.5 rounded-sm border border-separator-border bg-status-rose-background" />
                  Protected
                </span>
              </div>
            </div>

            <div className="relative h-[320px] w-full overflow-hidden rounded-xl border border-separator-border bg-background-secondary-default">
              <AnimatePresence mode="wait" initial={false}>
                {rects.length > 0 ? (
                  <motion.div
                    key={`${treemap?.scanId ?? "none"}-${treemap?.root.id ?? "root"}`}
                    initial={{ opacity: 0, scale: 0.96 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 1.03 }}
                    transition={{ duration: 0.22, ease: MAC_EASE }}
                    className="relative h-full w-full"
                  >
                    {rects.map((r, idx) => {
                      const b = r.bucket;
                      const showLabel = r.w >= 11 && r.h >= 14;
                      const showMeta = r.w >= 16 && r.h >= 22;
                      return (
                        <motion.button
                          key={`${b.nodeId}-${b.name}`}
                          type="button"
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          transition={{ duration: 0.16, delay: Math.min(idx * 0.012, 0.18), ease: MAC_EASE }}
                          whileTap={{ scale: 0.985 }}
                          onMouseEnter={() => setInspectedBucket(b)}
                          onFocus={() => setInspectedBucket(b)}
                          onClick={() => {
                            setInspectedBucket(b);
                            if (b.isDir && !b.isOtherBucket) {
                              onDrillDown(b.nodeId);
                            } else if (!b.isOtherBucket) {
                              void harborApi
                                .triggerQuickLook(b.path)
                                .catch((err) => toast.error(String(err)));
                            }
                          }}
                          style={{
                            left: `${r.x}%`,
                            top: `${r.y}%`,
                            width: `${r.w}%`,
                            height: `${r.h}%`,
                          }}
                          className={cx(
                            "absolute flex cursor-pointer flex-col justify-between overflow-hidden border p-2.5 text-start transition-colors duration-150 outline-none focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                            tileStyle(b.riskTier, b.isOtherBucket),
                            inspectedBucket?.nodeId === b.nodeId &&
                              inspectedBucket?.path === b.path &&
                              "z-10 ring-1 ring-inset ring-border-focus-ring",
                          )}
                        >
                          {showLabel && (
                            <div className="flex min-w-0 items-center gap-1.5">
                              {b.riskTier === "safe" && (
                                <RiShieldCheckLine className="size-3.5 shrink-0 opacity-75" aria-hidden />
                              )}
                              {b.riskTier === "protected" && (
                                <RiLockLine className="size-3.5 shrink-0 opacity-75" aria-hidden />
                              )}
                              <span className="truncate text-body-2-semibold">{b.name}</span>
                            </div>
                          )}
                          {showMeta && (
                            <div className="flex items-baseline justify-between gap-2 font-mono text-caption-1-medium tabular-nums opacity-85">
                              <span>{formatBytes(Math.max(b.allocatedSize, b.logicalSize))}</span>
                              <span>{b.percentOfParent.toFixed(0)}%</span>
                            </div>
                          )}
                        </motion.button>
                      );
                    })}
                  </motion.div>
                ) : (
                  <motion.div
                    key="empty"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={FAST_TRANSITION}
                    className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center"
                  >
                    <div className="flex size-12 items-center justify-center rounded-2xl border border-separator-border bg-background-primary-default text-foreground-icon-secondary">
                      <RiHardDrive2Line className="size-6" aria-hidden />
                    </div>
                    <div>
                      <div className="text-body-semibold text-text-primary">No disk map yet</div>
                      <p className="mt-0.5 text-body-2-regular text-text-secondary">
                        Run a fast parallel scan to visualize your largest folders and calculate folder sizes in Finder.
                      </p>
                    </div>
                    <Button
                      variant="primary"
                      size="small"
                      leadingIcon={RiRefreshLine}
                      onClick={() => onStartScan(scanTarget)}
                    >
                      Scan {scanTarget === homeDir ? "Home Folder" : scanTarget}
                    </Button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Hover / pinned detail footer */}
            <div className="mt-3 flex min-h-8 flex-wrap items-center justify-between gap-2 border-t border-separator-border pt-3 text-body-2-regular">
              {inspectedBucket ? (
                <>
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="font-medium text-text-primary">{inspectedBucket.name}</span>
                    <span dir="ltr" className="truncate font-mono text-caption-1-regular text-text-tertiary">
                      {inspectedBucket.path}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-mono text-caption-1-medium text-text-secondary tabular-nums">
                      {formatBytes(
                        Math.max(inspectedBucket.allocatedSize, inspectedBucket.logicalSize),
                      )}{" "}
                      · {formatCount(inspectedBucket.fileCount)} files
                    </span>
                    {!inspectedBucket.isOtherBucket && (
                      <>
                        <Button
                          variant="ghost"
                          size="xs"
                          leadingIcon={RiFileCopyLine}
                          onClick={() => {
                            if (!navigator.clipboard?.writeText) {
                              toast.error("Couldn't copy path");
                              return;
                            }
                            void navigator.clipboard
                              .writeText(inspectedBucket.path)
                              .then(() => toast.success("Copied path"))
                              .catch((err) =>
                                toast.error("Couldn't copy path", {
                                  description: err instanceof Error ? err.message : String(err),
                                }),
                              );
                          }}
                        >
                          Copy Path
                        </Button>
                        <Button
                          variant="ghost"
                          size="xs"
                          leadingIcon={RiEyeLine}
                          onClick={() =>
                            void harborApi
                              .triggerQuickLook(inspectedBucket.path)
                              .catch((err) => toast.error(String(err)))
                          }
                        >
                          Quick Look
                        </Button>
                        <Button
                          variant="secondary"
                          size="xs"
                          leadingIcon={RiFolderOpenLine}
                          onClick={() =>
                            navigateFinder(
                              inspectedBucket.isDir
                                ? inspectedBucket.path
                                : parentDir(inspectedBucket.path),
                            )
                          }
                        >
                          Open in Finder
                        </Button>
                      </>
                    )}
                  </div>
                </>
              ) : (
                <span className="text-caption-1-regular text-text-tertiary">
                  Hover or focus any tile for exact APFS allocated size and quick actions. Click a folder to zoom in.
                </span>
              )}
            </div>
          </section>

          {/* Category Storage Breakdown */}
          {treemap && treemap.categories.length > 0 && (
            <section className="rounded-3xl border border-border-button-default bg-background-primary-default p-5 shadow-card">
              <div className="mb-4 flex items-center justify-between gap-2">
                <h3 className="text-headline-medium text-text-primary">Breakdown by category</h3>
                <div className="flex items-center gap-2">
                  <span className="text-caption-1-regular text-text-tertiary">
                    {treemap.categories.length} categories
                  </span>
                  {treemap.categories.length > 8 && (
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => setShowAllCategories((v) => !v)}
                    >
                      {showAllCategories
                        ? "Show top 8"
                        : `Show all (${treemap.categories.length})`}
                    </Button>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-1 gap-x-8 gap-y-4 md:grid-cols-2">
                {(showAllCategories ? treemap.categories : treemap.categories.slice(0, 8)).map((cat) => (
                  <div key={cat.category} className="space-y-1.5">
                    <Meter
                      label={cat.label}
                      value={cat.bytes}
                      maxValue={categoryTotal}
                      valueLabel={formatBytes(cat.bytes)}
                      tone={meterToneForTier(cat.riskTier)}
                      size="sm"
                    />
                    <div className="flex items-center justify-between text-caption-1-regular text-text-tertiary">
                      <span>{formatCount(cat.fileCount)} files</span>
                      <span>
                        {cat.riskTier === "safe"
                          ? "Safe to clean"
                          : cat.riskTier === "protected"
                            ? "Protected"
                            : "Review"}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
        <ScrollFade progress={fade.progress} surfaceClassName="from-background-primary-default" />
      </div>
    </div>
  );
}
