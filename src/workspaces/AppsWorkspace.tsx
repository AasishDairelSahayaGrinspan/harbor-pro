import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import {
  RiApps2Line,
  RiDeleteBinLine,
  RiExternalLinkLine,
  RiFolderOpenLine,
  RiHardDrive2Line,
  RiRefreshLine,
  RiSparklingLine,
} from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { Chip } from "@/components/base/badges/chip";
import { SearchField } from "@/components/base/search-field/search-field";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/base/segmented-control/segmented-control";
import ClothSelect from "@/components/pinui/ClothSelect";
import { Spinner } from "@/components/base/spinner/spinner";
import { toast } from "@/components/base/toast/toast";
import { StatCards, type Stat } from "@/components/application/dashboard/stat-cards";
import { ScrollFade, useScrollFade } from "@/components/foundations/scroll-fade/scroll-fade";
import { useFileThumbnail } from "@/hooks/use-file-thumbnail";
import { useHarborStore } from "@/store/useHarborStore";
import { harborApi, isTauriRuntime } from "@/lib/tauri";
import { formatBytes, formatRelativeDate } from "@/lib/format";
import { MAC_EASE } from "@/lib/motion";
import type { InstalledAppInfo } from "@shared/types";

type AppSort = "total" | "app" | "leftovers" | "name" | "modified";
type AppFilter = "all" | "removable" | "with-data";

function AppIconThumb({ path, modifiedMs }: { path: string; modifiedMs?: number }) {
  const thumb = useFileThumbnail(path, 64, true, modifiedMs);
  if (thumb) {
    return (
      <img
        src={thumb}
        alt=""
        className="size-10 shrink-0 rounded-xl object-contain"
        draggable={false}
      />
    );
  }
  return (
    <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-separator-border bg-background-secondary-default text-accent-500">
      <RiApps2Line className="size-5" aria-hidden />
    </div>
  );
}

export function AppsWorkspace({ refreshNonce }: { refreshNonce: number }) {
  const openAppUninstall = useHarborStore((s) => s.openAppUninstall);

  const [apps, setApps] = useState<InstalledAppInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<AppSort>("total");
  const [filterMode, setFilterMode] = useState<AppFilter>("all");
  const loadSeqRef = useRef(0);
  const fade = useScrollFade();

  const loadApps = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    if (!isTauriRuntime()) {
      setApps([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const list = await harborApi.listInstalledApps();
      if (seq !== loadSeqRef.current) return;
      setApps(list);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      toast.error("Couldn't list installed apps", {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadApps();
  }, [loadApps, refreshNonce]);

  const totals = useMemo(() => {
    let appBytes = 0;
    let leftoverBytes = 0;
    for (const a of apps) {
      appBytes += a.appSizeBytes;
      leftoverBytes += a.leftoversBytes;
    }
    return { appBytes, leftoverBytes, totalBytes: appBytes + leftoverBytes };
  }, [apps]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = apps.filter((a) => {
      if (filterMode === "removable" && (a.isSystemApp || a.isSelf)) return false;
      if (filterMode === "with-data" && a.leftoversBytes <= 0) return false;
      return (
        !q ||
        a.name.toLowerCase().includes(q) ||
        (a.bundleId ?? "").toLowerCase().includes(q)
      );
    });
    const sorted = [...list];
    sorted.sort((a, b) => {
      const byName = () => a.name.toLowerCase().localeCompare(b.name.toLowerCase());
      const byPath = () => a.path.localeCompare(b.path);
      if (sortBy === "name") return byName() || byPath();
      if (sortBy === "app") return b.appSizeBytes - a.appSizeBytes || byName() || byPath();
      if (sortBy === "leftovers") return b.leftoversBytes - a.leftoversBytes || byName() || byPath();
      if (sortBy === "modified") return b.modifiedMs - a.modifiedMs || byName() || byPath();
      return b.totalSizeBytes - a.totalSizeBytes || byName() || byPath();
    });
    return sorted;
  }, [apps, filterMode, query, sortBy]);

  const counts = useMemo(() => {
    let removable = 0;
    let withData = 0;
    for (const a of apps) {
      if (!a.isSystemApp && !a.isSelf) removable += 1;
      if (a.leftoversBytes > 0) withData += 1;
    }
    return { removable, withData };
  }, [apps]);

  const stats: Stat[] = [
    {
      icon: RiApps2Line,
      label: "Installed apps",
      value: String(apps.length),
      delta: `${counts.removable} removable`,
      deltaColor: "neutral",
      tone: "blue",
      caption: "/Applications & ~/Applications",
    },
    {
      icon: RiHardDrive2Line,
      label: "App bundles",
      value: formatBytes(totals.appBytes),
      delta: formatBytes(totals.totalBytes),
      deltaColor: "neutral",
      tone: "sky",
      caption: "Combined footprint",
    },
    {
      icon: RiSparklingLine,
      label: "Library data",
      value: formatBytes(totals.leftoverBytes),
      delta: "Caches & prefs",
      deltaColor: totals.leftoverBytes > 0 ? "lime" : "neutral",
      tone: "emerald",
      caption: "Matched in ~/Library",
    },
  ];

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Sticky header outside scroll region */}
      <div className="relative z-20 shrink-0 space-y-3 border-b border-separator-border px-5 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-title-3-semibold text-text-primary">App Manager</h2>
            <p className="text-body-2-regular text-text-secondary">
              Inspect every app alongside its ~/Library caches and preferences, or uninstall cleanly to Bin.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl
              aria-label="Filter apps by type"
              selectedKeys={new Set([filterMode])}
              onSelectionChange={(keys) => {
                const first = [...keys][0];
                if (first === "all" || first === "removable" || first === "with-data") {
                  setFilterMode(first);
                }
              }}
            >
              <SegmentedControlItem id="all">All ({apps.length})</SegmentedControlItem>
              <SegmentedControlItem id="removable">Removable ({counts.removable})</SegmentedControlItem>
              <SegmentedControlItem id="with-data">With Data ({counts.withData})</SegmentedControlItem>
            </SegmentedControl>
            <div className="w-48">
              <SearchField
                aria-label="Filter installed apps"
                size="small"
                value={query}
                onChange={setQuery}
                placeholder="Search apps…"
              />
            </div>
            <ClothSelect
              aria-label="Sort apps"
              size="sm"
              align="end"
              className="w-36"
              selectedKey={sortBy}
              options={[
                { id: "total", label: "Total Size" },
                { id: "app", label: "App Size" },
                { id: "leftovers", label: "Leftovers Size" },
                { id: "name", label: "Name" },
                { id: "modified", label: "Date Modified" },
              ]}
              onSelectionChange={(k) => {
                setSortBy(k as AppSort);
              }}
            />
            <Button
              variant="secondary"
              size="small"
              leadingIcon={RiRefreshLine}
              disabled={loading}
              onClick={() => void loadApps()}
            >
              Refresh
            </Button>
          </div>
        </div>
      </div>

      {/* Scrollable body with BoardUI ScrollFade */}
      <div className="relative min-h-0 flex-1">
        <div
          onScroll={fade.onScroll}
          className="h-full space-y-4 overflow-y-auto overscroll-contain p-5"
        >
          <StatCards stats={stats} variant="plain" />

          {loading && apps.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-separator-border py-14 text-center">
              <Spinner size="md" />
              <p className="text-body-2-regular text-text-secondary">
                Measuring installed applications and Library data…
              </p>
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-separator-border py-14 text-center">
              <RiApps2Line className="size-7 text-foreground-icon-tertiary" aria-hidden />
              <div className="mt-2.5 text-body-semibold text-text-primary">
                {apps.length === 0 ? "No apps detected" : "No matching apps"}
              </div>
              <p className="mt-1 text-body-2-regular text-text-secondary">
                {isTauriRuntime()
                  ? "Try clearing your search or refreshing."
                  : "Open the Pier desktop app to manage installed macOS applications."}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-separator-border overflow-hidden rounded-xl border border-separator-border bg-background-primary-default shadow-xs">
              {filtered.map((app, idx) => (
                <motion.div
                  key={app.path}
                  initial={idx < 20 ? { opacity: 0, y: 6 } : false}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.16, delay: Math.min(idx * 0.015, 0.18), ease: MAC_EASE }}
                  className="flex flex-wrap items-center justify-between gap-4 px-4 py-3 transition-colors hover:bg-background-primary-hover/60"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <AppIconThumb path={app.path} modifiedMs={app.modifiedMs} />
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
                        {app.isSystemApp && (
                          <Chip variant="caption" color="blue">
                            System
                          </Chip>
                        )}
                        {app.isSelf && (
                          <Chip variant="caption" color="lime">
                            This App
                          </Chip>
                        )}
                        {app.leftoversBytes > 0 && (
                          <Chip variant="caption" color="orange">
                            +{formatBytes(app.leftoversBytes)} data ({app.leftoversCount})
                          </Chip>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-caption-1-regular text-text-tertiary">
                        <span dir="ltr" className="truncate font-mono">
                          {app.bundleId ?? app.path}
                        </span>
                        <span>{formatRelativeDate(app.modifiedMs)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-3">
                    <div className="text-end">
                      <div className="font-mono text-body-2-semibold text-text-primary tabular-nums">
                        {formatBytes(app.totalSizeBytes)}
                      </div>
                      <div className="font-mono text-caption-1-regular text-text-tertiary tabular-nums">
                        App {formatBytes(app.appSizeBytes)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        size="xs"
                        variant="ghost"
                        iconOnly
                        leadingIcon={RiExternalLinkLine}
                        aria-label={`Open ${app.name}`}
                        title="Open app"
                        onClick={() =>
                          void harborApi
                            .openWithDefault(app.path)
                            .catch((err) => toast.error(String(err)))
                        }
                      />
                      <Button
                        size="xs"
                        variant="ghost"
                        iconOnly
                        leadingIcon={RiFolderOpenLine}
                        aria-label={`Reveal ${app.name}`}
                        title="Reveal in macOS Finder"
                        onClick={() =>
                          void harborApi
                            .revealInFinder(app.path)
                            .catch((err) => toast.error(String(err)))
                        }
                      />
                      <Button
                        size="xs"
                        variant="danger"
                        leadingIcon={RiDeleteBinLine}
                        disabled={app.isSystemApp || app.isSelf}
                        onClick={() => openAppUninstall(app.path)}
                      >
                        Uninstall…
                      </Button>
                    </div>
                  </div>
                </motion.div>
              ))}
            </div>
          )}
        </div>
        <ScrollFade progress={fade.progress} surfaceClassName="from-background-primary-default" />
      </div>
    </div>
  );
}
