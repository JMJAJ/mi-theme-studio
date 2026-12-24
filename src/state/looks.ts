// Changes the screen editor makes to a theme: sizes, pictures, colours that
// are not in the theme yet, and ready-made styles. Each one is written at once
// as a single undo step, for light and dark mode together: in dark mode the
// phone reads nothing but the `nightmode` folder.
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { create } from 'zustand';
import { api, errorMessage } from '../lib/api';
import type { SchemeColor } from '../lib/colorScheme';
import { darkName, type Mode } from '../lib/colorTokens';
import { plural } from '../lib/format';
import { canvasOf, decode, folderOf, picturesOf, solidImage, stemOf, stretchOf, toPng } from '../lib/pictureMake';
import { fullSizes, isSet, KNOBS, PLUGIN, resetSizes, writeSizes, type KnobId, type SizeName, type SizeSet } from '../lib/sizeTokens';
import { controlLayout, DP, type Rect } from '../lib/surfaceLayout';
import { colorHome, pictureNames, SLOTS, type SlotId, type TileId } from '../lib/surfacePreview';
import { setValues, valuesPath } from '../lib/themeValues';
import { LOOKS, paintTile, pieceStretch, PX, STYLE_PICTURES, styleColors, stylePieces, styleSizes, type TileStyle } from '../lib/tileStyles';
import type { FileInfo, NinePatchUpdate } from '../lib/types';
import { writeGenerated, type GeneratedFile } from './actions';
import { adoptTexts, currentTexts, encodeTexts, saveColors, useColors } from './colors';
import { getState, toast } from './store';

const MODES: Mode[] = ['light', 'night'];

interface EditorState {
  /** The tile whose icon is picked along with a spot. */
  tile: TileId | null;
  /** The picture that is picked, alone or along with a spot: an id of the catalogue, or `app:` and a package. */
  pic: string | null;
  /** The piece the picked thing lies on, where the phone knows it. */
  within: SlotId | null;
  /** Settings of the ready-made styles; null until something was chosen. */
  style: TileStyle | null;
}
export const useLooks = create<EditorState>(() => ({ tile: null, pic: null, within: null, style: null }));

// ---------- text files ----------

interface TextChange {
  colors?: Record<string, string | null>;
  sizes?: Partial<Record<SizeName, number | null>>;
  /** Any size, as it is written. */
  dimens?: Record<string, string | null>;
}

export type PartChange = Partial<Record<Mode, TextChange>>;

/**
 * Write values into the two theme_values.xml files of some parts, with
 * pictures along in the same undo step. A dark file is not made just to take
 * something out.
 */
export async function writeParts(parts: Record<string, PartChange>, label: string, extra: { files?: GeneratedFile[]; remove?: string[]; done?: string } = {}): Promise<boolean> {
  // Colours still waiting to be saved go first, so undo takes the steps back one by one.
  if (!(await saveColors(true))) return false;
  const now = await currentTexts();
  if (!now) return false;
  const out: Record<string, string> = {};
  for (const [part, change] of Object.entries(parts)) {
    for (const mode of MODES) {
      const { colors, sizes, dimens } = change[mode] ?? {};
      const path = valuesPath(Object.keys(now.texts), part, mode);
      const before = now.texts[path] ?? '';
      const keeps = (v: unknown) => v !== null && v !== undefined;
      if (!before && ![colors, sizes, dimens].flatMap((values) => Object.values(values ?? {})).some(keeps)) continue;
      let text = before;
      if (colors) text = setValues(text, 'color', colors);
      if (sizes) text = writeSizes(text, sizes);
      if (dimens) text = setValues(text, 'dimen', dimens);
      if (text !== before) out[path] = text;
    }
  }
  const files = [...encodeTexts(out, now.boms), ...(extra.files ?? [])];
  if (!files.length && !extra.remove?.length) return true;
  if (!(await writeGenerated(files, label, extra.done, extra.remove))) return false;
  adoptTexts({ ...now.texts, ...out });
  return true;
}

const write = (part: string, change: PartChange, label: string, extra?: Parameters<typeof writeParts>[2]) => writeParts({ [part]: change }, label, extra);

const safely = async (label: string, run: () => Promise<boolean>): Promise<boolean> => {
  try {
    return await run();
  } catch (error) {
    toast('error', `${label}: ${errorMessage(error)}`);
    return false;
  }
};

// ---------- sizes ----------

/** The sizes a mode shows right now, with one being dragged. */
export const shownSizes = (mode: Mode) => {
  const { sizes, sizeDraft } = useColors.getState();
  return fullSizes(sizes[mode], sizeDraft);
};

/** Show a size without writing it yet. Several drags of one gesture add up from where it started. */
export const draftSize = (knob: KnobId, value: number, from = shownSizes(useColors.getState().mode)) => useColors.setState((s) => ({ sizeDraft: { ...s.sizeDraft, ...KNOBS[knob].set(value, from) } }));

/** Write the sizes shown by `draftSize`. */
export function commitSizes(label: string) {
  const draft: SizeSet = useColors.getState().sizeDraft;
  if (!Object.keys(draft).length) return Promise.resolve(true);
  return safely(label, async () => {
    const done = await write(PLUGIN, { light: { sizes: draft }, night: { sizes: draft } }, label);
    // What was drawn is either in the theme now or could not be written.
    if (useColors.getState().sizeDraft === draft) useColors.setState({ sizeDraft: {} });
    return done;
  });
}

let settling: number | undefined;
/** Write the sizes once they have stopped changing (sliders, arrow keys). */
export function settleSizes(label: string) {
  window.clearTimeout(settling);
  settling = window.setTimeout(() => void commitSizes(label), 450);
}

export function resetSize(id: KnobId) {
  const { sizes } = useColors.getState();
  const knob = KNOBS[id];
  if (!isSet(knob, sizes)) return Promise.resolve(true);
  return safely('Reset size', () => write(PLUGIN, { light: { sizes: resetSizes(knob, sizes.light) }, night: { sizes: resetSizes(knob, sizes.night) } }, `Reset ${knob.label.toLowerCase()}`));
}

// ---------- colours ----------

/** Give a spot a colour of its own, starting from what the phone shows without one. */
export function addColor(id: SlotId) {
  const home = colorHome(id);
  if (!home) return Promise.resolve(false);
  const [light, night] = SLOTS[id].base;
  return safely('Add colour', () => write(home.part, { light: { colors: { [home.name]: light } }, night: { colors: { [darkName(home.name)]: night } } }, `Add colour: ${SLOTS[id].label}`));
}

/** Write a colour scheme into every part it reaches, light and dark. */
export const applyScheme = (colors: SchemeColor[]) =>
  safely('Apply colours', () => {
    const parts: Record<string, { light: { colors: Record<string, string> }; night: { colors: Record<string, string> } }> = {};
    for (const { part, name, light, night } of colors) {
      const change = (parts[part] ??= { light: { colors: {} }, night: { colors: {} } });
      change.light.colors[name] = light;
      change.night.colors[darkName(name)] = night;
    }
    return writeParts(parts, 'Colour scheme', { done: `Colour scheme used in ${plural(Object.keys(parts).length, 'part')}, light and dark` });
  });

// ---------- pictures ----------

/** The piece a control center spot paints, in drawn units; undefined for other screens. */
function pieceRect(id: SlotId, sizes = shownSizes(useColors.getState().mode)): Rect | undefined {
  const l = controlLayout(sizes);
  if (/^ccCard(On|Off|None|Data)$/.test(id)) return l.cards[0];
  if (/^cc(On|Off|None|Warn)$/.test(id)) return l.toggles[0];
  return ({ ccMedia: l.player, ccSlider: l.sliders[0], ccSliderFill: l.sliders[0], ccEntry: l.entry, ccEdit: l.edit } as Partial<Record<SlotId, Rect>>)[id];
}

/** Pictures are never wider than a phone's screen. */
const WIDEST = 1080;

/**
 * A picture from disk, ready for a spot. Drawn shapes are kept as they are,
 * and stretch in the middle when they are made for it. HyperOS does not round
 * pictures, so photos are cropped and rounded here.
 */
async function fitPicture(bytes: Uint8Array, source: string, id: SlotId): Promise<{ bytes: Uint8Array; nine: boolean; stretch?: NinePatchUpdate }> {
  if (/\.9\.png$/i.test(source)) return { bytes, nine: true };
  const image = await decode(bytes);
  const rect = pieceRect(id);
  if (!rect || !solidImage(image)) {
    const k = Math.min(1, WIDEST / image.width);
    const { canvas, g } = canvasOf(image.width * k, image.height * k);
    g.drawImage(image, 0, 0, canvas.width, canvas.height);
    const stretch = STRETCHY.has(id) ? stretchOf(g.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height) : null;
    if (stretch) return { bytes: toPng(canvas), nine: true, stretch };
    return { bytes: k === 1 && /\.png$/i.test(source) ? bytes : toPng(canvas), nine: false };
  }
  const [w, h, r] = [rect.w, rect.h, rect.r].map((v) => (v / DP) * PX);
  const { canvas, g } = canvasOf(w, h);
  g.beginPath();
  g.roundRect(0, 0, canvas.width, canvas.height, r);
  g.clip();
  const scale = Math.max(canvas.width / image.width, canvas.height / image.height);
  g.drawImage(image, (canvas.width - image.width * scale) / 2, (canvas.height - image.height * scale) / 2, image.width * scale, image.height * scale);
  return { bytes: toPng(canvas), nine: false };
}

/** Spots that come in any size on the phone: a message is as long as its text. */
const STRETCHY = new Set<SlotId>(['shadeCard', 'homeSearch', 'homeSearchLight', 'setSearch', 'setCard', 'telTabs', 'smsSearch', 'chatIn', 'chatOut', 'chatBox', 'homeBadge']);

const filesNow = () => getState().project?.files ?? [];
const bothNames = (names: string[]) => new Set([...names, ...names.map(darkName)]);

/** Where a spot's picture is, or would go. */
export const pictureOf = (files: FileInfo[], id: SlotId) => pictureNames(id, (part, name) => picturesOf(files, part, bothNames([name])).length > 0);

/** Light and dark mode each have a picture of their own here, so a new one goes to one of them. */
export function ownPictures(files: FileInfo[], id: SlotId): boolean {
  const target = pictureOf(files, id);
  if (!target) return false;
  const [light, night] = MODES.map((mode) =>
    picturesOf(files, target.part, bothNames(target.names), mode)
      .map((f) => `${f.width}x${f.height}:${f.size}`)
      .sort()
      .join(),
  );
  return !!light && !!night && light !== night;
}

/** Put a picture into a spot, in both modes or in one, in place of every version of it. */
export const setPicture = (id: SlotId, source: string, only?: Mode) =>
  safely('Use picture', async () => {
    const files = filesNow();
    const target = pictureOf(files, id);
    if (!target) return false;
    const { data } = await api.localImageRead(source);
    const { bytes, nine, stretch } = await fitPicture(new Uint8Array(data), source, id);
    const made = target.names.flatMap((name) => MODES.filter((mode) => !only || mode === only).map((mode) => ({ path: `${folderOf(files, target.part, mode)}${mode === 'light' ? name : darkName(name)}${nine ? '.9' : ''}.png`, bytes, nine: stretch })));
    return write(target.part, {}, `Picture: ${SLOTS[id].label}`, { files: made, remove: picturesOf(files, target.part, bothNames(target.names), only).map((f) => f.path) });
  });

/** Take a spot's picture out in both modes, so the colour (or HyperOS's own look) shows again. */
export function removePicture(id: SlotId) {
  const files = filesNow();
  const target = pictureOf(files, id);
  if (!target) return Promise.resolve(false);
  return safely('Remove picture', () => write(target.part, {}, `Remove picture: ${SLOTS[id].label}`, { remove: picturesOf(files, target.part, bothNames(target.names)).map((f) => f.path) }));
}

const PICTURE_FILES = [{ name: 'Pictures', extensions: ['png', 'webp', 'jpg', 'jpeg'] }];

export async function pickPicture(title: string): Promise<string | null> {
  const picked = await openDialog({ title, multiple: false, directory: false, filters: PICTURE_FILES });
  return typeof picked === 'string' ? picked : null;
}

export async function pickPictures(title: string): Promise<string[]> {
  const picked = await openDialog({ title, multiple: true, directory: false, filters: PICTURE_FILES });
  return picked ? (Array.isArray(picked) ? picked : [picked]) : [];
}

// ---------- ready-made styles ----------

export const applyStyle = (style: TileStyle) =>
  safely('Apply style', async () => {
    const files = getState().project?.files ?? [];
    const { sizes, mode } = useColors.getState();
    const owned = picturesOf(files, PLUGIN, new Set(STYLE_PICTURES)).map((f) => f.path);
    const names = new Set(owned.map(stemOf));
    const made: GeneratedFile[] = [];
    for (const piece of stylePieces(style, fullSizes(sizes[mode]), (name) => names.has(name))) {
      const { canvas, g } = canvasOf(piece.w * PX, piece.h * PX);
      g.scale(canvas.width / piece.w, canvas.height / piece.h);
      paintTile(g, piece.w, piece.h, style, piece.state);
      const bytes = toPng(canvas);
      for (const at of MODES) made.push({ path: `${folderOf(files, PLUGIN, at)}${piece.name}${piece.nine ? '.9' : ''}.png`, bytes, nine: piece.nine ? pieceStretch(piece, style.shape) : undefined });
    }
    const change = { colors: styleColors(style), sizes: styleSizes(style) };
    const label = LOOKS.find((l) => l.id === style.look)!.label;
    return write(PLUGIN, { light: change, night: change }, `Control center style: ${label}`, { files: made, remove: owned, done: `${label} style applied to every tile` });
  });
