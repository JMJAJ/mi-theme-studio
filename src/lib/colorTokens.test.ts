import { describe, expect, it } from 'vitest';
import {
  applyEdits,
  contrast,
  countEdits,
  cssColor,
  flatten,
  nightOf,
  pairColors,
  palette,
  parseColor,
  prettyName,
  readColors,
  recolor,
  roleOf,
  sameColor,
  standing,
  suggestDark,
  suggestFor,
  twinFile,
  valuesFile,
  withEdit,
  withoutDark,
} from './colorTokens';

const LIGHT = 'com.android.settings!/theme_values.xml';
const NIGHT = 'com.android.settings!/nightmode/theme_values.xml';
const HOME = 'com.miui.home!/theme_values.xml';
const xml = (body: string) => `<?xml version='1.0' encoding='utf-8'?>\n<MIUI_Theme_Values>\n${body}</MIUI_Theme_Values>\n`;

describe('colour values', () => {
  it('reads every Android spelling', () => {
    expect(parseColor('#FFF')).toEqual({ rgb: '#ffffff', alpha: 255 });
    expect(parseColor('#8123')).toEqual({ rgb: '#112233', alpha: 0x88 });
    expect(parseColor('#0D84FF')).toEqual({ rgb: '#0d84ff', alpha: 255 });
    expect(parseColor('#800D84FF')).toEqual({ rgb: '#0d84ff', alpha: 128 });
    expect(parseColor('#12345')).toBeNull();
    expect(parseColor('@color/x')).toBeNull();
    expect(cssColor('#800d84ff')).toBe('rgba(13, 132, 255, 0.502)');
  });

  it('compares and flattens', () => {
    expect(sameColor('#fff', '#FFFFFFFF')).toBe(true);
    expect(sameColor('#80ffffff', '#ffffffff')).toBe(false);
    expect(flatten('#80ffffff', '#ff000000')).toBe('#ff808080');
    expect(Math.round(contrast('#ff000000', '#ffffffff'))).toBe(21);
    expect(contrast('#1affffff', '#ffffffff')).toBe(1);
  });
});

describe('theme_values.xml files', () => {
  it('knows the part and mode of a file', () => {
    expect(valuesFile(LIGHT)).toEqual({ part: 'com.android.settings', mode: 'light' });
    expect(valuesFile(NIGHT)).toEqual({ part: 'com.android.settings', mode: 'night' });
    expect(valuesFile('com.miui.home/nightmode/theme_values.xml')).toEqual({ part: 'com.miui.home', mode: 'night' });
    expect(valuesFile('com.miui.home!/my_theme_values.xml')).toBeNull();
    expect(valuesFile('com.miui.home!/theme_fallback.xml')).toBeNull();
    expect(twinFile(LIGHT)).toBe(NIGHT);
    expect(twinFile(NIGHT)).toBe(LIGHT);
  });

  it('skips comments and references, and keeps packages apart', () => {
    const text = xml('  <color name="a">#ff000000</color>\n  <!-- <color name="b">#fff</color> -->\n  <color name="c">@color/a</color>\n  <color name="a" package="miui">#ff111111</color>\n');
    const found = readColors(LIGHT, text);
    expect(found.map((e) => [e.pkg, e.name, e.value])).toEqual([
      [null, 'a', '#ff000000'],
      ['miui', 'a', '#ff111111'],
    ]);
    expect(text.slice(...found[1].spans[0])).toBe('#ff111111');
  });

  it('pairs light and dark by name', () => {
    const rows = pairColors({
      [NIGHT]: xml('<color name="a">#ffffffff</color><color name="n">#ff222222</color>'),
      [LIGHT]: xml('<color name="a">#ff000000</color><color name="b">#ff333333</color>'),
    });
    expect(rows.map((r) => [r.name, r.light?.value, r.night?.value])).toEqual([
      ['a', '#ff000000', '#ffffffff'],
      ['b', '#ff333333', undefined],
      ['n', undefined, '#ff222222'],
    ]);
  });
});

describe('saving', () => {
  it('changes only the values, in every copy of a name', () => {
    const text = xml('  <!-- keep #ff000000 -->\n  <color name="a">#ff000000</color>\n  <dimen name="d">3dp</dimen>\n  <color name="a"> #ff000000 </color>\n');
    const texts = { [LIGHT]: text };
    const rows = pairColors(texts);
    const edits = withEdit({}, rows[0], 'light', '#ff123456');
    expect(applyEdits(texts, rows, edits)[LIGHT]).toBe(text.replace('>#ff000000<', '>#ff123456<').replace('> #ff000000 <', '> #ff123456 <'));
  });

  it('adds a missing dark value to the dark file, or creates that file', () => {
    const light = xml('\t<color name="a">#ff000000</color>\n\t<color name="b" package="miui">#ff000000</color>\n');
    const rows = pairColors({ [LIGHT]: light });
    let edits = withEdit({}, rows[0], 'night', '#ffffffff');
    edits = withEdit(edits, rows[1], 'night', '#ffeeeeee');
    const made = applyEdits({ [LIGHT]: light }, rows, edits);
    expect(Object.keys(made)).toEqual([NIGHT]);
    expect(readColors(NIGHT, made[NIGHT]).map((e) => [e.pkg, e.name, e.value])).toEqual([
      [null, 'a', '#ffffffff'],
      ['miui', 'b', '#ffeeeeee'],
    ]);

    const night = '<MIUI_Theme_Values>\r\n\t<color name="z">#ff010101</color>\r\n</MIUI_Theme_Values>';
    const both = { [LIGHT]: light, [NIGHT]: night };
    expect(applyEdits(both, pairColors(both), withEdit({}, rows[0], 'night', '#ffffffff'))[NIGHT]).toBe(
      '<MIUI_Theme_Values>\r\n\t<color name="z">#ff010101</color>\r\n\t<color name="a">#ffffffff</color>\r\n</MIUI_Theme_Values>',
    );
    const closed = { [LIGHT]: light, [NIGHT]: '<MIUI_Theme_Values/>' };
    expect(readColors(NIGHT, applyEdits(closed, pairColors(closed), withEdit({}, rows[0], 'night', '#ffffffff'))[NIGHT])).toHaveLength(1);
  });

  it('drops an edit that is back to the saved value and ignores half-typed ones', () => {
    const texts = { [LIGHT]: xml('<color name="a">#FFF</color>') };
    const [row] = pairColors(texts);
    const edits = withEdit({}, row, 'light', '#ff000000');
    expect(countEdits(edits)).toBe(1);
    expect(withEdit(edits, row, 'light', '#ffffffff')).toEqual({});
    expect(applyEdits(texts, [row], withEdit({}, row, 'light', '#ff0'.slice(0, 2)))).toEqual({});
  });
});

describe('light and dark', () => {
  const color = (name: string, value = '#ff000000') => `<color name="${name}">${value}</color>`;

  it('takes the dark value of a shared control from its dark name', () => {
    const rows = pairColors({
      [LIGHT]: xml(color('miuix_text_light') + color('miuix_text_dark', '#ff010101') + color('miuix_color_blue_light_primary')),
      [NIGHT]: xml(color('miuix_text_light', '#ff020202') + color('miuix_text_dark', '#ffffffff')),
    });
    const [text, dark, blue] = rows;
    expect(nightOf(text, {})).toBe('#ffffffff');
    expect(text.dark).toBe(dark);
    expect(dark.of).toBe(text.id);
    expect(blue.dark).toMatchObject({ name: 'miuix_color_blue_dark_primary', of: blue.id });
    expect(withoutDark(rows)).toEqual([blue]);
  });

  it('keeps the name of all other colours', () => {
    const rows = pairColors({
      [LIGHT]: xml(color('notification_primary_text_color_light') + color('search_bar_bg_color_light') + color('search_bar_bg_color_dark')),
      [NIGHT]: xml(color('notification_primary_text_color_light', '#ffffffff')),
    });
    expect(rows.every((r) => !r.dark)).toBe(true);
    expect(withoutDark(rows).map((r) => r.name)).toEqual(['search_bar_bg_color_light', 'search_bar_bg_color_dark']);
    expect(withoutDark(rows, withEdit({}, rows[1], 'night', '#ffffffff')).map((r) => r.name)).toEqual(['search_bar_bg_color_dark']);
  });

  it('writes a new dark value under the dark name', () => {
    const texts = { [LIGHT]: xml(color('miuix_text_light')) };
    const rows = pairColors(texts);
    const out = applyEdits(texts, rows, withEdit({}, rows[0].dark!, 'night', '#ffffffff'));
    expect(Object.keys(out)).toEqual([NIGHT]);
    expect(readColors(NIGHT, out[NIGHT]).map((e) => [e.name, e.value])).toEqual([['miuix_text_dark', '#ffffffff']]);
    expect(withoutDark(pairColors({ ...texts, ...out }))).toEqual([]);
  });

  it('starts from the dark colour the theme has in its light file', () => {
    const [card, , text] = pairColors({ [LIGHT]: xml(color('miuix_card_light', '#ffffffff') + color('miuix_card_dark', '#ff102030') + color('miuix_text_light')) });
    expect(suggestFor(card, {})).toBe('#ff102030');
    expect(suggestFor(text, {})).toBe('#ffffffff');
  });

  it('suggests a readable dark value', () => {
    const app = 'com.android.settings';
    expect(suggestDark('#99000000', 'miuix_preference_secondary_text_color_light', app)).toBe('#99ffffff');
    expect(suggestDark('#05000000', 'miuix_recyclerview_card_group_background_light', app)).toBe('#24ffffff');
    expect(suggestDark('#fffffcf5', 'contact_detail_content_bg_color', 'com.android.contacts')).toBe('#ff242424');
    expect(suggestDark('#ff3482ff', 'high_light_text', app)).toBe('#ff3482ff');
    // Names that do not say what they are: solid and dark means it is drawn on top.
    expect(suggestDark('#ff000000', 'miuix_navigator_bottom_tab_light', 'com.android.contacts')).toBe('#ffffffff');
    expect(suggestDark('#cc000000', 'bh_black_80_daynight', 'com.android.contacts')).toBe('#ccffffff');
    expect(suggestDark('#ff1c1e24', 'bubble_right_bg_color', app)).toBe('#ff1c1e24');
    expect(suggestDark('#ff000000', 'miuix_appcompat_black', app)).toBe('#ff000000');
    expect(suggestDark('#ff000000', 'bh_color_main_text_black', 'com.android.contacts')).toBe('#ffffffff');
    expect(suggestDark('#00ffffff', 'list_item_bg_normal', app)).toBe('#00ffffff');
    expect(contrast(suggestDark('#ff0a1f5c', 'high_light_text', app), '#ff000000')).toBeGreaterThan(4.5);
    // The control center looks the same in both modes.
    expect(suggestDark('#33000000', 'qs_card_disabled_color', 'miui.systemui.plugin')).toBe('#33000000');
    expect(suggestDark('#ffffffff', 'notification_panel_date_color', 'com.android.systemui')).toBe('#ffffffff');
    expect(suggestDark('#ff6e6e6e', 'notification_control_center_solid_background_color', 'com.android.systemui')).toBe('#ff6e6e6e');
    // Dialogs and pop-up notifications are cards too.
    expect(suggestDark('#ff000000', 'modal_dialog_message', 'com.android.systemui')).toBe('#ffffffff');
    expect(suggestDark('#e6000000', 'optimized_heads_up_notification_text', 'com.android.systemui')).toBe('#e6ffffff');
    expect(suggestDark('#e6000000', 'notification_primary_text_color_light', 'com.android.systemui')).toBe('#e6ffffff');
  });
});

describe('palette', () => {
  const texts = {
    [LIGHT]: xml('<color name="a">#ff3482ff</color><color name="b">#1a3482ff</color><color name="c">#00123456</color>'),
    [NIGHT]: xml('<color name="a">#ff3482ff</color>'),
    [HOME]: xml('<color name="d">#ff3482ff</color><color name="e">#ff000000</color>'),
  };

  it('groups by colour across parts, whatever the opacity', () => {
    const rows = pairColors(texts);
    const [first, ...rest] = palette(rows, {});
    expect([first.rgb, first.light.length, first.night.length, first.parts]).toEqual(['#3482ff', 3, 1, 2]);
    expect(rest.map((p) => p.rgb)).toEqual(['#000000']);
  });

  it('leaves a colour changed by hand alone', () => {
    const rows = pairColors(texts);
    const main = palette(rows, {})[0];
    const a = rows.find((r) => r.name === 'a')!;
    const mine = withEdit({}, a, 'light', '#ff7a3cff');
    const edits = recolor(rows, mine, main, '#ff8800');
    expect(edits[a.id].light).toBe('#ff7a3cff');
    expect(standing(rows, edits, main)).toEqual({ rgb: '#ff8800', apart: 1 });
    // Putting the main colour back leaves only the change made by hand.
    expect(recolor(rows, edits, main, main.rgb)).toEqual(mine);
    // Two places, one changed by hand: what the main colour was changed to decides which is which.
    const two = { ...main, light: main.light.slice(0, 2), night: [] };
    const moved = recolor(rows, mine, two, '#ff8800');
    expect(recolor(rows, moved, two, '#112233', '#ff8800')[a.id].light).toBe('#ff7a3cff');
  });

  it('recolours every use and keeps each opacity', () => {
    const rows = pairColors(texts);
    const edits = recolor(rows, {}, palette(rows, {})[0], '#ff8800');
    expect(countEdits(edits)).toBe(4);
    const out = applyEdits(texts, rows, edits);
    expect(Object.keys(out).sort()).toEqual([LIGHT, NIGHT, HOME].sort());
    expect(out[LIGHT]).toContain('<color name="b">#1aff8800</color>');
    expect(out[HOME]).toContain('<color name="e">#ff000000</color>');
  });
});

describe('names', () => {
  it('tells what a colour is for', () => {
    expect(roleOf('miuix_preference_primary_text_color_light')).toBe('text');
    expect(roleOf('miuix_preference_secondary_text_color_light')).toBe('secondary');
    expect(roleOf('miuix_default_color_on_surface_light')).toBe('text');
    expect(roleOf('miuix_navigator_bottom_tab_light')).toBe('text');
    expect(roleOf('contact_detail_content_bg_color')).toBe('surface');
    expect(roleOf('notification_bg_color')).toBe('surface');
    expect(roleOf('miuix_recyclerview_card_group_background_light')).toBe('surface');
    expect(roleOf('miuix_color_blue_light_primary_default')).toBe('accent');
    expect(roleOf('icon_title_text_shadow')).toBe('shadow');
    expect(roleOf('list_divider_stroke')).toBe('divider');
    expect(roleOf('qs_icon_enabled_color')).toBe('icon');
  });

  it('reads well', () => {
    expect(prettyName('miuix_appcompat_action_bar_title_text_color_light')).toBe('Action bar title text');
    expect(prettyName('qs_card_enabled_color')).toBe('Qs card enabled');
  });
});
