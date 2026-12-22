use super::*;
use std::io::{Cursor, Write};

// A minimal writer for the compiled formats, enough to build a small icon pack.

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

enum Attr<'a> {
    Text(&'a str),
    Float(f32),
    Color(u32),
    Reference(u32),
}

/// `nodes`: (depth, name, attributes)
fn axml(nodes: &[(usize, &str, &[(&str, Attr)])]) -> Vec<u8> {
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

/// Drawables only: (name, [(density, file)]); ids are 0x7f010000, 0x7f010001, ...
fn table(drawables: &[(&str, &[(u16, &str)])]) -> Vec<u8> {
    let files: Vec<&str> = drawables.iter().flat_map(|(_, v)| v.iter().map(|(_, f)| *f)).collect();
    let keys: Vec<&str> = drawables.iter().map(|(n, _)| *n).collect();
    let mut types = Vec::new();
    let mut file = 0u32;
    for (index, (_, variants)) in drawables.iter().enumerate() {
        for (density, _) in variants.iter() {
            let mut config = vec![0u8; 32];
            config[0] = 32;
            config[14..16].copy_from_slice(&density.to_le_bytes());
            let mut offsets = vec![u32::MAX; drawables.len()];
            offsets[index] = 0;
            let start = 20 + config.len() as u32 + offsets.len() as u32 * 4;
            let header = [words(&[1, drawables.len() as u32, start]), config].concat();
            let entry = words(&[8, index as u32, 8 | 3 << 24, file]);
            types.extend(chunk(0x0201, &header, &[words(&offsets), entry].concat()));
            file += 1;
        }
    }
    let (type_pool, key_pool) = (pool(&["drawable"]), pool(&keys));
    let mut header = words(&[0x7f]);
    header.extend([0u8; 256]);
    header.extend(words(&[288, 0, 288 + type_pool.len() as u32, 0, 0]));
    let package = chunk(0x0200, &header, &[type_pool, key_pool, types].concat());
    chunk(2, &words(&[1]), &[pool(&files), package].concat())
}

fn png(size: u32, color: [u8; 4]) -> Vec<u8> {
    let mut out = Cursor::new(Vec::new());
    image::RgbaImage::from_pixel(size, size, image::Rgba(color)).write_to(&mut out, image::ImageFormat::Png).unwrap();
    out.into_inner()
}

fn apk(files: &[(&str, Vec<u8>)]) -> AppResult<Pack> {
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (name, data) in files {
        zip.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
        zip.write_all(data).unwrap();
    }
    Pack::from_source(Box::new(zip.finish().unwrap()))
}

const FILTER: &str = r#"<resources>
  <iconback img1="back"/>
  <!-- <item component="ComponentInfo{com.old/com.old.Main}" drawable="cam"/> -->
  <item component="ComponentInfo{com.cam/com.cam.Main}" drawable="cam" />
  <item component="ComponentInfo{com.cam/com.cam.Main2}" drawable="cam" />
  <item component="ComponentInfo{com.cam/com.cam.Video}" drawable="video" />
  <item component="ComponentInfo{com.cam/org.other.Scan}" drawable="video" />
  <item component="ComponentInfo{com.shape/.Main}" drawable="shape" name="Q&A" />
  <item component=":BROWSER" drawable="cam" />
  <item component="ComponentInfo{com.gone/com.gone.Main}" drawable="missing" />
  <item component="ComponentInfo{../../evil/x}" drawable="cam" />
</resources"#;

fn sample() -> Pack {
    let vector = axml(&[
        (0, "vector", &[("viewportWidth", Attr::Float(24.0)), ("viewportHeight", Attr::Float(24.0))]),
        (1, "group", &[("translateX", Attr::Float(12.0))]),
        (2, "path", &[("pathData", Attr::Text("M0,0h12v24h-12z")), ("fillColor", Attr::Color(0xff00_ff00))]),
    ]);
    let adaptive = axml(&[
        (0, "adaptive-icon", &[]),
        (1, "background", &[("drawable", Attr::Color(0xff00_00ff))]),
        (1, "foreground", &[("drawable", Attr::Reference(0x7f01_0001))]),
    ]);
    apk(&[
        ("assets/appfilter.xml", FILTER.into()),
        (
            "resources.arsc",
            // `cam`: the xxxhdpi file must win over mdpi and hdpi.
            table(&[("cam", &[(160, "res/a.png"), (640, "res/b.png"), (240, "res/c.png")]), ("video", &[(0xfffe, "res/d.xml")]), ("shape", &[(0xfffe, "res/e.xml")])]),
        ),
        ("res/a.png", png(48, [1, 1, 1, 255])),
        ("res/b.png", png(192, [200, 0, 0, 255])),
        ("res/c.png", png(72, [2, 2, 2, 255])),
        ("res/d.xml", vector),
        ("res/e.xml", adaptive),
    ])
    .unwrap()
}

fn all(pack: &Pack) -> HashSet<String> {
    pack.packages().into_iter().map(String::from).collect()
}

fn pixels(png: &[u8]) -> image::RgbaImage {
    image::load_from_memory(png).unwrap().into_rgba8()
}

#[test]
fn names_icons_the_way_the_phone_looks_them_up() {
    let pack = sample();
    let plan = pack.plan(&all(&pack));
    let names: Vec<_> = plan.iter().map(|(n, d)| (n.as_str(), d.as_str())).collect();
    assert_eq!(
        names,
        [
            ("com.cam", "cam"),
            ("com.cam#org.other.Scan", "video"),
            ("com.cam.Video", "video"),
            ("com.gone", "missing"),
            ("com.shape", "shape"),
        ]
    );
    assert_eq!(pack.plan(&["com.shape".to_string()].into()).len(), 1);
}

#[test]
fn draws_bitmaps_vectors_and_adaptive_icons() {
    let pack = sample();
    let (icons, failed) = pack.draw(&pack.plan(&all(&pack)), &Painter::new(&Style::default()).unwrap());
    assert_eq!(failed, ["com.gone"]);
    let icon = |name: &str| pixels(&icons.iter().find(|(n, _)| n == name).unwrap().1);
    assert_eq!(icon("com.cam").get_pixel(5, 5).0, [200, 0, 0, 255]);
    // The vector fills its right half.
    let video = icon("com.cam.Video");
    assert_eq!(video.dimensions(), (SIZE, SIZE));
    assert_eq!(video.get_pixel(20, 96).0[3], 0);
    assert_eq!(video.get_pixel(150, 96).0, [0, 255, 0, 255]);
    // Adaptive: blue on the left, green on the right, corners cut.
    let shape = icon("com.shape");
    assert_eq!(shape.get_pixel(40, 96).0, [0, 0, 255, 255]);
    assert_eq!(shape.get_pixel(150, 96).0, [0, 255, 0, 255]);
    assert_eq!(shape.get_pixel(0, 0).0[3], 0);
}

#[test]
fn restyles_icons() {
    let pack = sample();
    let style = Style {
        tint: Some("#ffffff".into()),
        background: Some(Background { shape: Shape::Circle, color: "#102030".into(), scale: 50 }),
    };
    let painter = Painter::new(&style).unwrap();
    let icon = pixels(&painter.icon(&pack, "cam").unwrap());
    assert_eq!(icon.get_pixel(96, 96).0, [255, 255, 255, 255]);
    assert_eq!(icon.get_pixel(96, 10).0, [16, 32, 48, 255]);
    assert_eq!(icon.get_pixel(0, 0).0[3], 0);
    assert!(Painter::new(&Style { tint: Some("red".into()), background: None }).is_none());
    assert!(Painter::new(&Style { tint: Some("#ééé".into()), background: None }).is_none());
}

#[test]
fn nested_layers_are_drawn_and_unknown_ones_fail() {
    let nested = |inner: &str| {
        axml(&[
            (0, "adaptive-icon", &[]),
            (1, "background", &[("drawable", Attr::Color(0xffff_ffff))]),
            (1, "foreground", &[]),
            (2, "layer-list", &[]),
            (3, "item", &[]),
            (4, inner, &[]),
            (5, "solid", &[("color", Attr::Color(0xff00_0000))]),
            (1, "monochrome", &[("drawable", Attr::Reference(0x7f01_0001))]),
        ])
    };
    let half = axml(&[
        (0, "vector", &[("viewportWidth", Attr::Float(2.0)), ("viewportHeight", Attr::Float(2.0))]),
        (1, "path", &[("pathData", Attr::Text("M1,0h1v2h-1z")), ("fillColor", Attr::Color(0xff12_3456))]),
    ]);
    let pack = apk(&[
        ("assets/appfilter.xml", r#"<item component="ComponentInfo{a.b/a.b.C}" drawable="good"/>"#.into()),
        ("resources.arsc", table(&[("good", &[(0xfffe, "1.xml")]), ("half", &[(0xfffe, "2.xml")]), ("bad", &[(0xfffe, "3.xml")])])),
        ("1.xml", nested("shape")),
        ("2.xml", half),
        ("3.xml", nested("animated-something")),
    ])
    .unwrap();
    let plain = Painter::new(&Style::default()).unwrap();
    assert_eq!(pixels(&plain.icon(&pack, "good").unwrap()).get_pixel(96, 96).0, [0, 0, 0, 255]);
    assert!(plain.icon(&pack, "bad").is_none(), "a bare background is not an icon");
    // Recolouring uses the symbol alone, not the solid tile.
    let tinted = Painter::new(&Style { tint: Some("#ff0000".into()), background: None }).unwrap();
    let icon = pixels(&tinted.icon(&pack, "good").unwrap());
    assert_eq!(icon.get_pixel(150, 96).0, [255, 0, 0, 255]);
    assert_eq!(icon.get_pixel(40, 96).0[3], 0);
}

#[test]
fn rejects_files_that_are_not_icon_packs() {
    assert!(Pack::from_source(Box::new(Cursor::new(b"not a zip".to_vec()))).is_err());
    let error = apk(&[("classes.dex", vec![0; 10])]).err().unwrap();
    assert!(error.message.contains("appfilter.xml"), "{}", error.message);
}

#[test]
fn damaged_resources_never_panic() {
    let xml = axml(&[(0, "vector", &[("viewportWidth", Attr::Float(24.0))]), (1, "path", &[("pathData", Attr::Text("M0 0"))])]);
    let arsc = table(&[("a", &[(160, "res/a.png")]), ("b", &[(640, "res/b.png")])]);
    assert!(binary::parse_xml(&xml).is_some() && Table::parse(&arsc).is_some());
    for data in [&xml, &arsc] {
        for i in 0..data.len() {
            let _ = (binary::parse_xml(&data[..i]), Table::parse(&data[..i]));
            for byte in [0x00, 0x7f, 0xff] {
                let mut broken = data.clone();
                broken[i] = byte;
                let _ = (binary::parse_xml(&broken), Table::parse(&broken));
            }
        }
    }
}

/// Draws every icon of real packs and writes a contact sheet next to each:
/// `MTS_ICON_PACKS=<folder of .apk files> cargo test --release iconpack::tests::real -- --ignored --nocapture`
#[test]
#[ignore]
fn real_packs() {
    let Ok(folder) = std::env::var("MTS_ICON_PACKS") else { return };
    let styles = [
        ("plain", Style::default()),
        ("plate", Style { tint: Some("#ffffff".into()), background: Some(Background { shape: Shape::Squircle, color: "#3a4cc0".into(), scale: 72 }) }),
    ];
    for path in std::fs::read_dir(folder).unwrap().flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e == "apk")) {
        let start = std::time::Instant::now();
        let pack = Pack::open(&path).unwrap_or_else(|e| panic!("{}: {}", path.display(), e.message));
        println!("{} ({}): {} apps, {} icons, opened in {:?}", pack.name, pack.package, pack.packages().len(), pack.icon_count(), start.elapsed());
        for (label, style) in &styles {
            let start = std::time::Instant::now();
            let plan = pack.plan(&all(&pack));
            let (icons, failed) = pack.draw(&plan, &Painter::new(style).unwrap());
            let bytes: usize = icons.iter().map(|(_, d)| d.len()).sum();
            println!("  {label}: {} drawn, {} MB, {} failed {:?}, {:?}", icons.len(), bytes >> 20, failed.len(), &failed[..failed.len().min(5)], start.elapsed());
            let step = (icons.len() / 60).max(1);
            let mut sheet = image::RgbaImage::from_pixel(12 * 100, 5 * 100, image::Rgba([120, 120, 120, 255]));
            for (i, (_, png)) in icons.iter().step_by(step).take(60).enumerate() {
                let icon = image::imageops::thumbnail(&pixels(png), 88, 88);
                image::imageops::overlay(&mut sheet, &icon, (i as i64 % 12) * 100 + 6, (i as i64 / 12) * 100 + 6);
            }
            sheet.save(path.with_extension(format!("{label}.png"))).unwrap();
            // Different drawables must not come out as the same picture.
            let distinct = icons.iter().map(|(_, d)| d.as_slice()).collect::<HashSet<_>>().len();
            println!("  {distinct} different pictures");
            assert!(*label != "plain" || distinct * 10 > pack.icon_count() * 9, "icons look alike");
            assert!(failed.len() * 50 < plan.len(), "too many icons failed");
        }
    }
}
