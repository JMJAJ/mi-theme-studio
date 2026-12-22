import { describe, expect, it } from 'vitest';
import { buildScene } from '../components/views/MamlPreview';

/** Just enough of a DOM element for the layout code (tests run without a browser). */
class El {
  children: El[] = [];
  parentElement: El | null = null;
  constructor(
    public tagName: string,
    private attrs: Record<string, string>,
  ) {}
  get attributes() {
    return Object.entries(this.attrs).map(([name, value]) => ({ name, value }));
  }
  getAttribute(n: string) {
    return this.attrs[n] ?? null;
  }
  hasAttribute(n: string) {
    return n in this.attrs;
  }
  getElementsByTagName(tag: string): El[] {
    return this.children.flatMap((c) => [...(tag === '*' || c.tagName === tag ? [c] : []), ...c.getElementsByTagName(tag)]);
  }
  querySelectorAll(selector: string) {
    if (selector !== 'Image[name]') throw new Error(`unsupported selector: ${selector}`);
    return this.getElementsByTagName('Image').filter((e) => e.hasAttribute('name'));
  }
}

function parse(xml: string) {
  const top = new El('#document', {});
  let at = top;
  for (const [, close, tag, attrs, self] of xml.matchAll(/<(\/?)(\w+)([^>]*?)(\/?)>/g)) {
    if (close) {
      at = at.parentElement!;
      continue;
    }
    const el = new El(tag, Object.fromEntries([...attrs.matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1], m[2]])));
    el.parentElement = at;
    at.children.push(el);
    if (!self) at = el;
  }
  return top.children[0];
}

/** An intro timed from a looping timer whose value is stored when the screen wakes. */
const layout = (command: string) => `
<Lockscreen screenWidth="1080">
  <ExternalCommands>
    <Trigger action="resume">
      <Command target="timer.animation" value="play"/>
      ${command}
    </Trigger>
  </ExternalCommands>
  <Var name="timer"><VariableAnimation><AniFrame value="50000" time="0"/><AniFrame value="1050000" time="1000000"/></VariableAnimation></Var>
  <Var name="other"><VariableAnimation><AniFrame value="7" time="0"/><AniFrame value="1007" time="1000000"/></VariableAnimation></Var>
  <Var name="shown" expression="max(min(#timer-#start,1000),0)/1000"/>
  <Group alpha="255*#shown"/>
</Lockscreen>`;

function varsAt(t: number | null, command = '<VariableCommand name="start" expression="#timer"/>') {
  const doc = { documentElement: parse(layout(command)) } as unknown as Document;
  return buildScene(doc, new Map(), { phone: 20 / 9, dir: '', files: new Map(), now: new Date(2026, 10, 17, 2, 36), t, slot: 'main' }).vars;
}

describe('animated variables read on waking', () => {
  it('keeps the value from the wake-up while the timer runs on', () => {
    expect([0, 500, 3000].map((t) => varsAt(t).get('start'))).toEqual([50000, 50000, 50000]);
    expect([0, 500, 3000].map((t) => varsAt(t).get('shown'))).toEqual([0, 0.5, 1]);
  });

  it('reads the timer at the moment a delayed command fires', () => {
    const delayed = '<VariableCommand name="start" expression="#timer" delay="200"/>';
    expect(varsAt(700, delayed).get('start')).toBe(50200);
    expect(varsAt(700, delayed).get('shown')).toBe(0.5);
  });

  it('shows the finished intro in the still pose, leaving other animations at rest', () => {
    expect(varsAt(null).get('shown')).toBe(1);
    expect(varsAt(null).get('other')).toBe(7);
  });
});
