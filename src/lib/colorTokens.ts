// The colours a theme sets (`<color>` entries in theme_values.xml), as light
// and dark pairs. A part keeps its dark mode values in a second file next to
// the first one, `nightmode/theme_values.xml`. In dark mode the phone reads
// only that file and shows HyperOS's own look for what is missing there (seen
// in its ThemeResources class and on a phone in dark mode).
// Everything here is text in, text out: the files keep their formatting,
// comments and other entries.
import { escapeAttr, insertLines, twinFile, valuesFile, withoutComments } from './themeValues';

export { twinFile, valuesFile };

export type Mode = 'light' | 'night';

/** One colour name in one theme_values.xml. */
export interface ColorEntry {
  file: string;
  part: string;
  mode: Mode;
  name: string;
  /** The `package` attribute, when the entry has one (`miui`, `android`). */
  pkg: string | null;
  /** As written, in Android order with alpha first: #AARRGGBB, #RRGGBB, #ARGB or #RGB. */
  value: string;
  /** Where the value stands in the file. Some files list a name twice; every copy is kept in step. */
  spans: [number, number][];
}

/** A colour with its light and dark value. */
export interface ColorRow {
  id: string;
  part: string;
  name: string;
  pkg: string | null;
  light?: ColorEntry;
  night?: ColorEntry;
  /** Dark mode uses this other name for the colour (`…_dark` for `…_light`); its `night` is the dark value. */
  dark?: ColorRow;
  /** The row this one is the `dark` of. It may have no value yet. */
  of?: string;
  /** A light file of the part, to tell where a row without any value belongs. */
  beside?: string;
}

/** Unsaved values by row id. */
export type ColorEdits = Record<string, { light?: string; night?: string }>;

const COLOR_RE = /<color\b([^>]*)>\s*(#[0-9a-fA-F]{3,8})\s*<\/color>/g;

/**
 * The name dark mode uses for a colour or picture. The controls all apps share
 * (`miuix_…`) switch from `…_light` to `…_dark`; other names stay as they are:
 * the launcher's `…_dark` ones, for one, are for dark wallpapers.
 */
export const darkName = (name: string) => (name.startsWith('miuix_') ? name.replace(/_light(?=_|$)/, '_dark') : name);

// ---------- values ----------

/** #rgb / #argb / #rrggbb / #aarrggbb → { rgb: '#rrggbb', alpha: 0..255 } */
export function parseColor(value: string): { rgb: string; alpha: number } | null {
  const m = /^#([0-9a-f]{3,8})$/i.exec(value.trim());
  if (!m) return null;
  let hex = m[1].toLowerCase();
  if (hex.length === 3 || hex.length === 4) hex = [...hex].map((c) => c + c).join('');
  if (hex.length === 6) return { rgb: `#${hex}`, alpha: 255 };
  if (hex.length === 8) return { rgb: `#${hex.slice(2)}`, alpha: parseInt(hex.slice(0, 2), 16) };
  return null;
}

export function composeColor(rgb: string, alpha: number): string {
  const a = Math.max(0, Math.min(255, Math.round(alpha)));
  return `#${a.toString(16).padStart(2, '0')}${rgb.slice(1)}`.toLowerCase();
}

/** Two spellings of the same colour (#fff and #FFFFFFFF). */
export function sameColor(a: string | undefined, b: string | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  const x = parseColor(a);
  const y = parseColor(b);
  return x && y ? x.rgb === y.rgb && x.alpha === y.alpha : a.toLowerCase() === b.toLowerCase();
}

const channels = (rgb: string) => [1, 3, 5].map((i) => parseInt(rgb.slice(i, i + 2), 16));

export function cssColor(value: string): string {
  const p = parseColor(value);
  if (!p) return 'transparent';
  const [r, g, b] = channels(p.rgb);
  return `rgba(${r}, ${g}, ${b}, ${(p.alpha / 255).toFixed(3)})`;
}

/** `top` painted over an opaque `under`, both in Android notation. */
export function flatten(top: string, under: string): string {
  const t = parseColor(top);
  const u = parseColor(under);
  if (!t || !u) return under;
  const a = t.alpha / 255;
  const lower = channels(u.rgb);
  const mix = channels(t.rgb).map((c, i) => Math.round(c * a + lower[i] * (1 - a)));
  return composeColor(`#${mix.map((c) => c.toString(16).padStart(2, '0')).join('')}`, 255);
}

function luminance(rgb: string): number {
  const [r, g, b] = channels(rgb).map((c) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast (1 to 21) of `text` on an opaque background; see-through text is flattened first. */
export function contrast(text: string, background: string): number {
  const fg = parseColor(flatten(text, background));
  const bg = parseColor(background);
  if (!fg || !bg) return 21;
  const [hi, lo] = [luminance(fg.rgb), luminance(bg.rgb)].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
}

/** Below this, text is hard to make out: WCAG's minimum for large text and controls. */
export const MIN_CONTRAST = 3;

// ---------- files ----------

const attr = (attrs: string, name: string) => new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attrs);

export function readColors(file: string, text: string): ColorEntry[] {
  const at = valuesFile(file);
  if (!at) return [];
  const byKey = new Map<string, ColorEntry>();
  for (const m of withoutComments(text).matchAll(COLOR_RE)) {
    const n = attr(m[1], 'name');
    const name = n && (n[1] ?? n[2]);
    if (!name) continue;
    const p = attr(m[1], 'package');
    const pkg = p ? (p[1] ?? p[2]) : null;
    const start = m.index + m[0].indexOf(m[2], m[0].indexOf('>'));
    const span: [number, number] = [start, start + m[2].length];
    const key = `${pkg ?? ''}:${name}`;
    const known = byKey.get(key);
    if (known) {
      known.spans.push(span);
      known.value = m[2];
    } else byKey.set(key, { file, ...at, name, pkg, value: m[2], spans: [span] });
  }
  return [...byKey.values()];
}

/** Every colour of the theme, light and dark values side by side, in file order. */
export function pairColors(texts: Record<string, string>): ColorRow[] {
  const rows = new Map<string, ColorRow>();
  const files = Object.keys(texts).sort((a, b) => Number(valuesFile(a)?.mode === 'night') - Number(valuesFile(b)?.mode === 'night'));
  for (const file of files) {
    for (const entry of readColors(file, texts[file])) {
      const id = rowId(entry.part, entry.name, entry.pkg);
      const row = rows.get(id) ?? { id, part: entry.part, name: entry.name, pkg: entry.pkg };
      row[entry.mode] = entry;
      rows.set(id, row);
    }
  }
  for (const row of [...rows.values()]) {
    const name = darkName(row.name);
    if (!row.light || name === row.name) continue;
    const id = rowId(row.part, name, row.pkg);
    const dark = rows.get(id) ?? { id, part: row.part, name, pkg: row.pkg, beside: row.light.file };
    dark.of = row.id;
    row.dark = dark;
    rows.set(id, dark);
  }
  return [...rows.values()];
}

export const rowId = (part: string, name: string, pkg: string | null) => `${part}\n${pkg ? `${pkg}:` : ''}${name}`;

export const valueOf = (row: ColorRow, mode: Mode, edits: ColorEdits): string | undefined => edits[row.id]?.[mode] ?? row[mode]?.value;

/** The row that holds a colour's dark value: itself, or its `…_dark` name. */
export const darkRow = (row: ColorRow): ColorRow => row.dark ?? row;

/** What dark mode shows for a colour, undefined when that is HyperOS's own look. */
export const nightOf = (row: ColorRow, edits: ColorEdits): string | undefined => valueOf(darkRow(row), 'night', edits);

/** Set a value, dropping the edit again when it is back to what the file says. */
export function withEdit(edits: ColorEdits, row: ColorRow, mode: Mode, value: string | undefined): ColorEdits {
  const mine = { ...edits[row.id] };
  if (value === undefined || sameColor(value, row[mode]?.value)) delete mine[mode];
  else mine[mode] = value;
  const next = { ...edits };
  if (mine.light === undefined && mine.night === undefined) delete next[row.id];
  else next[row.id] = mine;
  return next;
}

export const countEdits = (edits: ColorEdits) => Object.values(edits).reduce((n, e) => n + Number(e.light !== undefined) + Number(e.night !== undefined), 0);

const insertColors = (text: string, entries: { name: string; pkg: string | null; value: string }[]) =>
  insertLines(
    text,
    entries.map((e) => `<color name="${escapeAttr(e.name)}"${e.pkg ? ` package="${escapeAttr(e.pkg)}"` : ''}>${e.value}</color>`),
  );

/** The files to write for these edits, with everything else in them untouched. */
export function applyEdits(texts: Record<string, string>, rows: ColorRow[], edits: ColorEdits): Record<string, string> {
  const replace = new Map<string, { at: [number, number]; value: string }[]>();
  const insert = new Map<string, { name: string; pkg: string | null; value: string }[]>();
  for (const row of rows) {
    for (const mode of ['light', 'night'] as const) {
      const value = edits[row.id]?.[mode];
      if (value === undefined || !parseColor(value)) continue;
      const entry = row[mode];
      if (entry) replace.set(entry.file, [...(replace.get(entry.file) ?? []), ...entry.spans.map((at) => ({ at, value }))]);
      else {
        const other = row[mode === 'light' ? 'night' : 'light']?.file ?? row.beside;
        if (!other) continue;
        const wanted = valuesFile(other)?.mode === mode ? other : twinFile(other);
        const file = Object.keys(texts).find((f) => f.toLowerCase() === wanted.toLowerCase()) ?? wanted;
        insert.set(file, [...(insert.get(file) ?? []), { name: row.name, pkg: row.pkg, value }]);
      }
    }
  }
  const out: Record<string, string> = {};
  for (const file of new Set([...replace.keys(), ...insert.keys()])) {
    let text = texts[file] ?? '';
    for (const { at, value } of (replace.get(file) ?? []).sort((a, b) => b.at[0] - a.at[0])) text = text.slice(0, at[0]) + value + text.slice(at[1]);
    const added = insert.get(file);
    out[file] = added ? insertColors(text, added) : text;
  }
  return out;
}

// ---------- what a colour is for ----------

export type Role = 'text' | 'secondary' | 'surface' | 'accent' | 'icon' | 'divider' | 'shadow' | 'other';

export const ROLE_LABEL: Record<Role, string> = {
  text: 'Text',
  secondary: 'Secondary text',
  surface: 'Background',
  accent: 'Accent',
  icon: 'Icon',
  divider: 'Line',
  shadow: 'Shadow',
  other: 'Other',
};

/** What a colour is for, going by its name. */
export function roleOf(name: string): Role {
  const n = name.toLowerCase();
  if (/shadow/.test(n)) return 'shadow';
  if (/divider|stroke|outline|border|_line(_|$)/.test(n)) return 'divider';
  if (/accent|primary_default|positive|high_?light|progress_color|button_bar_on|color_blue|_checked|unread|warning/.test(n)) return 'accent';
  if (/_bg(_|$)|^bg_|background|(^|_)card_group|panel_color|mask/.test(n)) return 'surface';
  if (/secondary|summary|hint|subtitle|_date|_time_|disabled?_|message_text|location/.test(n) && /text|title|date|time|hint|color/.test(n)) return 'secondary';
  if (/text|txt|title|label|number|letter|_name|clock|time|date|digits|content|value|foreground|on_surface|_(tab|link|info)(_|$)/.test(n)) return 'text';
  if (/icon|arrow|indicator|tint|button_color/.test(n)) return 'icon';
  if (/surface|card/.test(n)) return 'surface';
  return 'other';
}

/** A readable name for people: `qs_card_enabled_color` → “Qs card enabled”. */
export function prettyName(name: string): string {
  const words = (darkName(name) === name ? name : name.replace(/_light(?=_|$)/, ''))
    .replace(/^miuix_(appcompat_)?/, '')
    .replace(/_color(?=_|$)/g, '')
    .replace(/_/g, ' ')
    .trim();
  return (words || name).replace(/^./, (c) => c.toUpperCase());
}

// ---------- light and dark ----------

/** System UI colours HyperOS itself turns dark: notifications, also as pop-ups, dialogs, toasts and shared controls. */
const TURNS = /^(notification_(?!panel|control_center)|optimized_heads_up_|modal_dialog_|clickable_toast_|hybrid_|mini_window_|qs_footer_data_|miuix_)/;

/** What sits on the wallpaper looks the same in both modes. */
const onWallpaper = (name: string, part: string) => /^(miui\.systemui\.plugin|com\.miui\.home)\b/.test(part) || (/^com\.android\.systemui\b/.test(part) && !TURNS.test(name));

/** Colours with a light value only: in dark mode the phone shows HyperOS's own instead. */
export const withoutDark = (rows: ColorRow[], edits: ColorEdits = {}): ColorRow[] =>
  rows.filter((r) => !r.of && valueOf(r, 'light', edits) !== undefined && nightOf(r, edits) === undefined);

/** A dark value to start from: the one the theme has in the wrong file, or one made from the light value. */
export function suggestFor(row: ColorRow, edits: ColorEdits): string | undefined {
  const misplaced = row.dark && valueOf(row.dark, 'light', edits);
  if (misplaced && parseColor(misplaced)) return misplaced;
  const light = valueOf(row, 'light', edits);
  if (!light || !parseColor(light)) return undefined;
  return /_dark(_|$)/.test(row.name) ? light : suggestDark(light, row.name, row.part);
}

/** Named after the colour they are, so they are the same in both modes. */
const FIXED = /(^|_)(black|balck|white)$|neutral\d?_\d+/;

/**
 * A dark mode value to start from: black text turns white, light surfaces turn
 * dark grey, strong colours stay (very dark ones are lifted). A starting point,
 * not a design.
 */
export function suggestDark(value: string, name: string, part: string): string {
  const p = parseColor(value);
  const role = roleOf(name);
  if (!p || (role === 'other' && FIXED.test(name)) || onWallpaper(name, part)) return value;
  const c = channels(p.rgb);
  const max = Math.max(...c);
  const min = Math.min(...c);
  const light = (max + min) / 510;
  if (max - min >= 32) {
    if (light >= 0.35) return composeColor(p.rgb, p.alpha);
    // Lift a dark colour to a readable one with the same hue.
    const k = 0.62;
    const mixed = c.map((v) => Math.round(v + (255 - v) * (k - light) / (1 - light)));
    return composeColor(`#${mixed.map((v) => v.toString(16).padStart(2, '0')).join('')}`, p.alpha);
  }
  if (role === 'shadow' || p.alpha === 0) return composeColor(p.rgb, p.alpha);
  if (role === 'surface' || role === 'other') {
    // Faint dark tints vanish on black: use HyperOS's own dark card (white at 14%).
    if (p.alpha < 0x60) return light < 0.5 ? composeColor('#ffffff', Math.max(p.alpha, 0x24)) : composeColor(p.rgb, p.alpha);
    if (light > 0.5) return composeColor('#242424', p.alpha);
    // A solid dark colour with an unclear name is drawn on something: in light mode surfaces are light.
    if (role === 'surface') return composeColor(p.rgb, p.alpha);
  }
  if (light >= 0.5) return composeColor(p.rgb, p.alpha);
  return composeColor(`#${c.map((v) => (255 - v).toString(16).padStart(2, '0')).join('')}`, p.alpha);
}

// ---------- the theme's palette ----------

export interface PaletteColor {
  rgb: string;
  /** Rows using it in the light and in the dark values. */
  light: string[];
  night: string[];
  parts: number;
}

/** The colours the theme is made of: one per red/green/blue value, whatever the opacity, most used first. */
export function palette(rows: ColorRow[], edits: ColorEdits): PaletteColor[] {
  const map = new Map<string, { light: string[]; night: string[]; parts: Set<string> }>();
  for (const row of rows) {
    for (const mode of ['light', 'night'] as const) {
      const p = parseColor(valueOf(row, mode, edits) ?? '');
      if (!p || p.alpha === 0) continue;
      const entry = map.get(p.rgb) ?? { light: [], night: [], parts: new Set<string>() };
      entry[mode].push(row.id);
      entry.parts.add(row.part);
      map.set(p.rgb, entry);
    }
  }
  return [...map.entries()]
    .map(([rgb, e]) => ({ rgb, light: e.light, night: e.night, parts: e.parts.size }))
    .sort((a, b) => b.light.length + b.night.length - (a.light.length + a.night.length) || a.rgb.localeCompare(b.rgb));
}

type Uses = Pick<PaletteColor, 'rgb' | 'light' | 'night'>;

/**
 * Where a main colour stands now, and how many of its places were given another
 * colour by hand. `moved` is what the main colour was last changed to.
 */
export function standing(rows: ColorRow[], edits: ColorEdits, uses: Uses, moved?: string): { rgb: string; apart: number } {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const counts = new Map<string, number>();
  let total = 0;
  for (const mode of ['light', 'night'] as const) {
    for (const id of uses[mode]) {
      const row = byId.get(id);
      const p = row && parseColor(valueOf(row, mode, edits) ?? '');
      if (!p) continue;
      counts.set(p.rgb, (counts.get(p.rgb) ?? 0) + 1);
      total++;
    }
  }
  const most = [...counts].reduce((a, b) => (b[1] > a[1] ? b : a), [uses.rgb, 0] as [string, number])[0];
  const rgb = [moved, uses.rgb].find((c) => c !== undefined && counts.has(c)) ?? most;
  return { rgb, apart: total - (counts.get(rgb) ?? 0) };
}

/** Give a main colour a new red/green/blue. Each place keeps its own opacity; places changed by hand stay as they are. */
export function recolor(rows: ColorRow[], edits: ColorEdits, uses: Uses, rgb: string, moved?: string): ColorEdits {
  let next = edits;
  const from = standing(rows, edits, uses, moved).rgb;
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const mode of ['light', 'night'] as const) {
    for (const id of uses[mode]) {
      const row = byId.get(id);
      const p = row && parseColor(valueOf(row, mode, edits) ?? '');
      if (row && p && p.rgb === from) next = withEdit(next, row, mode, composeColor(rgb, p.alpha));
    }
  }
  return next;
}
