export type WorkspaceId = "disk-map" | "smart-clean" | "duplicates" | "finder" | "apps";

export type ThemeMode = "system" | "light" | "dark";

export type RiskTier = "safe" | "review" | "protected";

export type DeletionMode = "MoveToTrash" | "PermanentDelete";

export type SortField = "size" | "logicalSize" | "name" | "modified" | "files" | "kind";

export type FinderViewMode = "icons" | "list" | "columns" | "gallery";

export type SmartSelectionStrategy =
  | "KeepNewest"
  | "KeepOldest"
  | "KeepShortestPath";

export interface ScanOptions {
  includeHidden: boolean;
  skipCloudUnmaterialized: boolean;
  followSymlinks: boolean;
  maxDepth?: number | null;
}

export type ScanPhase =
  | "walking"
  | "aggregating"
  | "paused"
  | "completed"
  | "cancelled"
  | "failed";

export interface ScanProgressEvent {
  jobId: string;
  rootPath: string;
  phase: ScanPhase;
  filesScanned: number;
  dirsScanned: number;
  logicalBytes: number;
  allocatedBytes: number;
  currentPath: string;
  elapsedMs: number;
  skippedErrors: number;
  hardlinksDeduped: number;
}

export interface ScanCompleteEvent {
  jobId: string;
  rootPath: string;
  rootNodeId: number;
  totalFiles: number;
  totalDirs: number;
  totalLogicalBytes: number;
  totalAllocatedBytes: number;
  hardlinksDeduped: number;
  skippedErrors: number;
  elapsedMs: number;
  cancelled: boolean;
  error?: string | null;
}

export interface FileNodeSummary {
  id: number;
  parentId: number | null;
  name: string;
  path: string;
  isDir: boolean;
  isSymlink: boolean;
  logicalSize: number;
  allocatedSize: number;
  fileCount: number;
  dirCount: number;
  modifiedMs: number;
  riskTier: RiskTier;
  riskReason?: string | null;
  category: string;
}

export interface BreadcrumbItem {
  id: number;
  name: string;
  path: string;
}

export interface PagedChildren {
  scanId: string;
  node: FileNodeSummary;
  breadcrumbs: BreadcrumbItem[];
  children: FileNodeSummary[];
  totalChildren: number;
  offset: number;
  limit: number;
}

export interface TreemapBucket {
  nodeId: number;
  name: string;
  path: string;
  isDir: boolean;
  isOtherBucket: boolean;
  logicalSize: number;
  allocatedSize: number;
  percentOfParent: number;
  fileCount: number;
  riskTier: RiskTier;
  category: string;
  children: TreemapBucket[];
}

export interface CategoryBreakdown {
  category: string;
  label: string;
  bytes: number;
  reclaimableBytes: number;
  fileCount: number;
  riskTier: RiskTier;
}

export interface TreemapPayload {
  scanId: string;
  root: FileNodeSummary;
  breadcrumbs: BreadcrumbItem[];
  buckets: TreemapBucket[];
  categories: CategoryBreakdown[];
  reclaimableSafeBytes: number;
  reclaimableReviewBytes: number;
  protectedBytes: number;
}

export interface CustomCleanupRule {
  id: string;
  name: string;
  pattern: string;
  riskTier: "safe" | "review";
  minAgeDays?: number | null;
  minSizeBytes?: number | null;
  enabled: boolean;
}

export interface CleanupItem {
  id: string;
  path: string;
  name: string;
  category: string;
  riskTier: RiskTier;
  reason: string;
  logicalSize: number;
  allocatedSize: number;
  fileCount: number;
  modifiedMs: number;
  ageDays: number;
  autoSelected: boolean;
  sourceHint?: string | null;
}

export interface CleanupCategoryGroup {
  id: string;
  label: string;
  description: string;
  riskTier: RiskTier;
  totalBytes: number;
  itemCount: number;
  items: CleanupItem[];
}

export interface CleanupReport {
  scanId: string;
  generatedAtMs: number;
  safeBytes: number;
  reviewBytes: number;
  protectedBytes: number;
  safeCount: number;
  reviewCount: number;
  protectedCount: number;
  groups: CleanupCategoryGroup[];
}

export interface OpenHandleWarning {
  path: string;
  processName: string;
  pid: number;
}

export interface DryRunSummary {
  confirmToken: string;
  expiresAtMs: number;
  itemCount: number;
  totalLogicalBytes: number;
  totalAllocatedBytes: number;
  safeCount: number;
  reviewCount: number;
  blockedProtectedPaths: string[];
  openHandles: OpenHandleWarning[];
  items: CleanupItem[];
  ssdNote: string;
}

export interface DuplicateFile {
  id: string;
  path: string;
  name: string;
  size: number;
  allocatedSize: number;
  modifiedMs: number;
  selected: boolean;
  isProtected: boolean;
}

export interface DuplicateGroup {
  id: string;
  hash: string;
  fileSize: number;
  reclaimableBytes: number;
  files: DuplicateFile[];
}

export type DuplicateStage =
  | "size-grouping"
  | "partial-blake3"
  | "full-blake3"
  | "completed"
  | "failed";

export interface DuplicateProgressEvent {
  jobId: string;
  stage: DuplicateStage;
  processed: number;
  total: number;
  groupsFound: number;
  reclaimableBytes: number;
  message: string;
}

export interface DuplicateScanResult {
  jobId: string;
  scanId: string;
  totalGroups: number;
  totalDuplicateFiles: number;
  totalReclaimableBytes: number;
  elapsedMs: number;
  cancelled?: boolean;
  groups: DuplicateGroup[];
}

export interface CleanupExecutionRequest {
  items: Array<{
    id: string;
    path: string;
    riskTier: RiskTier;
    sizeBytes: number;
  }>;
  mode: DeletionMode;
  confirmToken?: string | null;
  label?: string | null;
}

export interface CleanupItemOutcome {
  path: string;
  success: boolean;
  reclaimedBytes: number;
  trashPath?: string | null;
  error?: string | null;
}

export interface CleanupResult {
  batchId: string;
  mode: DeletionMode;
  timestampMs: number;
  succeededCount: number;
  failedCount: number;
  reclaimedBytes: number;
  outcomes: CleanupItemOutcome[];
  ssdNote?: string | null;
}

export interface AuditItemRecord {
  id: string;
  batchId: string;
  originalPath: string;
  trashPath?: string | null;
  sizeBytes: number;
  riskTier: RiskTier;
  restored: boolean;
  error?: string | null;
}

export interface CleanupBatch {
  id: string;
  timestampMs: number;
  mode: DeletionMode;
  label: string;
  itemCount: number;
  reclaimedBytes: number;
  restored: boolean;
  restoredAtMs?: number | null;
  items: AuditItemRecord[];
}

export interface RestoreResult {
  batchId: string;
  restoredCount: number;
  failedCount: number;
  errors: string[];
}

export interface PermissionStatus {
  fullDiskAccess: boolean;
  checkedPaths: Array<{ path: string; readable: boolean }>;
  guidance: string;
}

export interface VolumeInfo {
  name: string;
  mountPoint: string;
  fsType: string;
  totalBytes: number;
  availableBytes: number;
  usedBytes: number;
  isRemovable: boolean;
  isSystem: boolean;
  isDiskImage: boolean;
  deviceIdentifier?: string | null;
}

export interface FinderTag {
  name: string;
  colorIndex: number;
}

export interface FinderEntry {
  name: string;
  path: string;
  isDir: boolean;
  isSymlink: boolean;
  isAlias: boolean;
  isHidden: boolean;
  size: number;
  allocatedSize: number;
  sizeIsEstimated: boolean;
  modifiedMs: number;
  createdMs: number;
  extension: string;
  kind: string;
  permissions: string;
  riskTier: RiskTier;
  riskReason?: string | null;
  tags: FinderTag[];
  whereFroms: string[];
  symlinkTarget?: string | null;
}

export interface ParsedFilterChip {
  id: string;
  kind: "type" | "date" | "size" | "text" | "source";
  label: string;
  raw: string;
}

export interface FinderListRequest {
  path: string;
  scanId?: string | null;
  query?: string | null;
  tagColor?: number | null;
  includeHidden?: boolean;
  recursive?: boolean;
  sortBy?: SortField;
  sortAsc?: boolean;
  offset?: number;
  limit?: number;
}

export interface FilePreviewPayload {
  path: string;
  kind: "image" | "text" | "none";
  mimeType?: string | null;
  dataUrl?: string | null;
  textSnippet?: string | null;
  truncated: boolean;
}

export interface FinderListResponse {
  path: string;
  parentPath: string | null;
  entries: FinderEntry[];
  totalEntries: number;
  parsedChips: ParsedFilterChip[];
  folderKnownTotalSize: number | null;
}

export type RenameRule =
  | {
      kind: "regex";
      pattern: string;
      replacement: string;
      caseInsensitive: boolean;
    }
  | {
      kind: "sequential";
      prefix: string;
      start: number;
      padding: number;
      suffix: string;
    }
  | {
      kind: "case";
      mode: "lower" | "upper" | "title" | "kebab" | "snake";
    }
  | {
      kind: "affix";
      prefix: string;
      suffix: string;
    };

export interface RenamePreviewItem {
  originalPath: string;
  originalName: string;
  newName: string;
  newPath: string;
  changed: boolean;
  conflict: boolean;
  protectedBlocked: boolean;
  error?: string | null;
}

export interface RenamePreview {
  valid: boolean;
  error?: string | null;
  items: RenamePreviewItem[];
  changedCount: number;
  conflictCount: number;
}

export interface RenameResult {
  renamedCount: number;
  failedCount: number;
  errors: string[];
  preview: RenamePreview;
}

export interface MountImageResult {
  imagePath: string;
  mountPoints: string[];
  primaryMountPoint: string;
  deviceIdentifier?: string | null;
}

export interface AppBundleMeta {
  name: string;
  bundleFilename: string;
  sourcePath: string;
  bundleId?: string | null;
  version?: string | null;
  minMacos?: string | null;
  sizeBytes: number;
  existingInstallPath?: string | null;
  existingVersion?: string | null;
}

export interface AppInstallInspection {
  sourcePath: string;
  sourceKind: "dmg" | "app" | "pkg";
  mountedVolumePath?: string | null;
  mountedByHarbor: boolean;
  apps: AppBundleMeta[];
  pkgPaths: string[];
  sourceSizeBytes: number;
}

export interface AppInstallRequest {
  appSourcePath: string;
  destinationDir: string;
  replaceExisting: boolean;
  ejectMountPoint?: string | null;
  trashInstallerPath?: string | null;
}

export interface AppInstallResult {
  installedPath: string;
  appName: string;
  replacedPrevious: boolean;
  ejectedVolume: boolean;
  trashedInstaller: boolean;
  auditBatchId?: string | null;
  warnings: string[];
}

export interface AppLeftoverItem {
  id: string;
  path: string;
  name: string;
  kind: string;
  sizeBytes: number;
  selected: boolean;
}

export interface AppUninstallInspection {
  appPath: string;
  appName: string;
  bundleId?: string | null;
  version?: string | null;
  isRunning: boolean;
  runningPids: number[];
  appSizeBytes: number;
  leftovers: AppLeftoverItem[];
  totalReclaimableBytes: number;
}

export interface AppUninstallRequest {
  appPath: string;
  appName: string;
  leftoverPaths: string[];
  quitIfRunning: boolean;
}

export interface AppUninstallResult {
  batchId: string;
  appName: string;
  removedCount: number;
  failedCount: number;
  reclaimedBytes: number;
  errors: string[];
}

export interface PathSizeResult {
  path: string;
  logicalBytes: number;
  allocatedBytes: number;
  fileCount: number;
}

export interface TrashInfo {
  itemCount: number;
  totalBytes: number;
}

export interface InstalledAppInfo {
  name: string;
  bundleFilename: string;
  path: string;
  bundleId?: string | null;
  version?: string | null;
  minMacos?: string | null;
  appSizeBytes: number;
  leftoversCount: number;
  leftoversBytes: number;
  totalSizeBytes: number;
  modifiedMs: number;
  isSystemApp: boolean;
  isSelf: boolean;
}

export interface FsChangeEvent {
  paneId: string;
  path: string;
}
