import { describe, expect, it } from 'vitest';
import { contrast, flatten, parseColor } from './colorTokens';
import { fullSizes } from './sizeTokens';
import { SLOTS } from './surfacePreview';
import { cornerOf, inkOn, LOOKS, pieceStretch, SHAPES, STYLE_PICTURES, styleColors, stylePieces, type TileStyle } from './tileStyles';

const style = (part: Partial<TileStyle> = {}): TileStyle => ({ look: 'solid', shape: 'round', main: '#3482ff', second: '#8b5cf6', ...part });
const none = () => false;

describe('ready-made styles', () => {
  it('make plain round tiles from colours alone', () => {
    expect(stylePieces(style(), fullSizes(), none)).toEqual([]);
    expect(stylePieces(style({ shape: 'square' }), fullSizes(), none).map((p) => p.name)).toEqual(['qs_background_enabled', 'qs_background_disabled', 'qs_background_restricted', 'qs_background_unavailable', 'qs_background_warning']);
  });

  it('paint every state, and the pictures only older versions use when the theme has them', () => {
    const names = (has: (n: string) => boolean) => stylePieces(style({ look: 'glass' }), fullSizes(), has).map((p) => p.name);
    expect(names(none)).toContain('qs_card_background_unavailable');
    expect(names(none).some((n) => n.includes('cell'))).toBe(false);
    expect(names((n) => n === 'qs_card_cell_background_enabled')).toContain('qs_card_cell_background_disabled');
    for (const name of names(() => true)) expect(STYLE_PICTURES).toContain(name);
  });

  it('stretch between the corners, never through them', () => {
    for (const { id: shape } of SHAPES) {
      for (const piece of stylePieces(style({ look: 'glass', shape }), fullSizes({ qs_card_item_height: 48 }), none)) {
        const { xDivs, yDivs } = pieceStretch(piece, shape);
        for (const [[from, to], size] of [
          [xDivs[0], piece.w],
          [yDivs[0], piece.h],
        ] as const) {
          expect(from).toBeGreaterThan(0);
          expect(to).toBeGreaterThan(from);
          expect(to).toBeLessThan(Math.round(size * 3));
          expect(from).toBeGreaterThanOrEqual(Math.min(cornerOf(shape, Math.min(piece.w, piece.h)) * 3 - 1.5, size * 1.5 - 2));
        }
      }
    }
  });

  it('keep icons and texts readable on any colour', () => {
    for (const { id: look } of LOOKS) {
      for (const main of ['#3482ff', '#ffe14d', '#0b0b0f', '#ffffff', '#ff4f3f', '#1dcd3a']) {
        const s = style({ look, main, second: main });
        const colors = styleColors(s);
        const back = flatten(colors.qs_enabled_color, '#ff3a3f4a');
        expect(contrast(colors.qs_icon_enabled_color, back), `${look} ${main}`).toBeGreaterThan(2.9);
        expect(contrast(colors.qs_card_primary_text_enabled_color, back)).toBeGreaterThan(2.9);
      }
    }
    expect(inkOn(style({ main: '#ffe14d' }))).not.toBe('#ffffff');
  });

  it('set real colours, under the names the preview knows', () => {
    const colors = styleColors(style({ look: 'outline' }));
    for (const value of Object.values(colors)) expect(parseColor(value)).not.toBeNull();
    const known = new Set(Object.values(SLOTS).flatMap((s) => s.colors ?? []).filter((c) => c.startsWith('cc:')).map((c) => c.slice(3)));
    const missed = [...known].filter((n) => !(n in colors) && !/volume|vp_|header/.test(n));
    expect(missed).toEqual([]);
  });
});
