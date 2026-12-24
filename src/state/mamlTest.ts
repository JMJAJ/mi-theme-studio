// Trying a layout out in the editor: where on the timeline we are, whether time
// is running, and everything done to the phone so far. The drawing asks a run
// (lib/mamlRuntime.ts) for the moment `t` with these `inputs`, so going back
// shows exactly what was there. Nothing here is saved with the theme.
import { create } from 'zustand';
import type { RunInput } from '../lib/mamlRuntime';
import { RESTING_PHONE, type PhoneState } from '../lib/mamlStatePresets';

type Without<T, K extends string> = T extends unknown ? Omit<T, K> : never;
/** Something done to the phone now. */
export type Step = Without<RunInput, 'at'>;

export interface MamlTest {
  /** The manifest being tried out, or null. */
  path: string | null;
  /** The clock when the layout starts. */
  now: Date;
  /** The phone then. */
  phone: PhoneState;
  /** Milliseconds since the layout started. */
  t: number;
  playing: boolean;
  speed: number;
  inputs: readonly RunInput[];
}

export const useMamlTest = create<MamlTest>(() => ({ path: null, now: new Date(), phone: RESTING_PHONE, t: 0, playing: false, speed: 1, inputs: [] }));

/** While playing: the moment `t` was at a time of the computer's own. */
let since = { clock: 0, t: 0 };
const setAt = (t: number, more: Partial<MamlTest> = {}) => {
  since = { clock: performance.now(), t };
  useMamlTest.setState({ t, ...more });
};

/** The moment it is right now, between two drawn frames too. */
export function testTime() {
  const { playing, t, speed } = useMamlTest.getState();
  return playing ? since.t + (performance.now() - since.clock) * speed : t;
}

export const startTest = (path: string, now: Date, phone: PhoneState) => setAt(0, { path, now, phone, inputs: [], playing: true });
export const stopTest = () => useMamlTest.setState({ path: null, playing: false, inputs: [], t: 0 });

/** Let time run on; called for every frame drawn. */
export function tickTest() {
  if (useMamlTest.getState().playing) useMamlTest.setState({ t: testTime() });
}

export const playTest = (playing: boolean) => setAt(testTime(), { playing });
export const setTestSpeed = (speed: number) => setAt(testTime(), { speed });
/** Look at another moment. Time stands still there. */
export const seekTest = (t: number) => setAt(Math.max(0, t), { playing: false });
/** From the start again, with everything done so far happening again. */
export const replayTest = () => setAt(0, { playing: true });
/** From the start again, with nothing done. */
export const clearTest = () => setAt(0, { inputs: [], playing: true });

/** A step on the way of dragging a slider, which the next one replaces. */
const isDrag = (a: Step, b: Step) => (a.kind === 'clock' && b.kind === 'clock') || (a.kind === 'setting' && b.kind === 'setting' && a.id === b.id) || (a.kind === 'phone' && b.kind === 'phone' && ['battery', 'notices'].some((k) => Object.keys(a.set).join() === k && Object.keys(b.set).join() === k));

/** Do something to the phone now. What was done after this moment, before going back to it, is dropped. */
export function act(...steps: Step[]) {
  const at = Math.round(testTime());
  const before = useMamlTest.getState().inputs.filter((i) => i.at <= at);
  const last = before[before.length - 1];
  if (last && steps.length === 1 && at - last.at < 400 && isDrag(last, steps[0])) before.pop();
  setAt(at, { inputs: [...before, ...steps.map((s) => ({ ...s, at }) as RunInput)] });
}

/** How long the timeline is: a while past the last thing done, and never short. */
export const testLength = ({ inputs, t }: Pick<MamlTest, 'inputs' | 't'>) => Math.ceil(Math.max(10_000, (inputs[inputs.length - 1]?.at ?? 0) + 5000, t) / 5000) * 5000;
