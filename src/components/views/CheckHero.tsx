// The top of Check & export: the theme as the store shows it, whether it is ready in one
// line, the two ways out of the app, and the few facts that belong to them.
import { useEffect, useMemo, useRef } from 'react';
import { Clock, Download, ImagePlus, ListChecks, Loader2, MoreHorizontal, Send } from 'lucide-react';
import { resourceUrl } from '../../lib/api';
import type { Outlook } from '../../lib/exportReadiness';
import { formatBytes, plural } from '../../lib/format';
import type { ProjectSnapshot } from '../../lib/types';
import * as A from '../../state/actions';
import { runCommand } from '../../state/commands';
import { exportProof, refreshPublished, reviewState, signIn, startPublishing, usePublish, usePublished } from '../../state/publish';
import type { Readiness } from '../../state/readiness';
import { useStore } from '../../state/store';
import { openContextMenu } from '../common/Menu';
import { Fact } from './Fact';
import { previewImages } from './PartArt';
import { openPreviews } from './PreviewGenerator';
import { findWallpaper } from './PreviewView';
import { Ring } from './PublishReadiness';
import { TargetPicker } from './TargetPicker';

export function CheckHero({ project, ready, look }: { project: ProjectSnapshot; ready: Readiness | null; look: Outlook | null }) {
  const validating = useStore((s) => s.validating);
  const waiting = !!ready?.waiting;
  const entry = ready?.entry ?? null;
  return (
    <section className={`hero check-hero tone-${look?.tone ?? 'none'}`}>
      <Cover project={project} />
      <div className="hero-body">
        <div className="check-top">
          <span className="hero-kicker">Check & export</span>
          <button className="btn btn-sm btn-ghost" onClick={() => void A.runValidation(false)} disabled={validating} title="Look for broken XML, damaged pictures and missing files again">
            {validating ? <Loader2 className="spin" /> : <ListChecks />} Check again
          </button>
          <MoreMenu />
        </div>
        <div className="check-verdict" role="status">
          {!ready || !look ? (
            <span className="check-mark"><Loader2 className="spin" /></span>
          ) : waiting ? (
            <span className="check-mark tone-info"><Clock /></span>
          ) : (
            <Ring verdict={ready.verdict} />
          )}
          <div className="grow">
            <h1>{look?.title ?? 'Looking at the theme…'}</h1>
            <p>{look?.text ?? 'This takes a moment.'}</p>
          </div>
        </div>
        <div className="hero-actions">
          <button className={`btn ${look && !look.bad && !waiting ? 'btn-primary' : ''}`} onClick={() => startPublishing()}>
            <Send /> {waiting ? 'Prepare next version…' : !entry ? 'Publish…' : entry.productStatus ? 'Publish new version…' : 'Send again…'}
          </button>
          <ExportButton />
        </div>
        <div className="check-facts">
          <TargetPicker />
          <StoreFact ready={ready} />
          <FileFact project={project} />
          <LastFact />
        </div>
      </div>
    </section>
  );
}

/** A phone-sized picture drawn small. The browser skips pixels when it shrinks this much, which breaks up the clock. */
function SmallPicture({ src, width = 112, height = 249 }: { src: string; width?: number; height?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const picture = new Image();
    picture.onload = () => {
      const ctx = ref.current?.getContext('2d');
      if (!ctx) return;
      const { width: w, height: h } = ctx.canvas;
      const scale = Math.max(w / picture.naturalWidth, h / picture.naturalHeight);
      ctx.clearRect(0, 0, w, h);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(picture, (w - picture.naturalWidth * scale) / 2, (h - picture.naturalHeight * scale) / 2, picture.naturalWidth * scale, picture.naturalHeight * scale);
    };
    picture.src = src;
    return () => {
      picture.onload = null;
    };
  }, [src]);
  return <canvas ref={ref} width={width * 2} height={height * 2} aria-hidden="true" />;
}

/** What people see first in the store; a click leads to the preview pictures. */
function Cover({ project }: { project: ProjectSnapshot }) {
  const file = useMemo(() => {
    const previews = previewImages(project).filter((f) => (f.height ?? 0) > (f.width ?? 0) * 1.5);
    const shot = previews.find((f) => /lockscreen/i.test(f.path)) ?? previews[0];
    return { shot, art: shot ?? findWallpaper(project.files, true) };
  }, [project]);
  const label = file.shot ? 'See the preview pictures' : 'Draw preview pictures';
  return (
    <button className="hero-art" title={label} aria-label={label} onClick={() => (file.shot ? A.goTo('design', 'previews') : openPreviews({ draw: 'all' }))}>
      {file.art ? <SmallPicture src={resourceUrl('main', file.art.path, file.art.rev)} /> : <span className="hero-art-empty" />}
      {!file.shot && (
        <span className="cover-hint">
          <ImagePlus /> No previews yet
        </span>
      )}
    </button>
  );
}

function MoreMenu() {
  const backupsDir = useStore((s) => s.appInfo?.backupsDir);
  return (
    <button
      className="btn btn-sm btn-icon btn-ghost"
      title="More: save as, report, proof of copyright, backups"
      aria-label="More actions"
      onClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        openContextMenu({ clientX: rect.left, clientY: rect.bottom + 4, preventDefault: () => e.preventDefault() }, [
          { label: 'Save as…', shortcut: 'Ctrl+Shift+S', onSelect: () => runCommand('file.saveAs') },
          { label: 'Save package report…', onSelect: () => void A.saveReport() },
          { label: 'Export proof of copyright…', onSelect: () => void exportProof() },
          { label: 'Open backups folder', disabled: !backupsDir, onSelect: () => backupsDir && void A.revealPath(backupsDir) },
        ]);
      }}
    >
      <MoreHorizontal />
    </button>
  );
}

const STAGES: Record<string, string> = { verify: 'Reading the file back to check it…', 'write-file': 'Writing the file…' };

function ExportButton() {
  const progress = useStore((s) => s.exportProgress);
  return (
    <>
      <button className="btn" onClick={() => runCommand('file.exportCopy')} disabled={!!progress} title="Save a copy as an .mtz file, for your phone or to share">
        <Download /> Export .mtz…
      </button>
      {progress && (
        <div className="export-progress" role="status">
          <span className="muted">{progress.stage === 'write' ? `Writing ${progress.done} of ${progress.total}` : (STAGES[progress.stage] ?? 'Collecting files…')}</span>
          <div className="progress">
            <i style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 5}%` }} />
          </div>
        </div>
      )}
    </>
  );
}

function StoreFact({ ready }: { ready: Readiness | null }) {
  const designer = useStore((s) => s.designer);
  const signingIn = usePublish((s) => s.signingIn);
  const { loaded, loading, error } = usePublished();
  const entry = ready?.entry;
  if (!designer) return null;
  if (!designer.signedIn)
    return (
      <Fact label="In the store">
        <button className="btn-link" onClick={() => void signIn()} disabled={signingIn}>
          {signingIn ? 'Signing in…' : 'Sign in to see'}
        </button>
      </Fact>
    );
  if (entry) {
    const state = reviewState(entry);
    return (
      <Fact label="In the store" note={entry.versionName ? `Version ${entry.versionName}` : undefined}>
        <span className={`review-chip tone-${state.tone}`} title={state.hint}>{state.label}</span>
      </Fact>
    );
  }
  if (error)
    return (
      <Fact label="In the store" note={<button className="btn-link" onClick={() => void refreshPublished()} disabled={loading}>Try again</button>}>
        <span title={error}>Could not be looked up</span>
      </Fact>
    );
  return <Fact label="In the store">{loaded ? 'Not there yet' : 'Looking it up…'}</Fact>;
}

function FileFact({ project }: { project: ProjectSnapshot }) {
  const backups = useStore((s) => s.settings?.backupsEnabled ?? true);
  const count = (status: string) => project.files.filter((f) => f.status === status).length;
  const [added, changed, removed] = [count('added'), count('modified'), project.removed.length];
  const changes = [added && `${added} added`, changed && `${changed} changed`, removed && `${removed} removed`].filter(Boolean).join(', ');
  const skipped = project.importReport?.skipped.length ?? 0;
  return (
    <Fact
      label="Theme file"
      note={
        <>
          <span title={changes ? 'Since you opened the theme' : undefined}>{changes || plural(project.files.length, 'file')}</span>
          {!backups && <span className="warn" title="No copy is kept of a file you replace. You can turn backups on in Settings.">Backups are off</span>}
          {skipped > 0 && <span className="warn" title="They were left out when this theme was opened.">{plural(skipped, 'unsafe file')} left out</span>}
        </>
      }
    >
      {formatBytes(project.totalBytes)}
    </Fact>
  );
}

const KIND: Record<string, string> = { copy: 'Last export', saveAs: 'Last save' };

/** The file written last since the app was opened; the log at the bottom of the window has them all. */
function LastFact() {
  const last = useStore((s) => s.builds[0]);
  if (!last) return null;
  const facts = [last.path, formatBytes(last.bytes), last.verified && 'Read back and compared after writing', last.backupPath && `The older file is kept: ${last.backupPath}`];
  return (
    <Fact label={KIND[last.mode] ?? 'Last save'} note={<button className="btn-link" onClick={() => void A.revealPath(last.path)}>Show in folder</button>}>
      <span title={facts.filter(Boolean).join('\n')}>{new Date(last.atMs).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</span>
    </Fact>
  );
}
