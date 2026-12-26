// Publishing notes of every theme (choices, reviews, reasons), on this computer only.
// The open theme finds its own by store id, file or name; see lib/publishRecord.
import { useMemo } from 'react';
import { create } from 'zustand';
import { api, type DesignerProductDetail, type DesignerProductRow } from '../lib/api';
import {
  addReason,
  findRecord,
  linkRecord,
  newRecord,
  noteAnswer,
  removeReason,
  sameName,
  staleParts,
  tickReason,
  type PublishRecord,
  type StationAnswer,
  type Who,
} from '../lib/publishRecord';
import type { ProjectSnapshot } from '../lib/types';
import { toast, useStore } from './store';

const KEY = 'mts.publish.v1';
const MAX_RECORDS = 60;

function read(): PublishRecord[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((r) => r && typeof r.id === 'string' && Array.isArray(r.reviews) && Array.isArray(r.paths)) : [];
  } catch {
    return [];
  }
}

export const useNotes = create<{ records: PublishRecord[] }>(() => ({ records: read() }));

function write(records: PublishRecord[]) {
  useNotes.setState({ records });
  try {
    localStorage.setItem(KEY, JSON.stringify(records));
  } catch {
    // Storage unavailable: the notes still work for this session.
  }
}

export const whoIs = (project: ProjectSnapshot | null): Who => ({ path: project?.sourcePath, title: project?.title });

export const recordOf = (who: Who) => findRecord(useNotes.getState().records, who);
export const currentRecord = () => recordOf(whoIs(useStore.getState().project));

export interface StationNoteResult {
  record: PublishRecord | null;
  becameLive: boolean;
}

/** The open theme's notes, or null when there are none yet. */
export function useRecord(): PublishRecord | null {
  const project = useStore((s) => s.project);
  const records = useNotes((s) => s.records);
  return useMemo(() => (project ? findRecord(records, whoIs(project)) : null), [records, project?.sourcePath, project?.title]);
}

/**
 * Changes a theme's notes, starting them when there are none. Nothing is stored when
 * `change` gives back what it got.
 */
export function changeRecord(who: Who, change: (record: PublishRecord) => PublishRecord, link: Who = who): PublishRecord | null {
  const records = useNotes.getState().records;
  const found = findRecord(records, who);
  const base = found ?? newRecord(`${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, who);
  const changed = change(base);
  if (changed === base) return found;
  const next = linkRecord(changed, link);
  write([next, ...records.filter((r) => r.id !== base.id)].slice(0, MAX_RECORDS));
  return next;
}

const change = (fn: (record: PublishRecord) => PublishRecord) => changeRecord(whoIs(useStore.getState().project), fn);

export const setReasonDone = (reviewId: string, text: string, done: boolean) => change((r) => tickReason(r, reviewId, text, done));
export const noteReason = (text: string) => change((r) => addReason(r, text, new Date().toISOString()));
export const dropReason = (reviewId: string, text: string) => change((r) => removeReason(r, reviewId, text));

// ---------- the station's answers ----------

/** The station writes times as 2026-12-01T10:00:00.000+0000. */
export function stationTime(text: string | null | undefined): string {
  const date = new Date((text ?? '').replace(/\+0000$/, 'Z'));
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

/** What a row of the station's list says about its last review. */
export function answerOf(row: Pick<DesignerProductRow, 'auditId' | 'auditState' | 'productStatus' | 'updateTime'>, version?: string, reasons?: string[]): StationAnswer {
  return {
    auditId: row.auditId ?? null,
    version,
    state: row.auditState === 'REJECTED' ? 'rejected' : !row.auditState && row.productStatus === 'ONLINE' ? 'live' : 'sent',
    reasons,
    at: stationTime(row.updateTime),
  };
}

/** Keeps what the station says about a theme: it forgets the reasons once the theme is sent again. */
export function noteStation(row: DesignerProductRow | DesignerProductDetail, version?: string, reasons?: string[]): StationNoteResult {
  const who: Who = { productId: row.productId, title: row.productName };
  // The store's name is cut to 18 characters, so it does not replace the theme's own.
  const known = recordOf(who);
  const next = changeRecord(who, (r) => noteAnswer(r, answerOf(row, version, reasons)), { productId: row.productId, title: known?.title || row.productName });
  const beforeLive = known?.reviews.at(-1)?.state === 'live';
  const afterLive = next?.reviews.at(-1)?.state === 'live';
  return { record: next, becameLive: !beforeLive && !!afterLive };
}

const liveChecks = new Map<string, Promise<boolean>>();

/** Checks the open theme once after startup/open and announces a newly live submission. */
export function notifyLiveThemeOnOpen(project = useStore.getState().project): Promise<boolean> {
  if (!project || !useStore.getState().designer?.signedIn) return Promise.resolve(false);
  const key = project.sourcePath || project.title;
  const previous = liveChecks.get(key);
  if (previous) return previous;

  const check = (async () => {
    try {
      const record = recordOf(whoIs(project));
      const rows = (await api.designerProducts())?.data ?? [];
      const row = rows.find((entry) => (record?.productId && entry.productId === record.productId) || sameName(entry.productName, project.title));
      if (!row) return false;
      const result = noteStation(row, row.versionName ?? undefined);
      if (!result.becameLive) return false;
      toast('success', `“${record?.title || project.title}” is now live on Xiaomi Themes.`);
      return true;
    } catch {
      return false;
    }
  })();
  liveChecks.set(key, check);
  void check.finally(() => liveChecks.delete(key));
  return check;
}

/** Whether a rejected theme's reasons still have to be fetched: only for themes with notes, and the open one. */
export function wantsReasons(row: DesignerProductRow): boolean {
  if (row.auditState !== 'REJECTED') return false;
  const record = recordOf({ productId: row.productId, title: row.productName });
  if (!record) return sameName(useStore.getState().project?.title, row.productName);
  return !record.reviews.some((r) => r.id === row.auditId && r.reasons.length);
}

// ---------- previews ----------

/**
 * Remembers what the theme looked like when its previews were drawn. After redrawing only
 * some of them the others are as old as before, so that is remembered only when it is true
 * of all.
 */
export async function notePreviewsDrawn(all: boolean) {
  try {
    const now = await api.themePrints();
    change((r) => (all || (r.drawn !== null && !staleParts(r.drawn, now).length) ? { ...r, drawn: now } : r));
  } catch {
    // Without it the check goes by which files were changed since the theme was opened.
  }
}
