// What the system screens show for the open theme right now, unsaved colours
// included. Used by the phone panel, the screen editor and the Colours page,
// which needs to know what each colour paints and which texts are hard to read.
import { useMemo } from 'react';
import { withScheme } from '../../lib/colorScheme';
import { flatten, type Mode } from '../../lib/colorTokens';
import { fullSizes, type Sizes } from '../../lib/sizeTokens';
import { colorLookup, drawnSlots, pictureIndex, readIssues, resolveSlots, SLOT_IDS, type ReadIssue, type ResolvedSlots, type SlotId } from '../../lib/surfacePreview';
import { artLookup, type ArtLookup } from '../../lib/pictureCatalog';
import type { FileInfo } from '../../lib/types';
import { useColors, useThemeColors } from '../../state/colors';
import { useStore } from '../../state/store';
import { findWallpaper } from './PreviewView';
import { WALL_DIM } from './SurfaceFrame';
import { usePictures, type PictureLookup } from './surfacePictures';

const NONE: FileInfo[] = [];

export interface SurfaceModel {
  slots: Record<Mode, ResolvedSlots>;
  /** The spots each colour row paints. */
  drawn: Record<Mode, Map<string, SlotId[]>>;
  issues: Record<Mode, ReadIssue[]>;
  pictures: PictureLookup;
  wallpaper: FileInfo | undefined;
  sizes: Record<Mode, Sizes>;
  art: Record<Mode, ArtLookup>;
}

export function useSurfaceModel(): SurfaceModel {
  const files = useStore((s) => s.project?.files) ?? NONE;
  const { rows, edits } = useThemeColors();
  const index = useMemo(() => pictureIndex(files), [files]);
  const scheme = useColors((s) => s.scheme);
  const slots = useMemo(() => {
    const own = colorLookup(rows, edits);
    const look = scheme ? withScheme(own, scheme) : own;
    return { light: resolveSlots('light', look, index), night: resolveSlots('night', look, index) };
  }, [rows, edits, index, scheme]);
  const wallpaper = useMemo(() => findWallpaper(files, false), [files]);
  const needed = useMemo(() => {
    const all = new Set<FileInfo>();
    for (const mode of ['light', 'night'] as const) for (const id of SLOT_IDS) for (const f of [slots[mode][id].picture, ...Object.values(slots[mode][id].series ?? {})]) if (f) all.add(f);
    if (wallpaper) all.add(wallpaper);
    return [...all];
  }, [slots, wallpaper]);
  const pictures = usePictures(needed);
  const drawn = useMemo(() => ({ light: drawnSlots(slots.light), night: drawnSlots(slots.night) }), [slots]);
  const issues = useMemo(() => {
    const middle = (f: FileInfo) => pictures(f)?.middle;
    const wall = flatten(WALL_DIM, (wallpaper && middle(wallpaper)) || '#ff3a3f4a');
    return { light: readIssues(slots.light, 'light', wall, middle), night: readIssues(slots.night, 'night', wall, middle) };
  }, [slots, pictures, wallpaper]);
  const themeSizes = useColors((s) => s.sizes);
  const draft = useColors((s) => s.sizeDraft);
  const sizes = useMemo(() => ({ light: fullSizes(themeSizes.light, draft), night: fullSizes(themeSizes.night, draft) }), [themeSizes, draft]);
  const art = useMemo(() => ({ light: artLookup(files, 'light'), night: artLookup(files, 'night') }), [files]);
  return { slots, drawn, issues, pictures, wallpaper, sizes, art };
}
