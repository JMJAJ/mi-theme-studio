// Import icons straight from an Android icon pack (.apk). The pack is read on
// this computer; it does not have to be installed on the phone.
import { useEffect, useMemo, useState } from 'react';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { AlertTriangle, Loader2, Package } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { plural } from '../../lib/format';
import { iconPackage, packagesToImport, samplePackages } from '../../lib/iconPack';
import type { FileInfo, IconPackInfo, IconPackStyle, IconShape } from '../../lib/types';
import * as A from '../../state/actions';
import { Modal } from '../common/Modal';
import { useDeviceApps } from './deviceApps';

const SHAPES: [IconShape, string][] = [
  ['squircle', 'Squircle'],
  ['circle', 'Circle'],
  ['rounded', 'Rounded'],
  ['square', 'Square'],
];
const SAMPLES = 12;

/** Asks for the .apk; the dialog opens with it. */
export async function pickIconPack() {
  const picked = await openDialog({ title: 'Choose an Android icon pack', multiple: false, directory: false, filters: [{ name: 'Icon pack', extensions: ['apk'] }] });
  return typeof picked === 'string' ? picked : null;
}

export function IconPackDialog({ path, files, folder, container, onClose }: { path: string; files: FileInfo[]; folder: string; container: string | null; onClose: () => void }) {
  const device = useDeviceApps();
  const [info, setInfo] = useState<IconPackInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [everyApp, setEveryApp] = useState(false);
  const [keepOwn, setKeepOwn] = useState(true);
  const [tinted, setTinted] = useState(false);
  const [tint, setTint] = useState('#ffffff');
  const [backed, setBacked] = useState(false);
  const [shape, setShape] = useState<IconShape>('squircle');
  const [color, setColor] = useState('#ff6a1a');
  const [scale, setScale] = useState(75);
  const [samples, setSamples] = useState<{ name: string; url: string }[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    api.iconPackOpen(path).then(
      (i) => current && setInfo(i),
      (e) => current && setError(errorMessage(e)),
    );
    return () => {
      current = false;
      void api.iconPackClose().catch(() => {});
    };
  }, [path]);

  const own = useMemo(() => new Set(files.filter((f) => f.kind === 'image').map((f) => iconPackage(f.path))), [files]);
  const style = useMemo<IconPackStyle>(() => ({ tint: tinted ? tint : null, background: backed ? { shape, color, scale } : null }), [tinted, tint, backed, shape, color, scale]);
  const phone = useMemo(() => (device.ready && !everyApp ? device.apps.map((a) => a.package) : null), [device.ready, device.apps, everyApp]);
  const chosen = useMemo(() => (info ? packagesToImport({ covered: info.apps, phone, keep: null }) : []), [info, phone]);
  const packages = useMemo(() => (keepOwn ? chosen.filter((p) => !own.has(p)) : chosen), [chosen, keepOwn, own]);
  const shown = useMemo(() => samplePackages(packages.length ? packages : chosen, SAMPLES), [packages, chosen]);

  // Redraw the samples shortly after the last change; a colour picker fires many.
  useEffect(() => {
    if (!info) return;
    let current = true;
    const timer = window.setTimeout(() => {
      api.iconPackSamples(path, shown, style).then(
        (icons) => {
          if (current) setSamples(icons.map((i) => ({ name: i.path, url: URL.createObjectURL(new Blob([new Uint8Array(i.data)], { type: 'image/png' })) })));
        },
        (e) => current && setError(errorMessage(e)),
      );
    }, 120);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [info, path, shown, style]);
  useEffect(() => () => samples?.forEach((s) => URL.revokeObjectURL(s.url)), [samples]);

  const label = (pkg: string) => device.apps.find((a) => a.package === pkg)?.label ?? pkg;
  const waiting = device.ready && !everyApp && device.loading;

  const run = async () => {
    setBusy(true);
    const ok = await A.importIconPack({ path, folder, container, packages, style, name: info?.name ?? 'the icon pack' });
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <Modal
      wide
      title={info ? `Import icons from ${info.name}` : 'Import an icon pack'}
      icon={<Package width={16} className="muted" />}
      onClose={() => !busy && onClose()}
      footer={
        <>
          <button className="btn" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy || waiting || !packages.length} onClick={() => void run()}>
            {busy ? <Loader2 className="spin" /> : <Package />} {packages.length ? `Import icons for ${plural(packages.length, 'app')}` : 'Import'}
          </button>
        </>
      }
    >
      {error ? (
        <div className="banner banner-err">
          <AlertTriangle />
          <span>{error}</span>
        </div>
      ) : !info ? (
        <div className="empty">
          <Loader2 className="spin" />
          <p>Reading the icon pack…</p>
        </div>
      ) : (
        <>
          <p className="muted" style={{ marginTop: 0 }}>
            {plural(info.icons, 'icon')} for {plural(info.apps.length, 'app')}. The artwork belongs to the pack’s author: check its licence before you publish the theme. The proof of copyright will
            list the imported icons with this pack as their source.
          </p>
          <div className="gen-options">
            <div>
              <div className="crop-label">Apps</div>
              <div className="crop-ratios">
                <button className="swap-part-chip" disabled={!device.ready} aria-selected={device.ready && !everyApp} onClick={() => setEveryApp(false)} title={device.ready ? undefined : 'Connect your phone to import only the icons it needs'}>
                  On my phone
                </button>
                <button className="swap-part-chip" aria-selected={!device.ready || everyApp} onClick={() => setEveryApp(true)}>
                  All in the pack
                </button>
              </div>
              {own.size > 0 && (
                <label className="check" style={{ marginTop: 8 }}>
                  <input type="checkbox" checked={keepOwn} onChange={(e) => setKeepOwn(e.target.checked)} /> Keep icons the theme already has
                </label>
              )}
            </div>
            <div>
              <div className="crop-label">Colour</div>
              <div className="row wrap">
                <label className="check">
                  <input type="checkbox" checked={tinted} onChange={(e) => setTinted(e.target.checked)} /> One colour (for line icons)
                </label>
                {tinted && <input type="color" value={tint} onChange={(e) => setTint(e.target.value)} aria-label="Icon colour" />}
              </div>
            </div>
            <div>
              <div className="crop-label">Background</div>
              <div className="row wrap">
                <label className="check">
                  <input type="checkbox" checked={backed} onChange={(e) => setBacked(e.target.checked)} /> Put icons on a background
                </label>
                {backed && (
                  <>
                    <input type="color" value={color} onChange={(e) => setColor(e.target.value)} aria-label="Background colour" />
                    <select className="select" value={shape} onChange={(e) => setShape(e.target.value as IconShape)} aria-label="Background shape">
                      {SHAPES.map(([id, name]) => (
                        <option key={id} value={id}>
                          {name}
                        </option>
                      ))}
                    </select>
                    <label className="check">
                      Icon size <input type="range" min={40} max={100} value={scale} onChange={(e) => setScale(Number(e.target.value))} style={{ width: 90, accentColor: 'var(--accent)' }} />
                    </label>
                  </>
                )}
              </div>
            </div>
          </div>
          {device.error && !everyApp && (
            <div className="banner banner-warn">
              <AlertTriangle />
              <span>The phone’s app list could not be read: {device.error} Choose “All in the pack” instead.</span>
            </div>
          )}
          {waiting ? (
            <div className="empty">
              <Loader2 className="spin" />
              <p>Reading the app list from the phone…</p>
            </div>
          ) : (
            <div className="gen-samples">
              {samples?.map((s) => (
                <figure key={s.name} className="gen-sample">
                  <img src={s.url} alt="" draggable={false} />
                  <figcaption className="ellipsis" title={s.name}>
                    {label(s.name)}
                  </figcaption>
                </figure>
              ))}
            </div>
          )}
          <p className="faint" style={{ fontSize: 'var(--fs-xs)', marginBottom: 0 }}>
            {!packages.length && !waiting
              ? chosen.length
                ? 'The theme already has an icon for each of these apps.'
                : 'The pack has no icons for the apps on this phone.'
              : phone
                ? `The pack covers ${chosen.length} of the ${plural(device.apps.length, 'app')} on your phone.`
                : packages.length > 3000
                  ? 'This many icons can make the theme hundreds of megabytes. For your own use, connect the phone and import only its apps.'
                  : ''}
          </p>
        </>
      )}
    </Modal>
  );
}
