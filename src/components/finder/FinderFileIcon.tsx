import {
  RiApps2Line,
  RiComputerLine,
  RiDownload2Line,
  RiFileTextLine,
  RiFilmLine,
  RiHome5Line,
  RiImage2Line,
  RiLockFill,
  RiMusic2Line,
  RiShieldCheckFill,
} from "@remixicon/react";
import { useFileThumbnail } from "@/hooks/use-file-thumbnail";
import { cx } from "@/utils/cx";
import type { FinderEntry } from "@shared/types";

const THUMB_EXTS = new Set([
  "png", "jpg", "jpeg", "webp", "heic", "heif", "gif", "tiff", "tif", "bmp",
  "pdf", "mp4", "mov", "m4v", "mkv", "webm", "avi",
]);

interface FinderFileIconProps {
  entry: Pick<
    FinderEntry,
    "name" | "isDir" | "isSymlink" | "isAlias" | "extension" | "riskTier"
  > & { path?: string; modifiedMs?: number };
  size?: number;
  selected?: boolean;
  className?: string;
}

function SpecialFolderGlyph({ name, size }: { name: string; size: number }) {
  const lower = name.toLowerCase();
  const iconSize = Math.max(10, Math.round(size * 0.34));
  const cls = "text-accent-700/70";

  if (lower === "desktop") return <RiComputerLine style={{ width: iconSize, height: iconSize }} className={cls} aria-hidden />;
  if (lower === "downloads") return <RiDownload2Line style={{ width: iconSize, height: iconSize }} className={cls} aria-hidden />;
  if (lower === "documents") return <RiFileTextLine style={{ width: iconSize, height: iconSize }} className={cls} aria-hidden />;
  if (lower === "applications") return <RiApps2Line style={{ width: iconSize, height: iconSize }} className={cls} aria-hidden />;
  if (lower === "pictures" || lower === "photos") return <RiImage2Line style={{ width: iconSize, height: iconSize }} className={cls} aria-hidden />;
  if (lower === "movies") return <RiFilmLine style={{ width: iconSize, height: iconSize }} className={cls} aria-hidden />;
  if (lower === "music") return <RiMusic2Line style={{ width: iconSize, height: iconSize }} className={cls} aria-hidden />;
  if (lower === "home") return <RiHome5Line style={{ width: iconSize, height: iconSize }} className={cls} aria-hidden />;
  return null;
}

function docBadgeMeta(ext: string): {
  label: string;
  barClass: string;
  textClass: string;
} {
  const e = ext.toLowerCase();
  if (e === "pdf") {
    return { label: "PDF", barClass: "bg-status-rose-background", textClass: "text-status-rose-text" };
  }
  if (["png", "jpg", "jpeg", "webp", "heic", "heif", "gif", "svg", "tiff", "tif", "bmp", "raw", "dng"].includes(e)) {
    return { label: e.toUpperCase().slice(0, 4), barClass: "bg-status-cyan-background", textClass: "text-status-cyan-text" };
  }
  if (["mp4", "mov", "mkv", "avi", "webm", "m4v"].includes(e)) {
    return { label: "VID", barClass: "bg-status-purple-background", textClass: "text-status-purple-text" };
  }
  if (["mp3", "wav", "flac", "m4a", "aac"].includes(e)) {
    return { label: "AUD", barClass: "bg-status-orange-background", textClass: "text-status-orange-text" };
  }
  if (["dmg", "pkg", "mpkg", "iso", "xip", "cdr"].includes(e)) {
    return { label: e.toUpperCase().slice(0, 4), barClass: "bg-status-yellow-background", textClass: "text-status-yellow-text" };
  }
  if (["zip", "tar", "gz", "tgz", "bz2", "7z", "rar", "xz"].includes(e)) {
    return { label: "ZIP", barClass: "bg-background-tertiary-default", textClass: "text-text-secondary" };
  }
  if (["ts", "tsx", "js", "jsx", "rs", "py", "go", "swift", "rb", "java", "kt", "vue", "svelte", "json", "toml", "yaml", "yml", "xml", "sql", "css", "html", "sh", "zsh"].includes(e)) {
    return { label: e.toUpperCase().slice(0, 4), barClass: "bg-status-blue-background", textClass: "text-status-blue-text" };
  }
  if (["md", "markdown", "txt", "rtf", "csv", "doc", "docx", "xls", "xlsx", "pages", "key"].includes(e)) {
    return { label: e.toUpperCase().slice(0, 4), barClass: "bg-status-lime-background", textClass: "text-status-lime-text" };
  }
  return {
    label: e ? e.toUpperCase().slice(0, 4) : "FILE",
    barClass: "bg-background-secondary-default",
    textClass: "text-text-tertiary",
  };
}

/**
 * macOS Sequoia/Sonoma-faithful vector folder & document icons using BoardUI
 * semantic tokens (no raw hex literals), upgraded with native cached .app icons
 * and HEIC/PDF/video thumbnails inside the Pier desktop app.
 */
export function FinderFileIcon({
  entry,
  size = 20,
  selected = false,
  className,
}: FinderFileIconProps) {
  const isApp = entry.isDir && entry.name.toLowerCase().endsWith(".app");
  const showDetail = size >= 36;
  const showRiskBadge = size >= 28 && (entry.riskTier === "protected" || entry.riskTier === "safe");
  const wantsThumb =
    Boolean(entry.path) &&
    ((isApp && size >= 16) ||
      (!entry.isDir && size >= 36 && THUMB_EXTS.has(entry.extension.toLowerCase())));
  const thumb = useFileThumbnail(entry.path, Math.max(64, size * 2), wantsThumb, entry.modifiedMs);

  return (
    <span
      className={cx("relative inline-flex shrink-0 items-center justify-center", className)}
      style={{ width: size, height: size }}
    >
      {thumb ? (
        <img
          src={thumb}
          alt=""
          draggable={false}
          className={cx(
            "h-full w-full object-contain",
            !isApp && "rounded-md border border-separator-border/70 bg-background-primary-default object-cover shadow-2xs",
          )}
        />
      ) : entry.isDir && !isApp ? (
        <>
          <svg
            viewBox="0 0 64 56"
            className="h-full w-full drop-shadow-[0_1px_1px_rgb(0_0_0/0.10)]"
            aria-hidden
          >
            {/* Folder back tab */}
            <path
              d="M4 11C4 7.686 6.686 5 10 5H23.5C25.4 5 27.18 5.9 28.32 7.42L31 11H54C57.314 11 60 13.686 60 17V46C60 49.314 57.314 52 54 52H10C6.686 52 4 49.314 4 46V11Z"
              style={{
                fill: selected ? "var(--color-accent-300)" : "var(--color-accent-500)",
              }}
            />
            {/* Folder front sheet */}
            <rect
              x="4"
              y="15"
              width="56"
              height="37"
              rx="5.5"
              style={{
                fill: selected ? "var(--color-accent-200)" : "var(--color-accent-400)",
              }}
            />
            {/* Top specular rim */}
            <rect
              x="4.5"
              y="15.5"
              width="55"
              height="2"
              rx="1"
              style={{ fill: "var(--color-foreground-full)", opacity: 0.35 }}
            />
          </svg>
          {showDetail && (
            <span className="pointer-events-none absolute inset-0 flex items-center justify-center pt-2">
              <SpecialFolderGlyph name={entry.name} size={size} />
            </span>
          )}
        </>
      ) : isApp ? (
        <svg viewBox="0 0 64 64" className="h-full w-full drop-shadow-[0_1px_2px_rgb(0_0_0/0.12)]" aria-hidden>
          <rect
            x="5"
            y="5"
            width="54"
            height="54"
            rx="13"
            style={{ fill: "var(--color-accent-500)" }}
          />
          <rect
            x="14"
            y="14"
            width="36"
            height="36"
            rx="8"
            style={{ fill: "var(--color-foreground-full)", opacity: 0.22 }}
          />
          <path
            d="M32 19L45 43H19L32 19Z"
            style={{ fill: "var(--color-foreground-full)" }}
          />
        </svg>
      ) : (
        <span className="relative flex h-full w-full items-center justify-center">
          <svg
            viewBox="0 0 56 64"
            className="h-full w-full drop-shadow-[0_1px_1px_rgb(0_0_0/0.10)]"
            aria-hidden
          >
            {/* White macOS document sheet with folded corner */}
            <path
              d="M9 4H36L49 17V58C49 60.209 47.209 62 45 62H9C6.791 62 5 60.209 5 58V8C5 5.791 6.791 4 9 4Z"
              style={{
                fill: "var(--color-background-primary-default)",
                stroke: "var(--color-border-button-hover)",
                strokeWidth: 2,
              }}
            />
            <path
              d="M36 4V14C36 15.657 37.343 17 39 17H49L36 4Z"
              style={{
                fill: "var(--color-background-tertiary-default)",
              }}
            />
            {/* Faint document lines */}
            <rect x="12" y="23" width="24" height="2.6" rx="1.3" style={{ fill: "var(--color-border-button-default)" }} />
            <rect x="12" y="30" width="30" height="2.6" rx="1.3" style={{ fill: "var(--color-border-button-default)" }} />
            <rect x="12" y="37" width="20" height="2.6" rx="1.3" style={{ fill: "var(--color-border-button-default)" }} />
          </svg>
          {showDetail && (
            <span
              className={cx(
                "pointer-events-none absolute bottom-[12%] rounded px-1 py-px font-mono text-[8px] font-bold tracking-tight",
                docBadgeMeta(entry.extension).barClass,
                docBadgeMeta(entry.extension).textClass,
              )}
            >
              {docBadgeMeta(entry.extension).label}
            </span>
          )}
        </span>
      )}

      {/* macOS Alias / Symlink curved corner arrow */}
      {(entry.isSymlink || entry.isAlias) && (
        <span
          aria-hidden
          className="absolute start-0 bottom-0 flex size-3.5 items-center justify-center rounded-sm border border-border-button-default bg-background-primary-default text-[9px] font-bold text-text-primary shadow-2xs"
        >
          ↗
        </span>
      )}

      {/* Pier Risk Shield/Lock micro-badge on medium/large icons */}
      {showRiskBadge && (
        <span
          aria-hidden
          className={cx(
            "absolute end-0 bottom-0 flex size-4 items-center justify-center rounded-full border border-background-primary-default shadow-2xs",
            entry.riskTier === "protected"
              ? "bg-status-rose-background text-status-rose-text"
              : "bg-status-lime-background text-status-lime-text",
          )}
        >
          {entry.riskTier === "protected" ? (
            <RiLockFill className="size-2.5" />
          ) : (
            <RiShieldCheckFill className="size-2.5" />
          )}
        </span>
      )}
    </span>
  );
}
