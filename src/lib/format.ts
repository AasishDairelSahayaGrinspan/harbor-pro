export function formatBytes(bytes: number, decimals = 1): string {
  if (!Number.isFinite(bytes) || bytes === 0) return "0 B";
  const neg = bytes < 0;
  const abs = Math.abs(bytes);
  const k = 1024;
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  const i = Math.min(Math.floor(Math.log(abs) / Math.log(k)), units.length - 1);
  const num = abs / Math.pow(k, i);
  const formatted = i === 0 ? Math.round(num).toString() : num.toFixed(num >= 100 ? 0 : decimals);
  return `${neg ? "-" : ""}${formatted} ${units[i]}`;
}

export function formatSignedBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes === 0) return "0 B";
  return `${bytes > 0 ? "+" : ""}${formatBytes(bytes)}`;
}

export function formatCount(count: number): string {
  return new Intl.NumberFormat("en-US").format(count);
}

export function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0 ms";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)} s`;
  const totalSec = Math.round(sec);
  const mins = Math.floor(totalSec / 60);
  const rem = totalSec % 60;
  return `${mins}m ${rem}s`;
}

export function formatRelativeDate(timestampMs: number): string {
  if (!timestampMs) return "Unknown";
  const diff = Date.now() - timestampMs;
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return new Date(timestampMs).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/** macOS Finder Date Modified format: "Today at 8:14 AM", "Yesterday at 4:20 PM", "Dec 24, 2026 at 11:05 AM". */
export function formatFinderDate(timestampMs: number): string {
  if (!timestampMs || !Number.isFinite(timestampMs)) return "--";
  const d = new Date(timestampMs);
  const now = new Date();
  const timeStr = d.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const endOfToday = startOfToday + 86_400_000;
  const startOfYesterday = startOfToday - 86_400_000;

  if (timestampMs >= startOfToday && timestampMs < endOfToday) {
    return `Today at ${timeStr}`;
  }
  if (timestampMs >= startOfYesterday && timestampMs < startOfToday) {
    return `Yesterday at ${timeStr}`;
  }
  const dateStr = d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  return `${dateStr} at ${timeStr}`;
}

export function isVirtualFinderPath(path: string): boolean {
  return path.startsWith("pier://") || path.startsWith("harbor://");
}

export function isTrashFinderPath(path: string): boolean {
  return path === "pier://trash" || path === "harbor://trash";
}

export function isPathInBin(path: string): boolean {
  return isTrashFinderPath(path) || path.endsWith("/.Trash") || path.includes("/.Trash/");
}

export function parentDir(path: string): string {
  if (!path || path === "/" || path === "~" || isVirtualFinderPath(path)) return "/";
  const trimmed = path.endsWith("/") ? path.slice(0, -1) : path;
  const idx = trimmed.lastIndexOf("/");
  if (idx <= 0) return "/";
  return trimmed.slice(0, idx);
}

export function baseName(path: string): string {
  if (path === "/") return "Macintosh HD";
  if (path === "pier://recents" || path === "harbor://recents") return "Recents";
  if (isTrashFinderPath(path)) return "Bin";
  if (path.startsWith("pier://tag/") || path.startsWith("harbor://tag/")) {
    const colorIdx = Number(path.split("/").pop());
    return FINDER_TAG_COLORS.find((c) => c.index === colorIdx)?.label ?? "Tagged";
  }
  const trimmed = path.endsWith("/") ? path.slice(0, -1) : path;
  const idx = trimmed.lastIndexOf("/");
  return idx === -1 ? trimmed : trimmed.slice(idx + 1);
}

export function displayFinderPathTitle(path: string, homeDir: string): string {
  if (path === "pier://recents" || path === "harbor://recents") return "Recents";
  if (isTrashFinderPath(path)) return "Bin";
  if (path.startsWith("pier://tag/") || path.startsWith("harbor://tag/")) {
    const colorIdx = Number(path.split("/").pop());
    const found = FINDER_TAG_COLORS.find((c) => c.index === colorIdx);
    return found ? `${found.label} Tag` : "Tagged";
  }
  if (path === "/") return "Macintosh HD";
  if (path === "~" || (homeDir !== "~" && path === homeDir)) {
    return homeDir !== "~" ? baseName(homeDir) : "Home";
  }
  return baseName(path);
}

export const FINDER_TAG_COLORS: Array<{
  index: number;
  label: string;
  dotClass: string;
  chipColor: "rose" | "orange" | "yellow" | "lime" | "blue" | "purple" | "neutral";
}> = [
  { index: 6, label: "Red", dotClass: "bg-status-rose-text", chipColor: "rose" },
  { index: 7, label: "Orange", dotClass: "bg-status-orange-text", chipColor: "orange" },
  { index: 5, label: "Yellow", dotClass: "bg-status-yellow-text", chipColor: "yellow" },
  { index: 2, label: "Green", dotClass: "bg-status-lime-text", chipColor: "lime" },
  { index: 4, label: "Blue", dotClass: "bg-accent-500", chipColor: "blue" },
  { index: 3, label: "Purple", dotClass: "bg-status-purple-text", chipColor: "purple" },
  { index: 1, label: "Gray", dotClass: "bg-text-tertiary", chipColor: "neutral" },
];

export function tagColorDotClass(colorIndex: number): string {
  return FINDER_TAG_COLORS.find((c) => c.index === colorIndex)?.dotClass ?? "bg-text-tertiary";
}

const DISK_IMAGE_EXTS = new Set(["dmg", "iso", "img", "cdr", "sparsebundle", "sparseimage"]);

export function isDiskImageExt(ext: string): boolean {
  return DISK_IMAGE_EXTS.has(ext.toLowerCase());
}

export function isPkgExt(ext: string): boolean {
  const lower = ext.toLowerCase();
  return lower === "pkg" || lower === "mpkg";
}

export function isArchiveName(name: string): boolean {
  const l = name.toLowerCase();
  return (
    l.endsWith(".zip") ||
    l.endsWith(".tar") ||
    l.endsWith(".tar.gz") ||
    l.endsWith(".tgz") ||
    l.endsWith(".tar.bz2") ||
    l.endsWith(".tar.xz")
  );
}

export function isAppBundleEntry(entry: { isDir: boolean; name: string }): boolean {
  return entry.isDir && entry.name.toLowerCase().endsWith(".app");
}

export function isInstalledAppPath(path: string, homeDir: string): boolean {
  const lower = path.toLowerCase();
  if (!lower.endsWith(".app")) return false;
  if (lower.startsWith("/system/") || lower.startsWith("/library/apple/")) return false;
  const trimmed = path.endsWith("/") ? path.slice(0, -1) : path;
  const parent = parentDir(trimmed);
  if (parent === "/Applications" || parent.startsWith("/Applications/")) return true;
  if (homeDir && homeDir !== "~") {
    const userApps = `${homeDir.replace(/\/+$/, "")}/Applications`;
    return parent === userApps || parent.startsWith(`${userApps}/`);
  }
  return parent === "~/Applications" || parent.startsWith("~/Applications/");
}
