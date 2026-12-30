import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  RiDeleteBinLine,
  RiHistoryLine,
  RiLockLine,
  RiRestartLine,
  RiShieldCheckLine,
  RiSparklingLine,
} from "@remixicon/react";
import { Accordion, AccordionItem } from "@/components/base/accordion/accordion";
import { Button } from "@/components/base/buttons/button";
import { Chip } from "@/components/base/badges/chip";
import { Checkbox } from "@/components/base/checkbox/checkbox";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/base/segmented-control/segmented-control";
import { toast } from "@/components/base/toast/toast";
import { ScrollFade, useScrollFade } from "@/components/foundations/scroll-fade/scroll-fade";
import { useHarborStore } from "@/store/useHarborStore";
import { harborApi } from "@/lib/tauri";
import { formatBytes, formatRelativeDate } from "@/lib/format";
import { AnimatedBytes, ERROR_SHAKE_X, FAST_TRANSITION, MAC_EASE } from "@/lib/motion";
import type { CleanupItem } from "@shared/types";

type CleanTab = "safe" | "review" | "protected" | "history";

export function SmartCleanWorkspace({
  onRefreshAfterCleanup,
}: {
  onRefreshAfterCleanup: () => void;
}) {
  const report = useHarborStore((s) => s.cleanupReport);
  const auditHistory = useHarborStore((s) => s.auditHistory);
  const stagedIds = useHarborStore((s) => s.stagedItemIds);
  const toggleStaged = useHarborStore((s) => s.toggleStagedItem);
  const setStagedIds = useHarborStore((s) => s.setStagedItemIds);
  const openPermanentDelete = useHarborStore((s) => s.openPermanentDelete);
  const setScanState = useHarborStore((s) => s.setScanState);
  const bumpFinderRefresh = useHarborStore((s) => s.bumpFinderRefresh);

  const [tab, setTab] = useState<CleanTab>("safe");
  const [executing, setExecuting] = useState(false);
  const [shakenId, setShakenId] = useState<string | null>(null);
  const fade = useScrollFade();

  const allItems = useMemo<CleanupItem[]>(() => {
    const list: CleanupItem[] = [];
    for (const g of report?.groups ?? []) {
      for (const it of g.items) list.push(it);
    }
    return list;
  }, [report]);

  const stagedItems = useMemo(
    () => allItems.filter((it) => stagedIds.has(it.id) && it.riskTier !== "protected"),
    [allItems, stagedIds],
  );
  const stagedBytes = stagedItems.reduce(
    (s, it) => s + Math.max(it.allocatedSize, it.logicalSize),
    0,
  );

  const safeGroups = (report?.groups ?? []).filter((g) => g.riskTier === "safe");
  const reviewGroups = (report?.groups ?? []).filter((g) => g.riskTier === "review");
  const protectedGroups = (report?.groups ?? []).filter((g) => g.riskTier === "protected");

  const handleSelectAllSafe = () => {
    const next = new Set(stagedIds);
    for (const g of safeGroups) {
      for (const it of g.items) next.add(it.id);
    }
    setStagedIds(next);
    toast.success("Selected all safe cleanup targets");
  };

  const handleMoveToTrash = async () => {
    if (stagedItems.length === 0) return;
    setExecuting(true);
    try {
      const res = await harborApi.executeCleanup({
        items: stagedItems.map((it) => ({
          id: it.id,
          path: it.path,
          riskTier: it.riskTier,
          sizeBytes: Math.max(it.allocatedSize, it.logicalSize),
        })),
        mode: "MoveToTrash",
        label: `Smart Clean (${stagedItems.length} items)`,
      });
      setScanState({ lastTrashBatchId: res.batchId });
      setStagedIds(new Set());
      const history = await harborApi.getAuditHistory();
      setScanState({ auditHistory: history });
      bumpFinderRefresh();

      toast.success(`Moved ${res.succeededCount} item(s) to Bin`, {
        description: `${formatBytes(res.reclaimedBytes)} freed. Undo anytime with ⌘Z.`,
        actions: [
          {
            label: "Undo",
            onClick: () => {
              void harborApi.restoreFromTrash(res.batchId).then(async (rr) => {
                if (rr.restoredCount > 0) {
                  toast.success(`Restored ${rr.restoredCount} item(s) from Bin`);
                  const h = await harborApi.getAuditHistory();
                  setScanState({ auditHistory: h, lastTrashBatchId: null });
                  onRefreshAfterCleanup();
                } else if (rr.errors.length > 0) {
                  toast.error("Couldn't restore from Bin", { description: rr.errors[0] });
                }
              });
            },
          },
        ],
      });
      onRefreshAfterCleanup();
    } catch (err) {
      toast.error("Cleanup failed", {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setExecuting(false);
    }
  };

  const handlePermanentDelete = async () => {
    if (stagedItems.length === 0) return;
    const execItems = stagedItems.map((it) => ({
      id: it.id,
      path: it.path,
      riskTier: it.riskTier,
      sizeBytes: Math.max(it.allocatedSize, it.logicalSize),
    }));
    try {
      const summary = await harborApi.previewCleanup(execItems.map((i) => i.path));
      if (summary.itemCount === 0) {
        toast.info("Nothing eligible for deletion", {
          description:
            summary.blockedProtectedPaths.length > 0
              ? "All selected paths were protected."
              : "Selected paths no longer exist.",
        });
        return;
      }
      openPermanentDelete(summary, execItems);
    } catch (err) {
      toast.error("Couldn't prepare cleanup preview", {
        description: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const renderGroups = (groups: typeof safeGroups) => {
    if (!report) {
      return (
        <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-separator-border py-14 text-center">
          <RiSparklingLine className="size-7 text-foreground-icon-tertiary" aria-hidden />
          <div className="mt-2.5 text-body-semibold text-text-primary">No scan data yet</div>
          <p className="mt-1 text-body-2-regular text-text-secondary">
            Scan a folder in Disk Map to populate Safe, Review, and Protected targets.
          </p>
        </div>
      );
    }
    if (groups.length === 0) {
      return (
        <div className="rounded-3xl border border-dashed border-separator-border py-12 text-center text-body-2-regular text-text-secondary">
          No items detected in this category.
        </div>
      );
    }
    return (
      <Accordion
        variant="separated"
        allowsMultipleExpanded
        defaultExpandedKeys={groups.slice(0, 3).map((g) => g.id)}
      >
        {groups.map((group) => (
          <AccordionItem
            key={group.id}
            id={group.id}
            title={
              <span className="flex flex-wrap items-center gap-2">
                <span>{group.label}</span>
                <Chip variant="caption" color="neutral">
                  {group.itemCount}
                </Chip>
                <span className="font-mono text-body-2-semibold text-text-primary tabular-nums">
                  {formatBytes(group.totalBytes)}
                </span>
              </span>
            }
            description={group.description}
          >
            <div className="-mx-2 divide-y divide-separator-border">
              {group.items.map((item) => {
                const isProt = item.riskTier === "protected";
                const checked = stagedIds.has(item.id);
                return (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-4 px-2 py-2.5 hover:bg-background-primary-hover/60"
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      {isProt ? (
                        <motion.button
                          type="button"
                          animate={shakenId === item.id ? { x: ERROR_SHAKE_X } : { x: 0 }}
                          transition={{ duration: 0.35 }}
                          onClick={() => {
                            setShakenId(item.id);
                            window.setTimeout(() => setShakenId((cur) => (cur === item.id ? null : cur)), 380);
                            toast.info("Protected by Harbor Pro", {
                              description: item.reason,
                            });
                          }}
                          className="mt-0.5 flex size-5 shrink-0 cursor-not-allowed items-center justify-center rounded-md bg-status-rose-background text-status-rose-text outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                          aria-label={`Protected: ${item.name}`}
                        >
                          <RiLockLine className="size-3.5" aria-hidden />
                        </motion.button>
                      ) : (
                        <Checkbox
                          isSelected={checked}
                          onChange={() => toggleStaged(item.id)}
                          aria-label={`Select ${item.name}`}
                        />
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-body-2-medium text-text-primary">
                            {item.name}
                          </span>
                          {item.sourceHint && (
                            <Chip variant="caption" color="blue">
                              {item.sourceHint}
                            </Chip>
                          )}
                        </div>
                        <div dir="ltr" className="truncate font-mono text-caption-1-regular text-text-tertiary">
                          {item.path}
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      <span className="hidden text-caption-1-regular text-text-secondary lg:inline">
                        {item.reason}
                      </span>
                      <span className="w-20 text-end font-mono text-body-2-semibold text-text-primary tabular-nums">
                        {formatBytes(Math.max(item.allocatedSize, item.logicalSize))}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </AccordionItem>
        ))}
      </Accordion>
    );
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Header outside scroller for BoardUI ScrollFade */}
      <div className="shrink-0 space-y-4 border-b border-separator-border px-6 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-title-3-semibold text-text-primary">Smart Clean</h2>
            <p className="text-body-2-regular text-text-secondary">
              Safe junk is pre-selected. Review items need your approval. Protected macOS paths are always locked.
            </p>
          </div>
          {report && report.safeCount > 0 && (
            <Button
              variant="secondary"
              size="small"
              leadingIcon={RiShieldCheckLine}
              onClick={handleSelectAllSafe}
            >
              Select all safe ({formatBytes(report.safeBytes)})
            </Button>
          )}
        </div>

        <SegmentedControl
          selectedKeys={new Set([tab])}
          onSelectionChange={(keys) => {
            const first = [...keys][0];
            if (first) {
              setTab(first as CleanTab);
              fade.reset();
            }
          }}
        >
          <SegmentedControlItem id="safe">
            Safe ({report?.safeCount ?? 0})
          </SegmentedControlItem>
          <SegmentedControlItem id="review">
            Review ({report?.reviewCount ?? 0})
          </SegmentedControlItem>
          <SegmentedControlItem id="protected">
            Protected ({report?.protectedCount ?? 0})
          </SegmentedControlItem>
          <SegmentedControlItem id="history">
            Trash History ({auditHistory.length})
          </SegmentedControlItem>
        </SegmentedControl>
      </div>

      {/* Scrollable Category List */}
      <div className="relative min-h-0 flex-1">
        <div
          onScroll={fade.onScroll}
          className="h-full space-y-4 overflow-y-auto overscroll-contain p-6"
        >
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={tab}
              initial={{ opacity: 0, y: 5 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={FAST_TRANSITION}
            >
              {tab === "safe" && renderGroups(safeGroups)}
              {tab === "review" && renderGroups(reviewGroups)}
              {tab === "protected" && renderGroups(protectedGroups)}

              {tab === "history" && (
                <div className="space-y-2.5">
                  {auditHistory.length === 0 ? (
                    <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-separator-border py-14 text-center">
                      <RiHistoryLine className="size-7 text-foreground-icon-tertiary" aria-hidden />
                      <div className="mt-2.5 text-body-semibold text-text-primary">No cleanup history</div>
                      <p className="mt-1 text-body-2-regular text-text-secondary">
                        Cleaned batches are logged locally in SQLite so you can restore trashed items anytime.
                      </p>
                    </div>
                  ) : (
                    auditHistory.map((batch, idx) => (
                      <motion.div
                        key={batch.id}
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.18, delay: Math.min(idx * 0.025, 0.2), ease: MAC_EASE }}
                        className="flex items-center justify-between gap-4 rounded-xl border border-separator-border bg-background-primary-default px-4 py-3 transition-colors hover:bg-background-primary-hover/40"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-body-medium text-text-primary">{batch.label}</span>
                            <Chip
                              variant="caption"
                              color={batch.mode === "MoveToTrash" ? "blue" : "rose"}
                            >
                              {batch.mode === "MoveToTrash" ? "Bin" : "Permanent"}
                            </Chip>
                            {batch.restored && (
                              <Chip variant="caption" color="lime">
                                Restored
                              </Chip>
                            )}
                          </div>
                          <p className="mt-0.5 text-caption-1-regular text-text-secondary">
                            {batch.itemCount} item(s) · {formatBytes(batch.reclaimedBytes)} ·{" "}
                            {formatRelativeDate(batch.timestampMs)}
                          </p>
                        </div>
                        {batch.mode === "MoveToTrash" && !batch.restored && (
                          <Button
                            variant="secondary"
                            size="small"
                            leadingIcon={RiRestartLine}
                            onClick={() => {
                              void harborApi
                                .restoreFromTrash(batch.id)
                                .then(async (res) => {
                                  if (res.restoredCount > 0) {
                                    toast.success(`Restored ${res.restoredCount} item(s)`);
                                    const h = await harborApi.getAuditHistory();
                                    setScanState({ auditHistory: h });
                                    onRefreshAfterCleanup();
                                  } else if (res.errors.length > 0) {
                                    toast.error("Couldn't restore batch", {
                                      description: res.errors[0],
                                    });
                                  }
                                })
                                .catch((err) => toast.error(String(err)));
                            }}
                          >
                            Restore
                          </Button>
                        )}
                      </motion.div>
                    ))
                  )}
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
        <ScrollFade progress={fade.progress} surfaceClassName="from-background-primary-default" />
      </div>

      {/* Sticky Cleanup Footer */}
      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-4 border-t border-separator-border bg-background-primary-default px-6 py-3.5">
        <div>
          <div className="text-caption-1-medium text-text-secondary">
            {stagedItems.length} item(s) selected
          </div>
          <div className="font-mono text-title-3-semibold text-text-primary tabular-nums">
            <AnimatedBytes bytes={stagedBytes} />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="danger"
            disabled={stagedItems.length === 0 || executing}
            onClick={() => void handlePermanentDelete()}
          >
            Permanent Delete…
          </Button>
          <Button
            variant="primary"
            leadingIcon={RiDeleteBinLine}
            disabled={stagedItems.length === 0 || executing}
            onClick={() => void handleMoveToTrash()}
          >
            {executing ? "Moving…" : "Move to Bin"}
          </Button>
        </div>
      </footer>
    </div>
  );
}
