// The easing curves a MAML animation frame can ask for with easeType, such as
// "CubicEaseOut" or "BackEaseIn(2)". Standard Penner formulas; the names are
// the ones the phone knows. Each takes 0..1 and gives the eased 0..1 (some
// overshoot on purpose).

type Ease = (p: number) => number;

const power =
  (n: number) =>
  (p: number): number =>
    Math.pow(p, n);

const flip =
  (f: Ease): Ease =>
  (p) =>
    1 - f(1 - p);

const both =
  (f: Ease): Ease =>
  (p) =>
    p < 0.5 ? f(p * 2) / 2 : 1 - f(2 - p * 2) / 2;

const expo: Ease = (p) => (p === 0 ? 0 : p === 1 ? 1 : Math.pow(2, 10 * (p - 1)));
const circ: Ease = (p) => 1 - Math.sqrt(Math.max(0, 1 - p * p));
const sine: Ease = (p) => 1 - Math.cos((p * Math.PI) / 2);

const bounceOut: Ease = (p) => {
  const k = 7.5625;
  if (p < 1 / 2.75) return k * p * p;
  if (p < 2 / 2.75) return k * (p - 1.5 / 2.75) ** 2 + 0.75;
  if (p < 2.5 / 2.75) return k * (p - 2.25 / 2.75) ** 2 + 0.9375;
  return k * (p - 2.625 / 2.75) ** 2 + 0.984375;
};

const back =
  (s: number): Ease =>
  (p) =>
    p * p * ((s + 1) * p - s);

/** An elastic pull, going in or out: `amplitude` below 1 counts as 1, `period` is one swing. */
function elastic(way: 'in' | 'out', amplitude: number, period: number): Ease {
  const a = Math.max(1, amplitude);
  const shift = amplitude < 1 ? period / 4 : (period / (2 * Math.PI)) * Math.asin(1 / a);
  const swing = (x: number) => a * Math.sin(((x - shift) * 2 * Math.PI) / period);
  if (way === 'in') return (p) => (p === 0 || p === 1 ? p : -Math.pow(2, 10 * (p - 1)) * swing(p - 1));
  return (p) => (p === 0 || p === 1 ? p : 1 + Math.pow(2, -10 * p) * swing(p));
}

/** A damped spring that settles at 1. */
function spring(damping: number, response: number): Ease {
  const w0 = (2 * Math.PI) / response;
  const decay = damping * w0;
  const w = Math.sqrt(Math.max(1e-6, w0 * w0 - decay * decay));
  return (p) => 1 - Math.exp(-decay * p) * (Math.cos(w * p) + (decay / w) * Math.sin(w * p));
}

const FAMILY: Record<string, (args: number[]) => Ease> = {
  quad: () => power(2),
  cubic: () => power(3),
  quart: () => power(4),
  quint: () => power(5),
  sine: () => sine,
  expo: () => expo,
  circ: () => circ,
  bounce: () => flip(bounceOut),
};

/** Every curve name the phone knows, for hints and checks. */
export const EASE_NAMES: readonly string[] = ['Linear', 'PhysicBased', ...['Quad', 'Cubic', 'Quart', 'Quint', 'Sine', 'Expo', 'Circ', 'Bounce', 'Back', 'Elastic'].flatMap((f) => ['In', 'Out', 'InOut'].map((d) => `${f}Ease${d}`))];

const cache = new Map<string, Ease | null>();

function build(name: string, args: number[]): Ease | null {
  if (/^linear$/i.test(name)) return (p) => p;
  if (/^physicbased$/i.test(name)) return spring(args[0] ?? 0.9, args[1] ?? 0.3);
  const m = /^(\w+?)Ease(InOut|In|Out)$/i.exec(name);
  if (!m) return null;
  const family = m[1].toLowerCase();
  const way = m[2].toLowerCase();
  if (family === 'back') {
    const s = args[0] ?? 1.70158;
    return way === 'in' ? back(s) : way === 'out' ? flip(back(s)) : both(back(s * 1.525));
  }
  if (family === 'elastic') {
    const a = args[0] ?? 0;
    if (way !== 'inout') return elastic(way as 'in' | 'out', a, args[1] ?? 0.3);
    const into = elastic('in', a, args[1] ?? 0.45);
    const out = elastic('out', a, args[1] ?? 0.45);
    return (p) => (p < 0.5 ? into(p * 2) / 2 : 0.5 + out(p * 2 - 1) / 2);
  }
  const make = FAMILY[family];
  if (!make) return null;
  const f = make(args);
  return way === 'in' ? f : way === 'out' ? flip(f) : both(f);
}

/**
 * The curve for easeType="…". Numbers can follow the name in brackets
 * (`ElasticEaseOut(0.4,1)`) or come from easeParamsExp (`params`). Null for a
 * name the phone does not know: the frame then moves in a straight line.
 */
export function easing(type: string | null | undefined, params?: number[]): Ease | null {
  const text = (type ?? '').trim();
  if (!text) return null;
  const key = params?.length ? `${text}|${params.join()}` : text;
  let f = cache.get(key);
  if (f === undefined) {
    const m = /^(\w+)\s*(?:\(([^)]*)\))?$/.exec(text);
    const own = m?.[2]?.trim() ? m[2].split(',').map(Number).filter(Number.isFinite) : [];
    // In brackets an elastic curve takes its period first, in easeParamsExp its amplitude.
    if (/^elastic/i.test(text) && own.length) own.splice(0, 2, own[1] ?? 0, own[0]);
    f = m ? build(m[1], params?.length ? params : own) : null;
    if (cache.size > 200) cache.clear();
    cache.set(key, f);
  }
  return f;
}
