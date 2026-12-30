use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RiskTier {
    Safe,
    Review,
    Protected,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum DeletionMode {
    MoveToTrash,
    PermanentDelete,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SortField {
    Size,
    LogicalSize,
    Name,
    Modified,
    Files,
    Kind,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SmartSelectionStrategy {
    KeepNewest,
    KeepOldest,
    KeepShortestPath,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanOptions {
    #[serde(default = "default_true")]
    pub include_hidden: bool,
    #[serde(default = "default_true")]
    pub skip_cloud_unmaterialized: bool,
    #[serde(default)]
    pub follow_symlinks: bool,
    pub max_depth: Option<usize>,
}

impl Default for ScanOptions {
    fn default() -> Self {
        Self {
            include_hidden: true,
            skip_cloud_unmaterialized: true,
            follow_symlinks: false,
            max_depth: None,
        }
    }
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ScanPhase {
    Walking,
    Aggregating,
    Paused,
    Completed,
    Cancelled,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgressEvent {
    pub job_id: String,
    pub root_path: String,
    pub phase: ScanPhase,
    pub files_scanned: u64,
    pub dirs_scanned: u64,
    pub logical_bytes: u64,
    pub allocated_bytes: u64,
    pub current_path: String,
    pub elapsed_ms: u64,
    pub skipped_errors: u64,
    pub hardlinks_deduped: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanCompleteEvent {
    pub job_id: String,
    pub root_path: String,
    pub root_node_id: usize,
    pub total_files: u64,
    pub total_dirs: u64,
    pub total_logical_bytes: u64,
    pub total_allocated_bytes: u64,
    pub hardlinks_deduped: u64,
    pub skipped_errors: u64,
    pub elapsed_ms: u64,
    pub cancelled: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileNodeSummary {
    pub id: usize,
    pub parent_id: Option<usize>,
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub is_symlink: bool,
    pub logical_size: u64,
    pub allocated_size: u64,
    pub file_count: u64,
    pub dir_count: u64,
    pub modified_ms: i64,
    pub risk_tier: RiskTier,
    pub risk_reason: Option<String>,
    pub category: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BreadcrumbItem {
    pub id: usize,
    pub name: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PagedChildren {
    pub scan_id: String,
    pub node: FileNodeSummary,
    pub breadcrumbs: Vec<BreadcrumbItem>,
    pub children: Vec<FileNodeSummary>,
    pub total_children: usize,
    pub offset: usize,
    pub limit: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TreemapBucket {
    pub node_id: usize,
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub is_other_bucket: bool,
    pub logical_size: u64,
    pub allocated_size: u64,
    pub percent_of_parent: f64,
    pub file_count: u64,
    pub risk_tier: RiskTier,
    pub category: String,
    pub children: Vec<TreemapBucket>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryBreakdown {
    pub category: String,
    pub label: String,
    pub bytes: u64,
    pub reclaimable_bytes: u64,
    pub file_count: u64,
    pub risk_tier: RiskTier,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TreemapPayload {
    pub scan_id: String,
    pub root: FileNodeSummary,
    pub breadcrumbs: Vec<BreadcrumbItem>,
    pub buckets: Vec<TreemapBucket>,
    pub categories: Vec<CategoryBreakdown>,
    pub reclaimable_safe_bytes: u64,
    pub reclaimable_review_bytes: u64,
    pub protected_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomCleanupRule {
    pub id: String,
    pub name: String,
    pub pattern: String,
    pub risk_tier: RiskTier,
    pub min_age_days: Option<u64>,
    pub min_size_bytes: Option<u64>,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupItem {
    pub id: String,
    pub path: String,
    pub name: String,
    pub category: String,
    pub risk_tier: RiskTier,
    pub reason: String,
    pub logical_size: u64,
    pub allocated_size: u64,
    pub file_count: u64,
    pub modified_ms: i64,
    pub age_days: u64,
    pub auto_selected: bool,
    pub source_hint: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupCategoryGroup {
    pub id: String,
    pub label: String,
    pub description: String,
    pub risk_tier: RiskTier,
    pub total_bytes: u64,
    pub item_count: usize,
    pub items: Vec<CleanupItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupReport {
    pub scan_id: String,
    pub generated_at_ms: i64,
    pub safe_bytes: u64,
    pub review_bytes: u64,
    pub protected_bytes: u64,
    pub safe_count: usize,
    pub review_count: usize,
    pub protected_count: usize,
    pub groups: Vec<CleanupCategoryGroup>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenHandleWarning {
    pub path: String,
    pub process_name: String,
    pub pid: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DryRunSummary {
    pub confirm_token: String,
    pub expires_at_ms: i64,
    pub item_count: usize,
    pub total_logical_bytes: u64,
    pub total_allocated_bytes: u64,
    pub safe_count: usize,
    pub review_count: usize,
    pub blocked_protected_paths: Vec<String>,
    pub open_handles: Vec<OpenHandleWarning>,
    pub items: Vec<CleanupItem>,
    pub ssd_note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateFile {
    pub id: String,
    pub path: String,
    pub name: String,
    pub size: u64,
    pub allocated_size: u64,
    pub modified_ms: i64,
    pub selected: bool,
    pub is_protected: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateGroup {
    pub id: String,
    pub hash: String,
    pub file_size: u64,
    pub reclaimable_bytes: u64,
    pub files: Vec<DuplicateFile>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum DuplicateStage {
    #[serde(rename = "size-grouping")]
    SizeGrouping,
    #[serde(rename = "partial-blake3")]
    PartialBlake3,
    #[serde(rename = "full-blake3")]
    FullBlake3,
    #[serde(rename = "completed")]
    Completed,
    #[serde(rename = "failed")]
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateProgressEvent {
    pub job_id: String,
    pub stage: DuplicateStage,
    pub processed: u64,
    pub total: u64,
    pub groups_found: usize,
    pub reclaimable_bytes: u64,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateScanResult {
    pub job_id: String,
    pub scan_id: String,
    pub total_groups: usize,
    pub total_duplicate_files: usize,
    pub total_reclaimable_bytes: u64,
    pub elapsed_ms: u64,
    #[serde(default)]
    pub cancelled: bool,
    pub groups: Vec<DuplicateGroup>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupExecutionItem {
    pub id: String,
    pub path: String,
    pub risk_tier: RiskTier,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupExecutionRequest {
    pub items: Vec<CleanupExecutionItem>,
    pub mode: DeletionMode,
    pub confirm_token: Option<String>,
    pub label: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupItemOutcome {
    pub path: String,
    pub success: bool,
    pub reclaimed_bytes: u64,
    pub trash_path: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupResult {
    pub batch_id: String,
    pub mode: DeletionMode,
    pub timestamp_ms: i64,
    pub succeeded_count: usize,
    pub failed_count: usize,
    pub reclaimed_bytes: u64,
    pub outcomes: Vec<CleanupItemOutcome>,
    pub ssd_note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditItemRecord {
    pub id: String,
    pub batch_id: String,
    pub original_path: String,
    pub trash_path: Option<String>,
    pub size_bytes: u64,
    pub risk_tier: RiskTier,
    pub restored: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupBatch {
    pub id: String,
    pub timestamp_ms: i64,
    pub mode: DeletionMode,
    pub label: String,
    pub item_count: usize,
    pub reclaimed_bytes: u64,
    pub restored: bool,
    pub restored_at_ms: Option<i64>,
    pub items: Vec<AuditItemRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreResult {
    pub batch_id: String,
    pub restored_count: usize,
    pub failed_count: usize,
    pub errors: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PathCheckResult {
    pub path: String,
    pub readable: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PermissionStatus {
    pub full_disk_access: bool,
    pub checked_paths: Vec<PathCheckResult>,
    pub guidance: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VolumeInfo {
    pub name: String,
    pub mount_point: String,
    pub fs_type: String,
    pub total_bytes: u64,
    pub available_bytes: u64,
    pub used_bytes: u64,
    pub is_removable: bool,
    pub is_system: bool,
    pub is_disk_image: bool,
    pub device_identifier: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FinderTag {
    pub name: String,
    pub color_index: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FinderEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub is_symlink: bool,
    pub is_alias: bool,
    pub is_hidden: bool,
    pub size: u64,
    pub allocated_size: u64,
    pub size_is_estimated: bool,
    pub modified_ms: i64,
    pub created_ms: i64,
    pub extension: String,
    pub kind: String,
    pub permissions: String,
    pub risk_tier: RiskTier,
    pub risk_reason: Option<String>,
    pub tags: Vec<FinderTag>,
    pub where_froms: Vec<String>,
    pub symlink_target: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedFilterChip {
    pub id: String,
    pub kind: String,
    pub label: String,
    pub raw: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FinderListRequest {
    pub path: String,
    pub scan_id: Option<String>,
    pub query: Option<String>,
    pub tag_color: Option<u8>,
    #[serde(default)]
    pub include_hidden: bool,
    pub recursive: Option<bool>,
    pub sort_by: Option<SortField>,
    pub sort_asc: Option<bool>,
    pub offset: Option<usize>,
    pub limit: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilePreviewPayload {
    pub path: String,
    pub kind: String,
    pub mime_type: Option<String>,
    pub data_url: Option<String>,
    pub text_snippet: Option<String>,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FinderListResponse {
    pub path: String,
    pub parent_path: Option<String>,
    pub entries: Vec<FinderEntry>,
    pub total_entries: usize,
    pub parsed_chips: Vec<ParsedFilterChip>,
    pub folder_known_total_size: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum RenameRule {
    #[serde(rename_all = "camelCase")]
    Regex {
        pattern: String,
        replacement: String,
        #[serde(default)]
        case_insensitive: bool,
    },
    #[serde(rename_all = "camelCase")]
    Sequential {
        prefix: String,
        start: u32,
        padding: usize,
        suffix: String,
    },
    #[serde(rename_all = "camelCase")]
    Case { mode: String },
    #[serde(rename_all = "camelCase")]
    Affix { prefix: String, suffix: String },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenamePreviewItem {
    pub original_path: String,
    pub original_name: String,
    pub new_name: String,
    pub new_path: String,
    pub changed: bool,
    pub conflict: bool,
    pub protected_blocked: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenamePreview {
    pub valid: bool,
    pub error: Option<String>,
    pub items: Vec<RenamePreviewItem>,
    pub changed_count: usize,
    pub conflict_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenameResult {
    pub renamed_count: usize,
    pub failed_count: usize,
    pub errors: Vec<String>,
    pub preview: RenamePreview,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MountImageResult {
    pub image_path: String,
    pub mount_points: Vec<String>,
    pub primary_mount_point: String,
    pub device_identifier: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppBundleMeta {
    pub name: String,
    pub bundle_filename: String,
    pub source_path: String,
    pub bundle_id: Option<String>,
    pub version: Option<String>,
    pub min_macos: Option<String>,
    pub size_bytes: u64,
    pub existing_install_path: Option<String>,
    pub existing_version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInstallInspection {
    pub source_path: String,
    pub source_kind: String,
    pub mounted_volume_path: Option<String>,
    pub mounted_by_harbor: bool,
    pub apps: Vec<AppBundleMeta>,
    pub pkg_paths: Vec<String>,
    pub source_size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInstallRequest {
    pub app_source_path: String,
    pub destination_dir: String,
    pub replace_existing: bool,
    pub eject_mount_point: Option<String>,
    pub trash_installer_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInstallResult {
    pub installed_path: String,
    pub app_name: String,
    pub replaced_previous: bool,
    pub ejected_volume: bool,
    pub trashed_installer: bool,
    pub audit_batch_id: Option<String>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppLeftoverItem {
    pub id: String,
    pub path: String,
    pub name: String,
    pub kind: String,
    pub size_bytes: u64,
    pub selected: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUninstallInspection {
    pub app_path: String,
    pub app_name: String,
    pub bundle_id: Option<String>,
    pub version: Option<String>,
    pub is_running: bool,
    pub running_pids: Vec<u32>,
    pub app_size_bytes: u64,
    pub leftovers: Vec<AppLeftoverItem>,
    pub total_reclaimable_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUninstallRequest {
    pub app_path: String,
    pub app_name: String,
    pub leftover_paths: Vec<String>,
    pub quit_if_running: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUninstallResult {
    pub batch_id: String,
    pub app_name: String,
    pub removed_count: usize,
    pub failed_count: usize,
    pub reclaimed_bytes: u64,
    pub errors: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PathSizeResult {
    pub path: String,
    pub logical_bytes: u64,
    pub allocated_bytes: u64,
    pub file_count: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashInfo {
    pub item_count: usize,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledAppInfo {
    pub name: String,
    pub bundle_filename: String,
    pub path: String,
    pub bundle_id: Option<String>,
    pub version: Option<String>,
    pub min_macos: Option<String>,
    pub app_size_bytes: u64,
    pub leftovers_count: usize,
    pub leftovers_bytes: u64,
    pub total_size_bytes: u64,
    pub modified_ms: i64,
    pub is_system_app: bool,
    pub is_self: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FsChangeEvent {
    pub pane_id: String,
    pub path: String,
}
