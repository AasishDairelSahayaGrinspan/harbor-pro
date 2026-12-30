import { useEffect, useRef, useState } from "react";
import {
  RiApps2Line,
  RiDiscLine,
  RiDownload2Line,
  RiErrorWarningLine,
  RiExternalLinkLine,
  RiDeleteBinLine,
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
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/base/segmented-control/segmented-control";
import { Spinner } from "@/components/base/spinner/spinner";
import { toast } from "@/components/base/toast/toast";
import { useFileThumbnail } from "@/hooks/use-file-thumbnail";
import { useHarborStore } from "@/store/useHarborStore";
import { harborApi } from "@/lib/tauri";
import { baseName, formatBytes } from "@/lib/format";
import { cx } from "@/utils/cx";
import type { AppBundleMeta, AppInstallInspection } from "@shared/types";

function InstallAppThumb({ path }: { path: string }) {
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

export function AppInstallModal({
  onCompleted,
  onRefreshVolumes,
}: {
  onCompleted: (auditBatchId?: string | null) => void;
  onRefreshVolumes: () => void | Promise<void>;
}) {
  const sourcePath = useHarborStore((s) => s.appInstallPath);
  const close = useHarborStore((s) => s.closeAppInstall);
  const homeDir = useHarborStore((s) => s.homeDir);
  const navigateFinder = useHarborStore((s) => s.navigateFinder);

  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [inspection, setInspection] = useState<AppInstallInspection | null>(null);
  const [selectedAppPath, setSelectedAppPath] = useState<string | null>(null);
  const [destScope, setDestScope] = useState<"system" | "user">("system");
  const [replaceExisting, setReplaceExisting] = useState(true);
  const [ejectAfter, setEjectAfter] = useState(true);
  const [trashDmgAfter, setTrashDmgAfter] = useState(false);
  const [pkgLaunched, setPkgLaunched] = useState<string | null>(null);

  const keepMountedRef = useRef(false);
  const onRefreshVolumesRef = useRef(onRefreshVolumes);
  onRefreshVolumesRef.current = onRefreshVolumes;

  const userAppsPath =
    homeDir && homeDir !== "~" ? `${homeDir.replace(/\/+$/, "")}/Applications` : "~/Applications";
  const destDir = destScope === "system" ? "/Applications" : userAppsPath;

  useEffect(() => {
    if (!sourcePath) {
      setInspection(null);
      setSelectedAppPath(null);
      setErrorMsg(null);
      setLoading(false);
      setBusy(false);
      setPkgLaunched(null);
      keepMountedRef.current = false;
      return;
    }

    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    setInspection(null);
    setSelectedAppPath(null);
    setPkgLaunched(null);
    setReplaceExisting(true);
    setEjectAfter(true);
    setTrashDmgAfter(false);
    keepMountedRef.current = false;

    void harborApi
      .inspectAppInstaller(sourcePath)
      .then((res) => {
        if (cancelled) {
          if (res.mountedByHarbor && res.mountedVolumePath) {
            void harborApi
              .unmountVolume(res.mountedVolumePath, false)
              .catch(() => {})
              .finally(() => void onRefreshVolumesRef.current());
          }
          return;
        }
        setInspection(res);
        if (res.apps.length > 0) {
          setSelectedAppPath(res.apps[0].sourcePath);
        }
        if (res.mountedByHarbor) {
          void onRefreshVolumesRef.current();
        }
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
  }, [sourcePath]);

  const selectedApp: AppBundleMeta | null =
    inspection?.apps.find((a) => a.sourcePath === selectedAppPath) ??
    inspection?.apps[0] ??
    null;

  const isExistingInScope = (app: AppBundleMeta, scope: "system" | "user"): boolean => {
    if (!app.existingInstallPath) return false;
    const norm = app.existingInstallPath.replace(/\/+$/, "");
    const sysTarget = `/Applications/${app.bundleFilename}`;
    if (scope === "system") return norm === sysTarget;
    if (homeDir && homeDir !== "~") {
      return norm === `${homeDir.replace(/\/+$/, "")}/Applications/${app.bundleFilename}`;
    }
    return norm !== sysTarget && norm.endsWith(`/Applications/${app.bundleFilename}`);
  };
  const existsInSelectedDest = selectedApp ? isExistingInScope(selectedApp, destScope) : false;
  const existsInOtherDest = Boolean(selectedApp?.existingInstallPath && !existsInSelectedDest);

  const handleClose = () => {
    if (busy) return;
    const snap = inspection;
    const shouldAutoUnmount =
      Boolean(snap?.mountedByHarbor && snap?.mountedVolumePath && !keepMountedRef.current);
    const mp = snap?.mountedVolumePath ?? null;

    close();

    if (shouldAutoUnmount && mp) {
      void harborApi
        .unmountVolume(mp, false)
        .catch(() => {})
        .finally(() => void onRefreshVolumesRef.current());
    }
  };

  const handleInstall = async () => {
    if (!inspection || !selectedApp || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await harborApi.installApp({
        appSourcePath: selectedApp.sourcePath,
        destinationDir: destDir,
        replaceExisting,
        ejectMountPoint:
          inspection.mountedVolumePath && ejectAfter ? inspection.mountedVolumePath : null,
        trashInstallerPath:
          inspection.sourceKind === "dmg" && trashDmgAfter ? inspection.sourcePath : null,
      });

      keepMountedRef.current = true;
      onCompleted(res.auditBatchId);

      const parts: string[] = [`Installed to ${destDir}`];
      if (res.replacedPrevious) parts.push("previous version moved to Bin");
      if (res.ejectedVolume) parts.push("image ejected");
      if (res.trashedInstaller) parts.push("installer moved to Bin");

      toast.success(`Installed ${res.appName}`, {
        description: parts.join(" · "),
        actions: [
          {
            label: "Open Applications",
            onClick: () => navigateFinder(destDir),
          },
        ],
      });

      for (const warn of res.warnings) {
        toast.info(warn);
      }

      close();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleLaunchPkg = async (pkgPath: string) => {
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await harborApi.openPkgInstaller(pkgPath);
      keepMountedRef.current = true;
      setPkgLaunched(pkgPath);
      toast.success("Opened macOS Installer", {
        description: `Complete setup for ${baseName(pkgPath)} in Installer.app.`,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleTrashPkg = async (pkgPath: string) => {
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await harborApi.executeCleanup({
        items: [
          {
            id: pkgPath,
            path: pkgPath,
            riskTier: "review",
            sizeBytes: inspection?.sourceSizeBytes ?? 0,
          },
        ],
        mode: "MoveToTrash",
        label: `Installer (${baseName(pkgPath)})`,
      });
      const firstErr = res.outcomes.find((o) => o.error)?.error;
      if (res.succeededCount === 0) {
        setErrorMsg(firstErr ?? `Couldn't move ${baseName(pkgPath)} to Bin.`);
        return;
      }
      onCompleted(res.batchId);
      if (res.failedCount > 0) {
        toast.info(`Moved ${baseName(pkgPath)} to Bin (${res.failedCount} failed)`, {
          description: firstErr ?? undefined,
        });
      } else {
        toast.success(`Moved ${baseName(pkgPath)} to Bin`);
      }
      close();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const isOpen = Boolean(sourcePath);
  const titleName = sourcePath ? baseName(sourcePath) : "Install Application";
  const hasApps = Boolean(inspection && inspection.apps.length > 0);
  const hasPkgs = Boolean(inspection && inspection.pkgPaths.length > 0);

  return (
    <Modal
      isOpen={isOpen}
      onOpenChange={(next) => {
        if (!next) handleClose();
      }}
      size="md"
      isDismissable={!busy}
    >
      <ModalHeader
        title="Install Application"
        description={titleName}
      />
      <ModalBody className="flex flex-col gap-4">
        {loading && (
          <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
            <Spinner size="md" />
            <p className="text-body-2-regular text-text-secondary">
              Inspecting installer package…
            </p>
          </div>
        )}

        {!loading && errorMsg && (
          <div className="flex items-start gap-2.5 rounded-xl border border-separator-border bg-status-rose-background/45 p-3 text-body-2-regular text-status-rose-text">
            <RiErrorWarningLine className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{errorMsg}</span>
          </div>
        )}

        {!loading && inspection && hasApps && (
          <>
            {/* Discovered App Bundles */}
            <div className="space-y-2">
              {inspection.apps.map((app) => {
                const selected = selectedApp?.sourcePath === app.sourcePath;
                return (
                  <button
                    key={app.sourcePath}
                    type="button"
                    onClick={() => setSelectedAppPath(app.sourcePath)}
                    className={cx(
                      "flex w-full cursor-pointer items-start justify-between gap-3 rounded-xl border p-3 text-start transition-colors outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                      selected
                        ? "border-accent-500 bg-accent-50/60"
                        : "border-separator-border bg-background-secondary-default/50 hover:bg-background-secondary-hover/70",
                    )}
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      <InstallAppThumb path={app.sourcePath} />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-body-semibold text-text-primary">
                            {app.name}
                          </span>
                          {app.version && (
                            <Chip variant="caption" color="neutral">
                              v{app.version}
                            </Chip>
                          )}
                          {app.existingInstallPath && (() => {
                            const inSelected = isExistingInScope(app, destScope);
                            return (
                              <Chip variant="caption" color={inSelected ? "orange" : "neutral"}>
                                {inSelected
                                  ? app.existingVersion
                                    ? `Replace v${app.existingVersion}`
                                    : "Already installed here"
                                  : `Also in ${destScope === "system" ? "~/Applications" : "/Applications"}`}
                              </Chip>
                            );
                          })()}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-caption-1-regular text-text-tertiary">
                          {app.bundleId && (
                            <span dir="ltr" className="truncate font-mono">
                              {app.bundleId}
                            </span>
                          )}
                          {app.minMacos && <span>macOS {app.minMacos}+</span>}
                        </div>
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-body-2-medium text-text-secondary tabular-nums">
                      {formatBytes(app.sizeBytes)}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Destination Selector */}
            <div className="space-y-1.5">
              <div className="text-caption-1-semibold text-text-secondary">Install location</div>
              <SegmentedControl
                aria-label="Install destination"
                selectedKeys={new Set([destScope])}
                onSelectionChange={(keys) => {
                  const first = [...keys][0];
                  if (first === "system" || first === "user") setDestScope(first);
                }}
              >
                <SegmentedControlItem id="system">All Users (/Applications)</SegmentedControlItem>
                <SegmentedControlItem id="user">Current User (~/Applications)</SegmentedControlItem>
              </SegmentedControl>
            </div>

            {/* Options */}
            <div className="space-y-2.5 rounded-xl border border-separator-border bg-background-secondary-default/40 p-3">
              {existsInSelectedDest && (
                <Checkbox
                  size="sm"
                  isSelected={replaceExisting}
                  onChange={setReplaceExisting}
                >
                  Replace existing app in {destScope === "system" ? "/Applications" : "~/Applications"} (moves old version to Bin)
                </Checkbox>
              )}
              {existsInOtherDest && selectedApp?.existingInstallPath && (
                <div className="text-caption-1-regular text-text-secondary">
                  Another copy exists at <span dir="ltr" className="font-mono">{selectedApp.existingInstallPath}</span>. Installing here keeps both copies.
                </div>
              )}
              {inspection.mountedVolumePath && (
                <Checkbox
                  size="sm"
                  isSelected={ejectAfter}
                  onChange={setEjectAfter}
                >
                  <span className="inline-flex items-center gap-1.5">
                    <RiDiscLine className="size-3.5 text-foreground-icon-secondary" aria-hidden />
                    Eject disk image after install
                  </span>
                </Checkbox>
              )}
              {inspection.sourceKind === "dmg" && (
                <Checkbox
                  size="sm"
                  isSelected={trashDmgAfter}
                  onChange={setTrashDmgAfter}
                >
                  Move {baseName(inspection.sourcePath)} to Bin after install (
                  {formatBytes(inspection.sourceSizeBytes)})
                </Checkbox>
              )}
            </div>
          </>
        )}

        {!loading && inspection && !hasApps && hasPkgs && (
          <div className="space-y-3">
            <div className="flex items-start gap-2.5 rounded-xl border border-separator-border bg-background-secondary-default/55 p-3.5">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-separator-border bg-background-primary-default text-accent-500">
                <RiDownload2Line className="size-5" aria-hidden />
              </div>
              <div className="min-w-0">
                <div className="text-body-semibold text-text-primary">
                  {baseName(inspection.pkgPaths[0])}
                </div>
                <p className="mt-0.5 text-body-2-regular text-text-secondary">
                  Package installers run through macOS Installer.app to verify signatures and install system files safely.
                </p>
              </div>
            </div>
            {pkgLaunched && inspection.sourceKind === "pkg" && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-separator-border bg-status-lime-background/35 px-3 py-2.5 text-body-2-regular text-status-lime-text">
                <span>Installer launched. Finished installing?</span>
                <Button
                  size="xs"
                  variant="secondary"
                  leadingIcon={RiDeleteBinLine}
                  disabled={busy}
                  onClick={() => void handleTrashPkg(pkgLaunched)}
                >
                  Move .pkg to Bin
                </Button>
              </div>
            )}
            {pkgLaunched && inspection.sourceKind === "dmg" && (
              <div className="rounded-xl border border-separator-border bg-status-blue-background/35 px-3 py-2.5 text-body-2-regular text-status-blue-text">
                macOS Installer is running. Keep the disk image mounted until setup finishes, then eject it from Locations in the sidebar.
              </div>
            )}
          </div>
        )}

        {!loading && inspection && !hasApps && !hasPkgs && (
          <div className="rounded-xl border border-dashed border-separator-border py-8 text-center text-body-2-regular text-text-secondary">
            No installable .app or .pkg found inside this disk image.
          </div>
        )}
      </ModalBody>
      <ModalFooter>
        <Button variant="secondary" disabled={busy} onClick={handleClose}>
          {pkgLaunched ? "Done" : "Cancel"}
        </Button>
        {hasApps && selectedApp && (
          <Button
            variant="primary"
            leadingIcon={RiDownload2Line}
            disabled={busy || loading || (existsInSelectedDest && !replaceExisting)}
            onClick={() => void handleInstall()}
          >
            {busy ? "Installing…" : `Install ${selectedApp.name}`}
          </Button>
        )}
        {!hasApps && hasPkgs && inspection && (
          <Button
            variant="primary"
            leadingIcon={RiExternalLinkLine}
            disabled={busy || loading}
            onClick={() => void handleLaunchPkg(inspection.pkgPaths[0])}
          >
            {busy ? "Opening…" : "Launch macOS Installer"}
          </Button>
        )}
      </ModalFooter>
    </Modal>
  );
}
