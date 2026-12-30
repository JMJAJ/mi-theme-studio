// Check & export in words: what stands between the theme and a phone, what only the store
// asks for, and the one sentence that sums it up. Builds on the publish readiness checks.
import { plural } from './format';
import type { Check } from './publishReadiness';

export interface PhoneFit {
  supported: boolean;
  /** Theme formats in words, null when they are not known. */
  theme: string | null;
  phone: string | null;
}

const aboutFile = (c: Check) => c.group === 'theme' && c.id !== 'reasons';

/** The theme file by itself, however far publishing has come: whether a phone lists it and applies all of it. */
export function fileChecks(ready: Check[], { nameless, phone, warnings }: { nameless: boolean; phone: PhoneFit | null; warnings: number }): Check[] {
  const out = ready.filter(aboutFile);
  if (warnings) {
    // Warnings are a point of their own: they are worth a look, errors have to go.
    const files = out.findIndex((c) => c.id === 'files');
    const row: Check = { id: 'file-warnings', group: 'theme', state: 'warn', weight: 0, title: `${plural(warnings, 'warning')} in the files`, why: 'Themes usually work with these.' };
    if (files >= 0) out.splice(files, out[files].state === 'ok' ? 1 : 0, row);
    else out.push(row);
  }
  if (nameless)
    out.push({ id: 'name', group: 'theme', state: 'bad', weight: 0, title: 'The theme has no name', why: 'Theme Manager lists it as a blank entry.', fix: { label: 'Add a name', to: 'details' } });
  if (phone?.supported)
    out.push({
      id: 'phone',
      group: 'theme',
      state: 'ok',
      weight: 0,
      title: 'Fits the connected phone',
      why: phone.phone ? `The phone takes themes up to format ${phone.phone}${phone.theme ? `; this one is ${phone.theme}` : ''}.` : 'The phone did not say which theme format it takes, so there is nothing to compare.',
    });
  else if (phone)
    out.push({
      id: 'phone',
      group: 'theme',
      state: 'warn',
      weight: 0,
      title: 'Made for a newer system than the connected phone',
      why: `Theme format ${phone.theme ?? '?'}, the phone takes up to ${phone.phone ?? '?'}. Newer parts may be refused or look wrong there. Phones on newer systems are fine.`,
      fix: { label: 'Choose system', to: 'target' },
    });
  return out;
}

/**
 * What only matters for the store. Signing in has its own place, so it is left out; and while
 * Xiaomi is reviewing the theme, waiting for that is nothing to fix.
 */
export const storeChecks = (ready: Check[], waiting = false) => ready.filter((c) => !aboutFile(c) && c.id !== 'account' && !(waiting && c.id === 'same-name'));

export interface Outlook {
  tone: 'err' | 'warn' | 'ok' | 'info';
  bad: number;
  warn: number;
  title: string;
  text: string;
}

/** The headline. `review` is what the station calls the review the theme is in, null when it is in none. */
export function outlook(file: Check[], store: Check[], review: string | null): Outlook {
  const count = (list: Check[], state: Check['state']) => list.filter((c) => c.state === state).length;
  const all = [...file, ...store];
  const [bad, warn] = [count(all, 'bad'), count(all, 'warn')];
  const say = (tone: Outlook['tone'], title: string, text: string): Outlook => ({ tone, bad, warn, title, text });
  if (review) return say('info', review, bad ? `Nothing to do for the version you sent. The next one has ${plural(bad, 'thing')} to fix.` : 'Nothing to do right now. You can already get the next version ready.');
  if (count(file, 'bad')) return say('err', `${plural(bad, 'thing')} to fix`, 'The theme may not work on a phone until this is done.');
  if (bad) return say('err', `${plural(bad, 'thing')} to fix`, 'Only publishing needs this. The theme file is fine to export.');
  if (file.some((c) => c.id === 'files' && c.state === 'warn')) return say('warn', 'Not checked yet', 'Press Check again to look for broken files.');
  if (warn) return say('warn', 'Ready to publish', `${plural(warn, 'thing')} below ${warn === 1 ? 'is' : 'are'} worth a look first.`);
  return say('ok', 'Ready to publish', 'Every check is fine.');
}
