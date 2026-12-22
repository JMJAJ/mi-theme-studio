// The system a theme is made for, as description.xml declares it. The values
// are the ones Xiaomi's own theme editor writes for its two targets.
import type { MetadataView } from './types';

type FieldUpdate = { name: string; value: string };

export interface ThemeTarget {
  uiVersion: string;
  label: string;
  adapter: string;
  /** The Design Station's name for the same target. */
  station: 'V15' | 'V17';
}

export const THEME_TARGETS: ThemeTarget[] = [
  { uiVersion: '17', label: 'HyperOS 3 (UI 17)', adapter: '3.3', station: 'V17' },
  { uiVersion: '15', label: 'HyperOS 1 and 2 (UI 15)', adapter: '3.1', station: 'V15' },
];

const MODULE_VERSION = ['com.android.contacts', 'com.android.mms', 'com.android.settings', 'com.android.systemui', 'com.miui.home', 'com.miui.notification', 'com.miui.securitycenter', 'framework-res']
  .map((name) => `${name}:0.0.2;`)
  .join('');

/** Value of a plain (not localized or nested) field, or null when missing or empty. */
export const metaField = (view: MetadataView | null | undefined, name: string) =>
  view?.fields.find((f) => f.name === name && f.attributes.length === 0 && !f.complex)?.value.trim() || null;

export const targetOf = (view: MetadataView | null | undefined) => THEME_TARGETS.find((t) => t.uiVersion === metaField(view, 'uiVersion')) ?? null;

/** The description.xml edits that make a theme declare `target`. */
export function targetFields(target: ThemeTarget, view: MetadataView | null): FieldUpdate[] {
  const fields: FieldUpdate[] = [
    { name: 'uiVersion', value: target.uiVersion },
    { name: 'miuiAdapterVersion', value: target.adapter },
  ];
  // A theme from a newer editor may carry newer values, so only fill these in.
  if (!metaField(view, 'resourceType')) fields.push({ name: 'resourceType', value: 'theme' });
  if (!metaField(view, 'moduleVersion')) fields.push({ name: 'moduleVersion', value: MODULE_VERSION });
  return fields;
}
