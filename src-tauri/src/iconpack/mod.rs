//! Android icon packs (`.apk`) as a source of theme icons.
//!
//! An icon pack maps app activities to drawables in `appfilter.xml`. The pack is
//! read straight from the APK: nothing is installed or run, and nothing is
//! extracted to disk. Drawables are found through the resource table, because
//! release builds shorten file names (`res/a4.png`).
//!
//! Theme icons are named the way MIUI's `IconCustomizer` looks them up:
//! `<activity class>.png` when the class starts with the package name,
//! `<package>#<activity class>.png` when it does not, then `<package>.png`.

mod binary;
mod draw;

use crate::error::{AppError, AppResult};
use binary::{Element, Table, Value, ANY_DENSITY};
pub use draw::{Background, Painter, Shape, Style, SIZE};
use regex::Regex;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs::File;
use std::io::{BufReader, Read, Seek};
use std::path::Path;
use std::sync::Mutex;

const MAX_ENTRY_BYTES: u64 = 128 * 1024 * 1024;
const MAX_ENTRIES: usize = 200_000;
const MAX_MAPPINGS: usize = 200_000;

trait Source: Read + Seek + Send {}
impl<T: Read + Seek + Send> Source for T {}

#[derive(Debug, Clone, PartialEq)]
struct Mapping {
    package: String,
    activity: Option<String>,
    drawable: String,
}

pub struct Pack {
    archive: Mutex<zip::ZipArchive<Box<dyn Source>>>,
    entries: HashSet<String>,
    /// Drawable name → image file, for packs whose resource table has no entry.
    by_name: HashMap<String, String>,
    table: Table,
    mappings: Vec<Mapping>,
    pub name: String,
    pub package: String,
}

fn unreadable(what: &str) -> AppError {
    AppError::invalid(format!("This file is not an icon pack this app can read: {what}."))
}

impl Pack {
    pub fn open(path: &Path) -> AppResult<Self> {
        let file = File::open(path).map_err(|e| AppError::io(format!("Could not read {}", path.display()), e))?;
        Self::from_source(Box::new(BufReader::new(file)))
    }

    fn from_source(source: Box<dyn Source>) -> AppResult<Self> {
        let archive = zip::ZipArchive::new(source).map_err(|_| unreadable("it is not an APK"))?;
        if archive.len() > MAX_ENTRIES {
            return Err(AppError::new("limit", "The icon pack has too many files."));
        }
        let entries: HashSet<String> = archive.file_names().filter_map(|n| n.ok()).map(|n| n.into_owned()).collect();
        let by_name = entries
            .iter()
            .filter(|e| e.starts_with("res/drawable") || e.starts_with("res/mipmap") || e.starts_with("assets/"))
            .filter_map(|e| {
                let (stem, ext) = e.rsplit('/').next()?.split_once('.')?;
                matches!(ext, "png" | "webp" | "jpg").then(|| (stem.to_string(), e.clone()))
            })
            .collect();
        let mut pack = Self {
            archive: Mutex::new(archive),
            entries,
            by_name,
            table: Table::default(),
            mappings: Vec::new(),
            name: String::new(),
            package: String::new(),
        };
        if let Some(data) = pack.read("resources.arsc") {
            pack.table = Table::parse(&data).ok_or_else(|| unreadable("its resource table is damaged"))?;
        }
        pack.mappings = pack.appfilter().ok_or_else(|| unreadable("it has no appfilter.xml, the list of apps an icon pack covers"))?;
        if pack.mappings.is_empty() {
            return Err(unreadable("its appfilter.xml lists no apps"));
        }
        if let Some(manifest) = pack.read("AndroidManifest.xml").and_then(|d| binary::parse_xml(&d)) {
            pack.package = manifest.text("package").unwrap_or_default().to_string();
            let app = manifest.children.iter().find(|c| c.name == "application");
            pack.name = app.and_then(|a| pack.string(a.get("label"))).unwrap_or_default();
        }
        if pack.name.trim().is_empty() {
            pack.name = if pack.package.is_empty() { "Icon pack".into() } else { pack.package.clone() };
        }
        Ok(pack)
    }

    fn read(&self, path: &str) -> Option<Vec<u8>> {
        if !self.entries.contains(path) {
            return None;
        }
        let mut archive = crate::state::lock(&self.archive);
        let entry = archive.by_name(path).ok()?;
        let mut data = Vec::new();
        entry.take(MAX_ENTRY_BYTES + 1).read_to_end(&mut data).ok()?;
        (data.len() as u64 <= MAX_ENTRY_BYTES).then_some(data)
    }

    fn appfilter(&self) -> Option<Vec<Mapping>> {
        // The compiled copy and the plain one normally say the same; take the fuller.
        let compiled = self
            .table
            .id("xml", "appfilter")
            .and_then(|id| self.xml(&Value::Reference(id)))
            .map(|root| compiled_mappings(&root));
        let raw = self.table.id("raw", "appfilter").and_then(|id| match self.table.simple(id)? {
            Value::Text(path) => self.read(path),
            _ => None,
        });
        let plain = self.read("assets/appfilter.xml").or(raw).map(|d| match binary::parse_xml(&d) {
            Some(root) => compiled_mappings(&root),
            None => plain_mappings(&String::from_utf8_lossy(&d)),
        });
        [plain, compiled].into_iter().flatten().reduce(|a, b| if b.len() > a.len() { b } else { a })
    }

    /// An XML resource by reference or path.
    fn xml(&self, value: &Value) -> Option<Element> {
        let path = match value {
            Value::Text(path) => path.clone(),
            Value::Reference(id) => match self.table.simple(*id)? {
                Value::Text(path) => path.clone(),
                _ => return None,
            },
            _ => return None,
        };
        binary::parse_xml(&self.read(&path)?)
    }

    fn string(&self, value: Option<&Value>) -> Option<String> {
        match value? {
            Value::Text(s) => Some(s.clone()),
            Value::Reference(id) => match self.table.simple(*id)? {
                Value::Text(s) => Some(s.clone()),
                _ => None,
            },
            _ => None,
        }
    }

    fn number(&self, value: Option<&Value>) -> Option<f32> {
        let value = match value? {
            Value::Reference(id) => self.table.simple(*id)?,
            v => v,
        };
        match value {
            Value::Number(n) | Value::Dimension(n) | Value::Fraction(n) => Some(*n),
            Value::Int(i) => Some(*i as i32 as f32),
            _ => None,
        }
    }

    /// `0xAARRGGBB` of a colour, a colour resource or a colour state list.
    fn color(&self, value: Option<&Value>) -> Option<u32> {
        let value = match value? {
            Value::Reference(id) => match draw::framework_color(*id) {
                Some(c) => return Some(c),
                None => self.table.simple(*id)?,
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
                    Value::Reference(id) => match self.table.simple(*id)? {
                        Value::Color(c) => Some(*c),
                        _ => None,
                    },
                    _ => None,
                }
            }
            _ => None,
        }
    }

    /// Variants of a drawable, best first: scalable, then the largest bitmap.
    fn variants(&self, id: u32) -> Vec<Value> {
        let mut all: Vec<_> = self.table.variants(id).iter().collect();
        all.sort_by_key(|(c, _)| {
            let density = if c.density == ANY_DENSITY { 0 } else { u16::MAX - c.density.min(0xfff0) };
            (c.special, c.night, density, u16::MAX - c.sdk)
        });
        all.into_iter().map(|(_, v)| v.clone()).collect()
    }

    fn candidates(&self, drawable: &str) -> Vec<Value> {
        let mut out: Vec<Value> = ["drawable", "mipmap"]
            .iter()
            .filter_map(|kind| self.table.id(kind, drawable))
            .flat_map(|id| self.variants(id))
            .collect();
        out.extend(self.by_name.get(drawable).map(|p| Value::Text(p.clone())));
        out
    }

    /// A PNG that can be stored exactly as it is: square and not oversized.
    fn usable_png(&self, value: &Value) -> Option<Vec<u8>> {
        let Value::Text(path) = value else { return None };
        if !path.ends_with(".png") {
            return None;
        }
        let data = self.read(path)?;
        let probe = crate::package::blob::probe_bytes(&data);
        let side = probe.width?;
        (probe.format == Some("PNG") && probe.height == Some(side) && (SIZE / 2..=SIZE * 4 / 3).contains(&side)).then_some(data)
    }

    /// Packages of the apps this pack has icons for.
    pub fn packages(&self) -> BTreeSet<&str> {
        self.mappings.iter().map(|m| m.package.as_str()).collect()
    }

    pub fn icon_count(&self) -> usize {
        self.mappings.iter().map(|m| m.drawable.as_str()).collect::<HashSet<_>>().len()
    }

    /// Theme icon name (without `.png`) → drawable, for these packages.
    /// Every app gets a package icon; activities get their own when it differs.
    pub fn plan(&self, only: &HashSet<String>) -> BTreeMap<String, String> {
        let mut apps: BTreeMap<&str, Vec<&Mapping>> = BTreeMap::new();
        for m in &self.mappings {
            if only.contains(&m.package) {
                apps.entry(&m.package).or_default().push(m);
            }
        }
        let mut plan = BTreeMap::new();
        for (package, mappings) in &apps {
            // The icon most of the app's entries use; the first of them on a tie.
            let uses = |d: &str| mappings.iter().filter(|m| m.drawable == d).count();
            let mut main = &mappings[0].drawable;
            for m in mappings {
                if uses(&m.drawable) > uses(main) {
                    main = &m.drawable;
                }
            }
            plan.insert(package.to_string(), main.clone());
            for m in mappings.iter().filter(|m| m.drawable != *main) {
                let Some(activity) = &m.activity else { continue };
                let name = if activity.starts_with(package) { activity.clone() } else { format!("{package}#{activity}") };
                if !apps.contains_key(name.as_str()) {
                    plan.entry(name).or_insert_with(|| m.drawable.clone());
                }
            }
        }
        plan
    }

    /// Draws these icons on all processor cores. Drawables shared by several apps are
    /// drawn once. The second list names the icons that could not be drawn.
    pub fn draw(&self, plan: &BTreeMap<String, String>, painter: &Painter) -> (Vec<(String, Vec<u8>)>, Vec<String>) {
        let drawables: Vec<&str> = plan.values().map(String::as_str).collect::<BTreeSet<_>>().into_iter().collect();
        let threads = std::thread::available_parallelism().map_or(4, |n| n.get());
        let next = std::sync::atomic::AtomicUsize::new(0);
        let drawn: HashMap<&str, Vec<u8>> = std::thread::scope(|scope| {
            let workers: Vec<_> = (0..threads.min(drawables.len()))
                .map(|_| {
                    scope.spawn(|| {
                        let mut done = Vec::new();
                        while let Some(name) = drawables.get(next.fetch_add(1, std::sync::atomic::Ordering::Relaxed)) {
                            if let Some(png) = painter.icon(self, name) {
                                done.push((*name, png));
                            }
                        }
                        done
                    })
                })
                .collect();
            workers.into_iter().flat_map(|w| w.join().unwrap_or_default()).collect()
        });
        let mut icons = Vec::with_capacity(plan.len());
        let mut failed = Vec::new();
        for (name, drawable) in plan {
            match drawn.get(drawable.as_str()) {
                Some(png) => icons.push((name.clone(), png.clone())),
                None => failed.push(name.clone()),
            }
        }
        (icons, failed)
    }
}

/// `ComponentInfo{com.app/com.app.Main}` → package and full activity class.
fn mapping(component: &str, drawable: &str) -> Option<Mapping> {
    let inner = component.trim().strip_prefix("ComponentInfo{")?.strip_suffix('}')?;
    let (package, activity) = match inner.split_once('/') {
        Some((p, a)) => (p.trim(), Some(a.trim())),
        None => (inner.trim(), None),
    };
    let safe = |s: &str| s.bytes().all(|b| b.is_ascii_alphanumeric() || b"._$-".contains(&b));
    if !package.contains('.') || package.starts_with('.') || package.contains("..") || !safe(package) || drawable.trim().is_empty() {
        return None;
    }
    let activity = activity.filter(|a| !a.is_empty() && !a.contains("..") && safe(a)).map(|a| if a.starts_with('.') { format!("{package}{a}") } else { a.to_string() });
    Some(Mapping { package: package.to_string(), activity, drawable: drawable.trim().to_string() })
}

fn compiled_mappings(root: &Element) -> Vec<Mapping> {
    let mut out = Vec::new();
    root.walk(&mut |e| {
        if e.name == "item" && out.len() < MAX_MAPPINGS {
            out.extend(e.text("component").zip(e.text("drawable")).and_then(|(c, d)| mapping(c, d)));
        }
    });
    out
}

/// Hand-written appfilter files are often not well-formed XML, so the items are
/// picked out one by one and a broken one costs only itself.
fn plain_mappings(text: &str) -> Vec<Mapping> {
    let comments = Regex::new(r"(?s)<!--.*?-->").expect("valid pattern");
    let item = Regex::new(r"<item\s[^>]*>").expect("valid pattern");
    let component = Regex::new(r#"\scomponent\s*=\s*["']([^"']*)["']"#).expect("valid pattern");
    let drawable = Regex::new(r#"\sdrawable\s*=\s*["']([^"']*)["']"#).expect("valid pattern");
    let text = comments.replace_all(text, "");
    item.find_iter(&text)
        .filter_map(|m| mapping(&component.captures(m.as_str())?[1], &drawable.captures(m.as_str())?[1]))
        .take(MAX_MAPPINGS)
        .collect()
}

#[cfg(test)]
mod tests;
