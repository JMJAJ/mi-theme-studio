import { describe, expect, it } from 'vitest';
import { isMoving, leftovers, missingPreviews, readiness, verdict, type ReadinessInput } from './publishReadiness';

const file = (path: string, component: string, kind: 'image' | 'xml' | 'binary' = 'image', size = 1000) => ({ path, component, kind, size });
const psd = { path: 'C:\\w\\Lock.psd', rel: 'Lock.psd', size: 9, root: 'C:\\w\\Lock.psd', source: true, layers: 12 };

const good: ReadinessInput = {
  files: [
    file('icons!/res/drawable-xxhdpi/a.png', 'icons'),
    file('wallpaper/default_wallpaper.jpg', 'wallpapers'),
    file('preview/en_US_launcher_0.jpg', 'previews'),
    file('preview/en_US_lockscreen_0.jpg', 'previews'),
    file('preview/en_US_icons_0.jpg', 'previews'),
  ],
  totalBytes: 5000,
  validation: { errors: 0, warnings: 0 },
  declared: 'V17',
  targetGaps: [],
  hasDetails: true,
  own: { title: 'Night Garden', version: '1.0' },
  page: { productName: 'Night Garden', versionName: '1.0', designerName: 'Ann', authorName: 'Ann', description: 'Lanterns.', changeLog: '' },
  chosen: { tags: ['Dark'], video: false, proof: { own: false, files: [psd], gone: [], notes: '' } },
  updateOf: null,
  existing: null,
  moving: false,
  stale: [],
  borrowed: { files: 0, sources: [], previews: 0 },
  reasons: [],
  signedIn: true,
};
const run = (change: Partial<ReadinessInput>) => readiness({ ...good, ...change });
const open = (change: Partial<ReadinessInput>) => run(change).filter((c) => c.state !== 'ok').map((c) => `${c.state} ${c.id}`);
const proof = (change: Partial<NonNullable<ReadinessInput['chosen']>['proof']>) => ({ chosen: { ...good.chosen!, proof: { ...good.chosen!.proof, ...change } } });

describe('publish readiness', () => {
  it('has nothing to say about a finished theme', () => {
    expect(open({})).toEqual([]);
    expect(verdict(run({}))).toEqual({ score: 100, bad: 0, warn: 0, text: 'Ready to publish' });
  });

  it('stops what the station refuses', () => {
    const page = { ...good.page, productName: 'x'.repeat(19), description: ' ' };
    const [check] = run({ page }).filter((c) => c.id === 'page');
    expect(check).toMatchObject({ state: 'bad', title: 'Store page is missing: description', fix: { to: 'store-page' } });
    expect(check.why).toContain('name (19 of 18 characters)');
    expect(open({ chosen: { ...good.chosen!, tags: [] } })).toEqual(['bad tags']);
    expect(open({ chosen: { ...good.chosen!, tags: ['a;b'] } })).toEqual(['bad tags']);
    expect(open({ files: [], validation: { errors: 2, warnings: 0 }, hasDetails: false })).toEqual(['bad details', 'bad parts', 'bad files', 'warn previews']);
  });

  it('never scores a theme with a stopper as nearly done', () => {
    const v = verdict(run({ existing: { name: 'Night Garden', updatable: false, separate: false } }));
    expect(v.score).toBeLessThan(60);
    expect(v.text).toBe('1 thing to fix first');
    const soft = verdict(run({ stale: ['Icons'] }));
    expect(soft.score).toBeGreaterThan(90);
    expect(soft.score).toBeLessThan(100);
    expect(soft.text).toBe('Can be sent, 1 thing could be better');
  });

  it('looks at the previews', () => {
    const files = good.files.filter((f) => !/icons_0|lockscreen_0/.test(f.path));
    expect(missingPreviews(files)).toEqual(['lockscreen', 'icons']);
    expect(run({ files }).find((c) => c.id === 'previews')).toMatchObject({ state: 'warn', title: 'Previews leave out the lock screen and the icons', fix: { to: 'missing-previews' } });
    expect(open({ stale: ['Icons'], borrowed: { files: 3, sources: ['Sky'], previews: 2 } })).toEqual(['warn previews-borrowed', 'warn borrowed']);
  });

  it('finds what does not belong in the package', () => {
    const files = [...good.files, file('icons!/res/Thumbs.db', 'icons', 'binary'), file('wallpaper/lock.PSD', 'wallpapers', 'binary'), file('etc/theme.conf', 'other', 'binary')];
    expect(leftovers(files)).toEqual(['icons!/res/Thumbs.db', 'wallpaper/lock.PSD']);
    expect(open({ files })).toEqual(['warn leftovers', 'warn unknown']);
    expect(leftovers([file('lockscreen!/advance/tail.png', 'lockscreen'), file('com.android.mms!/theme_values.xml', 'apps')])).toEqual([]);
  });

  it('asks for a new version number and a change log on updates only', () => {
    const updateOf = { productName: 'Night Garden', versionName: '1.0', live: true };
    expect(open({ updateOf })).toEqual(['bad version', 'bad change-log']);
    expect(open({ updateOf: { ...updateOf, live: false } })).toEqual([]);
    expect(open({ updateOf, page: { ...good.page, versionName: '1.1', changeLog: 'More icons' }, own: { title: 'Night Garden', version: '1.1' } })).toEqual([]);
  });

  it('compares the store page with the theme', () => {
    // The store takes 18 characters; a longer name cut there is the same name.
    expect(open({ own: { title: 'Blue Girl and Pink Flowers', version: '1.0' }, page: { ...good.page, productName: 'Blue Girl and Pink' } })).toEqual([]);
    expect(open({ declared: null })).toEqual(['warn target']);
  });

  it('asks for nothing the app does itself when the theme is sent', () => {
    const change = { targetGaps: ['the <MIUI-Theme> root', 'editor version 2.0.8'], own: { title: 'Old name', version: '0.9' } };
    expect(open(change)).toEqual([]);
    expect(run(change).flatMap((c) => c.auto ?? [])).toEqual([
      'fills in the technical details HyperOS 3 themes need',
      'gives the theme itself the name “Night Garden” and version 1.0',
    ]);
    expect(run({}).flatMap((c) => c.auto ?? [])).toEqual([]);
  });

  it('knows a theme that is in the store already', () => {
    const existing = { name: 'Night Garden', updatable: true, separate: false };
    expect(open({ existing })).toEqual([]);
    expect(open({ existing: { ...existing, updatable: false } })).toEqual(['bad same-name']);
    expect(open({ existing: { ...existing, separate: true } })).toEqual(['bad same-name']);
  });

  it('judges the proof the way reviewers do', () => {
    expect(open(proof({ files: [] }))).toEqual(['warn source']);
    expect(open(proof({ files: [{ ...psd, layers: 1 }] }))).toEqual(['warn source']);
    expect(open(proof({ files: [{ ...psd, path: 'C:\\w\\Lock.xcf', rel: 'Lock.xcf' }] }))).toEqual(['warn source']);
    const both = readiness({ ...good, ...proof({ files: [psd, { ...psd, rel: 'Flat.psd', path: 'C:\\w\\Flat.psd', layers: 0 }] }) }).find((c) => c.id === 'source');
    expect(both).toMatchObject({ state: 'ok', title: '1 source file with layers', why: 'Lock.psd. No layers, so no help to the reviewer: Flat.psd' });
    expect(open(proof({ own: true, files: [] }))).toEqual(['bad source']);
    expect(open(proof({ gone: ['C:\\w\\Clock.psd'] }))).toEqual(['warn gone']);
    const borrowed = { files: 3, sources: ['Sky'], previews: 0 };
    expect(open({ borrowed })).toEqual(['warn borrowed']);
    expect(open({ borrowed, ...proof({ notes: 'Sky by Ann, used with permission' }) })).toEqual([]);
    expect(open({ chosen: null })).toEqual(['warn source']);
  });

  it('keeps open reasons from the last review in the way', () => {
    const reasons = [
      { text: 'Icons unclear', done: true },
      { text: 'No proof', done: false },
    ];
    expect(open({ reasons })).toEqual(['bad reasons']);
    expect(open({ reasons: reasons.map((r) => ({ ...r, done: true })) })).toEqual([]);
  });

  it('asks for a video only when the theme moves', () => {
    expect(isMoving(['<Lockscreen><Image src="a.png"><PositionAnimation/></Image></Lockscreen>'])).toBe(true);
    expect(isMoving(['<Lockscreen><Image x="#time_sys/10"/></Lockscreen>'])).toBe(true);
    expect(isMoving(['<Lockscreen><DateTime format="HH:mm"/></Lockscreen>'])).toBe(false);
    expect(open({ moving: true })).toEqual(['warn video']);
    expect(open({ moving: true, chosen: { ...good.chosen!, video: true } })).toEqual([]);
  });

  it('does not count being signed out against the theme', () => {
    expect(verdict(run({ signedIn: false })).score).toBe(100);
  });
});
