//! Reading and editing `description.xml`.
//!
//! Edits are applied by streaming the original XML and only replacing the
//! text of the targeted direct children of the root element. Declarations,
//! comments, whitespace, attributes, unknown elements and their order are
//! kept as they were.

use crate::error::{AppError, AppResult};
use quick_xml::escape::escape;
use quick_xml::events::{BytesEnd, BytesStart, BytesText, Event};
use quick_xml::{Reader, Writer};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::ops::Range;

pub const DESCRIPTION_PATH: &str = "description.xml";
pub const ROOT_NAME: &str = "MIUI-Theme";
/// Root used by current Theme Manager / HyperOS packages.
pub const ROOT_NAME_CURRENT: &str = "theme";

pub fn is_known_root(root: &str) -> bool {
    root == ROOT_NAME || root == ROOT_NAME_CURRENT
}

/// Fields the editor knows about, in the order they are created when
/// missing. Other simple fields are still listed and editable.
pub const KNOWN_FIELDS: &[(&str, &str)] = &[
    ("title", "Title"),
    ("designer", "Designer"),
    ("author", "Author"),
    ("version", "Version"),
    ("uiVersion", "UI version"),
    ("miuiAdapterVersion", "Adapter version"),
    ("description", "Description"),
    ("keywords", "Keywords"),
];

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MetadataField {
    pub name: String,
    pub value: String,
    /// `xml:lang` or similar attributes make a field a localized variant; the
    /// editor shows them but only edits plain fields.
    pub attributes: Vec<(String, String)>,
    /// Field contains child elements and is not editable as plain text.
    pub complex: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MetadataView {
    pub exists: bool,
    pub root: String,
    pub fields: Vec<MetadataField>,
    /// Titles, names and descriptions given per language.
    pub localized: Vec<LocalizedText>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct FieldUpdate {
    pub name: String,
    pub value: String,
}

/// What Xiaomi's theme editor declares for HyperOS 3. The station refuses a
/// HyperOS 3 upload whose description.xml lacks the editor version or keeps
/// the `<theme>` root.
pub const EDITOR_VERSION: &str = "2.0.8";
pub const MODULE_VERSION: &str = "com.android.contacts:0.0.2;com.android.mms:0.0.2;com.android.settings:0.0.2;com.android.systemui:0.0.2;com.miui.home:0.0.2;com.miui.notification:0.0.2;com.miui.securitycenter:0.0.2;framework-res:0.0.2;";

pub fn default_description_xml(title: &str) -> String {
    format!(
        "<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<{ROOT_NAME}>\n<title>{}</title>\n<designer></designer>\n<author></author>\n<version>1.0</version>\n<uiVersion>17</uiVersion>\n<editorVersion>{EDITOR_VERSION}</editorVersion>\n<resourceType>theme</resourceType>\n<moduleVersion>{MODULE_VERSION}</moduleVersion>\n<miuiAdapterVersion>3.3</miuiAdapterVersion>\n<description></description>\n</{ROOT_NAME}>\n",
        escape(title)
    )
}

/// Renames the root element, keeping everything else byte for byte.
pub fn set_root(xml: &str, root: &str) -> AppResult<String> {
    if !is_known_root(root) {
        return Err(AppError::invalid(format!("`{root}` is not a theme details root.")));
    }
    check_well_formed(xml).map_err(|e| AppError::invalid(format!("description.xml is not valid XML: {e}")))?;
    let (body, had_bom) = strip_bom(xml);
    let mut reader = Reader::from_str(body);
    let mut depth = 0usize;
    // Byte offsets of the old name in the start tag and, unless it is `<root/>`, the end tag.
    let mut start: Option<usize> = None;
    let mut end: Option<usize> = None;
    let mut old = String::new();
    loop {
        let from = reader.buffer_position() as usize;
        match reader.read_event().map_err(|e| AppError::invalid(e.to_string()))? {
            Event::Start(tag) => {
                if depth == 0 {
                    old = name_of(&tag);
                    start = Some(from + 1);
                }
                depth += 1;
            }
            Event::Empty(tag) if depth == 0 => {
                old = name_of(&tag);
                start = Some(from + 1);
                break;
            }
            Event::End(_) => {
                depth -= 1;
                if depth == 0 {
                    end = Some(from + 2);
                    break;
                }
            }
            Event::Eof => break,
            _ => {}
        }
    }
    let Some(start) = start else {
        return Err(AppError::invalid("description.xml has no root element."));
    };
    if old == root {
        return Ok(xml.to_string());
    }
    let mut out = body.to_string();
    if let Some(end) = end {
        out.replace_range(end..end + old.len(), root);
    }
    out.replace_range(start..start + old.len(), root);
    if had_bom {
        out.insert(0, '\u{feff}');
    }
    check_well_formed(&out).map_err(|e| AppError::new("xml", format!("Internal error rewriting XML: {e}")))?;
    Ok(out)
}

pub fn default_plugin_config_xml() -> String {
    "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<PluginConfig>\n</PluginConfig>\n".to_string()
}

/// Theme details that can be given per language, as `<group><item locale="en_US">…`.
/// Themes made with Xiaomi's editor keep the texts phones show here; the plain field
/// next to them is a copy, or empty.
pub const LOCALIZED: &[(&str, &str)] = &[("titles", "title"), ("designers", "designer"), ("authors", "author"), ("descriptions", "description")];

/// The languages looked at first when one text stands for the whole theme.
const SHOWN_LOCALES: &[&str] = &["en_US", "en"];

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LocalizedText {
    /// The plain field it translates: `title`, `designer`, `author` or `description`.
    pub field: String,
    pub locale: String,
    pub value: String,
}

/// One `<title locale="…">` and where it sits in the document.
struct LocalizedItem {
    field: &'static str,
    locale: String,
    value: String,
    span: Range<usize>,
    /// Between the tags; empty for `<title locale="…"/>`.
    inner: Range<usize>,
    /// Written as `<title …/>`.
    closed: bool,
}

/// A `<titles>` element.
struct LocalizedGroup {
    field: &'static str,
    span: Range<usize>,
    /// Start of `</titles>`; `None` for `<titles/>`.
    close: Option<usize>,
}

#[derive(Default)]
struct LocalizedMap {
    items: Vec<LocalizedItem>,
    groups: Vec<LocalizedGroup>,
    /// Start of the root's closing tag.
    root_close: Option<usize>,
}

/// Finds the localized texts of a well-formed document (without a byte order mark).
fn map_localized(xml: &str) -> LocalizedMap {
    let mut reader = Reader::from_str(xml);
    let mut map = LocalizedMap::default();
    let mut depth = 0usize;
    let mut group: Option<LocalizedGroup> = None;
    let mut item: Option<LocalizedItem> = None;
    let locale_of = |start: &BytesStart| {
        attributes_of(start).into_iter().find(|(k, _)| k == "locale" || k == "xml:lang").map(|(_, v)| v.trim().to_string()).unwrap_or_default()
    };
    loop {
        let from = reader.buffer_position() as usize;
        let Ok(event) = reader.read_event() else { break };
        let to = reader.buffer_position() as usize;
        match event {
            Event::Start(start) => {
                depth += 1;
                let name = name_of(&start);
                if depth == 2 {
                    group = LOCALIZED.iter().find(|(g, _)| *g == name).map(|(_, field)| LocalizedGroup { field, span: from..to, close: None });
                } else if let (3, Some(g)) = (depth, &group) {
                    if g.field == name {
                        item = Some(LocalizedItem { field: g.field, locale: locale_of(&start), value: String::new(), span: from..to, inner: to..to, closed: false });
                    }
                }
            }
            Event::Empty(start) => {
                let name = name_of(&start);
                if depth == 1 {
                    if let Some((_, field)) = LOCALIZED.iter().find(|(g, _)| *g == name) {
                        map.groups.push(LocalizedGroup { field, span: from..to, close: None });
                    }
                } else if let (2, Some(g)) = (depth, &group) {
                    if g.field == name {
                        map.items.push(LocalizedItem { field: g.field, locale: locale_of(&start), value: String::new(), span: from..to, inner: to..to, closed: true });
                    }
                }
            }
            Event::Text(text) => {
                if let Some(item) = item.as_mut() {
                    item.value.push_str(&text.xml10_content());
                }
            }
            Event::CData(data) => {
                if let Some(item) = item.as_mut() {
                    let data: &str = &data;
                    item.value.push_str(data);
                }
            }
            Event::GeneralRef(reference) => {
                if let Some(item) = item.as_mut() {
                    let name: &str = &reference;
                    let entity = format!("&{name};");
                    item.value.push_str(&quick_xml::escape::unescape(&entity).map(|v| v.into_owned()).unwrap_or(entity));
                }
            }
            Event::End(_) => {
                match depth {
                    1 => map.root_close = Some(from),
                    2 => {
                        if let Some(mut g) = group.take() {
                            g.span.end = to;
                            g.close = Some(from);
                            map.groups.push(g);
                        }
                    }
                    3 => {
                        if let Some(mut i) = item.take() {
                            i.inner.end = from;
                            i.span.end = to;
                            i.value = i.value.trim().to_string();
                            map.items.push(i);
                        }
                    }
                    _ => {}
                }
                depth = depth.saturating_sub(1);
            }
            Event::Eof => break,
            _ => {}
        }
    }
    map
}

/// Every localized title, designer, author and description, in document order.
pub fn localized(xml: &str) -> Vec<LocalizedText> {
    map_localized(strip_bom(xml).0)
        .items
        .into_iter()
        .map(|i| LocalizedText { field: i.field.to_string(), locale: i.locale, value: i.value })
        .collect()
}

/// Text of a localized field, trying `locales` in order; a locale prefix (`en`) also
/// matches `en_US`.
fn pick_locale<'a>(texts: &'a [LocalizedText], field: &str, locales: &[&str]) -> Option<&'a str> {
    let filled = || texts.iter().filter(|t| t.field == field && !t.value.is_empty());
    locales.iter().find_map(|wanted| {
        filled()
            .find(|t| t.locale.eq_ignore_ascii_case(wanted))
            .or_else(|| filled().find(|t| t.locale.to_ascii_lowercase().starts_with(&wanted.to_ascii_lowercase())))
            .map(|t| t.value.as_str())
    })
}

/// What an English phone shows for a field: its English text, else the plain one, else
/// whichever language the theme has.
pub fn shown_text(xml: &str, field: &str) -> Option<String> {
    let texts = localized(xml);
    if let Some(text) = pick_locale(&texts, field, SHOWN_LOCALES) {
        return Some(text.to_string());
    }
    parse(Some(xml))
        .fields
        .iter()
        .find(|f| f.name == field && f.attributes.is_empty())
        .map(|f| f.value.trim().to_string())
        .filter(|v| !v.is_empty())
        .or_else(|| texts.iter().find(|t| t.field == field && !t.value.is_empty()).map(|t| t.value.clone()))
}

/// Everyone the theme names as its designer or author, in any language.
pub fn makers(xml: &str) -> Vec<String> {
    let mut names: Vec<String> = parse(Some(xml)).fields.iter().filter(|f| f.name == "designer" || f.name == "author").map(|f| f.value.trim().to_string()).collect();
    names.extend(localized(xml).into_iter().filter(|t| t.field == "designer" || t.field == "author").map(|t| t.value));
    names.retain(|n| !n.is_empty());
    names.sort();
    names.dedup();
    names
}

#[derive(Debug, Clone, Deserialize)]
pub struct LocalizedUpdate {
    pub field: String,
    pub locale: String,
    /// Empty removes the text, so phones in that language use the plain field.
    pub value: String,
}

/// `en_US`, `zh_CN`, `sr_Latn_RS`, `en`: what `locale` attributes hold.
fn is_locale(text: &str) -> bool {
    let mut parts = text.split('_');
    parts.next().is_some_and(|l| (2..=3).contains(&l.len()) && l.chars().all(|c| c.is_ascii_lowercase()))
        && parts.all(|p| (2..=8).contains(&p.len()) && p.chars().all(|c| c.is_ascii_alphanumeric()))
}

/// Sets or removes localized texts. Everything else in the document stays as it was, byte
/// for byte; missing groups are added before the end of the root element.
pub fn update_localized(xml: &str, updates: &[LocalizedUpdate]) -> AppResult<String> {
    check_well_formed(xml).map_err(|e| AppError::invalid(format!("description.xml is not valid XML: {e}")))?;
    let (body, had_bom) = strip_bom(xml);
    let mut out = body.to_string();
    for change in updates {
        let Some((group_name, field)) = LOCALIZED.iter().find(|(_, f)| *f == change.field) else {
            return Err(AppError::invalid(format!("`{}` has no version per language.", change.field)));
        };
        if !is_locale(&change.locale) {
            return Err(AppError::invalid(format!("`{}` is not a language such as en_US.", change.locale)));
        }
        let value = change.value.trim();
        let map = map_localized(&out);
        let newline = if out.contains("\r\n") { "\r\n" } else { "\n" };
        let existing: Vec<&LocalizedItem> = map.items.iter().filter(|i| i.field == *field && i.locale.eq_ignore_ascii_case(&change.locale)).collect();
        let element = format!("<{field} locale=\"{}\">{}</{field}>", change.locale, escape(value));
        if value.is_empty() {
            for item in existing.iter().rev() {
                // The line break in front goes with it.
                let line = out[..item.span.start].trim_end().len();
                out.replace_range(line..item.span.end, "");
            }
            // An empty group says nothing.
            let map = map_localized(&out);
            if let Some(group) = map.groups.iter().find(|g| g.field == *field && g.close.is_none_or(|c| out[..c].trim_end().ends_with(&format!("<{group_name}>")))) {
                if !map.items.iter().any(|i| i.field == *field) && !existing.is_empty() {
                    let line = out[..group.span.start].trim_end().len();
                    out.replace_range(line..group.span.end, "");
                }
            }
        } else if let Some(item) = existing.first() {
            if item.value == value {
                continue;
            }
            if item.closed {
                out.replace_range(item.span.clone(), &element);
            } else {
                out.replace_range(item.inner.clone(), &escape(value));
            }
        } else if let Some(group) = map.groups.iter().find(|g| g.field == *field) {
            match group.close {
                Some(close) => {
                    let at = out[..close].trim_end().len();
                    let tail = if at == close { newline } else { "" };
                    out.insert_str(at, &format!("{newline}{element}{tail}"));
                }
                None => out.replace_range(group.span.clone(), &format!("<{group_name}>{newline}{element}{newline}</{group_name}>")),
            }
        } else {
            let Some(close) = map.root_close else {
                return Err(AppError::invalid("description.xml has an empty root element. Fill in the title first."));
            };
            let at = out[..close].trim_end().len();
            let tail = if at == close { newline } else { "" };
            out.insert_str(at, &format!("{newline}<{group_name}>{newline}{element}{newline}</{group_name}>{tail}"));
        }
    }
    if had_bom {
        out.insert(0, '\u{feff}');
    }
    check_well_formed(&out).map_err(|e| AppError::new("xml", format!("Internal error rewriting XML: {e}")))?;
    Ok(out)
}

/// The localized texts that were copies of a plain field about to change, so they change
/// with it. Without this a renamed theme keeps its old name on every phone whose language
/// it lists.
pub fn copies_to_update(xml: &str, updates: &[FieldUpdate]) -> Vec<LocalizedUpdate> {
    let view = parse(Some(xml));
    let texts = localized(xml);
    let mut out = Vec::new();
    for change in updates {
        let Some(before) = view.fields.iter().find(|f| f.name == change.name && f.attributes.is_empty() && !f.complex).map(|f| f.value.trim()) else { continue };
        if before.is_empty() || before == change.value.trim() {
            continue;
        }
        out.extend(
            texts
                .iter()
                .filter(|t| t.field == change.name && t.value == before && is_locale(&t.locale))
                .map(|t| LocalizedUpdate { field: t.field.clone(), locale: t.locale.clone(), value: change.value.clone() }),
        );
    }
    out
}

fn strip_bom(xml: &str) -> (&str, bool) {
    match xml.strip_prefix('\u{feff}') {
        Some(rest) => (rest, true),
        None => (xml, false),
    }
}

fn name_of(start: &BytesStart) -> String {
    let qname = start.name();
    let name: &str = qname.as_ref();
    name.to_string()
}

#[allow(deprecated)]
fn attributes_of(start: &BytesStart) -> Vec<(String, String)> {
    start
        .attributes()
        .flatten()
        .map(|a| {
            let key: &str = a.key.as_ref();
            (
                key.to_string(),
                a.unescape_value()
                    .map(|v| v.into_owned())
                    .unwrap_or_default(),
            )
        })
        .collect()
}

/// Check that an XML document is well formed. Returns the first error with
/// its byte position.
pub fn check_well_formed(xml: &str) -> Result<(), String> {
    let (xml, _) = strip_bom(xml);
    let mut reader = Reader::from_str(xml);
    reader.config_mut().check_end_names = true;
    let mut depth: i32 = 0;
    let mut roots = 0;
    loop {
        match reader.read_event() {
            Ok(Event::Start(_)) => {
                if depth == 0 {
                    roots += 1;
                }
                depth += 1;
            }
            Ok(Event::Empty(_)) => {
                if depth == 0 {
                    roots += 1;
                }
            }
            Ok(Event::End(_)) => depth -= 1,
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(error) => {
                return Err(format!("{error} (at byte {})", reader.error_position()));
            }
        }
    }
    if depth != 0 {
        return Err("The document ends before all elements are closed.".into());
    }
    if roots == 0 {
        return Err("The document has no root element.".into());
    }
    if roots > 1 {
        return Err("The document has more than one root element.".into());
    }
    Ok(())
}

pub fn parse(xml: Option<&str>) -> MetadataView {
    let Some(xml) = xml else {
        return MetadataView {
            exists: false,
            root: String::new(),
            fields: Vec::new(),
            localized: Vec::new(),
            error: None,
        };
    };
    if let Err(error) = check_well_formed(xml) {
        return MetadataView {
            exists: true,
            root: String::new(),
            fields: Vec::new(),
            localized: Vec::new(),
            error: Some(error),
        };
    }
    let (xml, _) = strip_bom(xml);
    let mut reader = Reader::from_str(xml);
    let mut depth = 0usize;
    let mut root = String::new();
    let mut fields = Vec::new();
    let mut current: Option<MetadataField> = None;
    loop {
        match reader.read_event() {
            Ok(Event::Start(start)) => {
                depth += 1;
                if depth == 1 {
                    root = name_of(&start);
                } else if depth == 2 {
                    current = Some(MetadataField {
                        name: name_of(&start),
                        value: String::new(),
                        attributes: attributes_of(&start),
                        complex: false,
                    });
                } else if let Some(field) = current.as_mut() {
                    field.complex = true;
                }
            }
            Ok(Event::Empty(start)) => {
                if depth == 0 {
                    root = name_of(&start);
                } else if depth == 1 {
                    fields.push(MetadataField {
                        name: name_of(&start),
                        value: String::new(),
                        attributes: attributes_of(&start),
                        complex: false,
                    });
                } else if let Some(field) = current.as_mut() {
                    field.complex = true;
                }
            }
            Ok(Event::Text(text)) => {
                if depth == 2 {
                    if let Some(field) = current.as_mut() {
                        field.value.push_str(&text.xml10_content());
                    }
                }
            }
            Ok(Event::GeneralRef(reference)) => {
                if depth == 2 {
                    if let Some(field) = current.as_mut() {
                        let name: &str = &reference;
                        let entity = format!("&{name};");
                        field.value.push_str(
                            &quick_xml::escape::unescape(&entity)
                                .map(|v| v.into_owned())
                                .unwrap_or(entity),
                        );
                    }
                }
            }
            Ok(Event::CData(data)) => {
                if depth == 2 {
                    if let Some(field) = current.as_mut() {
                        let data: &str = &data;
                        field.value.push_str(data);
                    }
                }
            }
            Ok(Event::End(_)) => {
                if depth == 2 {
                    if let Some(mut field) = current.take() {
                        field.value = field.value.trim().to_string();
                        fields.push(field);
                    }
                }
                depth = depth.saturating_sub(1);
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(error) => {
                return MetadataView {
                    exists: true,
                    root,
                    fields,
                    localized: Vec::new(),
                    error: Some(error.to_string()),
                };
            }
        }
    }
    MetadataView {
        exists: true,
        root,
        fields,
        localized: localized(xml),
        error: None,
    }
}

/// Apply plain-text updates to direct children of the root element. Fields
/// that do not exist are appended before the root's closing tag, using the
/// indentation of the existing children.
pub fn update(xml: Option<&str>, updates: &[FieldUpdate]) -> AppResult<String> {
    for update in updates {
        if update.name.is_empty()
            || !update
                .name
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.')
            || update
                .name
                .chars()
                .next()
                .is_some_and(|c| c.is_ascii_digit())
        {
            return Err(AppError::invalid(format!(
                "`{}` is not a valid field name.",
                update.name
            )));
        }
    }
    let owned_default;
    let source = match xml {
        Some(xml) => xml,
        None => {
            owned_default = default_description_xml("My Theme");
            &owned_default
        }
    };
    check_well_formed(source)
        .map_err(|e| AppError::invalid(format!("description.xml is not valid XML: {e}")))?;
    let (body, had_bom) = strip_bom(source);
    let mut pending: BTreeMap<&str, &str> = updates
        .iter()
        .map(|u| (u.name.as_str(), u.value.as_str()))
        .collect();
    let order: Vec<&str> = updates.iter().map(|u| u.name.as_str()).collect();

    let mut reader = Reader::from_str(body);
    let mut writer = Writer::new(Vec::new());
    let mut depth = 0usize;
    // Set while the text of a replaced field is being skipped.
    let mut skipping = false;
    // Whitespace that precedes child elements (indentation style).
    let mut indent = String::from(
        "
",
    );
    // Whitespace written at depth 1 since the last child element boundary.
    let mut trailing_ws = String::new();

    let write_err = |e: std::io::Error| AppError::new("xml", e.to_string());
    loop {
        let event = reader
            .read_event()
            .map_err(|e| AppError::invalid(e.to_string()))?;
        if skipping {
            match &event {
                Event::Start(_) => depth += 1,
                Event::End(_) => {
                    if depth == 2 {
                        skipping = false;
                        writer.write_event(event.clone()).map_err(write_err)?;
                        trailing_ws.clear();
                    }
                    depth -= 1;
                }
                Event::Eof => break,
                _ => {}
            }
            continue;
        }
        match event {
            Event::Start(start) => {
                depth += 1;
                if depth == 2 {
                    if !trailing_ws.is_empty() {
                        indent = trailing_ws.clone();
                    }
                    trailing_ws.clear();
                    let name = name_of(&start);
                    if attributes_of(&start).is_empty() {
                        if let Some(value) = pending.remove(name.as_str()) {
                            writer
                                .write_event(Event::Start(start.clone()))
                                .map_err(write_err)?;
                            writer
                                .write_event(Event::Text(BytesText::new(value)))
                                .map_err(write_err)?;
                            skipping = true;
                            continue;
                        }
                    }
                }
                writer.write_event(Event::Start(start)).map_err(write_err)?;
            }
            Event::Empty(start) => {
                if depth == 1 {
                    if !trailing_ws.is_empty() {
                        indent = trailing_ws.clone();
                    }
                    trailing_ws.clear();
                    let name = name_of(&start);
                    if attributes_of(&start).is_empty() {
                        if let Some(value) = pending.remove(name.as_str()) {
                            writer
                                .write_event(Event::Start(start.to_owned()))
                                .map_err(write_err)?;
                            writer
                                .write_event(Event::Text(BytesText::new(value)))
                                .map_err(write_err)?;
                            writer
                                .write_event(Event::End(BytesEnd::new(name)))
                                .map_err(write_err)?;
                            continue;
                        }
                    }
                }
                writer.write_event(Event::Empty(start)).map_err(write_err)?;
            }
            Event::Text(text) => {
                if depth == 1 {
                    let raw: String = text.to_string();
                    if raw.trim().is_empty() {
                        trailing_ws.push_str(&raw);
                    } else {
                        trailing_ws.clear();
                    }
                }
                writer.write_event(Event::Text(text)).map_err(write_err)?;
            }
            Event::End(end) => {
                if depth == 1 && !pending.is_empty() {
                    // Append missing fields before `</root>`, matching the
                    // indentation of existing children.
                    let child_tail = indent.rsplit('\n').next().unwrap_or("").to_string();
                    let wrote_newline = trailing_ws.contains('\n');
                    let closing_tail = trailing_ws.rsplit('\n').next().unwrap_or("").to_string();
                    let mut first = true;
                    for name in &order {
                        if let Some(value) = pending.remove(name) {
                            let lead = if !wrote_newline {
                                String::new()
                            } else if first {
                                child_tail
                                    .strip_prefix(closing_tail.as_str())
                                    .unwrap_or(&child_tail)
                                    .to_string()
                            } else {
                                format!("\n{child_tail}")
                            };
                            first = false;
                            if !lead.is_empty() {
                                writer
                                    .write_event(Event::Text(BytesText::from_escaped(
                                        lead.as_str(),
                                    )))
                                    .map_err(write_err)?;
                            }
                            writer
                                .write_event(Event::Start(BytesStart::new(*name)))
                                .map_err(write_err)?;
                            writer
                                .write_event(Event::Text(BytesText::new(value)))
                                .map_err(write_err)?;
                            writer
                                .write_event(Event::End(BytesEnd::new(*name)))
                                .map_err(write_err)?;
                        }
                    }
                    if wrote_newline {
                        let closing = format!("\n{closing_tail}");
                        writer
                            .write_event(Event::Text(BytesText::from_escaped(closing.as_str())))
                            .map_err(write_err)?;
                    }
                }
                if depth == 2 {
                    trailing_ws.clear();
                }
                depth = depth.saturating_sub(1);
                writer.write_event(Event::End(end)).map_err(write_err)?;
            }
            Event::Eof => break,
            other => {
                if depth == 1 {
                    trailing_ws.clear();
                }
                writer.write_event(other).map_err(write_err)?;
            }
        }
    }
    let mut output =
        String::from_utf8(writer.into_inner()).map_err(|e| AppError::new("xml", e.to_string()))?;
    if had_bom {
        output.insert(0, '\u{feff}');
    }
    check_well_formed(&output)
        .map_err(|e| AppError::new("xml", format!("Internal error rewriting XML: {e}")))?;
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn current_format_root_and_localized_titles() {
        let xml = "<?xml version=\"1.0\"?>
<theme>
<title><![CDATA[7]]></title>
<titles>
<title locale=\"zh_CN\"><![CDATA[七]]></title>
<title locale=\"en_US\"><![CDATA[Glass Flower]]></title>
</titles>
</theme>";
        let view = parse(Some(xml));
        assert!(is_known_root(&view.root));
        assert_eq!(view.fields.iter().find(|f| f.name == "title").unwrap().value, "7");
        assert_eq!(shown_text(xml, "title").as_deref(), Some("Glass Flower"));
        assert_eq!(pick_locale(&view.localized, "title", &["en"]), Some("Glass Flower"));
        assert_eq!(pick_locale(&view.localized, "title", &["fr_FR"]), None);
        assert!(!is_known_root("resources"));
    }

    /// The way Xiaomi's editor writes the file: plain copies, an empty description, CDATA.
    const EDITOR: &str = "<?xml version=\"1.0\" encoding=\"utf-8\" standalone=\"no\"?>
<theme>
<version><![CDATA[1.0]]></version>
<author>Mem</author>
<designer>Mem</designer>
<title>Blue Flowers</title>
<description/>
<designers>
<designer locale=\"en_US\"><![CDATA[moscreen]]></designer>
</designers>
<titles>
<title locale=\"en_US\"><![CDATA[Blue Flowers]]></title>
<title locale=\"zh_CN\"><![CDATA[蓝花]]></title>
</titles>
<descriptions>
<description locale=\"en_US\"><![CDATA[Slide up to unlock.]]></description>
</descriptions>
<miuiAdapterVersion>3.1</miuiAdapterVersion>
</theme>
";

    fn set(field: &str, locale: &str, value: &str) -> LocalizedUpdate {
        LocalizedUpdate { field: field.into(), locale: locale.into(), value: value.into() }
    }

    #[test]
    fn reads_what_phones_show() {
        assert_eq!(shown_text(EDITOR, "description").as_deref(), Some("Slide up to unlock."));
        assert_eq!(shown_text(EDITOR, "designer").as_deref(), Some("moscreen"));
        assert_eq!(shown_text(EDITOR, "author").as_deref(), Some("Mem"));
        assert_eq!(makers(EDITOR), ["Mem", "moscreen"]);
        let odd = "<theme><title>A</title><titles><title locale=\"en_US\">Rock &amp; Roll</title></titles></theme>";
        assert_eq!(shown_text(odd, "title").as_deref(), Some("Rock & Roll"));
        let foreign = "<theme><title/><titles><title locale=\"zh_CN\">花</title></titles></theme>";
        assert_eq!(shown_text(foreign, "title").as_deref(), Some("花"));
    }

    #[test]
    fn edits_one_language_and_nothing_else() {
        let out = update_localized(EDITOR, &[set("title", "zh_CN", "夜 & 花")]).unwrap();
        assert_eq!(out, EDITOR.replace("<![CDATA[蓝花]]>", "夜 &amp; 花"));
        assert_eq!(update_localized(EDITOR, &[set("title", "zh_CN", "蓝花")]).unwrap(), EDITOR);
        let added = update_localized(EDITOR, &[set("title", "ru_RU", "Синие цветы")]).unwrap();
        assert_eq!(added, EDITOR.replace("</titles>", "<title locale=\"ru_RU\">Синие цветы</title>\n</titles>"));
        let gone = update_localized(&added, &[set("title", "ru_RU", "")]).unwrap();
        assert_eq!(gone, EDITOR);
    }

    #[test]
    fn adds_and_drops_whole_groups() {
        let out = update_localized(EDITOR, &[set("author", "es_ES", "Mem")]).unwrap();
        assert_eq!(out, EDITOR.replace("\n</theme>", "\n<authors>\n<author locale=\"es_ES\">Mem</author>\n</authors>\n</theme>"));
        assert_eq!(update_localized(&out, &[set("author", "es_ES", " ")]).unwrap(), EDITOR);
        let short = "<theme><title>A</title><titles/></theme>";
        let out = update_localized(short, &[set("title", "de_DE", "B")]).unwrap();
        assert_eq!(out, "<theme><title>A</title><titles>\n<title locale=\"de_DE\">B</title>\n</titles></theme>");
        assert!(update_localized(short, &[set("version", "de_DE", "B")]).is_err());
        assert!(update_localized(short, &[set("title", "German\"", "B")]).is_err());
    }

    #[test]
    fn copies_follow_the_plain_field() {
        let rename = [FieldUpdate { name: "title".into(), value: "Night Garden".into() }, FieldUpdate { name: "designer".into(), value: "Me".into() }];
        let copies = copies_to_update(EDITOR, &rename);
        // The Chinese title and the other designer were not copies.
        assert_eq!(copies.iter().map(|c| (c.field.as_str(), c.locale.as_str())).collect::<Vec<_>>(), [("title", "en_US")]);
        let out = update_localized(&update(Some(EDITOR), &rename).unwrap(), &copies).unwrap();
        assert_eq!(shown_text(&out, "title").as_deref(), Some("Night Garden"));
        assert!(out.contains("蓝花"));
        assert!(copies_to_update(EDITOR, &[FieldUpdate { name: "title".into(), value: "Blue Flowers".into() }]).is_empty());
    }

    const SAMPLE: &str = "<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<MIUI-Theme>\n<!-- keep me -->\n<title>Old &amp; Gold</title>\n<designer>D</designer>\n<author/>\n<title xml:lang=\"zh_CN\">旧</title>\n<custom>x</custom>\n</MIUI-Theme>\n";

    fn value(view: &MetadataView, name: &str) -> Option<String> {
        view.fields
            .iter()
            .find(|f| f.name == name && f.attributes.is_empty())
            .map(|f| f.value.clone())
    }

    #[test]
    fn parses_fields() {
        let view = parse(Some(SAMPLE));
        assert!(view.error.is_none());
        assert_eq!(view.root, "MIUI-Theme");
        assert_eq!(value(&view, "title").as_deref(), Some("Old & Gold"));
        assert_eq!(value(&view, "author").as_deref(), Some(""));
        assert_eq!(view.fields.iter().filter(|f| f.name == "title").count(), 2);
    }

    #[test]
    fn updates_preserve_everything_else() {
        let updates = vec![
            FieldUpdate {
                name: "title".into(),
                value: "New <Theme>".into(),
            },
            FieldUpdate {
                name: "author".into(),
                value: "Me".into(),
            },
            FieldUpdate {
                name: "version".into(),
                value: "2.0".into(),
            },
        ];
        let out = update(Some(SAMPLE), &updates).unwrap();
        assert!(out.starts_with("<?xml version='1.0' encoding='utf-8' standalone='yes' ?>"));
        assert!(out.contains("<!-- keep me -->"));
        assert!(out.contains("<title>New &lt;Theme&gt;</title>"));
        assert!(out.contains("<title xml:lang=\"zh_CN\">旧</title>"));
        assert!(out.contains("<custom>x</custom>"));
        assert!(out.contains("<author>Me</author>"));
        assert!(
            out.contains("\n<version>2.0</version>\n</MIUI-Theme>"),
            "{out}"
        );
        let view = parse(Some(&out));
        assert_eq!(value(&view, "title").as_deref(), Some("New <Theme>"));
        assert_eq!(value(&view, "version").as_deref(), Some("2.0"));
    }

    #[test]
    fn update_is_noop_for_same_values() {
        let out = update(
            Some(SAMPLE),
            &[FieldUpdate {
                name: "designer".into(),
                value: "D".into(),
            }],
        )
        .unwrap();
        assert_eq!(out, SAMPLE);
    }

    #[test]
    fn keeps_indentation_style() {
        let xml = "<MIUI-Theme>\n  <title>A</title>\n</MIUI-Theme>";
        let out = update(
            Some(xml),
            &[FieldUpdate {
                name: "author".into(),
                value: "B".into(),
            }],
        )
        .unwrap();
        assert_eq!(
            out,
            "<MIUI-Theme>\n  <title>A</title>\n  <author>B</author>\n</MIUI-Theme>"
        );
    }

    #[test]
    fn rejects_bad_input() {
        assert!(update(Some("<a><b></a>"), &[]).is_err());
        assert!(update(
            Some(SAMPLE),
            &[FieldUpdate {
                name: "bad name".into(),
                value: "".into()
            }]
        )
        .is_err());
        assert!(check_well_formed("<a/><b/>").is_err());
        assert!(check_well_formed("<a>").is_err());
        assert!(check_well_formed("\u{feff}<a/>").is_ok());
    }

    #[test]
    fn renames_the_root_only() {
        let out = set_root(EDITOR, ROOT_NAME).unwrap();
        assert_eq!(out, EDITOR.replacen("<theme>", "<MIUI-Theme>", 1).replacen("</theme>", "</MIUI-Theme>", 1));
        assert_eq!(parse(Some(&out)).root, ROOT_NAME);
        assert_eq!(set_root(&out, ROOT_NAME).unwrap(), out);
        assert_eq!(set_root(&out, ROOT_NAME_CURRENT).unwrap(), EDITOR);
        assert_eq!(set_root("\u{feff}<theme/>", ROOT_NAME).unwrap(), "\u{feff}<MIUI-Theme/>");
        assert!(set_root(EDITOR, "resources").is_err());
    }

    #[test]
    fn default_reads_as_hyperos_3() {
        let view = parse(Some(&default_description_xml("T")));
        assert_eq!(view.root, ROOT_NAME);
        assert_eq!(value(&view, "uiVersion").as_deref(), Some("17"));
        assert_eq!(value(&view, "editorVersion").as_deref(), Some(EDITOR_VERSION));
        assert_eq!(value(&view, "moduleVersion").as_deref(), Some(MODULE_VERSION));
    }

    #[test]
    fn creates_default_when_missing() {
        let out = update(
            None,
            &[FieldUpdate {
                name: "title".into(),
                value: "T".into(),
            }],
        )
        .unwrap();
        assert_eq!(value(&parse(Some(&out)), "title").as_deref(), Some("T"));
    }
}
