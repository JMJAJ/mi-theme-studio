// "Ready to publish?": the score with what is still open, on Check & export and along the
// publish steps, and what reviewers said last time as a list to tick off.
import { useState } from 'react';
import { ChevronRight, Loader2, Plus, X } from 'lucide-react';
import type { Check, Verdict } from '../../lib/publishReadiness';
import { reasonTarget, rejectedReview, type ReasonTarget } from '../../lib/publishRecord';
import * as A from '../../state/actions';
import { startPublishing } from '../../state/publish';
import { dropReason, noteReason, setReasonDone, useRecord } from '../../state/publishNotes';
import { runFix, useReadiness, type Readiness } from '../../state/readiness';
import { CheckRows, type CheckRow } from './CheckRows';
import { openPreviews } from './PreviewGenerator';

const toneOf = (v: Verdict) => (v.bad ? 'err' : v.warn ? 'warn' : 'ok');
const rowsOf = (checks: Check[]): CheckRow[] => checks.map(({ id, state, title, why, fix }) => ({ id, state, title, why, fix: fix && { label: fix.label, run: () => runFix(fix.to) } }));

function Ring({ verdict }: { verdict: Verdict }) {
  return (
    <span className={`ready-ring tone-${toneOf(verdict)}`} style={{ '--part': `${verdict.score}%` } as React.CSSProperties} role="img" aria-label={`Publish readiness ${verdict.score} of 100`}>
      <b>{verdict.score}</b>
    </span>
  );
}

/** On Check & export. */
export function ReadinessSection() {
  const ready = useReadiness();
  return (
    <div className="section checklist" id="publish-readiness">
      <div className="ready-head">
        {ready ? <Ring verdict={ready.verdict} /> : <Loader2 className="spin muted" />}
        <div className="grow">
          <h2>Ready to publish?</h2>
          <span className={ready ? toneOf(ready.verdict) : 'muted'}>{ready ? ready.verdict.text : 'Looking at the theme…'}</span>
        </div>
      </div>
      {ready && <CheckRows rows={rowsOf(ready.checks)} />}
      <p className="field-hint ready-note">The score counts what this app can check. Xiaomi’s reviewers decide, and look at the design as well.</p>
      <ReviewNotes />
    </div>
  );
}

/** Along the publish steps: one line that opens. On the last step what is open is always shown. */
export function ReadinessStrip({ full }: { full?: boolean }) {
  const ready = useReadiness();
  const [open, setOpen] = useState(false);
  if (!ready) return null;
  const { checks, verdict } = ready;
  const todo = checks.filter((c) => c.state !== 'ok');
  const shown = full || open;
  return (
    <div className="ready-strip">
      <button className="ready-strip-head" onClick={() => setOpen((v) => !v)} disabled={full || !todo.length} aria-expanded={shown && todo.length > 0}>
        <Ring verdict={verdict} />
        <span className="grow">
          <b className={toneOf(verdict)}>{verdict.text}</b>
          {!shown && todo.length > 0 && <span className="muted">{todo.map((c) => c.title).join(' · ')}</span>}
        </span>
        {!full && todo.length > 0 && <ChevronRight className={`muted ${open ? 'is-open' : ''}`} />}
      </button>
      {shown && todo.length > 0 && <CheckRows rows={rowsOf(todo)} all />}
    </div>
  );
}

/** The checks about the proof of copyright, beside the files they are about. */
export function ProofChecks({ ready }: { ready: Readiness | null }) {
  const checks = ready?.checks.filter((c) => c.group === 'proof') ?? [];
  // The buttons lead to this very step.
  return checks.length ? <CheckRows rows={rowsOf(checks).map((c) => ({ ...c, fix: undefined }))} all /> : null;
}

const GO: Record<ReasonTarget, { label: string; run: () => void }> = {
  proof: { label: 'Proof of copyright', run: () => startPublishing(undefined, 'proof') },
  previews: { label: 'Draw previews', run: () => openPreviews({ draw: 'all' }) },
  details: { label: 'Store details', run: () => startPublishing(undefined, 'details') },
  icons: { label: 'Icons', run: () => A.goTo('design', 'icons') },
  lockscreen: { label: 'Lock screen', run: () => A.goTo('design', 'lockscreen') },
  wallpapers: { label: 'Wallpapers', run: () => A.goTo('design', 'wallpapers') },
};

const day = (iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined, { dateStyle: 'medium' });
};

/** Why the last review was turned down, kept with the theme and ticked off one by one. */
export function ReviewNotes({ addable = true }: { addable?: boolean }) {
  const review = rejectedReview(useRecord());
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const add = () => {
    if (text.trim()) noteReason(text);
    setText('');
    setAdding(false);
  };
  if (!review && !addable) return null;
  const left = review?.reasons.filter((r) => !r.done).length ?? 0;
  return (
    <div id="review-notes" className={review ? 'review-notes' : undefined}>
      {review && (
        <>
          <div className="review-notes-head">
            <b>What the last review asked for</b>
            <span className="muted">{[review.version && `version ${review.version}`, day(review.at)].filter(Boolean).join(', ')}</span>
            <span className="grow" />
            <span className={left ? 'err' : 'ok'}>{left ? `${left} of ${review.reasons.length} open` : 'All dealt with'}</span>
          </div>
          {review.reasons.map((r) => {
            const target = reasonTarget(r.text);
            return (
              <div key={r.text} className={`review-reason ${r.done ? 'is-done' : ''}`}>
                <label className="grow">
                  <input type="checkbox" checked={r.done} onChange={(e) => setReasonDone(review.id, r.text, e.target.checked)} />
                  <span>{r.text}</span>
                </label>
                {target && !r.done && (
                  <button className="btn btn-sm" onClick={GO[target].run}>
                    {GO[target].label}
                  </button>
                )}
                <button className="btn btn-sm btn-icon" aria-label="Remove this reason" title="Remove" onClick={() => dropReason(review.id, r.text)}>
                  <X />
                </button>
              </div>
            );
          })}
        </>
      )}
      {addable &&
        (adding ? (
          <div className="row review-add">
            <input
              className="input grow"
              autoFocus
              value={text}
              maxLength={600}
              placeholder="What did they write?"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') add();
                if (e.key === 'Escape') setAdding(false);
              }}
            />
            <button className="btn btn-sm" onClick={add} disabled={!text.trim()}>
              Add
            </button>
          </div>
        ) : (
          <button className="btn-link review-add-link" onClick={() => setAdding(true)}>
            <Plus /> {review ? 'Add another reason' : 'Note what a reviewer said'}
          </button>
        ))}
    </div>
  );
}
