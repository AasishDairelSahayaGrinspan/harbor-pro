import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  RiDeleteBinLine,
  RiDiscLine,
  RiDownload2Line,
  RiEyeLine,
  RiFolderOpenLine,
  RiInformationLine,
  RiLockLine,
  RiRestartLine,
  RiShieldCheckLine,
} from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { Chip } from "@/components/base/badges/chip";
import { ScrollFade, useScrollFade } from "@/components/foundations/scroll-fade/scroll-fade";
import { FinderFileIcon } from "@/components/finder/FinderFileIcon";
import { useHarborStore } from "@/store/useHarborStore";
import { harborApi } from "@/lib/tauri";
import {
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
import type { FilePreviewPayload, FinderEntry, PathSizeResult } from "@shared/types";

interface FinderPreviewPaneProps {
  entry: FinderEntry | null;
  selectedCount: number;
  selectedBytes: number;
  onQuickLook: (entry: FinderEntry) => void;
  onOpen: (entry: FinderEntry) => void;
  onGetInfo: (entry: FinderEntry) => void;
  onMoveToTrash: (entry: FinderEntry) => void;
  onPutBack?: (entry: FinderEntry) => void;
  onMountImage?: (entry: FinderEntry) => void;
  onInstallApp?: (entry: FinderEntry) => void;
  onOpenPkgInstaller?: (entry: FinderEntry) => void;
  onUninstallApp?: (entry: FinderEntry) => void;
  className?: string;
}

export function FinderPreviewPane({
  entry,
  selectedCount,
  selectedBytes,
  onQuickLook,
  onOpen,
  onGetInfo,
  onMoveToTrash,
  onPutBack,
  onMountImage,
  onInstallApp,
  onOpenPkgInstaller,
  onUninstallApp,
  className,
}: FinderPreviewPaneProps) {
  const homeDir = useHarborStore((s) => s.homeDir);
  const fade = useScrollFade();
  const [preview, setPreview] = useState<FilePreviewPayload | null>(null);
  const [measuredSize, setMeasuredSize] = useState<PathSizeResult | null>(null);
  const [measuring, setMeasuring] = useState(false);

  useEffect(() => {
    fade.reset();
    if (!entry) {
      setPreview(null);
      setMeasuredSize(null);
      setMeasuring(false);
      return;
    }
    let cancelled = false;
    if (!entry.isDir && !entry.isSymlink) {
      setPreview(null);
      setMeasuredSize(null);
      setMeasuring(false);
      void harborApi
        .finderReadPreview(entry.path)
        .then((res) => {
          if (!cancelled) setPreview(res);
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

  if (!entry) {
    return (
      <aside
        className={cx(
          "flex w-[268px] shrink-0 flex-col items-center justify-center border-s border-separator-border bg-background-primary-default px-6 text-center",
          className,
        )}
      >
        <p className="text-body-2-medium text-text-secondary">
          {selectedCount > 1
            ? `${selectedCount} items selected`
            : "Select an item to preview"}
        </p>
        {selectedCount > 1 && (
          <p className="mt-1 font-mono text-caption-1-regular text-text-tertiary tabular-nums">
            {formatBytes(selectedBytes)} total
          </p>
        )}
      </aside>
    );
  }

  const primarySize = Math.max(entry.allocatedSize, entry.size);
  const isProtected = entry.riskTier === "protected";
  const inBin = isPathInBin(entry.path);
  const lowerPath = entry.path.toLowerCase();
  const isDiskImage = !entry.isDir && !inBin && isDiskImageExt(entry.extension);
  const isPkg = !entry.isDir && !inBin && isPkgExt(entry.extension);
  const isApp = isAppBundleEntry(entry);
  const isUserInstalledApp = isApp && isInstalledAppPath(entry.path, homeDir);
  const isInstallableApp =
    isApp &&
    !isUserInstalledApp &&
    !inBin &&
    !lowerPath.startsWith("/system/") &&
    !lowerPath.startsWith("/library/apple/");

  return (
    <aside
      className={cx(
        "flex w-[268px] shrink-0 flex-col overflow-hidden border-s border-separator-border bg-background-primary-default",
        className,
      )}
    >
      <div className="relative min-h-0 flex-1">
        <div
          onScroll={fade.onScroll}
          className="flex h-full flex-col gap-4 overflow-y-auto p-4"
        >
          {/* Animated visual thumbnail / preview */}
          <div className="flex min-h-[156px] w-full items-center justify-center overflow-hidden rounded-xl border border-separator-border bg-background-secondary-default/70 p-3">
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
                    className="max-h-[168px] max-w-full rounded-lg object-contain shadow-2xs"
                  />
                ) : preview?.kind === "text" && preview.textSnippet ? (
                  <pre
                    dir="ltr"
                    className="max-h-[156px] w-full overflow-hidden rounded-lg border border-separator-border bg-background-primary-default p-2.5 text-start font-mono text-[10px] leading-4 whitespace-pre-wrap break-words text-text-secondary"
                  >
                    {preview.textSnippet.slice(0, 650)}
                  </pre>
                ) : (
                  <FinderFileIcon entry={entry} size={88} />
                )}
              </motion.div>
            </AnimatePresence>
          </div>

          {/* Animated Name, Tags & Metadata */}
          <motion.div
            key={entry.path}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={FAST_TRANSITION}
            className="flex flex-col gap-4"
          >
            <div className="space-y-1">
              <h3 className="break-words text-body-semibold text-text-primary">
                {entry.name}
              </h3>
              <p className="text-caption-1-regular text-text-secondary">
                {entry.kind}
                {(!entry.isDir || !entry.sizeIsEstimated) && (
                  <> — {formatBytes(primarySize)}</>
                )}
                {entry.isDir && entry.sizeIsEstimated && measuredSize && (
                  <> — {formatBytes(Math.max(measuredSize.allocatedBytes, measuredSize.logicalBytes))}</>
                )}
              </p>
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <Chip
                  variant="caption"
                  color={
                    entry.riskTier === "safe"
                      ? "lime"
                      : isProtected
                        ? "rose"
                        : "blue"
                  }
                >
                  <span className="inline-flex items-center gap-1">
                    {isProtected ? (
                      <RiLockLine className="size-3" aria-hidden />
                    ) : (
                      <RiShieldCheckLine className="size-3" aria-hidden />
                    )}
                    {entry.riskTier === "safe"
                      ? "Safe to clean"
                      : isProtected
                        ? "Protected"
                        : "Standard"}
                  </span>
                </Chip>
                {entry.tags.map((t) => (
                  <span
                    key={`${t.name}-${t.colorIndex}`}
                    className="inline-flex items-center gap-1 rounded-full border border-separator-border bg-background-secondary-default px-2 py-0.5 text-caption-1-medium text-text-secondary"
                  >
                    <span className={cx("size-2 rounded-full", tagColorDotClass(t.colorIndex))} />
                    {t.name}
                  </span>
                ))}
              </div>
            </div>

            {/* macOS Finder Information Table */}
            <div className="space-y-2 border-t border-separator-border pt-3">
              <div className="text-caption-1-semibold text-text-primary">Information</div>
              <dl className="space-y-1.5 text-caption-1-regular">
                <div className="flex items-baseline justify-between gap-2">
                  <dt className="shrink-0 text-text-tertiary">Created</dt>
                  <dd className="truncate text-end text-text-primary">
                    {formatFinderDate(entry.createdMs)}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <dt className="shrink-0 text-text-tertiary">Modified</dt>
                  <dd className="truncate text-end text-text-primary">
                    {formatFinderDate(entry.modifiedMs)}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <dt className="shrink-0 text-text-tertiary">APFS Size</dt>
                  <dd className="truncate text-end font-mono text-text-primary tabular-nums">
                    {entry.isDir && entry.sizeIsEstimated
                      ? measuring
                        ? "Measuring…"
                        : measuredSize
                          ? formatBytes(Math.max(measuredSize.allocatedBytes, measuredSize.logicalBytes))
                          : "Unavailable"
                      : formatBytes(primarySize)}
                  </dd>
                </div>
                {entry.isDir && measuredSize && (
                  <div className="flex items-baseline justify-between gap-2">
                    <dt className="shrink-0 text-text-tertiary">Files</dt>
                    <dd className="truncate text-end font-mono text-text-primary tabular-nums">
                      {measuredSize.fileCount.toLocaleString("en-US")}
                    </dd>
                  </div>
                )}
                <div className="flex items-baseline justify-between gap-2">
                  <dt className="shrink-0 text-text-tertiary">Mode</dt>
                  <dd dir="ltr" className="truncate text-end font-mono text-text-secondary">
                    {entry.permissions}
                  </dd>
                </div>
                {entry.symlinkTarget && (
                  <div className="pt-1">
                    <dt className="text-text-tertiary">Original</dt>
                    <dd dir="ltr" className="mt-0.5 break-all font-mono text-text-secondary">
                      {entry.symlinkTarget}
                    </dd>
                  </div>
                )}
                {entry.whereFroms.length > 0 && (
                  <div className="pt-1">
                    <dt className="text-text-tertiary">Where from</dt>
                    <dd dir="ltr" className="mt-0.5 break-all font-mono text-accent-600">
                      {entry.whereFroms[0]}
                    </dd>
                  </div>
                )}
              </dl>
            </div>
          </motion.div>
        </div>
        <ScrollFade progress={fade.progress} surfaceClassName="from-background-primary-default" />
      </div>

      {/* macOS Finder Quick Actions Bar */}
      <div className="grid grid-cols-2 gap-1.5 border-t border-separator-border bg-background-secondary-default/50 p-3">
        {isDiskImage && (
          <>
            {onMountImage && (
              <Button
                size="xs"
                variant="secondary"
                leadingIcon={RiDiscLine}
                onClick={() => onMountImage(entry)}
              >
                Mount
              </Button>
            )}
            {onInstallApp && (
              <Button
                size="xs"
                variant="primary"
                leadingIcon={RiDownload2Line}
                onClick={() => onInstallApp(entry)}
              >
                Install…
              </Button>
            )}
          </>
        )}
        {isPkg && onOpenPkgInstaller && (
          <Button
            size="xs"
            variant="primary"
            leadingIcon={RiDownload2Line}
            className="col-span-2"
            onClick={() => onOpenPkgInstaller(entry)}
          >
            Install…
          </Button>
        )}
        {isInstallableApp && onInstallApp && (
          <Button
            size="xs"
            variant="primary"
            leadingIcon={RiDownload2Line}
            className="col-span-2"
            onClick={() => onInstallApp(entry)}
          >
            Install…
          </Button>
        )}
        <Button
          size="xs"
          variant="secondary"
          leadingIcon={RiEyeLine}
          onClick={() => onQuickLook(entry)}
        >
          Quick Look
        </Button>
        <Button
          size="xs"
          variant="secondary"
          leadingIcon={RiFolderOpenLine}
          onClick={() => onOpen(entry)}
        >
          Open
        </Button>
        <Button
          size="xs"
          variant="secondary"
          leadingIcon={RiInformationLine}
          onClick={() => onGetInfo(entry)}
        >
          Get Info
        </Button>
        {isUserInstalledApp && onUninstallApp ? (
          <Button
            size="xs"
            variant="danger"
            leadingIcon={RiDeleteBinLine}
            onClick={() => onUninstallApp(entry)}
          >
            Uninstall…
          </Button>
        ) : inBin && onPutBack ? (
          <Button
            size="xs"
            variant="secondary"
            leadingIcon={RiRestartLine}
            onClick={() => onPutBack(entry)}
          >
            Put Back
          </Button>
        ) : (
          <Button
            size="xs"
            variant="secondary"
            leadingIcon={RiDeleteBinLine}
            disabled={isProtected || inBin}
            onClick={() => onMoveToTrash(entry)}
          >
            Bin
          </Button>
        )}
      </div>
    </aside>
  );
}
