// Stock resources: look inside the phone's own apps, see what each colour, size
// and picture is called, where it shows and what this theme has in its place,
// and take it into the theme from there.
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { ArrowRight, Copy, FileImage, FolderOpen, ImagePlus, Info, Loader2, PackageOpen, Plus, Smartphone, Trash2, TriangleAlert, X } from 'lucide-react';
import { api } from '../../lib/api';
import { nightOf, prettyName, valueOf, type ColorEdits, type Mode } from '../../lib/colorTokens';
import { formatBytes, plural } from '../../lib/format';
import { fileName } from '../../lib/paths';
import { AREA, areaOf, findRows, GLOBAL_LAUNCHER, inTheme, isList, packageOf, parseSize, partOf, surfaceLabel, themeColor, themePictures, themeSide, themeSize, unitOf, type StockApp, type StockKind, type StockRow, type StockState, type ThemeSide } from '../../lib/stockModel';
import type { FileInfo, StockDetails, StockFound } from '../../lib/types';
import * as A from '../../state/actions';
import { isLinked, useColors, useThemeColors } from '../../state/colors';
import { pickPicture } from '../../state/looks';
import { addApps, addAppFiles, addAppFolder, addColors, addFromPhone, addSizes, allRows, forgetMissing, lookUp, ownPicture, removeApp, removeRows, reopenApps, setSize, showSpot, takePictures, useBrowser } from '../../state/resourceBrowser';
import { updateLayout, useStore } from '../../state/store';
import { AddDark, LinkButton, ValueEditor } from './ColorsView';
import { openPicture } from './PictureTools';
import { FileArt, KIND, Matches, SearchBar, StockArt, StockSwatch } from './ResourceSearchPanel';

const NO_FILES: FileInfo[] = [];
const KINDS: StockKind[] = ['color', 'size', 'picture'];
const STATES: StockState[] = ['all', 'in', 'out', 'gone'];

// ---------- the row that is open ----------

/** Names of other resources of the app, each one a way to them. */
function Names({ app, names }: { app: string; names: string[] }) {
  return names.slice(0, 8).map((name, i) => (
    <span key={name}>
      {i > 0 && ', '}
      <button className="rb-ref" onClick={() => lookUp(app, name)} title="Look it up">
        {name}
      </button>
      {i === 7 && names.length > 8 && ` and ${names.length - 8} more`}
    </span>
  ));
}

/** What the app says about a row; read when it is opened. */
function useDetails(row: StockRow, stamp: number): StockDetails | null {
  const [details, setDetails] = useState<{ id: string; data: StockDetails } | null>(null);
  useEffect(() => {
    let live = true;
    if (!row.gone)
      api
        .stockDetails(row.app, row.kind, row.name)
        .then((data) => live && setDetails({ id: row.id, data }))
        .catch(() => live && setDetails({ id: row.id, data: { picture: null, uses: [] } }));
    return () => {
      live = false;
    };
  }, [row.id, stamp]);
  return details?.id === row.id ? details.data : null;
}

function ColorSide({ row, theme, edits }: { row: StockRow; theme: ThemeSide; edits: ColorEdits }) {
  const apart = useColors((s) => s.apart);
  const own = themeColor(row, theme);
  if (!own && isList(row)) return <p className="rb-now faint">Themes set plain colours, and this one switches between several{row.light?.states?.length ? '. Change those instead:' : " that the app's own style decides."}</p>;
  if (!own)
    return (
      <div className="rb-now">
        <button className="btn btn-sm btn-primary" onClick={() => void addColors([row])} title="Starts with the values HyperOS has now, light and dark">
          <Plus /> Change this colour
        </button>
      </div>
    );
  const light = valueOf(own, 'light', edits);
  const night = nightOf(own, edits);
  return (
    <div className="rb-now">
      {light !== undefined ? <ValueEditor row={own} mode="light" value={light} /> : <span className="faint">Dark mode only</span>}
      <LinkButton row={own} light={light} night={night} linked={isLinked(own, edits, apart)} />
      {night !== undefined ? <ValueEditor row={own} mode="night" value={night} /> : <AddDark row={own} />}
    </div>
  );
}

function SizeSide({ row, theme }: { row: StockRow; theme: ThemeSide }) {
  const own = themeSize(row, theme);
  const now = own?.light ?? own?.night;
  const [text, setText] = useState(now ?? row.size ?? '');
  useEffect(() => setText(now ?? row.size ?? ''), [row.id, now]);
  const next = parseSize(text, unitOf(row.size));
  const start = () => void (row.size && addSizes([row]));
  if (!now)
    return (
      <div className="rb-now">
        <button className="btn btn-sm btn-primary" onClick={start} disabled={!row.size}>
          <Plus /> Change this size
        </button>
      </div>
    );
  const save = () => next && next !== now && void setSize(row, next);
  return (
    <div className="rb-now">
      <input className="input" style={{ width: 110 }} value={text} aria-label={`Size of ${row.name}`} aria-invalid={!next} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} onBlur={() => (next ? save() : setText(now))} />
      {!next && <span className="faint">A number with dp, sp or px</span>}
      {own?.light && own.night && own.light !== own.night && <span className="faint">{own.night} in dark mode; a new value goes to both</span>}
    </div>
  );
}

function PictureSide({ row, theme }: { row: StockRow; theme: ThemeSide }) {
  const { light, night } = themePictures(row, theme);
  const drawn = row.picture?.kind === 'drawn' || row.picture?.kind === 'plain';
  const choose = async () => {
    const path = await pickPicture(`Picture for ${row.name}`);
    if (path) await ownPicture(row, path);
  };
  const main = light ?? night;
  return (
    <div className="rb-now">
      {main && (
        <span className="rb-pair">
          {(['light', 'night'] as Mode[]).map((mode) => {
            const file = mode === 'light' ? light : night;
            return (
              <button key={mode} className={`rb-arts ${mode === 'night' ? 'is-dark' : ''}`} disabled={!file} onClick={() => file && A.openFile(file.path)} title={file ? `${mode === 'light' ? 'Light' : 'Dark'} mode: open ${fileName(file.path)}` : `Nothing for ${mode === 'light' ? 'light' : 'dark'} mode: the phone shows its own`}>
                {file ? <FileArt file={file} /> : <em>–</em>}
              </button>
            );
          })}
        </span>
      )}
      {!row.gone && (
        <>
          <button className={`btn btn-sm ${main ? '' : 'btn-primary'}`} onClick={() => void choose()} title="Fitted to the size HyperOS shows it at, for light and dark mode">
            <ImagePlus /> {main ? 'Replace…' : 'Use your picture…'}
          </button>
          <button className="btn btn-sm" onClick={() => void takePictures([row])} title={drawn ? 'HyperOS draws this one. Icons drawn as lines become a picture; anything it puts together from others cannot be copied.' : 'Copy the picture of HyperOS into the theme, to change it there'}>
            <Copy /> {main ? "Copy HyperOS's again" : "Copy HyperOS's"}
          </button>
        </>
      )}
    </div>
  );
}

const USED: Record<string, string> = { layout: 'Layouts', style: 'Styles', drawable: 'Drawings', color: 'Colours', xml: 'Screens', anim: 'Animations', menu: 'Menus' };

function Uses({ details }: { details: StockDetails }) {
  const [all, setAll] = useState(false);
  const { uses } = details;
  if (!uses.length)
    return (
      <p className="cv-note">
        <Info />
        <span>No layout or style names it. The app's code may still use it, or nothing does.</span>
      </p>
    );
  const kinds = [...new Set(uses.map((u) => u.kind))];
  const shown = all ? uses.length : 8;
  let left = shown;
  return (
    <div className="rb-uses">
      {kinds.map((kind) => {
        const mine = uses.filter((u) => u.kind === kind);
        const part = mine.slice(0, left);
        left -= part.length;
        return part.length ? (
          <p key={kind}>
            <span className="faint">{USED[kind] ?? kind}</span>
            {part.map((u) => (
              <code key={u.name} title={u.via ? `Through ${u.via}` : 'Named there directly'}>
                {u.name}
              </code>
            ))}
          </p>
        ) : null;
      })}
      {uses.length > 8 && (
        <button className="btn btn-sm btn-ghost" onClick={() => setAll(!all)}>
          {all ? 'Fewer' : `${uses.length - 8} more places`}
        </button>
      )}
    </div>
  );
}

function PickedRow({ row, app, theme, edits }: { row: StockRow; app: StockApp; theme: ThemeSide; edits: ColorEdits }) {
  const details = useDetails(row, app.stamp);
  const phoneOpen = useStore((s) => s.layout.phone);
  const own = inTheme(row, theme);
  const picture = details?.picture;
  const show = (w: StockRow['where'][number]) => {
    if (w.pic) return openPicture(w.pic);
    showSpot(w.surface, w.spot);
    if (!phoneOpen) updateLayout({ phone: true });
  };
  const states = [...new Set([row.light, row.night].flatMap((s) => s?.states ?? []))];
  const from = row.light?.from;
  return (
    <section className="cv-card rb-card" aria-label="Picked resource">
      <div className="cv-card-head">
        <span className="grow" style={{ minWidth: 0 }}>
          <strong className="ellipsis">{row.where.length ? [...new Set(row.where.map((w) => w.label))].join(', ') : prettyName(row.name)}</strong>
          <span className="faint ellipsis selectable">
            {areaOf(row.part)} · <code>{row.name}</code>
            {row.dark && (
              <>
                {' '}
                · dark mode <code>{row.dark}</code>
              </>
            )}
            {picture && row.kind === 'picture' && ` · ${picture.width && picture.height ? `${picture.width} × ${picture.height}, ` : ''}${picture.format}`}
          </span>
        </span>
        {own && (
          <button className="btn btn-sm" onClick={() => void removeRows([row])} title="Take it out of the theme, so HyperOS's own shows again">
            <Trash2 /> Remove from the theme
          </button>
        )}
        <button className="tb-icon" onClick={() => useBrowser.setState({ picked: null })} aria-label="Close" title="Close">
          <X />
        </button>
      </div>
      <div className="rb-compare">
        {!row.gone && (
          <>
            <div>
              <span className="mi-label">HyperOS</span>
              <div className="rb-now">
                {row.kind === 'color' && (
                  <>
                    <StockSwatch shade={row.light} mode="light" />
                    <StockSwatch shade={row.night ?? row.light} mode="night" />
                  </>
                )}
                {row.kind === 'size' && <code>{row.size}</code>}
                {row.kind === 'picture' && (
                  <span className="rb-pair">
                    <span className="rb-arts" title="Light mode">
                      <StockArt row={row} mode="light" stamp={app.stamp} />
                    </span>
                    <span className="rb-arts is-dark" title="Dark mode">
                      <StockArt row={row} mode="night" stamp={app.stamp} />
                    </span>
                  </span>
                )}
              </div>
            </div>
            <ArrowRight className="rb-arrow" />
          </>
        )}
        <div className="grow">
          <span className="mi-label">Your theme</span>
          {row.kind === 'color' ? <ColorSide row={row} theme={theme} edits={edits} /> : row.kind === 'size' ? <SizeSide row={row} theme={theme} /> : <PictureSide row={row} theme={theme} />}
        </div>
      </div>
      {row.gone && (
        <p className="cv-note is-warn">
          <TriangleAlert />
          <span>
            {app.info.name} {app.info.version} has no {KIND[row.kind].one} with this name, so it changes nothing there. It may be for another version of HyperOS.
          </span>
        </p>
      )}
      {row.where.length > 0 && (
        <p className="cv-note">
          <Smartphone />
          <span className="rb-where">
            {row.where.map((w) => (
              <button key={`${w.surface}${w.label}`} className="chip" onClick={() => show(w)} title={w.pic ? 'Open it on the phone, in the screen editor' : 'Show it on the phone preview'}>
                {surfaceLabel(w.surface)}: {w.label}
              </button>
            ))}
          </span>
        </p>
      )}
      {(from || states.length > 0) && (
        <p className="cv-note">
          <Info />
          <span>
            {from ? (
              <>
                Takes its value from <Names app={row.app} names={[from]} />, unless the theme sets it.
              </>
            ) : (
              <>
                Switches with the state of what it paints, between <Names app={row.app} names={states} />.
              </>
            )}
          </span>
        </p>
      )}
      {!!picture?.parts.length && (
        <p className="cv-note">
          <FileImage />
          <span>
            Put together from <Names app={row.app} names={picture.parts} />.
          </span>
        </p>
      )}
      {!row.gone &&
        (details ? (
          <Uses details={details} />
        ) : (
          <p className="cv-note faint">
            <Loader2 className="spin" /> Looking where it is used…
          </p>
        ))}
    </section>
  );
}

// ---------- adding apps ----------

/** Android's own packages first: most themes are about them. */
const PHONE_APPS = Object.keys(AREA).flatMap((part) => [{ pkg: packageOf(part), label: AREA[part] }, ...(part === 'com.miui.home' ? [{ pkg: GLOBAL_LAUNCHER, label: 'Home screen (POCO, global)' }] : [])]);

function FromPhone() {
  const { apps, reading } = useBrowser();
  const ready = useStore((s) => s.adb?.devices.some((d) => d.serial === s.selectedSerial && d.state === 'device'));
  const [name, setName] = useState('');
  const known = new Set(apps.map((a) => a.info.package));
  const valid = /^[a-zA-Z]\w*(\.\w+)*$/.test(name.trim());
  return (
    <section className="cv-card" aria-label="Apps of the phone">
      <div className="cv-card-head">
        <span className="grow">
          <strong>From the connected phone</strong>
          <span className="faint">Copies the app file to this computer to read it. Nothing on the phone changes.</span>
        </span>
        <button className="tb-icon" onClick={() => useBrowser.setState({ phone: false })} aria-label="Close" title="Close">
          <X />
        </button>
      </div>
      {ready ? (
        <>
          <div className="chips" style={{ marginTop: 10 }}>
            {PHONE_APPS.map((a) => (
              <button key={a.pkg} className="chip" title={a.pkg} disabled={!!reading} aria-pressed={known.has(a.pkg)} onClick={() => void addFromPhone(a.pkg)}>
                {a.label}
              </button>
            ))}
          </div>
          <form
            className="rb-now"
            style={{ marginTop: 10 }}
            onSubmit={(e) => {
              e.preventDefault();
              if (valid) void addFromPhone(name.trim()).then((ok) => ok && setName(''));
            }}
          >
            <input className="input" style={{ width: 260 }} placeholder="Another package, such as com.miui.player" value={name} onChange={(e) => setName(e.target.value)} aria-label="Package name" />
            <button className="btn btn-sm" disabled={!valid || !!reading}>
              Read it
            </button>
            {reading && (
              <button type="button" className="btn btn-sm" onClick={() => void A.cancelOperations()}>
                Cancel
              </button>
            )}
          </form>
        </>
      ) : (
        <p className="cv-note">
          <Smartphone />
          <span className="grow">No phone is connected.</span>
          <button className="btn btn-sm" onClick={() => A.goTo('phone')}>
            Connect a phone
          </button>
        </p>
      )}
    </section>
  );
}

function Choose({ found }: { found: StockFound[] }) {
  const [on, setOn] = useState(() => new Set(found.filter((f) => partOf(f.package) in AREA).map((f) => f.path)));
  const flip = (path: string) => setOn((s) => new Set(s.has(path) ? [...s].filter((p) => p !== path) : [...s, path]));
  return (
    <section className="cv-card" aria-label="Apps in the folder">
      <div className="cv-card-head">
        <span className="grow">
          <strong>{plural(found.length, 'app')} in this folder</strong>
          <span className="faint">Those that themes change are ticked.</span>
        </span>
        <button className="btn btn-sm btn-primary" disabled={!on.size} onClick={() => void addApps(found.filter((f) => on.has(f.path)).map((f) => f.path))}>
          Open {on.size || ''}
        </button>
        <button className="btn btn-sm" onClick={() => useBrowser.setState({ found: null })}>
          Cancel
        </button>
      </div>
      <div className="rb-found">
        {found.map((f) => (
          <label key={f.path} title={f.path}>
            <input type="checkbox" checked={on.has(f.path)} onChange={() => flip(f.path)} />
            <span className="ellipsis">{AREA[partOf(f.package)] ?? f.file}</span>
            <span className="faint ellipsis mono">{f.package}</span>
            <span className="faint">{f.bytes ? formatBytes(f.bytes) : ''}</span>
          </label>
        ))}
      </div>
    </section>
  );
}

function Missing() {
  const missing = useBrowser((s) => s.missing);
  return missing.map((m) => (
    <div key={m.path} className="banner banner-warn" style={{ marginBottom: 12 }}>
      <TriangleAlert />
      <span className="grow" style={{ minWidth: 0 }}>
        <code>{m.path}</code> could not be opened again. {m.error}
      </span>
      <span className="actions">
        <button className="btn btn-sm" onClick={() => void addApps([m.path])}>
          Try again
        </button>
        <button className="btn btn-sm" onClick={() => forgetMissing(m.path)}>
          Forget it
        </button>
      </span>
    </div>
  ));
}

const Reading = ({ what }: { what: string }) => (
  <span className="muted rb-reading">
    <Loader2 className="spin" /> Reading {fileName(what.replace(/\\/g, '/'))}…
  </span>
);

function Empty() {
  const { reading, phone, found } = useBrowser();
  return (
    <div className="center-body">
      {phone && <FromPhone />}
      {found && <Choose found={found} />}
      <div className="view">
        <div className="view-pad">
          <Missing />
          <div className="empty rb-empty">
            <PackageOpen />
            <h3>Look inside the phone's own apps</h3>
            <p>
              A theme changes an app by naming its colours, sizes and pictures. Add an app of your phone, such as Settings or System UI, to see every name it has, what it looks like without a theme and where it shows. Then take it into the theme with one click.
            </p>
            {reading ? (
              <Reading what={reading} />
            ) : (
              <>
                <div className="empty-actions">
                  <button className="btn btn-primary" onClick={() => void addAppFiles()}>
                    <Plus /> App file (.apk)…
                  </button>
                  <button className="btn" onClick={() => void addAppFolder()}>
                    <FolderOpen /> Unpacked folder…
                  </button>
                  <button className="btn" onClick={() => useBrowser.setState({ phone: true })}>
                    <Smartphone /> From the connected phone…
                  </button>
                </div>
                <p className="faint">Your files are only read. No apps come with this editor, because they belong to Xiaomi.</p>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------- the page ----------

function AppLine({ app }: { app: StockApp }) {
  const { info } = app;
  return (
    <div className="rb-app">
      <span className="ellipsis">
        <strong>{info.name}</strong> <span className="faint">{info.version}</span> <code className="faint">{info.package}</code>
      </span>
      <span className="faint ellipsis" title={info.path}>
        {info.kept ? 'Copy read from the phone' : info.path}
      </span>
      <button className="btn btn-sm btn-ghost" onClick={() => void removeApp(app)} title={info.kept ? 'Close it and delete the copy read from the phone' : 'Close it. The file stays where it is.'}>
        <X /> Close app
      </button>
    </div>
  );
}

export function ResourceBrowserView() {
  useEffect(() => void reopenApps(), []);
  const { rows: colors, edits, error } = useThemeColors();
  const dimens = useColors((s) => s.dimens);
  const files = useStore((s) => s.project?.files) ?? NO_FILES;
  const { apps, app, kind, surface, state, picked, phone, found: folder, reading, query: typed } = useBrowser();
  const query = useDeferredValue(typed);
  const parts = useMemo(() => new Set(apps.map((a) => partOf(a.info.package))), [apps]);
  const theme = useMemo(() => themeSide(colors, dimens, files, parts), [colors, dimens, files, parts]);
  const shown = useMemo(() => (app ? apps.filter((a) => a.info.package === app) : apps), [apps, app]);
  const rows = useMemo(() => allRows(shown, theme), [shown, theme]);
  const matches = useMemo(() => {
    const names = new Map(apps.map((a) => [a.info.package, a.info.name]));
    const find = (kind: StockKind, state: StockState) => findRows(rows, { query, kind, surface, state }, theme, (pkg) => names.get(pkg) ?? pkg);
    const by = Object.fromEntries(STATES.map((s) => [s, find(kind, s)])) as Record<StockState, StockRow[]>;
    return {
      found: by[state],
      states: Object.fromEntries(STATES.map((s) => [s, by[s].length])) as Record<StockState, number>,
      counts: Object.fromEntries(KINDS.map((k) => [k, k === kind ? by.all.length : find(k, 'all').length])) as Record<StockKind, number>,
    };
  }, [rows, theme, query, kind, surface, state, apps]);

  if (!apps.length) return <Empty />;
  const open = picked ? rows.find((r) => r.id === picked) : undefined;
  const openApp = open && apps.find((a) => a.info.package === open.app);
  const panel = { apps, theme, edits, ...matches };
  return (
    <div className="center-body">
      <SearchBar {...panel} />
      {phone && <FromPhone />}
      {folder && <Choose found={folder} />}
      {open && openApp && <PickedRow key={open.id} row={open} app={openApp} theme={theme} edits={edits} />}
      <Matches
        {...panel}
        notes={
          <>
            {error && <div className="banner banner-err">{error}</div>}
            <Missing />
            {reading && <Reading what={reading} />}
            {app && shown.map((a) => <AppLine key={a.info.package} app={a} />)}
          </>
        }
      />
    </div>
  );
}
