// Colours: every <color> a theme sets in its theme_values.xml files, light and
// dark value side by side. The phone panel shows the system screens they paint
// and updates while you edit; clicking something there opens its colour here.
// Nothing is written until Save, which is one undo step for all files.
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, EyeOff, Info, Link2, Loader2, Moon, Plus, RotateCcw, Save, Search, Smartphone, Sun, TriangleAlert, Unlink2, X } from 'lucide-react';
import { fileName } from '../../lib/paths';
import { plural } from '../../lib/format';
import {
  composeColor,
  countEdits,
  cssColor,
  darkRow,
  nightOf,
  palette,
  parseColor,
  prettyName,
  recolor,
  ROLE_LABEL,
  roleOf,
  sameColor,
  standing,
  suggestFor,
  valueOf,
  withEdit,
  withoutDark,
  type ColorEdits,
  type ColorRow,
  type Mode,
  type PaletteColor,
} from '../../lib/colorTokens';
import { SLOT_IDS, SLOTS, SURFACES, type SlotId } from '../../lib/surfacePreview';
import * as A from '../../state/actions';
import { changeColor, isLinked, toggleLink, useColors, useThemeColors, type ColorFilter } from '../../state/colors';
import { getState, setState, updateLayout, useStore } from '../../state/store';
import { SchemeSection } from './SchemeSection';
import { useSurfaceModel, type SurfaceModel } from './surfaceModel';

const AREA: Record<string, string> = {
  'framework-res': 'System (all apps)',
  'framework-miui-res': 'System (MIUI controls)',
  'com.android.systemui': 'Status bar & notifications',
  'miui.systemui.plugin': 'Control center & volume',
  'com.miui.notification': 'Notification settings',
  'com.miui.home': 'Home screen & recents',
  'com.android.settings': 'Settings',
  'com.android.contacts': 'Contacts & phone',
  'com.android.mms': 'Messages',
  'com.miui.securitycenter': 'Security',
  'com.miui.notes': 'Notes',
  'com.android.thememanager': 'Themes',
  'com.miui.weather2': 'Weather',
  'com.android.calendar': 'Calendar',
  'com.android.deskclock': 'Clock',
  'com.miui.gallery': 'Gallery',
};
const areaOf = (part: string) => AREA[part] ?? part;
const surfaceLabel = (id: SlotId) => SURFACES.find((s) => s.id === SLOTS[id].surface)!.label;
const MODE_LABEL: Record<Mode, string> = { light: 'Light', night: 'Dark' };

// ---------- one value ----------

/** Hex as typed; it counts once it is a whole colour. */
function HexInput({ value, label, onChange }: { value: string; label: string; onChange: (value: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText((t) => (sameColor(t, value) ? t : value)), [value]);
  return (
    <input
      className="input color-hex"
      value={text}
      spellCheck={false}
      aria-label={label}
      onChange={(e) => {
        if (!/^#?[0-9a-fA-F]{0,8}$/.test(e.target.value)) return;
        const next = e.target.value.startsWith('#') ? e.target.value : `#${e.target.value}`;
        setText(next);
        if (parseColor(next)) onChange(next);
      }}
      onBlur={() => setText(value)}
    />
  );
}

export function ValueEditor({ row, mode, value }: { row: ColorRow; mode: Mode; value: string }) {
  const p = parseColor(value);
  const what = `${row.name}, ${MODE_LABEL[mode].toLowerCase()} mode`;
  const opacity = Math.round(((p?.alpha ?? 255) / 255) * 100);
  return (
    <span className="cv-value">
      <label className="color-swatch checker" title={`${MODE_LABEL[mode]} mode: pick a colour`}>
        <span style={{ background: cssColor(value) }} />
        <input type="color" value={p?.rgb ?? '#000000'} onChange={(e) => changeColor(row, mode, composeColor(e.target.value, p?.alpha ?? 255))} aria-label={`Colour for ${what}`} />
      </label>
      <HexInput value={value} label={`Hex value for ${what}`} onChange={(v) => changeColor(row, mode, v)} />
      <input
        type="range"
        min={0}
        max={255}
        value={p?.alpha ?? 255}
        onChange={(e) => p && changeColor(row, mode, composeColor(p.rgb, Number(e.target.value)))}
        title={`Opacity ${opacity}%`}
        aria-label={`Opacity for ${what}`}
        className="color-alpha"
      />
    </span>
  );
}

export function AddDark({ row }: { row: ColorRow }) {
  const add = () => {
    const value = suggestFor(row, getState().colorEdits);
    if (value) changeColor(row, 'night', value);
  };
  return (
    <button className="btn btn-sm btn-ghost cv-add" onClick={add} title="Without a dark value the phone shows HyperOS's own colour in dark mode. This adds one to start from.">
      <Plus /> Add dark
    </button>
  );
}

// ---------- one colour in the list ----------

interface RowProps {
  row: ColorRow;
  light: string | undefined;
  night: string | undefined;
  linked: boolean;
  changed: boolean;
  picked: boolean;
  /** What it paints on the system screens. */
  paints: string | null;
  onPick: (row: ColorRow) => void;
}

const Row = memo(function Row({ row, light, night, linked, changed, picked, paints, onPick }: RowProps) {
  const code = `${row.pkg ? `${row.pkg}:` : ''}${row.name}`;
  return (
    <div className={`cv-row ${changed ? 'is-changed' : ''} ${picked ? 'is-picked' : ''}`}>
      <button className="cv-name" onClick={() => onPick(row)} title={paints ? `${paints}\n${code}` : code}>
        <span className="ellipsis">{paints ?? prettyName(row.name)}</span>
        <span className="faint ellipsis mono">{code}</span>
      </button>
      {light !== undefined ? <ValueEditor row={row} mode="light" value={light} /> : <span className="cv-none faint">Dark mode only</span>}
      <LinkButton row={row} light={light} night={night} linked={linked} />
      {night !== undefined ? <ValueEditor row={row} mode="night" value={night} /> : <AddDark row={row} />}
    </div>
  );
});

export function LinkButton({ row, light, night, linked }: { row: ColorRow; light: string | undefined; night: string | undefined; linked: boolean }) {
  if (light === undefined || night === undefined || !sameColor(light, night)) return <span />;
  return (
    <button
      className={`cv-link ${linked ? 'is-on' : ''}`}
      aria-pressed={linked}
      onClick={() => toggleLink(row.id)}
      title={linked ? 'Light and dark are the same and change together. Click to edit them one by one.' : 'Click to change light and dark together'}
      aria-label="Change light and dark together"
    >
      {linked ? <Link2 /> : <Unlink2 />}
    </button>
  );
}

function ListHead() {
  return (
    <div className="cv-row cv-head" aria-hidden="true">
      <span />
      <span>
        <Sun /> Light mode
      </span>
      <span />
      <span>
        <Moon /> Dark mode
      </span>
    </div>
  );
}

// ---------- the colour or spot that is picked ----------

function PickedCard({ rows, edits, model }: { rows: ColorRow[]; edits: ColorEdits; model: SurfaceModel }) {
  const { row: id, spot, mode, apart } = useColors();
  const phoneOpen = useStore((s) => s.layout.phone);
  const row = rows.find((r) => r.id === id);
  if (!row && !spot) return null;
  const slots = model.slots[mode];
  const paints: SlotId[] = spot ? [spot] : (model.drawn[mode].get(row!.id) ?? []);
  const main = paints[0] as SlotId | undefined;
  const hidden = main ? slots[main].picture : null;
  const issues = (['light', 'night'] as const).flatMap((m) => model.issues[m].filter((i) => paints.includes(i.slot)).map((i) => ({ ...i, mode: m })));
  const light = row && valueOf(row, 'light', edits);
  const night = row && nightOf(row, edits);
  return (
    <section className="cv-card" aria-label="Picked colour">
      <div className="cv-card-head">
        <span className="grow" style={{ minWidth: 0 }}>
          <strong className="ellipsis">{main ? [...new Set(paints.map((p) => SLOTS[p].label))].join(', ') : prettyName(row!.name)}</strong>
          <span className="faint ellipsis">
            {main ? `${surfaceLabel(main)} · ` : ''}
            {row ? `${areaOf(row.part)} · ${ROLE_LABEL[roleOf(row.name)]}` : 'No colour in this theme'}
          </span>
        </span>
        <button className="tb-icon" onClick={() => useColors.setState({ row: null, spot: null })} aria-label="Close" title="Close">
          <X />
        </button>
      </div>
      {row && <Row row={row} light={light} night={night} linked={isLinked(row, edits, apart)} changed={isChanged(row, edits)} picked={false} paints={null} onPick={NOOP} />}
      {hidden && (
        <p className="cv-note">
          <EyeOff />
          <span className="grow">
            The theme's picture <code>{fileName(hidden.path)}</code> is drawn here{row ? ' in place of this colour' : ''}. Change the picture to change the look.
          </span>
          <button className="btn btn-sm" onClick={() => A.openFile(hidden.path)}>
            Open the picture
          </button>
        </p>
      )}
      {!row && !hidden && (
        <p className="cv-note">
          <Info />
          <span>The theme sets no colour here, so the phone shows HyperOS's own.</span>
        </p>
      )}
      {row && !main && (
        <p className="cv-note">
          <Info />
          <span className="grow">Not on the screens the phone shows here. As text and as a filled area:</span>
          {light !== undefined && <Sample value={light} dark={false} />}
          {(night ?? light) !== undefined && <Sample value={(night ?? light)!} dark />}
        </p>
      )}
      {row && night === undefined && mode === 'night' && (
        <p className="cv-note">
          <Moon />
          <span>The theme colours this in light mode only, so in dark mode the phone shows HyperOS's own.</span>
        </p>
      )}
      {issues.map((i) => (
        <p key={`${i.slot}${i.mode}`} className="cv-note is-warn">
          <TriangleAlert />
          <span>
            Hard to read in {MODE_LABEL[i.mode].toLowerCase()} mode: “{SLOTS[i.slot].label}” has a contrast of {i.ratio.toFixed(1)}:1. Aim for 4.5:1, and at least 3:1.
          </span>
        </p>
      ))}
      {!phoneOpen && <PhoneHint />}
    </section>
  );
}

const NOOP = () => undefined;

const isChanged = (row: ColorRow, edits: ColorEdits) => !!edits[row.id] || !!edits[darkRow(row).id];

function Sample({ value, dark }: { value: string; dark: boolean }) {
  return (
    <span className="cv-sample" style={{ background: dark ? '#000' : '#fff' }} title={dark ? 'On black' : 'On white'}>
      <span style={{ color: cssColor(value) }}>Aa</span>
      <span style={{ background: cssColor(value) }} />
    </span>
  );
}

function PhoneHint() {
  return (
    <p className="cv-note">
      <Smartphone />
      <span className="grow">Open the phone preview to see your changes as you make them.</span>
      <button className="btn btn-sm" onClick={() => updateLayout({ phone: true })}>
        Show the phone
      </button>
    </p>
  );
}

// ---------- palette ----------

const usesOf = (c: PaletteColor) => c.light.length + c.night.length;

/**
 * The theme's main colours. One change reaches every place that uses the
 * colour, in every part. The list follows the saved theme, so it stays put
 * while a colour is being dragged.
 */
function PaletteStrip({ rows, edits }: { rows: ColorRow[]; edits: ColorEdits }) {
  const colors = useMemo(() => palette(rows, {}), [rows]);
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const moved = useColors((s) => s.moved);
  const stands = useMemo(() => new Map(colors.map((c) => [c.rgb, standing(rows, edits, c, moved[c.rgb])])), [colors, rows, edits, moved]);
  /** The colour as it stands now. */
  const now = (c: PaletteColor) => stands.get(c.rgb)?.rgb ?? c.rgb;
  const picked = colors.find((c) => c.rgb === open);
  const apart = picked ? stands.get(picked.rgb)!.apart : 0;
  const repaint = (c: PaletteColor, rgb: string) => {
    setState((s) => ({ colorEdits: recolor(rows, s.colorEdits, c, rgb, useColors.getState().moved[c.rgb]) }));
    useColors.setState((s) => ({ moved: { ...s.moved, [c.rgb]: rgb } }));
  };
  return (
    <div className="section">
      <div className="section-head">
        <h2>Main colours</h2>
        <span className="muted">Change one everywhere it is used</span>
      </div>
      <div className="cv-palette">
        {(all ? colors : colors.slice(0, 24)).map((c) => (
          <button key={c.rgb} className="cv-chip" aria-pressed={open === c.rgb} onClick={() => setOpen(open === c.rgb ? null : c.rgb)} title={`${c.rgb} · ${plural(usesOf(c), 'place')} in ${plural(c.parts, 'part')}`}>
            <span style={{ background: now(c) }} />
            {usesOf(c)}
          </button>
        ))}
        {colors.length > 24 && (
          <button className="btn btn-sm btn-ghost" onClick={() => setAll(!all)}>
            {all ? 'Fewer' : `${colors.length - 24} more`}
          </button>
        )}
      </div>
      {picked && (
        <div className="cv-brush">
          <label className="color-swatch" title="Pick the new colour">
            <span style={{ background: now(picked) }} />
            <input type="color" value={now(picked)} onChange={(e) => repaint(picked, e.target.value)} aria-label={`New colour for ${picked.rgb}`} />
          </label>
          <span className="grow">
            <strong>
              {picked.rgb}
              {now(picked) !== picked.rgb && ` → ${now(picked)}`}
            </strong>
            <span className="muted">
              {plural(usesOf(picked), 'place')} in {plural(picked.parts, 'part')} ({picked.light.length} light, {picked.night.length} dark). Each keeps its own opacity.
              {apart > 0 && ` ${apart} you changed yourself ${apart === 1 ? 'stays as it is' : 'stay as they are'}.`}
            </span>
          </span>
          {now(picked) !== picked.rgb && (
            <button className="btn btn-sm" onClick={() => repaint(picked, picked.rgb)}>
              <RotateCcw /> Put back
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ---------- the page ----------

/** Rows shown per part before “Show more”. */
const FIRST = 80;

const flip = (set: ReadonlySet<string>, id: string) => {
  const next = new Set(set);
  if (!next.delete(id)) next.add(id);
  return next;
};

export function ColorsView() {
  const { rows, edits, ready, error } = useThemeColors();
  const model = useSurfaceModel();
  const { surface, row: picked, apart, filter } = useColors();
  const phoneOpen = useStore((s) => s.layout.phone);
  const [query, setQuery] = useState('');
  const [openParts, setOpenParts] = useState<ReadonlySet<string>>(new Set());
  const [full, setFull] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState(false);

  // Rows behind a text that is hard to read: the text's own colour, or the colour it stands on.
  const hard = useMemo(() => {
    const ids = new Set<string>();
    for (const mode of ['light', 'night'] as const) {
      for (const { slot } of model.issues[mode]) {
        const on = SLOTS[slot].on;
        const source = model.slots[mode][slot].color ?? (on && on !== 'wall' ? model.slots[mode][on as SlotId].color : null);
        if (source) ids.add(source.row);
      }
    }
    return ids;
  }, [model.issues, model.slots]);
  const missing = useMemo(() => withoutDark(rows, edits), [rows, edits]);
  const lacks = useMemo(() => new Set(missing.map((r) => r.id)), [missing]);
  // A `…_dark` name holds the dark value of its `…_light` one, so it has no line of its own.
  const lines = useMemo(() => rows.filter((r) => !r.of), [rows]);
  const changed = countEdits(edits);

  /** What each colour paints, in words, from either mode. */
  const paints = useMemo(() => {
    const map = new Map<string, string>();
    for (const mode of ['light', 'night'] as const) {
      for (const [id, spots] of model.drawn[mode]) if (!map.has(id)) map.set(id, [...new Set(spots.map((s) => SLOTS[s].label))].join(', '));
    }
    return map;
  }, [model.drawn]);

  // Picking a colour turns the phone to a screen and mode that shows it.
  const drawn = useRef(model.drawn);
  drawn.current = model.drawn;
  const pick = useMemo(
    () => (row: ColorRow) => {
      const now = useColors.getState();
      for (const mode of [now.mode, now.mode === 'light' ? 'night' : 'light'] as const) {
        const spots = drawn.current[mode].get(row.id);
        if (!spots?.length) continue;
        const here = spots.some((s) => SLOTS[s].surface === now.surface);
        useColors.setState({ row: row.id, spot: null, mode, surface: here ? now.surface : SLOTS[spots[0]].surface });
        return;
      }
      useColors.setState({ row: row.id, spot: null });
    },
    [],
  );

  const q = query.trim().toLowerCase();
  const narrowed = q !== '' || filter !== 'all';
  const groups = useMemo(() => {
    const map = new Map<string, ColorRow[]>();
    for (const r of lines) {
      if (filter === 'missing' && !lacks.has(r.id)) continue;
      if (filter === 'issues' && !hard.has(r.id)) continue;
      if (filter === 'changed' && !isChanged(r, edits)) continue;
      if (q && ![r.name, r.dark?.name, prettyName(r.name), paints.get(r.id), valueOf(r, 'light', edits), nightOf(r, edits)].some((t) => t?.toLowerCase().includes(q))) continue;
      const list = map.get(r.part);
      if (list) list.push(r);
      else map.set(r.part, [r]);
    }
    return [...map.entries()].sort((a, b) => Number(!AREA[a[0]]) - Number(!AREA[b[0]]) || areaOf(a[0]).localeCompare(areaOf(b[0])));
  }, [lines, filter, lacks, hard, edits, q, paints]);

  // The colours of the screen on the phone, in the order they are drawn.
  const onScreen = useMemo(() => {
    const ids = new Set<string>();
    for (const id of SLOT_IDS) {
      if (SLOTS[id].surface !== surface) continue;
      for (const mode of ['light', 'night'] as const) {
        const color = model.slots[mode][id].color;
        if (color) ids.add(color.row);
      }
    }
    const byId = new Map(rows.map((r) => [r.id, r]));
    return [...ids].map((id) => byId.get(id)).filter((r) => r !== undefined);
  }, [model.slots, rows, surface]);

  if (error) {
    return (
      <div className="view-pad">
        <div className="banner banner-err">{error}</div>
      </div>
    );
  }
  if (!ready) {
    return (
      <div className="empty">
        <Loader2 className="spin" />
      </div>
    );
  }
  if (!rows.length) {
    return (
      <div className="view">
        <div className="view-pad">
          <SchemeSection first />
        </div>
      </div>
    );
  }

  const list = (items: ColorRow[]) =>
    items.map((r) => (
      <Row
        key={r.id}
        row={r}
        light={valueOf(r, 'light', edits)}
        night={nightOf(r, edits)}
        linked={isLinked(r, edits, apart)}
        changed={isChanged(r, edits)}
        picked={picked === r.id}
        paints={paints.get(r.id) ?? null}
        onPick={pick}
      />
    ));

  const save = async () => {
    setSaving(true);
    await A.saveColorEdits();
    setSaving(false);
  };
  const addDark = () => {
    setState((s) => {
      let next = s.colorEdits;
      for (const r of missing) {
        const value = suggestFor(r, next);
        if (value) next = withEdit(next, darkRow(r), 'night', value);
      }
      return { colorEdits: next };
    });
    // The suggestions are a starting point: show them, so they can be looked over.
    useColors.setState({ filter: 'changed' });
  };
  const chip = (id: ColorFilter, label: string, count: number) => (
    <button className="chip" aria-pressed={filter === id} disabled={!count && filter !== id} onClick={() => useColors.setState({ filter: filter === id ? 'all' : id })}>
      {label} {count}
    </button>
  );

  return (
    <div className="center-body">
      <div className="toolbar cv-toolbar">
        <div className="search" style={{ width: 210 }}>
          <Search />
          <input className="input" placeholder="Find a colour by name or value" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Find a colour" />
        </div>
        <div className="chips" role="group" aria-label="Show only">
          {chip('missing', 'No dark value', missing.length)}
          {chip('issues', 'Hard to read', hard.size)}
          {chip('changed', 'Changed', lines.filter((r) => isChanged(r, edits)).length)}
        </div>
        <span className="grow" />
        {changed > 0 && (
          <button className="btn btn-sm" onClick={() => setState({ colorEdits: {} })}>
            <RotateCcw /> Discard
          </button>
        )}
        <button className="btn btn-sm btn-primary" disabled={!changed || saving} onClick={() => void save()} title="Write the changed colours into the theme, as one undo step">
          {saving ? <Loader2 className="spin" /> : <Save />} Save {changed ? plural(changed, 'change') : 'changes'}
        </button>
      </div>
      <PickedCard rows={rows} edits={edits} model={model} />
      <div className="view">
        <div className="view-pad">
          {!narrowed && (
            <>
              {!phoneOpen && !picked && <PhoneHint />}
              <SchemeSection first={false} />
              <PaletteStrip rows={rows} edits={edits} />
              <div className="section">
                <div className="section-head">
                  <h2>On the phone now: {SURFACES.find((s) => s.id === surface)!.label}</h2>
                  <span className="muted">{onScreen.length ? plural(onScreen.length, 'colour') : ''}</span>
                </div>
                {onScreen.length ? (
                  <div className="cv-list">
                    <ListHead />
                    {list(onScreen)}
                  </div>
                ) : (
                  <p className="muted">The theme sets no colours for this screen. Pick another one above the phone.</p>
                )}
              </div>
              <div className="section-head" style={{ marginTop: 22 }}>
                <h2>All colours</h2>
                <span className="muted">
                  {plural(lines.length, 'colour')} in {plural(groups.length, 'part')}
                </span>
              </div>
            </>
          )}
          {filter === 'missing' && missing.length > 0 && (
            <div className="banner banner-info" style={{ marginBottom: 12 }}>
              <Info />
              <span>
                These colours have a light value only. In dark mode the phone reads nothing but the <code>nightmode</code> folder and shows HyperOS's own look for what is missing there, pictures included. A dark value you add goes into <code>nightmode/theme_values.xml</code>.
              </span>
              <span className="actions">
                <button className="btn btn-sm" onClick={addDark} title="Black text turns white, light areas turn dark grey, strong colours stay. Nothing is written until you press Save.">
                  <Plus /> Suggest all {missing.length}
                </button>
              </span>
            </div>
          )}
          {groups.map(([part, items]) => {
            const open = narrowed || openParts.has(part);
            const shown = full.has(part) ? items : items.slice(0, FIRST);
            const lacking = filter === 'missing' ? 0 : items.filter((r) => lacks.has(r.id)).length;
            const file = (items[0].light ?? items[0].night)?.file;
            return (
              <div className="cv-part" key={part}>
                <div className="cv-part-head">
                  <button aria-expanded={open} disabled={narrowed} onClick={() => setOpenParts(flip(openParts, part))}>
                    <ChevronRight className={open ? 'is-open' : ''} />
                    <strong>{areaOf(part)}</strong>
                    <span className="muted">
                      {plural(items.length, 'colour')}
                      {lacking > 0 && ` · ${lacking} without a dark value`}
                    </span>
                  </button>
                  {open && file && (
                    <button className="btn btn-ghost btn-sm" onClick={() => A.openFile(file)} title={file}>
                      Open the XML
                    </button>
                  )}
                </div>
                {open && (
                  <div className="cv-list">
                    <ListHead />
                    {list(shown)}
                    {shown.length < items.length && (
                      <button className="btn btn-sm btn-ghost" onClick={() => setFull(flip(full, part))}>
                        Show {items.length - shown.length} more
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {narrowed && groups.length === 0 && (
            <p className="cv-note">
              <span>{q ? `No colours match “${query}”.` : 'Nothing left here.'}</span>
              <button
                className="btn btn-sm"
                onClick={() => {
                  setQuery('');
                  useColors.setState({ filter: 'all' });
                }}
              >
                Show all colours
              </button>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
