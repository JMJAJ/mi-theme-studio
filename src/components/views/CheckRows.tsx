// Checks as rows: what needs doing is always in sight with its fix beside it, what is fine
// is one line that opens. A row can hold what it is about and opens on a click.
import { useState, type ReactNode } from 'react';
import { AlertTriangle, ChevronRight, CircleCheck, CircleX } from 'lucide-react';
import { plural } from '../../lib/format';
import type { CheckState } from '../../lib/publishReadiness';

export interface CheckRow {
  id: string;
  state: CheckState;
  title: string;
  why: string;
  fix?: { label: string; run: () => void };
  /** What the row is about, shown below it; such a row is never folded away. */
  more?: ReactNode;
  /** Whether `more` starts open. */
  open?: boolean;
  /** Element id to scroll to. */
  anchor?: string;
}

const RANK: Record<CheckState, number> = { bad: 0, warn: 1, ok: 2 };
const icon = (state: CheckState) => (state === 'ok' ? <CircleCheck className="ok" /> : state === 'warn' ? <AlertTriangle className="warn" /> : <CircleX className="err" />);

function Row({ row, lead }: { row: CheckRow; /** The one to start with. */ lead?: boolean }) {
  // Follows the row until the user opens or closes it.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const open = !!row.more && (chosen ?? !!row.open);
  const text = (
    <>
      {icon(row.state)}
      <span className="grow">
        <span className="checklist-title">
          {row.title}
          {row.more && <ChevronRight className={open ? 'is-open' : ''} />}
        </span>
        <span className="checklist-why">{row.why}</span>
      </span>
    </>
  );
  return (
    <div className="checklist-item" id={row.anchor}>
      <div className="checklist-row">
        {row.more ? (
          <button className="checklist-main" aria-expanded={open} onClick={() => setChosen(!open)}>
            {text}
          </button>
        ) : (
          <div className="checklist-main">{text}</div>
        )}
        {row.fix && (
          <button className={`btn btn-sm ${lead ? 'btn-primary' : ''}`} onClick={row.fix.run}>
            {row.fix.label}
          </button>
        )}
      </div>
      {open && <div className="checklist-more">{row.more}</div>}
    </div>
  );
}

/** One plain list, the pressing ones first. */
export function CheckRows({ rows }: { rows: CheckRow[] }) {
  return (
    <div className="surface checklist-list">
      {[...rows].sort((a, b) => RANK[a.state] - RANK[b.state]).map((r) => (
        <Row key={r.id} row={r} />
      ))}
    </div>
  );
}

/** A list for what has to be fixed, one for what is worth a look, and the rest on a line. */
export function CheckGroups({ rows, later }: { rows: CheckRow[]; /** This version is sent; what is open is for the next one. */ later?: boolean }) {
  const [showFine, setShowFine] = useState(false);
  const of = (state: CheckState) => rows.filter((r) => r.state === state);
  const [bad, warn, ok] = [of('bad'), of('warn'), of('ok')];
  const fine = ok.filter((r) => !r.more);
  const group = (title: string, tone: string, list: CheckRow[]) =>
    list.length > 0 && (
      <section className="section">
        <div className="section-head">
          <h2>{title}</h2>
          <span className={`todo-count tone-${tone}`}>{list.length}</span>
        </div>
        <div className="surface checklist-list">
          {list.map((r, i) => (
            <Row key={r.id} row={r} lead={tone === 'err' && i === 0} />
          ))}
        </div>
      </section>
    );
  return (
    <>
      {group(later ? 'Fix for the next version' : 'Fix first', 'err', bad)}
      {group(later ? 'Worth a look for the next version' : 'Worth a look', 'warn', warn)}
      {ok.length > 0 && (
        <div className="surface checklist-list checklist-fine">
          {ok.filter((r) => r.more).map((r) => (
            <Row key={r.id} row={r} />
          ))}
          {fine.length > 0 && (
            <button className="checklist-fold" aria-expanded={showFine} onClick={() => setShowFine((v) => !v)}>
              <CircleCheck className="ok" />
              <span className="grow">{ok.length === rows.length && fine.length === ok.length ? `All ${plural(fine.length, 'check')} are fine` : `${plural(fine.length, 'check')} ${fine.length === 1 ? 'is' : 'are'} fine`}</span>
              <ChevronRight className={`muted ${showFine ? 'is-open' : ''}`} />
            </button>
          )}
          {showFine && fine.map((r) => <Row key={r.id} row={r} />)}
        </div>
      )}
    </>
  );
}
