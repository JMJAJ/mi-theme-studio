//! Android icon packs (`.apk`) as a source of theme icons.
//!
//! An icon pack maps app activities to drawables in `appfilter.xml`. The pack is
//! read straight from the APK (see [`crate::resources::apk`]).
//!
//! Theme icons are named the way MIUI's `IconCustomizer` looks them up:
//! `<activity class>.png` when the class starts with the package name,
//! `<package>#<activity class>.png` when it does not, then `<package>.png`.

mod draw;

use crate::error::{AppError, AppResult};
use crate::resources::apk::{read_file, Apk, Source};
use crate::resources::binary::{self, Element, Value};
pub use draw::{plain_piece, scale_to, svg_png, vector_svg, Background, Painter, Shape, Style, SIZE};
use regex::Regex;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::Path;

const MAX_MAPPINGS: usize = 200_000;
const MAX_BACKS: usize = 12;

#[derive(Debug, Clone, PartialEq)]
struct Mapping {
    package: String,
    activity: Option<String>,
    drawable: String,
}

/// What a launcher puts around the icons of apps the pack does not cover, as
/// drawable names: `<iconback>`, `<iconmask>`, `<iconupon>` and `<scale>`.
#[derive(Debug, Clone, Default, PartialEq)]
struct Look {
    /// One of these is taken for each app.
    backs: Vec<String>,
    mask: Option<String>,
    upon: Option<String>,
    scale: Option<f32>,
}

impl Look {
    fn is_empty(&self) -> bool {
        *self == Look::default()
    }

    /// Reads one element: its name and its attributes.
    fn take(&mut self, name: &str, text: impl Fn(&str) -> Option<String>) {
        let images = || {
            std::iter::once("img".to_string())
                .chain((1..=MAX_BACKS).map(|n| format!("img{n}")))
                .filter_map(|n| text(&n))
                .map(|d| d.trim().to_string())
                .filter(|d| !d.is_empty())
        };
        match name {
            "iconback" => self.backs.extend(images()),
            "iconmask" => self.mask = images().next().or_else(|| self.mask.take()),
            "iconupon" => self.upon = images().next().or_else(|| self.upon.take()),
            "scale" => self.scale = text("factor").and_then(|f| f.trim().parse().ok()).filter(|f: &f32| (0.1..=2.0).contains(f)).or(self.scale),
            _ => {}
        }
    }
}

/// The pack's look for uncovered apps as the pieces of a theme, PNG files.
#[derive(Debug, Clone, Default)]
pub struct Pieces {
    /// `icon_pattern.png`, one of these.
    pub patterns: Vec<Vec<u8>>,
    /// `icon_mask.png`: what stays of an icon is solid. (In the pack it is the other way round.)
    pub mask: Option<Vec<u8>>,
    /// `icon_border.png`
    pub border: Option<Vec<u8>>,
    /// Size of the app's icon on the plate; 1 fills it.
    pub scale: f32,
}

/// The icon an app brings along.
pub struct Launcher {
    pub png: Vec<u8>,
    /// Drawn in layers to the edges, for the phone to cut to a shape.
    pub layered: bool,
}

pub struct Pack {
    pub apk: Apk,
    mappings: Vec<Mapping>,
    look: Look,
}

fn unreadable(what: &str) -> AppError {
    AppError::invalid(format!("This file is not an icon pack this app can read: {what}."))
}

impl Pack {
    pub fn open(path: &Path) -> AppResult<Self> {
        Self::from_source(read_file(path)?)
    }

    fn from_source(source: Box<dyn Source>) -> AppResult<Self> {
        let mut pack = Self { apk: Apk::from_source(source)?, mappings: Vec::new(), look: Look::default() };
        (pack.mappings, pack.look) = pack.appfilter().ok_or_else(|| unreadable("it has no appfilter.xml, the list of apps an icon pack covers"))?;
        if pack.mappings.is_empty() {
            return Err(unreadable("its appfilter.xml lists no apps"));
        }
        if pack.apk.name.trim().is_empty() {
            pack.apk.name = if pack.apk.package.is_empty() { "Icon pack".into() } else { pack.apk.package.clone() };
        }
        Ok(pack)
    }

    fn appfilter(&self) -> Option<(Vec<Mapping>, Look)> {
        // The compiled copy and the plain one normally say the same; take the fuller.
        let apk = &self.apk;
        let compiled = apk
            .table
            .id("xml", "appfilter")
            .and_then(|id| apk.xml(&Value::Reference(id)))
            .map(|root| compiled_filter(&root));
        let raw = apk.table.id("raw", "appfilter").and_then(|id| match apk.simple(id)? {
            Value::Text(path) => apk.read(path),
            _ => None,
        });
        let plain = apk.read("assets/appfilter.xml").or(raw).map(|d| match binary::parse_xml(&d) {
            Some(root) => compiled_filter(&root),
            None => plain_filter(&String::from_utf8_lossy(&d)),
        });
        [plain, compiled].into_iter().flatten().reduce(|a, b| {
            let (fuller, other) = if b.0.len() > a.0.len() { (b, a) } else { (a, b) };
            (fuller.0, if fuller.1.is_empty() { other.1 } else { fuller.1 })
        })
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

    /// What the pack puts around icons it does not have, or `None` when it leaves them alone.
    pub fn pieces(&self) -> Option<Pieces> {
        let painter = Painter::plain();
        let draw = |name: &String| painter.icon(&self.apk, name);
        let pieces = Pieces {
            patterns: self.look.backs.iter().filter_map(draw).collect(),
            mask: self.look.mask.as_ref().and_then(draw).and_then(|png| draw::turn_mask(&png)),
            border: self.look.upon.as_ref().and_then(draw),
            scale: self.look.scale.unwrap_or(1.0),
        };
        let any = !pieces.patterns.is_empty() || pieces.mask.is_some() || pieces.border.is_some();
        any.then_some(pieces)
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
                            if let Some(png) = painter.icon(&self.apk, name) {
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

/// The icon of an app itself.
pub fn launcher_icon(app: &Apk) -> Option<Launcher> {
    let value = app.launcher.as_ref()?;
    let variants = match value {
        Value::Reference(id) => app.variants(*id),
        v => vec![v.clone()],
    };
    let painter = Painter::plain();
    variants.iter().find_map(|v| {
        let layered = app.xml(v).is_some_and(|e| e.name == "adaptive-icon");
        Some(Launcher { png: painter.launcher(app, v)?, layered })
    })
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

fn compiled_filter(root: &Element) -> (Vec<Mapping>, Look) {
    let mut out = Vec::new();
    let mut look = Look::default();
    root.walk(&mut |e| {
        if e.name != "item" {
            look.take(&e.name, |n| match e.get(n)? {
                Value::Text(s) => Some(s.clone()),
                Value::Number(f) => Some(f.to_string()),
                _ => None,
            });
        } else if out.len() < MAX_MAPPINGS {
            out.extend(e.text("component").zip(e.text("drawable")).and_then(|(c, d)| mapping(c, d)));
        }
    });
    (out, look)
}

/// Hand-written appfilter files are often not well-formed XML, so the items are
/// picked out one by one and a broken one costs only itself.
fn plain_filter(text: &str) -> (Vec<Mapping>, Look) {
    let comments = Regex::new(r"(?s)<!--.*?-->").expect("valid pattern");
    let item = Regex::new(r"<item\s[^>]*>").expect("valid pattern");
    let component = Regex::new(r#"\scomponent\s*=\s*["']([^"']*)["']"#).expect("valid pattern");
    let drawable = Regex::new(r#"\sdrawable\s*=\s*["']([^"']*)["']"#).expect("valid pattern");
    let piece = Regex::new(r"<(iconback|iconmask|iconupon|scale)(\s[^>]*)>").expect("valid pattern");
    let attribute = Regex::new(r#"\s(\w+)\s*=\s*["']([^"']*)["']"#).expect("valid pattern");
    let text = comments.replace_all(text, "");
    let mut look = Look::default();
    for m in piece.captures_iter(&text) {
        let attributes: HashMap<&str, &str> = attribute.captures_iter(m.get(2).map_or("", |a| a.as_str())).map(|a| (a.get(1).map_or("", |n| n.as_str()), a.get(2).map_or("", |v| v.as_str()))).collect();
        look.take(&m[1], |n| attributes.get(n).map(|v| v.to_string()));
    }
    let mappings = item
        .find_iter(&text)
        .filter_map(|m| mapping(&component.captures(m.as_str())?[1], &drawable.captures(m.as_str())?[1]))
        .take(MAX_MAPPINGS)
        .collect();
    (mappings, look)
}

#[cfg(test)]
mod tests;
