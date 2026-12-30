// The system a theme is made for, as description.xml declares it. The values
// are the ones Xiaomi's own theme editor writes for its two targets.
import { languageName } from './languages';
import type { LocalizedText, MetadataView } from './types';

type FieldUpdate = { name: string; value: string };

export interface ThemeTarget {
  uiVersion: string;
  label: string;
  adapter: string;
  /** The Design Station's name for the same target. */
  station: 'V15' | 'V17';
  /**
   * What else Xiaomi's editor writes for this target. The station refuses a HyperOS 3
   * upload that keeps the older `<theme>` root or has no editor version, even when its
   * uiVersion says 17.
   */
  root?: string;
  editorVersion?: string;
}

export const THEME_TARGETS: ThemeTarget[] = [
  { uiVersion: '17', label: 'HyperOS 3 (UI 17)', adapter: '3.3', station: 'V17', root: 'MIUI-Theme', editorVersion: '2.0.8' },
  { uiVersion: '15', label: 'HyperOS 1 and 2 (UI 15)', adapter: '3.1', station: 'V15' },
];

const MODULE_VERSION = ['com.android.contacts', 'com.android.mms', 'com.android.settings', 'com.android.systemui', 'com.miui.home', 'com.miui.notification', 'com.miui.securitycenter', 'framework-res']
  .map((name) => `${name}:0.0.2;`)
  .join('');

/** Value of a plain (not localized or nested) field, or null when missing or empty. */
export const metaField = (view: MetadataView | null | undefined, name: string) =>
  view?.fields.find((f) => f.name === name && f.attributes.length === 0 && !f.complex)?.value.trim() || null;

export const targetOf = (view: MetadataView | null | undefined) => THEME_TARGETS.find((t) => t.uiVersion === metaField(view, 'uiVersion')) ?? null;

/** Whether dotted version `a` is older than `b`; anything unreadable counts as older. */
export function older(a: string, b: string) {
  const parts = (v: string) => v.split('.').map((n) => (/^\d+$/.test(n) ? Number(n) : NaN));
  const [x, y] = [parts(a), parts(b)];
  if (x.some(Number.isNaN)) return true;
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d < 0;
  }
  return false;
}

/** What the station needs a name for, and the languages it wants each in once a theme has texts per language. */
const NAMES = ['title', 'designer', 'author'] as const;
const NAME_LOCALES = ['en_US', 'zh_CN'];

/**
 * The names a HyperOS 3 theme has no English or Chinese copy of. A package whose names
 * were only listed in English was refused as having no name, designer or creator, although
 * the plain fields were filled in; accepted ones list both languages. Themes without any
 * texts per language, as Xiaomi's editor exports them, need none.
 */
function missingNames(view: MetadataView | null): LocalizedText[] {
  const texts = (view?.localized ?? []).filter((t) => t.value.trim());
  if (!texts.length) return [];
  return NAMES.flatMap((field) => {
    const own = texts.filter((t) => t.field === field);
    const value = metaField(view, field) ?? own[0]?.value.trim();
    if (!value) return [];
    return NAME_LOCALES.filter((locale) => !own.some((t) => t.locale.toLowerCase() === locale.toLowerCase())).map((locale) => ({ field, locale, value }));
  });
}

export interface TargetChanges {
  fields: FieldUpdate[];
  localized: LocalizedText[];
  root?: string;
}

/** The description.xml edits that make a theme declare `target`. */
export function targetChanges(target: ThemeTarget, view: MetadataView | null): TargetChanges {
  const fields: FieldUpdate[] = [
    { name: 'uiVersion', value: target.uiVersion },
    { name: 'miuiAdapterVersion', value: target.adapter },
  ];
  // A theme from a newer editor may carry newer values, so only fill these in.
  const editor = metaField(view, 'editorVersion');
  if (target.editorVersion && (!editor || older(editor, target.editorVersion))) fields.push({ name: 'editorVersion', value: target.editorVersion });
  if (!metaField(view, 'resourceType')) fields.push({ name: 'resourceType', value: 'theme' });
  if (!metaField(view, 'moduleVersion')) fields.push({ name: 'moduleVersion', value: MODULE_VERSION });
  if (!target.root) return { fields, localized: [] };
  // Accepted packages say it in the plain field too, not only per language.
  const about = view?.localized.find((t) => t.field === 'description' && t.value.trim())?.value.trim();
  if (about && !metaField(view, 'description')) fields.push({ name: 'description', value: about });
  const localized = missingNames(view);
  return view?.root !== target.root ? { fields, localized, root: target.root } : { fields, localized };
}

export const gapsInWords = (gaps: string[]) => (gaps.length > 1 ? `${gaps.slice(0, -1).join(', ')} and ${gaps[gaps.length - 1]}` : (gaps[0] ?? ''));

/**
 * What the theme still lacks to be the target its uiVersion names, in words; empty when
 * nothing does (or it names no target this app knows).
 */
export function targetGaps(view: MetadataView | null | undefined): string[] {
  const target = targetOf(view);
  // Older systems take what themes have always carried.
  if (!view || !target?.root) return [];
  const gaps: string[] = [];
  if (view.root !== target.root) gaps.push(`the <${target.root}> root`);
  const editor = metaField(view, 'editorVersion');
  if (target.editorVersion && (!editor || older(editor, target.editorVersion))) gaps.push(`editor version ${target.editorVersion}`);
  if (metaField(view, 'miuiAdapterVersion') !== target.adapter) gaps.push(`adapter version ${target.adapter}`);
  if (!metaField(view, 'resourceType')) gaps.push('the resource type');
  if (!metaField(view, 'moduleVersion')) gaps.push('the module versions');
  const names = missingNames(view);
  for (const locale of NAME_LOCALES) {
    const fields = names.filter((n) => n.locale === locale).map((n) => n.field);
    if (fields.length) gaps.push(`the ${gapsInWords(fields)} in ${languageName(locale)}`);
  }
  return gaps;
}
