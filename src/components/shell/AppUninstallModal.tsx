import { useEffect, useMemo, useState } from "react";
import {
  RiApps2Line,
  RiDeleteBinLine,
  RiErrorWarningLine,
  RiFolderOpenLine,
} from "@remixicon/react";
import {
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from "@/components/base/modal/modal";
import { Button } from "@/components/base/buttons/button";
import { Checkbox } from "@/components/base/checkbox/checkbox";
import { Chip } from "@/components/base/badges/chip";
import { Spinner } from "@/components/base/spinner/spinner";
import { toast } from "@/components/base/toast/toast";
import { ScrollFade, useScrollFade } from "@/components/foundations/scroll-fade/scroll-fade";
import { useFileThumbnail } from "@/hooks/use-file-thumbnail";
import { useHarborStore } from "@/store/useHarborStore";
import { harborApi } from "@/lib/tauri";
import { baseName, formatBytes } from "@/lib/format";
import { AnimatedBytes } from "@/lib/motion";
import type { AppUninstallInspection } from "@shared/types";

function UninstallAppThumb({ path }: { path: string }) {
  const thumb = useFileThumbnail(path, 64, true);
  if (thumb) {
    return (
      <img
        src={thumb}
        alt=""
        className="mt-0.5 size-9 shrink-0 rounded-lg object-contain"
        draggable={false}
      />
    );
  }
  return (
    <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg border border-separator-border bg-background-primary-default text-accent-500">
      <RiApps2Line className="size-5" aria-hidden />
    </div>
  );
}

export function AppUninstallModal({
  onCompleted,
  onRestored,
}: {
  onCompleted: (batchId?: string | null) => void;
  onRestored?: () => void;
}) {
  const appPath = useHarborStore((s) => s.appUninstallPath);
  const close = useHarborStore((s) => s.closeAppUninstall);
  const bumpFinderRefresh = useHarborStore((s) => s.bumpFinderRefresh);
  const setScanState = useHarborStore((s) => s.setScanState);

  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [inspection, setInspection] = useState<AppUninstallInspection | null>(null);
  const [checkedPaths, setCheckedPaths] = useState<Set<string>>(new Set());
  const [quitIfRunning, setQuitIfRunning] = useState(true);
  const fade = useScrollFade();

  useEffect(() => {
    if (!appPath) {
      setInspection(null);
      setCheckedPaths(new Set());
      setErrorMsg(null);
      setLoading(false);
      setBusy(false);
      setQuitIfRunning(true);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    setInspection(null);
    setQuitIfRunning(true);
    fade.reset();

    void harborApi
      .inspectAppUninstall(appPath)
      .then((res) => {
        if (cancelled) return;
        setInspection(res);
        setCheckedPaths(
          new Set(res.leftovers.filter((l) => l.selected).map((l) => l.path)),
        );
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorMsg(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [appPath]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectedLeftovers = useMemo(
    () => (inspection?.leftovers ?? []).filter((l) => checkedPaths.has(l.path)),
    [checkedPaths, inspection],
  );

  const totalSelectedBytes = useMemo(() => {
    const appBytes = inspection?.appSizeBytes ?? 0;
    return appBytes + selectedLeftovers.reduce((sum, l) => sum + l.sizeBytes, 0);
  }, [inspection, selectedLeftovers]);

  const allChecked =
    Boolean(inspection) &&
    inspection!.leftovers.length > 0 &&
    selectedLeftovers.length === inspection!.leftovers.length;

  const togglePath = (path: string) => {
    setCheckedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const toggleAll = () => {
    if (!inspection) return;
    if (allChecked) {
      setCheckedPaths(new Set());
    } else {
      setCheckedPaths(new Set(inspection.leftovers.map((l) => l.path)));
    }
  };

  const handleClose = () => {
    if (busy) return;
    close();
  };

  const handleUninstall = async () => {
    if (!inspection || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await harborApi.uninstallApp({
        appPath: inspection.appPath,
        appName: inspection.appName,
        leftoverPaths: selectedLeftovers.map((l) => l.path),
        quitIfRunning,
      });

      onCompleted(res.batchId);
      let undoStarted = false;
      const undoActions = [
        {
          label: "Undo",
          onClick: () => {
            if (undoStarted) return;
            undoStarted = true;
            void harborApi
              .restoreFromTrash(res.batchId)
              .then(async (rr) => {
                if (rr.restoredCount > 0 && rr.errors.length === 0) {
                  toast.success(`Restored ${rr.restoredCount} item(s) from Bin`);
                  const h = await harborApi.getAuditHistory();
                  setScanState({ auditHistory: h, lastTrashBatchId: null });
                  bumpFinderRefresh();
                  onRestored?.();
                } else if (rr.restoredCount > 0) {
                  toast.info(
                    `Restored ${rr.restoredCount} item(s), ${rr.errors.length} failed`,
                    { description: rr.errors[0] },
                  );
                  const h = await harborApi.getAuditHistory();
                  setScanState({ auditHistory: h, lastTrashBatchId: null });
                  bumpFinderRefresh();
                  onRestored?.();
                } else if (rr.errors.length > 0) {
                  toast.error("Couldn't restore app", { description: rr.errors[0] });
                }
              })
              .catch((err) => toast.error(String(err)))
              .finally(() => {
                undoStarted = false;
              });
          },
        },
      ];

      if (res.errors.length > 0) {
        toast.info(`Uninstalled ${res.appName} with ${res.errors.length} warning(s)`, {
          description: `Moved ${res.removedCount} item(s) (${formatBytes(res.reclaimedBytes)}) to Bin. ${res.errors[0]}`,
          actions: undoActions,
        });
      } else {
        toast.success(`Uninstalled ${res.appName}`, {
          description: `Moved ${res.removedCount} item(s) (${formatBytes(res.reclaimedBytes)}) to Bin.`,
          actions: undoActions,
        });
      }
      close();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const isOpen = Boolean(appPath);
  const titleName = inspection?.appName ?? (appPath ? baseName(appPath) : "Uninstall App");

  return (
    <Modal
      isOpen={isOpen}
      onOpenChange={(next) => {
        if (!next) handleClose();
      }}
      role="alertdialog"
      size="lg"
      isDismissable={!busy}
    >
      <ModalHeader
        title={`Uninstall ${titleName}?`}
        description="Moves the app bundle and selected Library leftovers to the Bin so you can undo anytime."
      />
      <ModalBody className="flex min-h-0 flex-col gap-4">
        {loading && (
          <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
            <Spinner size="md" />
            <p className="text-body-2-regular text-text-secondary">
              Scanning ~/Library for related app data…
            </p>
          </div>
        )}

        {!loading && errorMsg && (
          <div className="flex items-start gap-2.5 rounded-xl border border-separator-border bg-status-rose-background/45 p-3 text-body-2-regular text-status-rose-text">
            <RiErrorWarningLine className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{errorMsg}</span>
          </div>
        )}

        {!loading && inspection && (
          <>
            {/* App bundle card */}
            <div className="flex items-start justify-between gap-3 rounded-xl border border-separator-border bg-background-secondary-default/60 p-3">
              <div className="flex min-w-0 items-start gap-2.5">
                <UninstallAppThumb path={inspection.appPath} />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-body-semibold text-text-primary">
                      {inspection.appName}
                    </span>
                    {inspection.version && (
                      <Chip variant="caption" color="neutral">
                        v{inspection.version}
                      </Chip>
                    )}
                    <Chip variant="caption" color="rose">
                      App Bundle
                    </Chip>
                  </div>
                  <div dir="ltr" className="mt-0.5 truncate font-mono text-caption-1-regular text-text-tertiary">
                    {inspection.bundleId ?? inspection.appPath}
                  </div>
                </div>
              </div>
              <span className="shrink-0 font-mono text-body-2-semibold text-text-primary tabular-nums">
                {formatBytes(inspection.appSizeBytes)}
              </span>
            </div>

            {/* Running warning */}
            {inspection.isRunning && (
              <div className="space-y-2 rounded-xl border border-separator-border bg-status-orange-background/45 p-3 text-body-2-regular text-status-orange-text">
                <div className="flex items-center gap-2 font-medium">
                  <RiErrorWarningLine className="size-4 shrink-0" aria-hidden />
                  <span>
                    {inspection.appName} is currently running ({inspection.runningPids.length}{" "}
                    process{inspection.runningPids.length === 1 ? "" : "es"})
                  </span>
                </div>
                <Checkbox
                  size="sm"
                  isSelected={quitIfRunning}
                  onChange={setQuitIfRunning}
                >
                  Quit {inspection.appName} before uninstalling
                </Checkbox>
              </div>
            )}

            {/* Leftovers checklist */}
            <div className="flex min-h-0 flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-caption-1-semibold text-text-secondary">
                  Related files in ~/Library ({inspection.leftovers.length})
                </span>
                {inspection.leftovers.length > 0 && (
                  <Button size="xs" variant="ghost" onClick={toggleAll}>
                    {allChecked ? "Deselect All" : "Select All"}
                  </Button>
                )}
              </div>

              {inspection.leftovers.length === 0 ? (
                <div className="rounded-xl border border-dashed border-separator-border py-6 text-center text-body-2-regular text-text-secondary">
                  No leftover caches, preferences, or support folders found.
                </div>
              ) : (
                <div className="relative overflow-hidden rounded-xl border border-separator-border bg-background-primary-default">
                  <div
                    onScroll={fade.onScroll}
                    className="max-h-[240px] divide-y divide-separator-border overflow-y-auto overscroll-contain"
                  >
                    {inspection.leftovers.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-3 px-3 py-2.5 hover:bg-background-primary-hover/60"
                      >
                        <div className="flex min-w-0 items-start gap-2.5">
                          <Checkbox
                            size="sm"
                            isSelected={checkedPaths.has(item.path)}
                            onChange={() => togglePath(item.path)}
                            aria-label={`Select ${item.name}`}
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-body-2-medium text-text-primary">
                                {item.name}
                              </span>
                              <Chip variant="caption" color="blue">
                                {item.kind}
                              </Chip>
                            </div>
                            <div
                              dir="ltr"
                              className="truncate font-mono text-caption-1-regular text-text-tertiary"
                            >
                              {item.path}
                            </div>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <Button
                            variant="ghost"
                            size="xs"
                            iconOnly
                            leadingIcon={RiFolderOpenLine}
                            aria-label={`Reveal ${item.name} in Finder`}
                            title="Reveal in macOS Finder"
                            onClick={() =>
                              void harborApi
                                .revealInFinder(item.path)
                                .catch((err) => toast.error(String(err)))
                            }
                          />
                          <span className="font-mono text-body-2-medium text-text-secondary tabular-nums">
                            {formatBytes(item.sizeBytes)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                  <ScrollFade
                    progress={fade.progress}
                    surfaceClassName="from-background-primary-default"
                  />
                </div>
              )}
            </div>
          </>
        )}
      </ModalBody>
      <ModalFooter className="items-center justify-between sm:justify-between">
        <div className="text-start">
          {inspection && (
            <>
              <div className="text-caption-1-regular text-text-tertiary">
                Total to reclaim
              </div>
              <div className="font-mono text-body-semibold text-text-primary tabular-nums">
                <AnimatedBytes bytes={totalSelectedBytes} />
              </div>
            </>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" disabled={busy} onClick={handleClose}>
            Cancel
          </Button>
          <Button
            variant="danger"
            leadingIcon={RiDeleteBinLine}
            disabled={busy || loading || !inspection}
            onClick={() => void handleUninstall()}
          >
            {busy ? "Removing…" : "Move to Bin"}
          </Button>
        </div>
      </ModalFooter>
    </Modal>
  );
}
