// Where the pieces of the control center and the volume panel stand for a set
// of sizes, in the 360-wide units the system screens are drawn in. Follows the
// HyperOS 3 layouts: a grid of 85.5 dp cells, each piece with a margin around it.
import { CELL, KNOBS, type KnobId, type Sizes } from './sizeTokens';
import type { SlotId, SurfaceId, TileId } from './surfacePreview';

/** Drawn units per dp: phones with a 1080-pixel screen are 392.7 dp wide. */
export const DP = 360 / (1080 / 2.75);
const SCREEN = 360 / DP;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Corner radius when no picture is drawn. */
  r: number;
}

const rect = (x: number, y: number, w: number, h: number, r: number): Rect => {
  const [width, height] = [Math.max(0, w), Math.max(0, h)];
  return { x: x * DP, y: y * DP, w: width * DP, h: height * DP, r: Math.min(Math.max(0, r), width / 2, height / 2) * DP };
};

/** The tiles of the drawn control center, in order. */
export const CARD_TILES: TileId[] = ['wifi', 'data', 'bluetooth', 'hotspot'];
export const TOGGLE_TILES: TileId[] = ['airplane', 'mute', 'flashlight', 'location', 'power', 'rotation', 'settings', 'nfc'];

/** The top of the grid, under the clock and the date. */
const TOP = 120.6;
const LEFT = (SCREEN - CELL * 4) / 2;

export function controlLayout(s: Sizes) {
  const m = s.control_center_universal_margin;
  const round = s.control_center_universal_corner_radius;
  const one = s.control_center_universal_1_row_size;
  const two = s.control_center_universal_2_rows_size;
  const card = s.qs_card_item_height;
  const icon = s.qs_tile_item_icon_size;
  const wide = CELL * 2 - m * 2;
  const col = (i: number) => LEFT + CELL * i + m;
  const cards = [0, 1, 2, 3].map((i) => rect(col((i % 2) * 2), TOP + m + Math.floor(i / 2) * (card + m * 2), wide, card, round));
  const middle = TOP + 2 * (card + m * 2);
  const entryTop = middle + two + m * 2;
  const toggleTop = entryTop + one + m * 2;
  return {
    cards,
    /** In a card: the middle of its icon, and where its text starts. */
    cardIcon: (icon / 2 - 1) * DP,
    cardText: (icon - 12) * DP,
    player: rect(col(0), middle + m, wide, two, round),
    sliders: [2, 3].map((i) => rect(col(i), middle + m, one, two, round)),
    level: s.toggle_slider_clip_round_corner_radius * DP,
    entry: rect(LEFT + m, entryTop + m, CELL * 4 - m * 2, one, round),
    // HyperOS rounds toggles by half a row, which is more than half a toggle until the space gets very wide.
    toggles: Array.from({ length: 8 }, (_, i) => rect(LEFT + CELL * (i % 4) + (CELL - icon) / 2, toggleTop + CELL * Math.floor(i / 4) + s.qs_tile_item_icon_margin_top, icon, icon, one / 2)),
    edit: rect(SCREEN / 2 - 31.6, toggleTop + CELL * 2 + 15, 63.2, 32.7, 17),
  };
}

export function volumeLayout(s: Sizes) {
  const bar = 64;
  const [pad, gap] = [16, 14];
  const tall = s.o3_miui_volume_expend_height;
  const width = 252;
  const small = rect(SCREEN - s.miui_volume_offset_end - s.miui_volume_column_width, s.o3_miui_volume_background_margin_top, s.miui_volume_column_width, s.miui_volume_column_height, s.o3_miui_volume_radius);
  // On the phone the panel replaces the small slider at the right edge; here both show.
  const x = Math.max(8, small.x / DP - 12 - width);
  const button = 56;
  return {
    panel: rect(x, s.o3_miui_volume_background_margin_top_expanded, width, s.o3_miui_volume_background_height_expanded, s.o3_miui_volume_bg_radius),
    // From here on relative to the panel.
    bars: [0, 1, 2].map((i) => rect(pad + i * (bar + gap), pad, bar, tall, s.o3_miui_volume_radius)),
    buttons: [0, 1].map((i) => rect(pad, pad + tall + gap + i * (button + gap), button, button, s.o3_miui_ringer_btn_radius_expended)),
    timers: [0, 1].map((i) => rect(pad + button + gap, pad + tall + gap + i * (button + gap), width - pad * 2 - button - gap, button, s.o3_miui_volume_radius)),
    small,
    smallButtons: [0, 1].map((i) =>
      rect(small.x / DP + (s.miui_volume_column_width - s.o3_miui_ringer_btn_width) / 2, s.o3_miui_volume_background_margin_top + s.miui_volume_column_height + 10 + i * 50, s.o3_miui_ringer_btn_width, 40, s.o3_miui_ringer_btn_radius),
    ),
  };
}

/** How far above a piece the dot that moves it stands. */
const GRIP = 15;

export interface Handle {
  knob: KnobId;
  /** Second size that follows the other direction. */
  also?: KnobId;
  x: number;
  y: number;
  /** How far the value moves per dp dragged right and down. */
  dx: number;
  dy: number;
  /** The same for `also`. */
  adx?: number;
  ady?: number;
  kind: 'round' | 'size' | 'tall' | 'wide' | 'gap' | 'move';
}

/** Which card, toggle, slider or button a spot is shown on. */
const SHOWN_AT: Partial<Record<SlotId, number>> = { ccCardData: 1, ccCardOff: 2, ccCardNone: 3, ccOn: 1, ccWarn: 3, ccNone: 7, volMuted: 2, volButtonOff: 1 };

/** The dots to drag for the picked spot, or for the whole screen when nothing is. Pictures bring their own corners, so they get no corner dot. */
export function handles(surface: SurfaceId, spot: SlotId | null, sizes: Sizes, pictured: boolean, tile: TileId | null = null): Handle[] {
  const out: Handle[] = [];
  const has = (knob: KnobId) => (spot ? KNOBS[knob].spots.includes(spot) : false);
  const corner = (knob: KnobId, r: Rect, at = { x: 0, y: 0 }) => {
    if (pictured) return;
    // Top right, where no text or icon starts.
    const inset = Math.max(r.r, 9);
    out.push({ knob, kind: 'round', x: at.x + r.x + r.w - inset, y: at.y + r.y + inset, dx: -0.5, dy: 0.5 });
  };
  const bottom = (knob: KnobId, r: Rect, at = { x: 0, y: 0 }, dy = 1) => out.push({ knob, kind: 'tall', x: at.x + r.x + r.w / 2, y: at.y + r.y + r.h, dx: 0, dy });
  const own = tile ? (spot?.startsWith('ccCard') ? CARD_TILES : TOGGLE_TILES).indexOf(tile) : -1;
  const index = own >= 0 ? own : ((spot && SHOWN_AT[spot]) ?? 0);
  if (surface === 'control') {
    const l = controlLayout(sizes);
    if (!spot || has('card')) corner('round', l.cards[index]);
    // The second row also moves down by what the first one grows.
    if (has('card')) bottom('card', l.cards[index], undefined, index < 2 ? 1 : 0.5);
    if (has('tall')) {
      const r = spot === 'ccMedia' ? l.player : l.sliders[0];
      corner('round', r);
      bottom('tall', r);
    }
    if (spot === 'ccEntry') corner('round', l.entry);
    if (!spot || has('gap')) out.push({ knob: 'gap', kind: 'gap', x: 180, y: l.cards[0].y + l.cards[0].h / 2, dx: 2, dy: 0 });
    if (has('toggle')) {
      // On the rim, down and to the right. Toggles grow to both sides, but only down.
      const t = l.toggles[index];
      out.push({ knob: 'toggle', kind: 'size', x: t.x + t.w * 0.854, y: t.y + t.h * 0.854, dx: 0.41, dy: 1 });
    }
  }
  if (surface === 'volume') {
    const l = volumeLayout(sizes);
    if (!spot || spot === 'volPanel') {
      corner('panelRound', l.panel);
      out.push({ knob: 'panelTop', kind: 'move', x: l.panel.x + l.panel.w / 2, y: l.panel.y - GRIP, dx: 0, dy: 1 });
    }
    if (spot === 'volBar' || spot === 'volFill' || spot === 'volMuted') {
      corner('barRound', l.bars[index], l.panel);
      bottom('barTall', l.bars[index], l.panel);
    }
    if (spot === 'volCollapsed') {
      corner('barRound', l.small);
      bottom('smallTall', l.small);
      out.push({ knob: 'smallWide', kind: 'wide', x: l.small.x, y: l.small.y + l.small.h * 0.7, dx: -1, dy: 0 });
    }
    if (!spot || spot === 'volCollapsed') out.push({ knob: 'smallTop', also: 'smallEdge', kind: 'move', x: l.small.x + l.small.w / 2, y: l.small.y - GRIP, dx: 0, dy: 1, adx: -1, ady: 0 });
    if (has('buttonRound')) corner('buttonRound', l.buttons[index], l.panel);
  }
  return out;
}
