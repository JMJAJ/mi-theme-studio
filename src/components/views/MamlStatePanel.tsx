// Trying a lock screen or widget out: the glass that turns the mouse into a
// finger, the timeline under the phone, and the panel that changes what the
// phone is doing (battery, music, notifications, weather, screen) and tells
// what the layout did about it.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, Eye, Hand, ListRestart, Lock, Moon, Pause, Play, Rocket, SkipBack, SkipForward, Smartphone, StepForward, Sun, Unlock, Variable, Volume2, Zap, type LucideIcon } from 'lucide-react';
import type { LogKind, RunView } from '../../lib/mamlRuntime';
import type { ThemeSetting } from '../../lib/mamlSettings';
import { systemVars } from '../../lib/maml';
import { NOTICES, POWER, RESTING_PHONE, SONGS, STATE_PRESETS, WEATHERS, type PhoneState } from '../../lib/mamlStatePresets';
import { act, clearTest, playTest, replayTest, seekTest, setTestSpeed, testLength, testTime, tickTest, useMamlTest } from '../../state/mamlTest';
import { useAodLayout } from './AodPreview';

/** Lets time run while the test plays, about as often as the phone draws. */
export function useTestClock() {
  const playing = useMamlTest((s) => s.playing);
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = 0;
    const frame = (ts: number) => {
      if (ts - last > 30) {
        last = ts;
        tickTest();
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [playing]);
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(ms < 100_000 ? 2 : 1)} s`;

// ---------- the glass over the phone ----------

/** Covers the phone while testing: the mouse is a finger, and a finger being replayed shows as a dot. */
export function TestGlass({ view, scale }: { view: RunView; scale: number }) {
  const down = useRef(false);
  const lastMove = useRef(0);
  const at = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: Math.round((e.clientX - r.left) / scale), y: Math.round((e.clientY - r.top) / scale) };
  };
  const lift = (type: 'up' | 'cancel') => (e: React.PointerEvent) => {
    if (!down.current) return;
    down.current = false;
    act({ kind: 'touch', type, ...at(e) });
  };
  return (
    <div
      className="maml-glass"
      onPointerDown={(e) => {
        if (e.button !== 0 || !view.on || view.unlocked) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        down.current = true;
        playTest(true);
        act({ kind: 'touch', type: 'down', ...at(e) });
      }}
      onPointerMove={(e) => {
        if (!down.current || e.timeStamp - lastMove.current < 15) return;
        lastMove.current = e.timeStamp;
        act({ kind: 'touch', type: 'move', ...at(e) });
      }}
      onPointerUp={lift('up')}
      onPointerCancel={lift('cancel')}
    >
      {view.finger && <span className="maml-finger" style={{ left: view.finger.x * scale, top: view.finger.y * scale }} />}
      {view.unlocked && (
        <div className="maml-unlocked">
          <Unlock />
          <strong>Unlocked</strong>
          <span>{view.log.findLast((e) => e.kind === 'unlock')?.text}</span>
          <button className="btn btn-sm btn-primary" onClick={() => (playTest(true), act({ kind: 'lock' }))}>
            <Lock /> Lock again
          </button>
        </div>
      )}
      {!view.on && (
        <button className="btn btn-sm maml-wake" onClick={() => (playTest(true), act({ kind: 'wake' }))}>
          <Sun /> Wake the screen
        </button>
      )}
    </div>
  );
}

// ---------- the timeline ----------

/** Restart, play, step, speed, and a slider over everything that happened. */
export function TestTimeline() {
  const { t, playing, speed, inputs } = useMamlTest();
  const length = testLength({ inputs, t });
  const marks = inputs.filter((i) => i.kind !== 'touch' || i.type === 'down');
  return (
    <div className="maml-time" role="group" aria-label="Timeline of the test">
      <button className="tb-icon" title="From the start again: everything you did happens again" aria-label="Replay from the start" onClick={replayTest}>
        <SkipBack />
      </button>
      <button className="tb-icon is-main" title={playing ? 'Stop time' : 'Let time run'} aria-label={playing ? 'Stop time' : 'Let time run'} onClick={() => playTest(!playing)}>
        {playing ? <Pause /> : <Play />}
      </button>
      <button className="tb-icon" title="One frame on (33 ms)" aria-label="One frame on" onClick={() => seekTest(testTime() + 33)}>
        <StepForward />
      </button>
      <div className="maml-track">
        <input type="range" min={0} max={length} step={1} value={Math.min(length, t)} onChange={(e) => seekTest(Number(e.target.value))} aria-label="Moment of the test" aria-valuetext={seconds(t)} />
        {marks.map((m, i) => (
          <i key={i} className={`is-${m.kind}`} style={{ left: `${(m.at / length) * 100}%` }} title={seconds(m.at)} />
        ))}
      </div>
      <span className="mono maml-clock">{seconds(t)}</span>
      <select className="select" value={speed} onChange={(e) => setTestSpeed(Number(e.target.value))} aria-label="Speed">
        {[0.1, 0.25, 0.5, 1, 2, 4].map((v) => (
          <option key={v} value={v}>
            {v}×
          </option>
        ))}
      </select>
    </div>
  );
}

// ---------- the panel ----------

const LOG_ICONS: Record<LogKind, LucideIcon> = { touch: Hand, trigger: Zap, set: Variable, play: Play, show: Eye, open: Rocket, sound: Volume2, unlock: Unlock, screen: Sun, phone: Smartphone, note: AlertTriangle };
/** What the short log leaves out. */
const DETAILS = new Set<LogKind>(['set', 'trigger', 'play']);

function Row({ label, value, children }: { label: string; value?: ReactNode; children: ReactNode }) {
  return (
    <div className="mt-row">
      <span className="mt-name">
        {label}
        {value !== undefined && <b>{value}</b>}
      </span>
      {children}
    </div>
  );
}

function Choice<T extends string | number>({ label, value, options, onPick }: { label: string; value: T; options: [T, string][]; onPick: (v: T) => void }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} aria-pressed={v === value} onClick={() => v !== value && onPick(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** One of the theme's own settings, as its page on the phone offers it. */
function Setting({ of, value }: { of: ThemeSetting; value: string | number }) {
  const set = (v: string | number) => {
    const says = of.kind === 'switch' ? (v ? 'on' : 'off') : (of.options.find((o) => o.value === String(v))?.label ?? v);
    act({ kind: 'setting', id: of.id, value: v, text: `The theme’s setting “${of.label}” is now ${says}` });
  };
  const number = typeof of.value === 'number';
  if (of.kind === 'switch')
    return (
      <label className="check" title={of.hint || undefined}>
        <input type="checkbox" checked={Number(value) > 0} onChange={(e) => set(e.target.checked ? 1 : 0)} /> {of.label}
      </label>
    );
  return (
    <Row label={of.label}>
      {of.kind === 'choice' ? (
        <select className="select" value={String(value)} onChange={(e) => set(number ? Number(e.target.value) : e.target.value)} aria-label={of.label}>
          {of.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ) : (
        <input className="input" type={of.kind === 'number' ? 'number' : 'text'} step="any" value={value} onChange={(e) => set(of.kind === 'number' ? Number(e.target.value) || 0 : e.target.value)} aria-label={of.label} />
      )}
    </Row>
  );
}

export function MamlStatePanel({ view, lock, settings }: { view: RunView; lock: boolean; settings: ThemeSetting[] }) {
  const { t, inputs } = useMamlTest();
  const aod = useAodLayout();
  const [all, setAll] = useState(true);
  const [find, setFind] = useState('');
  const { phone } = view;
  const set = (change: Partial<PhoneState>) => act({ kind: 'phone', set: change });
  const minutes = view.now.getHours() * 60 + view.now.getMinutes();
  const log = view.log.filter((e) => all || !DETAILS.has(e.kind)).slice(-120).reverse();
  const later = inputs.filter((i) => i.at > t && (i.kind !== 'touch' || i.type === 'down')).length;

  const system = systemVars(1, 1, view.now);
  const names = [...view.vars.keys()].filter((n) => (find ? n.toLowerCase().includes(find.toLowerCase()) : !system.has(n) && !n.includes('[') && !n.endsWith('.bmp_width') && !n.endsWith('.bmp_height'))).sort((a, b) => a.localeCompare(b));
  const more = names.length - 40;

  return (
    <aside className="mi mt" aria-label="Test">
      <div className="mi-head">
        <Hand />
        <strong className="grow">Trying it out</strong>
      </div>
      <p className="muted mi-hint">Tap, double-tap, hold and swipe the {lock ? 'phone' : 'layout'} with the mouse. Drag the timeline to look at any moment again.</p>
      {later > 0 && <p className="mt-later">You are back at {seconds(t)}. Doing something here replaces the {later === 1 ? 'step' : `${later} steps`} that came after.</p>}
      {view.unsupported.length > 0 && (
        <p className="mt-later">
          <AlertTriangle /> Runs on the phone but not here: {view.unsupported.join(', ')}
        </p>
      )}

      <section className="mi-section">
        <div className="mi-label">What the phone is doing</div>
        <div className="mi-chips">
          {STATE_PRESETS.map((p) => (
            <button key={p.id} className="chip" title={p.hint} onClick={() => act({ kind: 'phone', set: { ...RESTING_PHONE, ...p.set } }, ...(p.clock === undefined ? [] : [{ kind: 'clock' as const, minutes: p.clock }]))}>
              {p.label}
            </button>
          ))}
        </div>
        {lock && (
          <Row label="Screen">
            <div className="mt-btns">
              <button className="btn btn-sm" onClick={() => act({ kind: view.on ? 'sleep' : 'wake' })} title={view.on ? `The screen goes off and shows ${aod ? 'the theme’s always-on display' : 'a plain always-on display (this theme has none of its own)'}` : 'Back to the lock screen'}>
                {view.on ? <Moon /> : <Sun />} {view.on ? 'Turn off' : 'Wake'}
              </button>
              <button className="btn btn-sm" onClick={() => act({ kind: 'lock' })} title="Off and on again: the layout’s wake-up commands and intro run once more">
                <Lock /> Lock and wake
              </button>
            </div>
          </Row>
        )}
        <Row label="Time" value={`${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`}>
          <input type="range" min={0} max={1439} value={minutes} onChange={(e) => act({ kind: 'clock', minutes: Number(e.target.value) })} aria-label="Time of day" />
        </Row>
        <Row label="Battery" value={`${phone.battery}%`}>
          <input type="range" min={1} max={100} value={phone.battery} onChange={(e) => set({ battery: Number(e.target.value) })} aria-label="Battery level" />
        </Row>
        <select className="select" value={phone.power} onChange={(e) => set({ power: Number(e.target.value) })} aria-label="Battery state">
          {POWER.map((label, i) => (
            <option key={label} value={i}>
              {label}
            </option>
          ))}
        </select>
        <Row label="Music" value={phone.music === 'off' ? undefined : SONGS[phone.song]?.title}>
          <div className="mt-btns">
            <Choice label="Music" value={phone.music} options={[['off', 'Off'], ['playing', 'Playing'], ['paused', 'Paused']]} onPick={(music) => set({ music })} />
            <button className="tb-icon" disabled={phone.music === 'off'} title="Next song" aria-label="Next song" onClick={() => set({ song: (phone.song + 1) % SONGS.length })}>
              <SkipForward />
            </button>
          </div>
        </Row>
        <Row label="Notifications" value={phone.notices.length}>
          <input type="range" min={0} max={NOTICES.length} value={phone.notices.length} onChange={(e) => set({ notices: NOTICES.slice(0, Number(e.target.value)) })} aria-label="Notifications" />
        </Row>
        <Row label="Weather">
          <select className="select" value={phone.weather ?? ''} onChange={(e) => set({ weather: e.target.value || null })} aria-label="Weather">
            <option value="">As in the preview</option>
            {WEATHERS.map((w) => (
              <option key={w.id} value={w.id}>
                {w.label}, {w.temp}℃
              </option>
            ))}
          </select>
        </Row>
        <div className="mi-grid">
          {(
            [
              ['sms', 'Unread messages'],
              ['calls', 'Missed calls'],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="mi-field">
              <span>{label}</span>
              <input className="input" type="number" min={0} max={99} value={phone[key]} onChange={(e) => set({ [key]: Math.min(99, Math.max(0, Math.trunc(Number(e.target.value) || 0))) })} />
            </label>
          ))}
        </div>
      </section>

      {settings.length > 0 && (
        <section className="mi-section">
          <div className="mi-label">The theme’s own settings</div>
          {settings.map((x) => (
            <Setting key={x.id} of={x} value={view.vars.get(x.id) ?? x.value} />
          ))}
        </section>
      )}

      <section className="mi-section">
        <div className="mt-head">
          <div className="mi-label grow">What happened</div>
          <button className="chip" aria-pressed={all} onClick={() => setAll(!all)} title="Also list the variables, animations and triggers behind it">
            Details
          </button>
          <button className="tb-icon" title="Forget everything and start again" aria-label="Start again" onClick={clearTest}>
            <ListRestart />
          </button>
        </div>
        <ol className="mt-log">
          {log.map((e, i) => {
            const Icon = LOG_ICONS[e.kind];
            return (
              <li key={`${view.log.length}-${i}`} className={`is-${e.kind}`}>
                <button onClick={() => seekTest(e.at)} title={`Go to ${seconds(e.at)}`}>
                  <Icon />
                  <span>{e.text}</span>
                  <span className="faint mono">{(e.at / 1000).toFixed(2)}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </section>

      <section className="mi-section">
        <div className="mi-label">Variables now</div>
        <input className="input" value={find} placeholder="Find a variable, such as touch_x" onChange={(e) => setFind(e.target.value)} aria-label="Find a variable" />
        <dl className="mt-vars">
          {names.slice(0, 40).map((n) => (
            <div key={n}>
              <dt title={n}>{n}</dt>
              <dd title={String(view.vars.get(n))}>{((v) => (typeof v === 'number' ? +v.toFixed(3) : `“${v}”`))(view.vars.get(n)!)}</dd>
            </div>
          ))}
        </dl>
        {more > 0 && <p className="faint">{more} more. Type part of a name to find one.</p>}
      </section>
    </aside>
  );
}
