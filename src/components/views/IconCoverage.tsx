// Which apps have an icon in the theme, and what the others look like. With a
// phone connected these are its own apps: Xiaomi's old editor installed a
// helper APK ("ShowApps") for this; here the bundled scrcpy server lists them,
// so nothing is installed. Without one it checks the apps people usually have.
import { useMemo, useState } from 'react';
import { AlertTriangle, Check, ClipboardCopy, FolderInput, Loader2, Plus, RefreshCw, Search, Smartphone, Wand2 } from 'lucide-react';
import { resourceUrl } from '../../lib/api';
import { knownApp } from '../../lib/appCatalog';
import { COVERED, coverageText, iconCoverage, phoneApps, usualApps, type Coverage, type Covered } from '../../lib/iconCoverageModel';
import type { FileInfo } from '../../lib/types';
import * as A from '../../state/actions';
import { toast, useStore } from '../../state/store';
import { useDeviceApps } from './deviceApps';
import { MaskedIcon, standIn, useThemeLook } from './iconLook';
import { openIconMaker } from './IconMaker';
import { GenerateIconsDialog, importIconsMatched } from './IconTools';
import { appOf } from './PictureTools';

const STATES: Covered[] = ['own', 'part', 'mask', 'stock'];

/** How many apps have an icon, as one bar. */
export function CoverageBar({ report }: { report: Coverage }) {
  const total = Math.max(1, report.rows.length);
  return (
    <div className="ic-sum">
      <div className="ic-bar" role="img" aria-label={STATES.map((s) => `${COVERED[s].label}: ${report.count[s]}`).join(', ')}>
        {STATES.map((s) => report.count[s] > 0 && <i key={s} className={`is-${s}`} style={{ width: `${(report.count[s] / total) * 100}%` }} />)}
      </div>
      <div className="ic-keys">
        {STATES.map(
          (s) =>
            report.count[s] > 0 && (
              <span key={s} title={COVERED[s].hint}>
                <i className={`is-${s}`} />
                <strong>{report.count[s]}</strong> {COVERED[s].label.toLowerCase()}
              </span>
            ),
        )}
        {report.others.length > 0 && <span className="faint">and icons for {report.others.length} other apps</span>}
      </div>
    </div>
  );
}

export async function copyCoverage(report: Coverage, phone: boolean) {
  const title = useStore.getState().project?.title ?? 'this theme';
  try {
    await navigator.clipboard.writeText(coverageText(report, title, phone));
    toast('success', 'Report copied');
  } catch {
    toast('error', 'The report could not be copied.');
  }
}

/** `container` is the archive new icons need first, if the theme has none yet. */
export function IconCoverage({ files, folder, container, onLook }: { files: FileInfo[]; folder: string; container: string | null; onLook: () => void }) {
  const { ready, apps: device, loading, error, reload } = useDeviceApps();
  const { theme } = useThemeLook(files);
  const [filter, setFilter] = useState<'missing' | 'themed' | 'all'>('missing');
  const [query, setQuery] = useState('');
  const [showSystem, setShowSystem] = useState(true);
  const [generating, setGenerating] = useState(false);

  const phone = ready && !error;
  const report = useMemo(() => iconCoverage(phone ? phoneApps(device) : usualApps(), files), [phone, device, files]);
  const themed = report.count.own;
  const missing = report.rows.length - themed;
  // Letter icons are for the phone's apps; the usual ones have symbols of their own.
  const missingApps = useMemo(() => {
    const bare = new Set(report.rows.filter((r) => r.state !== 'own').map((r) => r.app.packages[0]));
    return device.filter((a) => bare.has(a.package) && (showSystem || !a.system));
  }, [report, device, showSystem]);
  const q = query.trim().toLowerCase();
  const rows = report.rows.filter(({ app, state }) => {
    if (!showSystem && app.system) return false;
    if (filter === 'missing' && state === 'own') return false;
    if (filter === 'themed' && state !== 'own') return false;
    return !q || app.label.toLowerCase().includes(q) || app.packages.some((p) => p.toLowerCase().includes(q));
  });
  const inside = async (run: () => Promise<unknown> | void) => {
    if (!container || (await A.ensureContainer(container))) await run();
  };

  return (
    <div className="view-pad">
      <div className="section-head">
        <h2>{phone ? 'Apps on your phone' : 'Apps people usually have'}</h2>
        {report.rows.length > 0 && (
          <span className="muted">
            {themed} of {report.rows.length} have an icon in this theme
          </span>
        )}
        <div className="actions">
          {phone ? (
            <>
              <button className="btn btn-sm" disabled={!device.length} onClick={() => void inside(() => importIconsMatched(device, folder))} title="Pick many icon files; each goes to the app its file name matches">
                <FolderInput /> Import icons…
              </button>
              <button className="btn btn-sm" disabled={!missingApps.length} onClick={() => void inside(() => setGenerating(true))} title="Make a matching letter icon for every app that has none">
                <Wand2 /> Generate {missingApps.length || ''} missing…
              </button>
            </>
          ) : (
            <button className="btn btn-sm" onClick={() => openIconMaker({ sets: ['apps'] })} title="Draw icons for these apps in one look">
              <Wand2 /> Draw a set…
            </button>
          )}
          <button className="btn btn-sm" disabled={!report.rows.length} onClick={() => void copyCoverage(report, phone)} title="Copy the numbers and the list of apps without an icon as text">
            <ClipboardCopy /> Copy report
          </button>
          {ready && (
            <button className="btn btn-ghost btn-sm" disabled={loading} onClick={reload}>
              {loading ? <Loader2 className="spin" /> : <RefreshCw />} Refresh
            </button>
          )}
        </div>
      </div>
      {!ready && (
        <div className="banner banner-info">
          <Smartphone />
          <span>Connect your phone to check the apps that are really on it.</span>
        </div>
      )}
      {error && (
        <div className="banner banner-err">
          <AlertTriangle />
          <span className="grow">The phone’s app list could not be read: {error}</span>
          <button className="btn btn-sm" onClick={reload}>
            Retry
          </button>
        </div>
      )}
      {loading && !device.length ? (
        <div className="empty">
          <Loader2 className="spin" />
          <p>Reading the app list from the phone…</p>
        </div>
      ) : (
        <>
          <CoverageBar report={report} />
          <div className="app-filters">
            <div className="segmented" role="group" aria-label="Show">
              {(['missing', 'themed', 'all'] as const).map((f) => (
                <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                  {f === 'missing' ? `Missing ${missing}` : f === 'themed' ? `Themed ${themed}` : 'All'}
                </button>
              ))}
            </div>
            <div className="search" style={{ width: 220 }}>
              <Search />
              <input className="input" placeholder="Find an app" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Find an app" />
            </div>
            <label className="check">
              <input type="checkbox" checked={showSystem} onChange={(e) => setShowSystem(e.target.checked)} /> {phone ? 'System apps' : 'Xiaomi apps'}
            </label>
            {missing > 0 && (
              <button className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={onLook} title="The plate, shape, size and colours of icons the theme does not have">
                Change how missing ones look…
              </button>
            )}
          </div>
          <div className="app-list">
            {rows.map(({ app, state, file }) => {
              const known = knownApp(app.packages[0]) ?? appOf(app.packages[0]);
              return (
                <div key={app.packages[0]} className="app-row">
                  <span className={`app-icon ${state === 'own' ? 'checker' : ''}`} title={state === 'own' ? undefined : 'A stand-in for its own icon, as the phone would show it'}>
                    {state === 'own' && file ? <img src={resourceUrl('main', file.path, file.rev)} alt="" draggable={false} loading="lazy" /> : <MaskedIcon icon={standIn(known, 'layered')} look={theme} />}
                  </span>
                  <span className="app-name">
                    <span className="ellipsis">
                      {app.label} {phone && app.system && <span className="badge badge-outline">system</span>}
                    </span>
                    <span className="path ellipsis">{app.packages[0]}</span>
                  </span>
                  {state === 'own' && file ? (
                    <>
                      <span className="ok app-ok">
                        <Check width={14} /> Themed
                      </span>
                      <button className="btn btn-ghost btn-sm" onClick={() => void A.replaceFile(file.path)}>
                        Replace
                      </button>
                    </>
                  ) : (
                    <>
                      <span className="muted app-ok" title={COVERED[state].hint}>
                        {COVERED[state].label}
                      </span>
                      <button className="btn btn-sm" onClick={() => void inside(() => A.addAppIcon(app.packages[0], app.label, folder))}>
                        <Plus /> Add icon
                      </button>
                    </>
                  )}
                </div>
              );
            })}
            {rows.length === 0 && <p className="muted ic-none">{filter === 'missing' && !q ? 'Every app in this list has an icon.' : 'No apps match.'}</p>}
          </div>
        </>
      )}
      {generating && <GenerateIconsDialog apps={missingApps} folder={folder} onClose={() => setGenerating(false)} />}
    </div>
  );
}
