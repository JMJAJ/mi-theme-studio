//! Shared application state managed by Tauri.

use crate::adb::AdbLogEntry;
use crate::project::Project;
use crate::resources::Stock;
use crate::storage::{AppPaths, Settings};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex, MutexGuard};

pub const MAX_SCREENSHOTS: usize = 12;
pub const MAX_ADB_LOG: usize = 500;

pub struct Screenshot {
    pub id: u64,
    pub serial: String,
    pub model: Option<String>,
    pub at_ms: u64,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub data: Arc<Vec<u8>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenshotInfo {
    pub id: u64,
    pub serial: String,
    pub model: Option<String>,
    pub at_ms: u64,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub bytes: usize,
}

impl Screenshot {
    pub fn info(&self) -> ScreenshotInfo {
        ScreenshotInfo {
            id: self.id,
            serial: self.serial.clone(),
            model: self.model.clone(),
            at_ms: self.at_ms,
            width: self.width,
            height: self.height,
            bytes: self.data.len(),
        }
    }
}

pub struct AppState {
    pub main: Mutex<Option<Project>>,
    pub reference: Mutex<Option<Project>>,
    /// Additional read-only packages held by the Theme Mixer. The legacy
    /// `reference` slot remains separate for the file explorer reference view.
    pub composition_sources: Mutex<HashMap<String, Project>>,
    /// Apps open in the stock resource browser, by package name.
    pub stock: Mutex<BTreeMap<String, Arc<Stock>>>,
    pub screenshots: Mutex<Vec<Screenshot>>,
    pub operations: Mutex<HashMap<String, Arc<AtomicBool>>>,
    pub settings: Mutex<Settings>,
    pub adb_log: Mutex<VecDeque<AdbLogEntry>>,
    /// History position captured by the last autosave.
    pub last_autosave: Mutex<Option<Option<u64>>>,
    pub paths: AppPaths,
    pub mirror: Mutex<Option<crate::adb::mirror::Mirror>>,
    /// In-app mirror stream.
    pub stream: Mutex<Option<crate::adb::stream::Stream>>,
    /// Bundled resources (scrcpy).
    pub resource_dir: Option<std::path::PathBuf>,
}

impl AppState {
    pub fn new(paths: AppPaths, settings: Settings) -> Self {
        Self {
            main: Mutex::new(None),
            reference: Mutex::new(None),
            composition_sources: Mutex::new(HashMap::new()),
            stock: Mutex::new(BTreeMap::new()),
            screenshots: Mutex::new(Vec::new()),
            operations: Mutex::new(HashMap::new()),
            settings: Mutex::new(settings),
            adb_log: Mutex::new(VecDeque::new()),
            last_autosave: Mutex::new(None),
            paths,
            mirror: Mutex::new(None),
            stream: Mutex::new(None),
            resource_dir: None,
        }
    }
}

/// Runs `f` on the package a UI slot names: `main`, `ref`, or the id of a
/// Theme Mixer source. `None` when nothing is open there.
pub fn with_slot<T>(state: &AppState, slot: &str, f: impl FnOnce(Option<&Project>) -> T) -> T {
    match slot {
        "main" => f(lock(&state.main).as_ref()),
        "ref" => f(lock(&state.reference).as_ref()),
        id => f(lock(&state.composition_sources).get(id)),
    }
}

/// Lock a mutex, recovering from poisoning (a panic in another command must
/// not make the editor unusable).
pub fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}
