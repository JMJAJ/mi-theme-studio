// Motion for lock screen pieces without writing code: presets that become the
// phone's own animation elements, and whole flocks of falling or floating
// pictures (petals, snow, lanterns). Steps are placed on a curve, because the
// phone moves in straight lines between them.
import { insertInto } from './mamlBlocks';
import { elementRange, findStartTag, removeElements, setAttributes } from './mamlEdit';

export type MotionId = 'float' | 'drift' | 'sway' | 'twinkle' | 'spin' | 'rise' | 'fall';
export interface Motion {
  id: MotionId;
  /** One round, in seconds. */
  seconds: number;
  /** How far, in pixels, degrees or percent. */
  amount: number;
}

export interface MotionKind {
  id: MotionId;
  label: string;
  hint: string;
  seconds: number;
  amount: { label: string; unit: string; first: number; min: number; max: number } | null;
}
export const MOTIONS: MotionKind[] = [
  { id: 'float', label: 'Float', hint: 'Gently up and down', seconds: 5, amount: { label: 'Height', unit: 'px', first: 24, min: 4, max: 200 } },
  { id: 'drift', label: 'Drift', hint: 'Side to side', seconds: 9, amount: { label: 'Width', unit: 'px', first: 40, min: 4, max: 400 } },
  { id: 'sway', label: 'Sway', hint: 'Swings from its top, like a hanging lantern', seconds: 4, amount: { label: 'Angle', unit: '°', first: 6, min: 1, max: 45 } },
  { id: 'twinkle', label: 'Twinkle', hint: 'Fades and lights up again', seconds: 3, amount: { label: 'Fades by', unit: '%', first: 60, min: 10, max: 100 } },
  { id: 'spin', label: 'Spin', hint: 'Turns around its middle', seconds: 12, amount: null },
  { id: 'rise', label: 'Rise', hint: 'Up across the whole screen, again and again', seconds: 16, amount: null },
  { id: 'fall', label: 'Fall', hint: 'Down across the whole screen, again and again', seconds: 16, amount: null },
];
export const motionKind = (id: MotionId) => MOTIONS.find((m) => m.id === id)!;
export const firstMotion = (id: MotionId): Motion => ({ id, seconds: motionKind(id).seconds, amount: motionKind(id).amount?.first ?? 0 });

/** What a piece covers on the screen, in layout pixels. */
export interface PieceBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

const round = (v: number) => Math.round(v * 10) / 10;
/** Points on a sine wave, one full round. The first and the last are the same, so it never jumps. */
const wave = (at: (v: number, ms: number) => string, seconds: number, phase = 0, steps = 12) =>
  Array.from({ length: steps + 1 }, (_, i) => at(Math.sin(2 * Math.PI * (phase + i / steps)), Math.round((seconds * 1000 * i) / steps)));

const animation = (tag: string, rows: string[]) => [`<${tag}>`, ...rows.map((r) => `    ${r}`), `</${tag}>`].join('\n');

/** The way across the screen, starting `from` (0–1) of it so nothing pops up when the screen turns on. */
function crossing(seconds: number, from: number, at: (way: number, ms: number) => string, steps = 1): string[] {
  const ms = Math.round(seconds * 1000);
  const rows: string[] = [];
  const turn = Math.round(ms * (1 - from));
  for (let i = 0; i <= steps; i++) rows.push(at(from + ((1 - from) * i) / steps, Math.round((turn * i) / steps)));
  if (from > 0.001) for (let i = 0; i <= steps; i++) rows.push(at((from * i) / steps, turn + 1 + Math.round(((ms - turn - 1) * i) / steps)));
  return rows;
}

/** The animation elements of a motion. `box` is where the piece rests. */
export function motionXml(m: Motion, box: PieceBox): string {
  switch (m.id) {
    case 'float':
      return animation('PositionAnimation', wave((v, ms) => `<Position x="0" y="${round(-v * m.amount)}" time="${ms}"/>`, m.seconds));
    case 'drift':
      return animation('PositionAnimation', wave((v, ms) => `<Position x="${round(v * m.amount)}" y="0" time="${ms}"/>`, m.seconds));
    case 'sway':
      return animation('RotationAnimation', wave((v, ms) => `<Rotation angle="${round(v * m.amount)}" time="${ms}"/>`, m.seconds));
    case 'twinkle':
      return animation('AlphaAnimation', wave((v, ms) => `<Alpha a="${Math.round(255 * (1 - (m.amount / 100) * (0.5 - v / 2)))}" time="${ms}"/>`, m.seconds, 0.25));
    case 'spin':
      return animation('RotationAnimation', ['<Rotation angle="0" time="0"/>', `<Rotation angle="360" time="${Math.round(m.seconds * 1000)}"/>`]);
    case 'rise':
    case 'fall': {
      // From just above the screen to just below it (or back), passing where the piece rests.
      const above = -(box.y + box.h + 40);
      const down = (way: number) => `#screen_height*${Math.round(way * 1000) / 1000}${signed(above + way * (box.h + 80))}`;
      const rest = Math.min(0.99, Math.max(0.01, (box.y + box.h + 40) / (2400 + box.h + 80)));
      const from = m.id === 'fall' ? rest : 1 - rest;
      return animation('PositionAnimation', crossing(m.seconds, from, (way, ms) => `<Position x="0" y="${down(m.id === 'fall' ? way : 1 - way)}" time="${ms}"/>`));
    }
  }
}
const signed = (v: number) => (v < 0 ? `-${round(-v)}` : `+${round(v)}`);

const NOTE = /[ \t]*<!--\s*motion:(\w+) ([\d.]+)s ([\d.]+)\s*-->\n?/;
const moves = (el: Element) => /Animation$/.test(el.tagName) && el.tagName !== 'VariableAnimation';

/** The motion a piece has: one of ours, `other` for animations written by someone else, or none. */
export function readMotion(el: Element): Motion | 'other' | null {
  for (const node of Array.from(el.childNodes)) {
    const m = node.nodeType === 8 ? /^\s*motion:(\w+) ([\d.]+)s ([\d.]+)\s*$/.exec(node.nodeValue ?? '') : null;
    if (m && MOTIONS.some((x) => x.id === m[1])) return { id: m[1] as MotionId, seconds: Number(m[2]), amount: Number(m[3]) };
  }
  return Array.from(el.children).some(moves) ? 'other' : null;
}

/** Give a piece a motion, in place of the one it has; `null` lets it rest. */
export function setMotion(text: string, ordinal: number, el: Element, elements: Element[], motion: Motion | null, box: PieceBox): string {
  const before = readMotion(el);
  let next = removeElements(text, Array.from(el.children).filter(moves).map((c) => elements.indexOf(c)));
  const range = elementRange(next, ordinal);
  if (!range) return text;
  next = next.slice(0, range.start) + next.slice(range.start, range.end).replace(NOTE, '') + next.slice(range.end);
  const turns = (m: Motion | 'other' | null) => m !== null && m !== 'other' && (m.id === 'sway' || m.id === 'spin');
  if (turns(motion)) next = setAttributes(next, ordinal, { pivotX: String(Math.round(box.w / 2)), pivotY: motion!.id === 'sway' ? '0' : String(Math.round(box.h / 2)) });
  else if (turns(before) && !el.getAttribute('rotation') && !el.getAttribute('angle')) next = setAttributes(next, ordinal, { pivotX: null, pivotY: null });
  if (!motion) return tidy(next, ordinal);
  const tag = findStartTag(next, ordinal);
  if (!tag) return text;
  const start = next.slice(tag.start, tag.end);
  if (/\/\s*>$/.test(start)) {
    const pad = /[ \t]*$/.exec(next.slice(0, tag.start))?.[0] ?? '';
    next = `${next.slice(0, tag.start)}${start.replace(/\s*\/\s*>$/, '>')}\n${pad}</${tag.name}>${next.slice(tag.end)}`;
  }
  return insertInto(next, ordinal, `<!-- motion:${motion.id} ${motion.seconds}s ${motion.amount} -->\n${motionXml(motion, box)}`)?.text ?? text;
}

/** `<Image …>\n</Image>` back to `<Image …/>` once nothing is left in it. */
function tidy(text: string, ordinal: number): string {
  const tag = findStartTag(text, ordinal);
  const range = elementRange(text, ordinal);
  if (!tag || !range || range.end === tag.end) return text;
  const inner = text.slice(tag.end, range.end).replace(/<\/[^>]*>$/, '');
  return inner.trim() ? text : `${text.slice(0, tag.end).replace(/>$/, '/>')}${text.slice(range.end)}`;
}

// ---------- falling and floating pictures ----------

export interface Flock {
  way: 'fall' | 'rise' | 'float';
  count: number;
  /** Width of the biggest one, in pixels of a 1080-wide screen. */
  size: number;
  /** How different the sizes are: 0 all alike, 1 from tiny to full size. */
  mix: number;
  /** Seconds for the biggest one to cross the screen. */
  seconds: number;
  /** 0–100 % */
  opacity: number;
  spin: boolean;
}
export const FIRST_FLOCK: Flock = { way: 'fall', count: 14, size: 90, mix: 0.6, seconds: 14, opacity: 90, spin: true };

export interface FlockPicture {
  src: string;
  /** Height / width. */
  ratio: number;
}

/** The same numbers every time, so moving a slider changes one thing only. */
function numbers(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

const attrText = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** A group of pictures on their way across the screen, or bobbing in place. */
export function flockXml(name: string, pictures: FlockPicture[], f: Flock): string {
  const rows = Array.from({ length: f.count }, (_, i) => {
    const next = numbers(977 * (i + 1));
    next();
    const [a, b, c, d, e] = [next(), next(), next(), next(), next()];
    const picture = pictures[i % pictures.length];
    const big = 1 - f.mix * 0.75 * a;
    const [w, h] = [Math.max(4, Math.round(f.size * big)), Math.max(4, Math.round(f.size * big * picture.ratio))];
    // Evenly spread from side to side, in no visible order.
    const lane = ((i * 7) % f.count) + b;
    const x = Math.round((lane / f.count) * (1080 + w * 0.6) - w * 0.8);
    // Small ones are far away: slower and fainter.
    const seconds = f.seconds / (0.55 + 0.45 * big);
    const alpha = Math.round(255 * (f.opacity / 100) * (0.55 + 0.45 * big));
    const swing = (24 + 60 * c) * (c > 0.5 ? 1 : -1);
    const inner =
      f.way === 'float'
        ? [animation('PositionAnimation', wave((v, ms) => `<Position x="${round(v * swing * 0.3)}" y="${round(-v * Math.abs(swing) * 0.7)}" time="${ms}"/>`, seconds * 0.5, d)), animation('AlphaAnimation', wave((v, ms) => `<Alpha a="${Math.round(200 + 55 * v)}" time="${ms}"/>`, seconds * 0.35, e, 6))]
        : [
            animation(
              'PositionAnimation',
              crossing(seconds, d, (way, ms) => `<Position x="${round(Math.sin(way * Math.PI * (2 + 2 * e)) * swing)}" y="#screen_height*${Math.round((f.way === 'fall' ? way : 1 - way) * 1000) / 1000}" time="${ms}"/>`, 8),
            ),
          ];
    if (f.spin) {
      const turn = f.way === 'float' ? wave((v, ms) => `<Rotation angle="${round(v * 10)}" time="${ms}"/>`, seconds * 0.6, e) : wave((v, ms) => `<Rotation angle="${round(v * (30 + 50 * c))}" time="${ms}"/>`, seconds * 0.5, e);
      inner.push(animation('RotationAnimation', turn));
    }
    const y = f.way === 'float' ? `#screen_height*${Math.round((((i * 5) % f.count) + d) * (900 / f.count) + 30) / 1000}` : String(-h);
    const spin = f.spin ? ` pivotX="${Math.round(w / 2)}" pivotY="${Math.round(h / 2)}"` : '';
    return `    <Image x="${x}" y="${y}" w="${w}" h="${h}" src="${attrText(picture.src)}" alpha="${alpha}"${spin}>\n${inner
      .join('\n')
      .split('\n')
      .map((l) => `        ${l}`)
      .join('\n')}\n    </Image>`;
  });
  return `<Group name="${name}">\n${rows.join('\n')}\n</Group>`;
}

/** Put a flock right above the wallpaper, so clocks and texts stay on top of it. Returns the group's ordinal too. */
export function insertFlock(text: string, elements: Element[], pictures: FlockPicture[], flock: Flock): { text: string; ord: number } | null {
  let n = 1;
  while (text.includes(`name="mts_flock_${n}"`)) n++;
  const xml = flockXml(`mts_flock_${n}`, pictures, flock);
  const wall = elements.findIndex((e) => e.tagName === 'Wallpaper' && e.parentElement === elements[0]);
  const range = wall >= 0 ? elementRange(text, wall) : null;
  if (range) {
    const pad = /[ \t]*$/.exec(text.slice(0, range.start))?.[0] ?? '';
    const block = xml.split('\n').map((l) => pad + l).join('\n');
    return { text: `${text.slice(0, range.end)}\n${block}${text.slice(range.end)}`, ord: wall + 1 + elements[wall].getElementsByTagName('*').length };
  }
  const placed = insertInto(text, 0, xml);
  return placed && { text: placed.text, ord: elements.length };
}
