// How apps look that the theme has no icon for: the plate behind their own
// icon, the shape it is cut to, a frame on top, its size and its colours.
// Everything is shown on apps right away and saved as one change.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { AlertTriangle, Package, Save, Undo2 } from 'lucide-react';
import { create } from 'zustand';
import { api, errorMessage, resourceUrl } from '../../lib/api';
import { KNOWN_APPS } from '../../lib/appCatalog';
import { plural } from '../../lib/format';
import { iconCoverage, usualApps } from '../../lib/iconCoverageModel';
import { FIRST_STYLE, mixColor, PLATE_LOOKS, PLATES, platePath, type Plate } from '../../lib/iconMaker';
import { knownFilter, placeApp, type Raster } from '../../lib/iconMask';
import type { FileInfo } from '../../lib/types';
import { writeGenerated } from '../../state/actions';
import { draftOf, FIRST_DRAFT, lookChange, lookOf, PREVIEW, rasterFrom, type Look, type LookDraft } from '../../state/iconLook';
import { pickPicture } from '../../state/looks';
import { appIconSize, ICONS, readSource } from '../../state/pictures';
import { toast, useStore } from '../../state/store';
import { KINDS, kindOf, MaskedIcon, standIn, useThemeLook } from './iconLook';
import { useWallpaperPalette } from './IconMaker';
import { findWallpaper } from './PreviewView';

const NONE: FileInfo[] = [];
const SHOWN = 24;
const SHAPES = PLATES.filter((p) => p.id !== 'none');

/** Icons read from .apk files, kept while the app is open. */
const useRealIcons = create<{ icons: { name: string; package: string; icon: Raster }[] }>(() => ({ icons: [] }));

async function addRealIcons() {
  const picked = await openDialog({ title: 'Apps to try the look on', multiple: true, directory: false, filters: [{ name: 'Android app', extensions: ['apk'] }] });
  const paths = picked ? (Array.isArray(picked) ? picked : [picked]) : [];
  for (const path of paths) {
    try {
      const app = await api.appIcon(path);
      const icon = placeApp(await rasterFrom(new Uint8Array(app.png)), PREVIEW, app.layered);
      useRealIcons.setState((s) => ({ icons: [{ name: app.name, package: app.package, icon }, ...s.icons.filter((i) => i.package !== app.package)] }));
    } catch (error) {
      toast('error', errorMessage(error));
    }
  }
}

function ShapeButton({ shape, label, picked, onClick }: { shape: Plate; label: string; picked: boolean; onClick: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    canvas.width = canvas.height = 56;
    const g = canvas.getContext('2d')!;
    g.translate(4, 4);
    g.fillStyle = '#9aa0ae';
    g.fill(platePath(shape, 48));
  }, [shape]);
  return (
    <button aria-pressed={picked} onClick={onClick}>
      <canvas ref={ref} />
      {label}
    </button>
  );
}

const Shapes = ({ value, onPick }: { value: Plate; onPick: (shape: Plate) => void }) => (
  <div className="im-plates">
    {SHAPES.map((p) => (
      <ShapeButton key={p.id} shape={p.id} label={p.label} picked={value === p.id} onClick={() => onPick(p.id)} />
    ))}
  </div>
);

function Swatch({ label, value, onChange }: { label: string; value: string; onChange: (color: string) => void }) {
  return (
    <label className="se-swatch">
      <span className="color-swatch">
        <span style={{ background: value }} />
        <input type="color" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} />
      </span>
      {label}
    </label>
  );
}

function Range({ label, value, min, max, step, show, onChange }: { label: string; value: number; min: number; max: number; step: number; show: string; onChange: (v: number) => void }) {
  return (
    <label className="im-range ik-range">
      {label}
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="faint">{show}</span>
    </label>
  );
}

type Choice<T> = { id: T; label: string; hint?: string; hidden?: boolean };
function Choices<T extends string>({ name, value, options, onPick }: { name: string; value: T; options: Choice<T>[]; onPick: (id: T) => void }) {
  return (
    <div className="segmented" role="group" aria-label={name}>
      {options
        .filter((o) => !o.hidden)
        .map((o) => (
          <button key={o.id} aria-pressed={value === o.id} title={o.hint} onClick={() => onPick(o.id)}>
            {o.label}
          </button>
        ))}
    </div>
  );
}

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <section>
    <div className="crop-label">{title}</div>
    {children}
  </section>
);

const percent = (v: number) => `${Math.round(v * 100)}%`;
const signed = (v: number) => (v > 0 ? `+${v}` : `${v}`);

/** Ready-made looks to start from. */
const startsWith = (main: string, second: string): { id: string; label: string; hint: string; draft: Partial<LookDraft> }[] => [
  { id: 'plate', label: 'On a plate', hint: "Every app's icon stands smaller on one plate", draft: { placing: { scale: 0.56, x: 0, y: 0 }, plate: 'drawn', plateShape: 'squircle', plateLook: 'gradient', main, second, mask: 'icon', maskShape: 'squircle' } },
  { id: 'shape', label: 'One shape', hint: 'Icons keep their look, all cut to one shape', draft: { placing: { scale: 0.86, x: 0, y: 0 }, mask: 'icon', maskShape: 'circle' } },
  { id: 'frame', label: 'Framed', hint: 'One shape with a ring around it', draft: { placing: { scale: 0.86, x: 0, y: 0 }, mask: 'icon', maskShape: 'rounded', frame: 'ring', ring: main, ringWidth: 0.06 } },
  { id: 'tones', label: 'Two tones', hint: 'Icons are repainted in the colours of the theme', draft: { placing: { scale: 0.86, x: 0, y: 0 }, mask: 'icon', maskShape: 'squircle', colours: 'tones', dark: main, light: '#ffffff' } },
];

export function IconMaskEditor() {
  const files = useStore((s) => s.project?.files) ?? NONE;
  const { theme, ready } = useThemeLook(files);
  const real = useRealIcons((s) => s.icons);
  const [changed, setChanged] = useState<LookDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const wallpaper = useMemo(() => findWallpaper(files, false), [files]);
  const palette = useWallpaperPalette(wallpaper);

  const main = palette[0] ?? FIRST_STYLE.main;
  const second = palette[1] ?? (palette[0] ? mixColor(palette[0], '#12101e', 0.4) : FIRST_STYLE.second);
  const draft = useMemo(() => changed ?? { ...draftOf(theme), main, second }, [changed, theme, main, second]);
  const set = (part: Partial<LookDraft>) => setChanged({ ...draft, ...part });
  const look = useMemo(() => lookOf(draft, theme), [draft, theme]);
  const starts = useMemo(() => startsWith(main, second).map((s) => ({ ...s, look: lookOf({ ...FIRST_DRAFT, ...s.draft }, { ...theme, config: null }) })), [main, second, theme]);

  // Apps the theme leaves out come first: they are what this is about.
  const samples = useMemo(() => {
    const { rows } = iconCoverage(usualApps(), files.filter((f) => f.component === ICONS));
    const bare = new Set(rows.filter((r) => r.state !== 'own').map((r) => r.app.label));
    return [...KNOWN_APPS.filter((a) => bare.has(a.label)), ...KNOWN_APPS.filter((a) => !bare.has(a.label))].slice(0, SHOWN).map((app, i) => ({ app, kind: kindOf(i), icon: standIn(app, kindOf(i)) }));
  }, [files]);

  const picture = async (part: 'plate' | 'mask' | 'frame', image: 'plateImage' | 'maskImage' | 'frameImage', title: string) => {
    const path = await pickPicture(title);
    if (!path) return;
    try {
      set({ [part]: 'picture', [image]: (await readSource({ path })).image });
    } catch (error) {
      toast('error', errorMessage(error));
    }
  };
  const save = async () => {
    setBusy(true);
    const change = lookChange(files, draft, theme, appIconSize(files));
    const done = await writeGenerated(change.files, 'Look of other apps', 'Saved. Apps without an icon in the theme look like this now.', change.remove);
    setBusy(false);
    if (done || !(change.files.length + change.remove.length)) setChanged(null);
  };

  const { placing } = draft;
  const hidden = theme.transform.filters.filter((f) => !knownFilter(f)).map((f) => f.name);
  const bare = !Object.keys(theme.files).length && theme.config === null;
  return (
    <div className="view-pad ik">
      <div className="section-head">
        <h2>Apps without an icon</h2>
        <span className="muted">The phone puts their own icon through these steps, so they fit the theme.</span>
        <div className="actions">
          {changed && (
            <button className="btn btn-sm" onClick={() => setChanged(null)}>
              <Undo2 /> Discard
            </button>
          )}
          <button className="btn btn-primary btn-sm" disabled={!changed || busy || !ready} onClick={() => void save()}>
            <Save /> Save to theme
          </button>
        </div>
      </div>
      <div className="im">
        <div className="im-set">
          <Part title={bare ? 'Start with' : 'Start over with'}>
            <div className="ik-starts">
              {starts.map((s) => (
                <button key={s.id} title={s.hint} onClick={() => setChanged({ ...FIRST_DRAFT, ...s.draft })}>
                  <MaskedIcon icon={samples[0].icon} look={s.look} />
                  {s.label}
                </button>
              ))}
            </div>
          </Part>
          <Part title="Size of the icon">
            {placing ? (
              <>
                <Range label="Size" min={0.3} max={1.2} step={0.01} value={placing.scale} show={percent(placing.scale)} onChange={(scale) => set({ placing: { ...placing, scale } })} />
                <Range label="Sideways" min={-20} max={20} step={0.5} value={placing.x} show={signed(+placing.x.toFixed(1))} onChange={(x) => set({ placing: { ...placing, x } })} />
                <Range label="Down" min={-20} max={20} step={0.5} value={placing.y} show={signed(+placing.y.toFixed(1))} onChange={(y) => set({ placing: { ...placing, y } })} />
              </>
            ) : (
              <div className="row wrap">
                <span className="faint">This theme stretches or turns the icons in its own way, which is kept as it is.</span>
                <button className="btn btn-sm" onClick={() => set({ placing: { scale: 0.7, x: 0, y: 0 } })}>
                  Set a size instead
                </button>
              </div>
            )}
          </Part>
          <Part title="Plate behind the icon">
            <Choices
              name="Plate behind the icon"
              value={draft.plate}
              options={[
                { id: 'theme', label: "Theme's", hint: 'icon_pattern.png as it is', hidden: !theme.files.pattern },
                { id: 'none', label: 'None' },
                { id: 'drawn', label: 'Drawn' },
                { id: 'picture', label: 'Picture…' },
              ]}
              onPick={(plate) => (plate === 'picture' ? void picture('plate', 'plateImage', 'Picture for the plate') : set({ plate }))}
            />
            {draft.plate === 'drawn' && (
              <>
                <Shapes value={draft.plateShape} onPick={(plateShape) => set({ plateShape })} />
                <Choices name="Look of the plate" value={draft.plateLook} options={PLATE_LOOKS} onPick={(plateLook) => set({ plateLook })} />
                <div className="im-colors">
                  <Swatch label="Colour" value={draft.main} onChange={(main) => set({ main })} />
                  {draft.plateLook === 'gradient' && <Swatch label="Fades into" value={draft.second} onChange={(second) => set({ second })} />}
                </div>
                <Range label="Size" min={0.5} max={1} step={0.01} value={draft.plateSize} show={percent(draft.plateSize)} onChange={(plateSize) => set({ plateSize })} />
              </>
            )}
          </Part>
          <Part title="Shape icons are cut to">
            <Choices
              name="Shape icons are cut to"
              value={draft.mask}
              options={[
                { id: 'theme', label: "Theme's", hint: 'icon_mask.png as it is', hidden: !theme.files.mask },
                { id: 'none', label: "Phone's", hint: "HyperOS's own rounded square" },
                { id: 'icon', label: 'Shape', hint: 'As big as the icon' },
                { id: 'plate', label: "Plate's edge", hint: 'Only what sticks out of the plate is cut off', hidden: draft.plate !== 'drawn' },
                { id: 'picture', label: 'Picture…', hint: 'What is solid in the picture stays of the icon' },
              ]}
              onPick={(mask) => (mask === 'picture' ? void picture('mask', 'maskImage', 'Picture for the shape: what is solid stays') : set({ mask }))}
            />
            {draft.mask === 'icon' && <Shapes value={draft.maskShape} onPick={(maskShape) => set({ maskShape })} />}
          </Part>
          <Part title="Frame on top">
            <Choices
              name="Frame on top"
              value={draft.frame}
              options={[
                { id: 'theme', label: "Theme's", hint: 'icon_border.png as it is', hidden: !theme.files.border },
                { id: 'none', label: 'None' },
                { id: 'ring', label: 'Ring' },
                { id: 'picture', label: 'Picture…' },
              ]}
              onPick={(frame) => (frame === 'picture' ? void picture('frame', 'frameImage', 'Picture to lay over the icons') : set({ frame }))}
            />
            {draft.frame === 'ring' && (
              <>
                <div className="im-colors">
                  <Swatch label="Colour" value={draft.ring} onChange={(ring) => set({ ring })} />
                </div>
                <Range label="Width" min={0.01} max={0.16} step={0.005} value={draft.ringWidth} show={percent(draft.ringWidth)} onChange={(ringWidth) => set({ ringWidth })} />
              </>
            )}
          </Part>
          <Part title="Colours of the icons">
            <Choices
              name="Colours of the icons"
              value={draft.colours}
              options={[
                { id: 'theme', label: "Theme's", hint: `Filters: ${theme.transform.filters.map((f) => f.name).join(', ')}`, hidden: draftOf(theme).colours !== 'theme' },
                { id: 'none', label: 'Their own' },
                { id: 'grey', label: 'Grey' },
                { id: 'tones', label: 'Two tones', hint: 'Dark parts take one colour, light parts the other' },
              ]}
              onPick={(colours) => set({ colours })}
            />
            {draft.colours === 'tones' && (
              <div className="im-colors">
                <Swatch label="Dark parts" value={draft.dark} onChange={(dark) => set({ dark })} />
                <Swatch label="Light parts" value={draft.light} onChange={(light) => set({ light })} />
              </div>
            )}
            {draft.colours === 'theme' && hidden.length > 0 && (
              <p className="faint im-note">
                <AlertTriangle width={12} /> Not drawn here: {hidden.join(', ')}. The phone does it.
              </p>
            )}
          </Part>
        </div>
        <div className="ik-side">
          <Samples look={look} real={real} samples={samples} wallpaper={wallpaper} />
          <div className="row wrap">
            <button className="btn btn-sm" onClick={() => void addRealIcons()} title="Read the icon out of an app's .apk file. Nothing is installed.">
              <Package /> Try on a real app (.apk)…
            </button>
            <span className="faint im-note">
              {real.length ? `${plural(real.length, 'real icon')} first, then stand-ins: ` : 'These are stand-ins: '}
              neutral drawings in the usual kinds of app icons. Sizes can differ by a few percent between phones.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

function Samples({ look, real, samples, wallpaper }: { look: Look; real: { name: string; package: string; icon: Raster }[]; samples: { app: { label: string }; kind: keyof typeof KINDS; icon: Raster }[]; wallpaper: FileInfo | undefined }) {
  return (
    <div className="im-samples" style={wallpaper && { backgroundImage: `linear-gradient(rgba(10, 11, 16, 0.2), rgba(10, 11, 16, 0.2)), url("${resourceUrl('main', wallpaper.path, wallpaper.rev)}")` }}>
      {real.map((r, i) => (
        <figure key={r.package} title={r.package}>
          <MaskedIcon icon={r.icon} look={look} index={i} />
          <figcaption>{r.name}</figcaption>
        </figure>
      ))}
      {samples.map(({ app, kind, icon }, i) => (
        <figure key={app.label} title={KINDS[kind]}>
          <MaskedIcon icon={icon} look={look} index={i} />
          <figcaption>{app.label}</figcaption>
        </figure>
      ))}
    </div>
  );
}
