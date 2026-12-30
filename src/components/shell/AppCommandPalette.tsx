import {
  RiApps2Line,
  RiComputerLine,
  RiDeleteBinLine,
  RiDownload2Line,
  RiFileCopyLine,
  RiFileTextLine,
  RiGalleryView2,
  RiGridLine,
  RiHardDrive2Line,
  RiHome5Line,
  RiLayoutColumnLine,
  RiListCheck,
  RiMoonLine,
  RiPieChart2Line,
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
import { harborApi } from "@/lib/tauri";
import { useHarborStore } from "@/store/useHarborStore";

export function AppCommandPalette({
  onTriggerScan,
}: {
  onTriggerScan: (target?: string) => void;
}) {
  const isOpen = useHarborStore((s) => s.commandPaletteOpen);
  const setOpen = useHarborStore((s) => s.setCommandPaletteOpen);
  const setWorkspace = useHarborStore((s) => s.setWorkspace);
  const setThemeMode = useHarborStore((s) => s.setThemeMode);
  const navigateFinder = useHarborStore((s) => s.navigateFinder);
  const setFinderViewMode = useHarborStore((s) => s.setFinderViewMode);
  const homeDir = useHarborStore((s) => s.homeDir);
  const volumes = useHarborStore((s) => s.volumes);

  return (
    <CommandPalette
      isOpen={isOpen}
      onOpenChange={setOpen}
      placeholder="Jump to folder, Finder view, theme, or Pier tool…"
    >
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
          onAction={() => navigateFinder(homeDir === "~" ? "~/Desktop" : `${homeDir}/Desktop`)}
        >
          Desktop
        </CommandPaletteItem>
        <CommandPaletteItem
          id="fav-documents"
          icon={RiFileTextLine}
          description="Finder"
          onAction={() => navigateFinder(homeDir === "~" ? "~/Documents" : `${homeDir}/Documents`)}
        >
          Documents
        </CommandPaletteItem>
        <CommandPaletteItem
          id="fav-downloads"
          icon={RiDownload2Line}
          description="Finder"
          onAction={() => navigateFinder(homeDir === "~" ? "~/Downloads" : `${homeDir}/Downloads`)}
        >
          Downloads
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
          id="open-terminal"
          icon={RiTerminalBoxLine}
          description={homeDir}
          onAction={() => void harborApi.openInTerminal(homeDir)}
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
        </CommandPaletteSection>
      )}
    </CommandPalette>
  );
}
