// Runs a lock screen, clock or widget the way the phone does, without a phone:
// animations, delayed commands, taps and swipes, the screen going off and on,
// notifications, music, charging. Nothing here draws or keeps time itself.
// Ask for a moment (`view(t, inputs)`) and it works out what the layout looks
// like then, always the same for the same inputs, so a test can be scrubbed
// back and forth and repeated after an edit.
//
// It knows the parts of the MAML engine that layouts use for these things.
// What it does not know it lists in `unsupported` rather than guessing.
import { SAMPLE_COLUMNS } from './sampleData';
import { easing } from './mamlEase';
import { evalNumber, evalString, evaluate, formatWithParas, systemVars, type Value, type Vars } from './maml';
import { describeState, RESTING_PHONE, SONGS, weatherColumns, type Notice, type PhoneState } from './mamlStatePresets';

// ---------- animations ----------

interface Frame {
  time: number;
  v: Record<string, string>;
}

/** One <…Animation> read once: its frames in order and how long it runs. */
export interface Track {
  el: Element;
  frames: Frame[];
  /** The last frame's time, ms. */
  range: number;
  loop: boolean;
  initPause: boolean;
  delay: string | null;
  name: string | null;
  /** Some frame values are worked out from variables. */
  worked: boolean;
}

/** The attribute that a plain value="…" stands for. */
const FIRST: Record<string, string> = { PositionAnimation: 'x', AlphaAnimation: 'a', RotationAnimation: 'angle', SizeAnimation: 'w' };
const PLAIN = /^\s*[-+]?[\d.]*\s*$/;
/** A last frame this late means "never". */
const FOREVER = 1e12;

const tracks = new WeakMap<Element, Track>();

export function trackOf(el: Element): Track {
  const known = tracks.get(el);
  if (known) return known;
  const frames: Frame[] = [];
  let at = 0;
  for (const k of Array.from(el.children)) {
    if (!k.hasAttribute('time') && !k.hasAttribute('dtime')) continue;
    at = k.hasAttribute('time') ? Number(k.getAttribute('time')) || 0 : at + (Number(k.getAttribute('dtime')) || 0);
    const v: Record<string, string> = {};
    for (const a of Array.from(k.attributes)) if (a.name !== 'time' && a.name !== 'dtime') v[a.name] = a.value;
    const first = FIRST[el.tagName];
    if (first && v[first] === undefined && v.value !== undefined) v[first] = v.value;
    frames.push({ time: at, v });
  }
  frames.sort((a, b) => a.time - b.time);
  let range = frames.length ? frames[frames.length - 1].time : 0;
  let loop = !['false', '0'].includes(el.getAttribute('loop') ?? '') && el.getAttribute('repeat') !== 'false';
  if (range >= FOREVER && frames.length > 1) {
    range = frames[frames.length - 2].time;
    loop = false;
  }
  const track: Track = {
    el,
    frames,
    range,
    loop,
    initPause: el.getAttribute('initPause') === 'true',
    delay: el.getAttribute('delay'),
    name: el.getAttribute('name'),
    worked: frames.some((f) => Object.entries(f.v).some(([k, x]) => !k.startsWith('ease') && k !== 'src' && !PLAIN.test(x))),
  };
  tracks.set(el, track);
  return track;
}

/** Frame values fixed when an animation started, one record per frame. */
export type Latched = Record<string, number>[];

/** What `key` is `at` ms into an animation; undefined when no frame has it. */
export function trackValue(track: Track, key: string, at: number, vars: Vars, rest = 0, latched?: Latched): number | undefined {
  const { frames } = track;
  if (!frames.some((f) => key in f.v)) return undefined;
  const value = (i: number) => latched?.[i]?.[key] ?? (key in frames[i].v ? evalNumber(frames[i].v[key], vars) : 0);
  const next = frames.findIndex((f) => at < f.time);
  if (next === -1) return value(frames.length - 1);
  const from = next === 0 ? { time: 0, value: rest } : { time: frames[next - 1].time, value: value(next - 1) };
  let p = (at - from.time) / (frames[next].time - from.time);
  // The curve belongs to the frame the movement starts from.
  const ease = next === 0 ? undefined : frames[next - 1].v;
  if (ease?.easeExp) p = evalNumber(ease.easeExp, new Map(vars).set('__ratio', p), p);
  else if (ease?.easeType) p = (easing(ease.easeType, ease.easeParamsExp ? ease.easeParamsExp.split(',').map((x) => evalNumber(x, vars)) : undefined) ?? ((x: number) => x))(p);
  return from.value + (value(next) - from.value) * p;
}

/** The frame a <SourcesAnimation> shows. */
export function trackSource(track: Track, at: number): Record<string, string> | undefined {
  return (track.frames.find((f) => at < f.time) ?? track.frames[track.frames.length - 1])?.v;
}

/** An animation under way: where in its frames it started and when. */
interface Play {
  /** When its first moment is, after any delay. */
  at: number;
  from: number;
  /** As the layout asked: -1 is the end. */
  to: number;
  span: number;
  back: boolean;
  loop: boolean;
  /** Stopped at this moment. */
  held: number | null;
  latched?: Latched;
}

function playPosition(p: Play, t: number, range: number) {
  const gone = Math.max(0, (p.held ?? t) - p.at);
  const run = p.loop ? Math.min(gone % (p.span + 1), p.span) : Math.min(gone, p.span);
  return (((p.back ? p.from - run : p.from + run) % (range + 1)) + range + 1) % (range + 1);
}

// ---------- reading elements ----------

export const isAnimation = (el: Element) => el.tagName.endsWith('Animation');

/** The picture an <Image> shows: src, srcExp, srcFormat, and the number srcid adds. */
export function pictureName(el: Element, vars: Vars, animated?: string) {
  let src =
    animated ??
    (el.hasAttribute('srcExp') ? evalString(el.getAttribute('srcExp'), vars) : el.hasAttribute('srcFormat') ? formatWithParas(el.getAttribute('srcFormat')!, el.getAttribute('srcParas'), vars) : (el.getAttribute('src') ?? ''));
  if (el.hasAttribute('srcid') && src) src = src.replace(/(\.[a-z0-9]+)$/i, `_${Math.trunc(evalNumber(el.getAttribute('srcid'), vars))}$1`);
  return src;
}

/** What visibility="…" says; `shown` is what a command last switched it to. */
export function visibleNow(el: Element, vars: Vars, shown?: boolean) {
  const v = el.getAttribute('visibility');
  if (v === 'true' || v === 'false') return shown ?? v === 'true';
  if (shown === false) return false;
  return v === null || evalNumber(v, vars, 1) > 0;
}

const childrenOf = (el: Element, tag: string) => Array.from(el.children).filter((c) => c.tagName === tag);

/** A piece's triggers. The phone only reads them inside <Triggers>. */
const triggersOf = (el: Element) => childrenOf(el, 'Triggers').flatMap((c) => childrenOf(c, 'Trigger'));

/** Variables an expression reads. */
const readsOf = (...exprs: (string | null)[]) => new Set(exprs.flatMap((e) => (e ? Array.from(e.matchAll(/[#@]([\w.]+)/g), (m) => m[1]) : [])));

/**
 * What a <Var> or <VariableCommand> of an array type (type="number[]" or
 * "string[]") sets: the item at `index`, or every item of `values`. Null for one
 * that holds a single value.
 */
export function arrayItems(el: Element, vars: Vars, name = el.getAttribute('name') ?? ''): [string, Value][] | null {
  const type = el.getAttribute('type') ?? '';
  if (!type.endsWith('[]')) return null;
  const read = (x: string | null): Value => (type.startsWith('string') ? evalString(x, vars) : evalNumber(x, vars));
  const [index, expr, values] = ['index', 'expression', 'values'].map((a) => el.getAttribute(a));
  if (index !== null && expr !== null) return [[`${name}[${Math.trunc(evalNumber(index, vars))}]`, read(expr)]];
  const items = values ? splitArgs(values).map((x, i): [string, Value] => [`${name}[${i}]`, read(x)]) : [];
  const length = items.length || Number(el.getAttribute('size')) || 0;
  return length ? [...items, [`${name}.length`, length]] : items;
}

// ---------- what the phone gives a layout ----------

export type Row = Record<string, string>;

/** A picture that is not a file: `notice:<app>` for a notification's icon, `album:<n>` for the cover of a song. */
export type Bitmap = `notice:${string}` | `album:${number}`;

const noticeRows = (notices: readonly Notice[]): Row[] => notices.map((n) => ({ icon: `notice:${n.app}`, title: n.title, content: n.content, time: n.time, info: '', subtext: '', key: String(n.key), pkg: n.app, package: n.app }));

const isNotices = (binder: Element) => /notification/i.test(binder.getAttribute('uri') ?? '');
const isWeather = (binder: Element) => /weather/i.test(binder.getAttribute('uri') ?? '');

/** The rows a <ContentProviderBinder> gets, or null for a source that is not known here. */
export function binderRows(binder: Element, phone: PhoneState, columns: Record<string, string[]> = SAMPLE_COLUMNS): Row[] | null {
  if (isNotices(binder)) return noticeRows(phone.notices);
  if (!isWeather(binder) && !/steps|health/i.test(binder.getAttribute('uri') ?? '')) return null;
  const cols = weatherColumns(phone.weather, columns);
  const lists = Array.from(binder.getElementsByTagName('Variable')).filter((v) => (v.getAttribute('type') ?? '').endsWith('[]'));
  const length = Math.max(1, ...lists.map((v) => cols[v.getAttribute('column') ?? '']?.length ?? 0));
  return Array.from({ length }, (_, i) => Object.fromEntries(Object.entries(cols).flatMap(([k, x]) => (i < x.length ? [[k, x[i]]] : []))));
}

/** Give a binder's variables the values in `rows`; pictures go to `bitmaps`. */
export function bindRows(binder: Element, rows: Row[], set: (name: string, value: Value | undefined) => void, bitmaps?: Map<string, Bitmap>) {
  const count = binder.getAttribute('countName');
  if (count) set(count, isNotices(binder) ? rows.length : Math.min(1, rows.length));
  for (const v of Array.from(binder.getElementsByTagName('Variable'))) {
    const name = v.getAttribute('name');
    const column = v.getAttribute('column') ?? '';
    if (!name) continue;
    const type = v.getAttribute('type') ?? 'string';
    const read = (x: string | undefined): Value | undefined => (x === undefined ? undefined : /^(int|long|float|double|number)/.test(type) ? Number(x.replace(/[^\d.-]/g, '')) || 0 : x);
    const own = rows[Number(v.getAttribute('row')) || 0]?.[column];
    if (type.endsWith('bitmap')) {
      if (own) bitmaps?.set(name, own as Bitmap);
      else bitmaps?.delete(name);
      continue;
    }
    if (type.endsWith('[]')) for (let i = 0; i < Math.max(rows.length, 16); i++) set(`${name}[${i}]`, read(rows[i]?.[column]));
    set(name, read(own));
  }
}

/** battery_level, unread counts, and each MusicControl's `name.title` and friends. */
export function phoneVars(root: Element, phone: PhoneState, position: number, set: (name: string, value: Value) => void) {
  const playing = phone.music === 'playing' ? 1 : 0;
  set('battery_level', phone.battery);
  set('battery_state', phone.power);
  set('sms_unread_count', phone.sms);
  set('call_missed_count', phone.calls);
  set('music_state', playing);
  const song = phone.music === 'off' ? null : SONGS[phone.song];
  for (const el of Array.from(root.getElementsByTagName('MusicControl'))) {
    const name = el.getAttribute('name');
    if (!name) continue;
    set(`${name}.music_state`, playing);
    set(`${name}.title`, song?.title ?? '');
    set(`${name}.artist`, song?.artist ?? '');
    set(`${name}.album`, song?.album ?? '');
    set(`${name}.music_duration`, song?.length ?? 0);
    set(`${name}.music_position`, song ? position : 0);
  }
}

// ---------- the test: inputs, log ----------

/** Something that happens to the phone, `at` ms after the layout started. */
export type RunInput = { at: number } & (
  | { kind: 'touch'; type: 'down' | 'move' | 'up' | 'cancel'; x: number; y: number }
  | { kind: 'sleep' | 'wake' | 'lock' }
  | { kind: 'phone'; set: Partial<PhoneState> }
  | { kind: 'clock'; minutes: number }
  /** One of the theme's own settings (config.xml); `text` is what the log says. */
  | { kind: 'setting'; id: string; value: Value; text: string }
);

export type LogKind = 'touch' | 'trigger' | 'set' | 'play' | 'show' | 'open' | 'sound' | 'unlock' | 'screen' | 'phone' | 'note';

export interface LogEntry {
  at: number;
  kind: LogKind;
  text: string;
}

export interface RunOptions {
  w: number;
  h: number;
  /** The clock when the layout starts. */
  now: Date;
  config?: [string, Value][];
  columns?: Record<string, string[]>;
  phone?: PhoneState;
  /** Always these values, whatever the layout does. */
  fixed?: Record<string, Value>;
  /** Values right after starting (the page being edited). */
  start?: Record<string, Value>;
  /** Size of a picture the layout names. */
  picture?: (src: string) => { w: number; h: number } | undefined;
  wallpaper?: { w: number; h: number };
}

/** How a <Slider> or <Unlocker> is being dragged. */
export interface Slide {
  /** 0 at rest, 1 held, 2 at its end point. */
  state: 0 | 1 | 2;
  dx: number;
  dy: number;
  /** Which <EndPoint> it is at. */
  end: Element | null;
  /** Where on the start point the finger holds it. */
  tx: number;
  ty: number;
  /** On its way back. */
  back?: { at: number; dx: number; dy: number; ms: number; ease: string | null; speed: number; slow: number };
}

/** What drawing needs to know about one moment. */
export interface RunView {
  t: number;
  vars: Vars;
  now: Date;
  phone: PhoneState;
  /** Is the screen on, and since when it has been on, off or unlocked. */
  on: boolean;
  since: number;
  unlocked: boolean;
  /** Where the finger is, while it is down. */
  finger: { x: number; y: number } | null;
  /** How far into an animation this moment is. */
  position(track: Track): { at: number; latched?: Latched };
  shown(el: Element): boolean | undefined;
  /** Is this button held down; `copy` tells apart the copies an <Array> or <List> makes. */
  pressed(el: Element, copy: string): boolean;
  slide(el: Element): Slide | undefined;
  bitmap(name: string): Bitmap | undefined;
  rows(list: Element): Row[];
  scroll(list: Element): number;
  log: readonly LogEntry[];
  /** Commands in the layout that this test cannot carry out. */
  unsupported: readonly string[];
}

// ---------- the program: what is worked out once per layout ----------

interface VarDef {
  name: string;
  el: Element;
  text: boolean;
  constant: boolean;
  anim: Track | null;
  expr: string | null;
  items: Element[] | null;
  /** Holds several values: `name[0]`, `name[1]`… */
  array: boolean;
  reads: Set<string>;
  triggers: Element[];
  threshold: number;
}

/** Variables the clock changes. */
const CLOCK = new Set(['time', 'time_sys', 'year', 'month', 'month1', 'date', 'day_of_week', 'hour12', 'hour24', 'minute', 'second', 'ampm']);

/** An order that puts what is read first (Tarjan's algorithm), and the variables that read themselves, directly or in a circle. */
function settleOrder(defs: VarDef[]): { order: VarDef[]; looped: Set<VarDef> } {
  const byName = new Map<string, VarDef[]>();
  for (const d of defs) byName.set(d.name, [...(byName.get(d.name) ?? []), d]);
  const place = new Map(defs.map((d, i) => [d, i]));
  const index = new Map<VarDef, number>();
  const low = new Map<VarDef, number>();
  const stack: VarDef[] = [];
  const onStack = new Set<VarDef>();
  const order: VarDef[] = [];
  const looped = new Set<VarDef>();
  const visit = (d: VarDef) => {
    index.set(d, index.size);
    low.set(d, index.get(d)!);
    stack.push(d);
    onStack.add(d);
    for (const name of d.reads)
      for (const e of byName.get(name) ?? []) {
        if (e === d) looped.add(d);
        else if (!index.has(e)) {
          visit(e);
          low.set(d, Math.min(low.get(d)!, low.get(e)!));
        } else if (onStack.has(e)) low.set(d, Math.min(low.get(d)!, index.get(e)!));
      }
    if (low.get(d) !== index.get(d)) return;
    const group = stack.splice(stack.indexOf(d));
    for (const e of group) onStack.delete(e);
    if (group.length > 1) group.forEach((e) => looped.add(e));
    order.push(...group.sort((a, b) => place.get(a)! - place.get(b)!));
  };
  for (const d of defs) if (!index.has(d)) visit(d);
  return { order, looped };
}

class Program {
  readonly ord: Map<Element, number>;
  readonly named = new Map<string, Element>();
  readonly tracks: Track[];
  readonly defs: VarDef[];
  readonly byName = new Map<string, VarDef>();
  /** Worked out again on every frame, because they build on their own last value or set something off. */
  readonly ticked: Set<VarDef>;
  /** The ticked variables and all they read, in order. */
  readonly slice: VarDef[];
  /** The slice changes by itself as time passes. */
  readonly moving: boolean;
  readonly binders: Element[];
  readonly players: Element[];
  readonly external: Element[];
  readonly lastFirst: boolean;
  /** Elements repeated by an <Array> or <List>. */
  private repeated = new Set<Element>();

  constructor(readonly root: Element) {
    const all = [root, ...Array.from(root.getElementsByTagName('*'))];
    this.ord = new Map(all.map((e, i) => [e, i]));
    this.lastFirst = Number(root.getAttribute('version')) >= 2;
    this.binders = all.filter((e) => e.tagName === 'ContentProviderBinder');
    this.players = all.filter((e) => e.tagName === 'MusicControl');
    this.external = childrenOf(root, 'ExternalCommands').flatMap((e) => childrenOf(e, 'Trigger'));
    for (const e of all) {
      const name = e.getAttribute('name');
      // A <List> without rows is a binder's pointer to the real one.
      const real = !isAnimation(e) && !/^(Variable|Extra|VariableCommand|BinderCommand)$/.test(e.tagName) && (e.tagName !== 'List' || e.children.length > 0);
      if (name && real && !this.named.has(name)) this.named.set(name, e);
      if (e.tagName === 'Array' || e.tagName === 'List') for (const c of Array.from(e.getElementsByTagName('*'))) this.repeated.add(c);
    }
    this.tracks = all.filter((e) => isAnimation(e) && e.children.length).map(trackOf);
    const defs: VarDef[] = [];
    for (const e of all) {
      const name = e.tagName === 'Var' ? e.getAttribute('name') : null;
      if (!name) continue;
      const list = e.parentElement?.tagName === 'Vars' ? e.parentElement.parentElement : null;
      const items = list ? Array.from(list.getElementsByTagName('Item')) : null;
      const animEl = Array.from(e.children).find((c) => c.tagName === 'VariableAnimation');
      const anim = animEl ? trackOf(animEl) : null;
      const expr = list ? e.getAttribute('index') : e.getAttribute('expression');
      const array = !list && !anim && (e.getAttribute('type') ?? '').endsWith('[]');
      if (!items && !anim && !array && expr === null) continue;
      defs.push({
        name,
        el: e,
        text: (list ?? e).getAttribute('type') === 'string',
        constant: e.getAttribute('const') === 'true',
        anim,
        expr,
        items,
        array,
        // An animation's frame values are fixed when it starts, unless it repeats.
        reads: anim ? (anim.loop ? readsOf(...anim.frames.flatMap((f) => Object.values(f.v))) : new Set()) : readsOf(expr, ...(array ? [e.getAttribute('index'), e.getAttribute('values')] : []), ...(items ?? []).map((i) => i.getAttribute('expression'))),
        triggers: childrenOf(e, 'Trigger'),
        threshold: Number(e.getAttribute('threshold')) || 1,
      });
    }
    const { order, looped } = settleOrder(defs);
    this.defs = order;
    for (const d of order) this.byName.set(d.name, d);
    this.ticked = new Set(order.filter((d) => !d.constant && (d.triggers.length > 0 || (!d.anim && looped.has(d)))));
    const need = new Set(this.ticked);
    const grow = (d: VarDef) => {
      for (const name of d.reads) {
        const e = this.byName.get(name);
        if (!e || need.has(e)) continue;
        need.add(e);
        grow(e);
      }
    };
    [...need].forEach(grow);
    this.slice = order.filter((d) => need.has(d) && !d.constant);
    this.moving = this.slice.some((d) => d.anim || [...d.reads].some((r) => CLOCK.has(r)) || /\brand\s*\(/.test(d.expr ?? ''));
  }

  repeats = (el: Element) => this.repeated.has(el);

  /** Every animation a command on `name` plays: a variable's, or a piece's with all it holds. */
  tracksOf(name: string): Track[] {
    const el = this.named.get(name);
    return el
      ? Array.from(el.getElementsByTagName('*'))
          .filter((e) => isAnimation(e) && e.children.length)
          .map(trackOf)
      : [];
  }
}

const programs = new WeakMap<Element, Program>();

function programOf(root: Element) {
  let p = programs.get(root);
  if (!p) programs.set(root, (p = new Program(root)));
  return p;
}

// ---------- running ----------

/** The phone draws about this often (ms). */
const FRAME = 33;
/** Longest wait between the taps of a double tap, and how far apart they may be. */
const DOUBLE_MS = 300;
const DOUBLE_PX = 60;
const LOG_LIMIT = 600;
/** No layout needs one command to set off more steps than this, or to nest them deeper; a slip should not hang the preview. */
const MOST_STEPS = 50_000;
const DEEPEST = 200;
/** Commands that change nothing a preview could show. */
const SILENT = new Set(['FrameRateCommand', 'SensorCommand', 'CanvasDrawerCommand']);
/** What can hold things to touch, and is on show. */
const HOLDERS = new Set(['Group', 'Layer', 'AutoScaleGroup', 'ScreenElementsGroup', 'FramerateController', 'MusicControl', 'Button', 'Normal', 'StartPoint', 'EndPoint', 'NormalState', 'Unlocker', 'Slider']);
/** Where a command on the phone's own switches is aimed. */
const SWITCHES: Record<string, string> = { Wifi: 'Wi-Fi', Bluetooth: 'Bluetooth', Data: 'mobile data', RingMode: 'the ring mode', UsbStorage: 'USB storage', Torch: 'the torch' };

const isSlider = (el: Element) => el.tagName === 'Unlocker' || el.tagName === 'Slider';

/** The copy of an <Array> or <List> something is in: a name for it and its index variables. */
interface Copy {
  key: string;
  set: [string, Value][];
}
const NO_COPY: Copy = { key: '', set: [] };

/** A piece under the finger; its own x and y count from (ox, oy). */
interface Press {
  el: Element;
  copy: Copy;
  ox: number;
  oy: number;
}

type Task = { kind: 'command'; el: Element; copy: Copy } | { kind: 'end'; track: Track; play: Play } | { kind: 'bind'; binder: Element };
interface Job {
  at: number;
  task: Task;
}

interface Sim {
  t: number;
  /** Inputs done so far. */
  done: number;
  /** The next frame that has to be worked out, or never. */
  tick: number;
  vars: Vars;
  plays: Map<Element, Play>;
  shown: Map<Element, boolean>;
  pressed: Press[];
  /** The last finger-up on each button, for double taps. */
  taps: Map<string, { at: number; x: number; y: number }>;
  slides: Map<Element, Slide>;
  scrolls: Map<Element, number>;
  bitmaps: Map<string, Bitmap>;
  rows: Map<string, Row[]>;
  seen: Map<VarDef, Value>;
  /** What is still to come, soonest first. */
  jobs: Job[];
  phone: PhoneState;
  /** While playing: when the song would have started without breaks. Otherwise: minus how far it got. */
  song: number;
  /** Added to the clock, ms. */
  clock: number;
  on: boolean;
  since: number;
  unlocked: boolean;
  touch: { x: number; y: number; lastY: number; list: Element | null; scrolling: boolean } | null;
  log: LogEntry[];
  unsupported: Set<string>;
  /** Commands that would not come to an end; they are left out from then on. */
  endless: Set<Element>;
}

const cloneSim = (s: Sim): Sim => ({
  ...s,
  vars: new Map(s.vars),
  plays: new Map(s.plays),
  shown: new Map(s.shown),
  taps: new Map(s.taps),
  slides: new Map(s.slides),
  scrolls: new Map(s.scrolls),
  bitmaps: new Map(s.bitmaps),
  rows: new Map(s.rows),
  seen: new Map(s.seen),
  unsupported: new Set(s.unsupported),
  endless: new Set(s.endless),
  touch: s.touch && { ...s.touch },
});

const plain = (v: Value | undefined) => (typeof v === 'number' ? String(+v.toFixed(2)) : v === undefined ? 'nothing' : `"${v}"`);

/** What a button or piece is called in the log. */
const label = (el: Element) => [el.tagName, el.getAttribute('name')].filter(Boolean).join(' ');

export class MamlRun {
  private prog: Program;
  private live: Sim;
  private saved: Sim[];
  private inputs: readonly RunInput[] = [];
  private fixed: Map<string, Value>;
  /** The command being carried out that no other one set off, how deep inside it we are, and the steps it has left. */
  private outer: Element | null = null;
  private depth = 0;
  private left = 0;

  constructor(
    root: Element,
    private o: RunOptions,
  ) {
    this.prog = programOf(root);
    this.fixed = new Map(Object.entries(o.fixed ?? {}));
    this.live = this.begin();
    this.saved = [cloneSim(this.live)];
  }

  /** What the layout looks like `t` ms after it started, with `inputs` (in order of time) happening on the way. */
  view(t: number, inputs: readonly RunInput[] = []): RunView {
    if (inputs !== this.inputs) {
      let same = 0;
      while (same < inputs.length && same < this.inputs.length && inputs[same] === this.inputs[same]) same++;
      if (same < inputs.length || same < this.inputs.length) {
        // What was worked out past the first difference no longer holds.
        const from = inputs[same]?.at ?? Infinity;
        const holds = (s: Sim) => s.done <= same && s.t <= from;
        this.saved = this.saved.filter((s, i) => i === 0 || holds(s));
        if (!holds(this.live)) this.live = cloneSim(this.saved[this.saved.length - 1]);
      }
      this.inputs = inputs;
    }
    if (t < this.live.t) {
      let i = this.saved.length - 1;
      while (i > 0 && this.saved[i].t > t) i--;
      this.live = cloneSim(this.saved[i]);
    }
    this.advance(this.live, Math.max(0, t));
    return this.look(this.live);
  }

  private look(s: Sim): RunView {
    // The state goes on changing; what is handed out must not.
    const [plays, shown, slides, bitmaps, rows, scrolls] = [s.plays, s.shown, s.slides, s.bitmaps, s.rows, s.scrolls].map((m) => new Map<unknown, unknown>(m)) as [Sim['plays'], Sim['shown'], Sim['slides'], Sim['bitmaps'], Sim['rows'], Sim['scrolls']];
    const { t, pressed, phone } = s;
    return {
      t,
      vars: new Map(s.vars),
      now: this.clockAt(s),
      phone,
      on: s.on,
      since: s.since,
      unlocked: s.unlocked,
      finger: s.touch && { x: Number(s.vars.get('touch_x')), y: Number(s.vars.get('touch_y')) },
      position: (track) => {
        const p = plays.get(track.el);
        return p ? { at: playPosition(p, t, track.range), latched: p.latched } : { at: 0 };
      },
      shown: (el) => switchedTo(el, shown, phone),
      pressed: (el, copy) => pressed.some((p) => p.el === el && p.copy.key === copy),
      slide: (el) => slides.get(el),
      bitmap: (name) => bitmaps.get(name),
      rows: (list) => rows.get(list.getAttribute('name') ?? '') ?? [],
      scroll: (list) => scrolls.get(list) ?? 0,
      log: s.log,
      unsupported: [...s.unsupported],
    };
  }

  private clockAt = (s: Sim) => new Date(this.o.now.getTime() + s.t + s.clock);

  // ----- going forward -----

  private advance(s: Sim, until: number) {
    for (;;) {
      const input = this.inputs[s.done];
      const job = s.jobs[0];
      const next = Math.min(job?.at ?? Infinity, input ? Math.max(input.at, s.t) : Infinity, s.on && !s.unlocked ? s.tick : Infinity);
      if (next > until) break;
      // Remember the state now and then, to come back to when scrubbing.
      const last = this.saved[this.saved.length - 1];
      if (s.t > last.t && next - last.t >= 1000) this.remember(s);
      s.t = Math.max(s.t, next);
      if (job && job.at <= next) {
        s.jobs = s.jobs.slice(1);
        this.sync(s);
        this.runTask(s, job.task);
        this.wakeTicks(s);
      } else if (input && input.at <= next) {
        s.done++;
        this.sync(s);
        this.runInput(s, input);
        this.wakeTicks(s);
      } else this.frame(s);
    }
    s.t = Math.max(s.t, until);
    this.sync(s);
  }

  private remember(s: Sim) {
    this.saved.push(cloneSim(s));
    // A layout left playing for hours: fewer of the old moments will do.
    if (this.saved.length > 240) this.saved = this.saved.filter((_, i) => i === 0 || i > 120 || i % 2 === 0);
  }

  /** Something happened: work out every frame again until things settle. */
  private wakeTicks(s: Sim) {
    if (this.prog.ticked.size && !(s.tick > s.t && s.tick < Infinity)) s.tick = nextFrame(s.t);
  }

  private queue(s: Sim, at: number, task: Task) {
    const i = s.jobs.findIndex((j) => j.at > at);
    s.jobs = i === -1 ? [...s.jobs, { at, task }] : [...s.jobs.slice(0, i), { at, task }, ...s.jobs.slice(i)];
  }

  /** One frame of the variables that need every frame. */
  private frame(s: Sim) {
    const before = this.prog.slice.map((d) => s.vars.get(d.name));
    this.clockVars(s);
    let fired = false;
    for (const d of this.prog.slice) {
      this.work(s, d);
      if (!d.triggers.length) continue;
      const now = s.vars.get(d.name) ?? 0;
      const old = s.seen.get(d);
      if (old === undefined) s.seen.set(d, now);
      else if (typeof now === 'string' || typeof old === 'string' ? now !== old : Math.abs(now - old) >= d.threshold) {
        s.seen.set(d, now);
        s.vars.set(`${d.name}.old_value`, old);
        this.note(s, 'trigger', `${d.name} went from ${plain(old)} to ${plain(now)}`);
        for (const tr of d.triggers) this.fire(s, tr, NO_COPY);
        fired = true;
      }
    }
    const still = !this.prog.moving && !fired && this.prog.slice.every((d, i) => s.vars.get(d.name) === before[i]);
    s.tick = still ? Infinity : nextFrame(s.t);
  }

  // ----- variables -----

  private clockVars(s: Sim) {
    for (const [name, value] of systemVars(this.o.w, this.o.h, this.clockAt(s))) if (CLOCK.has(name) && !this.fixed.has(name)) s.vars.set(name, value);
  }

  /** Work one variable out. */
  private work(s: Sim, d: VarDef) {
    if (this.fixed.has(d.name)) return;
    if (d.anim) {
      const p = s.plays.get(d.anim.el);
      const value = trackValue(d.anim, 'value', p ? playPosition(p, s.t, d.anim.range) : 0, s.vars, 0, p?.latched);
      if (value !== undefined) s.vars.set(d.name, value);
    } else if (d.items) {
      const item = d.items[Math.trunc(evalNumber(d.expr, s.vars))];
      if (!item) return;
      const raw = item.hasAttribute('expression') ? evaluate(item.getAttribute('expression'), s.vars, d.text ? '' : 0) : (item.getAttribute('value') ?? '');
      s.vars.set(d.name, d.text ? String(raw) : Number(raw) || 0);
    } else if (d.array) {
      for (const [name, value] of arrayItems(d.el, s.vars) ?? []) s.vars.set(name, value);
    } else s.vars.set(d.name, evaluate(d.expr, s.vars, d.text ? '' : 0));
  }

  /** Bring every variable up to this moment, except the ones only a frame changes. */
  private sync(s: Sim, first = false) {
    this.clockVars(s);
    phoneVars(this.prog.root, s.phone, this.songAt(s), (name, value) => void s.vars.set(name, value));
    this.settleSlides(s);
    for (const [name, value] of this.fixed) s.vars.set(name, value);
    for (const d of this.prog.defs) if (first || (!d.constant && !this.prog.ticked.has(d))) this.work(s, d);
  }

  /** A command gives a variable a value. */
  private set(s: Sim, name: string, value: Value) {
    if (this.fixed.has(name)) return;
    const old = s.vars.get(name);
    s.vars.set(name, value);
    if (old === value) return;
    this.note(s, 'set', `${name}: ${plain(old)} → ${plain(value)}`);
    const d = this.prog.byName.get(name.replace(/\[\d+\]$/, ''));
    if (!d || d.constant || d.reads.has(d.name)) return;
    if (d.anim) this.hint(s, `${name} is animated, so the phone drops the value a command gives it. Play its animation instead.`);
    else if (d.array ? d.el.hasAttribute('values') : d.expr !== null) this.hint(s, `${name} has a formula of its own (${d.array ? `values="${d.el.getAttribute('values')}"` : `expression="${d.expr}"`}) that replaces this value right away. Add const="true" to its <Var> to keep the value.`);
  }

  private note(s: Sim, kind: LogKind, text: string) {
    s.log = [...s.log.slice(-LOG_LIMIT + 1), { at: s.t, kind, text }];
  }

  /** Something that will not work, said once. */
  private hint(s: Sim, text: string) {
    if (!s.log.some((e) => e.kind === 'note' && e.text === text)) this.note(s, 'note', text);
  }

  // ----- starting -----

  private begin(): Sim {
    const { o, prog } = this;
    const s: Sim = {
      t: 0,
      done: 0,
      tick: prog.ticked.size ? 0 : Infinity,
      vars: systemVars(o.w, o.h, o.now),
      plays: new Map(),
      shown: new Map(),
      pressed: [],
      taps: new Map(),
      slides: new Map(),
      scrolls: new Map(),
      bitmaps: new Map(),
      rows: new Map(),
      seen: new Map(),
      jobs: [],
      phone: o.phone ?? RESTING_PHONE,
      song: -42_000,
      clock: 0,
      on: true,
      since: 0,
      unlocked: false,
      touch: null,
      log: [],
      unsupported: new Set(),
      endless: new Set(),
    };
    if (o.wallpaper) {
      s.vars.set('wall.bmp_width', o.wallpaper.w);
      s.vars.set('wall.bmp_height', o.wallpaper.h);
    }
    for (const [id, value] of o.config ?? []) s.vars.set(id, value);
    for (const b of prog.binders) this.bind(s, b);
    this.sizes(s);
    this.sync(s, true);
    // Pictures picked by a variable have a size only now.
    if (this.sizes(s)) this.sync(s, true);
    for (const track of prog.tracks) this.play(s, track, 0, track.initPause ? 0 : -1, !track.initPause, !track.initPause);
    this.sync(s, true);
    this.note(s, 'screen', 'The screen wakes');
    for (const track of prog.tracks) this.act(s, track.el, 'init');
    this.root(s, 'init');
    this.sync(s);
    this.root(s, 'resume');
    for (const binder of prog.binders) if (childrenOf(binder, 'Trigger').length && binderRows(binder, s.phone, o.columns)) this.queue(s, FRAME, { kind: 'bind', binder });
    for (const [name, value] of Object.entries(o.start ?? {})) s.vars.set(name, value);
    this.sync(s);
    return s;
  }

  /** `name.bmp_width` and `name.bmp_height` of named pictures. True when one changed. */
  private sizes(s: Sim) {
    let any = false;
    for (const [name, el] of this.prog.named) {
      if (el.tagName !== 'Image') continue;
      const size = this.o.picture?.(pictureName(el, s.vars));
      if (!size || s.vars.get(`${name}.bmp_width`) === size.w) continue;
      s.vars.set(`${name}.bmp_width`, size.w);
      s.vars.set(`${name}.bmp_height`, size.h);
      any = true;
    }
    return any;
  }

  // ----- animations -----

  private play(s: Sim, track: Track, from: number, to: number, loop: boolean, delay: boolean) {
    const place = (x: number) => (x === -1 || x > track.range ? track.range : Math.max(0, x));
    const p: Play = {
      at: s.t + (delay && track.delay ? Math.max(0, evalNumber(track.delay, s.vars)) : 0),
      from: place(from),
      to,
      span: Math.abs(place(to) - place(from)),
      back: from === -1 || (from >= to && to >= 0),
      loop: loop && track.loop && from !== to,
      held: null,
    };
    if (track.worked && !p.loop && !this.prog.repeats(track.el))
      p.latched = track.frames.map((f) =>
        Object.fromEntries(
          Object.entries(f.v)
            .filter(([k]) => !k.startsWith('ease') && k !== 'src')
            .map(([k, x]) => [k, evalNumber(x, s.vars)]),
        ),
      );
    s.plays.set(track.el, p);
    this.expectEnd(s, track, p);
  }

  /** An animation that does not repeat says when it is over. */
  private expectEnd(s: Sim, track: Track, play: Play) {
    if (!play.loop && (track.name || triggersOf(track.el).length)) this.queue(s, play.at + play.span + 1, { kind: 'end', track, play });
  }

  /** "play(…)", "play", "pause" or "resume" on every animation of `name`. */
  private animate(s: Sim, name: string, command: string, tags: string | null) {
    const call = /^\s*(play|pause|resume)\s*(?:\(([\s\S]*)\))?\s*$/.exec(command);
    if (!call) return;
    const list = this.prog.tracksOf(name);
    if (!list.length) return this.hint(s, this.prog.named.has(name) ? `${name} has no animation to ${call[1]}.` : `Nothing here is called ${name}, so "${command}" does nothing.`);
    this.note(s, 'play', `${name}: ${command.trim()}`);
    const args = call[2] === undefined ? null : splitArgs(call[2]).map((a) => a.trim());
    const num = (i: number, other: number) => (args?.[i] ? Math.trunc(evalNumber(args[i], s.vars)) : other);
    for (const track of list) {
      const mine = !tags || tags === '.' || tags.split(',').includes(track.el.getAttribute('tag') ?? '');
      const p = s.plays.get(track.el);
      if (call[1] === 'play' && mine) {
        if (args) this.play(s, track, num(0, 0), num(1, -1), num(2, 0) > 0, num(3, 0) > 0);
        else this.play(s, track, 0, -1, true, true);
      } else if (call[1] !== 'resume') {
        if (p && p.held === null) s.plays.set(track.el, { ...p, held: s.t });
      } else if (mine && p && p.held !== null && (p.loop || p.held - p.at <= p.span)) {
        const on = { ...p, at: p.at + s.t - p.held, held: null };
        s.plays.set(track.el, on);
        this.expectEnd(s, track, on);
      }
    }
  }

  private runTask(s: Sim, task: Task) {
    if (task.kind === 'command') return this.carryOut(s, task.el, task.copy);
    if (task.kind === 'bind') {
      this.bind(s, task.binder);
      this.sync(s);
      for (const tr of childrenOf(task.binder, 'Trigger')) this.fire(s, tr, NO_COPY);
      return;
    }
    // An animation played to its end, unless it was started again or stopped meanwhile.
    const { track, play } = task;
    if (s.plays.get(track.el) !== play) return;
    s.plays.set(track.el, { ...play, held: s.t });
    if (track.name) s.vars.set(`${track.name}.current_frame`, play.to);
    this.act(s, track.el, 'end');
  }

  // ----- the phone's side -----

  /** How far into the song it is, by the second. */
  private songAt(s: Sim) {
    const length = SONGS[s.phone.song]?.length ?? 1;
    const at = s.phone.music === 'playing' ? s.t - s.song : -s.song;
    return Math.floor((((at % length) + length) % length) / 1000) * 1000;
  }

  private phoneTo(s: Sim, set: Partial<PhoneState>, tell = true) {
    const before = s.phone;
    const reached = before.music === 'playing' ? s.t - s.song : -s.song;
    s.phone = { ...before, ...set };
    const { music, song } = s.phone;
    const text = tell ? describeState(set, before) : '';
    if (text) this.note(s, 'phone', text);
    if (music !== before.music || song !== before.song) {
      const at = song !== before.song || before.music === 'off' ? 0 : reached;
      s.song = music === 'playing' ? s.t - at : -at;
    }
    this.sync(s);
    if (music !== before.music) {
      for (const el of this.prog.players) {
        if (el.getAttribute('autoShow') === 'true' && (music === 'off') !== (before.music === 'off')) s.shown.set(el, music !== 'off');
        if ((music === 'playing') !== (before.music === 'playing')) this.act(s, el, music === 'playing' ? 'state_play' : 'state_stop');
      }
    }
    for (const binder of this.prog.binders)
      if ((isNotices(binder) && s.phone.notices !== before.notices) || (isWeather(binder) && s.phone.weather !== before.weather)) this.queue(s, s.t + FRAME, { kind: 'bind', binder });
  }

  private bind(s: Sim, binder: Element) {
    const rows = binderRows(binder, s.phone, this.o.columns);
    if (!rows) return;
    bindRows(binder, rows, (name, value) => void (value === undefined ? s.vars.delete(name) : s.vars.set(name, value)), s.bitmaps);
    for (const list of childrenOf(binder, 'List')) s.rows.set(list.getAttribute('name') ?? '', rows);
  }

  private runInput(s: Sim, input: RunInput) {
    switch (input.kind) {
      case 'touch':
        return this.finger(s, input.type, input.x, input.y);
      case 'sleep':
        return this.screen(s, false);
      case 'wake':
        return this.screen(s, true);
      case 'lock':
        this.screen(s, false);
        return this.screen(s, true);
      case 'phone':
        return this.phoneTo(s, input.set);
      case 'clock': {
        const now = this.clockAt(s);
        s.clock += (input.minutes - now.getHours() * 60 - now.getMinutes()) * 60_000 - now.getSeconds() * 1000;
        return this.note(s, 'phone', `The clock is set to ${[Math.floor(input.minutes / 60), input.minutes % 60].map((x) => String(x).padStart(2, '0')).join(':')}`);
      }
      case 'setting':
        s.vars.set(input.id, input.value);
        this.sync(s);
        return this.note(s, 'phone', input.text);
    }
  }

  private screen(s: Sim, on: boolean) {
    if (s.on === on && !s.unlocked) return;
    if (s.touch) this.finger(s, 'cancel', s.touch.x, s.touch.y);
    const { unlocked } = s;
    s.on = on;
    s.since = s.t;
    s.unlocked = false;
    this.note(s, 'screen', on ? 'The screen wakes' : 'The screen goes off');
    if (!on) {
      if (!unlocked) this.root(s, 'pause');
      return;
    }
    this.sync(s);
    this.root(s, 'resume');
  }

  private unlock(s: Sim, how: string) {
    if (s.unlocked) return;
    this.note(s, 'unlock', how);
    s.unlocked = true;
    s.since = s.t;
    this.root(s, 'pause');
  }

  /** The commands a layout has for the screen waking or going off. */
  private root(s: Sim, action: string) {
    const mine = this.prog.external.filter((tr) => answers(tr, action));
    if (mine.length) this.note(s, 'trigger', `Runs the ${action} commands`);
    for (const tr of mine) this.fire(s, tr, NO_COPY);
  }

  // ----- triggers and commands -----

  /** Run the triggers a piece has for `action`. */
  private act(s: Sim, el: Element, action: string, copy = NO_COPY) {
    for (const tr of triggersOf(el)) if (answers(tr, action)) this.fire(s, tr, copy);
  }

  private fire(s: Sim, trigger: Element, copy: Copy) {
    this.enter(s, copy);
    if (trigger.hasAttribute('condition') && evalNumber(trigger.getAttribute('condition'), s.vars) <= 0) return;
    const [target, property] = [trigger.getAttribute('target'), trigger.getAttribute('property')];
    if (target && property) this.property(s, `${target}.${property}`, trigger.getAttribute('value') ?? '');
    this.commands(s, trigger, copy);
  }

  private commands(s: Sim, parent: Element | undefined, copy: Copy) {
    for (const cmd of Array.from(parent?.children ?? [])) this.command(s, cmd, copy);
  }

  private enter(s: Sim, copy: Copy) {
    for (const [name, value] of copy.set) s.vars.set(name, value);
  }

  private command(s: Sim, cmd: Element, copy: Copy) {
    if (cmd.hasAttribute('condition') && evalNumber(cmd.getAttribute('condition'), s.vars) <= 0) return;
    const delay = cmd.hasAttribute('delay') ? evalNumber(cmd.getAttribute('delay'), s.vars) : 0;
    if (delay > 0) this.queue(s, s.t + delay, { kind: 'command', el: cmd, copy });
    else this.carryOut(s, cmd, copy);
  }

  private carryOut(s: Sim, cmd: Element, copy: Copy) {
    if (!this.depth) {
      if (s.endless.has(cmd)) return;
      this.outer = cmd;
      this.left = MOST_STEPS;
    }
    if (!this.step(s)) return;
    this.depth++;
    try {
      this.run(s, cmd, copy);
    } finally {
      this.depth--;
    }
  }

  /** Count one more command or round of a loop. False when it has to stop here. */
  private step(s: Sim): boolean {
    if (this.left > 0 && this.depth < DEEPEST) {
      this.left--;
      return true;
    }
    this.left = 0;
    const { outer } = this;
    if (outer && !s.endless.has(outer)) {
      s.endless.add(outer);
      const what = [label(outer), outer.getAttribute('target')].filter(Boolean).join(' ');
      this.hint(s, `${what} repeats too often or calls itself without an end. The preview stopped it and leaves it out from here on; on the phone it can freeze the lock screen.`);
    }
    return false;
  }

  private run(s: Sim, cmd: Element, copy: Copy) {
    this.enter(s, copy);
    const get = (name: string) => cmd.getAttribute(name);
    const num = (name: string) => Math.trunc(evalNumber(get(name), s.vars));
    if (cmd.hasAttribute('delayCondition') && evalNumber(get('delayCondition'), s.vars) <= 0) return;
    const target = get('target') ?? '';
    switch (cmd.tagName) {
      case 'VariableCommand': {
        const name = cmd.hasAttribute('nameExp') ? evalString(get('nameExp'), s.vars) : get('name');
        if (!name) return;
        const items = arrayItems(cmd, s.vars, name);
        if (items) return items.forEach(([item, v]) => this.set(s, item, v));
        const value = (get('type') ?? '').startsWith('string') ? evalString(get('expression'), s.vars) : evalNumber(get('expression'), s.vars);
        return this.set(s, name, value);
      }
      case 'Command':
        return this.property(s, target, get('value') ?? '');
      case 'AnimationCommand':
        return this.animate(s, target.replace(/\[.*$/, ''), get('command') ?? '', get('tags'));
      case 'MultiCommand':
      case 'GroupCommand':
        return this.commands(s, cmd, copy);
      case 'IfCommand':
        return this.commands(s, childrenOf(cmd, evalNumber(get('ifCondition'), s.vars) > 0 ? 'Consequent' : 'Alternate')[0], copy);
      case 'LoopCommand': {
        const begin = num('begin');
        const end = cmd.hasAttribute('count') ? begin + num('count') - 1 : num('end');
        // No layout needs more rounds than this; a slip should not hang the preview.
        for (let i = begin; i <= Math.min(end, begin + 999); i++) {
          if (!this.step(s)) return;
          const index = get('indexName');
          if (index) s.vars.set(index, i);
          if (cmd.hasAttribute('loopCondition') && evalNumber(get('loopCondition'), s.vars) <= 0) return;
          this.commands(s, cmd, copy);
        }
        return;
      }
      case 'ExternCommand':
        if (get('command') === 'unlock') return this.unlock(s, 'The layout unlocks the phone');
        return this.note(s, 'phone', `Asks the phone for "${get('command') ?? ''}"`);
      case 'IntentCommand':
        return this.intent(s, cmd);
      case 'BinderCommand': {
        const binder = this.prog.binders.find((b) => b.getAttribute('name') === get('name'));
        if (binder && binderRows(binder, s.phone, this.o.columns)) this.queue(s, s.t + FRAME, { kind: 'bind', binder });
        return;
      }
      case 'SoundCommand':
        return this.note(s, 'sound', `Plays ${get('sound') ?? 'a sound'}`);
      case 'VideoCommand':
        return this.note(s, 'play', `Video ${target}: ${get('command') ?? ''}`);
      case 'MusicCommand':
        return this.music(s, get('command') ?? '');
      case 'ActionCommand': {
        const el = this.prog.named.get(target);
        if (el) this.act(s, el, get('action') ?? '', copy);
        return;
      }
      case 'FunctionCommand':
        return this.commands(s, this.prog.named.get(target), copy);
      default:
        if (cmd.tagName.endsWith('Command') && !SILENT.has(cmd.tagName)) s.unsupported.add(cmd.tagName);
    }
  }

  /** target="name.visibility" or "name.animation", and the phone's own switches. */
  private property(s: Sim, target: string, value: string) {
    if (SWITCHES[target]) return this.note(s, 'phone', `Switches ${SWITCHES[target]} (${value || 'toggle'})`);
    const dot = target.lastIndexOf('.');
    const [name, property] = [target.slice(0, dot), target.slice(dot + 1)];
    if (property === 'animation') return this.animate(s, name, value, null);
    if (property !== 'visibility') return void s.unsupported.add(`Command ${target}`);
    const el = this.prog.named.get(name);
    if (!el) return this.hint(s, `Nothing here is called ${name}, so it cannot be shown or hidden.`);
    const before = switchedTo(el, s.shown, s.phone) ?? el.getAttribute('visibility') !== 'false';
    const on = value === 'toggle' ? !before : value === 'true' || value === 'false' ? value === 'true' : evalNumber(value, s.vars) > 0;
    s.shown.set(el, on);
    if (on !== before) this.note(s, 'show', `${name} is ${on ? 'shown' : 'hidden'}`);
  }

  private intent(s: Sim, cmd: Element) {
    const action = cmd.getAttribute('action') ?? '';
    if (action.endsWith('action_remove_keyguard_notification')) {
      const extra = (what: string) => {
        const e = Array.from(cmd.getElementsByTagName('Extra')).find((x) => x.getAttribute('name')?.endsWith(what));
        return e ? evalNumber(e.getAttribute('expression') ?? e.getAttribute('value'), s.vars) : 0;
      };
      const key = extra('extra_notification_key');
      const notice = s.phone.notices.find((n) => n.key === key);
      if (!notice) return this.hint(s, `There is no notification with the key ${key}.`);
      this.phoneTo(s, { notices: s.phone.notices.filter((n) => n !== notice) }, false);
      if (extra('extra_notification_click') > 0) this.unlock(s, `Opens the notification "${notice.title}"`);
      else this.note(s, 'phone', `Dismisses the notification "${notice.title}"`);
      return;
    }
    const what = cmd.getAttribute('package') || action.replace(/^android\.\w+\.action\./, '') || cmd.getAttribute('class') || 'something';
    if (cmd.getAttribute('broadcast') === 'true') return this.note(s, 'phone', `Sends "${what}"`);
    this.unlock(s, `Opens ${what}`);
  }

  private music(s: Sim, what: string) {
    const { music, song } = s.phone;
    if (/next/.test(what)) this.phoneTo(s, { song: (song + 1) % SONGS.length, music: 'playing' });
    else if (/prev/.test(what)) this.phoneTo(s, { song: (song + SONGS.length - 1) % SONGS.length, music: 'playing' });
    else if (/pause|stop/.test(what)) {
      if (music === 'playing') this.phoneTo(s, { music: 'paused' });
    } else if (/play/.test(what)) this.phoneTo(s, { music: 'playing' });
  }

  // ----- where things are -----

  private visible = (s: Sim, el: Element) => visibleNow(el, s.vars, switchedTo(el, s.shown, s.phone));

  /** An element's box, in its parent's pixels. */
  private box(s: Sim, el: Element) {
    const n = (name: string, other?: string) => evalNumber(el.getAttribute(name) ?? (other ? el.getAttribute(other) : null), s.vars);
    let [x, y, w, h] = [n('x'), n('y'), n('w', 'width'), n('h', 'height')];
    if ((!w || !h) && el.tagName === 'Image') {
      const size = this.o.picture?.(pictureName(el, s.vars));
      w ||= size?.w ?? 0;
      h ||= size?.h ?? 0;
    }
    for (const c of Array.from(el.children)) {
      if (c.tagName !== 'PositionAnimation' && c.tagName !== 'SizeAnimation') continue;
      const track = trackOf(c);
      const p = s.plays.get(c);
      const v = (key: string) => trackValue(track, key, p ? playPosition(p, s.t, track.range) : 0, s.vars, 0, p?.latched);
      if (c.tagName === 'PositionAnimation') {
        x += v('x') ?? 0;
        y += v('y') ?? 0;
      } else {
        w = v('w') ?? w;
        h = v('h') ?? h;
      }
    }
    const [align, alignV] = [el.getAttribute('align'), el.getAttribute('alignV')];
    x -= align === 'center' ? w / 2 : align === 'right' ? w : 0;
    y -= alignV === 'center' ? h / 2 : alignV === 'bottom' ? h : 0;
    return { x, y, w, h };
  }

  private inside(s: Sim, el: Element, x: number, y: number) {
    const b = this.box(s, el);
    return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
  }

  /**
   * Everything under a finger that reacts to it, in the order the phone tells
   * it. What `el` holds counts from (ox, oy). True when a piece keeps the touch
   * to itself.
   */
  private under(s: Sim, el: Element, x: number, y: number, ox: number, oy: number, copy: Copy, out: Press[]): boolean {
    const kids = Array.from(el.children);
    if (this.prog.lastFirst) kids.reverse();
    for (const kid of kids) {
      const tag = kid.tagName;
      const touchable = tag === 'Button' || kid.getAttribute('touchable') === 'true';
      if (!touchable && !HOLDERS.has(tag) && tag !== 'Array' && tag !== 'List') continue;
      this.enter(s, copy);
      if (!this.visible(s, kid)) continue;
      const b = this.box(s, kid);
      const [left, top] = [ox + b.x, oy + b.y];
      if (tag === 'Array') {
        const count = Math.trunc(evalNumber(kid.getAttribute('count'), s.vars));
        for (let i = 0; i < count; i++) if (this.under(s, kid, x, y, left, top, { key: `${copy.key}:${i}`, set: [...copy.set, [kid.getAttribute('indexName') ?? '__i', i]] }, out)) return true;
        continue;
      }
      if (tag === 'List') {
        const rows = s.rows.get(kid.getAttribute('name') ?? '') ?? [];
        const item = childrenOf(kid, 'Item')[0];
        const shape = listShape(kid, s.vars, rows.length);
        const from = top - (s.scrolls.get(kid) ?? 0);
        const row = Math.floor((y - from) / shape.row);
        if (!item || !rows[row] || y < top || y > top + shape.height) continue;
        if (s.touch) s.touch.list = kid;
        const inRow = { key: `${copy.key}:${row}`, set: [...copy.set, ...rowVars(kid, rows[row], row)] };
        this.enter(s, inRow);
        const ib = this.box(s, item);
        if (this.under(s, item, x, y, left + ib.x, from + row * shape.row + ib.y, inRow, out)) return true;
        continue;
      }
      if (isSlider(kid)) {
        const start = childrenOf(kid, 'StartPoint')[0];
        if (start && this.inside(s, start, x - left, y - top)) out.push({ el: kid, copy, ox: left, oy: top });
        continue;
      }
      if (HOLDERS.has(tag)) {
        // What a button draws counts from its parent, unless it says otherwise.
        const own = tag !== 'Button' || kid.getAttribute('alignChildren') === 'true';
        if (this.under(s, kid, x, y, own ? left : ox, own ? top : oy, copy, out)) return true;
        this.enter(s, copy);
      }
      if (!touchable || !this.inside(s, kid, x - ox, y - oy)) continue;
      out.push({ el: kid, copy, ox, oy });
      if (kid.getAttribute('interceptTouch') === 'true') return true;
    }
    return false;
  }

  // ----- the finger -----

  private finger(s: Sim, type: 'down' | 'move' | 'up' | 'cancel', x: number, y: number) {
    if (!s.on || s.unlocked || (type !== 'down' && !s.touch)) return;
    if (type === 'down' && s.touch) this.finger(s, 'cancel', s.touch.x, s.touch.y);
    s.vars.set('touch_x', x);
    s.vars.set('touch_y', y);
    if (type === 'down') {
      s.vars.set('touch_begin_x', x);
      s.vars.set('touch_begin_y', y);
      s.vars.set('touch_begin_time', this.clockAt(s).getTime());
      this.sync(s);
      s.touch = { x, y, lastY: y, list: null, scrolling: false };
      s.pressed = [];
      this.under(s, this.prog.root, x, y, 0, 0, NO_COPY, s.pressed);
      this.note(s, 'touch', s.pressed.length ? `Touches ${s.pressed.map((p) => label(p.el)).join(', ')}` : `Touches ${Math.round(x)}, ${Math.round(y)}: nothing here reacts`);
      for (const p of s.pressed) this.press(s, p, x, y);
      return;
    }
    this.sync(s);
    const touch = s.touch!;
    if (type === 'move') {
      if (touch.list) this.scroll(s, touch.list, x, y);
      for (const p of s.pressed) this.drag(s, p, x, y);
      return;
    }
    const held = s.pressed;
    s.pressed = [];
    s.touch = null;
    const [dx, dy] = [x - touch.x, y - touch.y];
    if (type === 'up' && Math.hypot(dx, dy) > 40) this.note(s, 'touch', `Swiped ${Math.abs(dy) >= Math.abs(dx) ? (dy < 0 ? 'up' : 'down') : dx < 0 ? 'left' : 'right'}`);
    for (const p of held) this.release(s, p, x, y, type === 'up');
  }

  /** A list longer than its height follows the finger, and its rows let go. */
  private scroll(s: Sim, list: Element, x: number, y: number) {
    const touch = s.touch!;
    const rows = s.rows.get(list.getAttribute('name') ?? '') ?? [];
    const shape = listShape(list, s.vars, rows.length);
    const more = rows.length * shape.row - shape.height;
    const [dx, dy] = [Math.abs(x - touch.x), Math.abs(y - touch.y)];
    if (!touch.scrolling && more > 0 && dy > 15 && dy >= dx) {
      touch.scrolling = true;
      const inList = s.pressed.filter((p) => within(p.el, list));
      s.pressed = s.pressed.filter((p) => !inList.includes(p));
      for (const p of inList) this.act(s, p.el, 'cancel', p.copy);
    }
    if (touch.scrolling) s.scrolls.set(list, Math.max(0, Math.min(more, (s.scrolls.get(list) ?? 0) + touch.lastY - y)));
    touch.lastY = y;
  }

  private press(s: Sim, p: Press, x: number, y: number) {
    this.enter(s, p.copy);
    if (isSlider(p.el)) {
      const start = childrenOf(p.el, 'StartPoint')[0];
      const b = this.box(s, start);
      const was = s.slides.get(p.el) ?? { dx: 0, dy: 0 };
      s.slides.set(p.el, { state: 1, dx: was.dx, dy: was.dy, end: null, tx: x - p.ox - b.x - was.dx, ty: y - p.oy - b.y - was.dy });
      this.slideVars(s, p.el);
      for (const point of [start, ...childrenOf(p.el, 'EndPoint')]) for (const a of ['pressed', 'normal_pressed']) this.act(s, point, a, p.copy);
      return;
    }
    if (p.el.tagName === 'Button' && childrenOf(p.el, 'Trigger').length) this.hint(s, `${label(p.el)} has a <Trigger> outside <Triggers>. The phone ignores it there.`);
    for (const el of childrenOf(p.el, 'Pressed')) this.again(s, el);
    this.act(s, p.el, 'down', p.copy);
    const key = this.tapKey(p);
    const tap = s.taps.get(key);
    if (!tap || s.t - tap.at > DOUBLE_MS || Math.hypot(x - tap.x, y - tap.y) > DOUBLE_PX) return;
    s.taps.delete(key);
    this.act(s, p.el, 'double', p.copy);
  }

  private tapKey = (p: Press) => `${this.prog.ord.get(p.el)}${p.copy.key}`;

  /** The animations of a button's look start over when it comes into view. */
  private again(s: Sim, el: Element) {
    for (const e of Array.from(el.getElementsByTagName('*'))) if (isAnimation(e) && e.children.length && !trackOf(e).initPause) this.play(s, trackOf(e), 0, -1, true, true);
  }

  private drag(s: Sim, p: Press, x: number, y: number) {
    this.enter(s, p.copy);
    if (isSlider(p.el)) return void this.slideTo(s, p, x, y);
    if (this.visible(s, p.el)) return this.act(s, p.el, 'move', p.copy);
    s.pressed = s.pressed.filter((q) => q !== p);
    this.act(s, p.el, 'cancel', p.copy);
  }

  private release(s: Sim, p: Press, x: number, y: number, lifted: boolean) {
    this.enter(s, p.copy);
    if (isSlider(p.el)) return this.letGo(s, p, x, y, lifted);
    for (const el of childrenOf(p.el, 'Normal')) this.again(s, el);
    if (!lifted || !this.inside(s, p.el, x - p.ox, y - p.oy)) return this.act(s, p.el, 'cancel', p.copy);
    s.taps.set(this.tapKey(p), { at: s.t, x, y });
    this.act(s, p.el, 'up', p.copy);
    const name = p.el.getAttribute('name') ?? '';
    if (/^music_(prev|next|play|pause)$/.test(name) && inMusic(p.el)) this.music(s, name);
  }

  // ----- sliders and unlockers -----

  private slideVars(s: Sim, el: Element) {
    const name = el.getAttribute('name');
    const slide = s.slides.get(el);
    if (!name || !slide) return;
    s.vars.set(`${name}.state`, slide.state);
    s.vars.set(`${name}.move_x`, slide.dx);
    s.vars.set(`${name}.move_y`, slide.dy);
    s.vars.set(`${name}.move_dist`, Math.hypot(slide.dx, slide.dy));
  }

  /** Follow the finger. False when it strayed too far from the path and the slider let go. */
  private slideTo(s: Sim, p: Press, x: number, y: number): boolean {
    const slide = s.slides.get(p.el);
    if (!slide?.state) return false;
    const start = childrenOf(p.el, 'StartPoint')[0];
    const ends = childrenOf(p.el, 'EndPoint');
    const at = { x: x - p.ox - slide.tx, y: y - p.oy - slide.ty };
    let best: { end: Element | null; x: number; y: number; far: number } | null = null;
    for (const end of ends) {
      const path = childrenOf(end, 'Path')[0];
      const near = path ? nearestOnPath(path, at, s.vars) : null;
      // Without a path the finger may go anywhere; a path it is near to comes first.
      if (!path) best ??= { end: null, ...at, far: Infinity };
      else if (near && near.far < (Number(path.getAttribute('tolerance')) || 150) && near.far < (best?.far ?? Infinity)) best = { end, ...near };
    }
    if (!best) {
      s.pressed = s.pressed.filter((q) => q !== p);
      this.act(s, start, 'cancel', p.copy);
      this.rebound(s, p);
      return false;
    }
    const { x: bx, y: by } = best;
    const home = this.box(s, start);
    const moved: Slide = { ...slide, dx: bx - home.x, dy: by - home.y };
    s.slides.set(p.el, moved);
    this.slideVars(s, p.el);
    const reached = (best.end ? [best.end] : ends.filter((e) => !childrenOf(e, 'Path').length)).find((e) => this.inside(s, e, bx, by)) ?? null;
    s.slides.set(p.el, { ...moved, end: reached, state: reached ? 2 : 1 });
    this.slideVars(s, p.el);
    if (reached !== slide.end) {
      const [was, now] = reached ? ['pressed', 'reached'] : ['reached', 'pressed'];
      for (const point of [start, reached ?? slide.end!]) for (const a of [now, `${was}_${now}`]) this.act(s, point, a, p.copy);
    }
    return true;
  }

  private letGo(s: Sim, p: Press, x: number, y: number, lifted: boolean) {
    const start = childrenOf(p.el, 'StartPoint')[0];
    if (!lifted) {
      this.act(s, start, 'cancel', p.copy);
      return this.rebound(s, p);
    }
    if (!this.slideTo(s, p, x, y)) return;
    const end = s.slides.get(p.el)?.end;
    this.act(s, start, 'release', p.copy);
    if (!end) return this.rebound(s, p);
    this.act(s, end, 'release', p.copy);
    const [intent, command, trigger] = ['Intent', 'Command', 'Trigger'].map((tag) => childrenOf(end, tag)[0]);
    if (intent) this.intent(s, intent);
    else if (command) this.command(s, command, p.copy);
    else if (trigger) this.fire(s, trigger, p.copy);
    this.rebound(s, p, true);
    if (p.el.tagName === 'Unlocker') this.unlock(s, `${label(p.el)} unlocks the phone`);
  }

  /** Back to where it started: at once, or the way the layout asks. */
  private rebound(s: Sim, p: Press, atOnce = false) {
    const slide = s.slides.get(p.el);
    if (!slide) return;
    const start = childrenOf(p.el, 'StartPoint')[0];
    const n = (el: Element, name: string) => evalNumber(el.getAttribute(name), s.vars);
    const eased = start.hasAttribute('easeType') || start.hasAttribute('easeTime');
    const speed = eased ? 0 : n(p.el, 'bounceInitSpeed');
    const slow = n(p.el, 'bounceAcceleration');
    const far = Math.hypot(slide.dx, slide.dy);
    let ms = 0;
    if (!atOnce && far > 0) {
      if (eased) ms = n(start, 'easeTime') || 300;
      else if (speed > 0) while (ms < 5000 && travelled(speed, slow, ms) < far && speed + (slow * ms) / 1000 > 0) ms += 8;
    }
    s.slides.set(p.el, ms ? { ...slide, state: 0, end: null, back: { at: s.t, dx: slide.dx, dy: slide.dy, ms, ease: start.getAttribute('easeType'), speed, slow } } : { ...slide, state: 0, dx: 0, dy: 0, end: null, back: undefined });
    this.slideVars(s, p.el);
    for (const point of [start, ...childrenOf(p.el, 'EndPoint')]) for (const a of ['normal', `${slide.end ? 'reached' : 'pressed'}_normal`]) this.act(s, point, a, p.copy);
  }

  private settleSlides(s: Sim) {
    for (const [el, slide] of s.slides) {
      const b = slide.back;
      if (!b) continue;
      const gone = s.t - b.at;
      if (gone >= b.ms) s.slides.set(el, { ...slide, dx: 0, dy: 0, back: undefined });
      else {
        const p = b.speed ? Math.min(1, travelled(b.speed, b.slow, gone) / Math.hypot(b.dx, b.dy)) : (easing(b.ease) ?? ((v: number) => v))(gone / b.ms);
        s.slides.set(el, { ...slide, dx: b.dx * (1 - p), dy: b.dy * (1 - p) });
      }
      this.slideVars(s, el);
    }
  }
}

// ---------- small helpers ----------

const nextFrame = (t: number) => (Math.floor(t / FRAME) + 1) * FRAME;

/** How far something gets in `ms` that starts at `speed` px/s and changes by `gain` px/s². */
const travelled = (speed: number, gain: number, ms: number) => (speed * ms) / 1000 + (gain * ms * ms) / 2e6;

const answers = (trigger: Element, action: string) => (trigger.getAttribute('action') ?? '').split(',').some((a) => a.trim() === action);

const within = (el: Element, holder: Element) => {
  for (let e: Element | null = el; e; e = e.parentElement) if (e === holder) return true;
  return false;
};

const inMusic = (el: Element) => {
  for (let e = el.parentElement; e; e = e.parentElement) if (e.tagName === 'MusicControl') return true;
  return false;
};

/** What a command last switched a piece to; a music player shows either its play or its pause button. */
export function switchedTo(el: Element, shown: Map<Element, boolean>, phone: PhoneState): boolean | undefined {
  const name = el.getAttribute('name');
  if ((name === 'music_play' || name === 'music_pause') && inMusic(el)) return (phone.music === 'playing') === (name === 'music_pause');
  return shown.get(el);
}

/** `1,ifelse(#a,2,3)` → its two parts. */
function splitArgs(src: string) {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    if (src[i] === "'") quoted = !quoted;
    else if (quoted) continue;
    else if (src[i] === '(') depth++;
    else if (src[i] === ')') depth--;
    else if (src[i] === ',' && !depth) {
      out.push(src.slice(start, i));
      start = i + 1;
    }
  }
  return [...out, src.slice(start)];
}

/** How tall one row of a <List> is, and how much of the list shows. */
export function listShape(list: Element, vars: Vars, rows: number) {
  const item = childrenOf(list, 'Item')[0];
  const row = Math.max(1, evalNumber(item?.getAttribute('h') ?? item?.getAttribute('height'), vars));
  const most = list.getAttribute('maxHeight') ?? list.getAttribute('h');
  return { row, height: most === null ? rows * row : Math.min(rows * row, evalNumber(most, vars)) };
}

/** What the touched row of a <List> gives a layout: `list.selectedId` and `list.<column>`. */
export function rowVars(list: Element, row: Row, index: number): [string, Value][] {
  const name = list.getAttribute('name') ?? '';
  const out: [string, Value][] = [[`${name}.selectedId`, index]];
  for (const part of (list.getAttribute('data') ?? '').split(',')) {
    const [column, type = ''] = part.split(':').map((x) => x.trim());
    if (!column || row[column] === undefined || type === 'bitmap') continue;
    out.push([`${name}.${column}`, /^(int|long|float|double|number)/.test(type) ? Number(row[column]) || 0 : row[column]]);
  }
  return out;
}

/** The nearest point on a slider's path, and how far off it is. */
function nearestOnPath(path: Element, at: { x: number; y: number }, vars: Vars) {
  const n = (el: Element, name: string) => evalNumber(el.getAttribute(name), vars);
  const points = childrenOf(path, 'Position').map((p) => ({ x: n(path, 'x') + n(p, 'x'), y: n(path, 'y') + n(p, 'y') }));
  let best: { x: number; y: number; far: number } | null = null;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    const long = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
    const k = long ? Math.max(0, Math.min(1, ((at.x - a.x) * (b.x - a.x) + (at.y - a.y) * (b.y - a.y)) / long)) : 0;
    const p = { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
    const far = Math.hypot(at.x - p.x, at.y - p.y);
    if (!best || far < best.far) best = { ...p, far };
  }
  return best;
}
