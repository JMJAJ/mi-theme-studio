// Sizes a theme can set for the control center and the volume panel: `<dimen>`
// entries in the theme_values.xml files of `miui.systemui.plugin`. The names,
// HyperOS's own values and what each one moves were read from the HyperOS 3
// System UI plugin. Dark mode reads its own file, so both files get every size.
import type { Mode } from './colorTokens';
import type { SlotId, SurfaceId } from './surfacePreview';
import { setValues, valuesFile, withoutComments } from './themeValues';

export const PLUGIN = 'miui.systemui.plugin';

/** HyperOS's own values, in dp. */
export const STOCK = {
  control_center_universal_corner_radius: 24,
  control_center_universal_margin: 7,
  control_center_universal_1_row_size: 71.5,
  control_center_universal_2_rows_size: 157,
  qs_card_item_height: 71.5,
  qs_card_item_title_text_size: 15,
  qs_card_item_sub_title_text_size: 12,
  qs_tile_item_icon_size: 68,
  qs_tile_item_icon_margin_top: 8.67,
  media_player_title_text_size: 15,
  media_player_artist_text_size: 12,
  external_entry_title_text_size: 16.73,
  toggle_slider_clip_round_corner_radius: 2,
  o3_miui_volume_bg_radius: 36,
  o3_miui_volume_radius: 20,
  o3_miui_ringer_btn_radius_expended: 40,
  o3_miui_ringer_btn_radius: 20,
  o3_miui_ringer_btn_width: 58,
  o3_miui_volume_expend_height: 172,
  o3_miui_volume_background_height_expanded: 344,
  o3_miui_volume_background_margin_top_expanded: 158,
  miui_volume_column_height: 172,
  miui_volume_column_width: 58,
  o3_miui_volume_background_height: 272,
  o3_miui_volume_background_margin_top: 174,
  miui_volume_offset_end: 18,
} as const satisfies Record<string, number>;

export type SizeName = keyof typeof STOCK;
/** Every size, with HyperOS's own where the theme sets none. */
export type Sizes = Record<SizeName, number>;
/** Some sizes. */
export type SizeSet = Partial<Record<SizeName, number>>;

const NAMES = Object.keys(STOCK) as SizeName[];
/** Pixels per dp on a 1080-pixel HyperOS phone. */
const PIXELS = 2.75;
/** The control center's grid: four columns, 85.5 dp each. */
export const CELL = 85.5;

const DIMEN_RE = /<dimen\b[^>]*?\bname\s*=\s*["']([^"']+)["'][^>]*>\s*(-?\d+(?:\.\d+)?)\s*(dp|dip|sp|px)\s*<\/dimen>/g;

/** The sizes a theme_values.xml sets. References to other sizes are left out. */
export function readSizes(text: string): SizeSet {
  const out: SizeSet = {};
  for (const [, name, number, unit] of withoutComments(text).matchAll(DIMEN_RE)) {
    if (name in STOCK) out[name as SizeName] = unit === 'px' ? Number(number) / PIXELS : Number(number);
  }
  return out;
}

/** The control center's sizes in each mode's file. */
export function themeSizes(texts: Record<string, string>): Record<Mode, SizeSet> {
  const out: Record<Mode, SizeSet> = { light: {}, night: {} };
  for (const [path, text] of Object.entries(texts)) {
    const at = valuesFile(path);
    if (at?.part === PLUGIN) Object.assign(out[at.mode], readSizes(text));
  }
  return out;
}

export const fullSizes = (...sets: SizeSet[]): Sizes => Object.assign({}, STOCK, ...sets) as Sizes;

const round = (v: number) => Math.round(v * 100) / 100;

/** Put sizes into a theme_values.xml; null takes the entry out, so HyperOS's own size counts again. */
export const writeSizes = (text: string, sizes: Partial<Record<SizeName, number | null>>): string =>
  setValues(text, 'dimen', Object.fromEntries(Object.entries(sizes).map(([name, v]) => [name, v === null || v === undefined ? null : `${round(v)}dp`])));

export type KnobId = 'round' | 'gap' | 'card' | 'tall' | 'toggle' | 'level' | 'cardTitle' | 'cardText' | 'song' | 'artist' | 'entryText' | 'panelRound' | 'barRound' | 'buttonRound' | 'barTall' | 'panelTop' | 'smallTall' | 'smallWide' | 'smallEdge' | 'smallTop';

export interface Knob {
  surface: SurfaceId;
  label: string;
  /** What else changes along with it. */
  hint?: string;
  min: number;
  max: number;
  step: number;
  /** Text sizes are listed only for the text they belong to. */
  text?: boolean;
  /** Spots this size belongs to. */
  spots: SlotId[];
  /** Every entry it writes. */
  names: SizeName[];
  get: (now: Sizes) => number;
  /** The entries for a new value, keeping the pieces around it in line. */
  set: (value: number, now: Sizes) => SizeSet;
}

const CARDS: SlotId[] = ['ccCardOn', 'ccCardOff', 'ccCardNone', 'ccCardData'];
const TOGGLES: SlotId[] = ['ccOn', 'ccOff', 'ccNone', 'ccWarn'];
const SMALL: SlotId[] = ['volCollapsed'];

/** A size that is one entry and moves nothing else. */
const plain = (name: SizeName, rest: Omit<Knob, 'names' | 'get' | 'set'>): Knob => ({ ...rest, names: [name], get: (now) => now[name], set: (v) => ({ [name]: v }) });

const text = (name: SizeName, label: string, spots: SlotId[]): Knob => plain(name, { surface: 'control', label, spots, min: Math.max(8, Math.round(STOCK[name] * 0.6)), max: Math.round(STOCK[name] * 1.5), step: 0.5, text: true });

export const KNOBS: Record<KnobId, Knob> = {
  round: plain('control_center_universal_corner_radius', {
    surface: 'control',
    label: 'Corner roundness',
    hint: 'Cards, player, sliders and Smart Hub together. The small toggles stay round; the ready-made styles can make them square.',
    min: 0,
    max: 36,
    step: 1,
    spots: [...CARDS, 'ccMedia', 'ccSlider', 'ccSliderFill', 'ccEntry'],
  }),
  gap: {
    surface: 'control',
    label: 'Space between',
    hint: 'The grid keeps its place, so the pieces shrink as the space grows.',
    min: 2,
    max: 24,
    step: 1,
    spots: [...CARDS, 'ccMedia', 'ccSlider', 'ccSliderFill', 'ccEntry'],
    names: ['control_center_universal_margin', 'control_center_universal_1_row_size', 'control_center_universal_2_rows_size', 'qs_card_item_height'],
    get: (now) => now.control_center_universal_margin * 2,
    set: (v, now) => {
      const less = v - now.control_center_universal_margin * 2;
      return {
        control_center_universal_margin: v / 2,
        control_center_universal_1_row_size: now.control_center_universal_1_row_size - less,
        control_center_universal_2_rows_size: now.control_center_universal_2_rows_size - less,
        qs_card_item_height: now.qs_card_item_height - less,
      };
    },
  },
  card: plain('qs_card_item_height', { surface: 'control', label: 'Card height', min: 48, max: 110, step: 0.5, spots: CARDS }),
  tall: plain('control_center_universal_2_rows_size', { surface: 'control', label: 'Player and slider height', min: 120, max: 240, step: 1, spots: ['ccMedia', 'ccSlider', 'ccSliderFill'] }),
  toggle: {
    surface: 'control',
    label: 'Toggle size',
    hint: 'Also the round behind the icons in the cards, so their text moves a little.',
    min: 44,
    max: 82,
    step: 1,
    spots: TOGGLES,
    names: ['qs_tile_item_icon_size', 'qs_tile_item_icon_margin_top'],
    get: (now) => now.qs_tile_item_icon_size,
    // Kept in the middle of its cell.
    set: (v, now) => ({ qs_tile_item_icon_size: v, qs_tile_item_icon_margin_top: now.qs_tile_item_icon_margin_top + (now.qs_tile_item_icon_size - v) / 2 }),
  },
  level: plain('toggle_slider_clip_round_corner_radius', { surface: 'control', label: 'Roundness of the level', min: 0, max: 36, step: 1, spots: ['ccSlider', 'ccSliderFill'] }),
  cardTitle: text('qs_card_item_title_text_size', 'Card title size', ['ccCardOnTitle', 'ccCardOffTitle', 'ccCardNoneTitle']),
  cardText: text('qs_card_item_sub_title_text_size', 'Card text size', ['ccCardOnText', 'ccCardOffText', 'ccCardNoneText']),
  song: text('media_player_title_text_size', 'Song title size', ['ccMediaTitle']),
  artist: text('media_player_artist_text_size', 'Artist size', ['ccMediaArtist']),
  entryText: text('external_entry_title_text_size', 'Smart Hub text size', ['ccEntryText']),

  panelRound: plain('o3_miui_volume_bg_radius', { surface: 'volume', label: 'Panel roundness', min: 0, max: 60, step: 1, spots: ['volPanel'] }),
  barRound: plain('o3_miui_volume_radius', { surface: 'volume', label: 'Slider roundness', hint: 'The small slider and the ones in the panel.', min: 0, max: 32, step: 1, spots: ['volBar', 'volFill', 'volMuted', ...SMALL] }),
  buttonRound: {
    surface: 'volume',
    label: 'Button roundness',
    min: 0,
    max: 28,
    step: 1,
    spots: ['volButton', 'volButtonOff'],
    names: ['o3_miui_ringer_btn_radius_expended', 'o3_miui_ringer_btn_radius'],
    // Half a button is as round as it gets.
    get: (now) => Math.min(28, now.o3_miui_ringer_btn_radius_expended),
    set: (v) => ({ o3_miui_ringer_btn_radius_expended: v, o3_miui_ringer_btn_radius: (v * 20) / 28 }),
  },
  barTall: {
    surface: 'volume',
    label: 'Slider height in the panel',
    hint: 'The panel grows with it.',
    min: 110,
    max: 280,
    step: 1,
    spots: ['volPanel', 'volBar', 'volFill', 'volMuted'],
    names: ['o3_miui_volume_expend_height', 'o3_miui_volume_background_height_expanded'],
    get: (now) => now.o3_miui_volume_expend_height,
    set: (v, now) => ({ o3_miui_volume_expend_height: v, o3_miui_volume_background_height_expanded: now.o3_miui_volume_background_height_expanded + v - now.o3_miui_volume_expend_height }),
  },
  panelTop: plain('o3_miui_volume_background_margin_top_expanded', { surface: 'volume', label: 'Panel, distance from the top', min: 40, max: 440, step: 1, spots: ['volPanel'] }),
  smallTall: {
    surface: 'volume',
    label: 'Small slider height',
    min: 90,
    max: 280,
    step: 1,
    spots: SMALL,
    names: ['miui_volume_column_height', 'o3_miui_volume_background_height'],
    get: (now) => now.miui_volume_column_height,
    set: (v, now) => ({ miui_volume_column_height: v, o3_miui_volume_background_height: now.o3_miui_volume_background_height + v - now.miui_volume_column_height }),
  },
  smallWide: {
    surface: 'volume',
    label: 'Small slider width',
    hint: 'The buttons under it keep the same width.',
    min: 34,
    max: 84,
    step: 1,
    spots: SMALL,
    names: ['miui_volume_column_width', 'o3_miui_ringer_btn_width'],
    get: (now) => now.miui_volume_column_width,
    set: (v) => ({ miui_volume_column_width: v, o3_miui_ringer_btn_width: v }),
  },
  smallEdge: plain('miui_volume_offset_end', { surface: 'volume', label: 'Small slider, distance from the edge', min: 0, max: 80, step: 1, spots: SMALL }),
  smallTop: plain('o3_miui_volume_background_margin_top', { surface: 'volume', label: 'Small slider, distance from the top', min: 40, max: 560, step: 1, spots: SMALL }),
};

export const KNOB_IDS = Object.keys(KNOBS) as KnobId[];

/** A new value within its range and on its step. */
export function snap(knob: Knob, value: number): number {
  const stepped = Math.round(value / knob.step) * knob.step;
  return round(Math.min(knob.max, Math.max(knob.min, stepped)));
}

/** The theme decides this size, in either mode. */
export const isSet = (knob: Knob, theme: Record<Mode, SizeSet>) => knob.names.some((n) => theme.light[n] !== undefined || theme.night[n] !== undefined);

/**
 * The entries that put a size back to HyperOS's own: taken out of the files,
 * except where another size still leans on them, which then get a value.
 */
export function resetSizes(knob: Knob, theme: SizeSet): Partial<Record<SizeName, number | null>> {
  const back = knob.set(knob.get(fullSizes()), fullSizes(theme));
  return Object.fromEntries(NAMES.filter((n) => back[n] !== undefined).map((n) => [n, round(back[n]!) === STOCK[n] ? null : back[n]!]));
}
