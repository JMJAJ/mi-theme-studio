// Icons made in the app: a symbol on a plate, in one look for a whole set.
// Everything is painted onto a canvas in the size the phone wants.
import { contrast } from './colorTokens';
import { GLYPHS, type GlyphId } from './glyphs';

export type Plate = 'squircle' | 'circle' | 'rounded' | 'leaf' | 'drop' | 'hexagon' | 'flower' | 'none' | 'picture';
export type PlateLook = 'solid' | 'gradient' | 'raised' | 'glass' | 'outline';
/** Where the colour of each icon comes from. */
export type Colouring = 'one' | 'wallpaper' | 'own';

export interface IconStyle {
  plate: Plate;
  look: PlateLook;
  colouring: Colouring;
  /** #rrggbb */
  main: string;
  /** #rrggbb; the end of a gradient when all icons share a colour. */
  second: string;
  /** Colour of the symbols, or null for what reads best on the plate. */
  ink: string | null;
  /** Line width of the symbols on their 24×24 grid. */
  weight: number;
  /** Closed parts of a symbol are filled in a paler tone. */
  duotone: boolean;
  /** Size of the symbol on its plate (0 to 1). */
  scale: number;
  /** Icons that come without a plate, like those of the status bar, get a colour too. */
  tinted?: boolean;
}

export const PLATES: { id: Plate; label: string }[] = [
  { id: 'squircle', label: 'HyperOS' },
  { id: 'circle', label: 'Circle' },
  { id: 'rounded', label: 'Rounded' },
  { id: 'leaf', label: 'Leaf' },
  { id: 'drop', label: 'Drop' },
  { id: 'hexagon', label: 'Hexagon' },
  { id: 'flower', label: 'Flower' },
  { id: 'none', label: 'No plate' },
];
export const PLATE_LOOKS: { id: PlateLook; label: string }[] = [
  { id: 'solid', label: 'Solid' },
  { id: 'gradient', label: 'Gradient' },
  { id: 'raised', label: 'Raised' },
  { id: 'glass', label: 'Glass' },
  { id: 'outline', label: 'Outline' },
];

export const FIRST_STYLE: IconStyle = { plate: 'squircle', look: 'gradient', colouring: 'own', main: '#3482ff', second: '#8b5cf6', ink: null, weight: 2, duotone: true, scale: 0.56 };

type Pen = CanvasRenderingContext2D;

// ---------- colours ----------

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (rgb: number[]) => `#${rgb.map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, '0')).join('')}`;

/** Between two #rrggbb colours. */
export function mixColor(a: string, b: string, t: number): string {
  const [x, y] = [channels(a), channels(b)];
  return toHex(x.map((c, i) => c + (y[i] - c) * t));
}

/** White, or near black on a light plate. */
export const inkFor = (color: string) => (contrast('#ffffffff', `#ff${color.slice(1)}`) >= 1.9 ? '#ffffff' : '#20232e');

export function rgbToHsl([r, g, b]: number[]): [number, number, number] {
  const [x, y, z] = [r / 255, g / 255, b / 255];
  const max = Math.max(x, y, z);
  const min = Math.min(x, y, z);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === x ? (y - z) / d + (y < z ? 6 : 0) : max === y ? (z - x) / d + 2 : (x - y) / d + 4;
  return [h * 60, s, l];
}

export function hslToHex(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255;
  };
  return toHex([f(0), f(8), f(4)]);
}

/**
 * The main colours of a picture (RGBA pixels), made strong enough to stand
 * behind white symbols: the hues it has most of, each one once.
 */
export function paletteOf(pixels: ArrayLike<number>, count = 6): string[] {
  const hues = Array.from({ length: 24 }, () => ({ weight: 0, x: 0, y: 0, s: 0, l: 0 }));
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const [h, s, l] = rgbToHsl([pixels[i], pixels[i + 1], pixels[i + 2]]);
    const weight = s * (1 - Math.abs(l - 0.5) * 1.6);
    if (weight <= 0.08) continue;
    const bin = hues[Math.floor(h / 15) % 24];
    bin.weight += weight;
    bin.x += Math.cos((h * Math.PI) / 180) * weight;
    bin.y += Math.sin((h * Math.PI) / 180) * weight;
    bin.s += s * weight;
    bin.l += l * weight;
  }
  const picked: { h: number; color: string }[] = [];
  // A few coloured specks do not make a black and white photo colourful.
  const least = (pixels.length / 4) * 0.002;
  for (const bin of hues.filter((b) => b.weight > least).sort((a, b) => b.weight - a.weight)) {
    const h = ((Math.atan2(bin.y, bin.x) * 180) / Math.PI + 360) % 360;
    const apart = picked.every((p) => Math.min(Math.abs(p.h - h), 360 - Math.abs(p.h - h)) > 16);
    if (!apart) continue;
    const s = Math.max(0.45, Math.min(0.85, bin.s / bin.weight));
    const l = Math.max(0.42, Math.min(0.62, bin.l / bin.weight));
    picked.push({ h, color: hslToHex(h, s, l) });
    if (picked.length === count) break;
  }
  // A picture of one colour: go on in lighter and darker tones of it.
  const base = picked.length ? picked.map((p) => p.color) : ['#5b6275'];
  for (let i = 0; picked.length && base.length < Math.min(3, count); i++) base.push(mixColor(base[0], i % 2 ? '#101018' : '#ffffff', 0.28));
  return base;
}

/** One of a few for each of many: neighbours get different ones, also in rows of four. */
export const inTurn = <T>(few: T[], index: number): T => few[(index + Math.floor(index / 4)) % few.length];

/** The colour of one icon of a set. `own` is the colour the app or setting is known by. */
export function colorOf(style: IconStyle, index: number, own: string | undefined, palette: string[]): string {
  if (style.colouring === 'own' && own) return own;
  if (style.colouring === 'wallpaper' && palette.length) return inTurn(palette, index);
  return style.main;
}

// ---------- shapes ----------

/** The outline of a plate in a box of `s` × `s`. */
export function platePath(plate: Plate, s: number): Path2D {
  const path = new Path2D();
  const c = s / 2;
  const around = (steps: number, at: (t: number) => [number, number]) => {
    for (let i = 0; i < steps; i++) {
      const [x, y] = at((i / steps) * Math.PI * 2);
      if (i) path.lineTo(x, y);
      else path.moveTo(x, y);
    }
    path.closePath();
  };
  if (plate === 'circle') path.arc(c, c, c, 0, Math.PI * 2);
  else if (plate === 'rounded') path.roundRect(0, 0, s, s, s * 0.2);
  else if (plate === 'leaf') path.roundRect(0, 0, s, s, [s * 0.46, s * 0.14, s * 0.46, s * 0.14]);
  else if (plate === 'drop') path.roundRect(0, 0, s, s, [c, c, s * 0.12, c]);
  else if (plate === 'hexagon') {
    // Six corners, each rounded off.
    const corner = (i: number) => [c + Math.sin((i * Math.PI) / 3) * c, c - Math.cos((i * Math.PI) / 3) * c] as const;
    const half = (a: readonly [number, number], b: readonly [number, number]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as const;
    path.moveTo(...half(corner(5), corner(0)));
    for (let i = 0; i < 6; i++) path.arcTo(...corner(i), ...half(corner(i), corner(i + 1)), s * 0.12);
    path.closePath();
  } else if (plate === 'flower') around(240, (t) => [c + Math.cos(t) * c * (0.93 + 0.07 * Math.cos(t * 8)), c + Math.sin(t) * c * (0.93 + 0.07 * Math.cos(t * 8))]);
  else {
    // The rounded square HyperOS cuts icons to.
    const power = 2 / 5;
    around(180, (t) => [c + Math.sign(Math.cos(t)) * Math.abs(Math.cos(t)) ** power * c, c + Math.sign(Math.sin(t)) * Math.abs(Math.sin(t)) ** power * c]);
  }
  return path;
}

/** A symbol in a box of `s` × `s` at the pen's origin. */
export function paintGlyph(g: Pen, s: number, id: GlyphId, color: string, { weight = 2, duotone = false }: Partial<Pick<IconStyle, 'weight' | 'duotone'>> = {}) {
  const [closed, open] = GLYPHS[id].map((d) => new Path2D(d));
  g.save();
  g.scale(s / 24, s / 24);
  g.lineCap = g.lineJoin = 'round';
  g.lineWidth = weight;
  g.strokeStyle = g.fillStyle = color;
  if (duotone) {
    g.globalAlpha *= 0.38;
    g.fill(closed);
    g.globalAlpha /= 0.38;
  }
  g.stroke(closed);
  g.stroke(open);
  g.restore();
}

function paintPlate(g: Pen, s: number, style: IconStyle, color: string) {
  const path = platePath(style.plate, s);
  const end = style.colouring === 'one' ? style.second : mixColor(color, '#12101e', 0.32);
  const slope = (from: string, to: string, straight = false) => {
    const fill = g.createLinearGradient(0, 0, straight ? 0 : s, s);
    fill.addColorStop(0, from);
    fill.addColorStop(1, to);
    return fill;
  };
  g.save();
  if (style.look === 'solid') {
    g.fillStyle = color;
    g.fill(path);
  } else if (style.look === 'gradient') {
    g.fillStyle = slope(style.colouring === 'one' ? color : mixColor(color, '#ffffff', 0.14), end);
    g.fill(path);
  } else if (style.look === 'raised') {
    g.fillStyle = slope(mixColor(color, '#ffffff', 0.3), mixColor(color, '#12101e', 0.22), true);
    g.fill(path);
    g.clip(path);
    g.lineWidth = s * 0.05;
    g.strokeStyle = slope('rgba(255, 255, 255, 0.75)', 'rgba(0, 0, 0, 0.3)', true);
    g.stroke(path);
  } else if (style.look === 'glass') {
    g.fillStyle = `${color}66`;
    g.fill(path);
    g.clip(path);
    g.fillStyle = slope('rgba(255, 255, 255, 0.42)', 'rgba(255, 255, 255, 0.04)', true);
    g.fill(path);
    g.lineWidth = s * 0.035;
    g.strokeStyle = slope('rgba(255, 255, 255, 0.85)', 'rgba(255, 255, 255, 0.25)');
    g.stroke(path);
  } else {
    g.fillStyle = `${mixColor(color, '#101018', 0.72)}b8`;
    g.fill(path);
    g.clip(path);
    g.lineWidth = s * 0.08;
    g.strokeStyle = color;
    g.stroke(path);
  }
  g.restore();
}

/**
 * One icon in a frame of `s` × `s`. `inner` is how much of the frame its plate
 * takes; `backing` is a picture to use as the plate.
 */
export function paintIcon(g: Pen, s: number, style: IconStyle, glyph: GlyphId, color: string, inner = 1, backing?: CanvasImageSource | null) {
  const p = s * inner;
  g.save();
  g.translate((s - p) / 2, (s - p) / 2);
  const bare = style.plate === 'none' || (style.plate === 'picture' && !backing);
  if (style.plate === 'picture' && backing) g.drawImage(backing, 0, 0, p, p);
  else if (!bare) paintPlate(g, p, style, color);
  const ink = style.ink ?? (bare || style.look === 'outline' ? color : style.look === 'glass' || style.plate === 'picture' ? '#ffffff' : inkFor(color));
  // Without a plate the symbol has the room to itself.
  const size = p * (bare ? Math.min(1, style.scale * 1.5) : style.scale);
  g.translate((p - size) / 2, (p - size) / 2);
  paintGlyph(g, size, glyph, ink, style);
  g.restore();
}

// ---------- the battery ----------

/** Where the level (54 × 21) stands in the battery's frame (92 × 61), in pixels of drawable-xxhdpi. */
export const BATTERY_LEVEL = { x: 16, y: 20, w: 54, h: 21 };

/** The battery's outline and its level, which the phone cuts off at the charge. */
export function paintBattery(g: Pen, w: number, h: number, what: 'frame' | 'level', color: string, weight = 2) {
  g.save();
  g.fillStyle = g.strokeStyle = color;
  if (what === 'level') {
    g.scale(w / 54, h / 21);
    g.beginPath();
    g.roundRect(0, 0, 54, 21, 5);
    g.fill();
  } else {
    g.scale(w / 92, h / 61);
    g.lineWidth = weight * 1.9;
    g.beginPath();
    g.roundRect(12, 16, 62, 29, 9);
    g.stroke();
    g.beginPath();
    g.roundRect(78, 24.5, 5, 12, 2.5);
    g.fill();
  }
  g.restore();
}

// ---------- the dial pad ----------

/** A key of the dial pad: its digit, and its letters below in a paler tone. */
export function paintKey(g: Pen, w: number, h: number, [digit, letters]: [string, string], color: string, weight = 2) {
  g.save();
  // Laid out on 90 × 148 pixels, the usual size of these pictures.
  const k = Math.min(w / 90, h / 148);
  g.translate((w - 90 * k) / 2, (h - 148 * k) / 2);
  g.scale(k, k);
  g.fillStyle = color;
  g.textAlign = 'center';
  const face = 'MiSans, "Mi Sans", Roboto, "Segoe UI", system-ui, sans-serif';
  const bold = Math.round(1 + weight * 1.7) * 100;
  // An asterisk stands high in its line; on a key it belongs in the middle.
  g.font = `${bold} ${digit === '*' ? 112 : 86}px ${face}`;
  g.fillText(digit, 45, digit === '*' ? 124 : digit === '#' ? 94 : 98);
  g.globalAlpha *= 0.62;
  g.font = `500 ${letters === '+' ? 32 : 25}px ${face}`;
  g.fillText(letters, 45, 140);
  g.restore();
}
