// A colour scheme for the whole theme: pick an accent (the wallpaper's own
// colours come first), look at the screens on the phone, apply. The way to
// give a theme made from scratch its colours, or an existing one new ones.
import { useEffect, useMemo, useState } from 'react';
import { Check, Loader2, Moon, Palette, RotateCcw, Sun } from 'lucide-react';
import { ACCENTS, firstScheme, SCHEME_AREAS, schemeColors, schemeOf, unlike, type Scheme, type SchemeArea, type SchemeSide } from '../../lib/colorScheme';
import { colorLookup } from '../../lib/surfacePreview';
import type { Mode } from '../../lib/colorTokens';
import type { FileInfo } from '../../lib/types';
import { applyScheme } from '../../state/looks';
import { useColors, useThemeColors } from '../../state/colors';
import { updateLayout, useStore } from '../../state/store';
import { useWallpaperPalette } from './IconMaker';
import { findWallpaper } from './PreviewView';

const NONE: FileInfo[] = [];

/** Whether a style with pictures of its own is on the control center: colours chosen here would only be seen between them. */
const tilesPainted = (files: FileInfo[]) => files.some((f) => /miui\.systemui\.plugin.*qs_card_background_enabled/.test(f.path));

export function SchemeSection({ first }: { first: boolean }) {
  const files = useStore((s) => s.project?.files) ?? NONE;
  const home = useMemo(() => findWallpaper(files, false), [files]);
  const lock = useMemo(() => findWallpaper(files, true), [files]);
  const fromHome = useWallpaperPalette(home);
  const fromLock = useWallpaperPalette(lock);
  const found = useMemo(() => unlike([...fromHome, ...fromLock]).slice(0, 10), [fromHome, fromLock]);
  const { rows } = useThemeColors();
  const current = useMemo(() => schemeOf(colorLookup(rows)), [rows]);
  const [scheme, setScheme] = useState<Scheme | null>(null);
  const [areas, setAreas] = useState<ReadonlySet<SchemeArea>>(() => new Set(SCHEME_AREAS.map((a) => a.id).filter((id) => id !== 'control' || !tilesPainted(files))));
  const [accent, setAccent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const colors = useMemo(() => scheme && schemeColors(scheme, areas, (part) => files.some((f) => f.path.startsWith(part))), [scheme, areas, files]);
  // The phone shows the scheme while it is being put together.
  useEffect(() => {
    useColors.setState({ scheme: colors });
    return () => useColors.setState({ scheme: null });
  }, [colors]);

  const start = (color: string, from = firstScheme(color)) => {
    setAccent(color);
    setScheme(from);
    updateLayout({ phone: true });
  };
  const change = (mode: Mode, part: Partial<SchemeSide>) => {
    setScheme((s) => s && { ...s, [mode]: { ...s[mode], ...part } });
    useColors.setState({ mode });
  };
  const apply = async () => {
    if (!colors) return;
    setBusy(true);
    const done = await applyScheme(colors);
    setBusy(false);
    if (done) {
      setScheme(null);
      setAccent(null);
    }
  };
  const dot = (color: string) => <button key={color} className="cs-dot" style={{ background: color }} aria-pressed={accent === color} aria-label={`Accent ${color}`} title={color} onClick={() => start(color)} />;
  const swatch = (mode: Mode, key: 'accent' | 'card', label: string) => (
    <label className="se-swatch">
      <span className="color-swatch">
        <span style={{ background: scheme![mode][key] }} />
        <input type="color" value={scheme![mode][key]} onChange={(e) => change(mode, { [key]: e.target.value })} aria-label={`${label}, ${mode === 'light' ? 'light' : 'dark'} mode`} />
      </span>
      {label}
    </label>
  );
  return (
    <div className="section cs">
      <div className="section-head">
        <h2>Colour scheme</h2>
        <span className="muted">{first ? 'Pick an accent, and every screen gets colours that go with it' : 'New colours for every screen from one accent'}</span>
      </div>
      <div className="cs-row">
        {found.length > 0 && (
          <>
            <span className="muted">From your wallpaper</span>
            {found.map(dot)}
          </>
        )}
        <span className="muted">{found.length ? 'or' : 'Accent'}</span>
        {!found.length && ACCENTS.map(dot)}
        <label className="cs-own">
          <span className="color-swatch">
            <span style={{ background: accent ?? 'conic-gradient(#f0567f, #f2a33a, #3bb273, #3482ff, #7a5cff, #f0567f)' }} />
            <input type="color" value={accent ?? '#3482ff'} onChange={(e) => start(e.target.value)} aria-label="Your own accent" />
          </span>
          your own
        </label>
        {current && !scheme && (
          <button className="btn btn-sm" onClick={() => start(current.light.accent, current)} title="Go on from the colours the theme has now">
            Adjust the one in use
          </button>
        )}
      </div>
      {scheme && (
        <>
          <div className="cs-modes">
            {(['light', 'night'] as const).map((mode) => (
              <div key={mode}>
                <strong>
                  {mode === 'light' ? <Sun /> : <Moon />}
                  {mode === 'light' ? 'Light mode' : 'Dark mode'}
                </strong>
                <div className="cs-set">
                  {swatch(mode, 'accent', 'Accent')}
                  {swatch(mode, 'card', 'Cards')}
                </div>
                <label className="im-range" title="How much of the page background and the wallpaper shows through cards and notifications">
                  See-through
                  <input type="range" min={0} max={0.8} step={0.01} value={scheme[mode].glass} onChange={(e) => change(mode, { glass: Number(e.target.value) })} />
                </label>
              </div>
            ))}
          </div>
          <div className="chips" role="group" aria-label="Screens to colour">
            {SCHEME_AREAS.map((a) => (
              <button
                key={a.id}
                className="chip"
                aria-pressed={areas.has(a.id)}
                title={a.id === 'control' && tilesPainted(files) ? 'The tiles have a ready-made style with pictures. Colours would replace the texts and icons on them.' : undefined}
                onClick={() =>
                  setAreas((now) => {
                    const next = new Set(now);
                    if (!next.delete(a.id)) next.add(a.id);
                    return next;
                  })
                }
              >
                {a.label}
              </button>
            ))}
          </div>
          <div className="cs-row">
            <button className="btn btn-primary" disabled={busy || !areas.size} onClick={() => void apply()}>
              {busy ? <Loader2 className="spin" /> : <Check />} Use these colours
            </button>
            <button className="btn" onClick={() => (setScheme(null), setAccent(null))}>
              <RotateCcw /> Cancel
            </button>
            <span className="muted">The phone shows them already. Nothing is written until you use them, as one undo step.</span>
          </div>
        </>
      )}
      {!scheme && first && (
        <p className="cs-hint muted">
          <Palette /> Each colour can be changed one by one afterwards, here or by clicking a piece of a screen.
        </p>
      )}
    </div>
  );
}
