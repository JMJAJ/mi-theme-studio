// Import icons straight from an Android icon pack (.apk). The pack is read on
// this computer; it does not have to be installed on the phone.
import { useEffect, useMemo, useState } from 'react';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { AlertTriangle, ClipboardCopy, Loader2, Package } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { KNOWN_APPS, knownApp } from '../../lib/appCatalog';
import { plural } from '../../lib/format';
import { COVERED, iconCoverage, phoneApps, usualApps } from '../../lib/iconCoverageModel';
import { blank, withPlacing, type Raster } from '../../lib/iconMask';
import { iconPackage, packagesToImport, samplePackages } from '../../lib/iconPack';
import type { FileInfo, IconPackInfo, IconPackStyle, IconShape } from '../../lib/types';
import * as A from '../../state/actions';
import { configPath, parseConfig, PREVIEW, rasterFrom, type Look } from '../../state/iconLook';
import { useStore } from '../../state/store';
import { Modal } from '../common/Modal';
import { useDeviceApps } from './deviceApps';
import { CoverageBar, copyCoverage } from './IconCoverage';
import { kindOf, MaskedIcon, standIn, useThemeLook } from './iconLook';
import { appOf } from './PictureTools';

const SHAPES: [IconShape, string][] = [
  ['squircle', 'Squircle'],
  ['circle', 'Circle'],
  ['rounded', 'Rounded'],
  ['square', 'Square'],
];
const SAMPLES = 12;
/** Which of the pack's icons to take. */
type Which = 'phone' | 'usual' | 'all';
/** More apps than anyone has. */
const MANY = 1500;
/** Apps to show the pack's plate with. */
const PLATED = 6;
const NONE: FileInfo[] = [];

/** The pack's plate, mask and frame, ready to draw with. */
interface PackLook {
  patterns: Raster[];
  mask: Raster | null;
  border: Raster | null;
  scale: number;
}
/** No icon at all, to show a plate by itself. */
const EMPTY = blank(PREVIEW);
/** Cuts nothing off: a pack without a mask leaves icons whole. */
const WHOLE: Raster = { w: 1, h: 1, data: new Uint8ClampedArray([0, 0, 0, 255]) };

/** Asks for the .apk; the dialog opens with it. */
export async function pickIconPack() {
  const picked = await openDialog({ title: 'Choose an Android icon pack', multiple: false, directory: false, filters: [{ name: 'Icon pack', extensions: ['apk'] }] });
  return typeof picked === 'string' ? picked : null;
}

export function IconPackDialog({ path, files, folder, container, onCoverage, onClose }: { path: string; files: FileInfo[]; folder: string; container: string | null; onCoverage: () => void; onClose: () => void }) {
  const device = useDeviceApps();
  const [info, setInfo] = useState<IconPackInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Which | null>(null);
  const [keepOwn, setKeepOwn] = useState(true);
  const [tinted, setTinted] = useState(false);
  const [tint, setTint] = useState('#ffffff');
  const [backed, setBacked] = useState(false);
  const [shape, setShape] = useState<IconShape>('squircle');
  const [color, setColor] = useState('#ff6a1a');
  const [scale, setScale] = useState(75);
  const [samples, setSamples] = useState<{ name: string; url: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [packLook, setPackLook] = useState<PackLook | null>(null);
  const [plated, setPlated] = useState(true);
  const [pattern, setPattern] = useState(0);
  const [done, setDone] = useState(false);
  const everything = useStore((s) => s.project?.files) ?? NONE;
  const { theme } = useThemeLook(everything);

  useEffect(() => {
    let current = true;
    api.iconPackOpen(path).then(
      (i) => {
        if (!current) return;
        setInfo(i);
        // The icons are what matters: without a readable plate the import goes on.
        void api
          .iconPackLook(path)
          .then(async (l) => {
            if (!l) return;
            const read = (png: number[]) => rasterFrom(new Uint8Array(png));
            const look = { patterns: await Promise.all(l.patterns.map(read)), mask: l.mask && (await read(l.mask)), border: l.border && (await read(l.border)), scale: l.scale };
            if (current) setPackLook(look);
          })
          .catch(() => {});
      },
      (e) => current && setError(errorMessage(e)),
    );
    return () => {
      current = false;
      void api.iconPackClose().catch(() => {});
    };
  }, [path]);

  const own = useMemo(() => new Set(files.filter((f) => f.kind === 'image').map((f) => iconPackage(f.path))), [files]);
  const style = useMemo<IconPackStyle>(() => ({ tint: tinted ? tint : null, background: backed ? { shape, color, scale } : null }), [tinted, tint, backed, shape, color, scale]);
  // A small pack is meant to be used whole; of a big one most icons are for apps nobody has.
  const which: Which = picked ?? (device.ready ? 'phone' : info && info.apps.length > MANY ? 'usual' : 'all');
  const phone = useMemo(() => (which === 'phone' ? device.apps.map((a) => a.package) : which === 'usual' ? KNOWN_APPS.flatMap((a) => a.packages) : null), [which, device.apps]);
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

  // The plate of the pack, as the import would write it.
  const config = useMemo(() => packLook && (withPlacing(theme.config, { scale: packLook.scale, x: 0, y: 0 }) ?? '<?xml version="1.0" encoding="utf-8"?>\n<IconTransform>\n</IconTransform>\n'), [packLook, theme]);
  const looks = useMemo<Look[]>(() => {
    if (!packLook || config === null) return [];
    const transform = parseConfig(config);
    const rest = { mask: packLook.mask ?? WHOLE, border: packLook.border ?? undefined };
    return (packLook.patterns.length ? packLook.patterns : [blank(1)]).map((p) => ({ pieces: { ...rest, pattern: p }, transform, images: theme.images }));
  }, [packLook, config, theme]);
  const look = looks[pattern] ?? looks[0];

  const usePhone = device.ready && !device.error;
  const apps = useMemo(() => (usePhone ? phoneApps(device.apps) : usualApps()), [usePhone, device.apps]);
  const report = useMemo(() => iconCoverage(apps, files), [apps, files]);
  const uncovered = useMemo(() => {
    const next = new Set(packages);
    return report.rows.filter((r) => r.state !== 'own' && !r.app.packages.some((p) => next.has(p))).map((r) => r.app);
  }, [report, packages]);
  const bare = useMemo(() => (uncovered.length ? uncovered.slice(0, PLATED).map((a) => knownApp(a.packages[0]) ?? appOf(a.packages[0])) : KNOWN_APPS.slice(0, PLATED)), [uncovered]);
  const checked = usePhone ? `${plural(report.rows.length, 'app')} on your phone` : `${report.rows.length} usual apps`;

  const label = (pkg: string) => device.apps.find((a) => a.package === pkg)?.label ?? knownApp(pkg)?.label ?? pkg;
  const waiting = which === 'phone' && device.loading;

  const run = async () => {
    setBusy(true);
    const ok = await A.importIconPack({ path, folder, container, packages, style, name: info?.name ?? 'the icon pack', look: plated && packLook && config !== null ? { pattern, configPath: configPath(everything), config } : null });
    setBusy(false);
    if (ok) setDone(true);
  };

  if (done) {
    const missing = report.rows.filter((r) => r.state !== 'own');
    return (
      <Modal
        wide
        title={`Imported from ${info?.name ?? 'the icon pack'}`}
        icon={<Package width={16} className="muted" />}
        onClose={onClose}
        footer={
          <>
            <button className="btn" onClick={() => void copyCoverage(report, usePhone)}>
              <ClipboardCopy /> Copy report
            </button>
            <button
              className="btn"
              onClick={() => {
                onClose();
                onCoverage();
              }}
            >
              See every app
            </button>
            <button className="btn btn-primary" onClick={onClose}>
              Done
            </button>
          </>
        }
      >
        <p style={{ marginTop: 0 }}>
          The theme now has icons for <strong>{report.count.own}</strong> of the {checked}.
        </p>
        <CoverageBar report={report} />
        {missing.length > 0 && (
          <>
            <div className="crop-label">Without an icon: how the phone will show them</div>
            <div className="gen-samples">
              {missing.slice(0, SAMPLES * 2).map(({ app, state }) => (
                <figure key={app.packages[0]} className="gen-sample" title={`${app.packages[0]}: ${COVERED[state].hint}`}>
                  <MaskedIcon icon={standIn(knownApp(app.packages[0]) ?? appOf(app.packages[0]), 'layered')} look={theme} />
                  <figcaption className="ellipsis">{app.label}</figcaption>
                </figure>
              ))}
            </div>
            <p className="faint im-note">
              {missing.length > SAMPLES * 2 ? `and ${missing.length - SAMPLES * 2} more. ` : ''}Drawn with stand-ins for the apps’ own icons.
            </p>
          </>
        )}
      </Modal>
    );
  }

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
          <button className="btn btn-primary" disabled={busy || waiting || !(packages.length || (plated && look))} onClick={() => void run()}>
            {busy ? <Loader2 className="spin" /> : <Package />} {packages.length ? `Import icons for ${plural(packages.length, 'app')}` : plated && look ? 'Import the plate' : 'Import'}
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
                <button className="swap-part-chip" disabled={!device.ready} aria-selected={which === 'phone'} onClick={() => setPicked('phone')} title={device.ready ? undefined : 'Connect your phone to import only the icons it needs'}>
                  On my phone
                </button>
                <button className="swap-part-chip" aria-selected={which === 'usual'} onClick={() => setPicked('usual')} title={`The ${KNOWN_APPS.length} apps people usually have on a Xiaomi phone`}>
                  Usual apps
                </button>
                <button className="swap-part-chip" aria-selected={which === 'all'} onClick={() => setPicked('all')}>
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
          {device.error && which === 'phone' && (
            <div className="banner banner-warn">
              <AlertTriangle />
              <span>The phone’s app list could not be read: {device.error} Choose “Usual apps” instead.</span>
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
          {look && !waiting && (
            <div className="ip-look">
              <label className="check">
                <input type="checkbox" checked={plated} onChange={(e) => setPlated(e.target.checked)} /> Put apps without an icon on the pack’s plate
              </label>
              {plated && (
                <div className="row wrap">
                  {looks.length > 1 && (
                    <div className="ip-plates" role="group" aria-label="Plate">
                      {looks.map((l, i) => (
                        <button key={i} aria-pressed={look === l} aria-label={`Plate ${i + 1}`} title="The pack takes its plates in turns; a theme has one" onClick={() => setPattern(i)}>
                          <MaskedIcon icon={EMPTY} look={l} />
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="ip-bare">
                    {bare.map((app, i) => (
                      <figure key={app.packages[0]} className="gen-sample">
                        <MaskedIcon icon={standIn(app, kindOf(i))} look={look} index={i} />
                        <figcaption className="ellipsis">{app.label}</figcaption>
                      </figure>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
          <p className="muted" style={{ fontSize: 'var(--fs-sm)', marginBottom: 0 }}>
            {!waiting && `Afterwards ${report.rows.length - uncovered.length} of the ${checked} have an icon${uncovered.length && plated && look ? `, and ${uncovered.length} stand on the plate` : ''}.`}
          </p>
          <p className="faint" style={{ fontSize: 'var(--fs-xs)', marginBottom: 0 }}>
            {!packages.length && !waiting
              ? chosen.length
                ? 'The theme already has an icon for each of these apps.'
                : which === 'phone' ? 'The pack has no icons for the apps on this phone.' : 'The pack has no icons for these apps.'
              : packages.length > MANY * 2
                ? 'This many icons can make the theme hundreds of megabytes. For your own use, import only the apps on your phone or the usual ones.'
                : ''}
          </p>
        </>
      )}
    </Modal>
  );
}
