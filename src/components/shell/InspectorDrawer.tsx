import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  RiAddLine,
  RiArchiveLine,
  RiCheckLine,
  RiCloseLine,
  RiDeleteBinLine,
  RiDiscLine,
  RiDownload2Line,
  RiExternalLinkLine,
  RiEyeLine,
  RiFileCopyLine,
  RiFingerprintLine,
  RiFolderOpenLine,
  RiLockLine,
  RiPieChart2Line,
  RiPriceTag3Line,
  RiShieldCheckLine,
  RiTerminalBoxLine,
} from "@remixicon/react";
import {
  Drawer,
  DrawerBody,
  DrawerFooter,
  DrawerHeader,
} from "@/components/base/drawer/drawer";
import { Button } from "@/components/base/buttons/button";
import { Chip } from "@/components/base/badges/chip";
import { Input } from "@/components/base/input/input";
import { Spinner } from "@/components/base/spinner/spinner";
import { toast } from "@/components/base/toast/toast";
import { FinderFileIcon } from "@/components/finder/FinderFileIcon";
import { useHarborStore } from "@/store/useHarborStore";
import { harborApi } from "@/lib/tauri";
import {
  FINDER_TAG_COLORS,
  formatBytes,
  formatFinderDate,
  isAppBundleEntry,
  isDiskImageExt,
  isInstalledAppPath,
  isPathInBin,
  isPkgExt,
  tagColorDotClass,
} from "@/lib/format";
import { FAST_TRANSITION } from "@/lib/motion";
import { cx } from "@/utils/cx";
import type { FilePreviewPayload, FinderTag, PathSizeResult } from "@shared/types";

export function InspectorDrawer({
  onTriggerScan,
}: {
  onTriggerScan?: (targetPath: string) => void;
} = {}) {
  const entry = useHarborStore((s) => s.inspectorEntry);
  const setEntry = useHarborStore((s) => s.setInspectorEntry);
  const homeDir = useHarborStore((s) => s.homeDir);
  const setVolumes = useHarborStore((s) => s.setVolumes);
  const navigateFinder = useHarborStore((s) => s.navigateFinder);
  const openAppInstall = useHarborStore((s) => s.openAppInstall);
  const openAppUninstall = useHarborStore((s) => s.openAppUninstall);
  const bumpFinderRefresh = useHarborStore((s) => s.bumpFinderRefresh);

  const [tags, setTags] = useState<FinderTag[]>([]);
  const [preview, setPreview] = useState<FilePreviewPayload | null>(null);
  const [measuredSize, setMeasuredSize] = useState<PathSizeResult | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [mounting, setMounting] = useState(false);
  const [blake3Hash, setBlake3Hash] = useState<string | null>(null);
  const [hashing, setHashing] = useState(false);
  const [hashCopied, setHashCopied] = useState(false);
  const [newTagName, setNewTagName] = useState("");
  const [newTagColor, setNewTagColor] = useState(4);
  const [savingTag, setSavingTag] = useState(false);
  const activePathRef = useRef<string | null>(null);
  activePathRef.current = entry?.path ?? null;

  useEffect(() => {
    setBlake3Hash(null);
    setHashing(false);
    setHashCopied(false);
    setMounting(false);
    if (!entry) {
      setTags([]);
      setPreview(null);
      setMeasuredSize(null);
      setMeasuring(false);
      return;
    }
    let cancelled = false;
    setTags(entry.tags ?? []);
    void harborApi
      .getFinderTags(entry.path)
      .then((t) => {
        if (!cancelled) setTags(t);
      })
      .catch(() => {});

    if (!entry.isDir && !entry.isSymlink) {
      setPreview(null);
      setMeasuredSize(null);
      setMeasuring(false);
      void harborApi
        .finderReadPreview(entry.path)
        .then((p) => {
          if (!cancelled) setPreview(p);
        })
        .catch(() => {
          if (!cancelled) setPreview(null);
        });
    } else if (entry.isDir && entry.sizeIsEstimated) {
      setPreview(null);
      setMeasuredSize(null);
      setMeasuring(true);
      void harborApi
        .getPathSize(entry.path)
        .then((res) => {
          if (!cancelled) setMeasuredSize(res);
        })
        .catch(() => {
          if (!cancelled) setMeasuredSize(null);
        })
        .finally(() => {
          if (!cancelled) setMeasuring(false);
        });
    } else {
      setPreview(null);
      setMeasuredSize(null);
      setMeasuring(false);
    }
    return () => {
      cancelled = true;
    };
  }, [entry?.path, entry?.isDir, entry?.isSymlink, entry?.sizeIsEstimated, entry?.modifiedMs]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleComputeHash = async () => {
    if (!entry || hashing) return;
    const reqPath = entry.path;
    setHashing(true);
    setHashCopied(false);
    try {
      const digest = await harborApi.computeFileHash(reqPath);
      if (activePathRef.current === reqPath) {
        setBlake3Hash(digest);
      }
    } catch (err) {
      if (activePathRef.current === reqPath) {
        toast.error("Couldn't compute checksum", {
          description: err instanceof Error ? err.message : String(err),
        });
      }
    } finally {
      if (activePathRef.current === reqPath) {
        setHashing(false);
      }
    }
  };

  const handleCopyHash = async () => {
    if (!blake3Hash) return;
    const reqPath = entry?.path ?? null;
    if (!navigator.clipboard?.writeText) {
      toast.error("Couldn't copy checksum");
      return;
    }
    try {
      await navigator.clipboard.writeText(blake3Hash);
      if (activePathRef.current === reqPath) {
        setHashCopied(true);
        window.setTimeout(() => {
          if (activePathRef.current === reqPath) setHashCopied(false);
        }, 1800);
      }
      toast.success("BLAKE3 checksum copied");
    } catch (err) {
      toast.error("Couldn't copy checksum", {
        description: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleCopyPath = async () => {
    if (!entry) return;
    if (!navigator.clipboard?.writeText) {
      toast.error("Couldn't copy path");
      return;
    }
    try {
      await navigator.clipboard.writeText(entry.path);
      toast.success("Path copied to clipboard");
    } catch (err) {
      toast.error("Couldn't copy path", {
        description: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleAddTag = async () => {
    const trimmed = newTagName.trim();
    if (!entry || !trimmed || savingTag) return;
    const targetPath = entry.path;
    const next = [
      ...tags.filter((t) => t.name.toLowerCase() !== trimmed.toLowerCase()),
      { name: trimmed, colorIndex: newTagColor },
    ];
    setSavingTag(true);
    try {
      await harborApi.setFinderTags(targetPath, next);
      if (activePathRef.current === targetPath) {
        setTags(next);
        setNewTagName("");
      }
      bumpFinderRefresh();
      toast.success("Finder tag saved");
    } catch (err) {
      toast.error("Couldn't save tag", { description: String(err) });
    } finally {
      setSavingTag(false);
    }
  };

  const handleRemoveTag = async (name: string, colorIndex: number) => {
    if (!entry || savingTag) return;
    const targetPath = entry.path;
    const next = tags.filter((t) => !(t.name === name && t.colorIndex === colorIndex));
    setSavingTag(true);
    try {
      await harborApi.setFinderTags(targetPath, next);
      if (activePathRef.current === targetPath) {
        setTags(next);
      }
      bumpFinderRefresh();
    } catch (err) {
      toast.error("Couldn't remove tag", { description: String(err) });
    } finally {
      setSavingTag(false);
    }
  };

  const isApp = entry ? isAppBundleEntry(entry) : false;
  const lowerPath = entry?.path.toLowerCase() ?? "";
  const inBin = Boolean(entry && isPathInBin(entry.path));
  const whereFroms = (entry?.whereFroms ?? []).filter((u) => u.trim().length > 0);
  const isUserInstalledApp = Boolean(entry && isApp && isInstalledAppPath(entry.path, homeDir));
  const isInstallableApp = Boolean(
    entry &&
      isApp &&
      !isUserInstalledApp &&
      !inBin &&
      !lowerPath.startsWith("/system/") &&
      !lowerPath.startsWith("/library/apple/"),
  );
  const isDiskImage = Boolean(entry && !entry.isDir && !inBin && isDiskImageExt(entry.extension));
  const isPkg = Boolean(entry && !entry.isDir && !inBin && isPkgExt(entry.extension));

  return (
    <Drawer
      isOpen={!!entry}
      onOpenChange={(open) => {
        if (!open) setEntry(null);
      }}
      placement="end"
      size="md"
    >
      {entry ? (
        <>
          <DrawerHeader title={entry.name} description={entry.kind} />
          <DrawerBody className="flex flex-col gap-5">
            {/* Get Info Visual Preview */}
            <div className="flex min-h-[124px] items-center justify-center overflow-hidden rounded-xl border border-separator-border bg-background-secondary-default/60 p-3">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={`${entry.path}-${preview?.kind ?? "icon"}`}
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={FAST_TRANSITION}
                  className="flex w-full items-center justify-center"
                >
                  {preview?.kind === "image" && preview.dataUrl ? (
                    <img
                      src={preview.dataUrl}
                      alt={entry.name}
                      className="max-h-[140px] max-w-full rounded-lg object-contain"
                    />
                  ) : preview?.kind === "text" && preview.textSnippet ? (
                    <pre
                      dir="ltr"
                      className="max-h-[120px] w-full overflow-hidden rounded-lg border border-separator-border bg-background-primary-default p-2.5 font-mono text-[11px] leading-4 whitespace-pre-wrap break-words text-text-secondary"
                    >
                      {preview.textSnippet.slice(0, 500)}
                    </pre>
                  ) : (
                    <FinderFileIcon entry={entry} size={72} />
                  )}
                </motion.div>
              </AnimatePresence>
            </div>

            {/* Risk status + quick actions */}
            <div className="flex flex-wrap items-center gap-2">
              <Chip
                variant="caption"
                color={
                  entry.riskTier === "safe"
                    ? "lime"
                    : entry.riskTier === "protected"
                      ? "rose"
                      : "blue"
                }
              >
                <span className="inline-flex items-center gap-1">
                  {entry.riskTier === "protected" ? (
                    <RiLockLine className="size-3.5" aria-hidden />
                  ) : (
                    <RiShieldCheckLine className="size-3.5" aria-hidden />
                  )}
                  {entry.riskTier === "safe"
                    ? "Safe"
                    : entry.riskTier === "protected"
                      ? "Protected"
                      : "Review"}
                </span>
              </Chip>
              {entry.riskReason && (
                <span className="text-caption-1-regular text-text-secondary">
                  {entry.riskReason}
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="primary"
                size="small"
                leadingIcon={RiExternalLinkLine}
                onClick={() => {
                  if (entry.isDir && !isApp) {
                    navigateFinder(entry.path);
                    setEntry(null);
                  } else if (inBin) {
                    toast.info("Item is in Bin", {
                      description: "Put items back before opening or mounting them.",
                    });
                  } else {
                    void harborApi
                      .openWithDefault(entry.path)
                      .catch((err) => toast.error(String(err)));
                  }
                }}
              >
                {isApp ? "Open App" : entry.isDir ? "Open Folder" : "Open"}
              </Button>
              <Button
                variant="secondary"
                size="small"
                leadingIcon={RiEyeLine}
                onClick={() =>
                  void harborApi
                    .triggerQuickLook(entry.path)
                    .catch((err) => toast.error(String(err)))
                }
              >
                Quick Look
              </Button>
              <Button
                variant="secondary"
                size="small"
                leadingIcon={RiFolderOpenLine}
                onClick={() =>
                  void harborApi
                    .revealInFinder(entry.path)
                    .catch((err) => toast.error(String(err)))
                }
              >
                Reveal
              </Button>
              <Button
                variant="secondary"
                size="small"
                leadingIcon={RiFileCopyLine}
                onClick={() => void handleCopyPath()}
              >
                Copy Path
              </Button>
              <Button
                variant="secondary"
                size="small"
                leadingIcon={RiTerminalBoxLine}
                onClick={() =>
                  void harborApi
                    .openInTerminal(entry.path)
                    .catch((err) => toast.error(String(err)))
                }
              >
                Terminal
              </Button>
              {entry.isDir && onTriggerScan && (
                <Button
                  variant="secondary"
                  size="small"
                  leadingIcon={RiPieChart2Line}
                  onClick={() => {
                    onTriggerScan(entry.path);
                    setEntry(null);
                  }}
                >
                  Scan Disk Map
                </Button>
              )}
              {isApp && (
                <Button
                  variant="secondary"
                  size="small"
                  leadingIcon={RiArchiveLine}
                  onClick={() => {
                    navigateFinder(entry.path);
                    setEntry(null);
                  }}
                >
                  Package Contents
                </Button>
              )}
              {isInstallableApp && (
                <Button
                  variant="secondary"
                  size="small"
                  leadingIcon={RiDownload2Line}
                  onClick={() => {
                    openAppInstall(entry.path);
                    setEntry(null);
                  }}
                >
                  Install App…
                </Button>
              )}
              {isUserInstalledApp && (
                <Button
                  variant="danger"
                  size="small"
                  leadingIcon={RiDeleteBinLine}
                  onClick={() => {
                    openAppUninstall(entry.path);
                    setEntry(null);
                  }}
                >
                  Uninstall…
                </Button>
              )}
              {isDiskImage && (
                <>
                  <Button
                    variant="secondary"
                    size="small"
                    leadingIcon={RiDiscLine}
                    disabled={mounting}
                    onClick={() => {
                      if (mounting) return;
                      const reqPath = entry.path;
                      setMounting(true);
                      void harborApi
                        .mountDiskImage(reqPath)
                        .then((res) => {
                          void harborApi
                            .getDiskVolumes()
                            .then(setVolumes)
                            .catch(() => {});
                          toast.success(`Mounted ${entry.name}`);
                          if (activePathRef.current === reqPath) {
                            navigateFinder(res.primaryMountPoint);
                            setEntry(null);
                          }
                        })
                        .catch((err) => toast.error(String(err)))
                        .finally(() => {
                          if (activePathRef.current === reqPath) setMounting(false);
                        });
                    }}
                  >
                    {mounting ? "Mounting…" : "Mount Image"}
                  </Button>
                  <Button
                    variant="secondary"
                    size="small"
                    leadingIcon={RiDownload2Line}
                    onClick={() => {
                      openAppInstall(entry.path);
                      setEntry(null);
                    }}
                  >
                    Install…
                  </Button>
                </>
              )}
              {isPkg && (
                <Button
                  variant="secondary"
                  size="small"
                  leadingIcon={RiDownload2Line}
                  onClick={() => {
                    openAppInstall(entry.path);
                    setEntry(null);
                  }}
                >
                  Open Installer…
                </Button>
              )}
            </div>

            {/* Metadata card */}
            <div className="divide-y divide-separator-border rounded-xl border border-separator-border bg-background-secondary-default/50">
              <div className="flex items-center justify-between px-3.5 py-2.5 text-body-2-regular">
                <span className="text-text-secondary">Allocated (APFS)</span>
                <span className="font-mono text-text-primary tabular-nums">
                  {entry.isDir && entry.sizeIsEstimated
                    ? measuring
                      ? "Measuring…"
                      : measuredSize
                        ? formatBytes(measuredSize.allocatedBytes)
                        : "Unavailable"
                    : formatBytes(entry.allocatedSize)}
                </span>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5 text-body-2-regular">
                <span className="text-text-secondary">Logical size</span>
                <span className="font-mono text-text-primary tabular-nums">
                  {entry.isDir && entry.sizeIsEstimated
                    ? measuring
                      ? "Measuring…"
                      : measuredSize
                        ? formatBytes(measuredSize.logicalBytes)
                        : "--"
                    : formatBytes(entry.size)}
                </span>
              </div>
              {entry.isDir && measuredSize && (
                <div className="flex items-center justify-between px-3.5 py-2.5 text-body-2-regular">
                  <span className="text-text-secondary">Items</span>
                  <span className="font-mono text-text-primary tabular-nums">
                    {measuredSize.fileCount.toLocaleString("en-US")} file(s)
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between px-3.5 py-2.5 text-body-2-regular">
                <span className="text-text-secondary">Created</span>
                <span className="text-text-primary">
                  {formatFinderDate(entry.createdMs)}
                </span>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5 text-body-2-regular">
                <span className="text-text-secondary">Modified</span>
                <span className="text-text-primary">
                  {formatFinderDate(entry.modifiedMs)}
                </span>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5 text-body-2-regular">
                <span className="text-text-secondary">Permissions</span>
                <span dir="ltr" className="font-mono text-text-secondary">
                  {entry.permissions}
                </span>
              </div>
              {entry.symlinkTarget && (
                <div className="px-3.5 py-2.5">
                  <div className="mb-1 text-caption-1-medium text-text-secondary">
                    Symlink Target
                  </div>
                  <div dir="ltr" className="break-all font-mono text-caption-1-regular text-text-primary">
                    {entry.symlinkTarget}
                  </div>
                </div>
              )}
              <div className="px-3.5 py-2.5">
                <div className="mb-1 text-caption-1-medium text-text-secondary">Where</div>
                <div dir="ltr" className="break-all font-mono text-caption-1-regular text-text-primary">
                  {entry.path}
                </div>
              </div>
            </div>

            {/* On-demand BLAKE3 Checksum for regular files */}
            {!entry.isDir && !entry.isSymlink && (
              <div className="space-y-2.5 rounded-xl border border-separator-border p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-body-2-semibold text-text-primary">
                    <RiFingerprintLine className="size-4 text-foreground-icon-secondary" aria-hidden />
                    Checksum (BLAKE3)
                  </div>
                  {blake3Hash ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      leadingIcon={hashCopied ? RiCheckLine : RiFileCopyLine}
                      onClick={() => void handleCopyHash()}
                    >
                      {hashCopied ? "Copied" : "Copy"}
                    </Button>
                  ) : (
                    <Button
                      size="xs"
                      variant="secondary"
                      disabled={hashing}
                      onClick={() => void handleComputeHash()}
                    >
                      {hashing ? (
                        <span className="inline-flex items-center gap-1.5">
                          <Spinner size="xs" /> Hashing…
                        </span>
                      ) : (
                        "Compute BLAKE3"
                      )}
                    </Button>
                  )}
                </div>
                {blake3Hash && (
                  <div
                    dir="ltr"
                    className="break-all rounded-lg border border-separator-border bg-background-secondary-default px-2.5 py-2 font-mono text-[11px] leading-4 text-text-primary select-all"
                  >
                    {blake3Hash}
                  </div>
                )}
              </div>
            )}

            {/* Download source */}
            {whereFroms.length > 0 && (
              <div className="rounded-xl border border-separator-border p-3.5">
                <div className="mb-1.5 text-caption-1-semibold text-text-primary">
                  Downloaded from
                </div>
                {whereFroms.map((url, idx) => (
                  <div
                    key={`${url}-${idx}`}
                    dir="ltr"
                    className="break-all font-mono text-caption-1-regular text-accent-600"
                  >
                    {url}
                  </div>
                ))}
              </div>
            )}

            {/* Finder Tags */}
            <div className="space-y-3 rounded-xl border border-separator-border p-3.5">
              <div className="flex items-center gap-1.5 text-body-2-semibold text-text-primary">
                <RiPriceTag3Line className="size-4 text-foreground-icon-secondary" aria-hidden />
                macOS Finder Tags
              </div>

              <div className="flex flex-wrap gap-1.5">
                {tags.length === 0 ? (
                  <span className="text-caption-1-regular text-text-tertiary">
                    No tags assigned.
                  </span>
                ) : (
                  <AnimatePresence mode="popLayout">
                    {tags.map((t) => (
                      <motion.span
                        key={`${t.name}-${t.colorIndex}`}
                        layout
                        initial={{ opacity: 0, scale: 0.85 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.85 }}
                        transition={FAST_TRANSITION}
                        className="inline-flex items-center gap-1.5 rounded-md border border-separator-border bg-background-secondary-default px-2 py-1 text-caption-1-medium text-text-primary"
                      >
                        <span
                          className={cx("size-2 rounded-full", tagColorDotClass(t.colorIndex))}
                        />
                        {t.name}
                        <button
                          type="button"
                          onClick={() => void handleRemoveTag(t.name, t.colorIndex)}
                          className="cursor-pointer text-foreground-icon-tertiary hover:text-foreground-icon-primary outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                          aria-label={`Remove ${t.name}`}
                        >
                          <RiCloseLine className="size-3.5" aria-hidden />
                        </button>
                      </motion.span>
                    ))}
                  </AnimatePresence>
                )}
              </div>

              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <Input
                    aria-label="New tag name"
                    size="small"
                    value={newTagName}
                    onChange={setNewTagName}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleAddTag();
                    }}
                    placeholder="Add tag…"
                  />
                </div>
                <Button
                  size="small"
                  variant="secondary"
                  leadingIcon={RiAddLine}
                  disabled={savingTag || !newTagName.trim()}
                  onClick={() => void handleAddTag()}
                >
                  Add
                </Button>
              </div>

              <div className="flex items-center gap-2">
                {FINDER_TAG_COLORS.map((c) => (
                  <button
                    key={c.index}
                    type="button"
                    title={c.label}
                    aria-label={`Tag color ${c.label}`}
                    aria-pressed={newTagColor === c.index}
                    onClick={() => setNewTagColor(c.index)}
                    className={cx(
                      "size-4 cursor-pointer rounded-full transition-transform outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                      c.dotClass,
                      newTagColor === c.index
                        ? "scale-125 ring-2 ring-border-focus-ring ring-offset-1"
                        : "opacity-80 hover:opacity-100",
                    )}
                  />
                ))}
              </div>
            </div>
          </DrawerBody>
          <DrawerFooter>
            <Button variant="secondary" onClick={() => setEntry(null)}>
              Done
            </Button>
          </DrawerFooter>
        </>
      ) : null}
    </Drawer>
  );
}
