// What the app remembers about publishing a theme: the choices made in the publish
// steps, every review with the reasons it was rejected for, and what the theme looked
// like when it was last sent and when its previews were drawn. Kept on this computer,
// never inside the .mtz. Pure; state/publishNotes.ts stores it.
import type { ProofWorkingFiles } from './api';

/** A fingerprint of one part of the theme (native `theme_prints`). */
export interface PartPrint {
  part: string;
  files: number;
  hash: string;
}

export interface ReviewReason {
  text: string;
  /** The designer has dealt with it. */
  done: boolean;
}

export interface Review {
  /** The station's audit id; made up here until it is known. */
  id: string;
  version: string;
  /** When it was sent, or when its answer was first seen. ISO. */
  at: string;
  state: 'sent' | 'rejected' | 'live';
  changeLog: string;
  reasons: ReviewReason[];
}

/** The publish steps as they were left. Uploads are not kept: the station forgets them. */
export interface PublishDraft {
  form: { productName: string; versionName: string; designerName: string; authorName: string; description: string; talkToUs: string; changeLog: string };
  tags: string[];
  miuiVersion: 'V12' | 'V15' | 'V17';
  includeArtwork: boolean | null;
  excludedArtwork: string[];
  ownProof: boolean;
  extraFiles: string[];
  excludedExtra: string[];
  sources: string;
  workingFiles: ProofWorkingFiles;
  aiText: string;
  process: string;
  /** A theme of its own, although the store has one it could be a new version of. */
  separate?: boolean;
  /** Form values that were filled in from the theme, not typed. */
  auto?: Partial<PublishDraft['form']>;
}

export interface PublishRecord {
  id: string;
  title: string;
  /** Files the theme was opened from or saved to. */
  paths: string[];
  productId: string | null;
  /** Oldest first. */
  reviews: Review[];
  draft: PublishDraft | null;
  /** The theme as it was last sent. */
  sent: PartPrint[] | null;
  /** The theme as it was when its previews were drawn. */
  drawn: PartPrint[] | null;
}

export interface Who {
  path?: string | null;
  title?: string | null;
  productId?: string | null;
}

const norm = (text: string | null | undefined) => (text ?? '').trim().toLowerCase();
/** Names many themes start out with: they say nothing about which theme it is. */
const GENERIC = /^((my|new|untitled)?\s*theme|untitled|theme backup)?(\s*\(?\d+\)?)?$/;

/** Same theme name, also when one of them was cut to the store's 18 characters. */
export function sameName(a: string | null | undefined, b: string | null | undefined): boolean {
  const [short, long] = [norm(a), norm(b)].sort((x, y) => x.length - y.length);
  if (!short) return false;
  return short === long || (short.length >= 15 && long.length > 18 && long.slice(0, 18).trim() === short);
}

export function findRecord(records: PublishRecord[], who: Who): PublishRecord | null {
  if (who.productId) {
    const hit = records.find((r) => r.productId === who.productId);
    if (hit) return hit;
  }
  // A record tied to another store theme is not this one, however alike they are.
  const free = who.productId ? records.filter((r) => !r.productId) : records;
  const path = norm(who.path);
  const byPath = path ? free.find((r) => r.paths.some((p) => norm(p) === path)) : undefined;
  if (byPath) return byPath;
  const title = norm(who.title);
  if (!title || GENERIC.test(title)) return null;
  // The name typed for the store counts as well: that is what the station calls it.
  return free.find((r) => sameName(r.title, title)) ?? free.find((r) => sameName(r.draft?.form.productName, title)) ?? null;
}

export const newRecord = (id: string, who: Who): PublishRecord => ({
  id,
  title: who.title?.trim() ?? '',
  paths: who.path ? [who.path] : [],
  productId: who.productId ?? null,
  reviews: [],
  draft: null,
  sent: null,
  drawn: null,
});

/** Adds what is now known about the theme a record belongs to. */
export function linkRecord(record: PublishRecord, who: Who): PublishRecord {
  const path = who.path && !record.paths.some((p) => norm(p) === norm(who.path)) ? who.path : null;
  const title = who.title?.trim() || record.title;
  const productId = who.productId ?? record.productId;
  if (!path && title === record.title && productId === record.productId) return record;
  return { ...record, title, productId, paths: path ? [path, ...record.paths].slice(0, 8) : record.paths };
}

// ---------- reviews ----------

export interface StationAnswer {
  auditId?: string | null;
  version?: string | null;
  state: Review['state'];
  reasons?: string[];
  /** When the station last changed the review. ISO. */
  at: string;
}

/** The station's clock and this computer's need not agree to the second. */
const CLOCK_SLACK = 5 * 60_000;

/** Takes in what the station says about a review; ticks on reasons it repeats are kept. */
export function noteAnswer(record: PublishRecord, answer: StationAnswer): PublishRecord {
  const version = answer.version?.trim() ?? '';
  const reviews = record.reviews;
  let at = answer.auditId ? reviews.findIndex((r) => r.id === answer.auditId) : -1;
  // Where a review this app did not know of goes: before one that was sent after it.
  let insert = reviews.length;
  if (at < 0) {
    const last = reviews.length - 1;
    if (last >= 0 && reviews[last].state === 'sent') {
      // An answer from before the theme was sent again is about the version before.
      if (Date.parse(answer.at) + CLOCK_SLACK >= Date.parse(reviews[last].at)) at = last;
      else insert = last;
    }
    // Sent again from the website: what the review before asked for is no longer open.
    const elsewhere =
      last >= 0 &&
      reviews[last].state === 'rejected' &&
      Date.parse(answer.at) > Date.parse(reviews[last].at) &&
      (!!answer.auditId || (answer.state === 'live' && !!version && version !== reviews[last].version));
    if (at < 0 && !(answer.state === 'rejected' ? answer.reasons?.length : elsewhere)) return record;
  }
  const before = at >= 0 ? reviews[at] : null;
  const reasons = (answer.reasons ?? []).map((text) => ({ text, done: before?.reasons.find((r) => r.text === text)?.done ?? false }));
  // The station drops its reasons once a theme is sent again; what was saved stays.
  const kept = before?.reasons.filter((r) => !reasons.some((n) => n.text === r.text)) ?? [];
  const next: Review = {
    id: answer.auditId || before?.id || `seen-${answer.at}`,
    version: version || before?.version || '',
    at: before?.at ?? answer.at,
    state: answer.state,
    changeLog: before?.changeLog ?? '',
    reasons: [...reasons, ...kept],
  };
  if (before && JSON.stringify(before) === JSON.stringify(next)) return record;
  return { ...record, reviews: before ? reviews.map((r, i) => (i === at ? next : r)) : [...reviews.slice(0, insert), next, ...reviews.slice(insert)] };
}

/** The theme was sent for review from here. */
export function noteSent(record: PublishRecord, sent: { id: string; version: string; changeLog: string; at: string; prints: PartPrint[] | null }): PublishRecord {
  const review: Review = { id: sent.id, version: sent.version, at: sent.at, state: 'sent', changeLog: sent.changeLog, reasons: [] };
  return {
    ...record,
    reviews: [...record.reviews, review].slice(-30),
    sent: sent.prints ?? record.sent,
    // The next version has another number and change log; the rest of the choices still fit it.
    draft: record.draft ? { ...record.draft, form: { ...record.draft.form, versionName: '', changeLog: '' } } : null,
  };
}

/** The review whose reasons still ask for something: the last one, if it was rejected. */
export function rejectedReview(record: PublishRecord | null): Review | null {
  const last = record?.reviews.at(-1);
  return last?.state === 'rejected' && last.reasons.length ? last : null;
}

export function tickReason(record: PublishRecord, reviewId: string, text: string, done: boolean): PublishRecord {
  return { ...record, reviews: record.reviews.map((r) => (r.id === reviewId ? { ...r, reasons: r.reasons.map((x) => (x.text === text ? { ...x, done } : x)) } : r)) };
}

/** A reason typed in by hand, for answers that came by e-mail or on the website. */
export function addReason(record: PublishRecord, text: string, at: string): PublishRecord {
  const reason = text.trim();
  if (!reason) return record;
  const last = rejectedReview(record);
  if (last) {
    if (last.reasons.some((r) => r.text === reason)) return record;
    return { ...record, reviews: record.reviews.map((r) => (r === last ? { ...r, reasons: [...r.reasons, { text: reason, done: false }] } : r)) };
  }
  // The answer to what was sent last, else a review this app knows nothing about.
  const sent = record.reviews.at(-1);
  if (sent?.state === 'sent') return { ...record, reviews: record.reviews.map((r) => (r === sent ? { ...r, state: 'rejected', reasons: [{ text: reason, done: false }] } : r)) };
  return { ...record, reviews: [...record.reviews, { id: `note-${at}`, version: '', at, state: 'rejected', changeLog: '', reasons: [{ text: reason, done: false }] }] };
}

export function removeReason(record: PublishRecord, reviewId: string, text: string): PublishRecord {
  return {
    ...record,
    reviews: record.reviews
      .map((r) => (r.id === reviewId ? { ...r, reasons: r.reasons.filter((x) => x.text !== text) } : r))
      // A review noted by hand is nothing but its reasons.
      .filter((r) => r.reasons.length || !r.id.startsWith('note-')),
  };
}

export type ReasonTarget = 'proof' | 'previews' | 'details' | 'icons' | 'lockscreen' | 'wallpapers';

/** Where in the app a reason is dealt with, going by its words. */
export function reasonTarget(text: string): ReasonTarget | null {
  const t = text.toLowerCase();
  if (/copyright|proof|infring|original(ity)?\b|authori[sz]|licen[cs]e|portrait right|\bpsd\b|source file/.test(t)) return 'proof';
  if (/preview|screenshot|cover|snapshot/.test(t)) return 'previews';
  if (/\bicons?\b/.test(t)) return 'icons';
  if (/lock ?screen/.test(t)) return 'lockscreen';
  if (/wallpaper/.test(t)) return 'wallpapers';
  if (/\b(name|title|description|tags?|keywords?|version|introduction|change ?log)\b/.test(t)) return 'details';
  return null;
}

// ---------- versions ----------

/** The version after this one: 1.0 → 1.1, 1.9 → 2.0, 1.2.9 → 1.3.0. */
export function nextVersion(version: string): string {
  const v = version.trim();
  if (!v) return '1.0';
  if (!/^\d+(\.\d+)*$/.test(v)) return /\d$/.test(v) ? v.replace(/\d+$/, (n) => String(Number(n) + 1)) : `${v} 2`;
  const parts = v.split('.').map(Number);
  if (parts.length === 1) return `${v}.1`;
  // 1.10 can read as 1.1, so a nine carries over.
  for (let i = parts.length - 1; i >= 0; i--) {
    if (i === 0 || parts[i] !== 9) {
      parts[i] += 1;
      break;
    }
    parts[i] = 0;
  }
  return parts.join('.');
}

// ---------- what changed ----------

export interface PartChange {
  part: string;
  how: 'new' | 'changed' | 'gone';
  /** Files more (or fewer) than before. */
  files: number;
}

export function changedParts(before: PartPrint[], now: PartPrint[]): PartChange[] {
  const old = new Map(before.map((p) => [p.part, p]));
  const out: PartChange[] = [];
  for (const p of now) {
    const was = old.get(p.part);
    if (!was) out.push({ part: p.part, how: 'new', files: p.files });
    else if (was.hash !== p.hash) out.push({ part: p.part, how: 'changed', files: p.files - was.files });
    old.delete(p.part);
  }
  for (const p of old.values()) out.push({ part: p.part, how: 'gone', files: -p.files });
  return out;
}

/** A change log to start from. Empty when nothing a user would notice has changed. */
export function changeLogFrom(changes: PartChange[], label: (part: string) => string): string {
  const seen = changes.filter((c) => c.part !== 'previews');
  const list = (how: PartChange['how'], text: (c: PartChange) => string) => seen.filter((c) => c.how === how).map(text);
  const added = list('new', (c) => label(c.part));
  const updated = list('changed', (c) => (c.part === 'icons' && c.files > 0 ? `${label(c.part)} (${c.files} more)` : label(c.part)));
  const gone = list('gone', (c) => label(c.part));
  return [added.length && `New: ${added.join(', ')}`, updated.length && `Updated: ${updated.join(', ')}`, gone.length && `Removed: ${gone.join(', ')}`].filter(Boolean).join('\n');
}

/** Parts that show in preview pictures. */
const SHOWN = /^(icons|lockscreen|wallpapers|home|systemui|settings|framework|fonts|clock_.*|com\.android\.(mms|contacts)|miui\.systemui\.plugin)$/;
export const showsInPreviews = (part: string) => SHOWN.test(part);

/** What changed since the previews were drawn, of what they show. */
export const staleParts = (drawn: PartPrint[], now: PartPrint[]) =>
  changedParts(drawn, now)
    .filter((c) => showsInPreviews(c.part))
    .map((c) => c.part);
