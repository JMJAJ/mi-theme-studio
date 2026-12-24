import { describe, expect, it } from 'vitest';
import { coverageText, iconCoverage, phoneApps, usualApps } from './iconCoverageModel';
import type { FileInfo } from './types';

const files = (...names: string[]) => names.map((n) => ({ path: `icons!/res/drawable-xxhdpi/${n}`, kind: 'image' }) as FileInfo);
const phone = phoneApps([
  { label: 'Camera', package: 'com.android.camera', system: true },
  { label: 'Contacts', package: 'com.android.contacts', system: true },
  { label: 'Chat', package: 'com.example.chat', system: false },
  { label: 'Docs', package: 'com.example.docs', system: false },
]);
const states = (names: string[]) => iconCoverage(phone, files(...names)).rows.map((r) => r.state);

describe('icon coverage', () => {
  it('tells an app icon from one for a screen of the app', () => {
    expect(states(['com.android.camera.png', 'com.android.contacts.activities.PeopleActivity.png', 'com.example.chat#org.other.Main.png'])).toEqual(['own', 'part', 'part', 'stock']);
    // Another app whose package only starts the same way.
    const near = iconCoverage(phone, files('com.example.docs.editors.sheets.png'));
    expect(near.rows[3].state).toBe('stock');
    expect(near.others).toEqual(['com.example.docs.editors.sheets']);
  });

  it('knows when uncovered apps get the plate', () => {
    const report = iconCoverage(phone, files('com.android.camera.webp', 'icon_mask.png', 'icon_pattern.png', 'icon_folder.png'));
    expect(report.pieces).toEqual(['mask', 'pattern']);
    expect(report.count).toEqual({ own: 1, part: 0, mask: 3, stock: 0 });
    expect(report.others).toEqual([]);
  });

  it('counts icons for apps that are not on the phone', () => {
    expect(iconCoverage(phone, files('com.gone.png', 'com.gone#x.Main.png', 'com.whatsapp.png')).others).toEqual(['com.gone', 'com.whatsapp']);
  });

  it('works without a phone, where an app can go by several names', () => {
    const report = iconCoverage(usualApps(), files('com.android.camera2.png'));
    expect(report.rows.find((r) => r.app.label === 'Camera')!.state).toBe('own');
    expect(report.count.own).toBe(1);
  });

  it('writes a list of what is left to do', () => {
    const text = coverageText(iconCoverage(phone, files('com.android.camera.png', 'icon_mask.png', 'a.b.png')), 'Sea', true);
    expect(text).toContain('Icon coverage of Sea\nChecked against 4 apps on the phone');
    expect(text).toContain('Own icon: 1\nOn the plate: 3\nIcons for other apps: 1');
    expect(text).toContain('- Chat (com.example.chat.png)');
    expect(text).not.toContain('- Camera');
  });
});
