import {
  RiApps2Line,
  RiArrowLeftRightLine,
  RiComputerLine,
  RiDeleteBinLine,
  RiDownload2Line,
  RiEjectLine,
  RiEyeOffLine,
  RiFileCopyLine,
  RiFileTextLine,
  RiFilmLine,
  RiGalleryView2,
  RiGridLine,
  RiHardDrive2Line,
  RiHistoryLine,
  RiHome5Line,
  RiImage2Line,
  RiLayoutBottomLine,
  RiLayoutColumnLine,
  RiListCheck,
  RiMoonLine,
  RiMusic2Line,
  RiPieChart2Line,
  RiRouteLine,
  RiSparklingLine,
  RiSunLine,
  RiTerminalBoxLine,
  RiTimeLine,
} from "@remixicon/react";
import {
  CommandPalette,
  CommandPaletteItem,
  CommandPaletteSection,
} from "@/components/base/command-palette/command-palette";
import { toast } from "@/components/base/toast/toast";
import { displayFinderPathTitle } from "@/lib/format";
import { harborApi } from "@/lib/tauri";
import { useHarborStore } from "@/store/useHarborStore";
import type { VolumeInfo } from "@shared/types";

export function AppCommandPalette({
  onTriggerScan,
  onEjectVolume,
}: {
  onTriggerScan: (target?: string) => void;
  onEjectVolume?: (vol: VolumeInfo) => void;
}) {
  const isOpen = useHarborStore((s) => s.commandPaletteOpen);
  const setOpen = useHarborStore((s) => s.setCommandPaletteOpen);
  const setWorkspace = useHarborStore((s) => s.setWorkspace);
  const setThemeMode = useHarborStore((s) => s.setThemeMode);
  const navigateFinder = useHarborStore((s) => s.navigateFinder);
  const setFinderViewMode = useHarborStore((s) => s.setFinderViewMode);
  const dualPane = useHarborStore((s) => s.finderDualPane);
  const setDualPane = useHarborStore((s) => s.setFinderDualPane);
  const showHidden = useHarborStore((s) => s.finderShowHidden);
  const setShowHidden = useHarborStore((s) => s.setFinderShowHidden);
  const showPathBar = useHarborStore((s) => s.finderShowPathBar);
  const setShowPathBar = useHarborStore((s) => s.setFinderShowPathBar);
  const showStatusBar = useHarborStore((s) => s.finderShowStatusBar);
  const setShowStatusBar = useHarborStore((s) => s.setFinderShowStatusBar);
  const recentFinderPaths = useHarborStore((s) => s.recentFinderPaths);
  const homeDir = useHarborStore((s) => s.homeDir);
  const volumes = useHarborStore((s) => s.volumes);

  const homeJoin = (sub: string) => (homeDir === "~" ? `~/${sub}` : `${homeDir}/${sub}`);

  return (
    <CommandPalette
      isOpen={isOpen}
      onOpenChange={setOpen}
      placeholder="Jump to folder, Finder view, toggle, theme, or Pier tool…"
    >
      {recentFinderPaths.length > 0 && (
        <CommandPaletteSection title="Recent Folders">
          {recentFinderPaths.map((rp) => (
            <CommandPaletteItem
              key={`recent-${rp}`}
              id={`recent-${rp}`}
              icon={RiHistoryLine}
              description={rp}
              onAction={() => navigateFinder(rp)}
            >
              {displayFinderPathTitle(rp, homeDir)}
            </CommandPaletteItem>
          ))}
        </CommandPaletteSection>
      )}

      <CommandPaletteSection title="Favorites">
        <CommandPaletteItem
          id="fav-recents"
          icon={RiTimeLine}
          description="Finder"
          onAction={() => navigateFinder("pier://recents")}
        >
          Recents
        </CommandPaletteItem>
        <CommandPaletteItem
          id="fav-apps"
          icon={RiApps2Line}
          description="/Applications"
          onAction={() => navigateFinder("/Applications")}
        >
          Applications
        </CommandPaletteItem>
        <CommandPaletteItem
          id="fav-desktop"
          icon={RiComputerLine}
          description="Finder"
          onAction={() => navigateFinder(homeJoin("Desktop"))}
        >
          Desktop
        </CommandPaletteItem>
        <CommandPaletteItem
          id="fav-documents"
          icon={RiFileTextLine}
          description="Finder"
          onAction={() => navigateFinder(homeJoin("Documents"))}
        >
          Documents
        </CommandPaletteItem>
        <CommandPaletteItem
          id="fav-downloads"
          icon={RiDownload2Line}
          description="Finder"
          onAction={() => navigateFinder(homeJoin("Downloads"))}
        >
          Downloads
        </CommandPaletteItem>
        <CommandPaletteItem
          id="fav-pictures"
          icon={RiImage2Line}
          description="Finder"
          onAction={() => navigateFinder(homeJoin("Pictures"))}
        >
          Pictures
        </CommandPaletteItem>
        <CommandPaletteItem
          id="fav-movies"
          icon={RiFilmLine}
          description="Finder"
          onAction={() => navigateFinder(homeJoin("Movies"))}
        >
          Movies
        </CommandPaletteItem>
        <CommandPaletteItem
          id="fav-music"
          icon={RiMusic2Line}
          description="Finder"
          onAction={() => navigateFinder(homeJoin("Music"))}
        >
          Music
        </CommandPaletteItem>
        <CommandPaletteItem
          id="fav-home"
          icon={RiHome5Line}
          description={homeDir}
          onAction={() => navigateFinder(homeDir)}
        >
          Home
        </CommandPaletteItem>
        <CommandPaletteItem
          id="fav-bin"
          icon={RiDeleteBinLine}
          description="~/.Trash"
          onAction={() => navigateFinder("pier://trash")}
        >
          Bin
        </CommandPaletteItem>
      </CommandPaletteSection>

      <CommandPaletteSection title="Finder Views">
        <CommandPaletteItem
          id="view-icons"
          icon={RiGridLine}
          shortcut="⌘1"
          onAction={() => {
            setWorkspace("finder");
            setFinderViewMode("icons");
          }}
        >
          View as Icons
        </CommandPaletteItem>
        <CommandPaletteItem
          id="view-list"
          icon={RiListCheck}
          shortcut="⌘2"
          onAction={() => {
            setWorkspace("finder");
            setFinderViewMode("list");
          }}
        >
          View as List
        </CommandPaletteItem>
        <CommandPaletteItem
          id="view-columns"
          icon={RiLayoutColumnLine}
          shortcut="⌘3"
          onAction={() => {
            setWorkspace("finder");
            setFinderViewMode("columns");
          }}
        >
          View as Columns
        </CommandPaletteItem>
        <CommandPaletteItem
          id="view-gallery"
          icon={RiGalleryView2}
          shortcut="⌘4"
          onAction={() => {
            setWorkspace("finder");
            setFinderViewMode("gallery");
          }}
        >
          View as Gallery
        </CommandPaletteItem>
      </CommandPaletteSection>

      <CommandPaletteSection title="Finder Layout & Toggles">
        <CommandPaletteItem
          id="toggle-dual-pane"
          icon={RiArrowLeftRightLine}
          description={dualPane ? "Currently On" : "Currently Off"}
          onAction={() => {
            setWorkspace("finder");
            setDualPane(!dualPane);
          }}
        >
          Toggle Dual Pane
        </CommandPaletteItem>
        <CommandPaletteItem
          id="toggle-hidden"
          icon={RiEyeOffLine}
          shortcut="⇧⌘."
          description={showHidden ? "Showing Hidden" : "Hidden Files Off"}
          onAction={() => setShowHidden(!showHidden)}
        >
          Toggle Hidden Files
        </CommandPaletteItem>
        <CommandPaletteItem
          id="toggle-path-bar"
          icon={RiRouteLine}
          description={showPathBar ? "Visible" : "Hidden"}
          onAction={() => setShowPathBar(!showPathBar)}
        >
          Toggle Path Bar
        </CommandPaletteItem>
        <CommandPaletteItem
          id="toggle-status-bar"
          icon={RiLayoutBottomLine}
          description={showStatusBar ? "Visible" : "Hidden"}
          onAction={() => setShowStatusBar(!showStatusBar)}
        >
          Toggle Status Bar
        </CommandPaletteItem>
      </CommandPaletteSection>

      <CommandPaletteSection title="Pier Tools">
        <CommandPaletteItem
          id="nav-apps"
          icon={RiApps2Line}
          onAction={() => setWorkspace("apps")}
        >
          App Manager
        </CommandPaletteItem>
        <CommandPaletteItem
          id="nav-disk-map"
          icon={RiPieChart2Line}
          onAction={() => setWorkspace("disk-map")}
        >
          Disk Map
        </CommandPaletteItem>
        <CommandPaletteItem
          id="nav-smart-clean"
          icon={RiSparklingLine}
          onAction={() => setWorkspace("smart-clean")}
        >
          Smart Clean
        </CommandPaletteItem>
        <CommandPaletteItem
          id="nav-duplicates"
          icon={RiFileCopyLine}
          onAction={() => setWorkspace("duplicates")}
        >
          Duplicates
        </CommandPaletteItem>
        <CommandPaletteItem
          id="scan-home"
          icon={RiPieChart2Line}
          description={homeDir}
          onAction={() => onTriggerScan(homeDir)}
        >
          Scan Home Folder
        </CommandPaletteItem>
        <CommandPaletteItem
          id="scan-root"
          icon={RiHardDrive2Line}
          description="/"
          onAction={() => onTriggerScan("/")}
        >
          Scan {volumes.find((v) => v.isSystem)?.name || volumes[0]?.name || "Macintosh HD"}
        </CommandPaletteItem>
        <CommandPaletteItem
          id="open-terminal"
          icon={RiTerminalBoxLine}
          description={homeDir}
          onAction={() =>
            void harborApi.openInTerminal(homeDir).catch((err) => toast.error(String(err)))
          }
        >
          Open Home in Terminal
        </CommandPaletteItem>
      </CommandPaletteSection>

      <CommandPaletteSection title="Appearance">
        <CommandPaletteItem
          id="theme-light"
          icon={RiSunLine}
          onAction={() => setThemeMode("light")}
        >
          Theme: Light
        </CommandPaletteItem>
        <CommandPaletteItem
          id="theme-dark"
          icon={RiMoonLine}
          onAction={() => setThemeMode("dark")}
        >
          Theme: Dark
        </CommandPaletteItem>
        <CommandPaletteItem
          id="theme-system"
          icon={RiComputerLine}
          onAction={() => setThemeMode("system")}
        >
          Theme: System
        </CommandPaletteItem>
      </CommandPaletteSection>

      {volumes.length > 0 && (
        <CommandPaletteSection title="Volumes">
          {volumes.map((v) => (
            <CommandPaletteItem
              key={v.mountPoint}
              id={`vol-${v.mountPoint}`}
              icon={RiHardDrive2Line}
              description={v.mountPoint}
              onAction={() => navigateFinder(v.mountPoint)}
            >
              Open {v.name}
            </CommandPaletteItem>
          ))}
          {onEjectVolume &&
            volumes
              .filter((v) => !v.isSystem)
              .map((v) => (
                <CommandPaletteItem
                  key={`eject-${v.mountPoint}`}
                  id={`eject-${v.mountPoint}`}
                  icon={RiEjectLine}
                  description={v.mountPoint}
                  onAction={() => onEjectVolume(v)}
                >
                  Eject {v.name}
                </CommandPaletteItem>
              ))}
        </CommandPaletteSection>
      )}
    </CommandPalette>
  );
}
