// What the phone makes of an app the theme has no icon for: its own icon is
// recoloured and moved as transform_config.xml says, cut to icon_mask.png, put
// on icon_background.png and icon_pattern.png and framed by icon_border.png.
// Works on plain pixels, so the preview can be tested without a phone.
import { hslToHex, rgbToHsl } from './iconMaker';

/** A picture: four bytes per pixel, not premultiplied. */
export interface Raster {
  w: number;
  h: number;
  data: Uint8ClampedArray;
}
export const blank = (w: number, h = w): Raster => ({ w, h, data: new Uint8ClampedArray(w * h * 4) });

/** transform_config.xml counts in the 90 × 90 icons phones once had. */
export const GRID = 90;
/** How much of the icon's square an app's own picture fills before the theme moves it: an even plate, or a shape with an outline of its own. Close to, not exactly, what each phone uses. */
const REGULAR = 0.93;
const IRREGULAR = 0.8;

// ---------- transform_config.xml ----------

export interface IconFilter {
  name: string;
  params: Record<string, string>;
}

export interface IconTransform {
  /** Where the icon's points go, on the 90 × 90 grid. */
  points: { from: [number, number]; to: [number, number] }[];
  scale: [number, number];
  skew: [number, number];
  rotate: [number, number, number];
  camera: [number, number];
  filters: IconFilter[];
}

export const STILL: IconTransform = { points: [], scale: [1, 1], skew: [0, 0], rotate: [0, 0, 0], camera: [0, 0], filters: [] };

/** What a parsed transform_config.xml does to an icon. */
export function readTransform(root: Element | null): IconTransform {
  if (!root) return STILL;
  const tags = (name: string) => Array.from(root.children).filter((c) => c.tagName === name);
  const number = (name: string, other: number) => {
    const v = parseFloat(tags(name).at(-1)?.getAttribute('value') ?? '');
    return Number.isFinite(v) ? v : other;
  };
  const points = Array.from(tags('PointsMapping').at(-1)?.children ?? [])
    .filter((p) => p.tagName === 'Point')
    .map((p) => {
      const n = (a: string) => parseFloat(p.getAttribute(a) ?? '') || 0;
      return { from: [n('fromX'), n('fromY')] as [number, number], to: [n('toX'), n('toY')] as [number, number] };
    });
  const filters = Array.from(tags('IconFilters').at(-1)?.children ?? [])
    .filter((f) => f.tagName === 'Filter')
    .map((f) => ({
      name: f.getAttribute('name') ?? '',
      params: Object.fromEntries(
        Array.from(f.children)
          .filter((p) => p.tagName === 'Param')
          .map((p) => [p.getAttribute('name') ?? '', p.getAttribute('value') ?? '']),
      ),
    }));
  return {
    // The phone takes one to four points and ignores a longer list.
    points: points.length <= 4 ? points : [],
    scale: [number('ScaleX', 1), number('ScaleY', 1)],
    skew: [number('SkewX', 0), number('SkewY', 0)],
    rotate: [number('RotateX', 0), number('RotateY', 0), number('RotateZ', 0)],
    camera: [number('CameraX', 0), number('CameraY', 0)],
    filters,
  };
}

/** A plain resize and shift, which is what most themes use the file for. */
export interface Placing {
  /** 1 leaves the icon's size alone. */
  scale: number;
  /** To the right and down, on the 90 × 90 grid. */
  x: number;
  y: number;
}

/** The size and place a transform gives an icon, or null when it also turns or bends it. */
export function placingOf(t: IconTransform): Placing | null {
  const m = matrixOf(t);
  if (Math.abs(m[1]) + Math.abs(m[3]) > 1e-4 || Math.abs(m[6]) + Math.abs(m[7]) > 1e-6 || Math.abs(m[0] - m[4]) > 0.02) return null;
  const scale = (m[0] + m[4]) / 2;
  const middle = GRID / 2;
  return { scale, x: m[0] * middle + m[2] - middle, y: m[4] * middle + m[5] - middle };
}

const EMPTY = '<?xml version="1.0" encoding="utf-8"?>\n<IconTransform>\n</IconTransform>\n';
/** Whether a file still does something without the parts that were taken out. */
const says = (xml: string) => /<(PointsMapping|IconFilters|Config|(Scale|Skew|Rotate|Camera|Overrided)\w+)\b/.test(xml);

/** `block` as the first thing in a transform_config.xml, or null when it cannot be put in. */
function putFirst(xml: string, block: string): string | null {
  const open = /<IconTransform\b[^>]*?(\/?)>/.exec(xml);
  if (!open) return null;
  const [start, end] = [xml.slice(0, open.index), xml.slice(open.index + open[0].length)];
  return open[1] ? `${start}<IconTransform>${block}</IconTransform>${end}` : `${start}${open[0]}${block}${end.replace(/^[ \t]*\r?\n/, '')}`;
}

const MOVES = /[ \t]*<(PointsMapping|ScaleX|ScaleY|SkewX|SkewY|TransX|TransY|RotateX|RotateY|RotateZ|CameraX|CameraY)\b(?:[^>]*\/>|[^>]*>[\s\S]*?<\/\1\s*>)[ \t]*\r?\n?/g;

/**
 * transform_config.xml with icons resized and shifted, and the rest of the file
 * (colour filters, settings) left as it is. Null when nothing is left to say.
 * `<ScaleX>` would shrink towards the corner, so the corners are mapped instead.
 */
export function withPlacing(xml: string | null, { scale, x, y }: Placing): string | null {
  const still = Math.abs(scale - 1) < 0.001 && Math.abs(x) < 0.01 && Math.abs(y) < 0.01;
  const rest = (xml ?? EMPTY).replace(MOVES, '');
  if (still) return says(rest) ? rest : null;
  const [low, high] = [(GRID * (1 - scale)) / 2, (GRID * (1 + scale)) / 2];
  const at = (v: number) => String(+v.toFixed(2));
  const point = (fx: number, fy: number) => `        <Point fromX="${fx}" fromY="${fy}" toX="${at((fx ? high : low) + x)}" toY="${at((fy ? high : low) + y)}"/>\n`;
  const block = `\n    <PointsMapping>\n${point(0, 0)}${point(0, GRID)}${point(GRID, 0)}${point(GRID, GRID)}    </PointsMapping>\n`;
  return putFirst(rest, block) ?? putFirst(EMPTY, block);
}

const FILTERS = /[ \t]*<IconFilters\b(?:[^>]*\/>|[^>]*>[\s\S]*?<\/IconFilters\s*>)[ \t]*\r?\n?/g;
const escaped = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

/** transform_config.xml with other colour filters, and the rest of the file left as it is. Null when nothing is left to say. */
export function withFilters(xml: string | null, filters: IconFilter[]): string | null {
  const rest = (xml ?? EMPTY).replace(FILTERS, '');
  if (!filters.length) return says(rest) ? rest : null;
  const body = filters.map((f) => `        <Filter name="${escaped(f.name)}">\n${Object.entries(f.params).map(([k, v]) => `            <Param name="${escaped(k)}" value="${escaped(v)}"/>\n`).join('')}        </Filter>\n`);
  const block = `\n    <IconFilters>\n${body.join('')}    </IconFilters>\n`;
  return putFirst(rest, block) ?? putFirst(EMPTY, block);
}

// ---------- moving pixels ----------

/** Row by row; maps (x, y, 1). */
type Matrix = [number, number, number, number, number, number, number, number, number];

const times = (a: Matrix, b: Matrix): Matrix => [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => a[r * 3] * b[c] + a[r * 3 + 1] * b[c + 3] + a[r * 3 + 2] * b[c + 6])) as Matrix;

function inverse(m: Matrix): Matrix | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (Math.abs(det) < 1e-9) return null;
  return [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d].map((v) => v / det) as Matrix;
}

/** Solves `rows` · x = the last column, or null when it cannot. */
function solve(rows: number[][]): number[] | null {
  const n = rows.length;
  for (let i = 0; i < n; i++) {
    const best = rows.slice(i).reduce((at, r, k) => (Math.abs(r[i]) > Math.abs(rows[at][i]) ? i + k : at), i);
    if (Math.abs(rows[best][i]) < 1e-9) return null;
    [rows[i], rows[best]] = [rows[best], rows[i]];
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const k = rows[r][i] / rows[i][i];
      for (let c = i; c <= n; c++) rows[r][c] -= k * rows[i][c];
    }
  }
  return rows.map((r, i) => r[n] / r[i]);
}

const SAME: Matrix = [1, 0, 0, 0, 1, 0, 0, 0, 1];
/** How far the eye is from an icon that is turned in space, on the grid. */
const EYE = 288;

/** What a transform does to a point of the icon, on the 90 × 90 grid. */
export function matrixOf(t: IconTransform): Matrix {
  const p = t.points;
  if (p.length) {
    let v: number[] | null;
    if (p.length === 1) v = [1, 0, p[0].to[0] - p[0].from[0], 0, 1, p[0].to[1] - p[0].from[1], 0, 0];
    else if (p.length === 2) {
      // Turned, resized and moved.
      const s = solve(p.flatMap(({ from: [x, y], to: [u, w] }) => [[x, -y, 1, 0, u], [y, x, 0, 1, w]]));
      v = s && [s[0], -s[1], s[2], s[1], s[0], s[3], 0, 0];
    } else if (p.length === 3) {
      const row = (axis: 0 | 1) => solve(p.map(({ from: [x, y], to }) => [x, y, 1, to[axis]]));
      const [a, b] = [row(0), row(1)];
      v = a && b && [...a, ...b, 0, 0];
    } else v = solve(p.flatMap(({ from: [x, y], to: [u, w] }) => [[x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -w * x, -w * y, w]]));
    return v ? ([...v, 1] as Matrix) : SAME;
  }
  const [rx, ry, rz] = t.rotate.map((d) => (d * Math.PI) / 180);
  const [c, s] = [Math.cos, Math.sin];
  const turnX: Matrix = [1, 0, 0, 0, c(rx), 0, 0, s(rx) / EYE, 1];
  const turnY: Matrix = [c(ry), 0, 0, 0, 1, 0, -s(ry) / EYE, 0, 1];
  // Counted against the clock.
  const turnZ: Matrix = [c(rz), s(rz), 0, -s(rz), c(rz), 0, 0, 0, 1];
  const [mx, my] = [GRID / 2 + t.camera[0], GRID / 2 + t.camera[1]];
  const turned = times(turnX, times(turnY, turnZ));
  const about = times([1, 0, mx, 0, 1, my, 0, 0, 1], times(turned, [1, 0, -mx, 0, 1, -my, 0, 0, 1]));
  return times([1, t.skew[0], 0, t.skew[1], 1, 0, 0, 0, 1], times([t.scale[0], 0, 0, 0, t.scale[1], 0, 0, 0, 1], about));
}

/** `from` drawn onto a square of `size`, where `m` maps its pixels to the square's. */
function drawn(from: Raster, size: number, m: Matrix): Raster {
  const out = blank(size);
  const back = inverse(m);
  if (!back) return out;
  const { w, h, data } = from;
  // Shrinking needs a look at more than one spot per pixel.
  const step = Math.hypot(back[0], back[3]);
  const n = Math.min(4, Math.max(2, Math.ceil(step)));
  const sum = [0, 0, 0, 0];
  const add = (x: number, y: number, k: number) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const i = (y * w + x) * 4;
    const a = data[i + 3] * k;
    sum[0] += data[i] * a;
    sum[1] += data[i + 1] * a;
    sum[2] += data[i + 2] * a;
    sum[3] += a;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      sum.fill(0);
      for (let s = 0; s < n * n; s++) {
        const [px, py] = [x + ((s % n) + 0.5) / n, y + (Math.floor(s / n) + 0.5) / n];
        const z = back[6] * px + back[7] * py + back[8];
        if (z <= 0) continue;
        const [sx, sy] = [(back[0] * px + back[1] * py + back[2]) / z - 0.5, (back[3] * px + back[4] * py + back[5]) / z - 0.5];
        const [ix, iy] = [Math.floor(sx), Math.floor(sy)];
        const [fx, fy] = [sx - ix, sy - iy];
        add(ix, iy, (1 - fx) * (1 - fy));
        add(ix + 1, iy, fx * (1 - fy));
        add(ix, iy + 1, (1 - fx) * fy);
        add(ix + 1, iy + 1, fx * fy);
      }
      if (!sum[3]) continue;
      const i = (y * size + x) * 4;
      for (let c = 0; c < 3; c++) out.data[i + c] = sum[c] / sum[3];
      out.data[i + 3] = sum[3] / (n * n);
    }
  }
  return out;
}

/** A picture stretched to a square of `size`, as the phone does with the theme's pieces. */
export const fitted = (from: Raster, size: number): Raster => (from.w === size && from.h === size ? from : drawn(from, size, [size / from.w, 0, 0, 0, size / from.h, 0, 0, 0, 1]));

/** An app's own icon in the icon square: a layered (adaptive) one fills it, any other is resized by what is drawn on it. */
export function placeApp(icon: Raster, size: number, layered: boolean): Raster {
  if (layered) return fitted(icon, size);
  const { w, h, data } = icon;
  const solid = (x: number, y: number, above: number) => data[(y * w + x) * 4 + 3] > above;
  let [left, top, right, bottom] = [w, h, -1, -1];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (solid(x, y, 144)) {
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = y;
      }
  let k = Math.min(1, (REGULAR * size) / Math.max(w, h));
  if (right >= 0) {
    const [cw, ch] = [right - left + 1, bottom - top + 1];
    // A plate is about square and its sides are solid around their middle.
    let even = cw >= ch * 0.8 && ch >= cw * 0.8;
    const run = (from: number, length: number, side: (at: number) => boolean) => {
      for (let at = from + Math.floor((length * 2) / 7); even && at < from + Math.floor((length * 5) / 7); at++) even = side(at);
    };
    run(left, right - left, (x) => solid(x, top, 49) && solid(x, bottom, 49));
    run(top, bottom - top, (y) => solid(left, y, 49) && solid(right, y, 49));
    k = ((even ? REGULAR : IRREGULAR) * size) / Math.max(cw, ch);
  }
  return drawn(icon, size, [k, 0, (size - w * k) / 2, 0, k, (size - h * k) / 2, 0, 0, 1]);
}

// ---------- colour filters ----------

/** The pictures a filter names (`a.png|b.png`), which the phone picks one of for every app. */
export type FilterImage = (names: string[]) => Raster | undefined;

const channels = (text: string | undefined, other: number[]) => {
  const m = /^#([0-9a-f]{2})?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(text?.trim() ?? '');
  return m ? [m[2], m[3], m[4], m[1] ?? 'ff'].map((x) => parseInt(x, 16)) : other;
};
const within = (v: number, low = 0, high = 1) => Math.min(high, Math.max(low, v));

function grayScale({ data }: Raster, p: Record<string, string>) {
  const [black, white] = [channels(p.BlackColor, [0, 0, 0, 255]), channels(p.WhiteColor, [255, 255, 255, 255])];
  for (let i = 0; i < data.length; i += 4) {
    const k = (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) / 255;
    const at = (c: number) => black[c] + (white[c] - black[c]) * k;
    const alpha = (data[i + 3] * at(3)) / 255;
    for (let c = 0; c < 3; c++) data[i + c] = at(c);
    data[i + 3] = alpha;
  }
}

function hsl({ data }: Raster, p: Record<string, string>) {
  const n = (name: string) => (p[name] === undefined ? null : parseFloat(p[name]) || 0);
  const [hue, sat, light] = [n('HueModify'), n('SaturationModify'), n('LightnessModify')];
  const [hueBy, satBy, lightBy] = [n('HueAdjust'), n('SaturationAdjust'), n('LightnessAdjust')].map((v) => v ?? 0);
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue;
    let [h, s, l] = rgbToHsl([data[i], data[i + 1], data[i + 2]]);
    h = hue ?? (h + hueBy + 360) % 360;
    const up = satBy / 100;
    s = sat !== null ? sat / 100 : within(up <= 0 ? s * (1 + up) : s * (1 + Math.min(1, up * 2)) + Math.max(0, up * 2 - 1));
    const by = within(lightBy / 100, -1);
    l = light !== null ? light / 100 : by > 0 ? 1 - (1 - l) * (1 - by) : l * (1 + by);
    const hex = hslToHex(h, within(s), within(l));
    for (let c = 0; c < 3; c++) data[i + c] = parseInt(hex.slice(1 + c * 2, 3 + c * 2), 16);
  }
}

const BLENDS: Record<string, (under: number, over: number) => number> = {
  normal: (_, over) => over,
  multiply: (a, b) => a * b,
  screen: (a, b) => a + b - a * b,
  darken: Math.min,
  lighten: Math.max,
  overlay: (a, b) => (a < 0.5 ? 2 * a * b : 1 - 2 * (1 - a) * (1 - b)),
};
/** How much of the picture on top and of the one below stays, by how solid they are. */
const MODES: Record<string, (top: number, under: number) => [number, number]> = {
  SRC: () => [1, 0],
  DST: () => [0, 1],
  SRC_OVER: (t) => [1, 1 - t],
  DST_OVER: (_, u) => [1 - u, 1],
  SRC_IN: (_, u) => [u, 0],
  DST_IN: (t) => [0, t],
  SRC_OUT: (_, u) => [1 - u, 0],
  DST_OUT: (t) => [0, 1 - t],
  SRC_ATOP: (t, u) => [u, 1 - t],
  DST_ATOP: (t, u) => [1 - u, t],
  XOR: (t, u) => [1 - u, 1 - t],
};

function blendImage(icon: Raster, p: Record<string, string>, image: Raster) {
  const blend = BLENDS[(p.BlendTypeName || 'normal').toLowerCase()];
  const mode = MODES[(p.PorterDuffMode || 'SRC_ATOP').toUpperCase()];
  const other = fitted(image, icon.w).data;
  const onTop = p.IsInputImageOnTop !== 'false';
  const { data } = icon;
  for (let i = 0; i < data.length; i += 4) {
    const [top, under] = onTop ? [other, data] : [data, other];
    const [ta, ua] = [top[i + 3] / 255, under[i + 3] / 255];
    const [kt, ku] = mode(ta, ua);
    const alpha = within(ta * kt + ua * ku);
    for (let c = 0; c < 3; c++) {
      const [t, u] = [top[i + c] / 255, under[i + c] / 255];
      data[i + c] = alpha ? ((blend(u, t) * ta * kt + u * ua * ku) / alpha) * 255 : 0;
    }
    data[i + 3] = alpha * 255;
  }
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Whether the preview can do what a filter does. */
export const knownFilter = ({ name, params }: IconFilter) => same(name, 'GrayScale') || (same(name, 'Hsl') && params.useHsv !== 'true') || (same(name, 'BlendImage') && !!params.InputImage && (params.BlendTypeName || 'normal').toLowerCase() in BLENDS && (params.PorterDuffMode || 'SRC_ATOP').toUpperCase() in MODES);

function filter(icon: Raster, filters: IconFilter[], image: FilterImage) {
  for (const f of filters.filter(knownFilter)) {
    if (same(f.name, 'GrayScale')) grayScale(icon, f.params);
    else if (same(f.name, 'Hsl')) hsl(icon, f.params);
    else {
      const other = image(f.params.InputImage.split('|').filter(Boolean));
      if (other) blendImage(icon, f.params, other);
    }
  }
}

// ---------- putting it together ----------

export type Piece = 'mask' | 'background' | 'pattern' | 'border';
export type Pieces = Partial<Record<Piece, Raster>>;
/** The files the pieces are read from. */
export const PIECE_FILES: Record<Piece, string> = { mask: 'icon_mask', background: 'icon_background', pattern: 'icon_pattern', border: 'icon_border' };

/** The shape HyperOS cuts icons to when a theme brings none. */
export function phoneMask(size: number): Raster {
  const out = blank(size);
  const half = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [u, v] = [Math.abs(x + 0.5 - half) / (half * REGULAR), Math.abs(y + 0.5 - half) / (half * REGULAR)];
      // Half a pixel to each side of the outline.
      const edge = (1 - (u ** 5 + v ** 5) ** 0.2) * half * REGULAR + 0.5;
      out.data[(y * size + x) * 4 + 3] = within(edge) * 255;
    }
  }
  return out;
}

function over(out: Raster, top: Raster, tint?: number[]) {
  for (let i = 0; i < out.data.length; i += 4) {
    const a = top.data[i + 3] / 255;
    if (!a) continue;
    const under = (out.data[i + 3] / 255) * (1 - a);
    const alpha = a + under;
    for (let c = 0; c < 3; c++) out.data[i + c] = (top.data[i + c] * (tint?.[c] ?? 1) * a + out.data[i + c] * under) / alpha;
    out.data[i + 3] = alpha * 255;
  }
}

/** The colour the phone gives icon_background.png: the icon's average, dimmed. A grey icon leaves it black. */
function backgroundTint(icon: Raster): number[] {
  const sum = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < icon.data.length; i += 4) {
    if (!icon.data[i + 3] || !(icon.data[i] | icon.data[i + 1] | icon.data[i + 2])) continue;
    n++;
    for (let c = 0; c < 3; c++) sum[c] += icon.data[i + c];
  }
  const [r, g, b] = sum.map((v) => v / Math.max(1, n));
  const [high, low] = [Math.max(r, g, b), Math.min(r, g, b)];
  if (!high || (high - low) / high < 0.02) return [0, 0, 0];
  // Only a few greens and blues are used, whatever the icon's hue is: 100–110 and 190–274.
  const hue = rgbToHsl([r, g, b])[0];
  let turn = (hue * 94) / 360;
  turn = turn <= 10 ? 100 + turn : 180 + turn;
  // Saturation 0.4 and brightness 0.6, as light goes.
  const hex = hslToHex(turn, 0.25, 0.48);
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
}

/** An app's own icon as the phone would show it in this theme. `icon` is square and already placed (placeApp). */
export function throughMask(icon: Raster, pieces: Pieces, look: IconTransform, image: FilterImage = () => undefined): Raster {
  const size = icon.w;
  let base: Raster = { w: size, h: size, data: new Uint8ClampedArray(icon.data) };
  filter(base, look.filters, image);
  const m = matrixOf(look);
  if (m.some((v, i) => Math.abs(v - SAME[i]) > 1e-6)) {
    const k = size / GRID;
    base = drawn(base, size, times([k, 0, 0, 0, k, 0, 0, 0, 1], times(m, [1 / k, 0, 0, 0, 1 / k, 0, 0, 0, 1])));
  }
  const piece = (p: Piece) => pieces[p] && fitted(pieces[p], size);
  const mask = piece('mask');
  if (mask) for (let i = 3; i < base.data.length; i += 4) base.data[i] = (base.data[i] * mask.data[i]) / 255;
  const out = blank(size);
  const [background, pattern, border] = [piece('background'), piece('pattern'), piece('border')];
  if (background) over(out, background, backgroundTint(base));
  if (pattern) over(out, pattern);
  over(out, base);
  if (border) over(out, border);
  return out;
}
