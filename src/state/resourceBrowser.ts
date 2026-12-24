// The stock resource browser: which of the phone's own apps are open, what is
// looked for, and putting their colours, sizes and pictures into the theme.
// The app files stay where they are and are opened again next time; only
// copies read from the phone are kept by this app.
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { create } from 'zustand';
import { api, errorMessage, newOpId } from '../lib/api';
import { plural } from '../lib/format';
import { canvasOf, folderOf, picturesOf, solidImage, stretchOf, toPng } from '../lib/pictureMake';
import { goneRows, inTheme, isList, partOf, startColors, stockRows, type StockApp, type StockKind, type StockRow, type StockState, type ThemeSide } from '../lib/stockModel';
import type { SlotId, SurfaceId } from '../lib/surfacePreview';
import type { StockFound } from '../lib/types';
import type { Mode } from '../lib/colorTokens';
import { applySnapshot, goTo, operations, readyDevice, type GeneratedFile } from './actions';
import { saveColors, useColors } from './colors';
import { writeParts, type PartChange } from './looks';
import { readSource, safely } from './pictures';
import { getState, setState, toast } from './store';

const MODES: Mode[] = ['light', 'night'];
const KEY = 'mts.stock.v1';

interface BrowserState {
  apps: StockApp[];
  /** Apps from last time whose file is gone or cannot be read any more. */
  missing: { path: string; error: string }[];
  /** What is being read right now. */
  reading: string | null;
  /** Several apps were found in a folder: the user picks. */
  found: StockFound[] | null;
  /** The list of phone apps is open. */
  phone: boolean;
  /** Package of the only app to look in; null for all of them. */
  app: string | null;
  kind: StockKind;
  query: string;
  surface: SurfaceId | null;
  state: StockState;
  /** Id of the row that is open. */
  picked: string | null;
}

export const useBrowser = create<BrowserState>(() => ({ apps: [], missing: [], reading: null, found: null, phone: false, app: null, kind: 'color', query: '', surface: null, state: 'all', picked: null }));
const set = useBrowser.setState;

/** Open the page, on one app if it is there and on one screen. */
export function openStock(look: { app?: string; surface?: SurfaceId; query?: string } = {}) {
  const app = useBrowser.getState().apps.find((a) => look.app && partOf(a.info.package) === partOf(look.app));
  set({ app: app?.info.package ?? null, surface: look.surface ?? null, query: look.query ?? '', state: 'all', picked: null });
  goTo('design', 'stock');
}

// ---------- apps ----------

/** Apps of last time that are still to be opened. */
let waiting: string[] = [];

const remember = () => {
  const { apps, missing } = useBrowser.getState();
  try {
    localStorage.setItem(KEY, JSON.stringify([...new Set([...apps.map((a) => a.info.path), ...missing.map((m) => m.path), ...waiting])]));
  } catch {
    /* the list is a convenience */
  }
};

function remembered(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((p) => typeof p === 'string') : [];
  } catch {
    return [];
  }
}

let stamps = 0;
function adopt(opened: Omit<StockApp, 'stamp'>) {
  const app = { ...opened, stamp: Date.now() + ++stamps };
  set((s) => ({
    apps: [...s.apps.filter((a) => a.info.package !== app.info.package), app].sort((a, b) => a.info.name.localeCompare(b.info.name)),
    missing: s.missing.filter((m) => m.path !== app.info.path),
  }));
}

let first = true;
/** Open the apps of last time, once. */
export async function reopenApps() {
  if (!first) return;
  first = false;
  waiting = remembered();
  for (const path of [...waiting]) {
    set({ reading: path });
    try {
      adopt(await api.stockOpen(path));
    } catch (error) {
      set((s) => ({ missing: [...s.missing, { path, error: errorMessage(error) }] }));
    }
    waiting = waiting.filter((p) => p !== path);
  }
  set({ reading: null });
}

/** Open app files or unpacked folders, and show the one that was added. */
export async function addApps(paths: string[]) {
  set({ found: null });
  let last: string | null = null;
  for (const path of paths) {
    set({ reading: path });
    try {
      const opened = await api.stockOpen(path);
      adopt(opened);
      last = opened.info.package;
    } catch (error) {
      toast('error', errorMessage(error));
    }
  }
  set({ reading: null });
  if (last) set({ app: paths.length === 1 ? last : null, picked: null });
  remember();
}

export async function addAppFiles() {
  const picked = await openDialog({ title: 'Add apps', multiple: true, directory: false, filters: [{ name: 'Android apps', extensions: ['apk'] }] });
  if (picked) await addApps(Array.isArray(picked) ? picked : [picked]);
}

/** One unpacked app, or a folder with apps in it. */
export async function addAppFolder() {
  const folder = await openDialog({ title: 'Folder of an unpacked app, or with apps in it', multiple: false, directory: true });
  if (typeof folder !== 'string') return;
  set({ reading: folder });
  try {
    const found = await api.stockFind(folder);
    if (!found.length) toast('warning', 'No apps in this folder. An app is an .apk file, or a folder with resources.arsc or res/values in it.');
    else if (found.length === 1) await addApps([found[0].path]);
    else set({ found });
  } catch (error) {
    toast('error', errorMessage(error));
  } finally {
    set({ reading: null });
  }
}

/** Read an app from the connected phone. Nothing on the phone changes. */
export async function addFromPhone(pkg: string): Promise<boolean> {
  const device = readyDevice();
  if (!device) return false;
  const opId = newOpId('stock');
  operations.set(opId, `Reading ${pkg}`);
  set({ reading: pkg });
  try {
    adopt(await api.stockFromPhone(device.serial, pkg, opId));
    set({ app: pkg, picked: null, phone: false });
    remember();
    return true;
  } catch (error) {
    toast('error', errorMessage(error));
    return false;
  } finally {
    operations.delete(opId);
    set({ reading: null });
  }
}

/** Take an app off the list. Its file stays, unless it is a copy read from the phone. */
export async function removeApp(app: StockApp) {
  const { package: pkg, path } = app.info;
  set((s) => ({ apps: s.apps.filter((a) => a !== app), app: s.app === pkg ? null : s.app, picked: s.picked?.startsWith(`${pkg}\n`) ? null : s.picked }));
  remember();
  await api.stockClose(pkg, path).catch((error) => toast('error', errorMessage(error)));
}

export function forgetMissing(path: string) {
  set((s) => ({ missing: s.missing.filter((m) => m.path !== path) }));
  remember();
}

// ---------- rows ----------

const ROWS = new WeakMap<StockApp, StockRow[]>();
export function rowsOf(app: StockApp): StockRow[] {
  let rows = ROWS.get(app);
  if (!rows) ROWS.set(app, (rows = stockRows(app)));
  return rows;
}

/** The rows of some apps, with what the theme sets that they do not have. */
export const allRows = (apps: StockApp[], theme: ThemeSide): StockRow[] => apps.flatMap((app) => [...rowsOf(app), ...goneRows(app, theme)]);

/** Open what an app calls by this name; pictures are put together from colours as well. */
export function lookUp(app: string, name: string) {
  const row = useBrowser.getState().apps.filter((a) => a.info.package === app).flatMap(rowsOf).find((r) => r.kind !== 'size' && (r.name === name || r.dark === name));
  if (row) set({ kind: row.kind, picked: row.id });
  else toast('info', `${name} belongs to another app, or to Android itself.`);
}

/** Something was clicked on the phone: open what the app calls it. */
export function pickFromPhone(spot: SlotId | null, pic: string | null) {
  const { apps, kind } = useBrowser.getState();
  const hits = apps.flatMap(rowsOf).filter((r) => r.where.some((w) => (spot && w.spot === spot) || (pic && w.pic === pic)));
  const row = hits.find((r) => r.kind === kind) ?? hits[0];
  if (row) set({ kind: row.kind, picked: row.id });
  else toast('info', apps.length ? 'None of the apps you added has this. It may belong to another one.' : 'Add the app this belongs to first.');
}

// ---------- into the theme ----------

/** The same change for several rows, sorted by the part and mode it goes to. */
const change = (rows: StockRow[], of: (row: StockRow, mode: Mode) => PartChange[Mode]): Record<string, PartChange> => {
  const parts: Record<string, PartChange> = {};
  for (const row of rows) {
    const part = (parts[row.part] ??= {});
    for (const mode of MODES) {
      const { colors, dimens } = of(row, mode) ?? {};
      const now = (part[mode] ??= {});
      if (colors) now.colors = { ...now.colors, ...colors };
      if (dimens) now.dimens = { ...now.dimens, ...dimens };
    }
  }
  return parts;
};

const nameIn = (row: StockRow, mode: Mode) => (mode === 'night' ? (row.dark ?? row.name) : row.name);
const what = (rows: StockRow[], noun: string) => (rows.length === 1 ? rows[0].name : plural(rows.length, noun));

/** Put colours into the theme with the values the phone has now, as a start. */
export const addColors = (rows: StockRow[]) =>
  safely('Add colours', () => writeParts(change(rows, (row, mode) => ({ colors: { [nameIn(row, mode)]: startColors(row)[mode] } })), `Add ${what(rows, 'colour')}`, { done: `${what(rows, 'colour')} added to the theme, light and dark. Change ${rows.length === 1 ? 'it' : 'them'} to see a difference.` }));

export const addSizes = (rows: StockRow[]) =>
  safely('Add sizes', () => writeParts(change(rows.filter((r) => r.size), (row) => ({ dimens: { [row.name]: row.size! } })), `Add ${what(rows, 'size')}`, { done: `${what(rows, 'size')} added to the theme` }));

export const setSize = (row: StockRow, value: string) => safely('Change size', () => writeParts(change([row], () => ({ dimens: { [row.name]: value } })), `Size ${row.name}: ${value}`));

/** The theme's files of a picture, in every size, light and dark. */
const filesOf = (row: StockRow, mode?: Mode) => {
  const files = getState().project?.files ?? [];
  const names = [row.name, row.dark].filter((n) => n !== undefined).map((n) => n.toLowerCase());
  return picturesOf(files, row.part, new Set(names), mode).map((f) => f.path);
};

const resFolder = (part: string, mode: Mode) => folderOf(getState().project?.files ?? [], part, mode).replace(/res\/[^/]*\/$/, '');

/** Copy pictures out of the apps into the theme, light and dark, one undo step for each app. */
export const takePictures = (rows: StockRow[]) =>
  safely('Copy pictures', async () => {
    if (!(await saveColors(true))) return false;
    let copied = 0;
    const failed: string[] = [];
    setState({ busy: `Copying ${plural(rows.length, 'picture')}…` });
    for (const app of new Set(rows.map((r) => r.app))) {
      const mine = rows.filter((r) => r.app === app);
      const items = mine.flatMap((r) => MODES.map((mode) => ({ name: nameIn(r, mode), night: mode === 'night', folder: resFolder(r.part, mode) })));
      const response = await api.stockTake(app, items, mine.flatMap((r) => filesOf(r)), `Copy ${what(mine, 'picture')}`);
      applySnapshot(response.snapshot);
      const lost = new Set(response.failed);
      failed.push(...mine.filter((r) => lost.has(r.name)).map((r) => r.name));
      copied += mine.length - mine.filter((r) => lost.has(r.name)).length;
    }
    toast(failed.length ? 'warning' : 'success', `${plural(copied, 'picture')} copied into the theme, light and dark${failed.length ? `. ${plural(failed.length, 'picture')} left out: the phone puts them together from others.` : ''}`);
    return true;
  }).finally(() => setState({ busy: null }));

/** Pictures are never wider than a phone's screen. */
const WIDEST = 1080;

/** A picture of the user's own under the name the app reads, at the size it shows at. */
export const ownPicture = (row: StockRow, path: string) =>
  safely('Use picture', async () => {
    const [{ image, bytes }, { picture }] = await Promise.all([readSource({ path }), api.stockDetails(row.app, 'picture', row.name)]);
    let made: Omit<GeneratedFile, 'path'>;
    let nine = /\.9\.png$/i.test(path);
    if (nine) made = { bytes };
    else {
      const stretchy = row.picture?.kind === 'nine';
      const k = Math.min(1, WIDEST / image.width);
      // What stretches keeps its own shape: it is as large as its content on the phone.
      const [w, h] = !stretchy && picture?.width && picture.height ? [picture.width, picture.height] : [image.width * k, image.height * k];
      const { canvas, g } = canvasOf(w, h);
      const fit = (solidImage(image) ? Math.max : Math.min)(canvas.width / image.width, canvas.height / image.height);
      g.drawImage(image, (canvas.width - image.width * fit) / 2, (canvas.height - image.height * fit) / 2, image.width * fit, image.height * fit);
      const stretch = stretchy ? stretchOf(g.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height) : null;
      nine = !!stretch;
      made = { bytes: toPng(canvas), nine: stretch ?? undefined };
    }
    const files = MODES.map((mode) => ({ ...made, path: `${resFolder(row.part, mode)}res/drawable-xxhdpi/${nameIn(row, mode)}${nine ? '.9' : ''}.png` }));
    const kept = new Set(files.map((f) => f.path));
    return writeParts({}, `Picture: ${row.name}`, { files, remove: filesOf(row).filter((p) => !kept.has(p)) });
  });

/** Take rows out of the theme, so the phone shows its own again. */
export const removeRows = (rows: StockRow[]) =>
  safely('Remove from the theme', () => {
    const names = (row: StockRow) => Object.fromEntries([row.name, row.dark].filter((n) => n !== undefined).map((n) => [n, null]));
    return writeParts(
      change(rows.filter((r) => r.kind !== 'picture'), (row) => (row.kind === 'color' ? { colors: names(row) } : { dimens: names(row) })),
      `Remove ${what(rows, rows[0].kind === 'color' ? 'colour' : rows[0].kind)}`,
      { remove: rows.filter((r) => r.kind === 'picture').flatMap((r) => filesOf(r)) },
    );
  });

/** Put rows of one kind into the theme, as the phone has them. */
export const addAll = (rows: StockRow[]) => (rows[0]?.kind === 'color' ? addColors(rows) : rows[0]?.kind === 'size' ? addSizes(rows) : takePictures(rows));
/** Not in the theme yet, and something a theme can hold. */
export const addable = (row: StockRow, theme: ThemeSide) => !row.gone && !isList(row) && !inTheme(row, theme) && row.picture?.kind !== 'plain';

/** Show on the phone where a colour or size is. */
export function showSpot(surface: SurfaceId, spot: SlotId | undefined) {
  useColors.setState({ surface, spot: spot ?? null, row: null });
}
