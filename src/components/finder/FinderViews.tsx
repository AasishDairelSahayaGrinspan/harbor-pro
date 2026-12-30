import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { AnimatePresence, motion } from "motion/react";
import {
  RiArrowDownSLine,
  RiArrowRightSLine,
  RiLockLine,
  RiShieldCheckLine,
} from "@remixicon/react";
import { ScrollFade, useScrollFade } from "@/components/foundations/scroll-fade/scroll-fade";
import { FinderFileIcon } from "@/components/finder/FinderFileIcon";
import { FinderContextMenu, type FinderItemActions } from "@/components/finder/FinderContextMenu";
import { FinderPreviewPane } from "@/components/finder/FinderPreviewPane";
import { harborApi } from "@/lib/tauri";
import {
  formatBytes,
  formatFinderDate,
  isAppBundleEntry,
  isVirtualFinderPath,
  tagColorDotClass,
} from "@/lib/format";
import { FAST_TRANSITION, MAC_EASE, MAC_SPRING, PANE_SPRING } from "@/lib/motion";
import { cx } from "@/utils/cx";
import type { FilePreviewPayload, FinderEntry, SortField } from "@shared/types";

export interface CommonViewProps {
  entries: FinderEntry[];
  loading: boolean;
  selectedPaths: Set<string>;
  activePath?: string | null;
  renamingPath: string | null;
  renameDraft: string;
  onRenameDraftChange: (v: string) => void;
  onRenameCommit: (entry: FinderEntry) => void;
  onRenameCancel: () => void;
  onSelect: (entry: FinderEntry, opts: { meta: boolean; shift: boolean }) => void;
  onClearSelection: () => void;
  onDoubleClick: (entry: FinderEntry) => void;
  onDropOnFolder?: (paths: string[], targetDir: string, copy: boolean) => void;
  inTrash?: boolean;
  actions: FinderItemActions;
}

const DRAG_MIME = "application/x-pier-paths";

function readDraggedPaths(dt: DataTransfer): string[] {
  const raw = dt.getData(DRAG_MIME);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/* ---------------------------------------------------------------- List View */

export function FinderListView({
  entries,
  loading,
  selectedPaths,
  activePath,
  renamingPath,
  renameDraft,
  onRenameDraftChange,
  onRenameCommit,
  onRenameCancel,
  onSelect,
  onClearSelection,
  onDoubleClick,
  onDropOnFolder,
  inTrash = false,
  actions,
  sortBy,
  sortAsc,
  onToggleSort,
}: CommonViewProps & {
  sortBy: SortField;
  sortAsc: boolean;
  onToggleSort: (field: SortField) => void;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const fade = useScrollFade();
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null);

  const virtualizer = useVirtualizer({
    count: entries.length,
    getScrollElement: () => scrollerRef.current,
    estimateSize: () => 30,
    overscan: 16,
  });

  useEffect(() => {
    if (!activePath) return;
    const idx = entries.findIndex((e) => e.path === activePath);
    if (idx >= 0) {
      virtualizer.scrollToIndex(idx, { align: "auto" });
    }
  }, [activePath, entries, virtualizer]);

  const SortCaret = ({ field }: { field: SortField }) => {
    if (sortBy !== field) return null;
    return (
      <motion.span
        animate={{ rotate: sortAsc ? 180 : 0 }}
        transition={FAST_TRANSITION}
        className="inline-flex shrink-0 text-text-secondary"
      >
        <RiArrowDownSLine className="size-3.5" aria-hidden />
      </motion.span>
    );
  };

  return (
    <div className="@container flex min-h-0 flex-1 flex-col overflow-hidden bg-background-primary-default">
      {/* macOS Finder Column Header Bar — outside scroller for ScrollFade */}
      <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_92px] @md:grid-cols-[minmax(0,1fr)_152px_92px] @2xl:grid-cols-[minmax(0,1fr)_164px_92px_124px] items-center border-b border-separator-border bg-background-primary-default px-3 py-1.5 text-caption-1-medium text-text-secondary select-none">
        <button
          type="button"
          onClick={() => onToggleSort("name")}
          className="flex cursor-pointer items-center gap-1 border-e border-separator-border pe-2 text-start transition-colors hover:text-text-primary outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
        >
          <span>Name</span>
          <SortCaret field="name" />
        </button>
        <button
          type="button"
          onClick={() => onToggleSort("modified")}
          className="hidden @md:flex cursor-pointer items-center gap-1 border-e border-separator-border px-2.5 text-start transition-colors hover:text-text-primary outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
        >
          <span>Date Modified</span>
          <SortCaret field="modified" />
        </button>
        <button
          type="button"
          onClick={() => onToggleSort("size")}
          className="flex cursor-pointer items-center justify-end gap-1 @2xl:border-e border-separator-border px-2.5 text-end transition-colors hover:text-text-primary outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
        >
          <SortCaret field="size" />
          <span>Size</span>
        </button>
        <button
          type="button"
          onClick={() => onToggleSort("kind")}
          className="hidden @2xl:flex cursor-pointer items-center gap-1 ps-2.5 text-start transition-colors hover:text-text-primary outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
        >
          <span>Kind</span>
          <SortCaret field="kind" />
        </button>
      </div>

      {/* Virtualized macOS Finder Rows (60fps GPU-friendly transitions) */}
      <div className="relative min-h-0 flex-1">
        <div
          ref={scrollerRef}
          onScroll={fade.onScroll}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClearSelection();
          }}
          className="h-full overflow-y-auto overscroll-contain"
        >
          {loading && entries.length === 0 ? (
            <div className="py-12 text-center text-body-2-regular text-text-tertiary">
              Loading folder…
            </div>
          ) : entries.length === 0 ? (
            <div className="py-12 text-center text-body-2-regular text-text-tertiary">
              This folder is empty.
            </div>
          ) : (
            <div
              style={{
                height: `${virtualizer.getTotalSize()}px`,
                width: "100%",
                position: "relative",
              }}
            >
              {virtualizer.getVirtualItems().map((vRow) => {
                const entry = entries[vRow.index];
                const selected = selectedPaths.has(entry.path);
                const isRenaming = renamingPath === entry.path;
                const isEven = vRow.index % 2 === 1;
                const isDropTarget = dropTargetPath === entry.path;
                const displaySize =
                  entry.isDir && entry.sizeIsEstimated
                    ? "--"
                    : formatBytes(Math.max(entry.allocatedSize, entry.size));

                return (
                  <FinderContextMenu key={entry.path} entry={entry} actions={actions} inTrash={inTrash}>
                    <div
                      role="row"
                      aria-selected={selected}
                      draggable={!isRenaming && !inTrash}
                      onDragStart={(e) => {
                        const dragPaths = selected ? [...selectedPaths] : [entry.path];
                        e.dataTransfer.setData(DRAG_MIME, JSON.stringify(dragPaths));
                        e.dataTransfer.effectAllowed = "copyMove";
                      }}
                      onDragOver={(e) => {
                        if (inTrash || !entry.isDir || isAppBundleEntry(entry) || !onDropOnFolder || !e.dataTransfer.types.includes(DRAG_MIME)) return;
                        e.preventDefault();
                        e.stopPropagation();
                        e.dataTransfer.dropEffect = e.altKey ? "copy" : "move";
                        setDropTargetPath(entry.path);
                      }}
                      onDragLeave={() => {
                        if (dropTargetPath === entry.path) setDropTargetPath(null);
                      }}
                      onDrop={(e) => {
                        if (inTrash || !entry.isDir || isAppBundleEntry(entry) || !onDropOnFolder) return;
                        const paths = readDraggedPaths(e.dataTransfer);
                        if (paths.length === 0) return;
                        e.preventDefault();
                        e.stopPropagation();
                        setDropTargetPath(null);
                        onDropOnFolder(paths, entry.path, e.altKey);
                      }}
                      style={{
                        position: "absolute",
                        top: 0,
                        left: 0,
                        width: "100%",
                        height: `${vRow.size}px`,
                        transform: `translateY(${vRow.start}px)`,
                      }}
                      onClick={(e) =>
                        onSelect(entry, { meta: e.metaKey || e.ctrlKey, shift: e.shiftKey })
                      }
                      onContextMenu={() => {
                        if (!selected) {
                          onSelect(entry, { meta: false, shift: false });
                        }
                      }}
                      onDoubleClick={() => onDoubleClick(entry)}
                      className={cx(
                        "grid cursor-default grid-cols-[minmax(0,1fr)_92px] @md:grid-cols-[minmax(0,1fr)_152px_92px] @2xl:grid-cols-[minmax(0,1fr)_164px_92px_124px] items-center px-3 text-body-2-regular transition-colors duration-100 select-none",
                        selected
                          ? "bg-accent-500 text-text-white"
                          : isEven
                            ? "bg-background-secondary-default/45 text-text-primary hover:bg-background-primary-hover"
                            : "bg-background-primary-default text-text-primary hover:bg-background-primary-hover",
                        isDropTarget && "ring-2 ring-inset ring-accent-500",
                      )}
                    >
                      {/* Name + Icon + Tags + Risk Micro-Badge */}
                      <div className="flex min-w-0 items-center gap-2 pe-2">
                        <FinderFileIcon entry={entry} size={18} selected={selected} />
                        {isRenaming ? (
                          <input
                            autoFocus
                            value={renameDraft}
                            onClick={(e) => e.stopPropagation()}
                            onDoubleClick={(e) => e.stopPropagation()}
                            onChange={(e) => onRenameDraftChange(e.target.value)}
                            onBlur={() => onRenameCommit(entry)}
                            onKeyDown={(e) => {
                              e.stopPropagation();
                              if (e.key === "Enter") onRenameCommit(entry);
                              if (e.key === "Escape") onRenameCancel();
                            }}
                            className="h-5 min-w-0 flex-1 rounded border border-border-focus-ring bg-background-primary-default px-1.5 text-body-2-regular text-text-primary outline-none"
                          />
                        ) : (
                          <span
                            className={cx(
                              "truncate",
                              entry.isHidden && !selected && "opacity-60",
                            )}
                          >
                            {entry.name}
                          </span>
                        )}

                        {entry.tags.length > 0 && (
                          <span className="flex shrink-0 items-center gap-1">
                            {entry.tags.map((t) => (
                              <span
                                key={`${t.name}-${t.colorIndex}`}
                                title={t.name}
                                className={cx(
                                  "size-2 rounded-full ring-1",
                                  selected ? "ring-background-primary-default/70" : "ring-transparent",
                                  tagColorDotClass(t.colorIndex),
                                )}
                              />
                            ))}
                          </span>
                        )}

                        {entry.riskTier === "protected" && (
                          <span
                            title={entry.riskReason ?? "Protected by Pier"}
                            className={cx(
                              "inline-flex shrink-0 items-center",
                              selected ? "text-text-white/90" : "text-status-rose-text",
                            )}
                          >
                            <RiLockLine className="size-3.5" aria-hidden />
                          </span>
                        )}
                        {entry.riskTier === "safe" && (
                          <span
                            title={entry.riskReason ?? "Safe to clean"}
                            className={cx(
                              "inline-flex shrink-0 items-center",
                              selected ? "text-text-white/90" : "text-status-lime-text",
                            )}
                          >
                            <RiShieldCheckLine className="size-3.5" aria-hidden />
                          </span>
                        )}
                      </div>

                      {/* Date Modified */}
                      <span
                        className={cx(
                          "hidden @md:inline truncate px-2.5 text-caption-1-regular",
                          selected ? "text-text-white/90" : "text-text-secondary",
                        )}
                      >
                        {formatFinderDate(entry.modifiedMs)}
                      </span>

                      {/* Size */}
                      <span
                        className={cx(
                          "truncate px-2.5 text-end font-mono text-caption-1-regular tabular-nums",
                          selected ? "text-text-white/95" : "text-text-secondary",
                        )}
                      >
                        {displaySize}
                      </span>

                      {/* Kind */}
                      <span
                        className={cx(
                          "hidden @2xl:inline truncate ps-2.5 text-caption-1-regular",
                          selected ? "text-text-white/85" : "text-text-tertiary",
                        )}
                      >
                        {entry.kind}
                      </span>
                    </div>
                  </FinderContextMenu>
                );
              })}
            </div>
          )}
        </div>
        <ScrollFade progress={fade.progress} surfaceClassName="from-background-primary-default" />
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- Icons View */

export function FinderIconView({
  entries,
  loading,
  selectedPaths,
  activePath,
  renamingPath,
  renameDraft,
  onRenameDraftChange,
  onRenameCommit,
  onRenameCancel,
  onSelect,
  onClearSelection,
  onDoubleClick,
  onDropOnFolder,
  inTrash = false,
  actions,
  iconSize,
}: CommonViewProps & { iconSize: number }) {
  const fade = useScrollFade();
  const gridRef = useRef<HTMLDivElement>(null);
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null);
  const tileWidth = Math.max(96, iconSize + 44);

  useEffect(() => {
    if (!activePath || !gridRef.current) return;
    const escaped = typeof CSS !== "undefined" && typeof CSS.escape === "function"
      ? CSS.escape(activePath)
      : activePath.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    const el = gridRef.current.querySelector<HTMLElement>(`[data-entry-path="${escaped}"]`);
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activePath]);

  return (
    <div className="relative min-h-0 flex-1 overflow-hidden bg-background-primary-default">
      <div
        ref={gridRef}
        onScroll={fade.onScroll}
        onClick={(e) => {
          if (e.target === e.currentTarget) onClearSelection();
        }}
        className="h-full overflow-y-auto overscroll-contain p-4"
      >
        {loading && entries.length === 0 ? (
          <div className="py-12 text-center text-body-2-regular text-text-tertiary">
            Loading folder…
          </div>
        ) : entries.length === 0 ? (
          <div className="py-12 text-center text-body-2-regular text-text-tertiary">
            This folder is empty.
          </div>
        ) : (
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) onClearSelection();
            }}
            className="grid justify-start gap-x-3 gap-y-4"
            style={{
              gridTemplateColumns: `repeat(auto-fill, minmax(${tileWidth}px, 1fr))`,
            }}
          >
            {entries.map((entry, idx) => {
              const selected = selectedPaths.has(entry.path);
              const isRenaming = renamingPath === entry.path;
              const isDropTarget = dropTargetPath === entry.path;
              const showFolderSize = !entry.isDir || !entry.sizeIsEstimated;
              const staggerDelay = idx < 28 ? idx * 0.012 : 0;

              return (
                <FinderContextMenu key={entry.path} entry={entry} actions={actions} inTrash={inTrash}>
                  <div
                    draggable={!isRenaming && !inTrash}
                    onDragStart={(e) => {
                      const dragPaths = selected ? [...selectedPaths] : [entry.path];
                      e.dataTransfer.setData(DRAG_MIME, JSON.stringify(dragPaths));
                      e.dataTransfer.effectAllowed = "copyMove";
                    }}
                    onDragOver={(e) => {
                      if (inTrash || !entry.isDir || isAppBundleEntry(entry) || !onDropOnFolder || !e.dataTransfer.types.includes(DRAG_MIME)) return;
                      e.preventDefault();
                      e.stopPropagation();
                      e.dataTransfer.dropEffect = e.altKey ? "copy" : "move";
                      setDropTargetPath(entry.path);
                    }}
                    onDragLeave={() => {
                      if (dropTargetPath === entry.path) setDropTargetPath(null);
                    }}
                    onDrop={(e) => {
                      if (inTrash || !entry.isDir || isAppBundleEntry(entry) || !onDropOnFolder) return;
                      const paths = readDraggedPaths(e.dataTransfer);
                      if (paths.length === 0) return;
                      e.preventDefault();
                      e.stopPropagation();
                      setDropTargetPath(null);
                      onDropOnFolder(paths, entry.path, e.altKey);
                    }}
                  >
                    <motion.div
                      role="gridcell"
                      data-entry-path={entry.path}
                      aria-selected={selected}
                      initial={idx < 28 ? { opacity: 0, y: 6, scale: 0.96 } : false}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      transition={{ duration: 0.18, delay: staggerDelay, ease: MAC_EASE }}
                      whileHover={{ y: -2 }}
                      whileTap={{ scale: 0.98 }}
                      onClick={(e) =>
                        onSelect(entry, { meta: e.metaKey || e.ctrlKey, shift: e.shiftKey })
                      }
                      onContextMenu={() => {
                        if (!selected) onSelect(entry, { meta: false, shift: false });
                      }}
                      onDoubleClick={() => onDoubleClick(entry)}
                      className={cx(
                        "group flex cursor-default flex-col items-center gap-1.5 rounded-xl p-2 text-center select-none",
                        isDropTarget && "ring-2 ring-inset ring-accent-500",
                      )}
                    >
                      {/* macOS subtle gray tile behind icon when selected */}
                      <div
                        className={cx(
                          "flex items-center justify-center rounded-xl p-2 transition-[background-color,transform] duration-150",
                          selected
                            ? "bg-background-tertiary-default"
                            : "group-hover:bg-background-secondary-default/70",
                        )}
                      >
                        <FinderFileIcon entry={entry} size={iconSize} />
                      </div>

                      {isRenaming ? (
                        <input
                          autoFocus
                          value={renameDraft}
                          onClick={(e) => e.stopPropagation()}
                          onDoubleClick={(e) => e.stopPropagation()}
                          onChange={(e) => onRenameDraftChange(e.target.value)}
                          onBlur={() => onRenameCommit(entry)}
                          onKeyDown={(e) => {
                            e.stopPropagation();
                            if (e.key === "Enter") onRenameCommit(entry);
                            if (e.key === "Escape") onRenameCancel();
                          }}
                          className="w-full rounded border border-border-focus-ring bg-background-primary-default px-1.5 py-0.5 text-center text-caption-1-regular text-text-primary outline-none"
                        />
                      ) : (
                        <div className="flex max-w-full flex-col items-center gap-0.5">
                          <span
                            className={cx(
                              "line-clamp-2 max-w-full rounded-md px-1.5 py-0.5 text-caption-1-medium break-words transition-colors duration-120",
                              selected
                                ? "bg-accent-500 text-text-white"
                                : "text-text-primary",
                              entry.isHidden && !selected && "opacity-60",
                            )}
                          >
                            {entry.name}
                          </span>
                          <div className="flex items-center justify-center gap-1">
                            {entry.tags.map((t) => (
                              <span
                                key={`${t.name}-${t.colorIndex}`}
                                title={t.name}
                                className={cx("size-2 rounded-full", tagColorDotClass(t.colorIndex))}
                              />
                            ))}
                            {showFolderSize && (
                              <span className="font-mono text-[10px] text-text-tertiary tabular-nums">
                                {formatBytes(Math.max(entry.allocatedSize, entry.size))}
                              </span>
                            )}
                          </div>
                        </div>
                      )}
                    </motion.div>
                  </div>
                </FinderContextMenu>
              );
            })}
          </div>
        )}
      </div>
      <ScrollFade progress={fade.progress} surfaceClassName="from-background-primary-default" />
    </div>
  );
}

/* ------------------------------------------------------------- Columns View */

interface MillerColumn {
  dirPath: string;
  entries: FinderEntry[];
  selectedPath: string | null;
}

function MillerColumnPanel({
  col,
  colIndex,
  isActiveColumn,
  actions,
  inTrash,
  onPickEntry,
  onDoubleClick,
  onDropOnFolder,
}: {
  col: MillerColumn;
  colIndex: number;
  isActiveColumn: boolean;
  actions: FinderItemActions;
  inTrash?: boolean;
  onPickEntry: (entry: FinderEntry) => void;
  onDoubleClick: (entry: FinderEntry) => void;
  onDropOnFolder?: (paths: string[], targetDir: string, copy: boolean) => void;
}) {
  const fade = useScrollFade();
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null);

  return (
    <motion.div
      initial={colIndex > 0 ? { opacity: 0, x: 16 } : false}
      animate={{ opacity: 1, x: 0 }}
      transition={PANE_SPRING}
      className="relative flex h-full w-[224px] shrink-0 flex-col border-e border-separator-border bg-background-primary-default"
    >
      <div
        onScroll={fade.onScroll}
        className="flex-1 overflow-y-auto overscroll-contain p-1.5"
      >
        {col.entries.length === 0 ? (
          <div className="py-8 text-center text-caption-1-regular text-text-tertiary">
            Empty
          </div>
        ) : (
          col.entries.map((entry) => {
            const isPicked = col.selectedPath === entry.path;
            const isDropTarget = dropTargetPath === entry.path;
            return (
              <FinderContextMenu key={entry.path} entry={entry} actions={actions} inTrash={inTrash}>
                <div
                  role="option"
                  aria-selected={isPicked}
                  draggable={!inTrash}
                  onDragStart={(e) => {
                    e.dataTransfer.setData(DRAG_MIME, JSON.stringify([entry.path]));
                    e.dataTransfer.effectAllowed = "copyMove";
                  }}
                  onDragOver={(e) => {
                    if (inTrash || !entry.isDir || isAppBundleEntry(entry) || !onDropOnFolder || !e.dataTransfer.types.includes(DRAG_MIME)) return;
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = e.altKey ? "copy" : "move";
                    setDropTargetPath(entry.path);
                  }}
                  onDragLeave={() => {
                    if (dropTargetPath === entry.path) setDropTargetPath(null);
                  }}
                  onDrop={(e) => {
                    if (inTrash || !entry.isDir || isAppBundleEntry(entry) || !onDropOnFolder) return;
                    const paths = readDraggedPaths(e.dataTransfer);
                    if (paths.length === 0) return;
                    e.preventDefault();
                    e.stopPropagation();
                    setDropTargetPath(null);
                    onDropOnFolder(paths, entry.path, e.altKey);
                  }}
                  onClick={() => onPickEntry(entry)}
                  onContextMenu={() => onPickEntry(entry)}
                  onDoubleClick={() => onDoubleClick(entry)}
                  className={cx(
                    "flex h-7 cursor-default items-center gap-2 rounded-md px-2 text-body-2-regular transition-colors duration-100 select-none",
                    isPicked
                      ? isActiveColumn
                        ? "bg-accent-500 text-text-white"
                        : "bg-background-tertiary-default text-text-primary"
                      : "text-text-primary hover:bg-background-primary-hover",
                    isDropTarget && "ring-2 ring-inset ring-accent-500",
                  )}
                >
                  <FinderFileIcon
                    entry={entry}
                    size={16}
                    selected={isPicked && isActiveColumn}
                  />
                  <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                  {entry.tags.slice(0, 2).map((t) => (
                    <span
                      key={`${t.name}-${t.colorIndex}`}
                      className={cx("size-2 shrink-0 rounded-full", tagColorDotClass(t.colorIndex))}
                    />
                  ))}
                  {entry.isDir && !isAppBundleEntry(entry) && (
                    <RiArrowRightSLine
                      className={cx(
                        "size-4 shrink-0 rtl:-scale-x-100",
                        isPicked && isActiveColumn
                          ? "text-text-white/90"
                          : "text-foreground-icon-tertiary",
                      )}
                      aria-hidden
                    />
                  )}
                </div>
              </FinderContextMenu>
            );
          })
        )}
      </div>
      <ScrollFade progress={fade.progress} surfaceClassName="from-background-primary-default" />
    </motion.div>
  );
}

export function FinderColumnView({
  rootPath,
  rootEntries,
  scanId,
  includeHidden,
  sortBy,
  sortAsc,
  refreshNonce,
  activeEntry,
  selectedCount,
  selectedBytes,
  actions,
  inTrash = false,
  onSelectSingle,
  onNavigate,
  onDropOnFolder,
}: {
  rootPath: string;
  rootEntries: FinderEntry[];
  scanId: string | null;
  includeHidden: boolean;
  sortBy: SortField;
  sortAsc: boolean;
  refreshNonce: number;
  activeEntry: FinderEntry | null;
  selectedCount: number;
  selectedBytes: number;
  actions: FinderItemActions;
  inTrash?: boolean;
  onSelectSingle: (entry: FinderEntry | null) => void;
  onNavigate: (path: string) => void;
  onDropOnFolder?: (paths: string[], targetDir: string, copy: boolean) => void;
}) {
  const [subColumns, setSubColumns] = useState<MillerColumn[]>([]);
  const [rootPicked, setRootPicked] = useState<string | null>(null);
  const [focusedColIdx, setFocusedColIdx] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const pickSeqRef = useRef(0);

  useEffect(() => {
    pickSeqRef.current += 1;
    setSubColumns([]);
    setRootPicked(null);
    setFocusedColIdx(0);
  }, [rootPath]);

  useEffect(() => {
    if (subColumns.length === 0) return;
    let cancelled = false;
    void Promise.all(
      subColumns.map((col) =>
        harborApi
          .finderListDirectory({
            path: col.dirPath,
            scanId,
            includeHidden,
            sortBy,
            sortAsc,
            offset: 0,
            limit: 1000,
          })
          .then((res) => ({ ...col, entries: res.entries }))
          .catch(() => col),
      ),
    ).then((next) => {
      if (cancelled) return;
      setSubColumns(next);
      if (activeEntry) {
        const refreshed =
          rootEntries.find((e) => e.path === activeEntry.path) ??
          next.flatMap((c) => c.entries).find((e) => e.path === activeEntry.path) ??
          null;
        onSelectSingle(refreshed);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [refreshNonce, includeHidden, sortBy, sortAsc]); // eslint-disable-line react-hooks/exhaustive-deps

  const allColumns = useMemo<MillerColumn[]>(
    () => [{ dirPath: rootPath, entries: rootEntries, selectedPath: rootPicked }, ...subColumns],
    [rootEntries, rootPath, rootPicked, subColumns],
  );

  const handlePickInColumn = async (colIdx: number, entry: FinderEntry) => {
    const seq = ++pickSeqRef.current;
    onSelectSingle(entry);
    setFocusedColIdx(colIdx);

    if (colIdx === 0) {
      setRootPicked(entry.path);
    } else {
      setSubColumns((prev) =>
        prev
          .slice(0, colIdx)
          .map((c, idx) => (idx === colIdx - 1 ? { ...c, selectedPath: entry.path } : c)),
      );
    }

    if (entry.isDir && !isAppBundleEntry(entry) && !isVirtualFinderPath(entry.path)) {
      try {
        const res = await harborApi.finderListDirectory({
          path: entry.path,
          scanId,
          includeHidden,
          sortBy,
          sortAsc,
          offset: 0,
          limit: 1000,
        });
        if (seq !== pickSeqRef.current) return;
        setSubColumns((prev) => {
          const kept =
            colIdx === 0
              ? []
              : prev
                  .slice(0, colIdx)
                  .map((c, idx) => (idx === colIdx - 1 ? { ...c, selectedPath: entry.path } : c));
          return [...kept, { dirPath: entry.path, entries: res.entries, selectedPath: null }];
        });
        requestAnimationFrame(() => {
          containerRef.current?.scrollTo({
            left: containerRef.current.scrollWidth,
            behavior: "smooth",
          });
        });
      } catch {
        // Ignore unreadable subfolder gracefully
      }
    } else if (colIdx === 0) {
      setSubColumns([]);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-background-primary-default">
      <div
        ref={containerRef}
        className="flex min-w-0 flex-1 overflow-x-auto overflow-y-hidden"
      >
        {allColumns.map((col, idx) => (
          <MillerColumnPanel
            key={`${idx}-${col.dirPath}`}
            col={col}
            colIndex={idx}
            isActiveColumn={idx === focusedColIdx}
            actions={actions}
            inTrash={inTrash}
            onPickEntry={(entry) => void handlePickInColumn(idx, entry)}
            onDoubleClick={(entry) => {
              if (entry.isDir && !isAppBundleEntry(entry)) onNavigate(entry.path);
              else actions.onOpen(entry);
            }}
            onDropOnFolder={onDropOnFolder}
          />
        ))}
        <FinderPreviewPane
          entry={activeEntry}
          selectedCount={selectedCount}
          selectedBytes={selectedBytes}
          onQuickLook={actions.onQuickLook}
          onOpen={actions.onOpen}
          onGetInfo={actions.onGetInfo}
          onMoveToTrash={actions.onMoveToTrash}
          onPutBack={actions.onPutBack}
          onMountImage={actions.onMountImage}
          onInstallApp={actions.onInstallApp}
          onOpenPkgInstaller={actions.onOpenPkgInstaller}
          onUninstallApp={actions.onUninstallApp}
          className="min-w-[268px] flex-1 border-s-0"
        />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- Gallery View */

export function FinderGalleryView({
  entries,
  selectedPaths,
  activeEntry,
  selectedCount,
  selectedBytes,
  onSelect,
  onDoubleClick,
  onDropOnFolder,
  inTrash = false,
  actions,
}: {
  entries: FinderEntry[];
  selectedPaths: Set<string>;
  activeEntry: FinderEntry | null;
  selectedCount: number;
  selectedBytes: number;
  onSelect: (entry: FinderEntry, opts: { meta: boolean; shift: boolean }) => void;
  onDoubleClick: (entry: FinderEntry) => void;
  onDropOnFolder?: (paths: string[], targetDir: string, copy: boolean) => void;
  inTrash?: boolean;
  actions: FinderItemActions;
}) {
  const heroEntry = activeEntry ?? entries[0] ?? null;
  const filmstripId = useId();
  const filmstripRef = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<FilePreviewPayload | null>(null);
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null);

  useEffect(() => {
    if (!heroEntry?.path || !filmstripRef.current) return;
    const escaped =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(heroEntry.path)
        : heroEntry.path.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    const el = filmstripRef.current.querySelector<HTMLElement>(`[data-entry-path="${escaped}"]`);
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [heroEntry?.path]);

  useEffect(() => {
    if (!heroEntry || heroEntry.isDir || heroEntry.isSymlink) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    setPreview(null);
    void harborApi
      .finderReadPreview(heroEntry.path)
      .then((res) => {
        if (!cancelled) setPreview(res);
      })
      .catch(() => {
        if (!cancelled) setPreview(null);
      });
    return () => {
      cancelled = true;
    };
  }, [heroEntry?.path, heroEntry?.modifiedMs]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-background-primary-default">
      {/* Main Gallery Stage + Filmstrip */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Large centered animated hero stage */}
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden bg-background-secondary-default/40 p-6">
          <AnimatePresence mode="wait" initial={false}>
            {heroEntry ? (
              <motion.div
                key={`${heroEntry.path}-${preview?.kind ?? "icon"}`}
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.96 }}
                transition={FAST_TRANSITION}
                className="flex max-h-full max-w-full items-center justify-center"
              >
                {preview?.kind === "image" && preview.dataUrl ? (
                  <img
                    src={preview.dataUrl}
                    alt={heroEntry.name}
                    onDoubleClick={() => onDoubleClick(heroEntry)}
                    className="max-h-full max-w-full rounded-xl border border-separator-border object-contain shadow-sm"
                  />
                ) : preview?.kind === "text" && preview.textSnippet ? (
                  <pre
                    dir="ltr"
                    onDoubleClick={() => onDoubleClick(heroEntry)}
                    className="max-h-full w-full max-w-2xl overflow-auto rounded-xl border border-separator-border bg-background-primary-default p-4 font-mono text-caption-1-regular text-text-secondary shadow-xs"
                  >
                    {preview.textSnippet}
                  </pre>
                ) : (
                  <div
                    onDoubleClick={() => onDoubleClick(heroEntry)}
                    className="flex cursor-default flex-col items-center gap-3"
                  >
                    <FinderFileIcon entry={heroEntry} size={136} />
                    <span className="text-body-semibold text-text-primary">
                      {heroEntry.name}
                    </span>
                  </div>
                )}
              </motion.div>
            ) : (
              <span className="text-body-2-regular text-text-tertiary">
                This folder is empty.
              </span>
            )}
          </AnimatePresence>
        </div>

        {/* Bottom horizontal Finder filmstrip with sliding spring selection ring */}
        <div
          ref={filmstripRef}
          className="flex h-[108px] shrink-0 items-center gap-2 overflow-x-auto border-t border-separator-border bg-background-primary-default px-4 py-2"
        >
          {entries.map((entry) => {
            const isHero = heroEntry?.path === entry.path;
            const selected =
              selectedPaths.has(entry.path) || (selectedPaths.size === 0 && isHero);
            const isDropTarget = dropTargetPath === entry.path;
            return (
              <FinderContextMenu key={entry.path} entry={entry} actions={actions} inTrash={inTrash}>
                <div
                  draggable={!inTrash}
                  onDragStart={(e) => {
                    const dragPaths = selected ? [...selectedPaths] : [entry.path];
                    e.dataTransfer.setData(DRAG_MIME, JSON.stringify(dragPaths));
                    e.dataTransfer.effectAllowed = "copyMove";
                  }}
                  onDragOver={(e) => {
                    if (inTrash || !entry.isDir || isAppBundleEntry(entry) || !onDropOnFolder || !e.dataTransfer.types.includes(DRAG_MIME)) return;
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = e.altKey ? "copy" : "move";
                    setDropTargetPath(entry.path);
                  }}
                  onDragLeave={() => {
                    if (dropTargetPath === entry.path) setDropTargetPath(null);
                  }}
                  onDrop={(e) => {
                    if (inTrash || !entry.isDir || isAppBundleEntry(entry) || !onDropOnFolder) return;
                    const paths = readDraggedPaths(e.dataTransfer);
                    if (paths.length === 0) return;
                    e.preventDefault();
                    e.stopPropagation();
                    setDropTargetPath(null);
                    onDropOnFolder(paths, entry.path, e.altKey);
                  }}
                  className="shrink-0"
                >
                  <motion.button
                    type="button"
                    data-entry-path={entry.path}
                    whileHover={{ y: -2 }}
                    whileTap={{ scale: 0.96 }}
                    onClick={(e) =>
                      onSelect(entry, { meta: e.metaKey || e.ctrlKey, shift: e.shiftKey })
                    }
                    onContextMenu={() => {
                      if (!selectedPaths.has(entry.path)) {
                        onSelect(entry, { meta: false, shift: false });
                      }
                    }}
                    onDoubleClick={() => onDoubleClick(entry)}
                    className={cx(
                      "relative flex h-[84px] w-[84px] shrink-0 cursor-default flex-col items-center justify-center gap-1 rounded-xl p-1.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                      !selected && "hover:bg-background-primary-hover",
                      selected && !isHero && "border border-accent-500/60 bg-accent-50/70",
                      isDropTarget && "ring-2 ring-inset ring-accent-500",
                    )}
                  >
                    {isHero && (
                      <motion.span
                        layoutId={`gallery-filmstrip-active-${filmstripId}`}
                        transition={MAC_SPRING}
                        aria-hidden
                        className="pointer-events-none absolute inset-0 rounded-xl border border-accent-500 bg-accent-50 ring-2 ring-accent-500/25"
                      />
                    )}
                    <span className="relative z-10">
                      <FinderFileIcon entry={entry} size={42} />
                    </span>
                    <span className="relative z-10 w-full truncate text-center text-[11px] font-medium text-text-primary">
                      {entry.name}
                    </span>
                  </motion.button>
                </div>
              </FinderContextMenu>
            );
          })}
        </div>
      </div>

      {/* Right-hand Finder Preview / Info Column */}
      <FinderPreviewPane
        entry={heroEntry}
        selectedCount={selectedCount}
        selectedBytes={selectedBytes}
        onQuickLook={actions.onQuickLook}
        onOpen={actions.onOpen}
        onGetInfo={actions.onGetInfo}
        onMoveToTrash={actions.onMoveToTrash}
        onPutBack={actions.onPutBack}
        onMountImage={actions.onMountImage}
        onInstallApp={actions.onInstallApp}
        onOpenPkgInstaller={actions.onOpenPkgInstaller}
        onUninstallApp={actions.onUninstallApp}
      />
    </div>
  );
}
