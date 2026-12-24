// Types mirroring the Rust DTOs in src-tauri/src (serde camelCase).

/** Which open package a file belongs to: the theme, the reference, or a Theme Mixer source. */
export type Slot = 'main' | 'ref' | `mixer-${string}`;
export type FileKind = 'image' | 'xml' | 'text' | 'font' | 'audio' | 'video' | 'archive' | 'binary' | 'binaryXml';
export type FileStatus = 'original' | 'modified' | 'added';
export type ConflictPolicy = 'skip' | 'overwrite' | 'rename';

export interface FileInfo {
  path: string;
  size: number;
  kind: FileKind;
  component: string;
  format: string | null;
  width: number | null;
  height: number | null;
  ninePatch: boolean;
  density: string | null;
  status: FileStatus;
  rev: number;
  compression: 'stored' | 'deflated';
}

export interface LocalImageEntry {
  path: string;
  name: string;
  bytes: number;
}

export interface LocalImageListing {
  folder: string;
  images: LocalImageEntry[];
  truncated: boolean;
}

export interface LocalImageData {
  data: number[];
  width: number;
  height: number;
}

export interface TerminalResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  truncated: boolean;
}

export interface ContainerInfo {
  name: string;
  component: string;
  files: number;
  bytes: number;
  status: FileStatus;
  originalBytes: number | null;
}

export interface ComponentDef {
  id: string;
  label: string;
  description: string;
  defaultRoot: string;
  archive: boolean;
}

export interface HistoryItem {
  id: number;
  label: string;
  atMs: number;
  files: number;
  done: boolean;
}

export interface SkippedEntry {
  path: string;
  reason: string;
}

export interface ImportReport {
  sourceName: string;
  archiveBytes: number;
  files: number;
  directories: number;
  uncompressedBytes: number;
  nestedArchives: string[];
  skipped: SkippedEntry[];
  warnings: string[];
}

export interface Attribution {
  sourceTitle: string;
  sourceAuthor: string;
  sourceFile: string;
  files: number;
}

export interface ProjectSnapshot {
  slot: Slot;
  name: string;
  title: string;
  sourcePath: string | null;
  dirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
  files: FileInfo[];
  containers: ContainerInfo[];
  removed: string[];
  totalBytes: number;
  history: HistoryItem[];
  importReport: ImportReport | null;
  attributions: Attribution[];
  components: ComponentDef[];
}

export interface MetadataField {
  name: string;
  value: string;
  attributes: [string, string][];
  complex: boolean;
}

/** A title, name or description for one language (`<titles><title locale="en_US">`). */
export interface LocalizedText {
  field: string;
  locale: string;
  value: string;
}

export interface MetadataView {
  exists: boolean;
  root: string;
  fields: MetadataField[];
  localized: LocalizedText[];
  error: string | null;
}

export interface TextFile {
  path: string;
  text: string;
  lossy: boolean;
  bom: boolean;
  rev: number;
}

export interface ConvertResult {
  converted: string[];
  /** `[path, reason]` for files left unchanged. */
  failed: [string, string][];
}

export interface BulkResult {
  written: string[];
  skipped: string[];
  overwritten: string[];
}

export interface FilesExtractResult {
  paths: string[];
  files: number;
  bytes: number;
}

export interface CopyPlanItem {
  source: string;
  destination: string;
  conflict: boolean;
  size: number;
}

export interface CompositionSourceRequest {
  id: Slot;
  selection: string[];
}

export interface CompositionRequest {
  sources: CompositionSourceRequest[];
  remove: string[];
  policy: ConflictPolicy;
}

export type Severity = 'error' | 'warning' | 'info';

export interface Issue {
  severity: Severity;
  code: string;
  message: string;
  path: string | null;
  fix: 'pack-folder' | 'create-description' | 'convert-format' | 'dark-colors' | null;
}

export interface ValidationReport {
  issues: Issue[];
  errors: number;
  warnings: number;
  infos: number;
  checkedFiles: number;
  checkedXml: number;
  checkedReferences: number;
  limitations: string[];
}

export interface SaveResult {
  snapshot: ProjectSnapshot;
  path: string;
  bytes: number;
  entries: number;
  backupPath: string | null;
  verified: boolean;
  durationMs: number;
  mode: 'save' | 'saveAs' | 'copy';
}

export interface ExportProgress {
  stage: 'collect' | 'write' | 'verify' | 'write-file' | 'done';
  done: number;
  total: number;
}

export interface RecentItem {
  path: string;
  name: string;
  openedAtMs: number;
}

export interface Settings {
  adbPath: string | null;
  recent: RecentItem[];
  autosaveEnabled: boolean;
  autosaveIntervalSeconds: number;
  backupsEnabled: boolean;
}

export interface RecoveryInfo {
  name: string;
  sourcePath: string | null;
  savedAtMs: number;
  bytes: number;
}

export interface AppInfo {
  version: string;
  dataDir: string;
  backupsDir: string;
  screenshotsDir: string;
  recovery: RecoveryInfo | null;
  settings: Settings;
}

export interface AppErrorPayload {
  code: string;
  message: string;
}

// ----- ADB -----

export interface DeviceEntry {
  serial: string;
  state: string;
  model: string | null;
  product: string | null;
  device: string | null;
  transportId: string | null;
  usb: string | null;
}

export interface AdbLocation {
  path: string;
  source: string;
}

export interface AdbCandidate {
  path: string;
  source: string;
  exists: boolean;
}

export interface AdbStatus {
  location: AdbLocation | null;
  searched: AdbCandidate[];
  version: string | null;
  devices: DeviceEntry[];
  error: AppErrorPayload | null;
  checkedAtMs: number;
}

export interface Size {
  width: number;
  height: number;
}

/** What the connected phone reports right now (battery, clock, Weather app data, music). */
export interface PhoneLiveState {
  batteryLevel: number | null;
  charging: boolean | null;
  full: boolean;
  /** The phone's clock, ms since 1970. */
  epochMs: number | null;
  /** The phone's time zone, minutes east of UTC. */
  tzOffsetMinutes: number | null;
  /** Weather app provider columns, one value per row. Empty when it can't be read. */
  weather: Record<string, string[]>;
  weatherError: string | null;
  musicPlaying: boolean | null;
  /** This computer's clock when it was read. */
  fetchedAtMs: number;
}

export interface DeviceDetails {
  serial: string;
  manufacturer: string | null;
  brand: string | null;
  model: string | null;
  marketName: string | null;
  device: string | null;
  androidVersion: string | null;
  sdk: string | null;
  miuiVersion: string | null;
  hyperosVersion: string | null;
  buildIncremental: string | null;
  region: string | null;
  abi: string | null;
  screen: Size | null;
  screenOverride: Size | null;
  density: number | null;
  densityOverride: number | null;
  themeManagerVersion: string | null;
  themeManagerInstalled: boolean;
  fetchedAtMs: number;
}

export interface ScreenshotInfo {
  id: number;
  serial: string;
  model: string | null;
  atMs: number;
  width: number | null;
  height: number | null;
  bytes: number;
}

export interface AdbLogEntry {
  id: number;
  atMs: number;
  command: string;
  code: number | null;
  durationMs: number;
  ok: boolean;
  summary: string;
}

export interface PushResult {
  remotePath: string;
  bytes: number;
  verified: boolean;
  durationMs: number;
}

export interface SendResult {
  push: PushResult;
  packageEntries: number;
}

/** Theme Manager metadata and preview references already present on a device. */
export interface CachedDeviceTheme {
  localId: string;
  onlineId: string | null;
  productId: string | null;
  title: string;
  author: string | null;
  designer: string | null;
  description: string | null;
  version: string | null;
  sizeBytes: number | null;
  updatedTimeMs: number | null;
  components: string[];
  hasPreview: boolean;
}

// ----- Online theme store -----

export type ProductKind = 'theme' | 'icon' | 'font' | 'wallpaper' | 'ringtone';

/** A theme part the store can list themes by (themes only). */
export type StorePart = 'lockscreen' | 'statusBar' | 'homeScreen' | 'clock' | 'contacts' | 'messages' | 'bootAnimation' | 'aod';

export type StoreQuery =
  | { kind: 'home'; product?: ProductKind; part?: StorePart }
  | { kind: 'categories' }
  | { kind: 'page'; id: string }
  | { kind: 'subject'; id: string }
  | { kind: 'search'; keywords: string; product?: ProductKind; part?: StorePart };

export type MediaTarget = 'homeWallpaper' | 'lockWallpaper' | 'ringtone' | 'notification' | 'alarm';

export interface StoreProduct {
  moduleId: string;
  productId: string | null;
  kind: ProductKind;
  name: string;
  imageUrl: string | null;
  secondImageUrl: string | null;
  /** Animated preview (GIF) for themes that have one. */
  gifUrl?: string | null;
  /** From a part listing: the cover shows that part. */
  part?: StorePart;
  priceCents: number;
  currency: string | null;
  sizeBytes: number | null;
  tags: string[];
}

export interface StoreLink {
  title: string | null;
  pageId: string | null;
  moduleId: string | null;
  imageUrl: string | null;
  icon: boolean;
}

export interface StoreSection {
  id: string | null;
  title: string | null;
  subtitle: string | null;
  subjectId: string | null;
  products: StoreProduct[];
  links: StoreLink[];
}

export interface StorePage {
  title: string | null;
  hasMore: boolean;
  nextStart: number;
  sections: StoreSection[];
  fetchedAtMs: number;
  durationMs: number;
}

export interface ThemeDetail {
  moduleId: string;
  productId: string | null;
  kind: ProductKind;
  name: string;
  designer: string | null;
  author: string | null;
  designerIcon: string | null;
  designerThemes: number | null;
  description: string | null;
  tags: string[];
  cover: string | null;
  screenshots: string[];
  sizeBytes: number | null;
  version: string | null;
  uiVersion: number | null;
  /** Icon packs: how many app icons it draws. */
  iconCount?: number | null;
  downloads: number | null;
  score: number | null;
  priceCents: number;
  currency: string | null;
  bought: boolean;
  priceKnown: boolean;
  free: boolean;
  audioUrl: string | null;
  webUrl: string;
}

export interface DownloadedTheme {
  moduleId: string;
  productId: string | null;
  kind: ProductKind;
  name: string;
  designer: string | null;
  cover: string | null;
  path: string;
  sizeBytes: number;
  sha1: string;
  downloadedAtMs: number;
}

export interface DownloadProgress {
  moduleId: string;
  received: number;
  total: number;
}

// ----- Find and replace -----

export interface SearchOptions {
  query: string;
  regex: boolean;
  caseSensitive: boolean;
  wholeWord: boolean;
  include: string;
}

export interface SearchMatch {
  line: number;
  column: number;
  length: number;
  offset: number;
  preview: string;
  previewStart: number;
}

export interface SearchFile {
  path: string;
  rev: number;
  matches: SearchMatch[];
}

export interface SearchResult {
  files: SearchFile[];
  total: number;
  truncated: boolean;
  searchedFiles: number;
}

export interface ReplaceTarget {
  path: string;
  rev: number;
  offsets?: number[] | null;
}

export interface ReplaceResult {
  files: string[];
  replacements: number;
  invalidXml: string[];
  stale: string[];
}

// ----- Nine-patch -----

export interface NinePatch {
  kind: 'compiled' | 'source' | 'none';
  width: number;
  height: number;
  xDivs: [number, number][];
  yDivs: [number, number][];
  padding: [number, number, number, number] | null;
  layoutBounds: boolean;
}

export interface NinePatchUpdate {
  xDivs: [number, number][];
  yDivs: [number, number][];
  padding: [number, number, number, number] | null;
}

// ----- Theme Manager on the phone -----

export interface ThemeManagerSupport {
  installed: boolean;
  version: string | null;
  canApply: boolean;
  twoStep: boolean;
  canOpenStore: boolean;
  rooted: boolean;
}

export interface KeepAppliedResult {
  running: boolean;
  bytes: number;
  steps: string[];
}

export interface PermanentApplyResult {
  mode: 'aodBlocker' | 'themeManagerAod' | 'aodFull';
  blockerVerified: boolean;
  steps: string[];
}

export interface AodRestoreResult {
  blockerRemoved: boolean;
  steps: string[];
}

export interface PrepareThemeManagerResult {
  changed: boolean;
  beforeVersion: string | null;
  support: ThemeManagerSupport;
  steps: string[];
}

/** An app opened in the stock resource browser. */
export interface StockInfo {
  package: string;
  name: string;
  version: string;
  path: string;
  /** Unpacked into a folder. */
  folder: boolean;
  /** Read from the phone and kept by this app. */
  kept: boolean;
}

/** A colour of an app in one mode. */
export interface StockShade {
  /** `#aarrggbb`; null when the app's own style decides it. */
  value: string | null;
  /** The colour it takes its value from. */
  from?: string;
  /** Names of the colours it switches between, for the states of a button. */
  states?: string[];
}

export interface StockColor {
  name: string;
  light: StockShade;
  /** Only when dark mode differs. */
  night?: StockShade;
}

export interface StockPicture {
  name: string;
  /** `drawn`: from an XML file, `plain`: one colour. */
  kind: 'bitmap' | 'nine' | 'drawn' | 'plain';
  /** Dark mode has one of its own. */
  night: boolean;
}

export interface StockList {
  colors: StockColor[];
  sizes: { name: string; value: string }[];
  pictures: StockPicture[];
}

export interface StockOpened {
  info: StockInfo;
  list: StockList;
}

/** An app found in a folder. */
export interface StockFound {
  path: string;
  package: string;
  file: string;
  bytes: number;
}

export interface StockDetails {
  picture: {
    /** Pixels of a theme picture that shows at the same size. */
    width: number | null;
    height: number | null;
    format: string;
    /** What it switches between or is put together from. */
    parts: string[];
    copies: boolean;
  } | null;
  /** The layouts, styles and drawings that use it, layouts first. */
  uses: { kind: string; name: string; via?: string }[];
}

/** An opened Android icon pack (.apk). */
export interface IconPackInfo {
  name: string;
  package: string;
  icons: number;
  /** Packages of the apps it covers. */
  apps: string[];
}

export type IconShape = 'squircle' | 'circle' | 'rounded' | 'square';

/** How imported icons are restyled; null keeps the pack's own look. Colours are #rrggbb. */
export interface IconPackStyle {
  tint: string | null;
  background: { shape: IconShape; color: string; scale: number } | null;
}

/** What a pack puts around icons it does not have, as PNG files of a theme. */
export interface IconPackLook {
  /** Plates; a launcher takes one of them for every app, a theme has one. */
  patterns: number[][];
  mask: number[] | null;
  border: number[] | null;
  /** Size of the app's icon on the plate. */
  scale: number;
}

/** Use the pack's look for apps without an icon. */
export interface LookChoice {
  pattern: number;
  configPath: string;
  config: string;
}

/** The icon an app (`.apk`) brings along. */
export interface AppIcon {
  name: string;
  package: string;
  png: number[];
  layered: boolean;
}

export interface IconPackImport {
  snapshot: ProjectSnapshot;
  result: BulkResult;
  /** Icons in a format the app cannot draw. */
  failed: string[];
}

export interface DeviceApp {
  label: string;
  package: string;
  system: boolean;
}

export interface TryOnResult {
  localId: string;
  parts: string[];
  bytes: number;
  applied: boolean;
  steps: string[];
}

export interface LicencePart {
  code: string;
  sha1: string;
  status: 'free' | 'licensed' | 'missing';
}

export interface LicenceReport {
  parts: LicencePart[];
  licensed: number;
  free: number;
  missing: number;
}

export interface LicenseOutcome {
  moduleId: string;
  name: string;
  ok: boolean;
  message: string;
}

export interface ThemeCompatibility {
  deviceFormat: number | null;
  themeUiVersion: number | null;
  themeAdapter: string | null;
  supported: boolean;
  detail: string;
}

export interface RootApplyResult {
  applied: boolean;
  backup: string | null;
  parts: string[];
  /** Parts that did not land on the phone. */
  failed: string[];
  /** Previous theme parts removed because this theme does not have them. */
  removed: string[];
  /** Icons, fonts or app styles changed: they show after a restart. */
  needsReboot: boolean;
  steps: string[];
}

export interface ThemeBackup {
  path: string;
  name: string;
  bytes: number;
  modifiedMs: number;
}

export interface ApplyResult {
  remotePath: string;
  bytes: number;
  steps: string[];
}

export interface MirrorStatus {
  available: boolean;
  running: boolean;
  serial: string | null;
  startedMs: number | null;
  version: string | null;
}

// ----- AI assistant -----

export interface AiProviderView {
  baseUrl: string;
  model: string;
  hasKey: boolean;
}

export interface AiSettings {
  active: string;
  providers: Record<string, AiProviderView>;
  autoApply: boolean;
}

export interface AiSettingsPatch {
  active?: string;
  autoApply?: boolean;
  provider?: { id: string; baseUrl?: string; model?: string; apiKey?: string };
}

/** Claude Code or Codex on this PC. */
export interface AiCliStatus {
  /** Provider id. */
  id: string;
  installed: boolean;
  signedIn: boolean;
  message: string;
}

export interface AiProxyDetection {
  found: boolean;
  baseUrl: string | null;
  running: boolean;
  models: string[];
  message: string;
}

export interface AiToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface AiChatReply {
  content: string;
  reasoning: string;
  toolCalls: AiToolCall[];
  finishReason: string | null;
  model: string | null;
  /** Token counts, when the provider reports them. */
  usage: { input: number; output: number } | null;
  cancelled: boolean;
}

export interface AiStreamDelta {
  requestId: string;
  content: string | null;
  reasoning: string | null;
  tool: string | null;
}
