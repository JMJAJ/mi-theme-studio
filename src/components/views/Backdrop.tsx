// Page backgrounds: a photo, softened so texts stay readable, behind the pages
// of Settings, Phone and Messages, with a look of its own in dark mode.
import { useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { Image as ImageIcon, Loader2, Moon, Sun, Wallpaper } from 'lucide-react';
import type { Mode } from '../../lib/colorTokens';
import type { FileInfo } from '../../lib/types';
import { pickPicture } from '../../state/looks';
import { backdropOf, PAGES, paintBackdrop, readSource, setBackdrop, type Backdrop, type PageId } from '../../state/pictures';
import { toast, useStore } from '../../state/store';
import { errorMessage, resourceUrl } from '../../lib/api';
import { Modal } from '../common/Modal';
import { findWallpaper } from './PreviewView';

const NONE: FileInfo[] = [];
const useRequest = create<{ page: PageId | null; path: string | null; only: Mode | null }>(() => ({ page: null, path: null, only: null }));

/** `path`: the picture to start with. `only`: the mode it was meant for; the other one keeps the background it has. */
export const openBackdrop = (page: PageId, path: string | null = null, only: Mode | null = null) => useRequest.setState({ page, path, only });

export function BackdropHost() {
  const page = useRequest((s) => s.page);
  const hasProject = useStore((s) => !!s.project);
  return page && hasProject ? <BackdropDialog page={page} onClose={() => useRequest.setState({ page: null })} /> : null;
}

const FIRST: Record<Mode, Backdrop> = { light: { blur: 0.25, veil: 0.55 }, night: { blur: 0.25, veil: 0.5 } };

function Sample({ image, look, mode }: { image: ImageBitmap; look: Backdrop; mode: Mode }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    canvas.width = 180;
    canvas.height = 400;
    canvas.getContext('2d')!.drawImage(paintBackdrop(image, look, mode, 180, 400), 0, 0);
  }, [image, look, mode]);
  const ink = mode === 'light' ? '#1b1c20' : '#ffffff';
  const card = mode === 'light' ? 'rgba(255, 255, 255, 0.72)' : 'rgba(255, 255, 255, 0.12)';
  return (
    <div className="bd-phone" style={{ color: ink }}>
      <canvas ref={ref} />
      <strong>Settings</strong>
      {[3, 4, 3].map((rows, i) => (
        <span key={i} style={{ background: card }}>
          {Array.from({ length: rows }, (_, n) => (
            <i key={n} style={{ background: ink, width: `${50 + ((n * 23 + i * 11) % 34)}%` }} />
          ))}
        </span>
      ))}
    </div>
  );
}

function BackdropDialog({ page, onClose }: { page: PageId; onClose: () => void }) {
  const files = useStore((s) => s.project?.files) ?? NONE;
  const wallpaper = useMemo(() => findWallpaper(files, false), [files]);
  const [images, setImages] = useState<Partial<Record<Mode, ImageBitmap>>>({});
  const [looks, setLooks] = useState(FIRST);
  const [pages, setPages] = useState<PageId[]>([page]);
  const [busy, setBusy] = useState(false);
  // A mode that has a background already can be left alone.
  const current = { light: backdropOf(files, page, 'light'), night: backdropOf(files, page, 'night') };
  const [keep, setKeep] = useState<Record<Mode, boolean>>(() => {
    const { only } = useRequest.getState();
    return { light: only === 'night' && !!current.light, night: only === 'light' && !!current.night };
  });
  const load = async (source: Parameters<typeof readSource>[0], modes: Mode[]) => {
    try {
      const { image } = await readSource(source);
      setImages((now) => ({ ...now, ...Object.fromEntries(modes.map((m) => [m, image])) }));
    } catch (error) {
      toast('error', errorMessage(error));
    }
  };
  // Starts with the picture it was opened with, or the theme's wallpaper.
  useEffect(() => {
    const { path } = useRequest.getState();
    if (path) void load({ path }, ['light', 'night']);
    else if (wallpaper) void load({ file: wallpaper }, ['light', 'night']);
  }, []);
  const choose = async (modes: Mode[]) => {
    const path = await pickPicture('Page background');
    if (path) await load({ path }, modes);
  };
  const apply = async () => {
    setBusy(true);
    const done = await setBackdrop(pages, { light: keep.light ? undefined : images.light, night: keep.night ? undefined : images.night }, looks);
    setBusy(false);
    if (done) onClose();
  };
  const ready = (keep.light || images.light) && (keep.night || images.night) && !(keep.light && keep.night);
  return (
    <Modal
      wide
      title="Page background"
      icon={<Wallpaper width={16} className="muted" />}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy || !ready || !pages.length} onClick={() => void apply()}>
            {busy ? <Loader2 className="spin" /> : <Wallpaper />} Use as background
          </button>
        </>
      }
    >
      <div className="bd">
        {(['light', 'night'] as const).map((mode) => {
          const image = images[mode];
          const range = (key: keyof Backdrop, label: string, hint: string) => (
            <label className="im-range" title={hint}>
              {label}
              <input type="range" min={0} max={key === 'veil' ? 0.95 : 1} step={0.01} value={looks[mode][key]} onChange={(e) => setLooks((l) => ({ ...l, [mode]: { ...l[mode], [key]: Number(e.target.value) } }))} />
            </label>
          );
          return (
            <section key={mode}>
              <div className="bd-head">
                {mode === 'light' ? <Sun /> : <Moon />}
                <strong className="grow">{mode === 'light' ? 'Light mode' : 'Dark mode'}</strong>
                {current[mode] && (
                  <button className="btn btn-sm" aria-pressed={keep[mode]} onClick={() => setKeep((k) => ({ ...k, [mode]: !k[mode] }))} title="Leave the background this mode has now">
                    Keep as it is
                  </button>
                )}
                {!keep[mode] && (
                  <button className="btn btn-sm" onClick={() => void choose([mode])}>
                    <ImageIcon /> Another picture…
                  </button>
                )}
              </div>
              <div className="bd-body">
                {keep[mode] && current[mode] ? (
                  <div className="bd-phone is-kept">
                    <img src={resourceUrl('main', current[mode].path, current[mode].rev)} alt="" />
                  </div>
                ) : image ? (
                  <Sample image={image} look={looks[mode]} mode={mode} />
                ) : (
                  <button className="bd-phone is-empty" onClick={() => void choose(['light', 'night'])}>
                    <ImageIcon /> Choose a picture…
                  </button>
                )}
                {!keep[mode] && (
                  <div className="bd-set">
                    {range('blur', 'Blur', 'A blurred picture does not compete with the texts on it')}
                    {range('veil', mode === 'light' ? 'Lighten' : 'Darken', 'How much of the usual page colour covers the picture')}
                  </div>
                )}
              </div>
            </section>
          );
        })}
      </div>
      <div className="chips" role="group" aria-label="Where it shows">
        {PAGES.map((p) => (
          <button key={p.id} className="chip" aria-pressed={pages.includes(p.id)} onClick={() => setPages((now) => (now.includes(p.id) ? now.filter((x) => x !== p.id) : [...now, p.id]))}>
            {p.label}
          </button>
        ))}
      </div>
    </Modal>
  );
}
