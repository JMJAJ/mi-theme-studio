// Making a lock screen without code: layouts to start from, a motion for any
// piece, and flocks of falling or floating pictures.
import { useEffect, useMemo, useRef, useState } from 'react';
import { CloudSnow, Images, Loader2, Repeat, Wallpaper as WallpaperIcon } from 'lucide-react';
import { errorMessage, resourceUrl } from '../../lib/api';
import { layoutTemplates, type DrawnPart, type LayoutTemplate } from '../../lib/componentTemplates';
import { FLOCK_SHAPES, paintShape, type ShapeId } from '../../lib/flockShapes';
import { FIRST_FLOCK, firstMotion, flockXml, MOTIONS, motionKind, readMotion, type Flock, type Motion } from '../../lib/mamlMotion';
import { NOTICES, RESTING_PHONE, type PhoneState } from '../../lib/mamlStatePresets';
import { canvasOf, toPng } from '../../lib/pictureMake';
import type { FileInfo } from '../../lib/types';
import * as A from '../../state/actions';
import { addLayout } from '../../state/newPart';
import { pickPicture, pickPictures } from '../../state/looks';
import { readSource } from '../../state/pictures';
import { toast, useStore } from '../../state/store';
import { Modal } from '../common/Modal';
import { buildScene, MamlCanvas } from './MamlPreview';
import { openSwap } from './SwapPart';
import { clockWidgetBox } from './PhoneMock';
import { findWallpaper } from './PreviewView';

const NONE: FileInfo[] = [];

export const isDrawnPart = (id: string): id is DrawnPart => id === 'lockscreen' || id === 'widgets' || id === 'aod';

const localFile = (path: string): FileInfo => ({ path, size: 0, kind: 'image', component: 'lockscreen', format: null, width: null, height: null, ninePatch: false, density: null, status: 'unchanged' as FileInfo['status'], rev: 0, compression: 'stored' });

/** The switches of an always-on display as a new one has them, and something for its icons to show. */
const AOD_ON: [string, number][] = [
  ['battery_enable', 1],
  ['notification_enable', 1],
];
const AOD_PHONE: PhoneState = { ...RESTING_PHONE, notices: NOTICES.slice(0, 3) };

/**
 * A layout drawn from its text: a lock screen or home clock over the theme's
 * wallpaper, an always-on display on black. `pictures` are ones not in the
 * theme yet: name → address. `dir` tells a clock's size (clock_3x4!/).
 */
export function LockSketch({ xml, width, font, playing = false, pictures, dir = '' }: { xml: string; width: number; font?: string; playing?: boolean; pictures?: Map<string, string>; dir?: string }) {
  const files = useStore((s) => s.project?.files) ?? NONE;
  const lock = !xml.includes('<Clock ');
  const aod = xml.includes('<Aod ');
  const wallpaper = useMemo(() => findWallpaper(files, lock), [files, lock]);
  const [t, setT] = useState(0);
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = 0;
    const start = performance.now();
    const frame = (now: number) => {
      if (now - last > 33) {
        last = now;
        setT(now - start);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [playing]);
  const parsed = useMemo(() => {
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    return { doc, ord: new Map(Array.from(doc.getElementsByTagName('*')).map((e, i) => [e, i])) };
  }, [xml]);
  const local = useMemo(() => new Map([...(pictures?.keys() ?? [])].map((p) => [p, localFile(p)])), [pictures]);
  const scene = buildScene(parsed.doc, parsed.ord, {
    phone: 20 / 9,
    dir,
    files: local,
    ...(aod ? { config: AOD_ON, state: AOD_PHONE } : {}),
    // The wallpaper is in the theme; only the new pictures have an address of their own.
    wallpaper,
    wallpaperSlot: 'main',
    now: new Date(),
    t: playing ? t : null,
    slot: 'main',
    url: pictures && ((f) => pictures.get(f.path) ?? ''),
  });
  const k = width / scene.w;
  return (
    <div className="lm-phone" style={{ width, height: scene.h * k, ...(aod ? { background: '#000' } : lock ? {} : homeBehind(wallpaper, width)) }}>
      <MamlCanvas scene={scene} scale={k} font={font} />
    </div>
  );
}

/** The home wallpaper as it shows behind the clock widget on a 20:9 phone. */
export function homeBehind(wallpaper: FileInfo | undefined, width: number): React.CSSProperties {
  return wallpaper ? { background: `#14161c url("${resourceUrl('main', wallpaper.path, wallpaper.rev)}") 50% ${-Math.round(clockWidgetBox(width, (width * 20) / 9).top)}px / cover no-repeat`, backgroundSize: `${width}px auto` } : {};
}

const START: Record<DrawnPart, { title: string; text: string; width: number }> = {
  lockscreen: { title: 'Start a lock screen', text: 'Without one the phone shows its own clock over your wallpaper. Every piece of these can be moved, restyled or removed afterwards.', width: 170 },
  widgets: { title: 'Start a home screen clock', text: 'The 4×2 clock people put on top of their home screen. Every piece can be moved, restyled or removed afterwards, and your own pictures added.', width: 290 },
  aod: { title: 'Start an always-on display', text: 'What the phone shows with its screen off, for phones that have one. Every piece can be moved, restyled or removed afterwards. The more of it stays black, the less battery it takes.', width: 170 },
};
/** How wide a layout of a part is drawn on its card. */
export const sketchWidth = (part: DrawnPart) => START[part].width;

/** Shown while the theme has no layout for a part that is drawn: pick one to start from. */
export function LockStarters({ font, part }: { font?: string; part: DrawnPart }) {
  const [busy, setBusy] = useState(false);
  const { title, text, width } = START[part];
  const use = async (t: LayoutTemplate) => {
    setBusy(true);
    await addLayout(part, t);
    setBusy(false);
  };
  return (
    <div className={`lm-start ${part === 'widgets' ? 'is-widget' : ''}`}>
      <header>
        <h2>{title}</h2>
        <p className="muted">{text}</p>
        <div className="se-btns">
          {part === 'lockscreen' && (
            <button className="btn btn-sm" onClick={() => void changeLockWallpaper()}>
              <WallpaperIcon /> Lock wallpaper…
            </button>
          )}
          <button className="btn btn-sm" onClick={() => openSwap({ part })}>
            <Repeat /> Take one from another theme…
          </button>
        </div>
      </header>
      <div className="lm-grid">
        {layoutTemplates(part).map((t) => (
          <button key={t.id} className="lm-card" disabled={busy} onClick={() => void use(t)}>
            <LockSketch xml={t.xml} width={width} font={font} />
            <strong>{t.label}</strong>
            <span className="faint">{t.hint}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export async function changeLockWallpaper() {
  const path = await pickPicture('Lock screen wallpaper');
  if (path) await A.setWallpaperFromFile(path, 'lock');
}

// ---------- motion ----------

/** A slider that reports when it is let go: every change is a step to undo. */
function Range({ label, value, unit, min, max, step = 1, onChange }: { label: string; value: number; unit: string; min: number; max: number; step?: number; onChange: (v: number) => void }) {
  const [now, setNow] = useState(value);
  useEffect(() => setNow(value), [value]);
  const done = () => now !== value && onChange(now);
  return (
    <label className="mi-field is-wide">
      <span>
        {label} · {now}
        {unit}
      </span>
      <input type="range" min={min} max={max} step={step} value={now} onChange={(e) => setNow(Number(e.target.value))} onPointerUp={done} onKeyUp={done} />
    </label>
  );
}

/** How a piece moves, in the lock screen editor's side panel. */
export function MotionSection({ el, onMotion }: { el: Element; onMotion: (m: Motion | null) => void }) {
  const motion = readMotion(el);
  const own = motion !== 'other' ? motion : null;
  const kind = own && motionKind(own.id);
  return (
    <section className="mi-section">
      <div className="mi-label">Motion</div>
      <div className="chips">
        <button className="chip" aria-pressed={!motion} onClick={() => motion && onMotion(null)}>
          None
        </button>
        {MOTIONS.map((m) => (
          <button key={m.id} className="chip" aria-pressed={own?.id === m.id} title={m.hint} onClick={() => own?.id !== m.id && onMotion(firstMotion(m.id))}>
            {m.label}
          </button>
        ))}
      </div>
      {motion === 'other' && <p className="faint mi-hint-sm">It has an animation of its own, written in the code. Picking one here replaces it.</p>}
      {own && kind && (
        <>
          <Range label="One round" unit=" s" min={1} max={60} step={0.5} value={own.seconds} onChange={(seconds) => onMotion({ ...own, seconds })} />
          {kind.amount && <Range label={kind.amount.label} unit={` ${kind.amount.unit}`} min={kind.amount.min} max={kind.amount.max} value={own.amount} onChange={(amount) => onMotion({ ...own, amount })} />}
          <p className="faint mi-hint-sm">{kind.hint}. “Play animations” above shows it.</p>
        </>
      )}
    </section>
  );
}

// ---------- falling and floating pictures ----------

export interface NewPicture {
  name: string;
  bytes: Uint8Array;
  ratio: number;
}

const WAYS: { id: Flock['way']; label: string }[] = [
  { id: 'fall', label: 'Fall' },
  { id: 'rise', label: 'Rise' },
  { id: 'float', label: 'Float in place' },
];

function shapePicture(id: ShapeId, color: string): NewPicture {
  const { canvas, g } = canvasOf(160, 160);
  paintShape(g, 160, id, color);
  return { name: `${id}.png`, bytes: toPng(canvas), ratio: 1 };
}

export function FlockDialog({ font, onAdd, onClose }: { font?: string; onAdd: (pictures: NewPicture[], flock: Flock) => Promise<unknown>; onClose: () => void }) {
  const [flock, setFlock] = useState(FIRST_FLOCK);
  const [shape, setShape] = useState<ShapeId>('petal');
  const [color, setColor] = useState(FLOCK_SHAPES[0].color);
  const [own, setOwn] = useState<NewPicture[]>([]);
  const [busy, setBusy] = useState(false);
  const pictures = useMemo(() => (own.length ? own : [shapePicture(shape, color)]), [own, shape, color]);
  const [urls, setUrls] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    const map = new Map(pictures.map((p, i) => [`${i}-${p.name}`, URL.createObjectURL(new Blob([p.bytes.slice()]))]));
    setUrls(map);
    return () => map.forEach((u) => URL.revokeObjectURL(u));
  }, [pictures]);
  const xml = useMemo(
    () => `<Lockscreen screenWidth="1080"><Wallpaper/>${flockXml('f', pictures.map((p, i) => ({ src: `${i}-${p.name}`, ratio: p.ratio })), flock)}</Lockscreen>`,
    [pictures, flock],
  );
  const set = (part: Partial<Flock>) => setFlock((f) => ({ ...f, ...part }));
  const choose = async () => {
    const paths = await pickPictures('Pictures that fall or float');
    if (!paths.length) return;
    try {
      setOwn(
        await Promise.all(
          paths.map(async (path) => {
            const { image, name } = await readSource({ path });
            // Never bigger than they can be shown.
            const k = Math.min(1, 480 / Math.max(image.width, image.height));
            const { canvas, g } = canvasOf(image.width * k, image.height * k);
            g.drawImage(image, 0, 0, canvas.width, canvas.height);
            return { name: name.replace(/\.\w+$/, '.png'), bytes: toPng(canvas), ratio: image.height / image.width };
          }),
        ),
      );
    } catch (error) {
      toast('error', errorMessage(error));
    }
  };
  const add = async () => {
    setBusy(true);
    await onAdd(pictures, flock);
    setBusy(false);
    onClose();
  };
  const range = (label: string, key: 'count' | 'size' | 'mix' | 'seconds' | 'opacity', min: number, max: number, step: number, shown: (v: number) => string) => (
    <label className="im-range">
      {label}
      <input type="range" min={min} max={max} step={step} value={flock[key]} onChange={(e) => set({ [key]: Number(e.target.value) })} />
      <span className="faint">{shown(flock[key])}</span>
    </label>
  );
  return (
    <Modal
      wide
      title="Falling and floating pictures"
      icon={<CloudSnow width={16} className="muted" />}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy} onClick={() => void add()}>
            {busy ? <Loader2 className="spin" /> : <CloudSnow />} Add to the lock screen
          </button>
        </>
      }
    >
      <div className="im lm-flock">
        <div className="im-set">
          <section>
            <div className="crop-label">What</div>
            <div className="im-plates">
              {FLOCK_SHAPES.map((s) => (
                <button key={s.id} aria-pressed={!own.length && shape === s.id} onClick={() => (setOwn([]), setShape(s.id), setColor(s.color))}>
                  <ShapeArt id={s.id} color={shape === s.id ? color : s.color} />
                  {s.label}
                </button>
              ))}
              <button aria-pressed={own.length > 0} onClick={() => void choose()} title="Choose several and they take turns. See-through PNGs look best.">
                {own.length ? <img src={urls.get(`0-${own[0].name}`)} alt="" /> : <Images />}
                {own.length > 1 ? `${own.length} pictures…` : 'Own pictures…'}
              </button>
            </div>
            {!own.length && (
              <label className="se-swatch">
                <span className="color-swatch">
                  <span style={{ background: color }} />
                  <input type="color" value={color} onChange={(e) => setColor(e.target.value)} aria-label="Colour" />
                </span>
                Colour
              </label>
            )}
          </section>
          <section>
            <div className="crop-label">Way</div>
            <div className="segmented" role="group" aria-label="Way">
              {WAYS.map((w) => (
                <button key={w.id} aria-pressed={flock.way === w.id} onClick={() => set({ way: w.id })}>
                  {w.label}
                </button>
              ))}
            </div>
            {range('How many', 'count', 3, 40, 1, String)}
            {range('Size', 'size', 16, 420, 2, (v) => `${v} px`)}
            {range('Mixed sizes', 'mix', 0, 1, 0.05, (v) => `${Math.round(v * 100)}%`)}
            {range('Time', 'seconds', 4, 60, 1, (v) => `${v} s`)}
            {range('Opacity', 'opacity', 10, 100, 1, (v) => `${v}%`)}
            <label className="check">
              <input type="checkbox" checked={flock.spin} onChange={(e) => set({ spin: e.target.checked })} /> Turn on the way
            </label>
          </section>
          <p className="faint im-note">They go right above the wallpaper, behind clocks and texts. More of them use more battery; 10 to 20 are plenty.</p>
        </div>
        <div className="lm-stage">
          <LockSketch xml={xml} width={250} font={font} playing pictures={urls} />
        </div>
      </div>
    </Modal>
  );
}

function ShapeArt({ id, color }: { id: ShapeId; color: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    canvas.width = canvas.height = 56;
    paintShape(canvas.getContext('2d')!, 56, id, color);
  }, [id, color]);
  return <canvas ref={ref} />;
}
