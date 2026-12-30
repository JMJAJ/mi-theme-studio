import { describe, expect, it } from 'vitest';
import { targetChanges, targetGaps, targetOf, THEME_TARGETS } from './themeTarget';
import type { MetadataView } from './types';

const view = (values: Record<string, string>, root = 'MIUI-Theme'): MetadataView => ({
  exists: true,
  root,
  error: null,
  localized: [],
  fields: Object.entries(values).map(([name, value]) => ({ name, value, attributes: [], complex: false })),
});
const [os3, os2] = THEME_TARGETS;
const MODULES =
  'com.android.contacts:0.0.2;com.android.mms:0.0.2;com.android.settings:0.0.2;com.android.systemui:0.0.2;com.miui.home:0.0.2;com.miui.notification:0.0.2;com.miui.securitycenter:0.0.2;framework-res:0.0.2;';
/** What Xiaomi's editor exports for HyperOS 3. */
const official = { uiVersion: '17', editorVersion: '2.0.8', resourceType: 'theme', moduleVersion: MODULES, miuiAdapterVersion: '3.3' };

describe('theme target', () => {
  it('recognises the declared target', () => {
    expect(targetOf(view({ uiVersion: '17' }))?.station).toBe('V17');
    expect(targetOf(view({ uiVersion: '15' }))?.station).toBe('V15');
    expect(targetOf(view({ uiVersion: '14' }))).toBeNull();
    expect(targetOf(null)).toBeNull();
  });

  it('writes what the official editor writes for HyperOS 3', () => {
    const changes = targetChanges(os3, view({ uiVersion: '15', miuiAdapterVersion: '3.1' }, 'theme'));
    expect(changes.root).toBe('MIUI-Theme');
    expect(Object.fromEntries(changes.fields.map((f) => [f.name, f.value]))).toEqual(official);
  });

  it('keeps what the theme already has', () => {
    const changes = targetChanges(os3, view({ moduleVersion: 'com.miui.home:0.0.9;', resourceType: 'theme', editorVersion: '2.1.0' }));
    expect(changes.root).toBeUndefined();
    expect(changes.fields.map((f) => f.name)).toEqual(['uiVersion', 'miuiAdapterVersion']);
    expect(targetChanges(os3, view({ editorVersion: '1.9.4' })).fields.find((f) => f.name === 'editorVersion')?.value).toBe('2.0.8');
  });

  it('leaves the root and editor alone for HyperOS 1 and 2', () => {
    const changes = targetChanges(os2, view({ uiVersion: '17' }, 'theme'));
    expect(changes.root).toBeUndefined();
    expect(changes.fields.map((f) => f.name)).not.toContain('editorVersion');
  });

  // A theme with its names in English only was refused as having no name, designer or creator.
  const texts = (locales: string[]) =>
    ['title', 'designer', 'author'].flatMap((field) => locales.map((locale) => ({ field, locale, value: field === 'title' ? 'Vagabond' : 'Jxint' })));
  const named = { ...official, title: 'Vagabond', designer: 'Jxint', author: 'Jxint' };

  it('names the theme in both languages the station reads', () => {
    const english = { ...view(named), localized: [...texts(['en_US']), { field: 'description', locale: 'en_US', value: 'Miyamoto Musashi' }] };
    expect(targetGaps(english)).toEqual(['the title, designer and author in Chinese (China)']);
    const changes = targetChanges(os3, english);
    expect(changes.localized).toEqual([
      { field: 'title', locale: 'zh_CN', value: 'Vagabond' },
      { field: 'designer', locale: 'zh_CN', value: 'Jxint' },
      { field: 'author', locale: 'zh_CN', value: 'Jxint' },
    ]);
    expect(changes.fields).toContainEqual({ name: 'description', value: 'Miyamoto Musashi' });
    expect(targetChanges(os2, english).localized).toEqual([]);
  });

  it('keeps names already given per language, and adds none to a theme without any', () => {
    const both = { ...view(named), localized: texts(['en_US', 'zh_CN']) };
    expect(targetGaps(both)).toEqual([]);
    expect(targetChanges(os3, both).localized).toEqual([]);
    expect(targetGaps(view(named))).toEqual([]);
    expect(targetChanges(os3, view(named)).localized).toEqual([]);
  });

  it('says what a HyperOS 3 theme still lacks', () => {
    expect(targetGaps(view(official))).toEqual([]);
    // What only raising uiVersion gives: the station refuses it.
    expect(targetGaps(view({ ...official, editorVersion: '' }, 'theme'))).toEqual(['the <MIUI-Theme> root', 'editor version 2.0.8']);
    expect(targetGaps(view({ uiVersion: '15', miuiAdapterVersion: '3.2' }, 'theme'))).toEqual([]);
    expect(targetGaps(view({ uiVersion: '18' }, 'theme'))).toEqual([]);
  });
});
