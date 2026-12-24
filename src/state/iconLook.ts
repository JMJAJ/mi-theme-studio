// What apps look like that the theme has no icon for: reads the pieces the
// phone puts around their icons, makes new ones and saves them as one change.
import { api, resourceUrl } from '../lib/api';
import { knownFilter, PIECE_FILES, phoneMask, placingOf, readTransform, STILL, throughMask, withFilters, withPlacing, type FilterImage, type IconFilter, type IconTransform, type Piece, type Pieces, type Placing, type Raster } from '../lib/iconMask';
import { paintIcon, platePath, type IconStyle, type Plate, type PlateLook } from '../lib/iconMaker';
import { fileName } from '../lib/paths';
import { canvasOf, decode, folderOf, picturesOf, toPng } from '../lib/pictureMake';
import type { FileInfo } from '../lib/types';
import type { GeneratedFile } from './actions';

const ICONS = 'icons';
export const CONFIG = 'transform_config.xml';
export const ALL_PIECES = Object.keys(PIECE_FILES) as Piece[];
/** The size previews are worked out in; the phone's own icons are twice that. */
export const PREVIEW = 96;

export const rasterOf = (image: CanvasImageSource, w: number, h = w): Raster => {
  const { canvas, g } = canvasOf(w, h);
  g.drawImage(image, 0, 0, canvas.width, canvas.height);
  return { w: canvas.width, h: canvas.height, data: g.getImageData(0, 0, canvas.width, canvas.height).data };
};
export const rasterFrom = async (png: Uint8Array): Promise<Raster> => {
  const image = await decode(png);
  return rasterOf(image, image.width, image.height);
};

// ---------- what the theme has ----------

/** Everything needed to draw an uncovered app's icon. */
export interface Look {
  pieces: Pieces;
  transform: IconTransform;
  /** The pictures colour filters lay over icons, by file name. */
  images: ReadonlyMap<string, Raster>;
}

export interface ThemeLook extends Look {
  files: Partial<Record<Piece, FileInfo>>;
  /** transform_config.xml, or null without one. */
  config: string | null;
}

export const NO_LOOK: ThemeLook = { pieces: {}, transform: STILL, images: new Map(), files: {}, config: null };

const isConfig = (f: FileInfo) => f.component === ICONS && fileName(f.path) === CONFIG;

/** The files of the theme that decide how other apps look; when they are the same, so is the look. */
export const lookFiles = (files: FileInfo[]) => {
  const names = new Set([...Object.values(PIECE_FILES), CONFIG]);
  return files.filter((f) => f.component === ICONS && names.has(fileName(f.path).replace(/\.(png|webp|jpe?g)$/i, '')));
};

export function parseConfig(xml: string | null): IconTransform {
  if (!xml) return STILL;
  const doc = new DOMParser().parseFromString(xml.replace(/^\uFEFF/, ''), 'text/xml');
  return doc.querySelector('parsererror') ? STILL : readTransform(doc.documentElement);
}

const loadRaster = async (file: FileInfo) => rasterFrom(new Uint8Array(await (await fetch(resourceUrl('main', file.path, file.rev))).arrayBuffer()));

export async function readThemeLook(files: FileInfo[]): Promise<ThemeLook> {
  const own: ThemeLook['files'] = {};
  for (const piece of ALL_PIECES) {
    // The sharpest one, which is what current phones take.
    const all = picturesOf(files, ICONS, new Set([PIECE_FILES[piece]]), 'light').sort((a, b) => (b.width ?? 0) - (a.width ?? 0));
    if (all[0]) own[piece] = all[0];
  }
  const configFile = files.find(isConfig);
  const [pieces, config] = await Promise.all([
    Promise.all(Object.entries(own).map(async ([piece, file]) => [piece, await loadRaster(file)] as const)),
    configFile ? api.fileText(configFile.path).then((t) => t.text) : null,
  ]);
  const transform = parseConfig(config);
  const wanted = new Set(transform.filters.filter(knownFilter).flatMap((f) => (f.params.InputImage ?? '').split('|').map((n) => fileName(n.trim()))));
  const pictures = files.filter((f) => f.component === ICONS && f.kind === 'image' && wanted.has(fileName(f.path)));
  const images = new Map(await Promise.all(pictures.map(async (f) => [fileName(f.path), await loadRaster(f)] as const)));
  return { files: own, pieces: Object.fromEntries(pieces), config, transform, images };
}

const ownShape = phoneMask(PREVIEW);

/** One app's icon in this look. Of several pictures the phone picks one for every app; `index` stands in for that. */
export function wear(icon: Raster, { pieces, transform, images }: Look, index = 0): Raster {
  const image: FilterImage = (names) => images.get(fileName(names[index % names.length].trim()));
  return throughMask(icon, { ...pieces, mask: pieces.mask ?? ownShape }, transform, image);
}

// ---------- making a new one ----------

export interface LookDraft {
  /** Size and place of the icon; null leaves the file's own, which may also turn it. */
  placing: Placing | null;
  plate: 'theme' | 'none' | 'drawn' | 'picture';
  plateShape: Plate;
  plateLook: PlateLook;
  /** #rrggbb */
  main: string;
  second: string;
  /** How much of the icon's square the plate takes. */
  plateSize: number;
  plateImage: ImageBitmap | null;
  /** `icon` cuts the icon itself to a shape, `plate` whatever sticks out of the plate. */
  mask: 'theme' | 'none' | 'icon' | 'plate' | 'picture';
  maskShape: Plate;
  maskImage: ImageBitmap | null;
  frame: 'theme' | 'none' | 'ring' | 'picture';
  /** #rrggbb */
  ring: string;
  /** Of the plate's size. */
  ringWidth: number;
  frameImage: ImageBitmap | null;
  colours: 'theme' | 'none' | 'grey' | 'tones';
  dark: string;
  light: string;
}

export const FIRST_DRAFT: LookDraft = {
  placing: { scale: 1, x: 0, y: 0 },
  plate: 'none',
  plateShape: 'squircle',
  plateLook: 'gradient',
  main: '#3482ff',
  second: '#8b5cf6',
  plateSize: 0.82,
  plateImage: null,
  mask: 'none',
  maskShape: 'squircle',
  maskImage: null,
  frame: 'none',
  ring: '#ffffff',
  ringWidth: 0.05,
  frameImage: null,
  colours: 'none',
  dark: '#1c2a4a',
  light: '#ffffff',
};

const GREY: IconFilter = { name: 'Hsl', params: { SaturationAdjust: '-100' } };
const tones = (dark: string, light: string): IconFilter => ({ name: 'GrayScale', params: { BlackColor: `#ff${dark.slice(1)}`, WhiteColor: `#ff${light.slice(1)}` } });

/** What the theme has now, as a draft to change. */
export function draftOf({ files, transform }: ThemeLook): LookDraft {
  const [only, ...more] = transform.filters;
  const plain = (color = '') => /^#(ff)?([0-9a-f]{6})$/i.exec(color)?.[2];
  const [dark, light] = [plain(only?.params.BlackColor), plain(only?.params.WhiteColor)];
  const params = JSON.stringify(only?.params ?? {});
  const colours = !only ? 'none' : more.length ? 'theme' : only.name === 'Hsl' && params === JSON.stringify(GREY.params) ? 'grey' : only.name === 'GrayScale' && dark && light ? 'tones' : 'theme';
  return {
    ...FIRST_DRAFT,
    placing: placingOf(transform),
    plate: files.pattern ? 'theme' : 'none',
    mask: files.mask ? 'theme' : 'none',
    frame: files.border ? 'theme' : 'none',
    colours,
    ...(colours === 'tones' ? { dark: `#${dark}`, light: `#${light}` } : {}),
  };
}

type Made = Partial<Record<Piece, HTMLCanvasElement>>;

/** The pieces of a draft that are new, `size` pixels wide. */
function paintPieces(draft: LookDraft, theme: ThemeLook, size: number): Made {
  const out: Made = {};
  const picture = (image: ImageBitmap) => {
    const { canvas, g } = canvasOf(size, size);
    const k = Math.min(size / image.width, size / image.height);
    g.drawImage(image, (size - image.width * k) / 2, (size - image.height * k) / 2, image.width * k, image.height * k);
    return canvas;
  };
  const shaped = (shape: Plate, inner: number, x: number, y: number, paint: (g: CanvasRenderingContext2D, path: Path2D, s: number) => void) => {
    const { canvas, g } = canvasOf(size, size);
    const s = size * inner;
    g.translate((size - s) / 2 + x * (size / 90), (size - s) / 2 + y * (size / 90));
    paint(g, platePath(shape, s), s);
    return canvas;
  };
  const plate = draft.plateShape === 'none' || draft.plateShape === 'picture' ? 'squircle' : draft.plateShape;
  if (draft.plate === 'picture' && draft.plateImage) out.pattern = picture(draft.plateImage);
  if (draft.plate === 'drawn') {
    const style: IconStyle = { plate, look: draft.plateLook, colouring: 'one', main: draft.main, second: draft.second, ink: '#00000000', weight: 1, duotone: false, scale: 0.1 };
    const { canvas, g } = canvasOf(size, size);
    paintIcon(g, size, style, 'circle', draft.main, draft.plateSize);
    out.pattern = canvas;
  }
  const { scale, x, y } = draft.placing ?? placingOf(theme.transform) ?? { scale: 1, x: 0, y: 0 };
  const fill = (g: CanvasRenderingContext2D, path: Path2D) => g.fill(path);
  if (draft.mask === 'picture' && draft.maskImage) out.mask = picture(draft.maskImage);
  if (draft.mask === 'icon') out.mask = shaped(draft.maskShape, scale, x, y, fill);
  if (draft.mask === 'plate') out.mask = shaped(plate, draft.plateSize, 0, 0, fill);
  if (draft.frame === 'picture' && draft.frameImage) out.border = picture(draft.frameImage);
  if (draft.frame === 'ring') {
    // Around the plate, or around the icon when it stands without one.
    const alone = draft.plate === 'none' && draft.mask === 'icon';
    out.border = shaped(alone ? draft.maskShape : plate, alone ? scale : draft.plateSize, alone ? x : 0, alone ? y : 0, (g, path, s) => {
      g.clip(path);
      g.strokeStyle = draft.ring;
      g.lineWidth = s * draft.ringWidth * 2;
      g.stroke(path);
    });
  }
  return out;
}

/** transform_config.xml as the draft wants it, or null for none. */
export function configOf({ placing, colours, dark, light }: Pick<LookDraft, 'placing' | 'colours' | 'dark' | 'light'>, config: string | null): string | null {
  const moved = placing && !samePlacing(placing, placingOf(parseConfig(config))) ? withPlacing(config, placing) : config;
  if (colours === 'theme') return moved;
  const filters = colours === 'grey' ? [GREY] : colours === 'tones' ? [tones(dark, light)] : [];
  return JSON.stringify(parseConfig(moved).filters) === JSON.stringify(filters) ? moved : withFilters(moved, filters);
}
const samePlacing = (a: Placing, b: Placing | null) => !!b && Math.abs(a.scale - b.scale) < 0.001 && Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01;

const PARTS = [
  ['pattern', 'plate'],
  ['mask', 'mask'],
  ['border', 'frame'],
] as const;

/** The draft as the phone would show it. */
export function lookOf(draft: LookDraft, theme: ThemeLook): Look {
  const made = paintPieces(draft, theme, PREVIEW);
  const pieces: Pieces = { background: theme.pieces.background };
  for (const [piece, part] of PARTS) {
    const canvas = made[piece];
    pieces[piece] = canvas ? rasterOf(canvas, PREVIEW) : draft[part] === 'theme' ? theme.pieces[piece] : undefined;
  }
  return { pieces, transform: parseConfig(configOf(draft, theme.config)), images: theme.images };
}

/** The files a draft changes. */
export function lookChange(files: FileInfo[], draft: LookDraft, theme: ThemeLook, size: number): { files: GeneratedFile[]; remove: string[] } {
  const folder = folderOf(files, ICONS, 'light');
  const out: { files: GeneratedFile[]; remove: string[] } = { files: [], remove: [] };
  const made = paintPieces(draft, theme, size);
  for (const [piece, part] of PARTS) {
    if (draft[part] === 'theme') continue;
    const canvas = made[piece];
    const path = `${folder}${PIECE_FILES[piece]}.png`;
    if (canvas) out.files.push({ path, bytes: toPng(canvas) });
    out.remove.push(...picturesOf(files, ICONS, new Set([PIECE_FILES[piece]])).map((f) => f.path).filter((p) => !canvas || p !== path));
  }
  const config = configOf(draft, theme.config);
  if (config !== theme.config) {
    const path = configPath(files);
    if (config !== null) out.files.push({ path, bytes: new TextEncoder().encode(config) });
    else if (files.some((f) => f.path === path)) out.remove.push(path);
  }
  return out;
}

/** Where transform_config.xml is, or goes: at the top of the icons part. */
export const configPath = (files: FileInfo[]) => files.find(isConfig)?.path ?? `${folderOf(files, ICONS, 'light').replace(/res\/drawable-xxhdpi\/$/, '')}${CONFIG}`;
