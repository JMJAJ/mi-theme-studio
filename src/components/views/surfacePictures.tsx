// Theme pictures inside the drawn system screens. Nine-patches stretch the way
// Android does it, at the size their density folder gives them on the phone.
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, resourceUrl } from '../../lib/api';
import { composeColor } from '../../lib/colorTokens';
import type { FileInfo, NinePatch } from '../../lib/types';
import { stretchSegments } from './NinePatchEditor';

export interface LoadedPicture {
  image: HTMLImageElement;
  nine: NinePatch | null;
  /** Average colour around the middle, in Android notation, where text and icons stand. */
  middle: string;
}

const loaded = new Map<string, LoadedPicture | null>();
const loading = new Map<string, Promise<void>>();
const keyOf = (f: FileInfo) => resourceUrl('main', f.path, f.rev);

function middleColor(image: HTMLImageElement): string {
  const c = document.createElement('canvas');
  c.width = c.height = 8;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  const w = image.naturalWidth;
  const h = image.naturalHeight;
  g.drawImage(image, w * 0.35, h * 0.35, Math.max(1, w * 0.3), Math.max(1, h * 0.3), 0, 0, 8, 8);
  const d = g.getImageData(0, 0, 8, 8).data;
  let [r, gr, b, a] = [0, 0, 0, 0];
  for (let i = 0; i < d.length; i += 4) {
    const k = d[i + 3] / 255;
    r += d[i] * k;
    gr += d[i + 1] * k;
    b += d[i + 2] * k;
    a += k;
  }
  if (a === 0) return '#00000000';
  const hex = (v: number) => Math.round(v / a).toString(16).padStart(2, '0');
  return composeColor(`#${hex(r)}${hex(gr)}${hex(b)}`, (a / 64) * 255);
}

function load(file: FileInfo): Promise<void> {
  const key = keyOf(file);
  const running = loading.get(key);
  if (running) return running;
  const job = (async () => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    // Kept apart from copies cached by plain <img> requests, which cannot be read back.
    image.src = `${key}&surface`;
    try {
      await image.decode();
      const nine = /\.9\.png$/i.test(file.path) ? await api.ninepatchInfo('main', file.path).catch(() => null) : null;
      loaded.set(key, { image, nine: nine && nine.kind !== 'none' ? nine : null, middle: middleColor(image) });
    } catch {
      loaded.set(key, null);
    }
  })().finally(() => loading.delete(key));
  loading.set(key, job);
  return job;
}

export type PictureLookup = (file: FileInfo) => LoadedPicture | undefined;

/** Load pictures for the previews; the lookup changes as they arrive. */
export function usePictures(files: FileInfo[]): PictureLookup {
  const [round, setRound] = useState(0);
  const wanted = files.map(keyOf).join('|');
  useEffect(() => {
    let cancelled = false;
    // Let go of the oldest pictures, such as those of themes closed long ago.
    const keep = new Set(files.map(keyOf));
    for (const key of loaded.keys()) {
      if (loaded.size <= 300) break;
      if (!keep.has(key)) loaded.delete(key);
    }
    const missing = files.filter((f) => !loaded.has(keyOf(f)));
    if (missing.length) void Promise.all(missing.map(load)).then(() => !cancelled && setRound((r) => r + 1));
    return () => {
      cancelled = true;
    };
  }, [wanted]);
  return useMemo(() => (file: FileInfo) => loaded.get(keyOf(file)) ?? undefined, [wanted, round]);
}

const DPI: Record<string, number> = { mdpi: 160, hdpi: 240, xhdpi: 320, nxhdpi: 440, xxhdpi: 480, xxxhdpi: 640 };

/** HyperOS phones are 393 dp wide (1080 pixels at 440 dpi); the screens are drawn 360 wide. */
const SCREEN = 360 / (1080 / (440 / 160));

/** How long `px` of a picture's own pixels are on the drawn screen. */
const lengthOf = (file: FileInfo, px: number) => (px * 160 * SCREEN) / (DPI[file.density ?? ''] ?? 480);

/** A picture's own width and height on the drawn screen. */
export function pictureSize(file: FileInfo, { image, nine }: LoadedPicture): [number, number] {
  const edge = nine?.kind === 'source' ? 2 : 0;
  return [lengthOf(file, image.naturalWidth - edge), lengthOf(file, image.naturalHeight - edge)];
}

/** A picture filling a `w` × `h` box; `u` is the size of one dp on screen. */
export function PictureFill({ file, picture, w, h, u }: { file: FileInfo; picture: LoadedPicture; w: number; h: number; u: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { image, nine } = picture;
  useEffect(() => {
    const c = canvas.current;
    if (!c || w <= 0 || h <= 0) return;
    const ratio = window.devicePixelRatio || 1;
    c.width = Math.max(1, Math.round(w * ratio));
    c.height = Math.max(1, Math.round(h * ratio));
    const g = c.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    if (!nine || (!nine.xDivs.length && !nine.yDivs.length)) {
      const edge = nine?.kind === 'source' ? 1 : 0;
      g.drawImage(image, edge, edge, image.naturalWidth - edge * 2, image.naturalHeight - edge * 2, 0, 0, c.width, c.height);
      return;
    }
    const edge = nine.kind === 'source' ? 1 : 0;
    const k = u * lengthOf(file, 1);
    // Whole canvas pixels on both sides of a seam, or hairlines show between the pieces.
    const across = (v: number) => Math.round((v * k * c.width) / w);
    const down = (v: number) => Math.round((v * k * c.height) / h);
    for (const y of stretchSegments(nine.yDivs, nine.height, h / k)) {
      for (const x of stretchSegments(nine.xDivs, nine.width, w / k)) {
        const [left, top, right, bottom] = [across(x.dest), down(y.dest), across(x.dest + x.destLen), down(y.dest + y.destLen)];
        if (right > left && bottom > top) g.drawImage(image, x.from + edge, y.from + edge, x.to - x.from, y.to - y.from, left, top, right - left, bottom - top);
      }
    }
  }, [image, nine, w, h, u, file.density]);
  return <canvas ref={canvas} style={{ position: 'absolute', inset: 0, width: w, height: h, pointerEvents: 'none' }} />;
}
