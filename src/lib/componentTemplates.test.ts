import { describe, expect, it } from 'vitest';
import { firstScheme, partColors } from './colorScheme';
import { darkName, readColors, valuesFile } from './colorTokens';
import { APP_PARTS, appTemplate, badPart, layoutTemplates, pathsIn, placeTemplate, type DrawnPart } from './componentTemplates';
import { visibleNow, MamlRun } from './mamlRuntime';
import { NOTICES, RESTING_PHONE } from './mamlStatePresets';
import { parseXml } from './testDom';

const ROOT: Record<DrawnPart, string> = { lockscreen: 'Lockscreen', widgets: 'Clock', aod: 'Aod' };
const layouts = (['lockscreen', 'widgets', 'aod'] as const).flatMap((part) => layoutTemplates(part).map((t) => [`${t.root} ${t.id}`, part, t] as const)).concat(layoutTemplates('widgets', 3).map((t) => [`${t.root} ${t.id}`, 'widgets', t] as const));

describe('layouts for a new part', () => {
  it.each(layouts)('%s is a whole layout', (_name, part, { xml, files, layout }) => {
    const all = parseXml(xml);
    expect(all[0].tagName).toBe(ROOT[part]);
    expect(all[0].getAttribute('screenWidth')).toBe('1080');
    expect(xml).not.toMatch(/\{\w+\}|NaN|undefined/);
    expect(files.find((f) => f.path === layout)?.text).toBe(xml);
    for (const f of files) expect(parseXml(f.text).length).toBeGreaterThan(0);
    // No pictures are named, so none can be missing.
    expect(all.filter((e) => e.hasAttribute('src'))).toHaveLength(0);
    const names = all.flatMap((e) => (e.tagName === 'Variable' ? [] : (e.getAttribute('name') ?? [])));
    expect(new Set(names).size).toBe(names.length);
  });

  it('keeps a clock inside its rows', () => {
    for (const [rows, height] of [[2, 551], [3, 827]] as const)
      for (const { id, xml, root } of layoutTemplates('widgets', rows)) {
        expect(root).toBe(`clock_${rows}x4`);
        for (const el of parseXml(xml)[0].children) {
          const [y, h] = ['y', 'h'].map((n) => Number(el.getAttribute(n) ?? el.getAttribute('size') ?? 0));
          if (Number.isFinite(y) && Number.isFinite(h)) expect(y + h, `${rows} ${id} ${el.getAttribute('name')}`).toBeLessThanOrEqual(height);
        }
      }
  });

  it('gives an always-on display its switches and follows them', () => {
    const aod = layoutTemplates('aod');
    for (const t of aod) expect(t.files.map((f) => f.path)).toEqual(['aod_description.xml', 'content/manifest.xml']);
    const all = parseXml(aod[0].xml);
    const shown = (config: [string, number][], notices = NOTICES.slice(0, 2)) => {
      const view = new MamlRun(all[0], { w: 1080, h: 2400, now: new Date(2026, 10, 17, 9, 41), config, phone: { ...RESTING_PHONE, notices } }).view(0);
      return {
        icons: all.filter((e) => e.tagName === 'Image' && visibleNow(e.parentElement!, view.vars) && visibleNow(e, view.vars)).map((e) => view.bitmap(e.getAttribute('name')!)),
        battery: visibleNow(all.find((e) => e.getAttribute('name') === 'battery_1')!, view.vars),
      };
    };
    expect(shown([['battery_enable', 1], ['notification_enable', 1]])).toEqual({ icons: NOTICES.slice(0, 2).map((n) => `notice:${n.app}`), battery: true });
    expect(shown([['battery_enable', 0], ['notification_enable', 0]])).toEqual({ icons: [], battery: false });
    expect(shown([['battery_enable', 1], ['notification_enable', 1]], []).icons).toEqual([]);
  });
});

describe('colour files for an app', () => {
  const scheme = firstScheme('#7a5cff');

  it.each(APP_PARTS.map((p) => p.id))('%s reads back as it was written', (id) => {
    const colors = partColors(scheme, id);
    if (!id.startsWith('framework')) expect(colors.length).toBeGreaterThan(0);
    const { files, root } = appTemplate(id, colors);
    expect(root).toBe(id);
    for (const { path, text } of files) {
      const at = valuesFile(`${id}!/${path}`)!;
      expect(at.part).toBe(id);
      expect(parseXml(text)[0].tagName).toBe('MIUI_Theme_Values');
      const read = readColors(`${id}!/${path}`, text);
      expect(read.map((e) => [e.name, e.value])).toEqual(colors.map((c) => (at.mode === 'night' ? [darkName(c.name), c.night] : [c.name, c.light])));
    }
    expect(files.map((f) => valuesFile(`${id}!/${f.path}`)!.mode)).toEqual(['light', 'night']);
  });

  it('starts empty without colours, with only a note in it', () => {
    for (const { path, text } of appTemplate('com.example.app').files) expect(readColors(`com.example.app!/${path}`, text)).toEqual([]);
  });

  it('knows a package name', () => {
    for (const ok of ['com.miui.weather2', 'miui.systemui.plugin', ' com.foo_bar.Baz ', 'framework-res', 'framework-miui-res']) expect(badPart(ok), ok).toBeNull();
    for (const bad of ['', 'weather', '../com.a', 'com.a/b', 'com..a', 'com.1a', 'icons', 'com.a!']) expect(badPart(bad), bad).not.toBeNull();
  });
});

describe('putting it into a theme', () => {
  const [big] = layoutTemplates('lockscreen');

  it('takes the place of the part the theme has', () => {
    const paths = ['lockscreen!/advance/manifest.xml', 'lockscreen!/advance/bg.png', 'lockscreen_old!/a.png', 'icons!/res/a.png', 'wallpaper/default_lock_wallpaper.jpg'];
    expect(placeTemplate(big, [])).toEqual({ files: [{ path: 'lockscreen!/advance/manifest.xml', text: big.xml }], remove: [] });
    expect(placeTemplate(big, paths).remove).toEqual(['lockscreen!/advance/bg.png']);
    expect(pathsIn(paths, 'icons')).toEqual(['icons!/res/a.png']);
  });

  it('goes into the folder of a theme that is still unpacked', () => {
    const { files, remove } = placeTemplate(big, ['lockscreen/advance/manifest.xml', 'lockscreen/advance/bg.png']);
    expect(files[0].path).toBe('lockscreen/advance/manifest.xml');
    expect(remove).toEqual(['lockscreen/advance/bg.png']);
  });
});
