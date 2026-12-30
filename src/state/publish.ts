// Publishing to the Xiaomi Theme Design Station as a guided flow. The state lives here
// (not in the view) so leaving the Publish tab and coming back keeps your place.
import { create } from 'zustand';
import {
  api,
  errorMessage,
  type DesignerCopyrightFile,
  type DesignerPackageAudit,
  type DesignerProofEntry,
  type DesignerProofOutline,
  type DesignerProofRequest,
  type DesignerProofInfo,
  type DesignerProductDetail,
  type DesignerProductRow,
  type DesignerTagGroup,
  type DesignerUploadProgress,
  type ProofWorkingFiles,
} from '../lib/api';
import type { ProjectSnapshot } from '../lib/types';
import { changedParts, changeLogFrom, noteSent, sameName, type PublishDraft, type Who } from '../lib/publishRecord';
import { partName } from '../lib/partNames';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { formatBytes, plural } from '../lib/format';
import { metaField, targetChanges, targetOf, type ThemeTarget } from '../lib/themeTarget';
import { applyAllDrafts, goTo, updateMetadata } from './actions';
import { changeRecord, currentRecord, noteStation, recordOf, wantsReasons, whoIs } from './publishNotes';
import { toast, useStore } from './store';

export type PublishStep = 'account' | 'details' | 'proof' | 'submit' | 'done';
export const PUBLISH_STEPS: { id: Exclude<PublishStep, 'done'>; label: string }[] = [
  { id: 'account', label: 'Account' },
  { id: 'details', label: 'Store details' },
  { id: 'proof', label: 'Proof of copyright' },
  { id: 'submit', label: 'Submit' },
];

export type TaskId = 'package' | 'proof' | 'proofUpload' | 'submit';
export const TASKS: { id: TaskId; label: string }[] = [
  { id: 'package', label: 'Build and upload the theme package' },
  { id: 'proof', label: 'Build the proof-of-copyright ZIP' },
  { id: 'proofUpload', label: 'Upload the proof of copyright' },
  { id: 'submit', label: 'Submit for review' },
];
export type TaskState = 'idle' | 'running' | 'done' | 'error';

export interface PublishForm {
  productName: string;
  versionName: string;
  designerName: string;
  authorName: string;
  description: string;
  talkToUs: string;
  /** What changed; only for a new version of a theme that has been live. */
  changeLog: string;
}

/** The published theme a new version is for. */
export interface UpdateTarget {
  productId: string;
  productName: string;
  /** Version currently on the station. */
  versionName: string;
  /** Has been in the store. A theme rejected before it ever went live is resubmitted: the
   *  station then asks for no change log and no newer version (`changeLog.show` needs a
   *  `productStatus` in its update form). */
  live: boolean;
  /** Why the last review was rejected, when it was. */
  refusal: string[];
}

interface PublishState {
  active: boolean;
  /** The project this publish belongs to; another project resets it. */
  projectId: string | null;
  /** Set when publishing a new version of an existing theme. */
  updateOf: UpdateTarget | null;
  step: PublishStep;
  signingIn: boolean;
  miuiVersion: 'V12' | 'V15' | 'V17';
  form: PublishForm;
  /** Values the form was filled with from the theme; one still in place follows the theme. */
  auto: Partial<PublishForm>;
  tags: string[];
  tagGroups: DesignerTagGroup[];
  gifUrl: string | null;
  proofInfo: DesignerProofInfo | null;
  /** Whether the theme's images go into the proof; null = only when there is no working file. */
  includeArtwork: boolean | null;
  /** Theme images unticked in the proof's file tree. */
  excludedArtwork: string[];
  /** The designer brings their own proof: nothing is generated, the files below are the proof. */
  ownProof: boolean;
  /** Files and folders picked from disk. */
  extraFiles: string[];
  /** What they contain, as shown in the tree. */
  extraEntries: DesignerProofEntry[];
  /** Files unticked in the tree. */
  excludedExtra: string[];
  /** Picked earlier, but nothing is there any more. */
  goneFiles: string[];
  /** What the ZIP would hold as it is now. */
  outline: DesignerProofOutline | null;
  sources: string;
  /** What the declaration says about the layered working files. */
  workingFiles: ProofWorkingFiles;
  /** Parts made with generative AI, disclosed to the reviewer as they are written. */
  aiText: string;
  /** How the theme was made, printed in the declaration above the working files. */
  process: string;
  /** Uploads are reused while what they were made from is unchanged. */
  audit: { data: DesignerPackageAudit; key: string } | null;
  proof: { path: string; bytes: number; files: number; key: string } | null;
  copyright: { file: DesignerCopyrightFile; key: string } | null;
  tasks: Record<TaskId, TaskState>;
  taskError: string | null;
  running: boolean;
  uploadingVideo: boolean;
  progress: DesignerUploadProgress | null;
}

const EMPTY_FORM: PublishForm = { productName: '', versionName: '', designerName: '', authorName: '', description: '', talkToUs: '', changeLog: '' };
const IDLE_TASKS: Record<TaskId, TaskState> = { package: 'idle', proof: 'idle', proofUpload: 'idle', submit: 'idle' };

const initial = (): Omit<PublishState, 'signingIn' | 'tagGroups'> => ({
  active: false,
  projectId: null,
  updateOf: null,
  step: 'account',
  miuiVersion: 'V15',
  form: { ...EMPTY_FORM },
  auto: {},
  tags: [],
  gifUrl: null,
  proofInfo: null,
  includeArtwork: null,
  excludedArtwork: [],
  ownProof: false,
  extraFiles: [],
  extraEntries: [],
  excludedExtra: [],
  goneFiles: [],
  outline: null,
  sources: '',
  workingFiles: 'included',
  aiText: '',
  process: '',
  audit: null,
  proof: null,
  copyright: null,
  tasks: { ...IDLE_TASKS },
  taskError: null,
  running: false,
  uploadingVideo: false,
  progress: null,
});

export const usePublish = create<PublishState>(() => ({ ...initial(), signingIn: false, tagGroups: [] }));
const set = usePublish.setState;
const get = usePublish.getState;

export const projectId = (p: ProjectSnapshot | null) => (p ? `${p.sourcePath ?? ''}|${p.name}` : null);

// ----- choices kept with the theme --------------------------------------------------

const draftOf = (s: PublishState): PublishDraft => ({
  form: s.form,
  auto: s.auto,
  tags: s.tags,
  miuiVersion: s.miuiVersion,
  includeArtwork: s.includeArtwork,
  excludedArtwork: s.excludedArtwork,
  ownProof: s.ownProof,
  extraFiles: s.extraFiles,
  excludedExtra: s.excludedExtra,
  sources: s.sources,
  workingFiles: s.workingFiles,
  aiText: s.aiText,
  process: s.process,
});

let waiting: { who: Who; draft: PublishDraft } | null = null;
let timer = 0;
function storeDraft() {
  if (!waiting) return;
  const { who, draft } = waiting;
  waiting = null;
  changeRecord(who, (r) => (JSON.stringify(r.draft) === JSON.stringify(draft) ? r : { ...r, draft }));
}

usePublish.subscribe((s, before) => {
  // A theme that was just opened or cancelled has nothing new to keep.
  if (!s.projectId || s.projectId !== before.projectId || s.projectId !== projectId(useStore.getState().project)) return;
  const [now, was] = [draftOf(s), draftOf(before)];
  if ((Object.keys(now) as (keyof PublishDraft)[]).every((k) => now[k] === was[k])) return;
  waiting = { who: { ...whoIs(useStore.getState().project), productId: s.updateOf?.productId }, draft: now };
  clearTimeout(timer);
  timer = setTimeout(storeDraft, 400) as unknown as number;
});

/** Everything a draft says about the proof; the rest depends on what is being published. */
const proofPart = ({ includeArtwork, excludedArtwork, ownProof, extraFiles, excludedExtra, sources, workingFiles, aiText, process }: PublishDraft) => ({
  includeArtwork,
  excludedArtwork,
  ownProof,
  extraFiles,
  excludedExtra,
  sources,
  workingFiles,
  aiText,
  process,
});

/** Brings back what was chosen for the open theme last time, without opening the publish steps. */
export function resumePublishing() {
  const project = useStore.getState().project;
  const id = projectId(project);
  if (!id || get().running || get().projectId === id) return;
  storeDraft();
  const draft = currentRecord()?.draft;
  if (!draft) return;
  set({ ...initial(), ...draft, auto: draft.auto ?? {}, projectId: id });
  void prefill();
  void rescanExtras(draft.extraFiles);
}

function hash(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

/** Changes whenever a file of the project changes. */
function packageKey(): string {
  const project = useStore.getState().project;
  return hash(`${get().updateOf?.productId ?? ''}|${get().miuiVersion}|${project?.files.map((f) => `${f.path}:${f.rev}`).join('|') ?? ''}`);
}

export function proofKey(): string {
  const s = get();
  return hash(JSON.stringify([s.form.productName, s.form.designerName, s.form.versionName, s.ownProof, artworkIncluded(s), s.excludedArtwork, s.extraFiles, s.excludedExtra, s.sources, s.workingFiles, s.aiText, s.process, packageKey()]));
}

export const updateForm = (patch: Partial<PublishForm>) => set((s) => ({ form: { ...s.form, ...patch } }));

/** Station tags that already appear in the theme's keywords, name or description. */
export function suggestTags(groups: DesignerTagGroup[], info: DesignerProofInfo | null): string[] {
  if (!info) return [];
  const words = new Set(
    `${info.keywords} ${info.title} ${info.description}`
      .toLowerCase()
      .split(/[\s,;，、/|]+/)
      .filter(Boolean),
  );
  const keywords = new Set(info.keywords.toLowerCase().split(/[,;，、]+/).map((k) => k.trim()).filter(Boolean));
  const out: string[] = [];
  for (const group of groups) {
    for (const tag of group.subTags) {
      const t = tag.toLowerCase();
      if ((keywords.has(t) || words.has(t)) && !out.includes(tag)) out.push(tag);
    }
  }
  return out.slice(0, 6);
}

export async function loadTags() {
  if (get().tagGroups.length || !useStore.getState().designer?.signedIn) return;
  try {
    const groups = await api.designerTags();
    set({ tagGroups: groups });
    if (!get().tags.length) set({ tags: suggestTags(groups, get().proofInfo) });
  } catch {
    // The picker stays empty; typing tags still works.
  }
}

/** The store details a theme starts with, from its own. */
export function detailsFrom(info: DesignerProofInfo, nickname: string): Pick<PublishForm, 'productName' | 'versionName' | 'designerName' | 'authorName' | 'description'> {
  return {
    productName: info.title.trim().slice(0, 18).trim(),
    versionName: info.version || '1.0',
    designerName: (info.designer || info.author || nickname).trim().slice(0, 20),
    authorName: (info.author || info.designer || nickname).trim().slice(0, 20),
    description: info.description.slice(0, 1000),
  };
}

/** Fills in what is empty, and brings along what was filled in before and not typed over. */
export function fillForm(form: PublishForm, auto: Partial<PublishForm>, from: Partial<PublishForm>): Pick<PublishState, 'form' | 'auto'> {
  const next = { ...form };
  const filled = { ...auto };
  for (const key of Object.keys(from) as (keyof PublishForm)[]) {
    const value = from[key] ?? '';
    if (!value || (next[key] && next[key] !== auto[key])) continue;
    next[key] = value;
    filled[key] = value;
  }
  return { form: next, auto: filled };
}

/** Fills the store details from description.xml. */
async function prefill() {
  const id = get().projectId;
  try {
    const info = await api.designerProofInfo();
    if (get().projectId !== id) return;
    const nickname = useStore.getState().designer?.nickname ?? '';
    set((s) => ({ proofInfo: info, ...fillForm(s.form, s.auto, detailsFrom(info, nickname)) }));
    if (get().tagGroups.length && !get().tags.length) set({ tags: suggestTags(get().tagGroups, info) });
  } catch {
    // No project details yet; the fields stay editable.
  }
}

/** Makes description.xml declare `target` the way Xiaomi's editor writes it. */
export async function makeFor(target: ThemeTarget) {
  const meta = await api.metadataGet().catch(() => null);
  const { fields, root } = targetChanges(target, meta);
  const ok = await updateMetadata(fields, `Make for ${target.label}`, undefined, root);
  if (ok && !get().updateOf) set({ miuiVersion: target.station });
  return ok;
}

/** A new theme goes to the station as the system its description.xml declares. */
async function prefillTarget(id: string | null) {
  try {
    const target = targetOf(await api.metadataGet());
    if (target && get().projectId === id && !get().updateOf) set({ miuiVersion: target.station });
  } catch {
    // Keep the default; the wizard still lets you choose.
  }
}

export async function refreshProofInfo() {
  try {
    set({ proofInfo: await api.designerProofInfo() });
  } catch {
    // Keep the previous numbers.
  }
}

/**
 * Starts (or resumes) publishing the open project, as a new theme or as a new version of
 * `update`. What was chosen last time for this theme comes back.
 */
export function startPublishing(update?: DesignerProductDetail, step?: PublishStep) {
  const project = useStore.getState().project;
  if (!project) return;
  if (get().running) {
    goTo('check');
    return;
  }
  const id = projectId(project);
  if (update) noteStation(update, update.versionName ?? undefined, refusalReasons(update.refusalReason));
  const target: UpdateTarget | null = update
    ? {
        productId: update.productId,
        productName: update.productName,
        versionName: update.versionName ?? '',
        live: !!update.productStatus,
        refusal: update.auditState === 'REJECTED' ? refusalReasons(update.refusalReason) : [],
      }
    : get().projectId === id ? get().updateOf : null;
  if (get().projectId !== id || get().updateOf?.productId !== target?.productId) {
    storeDraft();
    const draft = (update ? recordOf({ ...whoIs(project), productId: update.productId }) : currentRecord())?.draft ?? null;
    set({ ...initial(), projectId: id, updateOf: target });
    if (draft && !update) set({ ...draft, auto: draft.auto ?? {} });
    else if (draft) set({ ...proofPart(draft), form: { ...EMPTY_FORM, versionName: draft.form.versionName, changeLog: draft.form.changeLog, talkToUs: draft.form.talkToUs }, auto: { versionName: draft.auto?.versionName } });
    if (draft) void rescanExtras(draft.extraFiles);
    if (!target && !draft) void prefillTarget(id);
    if (update) {
      // Start from what is on the station; the version and change log are new.
      const mv = update.auditMiuiVersion;
      set((s) => ({
        miuiVersion: mv === 'V12' || mv === 'V17' ? mv : 'V15',
        tags: (update.tags ?? []).slice(0, 10),
        form: {
          ...s.form,
          productName: update.productName.slice(0, 18),
          designerName: (update.designerName ?? '').slice(0, 20),
          authorName: (update.authorName ?? '').slice(0, 20),
          description: update.description ?? '',
        },
      }));
    }
  }
  const signedIn = !!useStore.getState().designer?.signedIn;
  set((s) => ({ active: true, step: step ?? (s.step === 'done' ? 'details' : signedIn && s.step === 'account' ? 'details' : s.step) }));
  void prefill();
  void loadTags();
  if (!usePublished.getState().loaded) void refreshPublished();
  goTo('check');
}

/** Back to Check & export; the publish stays where it was. */
export const pausePublishing = () => set({ active: false });

/** Leaves the publish steps. What was chosen stays with the theme for next time. */
export function cancelPublishing() {
  storeDraft();
  set({ ...initial() });
}

/** Forgets what was chosen for this theme and starts from its details again. */
export function startOver() {
  const { updateOf, projectId: id, step, proofInfo } = get();
  clearTimeout(timer);
  waiting = null;
  changeRecord({ ...whoIs(useStore.getState().project), productId: updateOf?.productId }, (r) => (r.draft ? { ...r, draft: null } : r));
  set({
    ...initial(),
    active: true,
    projectId: id,
    updateOf,
    step,
    proofInfo,
    ...(proofInfo && fillForm({ ...EMPTY_FORM }, {}, detailsFrom(proofInfo, useStore.getState().designer?.nickname ?? ''))),
  });
  if (!updateOf) void prefillTarget(id);
  void prefill();
}

export function setStep(step: PublishStep) {
  set({ step });
}

/** Where to go on after signing in: what was prepared signed out is not gone through again. */
function firstOpenStep(): PublishStep {
  const s = get();
  if (detailProblems(s).length) return 'details';
  return ticked(s).length ? 'submit' : 'proof';
}

/** Called when the Design Station session changes. */
export function onDesignerSession(signedIn: boolean) {
  set({ signingIn: false });
  if (signedIn) {
    if (get().active && get().step === 'account') set({ step: firstOpenStep() });
    void loadTags();
    void refreshPublished();
  } else {
    usePublished.setState({ rows: [], loaded: false, error: null });
    // Details and proof can be prepared signed out; sending cannot.
    if (get().active && get().step === 'submit') set({ step: 'account' });
  }
}

export async function signIn() {
  if (get().signingIn) {
    // Brings the window to the front; the first click reports what goes wrong.
    void api.designerLoginOpen().catch(() => undefined);
    return;
  }
  set({ signingIn: true });
  try {
    await api.designerLoginOpen();
    toast('info', 'Finish signing in in the Xiaomi window. It closes by itself when you’re in.');
  } catch (e) {
    set({ signingIn: false });
    toast('error', `Sign in: ${errorMessage(e)}`);
  }
}

export async function signOut() {
  try {
    await api.designerSignOut();
  } catch (e) {
    toast('error', `Sign out: ${errorMessage(e)}`);
  }
}

export async function uploadVideo(path: string) {
  set({ uploadingVideo: true, progress: null });
  try {
    set({ gifUrl: await api.designerUploadVideo(path) });
  } catch (e) {
    toast('error', `Preview video: ${errorMessage(e)}`);
  } finally {
    set({ uploadingVideo: false, progress: null });
  }
}

/** Missing store details, in words; empty when the step is complete. */
export function detailProblems(s: Pick<PublishState, 'form' | 'tags'> & { updateOf?: UpdateTarget | null }): string[] {
  const out: string[] = [];
  const f = s.form;
  if (!f.productName.trim()) out.push('a theme name');
  else if (f.productName.length > 18) out.push('a theme name of up to 18 characters');
  if (!f.versionName.trim()) out.push('a version');
  if (!f.designerName.trim() || !f.authorName.trim()) out.push('designer and author');
  if (!f.description.trim()) out.push('a description');
  if (!s.tags.length) out.push('at least one tag');
  if (s.updateOf?.live) {
    if (f.versionName.trim() && f.versionName.trim() === s.updateOf.versionName.trim()) out.push(`a version newer than ${s.updateOf.versionName}`);
    if (!f.changeLog.trim()) out.push('what changed in this version');
  }
  return out;
}

/**
 * The theme's own images prove little (anyone who has the theme has them) and bury the files
 * that do, so they are left out once there is a working file, unless asked for.
 */
export function artworkIncluded(s: Pick<PublishState, 'includeArtwork' | 'extraEntries' | 'excludedExtra'>): boolean {
  return s.includeArtwork ?? !ticked(s).some((e) => e.source);
}

/** What the proof is made of, as ticked in the file tree. */
export function proofSelection(s: Pick<PublishState, 'includeArtwork' | 'excludedArtwork' | 'extraFiles' | 'extraEntries' | 'excludedExtra'>) {
  return { includeArtwork: artworkIncluded(s), excludeArtwork: s.excludedArtwork, extraFiles: s.extraFiles, excludeExtra: s.excludedExtra };
}

/** Picked files that are still ticked. */
export function ticked(s: Pick<PublishState, 'extraEntries' | 'excludedExtra'>): DesignerProofEntry[] {
  const out = new Set(s.excludedExtra);
  return s.extraEntries.filter((e) => !out.has(e.path));
}

async function rescanExtras(paths: string[]) {
  const id = get().projectId;
  try {
    const entries = paths.length ? await api.designerProofScan(paths) : [];
    if (get().projectId !== id) return;
    const found = new Set(entries.map((e) => e.root));
    set({ extraEntries: entries, goneFiles: paths.filter((p) => !found.has(p)) });
  } catch (e) {
    toast('error', `Could not read the files: ${errorMessage(e)}`);
  }
}

/** Adds files or folders; everything inside a folder starts ticked. */
export async function addProofPaths(picked: string[]) {
  const extraFiles = Array.from(new Set([...get().extraFiles, ...picked]));
  set({ extraFiles });
  await rescanExtras(extraFiles);
}

export async function removeProofRoot(root: string) {
  const extraFiles = get().extraFiles.filter((f) => f !== root);
  const gone = get().extraEntries.filter((e) => e.root === root).map((e) => e.path);
  set((s) => ({ extraFiles, excludedExtra: s.excludedExtra.filter((p) => !gone.includes(p)) }));
  await rescanExtras(extraFiles);
}

/** Ticks or unticks files in the tree ('artwork' = the theme's images, 'extra' = picked files). */
export function setProofIncluded(kind: 'artwork' | 'extra', keys: string[], include: boolean) {
  set((s) => {
    const current = kind === 'artwork' ? s.excludedArtwork : s.excludedExtra;
    const next = new Set(current);
    for (const k of keys) include ? next.delete(k) : next.add(k);
    return kind === 'artwork' ? { excludedArtwork: [...next] } : { excludedExtra: [...next] };
  });
}

/** The proof as chosen now. */
export function proofRequest(s: PublishState): DesignerProofRequest {
  return {
    title: s.form.productName,
    designer: s.form.designerName,
    version: s.form.versionName,
    ...proofSelection(s),
    sources: s.sources,
    workingFiles: s.workingFiles,
    aiText: s.aiText,
    process: s.process,
    ownFiles: s.ownProof,
  };
}

/** Works out what the ZIP would hold, for looking it over before it is sent. */
export async function loadOutline() {
  const key = proofKey();
  try {
    const outline = await api.designerProofOutline(proofRequest(get()));
    if (proofKey() === key) set({ outline });
  } catch {
    set({ outline: null });
  }
}

/**
 * Writes a change log to start from: what differs between the open theme and the version
 * last sent from here, or the .mtz of an earlier version.
 */
export async function suggestChangeLog(from: 'sent' | 'file') {
  let path: string | undefined;
  if (from === 'file') {
    const picked = await openDialog({ title: 'The version people have now', multiple: false, filters: [{ name: 'MIUI theme package', extensions: ['mtz', 'zip'] }] });
    if (typeof picked !== 'string') return;
    path = picked;
  }
  const before = path ? null : currentRecord()?.sent;
  if (!path && !before) return;
  try {
    const [was, now] = await Promise.all([path ? api.themePrints(path) : before!, api.themePrints()]);
    const text = changeLogFrom(changedParts(was, now), partName);
    if (!text) {
      toast('info', 'No part of the theme differs from that version.');
      return;
    }
    const written = get().form.changeLog.trim();
    if (!written.includes(text)) updateForm({ changeLog: written ? `${written}\n${text}` : text });
  } catch (e) {
    toast('error', `Compare versions: ${errorMessage(e)}`);
  }
}

/** Makes the theme's own name and version say what the store page says. */
export async function copyDetails() {
  const { productName, versionName } = get().form;
  const view = await api.metadataGet().catch(() => null);
  if (!view?.exists) return;
  const info = get().proofInfo;
  const fields = [];
  // A longer name that was only cut for the store stays.
  const cut = info && info.title.trim().length > 18 && info.title.trim().startsWith(productName.trim());
  if (productName.trim() && !cut) fields.push({ name: 'title', value: productName.trim() });
  if (versionName.trim() && metaField(view, 'version') !== versionName.trim()) fields.push({ name: 'version', value: versionName.trim() });
  const english = view.localized.filter((t) => t.field === 'title' && /^en/i.test(t.locale)).map((t) => ({ ...t, value: productName.trim() }));
  if (fields.length && (await updateMetadata(fields, 'Copy the store details', fields.some((f) => f.name === 'title') ? english : []))) await refreshProofInfo();
}

/** Saves the designer's own proof (their files, untouched) where they want it. */
async function exportOwnProof() {
  const s = get();
  if (!ticked(s).length) {
    toast('warning', 'Tick at least one file for your proof of copyright first.');
    return;
  }
  const output = await saveDialog({
    title: 'Export proof of copyright',
    defaultPath: `${s.form.productName.replace(/[\\/:*?"<>|]/g, '').trim() || 'theme'} - proof of copyright.zip`,
    filters: [{ name: 'ZIP archive', extensions: ['zip'] }],
  });
  if (!output) return;
  try {
    const result = await api.designerProofBuild({ output, title: s.form.productName, designer: s.form.designerName, ...proofSelection(s), includeArtwork: false, sources: '', ownFiles: true });
    toast('success', `Proof of copyright exported: ${plural(result.files, 'file')}, ${formatBytes(result.bytes)}.`, result.path, [
      { label: 'Show in folder', run: () => void revealItemInDir(result.path) },
    ]);
  } catch (e) {
    toast('error', `Export proof of copyright: ${errorMessage(e)}`);
  }
}

/**
 * Exports the proof-of-copyright ZIP to a place the user picks. Works without signing in
 * and outside the publish flow; a publish in progress for this project lends its choices
 * (added files, third-party notes, artwork), otherwise the theme's details are used.
 */
export async function exportProof() {
  const project = useStore.getState().project;
  if (!project) return;
  const s = get();
  const sameProject = s.projectId === projectId(project);
  if (sameProject && s.ownProof) return exportOwnProof();
  let title = sameProject ? s.form.productName.trim() : '';
  let designer = sameProject ? s.form.designerName.trim() : '';
  if (!title || !designer) {
    try {
      const info = await api.designerProofInfo();
      title ||= info.title.trim();
      designer ||= (info.designer || info.author).trim();
    } catch {
      // Fall back to the project name below.
    }
  }
  title ||= project.title.trim() || project.name.replace(/\.(mtz|zip)$/i, '');
  designer ||= useStore.getState().designer?.nickname?.trim() ?? '';
  if (!designer) {
    toast('warning', 'Add a designer name in the theme details first; the copyright declaration is made in that name.', undefined, [
      { label: 'Theme details', run: () => goTo('design', 'info') },
    ]);
    return;
  }
  const output = await saveDialog({
    title: 'Export proof of copyright',
    defaultPath: `${title.replace(/[\\/:*?"<>|]/g, '').trim() || 'theme'} - proof of copyright.zip`,
    filters: [{ name: 'ZIP archive', extensions: ['zip'] }],
  });
  if (!output) return;
  useStore.setState({ busy: 'Building proof of copyright…' });
  try {
    // The same ZIP that would be sent.
    const chosen = proofRequest(sameProject ? s : { ...s, ...initial(), includeArtwork: true });
    const result = await api.designerProofBuild({ ...chosen, output, title, designer });
    toast('success', `Proof of copyright exported: ${plural(result.files, 'file')}, ${formatBytes(result.bytes)}.`, result.path, [
      { label: 'Show in folder', run: () => void revealItemInDir(result.path) },
    ]);
  } catch (e) {
    toast('error', `Export proof of copyright: ${errorMessage(e)}`);
  } finally {
    useStore.setState({ busy: null });
  }
}

/**
 * Everything the website makes you click through, in one go: build and upload the
 * package, build and upload the proof of copyright, submit. Finished uploads are reused
 * when nothing they depend on has changed, so a retry continues where it failed.
 */
export async function runPublish() {
  if (get().running) return;
  if (!useStore.getState().designer?.signedIn) {
    toast('warning', 'Sign in to the Design Station first. Everything you prepared stays.');
    set({ step: 'account' });
    return;
  }
  const problems = detailProblems(get());
  if (problems.length) {
    toast('warning', `Still needed: ${problems.join(', ')}.`);
    set({ step: 'details' });
    return;
  }
  if (get().ownProof && !ticked(get()).length) {
    toast('warning', 'Add the files that make up your proof of copyright, or let the app build it.');
    set({ step: 'proof' });
    return;
  }
  set({ running: true, taskError: null, tasks: { ...IDLE_TASKS } });
  const mark = (id: TaskId, state: TaskState) => set((s) => ({ tasks: { ...s.tasks, [id]: state } }));
  let current: TaskId = 'package';
  try {
    // Edits still open in an editor belong to the package too.
    if (!(await applyAllDrafts())) return;
    const pk = packageKey();
    if (get().audit?.key !== pk) {
      mark('package', 'running');
      const data = await api.designerUploadPackage(get().miuiVersion, undefined, get().updateOf?.productId);
      set({ audit: { data, key: pk } });
    }
    mark('package', 'done');

    current = 'proof';
    const prk = proofKey();
    let proof = get().proof;
    if (proof?.key !== prk) {
      mark('proof', 'running');
      const result = await api.designerProofBuild(proofRequest(get()));
      proof = { ...result, key: prk };
      set({ proof, copyright: null });
    }
    mark('proof', 'done');

    current = 'proofUpload';
    let copyright = get().copyright;
    if (copyright?.key !== prk) {
      mark('proofUpload', 'running');
      copyright = { file: await api.designerUploadCopyright(proof.path), key: prk };
      set({ copyright });
    }
    mark('proofUpload', 'done');

    current = 'submit';
    mark('submit', 'running');
    const s = get();
    await api.designerSubmit({
      auditId: s.audit!.data.auditId,
      ...s.form,
      tags: s.tags,
      copyrightLocator: copyright.file.fileId,
      copyrightFilename: copyright.file.filename,
      gifUrl: s.gifUrl,
      changeLog: s.updateOf?.live ? s.form.changeLog : null,
    });
    mark('submit', 'done');
    storeDraft();
    const prints = await api.themePrints().catch(() => null);
    changeRecord({ ...whoIs(useStore.getState().project), productId: s.updateOf?.productId }, (r) =>
      noteSent(r, { id: s.audit!.data.auditId, version: s.form.versionName.trim(), changeLog: s.updateOf?.live ? s.form.changeLog.trim() : '', at: new Date().toISOString(), prints }),
    );
    set({ step: 'done' });
    toast('success', s.updateOf?.live ? `Version ${s.form.versionName} submitted for review.` : 'Submitted to Xiaomi Themes for review.');
    void refreshPublished();
  } catch (e) {
    mark(current, 'error');
    set({ taskError: errorMessage(e) });
    // The station consumes an audit on submit; a failed submit may need a fresh upload.
    if (current === 'submit') set({ audit: null });
  } finally {
    set({ running: false, progress: null });
  }
}

// ----- published themes ------------------------------------------------------------

interface PublishedState {
  loading: boolean;
  loaded: boolean;
  error: string | null;
  rows: DesignerProductRow[];
}

export const usePublished = create<PublishedState>(() => ({ loading: false, loaded: false, error: null, rows: [] }));

export async function refreshPublished() {
  if (!useStore.getState().designer?.signedIn) {
    usePublished.setState({ rows: [], loaded: false, error: null });
    return;
  }
  usePublished.setState({ loading: true, error: null });
  try {
    const rows = (await api.designerProducts())?.data ?? [];
    usePublished.setState({ rows, loaded: true });
    void noteReviews(rows);
  } catch (e) {
    usePublished.setState({ error: errorMessage(e) });
  } finally {
    usePublished.setState({ loading: false });
  }
}

/** Keeps the answers to themes this app has notes on; the reasons of a rejection are asked for once. */
async function noteReviews(rows: DesignerProductRow[]) {
  for (const row of rows) {
    if (wantsReasons(row)) {
      try {
        const detail = await api.designerProduct(row.productId);
        noteStation({ ...row, ...detail }, detail.versionName ?? undefined, refusalReasons(detail.refusalReason));
      } catch {
        // Asked for again with the next refresh.
      }
    } else if (recordOf({ productId: row.productId, title: row.productName })) noteStation(row, row.versionName ?? undefined);
  }
}

/** The store entry the open theme would collide with: its own earlier version, or another of the same name. */
export function existingEntry(rows: DesignerProductRow[], productId: string | null | undefined, name: string): DesignerProductRow | undefined {
  return rows.find((r) => !!productId && r.productId === productId) ?? rows.find((r) => sameName(r.productName, name));
}

export type ReviewTone = 'blue' | 'orange' | 'green' | 'red' | 'grey' | 'online';

/** The station's own wording for an audit or product state. */
export function reviewState(row: Pick<DesignerProductRow, 'auditState' | 'productStatus'>): { label: string; tone: ReviewTone; hint: string } {
  const a = row.auditState ?? '';
  if (a) {
    if (['EDITING', 'SNAPSHOT', 'WAIT_SNAPSHOT', 'SNAPSHOT_PROCESS'].includes(a)) return { label: 'Making screenshots', tone: 'blue', hint: 'Xiaomi is generating the store screenshots; review comes next.' };
    if (a === 'WAIT_AUDIT') return { label: 'Waiting for review', tone: 'orange', hint: 'In the review queue.' };
    if (a === 'WAIT_ONLINE' || a === 'GOING_ONLINE') return { label: 'Approved, going live', tone: 'green', hint: 'Approved; it will appear in the Themes app shortly.' };
    if (a === 'REJECTED') return { label: 'Rejected', tone: 'red', hint: 'See the reason, fix it and publish a new version.' };
    return { label: 'Review state unknown', tone: 'grey', hint: a };
  }
  const p = row.productStatus ?? '';
  if (p === 'ONLINE') return { label: 'Live', tone: 'online', hint: 'Available in the Themes app.' };
  if (p === 'OFFLINE') return { label: 'Taken down', tone: 'grey', hint: 'No longer in the store.' };
  if (p === 'HIDDEN') return { label: 'Hidden', tone: 'grey', hint: 'Not listed in the store.' };
  return { label: p || 'Unknown', tone: 'grey', hint: '' };
}

/** Rejection reasons come as an object of messages (empty when there are none). */
export function refusalReasons(value: unknown): string[] {
  if (!value) return [];
  if (typeof value === 'string') return value.trim() ? [value.trim()] : [];
  if (Array.isArray(value)) return value.flatMap(refusalReasons);
  if (typeof value === 'object') return Object.values(value as Record<string, unknown>).flatMap(refusalReasons);
  return [];
}

/** Whether the station accepts a new version now (same rules as its website). */
export function canUpdate(row: Pick<DesignerProductRow, 'auditState' | 'productStatus'>): boolean {
  const a = row.auditState ?? '';
  if (a === 'REJECTED') return true;
  if (a) return false;
  return ['ONLINE', 'HIDDEN', 'OFFLINE'].includes(row.productStatus ?? '');
}
