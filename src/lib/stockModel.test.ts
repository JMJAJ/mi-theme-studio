import { describe, expect, it } from 'vitest';
import { pairColors } from './colorTokens';
import { colorDistance, colorQuery, findRows, goneRows, inTheme, packageOf, parseSize, partOf, startColors, stockRows, themeColor, themeDimens, themePictures, themeSide, themeSize, unitOf, whereText, type StockApp, type StockFilter, type StockKind } from './stockModel';
import type { FileInfo, StockList } from './types';

const PKG = 'com.android.settings';
const app = (list: Partial<StockList>, pkg = PKG): StockApp => ({ info: { package: pkg, name: 'Settings', version: '16', path: 'C:/Settings.apk', folder: false, kept: false }, list: { colors: [], sizes: [], pictures: [], ...list }, stamp: 1 });
const file = (path: string) => ({ path, kind: 'image', density: 'xxhdpi', rev: 1, width: 60, height: 60, size: 1 }) as unknown as FileInfo;
const values = (xml: string) => `<MIUI_Theme_Values>${xml}</MIUI_Theme_Values>`;
const theme = (texts: Record<string, string> = {}, files: string[] = [], part = PKG) => themeSide(pairColors(texts), themeDimens(texts), files.map(file), new Set([part]));
const filter = (rest: Partial<StockFilter>): StockFilter => ({ query: '', kind: 'color', surface: null, state: 'all', ...rest });
const names = (list: Partial<StockList>, rest: Partial<StockFilter>, side = theme()) => findRows(stockRows(app(list)), filter(rest), side, () => 'Settings').map((r) => r.name);
const color = (name: string, light: string | null = '#ff102030', night?: string) => ({ name, light: { value: light }, ...(night ? { night: { value: night } } : {}) });

const LIGHT = `${PKG}!/theme_values.xml`;
const NIGHT = `${PKG}!/nightmode/theme_values.xml`;

describe('parts and packages', () => {
  it('knows the two packages with another name in a theme', () => {
    expect([partOf('android'), partOf('miui'), partOf(PKG)]).toEqual(['framework-res', 'framework-miui-res', PKG]);
    for (const part of ['framework-res', 'framework-miui-res', PKG]) expect(partOf(packageOf(part))).toBe(part);
  });
});

describe('rows of an app', () => {
  it('takes a dark name as the dark side of its light one', () => {
    const [row, ...rest] = stockRows(app({ colors: [color('miuix_page_light', '#ffffffff'), color('miuix_page_dark', '#ff000000')] }));
    expect(rest).toEqual([]);
    expect(row).toMatchObject({ name: 'miuix_page_light', dark: 'miuix_page_dark', light: { value: '#ffffffff' }, night: { value: '#ff000000' } });
  });

  it('keeps names on their own when there is no other half', () => {
    expect(stockRows(app({ colors: [color('miuix_page_light'), color('title')] })).map((r) => [r.name, r.dark])).toEqual([['miuix_page_light', undefined], ['title', undefined]]);
  });

  it('starts a colour from what the phone shows in each mode', () => {
    const [both, one, none] = stockRows(app({ colors: [color('a', '#ff111111', '#ff222222'), color('b', '#ff111111'), color('c', null)] }));
    expect(startColors(both)).toEqual({ light: '#ff111111', night: '#ff222222' });
    expect(startColors(one)).toEqual({ light: '#ff111111', night: '#ff111111' });
    expect(startColors(none).light).toMatch(/^#[0-9a-f]{8}$/i);
  });
});

describe('what the theme has', () => {
  const rows = stockRows(app({ colors: [color('title'), color('hint')], sizes: [{ name: 'radius', value: '16dp' }, { name: 'gap', value: '4dp' }], pictures: [{ name: 'Back', kind: 'bitmap', night: false }, { name: 'more', kind: 'drawn', night: true }] }));
  const side = theme(
    { [LIGHT]: values('<color name="title">#ff00ff00</color><dimen name="radius">20dp</dimen><!-- <dimen name="gap">9dp</dimen> -->'), [NIGHT]: values('<color name="title">#ff008800</color><dimen name="radius">24dp</dimen>') },
    [`${PKG}!/res/drawable-xxhdpi/back.png`, `${PKG}!/nightmode/res/drawable-xxhdpi/back.png`, 'com.miui.home!/res/drawable-xxhdpi/more.png'],
  );
  const row = (name: string) => rows.find((r) => r.name === name)!;

  it('finds it in both modes', () => {
    expect(rows.filter((r) => inTheme(r, side)).map((r) => r.name)).toEqual(['title', 'radius', 'Back']);
    expect(themeColor(row('title'), side)).toMatchObject({ light: { value: '#ff00ff00' }, night: { value: '#ff008800' } });
    expect(themeSize(row('radius'), side)).toEqual({ light: '20dp', night: '24dp' });
    expect(Object.values(themePictures(row('Back'), side)).map((f) => f?.path)).toEqual([`${PKG}!/res/drawable-xxhdpi/back.png`, `${PKG}!/nightmode/res/drawable-xxhdpi/back.png`]);
  });

  it('does not count a colour meant for another package', () => {
    expect(inTheme(row('title'), theme({ [LIGHT]: values('<color name="title" package="android">#ff00ff00</color>') }))).toBe(false);
  });

  it('lists names the app does not have', () => {
    const own = theme({ [LIGHT]: values('<color name="titel">#ff00ff00</color><color name="title">#ff00ff00</color><dimen name="old_gap">1dp</dimen>') }, [`${PKG}!/res/drawable-xxhdpi/back.png`, `${PKG}!/res/drawable-xxhdpi/gone.9.png`]);
    const gone = goneRows(app({ colors: [color('title')], sizes: [], pictures: [{ name: 'Back', kind: 'bitmap', night: false }] }), own);
    expect(gone.map((r) => [r.kind, r.name, r.gone])).toEqual([['color', 'titel', true], ['size', 'old_gap', true], ['picture', 'gone', true]]);
  });

  it('does not call the dark name of a colour the app has a mistake', () => {
    const own = theme({ [LIGHT]: values('<color name="miuix_page_light">#ff00ff00</color>'), [NIGHT]: values('<color name="miuix_page_dark">#ff000000</color>') });
    expect(goneRows(app({ colors: [color('miuix_page_light')] }), own)).toEqual([]);
  });
});

describe('search', () => {
  it('finds words in any order and puts the exact name first', () => {
    const list = { colors: [color('list_title_color'), color('title'), color('title_color_list'), color('card')] };
    expect(names(list, { query: 'title' })).toEqual(['title', 'title_color_list', 'list_title_color']);
    expect(names(list, { query: 'list title' })).toEqual(['list_title_color', 'title_color_list']);
    expect(names(list, { query: 'nothing' })).toEqual([]);
  });

  it('finds a colour by its value, the closest first', () => {
    const list = { colors: [color('near', '#ff3481fe'), color('exact', '#ff3482ff'), color('dark', '#ffffffff', '#ff3482ff'), color('other', '#ff3490ff'), color('unseen', '#003482ff')] };
    expect(names(list, { query: '#3482FF' })).toEqual(['dark', 'exact', 'near']);
    expect(names(list, { query: '#803482ff' })).toEqual([]);
  });

  it('reads short and long hex, and leaves words alone', () => {
    expect(colorQuery('#fff')).toEqual({ rgb: '#ffffff', alpha: null });
    expect(colorQuery('803482ff')).toEqual({ rgb: '#3482ff', alpha: 128 });
    expect(['card', 'facade', 'add', '#12345'].map((t) => !!colorQuery(t))).toEqual([false, true, false, false]);
    expect(colorDistance('#ff3482ff', { rgb: '#3482ff', alpha: null })).toBe(0);
  });

  it("puts Google's building blocks last", () => {
    expect(names({ colors: [color('abc_background'), color('zebra_background'), color('$inner__0')] }, { query: '' })).toEqual(['zebra_background', '$inner__0', 'abc_background']);
  });

  it('narrows to what the theme has or has not', () => {
    const side = theme({ [LIGHT]: values('<color name="title">#ff00ff00</color>') });
    const list = { colors: [color('title'), color('hint')] };
    expect(names(list, { state: 'in' }, side)).toEqual(['title']);
    expect(names(list, { state: 'out' }, side)).toEqual(['hint']);
    expect(names(list, { state: 'gone' }, side)).toEqual([]);
  });

  it('knows where the drawn screens show a name', () => {
    const plugin = 'miui.systemui.plugin';
    const rows = stockRows(app({ sizes: [{ name: 'qs_card_radius', value: '20dp' }, { name: 'nobody_knows', value: '1dp' }], pictures: [{ name: 'ic_qs_wifi_on', kind: 'bitmap', night: false }] }, plugin));
    const placed = rows.filter((r) => r.where.length);
    for (const row of placed) {
      expect(whereText(row.where)).toContain(': ');
      expect(findRows(rows, filter({ kind: row.kind as StockKind, surface: row.where[0].surface }), theme({}, [], plugin), () => '')).toContain(row);
    }
    expect(rows.find((r) => r.name === 'nobody_knows')!.where).toEqual([]);
  });
});

describe('sizes', () => {
  it('reads what people type', () => {
    expect(['16', '16 dp', '14sp', '1,5', '2.345px', '-4dip'].map((t) => parseSize(t))).toEqual(['16dp', '16dp', '14sp', '1.5dp', '2.35px', '-4dp']);
    expect(['', 'big', '16em', '1.2.3'].map((t) => parseSize(t))).toEqual([null, null, null, null]);
    expect(parseSize('14', unitOf('12.5sp'))).toBe('14sp');
    expect(unitOf(undefined)).toBe('dp');
  });
});
