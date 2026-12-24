//! An app's own resources, read straight from its `.apk` or from a folder it was
//! unpacked into. Nothing is installed, run or changed, and nothing is extracted.
//!
//! Resources are found through the resource table, because release builds shorten
//! file names (`res/a4.png`). A folder unpacked by a tool has readable files
//! instead; the same table is then built from them.

use super::binary::{self, Config, Element, Mode, Table, Value};
use crate::error::{AppError, AppResult};
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{BufReader, Read, Seek};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

const MAX_ENTRY_BYTES: u64 = 128 * 1024 * 1024;
pub(crate) const MAX_ENTRIES: usize = 200_000;
/// Folders inside folders; resources are never this deep.
const MAX_DEPTH: usize = 12;

pub trait Source: Read + Seek + Send {}
impl<T: Read + Seek + Send> Source for T {}

enum Files {
    Zip(Mutex<zip::ZipArchive<Box<dyn Source>>>),
    Folder(PathBuf),
}

/// Copies share everything but the mode.
#[derive(Clone)]
pub struct Apk {
    files: Arc<Files>,
    entries: Arc<HashSet<String>>,
    /// Drawable name → image file, for apps whose resource table has no entry.
    by_name: Arc<HashMap<String, String>>,
    pub table: Arc<Table>,
    pub name: String,
    pub package: String,
    pub version: String,
    /// The app's own icon.
    pub launcher: Option<Value>,
    pub mode: Mode,
}

fn unreadable(what: &str) -> AppError {
    AppError::invalid(format!("This file could not be read as an Android app: {what}."))
}

pub fn read_file(path: &Path) -> AppResult<Box<dyn Source>> {
    let file = File::open(path).map_err(|e| AppError::io(format!("Could not read {}", path.display()), e))?;
    Ok(Box::new(BufReader::new(file)))
}

/// A name that can be part of a path in a theme.
pub fn is_package(name: &str) -> bool {
    !name.is_empty() && name.len() <= 200 && !name.starts_with('.') && !name.contains("..") && name.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
}

impl Apk {
    pub fn open(path: &Path) -> AppResult<Self> {
        if path.is_dir() {
            Self::from_folder(path)
        } else {
            Self::from_source(read_file(path)?)
        }
    }

    pub fn from_source(source: Box<dyn Source>) -> AppResult<Self> {
        let mut app = Self::zip(source)?;
        app.read_table()?;
        app.read_manifest();
        Ok(app)
    }

    fn zip(source: Box<dyn Source>) -> AppResult<Self> {
        let archive = zip::ZipArchive::new(source).map_err(|_| unreadable("it is not an APK"))?;
        if archive.len() > MAX_ENTRIES {
            return Err(AppError::new("limit", "The app has too many files."));
        }
        let entries = archive.file_names().filter_map(|n| n.ok()).map(|n| n.into_owned()).collect();
        Ok(Self::new(Files::Zip(Mutex::new(archive)), entries))
    }

    fn from_folder(folder: &Path) -> AppResult<Self> {
        let mut entries = HashSet::new();
        list(folder, "", 0, &mut entries)?;
        let mut app = Self::new(Files::Folder(folder.to_path_buf()), entries);
        if app.entries.contains("resources.arsc") {
            app.read_table()?;
        } else {
            app.table = Arc::new(app.table_from_files());
        }
        app.read_manifest();
        if !is_package(&app.package) {
            // The way a theme and Xiaomi's own editor keep an app's files: a folder named after it.
            app.package = folder.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        }
        Ok(app)
    }

    fn new(files: Files, entries: HashSet<String>) -> Self {
        let by_name = entries
            .iter()
            .filter(|e| e.starts_with("res/drawable") || e.starts_with("res/mipmap") || e.starts_with("assets/"))
            .filter_map(|e| {
                let (stem, ext) = e.rsplit('/').next()?.split_once('.')?;
                matches!(ext, "png" | "webp" | "jpg").then(|| (stem.to_string(), e.clone()))
            })
            .collect();
        Self {
            files: Arc::new(files),
            entries: Arc::new(entries),
            by_name: Arc::new(by_name),
            table: Arc::default(),
            name: String::new(),
            package: String::new(),
            version: String::new(),
            launcher: None,
            mode: Mode::Plain,
        }
    }

    /// The same app, seen in another mode.
    pub fn at(&self, mode: Mode) -> Self {
        Self { mode, ..self.clone() }
    }

    /// Only the package name, without reading the resources.
    pub fn package_of(path: &Path) -> Option<String> {
        let mut app = Self::zip(read_file(path).ok()?).ok()?;
        app.read_manifest();
        is_package(&app.package).then_some(app.package)
    }

    fn read_table(&mut self) -> AppResult<()> {
        if let Some(data) = self.read("resources.arsc") {
            self.table = Arc::new(Table::parse(&data).ok_or_else(|| unreadable("its resource table is damaged"))?);
        }
        Ok(())
    }

    fn read_manifest(&mut self) {
        let Some(manifest) = self.read("AndroidManifest.xml").and_then(|d| self.parse(&d)) else { return };
        self.package = manifest.text("package").unwrap_or_default().to_string();
        self.version = self.string(manifest.get("versionName")).unwrap_or_default();
        let app = manifest.children.iter().find(|c| c.name == "application");
        self.name = app.and_then(|a| self.string(a.get("label"))).unwrap_or_default();
        self.launcher = app.and_then(|a| a.get("icon")).cloned();
    }

    /// The table of an unpacked app: the entries of its values files, and its other files by folder and name.
    fn table_from_files(&self) -> Table {
        let mut table = Table::default();
        let mut paths: Vec<&String> = self.entries.iter().collect();
        paths.sort();
        for path in paths {
            let (night, inner) = match path.strip_prefix("nightmode/") {
                Some(inner) => (true, inner),
                None => (false, path.as_str()),
            };
            if inner == "theme_values.xml" {
                self.add_values(&mut table, path, Config { night, ..Config::default() });
                continue;
            }
            let Some((folder, file)) = inner.strip_prefix("res/").and_then(|p| p.split_once('/')) else { continue };
            let (kind, qualifiers) = folder.split_once('-').unwrap_or((folder, ""));
            let mut config = Config::from_folder(qualifiers);
            config.night |= night;
            if kind == "values" {
                self.add_values(&mut table, path, config);
            } else if let Some((name, _)) = file.split_once('.').filter(|(name, _)| !name.is_empty() && !file.contains('/')) {
                let id = table.id_or_new(kind, name);
                table.add(id, config, Value::Text(path.clone()));
            }
        }
        table
    }

    fn add_values(&self, table: &mut Table, path: &str, config: Config) {
        let Some(root) = self.read(path).and_then(|d| values(&String::from_utf8_lossy(&d))) else { return };
        for (kind, name, text) in root {
            if kind == "string" && config != Config::default() {
                continue;
            }
            let id = table.id_or_new(&kind, &name);
            // What it points to may come later, so its id is set aside now.
            if let Some((other, target)) = text.trim().strip_prefix('@').and_then(|t| t.split_once('/')).filter(|(k, _)| !k.contains(':')) {
                table.id_or_new(other, target);
            }
            let known = |target: &str| reference(table, target);
            let value = if kind == "string" { None } else { binary::written(&text, &known) };
            table.add(id, config, value.unwrap_or(Value::Text(text)));
        }
    }

    pub fn has(&self, path: &str) -> bool {
        self.entries.contains(path)
    }

    pub fn read(&self, path: &str) -> Option<Vec<u8>> {
        if !self.has(path) {
            return None;
        }
        let mut data = Vec::new();
        match &*self.files {
            Files::Zip(archive) => {
                let mut archive = crate::state::lock(archive);
                archive.by_name(path).ok()?.take(MAX_ENTRY_BYTES + 1).read_to_end(&mut data).ok()?;
            }
            Files::Folder(folder) => {
                File::open(folder.join(path)).ok()?.take(MAX_ENTRY_BYTES + 1).read_to_end(&mut data).ok()?;
            }
        }
        (data.len() as u64 <= MAX_ENTRY_BYTES).then_some(data)
    }

    /// An XML file, compiled or readable.
    pub fn parse(&self, data: &[u8]) -> Option<Element> {
        if binary::is_binary_xml(data) {
            return binary::parse_xml(data);
        }
        let text = std::str::from_utf8(data).ok()?.trim_start_matches('\u{feff}').trim_start();
        text.starts_with('<').then(|| binary::read_xml(text, &|target| reference(&self.table, target)))?
    }

    /// An XML resource by reference or path.
    pub fn xml(&self, value: &Value) -> Option<Element> {
        let path = match value {
            Value::Text(path) => path.clone(),
            Value::Reference(id) => match self.simple(*id)? {
                Value::Text(path) => path.clone(),
                _ => return None,
            },
            _ => return None,
        };
        self.parse(&self.read(&path)?)
    }

    /// The value of a simple resource in this mode.
    pub fn simple(&self, id: u32) -> Option<&Value> {
        self.table.simple(id, self.mode)
    }

    pub fn string(&self, value: Option<&Value>) -> Option<String> {
        match value? {
            Value::Text(s) => Some(s.clone()),
            Value::Reference(id) => match self.simple(*id)? {
                Value::Text(s) => Some(s.clone()),
                _ => None,
            },
            _ => None,
        }
    }

    pub fn number(&self, value: Option<&Value>) -> Option<f32> {
        let value = match value? {
            Value::Reference(id) => self.simple(*id)?,
            v => v,
        };
        match value {
            Value::Number(n) | Value::Dimension(n, _) | Value::Fraction(n) => Some(*n),
            Value::Int(i) => Some(*i as i32 as f32),
            _ => None,
        }
    }

    /// `0xAARRGGBB` of a colour, a colour resource or a colour state list.
    pub fn color(&self, value: Option<&Value>) -> Option<u32> {
        let value = match value? {
            Value::Reference(id) => match framework_color(*id) {
                Some(c) => return Some(c),
                None => self.simple(*id)?,
            },
            v => v,
        };
        match value {
            Value::Color(c) => Some(*c),
            Value::Text(path) if path.ends_with(".xml") => {
                let list = self.xml(value).filter(|e| e.name == "selector")?;
                // The last item is the one without a state.
                match list.children.last()?.get("color")? {
                    Value::Color(c) => Some(*c),
                    Value::Reference(id) => match framework_color(*id).map_or_else(|| self.simple(*id).cloned(), |c| Some(Value::Color(c)))? {
                        Value::Color(c) => Some(c),
                        _ => None,
                    },
                    _ => None,
                }
            }
            _ => None,
        }
    }

    /// Variants of a drawable, best first: scalable, then the largest bitmap.
    pub fn sorted(&self, id: u32) -> Vec<&(Config, Value)> {
        let mut all: Vec<_> = self.table.variants(id).iter().collect();
        all.sort_by_key(|(c, _)| {
            let density = if c.density == binary::ANY_DENSITY { 0 } else { u16::MAX - c.density.min(0xfff0) };
            let (special, other, newest) = self.mode.order(c);
            (special, other, density, newest)
        });
        all
    }

    pub fn variants(&self, id: u32) -> Vec<Value> {
        self.sorted(id).into_iter().map(|(_, v)| v.clone()).collect()
    }

    /// Everything a drawable's name can stand for, best first.
    pub fn candidates(&self, drawable: &str) -> Vec<Value> {
        let mut out: Vec<Value> = ["drawable", "mipmap"]
            .iter()
            .filter_map(|kind| self.table.id(kind, drawable))
            .flat_map(|id| self.variants(id))
            .collect();
        out.extend(self.by_name.get(drawable).map(|p| Value::Text(p.clone())));
        out
    }
}

/// `@android:color/...` values that never change.
pub fn framework_color(id: u32) -> Option<u32> {
    match id {
        0x0106_000b => Some(0xffff_ffff),
        0x0106_000c => Some(0xff00_0000),
        0x0106_000d => Some(0),
        _ => None,
    }
}

/// The id of a written reference, without its `@`.
fn reference(table: &Table, target: &str) -> Option<u32> {
    match target {
        "android:color/white" => Some(0x0106_000b),
        "android:color/black" => Some(0x0106_000c),
        "android:color/transparent" => Some(0x0106_000d),
        _ => {
            let (kind, name) = target.split_once('/')?;
            if kind.starts_with("android:") {
                return None;
            }
            table.id(kind.rsplit(':').next()?, name)
        }
    }
}

/// Kind, name and text of every simple entry of a values file.
fn values(text: &str) -> Option<Vec<(String, String, String)>> {
    use quick_xml::events::Event;
    let mut reader = quick_xml::Reader::from_str(text.trim_start_matches('\u{feff}'));
    let mut out = Vec::new();
    let mut open: Option<(String, String, String)> = None;
    let mut depth = 0;
    loop {
        match reader.read_event().ok()? {
            Event::Start(tag) => {
                depth += 1;
                if depth != 2 {
                    continue;
                }
                let get = |name: &str| tag.try_get_attribute(name).ok().flatten().map(|a| a.value.into_owned());
                let mut kind = tag.local_name().as_ref().to_string();
                if kind == "item" {
                    kind = get("type").unwrap_or_default();
                }
                open = get("name").filter(|_| matches!(kind.as_str(), "color" | "dimen" | "drawable" | "string")).map(|name| (kind, name, String::new()));
            }
            Event::Text(part) => {
                if let Some((_, _, text)) = open.as_mut() {
                    text.push_str(&part);
                }
            }
            Event::End(_) => {
                if depth == 2 {
                    out.extend(open.take());
                }
                depth -= 1;
            }
            Event::Eof => return Some(out),
            _ => {}
        }
    }
}

/// Every file of a folder as a path with `/`. Links are left alone: they can lead anywhere.
fn list(folder: &Path, prefix: &str, depth: usize, out: &mut HashSet<String>) -> AppResult<()> {
    if depth > MAX_DEPTH {
        return Ok(());
    }
    let entries = std::fs::read_dir(folder).map_err(|e| AppError::io(format!("Could not read {}", folder.display()), e))?;
    for entry in entries.flatten() {
        let Ok(kind) = entry.file_type() else { continue };
        let path = format!("{prefix}{}", entry.file_name().to_string_lossy());
        if kind.is_dir() {
            // The code of an unpacked app is of no use here, and there is a lot of it.
            if depth > 0 || !(path.starts_with("smali") || matches!(path.as_str(), "original" | "build" | "lib" | "unknown" | "kotlin")) {
                list(&entry.path(), &format!("{path}/"), depth + 1, out)?;
            }
        } else if kind.is_file() {
            out.insert(path);
            if out.len() > MAX_ENTRIES {
                return Err(AppError::new("limit", "This folder has too many files. Pick the folder of one app."));
            }
        }
    }
    Ok(())
}
