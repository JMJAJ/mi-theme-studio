import { describe, expect, it } from 'vitest';
import { appName, DIALER, iconName, iconPicture, iconSets, NO_CHANGE, planMix, type MixChoice, type MixTheme } from './mixer';
import type { FileInfo, ProjectSnapshot, Slot } from './types';

const DRAW = 'icons!/res/drawable';

function theme(slot: Slot, paths: string[]): MixTheme {
  const files = paths.map((path) => ({
    path,
    size: 1,
    rev: 1,
    kind: path.endsWith('.xml') ? 'xml' : 'image',
    component: path.startsWith('icons') ? 'icons' : path.startsWith('lockscreen') ? 'lockscreen' : 'wallpapers',
    density: path.match(/drawable-(\w+)/)?.[1] ?? null,
  })) as unknown as FileInfo[];
  const containers = [...new Set(paths.filter((p) => p.includes('!/')).map((p) => p.split('!/')[0]))].map((name) => ({ name, component: name }));
  return { slot, snapshot: { files, containers } as unknown as ProjectSnapshot };
}

const main = theme('main', [
  `${DRAW}-xxhdpi/com.camera.png`,
  `${DRAW}-xxhdpi/com.gallery.png`,
  `${DRAW}-xxhdpi/com.mine.png`,
  `${DRAW}-xxhdpi/icon_mask.png`,
  'lockscreen!/advance/manifest.xml',
  'wallpaper/default_lock_wallpaper.jpg',
]);
const a = theme('mixer-a', [
  `${DRAW}-xhdpi/com.camera.png`,
  `${DRAW}-xhdpi/com.gallery.png`,
  'icons!/fancy_icons/com.camera/manifest.xml',
  'icons!/fancy_icons/com.camera/frame.png',
  'icons!/transform_config.xml',
  'lockscreen!/advance/manifest.xml',
  'lockscreen!/advance/extra.png',
  'wallpaper/default_lock_wallpaper.png',
]);
const b = theme('mixer-b', [`${DRAW}-xhdpi/com.camera.png`, `${DRAW}-xhdpi/com.only.png`]);
const themes = [main, a, b];
const sets = iconSets(themes);
const mix = (choice: Partial<MixChoice>) => planMix(themes, sets, { ...NO_CHANGE, ...choice });
const from = (m: ReturnType<typeof mix>, id: string) => m.request?.sources.find((s) => s.id === id)?.selection.sort() ?? [];

describe('theme mixer', () => {
  it('knows which icon files belong to an app', () => {
    expect(iconName(`${DRAW}-xxhdpi/com.a.png`)).toBe('com.a');
    expect(iconName('icons/res/drawable-xhdpi/com.a.png')).toBe('com.a');
    expect(iconName('icons!/fancy_icons/com.a/bg/one.png')).toBe('com.a');
    for (const shared of [`${DRAW}-xxhdpi/icon_mask.png`, `${DRAW}-xxhdpi/status_bar_toggle_lock.png`, 'icons!/transform_config.xml', 'icons!/E1.png']) expect(iconName(shared)).toBeNull();
  });

  it('keeps an app’s activity icons with it, but Phone apart from Contacts', () => {
    const one = theme('main', [`${DRAW}-xhdpi/com.calc.png`, `${DRAW}-xhdpi/com.android.contacts.png`, `${DRAW}-xhdpi/${DIALER}.png`, `${DRAW}-xhdpi/com.calc.lite.png`]);
    const two = theme('mixer-x', [`${DRAW}-xhdpi/com.calc.ui.CalcActivity.png`, `${DRAW}-xhdpi/com.calc#other.Main.png`, `${DRAW}-xhdpi/com.solo.Main.png`]);
    const got = iconSets([one, two]);
    expect([...got.get('main')!.apps.keys()].sort()).toEqual(['com.android.contacts', DIALER, 'com.calc', 'com.calc.lite']);
    const phone = iconSets([theme('main', ['com.android.contacts', 'com.android.contacts.activities.DialtactsActivity', 'com.android.contacts.CallLogActivity', 'com.android.contacts.DialtactsContactsEntryActivity'].map((n) => `${DRAW}-xhdpi/${n}.png`))]).get('main')!.apps;
    expect([phone.get(DIALER)!.length, phone.get('com.android.contacts')!.length]).toEqual([2, 2]);
    expect(got.get('mixer-x')!.apps.get('com.calc')).toHaveLength(2);
    expect(got.get('mixer-x')!.apps.has('com.solo.Main')).toBe(true);
    // Taking the app's icon from one theme leaves no activity icon of the other to win on the phone.
    const m = planMix([one, two], got, { ...NO_CHANGE, icons: 'mixer-x', picks: { 'com.calc': 'main' } });
    expect(m.request!.sources).toEqual([{ id: 'mixer-x', selection: [`${DRAW}-xhdpi/com.solo.Main.png`] }]);
  });

  it('names apps by the part of the package that says something', () => {
    expect(['com.instagram.android', 'com.google.android.apps.maps', 'com.whatsapp', 'android'].map(appName)).toEqual(['Instagram', 'Maps', 'Whatsapp', 'Android']);
  });

  it('shows the sharpest plain icon, or a frame of an animated one', () => {
    const files = sets.get('mixer-a')!.apps.get('com.camera')!;
    expect(iconPicture('com.camera', files)?.path).toBe(`${DRAW}-xhdpi/com.camera.png`);
    expect(iconPicture('com.camera', files.filter((f) => f.path.includes('fancy')))?.path).toContain('frame.png');
    const calc = iconSets([theme('main', [`${DRAW}-xhdpi/com.calc.png`, `${DRAW}-xhdpi/com.calc.ui.CalcActivity.png`])]).get('main')!.apps.get('com.calc')!;
    expect(iconPicture('com.calc', calc)?.path).toContain('CalcActivity');
  });

  it('changes nothing until something is chosen', () => {
    expect(mix({}).request).toBeNull();
  });

  it('replaces a whole icon set and says which apps lose their icon', () => {
    const m = mix({ icons: 'mixer-a' });
    expect(m.request!.remove).toEqual(['icons']);
    expect(from(m, 'mixer-a')).toHaveLength(5);
    expect(m.lost).toEqual(['com.mine']);
    expect(m.icons.get('com.only')).toBe('none');
  });

  it('keeps the open theme’s icon where the new set has none', () => {
    const m = mix({ icons: 'mixer-a', fillGaps: true });
    expect(m.lost).toEqual([]);
    expect(m.request!.remove).not.toContain('icons');
    expect(m.request!.remove).not.toContain(`${DRAW}-xxhdpi/com.mine.png`);
    expect(m.request!.remove).toContain(`${DRAW}-xxhdpi/icon_mask.png`);
  });

  it('takes one app’s icon and drops the old one kept at another density', () => {
    const m = mix({ picks: { 'com.camera': 'mixer-a' } });
    expect(m.request!.remove).toEqual([`${DRAW}-xxhdpi/com.camera.png`]);
    expect(from(m, 'mixer-a')).toEqual(['icons!/fancy_icons/com.camera/frame.png', 'icons!/fancy_icons/com.camera/manifest.xml', `${DRAW}-xhdpi/com.camera.png`]);
  });

  it('mixes a set with hand-picked icons from the others, each app from one theme only', () => {
    const m = mix({ icons: 'mixer-a', picks: { 'com.camera': 'mixer-b', 'com.gallery': 'main', 'com.only': 'mixer-b' } });
    expect(from(m, 'mixer-a')).toEqual(['icons!/transform_config.xml']);
    expect(from(m, 'mixer-b')).toEqual([`${DRAW}-xhdpi/com.camera.png`, `${DRAW}-xhdpi/com.only.png`]);
    expect(m.request!.remove).not.toContain(`${DRAW}-xxhdpi/com.gallery.png`);
  });

  it('leaves an icon out on its own, and ignores a pick the theme cannot fill', () => {
    expect(mix({ picks: { 'com.mine': 'none' } }).request).toEqual({ sources: [], remove: [`${DRAW}-xxhdpi/com.mine.png`], policy: 'overwrite' });
    expect(mix({ picks: { 'com.mine': 'mixer-b' } }).request).toBeNull();
  });

  it('takes a lock screen without the excluded files, with or without its wallpaper', () => {
    const m = mix({ lock: 'mixer-a', lockWithout: new Set(['lockscreen!/advance/extra.png']) });
    expect(from(m, 'mixer-a')).toEqual(['lockscreen!/advance/manifest.xml', 'wallpaper/default_lock_wallpaper.png']);
    expect(m.request!.remove).toEqual(['lockscreen', 'wallpaper/default_lock_wallpaper.jpg']);
    const plain = mix({ lock: 'mixer-a', lockWallpaper: false });
    expect(plain.takesWallpaper).toBe(false);
    expect(plain.request!.remove).toEqual(['lockscreen']);
  });
});
