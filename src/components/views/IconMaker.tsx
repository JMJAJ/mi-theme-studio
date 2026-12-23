// Icon maker: draw a whole set of icons in one look (app icons, the settings
// list, control center tiles, the status bar…) and put every file the phone
// needs into the theme at once. Works without a phone connected.
import { useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { Image as ImageIcon, Loader2, Wand2 } from 'lucide-react';
import { errorMessage, resourceUrl } from '../../lib/api';
import { KNOWN_APPS } from '../../lib/appCatalog';
import { plural } from '../../lib/format';
import { FIRST_STYLE, paletteOf, PLATE_LOOKS, PLATES, platePath, type Colouring, type IconStyle, type Plate } from '../../lib/iconMaker';
import { artLookup, PICTURES, type PictureItem } from '../../lib/pictureCatalog';
import { canvasOf } from '../../lib/pictureMake';
import type { FileInfo } from '../../lib/types';
import { pickPictures } from '../../state/looks';
import { useColors } from '../../state/colors';
import { applyIconSet, paintTarget, readSource, type SetTarget } from '../../state/pictures';
import { toast, useStore } from '../../state/store';
import { Modal } from '../common/Modal';
import { findWallpaper } from './PreviewView';

const NONE: FileInfo[] = [];

/** What can be drawn in one go, in the words of the phone's screens. */
export const ICON_SETS = [
  { id: 'apps', label: 'App icons', groups: [] },
  { id: 'settings', label: 'Settings list', groups: ['settings/Settings list'] },
  { id: 'tiles', label: 'Control center', groups: ['control/Tile icons', 'control/Buttons'] },
  { id: 'status', label: 'Status bar', groups: ['status/Signal', 'status/Battery', 'status/Signs'] },
  { id: 'volume', label: 'Volume', groups: ['volume/Icons'] },
  { id: 'nav', label: 'Navigation buttons', groups: ['status/Navigation buttons'] },
  { id: 'bars', label: 'Buttons in apps', groups: ['settings/Buttons at the top of apps', 'settings/About phone', 'shade/Buttons', 'home/Home screen', 'recents/App menu'] },
  { id: 'phone', label: 'Phone & Contacts', groups: ['phone/Dial pad', 'phone/Tabs', 'phone/Buttons', 'phone/Pictures'] },
  { id: 'messages', label: 'Messages', groups: ['messages/Pictures', 'chat/Message box', 'chat/Attachments'] },
] as const;
export type IconSetId = (typeof ICON_SETS)[number]['id'];

const targetsOf = (id: IconSetId): SetTarget[] => {
  const groups: readonly string[] = ICON_SETS.find((s) => s.id === id)!.groups;
  return id === 'apps' ? KNOWN_APPS.map((app) => ({ app })) : PICTURES.filter((p) => groups.includes(`${p.surface}/${p.group}`)).map((item) => ({ item }));
};

/** The set a group of pictures belongs to. */
export const setOfGroup = (item: PictureItem): IconSetId | undefined => ICON_SETS.find((s) => (s.groups as readonly string[]).includes(`${item.surface}/${item.group}`))?.id;

interface Request {
  open: boolean;
  sets: IconSetId[];
  /** Draw just this one. */
  only: SetTarget | null;
}
const useRequest = create<Request>(() => ({ open: false, sets: ['apps'], only: null }));

export const openIconMaker = (request: { sets?: IconSetId[]; only?: SetTarget } = {}) => useRequest.setState({ open: true, sets: request.sets ?? ['apps'], only: request.only ?? null });

export function IconMakerHost() {
  const open = useRequest((s) => s.open);
  const hasProject = useStore((s) => !!s.project);
  return open && hasProject ? <IconMakerDialog onClose={() => useRequest.setState({ open: false })} /> : null;
}

/** Kept while the app is open, so the next set gets the same look. */
const useStyle = create<{ style: IconStyle; tinted: boolean; backings: ImageBitmap[] }>(() => ({ style: FIRST_STYLE, tinted: false, backings: [] }))

const NO_BACKING: ImageBitmap[] = [];

const nameOf = (t: SetTarget) => ('app' in t ? t.app.label : t.item.label);

/** The main colours of the theme's home wallpaper. */
export function useWallpaperPalette(file: FileInfo | undefined): string[] {
  const [palette, setPalette] = useState<string[]>([]);
  useEffect(() => {
    if (!file) return setPalette([]);
    let cancelled = false;
    void readSource({ file })
      .then(({ image }) => {
        const { g } = canvasOf(48, 96);
        g.drawImage(image, 0, 0, 48, 96);
        if (!cancelled) setPalette(paletteOf(g.getImageData(0, 0, 48, 96).data));
      })
      .catch(() => !cancelled && setPalette([]));
    return () => {
      cancelled = true;
    };
  }, [file?.path, file?.rev]);
  return palette;
}

function Sample({ target, index, style, tinted, palette, backings }: { target: SetTarget; index: number; style: IconStyle; tinted: boolean; palette: string[]; backings: ImageBitmap[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    canvas.width = canvas.height = 120;
    paintTarget(canvas.getContext('2d')!, 120, target, index, { ...style, tinted }, palette, backings);
  }, [target, index, style, tinted, palette, backings]);
  return (
    <figure>
      <canvas ref={ref} />
      <figcaption>{nameOf(target)}</figcaption>
    </figure>
  );
}

function PlateButton({ plate, label, picked, onClick }: { plate: Plate; label: string; picked: boolean; onClick: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    canvas.width = canvas.height = 56;
    const g = canvas.getContext('2d')!;
    g.translate(4, 4);
    g.strokeStyle = g.fillStyle = '#9aa0ae';
    if (plate === 'none') {
      g.setLineDash([5, 5]);
      g.lineWidth = 2;
      g.stroke(platePath('squircle', 48));
    } else g.fill(platePath(plate, 48));
  }, [plate]);
  return (
    <button aria-pressed={picked} onClick={onClick}>
      <canvas ref={ref} />
      {label}
    </button>
  );
}

const COLOURINGS: { id: Colouring; label: string; hint: string }[] = [
  { id: 'own', label: 'Each its own', hint: 'Green for Phone, blue for Messages: the colours people know them by' },
  { id: 'one', label: 'One colour', hint: 'Every icon alike' },
  { id: 'wallpaper', label: 'From the wallpaper', hint: "The main colours of the theme's home wallpaper, taken in turns" },
];

function IconMakerDialog({ onClose }: { onClose: () => void }) {
  const request = useRequest.getState();
  const files = useStore((s) => s.project?.files) ?? NONE;
  const { style, tinted, backings } = useStyle();
  const [sets, setSets] = useState<IconSetId[]>(request.sets);
  const [missingOnly, setMissingOnly] = useState(false);
  const [others, setOthers] = useState(true);
  const [busy, setBusy] = useState(false);
  const wallpaper = useMemo(() => findWallpaper(files, false), [files]);
  const palette = useWallpaperPalette(wallpaper);
  const only = request.only;
  const set = (part: Partial<IconStyle>) => useStyle.setState((s) => ({ style: { ...s.style, ...part } }));

  const targets = useMemo(() => (only ? [only] : ICON_SETS.filter((s) => sets.includes(s.id)).flatMap((s) => targetsOf(s.id))), [only, sets]);
  const known = useMemo(() => {
    const [light, night] = [artLookup(files, 'light'), artLookup(files, 'night')];
    return new Set(targets.filter((t) => ('app' in t ? light.app(t.app.packages) : light.item(t.item.id) || night.item(t.item.id))));
  }, [targets, files]);
  const wanted = missingOnly && !only ? targets.filter((t) => !known.has(t)) : targets;
  // Some of every set, so it shows what each of them becomes.
  const samples = useMemo(() => {
    const all = wanted.map((target) => ({ target, index: targets.indexOf(target) }));
    const step = Math.max(1, all.length / 28);
    return sets.length > 1 ? Array.from({ length: Math.min(28, all.length) }, (_, i) => all[Math.floor(i * step)]) : all.slice(0, 28);
  }, [wanted, targets, sets]);
  const plated = targets.some((t) => 'app' in t || t.item.color);
  const bare = targets.some((t) => 'item' in t && !t.item.color);
  const apps = !only && sets.includes('apps');

  const choosePlate = async () => {
    const paths = await pickPictures('Pictures for the plates');
    if (!paths.length) return;
    try {
      const images = await Promise.all(paths.map(async (path) => (await readSource({ path })).image));
      useStyle.setState((s) => ({ style: { ...s.style, plate: 'picture' }, backings: images }));
    } catch (error) {
      toast('error', errorMessage(error));
    }
  };
  const make = async () => {
    setBusy(true);
    const done = await applyIconSet({ targets: wanted, style: { ...style, tinted }, palette, backings: style.plate === 'picture' ? backings : NO_BACKING, missingOnly: missingOnly && !only, others: others && apps });
    setBusy(false);
    if (!done) return;
    // Show what was made, unless some of it is on the screen already.
    const at = targets.map((t) => ('app' in t ? 'home' : t.item.surface));
    if (!at.includes(useColors.getState().surface)) useColors.setState({ surface: at[0], spot: null, row: null });
    onClose();
  };
  const swatch = (key: 'main' | 'second', label: string) => (
    <label className="se-swatch">
      <span className="color-swatch">
        <span style={{ background: style[key] }} />
        <input type="color" value={style[key]} onChange={(e) => set({ [key]: e.target.value })} aria-label={label} />
      </span>
      {label}
    </label>
  );
  const what = only ? nameOf(only) : '';
  return (
    <Modal
      wide
      title={only ? `Draw an icon for ${what}` : 'Draw a set of icons'}
      icon={<Wand2 width={16} className="muted" />}
      onClose={onClose}
      footer={
        <>
          {!only && known.size > 0 && (
            <label className="check im-missing">
              <input type="checkbox" checked={missingOnly} onChange={(e) => setMissingOnly(e.target.checked)} /> Leave the {known.size} the theme has already
            </label>
          )}
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy || !wanted.length} onClick={() => void make()}>
            {busy ? <Loader2 className="spin" /> : <Wand2 />} {only ? 'Use this icon' : wanted.length ? `Make ${plural(wanted.length, 'icon')}` : 'Nothing left to make'}
          </button>
        </>
      }
    >
      <div className="im">
        <div className="im-set">
          {!only && (
            <section>
              <div className="crop-label">Which icons</div>
              <div className="chips">
                {ICON_SETS.map((s) => (
                  <button key={s.id} className="chip" aria-pressed={sets.includes(s.id)} onClick={() => setSets((now) => (now.includes(s.id) ? now.filter((x) => x !== s.id) : [...now, s.id]))}>
                    {s.label} <span className="faint">{targetsOf(s.id).length}</span>
                  </button>
                ))}
              </div>
            </section>
          )}
          {plated && (
            <>
              <section>
                <div className="crop-label">Plate</div>
                <div className="im-plates">
                  {PLATES.map((p) => (
                    <PlateButton key={p.id} plate={p.id} label={p.label} picked={style.plate === p.id} onClick={() => set({ plate: p.id })} />
                  ))}
                  <button aria-pressed={style.plate === 'picture'} onClick={() => void choosePlate()} title="Put a picture of your own behind the symbols. Choose several and they are taken in turns.">
                    {backings.length ? <Bitmap image={backings[0]} /> : <ImageIcon />}
                    {backings.length > 1 ? `${backings.length} pictures…` : 'Own picture…'}
                  </button>
                </div>
              </section>
              {style.plate !== 'none' && style.plate !== 'picture' && (
                <section>
                  <div className="crop-label">Look</div>
                  <div className="segmented" role="group" aria-label="Look of the plate">
                    {PLATE_LOOKS.map((l) => (
                      <button key={l.id} aria-pressed={style.look === l.id} onClick={() => set({ look: l.id })}>
                        {l.label}
                      </button>
                    ))}
                  </div>
                </section>
              )}
              {style.plate !== 'picture' && (
                <section>
                  <div className="crop-label">Colours</div>
                  <div className="segmented" role="group" aria-label="Colours">
                    {COLOURINGS.map((c) => (
                      <button key={c.id} aria-pressed={style.colouring === c.id} title={c.hint} disabled={c.id === 'wallpaper' && !palette.length} onClick={() => set({ colouring: c.id })}>
                        {c.label}
                      </button>
                    ))}
                  </div>
                  <div className="im-colors" hidden={style.colouring === 'own'}>
                    {style.colouring === 'one' && (
                      <>
                        {swatch('main', 'Colour')}
                        {style.look === 'gradient' && swatch('second', 'Fades into')}
                      </>
                    )}
                    {style.colouring === 'wallpaper' && palette.map((c) => <i key={c} style={{ background: c }} />)}
                  </div>
                </section>
              )}
            </>
          )}
          <section>
            <div className="crop-label">Symbol</div>
            {plated && (
              <div className="im-colors">
                <div className="segmented" role="group" aria-label="Colour of the symbols">
                  <button aria-pressed={style.ink === null} onClick={() => set({ ink: null })} title="White, or dark on a light plate">
                    Automatic
                  </button>
                  <button aria-pressed={style.ink !== null} onClick={() => set({ ink: style.ink ?? '#ffffff' })}>
                    One colour
                  </button>
                </div>
                {style.ink !== null && (
                  <label className="se-swatch">
                    <span className="color-swatch">
                      <span style={{ background: style.ink }} />
                      <input type="color" value={style.ink} onChange={(e) => set({ ink: e.target.value })} aria-label="Colour of the symbols" />
                    </span>
                  </label>
                )}
              </div>
            )}
            <label className="im-range">
              Line
              <input type="range" min={1} max={3} step={0.1} value={style.weight} onChange={(e) => set({ weight: Number(e.target.value) })} />
            </label>
            {plated && (
              <label className="im-range">
                Size
                <input type="range" min={0.36} max={0.74} step={0.01} value={style.scale} onChange={(e) => set({ scale: Number(e.target.value) })} />
              </label>
            )}
            <label className="check">
              <input type="checkbox" checked={style.duotone} onChange={(e) => set({ duotone: e.target.checked })} /> Fill the symbols softly
            </label>
            {bare && (
              <label className="check" title="Status bar icons, tabs and buttons are white on dark and black on light. HyperOS paints control center and volume icons in colours of the theme either way.">
                <input type="checkbox" checked={tinted} onChange={(e) => useStyle.setState({ tinted: e.target.checked })} /> {plated ? 'Colour the ones without a plate too' : 'Give it a colour'}
                {tinted && !plated && (
                  <span className="color-swatch">
                    <span style={{ background: style.main }} />
                    <input type="color" value={style.main} onChange={(e) => set({ main: e.target.value, colouring: 'one' })} aria-label="Colour" />
                  </span>
                )}
              </label>
            )}
          </section>
          {apps && (
            <label className="check" title="The phone puts the icon of every app without one here onto this plate, a little smaller">
              <input type="checkbox" checked={others} onChange={(e) => setOthers(e.target.checked)} /> Matching plates for all other apps, and folders
            </label>
          )}
        </div>
        <div className={`im-samples ${only ? 'is-one' : ''}`} style={wallpaper && { backgroundImage: `linear-gradient(rgba(10, 11, 16, 0.35), rgba(10, 11, 16, 0.35)), url("${resourceUrl('main', wallpaper.path, wallpaper.rev)}")` }}>
          {samples.map(({ target, index }) => (
            <Sample key={'app' in target ? target.app.packages[0] : target.item.id} target={target} index={index} style={style} tinted={tinted} palette={palette} backings={style.plate === 'picture' ? backings : NO_BACKING} />
          ))}
          {wanted.length > samples.length && <p>and {wanted.length - samples.length} more</p>}
        </div>
      </div>
      <p className="faint im-note">Symbols are neutral drawings, not the apps' logos. Every icon can be replaced with your own picture afterwards: click it on the phone.</p>
    </Modal>
  );
}

function Bitmap({ image }: { image: ImageBitmap }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    canvas.width = canvas.height = 56;
    canvas.getContext('2d')!.drawImage(image, 0, 0, 56, 56);
  }, [image]);
  return <canvas ref={ref} />;
}
