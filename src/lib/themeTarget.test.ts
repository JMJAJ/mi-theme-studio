import { describe, expect, it } from 'vitest';
import { targetFields, targetOf, THEME_TARGETS } from './themeTarget';
import type { MetadataView } from './types';

const view = (values: Record<string, string>): MetadataView => ({
  exists: true,
  root: 'MIUI-Theme',
  error: null,
  localized: [],
  fields: Object.entries(values).map(([name, value]) => ({ name, value, attributes: [], complex: false })),
});
const os3 = THEME_TARGETS[0];

describe('theme target', () => {
  it('recognises the declared target', () => {
    expect(targetOf(view({ uiVersion: '17' }))?.station).toBe('V17');
    expect(targetOf(view({ uiVersion: '15' }))?.station).toBe('V15');
    expect(targetOf(view({ uiVersion: '14' }))).toBeNull();
    expect(targetOf(null)).toBeNull();
  });

  it('writes what the official editor writes for HyperOS 3', () => {
    expect(Object.fromEntries(targetFields(os3, view({ uiVersion: '15' })).map((f) => [f.name, f.value]))).toEqual({
      uiVersion: '17',
      miuiAdapterVersion: '3.3',
      resourceType: 'theme',
      moduleVersion:
        'com.android.contacts:0.0.2;com.android.mms:0.0.2;com.android.settings:0.0.2;com.android.systemui:0.0.2;com.miui.home:0.0.2;com.miui.notification:0.0.2;com.miui.securitycenter:0.0.2;framework-res:0.0.2;',
    });
  });

  it('keeps module versions and resource type the theme already has', () => {
    const names = targetFields(os3, view({ moduleVersion: 'com.miui.home:0.0.9;', resourceType: 'theme' })).map((f) => f.name);
    expect(names).toEqual(['uiVersion', 'miuiAdapterVersion']);
  });
});
