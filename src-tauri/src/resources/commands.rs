//! Tauri commands of the stock resource browser.

use super::apk::is_package;
use super::{Found, PictureDetails, Stock, StockList, Use};
use crate::commands::{adb_for, blocking, finish_op, register_op, remember_origin, with_main, BulkResponse};
use crate::error::{AppError, AppResult};
use crate::project::snapshot::snapshot;
use crate::project::Credit;
use crate::provenance::Source;
use crate::state::{lock, AppState};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::AppHandle;

const MAX_TAKEN: usize = 1000;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StockInfo {
    pub package: String,
    pub name: String,
    pub version: String,
    pub path: String,
    pub folder: bool,
    /// A copy read from the phone, kept by this app.
    pub kept: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StockOpened {
    pub info: StockInfo,
    pub list: StockList,
}

fn kept_dir(state: &AppState) -> PathBuf {
    state.paths.data.join("stock")
}

fn stock(state: &AppState, package: &str) -> AppResult<Arc<Stock>> {
    lock(&state.stock).get(package).cloned().ok_or_else(|| AppError::not_found("This app is not open any more. Add it again."))
}

fn open(state: &AppState, path: &Path) -> AppResult<StockOpened> {
    let stock = Arc::new(Stock::open(path)?);
    let info = StockInfo {
        package: stock.package().to_string(),
        name: stock.name().to_string(),
        version: stock.version().to_string(),
        path: path.to_string_lossy().into_owned(),
        folder: stock.folder,
        kept: path.starts_with(kept_dir(state)),
    };
    let list = stock.list();
    lock(&state.stock).insert(info.package.clone(), stock);
    Ok(StockOpened { info, list })
}

/// Reads an app (`.apk`) or the folder one was unpacked into.
#[tauri::command]
pub async fn stock_open(app: AppHandle, path: String) -> AppResult<StockOpened> {
    blocking(app, move |state, _| open(state, Path::new(&path))).await
}

/// The apps in a folder, such as an unpacked system image.
#[tauri::command]
pub async fn stock_find(app: AppHandle, folder: String) -> AppResult<Vec<Found>> {
    blocking(app, move |_, _| super::find(Path::new(&folder))).await
}

/// Forgets an app. A copy read from the phone is deleted; the user's own files are left alone.
#[tauri::command]
pub async fn stock_close(app: AppHandle, package: String, path: String) -> AppResult<()> {
    blocking(app, move |state, _| {
        lock(&state.stock).remove(&package);
        let path = Path::new(&path);
        if path.parent() == Some(kept_dir(state).as_path()) && path.extension().is_some_and(|e| e == "apk") {
            let _ = std::fs::remove_file(path);
        }
        Ok(())
    })
    .await
}

/// Reads an app from the connected phone. Nothing on the phone changes.
#[tauri::command]
pub async fn stock_from_phone(app: AppHandle, serial: String, package: String, op_id: Option<String>) -> AppResult<StockOpened> {
    blocking(app, move |state, app| {
        if !is_package(&package) {
            return Err(AppError::invalid("That is not a package name."));
        }
        let folder = kept_dir(state);
        std::fs::create_dir_all(&folder).map_err(|e| AppError::io(format!("Could not create {}", folder.display()), e))?;
        let (partial, path) = (folder.join(format!("{package}.part")), folder.join(format!("{package}.apk")));
        let cancel = register_op(state, &op_id);
        let result = adb_for(state, app).and_then(|adb| adb.pull_app(&serial, &package, &partial, cancel));
        finish_op(state, &op_id);
        if let Err(error) = result {
            let _ = std::fs::remove_file(&partial);
            return Err(error);
        }
        // An older copy cannot be replaced while it is open.
        lock(&state.stock).remove(&package);
        std::fs::rename(&partial, &path).map_err(|e| AppError::io(format!("Could not save {}", path.display()), e))?;
        open(state, &path)
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StockDetails {
    pub picture: Option<PictureDetails>,
    pub uses: Vec<Use>,
}

/// `kind`: `color`, `size` or `picture`.
#[tauri::command]
pub async fn stock_details(app: AppHandle, package: String, kind: String, name: String) -> AppResult<StockDetails> {
    blocking(app, move |state, _| {
        let stock = stock(state, &package)?;
        Ok(StockDetails { picture: if kind == "picture" { stock.details(&name) } else { None }, uses: stock.uses(&kind, &name) })
    })
    .await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TakeItem {
    pub name: String,
    /// The look in dark mode.
    pub night: bool,
    /// Where `res/` is in the theme: `com.android.settings!/nightmode/`.
    pub folder: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TakeResponse {
    #[serde(flatten)]
    pub written: BulkResponse,
    /// Pictures that cannot be copied: the phone draws them from several others.
    pub failed: Vec<String>,
}

/// Copies pictures of an app into the theme as one undoable change, replacing
/// `remove`, and remembers where they came from for the proof of copyright.
#[tauri::command]
pub async fn stock_take(app: AppHandle, package: String, items: Vec<TakeItem>, remove: Vec<String>, label: String) -> AppResult<TakeResponse> {
    blocking(app, move |state, _| {
        let stock = stock(state, &package)?;
        if items.len() > MAX_TAKEN {
            return Err(AppError::new("limit", format!("That is a lot at once. Copy up to {MAX_TAKEN} pictures.")));
        }
        let mut files = Vec::new();
        let mut failed = Vec::new();
        for item in items {
            match stock.take(&item.name, item.night) {
                Some(taken) => files.push((format!("{}res/{}", item.folder, taken.path), taken.data)),
                None => failed.push(item.name),
            }
        }
        failed.dedup();
        if files.is_empty() {
            return Err(AppError::invalid("The phone puts this picture together from others, so there is no file to copy. Use a picture of your own instead."));
        }
        with_main(state, |project| {
            let version = stock.version();
            let origin = Source {
                title: stock.name().to_string(),
                author: String::new(),
                origin: format!("Stock app · {package}{}{version}", if version.is_empty() { "" } else { " " }),
            };
            let credit = Credit { title: origin.title.clone(), author: String::new(), file: origin.origin.clone() };
            let result = project.write_generated(files, &remove, &label, Some(credit))?;
            remember_origin(state, project, origin, &result.written);
            Ok(TakeResponse { written: BulkResponse { snapshot: snapshot(project, "main"), result }, failed })
        })
    })
    .await
}
