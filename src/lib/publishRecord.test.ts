import { describe, expect, it } from 'vitest';
import {
  addReason,
  changedParts,
  changeLogFrom,
  findRecord,
  linkRecord,
  newRecord,
  nextVersion,
  noteAnswer,
  noteSent,
  reasonTarget,
  rejectedReview,
  removeReason,
  sameName,
  staleParts,
  tickReason,
  type PublishDraft,
  type PublishRecord,
} from './publishRecord';

const record = (id: string, who: Partial<PublishRecord>): PublishRecord => ({ ...newRecord(id, {}), ...who });
const print = (part: string, files: number, hash: string) => ({ part, files, hash });

describe('finding what belongs to a theme', () => {
  const blue = record('a', { title: 'Blue Flower', paths: ['C:\\Themes\\blue.mtz'], productId: 'p1' });
  const plain = record('b', { title: 'My Theme', paths: ['C:\\Themes\\new.mtz'] });

  it('goes by store id, then file, then name', () => {
    expect(findRecord([plain, blue], { productId: 'p1' })?.id).toBe('a');
    expect(findRecord([plain, blue], { path: 'c:\\themes\\BLUE.mtz', title: 'Renamed' })?.id).toBe('a');
    expect(findRecord([plain, blue], { path: 'D:\\copy.mtz', title: ' blue flower ' })?.id).toBe('a');
    expect(findRecord([plain, blue], { path: 'D:\\copy.mtz', title: 'Red' })).toBeNull();
  });

  it('knows a name the store has cut or that was typed for the store', () => {
    expect(sameName('Blue Girl and Pink', 'Blue Girl and Pink Flowers')).toBe(true);
    expect(sameName('Night', 'Night Garden')).toBe(false);
    expect(sameName('', '')).toBe(false);
    const long = record('l', { title: 'Blue Girl and Pink Flowers' });
    expect(findRecord([long], { title: 'Blue Girl and Pink', productId: 'p4' })?.id).toBe('l');
    const renamed = record('r', { title: 'theme_final_3', draft: { form: { productName: 'Night Garden' } } as unknown as PublishDraft });
    expect(findRecord([renamed], { title: 'Night Garden', productId: 'p5' })?.id).toBe('r');
  });

  it('does not take a name every new theme has, or a theme tied to another store entry', () => {
    expect(findRecord([plain], { title: 'My Theme' })).toBeNull();
    expect(findRecord([plain], { title: 'New theme (2)' })).toBeNull();
    expect(findRecord([record('c', { title: 'Untitled' })], { title: 'untitled' })).toBeNull();
    expect(findRecord([record('d', { title: '' })], { title: '' })).toBeNull();
    expect(findRecord([blue], { productId: 'p2', title: 'Blue Flower', path: 'C:\\Themes\\blue.mtz' })).toBeNull();
  });

  it('learns new files and the store id', () => {
    const next = linkRecord(plain, { path: 'D:\\v2.mtz', title: 'Night', productId: 'p9' });
    expect(next).toMatchObject({ title: 'Night', productId: 'p9', paths: ['D:\\v2.mtz', 'C:\\Themes\\new.mtz'] });
    expect(linkRecord(next, { path: 'd:\\V2.mtz', title: 'Night' })).toBe(next);
  });
});

describe('reviews', () => {
  const at = '2026-12-01T10:00:00.000Z';
  const sent = noteSent(record('a', { title: 'Blue' }), { id: 'local-1', version: '1.0', changeLog: '', at, prints: [print('icons', 4, 'x')] });

  it('ties the answer to what was sent and keeps the reasons after the station drops them', () => {
    const rejected = noteAnswer(sent, { auditId: '77', version: '1.0', state: 'rejected', reasons: ['No proof of copyright', 'Icons unclear'], at });
    expect(rejected.reviews).toHaveLength(1);
    expect(rejected.reviews[0]).toMatchObject({ id: '77', state: 'rejected', at });
    const ticked = tickReason(rejected, '77', 'Icons unclear', true);
    // Asked again: nothing new, and the tick stays.
    expect(noteAnswer(ticked, { auditId: '77', version: '1.0', state: 'rejected', reasons: ['No proof of copyright', 'Icons unclear'], at })).toBe(ticked);
    const again = noteSent(ticked, { id: 'local-2', version: '1.0', changeLog: '', at, prints: null });
    expect(rejectedReview(again)).toBeNull();
    expect(again.reviews[0].reasons).toEqual([
      { text: 'No proof of copyright', done: false },
      { text: 'Icons unclear', done: true },
    ]);
    expect(again.sent).toEqual([print('icons', 4, 'x')]);
  });

  it('takes in a rejection of a theme sent from the website, and nothing else', () => {
    const empty = record('a', { title: 'Blue' });
    expect(noteAnswer(empty, { auditId: '1', version: '1.0', state: 'live', at })).toBe(empty);
    expect(noteAnswer(empty, { auditId: '1', version: '1.0', state: 'rejected', reasons: [], at })).toBe(empty);
    expect(rejectedReview(noteAnswer(empty, { auditId: '1', version: '1.0', state: 'rejected', reasons: ['Copyright'], at }))?.id).toBe('1');
    // An older rejection does not become the answer to what was sent since, even for the same version.
    const other = noteAnswer(sent, { auditId: '3', version: '1.0', state: 'rejected', reasons: ['Copyright'], at: '2026-11-20T10:00:00.000Z' });
    expect(other.reviews.map((r) => [r.id, r.state])).toEqual([
      ['3', 'rejected'],
      ['local-1', 'sent'],
    ]);
    expect(rejectedReview(other)).toBeNull();
    // A version typed differently on the website is still the answer when it comes later.
    expect(rejectedReview(noteAnswer(sent, { auditId: '4', version: 'v1.0', state: 'rejected', reasons: ['Copyright'], at: '2026-12-03T10:00:00.000Z' }))?.id).toBe('4');
  });

  it('keeps reasons typed in by hand', () => {
    const noted = addReason(record('a', {}), '  Preview is blurry ', at);
    expect(rejectedReview(noted)?.reasons).toEqual([{ text: 'Preview is blurry', done: false }]);
    expect(addReason(noted, 'Preview is blurry', at)).toBe(noted);
    expect(rejectedReview(addReason(noted, 'Name too long', at))?.reasons).toHaveLength(2);
    expect(removeReason(noted, noted.reviews[0].id, 'Preview is blurry').reviews).toEqual([]);
    expect(rejectedReview(addReason(sent, 'Too dark', at))).toMatchObject({ id: 'local-1', state: 'rejected' });
  });

  it('starts the next version with an empty change log and the same proof', () => {
    const form = { productName: 'Blue', versionName: '1.1', designerName: 'A', authorName: 'A', description: 'x', talkToUs: '', changeLog: 'New icons' };
    const draft = { form, extraFiles: ['C:\\Lock.psd'], process: 'Drawn in Figma' } as unknown as PublishDraft;
    const next = noteSent(record('a', { draft }), { id: 'l', version: '1.1', changeLog: 'New icons', at, prints: null });
    expect(next.draft).toMatchObject({ extraFiles: ['C:\\Lock.psd'], process: 'Drawn in Figma', form: { changeLog: '', versionName: '', productName: 'Blue' } });
    expect(next.reviews[0].changeLog).toBe('New icons');
  });

  it('closes the reasons when the theme was sent again from the website', () => {
    const rejected = noteAnswer(record('a', {}), { auditId: '1', version: '1.0', state: 'rejected', reasons: ['Copyright'], at: '2026-12-01T10:00:00.000Z' });
    const again = noteAnswer(rejected, { auditId: '2', version: '1.0', state: 'sent', at: '2026-12-03T10:00:00.000Z' });
    expect(rejectedReview(again)).toBeNull();
    expect(again.reviews.map((r) => r.id)).toEqual(['1', '2']);
    // The version still in the store says nothing about the rejected one.
    expect(noteAnswer(rejected, { auditId: null, version: '1.0', state: 'live', at: '2026-12-03T10:00:00.000Z' })).toBe(rejected);
    expect(noteAnswer(rejected, { auditId: '0', version: '0.9', state: 'live', at: '2026-11-01T10:00:00.000Z' })).toBe(rejected);
  });

  it('knows where a reason is dealt with', () => {
    expect(reasonTarget('Please provide the proof of copyright (PSD source files).')).toBe('proof');
    expect(reasonTarget('The preview image does not match the theme')).toBe('previews');
    expect(reasonTarget('Some icons are not adapted')).toBe('icons');
    expect(reasonTarget('Lock screen text is cut off')).toBe('lockscreen');
    expect(reasonTarget('The product name contains special characters')).toBe('details');
    expect(reasonTarget('Does not meet our standards')).toBeNull();
  });
});

describe('what changed', () => {
  const before = [print('icons', 170, 'a'), print('lockscreen', 40, 'b'), print('boot', 1, 'c'), print('previews', 6, 'p')];
  const now = [print('icons', 182, 'a2'), print('lockscreen', 40, 'b'), print('com.android.mms', 9, 'd'), print('previews', 9, 'p2')];
  const label = (part: string) => ({ icons: 'Icons', 'com.android.mms': 'Messages', boot: 'Boot animation' })[part] ?? part;

  it('writes a change log to start from', () => {
    expect(changeLogFrom(changedParts(before, now), label)).toBe('New: Messages\nUpdated: Icons (12 more)\nRemoved: Boot animation');
    expect(changeLogFrom(changedParts(before, before), label)).toBe('');
    expect(changeLogFrom(changedParts([print('previews', 1, 'x')], [print('previews', 2, 'y')]), label)).toBe('');
  });

  it('calls previews old only for parts they show', () => {
    expect(staleParts(before, now)).toEqual(['icons', 'com.android.mms']);
    expect(staleParts(before, [...before.slice(0, 2), print('boot', 1, 'other')])).toEqual([]);
  });
});

describe('version numbers', () => {
  it('counts on from the one in the store', () => {
    expect(['1.0', '1.9', '1.2.9', '9.9', '1.10', '3', 'v2', ' 1.4 ', '', '1.0 beta'].map(nextVersion)).toEqual(['1.1', '2.0', '1.3.0', '10.0', '1.11', '3.1', 'v3', '1.5', '1.0', '1.0 beta 2']);
  });
});
