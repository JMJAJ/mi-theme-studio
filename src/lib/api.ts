// Typed wrappers over the native commands. All file system, archive and
// device work happens in Rust; the UI only calls these.
import { invoke } from '@tauri-apps/api/core';
import type { PartPrint } from './publishRecord';
import type { AppIcon, DeviceApp, LocalizedText, IconPackImport, IconPackInfo, IconPackLook, IconPackStyle, LookChoice, TryOnResult, ConvertResult,
  LicenceReport,
  LocalImageData, LocalImageListing, TerminalResult,
  LicenseOutcome,
  ThemeCompatibility,
  RootApplyResult,
  ThemeBackup,
  MirrorStatus,
  ApplyResult,
  ThemeManagerSupport,
  PrepareThemeManagerResult,
  KeepAppliedResult,
  PermanentApplyResult,
  AodRestoreResult,
  MediaTarget,
  NinePatch,
  NinePatchUpdate,
  ReplaceResult,
  ReplaceTarget,
  SearchOptions,
  SearchResult,
  DownloadedTheme,
  StorePage,
  StoreQuery,
  ThemeDetail,
  AdbLogEntry,
  AdbStatus,
  AppErrorPayload,
  AppInfo,
  CachedDeviceTheme,
  BulkResult,
  FilesExtractResult,
  ConflictPolicy,
  CopyPlanItem,
  DeviceDetails,
  MetadataView,
  ProjectSnapshot,
  CompositionRequest,
  RecoveryInfo,
  SaveResult,
  ScreenshotInfo,
  SendResult,
  Settings,
  Slot,
  TextFile,
  StockDetails,
  StockFound,
  StockOpened,
  ValidationReport, StorePart, ProductKind, PhoneLiveState, AiSettings, AiSettingsPatch, AiProxyDetection, AiChatReply, AiCliStatus } from './types';

export class ApiError extends Error {
  code: string;
  constructor(payload: AppErrorPayload) {
    super(payload.message);
    this.code = payload.code;
  }
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object' && 'message' in error) return String((error as { message: unknown }).message);
  return 'Unexpected error';
}

export function errorCode(error: unknown): string | undefined {
  if (error instanceof ApiError) return error.code;
  return undefined;
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && 'message' in error) {
      throw new ApiError(error as AppErrorPayload);
    }
    throw new ApiError({ code: 'internal', message: errorMessage(error) });
  }
}

interface BulkResponse {
  snapshot: ProjectSnapshot;
  result: BulkResult;
}

interface PathsResponse {
  snapshot: ProjectSnapshot;
  paths: string[];
}

export interface FieldUpdate {
  name: string;
  value: string;
}

export const api = {
  appInfo: () => call<AppInfo>('app_info'),
  launchPackageTake: () => call<string | null>('launch_package_take'),
  settingsUpdate: (patch: Partial<Omit<Settings, 'recent'>>) => call<Settings>('settings_update', { patch }),
  recentRemove: (path: string) => call<Settings>('recent_remove', { path }),

  projectNew: (title: string) => call<ProjectSnapshot>('project_new', { title }),
  projectOpen: (path: string) => call<ProjectSnapshot>('project_open', { path }),
  projectSnapshot: () => call<ProjectSnapshot | null>('project_snapshot'),
  projectClose: () => call<void>('project_close'),

  fileText: (path: string, slot: Slot = 'main') => call<TextFile>('file_text', { path, slot }),
  fileWriteText: (path: string, text: string, allowInvalidXml = false) =>
    call<ProjectSnapshot>('file_write_text', { path, text, allowInvalidXml }),
  filesImport: (sources: string[], folder: string, policy: ConflictPolicy, names?: string[]) =>
    call<BulkResponse>('files_import', { sources, folder, policy, names: names ?? null }),
  localImagesList: (folder: string) => call<LocalImageListing>('local_images_list', { folder }),
  localImageRead: (path: string) => call<LocalImageData>('local_image_read', { path }),
  terminalRun: (runId: string, command: string, workingDirectory: string, timeoutSeconds: number) =>
    call<TerminalResult>('terminal_run', { runId, command, workingDirectory, timeoutSeconds }),
  terminalCancel: (runId: string) => call<boolean>('terminal_cancel', { runId }),
  /** Files made in the app (cropped wallpaper, generated icons): one undoable change, overwrites. `nine` adds stretch areas to a PNG; `remove` takes files out in the same step. */
  filesWrite: (files: { path: string; data: number[]; nine?: NinePatchUpdate }[], label: string, remove: string[] = []) => call<BulkResponse>('files_write', { files, label, remove }),
  iconPackOpen: (path: string) => call<IconPackInfo>('icon_pack_open', { path }),
  iconPackClose: () => call<void>('icon_pack_close'),
  iconPackSamples: (path: string, packages: string[], style: IconPackStyle) =>
    call<{ path: string; data: number[] }[]>('icon_pack_samples', { path, packages, style }),
  iconPackLook: (path: string) => call<IconPackLook | null>('icon_pack_look', { path }),
  iconPackImport: (path: string, folder: string, packages: string[], style: IconPackStyle, look: LookChoice | null) =>
    call<IconPackImport>('icon_pack_import', { path, folder, packages, style, look }),
  appIcon: (path: string) => call<AppIcon>('app_icon', { path }),
  /** Reads an app (.apk) or the folder one was unpacked into. */
  stockOpen: (path: string) => call<StockOpened>('stock_open', { path }),
  stockFind: (folder: string) => call<StockFound[]>('stock_find', { folder }),
  stockClose: (packageName: string, path: string) => call<void>('stock_close', { package: packageName, path }),
  stockFromPhone: (serial: string, packageName: string, opId: string) => call<StockOpened>('stock_from_phone', { serial, package: packageName, opId }),
  stockDetails: (packageName: string, kind: string, name: string) => call<StockDetails>('stock_details', { package: packageName, kind, name }),
  /** Copies pictures of an app into the theme with their source, in place of `remove`. */
  stockTake: (packageName: string, items: { name: string; night: boolean; folder: string }[], remove: string[], label: string) =>
    call<BulkResponse & { failed: string[] }>('stock_take', { package: packageName, items, remove, label }),
  fileReplace: (path: string, source: string) => call<ProjectSnapshot>('file_replace', { path, source }),
  filesDelete: (paths: string[]) => call<ProjectSnapshot>('files_delete', { paths }),
  fileRename: (path: string, newName: string) => call<PathsResponse>('file_rename', { path, newName }),
  filesMove: (paths: string[], folder: string) => call<PathsResponse>('files_move', { paths, folder }),
  filesDuplicate: (paths: string[]) => call<PathsResponse>('files_duplicate', { paths }),
  fileExtract: (path: string, destination: string, slot: Slot = 'main') =>
    call<void>('file_extract', { path, destination, slot }),
  filesExtract: (paths: string[], destination: string, slot: Slot = 'main') =>
    call<FilesExtractResult>('files_extract', { paths, destination, slot }),
  containerCreate: (name: string) => call<ProjectSnapshot>('container_create', { name }),
  folderPack: (folder: string) => call<ProjectSnapshot>('folder_pack', { folder }),
  imagesConvert: (paths: string[]) => call<{ snapshot: ProjectSnapshot; result: ConvertResult }>('images_convert', { paths }),

  metadataGet: (slot: Slot = 'main') => call<MetadataView>('metadata_get', { slot }),
  /** Texts per language that were copies of a changed field change with it. */
  /** `root` renames description.xml's root element (MIUI-Theme or theme). */
  metadataUpdate: (fields: FieldUpdate[], label?: string, localized?: LocalizedText[], root?: string) => call<ProjectSnapshot>('metadata_update', { fields, localized, label, root }),
  /** A fingerprint of each part of the open theme, or of the .mtz at `path`. */
  themePrints: (path?: string) => call<PartPrint[]>('theme_prints', { path }),

  undo: () => call<ProjectSnapshot>('history_undo'),
  redo: () => call<ProjectSnapshot>('history_redo'),
  historyGoto: (id: number | null) => call<ProjectSnapshot>('history_goto', { id }),

  save: (mode: 'save' | 'saveAs' | 'copy', path?: string) => call<SaveResult>('project_save', { mode, path: path ?? null }),
  validate: () => call<ValidationReport>('project_validate'),
  reportSave: (path: string) => call<void>('report_save', { path }),

  autosave: () => call<RecoveryInfo | null>('autosave'),
  /** Drops the open theme's recovery copy; the theme stays open. */
  autosaveDiscard: () => call<void>('autosave_discard'),
  recoveryRestore: () => call<ProjectSnapshot>('recovery_restore'),
  recoveryDiscard: () => call<void>('recovery_discard'),

  inventoryList: () => call<unknown[]>('inventory_list'),
  inventorySave: (item: object, files: { path: string; data: number[] }[]) => call<unknown>('inventory_save', { item, files }),
  inventoryUpdate: (id: string, patch: object) => call<unknown>('inventory_update', { id, patch }),
  inventoryDelete: (id: string) => call<void>('inventory_delete', { id }),
  inventoryFiles: (id: string) => call<{ path: string; data: number[] }[]>('inventory_files', { id }),

  referenceOpen: (path: string) => call<ProjectSnapshot>('reference_open', { path }),
  referenceSnapshot: () => call<ProjectSnapshot | null>('reference_snapshot'),
  referenceClose: () => call<void>('reference_close'),
  referenceSourceOpen: (id: string, path: string) => call<ProjectSnapshot>('reference_source_open', { id, path }),
  referenceSourceClose: (id: string) => call<void>('reference_source_close', { id }),
  referencePlan: (paths: string[], folder: string | null) => call<CopyPlanItem[]>('reference_plan', { paths, folder }),
  referenceCopy: (paths: string[], folder: string | null, policy: ConflictPolicy) =>
    call<BulkResponse>('reference_copy', { paths, folder, policy }),
  referenceCompose: (request: CompositionRequest) => call<BulkResponse>('reference_compose', { request }),

  adbStatus: (quiet = false, withVersion = true) => call<AdbStatus>('adb_status', { quiet, withVersion }),
  adbRestartServer: () => call<AdbStatus>('adb_restart_server'),
  adbDetails: (serial: string) => call<DeviceDetails>('adb_details', { serial }),
  adbLiveState: (serial: string) => call<PhoneLiveState>('adb_live_state', { serial }),
  adbCachedThemes: (serial: string) => call<CachedDeviceTheme[]>('adb_cached_themes', { serial }),
  adbCachedThemePreview: (serial: string, localId: string) =>
    call<number[]>('adb_cached_theme_preview', { serial, localId }),
  adbCachedThemeReference: (serial: string, localId: string) =>
    call<ProjectSnapshot>('adb_cached_theme_reference', { serial, localId }),
  adbListApps: (serial: string) => call<DeviceApp[]>('adb_list_apps', { serial }),
  adbAddToThemeManager: (serial: string, opId: string) => call<TryOnResult>('adb_add_to_theme_manager', { serial, opId }),
  adbTryOn: (serial: string, opId: string, force = false) => call<TryOnResult>('adb_try_on', { serial, opId, force }),
  adbLicenceReport: (serial: string) => call<LicenceReport>('adb_licence_report', { serial }),
  adbLicenseDownloads: (serial: string, opId: string) => call<LicenseOutcome[]>('adb_license_downloads', { serial, opId }),
  themeCompatibility: (serial: string) => call<ThemeCompatibility>('theme_compatibility', { serial }),
  adbThemeFormat: (serial: string) => call<number | null>('adb_theme_format', { serial }),
  adbRootApply: (serial: string, opId: string) => call<RootApplyResult>('adb_root_apply', { serial, opId }),
  adbReboot: (serial: string) => call<void>('adb_reboot', { serial }),
  adbRootBackups: (serial: string) => call<ThemeBackup[]>('adb_root_backups', { serial }),
  adbRootRestore: (serial: string, backup: string) => call<string[]>('adb_root_restore', { serial, backup }),
  adbCachedThemeOpen: (serial: string, localId: string) =>
    call<ProjectSnapshot>('adb_cached_theme_open', { serial, localId }),
  adbScreenshot: (serial: string, model: string | null, opId: string) =>
    call<ScreenshotInfo>('adb_screenshot', { serial, model, opId }),
  screenshotsList: () => call<ScreenshotInfo[]>('screenshots_list'),
  screenshotSave: (id: number, path: string) => call<void>('screenshot_save', { id, path }),
  adbCancel: (opId: string) => call<boolean>('adb_cancel', { opId }),
  adbLog: () => call<AdbLogEntry[]>('adb_log'),
  adbSendPackage: (serial: string, opId: string) =>
    call<SendResult>('adb_send_package', { serial, confirmed: true, opId }),

  adbThemeSupport: (serial: string) => call<ThemeManagerSupport>('adb_theme_support', { serial }),
  adbPrepareThemeManager: (serial: string, opId?: string) =>
    call<PrepareThemeManagerResult>('adb_prepare_theme_manager', { serial, confirmed: true, opId }),
  adbInstallThemeManagerApk: (serial: string, apkPath: string, opId?: string) =>
    call<ThemeManagerSupport>('adb_install_theme_manager_apk', { serial, apkPath, confirmed: true, opId }),
  adbKeepThemeApplied: (serial: string, enabled: boolean, opId?: string) =>
    call<KeepAppliedResult>('adb_keep_theme_applied', { serial, enabled, opId }),
  adbKeepaliveStatus: (serial: string) => call<boolean>('adb_keepalive_status', { serial }),
  adbOpenStoreItem: (serial: string, moduleId: string) => call<void>('adb_open_store_item', { serial, moduleId }),
  adbOpenThemeSettings: (serial: string) => call<void>('adb_open_theme_settings', { serial }),
  adbApplyTheme: (serial: string, opId: string, force = false) => call<ApplyResult>('adb_apply_theme', { serial, confirmed: true, force, opId }),
  adbApplyThemePermanent: (serial: string, opId?: string, force = false) =>
    call<PermanentApplyResult>('adb_apply_theme_permanent', { serial, confirmed: true, force, opId }),
  adbRestoreAod: (serial: string, opId?: string) =>
    call<AodRestoreResult>('adb_restore_aod', { serial, confirmed: true, opId }),
  mirrorStatus: () => call<MirrorStatus>('mirror_status'),
  mirrorStart: (serial: string, title?: string) => call<MirrorStatus>('mirror_start', { serial, title }),
  mirrorStop: () => call<MirrorStatus>('mirror_stop'),
  ninepatchInfo: (slot: Slot, path: string) => call<NinePatch>('ninepatch_info', { slot, path }),
  ninepatchUpdate: (path: string, update: NinePatchUpdate) => call<ProjectSnapshot>('ninepatch_update', { path, update }),
  projectSearch: (options: SearchOptions) => call<SearchResult>('project_search', { options }),
  projectReplace: (options: SearchOptions, replacement: string, targets: ReplaceTarget[], allowInvalidXml = false) =>
    call<{ result: ReplaceResult; snapshot: ProjectSnapshot }>('project_replace', { options, replacement, targets, allowInvalidXml }),
  storePage: (query: StoreQuery, start = 0, region?: string) => call<StorePage>('store_page', { query, start, region }),
  storeDetail: (id: string, region?: string) => call<ThemeDetail>('store_detail', { id, region }),
  storeDownload: (moduleId: string, region?: string, listing?: { part: StorePart | null; kind: ProductKind; name: string; cover: string | null }) => call<DownloadedTheme>('store_download', { moduleId, region, listing }),
  storeCancel: (moduleId: string) => call<void>('store_cancel', { moduleId }),
  storeDownloads: () => call<DownloadedTheme[]>('store_downloads'),
  storeRemoveDownload: (moduleId: string) => call<void>('store_remove_download', { moduleId }),
  storeApplyMedia: (moduleId: string, target: MediaTarget) => call<ProjectSnapshot>('store_apply_media', { moduleId, target }),
  storeOpenProject: (moduleId: string) => call<ProjectSnapshot>('store_open_project', { moduleId }),

  aiSettings: () => call<AiSettings>('ai_settings'),
  aiSettingsUpdate: (patch: AiSettingsPatch) => call<AiSettings>('ai_settings_update', { patch }),
  aiDetectAiproxy: () => call<AiProxyDetection>('ai_detect_aiproxy'),
  aiCliStatus: () => call<AiCliStatus[]>('ai_cli_status'),
  /** Models of one provider, or of the active one. */
  aiModels: (provider?: string) => call<string[]>('ai_models', { provider }),
  /** Streams `ai-stream` events tagged with requestId while it runs. */
  aiChat: (requestId: string, body: object) => call<AiChatReply>('ai_chat', { requestId, body }),
  aiCancel: (requestId: string) => call<void>('ai_cancel', { requestId }),
  /** GET JSON for the playground's Live mode (a few fixed weather and location hosts). */
  liveGetJson: (url: string) => call<string>('live_get_json', { url }),

  // Xiaomi Theme Design Station (publishing). Uploads stream `designer-upload` progress events.
  designerStatus: () => call<DesignerStatus>('designer_status'),
  designerLoginOpen: () => call<void>('designer_login_open'),
  designerLoginClose: () => call<void>('designer_login_close'),
  designerSetCookie: (cookie: string) => call<DesignerStatus>('designer_set_cookie', { cookie }),
  designerSignOut: () => call<void>('designer_sign_out'),
  designerTags: () => call<DesignerTagGroup[]>('designer_tags'),
  /** Uploads the given .mtz, or builds the open project when path is omitted. */
  designerUploadPackage: (miuiVersion: 'V12' | 'V15' | 'V17', path?: string, productId?: string) =>
    call<DesignerPackageAudit>('designer_upload_package', { path, miuiVersion, productId }),
  designerUploadVideo: (path: string) => call<string>('designer_upload_video', { path }),
  designerUploadCopyright: (path: string) => call<DesignerCopyrightFile>('designer_upload_copyright', { path }),
  designerSubmit: (submission: DesignerSubmission) => call<void>('designer_submit', { submission }),
  designerProofInfo: () => call<DesignerProofInfo>('designer_proof_info'),
  designerProofScan: (paths: string[]) => call<DesignerProofEntry[]>('designer_proof_scan', { paths }),
  designerProofBuild: (request: DesignerProofRequest) => call<DesignerProofResult>('designer_proof_build', { request }),
  /** What the proof would hold, without building it. */
  designerProofOutline: (request: DesignerProofRequest) => call<DesignerProofOutline>('designer_proof_outline', { request }),
  designerProducts: () => call<{ total: number; data: DesignerProductRow[] }>('designer_products'),
  designerProduct: (productId: string) => call<DesignerProductDetail>('designer_product', { productId }),
  designerProductVersions: (productId: string) => call<DesignerVersionRow[]>('designer_product_versions', { productId }),
};

export interface DesignerStatus {
  signedIn: boolean;
  /** The Mi account works, but has no designer profile yet. */
  unregistered: boolean;
  manualCookie: boolean;
  nickname: string | null;
  designerId: number | null;
  designerType: string | null;
  registrationStatus: string | null;
  profilePic: string | null;
  message: string | null;
}
export interface DesignerTagGroup { name: string; subTags: string[] }
export interface DesignerPackageAudit {
  auditId: string;
  productName: string;
  designerName: string;
  authorName: string;
  versionName: string;
  miuiVersion: string;
  description: string;
  fileSize: number;
}
export interface DesignerCopyrightFile { fileId: string; filename: string }
export interface DesignerSubmission {
  auditId: string;
  productName: string;
  versionName: string;
  designerName: string;
  authorName: string;
  description: string;
  tags: string[];
  talkToUs: string;
  copyrightLocator: string;
  copyrightFilename: string;
  gifUrl?: string | null;
  priceInCent?: number;
  /** New version of a published theme. */
  changeLog?: string | null;
}

/** A theme in `audits-and-products`: the product plus its latest audit. */
export interface DesignerProductRow {
  productId: string;
  productName: string;
  auditId?: string | null;
  /** EDITING/SNAPSHOT/WAIT_SNAPSHOT/SNAPSHOT_PROCESS, WAIT_AUDIT, WAIT_ONLINE/GOING_ONLINE, REJECTED… */
  auditState?: string | null;
  auditType?: string | null;
  auditMiuiVersion?: string | null;
  /** ONLINE, OFFLINE, HIDDEN once published. */
  productStatus?: string | null;
  displayState?: string | null;
  showedSnapshot?: string | null;
  versionName?: string | null;
  createTime?: string | null;
  updateTime?: string | null;
  priceInCent?: number;
  [key: string]: unknown;
}

export interface DesignerProductDetail extends DesignerProductRow {
  description?: string;
  tags?: string[];
  designerName?: string;
  authorName?: string;
  talkToUs?: string;
  copyrightLocator?: string;
  copyrightFilename?: string;
  changeLogList?: Record<string, unknown>[];
  mtzDownloadInfoList?: Record<string, unknown>[];
  refusalReason?: Record<string, unknown> | null;
  originalThemePack?: { miuiVersion?: string; deviceType?: string; size?: number; downloadUri?: string } | null;
}

export type DesignerVersionRow = Record<string, unknown>;
export interface DesignerProofInfo {
  title: string;
  designer: string;
  author: string;
  version: string;
  description: string;
  keywords: string;
  artworkFiles: number;
  artworkBytes: number;
  /** Every image of the theme, to pick what goes into the proof. */
  artwork: { path: string; size: number }[];
  /** Material from other themes, found by content; disclosed in the proof automatically. */
  attributions: { sourceTitle: string; sourceAuthor: string; origin: string; files: number; paths: string[] }[];
}
/** What the designer says about the layered working files behind the artwork. */
export type ProofWorkingFiles = 'included' | 'missing' | 'none';

export interface DesignerProofRequest {
  /** Defaults to the app's publish folder. */
  output?: string;
  designer: string;
  title: string;
  /** Version the declaration names; the theme's own when left out. */
  version?: string;
  includeArtwork: boolean;
  extraFiles: string[];
  sources: string;
  /** Nothing is generated: one ZIP is used as it is, other files are zipped as they are. */
  ownFiles?: boolean;
  /** Theme images left out (package paths). */
  excludeArtwork?: string[];
  /** Files inside picked folders that are left out (absolute paths). */
  excludeExtra?: string[];
  /** Included (default), deleted or lost (`missing`), or never made (`none`). */
  workingFiles?: ProofWorkingFiles;
  /** Parts made with generative AI: tools, what was generated, how it was directed. */
  aiText?: string;
  /** How the theme was made: tools, order of work, what the working files are. */
  process?: string;
}
/** A file the designer picked, or one found inside a folder they picked. */
export interface DesignerProofEntry {
  path: string;
  /** Under the picked item: `Folder/sub/file.psd`, or just `file.psd`. */
  rel: string;
  size: number;
  /** The picked file or folder it belongs to. */
  root: string;
  /** An editor's working file (PSD, XCF, Procreate…). */
  source: boolean;
  /** Layers in a PSD, PSB or XCF; 0 or 1 is a flattened file, null is unknown. */
  layers: number | null;
}
export interface DesignerProofOutline {
  entries: { name: string; size: number; kind: 'declaration' | 'sources' | 'source' | 'documents' | 'supporting' | 'image'; layers: number | null }[];
  bytes: number;
  /** The declaration as it would be sent; empty for the designer's own proof. */
  declaration: string;
}
export interface DesignerProofResult { path: string; bytes: number; files: number }
export interface DesignerUploadProgress { what: 'package' | 'video' | 'copyright'; sent: number; total: number }

// Windows/Android webviews reach custom protocols as http://<scheme>.localhost.
const RESOURCE_BASE =
  // The browser UI preview harness (scripts/ui-preview) serves resources itself.
  (globalThis as { __MTS_RESOURCE_BASE__?: string }).__MTS_RESOURCE_BASE__ ??
  (typeof navigator !== 'undefined' && /Windows|Android/i.test(navigator.userAgent)
    ? 'http://themeres.localhost'
    : 'themeres://localhost');

/** URL for a package resource served by the native `themeres:` protocol. */
export function resourceUrl(slot: Slot, path: string, rev: number): string {
  return `${RESOURCE_BASE}/${slot}/${encodeURIComponent(path)}?v=${rev}`;
}

/** A picture of an app in the stock resource browser. */
export const stockUrl = (packageName: string, mode: 'light' | 'night', name: string, stamp: number) => `${RESOURCE_BASE}/stock/${encodeURIComponent(packageName)}/${mode}/${encodeURIComponent(name)}?v=${stamp}`;

export function screenshotUrl(id: number): string {
  return `${RESOURCE_BASE}/shot/${id}`;
}

let opCounter = 0;
export function newOpId(prefix: string): string {
  opCounter += 1;
  return `${prefix}-${Date.now()}-${opCounter}`;
}
