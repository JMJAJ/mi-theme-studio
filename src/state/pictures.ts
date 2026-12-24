// Pictures and icons put into the theme: one picture becomes every file the
// phone reads for it, a folder of pictures is sorted out by name, and whole
// sets are drawn in one look. Each change is a single undo step.
import { api, errorMessage, resourceUrl } from '../lib/api';
import { knownApp, type KnownApp } from '../lib/appCatalog';
import type { Mode } from '../lib/colorTokens';
import { plural } from '../lib/format';
import { colorOf, inTurn, paintBattery, paintIcon, paintKey, platePath, type IconStyle } from '../lib/iconMaker';
import { fileName } from '../lib/paths';
import { matchPicture, modesOf, versionName, type PictureItem, type PictureVersion } from '../lib/pictureCatalog';
import { canvasOf, contentBox, decode, fitBox, folderOf, innerOf, makeVersion, paintOver, picturesOf, solidImage, toPng, type Box } from '../lib/pictureMake';
import type { FileInfo } from '../lib/types';
import { writeGenerated, type GeneratedFile } from './actions';
import { draftOf, lookChange, readThemeLook } from './iconLook';
import { getState, log, toast } from './store';

const MODES: Mode[] = ['light', 'night'];
export const ICONS = 'icons';
/** Icons take this much of their file on the home screen; the rest is air. */
const APP_INNER = 0.82;
const APP_SIZE = 180;

const filesNow = () => getState().project?.files ?? [];
const nameOf = (path: string) => path.replace(/\\/g, '/').split('/').pop() ?? path;

export const safely = async (label: string, run: () => Promise<boolean>): Promise<boolean> => {
  try {
    return await run();
  } catch (error) {
    toast('error', `${label}: ${errorMessage(error)}`);
    return false;
  }
};

/** A picture on disk or in the theme, decoded. */
export type Source = { path: string } | { file: FileInfo };

export async function readSource(source: Source): Promise<{ image: ImageBitmap; bytes: Uint8Array; name: string }> {
  const bytes = 'path' in source ? new Uint8Array((await api.localImageRead(source.path)).data) : new Uint8Array(await (await fetch(resourceUrl('main', source.file.path, source.file.rev))).arrayBuffer());
  return { image: await decode(bytes), bytes, name: nameOf('path' in source ? source.path : source.file.path) };
}

// ---------- one picture, every file ----------

/** Cut a photo to the shape of HyperOS's plates, filling a square. */
function cutPhoto(image: ImageBitmap): HTMLCanvasElement {
  const s = Math.min(512, Math.max(image.width, image.height));
  const { canvas, g } = canvasOf(s, s);
  g.clip(platePath('squircle', s));
  const k = Math.max(s / image.width, s / image.height);
  g.drawImage(image, (s - image.width * k) / 2, (s - image.height * k) / 2, image.width * k, image.height * k);
  return canvas;
}

type Drawn = ImageBitmap | HTMLCanvasElement;
interface Artwork {
  image: Drawn;
  /** Where the drawing is on the picture. */
  content: Box;
}

function artwork(image: Drawn): Artwork {
  const { g, canvas } = canvasOf(image.width, image.height);
  g.drawImage(image, 0, 0);
  return { image, content: contentBox(g.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height) ?? { x: 0, y: 0, w: image.width, h: image.height } };
}

/** The drawing in its frame. */
function framed({ image, content }: Artwork, width: number, height: number, inner: number) {
  const { canvas, g } = canvasOf(width, height);
  const { from, to } = fitBox(image, content, canvas, inner);
  g.drawImage(image, from.x, from.y, from.w, from.h, to.x, to.y, to.w, to.h);
  return { canvas, g };
}

/** One version of an item's picture, as PNG. */
function versionPng(art: Artwork, item: PictureItem, version: PictureVersion, mode: Mode, size: [number, number], asIs: boolean): Uint8Array {
  const { canvas, g } = framed(art, size[0], size[1], innerOf(item));
  if (!asIs) {
    const pixels = g.getImageData(0, 0, canvas.width, canvas.height);
    makeVersion(pixels.data, canvas.width, contentBox(pixels.data, canvas.width, canvas.height) ?? { x: 0, y: 0, w: canvas.width, h: canvas.height }, version, mode, item.fill);
    g.putImageData(pixels, 0, 0);
  }
  return toPng(canvas);
}

/** Pictures in the theme already say how big the phone shows them best; a nine-patch has two pixels of marks. */
const sizeIn = (known: FileInfo | undefined, item: PictureItem): [number, number] => (known?.width && known.height && !known.ninePatch ? [known.width, known.height] : item.size);

interface Change {
  files: GeneratedFile[];
  remove: string[];
}

/** The files of an item made from one picture; `only` replaces a single version and leaves it as it is. */
function itemFiles(files: FileInfo[], item: PictureItem, art: Artwork, only?: PictureVersion): Change {
  const out: Change = { files: [], remove: [] };
  for (const part of item.parts) {
    for (const mode of modesOf(part)) {
      for (const version of only ? [only] : item.versions) {
        const name = versionName(version, mode);
        const known = picturesOf(files, part, new Set([name]), mode);
        const path = `${folderOf(files, part, mode)}${name}.png`;
        out.files.push({ path, bytes: versionPng(art, item, version, mode, sizeIn(known[0], item), !!only) });
        out.remove.push(...known.map((f) => f.path).filter((p) => p !== path));
      }
    }
  }
  return out;
}

/** What a picture from disk becomes for an item, or null when it cannot be used for it. */
function artFor(image: ImageBitmap, item: PictureItem, quiet = false): Artwork | null {
  if (!solidImage(image)) return artwork(image);
  if (item.versions.some((v) => v.make === 'shape')) {
    if (!quiet) toast('warning', `${item.label} needs a picture with a see-through background: the phone paints everything solid in one colour, so this one would be a plain block.`);
    return null;
  }
  return artwork(cutPhoto(image));
}

export const setItemPicture = (item: PictureItem, source: Source, only?: PictureVersion) =>
  safely('Use picture', async () => {
    const { image } = await readSource(source);
    const art = artFor(image, item);
    if (!art) return false;
    const { files, remove } = itemFiles(filesNow(), item, art, only);
    return writeGenerated(files, `Picture: ${item.label}`, undefined, remove);
  });

/** The files of an item that are in the theme. */
export const itemInTheme = (files: FileInfo[], item: PictureItem, only?: PictureVersion) => {
  const names = new Set((only ? [only] : item.versions).flatMap((v) => MODES.map((mode) => versionName(v, mode))));
  return item.parts.flatMap((part) => picturesOf(files, part, names));
};

export const removeItemPicture = (item: PictureItem, only?: PictureVersion) => {
  const gone = itemInTheme(filesNow(), item, only).map((f) => f.path);
  return gone.length ? writeGenerated([], `Remove picture: ${item.label}`, undefined, gone) : Promise.resolve(false);
};

/** Paint icons that are in the theme in one colour. Shapes the phone tints by itself are left alone. */
export const recolorItems = (items: PictureItem[], color: string, label: string) =>
  safely('Change colour', async () => {
    const files = filesNow();
    const tinted = new Set(items.flatMap((i) => i.versions.filter((v) => v.make === 'shape').map((v) => v.name)));
    const targets = [...new Map(items.flatMap((i) => itemInTheme(files, i, undefined)).map((f) => [f.path, f])).values()].filter((f) => !tinted.has(fileName(f.path).replace(/\.\w+$/, '')) && !f.ninePatch);
    const made = await Promise.all(
      targets.map(async (file) => {
        const { image } = await readSource({ file });
        const { canvas, g } = canvasOf(image.width, image.height);
        g.drawImage(image, 0, 0);
        const pixels = g.getImageData(0, 0, canvas.width, canvas.height);
        paintOver(pixels.data, color);
        g.putImageData(pixels, 0, 0);
        const path = file.path.replace(/\.(webp|jpe?g)$/i, '.png');
        return { path, bytes: toPng(canvas), was: file.path };
      }),
    );
    if (!made.length) return false;
    return writeGenerated(
      made.map(({ path, bytes }) => ({ path, bytes })),
      `Colour: ${label}`,
      undefined,
      made.filter((m) => m.path !== m.was).map((m) => m.was),
    );
  });

// ---------- app icons ----------

/** The size most app icons of the theme have. */
export function appIconSize(files: FileInfo[]): number {
  const sizes = new Map<number, number>();
  for (const f of files) if (f.component === ICONS && f.width && f.width === f.height && f.width >= 96 && f.width <= 256 && /\bcom\./.test(f.path)) sizes.set(f.width, (sizes.get(f.width) ?? 0) + 1);
  return [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? APP_SIZE;
}

function appFiles(files: FileInfo[], packages: string[], png: Uint8Array): Change {
  const paths = packages.map((pkg) => `${folderOf(files, ICONS, 'light')}${pkg}.png`);
  const old = picturesOf(files, ICONS, new Set(packages.map((p) => p.toLowerCase()))).map((f) => f.path);
  return { files: paths.map((path) => ({ path, bytes: png })), remove: old.filter((p) => !paths.includes(p)) };
}

/** A picture on disk as an app's icon, with the air around it that icons have. Photos are cut to the usual shape. */
function appPng(files: FileInfo[], image: ImageBitmap): Uint8Array {
  const size = appIconSize(files);
  const art = artwork(solidImage(image) ? cutPhoto(image) : image);
  const { canvas } = framed(art, size, size, APP_INNER);
  return toPng(canvas);
}

export const setAppIcon = (packages: string[], label: string, source: Source) =>
  safely('Use icon', async () => {
    const files = filesNow();
    const { image } = await readSource(source);
    const change = appFiles(files, packages, appPng(files, image));
    return writeGenerated(change.files, `Icon: ${label}`, undefined, change.remove);
  });

export function removeAppIcon(packages: string[], label: string) {
  const gone = picturesOf(filesNow(), ICONS, new Set(packages.map((p) => p.toLowerCase()))).map((f) => f.path);
  return gone.length ? writeGenerated([], `Remove icon: ${label}`, undefined, gone) : Promise.resolve(false);
}

// ---------- many at once ----------

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
/** `com.example.app`, but not `photo.final` or `IMG.2024`. */
const isPackage = (stem: string) => !!knownApp(stem) || /^((com|org|net|io|me|ru|cn|de|tv|app|air)(\.\w+)+|[a-z]\w*(\.\w+){2,})(#.+)?$/.test(stem);

/** The app an icon file on disk is meant for, by package (`com.android.mms.png`) or name (`Messages.png`). */
export function matchApp(file: string, apps: KnownApp[]): { packages: string[]; label: string } | undefined {
  const stem = file.replace(/\.(png|webp|jpe?g)$/i, '');
  const known = isPackage(stem) ? knownApp(stem) : undefined;
  if (isPackage(stem)) return { packages: [stem], label: known?.label ?? stem };
  const app = apps.find((a) => plain(a.label) === plain(stem));
  return app && { packages: app.packages, label: app.label };
}

/** Sort pictures into place by their file names. What matches nothing is listed in the log. */
export const importPictures = (paths: string[], items: PictureItem[], apps: KnownApp[] = []) =>
  safely('Add pictures', async () => {
    const files = filesNow();
    const all: Change = { files: [], remove: [] };
    const lost: string[] = [];
    const leave = (name: string, why: (stem: string) => string) => {
      const stem = name.replace(/\.\w+$/, '');
      lost.push(why(`“${stem}”`));
    };
    let used = 0;
    for (const path of paths) {
      const name = nameOf(path);
      const app = matchApp(name, apps);
      const hit = app ? undefined : matchPicture(name, items);
      if (!app && !hit) {
        leave(name, (n) => `no place here is called ${n}`);
        continue;
      }
      const { image } = await readSource({ path });
      if (app) {
        const change = appFiles(files, app.packages, appPng(files, image));
        all.files.push(...change.files);
        all.remove.push(...change.remove);
      } else {
        const art = artFor(image, hit!.item, true);
        if (!art) {
          leave(name, (n) => `${n} needs a see-through background`);
          continue;
        }
        const change = itemFiles(files, hit!.item, art, hit!.version);
        all.files.push(...change.files);
        all.remove.push(...change.remove);
      }
      used++;
    }
    for (const why of lost) log('warning', `Left out: ${why}`);
    if (!used) {
      toast('warning', `None of the ${plural(paths.length, 'picture')} matched by name. Name a file after what it is for, like “Wi-Fi.png”, or use the phone's own file name.`);
      return false;
    }
    const out = !lost.length ? '' : lost.length < 3 ? `. Left out: ${lost.join('; ')}` : `, ${lost.length} left out (listed in the output log)`;
    return writeGenerated(latest(all.files), `Add ${plural(used, 'picture')}`, `${plural(used, 'picture')} added${out}`, all.remove);
  });

/** A file named twice is written once, as it was last. */
const latest = (files: GeneratedFile[]) => [...new Map(files.map((f) => [f.path, f])).values()];

// ---------- whole sets ----------

export type SetTarget = { item: PictureItem } | { app: KnownApp };

/** The picture of one icon of a set, big, before it is cut down to its files. Several `backings` are taken in turns. */
export function paintTarget(g: CanvasRenderingContext2D, size: number, target: SetTarget, index: number, style: IconStyle, palette: string[], backings: ImageBitmap[]) {
  const backing = backings.length ? inTurn(backings, index) : null;
  if ('app' in target) return paintIcon(g, size, style, target.app.glyph, colorOf(style, index, target.app.color, palette), APP_INNER, backing);
  const { item } = target;
  if (item.color) return paintIcon(g, size, style, item.glyph, colorOf(style, index, item.color, palette), 0.96, backing);
  const ink = style.tinted ? colorOf(style, index, undefined, palette) : '#ffffff';
  if (item.text) return paintKey(g, size, size, item.text, ink, style.weight);
  paintIcon(g, size, { ...style, plate: 'none', scale: 0.62, ink }, item.glyph, ink);
}

/** How big the icon of another app is on a plate of this set. */
const ON_PLATE = 0.68;

/** Files for the apps the theme has no icon for (the plate they stand on, their size on it and the shape they are cut to), and for folders. */
async function otherApps(files: FileInfo[], style: IconStyle, color: string, backing: ImageBitmap | null): Promise<Change> {
  const size = appIconSize(files);
  const folder = folderOf(files, ICONS, 'light');
  const out: GeneratedFile[] = [];
  let remove: string[] = [];
  const add = (name: string, w: number, paint: (g: CanvasRenderingContext2D) => void) => {
    const { canvas, g } = canvasOf(w, w);
    paint(g);
    out.push({ path: `${folder}${name}.png`, bytes: toPng(canvas) });
  };
  const shape = style.plate === 'none' || style.plate === 'picture' ? 'squircle' : style.plate;
  const cut = (g: CanvasRenderingContext2D, w: number, inner: number, fill: string, plate = shape) => {
    g.translate((w - w * inner) / 2, (w - w * inner) / 2);
    g.fillStyle = fill;
    g.fill(platePath(plate, w * inner));
  };
  if (style.plate !== 'none') {
    add('icon_pattern', size, (g) => paintIcon(g, size, { ...style, ink: '#00000000' }, 'circle', color, APP_INNER, backing));
    const theme = await readThemeLook(files);
    const change = lookChange(files, { ...draftOf(theme), plate: 'theme', placing: { scale: APP_INNER * ON_PLATE, x: 0, y: 0 }, mask: 'icon', maskShape: 'squircle', frame: 'none' }, theme, size);
    out.push(...change.files);
    remove = [...change.remove, ...picturesOf(files, ICONS, new Set(['icon_pattern'])).map((f) => f.path).filter((p) => p !== `${folder}icon_pattern.png`)];
  }
  add('icon_folder', size, (g) => cut(g, size, APP_INNER, 'rgba(255, 255, 255, 0.3)'));
  add('icon_folder_light', size, (g) => cut(g, size, APP_INNER, 'rgba(0, 0, 0, 0.12)'));
  add('folder_bg_grid_four_reserved', 440, (g) => cut(g, 440, 1, 'rgba(255, 255, 255, 0.24)', shape === 'circle' || shape === 'flower' || shape === 'hexagon' ? 'squircle' : shape));
  add('folder_bg_grid_four_light_reserved', 440, (g) => cut(g, 440, 1, 'rgba(0, 0, 0, 0.1)', shape === 'circle' || shape === 'flower' || shape === 'hexagon' ? 'squircle' : shape));
  return { files: out, remove };
}

export interface SetJob {
  targets: SetTarget[];
  style: IconStyle;
  palette: string[];
  /** Pictures to put behind the symbols. */
  backings: ImageBitmap[];
  /** Leave what the theme has already. */
  missingOnly: boolean;
  /** Also a plate for apps without an icon of their own. */
  others: boolean;
}

/** Draw a set of icons and put every file of each into the theme. */
export const applyIconSet = ({ targets, style, palette, backings, missingOnly, others }: SetJob) =>
  safely('Make icons', async () => {
    const files = filesNow();
    const all: Change = { files: [], remove: [] };
    let count = 0;
    const known = new Set(files.filter((f) => f.component === ICONS).map((f) => fileName(f.path).toLowerCase().replace(/\.\w+$/, '')));
    const appSize = appIconSize(files);
    for (const [index, target] of targets.entries()) {
      // Give the window a moment now and then, so it does not freeze over a big set.
      if (index % 24 === 23) await new Promise((resolve) => setTimeout(resolve));
      if ('app' in target) {
        const packages = missingOnly ? target.app.packages.filter((p) => !known.has(p.toLowerCase())) : target.app.packages;
        if (!packages.length) continue;
        const { canvas, g } = canvasOf(appSize, appSize);
        paintTarget(g, appSize, target, index, style, palette, backings);
        const change = appFiles(files, packages, toPng(canvas));
        all.files.push(...change.files);
        all.remove.push(...change.remove);
      } else {
        const { item } = target;
        if (missingOnly && itemInTheme(files, item).length) continue;
        const change = item.id === 'battery' || item.id === 'battery-level' ? batteryFiles(files, item, style, style.tinted ? colorOf(style, index, undefined, palette) : '#ffffff') : drawnFiles(files, item, target, index, style, palette, backings);
        all.files.push(...change.files);
        all.remove.push(...change.remove);
      }
      count++;
    }
    if (others && !(missingOnly && known.has('icon_mask'))) {
      const plates = await otherApps(files, style, style.colouring === 'one' ? style.main : (palette[0] ?? style.main), backings[0] ?? null);
      all.files.push(...plates.files);
      all.remove.push(...plates.remove);
    }
    if (!all.files.length) {
      toast('info', 'The theme has all of these icons already.');
      return false;
    }
    return writeGenerated(latest(all.files), `Make ${plural(count, 'icon')}`, `${plural(count, 'icon')} made`, all.remove);
  });

function drawnFiles(files: FileInfo[], item: PictureItem, target: SetTarget, index: number, style: IconStyle, palette: string[], backings: ImageBitmap[]): Change {
  if (item.text) {
    // Keys keep the place of the digit and the letters, or they would not line up.
    const { canvas, g } = canvasOf(...item.size);
    paintKey(g, canvas.width, canvas.height, item.text, style.tinted ? colorOf(style, index, undefined, palette) : '#ffffff', style.weight);
    return itemFiles(files, item, { image: canvas, content: { x: 0, y: 0, w: canvas.width, h: canvas.height } });
  }
  const size = Math.max(...item.size) * 2;
  const { canvas, g } = canvasOf(size, size);
  paintTarget(g, size, target, index, style, palette, backings);
  return itemFiles(files, item, artwork(canvas));
}

/** The battery's two pieces have to fit into each other, so they are drawn in place rather than fitted. */
function batteryFiles(files: FileInfo[], item: PictureItem, style: IconStyle, color: string): Change {
  const out: Change = { files: [], remove: [] };
  const [part] = item.parts;
  for (const mode of MODES) {
    for (const version of item.versions) {
      const known = picturesOf(files, part, new Set([version.name]), mode);
      const { canvas, g } = canvasOf(...item.size);
      paintBattery(g, canvas.width, canvas.height, item.id === 'battery' ? 'frame' : 'level', color, style.weight);
      const pixels = g.getImageData(0, 0, canvas.width, canvas.height);
      makeVersion(pixels.data, canvas.width, { x: 0, y: 0, w: canvas.width, h: canvas.height }, version, mode);
      g.putImageData(pixels, 0, 0);
      const path = `${folderOf(files, part, mode)}${version.name}.png`;
      out.files.push({ path, bytes: toPng(canvas) });
      out.remove.push(...known.map((f) => f.path).filter((p) => p !== path));
    }
  }
  return out;
}

// ---------- page backgrounds ----------

export interface Backdrop {
  /** 0 to 1: how blurred the picture is. */
  blur: number;
  /** 0 to 1: how much of the page's own colour covers it, so texts stay readable. */
  veil: number;
}

/** A page background made from a picture, for one mode. */
export function paintBackdrop(image: Drawn, { blur, veil }: Backdrop, mode: Mode, width = 1080, height = 2400) {
  const { canvas, g } = canvasOf(width, height);
  const k = Math.max(width / image.width, height / image.height);
  const px = blur * width * 0.06;
  if (px >= 0.5) g.filter = `blur(${px}px)`;
  // Drawn past the edges: a blur fades out there.
  const [w, h] = [image.width * k + px * 4, image.height * k + px * 4];
  g.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
  g.filter = 'none';
  g.globalAlpha = veil;
  g.fillStyle = mode === 'light' ? '#f7f7f9' : '#0b0b10';
  g.fillRect(0, 0, width, height);
  return canvas;
}

/** The page backgrounds a theme can set: names in light mode. */
export const PAGES: { id: 'settings' | 'phone' | 'messages'; label: string; part: string; names: string[] }[] = [
  { id: 'settings', label: 'Settings', part: 'com.android.settings', names: ['miuix_appcompat_settings_window_bg_light', 'settings_window_bg_light'] },
  { id: 'phone', label: 'Phone & Contacts', part: 'com.android.contacts', names: ['miuix_appcompat_window_bg_light'] },
  { id: 'messages', label: 'Messages & chat', part: 'com.android.mms', names: ['miuix_appcompat_window_bg_light'] },
];
export type PageId = (typeof PAGES)[number]['id'];

const nightName = (light: string) => light.replace(/_light$/, '_dark');

/** The picture a page has now, in one mode. */
export function backdropOf(files: FileInfo[], id: PageId, mode: Mode): FileInfo | undefined {
  const page = PAGES.find((p) => p.id === id)!;
  return picturesOf(files, page.part, new Set(page.names.flatMap((n) => [n, nightName(n)])), mode)[0];
}

/** Put pictures behind pages, for the modes that have one here. */
export const setBackdrop = (pages: PageId[], images: Partial<Record<Mode, ImageBitmap>>, looks: Record<Mode, Backdrop>) =>
  safely('Page background', async () => {
    const files = filesNow();
    const all: Change = { files: [], remove: [] };
    for (const mode of MODES) {
      const image = images[mode];
      if (!image) continue;
      // Nothing of a blurred picture is lost when it is small, and it takes a tenth of the space.
      const width = looks[mode].blur > 0.12 ? 540 : 1080;
      const bytes = toPng(paintBackdrop(image, looks[mode], mode, width, (width * 20) / 9));
      for (const page of PAGES.filter((p) => pages.includes(p.id))) {
        for (const light of page.names) {
          // The older name is only kept up to date where the theme has it.
          const name = mode === 'light' ? light : nightName(light);
          const known = picturesOf(files, page.part, new Set([name, light]), mode).map((f) => f.path);
          if (!light.startsWith('miuix_') && !known.length) continue;
          const path = `${folderOf(files, page.part, mode)}${name}.png`;
          all.files.push({ path, bytes });
          all.remove.push(...known.filter((p) => p !== path));
        }
      }
    }
    const names = PAGES.filter((p) => pages.includes(p.id)).map((p) => p.label);
    return writeGenerated(all.files, `Page background: ${names.join(', ')}`, `Background set for ${names.join(', ')}`, all.remove);
  });
