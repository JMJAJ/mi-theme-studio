// The screen editor: the control center, the volume panel and the other system
// screens, edited on the phone itself. Click a piece to change its colour,
// picture, icon and size in the panel beside it, or drag its dots. Changes go
// into the theme as they are made, each one an undo step.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { ArrowLeft, Image as ImageIcon, Info, Layers, Loader2, Moon, MoveDiagonal2, MoveHorizontal, MoveVertical, Move, PackageOpen, Palette, Plus, RotateCcw, SquareRoundCorner, Sun, Trash2, TriangleAlert, X } from 'lucide-react';
import { resourceUrl } from '../../lib/api';
import { countEdits, cssColor, nightOf, parseColor, valueOf, type ColorEdits, type Mode } from '../../lib/colorTokens';
import { fileName, splitNested } from '../../lib/paths';
import { fullSizes, isSet, KNOB_IDS, KNOBS, PLUGIN, snap, type KnobId } from '../../lib/sizeTokens';
import { controlLayout, DP, handles, type Handle } from '../../lib/surfaceLayout';
import { colorHome, SLOT_IDS, SLOTS, SURFACES, type SlotId, type SurfaceId, type TileId } from '../../lib/surfacePreview';
import { pictureItem } from '../../lib/pictureCatalog';
import { inkOn, LOOKS, paintTile, SHAPES, type TileStyle } from '../../lib/tileStyles';
import type { FileInfo } from '../../lib/types';
import * as A from '../../state/actions';
import { isLinked, useColors, useThemeColors } from '../../state/colors';
import { addColor, applyStyle, commitSizes, draftSize, ownPictures, pickPicture, removePicture, resetSize, setPicture, settleSizes, shownSizes, useLooks } from '../../state/looks';
import { setAppIcon, setItemPicture } from '../../state/pictures';
import { openStock } from '../../state/resourceBrowser';
import { getState, toast, useStore } from '../../state/store';
import { TryOnButton } from '../common/TryOnButton';
import { themeFontFile, usePackageFont } from '../common/themeFont';
import { AddDark, LinkButton, ValueEditor } from './ColorsView';
import { useWallpaperTone } from './PhoneMock';
import { findWallpaper, useClock } from './PreviewView';
import { openBackdrop } from './Backdrop';
import { appOf, AppGallery, Gallery, importByName, openPicture, PicSection, picLabel, Section } from './PictureTools';
import { poseOf, SurfaceFrame } from './SurfaceFrame';
import { useSurfaceModel, type SurfaceModel } from './surfaceModel';
import { PictureFill } from './surfacePictures';

const NONE: FileInfo[] = [];

/** Pieces that show one thing in different states, side by side. */
const STATES: { id: SlotId; label: string }[][] = [
  [
    { id: 'ccCardOn', label: 'On' },
    { id: 'ccCardOff', label: 'Off' },
    { id: 'ccCardNone', label: 'Not available' },
    { id: 'ccCardData', label: 'Mobile data' },
  ],
  [
    { id: 'ccOn', label: 'On' },
    { id: 'ccOff', label: 'Off' },
    { id: 'ccNone', label: 'Not available' },
    { id: 'ccWarn', label: 'Warning' },
  ],
  [
    { id: 'volFill', label: 'Sound on' },
    { id: 'volMuted', label: 'Silent' },
  ],
  [
    { id: 'volButton', label: 'On' },
    { id: 'volButtonOff', label: 'Off' },
  ],
  [
    { id: 'setSwitchOn', label: 'On' },
    { id: 'setSwitchOff', label: 'Off' },
  ],
  [
    { id: 'telTab', label: 'Open' },
    { id: 'telTabOff', label: 'Other' },
  ],
];

/** Icons that stand on a second piece besides the one they are listed under. */
const ALSO_ON: Partial<Record<SlotId, SlotId[]>> = { ccCardOn: ['ccOnIcon'], ccCardOff: ['ccOffIcon'], ccCardNone: ['ccNoneIcon'], ccWarn: ['ccOnIcon'], volCollapsed: ['volFill', 'volIcon', 'volButtonOffIcon'] };

/** Mobile data has a state of its own; the other states of its card are shown on Wi-Fi. */
const tileFor = (id: SlotId, tile: TileId | null): TileId | null => (id === 'ccCardData' ? tile && 'data' : id === 'ccCardOn' && tile === 'data' ? 'wifi' : tile);

/** What stands on a piece: its texts, icons and levels. */
const standsOn = (id: SlotId): SlotId[] => [...new Set([...SLOT_IDS.filter((s) => SLOTS[s].on === id && !isPiece(s)), ...(ALSO_ON[id] ?? [])])];

/** A filled area with things on it, as opposed to a text or an icon. */
const isPiece = (id: SlotId) => SLOT_IDS.some((s) => SLOTS[s].on === id) || STATES.some((group) => group.some((s) => s.id === id));

const select = (spot: SlotId | null, tile: TileId | null = null, pic: string | null = null, within: SlotId | null = null) => {
  useColors.setState({ spot, row: null });
  useLooks.setState({ tile, pic, within });
};
/** A tile's icon is picked along with it. */
const picOf = (tile: TileId | null) => (tile ? `tile-${tile}` : null);

/** Pages whose background can be a photo. */
const PAGE_SPOTS: Partial<Record<SlotId, 'settings' | 'phone' | 'messages'>> = { setPage: 'settings', telPage: 'phone', smsPage: 'messages', chatPage: 'messages' };

/** The spot a picture dropped here belongs to: this one, or what it lies on. */
function pictureSpot(id: SlotId): SlotId | 'wall' | null {
  let at = id as string | undefined;
  while (at && at in SLOTS) {
    if (PAGE_SPOTS[at as SlotId] || SLOTS[at as SlotId].pictures) return at as SlotId;
    at = SLOTS[at as SlotId].on;
  }
  return at === 'wall' ? at : null;
}

/** Pictures dropped on the phone: one goes to the piece under it, several go where their names say. */
export async function dropOnPhone(paths: string[], target: HTMLElement) {
  const on = target.dataset;
  if (paths.length > 1) return importByName(paths);
  const source = { path: paths[0] };
  if (on.pic) {
    const item = pictureItem(on.pic);
    const app = item ? null : appOf(on.pic.replace(/^app:/, ''));
    if (item ? await setItemPicture(item, source) : app && (await setAppIcon(app.packages, app.label, source))) openPicture(on.pic);
    return;
  }
  const spot = on.spot === 'wall' ? 'wall' : on.spot ? pictureSpot(on.spot as SlotId) : null;
  if (!spot) return void toast('info', 'HyperOS has no picture for this piece, only a colour.');
  if (spot === 'wall') return A.setWallpaperFromFile(paths[0], 'home');
  const page = PAGE_SPOTS[spot];
  const mode: Mode = target.closest<HTMLElement>('[data-mode]')?.dataset.mode === 'night' ? 'night' : 'light';
  if (page) return openBackdrop(page, paths[0], mode);
  const own = ownPictures(getState().project?.files ?? [], spot);
  if (await setPicture(spot, paths[0], own ? mode : undefined)) {
    if (own) toast('info', `Changed in ${mode === 'light' ? 'light' : 'dark'} mode`, `${mode === 'light' ? 'Dark' : 'Light'} mode keeps its own picture.`);
    useColors.setState({ surface: SLOTS[spot].surface, spot, row: null, mode });
    useLooks.setState({ tile: null, pic: null, within: null });
    A.goTo('design', 'screens');
  }
}

// ---------- the phone ----------

function useStage() {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, box] as const;
}

const HANDLE_ICON = { round: SquareRoundCorner, size: MoveDiagonal2, tall: MoveVertical, wide: MoveHorizontal, gap: MoveHorizontal, move: Move };
const dp = (v: number) => `${Math.round(v * 10) / 10}`;

/** A dot on the phone that changes a size while it is dragged; the arrow keys do the same. */
function HandleDot({ handle, u, mode }: { handle: Handle; u: number; mode: Mode }) {
  const start = useRef<{ x: number; y: number; sizes: ReturnType<typeof shownSizes> } | null>(null);
  const [active, setActive] = useState(false);
  const knob = KNOBS[handle.knob];
  const also = handle.also && KNOBS[handle.also];
  const sizes = shownSizes(mode);
  const Icon = HANDLE_ICON[handle.kind];
  const down = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = { x: e.clientX, y: e.clientY, sizes: shownSizes(mode) };
    setActive(true);
  };
  const move = (e: PointerEvent<HTMLButtonElement>) => {
    const from = start.current;
    if (!from) return;
    const dx = (e.clientX - from.x) / (u * DP);
    const dy = (e.clientY - from.y) / (u * DP);
    draftSize(handle.knob, snap(knob, knob.get(from.sizes) + dx * handle.dx + dy * handle.dy), from.sizes);
    if (also) draftSize(handle.also!, snap(also, also.get(from.sizes) + dx * (handle.adx ?? 0) + dy * (handle.ady ?? 0)), from.sizes);
  };
  const up = () => {
    if (!start.current) return;
    start.current = null;
    setActive(false);
    void commitSizes(knob.label);
  };
  const key = (e: KeyboardEvent) => {
    const [x, y] = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key] ?? [0, 0];
    if (!x && !y) return;
    e.preventDefault();
    const by = Math.sign(x * handle.dx + y * handle.dy);
    if (by) draftSize(handle.knob, snap(knob, knob.get(sizes) + by * knob.step));
    const side = Math.sign(x * (handle.adx ?? 0) + y * (handle.ady ?? 0));
    if (also && side) draftSize(handle.also!, snap(also, also.get(sizes) + side * also.step));
    settleSizes(knob.label);
  };
  return (
    <button
      type="button"
      className={`se-dot is-${handle.kind} ${active ? 'is-active' : ''}`}
      style={{ left: handle.x * u, top: handle.y * u }}
      title={`Drag: ${knob.label.toLowerCase()}${also ? ` and ${also.label.toLowerCase()}` : ''}`}
      aria-label={`${knob.label}, ${dp(knob.get(sizes))} dp. Drag, or use the arrow keys.`}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onKeyDown={key}
    >
      <Icon />
      {active && (
        <span className="se-tip">
          {dp(knob.get(sizes))}
          {also && ` · ${dp(also.get(sizes))}`} dp
        </span>
      )}
    </button>
  );
}

function Stage({ model, surface, mode, spot, pic }: { model: SurfaceModel; surface: SurfaceId; mode: Mode; spot: SlotId | null; pic: string | null }) {
  const [ref, box] = useStage();
  const files = useStore((s) => s.project?.files) ?? NONE;
  const screen = useStore((s) => (s.selectedSerial ? (s.deviceDetails[s.selectedSerial]?.screenOverride ?? s.deviceDetails[s.selectedSerial]?.screen) : null));
  const font = usePackageFont(useMemo(() => themeFontFile(files), [files])).family ?? undefined;
  const now = useClock();
  const ratio = screen ? Math.max(screen.width, screen.height) / Math.min(screen.width, screen.height) : 2400 / 1080;
  const tone = useWallpaperTone(model.wallpaper, ratio);
  const w = Math.max(160, Math.min(box.w - 48, (box.h - 32) / ratio, 460));
  const slots = model.slots[mode];
  const picked = useMemo(() => new Set<SlotId>(spot ? [spot] : []), [spot]);
  const tile = useLooks((s) => s.tile);
  const dots = handles(surface, spot, model.sizes[mode], !!slots[spot ?? (surface === 'volume' ? 'volPanel' : 'ccCardOn')].picture, tile);
  return (
    <div className="maml-stage" ref={ref} onClick={(e) => e.target === e.currentTarget && select(null)}>
      {box.h > 0 && (
        <div className="maml-frame is-phone se-phone" style={{ width: w, height: w * ratio }} onClick={() => select(null)}>
          <SurfaceFrame
            surface={surface}
            dark={mode === 'night'}
            width={w}
            height={w * ratio}
            slots={slots}
            pictures={model.pictures}
            wallpaper={model.wallpaper}
            lightWall={tone.body}
            font={font}
            now={now}
            picked={picked}
            pickedPic={pic}
            onPick={(at) => select(at.spot, at.tile ?? null, at.pic ?? picOf(at.tile ?? null), at.within)}
            onStatus={() => {
              useColors.setState({ surface: 'status' });
              select(null);
            }}
            sizes={model.sizes[mode]}
            art={model.art[mode]}
            posed={poseOf(spot, tile)}
          />
          <div className="se-dots" onClick={(e) => e.stopPropagation()}>
            {dots.map((h) => (
              <HandleDot key={`${h.knob}${h.kind}`} handle={h} u={w / 360} mode={mode} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- panel: sizes ----------

function SizeRow({ id, mode }: { id: KnobId; mode: Mode }) {
  const theme = useColors((s) => s.sizes);
  const knob = KNOBS[id];
  const now = knob.get(shownSizes(mode));
  const stock = knob.get(fullSizes());
  const [text, setText] = useState<string | null>(null);
  const change = (value: number) => {
    draftSize(id, snap(knob, value));
    settleSizes(knob.label);
  };
  return (
    <div className="se-size" title={knob.hint}>
      <span className="grow">{knob.label}</span>
      {isSet(knob, theme) && (
        <button className="tb-icon" onClick={() => void resetSize(id)} title={`Back to HyperOS's own (${dp(stock)} dp)`} aria-label={`Reset ${knob.label.toLowerCase()}`}>
          <RotateCcw />
        </button>
      )}
      <label className="se-dp">
        <input
          className="input"
          inputMode="decimal"
          value={text ?? dp(now)}
          aria-label={`${knob.label} in dp`}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          onBlur={() => {
            const typed = Number((text ?? '').replace(',', '.'));
            if (text?.trim() && Number.isFinite(typed) && dp(typed) !== dp(now)) change(typed);
            setText(null);
          }}
        />
        dp
      </label>
      <input type="range" min={knob.min} max={knob.max} step={knob.step} value={now} onChange={(e) => change(Number(e.target.value))} aria-label={knob.label} />
      {knob.hint && <span className="faint">{knob.hint}</span>}
    </div>
  );
}

// ---------- panel: colours ----------

function SpotColor({ id, model, mode, edits, onOpen }: { id: SlotId; model: SurfaceModel; mode: Mode; edits: ColorEdits; onOpen?: () => void }) {
  const rows = useColors((s) => s.rows);
  const apart = useColors((s) => s.apart);
  const [adding, setAdding] = useState(false);
  const other: Mode = mode === 'light' ? 'night' : 'light';
  const slot = model.slots[mode][id];
  const source = slot.color ?? slot.lightOnly ?? model.slots[other][id].color;
  const row = source && rows.find((r) => r.id === source.row);
  const light = row ? valueOf(row, 'light', edits) : undefined;
  const night = row ? nightOf(row, edits) : undefined;
  const issue = model.issues[mode].find((i) => i.slot === id);
  return (
    <div className="se-color">
      <div className="se-color-head">
        {onOpen ? (
          <button className="link-btn" onClick={onOpen} title="Show it on the phone">
            {SLOTS[id].label}
          </button>
        ) : (
          <strong>{SLOTS[id].label}</strong>
        )}
        {issue && (
          <span className="badge badge-warn" title={`Contrast ${issue.ratio.toFixed(1)}:1. Aim for 4.5:1, and at least 3:1.`}>
            <TriangleAlert /> Hard to read
          </span>
        )}
        {row && <LinkButton row={row} light={light} night={night} linked={isLinked(row, edits, apart)} />}
      </div>
      {row ? (
        <>
          <div className="se-value">
            <Sun aria-label="Light mode" />
            {light !== undefined ? <ValueEditor row={row} mode="light" value={light} /> : <span className="faint">Set in dark mode only</span>}
          </div>
          <div className="se-value">
            <Moon aria-label="Dark mode" />
            {night !== undefined ? <ValueEditor row={row} mode="night" value={night} /> : <AddDark row={row} />}
          </div>
        </>
      ) : (
        <div className="se-value">
          <span className="se-stock checker">
            <span style={{ background: cssColor(slot.value) }} />
          </span>
          <span className="faint grow">HyperOS's own</span>
          {colorHome(id) && (
            <button
              className="btn btn-sm btn-ghost"
              disabled={adding}
              onClick={() => {
                setAdding(true);
                void addColor(id).finally(() => setAdding(false));
              }}
            >
              <Plus /> Set a colour
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ---------- panel: pictures and icons ----------

function Thumb({ file, model }: { file: FileInfo; model: SurfaceModel }) {
  const picture = model.pictures(file);
  const [w, h] = [252, 74];
  if (!picture) return <span className="se-pic checker" />;
  const k = Math.min(w / picture.image.naturalWidth, h / picture.image.naturalHeight, 1);
  const size = [picture.image.naturalWidth * k, picture.image.naturalHeight * k];
  return (
    <span className="se-pic checker">
      <img src={resourceUrl('main', file.path, file.rev)} alt="" style={{ width: size[0], height: size[1] }} />
    </span>
  );
}

function PictureSection({ id, model, mode, title = 'Picture' }: { id: SlotId; model: SurfaceModel; mode: Mode; title?: string }) {
  const file = model.slots[mode][id].picture;
  const covered = file && SLOTS[id].colors;
  const page = PAGE_SPOTS[id];
  const own = useStore((s) => ownPictures(s.project?.files ?? [], id));
  const here = mode === 'light' ? 'light' : 'dark';
  const choose = async (only?: Mode) => {
    if (page) return openBackdrop(page);
    const source = await pickPicture(`Picture for ${SLOTS[id].label}`);
    if (source) await setPicture(id, source, only);
  };
  return (
    <Section title={title}>
      {file ? (
        <>
          <Thumb file={file} model={model} />
          <span className="faint ellipsis" title={file.path}>
            {fileName(file.path)}
          </span>
          <div className="se-btns">
            <button className="btn btn-sm" onClick={() => void choose(own && !page ? mode : undefined)} title={own && !page ? `Light and dark mode have their own pictures here; this changes the ${here} one` : undefined}>
              {own && !page && (mode === 'light' ? <Sun /> : <Moon />)} Replace…
            </button>
            {!page &&
              (own ? (
                <button className="btn btn-sm" onClick={() => void choose()} title="One picture for light and dark mode, in place of both">
                  In both modes…
                </button>
              ) : (
                <button className="btn btn-sm" onClick={() => void choose(mode)} title={`Another picture in ${here} mode; the other mode keeps this one`}>
                  {mode === 'light' ? <Sun /> : <Moon />} Only {here}…
                </button>
              ))}
            <button className="btn btn-sm" onClick={() => A.openFile(file.path)} title="Edit the picture, and which areas stretch">
              Open
            </button>
            <button className="btn btn-sm" onClick={() => void removePicture(id)} title={covered ? 'Take the picture out and show the colour' : "Take the picture out and show HyperOS's own"}>
              <Trash2 /> Remove
            </button>
          </div>
          {covered && !page && <p className="se-note">HyperOS does not round pictures, so its corners are the ones you see.</p>}
        </>
      ) : (
        <button className="btn btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => void choose()} title={page ? 'A photo or the wallpaper, softened so the texts stay readable' : 'A drawn shape is used as it is; a photo is cropped and rounded to fit'}>
          <ImageIcon /> {page ? 'Use a photo or the wallpaper…' : 'Use a picture…'}
        </button>
      )}
    </Section>
  );
}

// ---------- panel: ready-made styles ----------

function StyleThumb({ style }: { style: TileStyle }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = 126 * ratio;
    canvas.height = 74 * ratio;
    const g = canvas.getContext('2d')!;
    g.scale(ratio, ratio);
    const back = g.createLinearGradient(0, 0, 126, 74);
    back.addColorStop(0, '#4d5a7a');
    back.addColorStop(1, '#1f2230');
    g.fillStyle = back;
    g.fillRect(0, 0, 126, 74);
    const k = 0.34;
    const tile = (x: number, y: number, w: number, h: number, on: boolean) => {
      g.save();
      g.translate(x, y);
      g.scale(k, k);
      paintTile(g, w, h, style, on ? 'on' : 'off');
      g.fillStyle = on ? inkOn(style) : '#ffffff';
      g.beginPath();
      g.arc(h / 2, h / 2, 10, 0, Math.PI * 2);
      g.fill();
      if (w > h) g.fillRect(h * 0.82, h / 2 - 4, w * 0.34, 8);
      g.restore();
    };
    tile(7, 9, 157, 71.5, true);
    tile(66, 9, 157, 71.5, false);
    [true, false, false, true].forEach((on, i) => tile(10.5 + i * 28, 42, 68, 68, on));
  }, [style.look, style.shape, style.main, style.second]);
  return <canvas ref={ref} style={{ width: 126, height: 74 }} aria-hidden="true" />;
}

/** The colour of the theme's switched-on tiles when it is a real colour, to start a style from. */
function startStyle(model: SurfaceModel, mode: Mode): TileStyle {
  const on = parseColor(model.slots[mode].ccOn.value);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt((on?.rgb ?? '#ffffff').slice(i, i + 2), 16));
  const vivid = Math.max(r, g, b) - Math.min(r, g, b) > 40;
  return { look: 'solid', shape: 'round', main: vivid ? on!.rgb : '#3482ff', second: '#8b5cf6' };
}

function StyleSection({ model, mode }: { model: SurfaceModel; mode: Mode }) {
  const chosen = useLooks((s) => s.style);
  const first = useMemo(() => startStyle(model, mode), []);
  const style = chosen ?? first;
  const [busy, setBusy] = useState(false);
  const set = (part: Partial<TileStyle>) => useLooks.setState({ style: { ...style, ...part } });
  const swatch = (key: 'main' | 'second', label: string) => (
    <label className="se-swatch">
      <span className="color-swatch">
        <span style={{ background: style[key] }} />
        <input type="color" value={style[key]} onChange={(e) => set({ [key]: e.target.value })} aria-label={label} />
      </span>
      {label}
    </label>
  );
  return (
    <Section title="Ready-made styles">
      <div className="se-style-set">
        {swatch('main', 'Colour')}
        {swatch('second', 'Second')}
        <div className="segmented" role="group" aria-label="Shape of the tiles">
          {SHAPES.map((s) => (
            <button key={s.id} aria-pressed={style.shape === s.id} onClick={() => set({ shape: s.id })}>
              {s.label}
            </button>
          ))}
        </div>
      </div>
      <div className="se-styles">
        {LOOKS.map(({ id, label }) => (
          <button
            key={id}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await applyStyle({ ...style, look: id });
              setBusy(false);
            }}
            title={`Give every tile, the player and the sliders this look`}
          >
            <StyleThumb style={{ ...style, look: id }} />
            {label}
          </button>
        ))}
      </div>
      <p className="se-note">Click one to put it on every tile, the player and the sliders, in light and dark mode. Ctrl+Z takes it back.</p>
    </Section>
  );
}

// ---------- panel ----------

/** A piece in one state, small. */
function StateChip({ id, label, picked, model, mode, onClick }: { id: SlotId; label: string; picked: boolean; model: SurfaceModel; mode: Mode; onClick: () => void }) {
  const slots = model.slots[mode];
  const { picture, value } = slots[id];
  const drawn = picture && model.pictures(picture);
  const l = controlLayout(model.sizes[mode]);
  const card = id.startsWith('ccCard');
  const [w, h] = card ? [56, 27] : [32, 32];
  const u = card ? h / l.cards[0].h : /^cc/.test(id) ? h / l.toggles[0].h : 0.5;
  const r = card ? l.cards[0].r * u : /^cc/.test(id) ? l.toggles[0].r * u : 9;
  const ink = ({ ccCardOn: 'ccOnIcon', ccCardData: 'ccDataIcon', ccCardOff: 'ccOffIcon', ccCardNone: 'ccNoneIcon', ccOn: 'ccOnIcon', ccWarn: 'ccOnIcon', ccOff: 'ccOffIcon', ccNone: 'ccNoneIcon', volButton: 'volButtonIcon', volButtonOff: 'volButtonOffIcon' } as Partial<Record<SlotId, SlotId>>)[id];
  return (
    <button className="se-state" aria-pressed={picked} onClick={onClick}>
      <span className="se-state-art">
        <span style={{ position: 'relative', width: w, height: h, borderRadius: r, background: picture ? undefined : cssColor(value) }}>
          {picture && drawn && <PictureFill file={picture} picture={drawn} w={w} h={h} u={u} />}
          {ink && <i style={{ left: card ? 9 : 11, top: h / 2 - 5, background: cssColor(slots[ink].value) }} />}
        </span>
      </span>
      {label}
    </button>
  );
}

/** The piece something lies on, unless that is a whole page or one no theme can change. */
const pieceBehind = (id: SlotId | null, of: SlotId | null = null) => (id && id !== of && !PAGE_SPOTS[id] && (SLOTS[id].pictures || SLOTS[id].colors) ? id : null);

/** What the picked text or icon lies on: small things cover most of a button, so it is hard to click by itself. */
function BehindIt({ id, model, mode, edits }: { id: SlotId; model: SurfaceModel; mode: Mode; edits: ColorEdits }) {
  const tile = useLooks((s) => s.tile);
  return (
    <>
      <Section title="Behind it">
        <SpotColor key={id} id={id} model={model} mode={mode} edits={edits} onOpen={() => select(id, tile, picOf(tile))} />
      </Section>
      {!!SLOTS[id].pictures?.length && !SLOTS[id].series && <PictureSection id={id} model={model} mode={mode} title={`Picture: ${SLOTS[id].label.toLowerCase()}`} />}
    </>
  );
}

function SpotPanel({ id, model, mode, edits }: { id: SlotId; model: SurfaceModel; mode: Mode; edits: ColorEdits }) {
  const { tile, pic, within } = useLooks();
  const on = SLOTS[id].on as SlotId | 'wall' | undefined;
  const under = !isPiece(id) && on && on !== 'wall' ? on : null;
  const group = STATES.find((g) => g.some((s) => s.id === id || s.id === under));
  const parts = isPiece(id) ? standsOn(id) : [];
  const behind = pieceBehind(within ?? under, id);
  // A picture hides the colour, so it comes first.
  const pictures = !!SLOTS[id].pictures?.length && !SLOTS[id].series;
  const pictured = pictures && !!model.slots[mode][id].picture;
  const sizes = KNOB_IDS.filter((k) => KNOBS[k].spots.includes(id));
  return (
    <>
      <div className="mi-head">
        <button className="tb-icon" onClick={() => select(under, under ? tile : null, under ? picOf(tile) : null)} title={under ? `Back to ${SLOTS[under].label.toLowerCase()}` : 'Back to the whole screen'} aria-label="Back">
          <ArrowLeft />
        </button>
        <strong className="ellipsis grow">{SLOTS[id].label}</strong>
        <button className="tb-icon" onClick={() => select(null)} title="Close" aria-label="Close">
          <X />
        </button>
      </div>
      {group && (
        <div className="se-states" role="group" aria-label="State">
          {group.map((s) => (
            <StateChip key={s.id} {...s} picked={s.id === id || s.id === under} model={model} mode={mode} onClick={() => select(s.id, tileFor(s.id, tile), picOf(tileFor(s.id, tile)))} />
          ))}
        </div>
      )}
      <ReadNotes ids={[id, ...parts]} model={model} mode={mode} />
      {pic && !pic.startsWith('tile-') && <PicSection key={pic} pic={pic} art={model.art[mode]} />}
      {pictured && <PictureSection id={id} model={model} mode={mode} />}
      {SLOTS[id].colors && (
        <Section title="Colour">
          <SpotColor key={id} id={id} model={model} mode={mode} edits={edits} />
          {pictured && <p className="se-note">Hidden by the picture above. Remove the picture to show it.</p>}
        </Section>
      )}
      {!pictured && pictures && <PictureSection id={id} model={model} mode={mode} />}
      {!SLOTS[id].colors && !SLOTS[id].pictures && <p className="se-note se-fixed">HyperOS paints this one itself and gives themes no colour or picture for it.{parts.length > 0 ? ' What lies on it can be changed.' : ''}</p>}
      {tile && pic?.startsWith('tile-') && <PicSection key={pic} pic={pic} art={model.art[mode]} />}
      {sizes.length > 0 && (
        <Section title="Size and shape">
          {sizes.map((k) => (
            <SizeRow key={k} id={k} mode={mode} />
          ))}
        </Section>
      )}
      {behind && <BehindIt id={behind} model={model} mode={mode} edits={edits} />}
      {parts.length > 0 && (
        <Section title="On it">
          {parts.map((p) => (
            <SpotColor key={p} id={p} model={model} mode={mode} edits={edits} onOpen={() => select(p, tile, picOf(tile))} />
          ))}
        </Section>
      )}
    </>
  );
}

/** Texts on a piece (or the picked text itself) that are hard to read, in either mode. */
function ReadNotes({ ids, model, mode }: { ids: SlotId[]; model: SurfaceModel; mode: Mode }) {
  const issues = (['light', 'night'] as const).flatMap((m) => model.issues[m].filter((i) => ids.includes(i.slot)).map((i) => ({ ...i, mode: m })));
  if (!issues.length) return null;
  return (
    <div className="se-read">
      {issues.map((i) => (
        <p key={`${i.mode}${i.slot}`} className="se-note">
          <TriangleAlert />
          <span className="grow">
            “{SLOTS[i.slot].label}” is hard to read in {i.mode === 'light' ? 'light' : 'dark'} mode ({i.ratio.toFixed(1)}:1)
          </span>
          {mode !== i.mode && (
            <button className="link-btn" onClick={() => useColors.setState({ mode: i.mode })}>
              Show
            </button>
          )}
        </p>
      ))}
    </div>
  );
}

/** A picture that stands alone, without a colour of the theme behind it. */
function PicPanel({ pic, model, mode, edits }: { pic: string; model: SurfaceModel; mode: Mode; edits: ColorEdits }) {
  const behind = pieceBehind(useLooks((s) => s.within));
  return (
    <>
      <div className="mi-head">
        <button className="tb-icon" onClick={() => select(null)} title="Back to the whole screen" aria-label="Back">
          <ArrowLeft />
        </button>
        <strong className="ellipsis grow">{picLabel(pic)}</strong>
        <button className="tb-icon" onClick={() => select(null)} title="Close" aria-label="Close">
          <X />
        </button>
      </div>
      <PicSection key={pic} pic={pic} art={model.art[mode]} />
      {behind && <BehindIt id={behind} model={model} mode={mode} edits={edits} />}
    </>
  );
}

/** What is behind everything on a screen: the wallpaper, or a page's own background. */
function BehindSection({ surface, model, mode }: { surface: SurfaceId; model: SurfaceModel; mode: Mode }) {
  const files = useStore((s) => s.project?.files) ?? NONE;
  const page = (Object.keys(PAGE_SPOTS) as SlotId[]).find((id) => SLOTS[id].surface === surface);
  if (!page && surface !== 'home') return null;
  const file = page ? model.slots[mode][page].picture : findWallpaper(files, false);
  const change = async () => {
    if (page) return openBackdrop(PAGE_SPOTS[page]!);
    const path = await pickPicture('Wallpaper');
    if (path) await A.setWallpaperFromFile(path, 'home');
  };
  return (
    <Section title={page ? 'Page background' : 'Wallpaper'}>
      <div className="pt-now">
        {file && <img className="se-behind" src={resourceUrl('main', file.path, file.rev)} alt="" />}
        <div className="se-btns">
          <button className={`btn btn-sm ${file ? '' : 'btn-primary'}`} onClick={() => void change()}>
            <ImageIcon /> {file ? 'Change…' : 'Use a picture…'}
          </button>
          {page && file && (
            <button className="btn btn-sm" onClick={() => void removePicture(page)} title="Back to one colour, in light and dark mode">
              <Trash2 /> Remove
            </button>
          )}
        </div>
      </div>
    </Section>
  );
}

function ScreenPanel({ surface, model, mode }: { surface: SurfaceId; model: SurfaceModel; mode: Mode }) {
  const files = useStore((s) => s.project?.files) ?? NONE;
  const sizes = KNOB_IDS.filter((k) => KNOBS[k].surface === surface && !KNOBS[k].text);
  const spots = SLOT_IDS.filter((id) => SLOTS[id].surface === surface);
  const bare = sizes.length > 0 && !files.some((f) => splitNested(f.path)[0].split('/')[0] === PLUGIN);
  return (
    <>
      <div className="mi-head">
        <Layers />
        <strong className="grow">{SURFACES.find((s) => s.id === surface)!.label}</strong>
      </div>
      {bare && (
        <p className="mi-note">
          This theme leaves the control center and volume panel as they are, and HyperOS draws them as blurred glass. With the first change here the phone uses plain colours and pictures instead, for both.
        </p>
      )}
      {surface === 'control' && <StyleSection model={model} mode={mode} />}
      <BehindSection surface={surface} mode={mode} model={model} />
      {surface === 'home' && <AppGallery onPick={(pic) => select(null, null, pic)} />}
      <Gallery key={surface} surface={surface} art={model.art[mode]} onPick={(pic) => select(null, null, pic)} />
      {sizes.length > 0 && (
        <Section title="Size and shape">
          {sizes.map((k) => (
            <SizeRow key={k} id={k} mode={mode} />
          ))}
        </Section>
      )}
      {spots.length > 0 && <Section title="Colours and areas">
        <div className="se-spots">
          {spots.map((id) => (
            <button key={id} className="mi-row" onClick={() => select(id)}>
              <span className="se-stock checker">
                <span style={{ background: cssColor(model.slots[mode][id].value) }} />
              </span>
              <span className="grow ellipsis">{SLOTS[id].label}</span>
              {model.slots[mode][id].picture ? <ImageIcon /> : !model.slots[mode][id].color && <span className="faint">HyperOS</span>}
            </button>
          ))}
        </div>
      </Section>}
    </>
  );
}

// ---------- the page ----------

/** Write colours a moment after the last change. Ones left over from the Colours page wait for a change made here. */
function useAutosave(edits: ColorEdits) {
  const before = useRef(edits);
  useEffect(() => {
    if (edits === before.current || !countEdits(edits)) return;
    const timer = window.setTimeout(() => void A.saveColorEdits(true), 700);
    return () => window.clearTimeout(timer);
  }, [edits]);
  const latest = useRef(edits);
  latest.current = edits;
  useEffect(
    () => () => {
      if (latest.current !== before.current) void A.saveColorEdits(true);
    },
    [],
  );
}

export function SurfaceEditor() {
  const { edits, ready, error } = useThemeColors();
  const model = useSurfaceModel();
  const { surface, mode, spot: at } = useColors();
  const spot = at && SLOTS[at].surface === surface ? at : null;
  const picked = useLooks((s) => s.pic);
  // A picture belongs to its screen; the buttons at the top of apps are on several.
  const pic = picked && (spot || picked.startsWith('app:') || pictureItem(picked)) ? picked : null;
  useAutosave(edits);
  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape' && !(e.target as HTMLElement).closest('input, [role="dialog"]')) select(null);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  if (error) {
    return (
      <div className="view-pad">
        <div className="banner banner-err">{error}</div>
      </div>
    );
  }
  return (
    <div className="maml">
      <div className="maml-bar">
        <div className="pp-surfaces" style={{ flex: 'none' }} role="tablist" aria-label="Screen">
          {SURFACES.map((s) => (
            <button key={s.id} role="tab" aria-selected={surface === s.id} onClick={() => { useColors.setState({ surface: s.id }); select(null); }}>
              {s.label}
            </button>
          ))}
        </div>
        <div className="segmented" role="group" aria-label="Light or dark mode">
          <button aria-pressed={mode === 'light'} onClick={() => useColors.setState({ mode: 'light' })} title="Light mode" aria-label="Light mode">
            <Sun />
          </button>
          <button aria-pressed={mode === 'night'} onClick={() => useColors.setState({ mode: 'night' })} title="Dark mode" aria-label="Dark mode">
            <Moon />
          </button>
        </div>
        <button className="btn btn-sm btn-ghost" onClick={() => A.goTo('design', 'colors')} title="Every colour of the theme in a list, with main colours and missing dark values">
          <Palette /> All colours
        </button>
        <button className="btn btn-sm btn-ghost" onClick={() => openStock({ surface })} title="What the phone's own apps call the colours, sizes and pictures of this screen">
          <PackageOpen /> Stock resources
        </button>
      </div>
      <div className="maml-body">
        <Stage model={model} surface={surface} mode={mode} spot={spot} pic={pic} />
        <aside className="mi se-panel" aria-label="Edit">
          {!ready ? (
            <div className="empty">
              <Loader2 className="spin" />
            </div>
          ) : (
            <>
              {spot ? <SpotPanel id={spot} model={model} mode={mode} edits={edits} /> : pic ? <PicPanel pic={pic} model={model} mode={mode} edits={edits} /> : <ScreenPanel surface={surface} model={model} mode={mode} />}
              <div className="mi-foot se-foot">
                <p className="se-note">
                  <Info /> {surface === 'control' || surface === 'volume' ? 'Click a piece, or drag its dots. Sizes are named after HyperOS 3; try them on the phone before you share the theme.' : 'Click a piece on the phone to change it.'} Changes are kept as you make them.
                </p>
                <TryOnButton compact permanentToggle={false} className="btn btn-sm" />
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
