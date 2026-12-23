import { describe, expect, it } from 'vitest';
import { ACCENTS, firstScheme, inkOnAccent, readable, SCHEME_AREAS, schemeColors, schemeOf, unlike, withScheme, type SchemeArea } from './colorScheme';
import { contrast, darkName, flatten, parseColor } from './colorTokens';
import { colorHome, colorNames, PARTS, SLOT_IDS, SLOTS } from './surfacePreview';

const everywhere = new Set<SchemeArea>(SCHEME_AREAS.map((a) => a.id));
const only = (...areas: SchemeArea[]) => new Set<SchemeArea>(areas);
const bare = () => false;
const empty = () => undefined;

describe('a scheme from one accent', () => {
  it('can be read, whatever the accent', () => {
    for (const accent of [...ACCENTS, '#ffffff', '#000000', '#ffee00', '#38439f']) {
      const scheme = firstScheme(accent);
      const look = withScheme(empty, schemeColors(scheme, everywhere, bare));
      const at = (id: (typeof SLOT_IDS)[number], mode: 'light' | 'night') => {
        const { part, name } = colorHome(id)!;
        return look(part, mode === 'light' ? name : darkName(name), mode)!.value;
      };
      for (const mode of ['light', 'night'] as const) {
        const page = at('setPage', mode);
        const card = flatten(at('setCard', mode), page);
        for (const [text, least] of [
          ['setText', 7],
          ['setNote', 3.5],
          ['setGroup', 3],
        ] as const)
          expect(contrast(flatten(at(text, mode), card), card), `${accent} ${mode} ${text}`).toBeGreaterThanOrEqual(least);
        expect(contrast(at('chatOutText', mode), at('chatOut', mode)), `${accent} ${mode} sent message`).toBeGreaterThanOrEqual(2.6);
      }
    }
  });

  it('writes valid colours, each name once', () => {
    const colors = schemeColors(firstScheme('#7a5cff'), everywhere, () => true);
    expect(new Set(colors.map((c) => `${c.part} ${c.name}`)).size).toBe(colors.length);
    for (const { name, light, night } of colors) for (const value of [light, night]) expect(value, name).toMatch(/^#[0-9a-f]{8}$/);
  });

  it('stays inside the chosen screens and the parts a theme has', () => {
    const parts = (areas: Set<SchemeArea>, has: (part: string) => boolean = bare) => [...new Set(schemeColors(firstScheme('#3482ff'), areas, has).map((c) => c.part))];
    expect(parts(only('settings'))).toEqual([PARTS.set]);
    expect(parts(only('messages'))).toEqual([PARTS.sms]);
    expect(parts(new Set())).toEqual([]);
    expect(parts(everywhere, () => true).length).toBeGreaterThanOrEqual(parts(everywhere).length);
  });

  it('is found again in the theme it was written to', () => {
    const scheme = firstScheme('#f4694c');
    const read = schemeOf(withScheme(empty, schemeColors(scheme, everywhere, bare)))!;
    for (const mode of ['light', 'night'] as const) {
      expect(read[mode].accent).toBe(scheme[mode].accent);
      expect(read[mode].card).toBe(scheme[mode].card);
      expect(read[mode].glass).toBeCloseTo(scheme[mode].glass, 1);
    }
    expect(schemeOf(empty)).toBeNull();
  });

  it('leaves the colours it does not set alone', () => {
    const look = withScheme(() => ({ row: 'own', value: '#ff123456' }), schemeColors(firstScheme('#3482ff'), only('settings'), bare));
    expect(look(PARTS.home, 'whatever', 'light')).toEqual({ row: 'own', value: '#ff123456' });
  });
});

describe('helpers', () => {
  it('make a colour readable without touching one that is', () => {
    expect(readable('#101010', '#ffffff')).toBe('#101010');
    const made = readable('#ffee88', '#ffffff');
    expect(contrast(`#ff${made.slice(1)}`, '#ffffffff')).toBeGreaterThanOrEqual(4);
    expect(inkOnAccent('#3482ff')).toBe('#ffffff');
    expect(parseColor(inkOnAccent('#ffee00'))!.rgb).not.toBe('#ffffff');
  });

  it('drop accents that look alike', () => {
    expect(unlike(['#ff0000', '#fa0505', '#0000ff'])).toEqual(['#ff0000', '#0000ff']);
  });
});

describe('names of colours', () => {
  it('are light-mode names with a dark twin where the phone has two', () => {
    for (const id of SLOT_IDS) {
      for (const { part, name } of colorNames(id)) {
        expect(Object.values(PARTS) as string[], id).toContain(part);
        // Other names are the same in both modes, also ones like `icon_title_text_dark`.
        if (name.startsWith('miuix_')) expect(darkName(name), id).not.toBe(name);
      }
      expect(colorHome(id) === null, id).toBe(!SLOTS[id].colors?.length);
    }
  });
});
