//! Android's compiled resource formats: binary XML (AXML) and the resource
//! table (`resources.arsc`). Read-only, bounds-checked, and only as much as
//! icon packs and the stock resource browser need. Malformed input yields `None`
//! or missing values, never a panic. Both can also be filled from text files, for
//! apps that were unpacked by a tool.

use quick_xml::events::{BytesStart, Event};
use std::cmp::Reverse;
use std::collections::HashMap;
use std::sync::OnceLock;

const STRING_POOL: u16 = 0x0001;
const TABLE: u16 = 0x0002;
const XML: u16 = 0x0003;
const XML_START_ELEMENT: u16 = 0x0102;
const XML_END_ELEMENT: u16 = 0x0103;
const TABLE_PACKAGE: u16 = 0x0200;
const TABLE_TYPE: u16 = 0x0201;
const NONE: u32 = u32::MAX;
/// Nesting deeper than this is not a real drawable.
const MAX_DEPTH: usize = 64;

const TYPE_REFERENCE: u8 = 0x01;
const TYPE_ATTRIBUTE: u8 = 0x02;
const TYPE_STRING: u8 = 0x03;
const TYPE_FLOAT: u8 = 0x04;
const TYPE_DIMENSION: u8 = 0x05;
const TYPE_FRACTION: u8 = 0x06;
const TYPE_FIRST_INT: u8 = 0x10;
const TYPE_FIRST_COLOR: u8 = 0x1c;
const TYPE_LAST_COLOR: u8 = 0x1f;

fn u8_at(d: &[u8], at: usize) -> Option<u8> {
    d.get(at).copied()
}
fn u16_at(d: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_le_bytes(d.get(at..at.checked_add(2)?)?.try_into().ok()?))
}
fn u32_at(d: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(d.get(at..at.checked_add(4)?)?.try_into().ok()?))
}

/// One attribute or resource value.
#[derive(Debug, Clone, PartialEq)]
pub enum Value {
    Text(String),
    /// Resource id.
    Reference(u32),
    /// `?attr/…`: decided by the app's own style, so unknown here.
    Attribute,
    /// `0xAARRGGBB`
    Color(u32),
    Number(f32),
    /// A size and its unit.
    Dimension(f32, &'static str),
    /// 1.0 = 100 %
    Fraction(f32),
    Int(u32),
}

const UNITS: [&str; 6] = ["px", "dp", "sp", "pt", "in", "mm"];

/// Fixed-point number of a dimension or fraction.
fn complex(data: u32) -> f32 {
    let radix = [1.0 / 256.0, 1.0 / 32768.0, 1.0 / 8_388_608.0, 1.0 / 2_147_483_648.0][((data >> 4) & 3) as usize];
    (data & 0xffff_ff00) as i32 as f32 * radix
}

fn value(kind: u8, data: u32, strings: &[String]) -> Option<Value> {
    Some(match kind {
        TYPE_REFERENCE => Value::Reference(data),
        TYPE_ATTRIBUTE => Value::Attribute,
        TYPE_STRING => Value::Text(strings.get(data as usize)?.clone()),
        TYPE_FLOAT => Value::Number(f32::from_bits(data)),
        TYPE_DIMENSION => Value::Dimension(complex(data), UNITS.get((data & 0xf) as usize).copied()?),
        TYPE_FRACTION => Value::Fraction(complex(data)),
        TYPE_FIRST_COLOR..=TYPE_LAST_COLOR => Value::Color(data),
        TYPE_FIRST_INT..=0x1b => Value::Int(data),
        _ => return None,
    })
}

/// Chunks between `start` and `end`: (type, header size, chunk bytes).
fn chunks(data: &[u8], start: usize) -> impl Iterator<Item = (u16, usize, &[u8])> {
    let mut at = start;
    std::iter::from_fn(move || {
        let kind = u16_at(data, at)?;
        let header = u16_at(data, at + 2)? as usize;
        let size = u32_at(data, at + 4)? as usize;
        if size < 8 || header > size {
            return None;
        }
        let chunk = data.get(at..at.checked_add(size)?)?;
        at += size;
        Some((kind, header, chunk))
    })
}

fn string_pool(chunk: &[u8]) -> Option<Vec<String>> {
    let header = u16_at(chunk, 2)? as usize;
    let count = u32_at(chunk, 8)? as usize;
    let utf8 = u32_at(chunk, 16)? & 0x100 != 0;
    let start = u32_at(chunk, 20)? as usize;
    if count > chunk.len() / 4 {
        return None;
    }
    let read = |index: usize| -> Option<String> {
        let mut at = start.checked_add(u32_at(chunk, header + index * 4)? as usize)?;
        if utf8 {
            // Length in characters, then in bytes; each takes one or two bytes.
            let mut length = || -> Option<usize> {
                let first = u8_at(chunk, at)? as usize;
                at += 1;
                if first & 0x80 == 0 {
                    return Some(first);
                }
                let second = u8_at(chunk, at)? as usize;
                at += 1;
                Some((first & 0x7f) << 8 | second)
            };
            length()?;
            let bytes = length()?;
            // Strings over 32 KB (long vector paths) overflow the length field;
            // the terminating zero is then the only reliable end.
            let mut end = at.checked_add(bytes)?;
            if u8_at(chunk, end)? != 0 {
                end = at + chunk.get(at..)?.iter().position(|b| *b == 0)?;
            }
            Some(String::from_utf8_lossy(chunk.get(at..end)?).into_owned())
        } else {
            let mut units = u16_at(chunk, at)? as usize;
            at += 2;
            if units & 0x8000 != 0 {
                units = (units & 0x7fff) << 16 | u16_at(chunk, at)? as usize;
                at += 2;
            }
            let bytes = chunk.get(at..at.checked_add(units.checked_mul(2)?)?)?;
            let wide: Vec<u16> = bytes.chunks_exact(2).map(|b| u16::from_le_bytes([b[0], b[1]])).collect();
            Some(String::from_utf16_lossy(&wide))
        }
    };
    Some((0..count).map(|i| read(i).unwrap_or_default()).collect())
}

/// An element of a compiled XML file. Namespace prefixes are dropped.
#[derive(Debug, Default)]
pub struct Element {
    pub name: String,
    attributes: Vec<(String, Value)>,
    pub children: Vec<Element>,
}

impl Element {
    pub fn get(&self, name: &str) -> Option<&Value> {
        self.attributes.iter().find(|(n, _)| n == name).map(|(_, v)| v)
    }
    pub fn text(&self, name: &str) -> Option<&str> {
        match self.get(name)? {
            Value::Text(s) => Some(s),
            _ => None,
        }
    }
    /// The resources this element itself points to.
    pub fn references(&self) -> impl Iterator<Item = u32> + '_ {
        self.attributes.iter().filter_map(|(_, v)| match v {
            Value::Reference(id) => Some(*id),
            _ => None,
        })
    }
    /// This element and everything inside it.
    pub fn walk(&self, visit: &mut impl FnMut(&Element)) {
        visit(self);
        for child in &self.children {
            child.walk(visit);
        }
    }
}

pub fn is_binary_xml(data: &[u8]) -> bool {
    u16_at(data, 0) == Some(XML) && u16_at(data, 2) == Some(8)
}

pub fn parse_xml(data: &[u8]) -> Option<Element> {
    if !is_binary_xml(data) {
        return None;
    }
    let mut strings: Vec<String> = Vec::new();
    let mut stack: Vec<Element> = Vec::new();
    for (kind, header, chunk) in chunks(data, 8) {
        match kind {
            STRING_POOL => strings = string_pool(chunk)?,
            XML_START_ELEMENT => {
                if stack.len() >= MAX_DEPTH {
                    return None;
                }
                let text = |index: u32| (index != NONE).then(|| strings.get(index as usize).cloned()).flatten();
                let mut element = Element { name: text(u32_at(chunk, header + 4)?)?, ..Element::default() };
                let first = header + u16_at(chunk, header + 8)? as usize;
                let stride = (u16_at(chunk, header + 10)? as usize).max(20);
                for i in 0..u16_at(chunk, header + 12)? as usize {
                    let at = first + i * stride;
                    let Some(name) = text(u32_at(chunk, at + 4)?) else { continue };
                    let typed = value(u8_at(chunk, at + 15)?, u32_at(chunk, at + 16)?, &strings);
                    let raw = text(u32_at(chunk, at + 8)?).map(Value::Text);
                    if let Some(v) = typed.or(raw) {
                        element.attributes.push((name, v));
                    }
                }
                stack.push(element);
            }
            XML_END_ELEMENT => {
                let done = stack.pop()?;
                match stack.last_mut() {
                    Some(parent) => parent.children.push(done),
                    None => return Some(done),
                }
            }
            _ => {}
        }
    }
    None
}

/// A readable XML file as the same elements. `resolve` gives the id of `@type/name`.
pub fn read_xml(text: &str, resolve: &dyn Fn(&str) -> Option<u32>) -> Option<Element> {
    let mut reader = quick_xml::Reader::from_str(text);
    let mut stack: Vec<Element> = Vec::new();
    let element = |tag: &BytesStart| {
        let name = tag.local_name().as_ref().to_string();
        let attributes = tag
            .attributes()
            .flatten()
            .filter_map(|a| {
                let key = a.key.local_name().as_ref().to_string();
                let text = quick_xml::escape::unescape(&a.value).ok()?.into_owned();
                let value = typed(&key, &text, resolve);
                Some((key, value))
            })
            .collect();
        Element { name, attributes, children: Vec::new() }
    };
    let close = |stack: &mut Vec<Element>, done: Element| match stack.last_mut() {
        Some(parent) => {
            parent.children.push(done);
            None
        }
        None => Some(done),
    };
    loop {
        match reader.read_event().ok()? {
            Event::Start(tag) => {
                if stack.len() >= MAX_DEPTH {
                    return None;
                }
                stack.push(element(&tag));
            }
            Event::Empty(tag) => {
                if let Some(root) = close(&mut stack, element(&tag)) {
                    return Some(root);
                }
            }
            Event::End(_) => {
                let done = stack.pop()?;
                if let Some(root) = close(&mut stack, done) {
                    return Some(root);
                }
            }
            Event::Eof => return None,
            _ => {}
        }
    }
}

/// What a compiled file would hold for a written attribute.
fn typed(key: &str, text: &str, resolve: &dyn Fn(&str) -> Option<u32>) -> Value {
    if matches!(key, "package" | "versionName" | "name" | "pathData") {
        return Value::Text(text.to_string());
    }
    let word = match (key, text) {
        ("shape", "rectangle") | ("type", "linear") => Some(0),
        ("shape", "oval") | ("type", "radial") | ("fillType", "evenOdd") | ("tileMode", "repeat") | ("strokeLineCap" | "strokeLineJoin", "round") => Some(1),
        ("type", "sweep") | ("tileMode", "mirror") | ("strokeLineCap", "square") | ("strokeLineJoin", "bevel") => Some(2),
        _ => None,
    };
    word.map(Value::Int).or_else(|| written(text, resolve)).unwrap_or_else(|| Value::Text(text.to_string()))
}

/// A colour, size, number or reference as it is written in an XML file.
pub fn written(text: &str, resolve: &dyn Fn(&str) -> Option<u32>) -> Option<Value> {
    let text = text.trim();
    if let Some(target) = text.strip_prefix('@') {
        return resolve(target.trim_start_matches(['+', '*'])).map(Value::Reference);
    }
    if text.starts_with('?') {
        return Some(Value::Attribute);
    }
    if let Some(hex) = text.strip_prefix('#') {
        let full: String = if hex.len() < 5 { hex.chars().flat_map(|c| [c, c]).collect() } else { hex.to_string() };
        let color = u32::from_str_radix(&full, 16).ok()?;
        return match full.len() {
            6 => Some(Value::Color(0xff00_0000 | color)),
            8 => Some(Value::Color(color)),
            _ => None,
        };
    }
    let end = text.find(|c: char| !(c.is_ascii_digit() || matches!(c, '.' | '-' | '+'))).unwrap_or(text.len());
    let number: f32 = text[..end].parse().ok()?;
    match &text[end..] {
        "" => Some(Value::Number(number)),
        "dip" => Some(Value::Dimension(number, "dp")),
        "%" | "%p" => Some(Value::Fraction(number / 100.0)),
        unit => UNITS.iter().find(|u| **u == unit).map(|u| Value::Dimension(number, u)),
    }
}

/// The qualifiers of a resource variant that matter for picking the one a phone shows.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Config {
    /// 0 = unspecified, 0xfffe = any density, 0xffff = no density
    pub density: u16,
    pub sdk: u16,
    pub night: bool,
    /// For a language, a large screen, a car, ...: a special case, never the default look.
    pub special: bool,
}

pub const ANY_DENSITY: u16 = 0xfffe;
pub const NO_DENSITY: u16 = 0xffff;
/// Screens this wide (dp) are tablets and unfolded phones.
const LARGE: u16 = 500;

impl Config {
    /// From the end of a folder's name: `night-xxhdpi-v31` of `drawable-night-xxhdpi-v31`.
    pub fn from_folder(qualifiers: &str) -> Self {
        let mut config = Self::default();
        for word in qualifiers.split('-').filter(|w| !w.is_empty()) {
            let number = |prefix: &str, suffix: &str| word.strip_prefix(prefix)?.strip_suffix(suffix)?.parse::<u16>().ok();
            match word {
                "night" => config.night = true,
                "notnight" | "ldltr" | "long" | "notlong" | "normal" | "small" => {}
                "ldpi" => config.density = 120,
                "mdpi" => config.density = 160,
                "tvdpi" => config.density = 213,
                "hdpi" => config.density = 240,
                "xhdpi" => config.density = 320,
                "nxhdpi" => config.density = 440,
                "xxhdpi" => config.density = 480,
                "xxxhdpi" => config.density = 640,
                "anydpi" => config.density = ANY_DENSITY,
                "nodpi" => config.density = NO_DENSITY,
                _ => {
                    if let Some(density) = number("", "dpi") {
                        config.density = density;
                    } else if let Some(sdk) = number("v", "") {
                        config.sdk = sdk;
                    } else if let Some(width) = number("sw", "dp").or_else(|| number("w", "dp")).or_else(|| number("h", "dp")) {
                        config.special |= width >= LARGE;
                    } else {
                        config.special = true;
                    }
                }
            }
        }
        config
    }
}

/// Which look is asked for.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Mode {
    /// Day mode on any Android version: how icon packs are read.
    Plain,
    /// Day mode on a phone of today.
    Light,
    /// Dark mode on a phone of today.
    Night,
}

impl Mode {
    /// Variants that fit best come first.
    pub fn order(self, c: &Config) -> (bool, bool, Reverse<u16>) {
        (c.special, c.night != (self == Mode::Night), Reverse(c.sdk))
    }
}

#[derive(Default)]
pub struct Table {
    values: HashMap<u32, Vec<(Config, Value)>>,
    names: HashMap<(String, String), u32>,
    /// Styles: what their items point to.
    styles: HashMap<u32, Vec<u32>>,
    labels: OnceLock<HashMap<u32, (String, String)>>,
}

impl Table {
    pub fn parse(data: &[u8]) -> Option<Self> {
        if u16_at(data, 0)? != TABLE {
            return None;
        }
        let mut table = Table::default();
        let mut strings = Vec::new();
        for (kind, header, chunk) in chunks(data, u16_at(data, 2)? as usize) {
            match kind {
                STRING_POOL => strings = string_pool(chunk)?,
                TABLE_PACKAGE => table.package(chunk, header, &strings)?,
                _ => {}
            }
        }
        Some(table)
    }

    fn package(&mut self, data: &[u8], header: usize, strings: &[String]) -> Option<()> {
        let package = u32_at(data, 8)?;
        let pool = |at: usize| string_pool(data.get(at..)?.get(..u32_at(data, at + 4)? as usize)?);
        let types = pool(u32_at(data, 268)? as usize)?;
        let keys = pool(u32_at(data, 276)? as usize)?;
        for (kind, header, chunk) in chunks(data, header) {
            if kind == TABLE_TYPE {
                // One unreadable variant should not lose the rest.
                let _ = self.variant(package, chunk, header, &types, &keys, strings);
            }
        }
        Some(())
    }

    fn variant(&mut self, package: u32, chunk: &[u8], header: usize, types: &[String], keys: &[String], strings: &[String]) -> Option<()> {
        let type_id = u8_at(chunk, 8)?;
        let type_name = types.get((type_id as usize).checked_sub(1)?)?;
        let flags = u8_at(chunk, 9)?;
        let count = u32_at(chunk, 12)? as usize;
        let start = u32_at(chunk, 16)? as usize;
        let config_size = u32_at(chunk, 20)? as usize;
        // Older tables have a shorter config; missing qualifiers are unset.
        let field = |at: usize, len: usize| if at + len <= config_size { chunk.get(20 + at..20 + at + len) } else { None };
        let short = |at: usize| field(at, 2).map_or(0, |b| u16::from_le_bytes([b[0], b[1]]));
        let config = Config {
            density: short(14),
            sdk: short(24),
            night: field(29, 1).is_some_and(|b| b[0] & 0x30 == 0x20),
            // Operator and language, orientation, large screens, right to left, cars and televisions.
            special: field(4, 8).is_some_and(|b| b.iter().any(|x| *x != 0))
                || field(12, 1).is_some_and(|b| b[0] != 0)
                || field(28, 1).is_some_and(|b| b[0] & 0x0f > 2 || b[0] & 0xc0 == 0x80)
                || field(29, 1).is_some_and(|b| b[0] & 0x0f > 1)
                || [30, 32, 34].iter().any(|at| short(*at) >= LARGE),
        };
        // Texts in every language fill most of a system app's table, and nothing here shows them.
        if config.special && type_name == "string" {
            return Some(());
        }
        for i in 0..count {
            let (index, offset) = if flags & 1 != 0 {
                let Some(at) = u16_at(chunk, header + i * 4) else { break };
                (at as usize, u16_at(chunk, header + i * 4 + 2)? as usize * 4)
            } else if flags & 2 != 0 {
                match u16_at(chunk, header + i * 2) {
                    None => break,
                    Some(u16::MAX) => continue,
                    Some(o) => (i, o as usize * 4),
                }
            } else {
                match u32_at(chunk, header + i * 4) {
                    None => break,
                    Some(NONE) => continue,
                    Some(o) => (i, o as usize),
                }
            };
            let at = start.checked_add(offset)?;
            let id = package << 24 | (type_id as u32) << 16 | (index as u32 & 0xffff);
            let key = match entry(chunk, at, strings) {
                Some((key, value)) => {
                    self.values.entry(id).or_default().push((config, value));
                    key
                }
                None if type_name == "style" => {
                    let Some((key, mut items)) = bag(chunk, at) else { continue };
                    self.styles.entry(id).or_default().append(&mut items);
                    key
                }
                None => continue,
            };
            if let Some(name) = keys.get(key) {
                self.names.entry((type_name.clone(), name.clone())).or_insert(id);
            }
        }
        Some(())
    }

    pub fn id(&self, kind: &str, name: &str) -> Option<u32> {
        self.names.get(&(kind.to_string(), name.to_string())).copied()
    }

    /// The id of a resource, a new one when it has none yet.
    pub fn id_or_new(&mut self, kind: &str, name: &str) -> u32 {
        let next = 0x7f00_0000 | self.names.len() as u32;
        *self.names.entry((kind.to_string(), name.to_string())).or_insert(next)
    }

    /// Adds a variant of a resource that was read from a text file or a folder.
    pub fn add(&mut self, id: u32, config: Config, value: Value) {
        self.values.entry(id).or_default().push((config, value));
    }

    /// The names of every resource of a kind (`color`, `drawable`, ...), with their ids.
    pub fn all<'a>(&'a self, kind: &'a str) -> impl Iterator<Item = (&'a str, u32)> {
        self.names.iter().filter(move |((k, _), _)| k == kind).map(|((_, name), id)| (name.as_str(), *id))
    }

    /// Kind and name of an id.
    pub fn label(&self, id: u32) -> Option<(&str, &str)> {
        let labels = self.labels.get_or_init(|| self.names.iter().map(|(name, id)| (*id, name.clone())).collect());
        labels.get(&id).map(|(kind, name)| (kind.as_str(), name.as_str()))
    }

    /// Every style with the resources its items point to.
    pub fn styles(&self) -> impl Iterator<Item = (u32, &[u32])> {
        self.styles.iter().map(|(id, items)| (*id, items.as_slice()))
    }

    /// Every variant of a resource, in file order.
    pub fn variants(&self, id: u32) -> &[(Config, Value)] {
        self.values.get(&id).map_or(&[], Vec::as_slice)
    }

    /// The value of a simple resource (string, colour, ...) that fits best, a reference as it is.
    /// Icon packs are read as the oldest Android version would.
    pub fn pick(&self, id: u32, mode: Mode) -> Option<&Value> {
        let variants = self.variants(id).iter();
        let (_, value) = match mode {
            Mode::Plain => variants.min_by_key(|(c, _)| (c.special, c.night, c.sdk)),
            _ => variants.min_by_key(|(c, _)| mode.order(c)),
        }?;
        Some(value)
    }

    /// The same with references followed.
    pub fn simple(&self, id: u32, mode: Mode) -> Option<&Value> {
        let mut id = id;
        for _ in 0..8 {
            match self.pick(id, mode)? {
                Value::Reference(next) => id = *next,
                other => return Some(other),
            }
        }
        None
    }
}

/// A style: (key index, the resources it points to).
fn bag(chunk: &[u8], at: usize) -> Option<(usize, Vec<u32>)> {
    let size = u16_at(chunk, at)? as usize;
    if u16_at(chunk, at + 2)? & 0x09 != 0x01 {
        return None;
    }
    let count = u32_at(chunk, at + 12)? as usize;
    let mut items: Vec<u32> = Vec::new();
    for i in 0..count.min(chunk.len() / 12) {
        let item = at + size + i * 12;
        if u8_at(chunk, item + 7)? == TYPE_REFERENCE {
            items.push(u32_at(chunk, item + 8)?);
        }
    }
    Some((u32_at(chunk, at + 4)? as usize, items))
}

/// A simple entry: (key index, value). Bags (styles, arrays) are skipped.
fn entry(chunk: &[u8], at: usize, strings: &[String]) -> Option<(usize, Value)> {
    let flags = u16_at(chunk, at + 2)?;
    if flags & 0x08 != 0 {
        let v = value((flags >> 8) as u8, u32_at(chunk, at + 4)?, strings)?;
        return Some((u16_at(chunk, at)? as usize, v));
    }
    if flags & 0x01 != 0 {
        return None;
    }
    let body = at + u16_at(chunk, at)? as usize;
    let v = value(u8_at(chunk, body + 3)?, u32_at(chunk, body + 4)?, strings)?;
    Some((u32_at(chunk, at + 4)? as usize, v))
}
