import { describe, expect, it } from 'vitest';
import { buildScene } from '../components/views/MamlPreview';
import { parseXml } from './testDom';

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
  const doc = { documentElement: parseXml(layout(command))[0] } as unknown as Document;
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
