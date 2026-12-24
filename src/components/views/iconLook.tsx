// Icons of apps the theme does not cover, drawn the way the phone composes
// them: a stand-in for the app's own icon, or the real one from its .apk.
import { useEffect, useMemo, useRef, useState } from 'react';
import { inkFor, paintGlyph, platePath } from '../../lib/iconMaker';
import type { GlyphId } from '../../lib/glyphs';
import { placeApp, type Raster } from '../../lib/iconMask';
import { canvasOf } from '../../lib/pictureMake';
import type { FileInfo } from '../../lib/types';
import { lookFiles, NO_LOOK, PREVIEW, rasterOf, readThemeLook, wear, type Look, type ThemeLook } from '../../state/iconLook';

/** What the theme does to uncovered apps now. `ready` is false while its files are read. */
export function useThemeLook(files: FileInfo[]): { theme: ThemeLook; ready: boolean } {
  const key = useMemo(() => lookFiles(files).map((f) => `${f.path}@${f.rev}`).join('|'), [files]);
  const [state, setState] = useState<{ key: string | null; theme: ThemeLook }>({ key: null, theme: NO_LOOK });
  const latest = useRef(files);
  latest.current = files;
  useEffect(() => {
    let current = true;
    readThemeLook(latest.current).then(
      (theme) => current && setState({ key, theme }),
      () => current && setState({ key, theme: NO_LOOK }),
    );
    return () => {
      current = false;
    };
  }, [key]);
  return { theme: state.theme, ready: state.key === key };
}

/** How app makers draw their icons; a plate has to work with all of them. */
export type IconKind = 'layered' | 'white' | 'square' | 'round' | 'free';
export const KINDS: Record<IconKind, string> = {
  layered: 'Layered icon in one colour',
  white: 'Layered icon on white',
  square: 'Older square icon',
  round: 'Round icon',
  free: 'Icon without a plate',
};
/** In about the shares they have on a phone. */
const MIX: IconKind[] = ['layered', 'white', 'round', 'layered', 'free', 'white', 'layered', 'square'];
export const kindOf = (index: number) => MIX[index % MIX.length];

const drawn = new Map<string, Raster>();

/** An app's own icon in its square, drawn from memory. */
export function standIn(app: { glyph: GlyphId; color: string }, kind: IconKind): Raster {
  const key = `${app.glyph}|${app.color}|${kind}`;
  const known = drawn.get(key);
  if (known) return known;
  const s = 192;
  const { canvas, g } = canvasOf(s, s);
  const layered = kind === 'layered' || kind === 'white';
  const plate = kind === 'white' ? '#ffffff' : app.color;
  g.fillStyle = plate;
  if (layered) g.fillRect(0, 0, s, s);
  else if (kind !== 'free') {
    const inner = kind === 'round' ? 0.94 : 0.86;
    g.save();
    g.translate((s * (1 - inner)) / 2, (s * (1 - inner)) / 2);
    g.fill(platePath(kind === 'round' ? 'circle' : 'rounded', s * inner));
    g.restore();
  }
  const size = s * (layered ? 0.46 : kind === 'free' ? 0.96 : 0.5);
  g.translate((s - size) / 2, (s - size) / 2);
  paintGlyph(g, size, app.glyph, kind === 'white' || kind === 'free' ? app.color : inkFor(app.color), { weight: kind === 'free' ? 2.6 : 2, duotone: true });
  const icon = placeApp(rasterOf(canvas, s), PREVIEW, layered);
  drawn.set(key, icon);
  return icon;
}

export function MaskedIcon({ icon, look, index = 0 }: { icon: Raster; look: Look; index?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    canvas.width = canvas.height = PREVIEW;
    canvas.getContext('2d')!.putImageData(new ImageData(wear(icon, look, index).data as Uint8ClampedArray<ArrayBuffer>, PREVIEW, PREVIEW), 0, 0);
  }, [icon, look, index]);
  return <canvas ref={ref} />;
}
