// Your themes on the Xiaomi Theme Design Station, with their review state, versions
// and change log, and a way to publish a new version of one.
import { useEffect, useState } from 'react';
import { openUrl } from '@tauri-apps/plugin-opener';
import { ChevronDown, ChevronRight, Download, ExternalLink, ImageOff, Loader2, RefreshCw, Send } from 'lucide-react';
import { api, errorMessage, type DesignerProductDetail, type DesignerProductRow, type DesignerVersionRow } from '../../lib/api';
import { formatBytes } from '../../lib/format';
import { useStore } from '../../state/store';
import type { Review } from '../../lib/publishRecord';
import { noteStation, recordOf, useNotes, useRecord } from '../../state/publishNotes';
import { canUpdate, existingEntry, refreshPublished, refusalReasons, reviewState, startPublishing, usePublish, usePublished } from '../../state/publish';

const STATION = 'https://zhuti.designer.intl.xiaomi.com';
/** Themes listed before the rest is folded away. */
const FEW = 3;
const SYSTEMS: Record<string, string> = { V12: 'MIUI 12', V15: 'Xiaomi HyperOS', V17: 'Xiaomi HyperOS 3' };

function when(iso?: string | null): string {
  if (!iso) return '';
  const date = new Date(iso.replace(/\+0000$/, 'Z'));
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** First readable text among the given keys of a loosely typed record. */
function pick(row: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const v = row[key];
    if (typeof v === 'string' && v.trim()) return v;
    if (typeof v === 'number') return String(v);
  }
  return '';
}

export function PublishedThemes() {
  const designer = useStore((s) => s.designer);
  const project = useStore((s) => s.project);
  const { rows, loading, loaded, error } = usePublished();
  const [open, setOpen] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const productId = useRecord()?.productId;

  useEffect(() => {
    if (designer?.signedIn && !loaded && !loading) void refreshPublished();
  }, [designer?.signedIn]);

  // Signing in is offered where publishing starts.
  if (!designer?.signedIn) return null;

  const mine = project ? existingEntry(rows, productId, project.title) : undefined;
  const isThis = (row: DesignerProductRow) => row === mine;
  const sorted = [...rows].sort((a, b) => Number(isThis(b)) - Number(isThis(a)));
  const shown = showAll || sorted.length <= FEW + 1 ? sorted : sorted.slice(0, FEW);

  return (
    <div className="section published">
      <div className="section-head">
        <h2>Your themes in the store</h2>
        <div className="actions">
          <button className="btn btn-sm btn-icon btn-ghost" onClick={() => void refreshPublished()} disabled={loading} title="Look again" aria-label="Look again">
            {loading ? <Loader2 className="spin" /> : <RefreshCw />}
          </button>
          <button className="btn btn-sm btn-ghost" onClick={() => void openUrl(`${STATION}/`)}>
            <ExternalLink /> Design Station
          </button>
        </div>
      </div>

      {error ? (
        <div className="surface surface-pad published-empty">
          <span className="grow err">{error}</span>
          <button className="btn btn-sm" onClick={() => void refreshPublished()}>Try again</button>
        </div>
      ) : loaded && !rows.length ? (
        <div className="surface surface-pad published-empty">
          <span className="grow muted">Nothing published yet. When this theme is ready, use Publish above.</span>
        </div>
      ) : !loaded ? (
        <div className="surface surface-pad published-empty"><Loader2 className="spin" /> <span className="muted">Loading your themes…</span></div>
      ) : (
        <div className="surface published-list">
          {shown.map((row) => (
            <ProductRow key={row.productId} row={row} mine={isThis(row)} open={open === row.productId} onToggle={() => setOpen(open === row.productId ? null : row.productId)} />
          ))}
          {shown.length < sorted.length && (
            <button className="checklist-fold published-rest" onClick={() => setShowAll(true)}>
              <span className="grow">Show your {sorted.length - shown.length} other themes</span>
              <ChevronRight className="muted" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function ProductRow({ row, mine, open, onToggle }: { row: DesignerProductRow; mine: boolean; open: boolean; onToggle: () => void }) {
  const state = reviewState(row);
  const project = useStore((s) => s.project);
  const running = usePublish((s) => s.running);
  const [detail, setDetail] = useState<DesignerProductDetail | null>(null);
  const [versions, setVersions] = useState<DesignerVersionRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setBusy(true);
    setLoadError(null);
    try {
      const [d, v] = await Promise.all([api.designerProduct(row.productId), api.designerProductVersions(row.productId).catch(() => [])]);
      setDetail(d);
      noteStation({ ...row, ...d }, d.versionName ?? undefined, refusalReasons(d.refusalReason));
      setVersions(Array.isArray(v) ? v : []);
      return d;
    } catch (e) {
      setLoadError(errorMessage(e));
      return null;
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (open && !detail && !busy) void load();
  }, [open]);

  const updatable = canUpdate(row);
  const publishUpdate = async () => {
    const d = detail ?? (await load());
    if (d) startPublishing(d);
  };
  const updateTitle = !project
    ? 'Open the theme project first'
    : !updatable
      ? 'Xiaomi accepts a new version once the current review is finished'
      : row.productStatus
        ? `Upload the open project as a new version of ${row.productName}`
        : `Fix what the review asked for and send ${row.productName} again`;

  const why = refusalReasons(detail?.refusalReason);
  const changeLog = detail?.changeLogList ?? [];
  useNotes();
  // What the station no longer shows once a theme has been sent again.
  const past: Review[] = (recordOf({ productId: row.productId, title: row.productName })?.reviews ?? []).filter((r) => r.reasons.length && r.id !== row.auditId).reverse();
  const pack = detail?.originalThemePack;

  return (
    <div className={`published-row ${open ? 'is-open' : ''}`}>
      <button className="published-head" onClick={onToggle} aria-expanded={open}>
        {open ? <ChevronDown className="muted" /> : <ChevronRight className="muted" />}
        {row.showedSnapshot ? <img className="published-thumb" src={row.showedSnapshot} alt="" /> : <span className="published-thumb"><ImageOff /></span>}
        <span className="published-name">
          <b>{row.productName}</b>
          {mine && <span className="badge">This theme</span>}
          <span className="muted">
            {[detail?.versionName ? `v${detail.versionName}` : null, SYSTEMS[row.auditMiuiVersion ?? ''] ?? row.auditMiuiVersion, row.auditType === 'UPDATE' ? 'update' : row.auditType === 'ADD' ? 'new theme' : null, when(row.updateTime)]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
        <span className={`review-chip tone-${state.tone}`} title={state.hint}>{state.label}</span>
      </button>

      {open && (
        <div className="published-body">
          {busy && !detail ? (
            <div className="row muted"><Loader2 className="spin" /> Loading…</div>
          ) : loadError ? (
            <div className="err">{loadError}</div>
          ) : detail ? (
            <>
              {why.length > 0 && (
                <div className="publish-callout is-err">
                  <div>
                    <b>Why it was rejected</b>
                    {why.map((r, i) => <div key={i}>{r}</div>)}
                  </div>
                </div>
              )}
              <div className="published-facts">
                <div><span className="muted">Status</span>{state.label}<span className="field-hint">{state.hint}</span></div>
                <div><span className="muted">Version</span>{detail.versionName || '—'}</div>
                <div><span className="muted">Designer</span>{detail.designerName}{detail.authorName && detail.authorName !== detail.designerName ? ` · author ${detail.authorName}` : ''}</div>
                <div><span className="muted">Tags</span>{detail.tags?.length ? detail.tags.join(', ') : '—'}</div>
                <div><span className="muted">Created</span>{when(detail.createTime) || '—'}</div>
                <div><span className="muted">Proof of copyright</span>{detail.copyrightFilename ? decodeURIComponent(detail.copyrightFilename.replace(/\+/g, ' ')) : '—'}</div>
              </div>
              {detail.description && <p className="published-desc">{detail.description}</p>}

              {past.length > 0 && (
                <>
                  <div className="published-sub">Earlier rejections, kept on this computer</div>
                  <ul className="published-versions">
                    {past.map((r) => (
                      <li key={r.id}>
                        <span className="grow">
                          <b>{r.version || 'Version not noted'}</b> <span className="muted">{when(r.at)}</span>
                          {r.reasons.map((x) => <div key={x.text}>{x.text}</div>)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}

              <div className="published-sub">Versions</div>
              <ul className="published-versions">
                {pack && (
                  <li>
                    <span className="grow">
                      <b>{detail.versionName || 'Current'}</b> <span className="muted">· submitted package · {SYSTEMS[pack.miuiVersion ?? ''] ?? pack.miuiVersion}{pack.size ? ` · ${formatBytes(pack.size)}` : ''}</span>
                    </span>
                    {pack.downloadUri?.startsWith('https://') && (
                      <button className="btn btn-sm" onClick={() => void openUrl(pack.downloadUri!)}><Download /> .mtz</button>
                    )}
                  </li>
                )}
                {(versions ?? []).map((v, i) => (
                  <li key={`v${i}`}>
                    <span className="grow">
                      <b>{SYSTEMS[pick(v, ['miuiVersion', 'version'])] ?? (pick(v, ['miuiVersion', 'version']) || 'Package')}</b>{' '}
                      <span className="muted">{[pick(v, ['versionName']), pick(v, ['productStatus', 'auditState', 'state']), when(pick(v, ['updateTime', 'createTime']))].filter(Boolean).join(' · ')}</span>
                    </span>
                  </li>
                ))}
                {changeLog.map((c, i) => (
                  <li key={`c${i}`}>
                    <span className="grow">
                      <b>{pick(c, ['versionName', 'version']) || 'Update'}</b>{' '}
                      <span className="muted">{when(pick(c, ['createTime', 'updateTime', 'time']))}</span>
                      <div>{pick(c, ['changeLog', 'content', 'log', 'description'])}</div>
                    </span>
                  </li>
                ))}
                {!pack && !(versions ?? []).length && !changeLog.length && <li className="muted">No versions listed yet.</li>}
              </ul>
            </>
          ) : null}

          <div className="row published-actions">
            <button className="btn btn-sm btn-primary" disabled={!project || !updatable || running} title={updateTitle} onClick={() => void publishUpdate()}>
              <Send /> {row.productStatus ? 'Publish new version…' : 'Resubmit…'}
            </button>
            <button className="btn btn-sm" onClick={() => void openUrl(`${STATION}/detail/${row.productId}/?productType=THEME`)}>
              <ExternalLink /> Open on Design Station
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
