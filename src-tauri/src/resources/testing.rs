//! A minimal writer for Android's compiled formats, enough to build a small app in a test.

use std::io::{Cursor, Write};

fn chunk(kind: u16, header: &[u8], body: &[u8]) -> Vec<u8> {
    let mut out = kind.to_le_bytes().to_vec();
    out.extend((8 + header.len() as u16).to_le_bytes());
    out.extend((8 + header.len() as u32 + body.len() as u32).to_le_bytes());
    out.extend(header);
    out.extend(body);
    out
}

fn words(values: &[u32]) -> Vec<u8> {
    values.iter().flat_map(|v| v.to_le_bytes()).collect()
}

fn pool(strings: &[&str]) -> Vec<u8> {
    let (mut offsets, mut data) = (Vec::new(), Vec::new());
    for s in strings {
        offsets.push(data.len() as u32);
        assert!(s.len() < 128);
        data.extend([s.len() as u8, s.len() as u8]);
        data.extend(s.as_bytes());
        data.push(0);
    }
    while data.len() % 4 != 0 {
        data.push(0);
    }
    let header = words(&[strings.len() as u32, 0, 0x100, 28 + offsets.len() as u32 * 4, 0]);
    chunk(1, &header, &[words(&offsets), data].concat())
}

pub enum Attr<'a> {
    Text(&'a str),
    Float(f32),
    Color(u32),
    Reference(u32),
    /// Whole dp.
    Dp(u32),
}

/// `nodes`: (depth, name, attributes)
pub fn axml(nodes: &[(usize, &str, &[(&str, Attr)])]) -> Vec<u8> {
    let mut strings: Vec<&str> = Vec::new();
    let mut body = Vec::new();
    let mut open: Vec<u32> = Vec::new();
    let end = |name: u32| chunk(0x0103, &words(&[1, u32::MAX]), &words(&[u32::MAX, name]));
    fn index<'a>(strings: &mut Vec<&'a str>, s: &'a str) -> u32 {
        strings.iter().position(|x| *x == s).unwrap_or_else(|| {
            strings.push(s);
            strings.len() - 1
        }) as u32
    }
    for (depth, name, attributes) in nodes {
        while open.len() > *depth {
            body.extend(end(open.pop().unwrap()));
        }
        let name = index(&mut strings, name);
        let mut element = words(&[u32::MAX, name]);
        element.extend([20u16, 20, attributes.len() as u16, 0, 0, 0].iter().flat_map(|v| v.to_le_bytes()));
        for (key, value) in attributes.iter() {
            let key = index(&mut strings, key);
            let (kind, data) = match value {
                Attr::Text(s) => (3u32, index(&mut strings, s)),
                Attr::Float(f) => (4, f.to_bits()),
                Attr::Color(c) => (0x1c, *c),
                Attr::Reference(r) => (1, *r),
                Attr::Dp(n) => (5, n << 8 | 1),
            };
            element.extend(words(&[u32::MAX, key, u32::MAX, 8 | kind << 24, data]));
        }
        body.extend(chunk(0x0102, &words(&[1, u32::MAX]), &element));
        open.push(name);
    }
    while let Some(name) = open.pop() {
        body.extend(end(name));
    }
    chunk(3, &[], &[pool(&strings), body].concat())
}

/// What an entry of a table holds.
#[derive(Clone, Copy)]
pub enum Cell<'a> {
    File(&'a str),
    Color(u32),
    /// Whole dp.
    Dp(u32),
    Reference(u32),
    /// A style: what its items point to.
    Style(&'a [u32]),
}

/// The qualifiers of an entry.
#[derive(Clone, Copy, Default)]
pub struct When {
    pub density: u16,
    pub night: bool,
    pub sdk: u16,
    /// Smallest screen width, dp.
    pub width: u16,
}

pub type Entry<'a> = (&'a str, &'a [(When, Cell<'a>)]);

/// Ids are 0x7f010000, 0x7f010001, ... for the first kind, 0x7f020000 for the second.
pub fn resources(kinds: &[(&str, &[Entry])]) -> Vec<u8> {
    let mut texts: Vec<&str> = Vec::new();
    let mut keys: Vec<&str> = Vec::new();
    let mut types = Vec::new();
    for (kind, (_, entries)) in kinds.iter().enumerate() {
        for (index, (name, variants)) in entries.iter().enumerate() {
            let key = keys.len() as u32;
            keys.push(name);
            for (when, cell) in variants.iter() {
                let mut config = vec![0u8; 32];
                config[0] = 32;
                config[14..16].copy_from_slice(&when.density.to_le_bytes());
                config[24..26].copy_from_slice(&when.sdk.to_le_bytes());
                config[29] = if when.night { 0x20 } else { 0 };
                config[30..32].copy_from_slice(&when.width.to_le_bytes());
                let mut offsets = vec![u32::MAX; entries.len()];
                offsets[index] = 0;
                let start = 20 + config.len() as u32 + offsets.len() as u32 * 4;
                let header = [words(&[kind as u32 + 1, entries.len() as u32, start]), config].concat();
                let simple = |kind: u32, data: u32| words(&[8, key, 8 | kind << 24, data]);
                let entry = match cell {
                    Cell::File(path) => {
                        texts.push(path);
                        simple(3, texts.len() as u32 - 1)
                    }
                    Cell::Color(c) => simple(0x1c, *c),
                    Cell::Dp(n) => simple(5, n << 8 | 1),
                    Cell::Reference(id) => simple(1, *id),
                    Cell::Style(items) => {
                        let mut out = words(&[16 | 1 << 16, key, 0, items.len() as u32]);
                        out.extend(items.iter().flat_map(|id| words(&[0x0101_0098, 8 | 1 << 24, *id])));
                        out
                    }
                };
                types.extend(chunk(0x0201, &header, &[words(&offsets), entry].concat()));
            }
        }
    }
    let (type_pool, key_pool) = (pool(&kinds.iter().map(|(k, _)| *k).collect::<Vec<_>>()), pool(&keys));
    let mut header = words(&[0x7f]);
    header.extend([0u8; 256]);
    header.extend(words(&[288, 0, 288 + type_pool.len() as u32, 0, 0]));
    let package = chunk(0x0200, &header, &[type_pool, key_pool, types].concat());
    chunk(2, &words(&[1]), &[pool(&texts), package].concat())
}

/// Drawables only: (name, [(density, file)]).
pub fn table(drawables: &[(&str, &[(u16, &str)])]) -> Vec<u8> {
    let variants: Vec<Vec<(When, Cell)>> = drawables.iter().map(|(_, v)| v.iter().map(|(density, file)| (When { density: *density, ..When::default() }, Cell::File(file))).collect()).collect();
    let entries: Vec<Entry> = drawables.iter().zip(&variants).map(|((name, _), v)| (*name, v.as_slice())).collect();
    resources(&[("drawable", &entries)])
}

pub fn png(size: u32, color: [u8; 4]) -> Vec<u8> {
    let mut out = Cursor::new(Vec::new());
    image::RgbaImage::from_pixel(size, size, image::Rgba(color)).write_to(&mut out, image::ImageFormat::Png).unwrap();
    out.into_inner()
}

pub fn zipped(files: &[(&str, Vec<u8>)]) -> Cursor<Vec<u8>> {
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (name, data) in files {
        zip.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
        zip.write_all(data).unwrap();
    }
    zip.finish().unwrap()
}

