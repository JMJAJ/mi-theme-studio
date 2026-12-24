import { describe, expect, it } from 'vitest';
import { MamlRun, type RunInput, type RunOptions } from './mamlRuntime';
import { NOTICES, RESTING_PHONE } from './mamlStatePresets';
import { easing } from './mamlEase';
import { parseXml } from './testDom';

const NOW = new Date(2026, 10, 17, 9, 41, 0);
const start = (inside: string, o: Partial<RunOptions> = {}, attrs = '') => new MamlRun(parseXml(`<Lockscreen screenWidth="1080" ${attrs}>${inside}</Lockscreen>`)[0], { w: 1080, h: 2400, now: NOW, ...o });
const touch = (at: number, type: 'down' | 'move' | 'up', x: number, y: number): RunInput => ({ at, kind: 'touch', type, x, y });
const tap = (at: number, x: number, y: number) => [touch(at, 'down', x, y), touch(at + 60, 'up', x, y)];
const swipe = (at: number, from: [number, number], to: [number, number]) => [touch(at, 'down', ...from), touch(at + 50, 'move', (from[0] + to[0]) / 2, (from[1] + to[1]) / 2), touch(at + 100, 'move', ...to), touch(at + 120, 'up', ...to)];
const said = (v: { log: readonly { kind: string; text: string }[] }, kind: string) => v.log.filter((e) => e.kind === kind).map((e) => e.text);

const button = (commands: string, action = 'up', at = 'x="100" y="100" w="200" h="100"') => `<Button ${at}><Triggers><Trigger action="${action}">${commands}</Trigger></Triggers></Button>`;

describe('commands without an end', () => {
  const woken = (commands: string, more = '') => start(`${more}<ExternalCommands><Trigger action="resume">${commands}</Trigger></ExternalCommands>`);
  const count = '<VariableCommand name="n" expression="#n+1"/>';

  it('stops a function that calls itself, and goes on with the rest', () => {
    const v = woken('<FunctionCommand target="f"/><VariableCommand name="after" expression="1"/>', '<Function name="f"><FunctionCommand target="f"/><FunctionCommand target="f"/></Function>').view(100);
    expect(v.vars.get('after')).toBe(1);
    expect(said(v, 'note')).toEqual([expect.stringContaining('FunctionCommand f repeats too often or calls itself')]);
  });

  it('stops loops inside loops, also empty ones', () => {
    const loop = (inside: string) => `<LoopCommand begin="0" end="999" indexName="i">${inside}</LoopCommand>`;
    for (const inside of [count, '']) expect(said(woken(loop(loop(loop(inside)))).view(100), 'note')).toHaveLength(1);
  });

  it('leaves one that runs every frame out after the first time', () => {
    const loop = `<LoopCommand begin="0" end="999"><LoopCommand begin="0" end="999">${count}</LoopCommand></LoopCommand>`;
    const run = start(`<Var name="spin" threshold="1"><VariableAnimation><AniFrame value="0" time="0"/><AniFrame value="9000" time="9000"/></VariableAnimation><Trigger>${loop}</Trigger></Var>`);
    const early = Number(run.view(500).vars.get('n'));
    expect(early).toBeGreaterThan(1000);
    expect(run.view(8000).vars.get('n')).toBe(early);
  });

  it('runs long loops and deep calls that do end', () => {
    const loops = woken(`<LoopCommand begin="1" end="150"><LoopCommand begin="1" end="150">${count}</LoopCommand></LoopCommand>`).view(100);
    expect([loops.vars.get('n'), said(loops, 'note')]).toEqual([22_500, []]);
    const calls = woken('<FunctionCommand target="f"/>', `<Function name="f">${count}<FunctionCommand target="f" condition="lt(#n,150)"/></Function>`).view(100);
    expect([calls.vars.get('n'), said(calls, 'note')]).toEqual([150, []]);
  });
});

describe('taps', () => {
  const flip = '<VariableCommand name="page" expression="1-#page"/>';

  it('runs a button’s commands when the finger lifts on it', () => {
    const run = start(button(flip));
    const inputs = tap(1000, 200, 150);
    expect(run.view(1030, inputs).vars.get('page')).toBeUndefined();
    expect(run.view(1100, inputs).vars.get('page')).toBe(1);
    expect(run.view(1100, tap(1000, 500, 150)).vars.get('page')).toBeUndefined();
  });

  it('cancels when the finger lifts somewhere else', () => {
    const run = start(`<Button x="0" y="0" w="100" h="100"><Triggers><Trigger action="up"><VariableCommand name="a" expression="1"/></Trigger><Trigger action="cancel"><VariableCommand name="b" expression="1"/></Trigger></Triggers></Button>`);
    const v = run.view(500, [touch(100, 'down', 50, 50), touch(200, 'up', 500, 500)]);
    expect([v.vars.get('a'), v.vars.get('b')]).toEqual([undefined, 1]);
  });

  it('knows a double tap from two slow taps', () => {
    const run = start(button('<VariableCommand name="n" expression="#n+1"/>', 'double'));
    expect(run.view(3000, [...tap(1000, 200, 150), ...tap(1200, 200, 150)]).vars.get('n')).toBe(1);
    expect(run.view(3000, [...tap(1000, 200, 150), ...tap(1900, 200, 150)]).vars.get('n')).toBeUndefined();
  });

  it('counts group positions and alignment, and skips what is hidden', () => {
    const at = (visibility: string) => start(`<Group x="500" y="1000" visibility="${visibility}">${button(flip, 'up', 'x="0" y="0" w="100" h="100" align="center" alignV="bottom"')}</Group>`);
    expect(at('1').view(500, tap(100, 460, 950)).vars.get('page')).toBe(1);
    expect(at('1').view(500, tap(100, 460, 1010)).vars.get('page')).toBeUndefined();
    expect(at('0').view(500, tap(100, 460, 950)).vars.get('page')).toBeUndefined();
  });

  it('shows the pressed look only while held', () => {
    const run = start('<Button name="b" x="0" y="0" w="100" h="100"><Normal/><Pressed/></Button>');
    const el = parseXml('<a/>')[0];
    expect(run.view(0).pressed(el, '')).toBe(false);
    const inputs = tap(100, 50, 50);
    expect(run.view(120, inputs).log.at(-1)?.text).toBe('Touches Button b');
  });

  it('says when a <Trigger> sits outside <Triggers>, where the phone ignores it', () => {
    const run = start('<Button name="b" x="0" y="0" w="100" h="100"><Trigger action="up"><VariableCommand name="a" expression="1"/></Trigger></Button>');
    const v = run.view(500, tap(100, 50, 50));
    expect(v.vars.get('a')).toBeUndefined();
    expect(said(v, 'note')).toHaveLength(1);
  });
});

describe('variables', () => {
  it('replaces a tapped value when the variable has a formula, and says so', () => {
    const run = (attrs: string) => start(`<Var name="page" expression="0" ${attrs}/>${button('<VariableCommand name="page" expression="1"/>')}`).view(500, tap(100, 200, 150));
    expect(run('').vars.get('page')).toBe(0);
    expect(said(run(''), 'note')[0]).toContain('const="true"');
    expect(run('const="true"').vars.get('page')).toBe(1);
    expect(said(run('const="true"'), 'note')).toEqual([]);
  });

  it('works out variables that read later ones', () => {
    expect(start('<Var name="a" expression="#b+1"/><Var name="b" expression="#c*2"/><Var name="c" expression="5"/>').view(0).vars.get('a')).toBe(11);
  });

  it('keeps a variable that builds on itself: the moment charging started', () => {
    const run = start('<Var name="since" expression="ifelse(eq(#battery_state,1)*eq(#since,0),#time,ifelse(eq(#battery_state,1),#since,0))"/>');
    const plug: RunInput[] = [{ at: 2000, kind: 'phone', set: { power: 1 } }];
    expect(run.view(1500, plug).vars.get('since')).toBe(0);
    const since = run.view(2100, plug).vars.get('since') as number;
    expect(since - NOW.getTime()).toBeGreaterThanOrEqual(2000);
    expect(since - NOW.getTime()).toBeLessThan(2040);
    expect(run.view(9000, plug).vars.get('since')).toBe(since);
  });

  it('knows arrays: a list of values, one item of it, and how many there are', () => {
    const run = start(`
      <Var name="box" type="number[]" values="60,36,max(100,#w)" const="true"/><Var name="w" expression="110"/>
      <Var name="day" type="string[]" values="'Mo,on','Tue'"/><Var name="marks" type="number[]" size="4"/>
      ${button('<VariableCommand name="marks" type="number[]" index="1+1" expression="7"/><VariableCommand name="box" type="number[]" values="1,2"/><VariableCommand name="day" type="string[]" index="0" expression="\'x\'"/>')}`);
    const get = (t: number, ...names: string[]) => names.map((n) => run.view(t, tap(500, 200, 150)).vars.get(n));
    expect(get(100, 'box[0]', 'box[2]', 'box.length', 'day[0]', 'day.length', 'marks.length')).toEqual([60, 110, 3, 'Mo,on', 2, 4]);
    expect(get(700, 'marks[2]', 'box[0]', 'box[1]', 'box.length', 'day[0]')).toEqual([7, 1, 2, 2, 'Mo,on']);
    expect(said(run.view(700, tap(500, 200, 150)), 'note')[0]).toContain('const="true"');
  });

  it('sets something off when a variable changes enough', () => {
    const run = start('<Var name="low" expression="lt(#battery_level,20)" threshold="1"><Trigger><VariableCommand name="warned" expression="#warned+1"/></Trigger></Var>');
    const inputs: RunInput[] = [
      { at: 1000, kind: 'phone', set: { battery: 40 } },
      { at: 2000, kind: 'phone', set: { battery: 15 } },
    ];
    expect(run.view(1900, inputs).vars.get('warned')).toBeUndefined();
    expect(run.view(2100, inputs).vars.get('warned')).toBe(1);
    expect(run.view(9000, inputs).vars.get('warned')).toBe(1);
  });

  it('keeps fixed values whatever the layout does', () => {
    const run = start(button('<VariableCommand name="page" expression="2"/>'), { fixed: { page: 1 } });
    expect(run.view(500, tap(100, 200, 150)).vars.get('page')).toBe(1);
  });

  it('starts on the page being edited, which taps may then leave', () => {
    const run = start(`<ExternalCommands><Trigger action="resume"><VariableCommand name="page" expression="0"/></Trigger></ExternalCommands>${button('<VariableCommand name="page" expression="2"/>')}`, { start: { page: 1 } });
    expect(run.view(50).vars.get('page')).toBe(1);
    expect(run.view(500, tap(100, 200, 150)).vars.get('page')).toBe(2);
  });
});

describe('commands', () => {
  it('waits for a delay, and checks delayCondition when the time comes', () => {
    const run = start(button('<VariableCommand name="a" expression="1" delay="500"/><VariableCommand name="b" expression="1" delay="500" delayCondition="#stop==0"/><VariableCommand name="stop" expression="1" delay="200"/>', 'down'));
    const inputs = tap(100, 200, 150);
    expect(run.view(590, inputs).vars.get('a')).toBeUndefined();
    expect(run.view(610, inputs).vars.get('a')).toBe(1);
    expect(run.view(610, inputs).vars.get('b')).toBeUndefined();
  });

  it('branches, loops and calls functions', () => {
    const run = start(`<Function name="add"><VariableCommand name="sum" expression="#sum+10"/></Function>${button(`<LoopCommand indexName="i" begin="1" end="4"><VariableCommand name="sum" expression="#sum+#i"/></LoopCommand>
      <IfCommand ifCondition="#sum}5"><Consequent><FunctionCommand target="add"/></Consequent><Alternate><VariableCommand name="sum" expression="0"/></Alternate></IfCommand>`)}`);
    expect(run.view(500, tap(100, 200, 150)).vars.get('sum')).toBe(20);
  });

  it('shows and hides pieces', () => {
    const run = start(`<Group name="card" visibility="false"/>${button('<Command target="card.visibility" value="toggle"/>')}`);
    const inputs = [...tap(100, 200, 150), ...tap(1100, 200, 150)];
    expect(said(run.view(5000, inputs), 'show')).toEqual(['card is shown', 'card is hidden']);
  });

  it('names what it cannot do', () => {
    expect(start(button('<FolmeCommand target="a" command="to"/>')).view(500, tap(100, 200, 150)).unsupported).toEqual(['FolmeCommand']);
  });
});

describe('animations', () => {
  const slide = (attrs: string, triggers = '') => `<Var name="x"><VariableAnimation name="xa" ${attrs}><AniFrame value="0" time="0"/><AniFrame value="100" time="1000"/>${triggers}</VariableAnimation></Var>`;

  it('repeats unless told not to', () => {
    expect(start(slide('')).view(1501).vars.get('x')).toBe(50);
    expect(start(slide('loop="false"')).view(1501).vars.get('x')).toBe(100);
  });

  it('waits with initPause until a command plays it, forwards or backwards', () => {
    const run = start(slide('loop="false" initPause="true"') + button('<AnimationCommand target="x" command="play(1000,0)"/>'));
    const inputs = tap(2000, 200, 150);
    expect(run.view(1900, inputs).vars.get('x')).toBe(0);
    expect(run.view(2060 + 250, inputs).vars.get('x')).toBe(75);
    expect(run.view(9000, inputs).vars.get('x')).toBe(0);
  });

  it('runs the end triggers, telling a full play from a partial one', () => {
    const end = '<Triggers><Trigger action="end" condition="#xa.current_frame==-1"><VariableCommand name="done" expression="#done+1"/></Trigger></Triggers>';
    const played = (command: string) => start(slide('loop="false" initPause="true"', end) + button(`<AnimationCommand target="x" command="${command}"/>`)).view(5000, tap(100, 200, 150)).vars.get('done');
    expect(played('play')).toBe(1);
    expect(played('play(0,500)')).toBeUndefined();
  });

  it('pauses and goes on where it stopped', () => {
    const run = start(slide('') + button('<AnimationCommand target="x" command="pause"/>') + button('<AnimationCommand target="x" command="resume"/>', 'up', 'x="0" y="1000" w="100" h="100"'));
    const inputs = [...tap(140, 200, 150), ...tap(440, 50, 1050)];
    expect(run.view(400, inputs).vars.get('x')).toBe(20);
    expect(run.view(600, inputs).vars.get('x')).toBe(30);
  });

  it('fixes frame values when it starts, so they do not follow the finger later', () => {
    const run = start(`<Var name="back"><VariableAnimation loop="false" initPause="true"><AniFrame value="#touch_y-#touch_begin_y" time="0"/><AniFrame value="0" time="100"/></VariableAnimation></Var>${button('<AnimationCommand target="back" command="play"/>', 'cancel', 'x="0" y="0" w="1080" h="2400"').replace('cancel', 'up')}`);
    const inputs = [touch(100, 'down', 500, 2000), touch(200, 'move', 500, 1800), touch(210, 'up', 500, 1800), touch(240, 'down', 500, 1000)];
    expect(run.view(260, inputs).vars.get('back')).toBe(-100);
  });

  it('bends time along the easing curve of the frame it leaves', () => {
    const run = start('<Var name="x"><VariableAnimation loop="false"><AniFrame value="0" time="0" easeType="CubicEaseOut"/><AniFrame value="100" time="1000"/></VariableAnimation></Var>');
    expect(run.view(500).vars.get('x')).toBeCloseTo(87.5);
    expect(easing('ElasticEaseOut(0.4,1)')!(0.3)).toBeCloseTo(easing('ElasticEaseOut', [1, 0.4])!(0.3));
    expect(easing('NoSuchEase')).toBeNull();
    for (const name of ['QuadEaseIn', 'BackEaseInOut', 'BounceEaseOut', 'ElasticEaseInOut', 'ExpoEaseIn']) {
      expect(easing(name)!(0)).toBeCloseTo(0);
      expect(easing(name)!(1)).toBeCloseTo(1);
    }
  });
});

describe('unlocking', () => {
  // As in a real theme: the start point is wherever the finger goes down, the end point follows it once it moved far enough.
  const free = '<Unlocker name="u"><StartPoint x="#touch_begin_x" y="#touch_begin_y" w="1" h="1"/><EndPoint x="ifelse(gt(-#u.move_y,250),#touch_x,-1)" y="ifelse(gt(-#u.move_y,250),#touch_y,-1)" w="1" h="1"/></Unlocker>';
  const railed = '<Unlocker name="u"><StartPoint x="0" y="0" w="1080" h="2400" easeType="Linear" easeTime="400"/><EndPoint x="0" y="-2400" w="1080" h="2000"><Path x="0" y="0" tolerance="2000"><Position x="0" y="0"/><Position x="0" y="-2400"/></Path></EndPoint></Unlocker>';

  it('needs a swipe that is long enough', () => {
    expect(start(free).view(1000, swipe(100, [500, 2000], [500, 1700])).unlocked).toBe(true);
    expect(start(free).view(1000, swipe(100, [500, 2000], [500, 1800])).unlocked).toBe(false);
    expect(start(free).view(1000, swipe(100, [500, 1700], [500, 2000])).unlocked).toBe(false);
  });

  it('follows a path and glides back when let go early', () => {
    const run = start(railed);
    const inputs = [touch(100, 'down', 500, 2000), touch(150, 'move', 700, 1800), touch(200, 'up', 700, 1800)];
    const moved = (t: number) => [run.view(t, inputs).vars.get('u.move_x'), run.view(t, inputs).vars.get('u.move_y')];
    expect(moved(160)).toEqual([0, -200]);
    expect(moved(300)).toEqual([0, -150]);
    expect(moved(700)).toEqual([0, 0]);
    expect(run.view(700, inputs).unlocked).toBe(false);
    expect(start(railed).view(1000, swipe(100, [500, 2300], [500, 200])).unlocked).toBe(true);
  });

  it('runs the pause commands, and the resume ones when locked again', () => {
    const run = start(`<ExternalCommands><Trigger action="pause"><VariableCommand name="paused" expression="#paused+1"/></Trigger><Trigger action="resume"><VariableCommand name="woken" expression="#woken+1"/></Trigger></ExternalCommands>${free}`);
    const inputs: RunInput[] = [...swipe(100, [500, 2000], [500, 1500]), { at: 1000, kind: 'lock' }, { at: 2000, kind: 'sleep' }, { at: 3000, kind: 'wake' }];
    const at = (t: number) => {
      const v = run.view(t, inputs);
      return [v.on, v.unlocked, v.vars.get('paused') ?? 0, v.vars.get('woken')];
    };
    expect(at(0)).toEqual([true, false, 0, 1]);
    expect(at(500)).toEqual([true, true, 1, 1]);
    expect(at(1500)).toEqual([true, false, 1, 2]);
    expect(at(2500)).toEqual([false, false, 2, 2]);
    expect(at(3500)).toEqual([true, false, 2, 3]);
  });
});

describe('the phone', () => {
  const REMOVE = 'com.miui.app.ExtraStatusBarManager.action_remove_keyguard_notification';
  const drop = (click: number) => `<IntentCommand action="${REMOVE}" broadcast="true"><Extra name="x.extra_notification_key" type="int" expression="@key[#_n]"/><Extra name="x.extra_notification_click" type="int" expression="${click}"/></IntentCommand>`;
  const cards = (click: number) => `<VariableBinders><ContentProviderBinder name="data" uri="content://keyguard.notification/notifications" columns="icon,title,content,time,key" countName="count">
      <Variable name="icon0" type="blob.bitmap" column="icon" row="0"/><Variable name="title" type="string[]" column="title"/><Variable name="key" type="string[]" column="key"/>
      <Trigger><VariableCommand name="refreshed" expression="#refreshed+1"/></Trigger></ContentProviderBinder></VariableBinders>
    <Array count="3" indexName="_n"><Button x="0" y="#_n*200" w="1080" h="180" visibility="#_n{#count"><Triggers><Trigger action="up">${drop(click)}</Trigger></Triggers></Button></Array>`;
  const two = { ...RESTING_PHONE, notices: NOTICES.slice(0, 2) };

  it('hands over notifications, and a tap on one takes it away', () => {
    const run = start(cards(0), { phone: two });
    expect([run.view(0).vars.get('count'), run.view(0).vars.get('title[1]')]).toEqual([2, NOTICES[1].title]);
    expect(run.view(0).bitmap('icon0')).toBe(`notice:${NOTICES[0].app}`);
    const inputs = tap(1000, 500, 250);
    const v = run.view(1200, inputs);
    expect(v.phone.notices).toEqual([NOTICES[0]]);
    expect([v.vars.get('count'), v.vars.get('title[1]'), v.vars.get('refreshed')]).toEqual([1, undefined, 2]);
    expect(v.unlocked).toBe(false);
    // The third card is not there to be touched.
    expect(run.view(1200, tap(1000, 500, 450)).phone.notices).toHaveLength(2);
    expect(start(cards(1), { phone: two }).view(1200, inputs).unlocked).toBe(true);
  });

  it('fills a <List>, tells which row was touched, and scrolls it', () => {
    const run = start(
      `<VariableBinders><ContentProviderBinder uri="content://keyguard.notification/notifications" countName="count"><List name="notes"/></ContentProviderBinder></VariableBinders>
      <List name="notes" x="0" y="1000" w="1080" maxHeight="400" data="icon:bitmap,title:string,key:int"><Item x="540" y="0" w="1000" h="200" align="center"><Button x="0" y="0" w="1000" h="200" alignChildren="true"><Triggers><Trigger action="up"><VariableCommand name="got" expression="#notes.key"/></Trigger></Triggers></Button></Item></List>`,
      { phone: { ...RESTING_PHONE, notices: NOTICES } },
    );
    expect(run.view(500, tap(100, 500, 1250)).vars.get('got')).toBe(NOTICES[1].key);
    const scrolled = [...swipe(100, [500, 1300], [500, 1100]), ...tap(1000, 500, 1250)];
    expect(run.view(500, scrolled).vars.get('got')).toBeUndefined();
    expect(run.view(1500, scrolled).vars.get('got')).toBe(NOTICES[2].key);
  });

  it('plays music: title, progress, and a layout’s own buttons', () => {
    const run = start('<MusicControl name="m" autoShow="true" x="0" y="0" w="1080" h="300"><Button name="music_play" x="0" y="0" w="100" h="100"/><Button name="music_pause" x="0" y="0" w="100" h="100"/><Button name="music_next" x="200" y="0" w="100" h="100"/><Triggers><Trigger action="state_play"><VariableCommand name="plays" expression="#plays+1"/></Trigger></Triggers></MusicControl>');
    const inputs: RunInput[] = [{ at: 1000, kind: 'phone', set: { music: 'playing' } }, ...tap(4000, 250, 50), ...tap(8000, 50, 50), ...tap(12_000, 50, 50)];
    const at = (t: number) => {
      const v = run.view(t, inputs);
      return [v.phone.music, v.phone.song, v.vars.get('m.music_state'), v.vars.get('m.music_position')];
    };
    expect(at(500)).toEqual(['off', 0, 0, 0]);
    expect(at(3500)).toEqual(['playing', 0, 1, 2000]);
    expect(at(6500)).toEqual(['playing', 1, 1, 2000]);
    expect(at(9000)).toEqual(['paused', 1, 0, 4000]);
    expect(at(14_200)).toEqual(['playing', 1, 1, 6000]);
    expect(run.view(14_200, inputs).vars.get('plays')).toBe(2);
  });

  it('gives a layout the weather, by the numbers the Weather app uses', () => {
    const run = start('<VariableBinders><ContentProviderBinder uri="content://weather/actualWeatherData/1" countName="has"><Variable name="type" type="int" column="weather_type"/><Variable name="high" type="string[]" column="tmphighs"/></ContentProviderBinder></VariableBinders>');
    const inputs: RunInput[] = [{ at: 1000, kind: 'phone', set: { weather: 'storm' } }];
    expect([run.view(500, inputs).vars.get('type'), run.view(1100, inputs).vars.get('type'), run.view(1100, inputs).vars.get('high[0]')]).toEqual([0, 7, '24']);
  });

  it('changes one of the theme’s own settings', () => {
    const run = start('<Var name="w" expression="ifelse(#big,200,100)"/>', { config: [['big', 0]] });
    const inputs: RunInput[] = [{ at: 1000, kind: 'setting', id: 'big', value: 1, text: 'Big clock is on' }];
    expect([500, 1500].map((t) => run.view(t, inputs).vars.get('w'))).toEqual([100, 200]);
    expect(said(run.view(1500, inputs), 'phone')).toEqual(['Big clock is on']);
  });

  it('moves the clock', () => {
    const run = start('<Var name="evening" expression="ge(#hour24,18)"/>');
    const inputs: RunInput[] = [{ at: 1000, kind: 'clock', minutes: 21 * 60 + 5 }];
    expect(run.view(900, inputs).vars.get('evening')).toBe(0);
    const v = run.view(1000, inputs);
    expect([v.vars.get('evening'), v.now.getHours(), v.now.getMinutes(), v.vars.get('minute')]).toEqual([1, 21, 5, 5]);
  });
});

describe('scrubbing', () => {
  const layout = `<Var name="n" expression="#n+1"/><Var name="spin"><VariableAnimation><AniFrame value="0" time="0"/><AniFrame value="360" time="7000"/></VariableAnimation></Var>
    ${button('<VariableCommand name="taps" expression="#taps+1"/><VariableCommand name="late" expression="#spin" delay="700"/>')}`;
  const inputs = [...tap(1500, 200, 150), ...tap(4200, 200, 150), ...tap(8300, 200, 150)];
  const state = (v: { vars: Map<string, unknown>; log: readonly unknown[] }) => [Object.fromEntries(v.vars), v.log];

  it('gives the same moment every time, forwards, backwards and from scratch', () => {
    const run = start(layout);
    const times = [0, 1540, 1600, 2300, 4999, 5000, 8400, 12_000];
    const ahead = times.map((t) => state(run.view(t, inputs)));
    const back = [...times].reverse().map((t) => state(run.view(t, inputs))).reverse();
    expect(back).toEqual(ahead);
    expect(times.map((t) => state(start(layout).view(t, inputs)))).toEqual(ahead);
    expect(run.view(12_000, inputs).vars.get('taps')).toBe(3);
  });

  it('takes a new input from where it happens', () => {
    const run = start(layout);
    run.view(12_000, inputs);
    const fewer = inputs.slice(0, 2);
    expect(run.view(12_000, fewer).vars.get('taps')).toBe(1);
    const other = [...fewer, ...tap(3000, 200, 150)];
    expect(state(run.view(9000, other))).toEqual(state(start(layout).view(9000, other)));
    expect(run.view(9000, other).vars.get('taps')).toBe(2);
  });
});
