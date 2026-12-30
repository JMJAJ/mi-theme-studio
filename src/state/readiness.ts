// Gathers what the publish readiness check needs to know about the open theme, and
// does the fixes it offers. The judging itself is in lib/publishReadiness.
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import { api, type DesignerProductRow, type DesignerProofInfo } from '../lib/api';
import { partName } from '../lib/partNames';
import { fileName } from '../lib/paths';
import { isMoving, leftovers, missingPreviews, readiness, verdict, type Check, type FixTo, type Verdict } from '../lib/publishReadiness';
import { rejectedReview, showsInPreviews, staleParts, type PartPrint } from '../lib/publishRecord';
import { metaField, targetGaps, targetOf } from '../lib/themeTarget';
import type { MetadataView, ProjectSnapshot } from '../lib/types';
import { openPreviews } from '../components/views/PreviewGenerator';
import * as A from './actions';
import { canUpdate, detailsFrom, existingEntry, fillForm, pausePublishing, projectId, resumePublishing, signIn, startPublishing, ticked, usePublish, usePublished } from './publish';
import { useRecord } from './publishNotes';
import { useStore } from './store';

/** What has to be asked from the backend, for one state of the files. */
interface Facts {
  key: string | null;
  meta: MetadataView | null;
  info: DesignerProofInfo | null;
  prints: PartPrint[] | null;
  moving: boolean;
}

const useFacts = create<Facts>(() => ({ key: null, meta: null, info: null, prints: null, moving: false }));

const keyOf = (project: ProjectSnapshot | null) => (project ? `${projectId(project)}|${project.files.length}|${project.files.reduce((h, f) => (Math.imul(h, 31) + f.rev) | 0, 0)}` : null);

let asking: string | null = null;
async function gather(key: string, project: ProjectSnapshot) {
  if (asking === key || useFacts.getState().key === key) return;
  asking = key;
  const layouts = project.files.filter((f) => (f.component === 'lockscreen' || f.component === 'widgets') && fileName(f.path) === 'manifest.xml').slice(0, 6);
  const [meta, info, prints, texts] = await Promise.all([
    api.metadataGet().catch(() => null),
    api.designerProofInfo().catch(() => null),
    api.themePrints().catch(() => null),
    Promise.all(layouts.map((f) => api.fileText(f.path).then((t) => t.text).catch(() => ''))),
  ]);
  if (asking === key) asking = null;
  // The theme changed while this was being worked out: the newer round answers.
  if (keyOf(useStore.getState().project) === key) useFacts.setState({ key, meta, info, prints, moving: isMoving(texts) });
}

/** Without notes on when the previews were drawn: parts edited since the theme was opened, while its previews were not. */
function staleByEdits(project: ProjectSnapshot): string[] {
  const previews = project.files.filter((f) => f.component === 'previews');
  if (!previews.length || previews.some((f) => f.status !== 'original')) return [];
  const parts = project.files.filter((f) => f.status !== 'original').map((f) => (f.component === 'apps' || f.component === 'widgets' ? f.path.split(/!?\//)[0] : f.component));
  return [...new Set(parts)].filter(showsInPreviews);
}

export interface Readiness {
  checks: Check[];
  verdict: Verdict;
  /** The theme's details have no name in any language. */
  nameless: boolean;
  /** The theme's own entry in the store, when it has one. */
  entry: DesignerProductRow | null;
  /** That entry is with Xiaomi; a new version has to wait. */
  waiting: boolean;
}

/** null until the first answer is there. */
export function useReadiness(): Readiness | null {
  const project = useStore((s) => s.project);
  const validation = useStore((s) => s.validation);
  const designer = useStore((s) => s.designer);
  const published = usePublished((s) => s.rows);
  const publish = usePublish();
  const facts = useFacts();
  const record = useRecord();
  const key = useMemo(() => keyOf(project), [project]);
  const id = projectId(project);

  useEffect(() => {
    if (!project || !key) return;
    // Edits come in bursts; the files are hashed once they stop.
    const timer = setTimeout(() => void gather(key, project), useFacts.getState().key ? 700 : 0);
    return () => clearTimeout(timer);
  }, [key]);
  // Choices from last time count before the publish steps are opened again.
  useEffect(() => resumePublishing(), [id, publish.projectId, !!record?.draft]);

  return useMemo(() => {
    if (!project || !facts.key || !facts.key.startsWith(`${id}|`)) return null;
    const started = publish.projectId === id;
    const info = facts.info;
    const own = { title: project.title, version: info?.version ?? '' };
    const nickname = designer?.nickname ?? '';
    // The publish steps fill their form in a moment after they open.
    const page = !info || (started && publish.proofInfo)
      ? publish.form
      : started
        ? fillForm(publish.form, publish.auto, detailsFrom(info, nickname)).form
        : { ...detailsFrom(info, nickname), versionName: info.version, changeLog: '' };
    const borrowed = info?.attributions ?? [];
    const updateOf = started ? publish.updateOf : null;
    const separate = started && publish.separate;
    const entry = updateOf ? undefined : existingEntry(published, separate ? null : record?.productId, page.productName);
    const checks = readiness({
      files: project.files,
      totalBytes: project.totalBytes,
      validation,
      declared: targetOf(facts.meta)?.station ?? null,
      targetGaps: targetGaps(facts.meta),
      hasDetails: project.files.some((f) => f.path === 'description.xml'),
      own,
      page,
      chosen: started
        ? {
            tags: publish.tags,
            video: !!publish.gifUrl,
            proof: { own: publish.ownProof, files: ticked(publish), gone: publish.goneFiles, notes: publish.sources },
          }
        : null,
      updateOf,
      existing: entry ? { name: entry.productName, updatable: canUpdate(entry), separate } : null,
      moving: facts.moving,
      stale: (record?.drawn && facts.prints ? staleParts(record.drawn, facts.prints) : staleByEdits(project)).map(partName),
      borrowed: {
        files: borrowed.reduce((n, a) => n + a.files, 0),
        sources: borrowed.map((a) => a.sourceTitle),
        previews: borrowed.reduce((n, a) => n + a.paths.filter((p) => /^previews?\//i.test(p)).length, 0),
      },
      reasons: rejectedReview(record)?.reasons ?? [],
      signedIn: !!designer?.signedIn,
    });
    const meta = facts.meta;
    const named = !!metaField(meta, 'title') || !!meta?.localized.some((l) => l.field === 'title' && l.value.trim());
    const mine = (updateOf ? published.find((r) => r.productId === updateOf.productId) : separate ? null : entry) ?? null;
    return {
      checks,
      verdict: verdict(checks),
      nameless: !!meta?.exists && !meta.error && !named,
      entry: mine,
      waiting: !!mine && !canUpdate(mine),
    };
  }, [project, validation, designer, published, publish, facts, record, id]);
}

/** Shows a section of Check & export, leaving the publish steps when they are open. */
function showSection(section: string) {
  pausePublishing();
  A.goTo('check');
  // The page may only now be drawn.
  setTimeout(() => document.getElementById(section)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
}

export function runFix(to: FixTo) {
  const files = useStore.getState().project?.files ?? [];
  switch (to) {
    case 'details':
      return A.goTo('design', 'info');
    case 'create-details':
      return void A.createDescription();
    case 'target':
      showSection('theme-target-section');
      setTimeout(() => document.getElementById('theme-target')?.focus(), 80);
      return;
    case 'parts':
      return A.goTo('design');
    case 'validate':
      return void A.runValidation(false);
    case 'problems':
      return showSection('problems');
    case 'previews':
      return openPreviews({ draw: 'all' });
    case 'missing-previews':
      return openPreviews({ draw: missingPreviews(files) });
    case 'replace-previews':
      return openPreviews({ draw: 'all', replace: true });
    case 'leftovers':
      return void A.deletePaths(leftovers(files));
    case 'store-page':
      return startPublishing(undefined, 'details');
    case 'proof':
      return startPublishing(undefined, 'proof');
    case 'whats-new':
      startPublishing(undefined, 'submit');
      // The step may only now be drawn.
      setTimeout(() => document.getElementById('publish-whats-new')?.focus(), 60);
      return;
    case 'reasons': {
      const here = document.getElementById('review-notes');
      if (here) here.scrollIntoView({ behavior: 'smooth', block: 'center' });
      else showSection('review-notes');
      return;
    }
    case 'sign-in':
      return void signIn();
  }
}
