use super::testing::{axml, png, resources, zipped, Attr, Cell, When};
use super::*;
use std::fs;

const DAY: When = When { density: 0, night: false, sdk: 0, width: 0 };
const NIGHT: When = When { night: true, ..DAY };
const fn dpi(density: u16) -> When {
    When { density, ..DAY }
}

const COLOR: u32 = 0x7f01_0000;
const DRAWABLE: u32 = 0x7f02_0000;
const STYLE: u32 = 0x7f04_0000;

fn manifest(package: &str) -> Vec<u8> {
    axml(&[(0, "manifest", &[("package", Attr::Text(package)), ("versionName", Attr::Text("16.1"))]), (1, "application", &[("label", Attr::Text("Settings"))])])
}

/// An app with a bit of everything, saved in `folder`.
fn sample(folder: &Path) -> PathBuf {
    let vector = axml(&[
        (0, "vector", &[("width", Attr::Dp(24)), ("height", Attr::Dp(12)), ("viewportWidth", Attr::Float(24.0)), ("viewportHeight", Attr::Float(12.0))]),
        (1, "path", &[("pathData", Attr::Text("M0,0h24v12h-24z")), ("fillColor", Attr::Reference(COLOR))]),
    ]);
    let states = axml(&[
        (0, "selector", &[]),
        (1, "item", &[("color", Attr::Reference(COLOR + 1))]),
        (1, "item", &[("color", Attr::Reference(COLOR))]),
    ]);
    let button = axml(&[(0, "selector", &[]), (1, "item", &[("drawable", Attr::Reference(DRAWABLE))]), (1, "item", &[("drawable", Attr::Reference(DRAWABLE + 1))])]);
    let layout = axml(&[(0, "LinearLayout", &[]), (1, "TextView", &[("style", Attr::Reference(STYLE))]), (1, "ImageView", &[("src", Attr::Reference(DRAWABLE + 3))])]);
    let table = resources(&[
        (
            "color",
            &[
                ("title", &[(DAY, Cell::Color(0xff11_2233)), (NIGHT, Cell::Color(0xffee_eeee)), (When { width: 600, ..DAY }, Cell::Color(0xff00_0001)), (When { sdk: 31, ..DAY }, Cell::Color(0xff44_5566))]),
                ("faint", &[(DAY, Cell::Color(0x4d00_0000))]),
                ("alias", &[(DAY, Cell::Reference(COLOR))]),
                ("states", &[(DAY, Cell::File("res/c.xml"))]),
                ("system", &[(DAY, Cell::Reference(0x0106_000b))]),
            ],
        ),
        (
            "drawable",
            &[
                ("photo", &[(dpi(320), Cell::File("res/p2.png")), (dpi(640), Cell::File("res/p4.png")), (When { density: 480, ..NIGHT }, Cell::File("res/pn.png"))]),
                ("sign", &[(dpi(0xfffe), Cell::File("res/v.xml"))]),
                ("card", &[(dpi(320), Cell::File("res/card.9.png"))]),
                ("button", &[(DAY, Cell::File("res/b.xml"))]),
                ("$part__0", &[(DAY, Cell::File("res/v.xml"))]),
            ],
        ),
        ("dimen", &[("round", &[(DAY, Cell::Dp(12))]), ("same_round", &[(DAY, Cell::Reference(0x7f03_0000))])]),
        ("style", &[("Title", &[(DAY, Cell::Style(&[COLOR + 2]))])]),
        ("layout", &[("page", &[(DAY, Cell::File("res/l.xml"))])]),
    ]);
    let files = [
        ("AndroidManifest.xml", manifest("com.android.settings")),
        ("resources.arsc", table),
        ("res/c.xml", states),
        ("res/v.xml", vector),
        ("res/b.xml", button),
        ("res/l.xml", layout),
        ("res/p2.png", png(20, [1, 1, 1, 255])),
        ("res/p4.png", png(40, [2, 2, 2, 255])),
        ("res/pn.png", png(30, [3, 3, 3, 255])),
        ("res/card.9.png", png(9, [4, 4, 4, 255])),
    ];
    let path = folder.join("Settings.apk");
    fs::write(&path, zipped(&files).into_inner()).unwrap();
    path
}

fn size(png: &[u8]) -> (u32, u32) {
    let image = image::load_from_memory(png).unwrap();
    (image.width(), image.height())
}

#[test]
fn lists_what_a_phone_shows_in_both_modes() {
    let folder = tempfile::tempdir().unwrap();
    let stock = Stock::open(&sample(folder.path())).unwrap();
    assert_eq!((stock.package(), stock.name(), stock.version()), ("com.android.settings", "Settings", "16.1"));
    let list = stock.list();
    let color = |name: &str| list.colors.iter().find(|c| c.name == name).unwrap();
    // The newest Android's value, not a tablet's.
    assert_eq!(color("title").light.value.as_deref(), Some("#ff445566"));
    assert_eq!(color("title").night.as_ref().unwrap().value.as_deref(), Some("#ffeeeeee"));
    assert!(color("faint").night.is_none(), "the same in both modes");
    // A name for another colour follows it into dark mode.
    let alias = color("alias");
    assert_eq!((alias.light.value.as_deref(), alias.light.from.as_deref()), (Some("#ff445566"), Some("title")));
    assert_eq!(alias.night.as_ref().unwrap().value.as_deref(), Some("#ffeeeeee"));
    let states = color("states");
    assert_eq!(states.light.states, ["faint", "title"]);
    assert_eq!(states.light.value.as_deref(), Some("#ff445566"), "the state without conditions");
    assert_eq!(color("system").light.value.as_deref(), Some("#ffffffff"));

    assert_eq!(list.sizes.iter().map(|s| (s.name.as_str(), s.value.as_str())).collect::<Vec<_>>(), [("round", "12dp"), ("same_round", "12dp")]);
    let pictures: Vec<_> = list.pictures.iter().map(|p| (p.name.as_str(), p.kind, p.night)).collect();
    assert_eq!(pictures, [("button", PictureKind::Drawn, false), ("card", PictureKind::Nine, false), ("photo", PictureKind::Bitmap, true), ("sign", PictureKind::Drawn, false)]);
}

#[test]
fn shows_and_takes_pictures() {
    let folder = tempfile::tempdir().unwrap();
    let stock = Stock::open(&sample(folder.path())).unwrap();
    assert_eq!(size(&stock.show("photo", false).unwrap().data), (40, 40), "the largest");
    assert_eq!(size(&stock.show("photo", true).unwrap().data), (30, 30), "dark mode's own");
    let sign = stock.show("sign", true).unwrap();
    assert_eq!(sign.mime, "image/svg+xml");
    let svg = String::from_utf8(sign.data).unwrap();
    assert!(svg.contains("#eeeeee") && svg.contains(r#"width="24""#), "in dark mode's colours: {svg}");
    assert!(stock.show("button", false).is_some(), "the state without conditions is drawn");
    assert!(stock.show("nothing", false).is_none());

    // 40 pixels at xxxhdpi are 30 at xxhdpi.
    let photo = stock.take("photo", false).unwrap();
    assert_eq!((photo.path.as_str(), size(&photo.data)), ("drawable-xxhdpi/photo.png", (30, 30)));
    assert_eq!(size(&stock.take("photo", true).unwrap().data), (30, 30));
    assert_eq!(size(&stock.take("sign", false).unwrap().data), (72, 36), "three pixels for each dp");
    assert_eq!(stock.take("card", false).unwrap().path, "drawable-xhdpi/card.9.png", "not scaled, so it keeps its density");
    assert!(stock.take("button", false).is_none(), "made of other pictures");

    let details = stock.details("photo").unwrap();
    assert_eq!((details.width, details.height, details.format.as_str(), details.copies), (Some(30), Some(30), "PNG", true));
    let button = stock.details("button").unwrap();
    assert_eq!((button.parts, button.copies), (vec!["photo".to_string(), "sign".into()], false));
    assert_eq!((button.width, button.height), (Some(72), Some(36)), "as large as the largest of its parts");
    assert_eq!(stock.details("sign").unwrap().width, Some(72));
}

#[test]
fn follows_a_resource_to_the_layouts_it_ends_up_in() {
    let folder = tempfile::tempdir().unwrap();
    let stock = Stock::open(&sample(folder.path())).unwrap();
    let uses = |kind: &str, name: &str| stock.uses(kind, name).into_iter().map(|u| (u.kind, u.name, u.via)).collect::<Vec<_>>();
    let text = |kind: &str, name: &str, via: Option<&str>| (kind.to_string(), name.to_string(), via.map(str::to_string));
    assert_eq!(uses("picture", "sign"), [text("layout", "page", Some("button")), text("drawable", "button", None)]);
    // title → alias → style Title → page, and title → sign → button → page.
    let title = uses("color", "title");
    assert_eq!((title[0].0.as_str(), title[0].1.as_str()), ("layout", "page"));
    assert!(title[0].2.is_some() && title.contains(&text("style", "Title", Some("alias"))));
    assert!(title.contains(&text("color", "states", None)) && title.contains(&text("drawable", "sign", None)), "{title:?}");
    assert!(uses("size", "round").contains(&text("dimen", "same_round", None)));
    assert!(uses("color", "nothing").is_empty());
}

#[test]
fn reads_a_folder_an_app_was_unpacked_into() {
    let folder = tempfile::tempdir().unwrap();
    let app = folder.path().join("Settings");
    let write = |path: &str, data: &[u8]| {
        let path = app.join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, data).unwrap();
    };
    write("AndroidManifest.xml", br#"<?xml version="1.0"?><manifest package="com.android.settings"><application android:label="@string/app"/></manifest>"#);
    write("res/values/strings.xml", br#"<resources><string name="app">Settings</string></resources>"#);
    write("res/values-ru/strings.xml", "<resources><string name=\"app\">Настройки</string></resources>".as_bytes());
    write("res/values/colors.xml", br##"<resources><!-- x --><color name="alias">@color/title</color><color name="title">#123</color><color name="white">@android:color/white</color></resources>"##);
    write("res/values-night/colors.xml", br##"<resources><color name="title">#ffeeeeee</color></resources>"##);
    write("res/values/dimens.xml", br#"<resources><dimen name="round">12.5dip</dimen><item type="dimen" name="share">50%</item><dimen name="gap">@dimen/round</dimen></resources>"#);
    write("res/drawable-xxhdpi/photo.png", &png(30, [9, 9, 9, 255]));
    write("res/drawable-night-xxhdpi/photo.png", &png(31, [9, 9, 9, 255]));
    write("res/drawable/sign.xml", br##"<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="8.0dip" android:height="4dp" android:viewportWidth="8.0" android:viewportHeight="4.0"><path android:fillColor="@color/title" android:pathData="M0,0h8v4h-8z"/></vector>"##);
    write("res/layout/page.xml", br#"<FrameLayout xmlns:android="x"><ImageView android:src="@drawable/sign" android:text="&lt;"/></FrameLayout>"#);
    write("smali/a/b.smali", b"x");

    let found = find(folder.path()).unwrap();
    assert_eq!(found.iter().map(|f| f.package.as_str()).collect::<Vec<_>>(), ["com.android.settings"]);
    let stock = Stock::open(Path::new(&found[0].path)).unwrap();
    assert_eq!((stock.name(), stock.package(), stock.folder), ("Settings", "com.android.settings", true));
    let list = stock.list();
    let shades: Vec<_> = list.colors.iter().map(|c| (c.name.as_str(), c.light.value.as_deref().unwrap(), c.night.as_ref().map(|n| n.value.as_deref().unwrap()))).collect();
    assert_eq!(shades, [("alias", "#ff112233", Some("#ffeeeeee")), ("title", "#ff112233", Some("#ffeeeeee")), ("white", "#ffffffff", None)]);
    assert_eq!(list.sizes.iter().map(|s| (s.name.as_str(), s.value.as_str())).collect::<Vec<_>>(), [("gap", "12.5dp"), ("round", "12.5dp")]);
    assert_eq!(size(&stock.show("photo", true).unwrap().data), (31, 31));
    assert_eq!(size(&stock.take("sign", false).unwrap().data), (24, 12));
    assert_eq!(stock.uses("picture", "sign")[0].name, "page");
}

#[test]
fn reads_a_folder_laid_out_like_a_theme() {
    let folder = tempfile::tempdir().unwrap();
    let app = folder.path().join("com.miui.home");
    fs::create_dir_all(app.join("nightmode/res/drawable-xxhdpi")).unwrap();
    fs::write(app.join("theme_values.xml"), "\u{feff}<MIUI_Theme_Values><color name=\"icon_title_text\">#ffffff</color></MIUI_Theme_Values>").unwrap();
    fs::write(app.join("nightmode/theme_values.xml"), "<MIUI_Theme_Values><color name=\"icon_title_text\">#80000000</color></MIUI_Theme_Values>").unwrap();
    fs::write(app.join("nightmode/res/drawable-xxhdpi/a.png"), png(3, [0; 4])).unwrap();
    let stock = Stock::open(&app).unwrap();
    assert_eq!(stock.package(), "com.miui.home");
    let list = stock.list();
    assert_eq!(list.colors[0].night.as_ref().unwrap().value.as_deref(), Some("#80000000"));
    assert!(list.pictures[0].night);
}

#[test]
fn turns_away_what_is_not_an_app() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("x.apk");
    for data in [b"hello".to_vec(), zipped(&[("a.txt", vec![1])]).into_inner(), zipped(&[("AndroidManifest.xml", manifest("../../evil"))]).into_inner(), zipped(&[("AndroidManifest.xml", manifest("com.empty"))]).into_inner()] {
        fs::write(&path, data).unwrap();
        assert!(Stock::open(&path).is_err());
    }
    assert!(Stock::open(folder.path()).is_err(), "a folder without an app in it");
    assert!(find(&folder.path().join("gone")).is_err());
    // Two copies of an app: the whole one, not a part of it.
    sample(folder.path());
    fs::write(folder.path().join("part.apk"), zipped(&[("AndroidManifest.xml", manifest("com.android.settings"))]).into_inner()).unwrap();
    let found: Vec<_> = find(folder.path()).unwrap().into_iter().map(|f| (f.package, f.file)).collect();
    assert_eq!(found, [("com.android.settings".to_string(), "Settings.apk".to_string()), ("com.empty".into(), "x.apk".into())]);
}

/// Reads real apps and reports how long it takes and what cannot be drawn:
/// `MTS_STOCK=<folder of .apk files> cargo test --release resources::tests::real -- --ignored --nocapture`
#[test]
#[ignore]
fn real_apps() {
    let Ok(folder) = std::env::var("MTS_STOCK") else { return };
    for found in find(Path::new(&folder)).unwrap() {
        let start = std::time::Instant::now();
        let stock = Stock::open(Path::new(&found.path)).unwrap();
        let opened = start.elapsed();
        let list = stock.list();
        let listed = start.elapsed() - opened;
        let start = std::time::Instant::now();
        let uses = stock.uses("color", &list.colors[0].name).len();
        let used = start.elapsed();
        println!("{} ({} {}): {} colours, {} sizes, {} pictures; opened in {opened:?}, listed in {listed:?}, uses in {used:?} ({uses})", stock.name(), stock.package(), stock.version(), list.colors.len(), list.sizes.len(), list.pictures.len());
        let unknown = list.colors.iter().filter(|c| c.light.value.is_none()).map(|c| c.name.as_str()).collect::<Vec<_>>();
        println!("  {} colours without a value: {:?}", unknown.len(), &unknown[..unknown.len().min(6)]);
        let start = std::time::Instant::now();
        let blank: Vec<&str> = list.pictures.iter().filter(|p| stock.show(&p.name, false).is_none()).map(|p| p.name.as_str()).collect();
        println!("  {} pictures not drawn: {:?}, {:?}", blank.len(), &blank[..blank.len().min(12)], start.elapsed());
        let taken = list.pictures.iter().filter(|p| stock.take(&p.name, true).is_some()).count();
        println!("  {taken} can be copied");
    }
}
