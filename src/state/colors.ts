// The theme's colours while they are being edited: what the files say, the
// changes not saved yet (kept in the main store, next to the text drafts), and
// what is picked in the list or on the phone. The Colours page, the screen
// editor and the phone panel all work from this. Sizes come from the same
// files, so they are read along.
import { useEffect } from 'react';
import { create } from 'zustand';
import { api, errorMessage } from '../lib/api';
import { applyEdits, countEdits, darkRow, nightOf, pairColors, sameColor, valueOf, valuesFile, withEdit, type ColorEdits, type ColorRow, type Mode } from '../lib/colorTokens';
import type { SchemeColor } from '../lib/colorScheme';
import { themeSizes, type SizeSet } from '../lib/sizeTokens';
import { themeDimens, type ThemeDimens } from '../lib/stockModel';
import type { SlotId, SurfaceId } from '../lib/surfacePreview';
import { plural } from '../lib/format';
import type { FileInfo, ProjectSnapshot } from '../lib/types';
import { applyDraft, writeGenerated } from './actions';
import { getState, setState, useStore } from './store';

export type ColorFilter = 'all' | 'missing' | 'issues' | 'changed';

interface ColorsState {
  /** File versions `rows` was read from; null until the first read. */
  stamp: string | null;
  rows: ColorRow[];
  /** Sizes of the control center and the volume panel in each mode's file. */
  sizes: Record<Mode, SizeSet>;
  /** Every size the theme sets, in any part. */
  dimens: ThemeDimens;
  /** Sizes being dragged, on top of what the files say in both modes. */
  sizeDraft: SizeSet;
  error: string | null;
  surface: SurfaceId;
  mode: Mode;
  /** The colour picked in the list or on the phone. */
  row: string | null;
  /** The spot picked on the phone; it may have no colour of its own. */
  spot: SlotId | null;
  /** Rows whose equal light and dark values are edited one by one. */
  apart: ReadonlySet<string>;
  /** What each main colour was last changed to, by its colour in the files. */
  moved: Readonly<Record<string, string>>;
  /** Which colours the page lists. */
  filter: ColorFilter;
  /** A colour scheme being put together: shown on the phone, not in the theme yet. */
  scheme: SchemeColor[] | null;
}

const NO_SIZES: Record<Mode, SizeSet> = { light: {}, night: {} };
const NO_DIMENS: ThemeDimens = new Map();

export const useColors = create<ColorsState>(() => ({ stamp: null, rows: [], sizes: NO_SIZES, dimens: NO_DIMENS, sizeDraft: {}, error: null, surface: 'shade', mode: 'light', row: null, spot: null, apart: new Set(), moved: {}, filter: 'all', scheme: null }));

/** Another theme was opened: its colours have the same names, but nothing picked for the last one applies. */
export const forgetPicks = () => useColors.setState({ stamp: null, rows: [], sizes: NO_SIZES, dimens: NO_DIMENS, sizeDraft: {}, row: null, spot: null, apart: new Set(), moved: {}, filter: 'all', scheme: null });

const sourcesOf = (project: ProjectSnapshot | null): FileInfo[] => (project?.files ?? []).filter((f) => valuesFile(f.path) !== null);
const stampOf = (files: FileInfo[]) => files.map((f) => `${f.path}:${f.rev}`).join('|');

/** The text of the theme's theme_values.xml files, with the unapplied text edits in them applied first. Null when those cannot be applied. */
export async function currentTexts() {
  for (const file of sourcesOf(getState().project)) if (getState().drafts[file.path] && !(await applyDraft(file.path))) return null;
  return readAll(sourcesOf(getState().project));
}

/** Files to write for new texts, each with the byte order mark it had. */
export function encodeTexts(texts: Record<string, string>, boms: ReadonlySet<string>) {
  const encoder = new TextEncoder();
  return Object.entries(texts).map(([path, text]) => ({ path, bytes: encoder.encode(`${boms.has(path) ? '\ufeff' : ''}${text}`) }));
}

/** Take over texts just written, so the screens do not wait for them to be read back. */
export function adoptTexts(texts: Record<string, string>) {
  useColors.setState({ stamp: stampOf(sourcesOf(getState().project)), rows: pairColors(texts), sizes: themeSizes(texts), dimens: themeDimens(texts), sizeDraft: {}, error: null });
}

async function readAll(files: FileInfo[]) {
  const found = await Promise.all(files.map((f) => api.fileText(f.path)));
  return { texts: Object.fromEntries(found.map((t) => [t.path, t.text])), boms: new Set(found.filter((t) => t.bom).map((t) => t.path)) };
}

/** Keep the edits that still change something in the files as they are now. */
function stillNeeded(edits: ColorEdits, rows: ColorRow[]): ColorEdits {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out: ColorEdits = {};
  for (const [id, edit] of Object.entries(edits)) {
    const row = byId.get(id);
    if (!row) continue;
    const kept = Object.fromEntries(Object.entries(edit).filter(([mode, value]) => value !== undefined && !sameColor(value, row[mode as Mode]?.value)));
    if (Object.keys(kept).length) out[id] = kept;
  }
  return out;
}

let reading: string | null = null;

async function refresh(project: ProjectSnapshot | null) {
  const files = sourcesOf(project);
  const stamp = stampOf(files);
  if (stamp === useColors.getState().stamp || stamp === reading) return;
  reading = stamp;
  try {
    const { texts } = await readAll(files);
    if (reading !== stamp) return;
    const rows = pairColors(texts);
    setState((s) => ({ colorEdits: stillNeeded(s.colorEdits, rows) }));
    useColors.setState((s) => ({ stamp, rows, sizes: themeSizes(texts), dimens: themeDimens(texts), sizeDraft: {}, error: null, row: rows.some((r) => r.id === s.row) ? s.row : null }));
  } catch (error) {
    if (reading === stamp) useColors.setState({ error: errorMessage(error) });
  } finally {
    if (reading === stamp) reading = null;
  }
}

/** The open theme's colours, read again whenever one of their files changes. `ready` is false until the first read. */
export function useThemeColors() {
  const project = useStore((s) => s.project);
  const edits = useStore((s) => s.colorEdits);
  const { rows, stamp, error } = useColors();
  useEffect(() => void refresh(project), [project]);
  return { rows, edits, ready: stamp !== null, error };
}

/** The light and dark value are the same colour and change together. */
export function isLinked(row: ColorRow, edits: ColorEdits, apart: ReadonlySet<string>): boolean {
  const light = valueOf(row, 'light', edits);
  return light !== undefined && !apart.has(row.id) && sameColor(light, nightOf(row, edits));
}

/** Change a colour, and its twin along with it while both are the same. */
export function changeColor(row: ColorRow, mode: Mode, value: string) {
  setState((s) => {
    const set = (edits: ColorEdits, at: Mode) => withEdit(edits, at === 'night' ? darkRow(row) : row, at, value);
    let next = set(s.colorEdits, mode);
    if (isLinked(row, s.colorEdits, useColors.getState().apart)) next = set(next, mode === 'light' ? 'night' : 'light');
    return { colorEdits: next };
  });
}

export function toggleLink(id: string) {
  useColors.setState((s) => {
    const apart = new Set(s.apart);
    if (!apart.delete(id)) apart.add(id);
    return { apart };
  });
}

/**
 * Write the unsaved colours into their theme_values.xml files as one undoable
 * change, `quiet` without a message. False when nothing could be written.
 */
export async function saveColors(quiet = false): Promise<boolean> {
  if (!countEdits(getState().colorEdits)) return true;
  // Unapplied text edits of the same files go in first, so neither change overwrites the other.
  const now = await currentTexts();
  if (!now) return false;
  const edits = getState().colorEdits;
  const count = countEdits(edits);
  const out = applyEdits(now.texts, pairColors(now.texts), edits);
  const files = encodeTexts(out, now.boms);
  if (!files.length) return true;
  const done = await writeGenerated(files, `Change ${plural(count, 'colour')}`, quiet ? undefined : `${plural(count, 'colour')} saved in ${plural(files.length, 'file')}`);
  if (!done) return false;
  adoptTexts({ ...now.texts, ...out });
  // Colours changed while the files were written stay unsaved.
  setState((s) => ({ colorEdits: stillNeeded(s.colorEdits, useColors.getState().rows) }));
  return true;
}
