// A list of checks: what needs doing comes first and is always in sight, what is fine
// is one line that opens.
import { useState } from 'react';
import { AlertTriangle, ChevronRight, CircleCheck, CircleX } from 'lucide-react';
import { plural } from '../../lib/format';
import type { CheckState } from '../../lib/publishReadiness';

export interface CheckRow {
  id: string;
  state: CheckState;
  title: string;
  why: string;
  fix?: { label: string; run: () => void };
}

const RANK: Record<CheckState, number> = { bad: 0, warn: 1, ok: 2 };

function Row({ row }: { row: CheckRow }) {
  return (
    <div className="checklist-row">
      {row.state === 'ok' ? <CircleCheck className="ok" /> : row.state === 'warn' ? <AlertTriangle className="warn" /> : <CircleX className="err" />}
      <div className="grow">
        <div className="checklist-title">{row.title}</div>
        <div className="muted">{row.why}</div>
      </div>
      {row.fix && (
        <button className="btn btn-sm" onClick={row.fix.run}>
          {row.fix.label}
        </button>
      )}
    </div>
  );
}

export function CheckRows({ rows, all = false }: { rows: CheckRow[]; all?: boolean }) {
  const [open, setOpen] = useState(false);
  const todo = rows.filter((r) => all || r.state !== 'ok').sort((a, b) => RANK[a.state] - RANK[b.state]);
  const fine = all ? [] : rows.filter((r) => r.state === 'ok');
  return (
    <div className="surface checklist-list">
      {todo.map((r) => (
        <Row key={r.id} row={r} />
      ))}
      {fine.length > 0 && (
        <button className="checklist-fold" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <CircleCheck className="ok" />
          <span className="grow">{todo.length ? `${plural(fine.length, 'other check')} fine` : `All ${plural(fine.length, 'check')} fine`}</span>
          <ChevronRight className={`muted ${open ? 'is-open' : ''}`} />
        </button>
      )}
      {open && fine.map((r) => <Row key={r.id} row={r} />)}
    </div>
  );
}
