// Turning one picture into the files the phone wants: fitted into their frame,
// in white, black or as a plain shape, and filled up to a signal level.
import type { Mode } from './colorTokens';
import type { PictureItem, PictureVersion } from './pictureCatalog';
import { fileName, NESTED_SEP, splitNested } from './paths';
import type { FileInfo, NinePatchUpdate } from './types';

// ---------- files ----------

/** A picture's name without its folder and extension. */
export const stemOf = (path: string) => fileName(path).toLowerCase().replace(/(\.9)?\.(png|webp|jpe?g)$/, '');

/** Where new pictures of a part go: into its archive, or its folder in an unpacked theme. */
export function folderOf(files: FileInfo[], part: string, mode: Mode): string {
  const loose = files.some((f) => f.path.startsWith(`${part}/`));
  return `${part}${loose ? '/' : NESTED_SEP}${mode === 'night' ? 'nightmode/' : ''}res/drawable-xxhdpi/`;
}

const isNight = (path: string) => /(^|[/!])nightmode\//i.test(path);

/** The part's pictures with one of these names, in every size and both modes, or in one of them. */
export function picturesOf(files: FileInfo[], part: string, names: ReadonlySet<string>, mode?: Mode): FileInfo[] {
  return files.filter((f) => f.kind === 'image' && (splitNested(f.path)[0] === part || f.path.startsWith(`${part}/`)) && names.has(stemOf(f.path)) && (!mode || isNight(f.path) === (mode === 'night')));
}

// ---------- pixels ----------

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
type Pixels = Uint8ClampedArray;

/** The part of a picture that is not see-through, or null when there is none. */
export function contentBox(data: Pixels, w: number, h: number): Box | null {
  let [left, top, right, bottom] = [w, h, -1, -1];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] < 10) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      bottom = y;
    }
  }
  return right < 0 ? null : { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
}

/** Whether a picture has no colours, and how light it is (0 to 255). */
export function toneOf(data: Pixels): { grey: boolean; light: number } {
  let [seen, colored, light] = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    if (a < 0.1) continue;
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    seen += a;
    light += (0.299 * r + 0.587 * g + 0.114 * b) * a;
    if (Math.max(r, g, b) - Math.min(r, g, b) > 26) colored += a;
  }
  return { grey: seen === 0 || colored / seen < 0.04, light: seen ? light / seen : 255 };
}

/** Every pixel is solid: a photo rather than a drawn shape. */
export function isSolid(data: Pixels): boolean {
  for (let i = 3; i < data.length; i += 4) if (data[i] < 250) return false;
  return true;
}

/** Paint everything in one colour, keeping what is see-through. */
export function paintOver(data: Pixels, color: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
  }
}

/**
 * The columns and rows that can be repeated without showing it, when a picture
 * is an even shape between its corners; null for a drawing that has to keep
 * its proportions.
 */
export function stretchOf(data: Pixels, w: number, h: number): NinePatchUpdate | null {
  const near = (a: number, b: number) => {
    // See-through pixels are alike whatever their colour is.
    if (data[a + 3] < 8 && data[b + 3] < 8) return true;
    for (let c = 0; c < 4; c++) if (Math.abs(data[a + c] - data[b + c]) > 5) return false;
    return true;
  };
  const longest = (count: number, across: number, at: (line: number, k: number) => number): [number, number] | null => {
    let [best, from] = [[0, 0], 0];
    for (let line = 1; line <= count; line++) {
      let same = line < count;
      // Compared with where the run starts, so a slow gradient does not count.
      for (let k = 0; same && k < across; k++) same = near(at(line, k), at(from, k));
      if (same) continue;
      if (line - from > best[1] - best[0]) best = [from, line];
      from = line;
    }
    const [a, b] = best;
    return b - a >= 2 ? [a, b] : null;
  };
  const x = longest(w, h, (line, k) => (k * w + line) * 4);
  const y = longest(h, w, (line, k) => (line * w + k) * 4);
  if (!x || !y) return null;
  return { xDivs: [x], yDivs: [y], padding: null };
}

/** Turn light into dark and the other way round. */
function invert(data: Pixels) {
  for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) data[i + c] = 255 - data[i + c];
}

/** How visible the part of an icon beyond its level stays. */
const REST = 0.32;

/** Make a version of a picture from its pixels, in place. `box` is where the drawing is. */
export function makeVersion(data: Pixels, w: number, box: Box, version: Omit<PictureVersion, 'name' | 'label'>, mode: Mode, fill: 'right' | 'up' = 'up') {
  const { grey, light } = toneOf(data);
  if (version.make === 'shape') paintOver(data, '#000000');
  else if (version.color && grey) paintOver(data, version.color);
  else if (version.make !== 'keep' && grey) {
    const white = version.make === 'white' || (version.make === 'ink' && mode === 'night');
    if (white !== light > 128) invert(data);
  }
  const { alpha = 1, level = 1 } = version;
  if (alpha === 1 && level === 1) return;
  for (let i = 0; i < data.length; i += 4) {
    const at = i / 4;
    const [x, y] = [(at % w) + 0.5, Math.floor(at / w) + 0.5];
    const beyond = fill === 'right' ? x > box.x + box.w * level : y < box.y + box.h * (1 - level);
    data[i + 3] = Math.round(data[i + 3] * alpha * (beyond ? REST : 1));
  }
}

/** Where a drawing goes in its frame: as big as it can be, in the middle. A picture made for the frame keeps its own margins. */
export function fitBox(image: { width: number; height: number }, content: Box, frame: { width: number; height: number }, inner: number): { from: Box; to: Box } {
  const same = Math.abs(image.width / image.height / (frame.width / frame.height) - 1) < 0.06;
  const margins = Math.max(content.w / image.width, content.h / image.height);
  if (same && (inner === 1 ? margins > 0.7 : margins <= inner + 0.15 && margins > inner * 0.6)) {
    return { from: { x: 0, y: 0, w: image.width, h: image.height }, to: { x: 0, y: 0, w: frame.width, h: frame.height } };
  }
  const k = Math.min((frame.width * Math.min(1, inner * 1.15)) / content.w, (frame.height * inner) / content.h);
  const [w, h] = [content.w * k, content.h * k];
  return { from: content, to: { x: (frame.width - w) / 2, y: (frame.height - h) / 2, w, h } };
}

/** How much of its frame a drawing takes, by group: status bar icons have air around them. */
const INNER: Record<string, number> = { Signal: 0.62, Signs: 0.62, 'Navigation buttons': 0.42, 'Buttons at the top of apps': 0.82, Attachments: 0.84, 'Message box': 0.62, Tabs: 0.86, 'App menu': 0.8 };
export const innerOf = (item: Pick<PictureItem, 'group' | 'id'>) => (item.id === 'sms-new' ? 0.5 : (INNER[item.group] ?? 1));

// ---------- canvas ----------

export function canvasOf(w: number, h: number) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  return { canvas, g };
}

/** Not `toBlob`: that waits for the page to be idle before every picture, which took a style of 24 pictures ten seconds. */
export function toPng(canvas: HTMLCanvasElement): Uint8Array {
  const [head, data] = canvas.toDataURL('image/png').split(',');
  if (head !== 'data:image/png;base64') throw new Error('The picture could not be made.');
  return Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
}

export async function decode(bytes: Uint8Array): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(new Blob([bytes as BlobPart]));
  } catch {
    throw new Error('This picture could not be read.');
  }
}

/** Whether a picture is a photo without see-through areas. */
export function solidImage(image: ImageBitmap): boolean {
  const { g } = canvasOf(48, 48);
  g.drawImage(image, 0, 0, 48, 48);
  return isSolid(g.getImageData(0, 0, 48, 48).data);
}
