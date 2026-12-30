// Which system the exported theme declares itself for (uiVersion and friends).
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { gapsInWords, metaField, targetGaps, targetOf, THEME_TARGETS } from '../../lib/themeTarget';
import type { MetadataView } from '../../lib/types';
import { makeFor } from '../../state/publish';
import { useStore } from '../../state/store';

export function TargetPicker() {
  const rev = useStore((s) => s.fileIndex.get('description.xml')?.rev);
  const [meta, setMeta] = useState<MetadataView | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let cancelled = false;
    api.metadataGet().then((v) => !cancelled && setMeta(v)).catch(() => !cancelled && setMeta(null));
    return () => {
      cancelled = true;
    };
  }, [rev]);

  // Without a readable description.xml the checklist below already says what to fix.
  if (!meta?.exists || meta.error) return null;
  const current = targetOf(meta);
  const declared = metaField(meta, 'uiVersion');
  const gaps = targetGaps(meta);

  const pick = async (uiVersion: string) => {
    const target = THEME_TARGETS.find((t) => t.uiVersion === uiVersion);
    if (!target) return;
    setBusy(true);
    await makeFor(target);
    setBusy(false);
  };

  return (
    <div className="section" id="theme-target-section">
      <div className="field">
        <label htmlFor="theme-target">Made for</label>
        <select id="theme-target" className="select" style={{ maxWidth: 320 }} value={current?.uiVersion ?? ''} disabled={busy} onChange={(e) => void pick(e.target.value)}>
          {!current && <option value="" disabled>{declared ? `Other (UI ${declared})` : 'Not set'}</option>}
          {THEME_TARGETS.map((t) => (
            <option key={t.uiVersion} value={t.uiVersion}>{t.label}</option>
          ))}
        </select>
        {current && gaps.length > 0 && (
          <span className="field-hint" style={{ color: 'var(--warn)' }}>
            Says UI {current.uiVersion} but lacks {gapsInWords(gaps)}, which Xiaomi’s editor writes and the station checks for.{' '}
            <button className="btn-link" disabled={busy} onClick={() => void pick(current.uiVersion)}>Add them</button>
          </span>
        )}
        <span className="field-hint">
          Sets the versions in <code>description.xml</code>; it can be undone. Artwork is not converted, so check Settings, notification shade and other app parts on a phone if they were drawn for another version.
        </span>
      </div>
    </div>
  );
}
