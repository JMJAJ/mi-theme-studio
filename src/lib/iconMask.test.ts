import { describe, expect, it } from 'vitest';
import { blank, GRID, knownFilter, matrixOf, placeApp, phoneMask, placingOf, readTransform, STILL, throughMask, withFilters, withPlacing, type Raster } from './iconMask';
import { parseXml } from './testDom';

const read = (xml: string) => readTransform(parseXml(xml)[0]);
const at = (r: Raster, x: number, y: number) => Array.from(r.data.slice((y * r.w + x) * 4, (y * r.w + x) * 4 + 4));

/** A square of one colour, `inset` pixels from the edges. */
function plate(size: number, [red, green, blue, alpha]: number[], inset = 0): Raster {
  const out = blank(size);
  for (let y = inset; y < size - inset; y++) for (let x = inset; x < size - inset; x++) out.data.set([red, green, blue, alpha], (y * size + x) * 4);
  return out;
}
/** The square that is drawn on, as [left, top, right, bottom]. */
function drawnBox(r: Raster) {
  const box = [r.w, r.h, -1, -1];
  for (let y = 0; y < r.h; y++)
    for (let x = 0; x < r.w; x++)
      if (r.data[(y * r.w + x) * 4 + 3] > 127) {
        box[0] = Math.min(box[0], x);
        box[1] = Math.min(box[1], y);
        box[2] = Math.max(box[2], x + 1);
        box[3] = Math.max(box[3], y + 1);
      }
  return box;
}
const move = (m: number[], x: number, y: number) => {
  const z = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / z, (m[3] * x + m[4] * y + m[5]) / z];
};

const SMALL = `<?xml version="1.0" encoding="utf-8"?>
<IconTransform>
    <!-- smaller, and up -->
    <PointsMapping>
        <Point fromX="0" fromY="0" toX="25" toY="20"/>
        <Point fromX="0" fromY="90" toX="25" toY="60"/>
        <Point fromX="90" fromY="0" toX="65" toY="20"/>
        <Point fromX="90" fromY="90" toX="65" toY="60"/>
    </PointsMapping>
    <Config name="UseModIcon" value="false"/>
    <IconFilters>
        <Filter name="Hsl">
            <Param name="SaturationAdjust" value="-100"/>
        </Filter>
    </IconFilters>
</IconTransform>
`;

describe('transform_config.xml', () => {
  it('reads where icons go', () => {
    const t = read(SMALL);
    expect(t.points).toHaveLength(4);
    expect(t.filters).toEqual([{ name: 'Hsl', params: { SaturationAdjust: '-100' } }]);
    const place = placingOf(t)!;
    expect(place.scale).toBeCloseTo(40 / 90, 4);
    expect(place.x).toBeCloseTo(0, 4);
    expect(place.y).toBeCloseTo(-5, 4);
    expect(placingOf(STILL)).toEqual({ scale: 1, x: 0, y: 0 });
  });

  it('maps every number of points onto their places', () => {
    const points = [[0, 0, 10, 5], [90, 0, 80, 12], [0, 90, 4, 85], [90, 90, 88, 70]];
    for (const n of [1, 2, 3, 4]) {
      const xml = `<IconTransform><PointsMapping>${points.slice(0, n).map(([a, b, c, d]) => `<Point fromX="${a}" fromY="${b}" toX="${c}" toY="${d}"/>`).join('')}</PointsMapping></IconTransform>`;
      const m = matrixOf(read(xml));
      for (const [a, b, c, d] of points.slice(0, n)) {
        const [x, y] = move(m, a, b);
        expect(x).toBeCloseTo(c, 3);
        expect(y).toBeCloseTo(d, 3);
      }
    }
    expect(placingOf(read(`<IconTransform><PointsMapping>${points.map(([a, b, c, d]) => `<Point fromX="${a}" fromY="${b}" toX="${c}" toY="${d}"/>`).join('')}</PointsMapping></IconTransform>`))).toBeNull();
  });

  it('resizes about the corner and turns about the middle, as the phone does', () => {
    expect(move(matrixOf(read('<IconTransform><ScaleX value="0.5"/><ScaleY value="0.5"/></IconTransform>')), 90, 90)).toEqual([45, 45]);
    const turned = matrixOf(read('<IconTransform><RotateZ value="90"/></IconTransform>'));
    const [x, y] = move(turned, 90, 45);
    expect(x).toBeCloseTo(45, 4);
    expect(y).toBeCloseTo(0, 4);
    expect(placingOf(read('<IconTransform><RotateZ value="90"/></IconTransform>'))).toBeNull();
  });

  it('writes a size and place and keeps the rest of the file', () => {
    const next = withPlacing(SMALL, { scale: 0.6, x: 3, y: -2 })!;
    expect(next).toContain('UseModIcon');
    expect(next).toContain('SaturationAdjust');
    expect(next.match(/<PointsMapping>/g)).toHaveLength(1);
    const place = placingOf(read(next))!;
    expect(place.scale).toBeCloseTo(0.6, 3);
    expect(place.x).toBeCloseTo(3, 2);
    expect(place.y).toBeCloseTo(-2, 2);
    // Writing the same thing again changes nothing.
    expect(withPlacing(next, { scale: 0.6, x: 3, y: -2 })).toBe(next);
  });

  it('starts a file, and drops one that says nothing', () => {
    const made = withPlacing(null, { scale: 0.5, x: 0, y: 0 })!;
    expect(placingOf(read(made))!.scale).toBeCloseTo(0.5, 4);
    expect(withPlacing(made, { scale: 1, x: 0, y: 0 })).toBeNull();
    expect(withPlacing(SMALL, { scale: 1, x: 0, y: 0 })).toContain('SaturationAdjust');
    expect(placingOf(read(withPlacing('<IconTransform/>', { scale: 0.5, x: 0, y: 0 })!))!.scale).toBeCloseTo(0.5, 4);
    // Older ways to say it go, or they would add up.
    expect(withPlacing('<IconTransform><ScaleX value="0.5"/><RotateZ value="9"></RotateZ></IconTransform>', { scale: 0.5, x: 0, y: 0 })).not.toMatch(/ScaleX|RotateZ/);
  });
});

describe('colour filters in the file', () => {
  const tone = [{ name: 'GrayScale', params: { BlackColor: '#ff101820', WhiteColor: '#ffffffff' } }];
  it('are swapped without touching the size', () => {
    const next = withFilters(SMALL, tone)!;
    expect(read(next).filters).toEqual(tone);
    expect(placingOf(read(next))!.scale).toBeCloseTo(40 / 90, 4);
    expect(next).toContain('UseModIcon');
    expect(withFilters(next, tone)).toBe(next);
    expect(read(withFilters(next, [])!).filters).toEqual([]);
  });
  it('can be all the file is about', () => {
    const made = withFilters(null, tone)!;
    expect(read(made).filters).toEqual(tone);
    expect(withFilters(made, [])).toBeNull();
    expect(placingOf(read(withPlacing(made, { scale: 0.5, x: 0, y: 0 })!))!.scale).toBeCloseTo(0.5, 4);
  });
});

describe('an app the theme has no icon for', () => {
  const size = 90;
  const red = [220, 40, 40, 255];

  it('is placed by what is drawn on it', () => {
    const wide = (r: Raster) => drawnBox(r)[2] - drawnBox(r)[0];
    expect(wide(placeApp(plate(60, red), size, true))).toBe(90);
    // An even plate, whatever air it has around it.
    expect(wide(placeApp(plate(60, red, 10), size, false))).toBeCloseTo(84, -1);
    const disc = blank(60);
    for (let y = 0; y < 60; y++) for (let x = 0; x < 60; x++) if (Math.abs(x - 29.5) + Math.abs(y - 29.5) < 29) disc.data.set(red, (y * 60 + x) * 4);
    expect(wide(placeApp(disc, size, false))).toBeLessThan(wide(placeApp(plate(60, red, 10), size, false)));
  });

  it('is moved, cut to the mask and put between the plate and the frame', () => {
    const look = read(SMALL.replace(/<IconFilters>[\s\S]*<\/IconFilters>/, ''));
    const alone = throughMask(plate(size, red), {}, look);
    expect(drawnBox(alone)).toEqual([25, 20, 65, 60]);
    expect(at(alone, 45, 40)).toEqual(red);

    const border = blank(size);
    border.data.set([0, 0, 255, 255], (40 * size + 45) * 4);
    const all = throughMask(plate(size, red), { mask: plate(45, [0, 0, 0, 255], 15), pattern: plate(size, [10, 20, 30, 255]), border }, look);
    // The mask is stretched to the icon: 30 to 60 stay.
    expect(at(all, 28, 40)).toEqual([10, 20, 30, 255]);
    expect(at(all, 40, 40)).toEqual(red);
    expect(at(all, 45, 40)).toEqual([0, 0, 255, 255]);
  });

  it('gets the colours of the filters', () => {
    const grey = throughMask(plate(size, red), {}, { ...STILL, filters: [{ name: 'Hsl', params: { SaturationAdjust: '-100' } }] });
    const [r, g, b] = at(grey, 45, 45);
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(2);

    const ramp = { ...STILL, filters: [{ name: 'GrayScale', params: { BlackColor: '#ff000080', WhiteColor: '#00ffffff' } }] };
    expect(at(throughMask(plate(size, [0, 0, 0, 255]), {}, ramp), 45, 45)).toEqual([0, 0, 128, 255]);
    expect(at(throughMask(plate(size, [255, 255, 255, 255]), {}, ramp), 45, 45)[3]).toBe(0);

    const asked: string[][] = [];
    const picture = (names: string[]) => (asked.push(names), plate(10, [0, 200, 0, 255]));
    const under = throughMask(plate(size, red, 20), {}, { ...STILL, filters: [{ name: 'BlendImage', params: { InputImage: 'a.png|b.png', IsInputImageOnTop: 'false', PorterDuffMode: 'SRC_OVER' } }] }, picture);
    expect(asked).toEqual([['a.png', 'b.png']]);
    expect(at(under, 5, 5)).toEqual([0, 200, 0, 255]);
    expect(at(under, 45, 45)).toEqual(red);
  });

  it('is cut to the shape of the phone without a mask', () => {
    const mask = phoneMask(size);
    expect(at(mask, 45, 45)[3]).toBe(255);
    expect(at(mask, 0, 45)[3]).toBe(0);
    expect(at(mask, 45, 4)[3]).toBe(255);
    expect(at(mask, 7, 7)[3]).toBe(0);
  });

  it('knows which filters it cannot show', () => {
    expect(knownFilter({ name: 'GrayScale', params: {} })).toBe(true);
    expect(knownFilter({ name: 'Edges', params: {} })).toBe(false);
    expect(knownFilter({ name: 'BlendImage', params: { InputImage: 'a.png', BlendTypeName: 'SoftLight' } })).toBe(false);
  });

  it('keeps the grid the file counts in', () => expect(GRID).toBe(90));
});
