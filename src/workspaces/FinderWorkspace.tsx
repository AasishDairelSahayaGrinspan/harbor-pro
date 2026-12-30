import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "@/components/base/buttons/button";
import { Checkbox } from "@/components/base/checkbox/checkbox";
import {
  Drawer,
  DrawerBody,
  DrawerFooter,
  DrawerHeader,
} from "@/components/base/drawer/drawer";
import { Input } from "@/components/base/input/input";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/base/segmented-control/segmented-control";
import { toast } from "@/components/base/toast/toast";
import { FinderPane } from "@/components/finder/FinderPane";
import { useHarborStore } from "@/store/useHarborStore";
import { harborApi } from "@/lib/tauri";
import { PANE_SPRING } from "@/lib/motion";
import type { RenamePreview, RenameRule } from "@shared/types";

export function FinderWorkspace({
  onTriggerScan,
  isActiveWorkspace = true,
}: {
  onTriggerScan: (targetPath: string) => void;
  isActiveWorkspace?: boolean;
}) {
  const homeDir = useHarborStore((s) => s.homeDir);
  const storeFinderPath = useHarborStore((s) => s.finderPath);
  const finderNavNonce = useHarborStore((s) => s.finderNavNonce);
  const dualPane = useHarborStore((s) => s.finderDualPane);
  const bumpFinderRefresh = useHarborStore((s) => s.bumpFinderRefresh);
  const syncFinderPath = useHarborStore((s) => s.syncFinderPath);

  const [activePane, setActivePane] = useState<"left" | "right">("left");
  const [leftPath, setLeftPath] = useState(storeFinderPath || homeDir);
  const [rightPath, setRightPath] = useState(
    homeDir === "~" ? "~/Downloads" : `${homeDir}/Downloads`,
  );

  useEffect(() => {
    if (homeDir !== "~" && rightPath === "~/Downloads") {
      setRightPath(`${homeDir.replace(/\/+$/, "")}/Downloads`);
    }
  }, [homeDir, rightPath]);

  // Batch Rename Drawer state
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameTargets, setRenameTargets] = useState<string[]>([]);
  const [renameMode, setRenameMode] = useState<"regex" | "sequential" | "case" | "affix">("regex");
  const [pattern, setPattern] = useState("");
  const [replacement, setReplacement] = useState("");
  const [caseInsensitive, setCaseInsensitive] = useState(false);
  const [prefix, setPrefix] = useState("file_");
  const [suffix, setSuffix] = useState("");
  const [seqStart, setSeqStart] = useState("1");
  const [seqPadding, setSeqPadding] = useState("3");
  const [caseMode, setCaseMode] = useState<"lower" | "upper" | "title" | "kebab" | "snake">("kebab");
  const [preview, setPreview] = useState<RenamePreview | null>(null);
  const [renaming, setRenaming] = useState(false);

  const currentRule: RenameRule = useMemo(() => {
    if (renameMode === "regex") {
      return { kind: "regex", pattern, replacement, caseInsensitive };
    }
    if (renameMode === "sequential") {
      const parsedStart = Number.parseInt(seqStart, 10);
      const parsedPadding = Number.parseInt(seqPadding, 10);
      return {
        kind: "sequential",
        prefix,
        start: Number.isFinite(parsedStart) && parsedStart >= 0 ? parsedStart : 1,
        padding: Number.isFinite(parsedPadding) && parsedPadding >= 1 ? Math.min(8, parsedPadding) : 1,
        suffix,
      };
    }
    if (renameMode === "case") {
      return { kind: "case", mode: caseMode };
    }
    return { kind: "affix", prefix, suffix };
  }, [caseInsensitive, caseMode, pattern, prefix, renameMode, replacement, seqPadding, seqStart, suffix]);

  useEffect(() => {
    if (!renameOpen || renameTargets.length === 0) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    void harborApi
      .batchRenamePreview(renameTargets, currentRule)
      .then((res) => {
        if (!cancelled) setPreview(res);
      })
      .catch(() => {
        if (!cancelled) setPreview(null);
      });
    return () => {
      cancelled = true;
    };
  }, [currentRule, renameOpen, renameTargets]);

  const openBatchRename = (paths: string[]) => {
    if (paths.length === 0) {
      toast.info("Select one or more items first");
      return;
    }
    setRenameTargets(paths);
    setRenameOpen(true);
  };

  const executeRename = async () => {
    if (renaming || renameTargets.length === 0) return;
    setRenaming(true);
    try {
      const res = await harborApi.batchRenameExecute(renameTargets, currentRule);
      if (!res.preview.valid) {
        toast.error(res.preview.error ?? "Resolve rename conflicts first");
        return;
      }
      if (res.failedCount > 0 && res.renamedCount === 0) {
        toast.error(res.errors[0] ?? "Batch rename failed");
        return;
      }
      if (res.failedCount > 0) {
        toast.info(`Renamed ${res.renamedCount} item(s), ${res.failedCount} failed`, {
          description: res.errors[0] ?? undefined,
        });
      } else {
        toast.success(`Renamed ${res.renamedCount} item(s)`);
      }
      setRenameOpen(false);
      setRenameTargets([]);
      bumpFinderRefresh();
    } catch (err) {
      toast.error("Batch rename failed", {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setRenaming(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-1 overflow-hidden bg-background-primary-default">
      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <FinderPane
          paneId="left"
          initialPath={storeFinderPath || homeDir}
          externalPath={storeFinderPath}
          externalNavNonce={finderNavNonce}
          isActivePane={isActiveWorkspace && (!dualPane || activePane === "left")}
          showWindowChromeControls
          otherPanePath={dualPane ? rightPath : null}
          onFocusPane={() => setActivePane("left")}
          onPathChange={(next) => {
            setLeftPath(next);
            syncFinderPath(next);
          }}
          onOpenBatchRename={openBatchRename}
          onTriggerScan={onTriggerScan}
        />

        <AnimatePresence initial={false}>
          {dualPane && (
            <motion.div
              key="right-pane"
              initial={{ opacity: 0, x: 18 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 18 }}
              transition={PANE_SPRING}
              className="flex min-h-0 min-w-0 flex-1 overflow-hidden border-s border-separator-border"
            >
              <FinderPane
                paneId="right"
                initialPath={rightPath}
                isActivePane={isActiveWorkspace && activePane === "right"}
                showWindowChromeControls={false}
                otherPanePath={leftPath}
                onFocusPane={() => setActivePane("right")}
                onPathChange={setRightPath}
                onOpenBatchRename={openBatchRename}
                onTriggerScan={onTriggerScan}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Batch Rename Drawer */}
      <Drawer
        isOpen={renameOpen}
        onOpenChange={(open) => {
          if (!renaming) setRenameOpen(open);
        }}
        placement="end"
        size="md"
      >
        <DrawerHeader
          title="Batch Rename"
          description={`${renameTargets.length} selected item(s) · live dry-run preview`}
        />
        <DrawerBody className="flex flex-col gap-4">
          <SegmentedControl
            aria-label="Rename mode"
            selectedKeys={new Set([renameMode])}
            onSelectionChange={(keys) => {
              const first = [...keys][0];
              if (first) setRenameMode(first as typeof renameMode);
            }}
          >
            <SegmentedControlItem id="regex">Regex</SegmentedControlItem>
            <SegmentedControlItem id="sequential">Number</SegmentedControlItem>
            <SegmentedControlItem id="case">Case</SegmentedControlItem>
            <SegmentedControlItem id="affix">Affix</SegmentedControlItem>
          </SegmentedControl>

          {renameMode === "regex" && (
            <div className="space-y-3">
              <Input
                label="Pattern"
                placeholder="IMG_(\d+)"
                value={pattern}
                onChange={setPattern}
                isInvalid={Boolean(preview && !preview.valid)}
                errorMessage={preview?.error ?? undefined}
              />
              <Input
                label="Replacement"
                placeholder="photo_$1"
                value={replacement}
                onChange={setReplacement}
              />
              <Checkbox
                isSelected={caseInsensitive}
                onChange={setCaseInsensitive}
              >
                Case-insensitive matching
              </Checkbox>
            </div>
          )}

          {(renameMode === "sequential" || renameMode === "affix") && (
            <div className="space-y-3">
              <Input label="Prefix" value={prefix} onChange={setPrefix} />
              <Input label="Suffix" value={suffix} onChange={setSuffix} />
              {renameMode === "sequential" && (
                <div className="grid grid-cols-2 gap-3">
                  <Input
                    label="Start number"
                    type="number"
                    value={seqStart}
                    onChange={setSeqStart}
                  />
                  <Input
                    label="Zero padding"
                    type="number"
                    value={seqPadding}
                    onChange={setSeqPadding}
                  />
                </div>
              )}
            </div>
          )}

          {renameMode === "case" && (
            <SegmentedControl
              aria-label="Letter case mode"
              selectedKeys={new Set([caseMode])}
              onSelectionChange={(keys) => {
                const first = [...keys][0];
                if (first) setCaseMode(first as typeof caseMode);
              }}
            >
              <SegmentedControlItem id="lower">lower</SegmentedControlItem>
              <SegmentedControlItem id="upper">UPPER</SegmentedControlItem>
              <SegmentedControlItem id="title">Title</SegmentedControlItem>
              <SegmentedControlItem id="kebab">kebab</SegmentedControlItem>
              <SegmentedControlItem id="snake">snake</SegmentedControlItem>
            </SegmentedControl>
          )}

          <div className="divide-y divide-separator-border rounded-xl border border-separator-border">
            {!preview || preview.items.length === 0 ? (
              <div className="p-6 text-center text-body-2-regular text-text-tertiary">
                Enter a rename rule to preview changes.
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2 bg-background-secondary-default/50 px-3 py-1.5 text-caption-1-medium text-text-secondary">
                  <span>{preview.changedCount} item(s) will be renamed</span>
                  {preview.conflictCount > 0 && (
                    <span className="text-status-rose-text">
                      {preview.conflictCount} conflict(s)
                    </span>
                  )}
                </div>
                {preview.items.map((it) => {
                  const changed = it.originalName !== it.newName;
                  return (
                    <div key={it.originalPath} className="px-3 py-2 text-caption-1-regular">
                      {changed ? (
                        <>
                          <div className="truncate font-mono text-text-tertiary line-through">
                            {it.originalName}
                          </div>
                          <div className="truncate font-mono font-medium text-status-lime-text">
                            → {it.newName}
                          </div>
                        </>
                      ) : (
                        <div className="truncate font-mono text-text-tertiary">
                          {it.originalName} (unchanged)
                        </div>
                      )}
                      {it.error && (
                        <div className="mt-0.5 text-status-rose-text">{it.error}</div>
                      )}
                    </div>
                  );
                })}
              </>
            )}
          </div>
        </DrawerBody>
        <DrawerFooter>
          <Button variant="secondary" disabled={renaming} onClick={() => setRenameOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={renaming || !preview || !preview.valid || preview.changedCount === 0}
            onClick={() => void executeRename()}
          >
            {renaming ? "Renaming…" : `Apply (${preview?.changedCount ?? 0})`}
          </Button>
        </DrawerFooter>
      </Drawer>
    </div>
  );
}
