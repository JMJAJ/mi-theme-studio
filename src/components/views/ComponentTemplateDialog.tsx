// "New part": a lock screen, home clock or always-on display from a ready-made
// layout, or colour files for apps. What is made here is an ordinary part of
// the theme from then on.
import { useMemo, useState } from 'react';
import { Clock, FilePlus2, Lock, Loader2, MoonStar, Package, Plus, X } from 'lucide-react';
import { ACCENTS, firstScheme, partColors, schemeOf, unlike, type Scheme } from '../../lib/colorScheme';
import { cssColor, darkName } from '../../lib/colorTokens';
import { APP_GROUPS, APP_PARTS, badPart, layoutTemplates, pathsIn, type DrawnPart, type LayoutTemplate } from '../../lib/componentTemplates';
import { plural } from '../../lib/format';
import type { ClockRows } from '../../lib/lockStarters';
import { colorLookup } from '../../lib/surfacePreview';
import { goTo } from '../../state/actions';
import { useThemeColors } from '../../state/colors';
import { addAppParts, addLayout, PART_NAME, useNewPart, type NewPartTab } from '../../state/newPart';
import { useStore } from '../../state/store';
import { Modal } from '../common/Modal';
import { themeFontFile, usePackageFont } from '../common/themeFont';
import { useWallpaperPalette } from './IconMaker';
import { LockSketch, sketchWidth } from './LockMaker';
import { useMamlSelection } from './MamlPreview';
import { findWallpaper } from './PreviewView';

const TABS: { id: NewPartTab; label: string; hint: string; icon: typeof Clock }[] = [
  { id: 'lockscreen', label: PART_NAME.lockscreen, hint: 'Clock, date, weather, swipe to unlock', icon: Lock },
  { id: 'widgets', label: PART_NAME.widgets, hint: 'The big clock on the home screen', icon: Clock },
  { id: 'aod', label: PART_NAME.aod, hint: 'What shows with the screen off', icon: MoonStar },
  { id: 'apps', label: 'Apps and system', hint: 'Colours for Settings, Messages, Notes…', icon: Package },
];

export function ComponentTemplateHost() {
  const tab = useNewPart((s) => s.tab);
  const hasProject = useStore((s) => !!s.project);
  if (!tab || !hasProject) return null;
  const close = () => useNewPart.setState({ tab: null });
  const tabs = (
    <div className="np-tabs" role="tablist" aria-label="Kind of part">
      {TABS.map(({ id, label, hint, icon: Icon }) => (
        <button key={id} role="tab" aria-selected={tab === id} data-autofocus={tab === id || undefined} onClick={() => useNewPart.setState({ tab: id })}>
          <Icon />
          {label}
          <span className="faint">{hint}</span>
        </button>
      ))}
    </div>
  );
  return tab === 'apps' ? <AppTemplates tabs={tabs} onClose={close} /> : <LayoutTemplates key={tab} part={tab} tabs={tabs} onClose={close} />;
}

function Frame({ tabs, children, note, action, busy, disabled, onUse, onClose }: { tabs: React.ReactNode; children: React.ReactNode; note?: string; action: string; busy: boolean; disabled?: boolean; onUse: () => void; onClose: () => void }) {
  return (
    <Modal
      wide
      title="New part"
      icon={<FilePlus2 width={16} className="muted" />}
      onClose={onClose}
      footer={
        <>
          {note && <span className="muted" style={{ marginRight: 'auto', alignSelf: 'center' }}>{note}</span>}
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy || disabled} onClick={onUse}>
            {busy ? <Loader2 className="spin" /> : <Plus />} {action}
          </button>
        </>
      }
    >
      <div className="np">
        {tabs}
        <div className="np-main">{children}</div>
      </div>
    </Modal>
  );
}

// ---------- layouts ----------

function LayoutTemplates({ part, tabs, onClose }: { part: DrawnPart; tabs: React.ReactNode; onClose: () => void }) {
  const files = useStore((s) => s.project!.files);
  const font = usePackageFont(useMemo(() => themeFontFile(files), [files])).family ?? undefined;
  const [rows, setRows] = useState<ClockRows>(2);
  const templates = useMemo(() => layoutTemplates(part, rows), [part, rows]);
  const [id, setId] = useState(templates[0].id);
  const [busy, setBusy] = useState(false);
  const picked = templates.find((t) => t.id === id) ?? templates[0];
  const has = pathsIn(files.map((f) => f.path), picked.root).length;
  const name = PART_NAME[part].toLowerCase();
  const use = async (t: LayoutTemplate) => {
    setBusy(true);
    const layout = await addLayout(part, t);
    setBusy(false);
    if (!layout) return;
    onClose();
    useMamlSelection.setState({ path: layout, ord: null, extra: [] });
    goTo('design', part);
  };
  return (
    <Frame tabs={tabs} busy={busy} onUse={() => void use(picked)} onClose={onClose} action={has ? `Replace the ${name}` : `Add “${picked.label}”`} note={has ? `Takes the place of the one in this theme (${plural(has, 'file')}). Undo brings it back.` : undefined}>
      {part === 'widgets' && (
        <div className="np-row">
          <div className="segmented" role="group" aria-label="Size">
            {([2, 3] as const).map((r) => (
              <button key={r} aria-pressed={rows === r} onClick={() => setRows(r)}>
                4 × {r}
              </button>
            ))}
          </div>
          <span className="muted">{rows === 2 ? 'The size a theme’s clock usually has.' : 'One row higher. A theme can have a clock of each size.'}</span>
        </div>
      )}
      {part === 'aod' && <p className="muted">For phones with an always-on display. It is on all day, so these are mostly black, and the phone redraws them about once a minute.</p>}
      <div className={`lm-grid ${part === 'widgets' ? 'is-wide' : ''}`}>
        {templates.map((t) => (
          <button key={t.id} className="lm-card" aria-pressed={t === picked} onClick={() => setId(t.id)} onDoubleClick={() => !busy && void use(t)}>
            <LockSketch xml={t.xml} dir={`${t.root}!/`} width={sketchWidth(part)} font={font} />
            <strong>{t.label}</strong>
            <span className="faint">{t.hint}</span>
          </button>
        ))}
      </div>
    </Frame>
  );
}

// ---------- apps ----------

/** A list as the apps draw it, in one mode of a scheme. */
function Sample({ scheme, night }: { scheme: Scheme; night: boolean }) {
  const color = useMemo(() => {
    const by = new Map(partColors(scheme, 'app').map((c) => [night ? darkName(c.name) : c.name, night ? c.night : c.light]));
    return (name: string) => cssColor(by.get(night ? darkName(name) : name) ?? '#00000000');
  }, [scheme, night]);
  return (
    <div className="np-sample" style={{ background: night ? '#000' : '#f2f2f5', color: night ? '#fff' : '#000' }}>
      <b style={{ color: color('miuix_preference_category_text_color_light') }}>{night ? 'Dark mode' : 'Light mode'}</b>
      <div style={{ background: color('miuix_recyclerview_card_group_background_light') }}>
        <div className="np-line">
          Switch <i style={{ background: color('miuix_appcompat_sliding_button_bar_on_light') }} />
        </div>
        <div className="np-line">
          Value <span style={{ color: color('miuix_preference_right_text_color_normal_light') }}>Standard</span>
        </div>
        <div className="np-line" style={{ background: color('miuix_appcompat_list_item_bg_color_checked_light'), color: color('miuix_appcompat_list_text_color_checked_light') }}>Chosen</div>
      </div>
    </div>
  );
}

function AppTemplates({ tabs, onClose }: { tabs: React.ReactNode; onClose: () => void }) {
  const files = useStore((s) => s.project!.files);
  const { rows } = useThemeColors();
  const current = useMemo(() => schemeOf(colorLookup(rows)), [rows]);
  const fromWall = useWallpaperPalette(useMemo(() => findWallpaper(files, false), [files]));
  const accents = useMemo(() => {
    const own = unlike([...(current ? [current.light.accent] : []), ...fromWall]);
    return own.length ? own.slice(0, 8) : ACCENTS;
  }, [current, fromWall]);
  const [accent, setAccent] = useState<string | null>(null);
  const [filled, setFilled] = useState(true);
  const [ids, setIds] = useState<string[]>([]);
  const [own, setOwn] = useState<string[]>([]);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const shade = accent ?? accents[0];
  // The scheme the theme follows already goes on, cards and all.
  const scheme = useMemo(() => (current && shade === current.light.accent ? current : firstScheme(shade)), [current, shade]);
  const has = useMemo(() => {
    const paths = files.map((f) => f.path);
    return new Set([...APP_PARTS.map((p) => p.id), ...own].filter((id) => pathsIn(paths, id).length));
  }, [files, own]);
  const free = (list: string[]) => list.filter((id) => !has.has(id));
  const chosen = free(ids);
  const toggle = (list: string[], on: boolean) => setIds((now) => (on ? [...new Set([...now, ...free(list)])] : now.filter((id) => !list.includes(id))));
  const colors = useMemo(() => (filled ? chosen.flatMap((id) => partColors(scheme, id)) : []), [filled, chosen.join(), scheme]);
  const bare = filled ? chosen.filter((id) => !colors.some((c) => c.part === id)) : [];
  const problem = typed.trim() ? badPart(typed) : null;
  const taken = !!typed.trim() && !problem && pathsIn(files.map((f) => f.path), typed.trim()).length > 0;
  const add = () => {
    const id = typed.trim();
    if (!id || problem || taken) return;
    if (!APP_PARTS.some((p) => p.id === id)) setOwn((now) => [...new Set([...now, id])]);
    toggle([id], true);
    setTyped('');
  };
  const use = async () => {
    setBusy(true);
    const done = await addAppParts(chosen, colors);
    setBusy(false);
    if (done) onClose();
  };
  const chip = (id: string, label: string) => (
    <button key={id} className="chip" aria-pressed={ids.includes(id)} disabled={has.has(id)} title={has.has(id) ? `${id} is in this theme already. Its colours are under Colours.` : id} onClick={() => toggle([id], !ids.includes(id))}>
      {label}
    </button>
  );
  return (
    <Frame
      tabs={tabs}
      busy={busy}
      disabled={!chosen.length}
      onUse={() => void use()}
      onClose={onClose}
      action={chosen.length ? `Add ${plural(chosen.length, 'part')}` : 'Add parts'}
      note={bare.length ? `${bare.map((id) => APP_PARTS.find((p) => p.id === id)?.label ?? id).join(' and ')}: no colours known by name, so the files start empty.` : undefined}
    >
      <p className="muted">An app takes a theme’s colours from a part named after it, one file for light mode and one for dark. Greyed out ones are in this theme already.</p>
      {APP_GROUPS.map((g) => {
        const all = free(g.parts.map((p) => p.id));
        const every = all.length > 0 && all.every((id) => ids.includes(id));
        return (
          <div key={g.label} className="np-apps">
            <div className="crop-label">
              {g.label}
              {all.length > 1 && (
                <button className="btn-link" onClick={() => toggle(all, !every)}>
                  {every ? 'None' : 'All'}
                </button>
              )}
            </div>
            <div className="chips">{g.parts.map((p) => chip(p.id, p.label))}</div>
          </div>
        );
      })}
      <div className="np-apps">
        <div className="crop-label">Another app</div>
        <form
          className="np-row"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <input className="input" style={{ width: 260 }} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="com.example.app" aria-label="Package name" spellCheck={false} />
          <button className="btn btn-sm" disabled={!typed.trim() || !!problem || taken}>
            <Plus /> Add
          </button>
          {typed.trim() && (problem || taken) && <span className="muted">{problem ?? 'In this theme already'}</span>}
          {own.map((id) => (
            <button key={id} className="chip" aria-pressed onClick={() => (setOwn((now) => now.filter((x) => x !== id)), toggle([id], false))} title="Leave it out">
              {id} <X width={12} height={12} />
            </button>
          ))}
        </form>
      </div>
      <div className="np-apps">
        <div className="crop-label">Files start with</div>
        <div className="np-row">
          <div className="segmented" role="group" aria-label="Files start with">
            <button aria-pressed={filled} onClick={() => setFilled(true)}>
              Colours
            </button>
            <button aria-pressed={!filled} onClick={() => setFilled(false)}>
              Nothing
            </button>
          </div>
          {filled ? (
            <>
              {accents.map((c) => (
                <button key={c} className="cs-dot" style={{ background: c }} aria-pressed={shade === c} aria-label={`Accent ${c}`} title={current && c === current.light.accent ? 'The theme’s own accent' : c} onClick={() => setAccent(c)} />
              ))}
              <label className="cs-own">
                <span className="color-swatch">
                  <span style={{ background: shade }} />
                  <input type="color" value={shade} onChange={(e) => setAccent(e.target.value)} aria-label="Your own accent" />
                </span>
                your own
              </label>
            </>
          ) : (
            <span className="muted">Two valid files with a note on how colours go in them.</span>
          )}
        </div>
        {filled && (
          <div className="np-samples">
            <Sample scheme={scheme} night={false} />
            <Sample scheme={scheme} night />
          </div>
        )}
      </div>
    </Frame>
  );
}
