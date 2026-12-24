// A whole set of colours from one accent: what a theme made from scratch needs
// before its screens belong together. Every spot of the system screens gets a
// colour by what it is (a card, a title, a switch), readable on what is behind
// it, and the lists, dialogs and checkboxes of the apps follow along.
import { composeColor, contrast, darkName, flatten, parseColor, rowId, type Mode } from './colorTokens';
import { mixColor as mix } from './iconMaker';
import { colorNames, PARTS, SLOTS, type ColorLookup, type SlotId } from './surfacePreview';
import { styleColors } from './tileStyles';

export interface SchemeSide {
  /** Switches, links, progress, sent messages. `#rrggbb` like the others. */
  accent: string;
  card: string;
  /** How much of what is behind a card shows through, 0 to 1. */
  glass: number;
}
export type Scheme = Record<Mode, SchemeSide>;

export const SCHEME_AREAS = [
  { id: 'shade', label: 'Notifications' },
  { id: 'control', label: 'Control center' },
  { id: 'volume', label: 'Volume' },
  { id: 'home', label: 'Home & recents' },
  { id: 'settings', label: 'Settings' },
  { id: 'phone', label: 'Phone & Contacts' },
  { id: 'messages', label: 'Messages & chat' },
] as const;
export type SchemeArea = (typeof SCHEME_AREAS)[number]['id'];

const areaOf = (id: SlotId): SchemeArea => {
  const { surface } = SLOTS[id];
  return surface === 'chat' ? 'messages' : surface === 'recents' || surface === 'status' ? 'home' : surface;
};

/** Accents to start from when the wallpaper has none that fit. */
export const ACCENTS = ['#3482ff', '#7a5cff', '#c04fd8', '#f0567f', '#f4694c', '#f2a33a', '#3bb273', '#1fa7a0'];

/** Colours without the ones that look like an earlier one: two wallpapers of a theme often share their tones. */
export function unlike(colors: string[], least = 48): string[] {
  const rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const kept: string[] = [];
  for (const c of colors) if (!kept.some((k) => Math.hypot(...rgb(k).map((v, i) => v - rgb(c)[i])) < least)) kept.push(c);
  return kept;
}

const argb = (rgb: string, opacity = 1) => composeColor(rgb, opacity * 255);
const solid = (rgb: string) => `#ff${rgb.slice(1)}`;

/** `color`, moved towards black or white until it can be read on `on`. */
export function readable(color: string, on: string, least = 4): string {
  const back = solid(on);
  const to = contrast('#ff000000', back) > contrast('#ffffffff', back) ? '#000000' : '#ffffff';
  for (let t = 0; t < 1; t += 0.04) {
    const next = mix(color, to, t);
    if (contrast(solid(next), back) >= least) return next;
  }
  return to;
}

/** White, or nearly black in the accent's tone when white is too faint on it. */
export const inkOnAccent = (accent: string) => (contrast('#ffffffff', solid(accent)) >= 2.6 ? '#ffffff' : mix('#101016', accent, 0.12));

export const firstScheme = (accent: string): Scheme => ({
  light: { accent, card: mix('#ffffff', accent, 0.05), glass: 0.15 },
  // Dark mode wants the same colour a little lighter, never darker.
  night: { accent: readable(accent, '#1c1e28', 4.5), card: mix('#1c1e28', accent, 0.12), glass: 0.25 },
});

/** The page behind the cards when it has no picture. */
const pageOf = (mode: Mode, accent: string) => (mode === 'light' ? mix('#f6f6f8', accent, 0.05) : mix('#08090d', accent, 0.05));

/** What the blurred, darkened wallpaper roughly looks like. */
const WALL = '#ff3a3f4a';

/** `color`, darkened until white stands out on it. */
function darkOf(color: string): string {
  for (let t = 0; t < 1; t += 0.05) if (contrast('#ffffffff', solid(mix(color, '#000000', t))) >= 9) return mix(color, '#000000', t);
  return '#000000';
}

/** What a mode is painted with. */
function paints(scheme: Scheme, mode: Mode) {
  const side = scheme[mode];
  const { accent, card, glass } = side;
  const light = mode === 'light';
  const page = pageOf(mode, accent);
  // Texts have to be readable on the card itself and on what shines through it.
  const under = `#${flatten(argb(card, 1 - glass), solid(page)).slice(3)}`;
  const ink = light ? mix('#000000', accent, 0.1) : mix('#ffffff', accent, 0.06);
  const soft = argb(accent, light ? 0.14 : 0.2);
  // A tinted button on a notification, which lies on the darkened wallpaper.
  const button = flatten(soft, flatten(argb(card, 1 - glass), WALL));
  return {
    accent: argb(accent),
    onAccent: argb(inkOnAccent(accent)),
    link: argb(readable(accent, under)),
    soft,
    button: argb(readable(accent, `#${button.slice(3)}`)),
    ink: argb(ink),
    note: argb(ink, 0.66),
    faint: argb(ink, 0.48),
    track: argb(ink, 0.13),
    field: argb(light ? mix('#ffffff', accent, 0.06) : mix('#ffffff', accent, 0.2), light ? 0.72 : 0.14),
    card: argb(card, 1 - glass),
    bubble: argb(card, Math.max(0.86, 1 - glass)),
    page: argb(page),
    // On the darkened wallpaper of the shade and the control center.
    glow: argb(mix('#ffffff', accent, 0.12)),
    glowSoft: argb(mix('#ffffff', accent, 0.12), 0.8),
    // The volume panel has white symbols in both modes, so it is dark in both.
    panel: argb(darkOf(scheme.night.card)),
    muted: argb(accent, 0.5),
    lift: argb('#ffffff', 0.17),
    white: '#ffffffff',
    alert: argb(readable('#f22424', under)),
  };
}
type Paint = keyof ReturnType<typeof paints>;

const ROLE: Partial<Record<SlotId, Paint>> = {
  shadeTime: 'glow',
  shadeDate: 'glowSoft',
  shadeWeather: 'glowSoft',
  shadeCard: 'card',
  shadeTitle: 'ink',
  shadeText: 'note',
  shadeWhen: 'faint',
  shadeAction: 'soft',
  shadeActionText: 'button',
  shadeMore: 'soft',
  shadeMoreText: 'button',
  shadeExpand: 'faint',
  shadeTrack: 'track',
  shadeProgress: 'accent',

  ccDate: 'glow',
  ccCarrier: 'glow',

  volPanel: 'panel',
  volBar: 'lift',
  volCollapsed: 'panel',
  volFill: 'accent',
  volMuted: 'muted',
  volIcon: 'onAccent',
  volButton: 'accent',
  volButtonIcon: 'onAccent',
  volButtonOff: 'lift',
  volButtonOffIcon: 'white',
  volExpand: 'glowSoft',

  homeBadge: 'accent',
  homeBadgeText: 'onAccent',
  recentsTitle: 'glow',
  recentsMemory: 'glowSoft',

  setPage: 'page',
  setTitle: 'ink',
  setSearch: 'field',
  setHint: 'faint',
  setCard: 'card',
  setGroup: 'link',
  setText: 'ink',
  setNote: 'note',
  setValue: 'note',
  setArrow: 'faint',
  setSwitchOn: 'accent',
  setSwitchOff: 'track',
  setChecked: 'link',

  telTitle: 'ink',
  telName: 'ink',
  telNote: 'note',
  telMissed: 'alert',
  telMatch: 'link',
  telTyped: 'link',
  telPlace: 'note',
  telKey: 'ink',
  telLetters: 'faint',
  telTab: 'link',
  telTabOff: 'note',

  smsTitle: 'ink',
  smsSearch: 'field',
  smsHint: 'faint',
  smsName: 'ink',
  smsText: 'note',
  smsUnread: 'accent',
  smsNew: 'accent',
  chatName: 'ink',
  chatDate: 'note',
  chatIn: 'bubble',
  chatInText: 'ink',
  chatOut: 'accent',
  chatOutText: 'onAccent',
  chatLink: 'link',
};

/** Lists, dialogs, checkboxes and switches in the apps, by their names in real themes. */
const CONTROLS: Record<string, Paint> = {
  miuix_color_blue_light_level1: 'accent',
  miuix_color_blue_light_primary_default: 'accent',
  miuix_color_blue_light_primary_hover: 'accent',
  miuix_color_blue_light_primary_pressed: 'accent',
  miuix_color_blue_light_secondary_default: 'soft',
  miuix_appcompat_sliding_button_bar_on_light: 'accent',
  miuix_appcompat_progress_primary_color_light: 'accent',
  miuix_appcompat_dialog_default_checkbox_btn_on_background_color_light: 'accent',
  miuix_appcompat_dialog_default_button_bg_primary_color_normal_light: 'accent',
  miuix_appcompat_dialog_default_button_text_color_guide_normal_light: 'onAccent',
  miuix_appcompat_checked_text_light: 'link',
  miuix_appcompat_list_text_color_checked_light: 'link',
  miuix_appcompat_dropdown_popup_list_text_color_checked_light: 'link',
  miuix_appcompat_search_action_mode_cancel_text_color_normal_light: 'link',
  miuix_appcompat_list_item_bg_color_checked_light: 'soft',
  miuix_appcompat_dropdown_popup_list_item_bg_checked_light: 'soft',
  miuix_appcompat_spinner_item_checked_bg_color_light: 'soft',
};
/** More of what Xiaomi's apps share, for the ones that have no screen of their own here. */
const SHARED: Record<string, Paint> = {
  ...CONTROLS,
  miuix_recyclerview_card_group_background_light: 'card',
  miuix_preference_category_text_color_light: 'link',
  miuix_preference_right_text_color_normal_light: 'note',
  miuix_preference_secondary_text_color_checked_light: 'link',
  miuix_appcompat_arrow_right_normal_fill_color_light: 'faint',
  miuix_appcompat_edit_text_search_hint_color_light: 'faint',
  miuix_appcompat_edit_text_border_color_light: 'accent',
  miuix_appcompat_link_text_light: 'link',
};
const APPS: Partial<Record<SchemeArea, string>> = { settings: PARTS.set, phone: PARTS.tel, messages: PARTS.sms };

export interface SchemeColor {
  part: string;
  /** Its name in light mode; `darkName` gives the other one. */
  name: string;
  light: string;
  night: string;
}

/**
 * The colours of a scheme, for some areas. `inTheme` tells which parts the
 * theme has: a spot that several parts can colour only gets the others when
 * they are there already.
 */
export function schemeColors(scheme: Scheme, areas: ReadonlySet<SchemeArea>, inTheme: (part: string) => boolean): SchemeColor[] {
  const side = { light: paints(scheme, 'light'), night: paints(scheme, 'night') };
  const out = new Map<string, SchemeColor>();
  // A name that paints several spots is decided by the first one.
  const set = (part: string, name: string, light: string, night: string) => {
    const key = `${part}\n${name}`;
    if (!out.has(key)) out.set(key, { part, name, light, night });
  };
  for (const [id, paint] of Object.entries(ROLE) as [SlotId, Paint][]) {
    if (!areas.has(areaOf(id))) continue;
    const names = colorNames(id);
    for (const { part, name } of names) if (part === names[0].part || inTheme(part)) set(part, name, side.light[paint], side.night[paint]);
  }
  for (const [area, part] of Object.entries(APPS)) {
    if (areas.has(area as SchemeArea)) for (const [name, paint] of Object.entries(CONTROLS)) set(part, name, side.light[paint], side.night[paint]);
  }
  if (areas.has('control')) {
    const tiles = (mode: Mode) => styleColors({ look: 'solid', shape: 'round', main: scheme[mode].accent, second: scheme[mode].accent });
    const [light, night] = [tiles('light'), tiles('night')];
    for (const name of Object.keys(light)) set(PARTS.cc, name, light[name], night[name]);
  }
  return [...out.values()];
}

/** Shared system resources: no colour in them is known by name. */
const FRAMEWORK = /^framework-/;

/** A scheme's colours for one app or system part. Empty where none are known. */
export function partColors(scheme: Scheme, part: string): SchemeColor[] {
  const own = schemeColors(scheme, new Set(SCHEME_AREAS.map((a) => a.id)), (p) => p === part).filter((c) => c.part === part);
  if (own.length || FRAMEWORK.test(part)) return own;
  const side = { light: paints(scheme, 'light'), night: paints(scheme, 'night') };
  return Object.entries(SHARED).map(([name, paint]) => ({ part, name, light: side.light[paint], night: side.night[paint] }));
}

/** The scheme a theme's own colours follow, to go on from; null when it lacks one of the two that tell. */
export function schemeOf(colors: ColorLookup): Scheme | null {
  const side = (mode: Mode): SchemeSide | null => {
    const [accent, card] = ['miuix_appcompat_sliding_button_bar_on_light', 'miuix_recyclerview_card_group_background_light'].map((name) => {
      const found = colors(PARTS.set, mode === 'light' ? name : darkName(name), mode);
      return found ? parseColor(found.value) : null;
    });
    return accent && card ? { accent: accent.rgb, card: card.rgb, glass: Math.min(0.8, 1 - card.alpha / 255) } : null;
  };
  const [light, night] = [side('light'), side('night')];
  return light && night ? { light, night } : null;
}

/** The theme's colours with a scheme on top, to look at before it is written. */
export function withScheme(under: ColorLookup, colors: SchemeColor[]): ColorLookup {
  const by = new Map<string, { row: string; value: string }>();
  for (const { part, name, light, night } of colors) {
    const row = rowId(part, name, null);
    by.set(`light\n${part}\n${name}`, { row, value: light });
    by.set(`night\n${part}\n${darkName(name)}`, { row, value: night });
  }
  return (part, name, mode) => by.get(`${mode}\n${part}\n${name}`) ?? under(part, name, mode);
}
