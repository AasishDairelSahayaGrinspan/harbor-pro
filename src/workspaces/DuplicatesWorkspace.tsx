import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  RiCloseLine,
  RiDeleteBinLine,
  RiEyeLine,
  RiFileCopyLine,
  RiFolderOpenLine,
  RiSearchLine,
} from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { Chip } from "@/components/base/badges/chip";
import { Checkbox } from "@/components/base/checkbox/checkbox";
import { ProgressBar } from "@/components/base/progress/progress";
import { SearchField } from "@/components/base/search-field/search-field";
import ClothSelect from "@/components/pinui/ClothSelect";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/base/segmented-control/segmented-control";
import { toast } from "@/components/base/toast/toast";
import { ScrollFade, useScrollFade } from "@/components/foundations/scroll-fade/scroll-fade";
import { useHarborStore } from "@/store/useHarborStore";
import { harborApi, isTauriRuntime } from "@/lib/tauri";
import { formatBytes, formatRelativeDate, parentDir } from "@/lib/format";
import { AnimatedBytes, MAC_EASE, PANEL_TRANSITION } from "@/lib/motion";
import type { DuplicateGroup, SmartSelectionStrategy } from "@shared/types";

const MIN_SIZE_OPTIONS = [
  { id: "1", label: "Min 1 MB" },
  { id: "10", label: "Min 10 MB" },
  { id: "50", label: "Min 50 MB" },
  { id: "100", label: "Min 100 MB" },
];

export function DuplicatesWorkspace({
  onRefreshAfterTrash,
}: {
  onRefreshAfterTrash?: () => void;
} = {}) {
  const activeScanId = useHarborStore((s) => s.activeScanId);
  const dupResult = useHarborStore((s) => s.dupResult);
  const dupProgress = useHarborStore((s) => s.dupProgress);
  const dupJobId = useHarborStore((s) => s.dupJobId);
  const isScanning = useHarborStore((s) => s.isScanningDuplicates);
  const setScanState = useHarborStore((s) => s.setScanState);
  const bumpFinderRefresh = useHarborStore((s) => s.bumpFinderRefresh);
  const navigateFinder = useHarborStore((s) => s.navigateFinder);

  const [minSizeMb, setMinSizeMb] = useState("1");
  const [strategy, setStrategy] = useState<SmartSelectionStrategy>("KeepNewest");
  const [filterQuery, setFilterQuery] = useState("");
  const [trashing, setTrashing] = useState(false);
  const fade = useScrollFade();

  const allGroups: DuplicateGroup[] = dupResult?.groups ?? [];
  const groups = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return allGroups;
    return allGroups.filter((g) =>
      g.files.some(
        (f) => f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q),
      ),
    );
  }, [allGroups, filterQuery]);

  const selectedFiles = useMemo(() => {
    const list: Array<{ id: string; path: string; sizeBytes: number }> = [];
    for (const g of allGroups) {
      for (const f of g.files) {
        if (f.selected && !f.isProtected) {
          list.push({ id: f.id, path: f.path, sizeBytes: Math.max(f.allocatedSize, f.size) });
        }
      }
    }
    return list;
  }, [allGroups]);

  const selectedBytes = selectedFiles.reduce((s, f) => s + f.sizeBytes, 0);

  const handleScanDuplicates = async () => {
    if (!activeScanId || !isTauriRuntime()) {
      toast.info("Scan a folder in Disk Map first");
      return;
    }
    setScanState({ isScanningDuplicates: true, dupJobId: null });
    try {
      const jobId = await harborApi.startDuplicateScan(
        activeScanId,
        Number(minSizeMb) * 1024 * 1024,
      );
      if (useHarborStore.getState().isScanningDuplicates) {
        setScanState({ dupJobId: jobId });
      } else {
        void harborApi.cancelDuplicateScan(jobId).catch(() => {});
      }
    } catch (err) {
      setScanState({ isScanningDuplicates: false, dupJobId: null });
      toast.error("Duplicate scan failed", {
        description: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleCancelScan = async () => {
    if (!dupJobId) return;
    try {
      await harborApi.cancelDuplicateScan(dupJobId);
      setScanState({ isScanningDuplicates: false, dupJobId: null, dupProgress: null });
      toast.info("Duplicate scan cancelled");
    } catch (err) {
      toast.error("Couldn't cancel duplicate scan", {
        description: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleStrategy = async (s: SmartSelectionStrategy) => {
    setStrategy(s);
    const current = useHarborStore.getState().dupResult;
    if (!current) return;
    try {
      const updated = await harborApi.applySmartSelection(current.groups, s);
      const latest = useHarborStore.getState().dupResult;
      if (!latest || latest.jobId !== current.jobId) return;
      setScanState({
        dupResult: {
          ...latest,
          groups: updated,
          totalReclaimableBytes: updated.reduce((acc, g) => acc + g.reclaimableBytes, 0),
        },
      });
    } catch (err) {
      toast.error("Couldn't update selection", {
        description: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const toggleFile = (groupId: string, fileId: string) => {
    if (!dupResult) return;
    const nextGroups = dupResult.groups.map((g) => {
      if (g.id !== groupId) return g;
      const target = g.files.find((f) => f.id === fileId);
      if (!target) return g;
      const unselectedCount = g.files.filter((f) => !f.selected).length;
      if (!target.selected && unselectedCount <= 1) {
        toast.info("Keep at least one copy", {
          description: "Pier prevents removing every copy in a duplicate group.",
        });
        return g;
      }
      const files = g.files.map((f) =>
        f.id === fileId ? { ...f, selected: !target.selected } : f,
      );
      return {
        ...g,
        files,
        reclaimableBytes: files
          .filter((f) => f.selected)
          .reduce((s, f) => s + Math.max(f.allocatedSize, f.size), 0),
      };
    });
    setScanState({
      dupResult: {
        ...dupResult,
        groups: nextGroups,
        totalReclaimableBytes: nextGroups.reduce((acc, g) => acc + g.reclaimableBytes, 0),
      },
    });
  };

  const handleTrashSelected = async () => {
    if (selectedFiles.length === 0) return;
    const previousResult = dupResult;
    try {
      const res = await harborApi.executeCleanup({
        items: selectedFiles.map((f) => ({
          id: f.id,
          path: f.path,
          riskTier: "review",
          sizeBytes: f.sizeBytes,
        })),
        mode: "MoveToTrash",
        label: `Duplicates (${selectedFiles.length} copies)`,
      });
      const history = await harborApi.getAuditHistory();
      setScanState({
        auditHistory: history,
        ...(res.succeededCount > 0 ? { lastTrashBatchId: res.batchId } : {}),
      });
      bumpFinderRefresh();
      onRefreshAfterTrash?.();

      const trashedSet = new Set(
        res.outcomes.filter((o) => o.success).map((o) => o.path),
      );
      if (dupResult && trashedSet.size > 0) {
        const remaining = dupResult.groups
          .map((g) => {
            const files = g.files.filter((f) => !trashedSet.has(f.path));
            return {
              ...g,
              files,
              reclaimableBytes: files
                .filter((f) => f.selected)
                .reduce((acc, f) => acc + f.allocatedSize, 0),
            };
          })
          .filter((g) => g.files.length >= 2);
        setScanState({
          dupResult: {
            ...dupResult,
            groups: remaining,
            totalGroups: remaining.length,
            totalDuplicateFiles: remaining.reduce((acc, g) => acc + g.files.length, 0),
            totalReclaimableBytes: remaining.reduce((acc, g) => acc + g.reclaimableBytes, 0),
          },
        });
      }

      const firstErr = res.outcomes.find((o) => o.error)?.error;
      if (res.failedCount > 0 && res.succeededCount === 0) {
        toast.error(`Couldn't move ${res.failedCount} duplicate(s) to Bin`, {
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
                  toast.success(`Restored ${rr.restoredCount} duplicate(s) from Bin`);
                  const h = await harborApi.getAuditHistory();
                  setScanState({
                    auditHistory: h,
                    lastTrashBatchId: null,
                    ...(previousResult ? { dupResult: previousResult } : {}),
                  });
                  bumpFinderRefresh();
                  onRefreshAfterTrash?.();
                } else if (rr.restoredCount > 0) {
                  toast.info(
                    `Restored ${rr.restoredCount} duplicate(s), ${rr.errors.length} failed`,
                    { description: rr.errors[0] },
                  );
                  const h = await harborApi.getAuditHistory();
                  setScanState({
                    auditHistory: h,
                    lastTrashBatchId: null,
                  });
                  bumpFinderRefresh();
                  onRefreshAfterTrash?.();
                } else if (rr.errors.length > 0) {
                  toast.error("Couldn't restore duplicates", { description: rr.errors[0] });
                }
              })
              .catch((err) => {
                toast.error("Couldn't restore duplicates", {
                  description: err instanceof Error ? err.message : String(err),
                });
              });
          },
        },
      ];

      if (res.failedCount > 0) {
        toast.info(
          `Moved ${res.succeededCount} duplicate(s), ${res.failedCount} failed`,
          {
            description: `${formatBytes(res.reclaimedBytes)} freed.${firstErr ? ` ${firstErr}` : ""}`,
            actions: undoActions,
          },
        );
      } else {
        toast.success(`Moved ${res.succeededCount} duplicate(s) to Bin`, {
          description: `${formatBytes(res.reclaimedBytes)} freed.`,
          actions: undoActions,
        });
      }
    } catch (err) {
      toast.error("Couldn't remove duplicates", {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTrashing(false);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Sticky Header outside scroll container */}
      <div className="relative z-20 shrink-0 space-y-3 border-b border-separator-border px-5 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-title-3-semibold text-text-primary">Duplicate Finder</h2>
            <p className="text-body-2-regular text-text-secondary">
              Exact content-verified copies via 3-stage BLAKE3 hashing. At least one copy always stays kept.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {allGroups.length > 0 && (
              <div className="w-48">
                <SearchField
                  aria-label="Filter duplicate files"
                  size="small"
                  value={filterQuery}
                  onChange={setFilterQuery}
                  placeholder="Filter matches…"
                />
              </div>
            )}
            <ClothSelect
              aria-label="Minimum file size"
              size="sm"
              align="end"
              className="w-32"
              selectedKey={minSizeMb}
              options={MIN_SIZE_OPTIONS.map((opt) => ({ id: opt.id, label: opt.label }))}
              onSelectionChange={(k) => {
                setMinSizeMb(k);
              }}
            />
            {isScanning && (
              <Button
                variant="danger"
                size="small"
                leadingIcon={RiCloseLine}
                disabled={!dupJobId}
                onClick={() => void handleCancelScan()}
              >
                Cancel
              </Button>
            )}
            <Button
              variant="primary"
              size="small"
              leadingIcon={RiSearchLine}
              disabled={isScanning}
              onClick={() => void handleScanDuplicates()}
            >
              {isScanning ? "Scanning…" : "Find Duplicates"}
            </Button>
          </div>
        </div>

        {allGroups.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SegmentedControl
              aria-label="Smart selection strategy"
              selectedKeys={new Set([strategy])}
              onSelectionChange={(keys) => {
                const first = [...keys][0];
                if (first) void handleStrategy(first as SmartSelectionStrategy);
              }}
            >
              <SegmentedControlItem id="KeepNewest">Keep Newest</SegmentedControlItem>
              <SegmentedControlItem id="KeepOldest">Keep Oldest</SegmentedControlItem>
              <SegmentedControlItem id="KeepShortestPath">Keep Shortest</SegmentedControlItem>
            </SegmentedControl>
            <span className="text-body-2-regular text-text-secondary">
              {filterQuery.trim()
                ? `${groups.length} of ${allGroups.length} group(s)`
                : `${groups.length} group(s)`}{" "}
              · {formatBytes(dupResult?.totalReclaimableBytes ?? 0)} reclaimable
            </span>
          </div>
        )}
      </div>

      {/* Scrollable Results with BoardUI ScrollFade */}
      <div className="relative min-h-0 flex-1">
        <div
          onScroll={fade.onScroll}
          className="h-full space-y-3.5 overflow-y-auto overscroll-contain p-5"
        >
          <AnimatePresence initial={false}>
            {isScanning && dupProgress && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={PANEL_TRANSITION}
                className="overflow-hidden"
              >
                <div className="rounded-xl border border-separator-border bg-background-secondary-default p-4">
                  <ProgressBar
                    label={dupProgress.message}
                    value={dupProgress.processed}
                    maxValue={Math.max(1, dupProgress.total)}
                    isIndeterminate={dupProgress.total === 0}
                  />
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {groups.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-separator-border py-14 text-center">
              <RiFileCopyLine className="size-7 text-foreground-icon-tertiary" aria-hidden />
              <div className="mt-2.5 text-body-semibold text-text-primary">No duplicates found</div>
              <p className="mt-1 text-body-2-regular text-text-secondary">
                Scan a folder in Disk Map, then click Find Duplicates to verify exact matches.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <AnimatePresence initial={false}>
                {groups.map((group, idx) => (
                  <motion.div
                    key={group.id}
                    layout
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.97 }}
                    transition={{ duration: 0.2, delay: Math.min(idx * 0.025, 0.2), ease: MAC_EASE }}
                    className="overflow-hidden rounded-xl border border-separator-border bg-background-primary-default shadow-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-separator-border bg-background-secondary-default/60 px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <Chip variant="caption" color="neutral">
                          BLAKE3
                        </Chip>
                        <span dir="ltr" className="font-mono text-caption-1-regular text-text-tertiary">
                          {group.hash.slice(0, 14)}…
                        </span>
                      </div>
                      <span className="font-mono text-caption-1-medium text-text-secondary tabular-nums">
                        {formatBytes(group.fileSize)} each · {group.files.length} copies
                      </span>
                    </div>

                    <div className="divide-y divide-separator-border">
                      {group.files.map((file) => (
                        <div
                          key={file.id}
                          className="flex items-center justify-between gap-4 px-4 py-2.5 transition-colors duration-100 hover:bg-background-primary-hover/60"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <Checkbox
                              isSelected={file.selected}
                              onChange={() => toggleFile(group.id, file.id)}
                              aria-label={`Select ${file.name}`}
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="truncate text-body-2-medium text-text-primary">
                                  {file.name}
                                </span>
                                {!file.selected && (
                                  <Chip variant="caption" color="lime">
                                    Keep
                                  </Chip>
                                )}
                              </div>
                              <div dir="ltr" className="truncate font-mono text-caption-1-regular text-text-tertiary">
                                {file.path}
                              </div>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-2 text-caption-1-regular text-text-secondary">
                            <span className="hidden sm:inline">{formatRelativeDate(file.modifiedMs)}</span>
                            <Button
                              variant="ghost"
                              size="xs"
                              iconOnly
                              leadingIcon={RiEyeLine}
                              aria-label={`Quick Look ${file.name}`}
                              title="Quick Look"
                              onClick={() =>
                                void harborApi
                                  .triggerQuickLook(file.path)
                                  .catch((err) => toast.error(String(err)))
                              }
                            />
                            <Button
                              variant="ghost"
                              size="xs"
                              iconOnly
                              leadingIcon={RiFolderOpenLine}
                              aria-label={`Open ${file.name} in Finder`}
                              title="Open in Finder"
                              onClick={() => navigateFinder(parentDir(file.path))}
                            />
                            <span className="w-16 text-end font-mono text-body-2-medium text-text-primary tabular-nums">
                              {formatBytes(file.allocatedSize)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          )}
        </div>
        <ScrollFade progress={fade.progress} surfaceClassName="from-background-primary-default" />
      </div>

      <footer className="flex shrink-0 items-center justify-between gap-4 border-t border-separator-border bg-background-primary-default px-6 py-3.5">
        <div>
          <div className="text-caption-1-medium text-text-secondary">
            {selectedFiles.length} duplicate(s) selected
          </div>
          <div className="font-mono text-title-3-semibold text-text-primary tabular-nums">
            <AnimatedBytes bytes={selectedBytes} />
          </div>
        </div>
        <Button
          variant="primary"
          leadingIcon={RiDeleteBinLine}
          disabled={selectedFiles.length === 0 || trashing}
          onClick={() => void handleTrashSelected()}
        >
          {trashing ? "Moving to Bin…" : "Move Duplicates to Bin"}
        </Button>
      </footer>
    </div>
  );
}
