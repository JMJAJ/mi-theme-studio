import { describe, expect, it } from 'vitest';
import { LOCK_STARTERS, WIDGET_STARTERS } from './lockStarters';
import { firstMotion, FIRST_FLOCK, flockXml, insertFlock, MOTIONS, motionXml, readMotion, setMotion } from './mamlMotion';
import { parseXml } from './testDom';

const LAYOUT = `<Lockscreen version="1" screenWidth="1080">
    <Wallpaper/>
    <Image name="lantern" x="100" y="300" w="200" h="260" src="lantern.png"/>
    <Group name="clock">
        <Text name="line" x="0" y="0" text="hi"/>
    </Group>
</Lockscreen>
`;
const box = { x: 100, y: 300, w: 200, h: 260 };
const LANTERN = 2;
const move = (text: string, id: (typeof MOTIONS)[number]['id'] | null) => {
  const elements = parseXml(text);
  return setMotion(text, LANTERN, elements[LANTERN], elements, id && firstMotion(id), box);
};

describe('motion', () => {
  it.each(MOTIONS.map((m) => m.id))('%s is written, read back and taken out again', (id) => {
    const moving = move(LAYOUT, id);
    const elements = parseXml(moving);
    expect(elements[LANTERN].getAttribute('name')).toBe('lantern');
    expect(readMotion(elements[LANTERN])).toEqual(firstMotion(id));
    expect(move(moving, null)).toBe(LAYOUT);
  });

  it('replaces the one before', () => {
    const elements = parseXml(move(move(LAYOUT, 'sway'), 'float'));
    expect(elements[LANTERN].children).toHaveLength(1);
    expect(elements[LANTERN].children[0].tagName).toBe('PositionAnimation');
    expect(elements[LANTERN].getAttribute('pivotX')).toBeNull();
  });

  it('ends where it starts, so it never jumps, and time only goes forward', () => {
    for (const { id } of MOTIONS) {
      const [first, ...rest] = parseXml(motionXml(firstMotion(id), box))[0].children;
      const last = rest[rest.length - 1];
      const at = (el: Element) => ['x', 'y', 'a'].map((name) => el.getAttribute(name));
      if (id !== 'spin') expect(at(last), id).toEqual(at(first));
      const times = [first, ...rest].map((el) => Number(el.getAttribute('time')));
      expect(times[0]).toBe(0);
      expect([...times].sort((a, b) => a - b)).toEqual(times);
      expect(times[times.length - 1]).toBe(firstMotion(id).seconds * 1000);
    }
  });

  it('knows an animation written by someone else', () => {
    const [root] = parseXml('<Image><AlphaAnimation><Alpha a="0" time="0"/></AlphaAnimation></Image>');
    expect(readMotion(root)).toBe('other');
    expect(readMotion(parseXml('<Image/>')[0])).toBeNull();
  });
});

describe('falling pictures', () => {
  const pictures = [
    { src: 'petal.png', ratio: 1 },
    { src: 'a&b.png', ratio: 1.4 },
  ];

  it('go right above the wallpaper, under everything else', () => {
    const placed = insertFlock(LAYOUT, parseXml(LAYOUT), pictures, FIRST_FLOCK)!;
    const elements = parseXml(placed.text);
    expect(elements[placed.ord].getAttribute('name')).toBe('mts_flock_1');
    expect(elements[placed.ord - 1].tagName).toBe('Wallpaper');
    expect(elements[placed.ord].parentElement).toBe(elements[0]);
    expect(elements[placed.ord].children).toHaveLength(FIRST_FLOCK.count);
    const again = insertFlock(placed.text, elements, pictures, FIRST_FLOCK)!;
    expect(parseXml(again.text)[again.ord].getAttribute('name')).toBe('mts_flock_2');
  });

  it('come last on a layout without a wallpaper', () => {
    const bare = LAYOUT.replace('    <Wallpaper/>\n', '');
    const placed = insertFlock(bare, parseXml(bare), pictures, FIRST_FLOCK)!;
    expect(parseXml(placed.text)[placed.ord].getAttribute('name')).toBe('mts_flock_1');
  });

  it('stay the same when only their speed changes, and take turns', () => {
    const sizes = (seconds: number) => Array.from(parseXml(flockXml('f', pictures, { ...FIRST_FLOCK, seconds }))[0].children);
    const [slow, fast] = [sizes(30), sizes(8)];
    expect(slow.map((e) => [e.getAttribute('x'), e.getAttribute('w')])).toEqual(fast.map((e) => [e.getAttribute('x'), e.getAttribute('w')]));
    expect(slow.slice(0, 3).map((e) => e.getAttribute('src'))).toEqual(['petal.png', 'a&b.png', 'petal.png']);
  });

  it.each(['fall', 'rise', 'float'] as const)('%s with every setting at its end', (way) => {
    for (const [count, mix, size] of [
      [1, 0, 20],
      [60, 1, 400],
    ]) {
      const rows = parseXml(flockXml('f', pictures, { ...FIRST_FLOCK, way, count, mix, size }))[0].children;
      expect(rows).toHaveLength(count);
      for (const row of rows) for (const name of ['x', 'w', 'h', 'alpha']) expect(Number.isFinite(Number(row.getAttribute(name)))).toBe(true);
    }
  });
});

describe('layouts to start from', () => {
  it.each(LOCK_STARTERS.map((s) => [s.id, s.xml] as const))('lock screen %s can be opened and unlocked', (_id, xml) => {
    const elements = parseXml(xml);
    expect(elements[0].tagName).toBe('Lockscreen');
    for (const tag of ['Wallpaper', 'Unlocker']) expect(elements.filter((e) => e.tagName === tag)).toHaveLength(1);
    expect(xml).not.toMatch(/\{\w+\}|NaN|undefined/);
  });

  it.each(WIDGET_STARTERS.map((s) => [s.id, s.xml] as const))('clock widget %s stays inside its two rows', (_id, xml) => {
    const elements = parseXml(xml);
    expect(elements[0].tagName).toBe('Clock');
    expect(xml).toContain('com.android.deskclock');
    expect(xml).not.toMatch(/\{\w+\}|NaN|undefined/);
    for (const el of elements[0].children) {
      const [y, h] = ['y', 'h'].map((name) => Number(el.getAttribute(name) ?? el.getAttribute('size') ?? 0));
      if (Number.isFinite(y) && Number.isFinite(h)) expect(y + h, el.getAttribute('name') ?? el.tagName).toBeLessThanOrEqual(551);
    }
  });

  it('gives every named piece a name of its own', () => {
    for (const { id, xml } of [...LOCK_STARTERS, ...WIDGET_STARTERS]) {
      const names = parseXml(xml).flatMap((e) => (e.tagName === 'Variable' ? [] : (e.getAttribute('name') ?? [])));
      expect(new Set(names).size, id).toBe(names.length);
    }
  });
});
