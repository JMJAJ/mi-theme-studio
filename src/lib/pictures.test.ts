import { describe, expect, it } from 'vitest';
import { matchApp } from '../state/pictures';
import { ownPictures } from '../state/looks';
import { HOME_SCREEN, KNOWN_APPS, knownApp } from './appCatalog';
import { GLYPHS } from './glyphs';
import { inTurn, paletteOf } from './iconMaker';
import { artLookup, bestVersions, matchPicture, modesOf, PICTURES, pictureGroups, pictureItem, versionName } from './pictureCatalog';
import { contentBox, fitBox, folderOf, makeVersion, picturesOf, stemOf, stretchOf, toneOf } from './pictureMake';
import { PARTS, pictureNames, SLOT_IDS, SURFACES } from './surfacePreview';
import type { FileInfo } from './types';

const file = (path: string, size = 1) => ({ path, kind: 'image', density: 'xxhdpi', rev: 1, width: 60, height: 60, size }) as unknown as FileInfo;
const item = (id: string) => pictureItem(id)!;

/** Pixels from a drawing in letters: `.` see-through, `#` white, `o` black, `r` red. */
function draw(...rows: string[]) {
  const colors: Record<string, number[]> = { '.': [0, 0, 0, 0], '#': [255, 255, 255, 255], o: [0, 0, 0, 255], r: [230, 30, 30, 255] };
  return { data: new Uint8ClampedArray(rows.flatMap((row) => [...row].flatMap((c) => colors[c]))), w: rows[0].length, h: rows.length };
}
const pixel = (data: Uint8ClampedArray, i: number) => [...data.slice(i * 4, i * 4 + 4)];

describe('picture catalogue', () => {
  it('has every item and every file once', () => {
    expect(new Set(PICTURES.map((p) => p.id)).size).toBe(PICTURES.length);
    const names = PICTURES.flatMap((p) => p.versions.map((v) => `${p.parts[0]} ${v.name}`));
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
  });

  it('can draw every item', () => {
    for (const p of PICTURES) {
      expect(GLYPHS[p.glyph], p.id).toBeTruthy();
      expect(p.versions.length, p.id).toBeGreaterThan(0);
      expect(p.parts.length, p.id).toBeGreaterThan(0);
      for (const v of p.versions) expect(v.name, p.id).toMatch(/^[a-z0-9_.]+$/);
    }
  });

  it('puts every item in a group of its screen', () => {
    const shown = SURFACES.flatMap((s) => pictureGroups(s.id).flatMap((g) => g.items));
    expect(shown).toHaveLength(PICTURES.length);
  });

  it('names dark versions like the phone does', () => {
    const [light] = PICTURES.flatMap((p) => p.versions).filter((v) => v.name.startsWith('miuix_action_icon'));
    expect(versionName(light, 'light')).toMatch(/_light$/);
    expect(versionName(light, 'night')).toMatch(/_dark$/);
    expect(versionName(item('wifi').versions[0], 'night')).toBe('stat_sys_wifi_signal_0');
    expect(modesOf(PARTS.icons)).toEqual(['light']);
  });

  it('shows the full signal, for what is behind it', () => {
    expect(bestVersions(item('wifi'))[0].name).toBe('stat_sys_wifi_signal_4');
    expect(bestVersions(item('wifi'), true)[0].name).toBe('stat_sys_wifi_signal_4_darkmode');
    const files = [file('com.android.systemui!/res/drawable-xxhdpi/stat_sys_wifi_signal_4.png'), file('icons!/res/drawable-xxhdpi/com.android.mms.png')];
    const art = artLookup(files, 'light');
    expect(art.item('wifi')).toBe(files[0]);
    expect(art.item('signal')).toBeUndefined();
    expect(art.app(['com.google.android.apps.messaging', 'com.android.mms'])).toBe(files[1]);
  });
});

describe('sorting pictures into place', () => {
  it('goes by the phone’s file name or by the name shown here', () => {
    const hit = matchPicture('stat_sys_wifi_signal_2_darkmode.png', PICTURES)!;
    expect([hit.item.id, hit.version?.name]).toEqual(['wifi', 'stat_sys_wifi_signal_2_darkmode']);
    expect(matchPicture('Wi-Fi.png', PICTURES)?.item.id).toBe('wifi');
    expect(matchPicture('wi fi.webp', PICTURES)?.version).toBeUndefined();
    expect(matchPicture('miuix_action_icon_search_dark.png', PICTURES)?.item).toBe(matchPicture('miuix_action_icon_search_light.png', PICTURES)?.item);
    expect(matchPicture('holiday.png', PICTURES)).toBeUndefined();
    expect(matchPicture('---.png', PICTURES)).toBeUndefined();
  });

  it('knows apps by package and by name, and does not take any dot for a package', () => {
    expect(matchApp('Messages.png', KNOWN_APPS)?.packages).toContain('com.android.mms');
    expect(matchApp('com.android.mms.png', KNOWN_APPS)).toEqual({ packages: ['com.android.mms'], label: 'Messages' });
    expect(matchApp('com.example.app.png', KNOWN_APPS)).toEqual({ packages: ['com.example.app'], label: 'com.example.app' });
    for (const name of ['photo.final.png', 'IMG.2024.jpg', 'holiday.png']) expect(matchApp(name, KNOWN_APPS), name).toBeUndefined();
  });

  it('has every app and package once', () => {
    for (const list of [KNOWN_APPS.map((a) => a.label), KNOWN_APPS.flatMap((a) => a.packages.map((p) => p.toLowerCase()))]) expect(list.filter((n, i) => list.indexOf(n) !== i)).toEqual([]);
    for (const app of KNOWN_APPS) {
      expect(app.color, app.label).toMatch(/^#[0-9a-f]{6}$/);
      expect(GLYPHS[app.glyph], app.label).toBeTruthy();
      expect(knownApp(app.packages[0].toUpperCase())).toBe(app);
    }
    expect(HOME_SCREEN).toHaveLength(24);
  });
});

describe('files of a part', () => {
  const packed = [file('com.android.mms!/res/drawable-xxhdpi/bubble.9.png'), file('com.android.mms!/nightmode/res/drawable-xhdpi/bubble.png'), file('com.android.mmsx!/res/drawable-xxhdpi/bubble.png')];

  it('are found in every size and mode', () => {
    expect(stemOf('a!/res/Bubble.9.PNG')).toBe('bubble');
    expect(picturesOf(packed, 'com.android.mms', new Set(['bubble']))).toEqual(packed.slice(0, 2));
    expect(picturesOf(packed, 'com.android.mms', new Set(['bubble']), 'night')).toEqual([packed[1]]);
  });

  it('go into the archive, or the folder of an unpacked theme', () => {
    expect(folderOf(packed, 'com.android.mms', 'night')).toBe('com.android.mms!/nightmode/res/drawable-xxhdpi/');
    expect(folderOf([file('com.android.mms/res/x.png')], 'com.android.mms', 'light')).toBe('com.android.mms/res/drawable-xxhdpi/');
  });

  it('are light and dark pictures of their own only when they differ', () => {
    const { part, names } = pictureNames('chatIn', () => false)!;
    const both = (light: number, night: number) => [file(`${part}!/res/drawable-xxhdpi/${names[0]}.png`, light), file(`${part}!/nightmode/res/drawable-xxhdpi/${names[0]}.png`, night)];
    expect(ownPictures(both(10, 20), 'chatIn')).toBe(true);
    expect(ownPictures(both(10, 10), 'chatIn')).toBe(false);
    expect(ownPictures(both(10, 20).slice(0, 1), 'chatIn')).toBe(false);
  });

  it('have a name for every spot that takes a picture', () => {
    for (const id of SLOT_IDS) {
      const target = pictureNames(id, () => false);
      if (target) expect(target.names, id).toHaveLength(1);
    }
  });
});

describe('making versions', () => {
  it('finds the drawing and its tone', () => {
    const { data, w, h } = draw('....', '.##.', '.#..', '....');
    expect(contentBox(data, w, h)).toEqual({ x: 1, y: 1, w: 2, h: 2 });
    expect(contentBox(draw('..', '..').data, 2, 2)).toBeNull();
    expect(toneOf(data)).toEqual({ grey: true, light: 255 });
    expect(toneOf(draw('rr').data).grey).toBe(false);
  });

  it('turns one icon white, black or into a shape, but keeps its colours', () => {
    const make = (letter: string, how: 'white' | 'black' | 'ink' | 'shape', mode: 'light' | 'night' = 'light') => {
      const { data } = draw(letter);
      makeVersion(data, 1, { x: 0, y: 0, w: 1, h: 1 }, { make: how }, mode);
      return pixel(data, 0).slice(0, 3);
    };
    expect(make('#', 'black')).toEqual([0, 0, 0]);
    expect(make('o', 'white')).toEqual([255, 255, 255]);
    expect(make('#', 'white')).toEqual([255, 255, 255]);
    expect(make('#', 'ink')).toEqual([0, 0, 0]);
    expect(make('o', 'ink', 'night')).toEqual([255, 255, 255]);
    expect(make('r', 'black')).toEqual([230, 30, 30]);
    expect(make('r', 'shape')).toEqual([0, 0, 0]);
  });

  it('fades what is beyond the level, from the right or from the top', () => {
    const faded = (fill: 'right' | 'up') => {
      const { data } = draw('##', '##');
      makeVersion(data, 2, { x: 0, y: 0, w: 2, h: 2 }, { make: 'white', level: 0.5 }, 'light', fill);
      return [0, 1, 2, 3].map((i) => pixel(data, i)[3] < 255);
    };
    expect(faded('right')).toEqual([false, true, false, true]);
    expect(faded('up')).toEqual([true, true, false, false]);
  });

  it('fits a drawing in the middle, and leaves one made for the frame alone', () => {
    const frame = { width: 90, height: 90 };
    const loose = fitBox({ width: 400, height: 200 }, { x: 100, y: 50, w: 200, h: 100 }, frame, 1);
    expect(loose.from).toEqual({ x: 100, y: 50, w: 200, h: 100 });
    expect(loose.to.x).toBeCloseTo(0);
    expect(loose.to.w / loose.to.h).toBeCloseTo(2);
    expect(loose.to.y * 2 + loose.to.h).toBeCloseTo(90);
    expect(fitBox({ width: 180, height: 180 }, { x: 10, y: 10, w: 160, h: 160 }, frame, 1).to).toEqual({ x: 0, y: 0, w: 90, h: 90 });
  });

  it('stretches an even shape between its corners, and no drawing', () => {
    const shape = draw('.####.', '######', '######', '######', '.####.');
    expect(stretchOf(shape.data, shape.w, shape.h)).toEqual({ xDivs: [[1, 5]], yDivs: [[1, 4]], padding: null });
    const drawing = draw('#.r.', '.o.#', 'r.#.', '.#.o');
    expect(stretchOf(drawing.data, drawing.w, drawing.h)).toBeNull();
  });
});

describe('colours for icon sets', () => {
  it('come from the picture, one per hue', () => {
    const pixels = [...Array(30).fill([220, 40, 40, 255]), ...Array(20).fill([40, 60, 220, 255]), ...Array(50).fill([128, 128, 128, 255])].flat();
    const [first, second] = paletteOf(pixels);
    expect(parseInt(first.slice(1, 3), 16)).toBeGreaterThan(parseInt(first.slice(5, 7), 16));
    expect(parseInt(second.slice(5, 7), 16)).toBeGreaterThan(parseInt(second.slice(1, 3), 16));
    expect(paletteOf(pixels).length).toBeGreaterThanOrEqual(3);
    expect(paletteOf([128, 128, 128, 255])).toHaveLength(1);
    // Neither do a few coloured specks in a black and white photo.
    const photo = Array.from({ length: 4000 }, (_, i) => (i < 2 ? [200, 200, 20, 255] : [90, 90, 90, 255])).flat();
    expect(paletteOf(photo)).toEqual(paletteOf([128, 128, 128, 255]));
  });

  it('differ between neighbours, beside and below', () => {
    const few = ['a', 'b', 'c', 'd'];
    const grid = Array.from({ length: 24 }, (_, i) => inTurn(few, i));
    for (let i = 0; i < 24; i++) {
      if (i % 4 < 3) expect(grid[i]).not.toBe(grid[i + 1]);
      if (i + 4 < 24) expect(grid[i]).not.toBe(grid[i + 4]);
    }
  });
});
