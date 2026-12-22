//! Turns icon pack drawables into square RGBA icons: bitmaps, vectors and
//! adaptive icons, optionally recoloured and put on a background.

use super::binary::{Element, Value};
use super::Pack;
use image::{imageops, Rgba, RgbaImage};
use resvg::{tiny_skia, usvg};
use serde::Deserialize;
use std::fmt::Write;
use std::io::Cursor;

/// Icon size on xxhdpi phones, the density theme icons are stored for.
pub const SIZE: u32 = 192;
/// Adaptive icons are 108 units wide; a launcher shows the middle 72.
const ADAPTIVE_SCALE: f32 = 108.0 / 72.0;
/// Drawables can refer to and nest each other; a real one is never this deep.
const MAX_DEPTH: u8 = 16;
const MAX_SOURCE_SIDE: u32 = 4096;

#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Shape {
    Squircle,
    Circle,
    Rounded,
    Square,
}

/// How to restyle the pack's icons. The default keeps them as they are.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Style {
    /// `#rrggbb`: every visible pixel gets this colour (line icon packs).
    pub tint: Option<String>,
    pub background: Option<Background>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Background {
    pub shape: Shape,
    /// `#rrggbb`
    pub color: String,
    /// Icon size on the background, in percent.
    pub scale: u32,
}

pub fn hex_color(text: &str) -> Option<[u8; 3]> {
    let digits = text.strip_prefix('#').filter(|d| d.len() == 6 && d.is_ascii())?;
    let part = |i: usize| u8::from_str_radix(&digits[i..i + 2], 16).ok();
    Some([part(0)?, part(2)?, part(4)?])
}

/// Coverage (0-255) of a shape filling a `size` square.
fn shape_mask(shape: Shape, size: u32) -> Vec<u8> {
    const SUB: u32 = 4;
    let inside = |x: f32, y: f32| {
        let (x, y) = (x.abs(), y.abs());
        match shape {
            Shape::Square => true,
            Shape::Circle => x * x + y * y <= 1.0,
            // The superellipse MIUI and HyperOS icons use.
            Shape::Squircle => x.powi(5) + y.powi(5) <= 1.0,
            Shape::Rounded => {
                let r = 0.36;
                let (dx, dy) = ((x - 1.0 + r).max(0.0), (y - 1.0 + r).max(0.0));
                dx * dx + dy * dy <= r * r
            }
        }
    };
    let at = |p: u32, sub: u32| (p as f32 + (sub as f32 + 0.5) / SUB as f32) / size as f32 * 2.0 - 1.0;
    let mut mask = Vec::with_capacity((size * size) as usize);
    for y in 0..size {
        for x in 0..size {
            let hits = (0..SUB * SUB).filter(|s| inside(at(x, s % SUB), at(y, s / SUB))).count() as u32;
            mask.push((hits * 255 / (SUB * SUB)) as u8);
        }
    }
    mask
}

fn apply_mask(image: &mut RgbaImage, mask: &[u8]) {
    for (pixel, m) in image.pixels_mut().zip(mask) {
        pixel[3] = (pixel[3] as u16 * *m as u16 / 255) as u8;
    }
}

/// A ready style: colours parsed, background drawn once for all icons.
pub struct Painter {
    tint: Option<[u8; 3]>,
    background: Option<(RgbaImage, u32)>,
    adaptive_mask: Vec<u8>,
}

impl Painter {
    pub fn new(style: &Style) -> Option<Self> {
        let tint = match &style.tint {
            Some(t) => Some(hex_color(t)?),
            None => None,
        };
        let background = match &style.background {
            Some(b) => {
                let [r, g, bl] = hex_color(&b.color)?;
                let mut plate = RgbaImage::from_pixel(SIZE, SIZE, Rgba([r, g, bl, 255]));
                apply_mask(&mut plate, &shape_mask(b.shape, SIZE));
                Some((plate, SIZE * b.scale.clamp(20, 100) / 100))
            }
            None => None,
        };
        Some(Self { tint, background, adaptive_mask: shape_mask(Shape::Squircle, SIZE) })
    }

    /// The finished PNG for a drawable, or `None` if this app cannot draw it.
    pub fn icon(&self, pack: &Pack, drawable: &str) -> Option<Vec<u8>> {
        pack.candidates(drawable).into_iter().find_map(|value| {
            let restyled = self.tint.is_some() || self.background.is_some();
            if !restyled {
                if let Some(png) = pack.usable_png(&value) {
                    return Some(png);
                }
            }
            self.finish(self.value(pack, &value, SIZE, 0)?)
        })
    }

    fn finish(&self, mut icon: RgbaImage) -> Option<Vec<u8>> {
        // A drawable that comes out empty was not understood.
        if icon.pixels().all(|p| p[3] == 0) {
            return None;
        }
        if let Some([r, g, b]) = self.tint {
            for p in icon.pixels_mut() {
                *p = Rgba([r, g, b, p[3]]);
            }
        }
        if let Some((plate, size)) = &self.background {
            let mut out = plate.clone();
            let small = imageops::resize(&icon, *size, *size, imageops::FilterType::Lanczos3);
            let at = ((SIZE - size) / 2) as i64;
            imageops::overlay(&mut out, &small, at, at);
            icon = out;
        }
        let mut png = Cursor::new(Vec::new());
        icon.write_to(&mut png, image::ImageFormat::Png).ok()?;
        Some(png.into_inner())
    }

    fn value(&self, pack: &Pack, value: &Value, size: u32, depth: u8) -> Option<RgbaImage> {
        if depth > MAX_DEPTH {
            return None;
        }
        match value {
            Value::Color(c) => Some(RgbaImage::from_pixel(size, size, rgba(*c))),
            Value::Reference(id) => match framework_color(*id) {
                Some(c) => Some(RgbaImage::from_pixel(size, size, rgba(c))),
                None => pack.variants(*id).iter().find_map(|v| self.value(pack, v, size, depth + 1)),
            },
            Value::Text(path) => {
                let data = pack.read(path)?;
                match super::binary::parse_xml(&data) {
                    Some(root) => self.element(pack, &root, size, depth + 1),
                    None => bitmap(&data, size),
                }
            }
            _ => None,
        }
    }

    fn element(&self, pack: &Pack, node: &Element, size: u32, depth: u8) -> Option<RgbaImage> {
        if depth > MAX_DEPTH {
            return None;
        }
        match node.name.as_str() {
            "vector" => vector(pack, node, size),
            "bitmap" => self.value(pack, node.get("src")?, size, depth + 1),
            "adaptive-icon" => self.adaptive(pack, node, size, depth + 1),
            "layer-list" => {
                let mut out = RgbaImage::new(size, size);
                for item in node.children.iter().filter(|c| c.name == "item") {
                    imageops::overlay(&mut out, &self.layer(pack, item, size, depth + 1)?, 0, 0);
                }
                Some(out)
            }
            "color" => Some(RgbaImage::from_pixel(size, size, rgba(pack.color(node.get("color"))?))),
            "shape" => shape(pack, node, size),
            "inset" => self.layer(pack, node, size, depth + 1),
            _ => None,
        }
    }

    /// A layer this app cannot draw fails the icon: a bare background is not the icon.
    fn adaptive(&self, pack: &Pack, node: &Element, size: u32, depth: u8) -> Option<RgbaImage> {
        let canvas = (size as f32 * ADAPTIVE_SCALE) as u32;
        let find = |name: &str| node.children.iter().find(|c| c.name == name);
        let edge = (canvas - size) / 2;
        let middle = |image: &RgbaImage| imageops::crop_imm(image, edge, edge, size, size).to_image();
        // One colour for everything needs the bare symbol, or the tile becomes a blob.
        if self.tint.is_some() {
            if let Some(symbol) = find("monochrome").or_else(|| find("foreground")) {
                return Some(middle(&self.layer(pack, symbol, canvas, depth)?));
            }
        }
        let mut out = RgbaImage::new(canvas, canvas);
        for layer in [find("background"), find("foreground")].into_iter().flatten() {
            imageops::overlay(&mut out, &self.layer(pack, layer, canvas, depth)?, 0, 0);
        }
        let mut out = middle(&out);
        if size == SIZE {
            apply_mask(&mut out, &self.adaptive_mask);
        }
        Some(out)
    }

    /// A drawable wrapper: `android:drawable` or a nested element, with an optional inset.
    fn layer(&self, pack: &Pack, node: &Element, size: u32, depth: u8) -> Option<RgbaImage> {
        let side = |name: &str| {
            let share = match node.get(name).or_else(|| node.get("inset")) {
                Some(Value::Fraction(f)) => *f,
                Some(Value::Dimension(d)) => d / 108.0,
                _ => 0.0,
            };
            (share.clamp(0.0, 0.45) * size as f32) as u32
        };
        let (left, top, right, bottom) = (side("insetLeft"), side("insetTop"), side("insetRight"), side("insetBottom"));
        let inner = (size - left - right).min(size - top - bottom);
        let image = match node.get("drawable") {
            Some(v) => self.value(pack, v, inner, depth + 1)?,
            None => self.element(pack, node.children.first()?, inner, depth + 1)?,
        };
        if inner == size {
            return Some(image);
        }
        let mut out = RgbaImage::new(size, size);
        let x = left + (size - left - right - inner) / 2;
        let y = top + (size - top - bottom - inner) / 2;
        imageops::overlay(&mut out, &image, x as i64, y as i64);
        Some(out)
    }
}

fn rgba(c: u32) -> Rgba<u8> {
    let [a, r, g, b] = c.to_be_bytes();
    Rgba([r, g, b, a])
}

/// `@android:color/...` values that never change.
pub(super) fn framework_color(id: u32) -> Option<u32> {
    match id {
        0x0106_000b => Some(0xffff_ffff),
        0x0106_000c => Some(0xff00_0000),
        0x0106_000d => Some(0),
        _ => None,
    }
}

/// Fits a bitmap into a `size` square, keeping its proportions.
fn bitmap(data: &[u8], size: u32) -> Option<RgbaImage> {
    let mut reader = image::ImageReader::new(Cursor::new(data)).with_guessed_format().ok()?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(MAX_SOURCE_SIDE);
    limits.max_image_height = Some(MAX_SOURCE_SIDE);
    reader.limits(limits);
    let source = reader.decode().ok()?.into_rgba8();
    let (w, h) = source.dimensions();
    if w == 0 || h == 0 {
        return None;
    }
    if (w, h) == (size, size) {
        return Some(source);
    }
    let scale = size as f32 / w.max(h) as f32;
    let (tw, th) = (((w as f32 * scale).round() as u32).max(1), ((h as f32 * scale).round() as u32).max(1));
    let small = imageops::resize(&source, tw, th, imageops::FilterType::Lanczos3);
    let mut out = RgbaImage::new(size, size);
    imageops::overlay(&mut out, &small, ((size - tw) / 2) as i64, ((size - th) / 2) as i64);
    Some(out)
}

/// A `<shape>` rectangle or oval with a plain or gradient fill.
fn shape(pack: &Pack, node: &Element, size: u32) -> Option<RgbaImage> {
    let find = |name: &str| node.children.iter().find(|c| c.name == name);
    let mut defs = String::new();
    let fill = if let Some(g) = find("gradient") {
        let named = [("startColor", 0.0), ("centerColor", 0.5), ("endColor", 1.0)];
        let stops: String = named.iter().filter_map(|(n, o)| Some(stop(*o, pack.color(g.get(n))?))).collect();
        // Android counts the angle anticlockwise from left-to-right.
        let angle = pack.number(g.get("angle")).unwrap_or(0.0);
        let _ = write!(defs, r#"<linearGradient id="g" gradientTransform="rotate({} 0.5 0.5)">{stops}</linearGradient>"#, -angle);
        r#"fill="url(#g)""#.to_string()
    } else {
        let c = pack.color(find("solid")?.get("color"))?;
        format!(r##"fill="#{:06x}" fill-opacity="{}""##, c & 0x00ff_ffff, (c >> 24) as f32 / 255.0)
    };
    let form = match node.get("shape") {
        None | Some(Value::Int(0)) => r#"<rect width="1" height="1""#,
        Some(Value::Int(1)) => r#"<ellipse cx="0.5" cy="0.5" rx="0.5" ry="0.5""#,
        _ => return None,
    };
    rasterize(&format!(r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><defs>{defs}</defs>{form} {fill}/></svg>"#), size)
}

fn stop(offset: f32, c: u32) -> String {
    format!(r##"<stop offset="{offset}" stop-color="#{:06x}" stop-opacity="{}"/>"##, c & 0x00ff_ffff, (c >> 24) as f32 / 255.0)
}

fn vector(pack: &Pack, node: &Element, size: u32) -> Option<RgbaImage> {
    rasterize(&svg(pack, node)?, size)
}

fn rasterize(svg: &str, size: u32) -> Option<RgbaImage> {
    let tree = usvg::Tree::from_str(svg, &usvg::Options::default()).ok()?;
    let mut pixmap = tiny_skia::Pixmap::new(size, size)?;
    let (w, h) = (tree.size().width(), tree.size().height());
    let scale = size as f32 / w.max(h);
    let shift = tiny_skia::Transform::from_translate((size as f32 - w * scale) / 2.0, (size as f32 - h * scale) / 2.0);
    resvg::render(&tree, shift.pre_scale(scale, scale), &mut pixmap.as_mut());
    let mut out = RgbaImage::new(size, size);
    for (to, from) in out.pixels_mut().zip(pixmap.pixels()) {
        let c = from.demultiply();
        *to = Rgba([c.red(), c.green(), c.blue(), c.alpha()]);
    }
    Some(out)
}

/// The SVG equivalent of a `<vector>` drawable.
fn svg(pack: &Pack, node: &Element) -> Option<String> {
    let number = |name: &str| pack.number(node.get(name)).filter(|n| *n > 0.0);
    let (vw, vh) = (number("viewportWidth")?, number("viewportHeight")?);
    let (w, h) = (number("width").unwrap_or(vw), number("height").unwrap_or(vh));
    let mut writer = SvgWriter { pack, defs: String::new(), ids: 0, tint: pack.color(node.get("tint")) };
    let mut body = String::new();
    writer.children(node, &mut body);
    let alpha = pack.number(node.get("alpha")).unwrap_or(1.0);
    Some(format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {vw} {vh}" preserveAspectRatio="none"><defs>{}</defs><g opacity="{alpha}">{body}</g></svg>"#,
        writer.defs
    ))
}

struct SvgWriter<'a> {
    pack: &'a Pack,
    defs: String,
    ids: u32,
    tint: Option<u32>,
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('"', "&quot;")
}

impl SvgWriter<'_> {
    fn id(&mut self) -> u32 {
        self.ids += 1;
        self.ids
    }

    fn number(&self, node: &Element, name: &str, default: f32) -> f32 {
        self.pack.number(node.get(name)).filter(|n| n.is_finite()).unwrap_or(default)
    }

    fn children(&mut self, node: &Element, out: &mut String) {
        let mut open = 0;
        for child in &node.children {
            match child.name.as_str() {
                "group" => {
                    let n = |name, default| self.number(child, name, default);
                    let (px, py) = (n("pivotX", 0.0), n("pivotY", 0.0));
                    let _ = write!(
                        out,
                        r#"<g transform="translate({} {}) rotate({}) scale({} {}) translate({} {})">"#,
                        n("translateX", 0.0) + px,
                        n("translateY", 0.0) + py,
                        n("rotation", 0.0),
                        n("scaleX", 1.0),
                        n("scaleY", 1.0),
                        -px,
                        -py
                    );
                    self.children(child, out);
                    out.push_str("</g>");
                }
                // Clips everything that follows it in the same group.
                "clip-path" => {
                    if let Some(d) = self.pack.string(child.get("pathData")) {
                        let id = self.id();
                        let _ = write!(self.defs, r#"<clipPath id="c{id}"><path d="{}"/></clipPath>"#, escape(&d));
                        let _ = write!(out, r#"<g clip-path="url(#c{id})">"#);
                        open += 1;
                    }
                }
                "path" => self.path(child, out),
                _ => {}
            }
        }
        out.push_str(&"</g>".repeat(open));
    }

    fn path(&mut self, node: &Element, out: &mut String) {
        let Some(d) = self.pack.string(node.get("pathData")) else { return };
        let fill = self.paint(node, "fillColor");
        let stroke = self.paint(node, "strokeColor");
        let _ = write!(out, r#"<path d="{}""#, escape(&d));
        self.write_paint("fill", fill, self.number(node, "fillAlpha", 1.0), out);
        if matches!(node.get("fillType"), Some(Value::Int(1))) {
            out.push_str(r#" fill-rule="evenodd""#);
        }
        let width = self.number(node, "strokeWidth", 0.0);
        if width > 0.0 && stroke.is_some() {
            self.write_paint("stroke", stroke, self.number(node, "strokeAlpha", 1.0), out);
            let pick = |name: &str, names: [&'static str; 3]| match node.get(name) {
                Some(Value::Int(i)) => names.get(*i as usize).copied().unwrap_or(names[0]),
                _ => names[0],
            };
            let _ = write!(
                out,
                r#" stroke-width="{width}" stroke-linecap="{}" stroke-linejoin="{}" stroke-miterlimit="{}""#,
                pick("strokeLineCap", ["butt", "round", "square"]),
                pick("strokeLineJoin", ["miter", "round", "bevel"]),
                self.number(node, "strokeMiterLimit", 4.0).max(1.0)
            );
        }
        out.push_str("/>");
    }

    /// (SVG paint, opacity)
    fn paint(&mut self, node: &Element, name: &str) -> Option<(String, f32)> {
        let value = node.get(name)?;
        if let Some(c) = self.pack.color(Some(value)) {
            let c = self.tint.map_or(c, |t| (c & 0xff00_0000) | (t & 0x00ff_ffff));
            return Some((format!("#{:06x}", c & 0x00ff_ffff), (c >> 24) as f32 / 255.0));
        }
        let gradient = self.pack.xml(value)?;
        if gradient.name != "gradient" {
            return None;
        }
        self.gradient(&gradient).map(|id| (format!("url(#g{id})"), 1.0))
    }

    fn write_paint(&self, name: &str, paint: Option<(String, f32)>, alpha: f32, out: &mut String) {
        let _ = match paint {
            Some((color, a)) => write!(out, r#" {name}="{color}" {name}-opacity="{}""#, (a * alpha).clamp(0.0, 1.0)),
            None => write!(out, r#" {name}="none""#),
        };
    }

    fn gradient(&mut self, node: &Element) -> Option<u32> {
        let mut stops: Vec<(f32, u32)> = node
            .children
            .iter()
            .filter(|c| c.name == "item")
            .filter_map(|c| Some((self.number(c, "offset", 0.0), self.pack.color(c.get("color"))?)))
            .collect();
        if stops.is_empty() {
            let named = [("startColor", 0.0), ("centerColor", 0.5), ("endColor", 1.0)];
            stops = named.iter().filter_map(|(n, o)| Some((*o, self.pack.color(node.get(n))?))).collect();
        }
        if stops.is_empty() {
            return None;
        }
        let id = self.id();
        let n = |name| self.number(node, name, 0.0);
        const ABSOLUTE: &str = r#"gradientUnits="userSpaceOnUse""#;
        let (tag, geometry) = match node.get("type") {
            Some(Value::Int(1)) => ("radialGradient", format!(r#"{ABSOLUTE} cx="{}" cy="{}" r="{}""#, n("centerX"), n("centerY"), n("gradientRadius"))),
            // SVG has no sweep gradient; its colours run left to right instead.
            Some(Value::Int(2)) => ("linearGradient", String::new()),
            _ => ("linearGradient", format!(r#"{ABSOLUTE} x1="{}" y1="{}" x2="{}" y2="{}""#, n("startX"), n("startY"), n("endX"), n("endY"))),
        };
        let spread = match node.get("tileMode") {
            Some(Value::Int(1)) => "repeat",
            Some(Value::Int(2)) => "reflect",
            _ => "pad",
        };
        let _ = write!(self.defs, r#"<{tag} id="g{id}" {geometry} spreadMethod="{spread}">"#);
        for (offset, c) in stops {
            self.defs.push_str(&stop(offset, c));
        }
        let _ = write!(self.defs, "</{tag}>");
        Some(id)
    }
}
