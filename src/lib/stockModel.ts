// The phone's own apps next to the theme: every colour, size and picture an app
// brings along, what the theme has under the same name, and where it shows.
// The names decide everything: a theme changes an app's resource by its name,
// and a name the app does not have does nothing.
import { cssColor, darkName, parseColor, prettyName, type ColorRow, type Mode } from './colorTokens';
import { PICTURES } from './pictureCatalog';
import { KNOBS, KNOB_IDS, PLUGIN } from './sizeTokens';
import { indexPictures, spotNames, SLOTS, SURFACES, type SlotId, type SurfaceId } from './surfacePreview';
import { valuesFile, withoutComments } from './themeValues';
import type { FileInfo, StockInfo, StockList, StockPicture, StockShade } from './types';

export type StockKind = 'color' | 'size' | 'picture';

export interface StockApp {
  info: StockInfo;
  list: StockList;
  /** Changes when the app is read again, so its pictures are too. */
  stamp: number;
}

/** A place on the drawn screens. */
export interface Where {
  surface: SurfaceId;
  label: string;
  /** The spot on the phone preview. */
  spot?: SlotId;
  /** The picture in the catalogue. */
  pic?: string;
}

export interface StockRow {
  id: string;
  /** Package of the app. */
  app: string;
  /** The part of a theme that changes it. */
  part: string;
  kind: StockKind;
  name: string;
  /** Dark mode reads this other name (`…_dark` of a `…_light` one). */
  dark?: string;
  light?: StockShade;
  night?: StockShade;
  size?: string;
  picture?: StockPicture;
  where: Where[];
  /** Comes with Google's building blocks for apps; themes have no use for it. */
  library: boolean;
  /** Only in the theme: the app has no such name. */
  gone?: boolean;
}

/** Android's own packages have other names in a theme. */
const PART: Record<string, string> = { android: 'framework-res', miui: 'framework-miui-res' };
/** The launcher of POCO and global phones has the names of the other one: themes only know `com.miui.home`. */
export const GLOBAL_LAUNCHER = 'com.mi.android.globallauncher';
export const partOf = (pkg: string) => (pkg === GLOBAL_LAUNCHER ? 'com.miui.home' : (PART[pkg] ?? pkg));
export const packageOf = (part: string) => Object.keys(PART).find((pkg) => PART[pkg] === part) ?? part;

/** What people call the parts and apps a theme can change. */
export const AREA: Record<string, string> = {
  'framework-res': 'System (all apps)',
  'framework-miui-res': 'System (MIUI controls)',
  'com.android.systemui': 'Status bar & notifications',
  'miui.systemui.plugin': 'Control center & volume',
  'com.miui.notification': 'Notification settings',
  'com.miui.home': 'Home screen & recents',
  'com.android.settings': 'Settings',
  'com.android.contacts': 'Contacts & phone',
  'com.android.mms': 'Messages',
  'com.miui.securitycenter': 'Security',
  'com.miui.notes': 'Notes',
  'com.android.thememanager': 'Themes',
  'com.miui.weather2': 'Weather',
  'com.android.calendar': 'Calendar',
  'com.android.deskclock': 'Clock',
  'com.miui.gallery': 'Gallery',
};
export const areaOf = (part: string) => AREA[part] ?? part;

const LIBRARY = /^(\$|abc_|mtrl_|m3_|m3expressive_|material_|design_|cardview_|car_ui_|exo_|leanback_|lb_|common_google_|googleg_|btn_(checkbox|radio)_(checked|unchecked|on|off)_|tooltip_|browser_actions_|notification_(action|template|tile|icon)_|notify_panel_|ic_(m3|mtrl|clock_black|keyboard_black)_|bright_foreground_|dim_foreground_|primary_(text|dark)_?.*material|secondary_text_.*material|background_(floating_)?material|foreground_material|ripple_material|switch_thumb_.*material|highlighted_text_material|accent_material|button_material|error_color_material)/;

// ---------- where things show ----------

const key = (part: string, kind: StockKind, name: string) => `${part}\n${kind}\n${name}`;

let places: Map<string, Where[]> | undefined;
/** Everything the drawn screens know a name for. */
function allPlaces(): Map<string, Where[]> {
  if (places) return places;
  const map = new Map<string, Where[]>();
  const add = (at: string, where: Where) => {
    const known = map.get(at) ?? [];
    if (!known.some((w) => w.surface === where.surface && w.label === where.label)) map.set(at, [...known, where]);
  };
  for (const { slot, kind, part, name } of spotNames()) add(key(part, kind, name), { surface: SLOTS[slot].surface, label: SLOTS[slot].label, spot: slot });
  for (const item of PICTURES) {
    for (const part of item.parts) for (const { name } of item.versions) for (const n of new Set([name, darkName(name)])) add(key(part, 'picture', n), { surface: item.surface, label: item.label, pic: item.id });
  }
  for (const id of KNOB_IDS) for (const name of KNOBS[id].names) add(key(PLUGIN, 'size', name), { surface: KNOBS[id].surface, label: KNOBS[id].label, spot: KNOBS[id].spots[0] });
  places = map;
  return map;
}

export const surfaceLabel = (id: SurfaceId) => SURFACES.find((s) => s.id === id)!.label;

/** `Settings: Page title, Card` */
export function whereText(where: Where[]): string {
  const bySurface = new Map<SurfaceId, string[]>();
  for (const w of where) bySurface.set(w.surface, [...(bySurface.get(w.surface) ?? []), w.label]);
  return [...bySurface].map(([surface, labels]) => `${surfaceLabel(surface)}: ${labels.join(', ')}`).join(' · ');
}

// ---------- rows ----------

/** Everything an app has, `…_dark` names as the dark side of their `…_light` one, as the Colours page does. */
export function stockRows(app: StockApp): StockRow[] {
  const { package: pkg } = app.info;
  const part = partOf(pkg);
  const known = allPlaces();
  const make = (kind: StockKind, name: string, rest: Partial<StockRow>): StockRow => {
    const where = [...(known.get(key(part, kind, name)) ?? []), ...(rest.dark ? (known.get(key(part, kind, rest.dark)) ?? []) : [])];
    return { id: `${pkg}\n${kind}\n${name}`, app: pkg, part, kind, name, where: where.filter((w, i) => where.findIndex((o) => o.surface === w.surface && o.label === w.label) === i), library: LIBRARY.test(name), ...rest };
  };
  /** Rows of one kind, with the names that are the dark side of another taken together. */
  const paired = <T extends { name: string }>(items: T[], build: (item: T, dark: T | undefined) => StockRow): StockRow[] => {
    const byName = new Map(items.map((i) => [i.name, i]));
    const twin = (name: string) => (darkName(name) === name ? undefined : byName.get(darkName(name)));
    const taken = new Set(items.map((i) => twin(i.name)?.name));
    return items.filter((i) => !taken.has(i.name)).map((i) => build(i, twin(i.name)));
  };
  return [
    ...paired(app.list.colors, (c, dark) => make('color', c.name, { dark: dark?.name, light: c.light, night: dark ? (dark.night ?? dark.light) : c.night })),
    ...app.list.sizes.map((s) => make('size', s.name, { size: s.value })),
    ...paired(app.list.pictures, (p, dark) => make('picture', p.name, { dark: dark?.name, picture: { ...p, night: p.night || !!dark } })),
  ];
}

// ---------- the theme's side ----------

/** `<dimen>` entries by part and name, as written. */
export type ThemeDimens = Map<string, Partial<Record<Mode, string>>>;

const DIMEN = /<dimen\b[^>]*?\bname\s*=\s*["']([^"']+)["'][^>]*>\s*([^<]*?)\s*<\/dimen>/g;

export function themeDimens(texts: Record<string, string>): ThemeDimens {
  const out: ThemeDimens = new Map();
  for (const [path, text] of Object.entries(texts)) {
    const at = valuesFile(path);
    if (!at) continue;
    for (const [, name, value] of withoutComments(text).matchAll(DIMEN)) {
      const id = `${at.part}\n${name}`;
      out.set(id, { ...out.get(id), [at.mode]: value });
    }
  }
  return out;
}

export interface ThemeSide {
  colors: Map<string, ColorRow>;
  sizes: ThemeDimens;
  /** By part, mode and name. */
  pictures: Map<string, FileInfo>;
}

export function themeSide(rows: ColorRow[], sizes: ThemeDimens, files: FileInfo[], parts: ReadonlySet<string>): ThemeSide {
  const colors = new Map<string, ColorRow>();
  // An entry for another package (`package="android"`) is not this app's.
  for (const row of rows) if (row.pkg === null && parts.has(row.part)) colors.set(`${row.part}\n${row.name}`, row);
  return { colors, sizes, pictures: indexPictures(files, parts) };
}

/** The theme's pictures of a row, light and dark. */
export const themePictures = (row: StockRow, theme: ThemeSide): Partial<Record<Mode, FileInfo>> => ({
  light: theme.pictures.get(`${row.part}\nlight\n${row.name.toLowerCase()}`),
  night: theme.pictures.get(`${row.part}\nnight\n${(row.dark ?? darkName(row.name)).toLowerCase()}`) ?? theme.pictures.get(`${row.part}\nnight\n${row.name.toLowerCase()}`),
});

export const themeColor = (row: StockRow, theme: ThemeSide): ColorRow | undefined => {
  const found = theme.colors.get(`${row.part}\n${row.name}`);
  if (found) return found.of ? undefined : found;
  // Only the dark name is set: the row it belongs to has no value of its own.
  const dark = row.dark && theme.colors.get(`${row.part}\n${row.dark}`);
  return dark || undefined;
};

export const themeSize = (row: StockRow, theme: ThemeSide) => theme.sizes.get(`${row.part}\n${row.name}`);

export function inTheme(row: StockRow, theme: ThemeSide): boolean {
  if (row.kind === 'color') return !!themeColor(row, theme);
  if (row.kind === 'size') return !!themeSize(row, theme);
  const { light, night } = themePictures(row, theme);
  return !!(light || night);
}

/**
 * Names the theme sets for an app that it does not have: made for another
 * version of HyperOS, or misspelt. On this version they do nothing.
 */
export function goneRows(app: StockApp, theme: ThemeSide): StockRow[] {
  const { package: pkg } = app.info;
  const part = partOf(pkg);
  const has = {
    color: new Set(app.list.colors.map((c) => c.name)),
    size: new Set(app.list.sizes.map((s) => s.name)),
    picture: new Set(app.list.pictures.map((p) => p.name.toLowerCase())),
  };
  const known = allPlaces();
  const out = new Map<string, StockRow>();
  const add = (kind: StockKind, name: string) => {
    const row: StockRow = { id: `${pkg}\n${kind}\n${name}`, app: pkg, part, kind, name, where: known.get(key(part, kind, name)) ?? [], library: false, gone: true };
    out.set(row.id, row);
  };
  const mine = (id: string) => (id.startsWith(`${part}\n`) ? id.slice(id.lastIndexOf('\n') + 1) : null);
  for (const [id, row] of theme.colors) {
    const name = mine(id);
    // The other name of a colour the app has is no mistake.
    if (name && !has.color.has(name) && !(row.of && has.color.has(row.of.slice(row.of.indexOf('\n') + 1)))) add('color', name);
  }
  for (const id of theme.sizes.keys()) {
    const name = mine(id);
    if (name && !has.size.has(name)) add('size', name);
  }
  for (const id of theme.pictures.keys()) {
    const name = mine(id);
    if (name && !has.picture.has(name)) add('picture', name);
  }
  return [...out.values()];
}

// ---------- finding ----------

/** A colour typed as a search, or null for any other text. */
export function colorQuery(text: string): { rgb: string; alpha: number | null } | null {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{8})$/i.exec(text.trim()) ?? /^#([0-9a-f]{3})$/i.exec(text.trim());
  const p = m && parseColor(`#${m[1]}`);
  return p ? { rgb: p.rgb, alpha: m[1].length === 8 ? p.alpha : null } : null;
}

const channels = (rgb: string) => [1, 3, 5].map((i) => parseInt(rgb.slice(i, i + 2), 16));
/** A colour read off a screenshot is a little off. */
const CLOSE = 6;

/** How far a colour is from the one looked for, or null when it is another colour. */
export function colorDistance(value: string | null | undefined, wanted: { rgb: string; alpha: number | null }): number | null {
  const p = value ? parseColor(value) : null;
  if (!p || (wanted.alpha !== null && Math.abs(p.alpha - wanted.alpha) > CLOSE)) return null;
  const a = channels(p.rgb);
  const far = Math.max(...channels(wanted.rgb).map((c, i) => Math.abs(c - a[i])));
  // A colour nobody can see is not the one on the screen.
  return far <= CLOSE && p.alpha > 0 ? far : null;
}

export type StockState = 'all' | 'in' | 'out' | 'gone';

export interface StockFilter {
  query: string;
  kind: StockKind;
  surface: SurfaceId | null;
  state: StockState;
}

const SURFACE_ORDER = new Map(SURFACES.map((s, i) => [s.id, i]));

/** What a row can be found by. */
const words = new WeakMap<StockRow, string>();
function haystack(row: StockRow, appName: string): string {
  let text = words.get(row);
  if (text === undefined) {
    text = `${row.name} ${row.dark ?? ''} ${prettyName(row.name)} ${row.where.map((w) => `${w.label} ${surfaceLabel(w.surface)}`).join(' ')} ${row.app} ${appName} ${row.size ?? ''}`.toLowerCase();
    words.set(row, text);
  }
  return text;
}

/** The rows that fit, known places first, building blocks last. */
export function findRows(rows: StockRow[], filter: StockFilter, theme: ThemeSide, nameOf: (app: string) => string): StockRow[] {
  const color = filter.kind === 'color' ? colorQuery(filter.query) : null;
  const terms = filter.query.toLowerCase().split(/\s+/).filter(Boolean);
  const joined = terms.join('_');
  const found: { row: StockRow; rank: number }[] = [];
  for (const row of rows) {
    if (row.kind !== filter.kind || (filter.state === 'gone') !== !!row.gone) continue;
    if (filter.surface && !row.where.some((w) => w.surface === filter.surface)) continue;
    let rank = row.where.length ? (SURFACE_ORDER.get(row.where[0].surface) ?? 0) : 100;
    if (row.library) rank += 100;
    if (color) {
      const far = [row.light?.value, row.night?.value].map((v) => colorDistance(v, color)).filter((d) => d !== null);
      if (!far.length) continue;
      rank += Math.min(...far) * 1000;
    } else if (terms.length) {
      const text = haystack(row, nameOf(row.app));
      if (!terms.every((t) => text.includes(t))) continue;
      const name = row.name.toLowerCase();
      if (name !== joined) rank += name.startsWith(joined) ? 1000 : name.includes(joined) ? 2000 : 3000;
    }
    if (filter.state === 'in' && !inTheme(row, theme)) continue;
    if (filter.state === 'out' && inTheme(row, theme)) continue;
    found.push({ row, rank });
  }
  return found.sort((a, b) => a.rank - b.rank || a.row.name.localeCompare(b.row.name)).map((f) => f.row);
}

// ---------- values ----------

export const shadeCss = (shade: StockShade | undefined) => (shade?.value ? cssColor(shade.value) : 'transparent');

/**
 * A colour that switches with the state of what it paints, or that the app's
 * style decides, is a list and not a value. Themes hold values: of the 865
 * colours two finished themes set, none is a list. Its parts can be set.
 */
export const isList = (row: StockRow) => row.kind === 'color' && !row.gone && (!row.light?.value || !!row.light.states?.length);

/** A grey to start from where the app's own style decides the colour. */
const UNKNOWN = '#ff808080';
/** The values a colour gets when it is put into the theme: the ones the phone shows. */
export const startColors = (row: StockRow): Record<Mode, string> => {
  const light = row.light?.value ?? row.night?.value ?? UNKNOWN;
  return { light, night: row.night?.value ?? light };
};

/** A size as typed, in the unit the app uses when none is given; null when it is not a size. */
export function parseSize(text: string, unit = 'dp'): string | null {
  const m = /^(-?\d+(?:[.,]\d+)?)\s*(dp|dip|sp|px)?$/i.exec(text.trim());
  if (!m) return null;
  const number = Math.round(Number(m[1].replace(',', '.')) * 100) / 100;
  return `${number}${(m[2] ?? unit).toLowerCase().replace('dip', 'dp')}`;
}
export const unitOf = (size: string | undefined) => /[a-z]+$/i.exec(size ?? '')?.[0] ?? 'dp';
