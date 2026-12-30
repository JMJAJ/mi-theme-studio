// Which system the exported theme declares itself for (uiVersion and friends).
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { gapsInWords, metaField, targetGaps, targetOf, THEME_TARGETS } from '../../lib/themeTarget';
import type { MetadataView } from '../../lib/types';
import { makeFor } from '../../state/publish';
import { useStore } from '../../state/store';
import { Fact } from './Fact';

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

  // Without a readable description.xml the list below already says what to fix.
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
    <Fact
      id="theme-target-section"
      label={<label htmlFor="theme-target">Made for</label>}
      note={
        current && gaps.length > 0 ? (
          <span title={`Missing: ${gapsInWords(gaps)}. Publishing from here adds them; add them now if you upload the file yourself.`}>
            Some details missing.{' '}
            <button className="btn-link" disabled={busy} onClick={() => void pick(current.uiVersion)}>Add them</button>
          </span>
        ) : undefined
      }
    >
      <select
        id="theme-target"
        className="select"
        title="Sets the versions in description.xml; it can be undone. Pictures are not converted: Settings, the notification shade and other app parts may need new artwork, so look at the theme on a phone."
        value={current?.uiVersion ?? ''}
        disabled={busy}
        onChange={(e) => void pick(e.target.value)}
      >
        {!current && <option value="" disabled>{declared ? `Other (UI ${declared})` : 'Not set'}</option>}
        {THEME_TARGETS.map((t) => (
          <option key={t.uiVersion} value={t.uiVersion}>{t.label}</option>
        ))}
      </select>
    </Fact>
  );
}
