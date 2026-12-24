//! What an app of the phone looks like on its own: the colours, sizes and pictures
//! it brings along, by the names a theme changes them with.
//!
//! The app is the user's own copy (an `.apk`, a folder it was unpacked into, or read
//! from their phone). It is only looked at: the app ships no vendor resources, and
//! what is copied into a theme is recorded with its source.

pub mod apk;
pub mod binary;
pub mod commands;
#[cfg(test)]
pub(crate) mod testing;
#[cfg(test)]
mod tests;

use crate::error::{AppError, AppResult};
use crate::iconpack::{scale_to, svg_png, vector_svg, Painter};
use apk::{framework_color, is_package, Apk};
use binary::{Config, Element, Mode, Value, ANY_DENSITY, NO_DENSITY};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// The density theme pictures are stored for.
const XXHDPI: u16 = 480;
const PIXELS_PER_DP: f32 = 3.0;
/// Kinds of files that say where a resource is used.
const USERS: [&str; 5] = ["layout", "drawable", "color", "menu", "xml"];
/// Uses named for one resource; some colours are used in hundreds of places.
const MAX_USES: usize = 60;
const MAX_FOUND: usize = 1500;

/// A colour in one mode.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Shade {
    /// `#aarrggbb`; none when the app's style decides it.
    pub value: Option<String>,
    /// The colour it takes its value from.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from: Option<String>,
    /// Changes with the state of a button: the colours it switches between.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub states: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StockColor {
    pub name: String,
    pub light: Shade,
    /// Only when dark mode differs.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub night: Option<Shade>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StockSize {
    pub name: String,
    /// As a theme writes it: `12dp`.
    pub value: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PictureKind {
    Bitmap,
    /// Stretches: a nine-patch.
    Nine,
    /// Drawn by the phone from an XML file.
    Drawn,
    /// One plain colour.
    Plain,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StockPicture {
    pub name: String,
    pub kind: PictureKind,
    /// Dark mode has a picture of its own.
    pub night: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StockList {
    pub colors: Vec<StockColor>,
    pub sizes: Vec<StockSize>,
    pub pictures: Vec<StockPicture>,
}

/// More about one picture.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PictureDetails {
    /// Pixels a theme picture needs for the same size (xxhdpi).
    pub width: Option<u32>,
    pub height: Option<u32>,
    /// What the file is: `PNG`, `WebP`, or the root of the XML file (`vector`, `selector`, ...).
    pub format: String,
    /// The pictures it switches between or is put together from.
    pub parts: Vec<String>,
    /// It can be copied into a theme as it is.
    pub copies: bool,
}

/// A place a resource is used in.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Use {
    /// `layout`, `style`, `drawable`, ...
    pub kind: String,
    pub name: String,
    /// What leads there, when it is not used directly.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub via: Option<String>,
}

/// A picture as the webview can show it.
pub struct Shown {
    pub data: Vec<u8>,
    pub mime: &'static str,
}

/// A picture ready to go into a theme.
#[derive(Debug, Clone, PartialEq)]
pub struct Taken {
    pub data: Vec<u8>,
    /// Folder and file name below `res/`: `drawable-xxhdpi/name.9.png`.
    pub path: String,
}

pub struct Stock {
    light: Apk,
    dark: Apk,
    pub path: PathBuf,
    pub folder: bool,
    /// Resource → the files and styles that point to it.
    users: OnceLock<HashMap<u32, Vec<u32>>>,
}

fn hex(c: u32) -> String {
    format!("#{c:08x}")
}

fn number(n: f32) -> String {
    let rounded = (n * 100.0).round() / 100.0;
    format!("{rounded}")
}

/// An XML file of the app that a value stands for.
fn xml_path(value: &Value) -> Option<&str> {
    match value {
        Value::Text(path) if path.ends_with(".xml") => Some(path),
        _ => None,
    }
}

impl Stock {
    pub fn open(path: &Path) -> AppResult<Self> {
        let app = Apk::open(path)?;
        if !is_package(&app.package) {
            return Err(AppError::invalid("This app does not say its package name, so its resources cannot be matched with a theme."));
        }
        let stock = Self { light: app.at(Mode::Light), dark: app.at(Mode::Night), path: path.to_path_buf(), folder: path.is_dir(), users: OnceLock::new() };
        let some = ["color", "dimen", "drawable", "mipmap"].iter().any(|kind| stock.light.table.all(kind).next().is_some());
        if !some {
            return Err(AppError::invalid("No colours, sizes or pictures were found here. Pick an app's .apk file, or the folder an app was unpacked into."));
        }
        Ok(stock)
    }

    pub fn package(&self) -> &str {
        &self.light.package
    }

    pub fn name(&self) -> &str {
        let name = self.light.name.trim();
        if name.is_empty() {
            self.package()
        } else {
            name
        }
    }

    pub fn version(&self) -> &str {
        &self.light.version
    }

    fn app(&self, night: bool) -> &Apk {
        if night {
            &self.dark
        } else {
            &self.light
        }
    }

    pub fn list(&self) -> StockList {
        let table = &self.light.table;
        let by_name = |kind: &str| table.all(kind).map(|(n, id)| (n.to_string(), id)).collect::<BTreeMap<String, u32>>();
        let colors = by_name("color")
            .into_iter()
            .map(|(name, id)| {
                let light = self.shade(id, false);
                let night = Some(self.shade(id, true)).filter(|n| *n != light);
                StockColor { name, light, night }
            })
            .collect();
        let sizes = by_name("dimen")
            .into_iter()
            .filter_map(|(name, id)| match self.light.simple(id)? {
                Value::Dimension(n, unit) => Some(StockSize { name, value: format!("{}{unit}", number(*n)) }),
                _ => None,
            })
            .collect();
        let mut pictures = by_name("mipmap");
        pictures.extend(by_name("drawable"));
        // Parts of animated pictures, named by the tool that built the app.
        let pictures = pictures.into_iter().filter(|(name, _)| !name.starts_with('$')).filter_map(|(name, id)| self.listed(name, id)).collect();
        StockList { colors, sizes, pictures }
    }

    fn listed(&self, name: String, id: u32) -> Option<StockPicture> {
        let kind = match self.looks(id, false).first()?.1 {
            Value::Color(_) => PictureKind::Plain,
            Value::Text(path) if path.ends_with(".9.png") => PictureKind::Nine,
            Value::Text(path) if path.ends_with(".xml") => PictureKind::Drawn,
            Value::Text(path) if [".png", ".webp", ".jpg", ".jpeg", ".gif"].iter().any(|e| path.ends_with(e)) => PictureKind::Bitmap,
            _ => return None,
        };
        Some(StockPicture { name, kind, night: self.light.table.variants(id).iter().any(|(c, _)| c.night && !c.special) })
    }

    /// The variants of a drawable, best first, those of other drawables it stands for followed.
    fn looks(&self, id: u32, night: bool) -> Vec<(Config, &Value)> {
        let app = self.app(night);
        let mut id = id;
        for _ in 0..8 {
            let all = app.sorted(id);
            match all.first() {
                Some((_, Value::Reference(next))) if framework_color(*next).is_none() => id = *next,
                _ => return all.into_iter().map(|(c, v)| (*c, v)).collect(),
            }
        }
        Vec::new()
    }

    fn shade(&self, id: u32, night: bool) -> Shade {
        let app = self.app(night);
        let label = |id: u32| match app.table.label(id) {
            Some(("color", name)) => Some(name.to_string()),
            _ => None,
        };
        let mut shade = Shade::default();
        let mut at = id;
        for _ in 0..8 {
            if let Some(c) = framework_color(at) {
                shade.value = Some(hex(c));
                return shade;
            }
            match app.table.pick(at, app.mode) {
                Some(Value::Reference(next)) => {
                    at = *next;
                    shade.from = label(at).or(shade.from);
                }
                Some(Value::Color(c)) => {
                    shade.value = Some(hex(*c));
                    return shade;
                }
                Some(value) => {
                    shade.value = app.color(Some(value)).map(hex);
                    if let Some(list) = xml_path(value).and_then(|_| app.xml(value)) {
                        let mut seen = HashSet::new();
                        list.walk(&mut |e| shade.states.extend(e.references().filter_map(label).filter(|n| seen.insert(n.clone()))));
                    }
                    return shade;
                }
                None => return shade,
            }
        }
        shade
    }

    fn picture_id(&self, name: &str) -> Option<u32> {
        ["drawable", "mipmap"].iter().find_map(|kind| self.light.table.id(kind, name))
    }

    /// A picture the way the webview can show it: files as they are, drawings as SVG.
    pub fn show(&self, name: &str, night: bool) -> Option<Shown> {
        let app = self.app(night);
        self.looks(self.picture_id(name)?, night).into_iter().find_map(|(_, value)| {
            let data = match value {
                Value::Text(path) => app.read(path)?,
                _ => return Painter::plain().picture(app, value).map(|data| Shown { data, mime: "image/png" }),
            };
            if let Some(root) = app.parse(&data) {
                if root.name == "vector" {
                    return vector_svg(app, &root).map(|svg| Shown { data: svg.into_bytes(), mime: "image/svg+xml" });
                }
                return Painter::plain().picture(app, value).map(|data| Shown { data, mime: "image/png" });
            }
            let mime = match crate::package::blob::probe_bytes(&data).format {
                Some("PNG") => "image/png",
                Some("WEBP") => "image/webp",
                Some("JPEG") => "image/jpeg",
                Some("GIF") => "image/gif",
                _ => return None,
            };
            Some(Shown { data, mime })
        })
    }

    pub fn details(&self, name: &str) -> Option<PictureDetails> {
        let app = &self.light;
        let looks = self.looks(self.picture_id(name)?, false);
        let (config, value) = looks.first()?;
        let mut out = PictureDetails::default();
        let Value::Text(path) = value else {
            out.format = "color".into();
            return Some(out);
        };
        let data = app.read(path)?;
        if let Some(root) = app.parse(&data) {
            let mut seen = BTreeSet::new();
            root.walk(&mut |e| seen.extend(e.references().filter_map(|id| app.table.label(id)).filter(|(k, _)| matches!(*k, "drawable" | "mipmap" | "color")).map(|(_, n)| n.to_string())));
            out.parts = seen.into_iter().collect();
            out.copies = root.name == "vector";
            out.format = root.name;
        } else {
            out.format = crate::package::blob::probe_bytes(&data).format.unwrap_or("?").to_string();
            out.copies = true;
        }
        if let Some((width, height)) = extent(app, config, value, 0) {
            (out.width, out.height) = (Some(width.round() as u32), Some(height.round() as u32));
        }
        Some(out)
    }

    /// The picture as a file for a theme: xxhdpi where it can be made to fit, as PNG.
    pub fn take(&self, name: &str, night: bool) -> Option<Taken> {
        let app = self.app(night);
        let mut looks = self.looks(self.picture_id(name)?, night);
        // The size themes use as it is; otherwise the largest is made smaller.
        looks.sort_by_key(|(c, _)| {
            let (special, other, _) = app.mode.order(c);
            (special, other, c.density != XXHDPI)
        });
        let (config, value) = looks.first()?;
        let Value::Text(path) = value else { return None };
        let data = app.read(path)?;
        let png = |data: Vec<u8>| Taken { data, path: format!("drawable-xxhdpi/{name}.png") };
        if let Some(root) = app.parse(&data) {
            return svg_png(&vector_svg(app, &root).filter(|_| root.name == "vector")?, PIXELS_PER_DP).map(png);
        }
        if path.ends_with(".9.png") {
            // Its marks do not survive scaling, so it goes where its own density belongs.
            let folder = match config.density {
                XXHDPI | 0 | ANY_DENSITY | NO_DENSITY => "drawable-xxhdpi".to_string(),
                640 => "drawable-xxxhdpi".into(),
                320 => "drawable-xhdpi".into(),
                240 => "drawable-hdpi".into(),
                other => format!("drawable-{other}dpi"),
            };
            return Some(Taken { data, path: format!("{folder}/{name}.9.png") });
        }
        if scale(config) == 1.0 && path.ends_with(".png") {
            return Some(png(data));
        }
        scale_to(&data, scale(config)).map(png)
    }

    /// The layouts and styles a resource ends up in, those closest to it first. Code of the app
    /// can use it as well; that is not looked at.
    pub fn uses(&self, kind: &str, name: &str) -> Vec<Use> {
        let id = match kind {
            "picture" => self.picture_id(name),
            "color" => self.light.table.id("color", name),
            _ => self.light.table.id("dimen", name),
        };
        let Some(id) = id else { return Vec::new() };
        let table = &self.light.table;
        let users = self.users.get_or_init(|| self.read_users());
        let mut seen = HashSet::from([id]);
        let mut queue = VecDeque::from([(id, None::<String>)]);
        let mut out = Vec::new();
        while let Some((at, via)) = queue.pop_front() {
            for user in users.get(&at).into_iter().flatten() {
                if !seen.insert(*user) {
                    continue;
                }
                let Some((kind, name)) = table.label(*user) else { continue };
                if out.len() < MAX_USES {
                    out.push(Use { kind: kind.to_string(), name: name.to_string(), via: via.clone() });
                }
                // A layout is where it shows; the rest is used by something else in turn.
                if matches!(kind, "style" | "drawable" | "color") {
                    queue.push_back((*user, via.clone().or_else(|| Some(name.to_string()))));
                }
            }
        }
        // Layouts say most about where to look on the phone.
        out.sort_by_key(|u| (u.kind != "layout", u.via.is_some()));
        out
    }

    fn read_users(&self) -> HashMap<u32, Vec<u32>> {
        let app = &self.light;
        let mut found: BTreeSet<(u32, u32)> = BTreeSet::new();
        for kind in USERS {
            for (_, id) in app.table.all(kind) {
                let paths: BTreeSet<&str> = app.table.variants(id).iter().filter_map(|(_, v)| xml_path(v)).collect();
                for path in paths {
                    if let Some(root) = app.read(path).and_then(|d| app.parse(&d)) {
                        root.walk(&mut |e| found.extend(e.references().map(|used| (used, id))));
                    }
                }
            }
        }
        for (id, items) in app.table.styles() {
            found.extend(items.iter().map(|used| (*used, id)));
        }
        let mut out: HashMap<u32, Vec<u32>> = HashMap::new();
        for (used, by) in found {
            out.entry(used).or_default().push(by);
        }
        // Colours that stand for another one use it too.
        for kind in ["color", "drawable", "dimen"] {
            for (_, id) in app.table.all(kind) {
                for (_, value) in app.table.variants(id) {
                    if let Value::Reference(used) = value {
                        let users = out.entry(*used).or_default();
                        if !users.contains(&id) {
                            users.push(id);
                        }
                    }
                }
            }
        }
        out
    }
}

/// How much larger a bitmap has to be to look the same from an xxhdpi folder.
fn scale(config: &Config) -> f32 {
    match config.density {
        0 | ANY_DENSITY | NO_DENSITY => 1.0,
        density => XXHDPI as f32 / density as f32,
    }
}

/// The size a drawable asks for, in pixels at xxhdpi. Plain shapes and colours fill what they are given.
fn extent(app: &Apk, config: &Config, value: &Value, depth: u8) -> Option<(f32, f32)> {
    if depth > 8 {
        return None;
    }
    match value {
        Value::Reference(id) => app.sorted(*id).first().and_then(|(config, value)| extent(app, config, value, depth + 1)),
        Value::Text(path) => {
            let data = app.read(path)?;
            if let Some(root) = app.parse(&data) {
                return extent_of(app, &root, depth + 1);
            }
            let probe = crate::package::blob::probe_bytes(&data);
            // Without its marks compiled in, a nine-patch still has them drawn around it.
            let marked = path.ends_with(".9.png") && !data.windows(4).any(|w| w == b"npTc");
            let side = |n: u32| n.saturating_sub(if marked { 2 } else { 0 }) as f32 * scale(config);
            Some((side(probe.width?), side(probe.height?)))
        }
        _ => None,
    }
}

fn extent_of(app: &Apk, node: &Element, depth: u8) -> Option<(f32, f32)> {
    if depth > 8 {
        return None;
    }
    let own = |name: &str| app.number(node.get(name)).map(|n| n * PIXELS_PER_DP);
    if let (Some(width), Some(height)) = (own("width"), own("height")) {
        return Some((width, height));
    }
    if node.name == "shape" {
        return node.children.iter().find(|c| c.name == "size").and_then(|size| extent_of(app, size, depth + 1));
    }
    if let Some(value) = node.get("drawable").or_else(|| node.get("src")) {
        return extent(app, &Config::default(), value, depth + 1);
    }
    // As large as the largest of what it is made of.
    node.children.iter().filter_map(|child| extent_of(app, child, depth + 1)).reduce(|a, b| (a.0.max(b.0), a.1.max(b.1)))
}

/// An app found in a folder.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub path: String,
    pub package: String,
    pub file: String,
    pub bytes: u64,
}

/// Whether a folder is an app that was unpacked.
fn is_unpacked(folder: &Path) -> bool {
    ["resources.arsc", "AndroidManifest.xml", "theme_values.xml"].iter().any(|f| folder.join(f).is_file()) || folder.join("res").is_dir()
}

/// The apps in a folder: `.apk` files and unpacked ones, at any depth.
pub fn find(folder: &Path) -> AppResult<Vec<Found>> {
    let mut out: BTreeMap<String, Found> = BTreeMap::new();
    let mut open = vec![(folder.to_path_buf(), 0)];
    std::fs::read_dir(folder).map_err(|e| AppError::io(format!("Could not read {}", folder.display()), e))?;
    while let Some((at, depth)) = open.pop() {
        let name = at.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        if is_unpacked(&at) {
            let package = std::fs::read(at.join("AndroidManifest.xml")).ok().and_then(|d| manifest_package(&d)).unwrap_or_else(|| name.clone());
            if is_package(&package) {
                out.entry(package.clone()).or_insert(Found { path: at.to_string_lossy().into_owned(), package, file: name, bytes: 0 });
            }
            continue;
        }
        for entry in std::fs::read_dir(&at).into_iter().flatten().flatten() {
            let (Ok(kind), path) = (entry.file_type(), entry.path()) else { continue };
            if kind.is_dir() && depth < 8 {
                open.push((path, depth + 1));
            } else if kind.is_file() && path.extension().is_some_and(|e| e.eq_ignore_ascii_case("apk")) && out.len() < MAX_FOUND {
                let Some(package) = Apk::package_of(&path) else { continue };
                let bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
                let found = Found { path: path.to_string_lossy().into_owned(), package: package.clone(), file: entry.file_name().to_string_lossy().into_owned(), bytes };
                // Of two copies the larger is the whole app, the other a part of it.
                match out.get(&package) {
                    Some(known) if known.bytes >= bytes => {}
                    _ => {
                        out.insert(package, found);
                    }
                }
            }
        }
    }
    Ok(out.into_values().collect())
}

fn manifest_package(data: &[u8]) -> Option<String> {
    let root = binary::parse_xml(data).or_else(|| binary::read_xml(std::str::from_utf8(data).ok()?, &|_| None))?;
    root.text("package").map(str::to_string)
}
