// "Would this get through?" before anything is uploaded: the station's own form rules,
// what makes Theme Manager show a theme badly, and what reviewers send back. Pure; each
// check says why it matters and where to fix it.
import type { DesignerProofEntry } from './api';
import { formatBytes, plural } from './format';
import type { ReviewReason } from './publishRecord';
import { gapsInWords } from './themeTarget';
import type { FileInfo } from './types';

export type CheckState = 'ok' | 'warn' | 'bad';
export type FixTo =
  | 'details'
  | 'create-details'
  | 'target'
  | 'parts'
  | 'validate'
  | 'problems'
  | 'previews'
  | 'missing-previews'
  | 'replace-previews'
  | 'leftovers'
  | 'store-page'
  | 'proof'
  | 'whats-new'
  | 'reasons'
  | 'sign-in';

export interface Check {
  id: string;
  group: 'theme' | 'page' | 'proof';
  state: CheckState;
  title: string;
  why: string;
  /** How much it counts towards the score; 0 is shown only. */
  weight: number;
  fix?: { label: string; to: FixTo };
  /** Nothing to do: the app does this when the theme is sent. Follows “When you send, the app”. */
  auto?: string;
}

export interface ReadinessInput {
  files: Pick<FileInfo, 'path' | 'component' | 'kind' | 'size'>[];
  totalBytes: number;
  /** null while the check has not run. */
  validation: { errors: number; warnings: number } | null;
  /** The system description.xml declares, as the station calls it. */
  declared: 'V15' | 'V17' | null;
  /** What description.xml lacks for the system it declares, in words (see targetGaps). */
  targetGaps: string[];
  hasDetails: boolean;
  /** The theme's own name and version, to compare with the store page. */
  own: { title: string; version: string };
  /** The store page: what was typed in the publish steps, else the theme's details. */
  page: { productName: string; versionName: string; designerName: string; authorName: string; description: string; changeLog: string };
  /** null before publishing was started: there is nothing chosen to check yet. */
  chosen: {
    tags: string[];
    video: boolean;
    proof: {
      own: boolean;
      /** Files ticked for the proof. */
      files: DesignerProofEntry[];
      /** Files added earlier that are no longer on disk. */
      gone: string[];
      /** What the designer wrote about third-party material. */
      notes: string;
    };
  } | null;
  updateOf: { productName: string; versionName: string; live: boolean } | null;
  /** The designer already has this theme, or one of its name, in the store. */
  existing: { name: string; updatable: boolean; separate: boolean } | null;
  /** The lock screen or a clock is animated. */
  moving: boolean;
  /** Parts that changed since the previews were drawn, by name. */
  stale: string[];
  /** Files of the theme that came from other themes. */
  borrowed: { files: number; sources: string[]; previews: number };
  reasons: ReviewReason[];
  signedIn: boolean;
}

/** The station's own limits, from its upload form. */
export const LIMITS = { name: 18, maker: 20, text: 1000, tags: 10, tag: 20 };

/** Preview pictures finished themes have, by the word in their file name. */
export const PREVIEW_SETS: { id: string; label: string }[] = [
  { id: 'launcher', label: 'home screen' },
  { id: 'lockscreen', label: 'lock screen' },
  { id: 'icons', label: 'icons' },
];

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

export function missingPreviews(files: ReadinessInput['files']): string[] {
  const names = files.filter((f) => f.component === 'previews' && f.kind === 'image').map((f) => nameOf(f.path).toLowerCase());
  return PREVIEW_SETS.filter((s) => !names.some((n) => n.includes(s.id))).map((s) => s.id);
}

const LEFTOVER = /(^|\/)(thumbs\.db|desktop\.ini|\.ds_store|__macosx\/.*|\._[^/]+|[^/]+\.(psd|psb|xcf|ai|kra|sketch|fig|afdesign|afphoto|procreate|bak|tmp|orig|swp)|[^/]+~)$/i;
/** Files an editor or the computer left behind; no phone reads them. */
export const leftovers = (files: ReadinessInput['files']) => files.filter((f) => LEFTOVER.test(f.path)).map((f) => f.path);

/** Tags of a layout that make it move by itself. */
const MOVING = /<(?:\w*Animation|VideoElement|Video|MiVideo|ParticleSystem|AniFrame)\b|#(?:time_sys|frame)\b/;
export const isMoving = (layouts: string[]) => layouts.some((xml) => MOVING.test(xml));

const listed = (items: string[], max = 3) => (items.length > max ? `${items.slice(0, max).join(', ')} and ${items.length - max} more` : items.join(', '));
const SYSTEM = { V12: 'MIUI 12', V15: 'HyperOS', V17: 'HyperOS 3' };
const LARGE = 150 * 1024 * 1024;

export function readiness(input: ReadinessInput): Check[] {
  return [...themeChecks(input), ...pageChecks(input), ...proofChecks(input)];
}

/** Which of the theme's own name and version differ from the store page's. A name cut to the store's 18 characters is still the same name. */
export function detailsDiffer(own: { title: string; version: string }, page: { productName: string; versionName: string }) {
  const [title, name] = [own.title.trim(), page.productName.trim()];
  const version = page.versionName.trim();
  return {
    title: !!name && title !== name && !([...title].length > LIMITS.name && title.startsWith(name)),
    version: !!version && own.version.trim() !== version,
  };
}

function themeChecks({ files, validation: v, declared, chosen, ...input }: ReadinessInput): Check[] {
  const out: Check[] = [];
  const add = (id: string, weight: number, state: CheckState, title: string, why: string, fix?: Check['fix']) => out.push({ id, group: 'theme', state, title, why, weight, fix });

  const open = input.reasons.filter((r) => !r.done);
  if (open.length)
    add(
      'reasons',
      3,
      'bad',
      `${plural(open.length, 'reason')} from the last review still open`,
      `“${open[0].text}”${open.length > 1 ? ` and ${open.length - 1} more` : ''}. Tick each one once it is fixed.`,
      { label: 'See reasons', to: 'reasons' },
    );
  else if (input.reasons.length) add('reasons', 3, 'ok', 'Everything from the last review is dealt with', 'All its reasons are ticked as fixed.');

  if (!input.hasDetails)
    add('details', 3, 'bad', 'No theme details file', 'Every theme needs description.xml with its name; Theme Manager cannot list a package without it.', { label: 'Add details', to: 'create-details' });

  const parts = new Set(files.map((f) => f.component).filter((c) => !['other', 'previews', 'metadata'].includes(c)));
  if (!parts.size) add('parts', 3, 'bad', 'The theme is empty', 'It has no wallpapers, icons, fonts or other parts yet, so there is nothing to publish.', { label: 'Add parts', to: 'parts' });

  if (!v) add('files', 3, 'warn', 'Not checked for broken files yet', 'Broken XML or damaged pictures can get the whole theme refused.', { label: 'Check now', to: 'validate' });
  else if (v.errors) add('files', 3, 'bad', `${plural(v.errors, 'error')} in the files`, 'Broken XML or pictures can make a part fail, or the whole theme be refused.', { label: 'Show problems', to: 'problems' });
  else add('files', 3, 'ok', v.warnings ? `No errors, ${plural(v.warnings, 'warning')}` : 'No broken files found', 'XML, picture headers and the files layouts point at were checked.');

  if (declared && input.targetGaps.length)
    out.push({
      id: 'target',
      group: 'theme',
      state: 'ok',
      weight: 2,
      title: `Made for ${SYSTEM[declared]}`,
      why: `Its details still lack ${gapsInWords(input.targetGaps)}. That is added when you send it.`,
      auto: `fills in the technical details ${SYSTEM[declared]} themes need`,
    });
  else if (declared) add('target', 2, 'ok', `Made for ${SYSTEM[declared]}`, 'The theme’s details name a system the station accepts.');
  else if (input.hasDetails)
    add('target', 2, 'warn', 'Does not say which system it is for', 'The theme’s details name no HyperOS version this app knows, so the store may not match it to the right phones.', { label: 'Choose system', to: 'target' });

  const missing = missingPreviews(files);
  const none = !files.some((f) => f.component === 'previews' && f.kind === 'image');
  if (none) add('previews', 3, 'warn', 'No preview pictures', 'Theme Manager shows these as the cover and screenshots; without them the theme looks blank there.', { label: 'Draw previews', to: 'previews' });
  else if (missing.length) {
    const words = PREVIEW_SETS.filter((s) => missing.includes(s.id)).map((s) => s.label);
    add('previews', 3, 'warn', `Previews leave out the ${words.join(' and the ')}`, 'Finished themes show the home screen, the lock screen and the icons.', { label: 'Draw the missing ones', to: 'missing-previews' });
  } else add('previews', 3, 'ok', 'Previews show the home screen, lock screen and icons', 'Theme Manager uses them as the theme’s cover and screenshots.');
  if (!none && input.borrowed.previews)
    add('previews-borrowed', 2, 'warn', `${plural(input.borrowed.previews, 'preview')} from another theme`, 'They show a theme this one was made from, not yours.', { label: 'Draw new ones', to: 'replace-previews' });
  else if (!none && input.stale.length)
    add('previews-fresh', 1, 'warn', 'Previews are older than the theme', `Changed since: ${listed(input.stale)}. The pictures may show something that is no longer there.`, { label: 'Draw them again', to: 'previews' });

  const junk = leftovers(files);
  const junkSet = new Set(junk);
  if (junk.length) {
    const bytes = files.reduce((n, f) => n + (junkSet.has(f.path) ? f.size : 0), 0);
    add('leftovers', 1, 'warn', `${plural(junk.length, 'leftover file')} in the package`, `${listed(junk.map(nameOf))} (${formatBytes(bytes)}). No phone reads them; working files belong in the proof of copyright instead.`, { label: 'Remove…', to: 'leftovers' });
  }
  const strange = [...new Set(files.filter((f) => f.component === 'other' && !junkSet.has(f.path)).map((f) => f.path.split(/!?\//)[0]))];
  if (strange.length) add('unknown', 1, 'warn', `${plural(strange.length, 'part')} phones may not know`, `${listed(strange)}: not a theme part this app knows. Check the name, or remove it.`, { label: 'Show parts', to: 'parts' });
  if (input.totalBytes > LARGE) add('size', 1, 'warn', `Large package: ${formatBytes(input.totalBytes)}`, 'Slow to upload and to apply. Oversized wallpapers, videos and sounds are the usual cause.');
  return out;
}

function pageChecks({ page, chosen, updateOf, own, moving, ...input }: ReadinessInput): Check[] {
  const out: Check[] = [];
  const add = (id: string, weight: number, state: CheckState, title: string, why: string, fix?: Check['fix']) => out.push({ id, group: 'page', state, title, why, weight, fix });
  const store = { label: 'Store details', to: 'store-page' } as const;

  const lacks: string[] = [];
  const long: string[] = [];
  const need = (text: string, label: string, max: number) => {
    const n = [...text.trim()].length;
    if (!n) lacks.push(label);
    else if (n > max) long.push(`${label} (${n} of ${max} characters)`);
  };
  need(page.productName, 'name', LIMITS.name);
  need(page.versionName, 'version', 50);
  need(page.designerName, 'designer', LIMITS.maker);
  need(page.authorName, 'author', LIMITS.maker);
  need(page.description, 'description', LIMITS.text);
  const pageFix = chosen ? store : ({ label: 'Theme details', to: 'details' } as const);
  if (lacks.length) add('page', 4, 'bad', `Store page is missing: ${lacks.join(', ')}`, `The station does not take a theme without them.${long.length ? ` Too long as well: ${long.join(', ')}.` : ''}`, pageFix);
  else if (long.length) add('page', 4, 'bad', `Too long for the store: ${long.join(', ')}`, 'The station does not take longer ones. The name inside the theme can stay as it is.', pageFix);
  else add('page', 4, 'ok', 'Name, version, makers and description are filled in', 'All within the station’s limits.');

  if (chosen) {
    const badTag = chosen.tags.find((t) => /[,;]/.test(t) || [...t].length > LIMITS.tag);
    if (!chosen.tags.length) add('tags', 2, 'bad', 'No tags', 'The station asks for at least one; they are how people find the theme.', { label: 'Pick tags', to: 'store-page' });
    else if (badTag) add('tags', 2, 'bad', `The tag “${badTag}” is not accepted`, 'Tags are up to 20 characters, without commas or semicolons.', { label: 'Pick tags', to: 'store-page' });
    else add('tags', 2, 'ok', plural(chosen.tags.length, 'tag'), chosen.tags.join(', '));

    const differ = detailsDiffer(own, page);
    if ((differ.title || differ.version) && input.hasDetails) {
      const now = [differ.title && `name “${page.productName.trim()}”`, differ.version && `version ${page.versionName.trim()}`].filter(Boolean).join(' and ');
      out.push({
        id: 'same-details',
        group: 'page',
        state: 'ok',
        weight: 1,
        title: 'The theme gets the store page’s name and version',
        why: `The package carries its own details. It gets the ${now} when you send it.`,
        auto: `gives the theme itself the ${now}`,
      });
    }
  }

  if (!updateOf && input.existing) {
    const { name, updatable, separate } = input.existing;
    if (separate) add('same-name', 2, 'bad', `You already have a theme called “${name}”`, 'A second one with the same name is usually rejected. Give this one another name.', pageFix);
    else if (!updatable) add('same-name', 2, 'bad', `“${name}” is still being reviewed`, 'Xiaomi takes a new version once that review is finished.');
    else add('same-name', 2, 'ok', `Goes up as a new version of “${name}”`, 'It is already in the store under your account.');
  }

  if (updateOf?.live) {
    const version = page.versionName.trim();
    const log = [...page.changeLog.trim()].length;
    if (version && version === updateOf.versionName.trim()) add('version', 2, 'bad', `Version ${version} is already in the store`, 'A new version needs a higher number.', { label: 'Change it', to: 'whats-new' });
    if (!log || log > LIMITS.text) add('change-log', 2, 'bad', log ? 'The change log is too long' : 'No change log', 'The station asks what changed in a new version, in up to 1000 characters.', { label: 'Write it', to: 'whats-new' });
    else add('change-log', 2, 'ok', 'Says what changed', page.changeLog.trim().split('\n')[0]);
  }

  if (moving && chosen?.video) add('video', 1, 'ok', 'Has a preview video', 'Shown in the store for animated themes.');
  else if (moving) add('video', 1, 'warn', 'Moves, but has no preview video', 'The station asks for an MP4 recorded on a Xiaomi phone when a theme is animated.', store);

  if (!input.signedIn) add('account', 0, 'warn', 'Not signed in', 'Publishing needs your designer account. Everything else can be prepared without it.', { label: 'Sign in', to: 'sign-in' });
  return out;
}

function proofChecks({ chosen, borrowed }: ReadinessInput): Check[] {
  const out: Check[] = [];
  const add = (id: string, weight: number, state: CheckState, title: string, why: string, fix?: Check['fix']) => out.push({ id, group: 'proof', state, title, why, weight, fix });
  if (!chosen) {
    add('source', 3, 'warn', 'No proof of copyright put together yet', 'Xiaomi asks for one ZIP that shows the theme is yours. The app builds it from the files you add.', { label: 'Put it together', to: 'proof' });
    return out;
  }
  const { own, files, gone, notes } = chosen.proof;
  const toFiles = { label: 'Add files', to: 'proof' } as const;
  const look = { label: 'Look it over', to: 'proof' } as const;

  const source = files.filter((f) => f.source);
  const flat = source.filter((f) => f.layers !== null && f.layers <= 1);
  const layered = source.length - flat.length;
  if (own && !files.length) add('source', 3, 'bad', 'Your own proof is empty', 'Nothing is ticked, so there is nothing to send.', toFiles);
  else if (own && !source.length) add('source', 3, 'warn', `Your own proof: ${plural(files.length, 'file')}`, 'The app cannot tell whether it shows layered source files. Reviewers look for them.', look);
  else if (!source.length) add('source', 3, 'warn', 'No layered source files in the proof', 'Reviewers open them in Photoshop to see that the design is yours. With only the theme’s own images a rejection is likely.', toFiles);
  else if (!layered) add('source', 3, 'warn', 'The source files have no separate layers', `${listed(flat.map((f) => nameOf(f.rel)))}: flattened, so there is nothing to check. Add the version you worked on.`, toFiles);
  else if (!source.some((f) => /\.ps[db]$/i.test(f.path))) add('source', 3, 'warn', 'None of the source files is a PSD', 'Reviewers use Photoshop. Export a PSD copy with its layers and add it next to the original; in GIMP: File → Export As…, with a name ending in .psd.', toFiles);
  else {
    const names = (list: typeof source) => listed(list.map((f) => nameOf(f.rel)));
    add('source', 3, 'ok', `${plural(layered, 'source file')} with layers`, `${names(source.filter((f) => !flat.includes(f)))}${flat.length ? `. No layers, so no help to the reviewer: ${names(flat)}` : ''}`);
  }

  if (gone.length)
    add('gone', 2, 'warn', `${plural(gone.length, 'item')} of your proof can no longer be found`, `${listed(gone.map((p) => p.replace(/.*[\\/]/, '')))}: moved or deleted since you added it.`, look);

  if (borrowed.files) {
    const covered = !!notes.trim() || files.some((f) => /\.(pdf|docx?|txt|md|rtf|odt|html?)$/i.test(f.path));
    const from = `From ${listed(borrowed.sources.map((s) => `“${s}”`))}.`;
    const count = plural(borrowed.files, 'file');
    if (covered) add('borrowed', 2, 'ok', `${count} from other themes, explained`, from);
    else if (own) add('borrowed', 2, 'warn', `${count} from other themes, not explained`, `${from} With your own proof nothing is disclosed for you.`, look);
    else add('borrowed', 2, 'warn', `${count} from other themes, without permission`, `${from} The proof lists them; reviewers may ask for the owner’s permission or a licence.`, { label: 'Add it', to: 'proof' });
  } else add('borrowed', 2, 'ok', 'Nothing found from other themes', 'Compared by content with the themes opened, copied from or downloaded in this app.');
  return out;
}

export interface Verdict {
  score: number;
  bad: number;
  warn: number;
  text: string;
}

/** 0 to 100. Anything that stops the theme keeps it under 60, however good the rest is. */
export function verdict(checks: Check[]): Verdict {
  const counted = checks.filter((c) => c.weight);
  const total = counted.reduce((n, c) => n + c.weight, 0);
  const got = counted.reduce((n, c) => n + (c.state === 'ok' ? c.weight : c.state === 'warn' ? c.weight / 2 : 0), 0);
  const bad = checks.filter((c) => c.state === 'bad').length;
  const warn = counted.filter((c) => c.state === 'warn').length;
  const raw = total ? Math.round((100 * got) / total) : 0;
  return {
    score: bad ? Math.min(raw, 59) : warn ? Math.min(raw, 99) : raw,
    bad,
    warn,
    text: bad ? `${plural(bad, 'thing')} to fix first` : warn ? `Can be sent, ${plural(warn, 'thing')} could be better` : 'Ready to publish',
  };
}
