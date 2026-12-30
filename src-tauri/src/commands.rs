//! Tauri commands. Every command runs on a blocking worker thread so the
//! window stays responsive during large exports or slow device calls.

use crate::adb::{
    self, parse::DeviceEntry, Adb, AdbLocation, AdbLogEntry, Candidate, DeviceDetails, PushResult,
};
use crate::store::{self, DownloadProgress, DownloadedTheme, StorePage, StoreQuery, ThemeDetail};
use crate::error::{AppError, AppResult};
use crate::package::archive::{self, Limits, WriteEntry};
use crate::package::blob::BlobRef;
use crate::package::metadata::{self, FieldUpdate, LocalizedUpdate, MetadataView, DESCRIPTION_PATH};
use crate::package::ninepatch::{self, NinePatch, NinePatchUpdate};
use crate::package::paths;
use crate::project::history::History;
use crate::project::compose::{self, CompositionRequest};
use crate::project::snapshot::{snapshot, ProjectSnapshot};
use crate::project::search::{self, ReplaceResult, ReplaceTarget, SearchOptions, SearchResult};
use crate::project::{decode_text, BulkResult, ConvertResult, ConflictPolicy, CopyPlanItem, Credit, ExportData, ExportEntry, Project};
use crate::state::{lock, with_slot, AppState, Screenshot, ScreenshotInfo, MAX_ADB_LOG, MAX_SCREENSHOTS};
use crate::storage::{self, RecoveryInfo, Settings};
use crate::validation::{self, ValidationReport};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::collections::BTreeSet;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

pub const MAX_PACKAGE_BYTES: u64 = 1024 * 1024 * 1024;
pub const MAX_ASSET_BYTES: u64 = 256 * 1024 * 1024;
pub const MAX_TEXT_BYTES: usize = 24 * 1024 * 1024;
const MAX_LOCAL_IMAGE_BYTES: u64 = 64 * 1024 * 1024;
const MAX_LOCAL_IMAGE_PIXELS: usize = 64_000_000;
const MAX_TERMINAL_COMMAND_BYTES: usize = 16 * 1024;
static TERMINAL_CANCELLATION: std::sync::Mutex<Option<(String, Arc<AtomicBool>)>> =
    std::sync::Mutex::new(None);

static NEXT_SHOT_ID: AtomicU64 = AtomicU64::new(1);

pub(crate) async fn blocking<T, F>(app: AppHandle, f: F) -> AppResult<T>
where
    T: Send + 'static,
    F: FnOnce(&AppState, &AppHandle) -> AppResult<T> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        f(&state, &app)
    })
    .await
    .map_err(|e| AppError::new("internal", format!("Background task failed: {e}")))?
}

pub(crate) fn with_main<T>(state: &AppState, f: impl FnOnce(&mut Project) -> AppResult<T>) -> AppResult<T> {
    let mut guard = lock(&state.main);
    let project = guard.as_mut().ok_or_else(AppError::no_project)?;
    f(project)
}

/// Remembers by content that these project files came from `source` (for the proof of copyright).
pub(crate) fn remember_origin(state: &AppState, project: &Project, source: crate::provenance::Source, paths: &[String]) {
    let files: Vec<(&str, &[u8])> = paths
        .iter()
        .filter_map(|p| project.files.get(p).map(|b| (p.as_str(), b.data.as_slice())))
        .collect();
    crate::provenance::record(&state.paths.data, source, files);
}

/// The `author` (or `designer`) declared by a package.
fn declared_author(project: &Project) -> String {
    let meta = metadata::parse(project.text(DESCRIPTION_PATH).as_deref());
    ["author", "designer"]
        .iter()
        .find_map(|name| meta.fields.iter().find(|f| f.name == *name && f.attributes.is_empty()).map(|f| f.value.trim().to_string()))
        .filter(|v| !v.is_empty())
        .unwrap_or_default()
}

fn read_limited(path: &Path, limit: u64, what: &str) -> AppResult<Vec<u8>> {
    let meta = std::fs::metadata(path)
        .map_err(|e| AppError::io(format!("Could not read {}", path.display()), e))?;
    if !meta.is_file() {
        return Err(AppError::invalid(format!(
            "{} is not a file.",
            path.display()
        )));
    }
    if meta.len() > limit {
        return Err(AppError::new(
            "limit",
            format!(
                "{what} is larger than the {} MB limit.",
                limit / 1024 / 1024
            ),
        ));
    }
    std::fs::read(path).map_err(|e| AppError::io(format!("Could not read {}", path.display()), e))
}

fn file_name_of(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "package.mtz".into())
}

// ----- app & settings -------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub version: String,
    pub data_dir: String,
    pub backups_dir: String,
    pub screenshots_dir: String,
    pub recovery: Option<RecoveryInfo>,
    pub settings: Settings,
}

#[tauri::command]
pub async fn app_info(app: AppHandle) -> AppResult<AppInfo> {
    blocking(app, |state, app| {
        Ok(AppInfo {
            version: app.package_info().version.to_string(),
            data_dir: state.paths.data.to_string_lossy().into_owned(),
            backups_dir: state.paths.backups_dir().to_string_lossy().into_owned(),
            screenshots_dir: state.paths.screenshots_dir().to_string_lossy().into_owned(),
            recovery: storage::read_unsaved(&state.paths).map(|(info, _)| info),
            settings: lock(&state.settings).clone(),
        })
    })
    .await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsPatch {
    #[serde(default, with = "double_option")]
    pub adb_path: Option<Option<String>>,
    pub autosave_enabled: Option<bool>,
    pub autosave_interval_seconds: Option<u32>,
    pub backups_enabled: Option<bool>,
}

mod double_option {
    use serde::{Deserialize, Deserializer};
    pub fn deserialize<'de, D: Deserializer<'de>>(
        d: D,
    ) -> Result<Option<Option<String>>, D::Error> {
        Ok(Some(Option::deserialize(d)?))
    }
}

#[tauri::command]
pub async fn settings_update(app: AppHandle, patch: SettingsPatch) -> AppResult<Settings> {
    blocking(app, move |state, _| {
        let mut settings = lock(&state.settings);
        if let Some(adb_path) = patch.adb_path {
            settings.adb_path = adb_path.filter(|p| !p.trim().is_empty());
        }
        if let Some(v) = patch.autosave_enabled {
            settings.autosave_enabled = v;
        }
        if let Some(v) = patch.autosave_interval_seconds {
            settings.autosave_interval_seconds = v.clamp(15, 3600);
        }
        if let Some(v) = patch.backups_enabled {
            settings.backups_enabled = v;
        }
        storage::save_settings(&state.paths, &settings)?;
        Ok(settings.clone())
    })
    .await
}

#[tauri::command]
pub async fn recent_remove(app: AppHandle, path: String) -> AppResult<Settings> {
    blocking(app, move |state, _| {
        let mut settings = lock(&state.settings);
        settings.recent.retain(|r| r.path != path);
        storage::save_settings(&state.paths, &settings)?;
        Ok(settings.clone())
    })
    .await
}

// ----- project lifecycle ----------------------------------------------------

/// Puts a project in place of the open one, or closes it. The caller has already asked
/// about unsaved changes, so the recovery copy of the old one goes too.
fn replace_main(state: &AppState, project: Option<Project>) {
    // Held throughout: an autosave under way would bring the old copy back.
    let mut last = lock(&state.last_autosave);
    *lock(&state.main) = project;
    *last = None;
    storage::clear_recovery(&state.paths);
}

/// Drops the recovery copy of the open project, which stays open.
fn forget_autosave(state: &AppState) {
    let mut last = lock(&state.last_autosave);
    *last = None;
    storage::clear_recovery(&state.paths);
}

#[tauri::command]
pub async fn project_new(app: AppHandle, title: String) -> AppResult<ProjectSnapshot> {
    blocking(app, move |state, _| {
        let title = if title.trim().is_empty() {
            "My Theme".to_string()
        } else {
            title.trim().to_string()
        };
        let project = Project::new_empty(&title);
        let snap = snapshot(&project, "main");
        replace_main(state, Some(project));
        Ok(snap)
    })
    .await
}

#[tauri::command]
pub async fn project_open(app: AppHandle, path: String) -> AppResult<ProjectSnapshot> {
    blocking(app, move |state, _| {
        let path = PathBuf::from(path);
        let data = read_limited(&path, MAX_PACKAGE_BYTES, "The package")?;
        let project = Project::from_bytes(
            &data,
            &file_name_of(&path),
            Some(path.clone()),
            Limits::default(),
        )?;
        let snap = snapshot(&project, "main");
        replace_main(state, Some(project));
        let mut settings = lock(&state.settings);
        storage::push_recent(&mut settings, &path);
        let _ = storage::save_settings(&state.paths, &settings);
        Ok(snap)
    })
    .await
}

#[tauri::command]
pub async fn project_snapshot(app: AppHandle) -> AppResult<Option<ProjectSnapshot>> {
    blocking(app, |state, _| {
        Ok(lock(&state.main).as_ref().map(|p| snapshot(p, "main")))
    })
    .await
}

/// Close the project. The caller has already confirmed discarding changes,
/// so the recovery copy is removed too.
#[tauri::command]
pub async fn project_close(app: AppHandle) -> AppResult<()> {
    blocking(app, |state, _| {
        replace_main(state, None);
        Ok(())
    })
    .await
}

// ----- file content ---------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextFile {
    pub path: String,
    pub text: String,
    pub lossy: bool,
    pub bom: bool,
    pub rev: u64,
}

#[tauri::command]
pub async fn file_text(app: AppHandle, slot: Option<String>, path: String) -> AppResult<TextFile> {
    blocking(app, move |state, _| {
        let blob = with_slot(state, slot.as_deref().unwrap_or("main"), |project| {
            project
                .ok_or_else(AppError::no_project)?
                .files
                .get(&path)
                .cloned()
                .ok_or_else(|| AppError::not_found(format!("`{path}` is not in the package.")))
        })?;
        if blob.data.len() > MAX_TEXT_BYTES {
            return Err(AppError::new(
                "limit",
                "This file is too large to edit as text.",
            ));
        }
        let (text, lossy, bom) = decode_text(&blob.data);
        Ok(TextFile {
            path,
            text,
            lossy,
            bom,
            rev: blob.rev,
        })
    })
    .await
}

#[tauri::command]
pub async fn file_write_text(
    app: AppHandle,
    path: String,
    text: String,
    allow_invalid_xml: bool,
) -> AppResult<ProjectSnapshot> {
    blocking(app, move |state, _| {
        with_main(state, |project| {
            let ext = paths::extension(&path);
            if (ext == "xml" || ext == "maml") && !allow_invalid_xml {
                metadata::check_well_formed(&text).map_err(|e| {
                    AppError::new("xml_invalid", format!("The XML is not well-formed: {e}"))
                })?;
            }
            let bom = project
                .files
                .get(&path)
                .is_some_and(|b| b.data.starts_with(b"\xEF\xBB\xBF"));
            let mut bytes = Vec::with_capacity(text.len() + 3);
            if bom && !text.starts_with('\u{feff}') {
                bytes.extend_from_slice(b"\xEF\xBB\xBF");
            }
            bytes.extend_from_slice(text.as_bytes());
            project.put_file(&path, bytes, &format!("Edit {}", paths::file_name(&path)))?;
            Ok(snapshot(project, "main"))
        })
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BulkResponse {
    pub snapshot: ProjectSnapshot,
    pub result: BulkResult,
}

/// Add files from disk into `folder` (a project folder such as `wallpaper`,
/// `icons!/res/drawable-xxhdpi`, or `""` for the root).
#[tauri::command]
pub async fn files_import(
    app: AppHandle,
    sources: Vec<String>,
    folder: String,
    policy: ConflictPolicy,
    names: Option<Vec<String>>,
) -> AppResult<BulkResponse> {
    blocking(app, move |state, _| {
        let mut items = Vec::new();
        for (index, source) in sources.iter().enumerate() {
            let path = PathBuf::from(source);
            if path.is_dir() {
                return Err(AppError::invalid(format!(
                    "{} is a folder; select files instead.",
                    path.display()
                )));
            }
            // Optional target names (e.g. `<package>.png` for app icons).
            let name = names.as_ref().and_then(|n| n.get(index).cloned()).unwrap_or_else(|| file_name_of(&path));
            paths::validate_name(&name)
                .map_err(|issue| AppError::invalid(format!("`{name}`: {}", issue.describe())))?;
            let data = read_limited(&path, MAX_ASSET_BYTES, &name)?;
            items.push((paths::join(&folder, &name), data));
        }
        with_main(state, |project| {
            let label = if items.len() == 1 {
                format!("Add {}", paths::file_name(&items[0].0))
            } else {
                format!("Add {} files", items.len())
            };
            let result = project.bring_in(items, policy, &label, None)?;
            Ok(BulkResponse {
                snapshot: snapshot(project, "main"),
                result,
            })
        })
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalImageEntry {
    pub path: String,
    pub name: String,
    pub bytes: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalImageListing {
    pub folder: String,
    pub images: Vec<LocalImageEntry>,
    pub truncated: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalImageData {
    pub data: Vec<u8>,
    pub width: u32,
    pub height: u32,
}

fn is_supported_local_image(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|ext| ext.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase()
            .as_str(),
        "jpg" | "jpeg" | "png" | "webp" | "gif" | "bmp"
    )
}

/// List image files directly inside a user-specified local folder.
#[tauri::command]
pub async fn local_images_list(app: AppHandle, folder: String) -> AppResult<LocalImageListing> {
    blocking(app, move |_, _| {
        let folder = PathBuf::from(folder)
            .canonicalize()
            .map_err(|e| AppError::io("Could not open the image folder", e))?;
        if !folder.is_dir() {
            return Err(AppError::invalid(format!(
                "{} is not a folder.",
                folder.display()
            )));
        }
        let mut images = Vec::new();
        for entry in std::fs::read_dir(&folder)
            .map_err(|e| AppError::io(format!("Could not list {}", folder.display()), e))?
        {
            let entry = entry.map_err(|e| AppError::io("Could not read an image folder entry", e))?;
            if !entry
                .file_type()
                .map_err(|e| AppError::io("Could not inspect an image folder entry", e))?
                .is_file()
                || !is_supported_local_image(&entry.path())
            {
                continue;
            }
            let metadata = entry
                .metadata()
                .map_err(|e| AppError::io("Could not inspect an image file", e))?;
            images.push(LocalImageEntry {
                path: entry.path().to_string_lossy().into_owned(),
                name: file_name_of(&entry.path()),
                bytes: metadata.len(),
            });
        }
        images.sort_by_key(|image| image.name.to_ascii_lowercase());
        let truncated = images.len() > 100;
        images.truncate(100);
        Ok(LocalImageListing {
            folder: folder.to_string_lossy().into_owned(),
            images,
            truncated,
        })
    })
    .await
}

/// Read a local raster image for processing inside the desktop app.
#[tauri::command]
pub async fn local_image_read(app: AppHandle, path: String) -> AppResult<LocalImageData> {
    blocking(app, move |_, _| {
        let path = PathBuf::from(path)
            .canonicalize()
            .map_err(|e| AppError::io("Could not open the image", e))?;
        if !is_supported_local_image(&path) {
            return Err(AppError::invalid(
                "Choose a JPG, PNG, WEBP, GIF, or BMP image.",
            ));
        }
        let data = read_limited(&path, MAX_LOCAL_IMAGE_BYTES, &file_name_of(&path))?;
        let size = imagesize::blob_size(&data)
            .map_err(|e| AppError::invalid(format!("Could not read image dimensions: {e}")))?;
        let width = u32::try_from(size.width)
            .map_err(|_| AppError::invalid("The image width is too large to process."))?;
        let height = u32::try_from(size.height)
            .map_err(|_| AppError::invalid("The image height is too large to process."))?;
        if width > 32_767
            || height > 32_767
            || size.width.saturating_mul(size.height) > MAX_LOCAL_IMAGE_PIXELS
        {
            return Err(AppError::invalid(format!(
                "The picture is {width}×{height}. The app opens pictures of up to 64 megapixels, so make it smaller first."
            )));
        }
        Ok(LocalImageData { data, width, height })
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalResult {
    pub exit_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub duration_ms: u64,
    pub truncated: bool,
}

/// Run a local shell command in a user-selected working directory.
#[tauri::command]
pub async fn terminal_run(
    app: AppHandle,
    run_id: String,
    command: String,
    working_directory: String,
    timeout_seconds: Option<u64>,
) -> AppResult<TerminalResult> {
    let command = command.trim().to_string();
    if command.is_empty() {
        return Err(AppError::invalid("Enter a terminal command."));
    }
    if command.len() > MAX_TERMINAL_COMMAND_BYTES {
        return Err(AppError::invalid("The terminal command is too long (maximum 16 KB)."));
    }
    if run_id.is_empty() || run_id.len() > 80 {
        return Err(AppError::invalid("The terminal run id is invalid."));
    }
    let timeout_seconds = timeout_seconds.unwrap_or(60);
    if !(1..=300).contains(&timeout_seconds) {
        return Err(AppError::invalid("Terminal timeout must be between 1 and 300 seconds."));
    }
    let directory = PathBuf::from(working_directory)
        .canonicalize()
        .map_err(|e| AppError::io("Could not open the terminal working directory", e))?;
    if !directory.is_dir() {
        return Err(AppError::invalid(format!(
            "{} is not a folder.",
            directory.display()
        )));
    }

    let cancellation = Arc::new(AtomicBool::new(false));
    {
        let mut active = TERMINAL_CANCELLATION.lock().unwrap_or_else(|e| e.into_inner());
        if active.is_some() {
            return Err(AppError::conflict("A terminal command is already running."));
        }
        *active = Some((run_id.clone(), cancellation.clone()));
    }

    let timeout = Duration::from_secs(timeout_seconds);
    let process_cancel = cancellation.clone();
    let result = blocking(app, move |_, _| {
        match crate::adb::runner::run_shell(&command, &directory, timeout, Some(process_cancel)) {
            Ok(output) => Ok(TerminalResult {
                exit_code: output.code,
                stdout: output.stdout_text(),
                stderr: output.stderr_text(),
                duration_ms: output.duration.as_millis().min(u64::MAX as u128) as u64,
                truncated: output.truncated,
            }),
            Err(crate::adb::runner::RunError::Timeout) => Err(AppError::new(
                "terminal_timeout",
                format!("The terminal command timed out after {timeout_seconds} seconds."),
            )),
            Err(crate::adb::runner::RunError::Cancelled) => {
                Err(AppError::new("cancelled", "The terminal command was stopped."))
            }
            Err(error) => Err(AppError::new("terminal", error.to_string())),
        }
    })
    .await;

    let mut active = TERMINAL_CANCELLATION.lock().unwrap_or_else(|e| e.into_inner());
    if active.as_ref().is_some_and(|(id, _)| id == &run_id) {
        *active = None;
    }
    result
}

#[tauri::command]
pub fn terminal_cancel(run_id: String) -> bool {
    let active = TERMINAL_CANCELLATION.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((id, cancellation)) = active.as_ref() {
        if id == &run_id {
            cancellation.store(true, Ordering::Relaxed);
            return true;
        }
    }
    false
}

/// A file produced inside the app (a cropped wallpaper, a generated icon).
#[derive(Serialize, Deserialize)]
pub struct GeneratedFile {
    pub path: String,
    pub data: Vec<u8>,
    /// Stretch areas to store in a PNG (a `.9.png`).
    #[serde(default, skip_serializing)]
    pub nine: Option<NinePatchUpdate>,
}

/// Write files generated in the app into the project as one undoable change,
/// replacing whatever is at those paths. `remove` takes files out in the same
/// step, such as an older picture the new one stands in for.
#[tauri::command]
pub async fn files_write(
    app: AppHandle,
    files: Vec<GeneratedFile>,
    label: String,
    remove: Option<Vec<String>>,
) -> AppResult<BulkResponse> {
    blocking(app, move |state, _| {
        let mut items = Vec::with_capacity(files.len());
        for file in files {
            let name = paths::file_name(&file.path).to_string();
            paths::validate_name(&name)
                .map_err(|issue| AppError::invalid(format!("`{name}`: {}", issue.describe())))?;
            if file.data.is_empty() || file.data.len() as u64 > MAX_ASSET_BYTES {
                return Err(AppError::invalid(format!("`{name}` is empty or too large.")));
            }
            let data = match &file.nine {
                Some(nine) => ninepatch::write(&file.data, nine)?,
                None => file.data,
            };
            items.push((file.path, data));
        }
        let remove = remove.unwrap_or_default();
        if items.is_empty() && remove.is_empty() {
            return Err(AppError::invalid("Nothing to write."));
        }
        with_main(state, |project| {
            let result = project.write_generated(items, &remove, &label, None)?;
            Ok(BulkResponse {
                snapshot: snapshot(project, "main"),
                result,
            })
        })
    })
    .await
}

#[tauri::command]
pub async fn file_replace(
    app: AppHandle,
    path: String,
    source: String,
) -> AppResult<ProjectSnapshot> {
    blocking(app, move |state, _| {
        let data = read_limited(Path::new(&source), MAX_ASSET_BYTES, "The replacement file")?;
        with_main(state, |project| {
            project.replace_file(&path, data, &format!("Replace {}", paths::file_name(&path)))?;
            Ok(snapshot(project, "main"))
        })
    })
    .await
}

#[tauri::command]
pub async fn files_delete(app: AppHandle, paths: Vec<String>) -> AppResult<ProjectSnapshot> {
    blocking(app, move |state, _| {
        with_main(state, |project| {
            project.delete(&paths)?;
            Ok(snapshot(project, "main"))
        })
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PathsResponse {
    pub snapshot: ProjectSnapshot,
    pub paths: Vec<String>,
}

#[tauri::command]
pub async fn file_rename(
    app: AppHandle,
    path: String,
    new_name: String,
) -> AppResult<PathsResponse> {
    blocking(app, move |state, _| {
        with_main(state, |project| {
            let new_path = project.rename(&path, new_name.trim())?;
            Ok(PathsResponse {
                snapshot: snapshot(project, "main"),
                paths: vec![new_path],
            })
        })
    })
    .await
}

#[tauri::command]
pub async fn files_move(
    app: AppHandle,
    paths: Vec<String>,
    folder: String,
) -> AppResult<PathsResponse> {
    blocking(app, move |state, _| {
        with_main(state, |project| {
            let moved = project.move_to_folder(&paths, &folder)?;
            Ok(PathsResponse {
                snapshot: snapshot(project, "main"),
                paths: moved,
            })
        })
    })
    .await
}

#[tauri::command]
pub async fn files_duplicate(app: AppHandle, paths: Vec<String>) -> AppResult<PathsResponse> {
    blocking(app, move |state, _| {
        with_main(state, |project| {
            let created = project.duplicate(&paths)?;
            Ok(PathsResponse {
                snapshot: snapshot(project, "main"),
                paths: created,
            })
        })
    })
    .await
}

/// Write one package file to disk (export a single resource).
#[tauri::command]
pub async fn file_extract(
    app: AppHandle,
    slot: Option<String>,
    path: String,
    destination: String,
) -> AppResult<()> {
    blocking(app, move |state, _| {
        let data =
            {
                let guard = if slot.as_deref() == Some("ref") {
                    lock(&state.reference)
                } else {
                    lock(&state.main)
                };
                let project = guard.as_ref().ok_or_else(AppError::no_project)?;
                project.files.get(&path).cloned().ok_or_else(|| {
                    AppError::not_found(format!("`{path}` is not in the package."))
                })?
            };
        storage::atomic_write(Path::new(&destination), &data.data)
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FilesExtractResult {
    pub paths: Vec<String>,
    pub files: usize,
    pub bytes: u64,
}

/// Extract selected package files/folders to a local directory. Empty paths means the whole package.
#[tauri::command]
pub async fn files_extract(
    app: AppHandle,
    paths: Vec<String>,
    destination: String,
    slot: Option<String>,
) -> AppResult<FilesExtractResult> {
    if paths.len() > 5000 {
        return Err(AppError::invalid("Select at most 5,000 files or folders to export at once."));
    }
    let destination = PathBuf::from(destination);
    if !destination.is_absolute() {
        return Err(AppError::invalid("Choose an absolute destination folder."));
    }

    blocking(app, move |state, _| {
        let entries: Vec<(String, BlobRef)> = {
            let guard = if slot.as_deref() == Some("ref") {
                lock(&state.reference)
            } else {
                lock(&state.main)
            };
            let project = guard.as_ref().ok_or_else(AppError::no_project)?;
            let mut selected_files = Vec::new();
            if paths.is_empty() {
                selected_files.extend(project.files.keys().cloned());
            } else {
                for selection in &paths {
                    if selection.is_empty() {
                        selected_files.extend(project.files.keys().cloned());
                        continue;
                    }
                    if project.files.contains_key(selection) {
                        selected_files.push(selection.clone());
                        continue;
                    }
                    let prefix = if project.containers.contains_key(selection) {
                        format!("{selection}!/")
                    } else if selection.ends_with('/') {
                        selection.clone()
                    } else {
                        format!("{selection}/")
                    };
                    let matches: Vec<String> = project.files.keys().filter(|path| path.starts_with(&prefix)).cloned().collect();
                    if matches.is_empty() {
                        return Err(AppError::not_found(format!("`{selection}` is not a file or folder in the package.")));
                    }
                    selected_files.extend(matches);
                }
            }
            selected_files.sort();
            selected_files.dedup();
            if selected_files.is_empty() {
                return Err(AppError::invalid("There are no files to export."));
            }
            selected_files.into_iter().map(|path| {
                let blob = project.files.get(&path).cloned().ok_or_else(|| AppError::not_found(format!("`{path}` is not in the package.")))?;
                Ok((path, blob))
            }).collect::<AppResult<Vec<_>>>()?
        };

        let root = destination.canonicalize().map_err(|e| AppError::io("Could not open the export folder", e))?;
        if !root.is_dir() {
            return Err(AppError::invalid(format!("{} is not a folder.", root.display())));
        }

        let mut planned = Vec::with_capacity(entries.len());
        let mut output_keys = BTreeSet::new();
        for (source, blob) in entries {
            let relative = PathBuf::from(source.replace(paths::NESTED_SEP, "/"));
            if relative.is_absolute() || relative.components().any(|part| matches!(part, std::path::Component::CurDir | std::path::Component::ParentDir | std::path::Component::RootDir | std::path::Component::Prefix(_))) {
                return Err(AppError::invalid("A package path could not be safely exported."));
            }
            let output_key = relative.to_string_lossy().replace('\\', "/").to_lowercase();
            if !output_keys.insert(output_key.clone()) {
                return Err(AppError::invalid(format!("Multiple package paths map to the same output path: {output_key}")));
            }
            planned.push((source, relative, blob));
        }
        for (_, relative, _) in &planned {
            let mut parent = relative.parent();
            while let Some(path) = parent {
                if output_keys.contains(&path.to_string_lossy().replace('\\', "/").to_lowercase()) {
                    return Err(AppError::invalid("The selected files contain a file/folder name conflict."));
                }
                parent = path.parent();
            }
        }

        // Prepare and validate all output folders before writing any files. Resolve
        // one segment at a time so a symlink inside the destination cannot escape it.
        let mut targets = Vec::with_capacity(planned.len());
        for (_, relative, _) in &planned {
            let mut canonical_parent = root.clone();
            if let Some(parent) = relative.parent() {
                for component in parent.components() {
                    let std::path::Component::Normal(name) = component else {
                        return Err(AppError::invalid("A package path could not be safely exported."));
                    };
                    let next = canonical_parent.join(name);
                    match std::fs::create_dir(&next) {
                        Ok(()) => {}
                        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
                        Err(error) => return Err(AppError::io(format!("Could not create {}", next.display()), error)),
                    }
                    canonical_parent = next.canonicalize().map_err(|e| AppError::io("Could not resolve an export folder", e))?;
                    if !canonical_parent.starts_with(&root) || !canonical_parent.is_dir() {
                        return Err(AppError::invalid("An export path points outside the chosen destination folder."));
                    }
                }
            }
            let name = relative.file_name().ok_or_else(|| AppError::invalid("A package path has no file name."))?;
            let target = canonical_parent.join(name);
            if target.is_dir() {
                return Err(AppError::invalid(format!("{} is a folder and cannot be replaced by an exported file.", target.display())));
            }
            targets.push(target);
        }

        let mut written = Vec::with_capacity(planned.len());
        let mut bytes = 0u64;
        for ((_, _, blob), target) in planned.iter().zip(targets) {
            storage::atomic_write(&target, &blob.data)?;
            bytes = bytes.saturating_add(blob.data.len() as u64);
            written.push(target.to_string_lossy().into_owned());
        }
        Ok(FilesExtractResult { files: written.len(), paths: written, bytes })
    })
    .await
}

#[tauri::command]
pub async fn container_create(app: AppHandle, name: String) -> AppResult<ProjectSnapshot> {
    blocking(app, move |state, _| {
        with_main(state, |project| {
            project.create_container(name.trim())?;
            Ok(snapshot(project, "main"))
        })
    })
    .await
}

#[tauri::command]
pub async fn folder_pack(app: AppHandle, folder: String) -> AppResult<ProjectSnapshot> {
    blocking(app, move |state, _| {
        with_main(state, |project| {
            project.pack_folder(&folder)?;
            Ok(snapshot(project, "main"))
        })
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertResponse {
    pub snapshot: ProjectSnapshot,
    pub result: ConvertResult,
}

/// Re-encode images so their content matches their file extension.
#[tauri::command]
pub async fn images_convert(app: AppHandle, paths: Vec<String>) -> AppResult<ConvertResponse> {
    blocking(app, move |state, _| {
        with_main(state, |project| {
            let result = project.convert_images(&paths)?;
            Ok(ConvertResponse { snapshot: snapshot(project, "main"), result })
        })
    })
    .await
}

// ----- metadata ---------------------------------------------------------------

#[tauri::command]
pub async fn metadata_get(app: AppHandle, slot: Option<String>) -> AppResult<MetadataView> {
    blocking(app, move |state, _| {
        let guard = if slot.as_deref() == Some("ref") {
            lock(&state.reference)
        } else {
            lock(&state.main)
        };
        let project = guard.as_ref().ok_or_else(AppError::no_project)?;
        Ok(metadata::parse(project.text(DESCRIPTION_PATH).as_deref()))
    })
    .await
}

#[tauri::command]
pub async fn metadata_update(
    app: AppHandle,
    fields: Vec<FieldUpdate>,
    localized: Option<Vec<LocalizedUpdate>>,
    label: Option<String>,
    root: Option<String>,
) -> AppResult<ProjectSnapshot> {
    blocking(app, move |state, _| {
        with_main(state, |project| {
            let current = project.text(DESCRIPTION_PATH);
            // Texts per language that only repeated a field change with it; the ones asked for come last.
            let mut texts = current.as_deref().map(|xml| metadata::copies_to_update(xml, &fields)).unwrap_or_default();
            texts.extend(localized.unwrap_or_default());
            let mut updated = metadata::update(current.as_deref(), &fields)?;
            if !texts.is_empty() {
                updated = metadata::update_localized(&updated, &texts)?;
            }
            if let Some(root) = root {
                updated = metadata::set_root(&updated, &root)?;
            }
            let label = label.unwrap_or_else(|| match fields.as_slice() {
                [one] => format!("Edit {}", one.name),
                _ => "Edit theme details".to_string(),
            });
            project.put_file(DESCRIPTION_PATH, updated.into_bytes(), &label)?;
            Ok(snapshot(project, "main"))
        })
    })
    .await
}

// ----- history ----------------------------------------------------------------

#[tauri::command]
pub async fn history_undo(app: AppHandle) -> AppResult<ProjectSnapshot> {
    blocking(app, |state, _| {
        with_main(state, |project| {
            project.undo()?;
            Ok(snapshot(project, "main"))
        })
    })
    .await
}

#[tauri::command]
pub async fn history_redo(app: AppHandle) -> AppResult<ProjectSnapshot> {
    blocking(app, |state, _| {
        with_main(state, |project| {
            project.redo()?;
            Ok(snapshot(project, "main"))
        })
    })
    .await
}

#[tauri::command]
pub async fn history_goto(app: AppHandle, id: Option<u64>) -> AppResult<ProjectSnapshot> {
    blocking(app, move |state, _| {
        with_main(state, |project| {
            project.goto(id)?;
            Ok(snapshot(project, "main"))
        })
    })
    .await
}

// ----- save / export ------------------------------------------------------------

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportProgress {
    pub stage: &'static str,
    pub done: usize,
    pub total: usize,
}

struct Built {
    data: Vec<u8>,
    entries: usize,
    top: Option<u64>,
    name: String,
    source_path: Option<PathBuf>,
}

/// Staged packages sent through Theme Manager normally keep their declared
/// `uiVersion`, which makes Theme Manager skip parts that require a newer
/// format. Force apply raises only the staged copy's `uiVersion` so every
/// part is copied; the open project and its file are untouched.
///
/// The target is the newest format the phone renders (HyperOS 3 = 17), which
/// unlocks the same parts as an arbitrarily large value without claiming a
/// format no build knows. 999 is only used when the phone does not report one.
const FORCE_UI_VERSION_FALLBACK: u32 = 999;

fn force_ui_version_for(adb: &Adb, serial: &str) -> u32 {
    adb.theme_format(serial).map(|format| format / 10).filter(|&v| v > 0).unwrap_or(FORCE_UI_VERSION_FALLBACK)
}

fn build_package(state: &AppState, app: Option<&AppHandle>) -> AppResult<Built> {
    build_package_with_ui_version(state, app, None)
}

/// The open project as verified .mtz bytes, with its name (for uploads).
pub(crate) fn build_package_bytes(state: &AppState, app: &AppHandle) -> AppResult<(Vec<u8>, String)> {
    let built = build_package(state, Some(app))?;
    Ok((built.data, built.name))
}

fn force_ui_version_in_entries(entries: &mut [ExportEntry], ui_version: u32) -> AppResult<()> {
    let description = entries
        .iter_mut()
        .find(|entry| entry.path == DESCRIPTION_PATH)
        .ok_or_else(|| AppError::invalid("The package has no description.xml; add one before forcing the apply."))?;
    let (xml, lossy, _) = decode_text(description.bytes());
    if lossy {
        return Err(AppError::invalid("description.xml is not valid UTF-8."));
    }
    // Raise only: a theme that already declares a newer format keeps it.
    let declared = metadata::parse(Some(&xml))
        .fields
        .iter()
        .find(|f| f.name == "uiVersion")
        .and_then(|f| f.value.trim().parse::<u32>().ok());
    if declared.is_some_and(|v| v >= ui_version) {
        return Ok(());
    }
    let updated = metadata::update(
        Some(&xml),
        &[FieldUpdate { name: "uiVersion".into(), value: ui_version.to_string() }],
    )?;
    description.data = ExportData::Owned(updated.into_bytes());
    Ok(())
}

fn build_package_with_ui_version(state: &AppState, app: Option<&AppHandle>, force_ui_version: Option<u32>) -> AppResult<Built> {
    let emit = |stage: &'static str, done: usize, total: usize| {
        if let Some(app) = app {
            let _ = app.emit("export-progress", ExportProgress { stage, done, total });
        }
    };
    emit("collect", 0, 1);
    let (source, top, name, source_path) = with_main(state, |project| {
        Ok((
            project.export_source(),
            project.history.top(),
            project.name.clone(),
            project.source_path.clone(),
        ))
    })?;
    let mut entries = source.export_entries()?;
    if let Some(ui_version) = force_ui_version {
        force_ui_version_in_entries(&mut entries, ui_version)?;
    }
    let write: Vec<WriteEntry> = entries
        .iter()
        .map(|e| WriteEntry {
            path: &e.path,
            data: e.bytes(),
            compression: e.compression,
        })
        .collect();
    let total = write.len();
    let step = (total / 50).max(1);
    let cursor = archive::write_zip(std::io::Cursor::new(Vec::new()), &write, |done, total| {
        if done % step == 0 || done == total {
            emit("write", done, total);
        }
    })?;
    let data = cursor.into_inner();
    emit("verify", total, total);
    archive::verify_zip(&data, &write)?;
    Ok(Built {
        data,
        entries: total,
        top,
        name,
        source_path,
    })
}

#[derive(Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum SaveMode {
    Save,
    SaveAs,
    Copy,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveResult {
    pub snapshot: ProjectSnapshot,
    pub path: String,
    pub bytes: usize,
    pub entries: usize,
    pub backup_path: Option<String>,
    pub verified: bool,
    pub duration_ms: u64,
    pub mode: &'static str,
}

#[tauri::command]
pub async fn project_save(
    app: AppHandle,
    path: Option<String>,
    mode: SaveMode,
) -> AppResult<SaveResult> {
    blocking(app, move |state, app| {
        let started = Instant::now();
        let built = build_package(state, Some(app))?;
        let target = match (mode, path) {
            (_, Some(path)) => PathBuf::from(path),
            (SaveMode::Save, None) => built.source_path.clone().ok_or_else(|| AppError::new("needs_path", "Choose where to save this package."))?,
            (_, None) => return Err(AppError::new("needs_path", "Choose a destination file.")),
        };
        let backups = lock(&state.settings).backups_enabled;
        let backup = if backups { storage::backup_existing(&state.paths, &target)? } else { None };
        let _ = app.emit("export-progress", ExportProgress { stage: "write-file", done: 1, total: 1 });
        storage::atomic_write(&target, &built.data)?;
        // Re-read from disk and verify the central directory survived.
        let on_disk = std::fs::read(&target).map_err(|e| AppError::io("Could not re-read the saved package", e))?;
        let verified = on_disk == built.data && archive::list_names(std::io::Cursor::new(&on_disk)).is_ok();
        if !verified {
            return Err(AppError::new("verify", "The saved file does not match what was written. The previous version is in the backups folder."));
        }
        let snap = with_main(state, |project| {
            if mode != SaveMode::Copy {
                project.mark_saved(built.top, Some(target.clone()));
            }
            Ok(snapshot(project, "main"))
        })?;
        if mode != SaveMode::Copy {
            forget_autosave(state);
            let mut settings = lock(&state.settings);
            storage::push_recent(&mut settings, &target);
            let _ = storage::save_settings(&state.paths, &settings);
        }
        let _ = app.emit("export-progress", ExportProgress { stage: "done", done: 1, total: 1 });
        Ok(SaveResult {
            snapshot: snap,
            path: target.to_string_lossy().into_owned(),
            bytes: built.data.len(),
            entries: built.entries,
            backup_path: backup.map(|b| b.to_string_lossy().into_owned()),
            verified,
            duration_ms: started.elapsed().as_millis() as u64,
            mode: match mode {
                SaveMode::Save => "save",
                SaveMode::SaveAs => "saveAs",
                SaveMode::Copy => "copy",
            },
        })
    })
    .await
}

#[tauri::command]
pub async fn project_validate(app: AppHandle) -> AppResult<ValidationReport> {
    blocking(app, |state, _| {
        with_main(state, |project| Ok(validation::validate(project)))
    })
    .await
}

#[tauri::command]
pub async fn report_save(app: AppHandle, path: String) -> AppResult<()> {
    blocking(app, move |state, _| {
        let markdown = with_main(state, |project| {
            let report = validation::validate(project);
            Ok(validation::report_markdown(project, &report))
        })?;
        storage::atomic_write(Path::new(&path), markdown.as_bytes())
    })
    .await
}

// ----- autosave & recovery ----------------------------------------------------

#[tauri::command]
pub async fn autosave(app: AppHandle) -> AppResult<Option<RecoveryInfo>> {
    blocking(app, |state, _| {
        let mut last = lock(&state.last_autosave);
        let (dirty, top) = {
            let guard = lock(&state.main);
            match guard.as_ref() {
                Some(project) => (project.is_dirty(), project.history.top()),
                None => return Ok(None),
            }
        };
        if !dirty || *last == Some(top) {
            return Ok(None);
        }
        let built = build_package(state, None)?;
        let info = RecoveryInfo {
            name: built.name.clone(),
            source_path: built
                .source_path
                .as_ref()
                .map(|p| p.to_string_lossy().into_owned()),
            saved_at_ms: storage::now_ms(),
            bytes: built.data.len() as u64,
        };
        storage::write_recovery(&state.paths, &info, &built.data)?;
        *last = Some(built.top);
        Ok(Some(info))
    })
    .await
}

/// The user gave up the unsaved changes, but the project stays open for now.
#[tauri::command]
pub async fn autosave_discard(app: AppHandle) -> AppResult<()> {
    blocking(app, |state, _| {
        forget_autosave(state);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn recovery_restore(app: AppHandle) -> AppResult<ProjectSnapshot> {
    blocking(app, |state, _| {
        let (info, file) = storage::read_unsaved(&state.paths)
            .ok_or_else(|| AppError::not_found("No recovery copy is available."))?;
        let data = read_limited(&file, MAX_PACKAGE_BYTES, "The recovery copy")?;
        let mut project = Project::from_bytes(
            &data,
            &info.name,
            info.source_path.as_ref().map(PathBuf::from),
            Limits::default(),
        )?;
        // Restored work has not been saved to its package yet.
        project.history = History::new(false);
        let snap = snapshot(&project, "main");
        replace_main(state, Some(project));
        storage::adopt_unsaved(&state.paths, &file);
        Ok(snap)
    })
    .await
}

#[tauri::command]
pub async fn recovery_discard(app: AppHandle) -> AppResult<()> {
    blocking(app, |state, _| {
        if let Some((_, file)) = storage::read_unsaved(&state.paths) {
            storage::discard_unsaved(&file);
        }
        Ok(())
    })
    .await
}

// ----- reference package ------------------------------------------------------

#[tauri::command]
pub async fn reference_open(app: AppHandle, path: String) -> AppResult<ProjectSnapshot> {
    blocking(app, move |state, _| {
        let path = PathBuf::from(path);
        let data = read_limited(&path, MAX_PACKAGE_BYTES, "The reference package")?;
        let project =
            Project::from_bytes(&data, &file_name_of(&path), Some(path), Limits::default())?;
        let snap = snapshot(&project, "ref");
        *lock(&state.reference) = Some(project);
        Ok(snap)
    })
    .await
}

#[tauri::command]
pub async fn reference_snapshot(app: AppHandle) -> AppResult<Option<ProjectSnapshot>> {
    blocking(app, |state, _| {
        Ok(lock(&state.reference).as_ref().map(|p| snapshot(p, "ref")))
    })
    .await
}

#[tauri::command]
pub async fn reference_close(app: AppHandle) -> AppResult<()> {
    blocking(app, |state, _| {
        *lock(&state.reference) = None;
        Ok(())
    })
    .await
}

/// Open an additional read-only package for the Theme Mixer. These sources
/// are independent from the legacy single reference explorer slot.
#[tauri::command]
pub async fn reference_source_open(app: AppHandle, id: String, path: String) -> AppResult<ProjectSnapshot> {
    blocking(app, move |state, _| {
        if id.trim().is_empty() {
            return Err(AppError::invalid("A composition source needs an id."));
        }
        let path = PathBuf::from(path);
        let data = read_limited(&path, MAX_PACKAGE_BYTES, "The composition source package")?;
        let project = Project::from_bytes(&data, &file_name_of(&path), Some(path), Limits::default())?;
        let snap = snapshot(&project, "ref");
        lock(&state.composition_sources).insert(id, project);
        Ok(snap)
    })
    .await
}

#[tauri::command]
pub async fn reference_source_close(app: AppHandle, id: String) -> AppResult<()> {
    blocking(app, move |state, _| {
        lock(&state.composition_sources).remove(&id);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn reference_plan(
    app: AppHandle,
    paths: Vec<String>,
    folder: Option<String>,
) -> AppResult<Vec<CopyPlanItem>> {
    blocking(app, move |state, _| {
        let reference = lock(&state.reference);
        let source = reference
            .as_ref()
            .ok_or_else(|| AppError::not_found("No reference package is open."))?;
        with_main(state, |project| {
            project.plan_copy(source, &paths, folder.as_deref())
        })
    })
    .await
}

#[tauri::command]
pub async fn reference_copy(
    app: AppHandle,
    paths: Vec<String>,
    folder: Option<String>,
    policy: ConflictPolicy,
) -> AppResult<BulkResponse> {
    blocking(app, move |state, _| {
        let reference = lock(&state.reference);
        let source = reference
            .as_ref()
            .ok_or_else(|| AppError::not_found("No reference package is open."))?;
        with_main(state, |project| {
            let result = project.copy_from(source, &paths, folder.as_deref(), policy)?;
            if !result.written.is_empty() {
                let origin = crate::provenance::Source {
                    title: source.title(),
                    author: declared_author(source),
                    origin: source.name.clone(),
                };
                remember_origin(state, project, origin, &result.written);
            }
            Ok(BulkResponse {
                snapshot: snapshot(project, "main"),
                result,
            })
        })
    })
    .await
}

/// Mix files from the open source packages into the theme as one undoable change.
#[tauri::command]
pub async fn reference_compose(app: AppHandle, request: CompositionRequest) -> AppResult<BulkResponse> {
    blocking(app, move |state, _| {
        let reference = lock(&state.reference);
        let open = lock(&state.composition_sources);
        let sources: Vec<(String, &Project)> = request
            .sources
            .iter()
            .filter_map(|selected| {
                let source = if selected.id == "ref" { reference.as_ref() } else { open.get(&selected.id) };
                Some((selected.id.clone(), source?))
            })
            .collect();
        with_main(state, |project| {
            let mixed = compose::apply(project, &sources, &request)?;
            for (id, source) in &sources {
                let Some(taken) = mixed.taken.get(id) else { continue };
                let origin = crate::provenance::Source {
                    title: source.title(),
                    author: declared_author(source),
                    origin: source.name.clone(),
                };
                remember_origin(state, project, origin, taken);
            }
            Ok(BulkResponse {
                snapshot: snapshot(project, "main"),
                result: mixed.result,
            })
        })
    })
    .await
}

// ----- ADB --------------------------------------------------------------------

pub(crate) fn adb_for(state: &AppState, app: &AppHandle) -> AppResult<Adb> {
    let configured = lock(&state.settings).adb_path.clone();
    let (location, _) = adb::locate(configured.as_deref());
    let location = location.ok_or_else(|| {
        AppError::new(
            "adb_missing",
            "adb was not found. Install Android platform-tools or set the adb.exe location.",
        )
    })?;
    let handle = app.clone();
    let log: adb::Logger = Arc::new(move |entry: AdbLogEntry| {
        let state = handle.state::<AppState>();
        let mut log = lock(&state.adb_log);
        log.push_back(entry.clone());
        while log.len() > MAX_ADB_LOG {
            log.pop_front();
        }
        let _ = handle.emit("adb-log", entry);
    });
    Ok(Adb {
        path: PathBuf::from(location.path),
        log,
    })
}

pub(crate) fn register_op(state: &AppState, op_id: &Option<String>) -> Option<Arc<AtomicBool>> {
    op_id.as_ref().map(|id| {
        let flag = Arc::new(AtomicBool::new(false));
        lock(&state.operations).insert(id.clone(), flag.clone());
        flag
    })
}

pub(crate) fn finish_op(state: &AppState, op_id: &Option<String>) {
    if let Some(id) = op_id {
        lock(&state.operations).remove(id);
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdbStatus {
    pub location: Option<AdbLocation>,
    pub searched: Vec<Candidate>,
    pub version: Option<String>,
    pub devices: Vec<DeviceEntry>,
    pub error: Option<AppError>,
    pub checked_at_ms: u64,
}

fn status_inner(state: &AppState, app: &AppHandle, quiet: bool, with_version: bool) -> AdbStatus {
    let configured = lock(&state.settings).adb_path.clone();
    let (location, searched) = adb::locate(configured.as_deref());
    let mut status = AdbStatus {
        location,
        searched,
        version: None,
        devices: Vec::new(),
        error: None,
        checked_at_ms: storage::now_ms(),
    };
    if status.location.is_none() {
        status.error = Some(AppError::new("adb_missing", "adb was not found."));
        return status;
    }
    match adb_for(state, app) {
        Ok(adb) => {
            if with_version {
                status.version = adb.version().ok();
            }
            match adb.devices(quiet) {
                Ok(devices) => status.devices = devices,
                Err(error) => status.error = Some(error),
            }
        }
        Err(error) => status.error = Some(error),
    }
    status
}

#[tauri::command]
pub async fn adb_status(
    app: AppHandle,
    quiet: Option<bool>,
    with_version: Option<bool>,
) -> AppResult<AdbStatus> {
    blocking(app, move |state, app| {
        Ok(status_inner(
            state,
            app,
            quiet.unwrap_or(false),
            with_version.unwrap_or(true),
        ))
    })
    .await
}

#[tauri::command]
pub async fn adb_restart_server(app: AppHandle) -> AppResult<AdbStatus> {
    blocking(app, |state, app| {
        adb_for(state, app)?.restart_server()?;
        Ok(status_inner(state, app, false, true))
    })
    .await
}

#[tauri::command]
pub async fn adb_details(app: AppHandle, serial: String) -> AppResult<DeviceDetails> {
    blocking(app, move |state, app| adb_for(state, app)?.details(&serial)).await
}

#[tauri::command]
pub async fn adb_live_state(app: AppHandle, serial: String) -> AppResult<adb::parse::LiveState> {
    blocking(app, move |state, app| adb_for(state, app)?.live_state(&serial)).await
}

#[tauri::command]
pub async fn adb_cached_themes(
    app: AppHandle,
    serial: String,
) -> AppResult<Vec<adb::theme_cache::CachedTheme>> {
    blocking(app, move |state, app| {
        adb::theme_cache::list(&adb_for(state, app)?, &serial)
    })
    .await
}

#[tauri::command]
pub async fn adb_cached_theme_preview(
    app: AppHandle,
    serial: String,
    local_id: String,
) -> AppResult<Vec<u8>> {
    blocking(app, move |state, app| {
        adb::theme_cache::preview(&adb_for(state, app)?, &serial, &local_id)
    })
    .await
}

#[tauri::command]
pub async fn adb_cached_theme_reference(
    app: AppHandle,
    serial: String,
    local_id: String,
) -> AppResult<ProjectSnapshot> {
    blocking(app, move |state, app| {
        let package =
            adb::theme_cache::reference_package(&adb_for(state, app)?, &serial, &local_id)?;
        let mut project =
            Project::from_bytes(&package.archive, &package.name, None, Limits::default())?;
        if let Some(report) = project.import_report.as_mut() {
            report.warnings.extend(package.warnings);
        }
        let snapshot = snapshot(&project, "ref");
        *lock(&state.reference) = Some(project);
        Ok(snapshot)
    })
    .await
}

/// Open a theme cached by Theme Manager on the phone as an editable, untitled
/// project; the phone's copy stays untouched and saving asks for a location.
#[tauri::command]
pub async fn adb_cached_theme_open(
    app: AppHandle,
    serial: String,
    local_id: String,
) -> AppResult<ProjectSnapshot> {
    blocking(app, move |state, app| {
        let package =
            adb::theme_cache::reference_package(&adb_for(state, app)?, &serial, &local_id)?;
        let mut project =
            Project::from_bytes(&package.archive, &package.name, None, Limits::default())?;
        if let Some(report) = project.import_report.as_mut() {
            report.warnings.extend(package.warnings);
        }
        let origin = crate::provenance::Source {
            title: project.title(),
            author: declared_author(&project),
            origin: format!("Theme Manager on the phone · {}", package.name),
        };
        let all: Vec<String> = project.files.keys().cloned().collect();
        remember_origin(state, &project, origin, &all);
        let snap = snapshot(&project, "main");
        replace_main(state, Some(project));
        Ok(snap)
    })
    .await
}

#[tauri::command]
pub async fn adb_screenshot(
    app: AppHandle,
    serial: String,
    model: Option<String>,
    op_id: Option<String>,
) -> AppResult<ScreenshotInfo> {
    blocking(app, move |state, app| {
        let adb = adb_for(state, app)?;
        let cancel = register_op(state, &op_id);
        let result = adb.screenshot(&serial, cancel);
        finish_op(state, &op_id);
        let data = result?;
        let probe = crate::package::blob::probe_bytes(&data);
        let shot = Screenshot {
            id: NEXT_SHOT_ID.fetch_add(1, Ordering::Relaxed),
            serial,
            model,
            at_ms: storage::now_ms(),
            width: probe.width,
            height: probe.height,
            data: Arc::new(data),
        };
        let info = shot.info();
        let mut shots = lock(&state.screenshots);
        shots.push(shot);
        while shots.len() > MAX_SCREENSHOTS {
            shots.remove(0);
        }
        Ok(info)
    })
    .await
}

#[tauri::command]
pub async fn screenshots_list(app: AppHandle) -> AppResult<Vec<ScreenshotInfo>> {
    blocking(app, |state, _| {
        Ok(lock(&state.screenshots)
            .iter()
            .map(Screenshot::info)
            .collect())
    })
    .await
}

#[tauri::command]
pub async fn screenshot_save(app: AppHandle, id: u64, path: String) -> AppResult<()> {
    blocking(app, move |state, _| {
        let data = lock(&state.screenshots)
            .iter()
            .find(|s| s.id == id)
            .map(|s| s.data.clone())
            .ok_or_else(|| AppError::not_found("That screenshot is no longer in memory."))?;
        storage::atomic_write(Path::new(&path), &data)
    })
    .await
}

#[tauri::command]
pub async fn adb_cancel(app: AppHandle, op_id: String) -> AppResult<bool> {
    blocking(app, move |state, _| {
        Ok(match lock(&state.operations).get(&op_id) {
            Some(flag) => {
                flag.store(true, Ordering::Relaxed);
                true
            }
            None => false,
        })
    })
    .await
}

#[tauri::command]
pub async fn adb_log(app: AppHandle) -> AppResult<Vec<AdbLogEntry>> {
    blocking(app, |state, _| {
        Ok(lock(&state.adb_log).iter().cloned().collect())
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SendResult {
    pub push: PushResult,
    pub package_entries: usize,
}

/// Copy the current package to the device's `Download/MiThemeStudio`
/// folder. Requires `confirmed: true` from an explicit user confirmation.
/// Nothing is installed or applied.
#[tauri::command]
pub async fn adb_send_package(
    app: AppHandle,
    serial: String,
    confirmed: bool,
    op_id: Option<String>,
) -> AppResult<SendResult> {
    blocking(app, move |state, app| {
        if !confirmed {
            return Err(AppError::new(
                "unconfirmed",
                "Sending to a device requires confirmation.",
            ));
        }
        let adb = adb_for(state, app)?;
        let built = build_package(state, Some(app))?;
        let staging = state.paths.staging_dir();
        let remote_name = adb::remote_file_name(&built.name);
        let local = staging.join(&remote_name);
        storage::atomic_write(&local, &built.data)?;
        let cancel = register_op(state, &op_id);
        let result = adb.push_verified(&serial, &local, &remote_name, cancel);
        finish_op(state, &op_id);
        let _ = std::fs::remove_file(&local);
        Ok(SendResult {
            push: result?,
            package_entries: built.entries,
        })
    })
    .await
}

// ----- Theme Manager on the phone ------------------------------------------------

#[tauri::command]
pub async fn adb_theme_support(app: AppHandle, serial: String) -> AppResult<adb::theme_apply::ThemeManagerSupport> {
    blocking(app, move |state, app| adb_for(state, app)?.theme_manager_support(&serial)).await
}

/// Revert Theme Manager to its factory build so builds that lost the editor
/// apply entry point can apply packages again. This removes the package update
/// through the package manager; it does not root or patch the phone.
#[tauri::command]
pub async fn adb_prepare_theme_manager(
    app: AppHandle,
    serial: String,
    confirmed: bool,
    op_id: Option<String>,
) -> AppResult<adb::theme_apply::PrepareThemeManagerResult> {
    blocking(app, move |state, app| {
        if !confirmed {
            return Err(AppError::new(
                "unconfirmed",
                "Reverting Theme Manager to its factory build requires confirmation.",
            ));
        }
        let adb = adb_for(state, app)?;
        let cancel = register_op(state, &op_id);
        let result = adb.prepare_theme_manager(&serial, cancel);
        finish_op(state, &op_id);
        result
    })
    .await
}

#[tauri::command]
pub async fn adb_open_store_item(app: AppHandle, serial: String, module_id: String) -> AppResult<()> {
    blocking(app, move |state, app| adb_for(state, app)?.open_store_item(&serial, &module_id)).await
}

#[tauri::command]
pub async fn adb_open_theme_settings(app: AppHandle, serial: String) -> AppResult<()> {
    blocking(app, move |state, app| adb_for(state, app)?.open_theme_settings(&serial)).await
}

/// Build the open project and apply it with Theme Manager's editor entry
/// point. Requires explicit confirmation and Theme Manager support.
#[tauri::command]
pub async fn adb_apply_theme(
    app: AppHandle,
    serial: String,
    confirmed: bool,
    force: bool,
    op_id: Option<String>,
) -> AppResult<adb::theme_apply::ApplyResult> {
    blocking(app, move |state, app| {
        if !confirmed {
            return Err(AppError::new("unconfirmed", "Applying a theme on the phone requires confirmation."));
        }
        let adb = adb_for(state, app)?;
        let support = adb.theme_manager_support(&serial)?;
        if !support.can_apply {
            return Err(AppError::new(
                "unsupported",
                "This phone's Theme Manager has no editor apply entry point. Copy the package to the phone and apply it from Theme Manager instead.",
            ));
        }
        let force_version = force.then(|| force_ui_version_for(&adb, &serial));
        let built = build_package_with_ui_version(state, Some(app), force_version)?;
        let staging = state.paths.staging_dir();
        let local = staging.join("apply-temp.mtz");
        storage::atomic_write(&local, &built.data)?;
        let cancel = register_op(state, &op_id);
        let result = adb.apply_theme(&serial, &local, &support, cancel);
        finish_op(state, &op_id);
        let _ = std::fs::remove_file(&local);
        result
    })
    .await
}

/// Apply the open project and install the non-root AOD validation blocker.
/// On builds with the editor entry point Theme Manager copies the files first;
/// otherwise the AOD/System UI path symlinks the extracted theme parts. This
/// is an experimental, explicitly confirmed operation.
#[tauri::command]
pub async fn adb_apply_theme_permanent(
    app: AppHandle,
    serial: String,
    confirmed: bool,
    force: bool,
    op_id: Option<String>,
) -> AppResult<adb::theme_apply::PermanentApplyResult> {
    blocking(app, move |state, app| {
        if !confirmed {
            return Err(AppError::new(
                "unconfirmed",
                "Making a theme permanent on the phone requires confirmation.",
            ));
        }
        let adb = adb_for(state, app)?;
        let support = adb.theme_manager_support(&serial)?;
        let force_version = force.then(|| force_ui_version_for(&adb, &serial));
        let built = build_package_with_ui_version(state, Some(app), force_version)?;
        let staging = state.paths.staging_dir();
        let local = staging.join("permanent-temp.mtz");
        storage::atomic_write(&local, &built.data)?;
        let cancel = register_op(state, &op_id);
        let result = adb.apply_theme_permanent(&serial, &local, &support, &staging, cancel);
        finish_op(state, &op_id);
        let _ = std::fs::remove_file(&local);
        result
    })
    .await
}

/// Remove the sticky AOD validation blocker and restore the normal AOD
/// category. Theme files are left in place; apply another theme afterwards.
#[tauri::command]
pub async fn adb_restore_aod(
    app: AppHandle,
    serial: String,
    confirmed: bool,
    op_id: Option<String>,
) -> AppResult<adb::theme_apply::AodRestoreResult> {
    blocking(app, move |state, app| {
        if !confirmed {
            return Err(AppError::new(
                "unconfirmed",
                "Removing the AOD blocker requires confirmation.",
            ));
        }
        let adb = adb_for(state, app)?;
        let staging = state.paths.staging_dir();
        let cancel = register_op(state, &op_id);
        let result = adb.restore_aod(&serial, &staging);
        finish_op(state, &op_id);
        drop(cancel);
        result
    })
    .await
}

/// Install a Xiaomi-signed Theme Manager APK (normally the factory 3.0.5.16
/// build) as an update. Needed when a phone has no update to remove, e.g. a
/// preinstalled 3.0.5.19 build without the editor entry point.
#[tauri::command]
pub async fn adb_install_theme_manager_apk(
    app: AppHandle,
    serial: String,
    apk_path: String,
    confirmed: bool,
    op_id: Option<String>,
) -> AppResult<adb::theme_apply::ThemeManagerSupport> {
    blocking(app, move |state, app| {
        if !confirmed {
            return Err(AppError::new(
                "unconfirmed",
                "Installing a Theme Manager APK requires confirmation.",
            ));
        }
        let adb = adb_for(state, app)?;
        let cancel = register_op(state, &op_id);
        let result = adb.install_theme_manager_apk(&serial, std::path::Path::new(&apk_path), cancel);
        finish_op(state, &op_id);
        result
    })
    .await
}

/// Stage the open project and keep reapplying it after the framework's
/// periodic theme DRM reset. The loop runs on the phone as the adb shell user;
/// it is not permanent (a reboot stops it) but needs no root.
#[tauri::command]
pub async fn adb_keep_theme_applied(
    app: AppHandle,
    serial: String,
    enabled: bool,
    op_id: Option<String>,
) -> AppResult<adb::theme_apply::KeepAppliedResult> {
    blocking(app, move |state, app| {
        let adb = adb_for(state, app)?;
        let cancel = register_op(state, &op_id);
        let result = if enabled {
            let support = adb.theme_manager_support(&serial)?;
            if !support.can_apply {
                let staging = state.paths.staging_dir();
                let script = staging.join("mts_aod_keep.sh");
                std::fs::write(&script, adb::theme_apply::aod_keepalive_script())
                    .map_err(|e| AppError::io("Could not write the AOD keep-alive script", e))?;
                let result = adb.start_aod_keepalive(&serial, &script, cancel);
                let _ = std::fs::remove_file(&script);
                result.map(|_| adb::theme_apply::KeepAppliedResult {
                    running: true,
                    bytes: 0,
                    steps: vec![
                        "Using the AOD keep-alive because this Theme Manager build has no editor entry point".into(),
                        "Re-runs the staged AOD full apply when the 2-hour check changes /data/system/theme".into(),
                    ],
                })
            } else {
                let built = build_package(state, Some(app))?;
                let staging = state.paths.staging_dir();
                let local = staging.join("keep-temp.mtz");
                storage::atomic_write(&local, &built.data)?;
                let bytes = adb.stage_keepalive_theme(&serial, &local, cancel.clone())?;
                let _ = adb.apply_keepalive_now(&serial, cancel.clone());
                let script = staging.join("mts_keep_theme.sh");
                std::fs::write(&script, adb::theme_apply::keepalive_script())
                    .map_err(|e| AppError::io("Could not write the keep-alive script", e))?;
                let result = adb.start_keepalive(&serial, &script, cancel);
                let _ = std::fs::remove_file(&local);
                let _ = std::fs::remove_file(&script);
                result.map(|_| adb::theme_apply::KeepAppliedResult {
                    running: true,
                    bytes,
                    steps: vec![
                        format!("Staged {bytes} bytes at the keep-alive path"),
                        "Applied the theme once".into(),
                        "Started the keep-alive loop; it reapplies when the 2-hour check resets the theme".into(),
                    ],
                })
            }
        } else {
            adb.stop_keepalive(&serial)?;
            Ok(adb::theme_apply::KeepAppliedResult {
                running: false,
                bytes: 0,
                steps: vec!["Stopped the keep-alive loop".into()],
            })
        };
        finish_op(state, &op_id);
        result
    })
    .await
}

#[tauri::command]
pub async fn adb_keepalive_status(app: AppHandle, serial: String) -> AppResult<bool> {
    blocking(app, move |state, app| Ok(adb_for(state, app)?.keepalive_running(&serial))).await
}

/// "Try on phone": export the project, add it to Theme Manager's library on the
/// phone and press Apply there. Earlier try-ons are replaced.
/// Apps installed on the phone (name + package), listed by the bundled scrcpy
/// server so nothing has to be installed on the phone.
#[tauri::command]
pub async fn adb_list_apps(app: AppHandle, serial: String) -> AppResult<Vec<adb::apps::DeviceApp>> {
    blocking(app, move |state, app| {
        let jar = state
            .resource_dir
            .as_deref()
            .map(|r| r.join("scrcpy").join("scrcpy-server"))
            .filter(|p| p.is_file())
            .ok_or_else(|| AppError::not_found("The bundled scrcpy server is missing. Reinstall Mi Theme Studio."))?;
        adb_for(state, app)?.list_apps(&serial, &jar)
    })
    .await
}

/// Add the project to Theme Manager's library on the phone without applying
/// it; it stays under My themes and its page opens on the phone.
#[tauri::command]
pub async fn adb_add_to_theme_manager(
    app: AppHandle,
    serial: String,
    op_id: Option<String>,
) -> AppResult<adb::theme_install::TryOnResult> {
    blocking(app, move |state, app| {
        let adb = adb_for(state, app)?;
        let title = lock(&state.main)
            .as_ref()
            .map(|p| p.title())
            .ok_or_else(|| AppError::invalid("Open a theme first."))?;
        let built = build_package(state, Some(app))?;
        let stage = state.paths.staging_dir().join("add-to-tm");
        let cancel = register_op(state, &op_id);
        let result = adb.try_on(&serial, &built.data, &title, &stage, false, false, cancel);
        finish_op(state, &op_id);
        let _ = std::fs::remove_dir_all(&stage);
        result
    })
    .await
}

/// Theme backups made by Apply with root (newest first).
#[tauri::command]
pub async fn adb_root_backups(app: AppHandle, serial: String) -> AppResult<Vec<adb::root_apply::ThemeBackup>> {
    blocking(app, move |state, app| adb_for(state, app)?.root_backups(&serial)).await
}

/// Restores one of those backups into /data/system/theme.
#[tauri::command]
pub async fn adb_root_restore(app: AppHandle, serial: String, backup: String) -> AppResult<Vec<String>> {
    blocking(app, move |state, app| adb_for(state, app)?.root_restore(&serial, &backup)).await
}

/// Restart the phone (a root-applied font only loads at boot).
#[tauri::command]
pub async fn adb_reboot(app: AppHandle, serial: String) -> AppResult<()> {
    blocking(app, move |state, app| adb_for(state, app)?.reboot(&serial)).await
}

/// Applies the open theme with root by writing its parts into
/// `/data/system/theme` and restarting SystemUI. Needs `su` on the phone.
#[tauri::command]
pub async fn adb_root_apply(app: AppHandle, serial: String, op_id: Option<String>) -> AppResult<adb::root_apply::RootApplyResult> {
    blocking(app, move |state, app| {
        let adb = adb_for(state, app)?;
        let built = build_package(state, Some(app))?;
        let stage = state.paths.staging_dir().join("root-apply");
        let cancel = register_op(state, &op_id);
        let result = adb.root_apply(&serial, &built.data, &stage, cancel);
        finish_op(state, &op_id);
        let _ = std::fs::remove_dir_all(&stage);
        result
    })
    .await
}

/// Whether the open theme's `uiVersion` fits the phone's theme format.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemeCompatibility {
    pub device_format: Option<u32>,
    pub theme_ui_version: Option<u32>,
    pub theme_adapter: Option<String>,
    pub supported: bool,
    pub detail: String,
}

/// The phone's theme format (140 = 14.0) from theme_compatibility.xml, or none if it does not say.
#[tauri::command]
pub async fn adb_theme_format(app: AppHandle, serial: String) -> AppResult<Option<u32>> {
    blocking(app, move |state, app| {
        let adb = adb_for(state, app)?;
        Ok(adb.theme_format(&serial))
    })
    .await
}

#[tauri::command]
pub async fn theme_compatibility(app: AppHandle, serial: String) -> AppResult<ThemeCompatibility> {
    blocking(app, move |state, app| {
        let adb = adb_for(state, app)?;
        let device_format = adb.theme_format(&serial);
        let (ui, adapter) = with_main(state, |project| {
            let xml = project.text("description.xml");
            let view = metadata::parse(xml.as_deref());
            let field = |name: &str| {
                view.fields
                    .iter()
                    .find(|f| f.name == name)
                    .map(|f| f.value.trim().to_string())
                    .filter(|v| !v.is_empty())
            };
            Ok((field("uiVersion").and_then(|v| v.parse::<u32>().ok()), field("miuiAdapterVersion")))
        })?;
        let supported = match (device_format, ui) {
            (Some(format), Some(version)) => format >= version * 10,
            _ => true,
        };
        let detail = match (device_format, ui) {
            (Some(format), Some(version)) => format!(
                "The phone renders theme format {:.1}; this theme targets uiVersion {}.",
                format as f32 / 10.0,
                version
            ),
            (Some(format), None) => format!("The phone renders theme format {:.1}; this theme does not declare a uiVersion.", format as f32 / 10.0),
            (None, _) => "The phone did not report a theme format, so compatibility cannot be checked.".to_string(),
        };
        Ok(ThemeCompatibility { device_format, theme_ui_version: ui, theme_adapter: adapter, supported, detail })
    })
    .await
}

/// Per-part licence verdict for the open project, checked against the rights
/// files already on the phone.
#[tauri::command]
pub async fn adb_licence_report(app: AppHandle, serial: String) -> AppResult<adb::theme_install::LicenceReport> {
    blocking(app, move |state, app| {
        let adb = adb_for(state, app)?;
        let built = build_package(state, Some(app))?;
        adb.licence_report(&serial, &built.data)
    })
    .await
}

/// Applies every downloaded store theme/font on the phone once so Theme
/// Manager stores its licence; afterwards its parts can be mixed freely.
#[tauri::command]
pub async fn adb_license_downloads(
    app: AppHandle,
    serial: String,
    op_id: Option<String>,
) -> AppResult<Vec<adb::theme_install::LicenseOutcome>> {
    blocking(app, move |state, app| {
        let adb = adb_for(state, app)?;
        let items: Vec<(String, String, Option<String>)> = store::list_downloads(&downloads_dir(state))
            .into_iter()
            .filter(|d| matches!(d.kind, store::ProductKind::Theme | store::ProductKind::Font | store::ProductKind::Icon))
            .map(|d| (d.module_id, d.name, d.product_id))
            .collect();
        if items.is_empty() {
            return Err(AppError::invalid("No downloaded themes or fonts to license. Download some in the Store first."));
        }
        let cancel = register_op(state, &op_id);
        let out = adb.license_store_items(&serial, &items, cancel);
        finish_op(state, &op_id);
        Ok(out)
    })
    .await
}

#[tauri::command]
pub async fn adb_try_on(app: AppHandle,
    serial: String,
    force: bool,
    op_id: Option<String>,
) -> AppResult<adb::theme_install::TryOnResult> {
    blocking(app, move |state, app| {
        let adb = adb_for(state, app)?;
        let title = lock(&state.main)
            .as_ref()
            .map(|p| p.title())
            .ok_or_else(|| AppError::invalid("Open a theme first."))?;
        // Xiaomi's editor entry point when the phone has it (Chinese builds);
        // otherwise Theme Manager's library.
        let support = adb.theme_manager_support(&serial).ok().filter(|s| s.can_apply);
        let force_version = (force && support.is_some()).then(|| force_ui_version_for(&adb, &serial));
        let built = build_package_with_ui_version(state, Some(app), force_version)?;
        let stage = state.paths.staging_dir().join("try-on");
        let cancel = register_op(state, &op_id);
        let result = match support {
            Some(support) => adb.try_on_with_editor_entry(&serial, &built.data, &stage, &support, cancel),
            None => adb.try_on(&serial, &built.data, &title, &stage, false, true, cancel),
        };
        finish_op(state, &op_id);
        let _ = std::fs::remove_dir_all(&stage);
        result
    })
    .await
}

// ----- screen mirroring (bundled scrcpy) ------------------------------------------

fn mirror_status_of(state: &AppState) -> adb::mirror::MirrorStatus {
    let mut guard = lock(&state.mirror);
    if guard.as_mut().is_some_and(|m| !m.running()) {
        *guard = None;
    }
    let resources = state.resource_dir.as_deref();
    adb::mirror::MirrorStatus {
        available: resources.and_then(adb::mirror::bundled).is_some(),
        running: guard.is_some(),
        serial: guard.as_ref().map(|m| m.serial.clone()),
        started_ms: guard.as_ref().map(|m| m.started_ms),
        version: resources.and_then(adb::mirror::bundled_version),
    }
}

#[tauri::command]
pub async fn mirror_status(app: AppHandle) -> AppResult<adb::mirror::MirrorStatus> {
    blocking(app, |state, _| Ok(mirror_status_of(state))).await
}

/// Open a live mirror window of the device (one at a time).
#[tauri::command]
pub async fn mirror_start(app: AppHandle, serial: String, title: Option<String>) -> AppResult<adb::mirror::MirrorStatus> {
    blocking(app, move |state, app| {
        let scrcpy = state
            .resource_dir
            .as_deref()
            .and_then(adb::mirror::bundled)
            .ok_or_else(|| AppError::not_found("The bundled scrcpy is missing. Reinstall Mi Theme Studio, or run `npm run fetch:scrcpy` in a development checkout."))?;
        let adb = adb_for(state, app)?;
        lock(&state.mirror).take();
        let window_title = title.unwrap_or_else(|| format!("{serial} · Mi Theme Studio"));
        let mirror = adb::mirror::start(&scrcpy, &adb.path, &serial, &window_title, adb.log.clone())?;
        *lock(&state.mirror) = Some(mirror);
        Ok(mirror_status_of(state))
    })
    .await
}

#[tauri::command]
pub async fn mirror_stop(app: AppHandle) -> AppResult<adb::mirror::MirrorStatus> {
    blocking(app, |state, _| {
        lock(&state.mirror).take();
        Ok(mirror_status_of(state))
    })
    .await
}

// ----- in-app mirror (scrcpy protocol) ---------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamInfo {
    serial: String,
    width: u32,
    height: u32,
}

/// Start streaming the phone screen into the app. Binary messages (see
/// `adb::stream::MSG_*`) arrive on `channel` until the stream ends.
#[tauri::command]
pub async fn stream_start(
    app: AppHandle,
    serial: String,
    max_size: Option<u32>,
    channel: tauri::ipc::Channel<tauri::ipc::InvokeResponseBody>,
) -> AppResult<StreamInfo> {
    blocking(app, move |state, app| {
        let jar = state
            .resource_dir
            .as_deref()
            .map(|r| r.join("scrcpy").join("scrcpy-server"))
            .filter(|p| p.is_file())
            .ok_or_else(|| AppError::not_found("The bundled mirror server is missing. Reinstall Mi Theme Studio."))?;
        let adb = adb_for(state, app)?;
        lock(&state.stream).take();
        let stream = adb::stream::start(
            adb::stream::StartOptions { adb: &adb.path, server_jar: &jar, serial: &serial, max_size: max_size.unwrap_or(1280), log: adb.log.clone() },
            move |message| {
                let _ = channel.send(tauri::ipc::InvokeResponseBody::Raw(message));
            },
        )?;
        let info = StreamInfo { serial: stream.serial.clone(), width: stream.width, height: stream.height };
        *lock(&state.stream) = Some(stream);
        Ok(info)
    })
    .await
}

#[tauri::command]
pub async fn stream_stop(app: AppHandle) -> AppResult<()> {
    blocking(app, |state, _| {
        lock(&state.stream).take();
        Ok(())
    })
    .await
}

fn with_stream(state: &AppState, message: &[u8]) -> AppResult<()> {
    let guard = lock(&state.stream);
    let stream = guard.as_ref().ok_or_else(|| AppError::new("mirror", "The mirror is not running."))?;
    stream.send(message)
}

/// Touch at (x, y) in video pixels; `width`/`height` is the current video size.
#[tauri::command]
pub fn stream_touch(app: AppHandle, action: u8, x: i32, y: i32, width: u16, height: u16) -> AppResult<()> {
    if action > adb::stream::ACTION_MOVE {
        return Err(AppError::invalid("Invalid touch action."));
    }
    with_stream(&app.state::<AppState>(), &adb::stream::touch_message(action, x, y, width, height))
}

#[tauri::command]
pub fn stream_scroll(app: AppHandle, x: i32, y: i32, width: u16, height: u16, hscroll: f32, vscroll: f32) -> AppResult<()> {
    with_stream(&app.state::<AppState>(), &adb::stream::scroll_message(x, y, width, height, hscroll, vscroll))
}

/// Press a phone button: back, home, recents, power, volumeUp, volumeDown.
#[tauri::command]
pub fn stream_key(app: AppHandle, key: String) -> AppResult<()> {
    let state = app.state::<AppState>();
    if key == "back" {
        with_stream(&state, &adb::stream::back_message(adb::stream::ACTION_DOWN))?;
        return with_stream(&state, &adb::stream::back_message(adb::stream::ACTION_UP));
    }
    let code = match key.as_str() {
        "home" => 3,
        "recents" => 187,
        "power" => 26,
        "volumeUp" => 24,
        "volumeDown" => 25,
        _ => return Err(AppError::invalid("Unknown key.")),
    };
    with_stream(&state, &adb::stream::key_message(adb::stream::ACTION_DOWN, code))?;
    with_stream(&state, &adb::stream::key_message(adb::stream::ACTION_UP, code))
}

// ----- nine-patch -------------------------------------------------------------------

#[tauri::command]
pub async fn ninepatch_info(app: AppHandle, slot: Option<String>, path: String) -> AppResult<NinePatch> {
    blocking(app, move |state, _| {
        let guard = if slot.as_deref() == Some("ref") { lock(&state.reference) } else { lock(&state.main) };
        let project = guard.as_ref().ok_or_else(AppError::no_project)?;
        let blob = project
            .files
            .get(&path)
            .ok_or_else(|| AppError::not_found(format!("`{path}` is not in the package.")))?;
        ninepatch::read(&blob.data)
    })
    .await
}

#[tauri::command]
pub async fn ninepatch_update(app: AppHandle, path: String, update: NinePatchUpdate) -> AppResult<ProjectSnapshot> {
    blocking(app, move |state, _| {
        with_main(state, |project| {
            let blob = project
                .files
                .get(&path)
                .cloned()
                .ok_or_else(|| AppError::not_found(format!("`{path}` is not in the package.")))?;
            let bytes = ninepatch::write(&blob.data, &update)?;
            project.put_file(&path, bytes, &format!("Edit nine-patch {}", paths::file_name(&path)))?;
            Ok(snapshot(project, "main"))
        })
    })
    .await
}

// ----- find and replace ----------------------------------------------------------

#[tauri::command]
pub async fn project_search(app: AppHandle, options: SearchOptions) -> AppResult<SearchResult> {
    blocking(app, move |state, _| with_main(state, |project| search::search(project, &options))).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceResponse {
    result: ReplaceResult,
    snapshot: ProjectSnapshot,
}

#[tauri::command]
pub async fn project_replace(
    app: AppHandle,
    options: SearchOptions,
    replacement: String,
    targets: Vec<ReplaceTarget>,
    allow_invalid_xml: bool,
) -> AppResult<ReplaceResponse> {
    blocking(app, move |state, _| {
        with_main(state, |project| {
            let result = search::replace(project, &options, &replacement, &targets, allow_invalid_xml)?;
            Ok(ReplaceResponse { result, snapshot: snapshot(project, "main") })
        })
    })
    .await
}

// ----- online theme store ---------------------------------------------------------

fn user_agent(app: &AppHandle) -> String {
    format!("MiThemeStudio/{}", app.package_info().version)
}

fn downloads_dir(state: &AppState) -> PathBuf {
    state.paths.data.join("downloads")
}

/// One page of store listings (home, categories, a page, a shelf or search).
#[tauri::command]
pub async fn store_page(
    app: AppHandle,
    query: StoreQuery,
    start: Option<u32>,
    region: Option<String>,
) -> AppResult<StorePage> {
    blocking(app, move |_, app| {
        store::fetch_page(&query, start.unwrap_or(0), region.as_deref(), &user_agent(app))
    })
    .await
}

#[tauri::command]
pub async fn store_detail(app: AppHandle, id: String, region: Option<String>) -> AppResult<ThemeDetail> {
    blocking(app, move |_, app| store::fetch_detail(&id, region.as_deref(), &user_agent(app))).await
}

/// Download a free theme into the app's downloads folder (verified by SHA-1).
#[tauri::command]
pub async fn store_download(
    app: AppHandle,
    module_id: String,
    region: Option<String>,
    listing: Option<store::PartListing>,
) -> AppResult<DownloadedTheme> {
    blocking(app, move |state, app| {
        let dir = downloads_dir(state);
        let id = module_id.clone();
        store::download(&module_id, region.as_deref(), &dir, &user_agent(app), listing, |received, total| {
            let _ = app.emit(
                "store-download",
                DownloadProgress { module_id: id.clone(), received, total },
            );
        })
    })
    .await
}

#[tauri::command]
pub fn store_cancel(module_id: String) {
    store::cancel(&module_id);
}

#[tauri::command]
pub async fn store_downloads(app: AppHandle) -> AppResult<Vec<DownloadedTheme>> {
    blocking(app, |state, _| Ok(store::list_downloads(&downloads_dir(state)))).await
}

#[tauri::command]
pub async fn store_remove_download(app: AppHandle, module_id: String) -> AppResult<()> {
    blocking(app, move |state, _| store::remove_download(&downloads_dir(state), &module_id)).await
}

/// Where a downloaded wallpaper or ringtone goes in the theme.
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MediaTarget {
    HomeWallpaper,
    LockWallpaper,
    Ringtone,
    Notification,
    Alarm,
}

impl MediaTarget {
    fn stem(self) -> &'static str {
        match self {
            MediaTarget::HomeWallpaper => "wallpaper/default_wallpaper",
            MediaTarget::LockWallpaper => "wallpaper/default_lock_wallpaper",
            MediaTarget::Ringtone => "ringtones/ringtone",
            MediaTarget::Notification => "ringtones/notification",
            MediaTarget::Alarm => "ringtones/alarm",
        }
    }

    fn kind(self) -> store::ProductKind {
        match self {
            MediaTarget::HomeWallpaper | MediaTarget::LockWallpaper => store::ProductKind::Wallpaper,
            _ => store::ProductKind::Ringtone,
        }
    }
}

/// Put a downloaded wallpaper or ringtone into the open project.
#[tauri::command]
pub async fn store_apply_media(app: AppHandle, module_id: String, target: MediaTarget) -> AppResult<ProjectSnapshot> {
    blocking(app, move |state, _| {
        let record = store::existing(&downloads_dir(state), &module_id)
            .ok_or_else(|| AppError::not_found("That item is not downloaded."))?;
        if record.kind != target.kind() {
            return Err(AppError::invalid("This download cannot be used there."));
        }
        let path = PathBuf::from(&record.path);
        let ext = paths::extension(&record.path);
        let data = read_limited(&path, MAX_ASSET_BYTES, "The download")?;
        with_main(state, |project| {
            let placed = project.place_file(
                target.stem(),
                &ext,
                data,
                &format!("Use “{}” from the theme store", record.name),
                Some(Credit {
                    title: record.name.clone(),
                    author: record.designer.clone().unwrap_or_default(),
                    file: format!("Theme store · {}", record.module_id),
                }),
            )?;
            let origin = crate::provenance::Source {
                title: record.name.clone(),
                author: record.designer.clone().unwrap_or_default(),
                origin: format!("Theme store · {}", record.module_id),
            };
            remember_origin(state, project, origin, &[placed]);
            Ok(snapshot(project, "main"))
        })
    })
    .await
}

/// Open a downloaded theme as an editable, untitled copy: saving asks for a
/// new location instead of overwriting the cached download.
#[tauri::command]
pub async fn store_open_project(app: AppHandle, module_id: String) -> AppResult<ProjectSnapshot> {
    blocking(app, move |state, _| {
        let record = store::existing(&downloads_dir(state), &module_id)
            .ok_or_else(|| AppError::not_found("That theme is not downloaded."))?;
        if !matches!(record.kind, store::ProductKind::Theme | store::ProductKind::Font | store::ProductKind::Icon) {
            return Err(AppError::invalid("Only theme, font and icon packages can be opened as a project."));
        }
        let path = PathBuf::from(&record.path);
        let data = read_limited(&path, MAX_PACKAGE_BYTES, "The package")?;
        let project = Project::from_bytes(&data, &file_name_of(&path), None, Limits::default())?;
        let origin = crate::provenance::Source {
            title: record.name.clone(),
            author: record.designer.clone().filter(|d| !d.is_empty()).unwrap_or_else(|| declared_author(&project)),
            origin: format!("Theme store · {}", record.module_id),
        };
        let all: Vec<String> = project.files.keys().cloned().collect();
        remember_origin(state, &project, origin, &all);
        let snap = snapshot(&project, "main");
        replace_main(state, Some(project));
        Ok(snap)
    })
    .await
}

#[cfg(test)]
mod force_ui_version_tests {
    use super::force_ui_version_in_entries;
    use crate::package::blob::Compression;
    use crate::project::{ExportData, ExportEntry};

    fn description(xml: &str) -> ExportEntry {
        ExportEntry {
            path: "description.xml".into(),
            data: ExportData::Owned(xml.as_bytes().to_vec()),
            compression: Compression::Deflated,
        }
    }

    #[test]
    fn rewrites_ui_version_for_current_root() {
        let mut entries = vec![description(
            r#"<?xml version="1.0"?><theme><uiVersion>15</uiVersion><title>T</title></theme>"#,
        )];
        force_ui_version_in_entries(&mut entries, 999).unwrap();
        let text = String::from_utf8_lossy(entries[0].bytes());
        assert!(text.contains("<uiVersion>999</uiVersion>"), "{text}");
        assert!(text.contains("<title>T</title>"));
    }

    #[test]
    fn adds_ui_version_when_missing() {
        let mut entries = vec![description(r#"<MIUI-Theme><title>T</title></MIUI-Theme>"#)];
        force_ui_version_in_entries(&mut entries, 999).unwrap();
        let text = String::from_utf8_lossy(entries[0].bytes());
        assert!(text.contains("<uiVersion>999</uiVersion>"), "{text}");
    }

    #[test]
    fn never_lowers_ui_version() {
        let mut entries = vec![description(r#"<theme><uiVersion>18</uiVersion></theme>"#)];
        force_ui_version_in_entries(&mut entries, 17).unwrap();
        assert!(String::from_utf8_lossy(entries[0].bytes()).contains("<uiVersion>18</uiVersion>"));
    }

    #[test]
    fn rejects_missing_description() {
        let mut entries = vec![ExportEntry {
            path: "icons".into(),
            data: ExportData::Owned(b"PK".to_vec()),
            compression: Compression::Deflated,
        }];
        assert!(force_ui_version_in_entries(&mut entries, 999).is_err());
    }
}

// ---------------------------------------------------------------------------
// inventory (saved lock screen pieces)

#[tauri::command]
pub async fn inventory_list(app: AppHandle) -> AppResult<Vec<serde_json::Value>> {
    blocking(app, |state, _| crate::inventory::list(&state.paths)).await
}

#[tauri::command]
pub async fn inventory_save(app: AppHandle, item: serde_json::Value, files: Vec<crate::inventory::InventoryFile>) -> AppResult<serde_json::Value> {
    blocking(app, move |state, _| crate::inventory::save(&state.paths, item, files)).await
}

#[tauri::command]
pub async fn inventory_update(app: AppHandle, id: String, patch: serde_json::Value) -> AppResult<serde_json::Value> {
    blocking(app, move |state, _| crate::inventory::update(&state.paths, &id, patch)).await
}

#[tauri::command]
pub async fn inventory_delete(app: AppHandle, id: String) -> AppResult<()> {
    blocking(app, move |state, _| crate::inventory::delete(&state.paths, &id)).await
}

#[tauri::command]
pub async fn inventory_files(app: AppHandle, id: String) -> AppResult<Vec<crate::inventory::InventoryFile>> {
    blocking(app, move |state, _| crate::inventory::files(&state.paths, &id)).await
}

// ----- AI assistant ---------------------------------------------------------

#[tauri::command]
pub async fn ai_settings(app: AppHandle) -> AppResult<crate::ai::AiSettingsView> {
    blocking(app, |state, _| Ok(crate::ai::get_settings(&state.paths.config))).await
}

#[tauri::command]
pub async fn ai_settings_update(app: AppHandle, patch: crate::ai::AiSettingsPatch) -> AppResult<crate::ai::AiSettingsView> {
    blocking(app, move |state, _| crate::ai::update_settings(&state.paths.config, patch)).await
}

#[tauri::command]
pub async fn ai_detect_aiproxy(app: AppHandle) -> AppResult<crate::ai::AiProxyDetection> {
    blocking(app, |state, app| crate::ai::detect_aiproxy(&state.paths.config, &user_agent(app))).await
}

/// Which AI programs (Claude Code, Codex) are installed and signed in.
#[tauri::command]
pub async fn ai_cli_status(app: AppHandle) -> AppResult<Vec<crate::ai_cli::CliStatus>> {
    blocking(app, |state, _| Ok(crate::ai_cli::status(&crate::ai::cli_folder(&state.paths.config)))).await
}

#[tauri::command]
pub async fn ai_models(app: AppHandle, provider: Option<String>) -> AppResult<Vec<String>> {
    blocking(app, move |state, app| crate::ai::models(&state.paths.config, provider.as_deref(), &user_agent(app))).await
}

/// Stream one chat completion; pieces arrive as `ai-stream` events.
#[tauri::command]
pub async fn ai_chat(app: AppHandle, request_id: String, body: serde_json::Value) -> AppResult<crate::ai::ChatReply> {
    blocking(app, move |state, app| {
        crate::ai::chat(&state.paths.config, &user_agent(app), &request_id, body, |delta| {
            let _ = app.emit("ai-stream", delta);
        })
    })
    .await
}

#[tauri::command]
pub fn ai_cancel(request_id: String) {
    crate::ai::cancel(&request_id);
}

// ----- Live weather for the Try it playground -------------------------------

/// Hosts the playground's Live mode may ask (location from the IP address, then the weather).
const LIVE_HOSTS: &[&str] = &["ipwho.is", "ipapi.co", "ipinfo.io", "api.open-meteo.com"];

fn live_host(url: &str) -> Option<&'static str> {
    let rest = url.strip_prefix("https://")?;
    let host = rest.split(['/', '?', '#']).next()?;
    LIVE_HOSTS.iter().copied().find(|h| *h == host)
}

/// GET a JSON answer for Live mode. Done here rather than in the window, where the
/// request can fail with "Failed to fetch" (cross-origin rules, proxies, blocked origins).
#[tauri::command]
pub async fn live_get_json(app: AppHandle, url: String) -> AppResult<String> {
    blocking(app, move |_, app| {
        let host = live_host(&url).ok_or_else(|| AppError::new("invalid_input", "That address is not one Live mode uses."))?;
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .timeout_global(Some(std::time::Duration::from_secs(12)))
            .http_status_as_error(false)
            .user_agent(user_agent(app))
            .build()
            .into();
        let mut response = agent
            .get(&url)
            .header("Accept", "application/json")
            .call()
            .map_err(|e| AppError::new("network", format!("Could not reach {host}: {e}")))?;
        let status = response.status().as_u16();
        if !response.status().is_success() {
            return Err(AppError::new("network", format!("{host} answered {status}")));
        }
        response
            .body_mut()
            .with_config()
            .limit(1 << 20)
            .read_to_string()
            .map_err(|e| AppError::new("network", format!("Could not read the answer from {host}: {e}")))
    })
    .await
}

#[cfg(test)]
mod live_tests {
    use super::live_host;

    #[test]
    fn only_known_https_hosts() {
        assert_eq!(live_host("https://api.open-meteo.com/v1/forecast?x=1"), Some("api.open-meteo.com"));
        assert_eq!(live_host("https://ipwho.is/?fields=city"), Some("ipwho.is"));
        assert_eq!(live_host("http://ipwho.is/"), None);
        assert_eq!(live_host("https://ipwho.is.evil.com/"), None);
        assert_eq!(live_host("https://evil.com/?h=ipwho.is"), None);
    }
}

// ----- icon packs ------------------------------------------------------------

/// The icon pack the import dialog has open, so restyling the samples does not
/// read a large APK again each time.
static OPEN_ICON_PACK: std::sync::Mutex<Option<(String, Arc<crate::iconpack::Pack>)>> = std::sync::Mutex::new(None);

fn icon_pack(path: &str) -> AppResult<Arc<crate::iconpack::Pack>> {
    let mut open = lock(&OPEN_ICON_PACK);
    if let Some((_, pack)) = open.as_ref().filter(|(p, _)| p == path) {
        return Ok(pack.clone());
    }
    let pack = Arc::new(crate::iconpack::Pack::open(Path::new(path))?);
    *open = Some((path.to_string(), pack.clone()));
    Ok(pack)
}

fn icon_painter(style: &crate::iconpack::Style) -> AppResult<crate::iconpack::Painter> {
    crate::iconpack::Painter::new(style).ok_or_else(|| AppError::invalid("Colours must look like #ff6a1a."))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IconPackInfo {
    pub name: String,
    pub package: String,
    pub icons: usize,
    /// Packages of the apps the pack covers.
    pub apps: Vec<String>,
}

#[tauri::command]
pub async fn icon_pack_open(app: AppHandle, path: String) -> AppResult<IconPackInfo> {
    blocking(app, move |_, _| {
        // Picking a file again reads it again: it may have been replaced.
        lock(&OPEN_ICON_PACK).take();
        let pack = icon_pack(&path)?;
        Ok(IconPackInfo {
            name: pack.apk.name.clone(),
            package: pack.apk.package.clone(),
            icons: pack.icon_count(),
            apps: pack.packages().into_iter().map(String::from).collect(),
        })
    })
    .await
}

/// Frees the pack when the dialog closes.
#[tauri::command]
pub async fn icon_pack_close(app: AppHandle) -> AppResult<()> {
    blocking(app, |_, _| {
        lock(&OPEN_ICON_PACK).take();
        Ok(())
    })
    .await
}

/// The icons of a few apps, drawn as the import would draw them.
#[tauri::command]
pub async fn icon_pack_samples(
    app: AppHandle,
    path: String,
    packages: Vec<String>,
    style: crate::iconpack::Style,
) -> AppResult<Vec<GeneratedFile>> {
    blocking(app, move |_, _| {
        let pack = icon_pack(&path)?;
        let painter = icon_painter(&style)?;
        let only = packages.into_iter().take(24).collect();
        let mut plan = pack.plan(&only);
        plan.retain(|name, _| only.contains(name));
        let (icons, _) = pack.draw(&plan, &painter);
        Ok(icons.into_iter().map(|(path, data)| GeneratedFile { path, data, nine: None }).collect())
    })
    .await
}

/// What the pack puts around icons it does not have.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IconPackLook {
    pub patterns: Vec<Vec<u8>>,
    pub mask: Option<Vec<u8>>,
    pub border: Option<Vec<u8>>,
    pub scale: f32,
}

#[tauri::command]
pub async fn icon_pack_look(app: AppHandle, path: String) -> AppResult<Option<IconPackLook>> {
    blocking(app, move |_, _| {
        let pieces = icon_pack(&path)?.pieces();
        Ok(pieces.map(|p| IconPackLook { patterns: p.patterns, mask: p.mask, border: p.border, scale: p.scale }))
    })
    .await
}

/// Use the pack's look for the apps it has no icon for.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LookChoice {
    /// Which of the pack's plates.
    pub pattern: usize,
    /// Where `transform_config.xml` goes, and what it says.
    pub config_path: String,
    pub config: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppIcon {
    pub name: String,
    pub package: String,
    pub png: Vec<u8>,
    /// Drawn in layers to the edges, for the phone to cut to a shape.
    pub layered: bool,
}

/// The icon an app (`.apk`) brings along.
#[tauri::command]
pub async fn app_icon(app: AppHandle, path: String) -> AppResult<AppIcon> {
    blocking(app, move |_, _| {
        let apk = crate::resources::apk::Apk::open(Path::new(&path))?;
        let icon = crate::iconpack::launcher_icon(&apk).ok_or_else(|| AppError::invalid("This app's icon could not be read."))?;
        let name = if apk.name.trim().is_empty() { apk.package.clone() } else { apk.name.clone() };
        Ok(AppIcon { name, package: apk.package.clone(), png: icon.png, layered: icon.layered })
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IconPackImport {
    pub snapshot: ProjectSnapshot,
    pub result: BulkResult,
    /// Icons in a format this app cannot draw.
    pub failed: Vec<String>,
}

/// Adds the pack's icons for these apps to the theme, replacing the ones it has, as one undoable change, and remembers
/// where they came from for the proof of copyright.
#[tauri::command]
pub async fn icon_pack_import(
    app: AppHandle,
    path: String,
    folder: String,
    packages: Vec<String>,
    style: crate::iconpack::Style,
    look: Option<LookChoice>,
) -> AppResult<IconPackImport> {
    blocking(app, move |state, _| {
        let pack = icon_pack(&path)?;
        let painter = icon_painter(&style)?;
        let (icons, failed) = pack.draw(&pack.plan(&packages.into_iter().collect()), &painter);
        if icons.is_empty() && look.is_none() {
            return Err(AppError::invalid("None of these icons could be drawn."));
        }
        let mut items: Vec<(String, Vec<u8>)> = icons.into_iter().map(|(name, png)| (paths::join(&folder, &format!("{name}.png")), png)).collect();
        if let Some(choice) = look {
            let mut pieces = pack.pieces().ok_or_else(|| AppError::invalid("This pack has no plate for other apps."))?;
            let pattern = (choice.pattern < pieces.patterns.len()).then(|| pieces.patterns.swap_remove(choice.pattern));
            // A piece the pack lacks is written too, or an older one of the theme or the phone's own would be mixed in.
            let plain = crate::iconpack::plain_piece;
            for (name, png) in [
                ("icon_pattern", pattern.unwrap_or_else(|| plain(false))),
                ("icon_mask", pieces.mask.unwrap_or_else(|| plain(true))),
                ("icon_border", pieces.border.unwrap_or_else(|| plain(false))),
            ] {
                items.push((paths::join(&folder, &format!("{name}.png")), png));
            }
            items.push((choice.config_path, choice.config.into_bytes()));
        }
        with_main(state, |project| {
            let origin = crate::provenance::Source {
                title: pack.apk.name.clone(),
                author: String::new(),
                origin: format!("Icon pack · {}", if pack.apk.package.is_empty() { &pack.apk.name } else { &pack.apk.package }),
            };
            let credit = Credit { title: origin.title.clone(), author: String::new(), file: origin.origin.clone() };
            let result = project.bring_in(items, ConflictPolicy::Overwrite, &format!("Import icons from {}", pack.apk.name), Some(credit))?;
            remember_origin(state, project, origin, &result.written);
            Ok(IconPackImport { snapshot: snapshot(project, "main"), result, failed })
        })
    })
    .await
}
