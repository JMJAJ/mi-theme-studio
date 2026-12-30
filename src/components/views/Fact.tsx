import type { ReactNode } from 'react';

/** One thing worth knowing: what it is, the answer, and what can be done about it. */
export function Fact({ label, children, note, id }: { label: ReactNode; children: ReactNode; note?: ReactNode; id?: string }) {
  return (
    <div className="check-fact" id={id}>
      <span className="check-fact-label">{label}</span>
      <span className="check-fact-value">{children}</span>
      {note && <span className="check-fact-note">{note}</span>}
    </div>
  );
}
