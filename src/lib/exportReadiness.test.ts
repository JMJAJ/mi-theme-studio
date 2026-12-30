import { describe, expect, it } from 'vitest';
import { fileChecks, outlook, storeChecks } from './exportReadiness';
import type { Check } from './publishReadiness';

const check = (id: string, group: Check['group'], state: Check['state'] = 'ok'): Check => ({ id, group, state, title: id, why: '', weight: 1 });
const ready = [check('reasons', 'theme', 'bad'), check('files', 'theme'), check('previews', 'theme'), check('tags', 'page', 'bad'), check('account', 'page', 'warn'), check('source', 'proof', 'warn')];
const none = { nameless: false, phone: null, warnings: 0 };
const ids = (checks: Check[]) => checks.map((c) => c.id);

describe('theme file checks', () => {
  it('leaves what only the store asks for out of the file', () => {
    expect(ids(fileChecks(ready, none))).toEqual(['files', 'previews']);
  });

  it('shows every check once, and signing in not at all', () => {
    expect(ids(storeChecks(ready))).toEqual(['reasons', 'tags', 'source']);
    expect([...ids(fileChecks(ready, none)), ...ids(storeChecks(ready)), 'account'].sort()).toEqual(ids(ready).sort());
  });

  it('does not call waiting for a review something to fix', () => {
    const reviewed = [...ready, check('same-name', 'page', 'bad')];
    expect(ids(storeChecks(reviewed))).toContain('same-name');
    expect(ids(storeChecks(reviewed, true))).toEqual(['reasons', 'tags', 'source']);
  });

  it('keeps warnings apart from errors, and does not call such files fine as well', () => {
    const warned = fileChecks(ready, { ...none, warnings: 2 });
    expect(ids(warned)).toEqual(['file-warnings', 'previews']);
    expect(warned[0]).toMatchObject({ state: 'warn', title: '2 warnings in the files' });
    const broken = ready.map((c) => (c.id === 'files' ? { ...c, state: 'bad' as const } : c));
    expect(ids(fileChecks(broken, { ...none, warnings: 1 })).sort()).toEqual(['file-warnings', 'files', 'previews']);
  });

  it('stops at a theme without a name', () => {
    expect(fileChecks(ready, { ...none, nameless: true }).at(-1)).toMatchObject({ id: 'name', state: 'bad', fix: { to: 'details' } });
  });

  it('compares with the connected phone', () => {
    const older = fileChecks(ready, { ...none, phone: { supported: false, theme: '17', phone: '15.0' } });
    expect(older.at(-1)).toMatchObject({ id: 'phone', state: 'warn' });
    expect(older.at(-1)!.why).toContain('Theme format 17, the phone takes up to 15.0.');
    const silent = fileChecks(ready, { ...none, phone: { supported: true, theme: null, phone: null } });
    expect(silent.at(-1)).toMatchObject({ state: 'ok', title: 'Fits the connected phone' });
  });
});

describe('the headline', () => {
  const ok = check('files', 'theme');
  const [bad, warn] = [check('tags', 'page', 'bad'), check('source', 'proof', 'warn')];

  it('counts what has to be fixed, and says when the file is fine all the same', () => {
    expect(outlook([ok], [bad, warn], null)).toMatchObject({ tone: 'err', bad: 1, warn: 1, title: '1 thing to fix', text: 'Only publishing needs this. The theme file is fine to export.' });
    expect(outlook([check('files', 'theme', 'bad')], [bad], null)).toMatchObject({ title: '2 things to fix', text: 'The theme may not work on a phone until this is done.' });
  });

  it('is ready when nothing has to be fixed', () => {
    expect(outlook([ok], [warn], null)).toMatchObject({ tone: 'warn', title: 'Ready to publish', text: '1 thing below is worth a look first.' });
    expect(outlook([ok], [], null)).toMatchObject({ tone: 'ok', title: 'Ready to publish' });
  });

  it('does not say ready before the files were checked', () => {
    expect(outlook([check('files', 'theme', 'warn')], [], null)).toMatchObject({ tone: 'warn', title: 'Not checked yet' });
  });

  it('has nothing to fix for a version that is with Xiaomi', () => {
    expect(outlook([ok], [], 'Waiting for review')).toMatchObject({ tone: 'info', title: 'Waiting for review' });
    expect(outlook([ok], [bad], 'Waiting for review').text).toBe('Nothing to do for the version you sent. The next one has 1 thing to fix.');
  });
});
