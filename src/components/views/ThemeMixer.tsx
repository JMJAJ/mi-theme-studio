// Theme Mixer: put a theme together from several. Every theme shows its real lock
// screen and icons side by side, one click picks where each comes from, any app's
// icon can be swapped on its own, and a phone shows the outcome before it is applied.
import { useEffect, useMemo, useState } from 'react';
import { create } from 'zustand';
import { Blend, Check, FileCode, Loader2, Plus, Search, X } from 'lucide-react';
import { resourceUrl } from '../../lib/api';
import { plural } from '../../lib/format';
import { appName, DIALER, iconPicture, iconSets, lockWallpaperFile, NO_CHANGE, planMix, type IconSet, type IconSource, type Mix, type MixChoice, type MixTheme } from '../../lib/mixer';
import { fileName } from '../../lib/paths';
import type { FileInfo, Slot } from '../../lib/types';
import * as A from '../../state/actions';
import { toast, useStore } from '../../state/store';
import { Modal } from '../common/Modal';
import { MamlFit } from './MamlPreview';
import { PartThumb, previewImages } from './PartArt';
import { findWallpaper, HOME_APPS } from './PreviewView';

const useMixerRequest = create<{ open: boolean }>(() => ({ open: false }));

export function openThemeMixer() {
  if (!useStore.getState().project) {
    toast('warning', 'Open or create a theme before using the Theme Mixer.');
    return false;
  }
  useMixerRequest.setState({ open: true });
  return true;
}

export function ThemeMixerHost() {
  const open = useMixerRequest((s) => s.open);
  const hasProject = useStore((s) => !!s.project);
  if (!open || !hasProject) return null;
  return <ThemeMixerDialog onClose={() => useMixerRequest.setState({ open: false })} />;
}

/** One colour per theme, so every icon shows at a glance where it comes from. */
const COLORS = ['#9aa0aa', '#ff7a1a', '#4da3ff', '#5fce86', '#c58cff', '#ffce54'];
const PAGE = 98;

const isLayout = (f: FileInfo) => /(^|\/|!\/)manifest\.xml$/i.test(f.path);
const partFiles = (theme: MixTheme, part: string) => theme.snapshot.files.filter((f) => f.component === part);

function Dot({ color }: { color: string }) {
  return <i className="mix-dot" style={{ '--dot': color } as React.CSSProperties} />;
}

function ThemeMixerDialog({ onClose }: { onClose: () => void }) {
  const project = useStore((s) => s.project)!;
  const reference = useStore((s) => s.reference);
  const added = useStore((s) => s.mixerSources);
  const [skipReference, setSkipReference] = useState(false);
  const [choice, setChoice] = useState<MixChoice>(NO_CHANGE);
  const [busy, setBusy] = useState<'adding' | 'mixing' | null>(null);
  const [filesOpen, setFilesOpen] = useState(false);

  // Whichever way the dialog goes away, the themes opened for it are let go.
  useEffect(() => () => void A.closeCompositionSources(), []);

  const themes = useMemo<MixTheme[]>(
    () => [
      { slot: 'main', snapshot: project },
      ...(reference && !skipReference ? [{ slot: 'ref' as const, snapshot: reference }] : []),
      ...Object.entries(added).map(([id, snapshot]) => ({ slot: id as Slot, snapshot })),
    ],
    [project, reference, skipReference, added],
  );
  const sets = useMemo(() => iconSets(themes), [themes]);
  const mix = useMemo(() => planMix(themes, sets, choice), [themes, sets, choice]);
  const colorOf = (slot: Slot) => COLORS[Math.max(0, themes.findIndex((t) => t.slot === slot)) % COLORS.length];
  const nameOf = (slot: Slot) => (slot === 'main' ? 'Yours' : (themes.find((t) => t.slot === slot)?.snapshot.title ?? ''));
  const change = (next: Partial<MixChoice>) => setChoice((c) => ({ ...c, ...next }));

  const lockTheme = themes.find((t) => t.slot === choice.lock) ?? themes[0];
  const lockFiles = useMemo(() => partFiles(lockTheme, 'lockscreen').filter((f) => !isLayout(f)), [lockTheme]);
  const uncovered = useMemo(() => [...(sets.get('main')?.apps.keys() ?? [])].filter((app) => !sets.get(choice.icons)?.apps.has(app)).length, [sets, choice.icons]);

  const add = async () => {
    setBusy('adding');
    await A.openCompositionSource();
    setBusy(null);
  };
  const drop = (slot: Slot) => {
    if (slot === 'ref') setSkipReference(true);
    else void A.closeCompositionSources([slot]);
    setChoice((c) => ({
      ...c,
      lock: c.lock === slot ? 'main' : c.lock,
      lockWithout: c.lock === slot ? new Set() : c.lockWithout,
      icons: c.icons === slot ? 'main' : c.icons,
      picks: Object.fromEntries(Object.entries(c.picks).filter(([, from]) => from !== slot)),
    }));
  };
  const apply = async () => {
    if (!mix.request) return;
    setBusy('mixing');
    const ok = await A.mixThemes(mix.request);
    setBusy(null);
    if (ok) onClose();
  };

  const cards = (part: 'lockscreen' | 'icons', picked: Slot, onPick: (slot: Slot) => void) => (
    <div className="mix-cards" role="radiogroup" aria-label={part === 'icons' ? 'Icons' : 'Lock screen'}>
      {themes.map((t) => {
        const files = partFiles(t, part);
        const count = part === 'icons' ? plural(sets.get(t.slot)?.apps.size ?? 0, 'app') : plural(files.length, 'file');
        return (
          <div className="mix-slot" key={t.slot}>
            <button className="mix-card" role="radio" aria-checked={picked === t.slot} disabled={!files.length && t.slot !== 'main'} onClick={() => onPick(t.slot)}>
              <span className={`mix-art ${part === 'lockscreen' ? 'is-lock' : ''}`}>
                <PartThumb part={part} files={files} previews={previewImages(t.snapshot)} slot={t.slot} />
              </span>
              <span className="mix-card-foot">
                <Dot color={colorOf(t.slot)} />
                <span>
                  <strong className="ellipsis">{nameOf(t.slot)}</strong>
                  <span className="faint ellipsis">{files.length ? count : t.slot === 'main' ? 'Phone default' : 'Not in this theme'}</span>
                </span>
              </span>
            </button>
            {picked === t.slot && (
              <span className="mix-tick">
                <Check />
              </span>
            )}
            {t.slot !== 'main' && (
              <button className="mix-remove" title={`Remove ${t.snapshot.title} from the mixer`} aria-label={`Remove ${t.snapshot.title} from the mixer`} onClick={() => drop(t.slot)}>
                <X />
              </button>
            )}
          </div>
        );
      })}
      <button className="mix-card mix-add" onClick={() => void add()} disabled={!!busy}>
        {busy === 'adding' ? <Loader2 className="spin" /> : <Plus />}
        {themes.length > 1 ? 'Add another theme…' : 'Add a theme to mix from…'}
      </button>
    </div>
  );

  return (
    <Modal
      title="Theme Mixer"
      icon={<Blend size={18} />}
      wide
      onClose={() => busy !== 'mixing' && onClose()}
      footer={
        <>
          <span className="faint" style={{ marginRight: 'auto', alignSelf: 'center' }}>
            {mix.request ? 'Applied as one change. Undo it with Ctrl+Z.' : 'Nothing changes until you pick something from another theme.'}
          </span>
          <button className="btn" onClick={onClose} disabled={busy === 'mixing'}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={() => void apply()} disabled={!mix.request || !!busy}>
            {busy === 'mixing' ? <Loader2 className="spin" /> : <Blend size={15} />} Mix into my theme
          </button>
        </>
      }
    >
      <div className="mix">
        <div className="mix-main">
          <section className="mix-section">
            <header>
              <h3>Lock screen</h3>
              <span className="muted">Click the one you want</span>
            </header>
            {cards('lockscreen', choice.lock, (lock) => lock !== choice.lock && change({ lock, lockWithout: new Set() }))}
            {choice.lock !== 'main' && (
              <div className="mix-options">
                {lockWallpaperFile(lockTheme.snapshot.files) ? (
                  <label className="check">
                    <input type="checkbox" checked={choice.lockWallpaper} onChange={(e) => change({ lockWallpaper: e.target.checked })} />
                    Use its lock wallpaper too
                  </label>
                ) : (
                  <span className="faint">It has no lock wallpaper of its own, so yours stays.</span>
                )}
                {lockFiles.length > 0 && (
                  <button className="mix-link" aria-expanded={filesOpen} onClick={() => setFilesOpen((v) => !v)}>
                    {filesOpen ? 'Hide its files' : 'Leave some files out…'}
                    {choice.lockWithout.size > 0 && ` (${choice.lockWithout.size} left out)`}
                  </button>
                )}
              </div>
            )}
            {choice.lock !== 'main' && filesOpen && <LockFiles key={choice.lock} files={lockFiles} slot={choice.lock} without={choice.lockWithout} onChange={(lockWithout) => change({ lockWithout })} />}
          </section>

          <section className="mix-section">
            <header>
              <h3>Icons</h3>
              <span className="muted">Pick a set to start from, then change single apps below</span>
            </header>
            {cards('icons', choice.icons, (icons) => change({ icons }))}
            {choice.icons !== 'main' && uncovered > 0 && (
              <label className="check">
                <input type="checkbox" checked={choice.fillGaps} onChange={(e) => change({ fillGaps: e.target.checked })} />
                Keep your icons for the {plural(uncovered, 'app')} {nameOf(choice.icons)} does not cover
              </label>
            )}
          </section>

          {themes.length > 1 && <AppIcons themes={themes} sets={sets} mix={mix} choice={choice} onPicks={(picks) => change({ picks })} colorOf={colorOf} nameOf={nameOf} />}
        </div>

        <Result themes={themes} sets={sets} mix={mix} choice={choice} lockTheme={lockTheme} colorOf={colorOf} nameOf={nameOf} />
      </div>
    </Modal>
  );
}

/** The pictures of a lock screen; click one to leave it out. */
function LockFiles({ files, slot, without, onChange }: { files: FileInfo[]; slot: Slot; without: Set<string>; onChange: (next: Set<string>) => void }) {
  const [limit, setLimit] = useState(PAGE);
  const toggle = (path: string) => {
    const next = new Set(without);
    if (!next.delete(path)) next.add(path);
    onChange(next);
  };
  return (
    <>
      <div className="mix-tiles">
        {files.slice(0, limit).map((f) => {
          const out = without.has(f.path);
          return (
            <button key={f.path} className={`mix-tile ${out ? 'is-out' : ''}`} title={`${f.path}\n${out ? 'Left out. Click to include it.' : 'Click to leave it out.'}`} onClick={() => toggle(f.path)}>
              {f.kind === 'image' ? <img src={resourceUrl(slot, f.path, f.rev)} alt="" loading="lazy" /> : <span className="mix-tile-blank">{f.path.split('.').pop()?.slice(0, 5) ?? <FileCode />}</span>}
              <span className="mix-tile-name">{fileName(f.path)}</span>
            </button>
          );
        })}
      </div>
      {files.length > limit && (
        <button className="btn btn-sm mix-more" onClick={() => setLimit(limit + PAGE * 3)}>
          Show more ({files.length - limit})
        </button>
      )}
    </>
  );
}

interface Shared {
  themes: MixTheme[];
  sets: Map<Slot, IconSet>;
  mix: Mix;
  choice: MixChoice;
  colorOf: (slot: Slot) => string;
  nameOf: (slot: Slot) => string;
}

const APPS: [string, string][] = [[DIALER, 'Phone'], ...HOME_APPS];
const KNOWN = new Map(APPS);
const labelOf = (app: string) => KNOWN.get(app) ?? appName(app);

function AppIcon({ app, slot, sets }: { app: string; slot: Slot; sets: Map<Slot, IconSet> }) {
  const file = iconPicture(app, sets.get(slot)?.apps.get(app) ?? []);
  return file ? <img src={resourceUrl(slot, file.path, file.rev)} alt="" loading="lazy" /> : <span className="mix-tile-blank">?</span>;
}

/** Every app's icon as it will be; click one to take it from another theme. */
function AppIcons({ themes, sets, mix, choice, onPicks, colorOf, nameOf }: Shared & { onPicks: (picks: Record<string, IconSource>) => void }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'shared' | 'lost' | 'picked'>('all');
  const [open, setOpen] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);

  // Well-known apps first, then the ones there is a choice for.
  const apps = useMemo(() => {
    const order = new Map(APPS.map(([app], i) => [app, i]));
    const owners = (app: string) => themes.filter((t) => sets.get(t.slot)?.apps.has(app)).length;
    return [...mix.icons.keys()]
      .map((app) => ({ app, label: labelOf(app), owners: owners(app), rank: order.get(app) ?? 999 }))
      .sort((a, b) => a.rank - b.rank || b.owners - a.owners || a.label.localeCompare(b.label));
  }, [themes, sets]);
  const lost = useMemo(() => new Set(mix.lost), [mix]);
  const matches = {
    all: () => true,
    shared: (a: (typeof apps)[number]) => a.owners > 1,
    lost: (a: (typeof apps)[number]) => lost.has(a.app),
    picked: (a: (typeof apps)[number]) => a.app in choice.picks,
  };
  const filters = [
    ['all', 'All apps'],
    ['shared', 'In several themes'],
    ['lost', 'Losing their icon'],
    ['picked', 'Picked by you'],
  ] as const;
  const q = query.trim().toLowerCase();
  const rows = apps.filter((a) => matches[filter](a) && (!q || a.label.toLowerCase().includes(q) || a.app.toLowerCase().includes(q)));

  const pick = (app: string, from: IconSource | null) => {
    const { [app]: _, ...rest } = choice.picks;
    onPicks(from === null ? rest : { ...rest, [app]: from });
  };

  return (
    <section className="mix-section">
      <header>
        <h3>App by app</h3>
        <span className="muted">Click an icon to take it from another theme</span>
      </header>
      <div className="mix-tools">
        <div className="search">
          <Search />
          <input className="input" placeholder="Find an app" aria-label="Find an app" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <div className="segmented">
          {filters.map(([id, label]) => (
            <button key={id} aria-pressed={filter === id} onClick={() => (setFilter(id), setLimit(PAGE))}>
              {label} <span className="faint">{apps.filter(matches[id]).length}</span>
            </button>
          ))}
        </div>
      </div>
      {open && mix.icons.has(open) && (
        <div className="mix-pick" role="radiogroup" aria-label={`Icon for ${labelOf(open)}`}>
          <span className="mix-pick-name">
            <strong className="ellipsis">{labelOf(open)}</strong>
            <span className="faint ellipsis" title={open}>
              {open}
            </span>
          </span>
          {themes
            .filter((t) => sets.get(t.slot)?.apps.has(open))
            .map((t) => (
              <button key={t.slot} className="mix-option" role="radio" aria-checked={mix.icons.get(open) === t.slot} onClick={() => pick(open, t.slot)}>
                <AppIcon app={open} slot={t.slot} sets={sets} />
                <Dot color={colorOf(t.slot)} />
                <span className="ellipsis">{nameOf(t.slot)}</span>
              </button>
            ))}
          <button className="mix-option is-none" role="radio" aria-checked={mix.icons.get(open) === 'none'} title="The phone shows the app’s own icon" onClick={() => pick(open, 'none')}>
            No icon
          </button>
          {open in choice.picks && (
            <button className="mix-link" onClick={() => pick(open, null)}>
              Reset
            </button>
          )}
        </div>
      )}
      {rows.length ? (
        <div className="mix-tiles">
          {rows.slice(0, limit).map(({ app, label }) => {
            const from = mix.icons.get(app)!;
            const shown = from === 'none' ? themes.find((t) => sets.get(t.slot)?.apps.has(app))!.slot : from;
            return (
              <button key={app} className={`mix-tile ${from === 'none' ? 'is-out' : ''}`} aria-pressed={open === app} title={`${app}\n${from === 'none' ? 'No icon' : nameOf(from)}`} onClick={() => setOpen(open === app ? null : app)}>
                <AppIcon app={app} slot={shown} sets={sets} />
                <span className="mix-tile-name">{label}</span>
                {from !== 'none' && <Dot color={colorOf(from)} />}
              </button>
            );
          })}
        </div>
      ) : (
        <p className="faint">No apps here.</p>
      )}
      {rows.length > limit && (
        <button className="btn btn-sm mix-more" onClick={() => setLimit(limit + PAGE * 3)}>
          Show more ({rows.length - limit})
        </button>
      )}
    </section>
  );
}

/** The theme as it will look: lock screen, home screen, and what comes from where. */
function Result({ themes, sets, mix, choice, lockTheme, colorOf, nameOf }: Shared & { lockTheme: MixTheme }) {
  const main = themes[0].snapshot;
  const wallpaper = useMemo(
    () => (mix.takesWallpaper ? { file: lockWallpaperFile(lockTheme.snapshot.files), slot: lockTheme.slot } : { file: findWallpaper(main.files, true), slot: 'main' as const }),
    [mix.takesWallpaper, lockTheme, main],
  );
  const lockFiles = partFiles(lockTheme, 'lockscreen');
  const home = findWallpaper(main.files, false);
  const dock = useMemo(() => {
    const seen = new Set<string>();
    return APPS.filter(([app, label]) => mix.icons.has(app) && !seen.has(label) && seen.add(label)).slice(0, 15);
  }, [mix]);
  const counts = new Map<Slot, number>();
  for (const from of mix.icons.values()) if (from !== 'none') counts.set(from, (counts.get(from) ?? 0) + 1);

  return (
    <aside className="mix-result" aria-label="Result">
      <h3>Result</h3>
      <div className="mix-phones">
        <div>
          <div className="mix-phone">
            {lockFiles.some(isLayout) ? (
              <MamlFit componentId="lockscreen" slot={lockTheme.slot} wallpaper={wallpaper} without={choice.lockWithout} />
            ) : (
              <PartThumb part="lockscreen" files={lockFiles} previews={previewImages(lockTheme.snapshot)} slot={lockTheme.slot} />
            )}
          </div>
          <div className="mix-phone-label">Lock screen</div>
        </div>
        <div>
          <div className="mix-phone mix-home" style={home ? { backgroundImage: `url("${resourceUrl('main', home.path, home.rev)}")` } : undefined}>
            {dock.map(([app]) => {
              const from = mix.icons.get(app)!;
              const file = from === 'none' ? undefined : iconPicture(app, sets.get(from)?.apps.get(app) ?? []);
              return file && from !== 'none' ? <img key={app} src={resourceUrl(from, file.path, file.rev)} alt="" title={labelOf(app)} /> : <span key={app} title={`${labelOf(app)}: no icon in the theme`} />;
            })}
          </div>
          <div className="mix-phone-label">Home screen</div>
        </div>
      </div>
      <div className="mix-facts">
        <div className="mix-fact">
          <Dot color={colorOf(choice.lock)} />
          <span>
            Lock screen: <strong>{nameOf(choice.lock)}</strong>
            {mix.takesWallpaper ? ', with its wallpaper' : ''}
          </span>
        </div>
        {[...counts].map(([slot, n]) => (
          <div className="mix-fact" key={slot}>
            <Dot color={colorOf(slot)} />
            <span>
              {plural(n, 'icon')}: <strong>{nameOf(slot)}</strong>
            </span>
          </div>
        ))}
        {mix.lost.length > 0 && <div className="mix-warn">{plural(mix.lost.length, 'app')} will lose the icon they have now.</div>}
      </div>
    </aside>
  );
}
