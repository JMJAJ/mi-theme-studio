// Makes the theme's preview/ pictures (the covers Theme Manager shows) from the
// same drawings as the rest of the app: launcher pages, lock screen pages, icon
// pages, the system screens ("statusbar" in Theme Manager's naming), the dialer
// ("contact") and Messages ("mms"). Each screen is laid out off-screen at full
// resolution, rasterized to JPEG, shown for review, and only saved when asked.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { toJpeg } from 'html-to-image';
import { ArrowLeft, ArrowRight, Check, Images, LayoutGrid, Loader2, RefreshCw } from 'lucide-react';
import { resourceUrl } from '../../lib/api';
import { fileName } from '../../lib/paths';
import type { Mode } from '../../lib/colorTokens';
import type { SlotId, SurfaceId } from '../../lib/surfacePreview';
import type { FileInfo } from '../../lib/types';
import { usePreviewGlobals } from '../../state/previewGlobals';
import { notePreviewsDrawn } from '../../state/publishNotes';
import { useStore } from '../../state/store';
import * as A from '../../state/actions';
import { Modal } from '../common/Modal';
import { themeFontFile, usePackageFont } from '../common/themeFont';
import { PhoneLockScreen, useClockWidgetPath, useHasLockLayout, useLockPages } from './MamlPreview';
import { gridRows, HomeScreen, StatusBar, SystemLockClock, useHomeColors, usePageDots, useWallpaperTone, type HomeIcon } from './PhoneMock';
import { findWallpaper, pickIcons, useClock } from './PreviewView';
import { defaultLayout, HomeLayoutEditor, normalizeLayout, type HomeLayout } from './HomeLayoutEditor';
import { SurfaceFrame } from './SurfaceFrame';
import { useSurfaceModel } from './surfaceModel';

interface Shot {
  /** File name stem after the language prefix, e.g. launcher_0. */
  id: string;
  group: string;
  label: string;
  node: ReactNode;
}

const GROUPS: [string, string][] = [
  ['launcher', 'Home screen'],
  ['lockscreen', 'Lock screen'],
  ['icons', 'Icons'],
  ['statusbar', 'System screens'],
  ['contact', 'Phone'],
  ['mms', 'Messages'],
];

/** System screens by the preview names real themes use: statusbar_0 is Recents, statusbar_1 the control center. */
const SYSTEM_SHOTS: [string, string, SurfaceId, string][] = [
  ['statusbar_0', 'statusbar', 'recents', 'Recent apps'],
  ['statusbar_1', 'statusbar', 'control', 'Control center'],
  ['statusbar_2', 'statusbar', 'shade', 'Notifications'],
  ['statusbar_3', 'statusbar', 'settings', 'Settings'],
  ['contact_0', 'contact', 'phone', 'Phone'],
  ['mms_0', 'mms', 'messages', 'Messages · list'],
  ['mms_1', 'mms', 'chat', 'Messages · chat'],
];

const NOTHING: ReadonlySet<SlotId> = new Set();
/** 10:08, in minutes. */
const COVER_TIME = 608;

/** Start with the pictures instead of the layout: draw every screen, or tick only some groups (`launcher`, `icons`…). */
export interface PreviewRequest {
  draw?: 'all' | string[];
  /** Offer to take the pictures the theme has now away. */
  replace?: boolean;
}

const usePreviewRequest = create<{ request: PreviewRequest | null }>(() => ({ request: null }));

/** Open the preview generator from anywhere. */
export const openPreviews = (request: PreviewRequest = {}) => usePreviewRequest.setState({ request });

export function PreviewHost() {
  const request = usePreviewRequest((s) => s.request);
  const hasProject = useStore((s) => !!s.project);
  if (!request || !hasProject) return null;
  // Asked for from a check: stay there, so the next thing on the list is in sight.
  return <PreviewGenerator request={request} onClose={() => usePreviewRequest.setState({ request: null })} onSaved={() => !request.draw && A.goTo('design', 'previews')} />;
}

// ---------- small helpers ----------

/** Waits until a screen's pictures are loaded and its layout has stopped adding pieces. */
async function settle(node: HTMLElement) {
  const start = performance.now();
  let last = -1;
  let stable = 0;
  while (performance.now() - start < 8000) {
    await new Promise((r) => setTimeout(r, 200));
    const imgs = [...node.querySelectorAll('img')];
    const count = imgs.length + node.querySelectorAll('canvas, video').length;
    if (!imgs.some((i) => !i.complete) && count === last) {
      if (++stable >= 3) break;
    } else stable = 0;
    last = count;
  }
  await document.fonts.ready;
  await Promise.all([...node.querySelectorAll('img')].map((i) => i.decode().catch(() => undefined)));
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
}

/** @font-face for the theme font as a data URL: pictures drawn from the DOM cannot reach the app's loaded fonts. */
async function themeFontCss(file: FileInfo | undefined, family: string | undefined) {
  if (!file || !family) return '';
  try {
    const response = await fetch(`${resourceUrl('main', file.path, file.rev)}&font`);
    if (!response.ok) return '';
    const blob = await response.blob();
    const url = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    return `@font-face { font-family: ${family}; src: url(${url}); }`;
  } catch {
    return '';
  }
}

/** JPEG bytes from a data: URL. Decoded here: the app's CSP does not let fetch() read data: URLs. */
function dataUrlBytes(url: string) {
  const binary = atob(url.slice(url.indexOf(',') + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function Wallpaper({ file }: { file: FileInfo | undefined }) {
  if (!file) return <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(160deg, #2b2f3a, #141519)' }} />;
  return <img src={resourceUrl('main', file.path, file.rev)} alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />;
}

// ---------- the dialog ----------

export function PreviewGenerator({ res: size, wallPath = null, request = {}, onClose, onSaved }: { res?: { w: number; h: number }; wallPath?: string | null; request?: PreviewRequest; onClose: () => void; onSaved?: () => void }) {
  const project = useStore((s) => s.project);
  // The connected phone's screen when known, else a common 20:9 size.
  const screen = useStore((s) => (s.selectedSerial ? (s.deviceDetails[s.selectedSerial]?.screenOverride ?? s.deviceDetails[s.selectedSerial]?.screen) : null));
  const res = size ?? (screen ? { w: screen.width, h: screen.height } : { w: 1080, h: 2400 });
  const files = useMemo(() => project?.files ?? [], [project]);
  const fontFile = useMemo(() => themeFontFile(files), [files]);
  const font = usePackageFont(fontFile).family ?? undefined;
  const { w, h } = res;

  const homeWall = (wallPath && files.find((f) => f.path === wallPath)) || findWallpaper(files, false);
  const lockWall = (wallPath && files.find((f) => f.path === wallPath)) || findWallpaper(files, true);
  // Every theme icon with an app name; the user lays them out on the home screen pages.
  const candidates = useMemo(() => pickIcons(files, 1000), [files]);
  const byPath = useMemo(() => new Map(candidates.map((c) => [c.file.path, c])), [candidates]);
  const defaults = useMemo(() => pickIcons(files).map((i) => i.file.path), [files]);
  const rows = gridRows(w, h);
  const storeKey = `mts-preview-layout:${project?.title ?? ''}`;
  const [layout, setLayout] = useState<HomeLayout>(() => {
    try {
      const saved = normalizeLayout(JSON.parse(localStorage.getItem(storeKey) ?? 'null'), rows, new Set(candidates.map((c) => c.file.path)));
      if (saved) return saved;
    } catch {
      /* no saved layout */
    }
    return defaultLayout(defaults, rows);
  });
  useEffect(() => {
    try {
      localStorage.setItem(storeKey, JSON.stringify(layout));
    } catch {
      /* storage unavailable */
    }
  }, [layout, storeKey]);
  const slotsOf = (list: (string | null)[]) => list.map((p) => (p ? (byPath.get(p) ?? null) : null));
  const [tab, setTab] = useState<'layout' | 'pictures'>(request.draw ? 'pictures' : 'layout');
  const colors = useHomeColors(files);
  const tone = useWallpaperTone(homeWall, h / w);
  const lockTone = useWallpaperTone(lockWall, h / w);
  const clock = useClockWidgetPath();
  const dots = usePageDots(files, tone.body);
  const lockPages = useLockPages();
  const hasLock = useHasLockLayout();
  // Covers look alike when every clock shows the same time, not the minute they were drawn in.
  const minutes = usePreviewGlobals((s) => s.timeMinutes);
  useEffect(() => {
    const before = usePreviewGlobals.getState().timeMinutes;
    if (before === null) usePreviewGlobals.setState({ timeMinutes: COVER_TIME });
    return () => usePreviewGlobals.setState({ timeMinutes: before });
  }, []);
  const now = useClock();
  const time = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  const model = useSurfaceModel();
  const [mode, setMode] = useState<Mode>('light');

  const prefix = useMemo(() => {
    const names = files.filter((f) => f.component === 'previews').map((f) => fileName(f.path));
    if (names.some((n) => /^en_US_/i.test(n))) return 'en_US_';
    if (names.some((n) => /^preview_/i.test(n))) return 'preview_';
    return 'en_US_';
  }, [files]);

  const shots = useMemo<Shot[]>(() => {
    const out: Shot[] = [];
    const dock = slotsOf(layout.dock);
    const home = (page: 'home' | 'apps', grid: (HomeIcon | null)[], withClock: boolean) => (
      <>
        <Wallpaper file={homeWall} />
        <StatusBar w={w} left={time} font={font} dark={tone.top} />
        <HomeScreen w={w} h={h} icons={[]} font={font} tone={tone} colors={colors} page={page} clock={withClock ? clock : null} dots={dots} grid={grid} dock={dock} />
      </>
    );
    const filled = (list: (HomeIcon | null)[]) => list.some(Boolean);
    out.push({ id: 'launcher_0', group: 'launcher', label: 'Home · first page', node: home('home', slotsOf(layout.home), true) });
    if (filled(slotsOf(layout.apps))) out.push({ id: 'launcher_1', group: 'launcher', label: 'Home · apps page', node: home('apps', slotsOf(layout.apps), false) });

    const lock = (value: number | null) =>
      hasLock ? (
        <>
          <PhoneLockScreen width={w} height={h} font={font} page={value !== null && lockPages ? { name: lockPages.name, value } : null} />
          <StatusBar w={w} left="" font={font} />
        </>
      ) : (
        <>
          <Wallpaper file={lockWall} />
          <StatusBar w={w} left="" font={font} dark={lockTone.top} />
          <SystemLockClock w={w} now={now} font={font} dark={lockTone.top} />
        </>
      );
    if (hasLock && lockPages) lockPages.values.forEach((value, i) => out.push({ id: `lockscreen_${i}`, group: 'lockscreen', label: `Lock screen · page ${i + 1}`, node: lock(value) }));
    else out.push({ id: 'lockscreen_0', group: 'lockscreen', label: 'Lock screen', node: lock(null) });

    let n = 0;
    for (const key of ['icons0', 'icons1'] as const) {
      const grid = slotsOf(layout[key]);
      if (filled(grid)) out.push({ id: `icons_${n++}`, group: 'icons', label: `Icons · page ${n}`, node: home('apps', grid, false) });
    }
    for (const [id, group, surface, label] of SYSTEM_SHOTS)
      out.push({
        id,
        group,
        label,
        node: <SurfaceFrame surface={surface} dark={mode === 'night'} width={w} height={h} slots={model.slots[mode]} pictures={model.pictures} wallpaper={model.wallpaper} lightWall={tone.body} font={font} now={now} picked={NOTHING} sizes={model.sizes[mode]} art={model.art[mode]} />,
      });
    return out;
  }, [w, h, homeWall, lockWall, time, now, font, tone, lockTone, layout, byPath, colors, clock, dots, hasLock, lockPages, model, mode]);

  // Rendering: every screen mounted off-screen, captured one after another.
  const [run, setRun] = useState(request.draw ? 1 : 0);
  const [rendering, setRendering] = useState(false);
  const [progress, setProgress] = useState(0);
  const [images, setImages] = useState<Record<string, string>>({});
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [removeOld, setRemoveOld] = useState(!!request.replace);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nodes = useRef(new Map<string, HTMLDivElement>());
  const shotsRef = useRef(shots);
  shotsRef.current = shots;
  const layoutKey = JSON.stringify([layout, mode, minutes]);
  const layoutKeyRef = useRef(layoutKey);
  layoutKeyRef.current = layoutKey;
  const [drawnKey, setDrawnKey] = useState<string | null>(null);
  const stale = drawnKey !== layoutKey;
  const draw = () => {
    setTab('pictures');
    setRun((r) => r + 1);
  };
  const showPictures = () => (stale || !Object.keys(images).length ? draw() : setTab('pictures'));

  useEffect(() => {
    if (!run) return;
    let cancelled = false;
    setRendering(true);
    setProgress(0);
    setError(null);
    (async () => {
      // Let the font and the lock screen layout load before the first capture; right after
      // opening, the lock screen's pages and the system screens are still being read.
      let ids = '';
      for (let quiet = 0, waited = 0; quiet < 2 && waited < 12; waited++) {
        await new Promise((r) => setTimeout(r, 300));
        const now = shotsRef.current.map((s) => s.id).join();
        quiet = now === ids ? quiet + 1 : 0;
        ids = now;
      }
      if (cancelled) return;
      // Not before: opening this way sets the clocks while the first drawing is already asked for.
      setDrawnKey(layoutKeyRef.current);
      const fontCss = await themeFontCss(fontFile, font);
      const next: Record<string, string> = {};
      let failed = 0;
      const list = shotsRef.current;
      for (let i = 0; i < list.length; i++) {
        if (cancelled) return;
        const node = nodes.current.get(list[i].id);
        if (!node) continue;
        try {
          await settle(node);
          next[list[i].id] = await toJpeg(node, { width: w, height: h, canvasWidth: w, canvasHeight: h, pixelRatio: 1, quality: 0.9, backgroundColor: '#000', fontEmbedCSS: fontCss, cacheBust: false });
        } catch (err) {
          console.error('Preview capture failed', list[i].id, err);
          failed++;
        }
        if (!cancelled) setProgress(i + 1);
      }
      if (cancelled) return;
      setImages(next);
      const wanted = Array.isArray(request.draw) ? request.draw : null;
      setChosen(new Set(list.filter((s) => next[s.id] && (!wanted || wanted.includes(s.group))).map((s) => s.id)));
      if (failed) setError(`${failed} screen${failed === 1 ? '' : 's'} could not be drawn.`);
      setRendering(false);
    })();
    return () => {
      cancelled = true;
      setRendering(false);
    };
    // Re-render only on request or a new size; the screens read their latest content when captured.
  }, [run, w, h, font]);

  const save = async () => {
    const picked = shots.filter((s) => chosen.has(s.id) && images[s.id]);
    if (!picked.length) return;
    setSaving(true);
    setError(null);
    try {
      const out = picked.map((s) => ({ path: `preview/${prefix}${s.id}.jpg`, bytes: dataUrlBytes(images[s.id]) }));
      const saved = new Set(out.map((f) => f.path.toLowerCase().replace(/\.\w+$/, '')));
      const all = removeOld || files.every((f) => f.component !== 'previews' || f.kind !== 'image' || saved.has(f.path.toLowerCase().replace(/\.\w+$/, '')));
      const ok = await A.savePreviewImages(out, removeOld);
      if (ok) {
        void notePreviewsDrawn(all);
        onSaved?.();
        onClose();
      } else setError('The pictures could not be added to the theme.');
    } catch (err) {
      console.error('Saving previews failed', err);
      setError(`The pictures could not be added: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  const existing = files.filter((f) => f.component === 'previews' && f.kind === 'image').length;
  const thumbW = 120;

  return (
    <Modal
      wide
      title="Generate preview pictures"
      icon={<Images width={16} className="muted" />}
      onClose={onClose}
      footer={
        tab === 'layout' ? (
          <>
            <span className="faint" style={{ marginRight: 'auto', fontSize: 'var(--fs-xs)' }}>
              {w} × {h} · {rows} rows of 4
            </span>
            <button className="btn" onClick={onClose}>
              Cancel
            </button>
            <button className="btn btn-primary" onClick={showPictures}>
              Draw pictures <ArrowRight />
            </button>
          </>
        ) : (
          <>
            <label className="check" style={{ marginRight: 'auto' }} title="Deletes every other picture in preview/, e.g. covers that still show the theme this one was remixed from.">
              <input type="checkbox" checked={removeOld} disabled={!existing} onChange={(e) => setRemoveOld(e.target.checked)} /> Remove the other {existing || ''} preview picture{existing === 1 ? '' : 's'}
            </label>
            <button className="btn" disabled={rendering || saving} onClick={() => setTab('layout')}>
              <ArrowLeft /> Layout
            </button>
            <button className={`btn ${stale && !rendering ? 'btn-primary' : ''}`} disabled={rendering || saving} onClick={draw}>
              <RefreshCw /> {stale ? 'Draw with the changes' : 'Draw again'}
            </button>
            <button className={`btn ${stale ? '' : 'btn-primary'}`} disabled={rendering || saving || !chosen.size} onClick={() => void save()}>
              {saving ? <Loader2 className="spin" /> : <Check />} Add {chosen.size} to theme
            </button>
          </>
        )
      }
    >
      <div className="segmented" role="tablist" aria-label="Step" style={{ alignSelf: 'flex-start' }}>
        <button role="tab" aria-pressed={tab === 'layout'} aria-selected={tab === 'layout'} disabled={rendering} onClick={() => setTab('layout')}>
          <LayoutGrid /> 1 · Home screen layout
        </button>
        <button role="tab" aria-pressed={tab === 'pictures'} aria-selected={tab === 'pictures'} disabled={rendering} onClick={showPictures}>
          <Images /> 2 · Pictures
        </button>
      </div>
      {tab === 'layout' ? (
        <HomeLayoutEditor layout={layout} onChange={setLayout} candidates={candidates} defaults={defaults} rows={rows} ratio={h / w} wallpaper={homeWall} clock={rows >= 4 ? clock : null} font={font} />
      ) : (
      <>
      <p className="faint" style={{ fontSize: 12.5, margin: 0 }}>
        Drawn at {w} × {h} from this theme's own wallpapers, icons, colours, pictures, font and lock screen, saved as preview/{prefix}*.jpg. Files with the same names are replaced.
      </p>
      <div className="row" style={{ gap: 8 }}>
        <span className="muted">System screens, Phone and Messages in</span>
        <div className="segmented" role="group" aria-label="Preview mode">
          {(['light', 'night'] as const).map((m) => (
            <button
              key={m}
              aria-pressed={mode === m}
              disabled={rendering || saving}
              onClick={() => {
                if (m === mode) return;
                setMode(m);
                setRun((r) => r + 1);
              }}
            >
              {m === 'light' ? 'Light mode' : 'Dark mode'}
            </button>
          ))}
        </div>
        <label className="row muted" style={{ gap: 8, marginLeft: 12 }}>
          Clocks show
          <input
            type="time"
            className="input"
            style={{ width: 96 }}
            disabled={rendering || saving}
            value={minutes === null ? '' : `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`}
            onChange={(e) => {
              const [hours, mins] = e.target.value.split(':').map(Number);
              if (Number.isFinite(hours) && Number.isFinite(mins)) usePreviewGlobals.setState({ timeMinutes: hours * 60 + mins });
            }}
          />
        </label>
      </div>
      {rendering ? (
        <div className="row" style={{ gap: 8, padding: '24px 0', justifyContent: 'center' }}>
          <Loader2 className="spin" /> Drawing {Math.min(progress + 1, shots.length)} of {shots.length}…
        </div>
      ) : (
        <>
          {error && <p className="badge badge-warning" style={{ alignSelf: 'flex-start' }}>{error}</p>}
          {GROUPS.map(([group, title]) => {
            const list = shots.filter((s) => s.group === group && images[s.id]);
            if (!list.length) return null;
            return (
              <div key={group}>
                <h3 style={{ fontSize: 'var(--fs-sm)', margin: '4px 0 8px' }}>{title}</h3>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                  {list.map((s) => {
                    const on = chosen.has(s.id);
                    return (
                      <label key={s.id} style={{ display: 'flex', flexDirection: 'column', gap: 5, width: thumbW, cursor: 'pointer', opacity: on ? 1 : 0.45 }} title={`preview/${prefix}${s.id}.jpg`}>
                        <img src={images[s.id]} alt={s.label} style={{ width: thumbW, height: (thumbW * h) / w, objectFit: 'cover', borderRadius: 8, outline: on ? '2px solid var(--accent)' : '1px solid var(--line)' }} />
                        <span className="check" style={{ fontSize: 12 }}>
                          <input
                            type="checkbox"
                            checked={on}
                            onChange={(e) =>
                              setChosen((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(s.id);
                                else next.delete(s.id);
                                return next;
                              })
                            }
                          />
                          {s.label}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </>
      )}
      </>
      )}
      {rendering && (
        // Off-screen stage at full resolution; each child is captured as it is laid out.
        <div aria-hidden="true" style={{ position: 'fixed', left: -100000, top: 0, pointerEvents: 'none', zIndex: -1 }}>
          {shots.map((s) => (
            <div
              key={`${run}-${s.id}`}
              ref={(el) => {
                if (el) nodes.current.set(s.id, el);
                else nodes.current.delete(s.id);
              }}
              style={{ position: 'relative', width: w, height: h, overflow: 'hidden', background: '#000' }}
            >
              {s.node}
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
