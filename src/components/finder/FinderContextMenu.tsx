import type { ReactNode } from "react";
import {
  RiArchiveLine,
  RiDeleteBinLine,
  RiDiscLine,
  RiDownload2Line,
  RiEditLine,
  RiEyeLine,
  RiFileCopy2Line,
  RiFileCopyLine,
  RiFolderOpenLine,
  RiFolderZipLine,
  RiInformationLine,
  RiPieChart2Line,
  RiPriceTag3Line,
  RiRestartLine,
  RiShareBoxLine,
  RiTerminalBoxLine,
} from "@remixicon/react";
import {
  ContextMenu,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSubmenu,
  ContextMenuTrigger,
} from "@/components/base/context-menu/context-menu";
import { useHarborStore } from "@/store/useHarborStore";
import {
  FINDER_TAG_COLORS,
  isAppBundleEntry,
  isArchiveName,
  isDiskImageExt,
  isInstalledAppPath,
  isPathInBin,
  isPkgExt,
} from "@/lib/format";
import { cx } from "@/utils/cx";
import type { FinderEntry } from "@shared/types";

export interface FinderItemActions {
  onOpen: (entry: FinderEntry) => void;
  onQuickLook: (entry: FinderEntry) => void;
  onGetInfo: (entry: FinderEntry) => void;
  onRename: (entry: FinderEntry) => void;
  onBatchRename: (entry: FinderEntry) => void;
  onCopy: (entry: FinderEntry) => void;
  onDuplicate: (entry: FinderEntry) => void;
  onCompress: (entry: FinderEntry) => void;
  onExtract: (entry: FinderEntry) => void;
  onCopyPath: (entry: FinderEntry) => void;
  onToggleTag: (entry: FinderEntry, tagLabel: string, colorIndex: number) => void;
  onScanFolder: (entry: FinderEntry) => void;
  onOpenTerminal: (entry: FinderEntry) => void;
  onRevealInFinder: (entry: FinderEntry) => void;
  onMoveToTrash: (entry: FinderEntry) => void;
  onPutBack?: (entry: FinderEntry) => void;
  onMountImage: (entry: FinderEntry) => void;
  onInstallApp: (entry: FinderEntry) => void;
  onOpenPkgInstaller: (entry: FinderEntry) => void;
  onUninstallApp: (entry: FinderEntry) => void;
  onShowPackageContents?: (entry: FinderEntry) => void;
}

export function FinderContextMenu({
  entry,
  actions,
  inTrash = false,
  children,
}: {
  entry: FinderEntry;
  actions: FinderItemActions;
  inTrash?: boolean;
  children: ReactNode;
}) {
  const homeDir = useHarborStore((s) => s.homeDir);
  const isProtected = entry.riskTier === "protected";
  const inBin = inTrash || isPathInBin(entry.path);
  const isDiskImage = !entry.isDir && !inBin && isDiskImageExt(entry.extension);
  const isPkg = !entry.isDir && !inBin && isPkgExt(entry.extension);
  const isArchive = !entry.isDir && !inBin && isArchiveName(entry.name);
  const isApp = isAppBundleEntry(entry);
  const lowerPath = entry.path.toLowerCase();
  const isUserInstalledApp = isApp && isInstalledAppPath(entry.path, homeDir);
  const isInstallableApp =
    isApp &&
    !isUserInstalledApp &&
    !inBin &&
    !lowerPath.startsWith("/system/") &&
    !lowerPath.startsWith("/library/apple/");
  const showPutBack = inBin && !!actions.onPutBack;

  return (
    <ContextMenuTrigger>
      {children}
      <ContextMenu
        aria-label={`Actions for ${entry.name}`}
        onAction={(key) => {
          const k = String(key);
          if (k === "open") actions.onOpen(entry);
          else if (k === "show-package-contents" && actions.onShowPackageContents) actions.onShowPackageContents(entry);
          else if (k === "quick-look") actions.onQuickLook(entry);
          else if (k === "get-info") actions.onGetInfo(entry);
          else if (k === "mount-image") actions.onMountImage(entry);
          else if (k === "install-app") actions.onInstallApp(entry);
          else if (k === "install-pkg") actions.onOpenPkgInstaller(entry);
          else if (k === "uninstall-app") actions.onUninstallApp(entry);
          else if (k === "rename") actions.onRename(entry);
          else if (k === "batch-rename") actions.onBatchRename(entry);
          else if (k === "copy") actions.onCopy(entry);
          else if (k === "duplicate") actions.onDuplicate(entry);
          else if (k === "compress") actions.onCompress(entry);
          else if (k === "extract") actions.onExtract(entry);
          else if (k === "copy-path") actions.onCopyPath(entry);
          else if (k === "scan-folder") actions.onScanFolder(entry);
          else if (k === "terminal") actions.onOpenTerminal(entry);
          else if (k === "reveal") actions.onRevealInFinder(entry);
          else if (k === "put-back" && actions.onPutBack) actions.onPutBack(entry);
          else if (k === "trash") actions.onMoveToTrash(entry);
          else if (k.startsWith("tag:")) {
            const colorIdx = Number(k.slice(4));
            const found = FINDER_TAG_COLORS.find((c) => c.index === colorIdx);
            if (found) actions.onToggleTag(entry, found.label, found.index);
          }
        }}
      >
        <ContextMenuItem id="open" icon={RiFolderOpenLine} shortcut="⌘O">
          Open
        </ContextMenuItem>
        {isApp && actions.onShowPackageContents && (
          <ContextMenuItem id="show-package-contents" icon={RiArchiveLine}>
            Show Package Contents
          </ContextMenuItem>
        )}
        <ContextMenuItem id="quick-look" icon={RiEyeLine} shortcut="Space">
          Quick Look
        </ContextMenuItem>
        <ContextMenuItem id="get-info" icon={RiInformationLine} shortcut="⌘I">
          Get Info
        </ContextMenuItem>

        {showPutBack && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem id="put-back" icon={RiRestartLine}>
              Put Back
            </ContextMenuItem>
          </>
        )}

        {(isDiskImage || isPkg || isInstallableApp || isUserInstalledApp) && (
          <>
            <ContextMenuSeparator />
            {isDiskImage && (
              <>
                <ContextMenuItem id="mount-image" icon={RiDiscLine}>
                  Mount Image
                </ContextMenuItem>
                <ContextMenuItem id="install-app" icon={RiDownload2Line}>
                  Install App from Image…
                </ContextMenuItem>
              </>
            )}
            {isPkg && (
              <ContextMenuItem id="install-pkg" icon={RiDownload2Line}>
                Open macOS Installer…
              </ContextMenuItem>
            )}
            {isInstallableApp && (
              <ContextMenuItem id="install-app" icon={RiDownload2Line}>
                Install to Applications…
              </ContextMenuItem>
            )}
            {isUserInstalledApp && (
              <ContextMenuItem id="uninstall-app" icon={RiDeleteBinLine} variant="danger">
                Uninstall App…
              </ContextMenuItem>
            )}
          </>
        )}

        <ContextMenuSeparator />

        <ContextMenuItem id="rename" icon={RiEditLine} shortcut="⌘R" isDisabled={isProtected || inBin}>
          Rename
        </ContextMenuItem>
        <ContextMenuItem id="batch-rename" icon={RiEditLine} isDisabled={isProtected || inBin}>
          Batch Rename…
        </ContextMenuItem>
        <ContextMenuItem id="copy" icon={RiFileCopyLine} shortcut="⌘C">
          Copy
        </ContextMenuItem>
        <ContextMenuItem id="duplicate" icon={RiFileCopy2Line} shortcut="⌘D" isDisabled={isProtected || inBin}>
          Duplicate
        </ContextMenuItem>
        <ContextMenuItem id="compress" icon={RiArchiveLine} isDisabled={isProtected || inBin}>
          Compress
        </ContextMenuItem>
        {isArchive && (
          <ContextMenuItem id="extract" icon={RiFolderZipLine}>
            Extract Here
          </ContextMenuItem>
        )}
        <ContextMenuItem id="copy-path" icon={RiFileCopyLine} shortcut="⌥⌘C">
          Copy Path
        </ContextMenuItem>

        <ContextMenuSeparator />

        <ContextMenuSubmenu label="Tags" icon={RiPriceTag3Line}>
          {FINDER_TAG_COLORS.map((c) => {
            const hasTag = entry.tags.some((t) => t.colorIndex === c.index);
            return (
              <ContextMenuItem key={c.index} id={`tag:${c.index}`} textValue={c.label}>
                <span className="inline-flex items-center gap-2">
                  <span className={cx("size-2.5 rounded-full", c.dotClass)} />
                  <span>{c.label}</span>
                  {hasTag && (
                    <span className="text-caption-1-medium text-accent-600">•</span>
                  )}
                </span>
              </ContextMenuItem>
            );
          })}
        </ContextMenuSubmenu>

        {entry.isDir && (
          <ContextMenuItem id="scan-folder" icon={RiPieChart2Line}>
            Scan Folder in Disk Map
          </ContextMenuItem>
        )}
        <ContextMenuItem id="terminal" icon={RiTerminalBoxLine} shortcut="⌥⌘T">
          Open in Terminal
        </ContextMenuItem>
        <ContextMenuItem id="reveal" icon={RiShareBoxLine}>
          Reveal in macOS Finder
        </ContextMenuItem>

        <ContextMenuSeparator />

        <ContextMenuItem
          id="trash"
          icon={RiDeleteBinLine}
          shortcut="⌘⌫"
          variant="danger"
          isDisabled={isProtected || inBin}
        >
          {isProtected ? "Protected by Pier" : inBin ? "Already in Bin" : "Move to Bin"}
        </ContextMenuItem>
      </ContextMenu>
    </ContextMenuTrigger>
  );
}
