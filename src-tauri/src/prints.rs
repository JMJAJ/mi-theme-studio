//! A fingerprint of every part of a theme, to tell what changed between two versions: what
//! to write in the change log, and whether the preview pictures still show the theme.

use crate::commands::blocking;
use crate::error::{AppError, AppResult};
use crate::package::archive::Limits;
use crate::package::paths::split_nested;
use crate::project::classify::component_of;
use crate::project::Project;
use crate::state::lock;
use serde::Serialize;
use std::collections::BTreeMap;
use std::path::Path;
use tauri::AppHandle;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PartPrint {
    /// Component id (`icons`, `lockscreen`), or the part's own name where one id covers
    /// many (`com.android.mms`, `clock_2x4`).
    pub part: String,
    pub files: usize,
    pub hash: String,
}

fn part_of(path: &str) -> Option<String> {
    match component_of(path) {
        "metadata" => None,
        "apps" | "widgets" | "other" => Some(split_nested(path).0.split('/').next().unwrap_or(path).to_string()),
        id => Some(id.to_string()),
    }
}

/// Names, order and contents count; dates and compression do not.
pub fn prints<'a>(files: impl IntoIterator<Item = (&'a str, &'a [u8])>) -> Vec<PartPrint> {
    let mut parts: BTreeMap<String, Vec<(&str, String)>> = BTreeMap::new();
    for (path, data) in files {
        if let Some(part) = part_of(path) {
            parts.entry(part).or_default().push((path, crate::provenance::sha1_hex(data)));
        }
    }
    parts
        .into_iter()
        .map(|(part, mut files)| {
            files.sort();
            let text: String = files.iter().map(|(path, hash)| format!("{path}\0{hash}\n")).collect();
            PartPrint { part, files: files.len(), hash: crate::provenance::sha1_hex(text.as_bytes()) }
        })
        .collect()
}

fn of_project(project: &Project) -> Vec<PartPrint> {
    prints(project.files.iter().map(|(p, b)| (p.as_str(), b.data.as_slice())))
}

/// Fingerprints of the open theme, or of a package on disk (an earlier version of it).
#[tauri::command]
pub async fn theme_prints(app: AppHandle, path: Option<String>) -> AppResult<Vec<PartPrint>> {
    blocking(app, move |state, _| {
        if let Some(path) = path {
            let path = Path::new(&path);
            let data = std::fs::read(path).map_err(|e| AppError::io(format!("Could not read {}", path.display()), e))?;
            let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            return Ok(of_project(&Project::from_bytes(&data, &name, None, Limits::default())?));
        }
        let guard = lock(&state.main);
        Ok(of_project(guard.as_ref().ok_or_else(AppError::no_project)?))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_part_changes_with_its_files_only() {
        let theme: Vec<(&str, &[u8])> = vec![
            ("description.xml", b"<theme/>"),
            ("icons!/res/drawable-xxhdpi/a.png", b"a"),
            ("icons!/res/drawable-xxhdpi/b.png", b"b"),
            ("com.android.mms!/theme_values.xml", b"m"),
            ("clock_2x4!/manifest.xml", b"c"),
            ("preview/en_US_icons_0.jpg", b"p"),
        ];
        let before = prints(theme.clone());
        assert_eq!(before.iter().map(|p| (p.part.as_str(), p.files)).collect::<Vec<_>>(), [("clock_2x4", 1), ("com.android.mms", 1), ("icons", 2), ("previews", 1)]);
        let mut reordered = theme.clone();
        reordered.reverse();
        assert_eq!(prints(reordered), before);
        let mut edited = theme.clone();
        edited[1].1 = b"new";
        edited[0].1 = b"<theme><version>2</version></theme>";
        let after = prints(edited);
        let changed: Vec<&str> = before.iter().zip(&after).filter(|(a, b)| a != b).map(|(a, _)| a.part.as_str()).collect();
        assert_eq!(changed, ["icons"]);
    }
}
