import { describe, expect, it } from 'vitest';
import { pairColors, withEdit } from './colorTokens';
import { colorLookup, drawnSlots, pictureIndex, readIssues, resolveSlots, SLOT_IDS, SLOTS, SURFACES } from './surfacePreview';
import type { FileInfo } from './types';

const xml = (colors: Record<string, string>) => `<MIUI_Theme_Values>${Object.entries(colors).map(([n, v]) => `<color name="${n}">${v}</color>`).join('')}</MIUI_Theme_Values>`;
const SET = 'com.android.settings!/theme_values.xml';
const SET_NIGHT = 'com.android.settings!/nightmode/theme_values.xml';
const CC = 'miui.systemui.plugin!/theme_values.xml';
const picture = (path: string) => ({ path, kind: 'image', density: /drawable-(\w+)/.exec(path)?.[1] ?? null, rev: 1 }) as unknown as FileInfo;
const none = new Map<string, FileInfo>();

describe('spots', () => {
  it('stand on a spot of the same screen', () => {
    for (const id of SLOT_IDS) {
      const { on, surface, colors, pictures } = SLOTS[id];
      expect(SURFACES.some((s) => s.id === surface)).toBe(true);
      if (on && on !== 'wall') expect(SLOTS[on as typeof id]?.surface, id).toBe(surface);
      for (const ref of [...(colors ?? []), ...(pictures ?? [])]) expect(ref, id).toMatch(/^=?(ui|cc|note|home|set|tel|sms):\w+\*?$/);
    }
  });
});

describe('light and dark', () => {
  const rows = pairColors({
    [SET]: xml({ miuix_preference_primary_text_color_light: '#ff000000', miuix_preference_secondary_text_color_light: '#99000000', miuix_recyclerview_card_group_background_light: '#fffcfcfe', miuix_recyclerview_card_group_background_dark: '#ff111111' }),
    [SET_NIGHT]: xml({ miuix_preference_primary_text_color_light: '#ffb0b4c0', miuix_recyclerview_card_group_background_light: '#a8ffffff', miuix_recyclerview_card_group_background_dark: '#24ffffff' }),
  });
  const look = colorLookup(rows);

  it('uses the light names in light mode', () => {
    const s = resolveSlots('light', look, none);
    expect(s.setText).toMatchObject({ value: '#ff000000', color: { name: 'miuix_preference_primary_text_color_light' } });
    expect(s.setCard.value).toBe('#fffcfcfe');
    expect(s.setArrow).toMatchObject({ value: SLOTS.setArrow.base[0], color: null });
  });

  it('uses the dark names of the dark file in dark mode, and nothing else', () => {
    const s = resolveSlots('night', look, none);
    const light = (name: string) => rows.find((r) => r.name === name)!.id;
    expect(s.setCard).toMatchObject({ value: '#24ffffff', color: { row: light('miuix_recyclerview_card_group_background_light'), name: 'miuix_recyclerview_card_group_background_dark' }, lightOnly: null });
    expect(s.setText).toMatchObject({ value: SLOTS.setText.base[1], color: null, lightOnly: { row: light('miuix_preference_primary_text_color_light') } });
    expect(s.setNote).toMatchObject({ value: SLOTS.setNote.base[1], color: null });
    expect(s.setArrow.lightOnly).toBeNull();
  });

  it('keeps the name of colours outside the shared controls', () => {
    const ui = pairColors({ 'com.android.systemui!/nightmode/theme_values.xml': xml({ notification_primary_text_color_light: '#ffaabbcc' }) });
    expect(resolveSlots('night', colorLookup(ui), none).shadeTitle.value).toBe('#ffaabbcc');
  });

  it('shows a new dark value of a colour that had none', () => {
    const row = rows.find((r) => r.name === 'miuix_preference_secondary_text_color_light')!;
    const s = resolveSlots('night', colorLookup(rows, withEdit({}, row.dark!, 'night', '#ff445566')), none);
    expect(s.setNote).toMatchObject({ value: '#ff445566', color: { row: row.id } });
  });

  it('shows unsaved edits', () => {
    const row = rows.find((r) => r.name === 'miuix_preference_primary_text_color_light')!;
    expect(resolveSlots('light', colorLookup(rows, withEdit({}, row, 'light', '#ff112233')), none).setText.value).toBe('#ff112233');
  });

  it('lists the spots a colour paints', () => {
    const drawn = drawnSlots(resolveSlots('light', look, none));
    const row = rows.find((r) => r.name === 'miuix_preference_primary_text_color_light')!;
    expect(drawn.get(row.id)).toEqual(['setText']);
  });
});

describe('packages', () => {
  it('takes the part’s own colour before one set for another package', () => {
    const rows = pairColors({ 'com.android.systemui!/theme_values.xml': '<MIUI_Theme_Values><color name="notification_time_color" package="android">#ff111111</color><color name="notification_time_color">#ff222222</color></MIUI_Theme_Values>' });
    expect(resolveSlots('light', colorLookup(rows), none).shadeWhen.value).toBe('#ff222222');
  });
});

describe('pictures', () => {
  const files = [
    picture('miui.systemui.plugin!/res/drawable-xhdpi/qs_card_background_enabled.9.png'),
    picture('miui.systemui.plugin!/res/drawable-xxhdpi/qs_card_background_enabled.9.png'),
    picture('miui.systemui.plugin!/nightmode/res/drawable-xxhdpi/qs_background_enabled.png'),
    picture('icons!/res/drawable-xxhdpi/qs_background_enabled.png'),
  ];

  it('are drawn in place of the colour', () => {
    const rows = pairColors({ [CC]: xml({ qs_card_enabled_color: '#ffffffff' }) });
    const light = resolveSlots('light', colorLookup(rows), pictureIndex(files));
    expect(light.ccCardOn.picture?.path).toContain('drawable-xxhdpi');
    expect(light.ccCardOn.color?.name).toBe('qs_card_enabled_color');
    expect(light.ccOn.picture).toBeNull();
    const night = resolveSlots('night', colorLookup(rows), pictureIndex(files));
    expect(night.ccOn.picture?.path).toContain('nightmode/');
    expect(night.ccCardOn).toMatchObject({ picture: null, color: null, value: SLOTS.ccCardOn.base[1] });
  });
});

describe('a series of pictures', () => {
  const key = (name: string, dir = '') => picture(`com.android.contacts!/${dir}res/drawable-xxhdpi/dial_num_${name}.png`);
  const at = (mode: 'light' | 'night', files: FileInfo[]) => resolveSlots(mode, colorLookup([]), pictureIndex(files)).telKey;

  it('finds one for each key and leaves out those the theme lacks', () => {
    const s = at('light', [key('2'), key('star'), key('zy_1')]);
    expect(Object.keys(s.series!)).toEqual(['2', 'star']);
    expect(s.picture).toBe(s.series!['2']);
    expect(at('light', [])).toMatchObject({ picture: null, series: {} });
  });

  it('takes the dark ones in dark mode', () => {
    const s = at('night', [key('2'), key('2', 'nightmode/'), key('3')]);
    expect(Object.keys(s.series!)).toEqual(['2']);
    expect(s.series!['2'].path).toContain('nightmode/');
  });
});

describe('readability', () => {
  const issues = (colors: Record<string, string>, files: FileInfo[] = [], middle?: string) =>
    readIssues(resolveSlots('light', colorLookup(pairColors({ [SET]: xml(colors) })), pictureIndex(files)), 'light', '#ff404040', () => middle).map((i) => i.slot);

  it('spots text that fades into its card', () => {
    expect(issues({ miuix_recyclerview_card_group_background_light: '#ffffffff', miuix_preference_primary_text_color_light: '#ffeeeeee' })).toEqual(['setText']);
    expect(issues({ miuix_recyclerview_card_group_background_light: '#ffffffff', miuix_preference_primary_text_color_light: '#ff000000' })).toEqual([]);
  });

  it('says nothing about HyperOS’s own colours or a hidden text', () => {
    expect(issues({})).toEqual([]);
    expect(issues({ miuix_preference_primary_text_color_light: '#00ffffff' })).toEqual([]);
  });

  it('measures text on a picture once its colour is known', () => {
    const page = [picture('com.android.settings!/res/drawable-xxhdpi/miuix_appcompat_settings_window_bg_light.9.png')];
    const white = { miuix_appcompat_action_bar_title_text_color_light: '#ffffffff' };
    expect(issues(white, page)).toEqual([]);
    expect(issues(white, page, '#fff0e4d8')).toContain('setTitle');
    expect(issues(white, page, '#ff101010')).not.toContain('setTitle');
  });
});
