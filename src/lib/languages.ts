// The languages a theme can carry its own name and description for.
import type { LocalizedText } from './types';

/** Languages phones with global and Chinese systems are commonly set to, as description.xml writes them. */
export const LANGUAGES = [
  'en_US', 'zh_CN', 'zh_TW', 'zh_HK', 'ru_RU', 'es_ES', 'es_US', 'pt_BR', 'pt_PT', 'in_ID', 'vi_VN', 'th_TH', 'hi_IN', 'bn_BD', 'ar_EG', 'fa_IR',
  'tr_TR', 'uk_UA', 'pl_PL', 'de_DE', 'fr_FR', 'it_IT', 'nl_NL', 'ro_RO', 'cs_CZ', 'hu_HU', 'el_GR', 'ja_JP', 'ko_KR', 'ms_MY', 'fil_PH', 'my_MM',
];

/** The texts of a theme that can differ per language. */
export const PER_LANGUAGE = ['title', 'designer', 'author', 'description'] as const;

/** "Chinese (China)" for zh_CN; the code itself when it is not one people would recognise. */
export function languageName(locale: string): string {
  try {
    const name = new Intl.DisplayNames(['en'], { type: 'language', languageDisplay: 'standard' }).of(locale.replace(/_/g, '-'));
    return name && name.toLowerCase() !== locale.replace(/_/g, '-').toLowerCase() ? name : locale;
  } catch {
    return locale;
  }
}

/** The languages a theme has texts for, English first, then as listed in the file. */
export function languagesOf(texts: LocalizedText[]): string[] {
  const all = [...new Set(texts.map((t) => t.locale).filter(Boolean))];
  return [...all.filter((l) => /^en(_|$)/i.test(l)), ...all.filter((l) => !/^en(_|$)/i.test(l))];
}

export interface Override {
  text: string;
  locales: string[];
}

/** What phones show in place of the plain text, for the languages that have their own. */
export function overrides(texts: LocalizedText[], field: string, plain: string): Override[] {
  const out: Override[] = [];
  for (const t of texts) {
    if (t.field !== field || !t.value.trim() || t.value.trim() === plain.trim()) continue;
    const same = out.find((o) => o.text === t.value.trim());
    if (same) same.locales.push(t.locale);
    else out.push({ text: t.value.trim(), locales: [t.locale] });
  }
  return out;
}
