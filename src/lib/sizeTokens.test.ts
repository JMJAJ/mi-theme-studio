import { describe, expect, it } from 'vitest';
import { fullSizes, isSet, KNOB_IDS, KNOBS, readSizes, resetSizes, snap, STOCK, themeSizes, writeSizes } from './sizeTokens';
import { controlLayout, DP, handles, volumeLayout } from './surfaceLayout';
import { SLOTS } from './surfacePreview';
import { setValues, valuesPath } from './themeValues';

const FILE = `<?xml version='1.0' encoding='utf-8'?>
<MIUI_Theme_Values>
\t<color name="qs_enabled_color">#ff112233</color>
\t<!-- <dimen name="qs_card_item_height">10dp</dimen> -->
\t<dimen name="qs_card_item_height">60.5dp</dimen>
\t<dimen package="x" name="miui_volume_offset_end">55px</dimen>
\t<dimen name="miui_volume_column_height">@dimen/other</dimen>
\t<dimen name="something_else">3dp</dimen>
</MIUI_Theme_Values>
`;

describe('sizes in a file', () => {
  it('are read in dp, without comments, references and unknown names', () => {
    expect(readSizes(FILE)).toEqual({ qs_card_item_height: 60.5, miui_volume_offset_end: 20 });
  });

  it('are changed in place, added and taken out', () => {
    const out = writeSizes(FILE, { qs_card_item_height: 71.256, control_center_universal_margin: 5, miui_volume_offset_end: null, miui_volume_column_height: 180 });
    expect(out).toContain('\t<dimen name="qs_card_item_height">71.26dp</dimen>\n');
    expect(out).toContain('\t<dimen name="control_center_universal_margin">5dp</dimen>\n</MIUI_Theme_Values>');
    expect(out).toContain('<!-- <dimen name="qs_card_item_height">10dp</dimen> -->');
    expect(out).toContain('<dimen name="miui_volume_column_height">180dp</dimen>');
    expect(out).not.toContain('miui_volume_offset_end');
    expect(out.split('\n')).toHaveLength(FILE.split('\n').length);
    expect(out).toContain('<color name="qs_enabled_color">#ff112233</color>');
  });

  it('go into a new file', () => {
    expect(readSizes(writeSizes('', { qs_tile_item_icon_size: 60 }))).toEqual({ qs_tile_item_icon_size: 60 });
    expect(valuesPath([], 'miui.systemui.plugin', 'night')).toBe('miui.systemui.plugin!/nightmode/theme_values.xml');
    expect(valuesPath(['miui.systemui.plugin/theme_values.xml'], 'miui.systemui.plugin', 'light')).toBe('miui.systemui.plugin/theme_values.xml');
  });

  it('are kept apart by mode and part', () => {
    const sizes = themeSizes({ 'miui.systemui.plugin!/theme_values.xml': FILE, 'com.android.systemui!/nightmode/theme_values.xml': FILE });
    expect(sizes.light.qs_card_item_height).toBe(60.5);
    expect(sizes.night).toEqual({});
  });

  it('share the line editing with colours', () => {
    expect(setValues('<a><color name="x">#fff</color><color name="x">#000</color></a>', 'color', { x: '#123' })).toBe('<a><color name="x">#123</color><color name="x">#123</color></a>');
    expect(setValues('<a><color name="x">#fff</color><b/></a>', 'color', { x: null, y: null })).toBe('<a><b/></a>');
  });
});

describe('knobs', () => {
  it('start at HyperOS’s own size, inside their range', () => {
    for (const id of KNOB_IDS) {
      const knob = KNOBS[id];
      const stock = knob.get(fullSizes());
      expect(stock, id).toBeGreaterThanOrEqual(knob.min);
      expect(stock, id).toBeLessThanOrEqual(knob.max);
      for (const spot of knob.spots) expect(SLOTS[spot].surface, id).toBe(knob.surface);
      // Setting a size changes only the entries it lists, and reads back as set.
      const next = knob.set(knob.max, fullSizes());
      expect(Object.keys(next).sort(), id).toEqual([...knob.names].sort());
      expect(knob.get(fullSizes(next)), id).toBeCloseTo(knob.max);
      // Setting HyperOS's own size again is HyperOS's own set.
      expect(fullSizes(next, knob.set(stock, fullSizes(next))).control_center_universal_2_rows_size, id).toBeCloseTo(STOCK.control_center_universal_2_rows_size);
    }
  });

  it('keep the grid in place when the space changes', () => {
    const now = fullSizes({ qs_card_item_height: 60 });
    const next = fullSizes(now, KNOBS.gap.set(20, now));
    expect(next).toMatchObject({ control_center_universal_margin: 10, control_center_universal_1_row_size: 65.5, control_center_universal_2_rows_size: 151, qs_card_item_height: 54 });
    const [a, b] = [controlLayout(now), controlLayout(next)];
    expect(b.toggles[0].y).toBeCloseTo(a.toggles[0].y);
    expect(b.cards[1].x - (b.cards[0].x + b.cards[0].w)).toBeCloseTo(20 * DP);
  });

  it('reset to nothing in the file, and leave what others changed', () => {
    const theme = { ...KNOBS.gap.set(20, fullSizes()), ...KNOBS.round.set(10, fullSizes()) };
    expect(resetSizes(KNOBS.gap, theme)).toEqual({ control_center_universal_margin: null, control_center_universal_1_row_size: null, control_center_universal_2_rows_size: null, qs_card_item_height: null });
    const taller = { ...theme, qs_card_item_height: 90 - 6 };
    expect(resetSizes(KNOBS.gap, taller).qs_card_item_height).toBe(90);
    expect(isSet(KNOBS.round, { light: {}, night: theme })).toBe(true);
    expect(isSet(KNOBS.card, { light: {}, night: { miui_volume_offset_end: 3 } })).toBe(false);
  });

  it('snap to their step and range', () => {
    expect(snap(KNOBS.card, 71.7)).toBe(71.5);
    expect(snap(KNOBS.card, 500)).toBe(KNOBS.card.max);
    expect(snap(KNOBS.round, -3)).toBe(0);
  });
});

describe('layout', () => {
  it('matches HyperOS at its own sizes', () => {
    const l = controlLayout(fullSizes());
    // In 360-wide units, give or take one.
    const near = (value: number, expected: number) => expect(Math.abs(value - expected), `${value} is not about ${expected}`).toBeLessThanOrEqual(1);
    near(l.cards[0].x, 30);
    near(l.cards[1].x, 187);
    near(l.cards[0].w, 143);
    near(l.cards[2].y, 195);
    near(l.toggles[0].w, 62);
    expect(l.toggles[0].r).toBe(l.toggles[0].w / 2);
    const v = volumeLayout(fullSizes());
    // The last button ends one padding above the panel's lower edge.
    expect(v.buttons[1].y + v.buttons[1].h + 16 * DP).toBeCloseTo(v.panel.h);
    expect(v.small.x + v.small.w + 18 * DP).toBeCloseTo(360);
  });

  it('stays on the screen and never turns inside out', () => {
    for (const id of KNOB_IDS) {
      const knob = KNOBS[id];
      for (const value of [knob.min, knob.max]) {
        const sizes = fullSizes(knob.set(value, fullSizes()));
        for (const r of [...controlLayout(sizes).cards, ...controlLayout(sizes).toggles, ...Object.values(volumeLayout(sizes)).flat()]) {
          expect(r.w, id).toBeGreaterThan(0);
          expect(r.h, id).toBeGreaterThan(0);
          expect(r.r, id).toBeLessThanOrEqual(Math.min(r.w, r.h) / 2 + 1e-9);
          expect(r.x + r.w, id).toBeLessThanOrEqual(360.01);
        }
      }
    }
  });

  it('puts drag dots on what they change', () => {
    const now = fullSizes();
    expect(handles('control', null, now, false).map((h) => h.knob)).toEqual(['round', 'gap']);
    expect(handles('control', 'ccCardOff', now, false).map((h) => h.knob)).toEqual(['round', 'card', 'gap']);
    expect(handles('control', 'ccCardOff', now, true).map((h) => h.knob)).toEqual(['card', 'gap']);
    expect(handles('control', 'ccOn', now, false).map((h) => h.knob)).toEqual(['toggle']);
    expect(handles('volume', 'volCollapsed', now, false).map((h) => h.knob)).toEqual(['barRound', 'smallTall', 'smallWide', 'smallTop']);
    expect(handles('settings', 'setCard', now, false)).toEqual([]);
    // The dots stand on the tile that was clicked, or on one that shows the state.
    const x = (spot: 'ccOn' | 'ccOff', tile: 'nfc' | null) => handles('control', spot, now, false, tile)[0].x;
    expect(x('ccOn', null)).toBeGreaterThan(x('ccOff', null));
    expect(x('ccOff', 'nfc')).toBeGreaterThan(x('ccOn', null));
    // The dot follows the edge it drags: 10 dp down makes the card 10 dp taller.
    const at = (sizes: typeof now) => handles('control', 'ccCardOn', sizes, false).find((h) => h.knob === 'card')!.y;
    expect(at(fullSizes(KNOBS.card.set(81.5, now))) - at(now)).toBeCloseTo(10 * DP);
  });
});
