// Finding something in the phone's own apps: what to look for and where, and
// the matches with the theme's version next to them.
import { useEffect, useState, type ReactNode } from 'react';
import { ArrowRight, FileImage, FolderOpen, Moon, Plus, Search, Smartphone, Sun, X } from 'lucide-react';
import { resourceUrl, stockUrl } from '../../lib/api';
import { cssColor, nightOf, prettyName, valueOf, type ColorEdits, type Mode } from '../../lib/colorTokens';
import { plural } from '../../lib/format';
import { inTheme, shadeCss, themeColor, themePictures, themeSize, whereText, type StockApp, type StockKind, type StockRow, type StockState, type ThemeSide } from '../../lib/stockModel';
import { SURFACES, type SurfaceId } from '../../lib/surfacePreview';
import type { FileInfo, StockShade } from '../../lib/types';
import { useColors } from '../../state/colors';
import { addable, addAll, addAppFiles, addAppFolder, useBrowser } from '../../state/resourceBrowser';
import { openContextMenu } from '../common/Menu';
import { SaveColors } from './ColorsView';

export const KIND: Record<StockKind, { one: string; many: string; tab: string; find: string }> = {
  color: { one: 'colour', many: 'colours', tab: 'Colours', find: 'Name, screen or a colour like #3482FF' },
  size: { one: 'size', many: 'sizes', tab: 'Sizes', find: 'Name, screen or a size like 16dp' },
  picture: { one: 'picture', many: 'pictures', tab: 'Pictures', find: 'Name or screen' },
};
const KINDS = Object.keys(KIND) as StockKind[];
const SHOW: { id: StockState; label: string; title: string }[] = [
  { id: 'in', label: 'In my theme', title: 'Names this theme already changes' },
  { id: 'out', label: 'Not in my theme', title: "The phone shows HyperOS's own here" },
  { id: 'gone', label: 'Does nothing here', title: 'Names in your theme that this version of the app does not have: made for another HyperOS version, or misspelt' },
];
const FIRST = 120;

// ---------- pieces ----------

/** What the phone shows by itself. */
export function StockSwatch({ shade, mode }: { shade: StockShade | undefined; mode: Mode }) {
  const label = mode === 'light' ? 'Light mode' : 'Dark mode';
  const states = shade?.states ?? [];
  const title = !shade?.value ? `${label}: decided by the app's own style` : `${label}: ${shade.value}${shade.from ? `, taken from ${shade.from}` : ''}${states.length ? `, switches between ${states.join(', ')}` : ''}`;
  return (
    <span className="rb-shade" title={title}>
      <span className="checker">{shade?.value ? <i style={{ background: shadeCss(shade) }} /> : <em>?</em>}</span>
      <code>{shade?.value ? short(shade.value) : 'varies'}</code>
    </span>
  );
}

const short = (value: string) => (/^#ff[0-9a-f]{6}$/i.test(value) ? `#${value.slice(3)}` : value).toUpperCase();

function ThemeSwatch({ value, mode }: { value: string | undefined; mode: Mode }) {
  const label = mode === 'light' ? 'Light mode' : 'Dark mode';
  return (
    <span className="rb-shade" title={value ? `${label} in your theme: ${value}` : `${label}: not in your theme`}>
      <span className="checker">{value ? <i style={{ background: cssColor(value) }} /> : <em>–</em>}</span>
      <code>{value ? short(value) : 'not set'}</code>
    </span>
  );
}

/** A picture the app brings along; some are put together by the app and cannot be shown. */
export function StockArt({ row, mode, stamp }: { row: StockRow; mode: Mode; stamp: number }) {
  const [failed, setFailed] = useState(false);
  const url = stockUrl(row.app, mode, mode === 'night' ? (row.dark ?? row.name) : row.name, stamp);
  useEffect(() => setFailed(false), [url]);
  if (failed || row.gone) return <FileImage className="rb-noart" aria-label="No preview" />;
  return <img src={url} alt="" loading="lazy" onError={() => setFailed(true)} />;
}

export const FileArt = ({ file }: { file: FileInfo }) => <img src={resourceUrl('main', file.path, file.rev)} alt="" loading="lazy" />;

// ---------- one match ----------

interface MatchProps {
  row: StockRow;
  theme: ThemeSide;
  edits: ColorEdits;
  mode: Mode;
  stamp: number;
  /** Named when several apps are looked in. */
  app: string | null;
  picked: boolean;
  onPick: () => void;
}

function Name({ row, app, brief }: { row: StockRow; app: string | null; brief?: boolean }) {
  return (
    <span className="rb-name">
      <span className="ellipsis">{!row.where.length ? prettyName(row.name) : brief ? [...new Set(row.where.map((w) => w.label))].join(', ') : whereText(row.where)}</span>
      <span className="faint ellipsis mono">
        {app && <b>{app}</b>} {row.name}
      </span>
    </span>
  );
}

function Line({ row, theme, edits, app, picked, onPick }: MatchProps) {
  const own = row.kind === 'color' ? themeColor(row, theme) : undefined;
  const size = row.kind === 'size' ? themeSize(row, theme) : undefined;
  return (
    <button className="rb-line" aria-pressed={picked} onClick={onPick} title={row.name}>
      <Name row={row} app={app} />
      <span className="rb-side">
        {row.gone ? (
          <span className="faint">not in this version</span>
        ) : row.kind === 'color' ? (
          <>
            <StockSwatch shade={row.light} mode="light" />
            <StockSwatch shade={row.night ?? row.light} mode="night" />
          </>
        ) : (
          <code>{row.size}</code>
        )}
      </span>
      <ArrowRight className="rb-arrow" />
      <span className="rb-side">
        {own ? (
          <>
            <ThemeSwatch value={valueOf(own, 'light', edits)} mode="light" />
            <ThemeSwatch value={nightOf(own, edits)} mode="night" />
          </>
        ) : size ? (
          <code>{[...new Set([size.light, size.night])].filter(Boolean).join(' / ')}</code>
        ) : (
          <span className="faint">HyperOS's own</span>
        )}
      </span>
    </button>
  );
}

function Tile({ row, theme, mode, stamp, picked, onPick }: MatchProps) {
  const own = themePictures(row, theme)[mode];
  return (
    <button className="rb-tile" aria-pressed={picked} onClick={onPick} title={`${row.where.length ? `${whereText(row.where)}\n` : ''}${row.name}`}>
      <span className={`rb-arts ${mode === 'night' ? 'is-dark' : ''}`}>
        {!row.gone && <StockArt row={row} mode={mode} stamp={stamp} />}
        {own && (
          <span className="rb-own" title="In your theme">
            <FileArt file={own} />
          </span>
        )}
      </span>
      <Name row={row} app={null} brief />
    </button>
  );
}

// ---------- the panel ----------

interface PanelProps {
  apps: StockApp[];
  /** Matches for the kind that is shown. */
  found: StockRow[];
  counts: Record<StockKind, number>;
  /** Matches by what the theme does with them, for the kind that is shown. */
  states: Record<StockState, number>;
  theme: ThemeSide;
  edits: ColorEdits;
}

export function SearchBar({ apps, counts, states }: PanelProps) {
  const { app, kind, query, surface, state } = useBrowser();
  const mode = useColors((s) => s.mode);
  const set = useBrowser.setState;
  return (
    <div className="toolbar cv-toolbar rb-bar">
      <select className="input select" style={{ width: 'auto', maxWidth: 190 }} value={app ?? ''} onChange={(e) => set({ app: e.target.value || null, picked: null })} aria-label="App to look in">
        <option value="">All {plural(apps.length, 'app')}</option>
        {apps.map((a) => (
          <option key={a.info.package} value={a.info.package}>
            {a.info.name}
          </option>
        ))}
      </select>
      <button
        className="btn btn-sm"
        onClick={(e) =>
          openContextMenu(e, [
            { label: 'App file (.apk)…', icon: Plus, onSelect: () => void addAppFiles() },
            { label: 'Unpacked folder…', icon: FolderOpen, onSelect: () => void addAppFolder() },
            { label: 'From the connected phone…', icon: Smartphone, onSelect: () => set({ phone: true }) },
          ])
        }
      >
        <Plus /> Add an app
      </button>
      <div className="search" style={{ width: 250 }}>
        <Search />
        <input className="input" placeholder={KIND[kind].find} value={query} onChange={(e) => set({ query: e.target.value })} aria-label="Search the stock resources" />
        {query && (
          <button className="tb-icon clear" onClick={() => set({ query: '' })} aria-label="Clear the search" title="Clear">
            <X />
          </button>
        )}
      </div>
      <select className="input select" style={{ width: 'auto' }} value={surface ?? ''} onChange={(e) => {
          const surface = (e.target.value || null) as SurfaceId | null;
          set({ surface });
          if (surface) useColors.setState({ surface, spot: null, row: null });
        }} aria-label="Screen it shows on">
        <option value="">Any screen</option>
        {SURFACES.map((s) => (
          <option key={s.id} value={s.id}>
            {s.label}
          </option>
        ))}
      </select>
      <span className="grow" />
      <SaveColors />
      <span className="rb-break" />
      <div className="segmented" role="group" aria-label="What to look for">
        {KINDS.map((k) => (
          <button key={k} aria-pressed={kind === k} onClick={() => set({ kind: k, picked: null, state: state === 'gone' ? 'all' : state })}>
            {KIND[k].tab} <span className="faint">{counts[k].toLocaleString('en')}</span>
          </button>
        ))}
      </div>
      <div className="chips" role="group" aria-label="Show only">
        {SHOW.map((s) => (
          <button key={s.id} className="chip" title={s.title} aria-pressed={state === s.id} disabled={!states[s.id] && state !== s.id} onClick={() => set({ state: state === s.id ? 'all' : s.id })}>
            {s.label} {states[s.id].toLocaleString('en')}
          </button>
        ))}
      </div>
      <span className="grow" />
      {kind === 'picture' && (
        <div className="segmented" role="group" aria-label="Light or dark mode">
          <button aria-pressed={mode === 'light'} onClick={() => useColors.setState({ mode: 'light' })} title="Pictures of light mode">
            <Sun />
          </button>
          <button aria-pressed={mode === 'night'} onClick={() => useColors.setState({ mode: 'night' })} title="Pictures of dark mode">
            <Moon />
          </button>
        </div>
      )}
    </div>
  );
}

/** Adding thousands of names at once makes a theme nobody can look through. */
const MOST = 400;

export function Matches({ apps, found, theme, edits, notes }: PanelProps & { notes?: ReactNode }) {
  const { kind, query, surface, state, app, picked } = useBrowser();
  const mode = useColors((s) => s.mode);
  const [limit, setLimit] = useState(FIRST);
  useEffect(() => setLimit(FIRST), [kind, query, surface, state, app]);
  const byPackage = new Map(apps.map((a) => [a.info.package, a]));
  const fresh = state === 'gone' || !(query.trim() || surface) ? [] : found.filter((r) => addable(r, theme));
  const Item = kind === 'picture' ? Tile : Line;
  return (
    <div className="view">
      <div className="view-pad">
        {notes}
        <div className="section-head">
          <h2>{plural(found.length, KIND[kind].one)}</h2>
          <span className="muted">
            {state === 'gone' ? 'in your theme that this version does not have. They do nothing here, but may work on another HyperOS version' : kind === 'picture' ? (found.some((r) => inTheme(r, theme)) ? "HyperOS's own, with yours next to it" : "HyperOS's own") : "HyperOS's own on the left, your theme on the right"}
          </span>
          {fresh.length > 1 && fresh.length <= MOST && (
            <span className="actions">
              <button className="btn btn-sm" onClick={() => void addAll(fresh)} title={kind === 'picture' ? 'Copy them into the theme as they are, light and dark, to change them there. One undo step.' : 'Put them into the theme with the values they have now, light and dark. One undo step.'}>
                <Plus /> {kind === 'picture' ? 'Copy' : 'Add'} {fresh.length} to the theme
              </button>
            </span>
          )}
        </div>
        {found.length ? (
          <div className={kind === 'picture' ? 'rb-grid' : 'rb-list'}>
            {found.slice(0, limit).map((row) => (
              <Item key={row.id} row={row} theme={theme} edits={edits} mode={mode} stamp={byPackage.get(row.app)?.stamp ?? 0} app={!app && apps.length > 1 ? (byPackage.get(row.app)?.info.name ?? row.app) : null} picked={picked === row.id} onPick={() => useBrowser.setState({ picked: picked === row.id ? null : row.id })} />
            ))}
          </div>
        ) : (
          <div className="empty">
            <Search />
            <h3>Nothing fits</h3>
            <p>{query.trim() ? `No ${KIND[kind].one} is called “${query.trim()}”${surface || state !== 'all' ? ' with these filters' : ''}. Try one word of it, or look under ${KINDS.filter((k) => k !== kind).map((k) => KIND[k].tab).join(' and ')}.` : `There are no ${KIND[kind].many} like this here.`}</p>
          </div>
        )}
        {found.length > limit && (
          <button className="btn btn-sm rb-more" onClick={() => setLimit(limit + FIRST * 3)}>
            Show more ({(found.length - limit).toLocaleString('en')} left)
          </button>
        )}
      </div>
    </div>
  );
}
