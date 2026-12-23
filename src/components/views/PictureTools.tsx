// The part of the screen editor that is about pictures: what an icon or an app
// looks like in the theme, one click to replace it, and a gallery of every
// picture a screen can have, so nobody needs to know a file name.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, FolderOpen, Images, Plus, Search, Trash2, Wand2 } from 'lucide-react';
import { KNOWN_APPS, knownApp, type KnownApp } from '../../lib/appCatalog';
import { plural } from '../../lib/format';
import { fileName } from '../../lib/paths';
import { artLookup, PICTURES, pictureGroups, pictureItem, versionName, type ArtLookup, type PictureItem, type PictureVersion } from '../../lib/pictureCatalog';
import type { SurfaceId } from '../../lib/surfacePreview';
import type { FileInfo } from '../../lib/types';
import * as A from '../../state/actions';
import { useColors } from '../../state/colors';
import { pickPicture, pickPictures, useLooks } from '../../state/looks';
import { ICONS, importPictures, itemInTheme, recolorItems, removeAppIcon, removeItemPicture, setAppIcon, setItemPicture } from '../../state/pictures';
import { promptDialog, useStore } from '../../state/store';
import { openContextMenu } from '../common/Menu';
import { openIconMaker, setOfGroup } from './IconMaker';
import { AppArt, ItemArt } from './pictureArt';

const NONE: FileInfo[] = [];

export function Section({ title, extra, children }: { title: string; extra?: ReactNode; children: ReactNode }) {
  return (
    <section className="mi-section">
      <div className="pt-title">
        <div className="mi-label">{title}</div>
        {extra}
      </div>
      {children}
    </section>
  );
}

/** A colour button that reports once, when the choice is made: every report writes files. */
function ColorPick({ label, title, onPick }: { label: string; title: string; onPick: (color: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const latest = useRef(onPick);
  latest.current = onPick;
  useEffect(() => {
    const el = ref.current;
    const change = () => el && latest.current(el.value);
    el?.addEventListener('change', change);
    return () => el?.removeEventListener('change', change);
  }, []);
  return (
    <label className="btn btn-sm pt-color" title={title}>
      <i />
      {label}
      <input ref={ref} type="color" defaultValue="#ff9f43" aria-label={title} />
    </label>
  );
}

const isShape = (item: PictureItem) => item.versions.every((v) => v.make === 'shape');
const comesInTwo = (item: PictureItem) => item.versions.some((v) => v.make === 'white') && item.versions.some((v) => v.make === 'black');

// ---------- one icon ----------

function VersionRow({ item, version, art, light }: { item: PictureItem; version: PictureVersion; art: ArtLookup; light: boolean }) {
  const files = useStore((s) => s.project?.files) ?? NONE;
  const own = itemInTheme(files, item, version);
  const replace = async () => {
    const path = await pickPicture(`${item.label}: ${version.label}`);
    if (path) await setItemPicture(item, { path }, version);
  };
  return (
    <button
      className="pt-version"
      title={versionName(version, 'light')}
      onClick={(e) =>
        openContextMenu(e, [
          { label: own.length ? 'Replace this one…' : 'Use a picture for this one…', onSelect: () => void replace() },
          { label: 'Edit it', disabled: !own.length, onSelect: () => own[0] && A.openFile(own[0].path) },
          'separator',
          { label: 'Remove this one', disabled: !own.length, onSelect: () => void removeItemPicture(item, version) },
        ])
      }
    >
      <span className={`pt-art ${light ? 'is-light' : ''}`}>
        <ItemArt item={item} file={art.item(item.id, light, version)} ink={light ? '#1b1c20' : '#ffffff'} />
      </span>
      <span className={own.length ? '' : 'faint'}>{version.label}</span>
    </button>
  );
}

function ItemSection({ item, art }: { item: PictureItem; art: ArtLookup }) {
  const files = useStore((s) => s.project?.files) ?? NONE;
  const [each, setEach] = useState(false);
  const own = itemInTheme(files, item);
  const shape = isShape(item);
  const light = (v: PictureVersion) => v.make === 'black' || v.make === 'ink';
  const choose = async () => {
    const path = await pickPicture(`Picture for ${item.label}`);
    if (path) await setItemPicture(item, { path });
  };
  return (
    <Section title={item.group === 'Tile icons' ? `Icon: ${item.label}` : 'Picture'}>
      <div className="pt-now">
        <span className="pt-art">
          <ItemArt item={item} file={art.item(item.id)} />
        </span>
        {comesInTwo(item) && (
          <span className="pt-art is-light">
            <ItemArt item={item} file={art.item(item.id, true)} ink="#1b1c20" />
          </span>
        )}
        {!own.length && <span className="faint">HyperOS's own, drawn from memory here</span>}
      </div>
      <div className="se-btns">
        <button className="btn btn-sm btn-primary" onClick={() => void choose()}>
          {own.length ? 'Replace…' : 'Use a picture…'}
        </button>
        <button className="btn btn-sm" onClick={() => openIconMaker({ only: { item } })} title="Draw it here: pick a plate, colours and the line of the symbol">
          <Wand2 /> Draw…
        </button>
        {own.length > 0 && !shape && <ColorPick label="Colour" title="Paint this icon in one colour" onPick={(color) => void recolorItems([item], color, item.label)} />}
        {own.length > 0 && (
          <button className="btn btn-sm" onClick={() => void removeItemPicture(item)} title="Take it out in light and dark mode, so HyperOS's own shows again">
            <Trash2 /> Remove
          </button>
        )}
      </div>
      <p className="se-note">
        {shape
          ? 'HyperOS paints this in its own colours, so use a one-colour shape on a see-through background.'
          : item.versions.length > 1
            ? `One picture is enough: the ${item.versions.length} files the phone reads (${[...new Set(item.versions.map((v) => v.label.split(', ').pop()!.toLowerCase()))].slice(0, 3).join(', ')}…) are made from it.`
            : 'Any picture works; it is fitted to the size the phone wants.'}
      </p>
      {item.versions.length > 1 && (
        <>
          <button className="pt-more" aria-expanded={each} onClick={() => setEach(!each)}>
            <ChevronRight /> Each file on its own <span className="faint">{item.versions.length}</span>
          </button>
          {each && (
            <div className="pt-versions">
              {item.versions.map((v) => (
                <VersionRow key={v.name} item={item} version={v} art={art} light={light(v)} />
              ))}
            </div>
          )}
        </>
      )}
    </Section>
  );
}

// ---------- one app ----------

/** An app by one of its packages. Apps nobody has listed are named after theirs. */
export function appOf(pkg: string): KnownApp {
  const known = knownApp(pkg);
  if (known) return known;
  const last = pkg.split('.').pop() ?? pkg;
  return { label: last.charAt(0).toUpperCase() + last.slice(1), glyph: 'layout-grid', color: '#8c93b0', packages: [pkg], group: 'Everyday' };
}

function AppSection({ app, art }: { app: KnownApp; art: ArtLookup }) {
  const file = art.app(app.packages);
  const choose = async () => {
    const path = await pickPicture(`Icon for ${app.label}`);
    if (path) await setAppIcon(app.packages, app.label, { path });
  };
  return (
    <Section title="App icon">
      <div className="pt-now">
        <span className="pt-art is-app">
          <AppArt app={app} file={file} plate={art.item('icon-pattern')} />
        </span>
        {!file && <span className="faint">{art.item('icon-pattern') ? "The app's own icon on the theme's plate" : "The app's own icon"}, drawn from memory here</span>}
      </div>
      <div className="se-btns">
        <button className="btn btn-sm btn-primary" onClick={() => void choose()}>
          {file ? 'Replace…' : 'Use a picture…'}
        </button>
        <button className="btn btn-sm" onClick={() => openIconMaker({ only: { app } })} title="Draw it here: pick a plate, colours and the line of the symbol">
          <Wand2 /> Draw…
        </button>
        {file && (
          <button className="btn btn-sm" onClick={() => A.openFile(file.path)}>
            Open
          </button>
        )}
        {file && (
          <button className="btn btn-sm" onClick={() => void removeAppIcon(app.packages, app.label)}>
            <Trash2 /> Remove
          </button>
        )}
      </div>
      <p className="se-note">Drawn icons are fitted with the usual space around them; photos are cut to the shape of HyperOS's icons.</p>
      <p className="se-note pt-files">{app.packages.map((p) => `${p}.png`).join(', ')}</p>
    </Section>
  );
}

/** The picked picture: an icon of the phone, or an app. */
export function PicSection({ pic, art }: { pic: string; art: ArtLookup }) {
  if (pic.startsWith('app:')) return <AppSection app={appOf(pic.slice(4))} art={art} />;
  const item = pictureItem(pic);
  return item ? <ItemSection item={item} art={art} /> : null;
}

export const picLabel = (pic: string) => (pic.startsWith('app:') ? appOf(pic.slice(4)).label : (pictureItem(pic)?.label ?? 'Picture'));

// ---------- the gallery ----------

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

async function addMany(items: PictureItem[], apps: KnownApp[]) {
  const picked = await pickPictures('Add pictures (each goes where its name says)');
  if (picked.length) await importPictures(picked, items, apps);
}

function Tile({ label, own, app = false, title, onClick, children }: { label: string; own: boolean; app?: boolean; title?: string; onClick: () => void; children: ReactNode }) {
  return (
    <button className={`pt-tile ${own ? 'is-own' : ''}`} onClick={onClick} title={title ?? label}>
      <span className={`pt-art ${app ? 'is-app' : ''}`}>{children}</span>
      <span className="ellipsis">{label}</span>
    </button>
  );
}

const NAME_HINT = 'Each picture goes where its name says: “Wi-Fi.png”, “Camera.png”, or the phone\'s own file name';

/** Every icon and small picture of a screen. */
export function Gallery({ surface, art, onPick }: { surface: SurfaceId; art: ArtLookup; onPick: (pic: string) => void }) {
  const [query, setQuery] = useState('');
  const groups = useMemo(() => pictureGroups(surface), [surface]);
  const q = plain(query);
  const items = groups.flatMap((g) => g.items);
  if (!items.length) return null;
  const shown = groups.map((g) => ({ ...g, items: g.items.filter((i) => !q || plain(i.label).includes(q)) })).filter((g) => g.items.length);
  const sets = [...new Set(items.map(setOfGroup).filter((s) => s !== undefined))];
  return (
    <Section title="Icons and pictures">
      <div className="se-btns">
        <button className="btn btn-sm" onClick={() => void addMany(PICTURES, KNOWN_APPS)} title={NAME_HINT}>
          <Images /> Add pictures…
        </button>
        {sets.length > 0 && (
          <button className="btn btn-sm" onClick={() => openIconMaker({ sets })} title="Draw all of these in one look">
            <Wand2 /> Draw a set…
          </button>
        )}
      </div>
      {items.length > 24 && <SearchBox value={query} onChange={setQuery} placeholder="Find a picture" />}
      {shown.map((g) => {
        const own = g.items.filter((i) => art.item(i.id));
        return (
          <div className="pt-group" key={g.title}>
            <div className="pt-group-head">
              <span className="grow">{g.title}</span>
              {own.length > 1 && own.some((i) => !isShape(i)) && <ColorPick label="Colour" title={`Paint all icons of “${g.title}” in one colour`} onPick={(color) => void recolorItems(own, color, g.title)} />}
            </div>
            <div className="pt-grid">
              {g.items.map((i) => (
                <Tile key={i.id} label={i.label} own={!!art.item(i.id)} onClick={() => onPick(i.id)}>
                  <ItemArt item={i} file={art.item(i.id)} />
                </Tile>
              ))}
            </div>
          </div>
        );
      })}
      <p className="se-note">Dimmed ones are HyperOS's own. Drop a picture on anything on the phone to use it there.</p>
    </Section>
  );
}

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="search pt-search">
      <Search />
      <input className="input" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
    </div>
  );
}

const APP_GROUPS = [...new Set(KNOWN_APPS.map((a) => a.group))];

/** Icons in the theme for apps that are not in the list, by package. */
function useOtherApps(files: FileInfo[]): KnownApp[] {
  return useMemo(() => {
    const names = new Map<string, string>();
    for (const f of files) {
      if (f.component !== ICONS || f.kind !== 'image') continue;
      const stem = fileName(f.path).replace(/\.\w+$/, '');
      if (/^[a-z]\w*(\.\w+)+$/i.test(stem) && !knownApp(stem)) names.set(stem.toLowerCase(), stem);
    }
    return [...names.values()].map(appOf).sort((a, b) => a.label.localeCompare(b.label));
  }, [files]);
}

/** The icons of all apps, whether the theme has them yet or not. */
export function AppGallery({ onPick, wide = false }: { onPick: (pic: string) => void; wide?: boolean }) {
  const files = useStore((s) => s.project?.files) ?? NONE;
  const art = useMemo(() => artLookup(files, 'light'), [files]);
  const [query, setQuery] = useState('');
  const [all, setAll] = useState(wide);
  const others = useOtherApps(files);
  const q = plain(query);
  const match = (a: KnownApp) => !q || plain(a.label).includes(q) || a.packages.some((p) => p.toLowerCase().includes(query.trim().toLowerCase()));
  const done = KNOWN_APPS.filter((a) => art.app(a.packages)).length;
  const groups = [...APP_GROUPS.map((title) => ({ title: title as string, apps: KNOWN_APPS.filter((a) => a.group === title && match(a)) })), { title: 'Other apps in this theme', apps: others.filter(match) }].filter((g) => g.apps.length);
  const visible = all || q ? groups : groups.slice(0, 1);
  const byPackage = async () => {
    const name = await promptDialog({
      title: 'Icon for another app',
      label: 'Package name of the app',
      initial: '',
      message: 'It is in the address of the app on the Play Store, after “id=”: com.example.app',
      confirmLabel: 'Next',
      validate: (v) => (/^[a-z]\w*(\.\w+)+$/i.test(v.trim()) ? null : 'A package name looks like com.example.app'),
    });
    if (name) onPick(`app:${name.trim()}`);
  };
  return (
    <Section title="App icons" extra={<span className="faint">{done} of {KNOWN_APPS.length}</span>}>
      <div className="se-btns">
        <button className="btn btn-sm btn-primary" onClick={() => openIconMaker({ sets: ['apps'] })} title={`Draw ${plural(KNOWN_APPS.length, 'icon')} in one look`}>
          <Wand2 /> Draw a set…
        </button>
        <button className="btn btn-sm" onClick={() => void addMany(PICTURES, KNOWN_APPS)} title={NAME_HINT}>
          <Images /> Add pictures…
        </button>
        <button className="btn btn-sm" onClick={() => void byPackage()} title="An app that is not in the list">
          <Plus /> Another app…
        </button>
      </div>
      <SearchBox value={query} onChange={setQuery} placeholder="Find an app" />
      {visible.map((g) => (
        <div className="pt-group" key={g.title}>
          <div className="pt-group-head">
            <span className="grow">{g.title}</span>
          </div>
          <div className="pt-grid">
            {g.apps.map((a) => (
              <Tile key={a.packages[0]} app label={a.label} own={!!art.app(a.packages)} title={a.packages[0]} onClick={() => onPick(`app:${a.packages[0]}`)}>
                <AppArt app={a} file={art.app(a.packages)} />
              </Tile>
            ))}
          </div>
        </div>
      ))}
      {!all && !q && groups.length > 1 && (
        <button className="btn btn-sm btn-ghost" onClick={() => setAll(true)}>
          <FolderOpen /> Show all {KNOWN_APPS.length + others.length} apps
        </button>
      )}
      {q && !groups.length && <p className="se-note">No app has that name here. “Another app…” takes any package name.</p>}
    </Section>
  );
}

/** Show a picture in the screen editor, on the screen it is on. */
export function openPicture(pic: string) {
  useColors.setState({ surface: pictureItem(pic)?.surface ?? 'home', spot: null, row: null });
  useLooks.setState({ tile: null, pic, within: null });
  A.goTo('design', 'screens');
}

/** Pictures dropped on the phone or the panel go through here too: one onto a place, several by name. */
export const importByName = (paths: string[]) => importPictures(paths, PICTURES, KNOWN_APPS);
