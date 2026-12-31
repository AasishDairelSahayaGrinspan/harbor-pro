import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  RiAddLine,
  RiDeleteBinLine,
  RiEyeLine,
  RiFolderOpenLine,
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
import { Input } from "@/components/base/input/input";
import { SearchField } from "@/components/base/search-field/search-field";
import ClothSelect from "@/components/pinui/ClothSelect";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/base/segmented-control/segmented-control";
import { toast } from "@/components/base/toast/toast";
import { ScrollFade, useScrollFade } from "@/components/foundations/scroll-fade/scroll-fade";
import { useHarborStore } from "@/store/useHarborStore";
import { harborApi } from "@/lib/tauri";
import { formatBytes, formatRelativeDate, parentDir } from "@/lib/format";
import { AnimatedBytes, ERROR_SHAKE_X, FAST_TRANSITION, MAC_EASE } from "@/lib/motion";
import type { CleanupItem } from "@shared/types";

type CleanTab = "safe" | "review" | "protected" | "rules" | "history";

const RULE_PRESETS: Array<{
  name: string;
  pattern: string;
  riskTier: "safe" | "review";
  minAgeDays?: number | null;
  minSizeBytes?: number | null;
  label: string;
}> = [
  { name: "Turborepo cache", pattern: "**/.turbo", riskTier: "safe", label: "Turborepo (.turbo)" },
  { name: "Pytest cache", pattern: "**/.pytest_cache", riskTier: "safe", label: "Pytest (.pytest_cache)" },
  { name: "Large logs (>50 MB)", pattern: "**/*.log", riskTier: "review", minSizeBytes: 50 * 1_048_576, label: "Large logs (>50 MB)" },
];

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
  const customRules = useHarborStore((s) => s.customCleanupRules);
  const addCustomRule = useHarborStore((s) => s.addCustomCleanupRule);
  const toggleCustomRule = useHarborStore((s) => s.toggleCustomCleanupRule);
  const removeCustomRule = useHarborStore((s) => s.removeCustomCleanupRule);
  const navigateFinder = useHarborStore((s) => s.navigateFinder);
  const openPermanentDelete = useHarborStore((s) => s.openPermanentDelete);
  const setScanState = useHarborStore((s) => s.setScanState);
  const bumpFinderRefresh = useHarborStore((s) => s.bumpFinderRefresh);

  const [tab, setTab] = useState<CleanTab>("safe");
  const [filterQuery, setFilterQuery] = useState("");
  const [executing, setExecuting] = useState(false);
  const [restoringBatchId, setRestoringBatchId] = useState<string | null>(null);
  const [shakenId, setShakenId] = useState<string | null>(null);
  const [ruleName, setRuleName] = useState("");
  const [rulePattern, setRulePattern] = useState("");
  const [ruleTier, setRuleTier] = useState<"safe" | "review">("review");
  const [ruleMinAge, setRuleMinAge] = useState("");
  const [ruleMinSizeMb, setRuleMinSizeMb] = useState("");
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

  const filterGroups = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    return (tier: "safe" | "review" | "protected") => {
      const base = (report?.groups ?? []).filter((g) => g.riskTier === tier);
      if (!q) return base;
      return base
        .map((g) => {
          const items = g.items.filter(
            (it) =>
              it.name.toLowerCase().includes(q) ||
              it.path.toLowerCase().includes(q) ||
              it.reason.toLowerCase().includes(q),
          );
          if (items.length === 0) return null;
          return {
            ...g,
            items,
            itemCount: items.length,
            totalBytes: items.reduce((s, it) => s + Math.max(it.allocatedSize, it.logicalSize), 0),
          };
        })
        .filter((g): g is NonNullable<typeof g> => g !== null);
    };
  }, [filterQuery, report?.groups]);

  const safeGroups = filterGroups("safe");
  const reviewGroups = filterGroups("review");
  const protectedGroups = filterGroups("protected");

  const handleSelectAllSafe = () => {
    const safeItems = (report?.groups ?? [])
      .filter((gr) => gr.riskTier === "safe")
      .flatMap((g) => g.items);
    if (safeItems.length === 0) {
      toast.info("No safe cleanup targets to select");
      return;
    }
    const next = new Set(stagedIds);
    for (const it of safeItems) next.add(it.id);
    setStagedIds(next);
    toast.success("Selected all safe cleanup targets");
  };

  const handleToggleGroup = (items: CleanupItem[]) => {
    const selectable = items.filter((it) => it.riskTier !== "protected");
    if (selectable.length === 0) return;
    const allSelected = selectable.every((it) => stagedIds.has(it.id));
    const next = new Set(stagedIds);
    if (allSelected) {
      for (const it of selectable) next.delete(it.id);
    } else {
      for (const it of selectable) next.add(it.id);
    }
    setStagedIds(next);
  };

  const handleAddRule = () => {
    const name = ruleName.trim();
    const pattern = rulePattern.trim();
    if (!name || !pattern) {
      toast.info("Enter both a rule name and glob pattern");
      return;
    }
    if (customRules.some((r) => r.pattern === pattern)) {
      toast.info(`Rule for ${pattern} already exists`);
      return;
    }
    const trimmedAge = ruleMinAge.trim();
    let minAgeDays: number | null = null;
    if (trimmedAge) {
      const parsedAge = Number.parseInt(trimmedAge, 10);
      if (!Number.isFinite(parsedAge) || parsedAge < 0) {
        toast.info("Min age must be 0 or greater");
        return;
      }
      minAgeDays = parsedAge;
    }
    const trimmedMb = ruleMinSizeMb.trim();
    let minSizeBytes: number | null = null;
    if (trimmedMb) {
      const parsedMb = Number.parseFloat(trimmedMb);
      if (!Number.isFinite(parsedMb) || parsedMb < 0) {
        toast.info("Min size (MB) must be 0 or greater");
        return;
      }
      minSizeBytes = parsedMb > 0 ? Math.round(parsedMb * 1_048_576) : null;
    }
    addCustomRule({
      id: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      pattern,
      riskTier: ruleTier,
      minAgeDays,
      minSizeBytes,
      enabled: true,
    });
    setRuleName("");
    setRulePattern("");
    setRuleMinAge("");
    setRuleMinSizeMb("");
    toast.success(`Added rule "${name}"`);
  };

  const handleAddPreset = (preset: (typeof RULE_PRESETS)[number]) => {
    if (customRules.some((r) => r.pattern === preset.pattern)) {
      toast.info(`Rule for ${preset.pattern} already exists`);
      return;
    }
    addCustomRule({
      id: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: preset.name,
      pattern: preset.pattern,
      riskTier: preset.riskTier,
      minAgeDays: preset.minAgeDays ?? null,
      minSizeBytes: preset.minSizeBytes ?? null,
      enabled: true,
    });
    toast.success(`Added preset "${preset.name}"`);
  };

  const handleMoveToTrash = async () => {
    if (executing || stagedItems.length === 0) return;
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
      const succeededPaths = new Set(
        res.outcomes.filter((o) => o.success).map((o) => o.path),
      );
      const remainingStaged = new Set(
        stagedItems.filter((it) => !succeededPaths.has(it.path)).map((it) => it.id),
      );
      const history = await harborApi.getAuditHistory();
      setScanState({
        auditHistory: history,
        ...(res.succeededCount > 0 ? { lastTrashBatchId: res.batchId } : {}),
      });
      setStagedIds(remainingStaged);
      bumpFinderRefresh();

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
                if (rr.restoredCount > 0) {
                  if (rr.errors.length > 0) {
                    toast.info(
                      `Restored ${rr.restoredCount} item(s), ${rr.errors.length} failed`,
                      { description: rr.errors[0] },
                    );
                  } else {
                    toast.success(`Restored ${rr.restoredCount} item(s) from Bin`);
                  }
                  const h = await harborApi.getAuditHistory();
                  setScanState({ auditHistory: h, lastTrashBatchId: null });
                  onRefreshAfterCleanup();
                } else if (rr.errors.length > 0) {
                  toast.error("Couldn't restore from Bin", { description: rr.errors[0] });
                }
              })
              .catch((err) => toast.error(String(err)));
          },
        },
      ];

      if (res.failedCount > 0) {
        toast.info(
          `Moved ${res.succeededCount} item(s), ${res.failedCount} failed`,
          {
            description: `${formatBytes(res.reclaimedBytes)} freed.${firstErr ? ` ${firstErr}` : ""}`,
            actions: undoActions,
          },
        );
      } else {
        toast.success(`Moved ${res.succeededCount} item(s) to Bin`, {
          description: `${formatBytes(res.reclaimedBytes)} freed. Undo anytime with ⌘Z.`,
          actions: undoActions,
        });
      }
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
    if (executing || stagedItems.length === 0) return;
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

  const renderGroups = (groups: typeof safeGroups, allowSelectGroup: boolean) => {
    if (!report) {
      return (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-separator-border py-14 text-center">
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
        <div className="rounded-xl border border-dashed border-separator-border py-12 text-center text-body-2-regular text-text-secondary">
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
        {groups.map((group) => {
          const selectable = group.items.filter((it) => it.riskTier !== "protected");
          const allGroupSelected =
            selectable.length > 0 && selectable.every((it) => stagedIds.has(it.id));
          return (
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
              {allowSelectGroup && selectable.length > 0 && (
                <div className="mb-2 flex justify-end px-2">
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={() => handleToggleGroup(group.items)}
                  >
                    {allGroupSelected ? "Deselect Group" : "Select Group"}
                  </Button>
                </div>
              )}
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
                              toast.info("Protected by Pier", {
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
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="hidden text-caption-1-regular text-text-secondary lg:inline">
                          {item.reason}
                        </span>
                        <Button
                          variant="ghost"
                          size="xs"
                          iconOnly
                          leadingIcon={RiEyeLine}
                          aria-label={`Quick Look ${item.name}`}
                          title="Quick Look"
                          onClick={() =>
                            void harborApi
                              .triggerQuickLook(item.path)
                              .catch((err) => toast.error(String(err)))
                          }
                        />
                        <Button
                          variant="ghost"
                          size="xs"
                          iconOnly
                          leadingIcon={RiFolderOpenLine}
                          aria-label={`Open ${item.name} in Finder`}
                          title="Open in Finder"
                          onClick={() => navigateFinder(parentDir(item.path))}
                        />
                        <span className="w-20 text-end font-mono text-body-2-semibold text-text-primary tabular-nums">
                          {formatBytes(Math.max(item.allocatedSize, item.logicalSize))}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </AccordionItem>
          );
        })}
      </Accordion>
    );
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Header outside scroller for BoardUI ScrollFade */}
      <div className="shrink-0 space-y-3 border-b border-separator-border px-5 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-title-3-semibold text-text-primary">Smart Clean</h2>
            <p className="text-caption-1-regular text-text-secondary">
              Safe junk is pre-selected. Review items need your approval. Protected macOS paths are always locked.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(tab === "safe" || tab === "review" || tab === "protected") && (
              <div className="w-48">
                <SearchField
                  aria-label="Filter cleanup items"
                  size="small"
                  value={filterQuery}
                  onChange={setFilterQuery}
                  placeholder="Filter items…"
                />
              </div>
            )}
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
        </div>

        <SegmentedControl
          aria-label="Smart Clean sections"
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
          <SegmentedControlItem id="rules">
            Custom Rules ({customRules.length})
          </SegmentedControlItem>
          <SegmentedControlItem id="history">
            Bin History ({auditHistory.length})
          </SegmentedControlItem>
        </SegmentedControl>
      </div>

      {/* Scrollable Category List */}
      <div className="relative min-h-0 flex-1">
        <div
          onScroll={fade.onScroll}
          className="h-full space-y-3.5 overflow-y-auto overscroll-contain p-5"
        >
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={tab}
              initial={{ opacity: 0, y: 5 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={FAST_TRANSITION}
            >
              {tab === "safe" && renderGroups(safeGroups, true)}
              {tab === "review" && renderGroups(reviewGroups, true)}
              {tab === "protected" && renderGroups(protectedGroups, false)}

              {tab === "rules" && (
                <div className="space-y-4">
                  <div className="relative z-10 rounded-xl border border-separator-border bg-background-secondary-default/50 p-4">
                    <div className="mb-3">
                      <h3 className="text-body-semibold text-text-primary">Add Custom Rule</h3>
                      <p className="text-caption-1-regular text-text-secondary">
                        Match additional caches or build artifacts using glob patterns (for example, `**/.turbo` or `**/*.log`). Changes re-classify your active scan automatically.
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <span className="text-caption-1-medium text-text-tertiary">Quick presets:</span>
                        {RULE_PRESETS.map((preset) => (
                          <Button
                            key={preset.pattern}
                            variant="secondary"
                            size="xs"
                            leadingIcon={RiAddLine}
                            onClick={() => handleAddPreset(preset)}
                          >
                            {preset.label}
                          </Button>
                        ))}
                      </div>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12 lg:items-end">
                      <div className="lg:col-span-6">
                        <Input
                          label="Rule name"
                          placeholder="Turbo cache"
                          value={ruleName}
                          onChange={setRuleName}
                        />
                      </div>
                      <div className="lg:col-span-6">
                        <Input
                          label="Glob pattern"
                          placeholder="**/.turbo"
                          value={rulePattern}
                          onChange={setRulePattern}
                        />
                      </div>
                      <div className="lg:col-span-3">
                        <ClothSelect
                          label="Tier"
                          size="sm"
                          selectedKey={ruleTier}
                          options={[
                            { id: "safe", label: "Safe" },
                            { id: "review", label: "Review" },
                          ]}
                          onSelectionChange={(k) => {
                            if (k === "safe" || k === "review") setRuleTier(k);
                          }}
                        />
                      </div>
                      <div className="lg:col-span-3">
                        <Input
                          label="Min age (days)"
                          type="number"
                          placeholder="Any"
                          value={ruleMinAge}
                          onChange={setRuleMinAge}
                        />
                      </div>
                      <div className="lg:col-span-3">
                        <Input
                          label="Min size (MB)"
                          type="number"
                          placeholder="Any"
                          value={ruleMinSizeMb}
                          onChange={setRuleMinSizeMb}
                        />
                      </div>
                      <div className="lg:col-span-3 flex lg:justify-end">
                        <Button
                          variant="primary"
                          size="small"
                          leadingIcon={RiAddLine}
                          onClick={handleAddRule}
                          className="w-full lg:w-auto"
                        >
                          Add Rule
                        </Button>
                      </div>
                    </div>
                  </div>

                  {customRules.length === 0 ? (
                    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-separator-border py-12 text-center">
                      <RiSparklingLine className="size-7 text-foreground-icon-tertiary" aria-hidden />
                      <div className="mt-2.5 text-body-semibold text-text-primary">No custom rules yet</div>
                      <p className="mt-1 text-body-2-regular text-text-secondary">
                        Create a glob rule above to extend Pier&apos;s Safe or Review cleanup lists.
                      </p>
                    </div>
                  ) : (
                    <div className="divide-y divide-separator-border overflow-hidden rounded-xl border border-separator-border bg-background-primary-default">
                      {customRules.map((rule) => (
                        <div
                          key={rule.id}
                          className="flex flex-wrap items-center justify-between gap-4 px-4 py-3 hover:bg-background-primary-hover/50"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <Checkbox
                              isSelected={rule.enabled}
                              onChange={() => toggleCustomRule(rule.id)}
                              aria-label={`Toggle ${rule.name}`}
                            />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="truncate text-body-2-medium text-text-primary">
                                  {rule.name}
                                </span>
                                <Chip
                                  variant="caption"
                                  color={rule.riskTier === "safe" ? "lime" : "blue"}
                                >
                                  {rule.riskTier === "safe" ? "Safe" : "Review"}
                                </Chip>
                                {rule.minAgeDays != null && (
                                  <Chip variant="caption" color="neutral">
                                    ≥ {rule.minAgeDays}d old
                                  </Chip>
                                )}
                                {rule.minSizeBytes != null && rule.minSizeBytes > 0 && (
                                  <Chip variant="caption" color="neutral">
                                    ≥ {Math.round((rule.minSizeBytes / 1_048_576) * 10) / 10} MB
                                  </Chip>
                                )}
                              </div>
                              <div dir="ltr" className="truncate font-mono text-caption-1-regular text-text-tertiary">
                                {rule.pattern}
                              </div>
                            </div>
                          </div>
                          <Button
                            variant="ghost"
                            size="xs"
                            iconOnly
                            leadingIcon={RiDeleteBinLine}
                            aria-label={`Remove ${rule.name}`}
                            onClick={() => removeCustomRule(rule.id)}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {tab === "history" && (
                <div className="space-y-2.5">
                  {auditHistory.length === 0 ? (
                    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-separator-border py-14 text-center">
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
                            disabled={restoringBatchId === batch.id}
                            onClick={() => {
                              if (restoringBatchId) return;
                              setRestoringBatchId(batch.id);
                              void harborApi
                                .restoreFromTrash(batch.id)
                                .then(async (res) => {
                                  if (res.restoredCount > 0) {
                                    if (res.errors.length > 0) {
                                      toast.info(
                                        `Restored ${res.restoredCount} item(s), ${res.errors.length} failed`,
                                        { description: res.errors[0] },
                                      );
                                    } else {
                                      toast.success(`Restored ${res.restoredCount} item(s)`);
                                    }
                                    const h = await harborApi.getAuditHistory();
                                    setScanState({ auditHistory: h });
                                    onRefreshAfterCleanup();
                                  } else if (res.errors.length > 0) {
                                    toast.error("Couldn't restore batch", {
                                      description: res.errors[0],
                                    });
                                  }
                                })
                                .catch((err) => toast.error(String(err)))
                                .finally(() => {
                                  setRestoringBatchId((cur) => (cur === batch.id ? null : cur));
                                });
                            }}
                          >
                            {restoringBatchId === batch.id ? "Restoring…" : "Restore"}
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
        <div className="flex items-center gap-3">
          <div>
            <div className="text-caption-1-medium text-text-secondary">
              {stagedItems.length} item(s) selected
            </div>
            <div className="font-mono text-title-3-semibold text-text-primary tabular-nums">
              <AnimatedBytes bytes={stagedBytes} />
            </div>
          </div>
          {stagedItems.length > 0 && (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => setStagedIds(new Set())}
            >
              Clear selection
            </Button>
          )}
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
