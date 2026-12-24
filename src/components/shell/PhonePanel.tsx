// Always-visible phone on the right: the theme being edited rendered on a
// phone frame, or the real connected phone (screenshot / live mirror).
import { themeFontFile, usePackageFont } from '../common/themeFont';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Camera, ChevronLeft, ChevronRight, Circle, ExternalLink, LayoutGrid, Loader2, Lock, MonitorPlay, Moon, PanelTop, Sun, MonitorSmartphone, Plus, RotateCcw, Send, SlidersHorizontal, Smartphone, Sparkles, Square, Trash2, Usb, X } from 'lucide-react';
import { resourceUrl, screenshotUrl } from '../../lib/api';
import { fileName } from '../../lib/paths';
import { findWallpaper, pickIcons, useClock } from '../views/PreviewView';
import { PhoneLockScreen, useClockWidgetPath, useHasLockLayout, useLockPages, useMamlSelection } from '../views/MamlPreview';
import { openPicture } from '../views/PictureTools';
import { poseOf, SurfaceFrame, type Picked } from '../views/SurfaceFrame';
import { useSurfaceModel } from '../views/surfaceModel';
import { useColors } from '../../state/colors';
import { useLooks } from '../../state/looks';
import { pickFromPhone } from '../../state/resourceBrowser';
import { SURFACES, type SlotId, type SurfaceId } from '../../lib/surfacePreview';
import { HomeScreen, StatusBar, SystemLockClock, useHomeColors, usePageDots, useWallpaperTone } from '../views/PhoneMock';
import { TryOnButton } from '../common/TryOnButton';
import { attachCanvas, startStream, stopStream, streamKey, streamScroll, streamTouch, useMirrorStream } from '../../state/mirrorStream';
import * as A from '../../state/actions';
import { getState, updateLayout, useStore } from '../../state/store';
import { usePreviewGlobals } from '../../state/previewGlobals';
import type { FileInfo } from '../../lib/types';
import { useDeviceSummary } from './deviceSummary';

type Mode = 'theme' | 'live';
type Screen = 'lock' | 'home' | 'apps' | 'system' | 'previews';

/** Parts whose colours show on a system screen. */
const PART_SURFACE: Record<string, SurfaceId> = { systemui: 'shade', settings: 'settings' };

/** The size of the element holding the ref, also after another element takes it over (Theme and Live phone each have their own stage). */
function useBox() {
  const [el, ref] = useState<HTMLDivElement | null>(null);
  const [box, setBox] = useState({ w: 320, h: 600 });
  useLayoutEffect(() => {
    if (!el) return;
    const observer = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return [ref, box] as const;
}

function Frame({ ratio, box, children, camera = true }: { ratio: number; box: { w: number; h: number }; children: React.ReactNode; camera?: boolean }) {
  const maxW = Math.max(120, box.w - 72);
  const maxH = Math.max(200, box.h - 40);
  const w = Math.min(maxW, maxH / ratio);
  const h = w * ratio;
  const s = w / 360;
  return (
    <div className="pp-phone" style={{ ['--s' as string]: s }}>
      {camera && <div className="phone-camera" />}
      <div className="phone-screen" style={{ width: w, height: h }}>
        {children}
      </div>
    </div>
  );
}

/** Notifications, control center, settings and so on, painted from the theme's colours as they are being edited. */
function SystemScreen({ box, ratio }: { box: { w: number; h: number }; ratio: number }) {
  const files = useStore((s) => s.project?.files) ?? NO_FILES;
  const font = usePackageFont(useMemo(() => themeFontFile(files), [files])).family ?? undefined;
  const { surface, row, spot, mode: chosen } = useColors();
  const beside = useBesideEditor();
  const mode = beside ? otherMode(chosen) : chosen;
  const { tile, pic: pickedPic } = useLooks();
  const model = useSurfaceModel();
  const tone = useWallpaperTone(model.wallpaper, ratio);
  const now = useClock();
  const w = Math.min(Math.max(120, box.w - 72), Math.max(200, box.h - 40) / ratio);
  const slots = model.slots[mode];
  const picked = useMemo(() => new Set<SlotId>(spot ? [spot] : row ? (model.drawn[mode].get(row) ?? []) : []), [spot, row, mode, model.drawn]);
  // On the Colours page a click finds the colour in the list, under Stock resources its name in the app; anywhere else it opens the screen editor.
  const pick = ({ spot: id, tile, pic, within }: Picked) => {
    if (getState().part === 'stock' && getState().section === 'design') {
      useColors.setState({ spot: id, row: null });
      return pickFromPhone(id, pic ?? (tile ? `tile-${tile}` : null));
    }
    const inList = id && getState().part === 'colors';
    useColors.setState({ spot: id, row: inList ? ((slots[id].color ?? slots[id].lightOnly)?.row ?? null) : null });
    useLooks.setState({ tile: tile ?? null, pic: pic ?? (tile ? `tile-${tile}` : null), within: within ?? null });
    if (!inList) A.goTo('design', 'screens');
  };
  const toStatus = () => {
    useColors.setState({ surface: 'status', spot: null, row: null });
    useLooks.setState({ tile: null, pic: null, within: null });
  };
  return (
    <Frame ratio={ratio} box={box} camera={surface !== 'shade'}>
      <SurfaceFrame surface={surface} dark={mode === 'night'} width={w} height={w * ratio} slots={slots} pictures={model.pictures} wallpaper={model.wallpaper} lightWall={tone.body} font={font} now={now} picked={picked} pickedPic={beside ? pickedPic : null} onPick={pick} onStatus={toStatus} sizes={model.sizes[mode]} art={model.art[mode]} posed={beside ? poseOf(spot, tile) : null} />
    </Frame>
  );
}

/** Beside the screen editor the panel shows the mode that is not being edited. */
const useBesideEditor = () => useStore((s) => s.section === 'design' && s.part === 'screens');
const otherMode = (mode: 'light' | 'night') => (mode === 'light' ? 'night' : 'light');

function SystemBar() {
  const { surface, mode } = useColors();
  if (useBesideEditor()) {
    const other = otherMode(mode);
    return (
      <div className="pp-systembar is-beside">
        {other === 'night' ? <Moon /> : <Sun />}
        <span className="grow">The same screen in {other === 'night' ? 'dark' : 'light'} mode</span>
        <button className="btn btn-sm btn-ghost" onClick={() => useColors.setState({ mode: other })}>
          Switch
        </button>
      </div>
    );
  }
  return (
    <div className="pp-systembar">
      <div className="pp-surfaces" role="tablist" aria-label="System screen">
        {SURFACES.map((s) => (
          <button key={s.id} role="tab" aria-selected={surface === s.id} onClick={() => useColors.setState({ surface: s.id })}>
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
    </div>
  );
}

const NO_FILES: FileInfo[] = [];

function ThemeScreen({ screen, box, ratio, previewIndex, lockPage }: { screen: Exclude<Screen, 'system'>; box: { w: number; h: number }; ratio: number; previewIndex: number; lockPage: { name: string; value: number } | null }) {
  const project = useStore((s) => s.project);
  const files = useMemo(() => project?.files ?? [], [project]);
  const icons = useMemo(() => pickIcons(files), [files]);
  const previews = useMemo(() => files.filter((f) => f.component === 'previews' && f.kind === 'image'), [files]);
  const themeFont = usePackageFont(useMemo(() => themeFontFile(files), [files])).family ?? undefined;
  const hasLockLayout = useHasLockLayout();
  const homeColors = useHomeColors(files);
  const w = Math.min(Math.max(120, box.w - 72), Math.max(200, box.h - 40) / ratio);
  const h = w * ratio;
  const now = useClock();
  const time = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  const lock = screen === 'lock';
  const wallpaper = findWallpaper(files, lock);
  const tone = useWallpaperTone(wallpaper, ratio);
  const clockWidget = useClockWidgetPath();
  const dots = usePageDots(files, tone.body);

  if (screen === 'previews') {
    const current = previews[Math.min(previewIndex, previews.length - 1)];
    return (
      <Frame ratio={ratio} box={box} camera={false}>
        {current ? (
          <img className="fill" src={resourceUrl('main', current.path, current.rev)} alt={current.path} style={{ objectFit: 'contain', background: '#000' }} />
        ) : (
          <div className="pp-empty">No preview/ images in this theme yet.</div>
        )}
      </Frame>
    );
  }
  const realLock = lock && hasLockLayout;
  // Everything on the phone is a shortcut to where you change it.
  const openIcon = (path: string) => openPicture(`app:${fileName(path).replace(/\.\w+$/, '')}`);
  const openStatusBar = () => {
    useColors.setState({ surface: 'status', spot: null, row: null });
    A.goTo('design', 'screens');
  };
  const openLockPiece = (path: string, ord: number | null) => {
    useMamlSelection.setState({ path, ord, extra: [] });
    A.goTo('design', 'lockscreen');
  };
  return (
    <Frame ratio={ratio} box={box}>
      {realLock ? (
        <PhoneLockScreen width={w} height={h} font={themeFont} onPick={openLockPiece} page={lockPage} />
      ) : (
        <>
          {wallpaper ? (
            <img className="fill" src={resourceUrl('main', wallpaper.path, wallpaper.rev)} alt="" />
          ) : (
            <div className="fill" style={{ position: 'absolute', inset: 0, background: 'linear-gradient(160deg, #2b2f3a, #121317)' }} />
          )}
          <button className="pp-hit" style={{ inset: '7% 2% 2% 2%' }} title="Change the wallpaper" aria-label="Change the wallpaper" onClick={() => A.goTo('design', 'wallpapers')} />
        </>
      )}
      <StatusBar w={w} left={lock ? '' : time} font={themeFont} dark={!realLock && tone.top} onClick={openStatusBar} />
      {lock ? (
        <>
          {!realLock && (
            <button className="pp-click" title="Lock screen layout" style={{ position: 'absolute', inset: 0, zIndex: 3 }} onClick={() => A.goTo('design', 'lockscreen')}>
              <SystemLockClock w={w} now={now} font={themeFont} dark={tone.top} />
            </button>
          )}
        </>
      ) : (
        <HomeScreen w={w} h={h} icons={icons} font={themeFont} tone={tone} colors={homeColors} page={screen === 'apps' ? 'apps' : 'home'} clock={clockWidget} dots={dots} onIcon={openIcon} />
      )}
    </Frame>
  );
}

function GlobalsPanel() {
  const now = useClock();
  const timeMinutes = usePreviewGlobals((s) => s.timeMinutes);
  const variables = usePreviewGlobals((s) => s.variables);
  const customVariables = usePreviewGlobals((s) => s.customVariables);
  const setTimeMinutes = usePreviewGlobals((s) => s.setTimeMinutes);
  const setVariable = usePreviewGlobals((s) => s.setVariable);
  const addCustomVariable = usePreviewGlobals((s) => s.addCustomVariable);
  const updateCustomVariable = usePreviewGlobals((s) => s.updateCustomVariable);
  const removeCustomVariable = usePreviewGlobals((s) => s.removeCustomVariable);
  const reset = usePreviewGlobals((s) => s.reset);
  const selectedTime = timeMinutes ?? now.getHours() * 60 + now.getMinutes();
  const timeLabel = new Date(2020, 0, 1, Math.floor(selectedTime / 60), selectedTime % 60).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

  return (
    <aside id="phone-preview-globals" className="pp-globals" aria-label="Global preview variables">
      <div className="pp-globals-head">
        <div>
          <strong>Preview globals</strong>
          <span className="faint">Values shared by the theme preview</span>
        </div>
        <button className="tb-icon" title="Reset preview globals" aria-label="Reset preview globals" onClick={reset}>
          <RotateCcw />
        </button>
      </div>

      <label className="pp-global-control">
        <span><span>Time</span><strong>{timeLabel}</strong></span>
        <input type="range" min="0" max="1439" step="1" value={selectedTime} aria-label="Preview time" onChange={(e) => setTimeMinutes(Number(e.target.value))} />
        <span className="pp-global-hint">Drag to test clocks and time-based layouts.</span>
      </label>
      {timeMinutes !== null && <button className="btn btn-sm btn-ghost pp-global-now" onClick={() => setTimeMinutes(null)}>Use current time</button>}

      <label className="pp-global-control">
        <span><span>Battery level</span><strong>{variables.battery_level}%</strong></span>
        <input type="range" min="0" max="100" step="1" value={variables.battery_level} aria-label="Preview battery level" onChange={(e) => setVariable('battery_level', Number(e.target.value))} />
      </label>
      <label className="pp-global-control">
        <span><span>Battery state</span><strong>{['Normal', 'Charging', 'Low', 'Full'][variables.battery_state] ?? 'Normal'}</strong></span>
        <select value={variables.battery_state} aria-label="Preview battery state" onChange={(e) => setVariable('battery_state', Number(e.target.value))}>
          <option value={0}>Normal</option>
          <option value={1}>Charging</option>
          <option value={2}>Low</option>
          <option value={3}>Full</option>
        </select>
      </label>
      <label className="pp-global-check">
        <input type="checkbox" checked={variables.music_state === 1} onChange={(e) => setVariable('music_state', e.target.checked ? 1 : 0)} />
        Music playing
      </label>
      <label className="pp-global-number">
        <span>Unread messages</span>
        <input type="number" min="0" max="99" value={variables.sms_unread_count} onChange={(e) => setVariable('sms_unread_count', Math.max(0, Number(e.target.value) || 0))} />
      </label>
      <label className="pp-global-number">
        <span>Missed calls</span>
        <input type="number" min="0" max="99" value={variables.call_missed_count} onChange={(e) => setVariable('call_missed_count', Math.max(0, Number(e.target.value) || 0))} />
      </label>

      <section className="pp-custom-globals" aria-label="Custom global variables">
        <div className="pp-custom-head">
          <strong>Custom variables</strong>
          <button className="btn btn-sm btn-ghost" onClick={addCustomVariable}><Plus /> Add</button>
        </div>
        {customVariables.length === 0 ? (
          <span className="faint pp-global-hint">Add a variable by name to override it in MAML previews.</span>
        ) : customVariables.map((variable) => (
          <div className="pp-custom-row" key={variable.id}>
            <input aria-label="Variable name" value={variable.name} placeholder="variable_name" onChange={(e) => updateCustomVariable(variable.id, 'name', e.target.value)} />
            <input aria-label={`Value for ${variable.name || 'custom variable'}`} value={variable.value} onChange={(e) => updateCustomVariable(variable.id, 'value', e.target.value)} />
            <button className="tb-icon" aria-label={`Remove ${variable.name || 'custom variable'}`} title="Remove variable" onClick={() => removeCustomVariable(variable.id)}><Trash2 /></button>
          </div>
        ))}
      </section>
    </aside>
  );
}

/** The decoded mirror; pointer and wheel input go back to the phone as touches and scrolls. */
function LiveCanvas() {
  const ref = useRef<HTMLCanvasElement>(null);
  const down = useRef(false);
  const pending = useRef<{ x: number; y: number } | null>(null);
  const raf = useRef(0);
  useEffect(() => {
    attachCanvas(ref.current);
    return () => attachCanvas(null);
  }, []);
  const toVideo = (e: { clientX: number; clientY: number }) => {
    const el = ref.current!;
    const r = el.getBoundingClientRect();
    const { width, height } = useMirrorStream.getState();
    return { x: ((e.clientX - r.left) / r.width) * width, y: ((e.clientY - r.top) / r.height) * height };
  };
  const release = (e: React.PointerEvent) => {
    if (!down.current) return;
    down.current = false;
    const p = toVideo(e);
    streamTouch(1, p.x, p.y);
  };
  return (
    <canvas
      ref={ref}
      className="fill pp-canvas"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        down.current = true;
        const p = toVideo(e);
        streamTouch(0, p.x, p.y);
      }}
      onPointerMove={(e) => {
        if (!down.current) return;
        pending.current = toVideo(e);
        if (!raf.current) {
          raf.current = requestAnimationFrame(() => {
            raf.current = 0;
            if (pending.current) streamTouch(2, pending.current.x, pending.current.y);
          });
        }
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onWheel={(e) => {
        const p = toVideo(e);
        streamScroll(p.x, p.y, -Math.sign(e.deltaY) * Math.min(3, Math.max(1, Math.abs(e.deltaY) / 100)));
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        streamKey('back');
      }}
    />
  );
}

export function PhonePanel() {
  const project = useStore((s) => s.project);
  const screenshots = useStore((s) => s.screenshots);
  const details = useStore((s) => (s.selectedSerial ? s.deviceDetails[s.selectedSerial] : undefined));
  const busy = useStore((s) => s.busy);
  const device = useDeviceSummary();
  const [mode, setMode] = useState<Mode>('theme');
  const [screen, setScreen] = useState<Screen>('lock');
  const [previewIndex, setPreviewIndex] = useState(0);
  const [globalsOpen, setGlobalsOpen] = useState(false);
  // Lock screens with several pages (a swipe or tap switches them on the phone).
  const lockPages = useLockPages();
  const [lockPageIndex, setLockPageIndex] = useState(0);
  const lockPageCount = lockPages?.values.length ?? 0;
  const lockPage = lockPages ? { name: lockPages.name, value: lockPages.values[lockPageIndex % lockPageCount] } : null;
  const [capturing, setCapturing] = useState(false);
  const [stageRef, box] = useBox();
  const section = useStore((s) => s.section);
  // On the Phone page the panel shows the real phone; elsewhere the theme.
  useEffect(() => {
    setMode(section === 'phone' ? 'live' : 'theme');
  }, [section]);
  // Follow the part being edited so changes show on the right screen.
  const part = useStore((s) => s.part);
  useEffect(() => {
    if (part === 'icons') setScreen('apps');
    else if (part === 'home' || part === 'wallpapers' || part === 'widgets') setScreen('home');
    else if (part === 'lockscreen') setScreen('lock');
    else if (part === 'previews') setScreen('previews');
    else if (part === 'colors' || part === 'screens' || part === 'stock') setScreen('system');
    else if (part && PART_SURFACE[part]) {
      setScreen('system');
      useColors.setState({ surface: PART_SURFACE[part] });
    }
  }, [part]);
  const previews = useMemo(() => (project?.files ?? []).filter((f) => f.component === 'previews' && f.kind === 'image'), [project]);

  const deviceSize = details?.screenOverride ?? details?.screen ?? null;
  const ratio = deviceSize ? deviceSize.height / deviceSize.width : 2400 / 1080;
  const shot = screenshots[screenshots.length - 1];
  const effectiveMode: Mode = project ? mode : 'live';
  const stream = useMirrorStream();
  const streaming = stream.status === 'live' || stream.status === 'starting';
  // A running mirror always shows here.
  useEffect(() => {
    if (streaming) setMode('live');
  }, [streaming]);

  // Show the real screen right away instead of an empty frame.
  const autoShot = useRef(false);
  useEffect(() => {
    if (effectiveMode === 'live' && device.ready && !shot && !autoShot.current && !busy) {
      autoShot.current = true;
      void A.captureScreenshot(true);
    }
  }, [effectiveMode, device.ready, shot, busy]);

  const capture = async () => {
    setCapturing(true);
    await A.captureScreenshot();
    setCapturing(false);
  };

  return (
    <aside className="phone-panel" aria-label="Phone preview">
      <div className="pp-head">
        <div className="segmented pp-modes" role="group" aria-label="Phone preview mode">
          <button aria-pressed={effectiveMode === 'theme'} disabled={!project} onClick={() => setMode('theme')}>
            <Sparkles /> Theme
          </button>
          <button aria-pressed={effectiveMode === 'live'} onClick={() => setMode('live')}>
            <Smartphone /> Live phone
          </button>
        </div>
        <button className="tb-icon" aria-label="Hide phone preview" title="Hide phone preview (Ctrl+Alt+P)" onClick={() => updateLayout({ phone: false })}>
          <X />
        </button>
      </div>

      {effectiveMode === 'theme' ? (
        <>
          <div className="pp-screenbar">
            <div className="pp-screens" role="tablist" aria-label="Screen">
              <button role="tab" aria-selected={screen === 'lock'} onClick={() => setScreen('lock')}>
                <Lock /> Lock
              </button>
              <button role="tab" aria-selected={screen === 'home'} onClick={() => setScreen('home')}>
                <MonitorSmartphone /> Home
              </button>
              <button role="tab" aria-selected={screen === 'apps'} onClick={() => setScreen('apps')} title="The second launcher page: a full grid of the theme's icons">
                <LayoutGrid /> Apps
              </button>
              <button role="tab" aria-selected={screen === 'system'} onClick={() => setScreen('system')} title="Notifications, control center, settings and other screens in the theme's colours">
                <PanelTop /> System
              </button>
              <button role="tab" aria-selected={screen === 'previews'} onClick={() => setScreen('previews')} disabled={!previews.length}>
                Previews{previews.length ? ` ${previews.length}` : ''}
              </button>
            </div>
            <button className="pp-globals-toggle" title="Preview globals: time, battery, music and other values" aria-label="Preview globals" aria-pressed={globalsOpen} aria-expanded={globalsOpen} onClick={() => setGlobalsOpen((open) => !open)}>
              <SlidersHorizontal /> <span>Globals</span>
            </button>
          </div>
          {screen === 'system' && <SystemBar />}
          <div className="pp-workspace">
            <div className="pp-stage" ref={stageRef}>
              {screen === 'system' ? <SystemScreen box={box} ratio={ratio} /> : <ThemeScreen screen={screen} box={box} ratio={ratio} previewIndex={previewIndex} lockPage={lockPage} />}
            </div>
            {globalsOpen && <GlobalsPanel />}
          </div>
          <div className="pp-foot">
            {screen === 'previews' && previews.length > 0 ? (
              <div className="pp-pager">
                <button className="tb-icon" aria-label="Previous preview" onClick={() => setPreviewIndex((i) => (i - 1 + previews.length) % previews.length)}>
                  <ChevronLeft />
                </button>
                <span className="ellipsis grow" title={previews[previewIndex % previews.length]?.path}>
                  {fileName(previews[previewIndex % previews.length]?.path ?? '')}
                </span>
                <span className="faint">
                  {(previewIndex % previews.length) + 1}/{previews.length}
                </span>
                <button className="tb-icon" aria-label="Next preview" onClick={() => setPreviewIndex((i) => (i + 1) % previews.length)}>
                  <ChevronRight />
                </button>
              </div>
            ) : screen === 'lock' && lockPageCount > 1 ? (
              <div className="pp-pager">
                <button className="tb-icon" aria-label="Previous lock screen page" onClick={() => setLockPageIndex((i) => (i - 1 + lockPageCount) % lockPageCount)}>
                  <ChevronLeft />
                </button>
                <span className="ellipsis grow" title="This lock screen has several pages; on the phone a swipe or tap switches between them.">
                  Lock screen page
                </span>
                <span className="faint">
                  {(lockPageIndex % lockPageCount) + 1}/{lockPageCount}
                </span>
                <button className="tb-icon" aria-label="Next lock screen page" onClick={() => setLockPageIndex((i) => (i + 1) % lockPageCount)}>
                  <ChevronRight />
                </button>
              </div>
            ) : screen === 'system' ? (
              <span className="faint pp-note">Click anything on the screen to change it. Sample texts; colours and pictures are the theme's, and HyperOS's own where the theme sets none.</span>
            ) : (
              <span className="faint pp-note">Updates as you edit. Click the clock, wallpaper, an icon or the status bar (System UI) to change it.</span>
            )}
          </div>
          {device.ready && (
            <div className="pp-actions">
              <span className="faint pp-note grow">See it on {device.label}</span>
              <TryOnButton />
            </div>
          )}
        </>
      ) : (
        <>
          <div className={`pp-device tone-${device.tone}`}>
            <span className={`dot dot-${device.tone}`} />
            <span className="grow ellipsis">
              <strong>{device.ready ? device.label : device.label === 'No device' ? 'No phone connected' : device.label}</strong>
              <span className="faint">
                {device.ready ? ` · ${details?.hyperosVersion ? `HyperOS ${details.hyperosVersion}` : details?.miuiVersion ? `MIUI ${details.miuiVersion}` : 'connected'}` : ''}
              </span>
            </span>
            {streaming && <span className="pp-live">{stream.status === 'live' ? `Live · ${stream.fps} fps` : 'Starting…'}</span>}
          </div>
          <div className="pp-stage" ref={stageRef}>
            {device.ready ? (
              streaming ? (
                <Frame ratio={stream.width && stream.height ? stream.height / stream.width : ratio} box={box} camera={false}>
                  <LiveCanvas />
                  {stream.status === 'starting' && (
                    <div className="pp-empty pp-overlay">
                      <Loader2 className="spin" />
                      Starting the mirror on the phone…
                    </div>
                  )}
                </Frame>
              ) : (
                <Frame ratio={shot?.width && shot.height ? shot.height / shot.width : ratio} box={box} camera={false}>
                  {shot && <img className="fill" src={screenshotUrl(shot.id)} alt="Phone screenshot" style={{ objectFit: 'contain' }} />}
                  <div className={`pp-empty ${shot ? 'pp-overlay is-soft' : ''}`}>
                    {stream.status === 'error' && <span className="err pp-note">{stream.error}</span>}
                    <button className="btn btn-primary" onClick={() => void startStream()}>
                      <MonitorPlay /> Mirror live
                    </button>
                    <span className="pp-note">See and use the phone right here.</span>
                  </div>
                </Frame>
              )
            ) : (
              <div className="pp-connect">
                <Usb />
                <h3>Connect your phone</h3>
                <ol>
                  <li>Settings → About phone → tap OS version 7 times.</li>
                  <li>Additional settings → Developer options → USB debugging on.</li>
                  <li>Plug in the cable and accept the prompt on the phone.</li>
                </ol>
                <button className="btn btn-sm" onClick={() => void A.refreshAdb(false, true)}>
                  Check again
                </button>
              </div>
            )}
          </div>
          {device.ready && (
            <div className="pp-actions">
              {streaming ? (
                <>
                  <div className="pp-nav" role="group" aria-label="Phone buttons">
                    <button className="tb-icon" title="Back" aria-label="Back" onClick={() => streamKey('back')}>
                      <ChevronLeft />
                    </button>
                    <button className="tb-icon" title="Home" aria-label="Home" onClick={() => streamKey('home')}>
                      <Circle />
                    </button>
                    <button className="tb-icon" title="Recent apps" aria-label="Recent apps" onClick={() => streamKey('recents')}>
                      <Square />
                    </button>
                  </div>
                  <span className="grow" />
                  <button className="btn btn-sm" disabled={capturing || !!busy} onClick={() => void capture()} title="Save a full-resolution screenshot" aria-label="Screenshot">
                    <Camera />
                  </button>
                  <button className="btn btn-sm" onClick={() => void stopStream()} title="Stop mirroring">
                    <X /> Stop
                  </button>
                  <TryOnButton compact />
                </>
              ) : (
                <>
                  <button className="btn btn-sm" disabled={capturing || !!busy} onClick={() => void capture()}>
                    <Camera /> {capturing ? 'Capturing…' : 'Screenshot'}
                  </button>
                  <button className="btn btn-sm btn-ghost btn-icon" onClick={() => void A.startMirror()} title="Open the phone in a separate window" aria-label="Open the phone in a separate window">
                    <ExternalLink />
                  </button>
                  {project && (
                    <button className="btn btn-sm btn-ghost btn-icon" disabled={!!busy} onClick={() => void A.addToThemeManager()} title="Add to Theme Manager on the phone without applying" aria-label="Add to Theme Manager">
                      <Send />
                    </button>
                  )}
                  <span className="grow" />
                  <TryOnButton />
                </>
              )}
            </div>
          )}
        </>
      )}
    </aside>
  );
}
