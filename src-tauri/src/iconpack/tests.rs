use super::*;
use std::io::Cursor;

use crate::resources::testing::{axml, png, table, zipped, Attr};

fn apk(files: &[(&str, Vec<u8>)]) -> AppResult<Pack> {
    Pack::from_source(Box::new(zipped(files)))
}

const FILTER: &str = r#"<resources>
  <iconback img1="cam" img2="video" img3="gone"/>
  <iconmask img1 = 'video' />
  <iconupon img1="upon"/>
  <scale factor="0.7" />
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
fn turns_the_look_for_other_apps_into_theme_pieces() {
    let pack = sample();
    let look = pack.pieces().unwrap();
    assert_eq!(look.scale, 0.7);
    // Plates that are not in the pack are left out.
    assert_eq!(look.patterns.len(), 2);
    assert_eq!(pixels(&look.patterns[0]).get_pixel(96, 96).0, [200, 0, 0, 255]);
    // The right half of the pack's mask is solid: that half is cut off, so it is see-through in the theme's.
    let mask = pixels(&look.mask.unwrap());
    assert_eq!((mask.get_pixel(20, 96).0[3], mask.get_pixel(150, 96).0[3]), (255, 0));
    assert!(look.border.is_none(), "the pack names one it does not have");

    let none = apk(&[("assets/appfilter.xml", r#"<item component="ComponentInfo{a.b/a.b.C}" drawable="x"/><scale factor="0.5"/>"#.into())]).unwrap();
    assert!(none.pieces().is_none());
}

#[test]
fn reads_the_look_from_a_compiled_list() {
    let filter = axml(&[
        (0, "resources", &[]),
        (1, "iconback", &[("img1", Attr::Text("a")), ("img2", Attr::Text("b"))]),
        (1, "scale", &[("factor", Attr::Float(0.65))]),
        (1, "item", &[("component", Attr::Text("ComponentInfo{a.b/a.b.C}")), ("drawable", Attr::Text("x"))]),
    ]);
    let pack = apk(&[("assets/appfilter.xml", filter)]).unwrap();
    assert_eq!(pack.look, Look { backs: vec!["a".into(), "b".into()], mask: None, upon: None, scale: Some(0.65) });
}

#[test]
fn an_app_shows_its_own_icon_uncut() {
    let app = |icon: u32| {
        let manifest = axml(&[(0, "manifest", &[("package", Attr::Text("com.app"))]), (1, "application", &[("label", Attr::Text("App")), ("icon", Attr::Reference(icon))])]);
        let adaptive = axml(&[(0, "adaptive-icon", &[]), (1, "background", &[("drawable", Attr::Color(0xff00_00ff))])]);
        let files = [
            ("AndroidManifest.xml", manifest),
            ("resources.arsc", table(&[("plain", &[(160, "a.png")]), ("layered", &[(160, "a.png"), (0xfffe, "b.xml")])])),
            ("a.png", png(48, [9, 8, 7, 255])),
            ("b.xml", adaptive),
        ];
        Apk::from_source(Box::new(zipped(&files))).unwrap()
    };
    let plain = app(0x7f01_0000);
    assert_eq!((plain.name.as_str(), plain.package.as_str()), ("App", "com.app"));
    assert!(!launcher_icon(&plain).unwrap().layered);
    let layered = launcher_icon(&app(0x7f01_0001)).unwrap();
    assert!(layered.layered);
    assert_eq!(pixels(&layered.png).get_pixel(0, 0).0, [0, 0, 255, 255], "the phone cuts it, not this app");
}

#[test]
fn restyles_icons() {
    let pack = sample();
    let style = Style {
        tint: Some("#ffffff".into()),
        background: Some(Background { shape: Shape::Circle, color: "#102030".into(), scale: 50 }),
    };
    let painter = Painter::new(&style).unwrap();
    let icon = pixels(&painter.icon(&pack.apk, "cam").unwrap());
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
    assert_eq!(pixels(&plain.icon(&pack.apk, "good").unwrap()).get_pixel(96, 96).0, [0, 0, 0, 255]);
    assert!(plain.icon(&pack.apk, "bad").is_none(), "a bare background is not an icon");
    // Recolouring uses the symbol alone, not the solid tile.
    let tinted = Painter::new(&Style { tint: Some("#ff0000".into()), background: None }).unwrap();
    let icon = pixels(&tinted.icon(&pack.apk, "good").unwrap());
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
    assert!(binary::parse_xml(&xml).is_some() && binary::Table::parse(&arsc).is_some());
    for data in [&xml, &arsc] {
        for i in 0..data.len() {
            let _ = (binary::parse_xml(&data[..i]), binary::Table::parse(&data[..i]));
            for byte in [0x00, 0x7f, 0xff] {
                let mut broken = data.clone();
                broken[i] = byte;
                let _ = (binary::parse_xml(&broken), binary::Table::parse(&broken));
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
        println!("{} ({}): {} apps, {} icons, opened in {:?}", pack.apk.name, pack.apk.package, pack.packages().len(), pack.icon_count(), start.elapsed());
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
