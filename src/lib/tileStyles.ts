// Ready-made looks for the control center: which pictures, colours and sizes
// make up a style, and how its tiles are painted. Plain looks are made from
// colours alone, so they stay easy to change; the others come as pictures.
import { composeColor, contrast, flatten, parseColor } from './colorTokens';
import { CELL, fullSizes, type SizeSet, type Sizes } from './sizeTokens';

export type Look = 'solid' | 'gradient' | 'glass' | 'outline';
export type Shape = 'round' | 'soft' | 'square';
export interface TileStyle {
  look: Look;
  shape: Shape;
  /** #rrggbb */
  main: string;
  /** #rrggbb; the end of a gradient. */
  second: string;
}

export const LOOKS: { id: Look; label: string }[] = [
  { id: 'solid', label: 'Solid' },
  { id: 'gradient', label: 'Gradient' },
  { id: 'glass', label: 'Glass' },
  { id: 'outline', label: 'Outline' },
];
export const SHAPES: { id: Shape; label: string }[] = [
  { id: 'round', label: 'Round' },
  { id: 'soft', label: 'Soft' },
  { id: 'square', label: 'Square' },
];

export type TileState = 'on' | 'off' | 'none' | 'rest' | 'warn';

/** Pixels per dp of the pictures (drawable-xxhdpi). */
export const PX = 3;

const CORNER: Record<Shape, number> = { round: 36, soft: 22, square: 8 };

/** The corner of a piece `h` dp high, in dp. */
export const cornerOf = (shape: Shape, h: number) => Math.min(CORNER[shape] * (h < 40 ? 0.5 : 1), h / 2);

/** One picture of a style, in dp. */
export interface Piece {
  name: string;
  state: TileState;
  w: number;
  h: number;
  /** Stored with stretch areas, so its corners keep their shape at other sizes. */
  nine: boolean;
}

/** Sizes as they are after the style is applied. */
export const styleSizes = (style: TileStyle): SizeSet => ({ control_center_universal_corner_radius: CORNER[style.shape] });

const CARD_STATES: [string, TileState][] = [
  ['enabled', 'on'],
  ['disabled', 'off'],
  ['restricted', 'rest'],
  ['unavailable', 'none'],
];

/** Every picture name a style is in charge of; what it does not paint is taken out of the theme. */
export const STYLE_PICTURES = [
  ...['qs_card_background', 'qs_card_cell_background', 'qs_card_wifi_background', 'qs_background'].flatMap((base) => CARD_STATES.map(([s]) => `${base}_${s}`)),
  'qs_background_warning',
  'media_player_background',
  'external_entry_background',
  'toggle_slider_background',
  'toggle_slider_progress_background',
  'qs_customize_button_background',
];

/** The pictures of a style. `has` tells which names the theme uses already: older HyperOS versions have extra ones for Wi-Fi and mobile data. */
export function stylePieces(style: TileStyle, now: Sizes, has: (name: string) => boolean): Piece[] {
  const s = fullSizes(now, styleSizes(style));
  const wide = (CELL - s.control_center_universal_margin) * 2;
  const row = s.control_center_universal_1_row_size;
  const icon = s.qs_tile_item_icon_size;
  const pieces: Piece[] = [];
  const pictures = style.look !== 'solid';
  if (pictures) {
    for (const base of ['qs_card_background', 'qs_card_cell_background', 'qs_card_wifi_background']) {
      if (base !== 'qs_card_background' && !CARD_STATES.some(([name]) => has(`${base}_${name}`))) continue;
      for (const [name, state] of CARD_STATES) pieces.push({ name: `${base}_${name}`, state, w: wide, h: s.qs_card_item_height, nine: true });
    }
  }
  // Round is how HyperOS draws the small toggles by itself; other shapes need pictures.
  if (pictures || style.shape !== 'round') for (const [name, state] of [...CARD_STATES, ['warning', 'warn'] as [string, TileState]]) pieces.push({ name: `qs_background_${name}`, state, w: icon, h: icon, nine: false });
  if (pictures) {
    pieces.push(
      { name: 'media_player_background', state: 'off', w: wide, h: s.control_center_universal_2_rows_size, nine: true },
      { name: 'external_entry_background', state: 'off', w: CELL * 4 - s.control_center_universal_margin * 2, h: row, nine: true },
      { name: 'toggle_slider_background', state: 'off', w: row, h: s.control_center_universal_2_rows_size, nine: true },
      { name: 'qs_customize_button_background', state: 'off', w: 63, h: 33, nine: true },
    );
  }
  return pieces;
}

/** Stretch areas for a painted piece: everything between the corners. */
export function pieceStretch(piece: Piece, shape: Shape): { xDivs: [number, number][]; yDivs: [number, number][]; padding: [number, number, number, number] } {
  const r = Math.ceil(cornerOf(shape, Math.min(piece.w, piece.h)) * PX);
  const range = (dp: number): [number, number] => {
    const size = Math.round(dp * PX);
    const from = Math.min(r, Math.floor(size / 2) - 1);
    return [from, size - from];
  };
  // No padding: HyperOS would move what stands on the piece.
  return { xDivs: [range(piece.w)], yDivs: [range(piece.h)], padding: [0, 0, 0, 0] };
}

const argb = (rgb: string, opacity: number) => composeColor(rgb, opacity * 255);
const mix = (a: string, b: string) => parseColor(flatten(argb(a, 0.5), argb(b, 1)))!.rgb;
/** What the blurred, darkened wallpaper behind the tiles roughly looks like. */
const WALL = '#ff3a3f4a';
const WHITE = '#ffffff';
const WARN = '#ffb21d';

/** What a switched-on tile looks like as one colour. */
function onColor(style: TileStyle): string {
  if (style.look === 'gradient') return argb(mix(style.main, style.second), 1);
  if (style.look === 'glass') return argb(style.main, 0.55);
  if (style.look === 'outline') return argb(style.main, 0.22);
  return argb(style.main, 1);
}

/** Black or white, whichever stands out more on a switched-on tile. */
export function inkOn(style: TileStyle): string {
  const back = flatten(onColor(style), WALL);
  return contrast('#ffffffff', back) >= Math.min(3, contrast('#ff101216', back)) ? WHITE : '#101216';
}

const OFF: Record<Look, string> = { solid: argb('#000000', 0.4), gradient: argb(WHITE, 0.15), glass: argb(WHITE, 0.14), outline: argb(WHITE, 0.05) };

/** The colours of a style, by name: `miui.systemui.plugin`, both modes. */
export function styleColors(style: TileStyle): Record<string, string> {
  const ink = inkOn(style);
  const on = onColor(style);
  const off = OFF[style.look];
  // The second line of a switched-on card is softer, as long as it can still be read.
  const back = flatten(on, WALL);
  const second = [0.75, 0.85, 0.95].find((a) => contrast(argb(ink, a), back) >= 3) ?? 1;
  const none = style.look === 'solid' ? argb('#000000', 0.3) : argb(WHITE, 0.07);
  const text = { primary: 'primary_text', secondary: 'secondary_text' };
  const out: Record<string, string> = {
    qs_card_enabled_color: on,
    qs_card_cellular_color: on,
    qs_enabled_color: on,
    qs_card_disabled_color: off,
    qs_disabled_color: off,
    qs_card_unavailable_color: none,
    qs_unavailable_color: none,
    qs_card_restricted_color: composeColor(style.main, (parseColor(on)!.alpha * 0.6) | 0),
    qs_warning_color: argb(WARN, 1),
    external_entry_background_color: off,
    toggle_slider_progress_background_color: off,
    qs_customize_entry_button_background_color: off,
    // The level stays one strong colour, or it would be hard to read off.
    toggle_slider_progress_color: argb(style.look === 'gradient' ? mix(style.main, style.second) : style.main, style.look === 'glass' ? 0.7 : style.look === 'outline' ? 0.6 : 1),
  };
  for (const [state, color, soft] of [
    ['enabled', ink, second],
    ['disabled', WHITE, 0.6],
    ['restricted', ink, 0.6],
  ] as const) {
    out[`qs_card_${text.primary}_${state}_color`] = argb(color, state === 'restricted' ? 0.75 : 1);
    out[`qs_card_${text.secondary}_${state}_color`] = argb(color, soft);
  }
  for (const kind of [text.primary, text.secondary]) out[`qs_card_${kind}_unavailable_color`] = argb(WHITE, 0.4);
  // Some tiles have an icon colour of their own; on a coloured tile they all get the same one.
  for (const name of ['qs_icon', 'qs_miui_cellular_icon', 'qs_miui_flashlight_icon', 'qs_power_safer_icon', 'qs_quiet_mode_icon', 'qs_mute_icon', 'qs_paper_mode_icon', 'qs_auto_brightness_icon']) out[`${name}_enabled_color`] = argb(ink, 1);
  out.qs_icon_disabled_color = argb(WHITE, 1);
  out.qs_icon_restrict_color = argb(ink, 0.6);
  out.qs_icon_unavailable_color = argb(WHITE, 0.4);
  out.media_player_title_text_color = argb(WHITE, 1);
  out.media_player_artist_text_color = argb(WHITE, 0.6);
  out.external_entry_primary_text_color = argb(WHITE, 1);
  out.qs_customize_entry_button_text_color = argb(WHITE, 0.9);
  for (const name of ['toggle_slider_icon_color', 'toggle_slider_brightness_icon_color', 'toggle_slider_volume_icon_color']) out[name] = argb(ink, 1);
  return out;
}

const css = (rgb: string, opacity: number) => {
  const n = parseInt(rgb.slice(1), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${opacity})`;
};

/** Paint a tile at 0, 0 on a canvas whose units are dp. */
export function paintTile(g: CanvasRenderingContext2D, w: number, h: number, style: TileStyle, state: TileState) {
  const r = cornerOf(style.shape, Math.min(w, h));
  const shape = (inset: number) => {
    g.beginPath();
    g.roundRect(inset, inset, w - inset * 2, h - inset * 2, Math.max(0, r - inset));
  };
  const strong = state === 'on' || state === 'rest' || state === 'warn';
  const main = state === 'warn' ? WARN : style.main;
  const second = state === 'warn' ? '#ff8a1d' : style.second;
  const fade = state === 'rest' ? 0.6 : state === 'none' ? 0.5 : 1;
  const down = (from: string, to: string, end = h) => {
    const fill = g.createLinearGradient(0, 0, 0, end);
    fill.addColorStop(0, from);
    fill.addColorStop(1, to);
    return fill;
  };
  g.save();
  shape(0);
  if (style.look === 'solid') g.fillStyle = strong ? css(main, fade) : css('#000000', 0.4 * (state === 'none' ? 0.75 : 1));
  else if (style.look === 'gradient') {
    if (strong) {
      const fill = g.createLinearGradient(0, 0, w, h);
      fill.addColorStop(0, css(main, fade));
      fill.addColorStop(1, css(second, fade));
      g.fillStyle = fill;
    } else g.fillStyle = down(css(WHITE, 0.2 * fade), css(WHITE, 0.1 * fade));
  } else if (style.look === 'glass') g.fillStyle = strong ? css(main, 0.55 * fade) : css(WHITE, 0.14 * fade);
  else g.fillStyle = strong ? css(main, 0.22 * fade) : css(WHITE, 0.05 * fade);
  g.fill();
  if (style.look === 'glass') {
    // Light falls in from above and catches the edge.
    g.fillStyle = down(css(WHITE, (strong ? 0.34 : 0.2) * fade), css(WHITE, 0), h * 0.62);
    g.fill();
    g.strokeStyle = down(css(WHITE, 0.6 * fade), css(WHITE, 0.12 * fade));
    g.lineWidth = 1;
    shape(0.5);
    g.stroke();
  }
  if (style.look === 'outline') {
    g.strokeStyle = strong ? css(main, fade) : css(WHITE, 0.42 * fade);
    g.lineWidth = 2;
    shape(1);
    g.stroke();
  }
  g.restore();
}
