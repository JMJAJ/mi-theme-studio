// Lock screens and home screen clocks to start from, for a theme that has none
// yet: complete layouts made of the same pieces the Add menu has, so every part
// can be moved, restyled or taken out afterwards.
import { insertBlock, LOCK_BLOCKS, BASIC_BLOCKS, type LockBlock } from './mamlBlocks';
import { RECIPES } from './mamlRecipes';

export interface LockStarter {
  id: string;
  label: string;
  hint: string;
  xml: string;
}

/** The wallpaper and a swipe up that unlocks: what every lock screen needs. */
export const BLANK_LOCK = `<?xml version="1.0" encoding="utf-8"?>
<Lockscreen version="1" frameRate="60" displayDesktop="false" screenWidth="1080">
    <Wallpaper/>
    <!-- Swipe up anywhere to unlock -->
    <Unlocker name="unlocker">
        <StartPoint x="#touch_begin_x" y="#touch_begin_y" w="1" h="1"/>
        <EndPoint x="ifelse(gt(-#unlocker.move_y,250),#touch_x,-1)" y="ifelse(gt(-#unlocker.move_y,250),#touch_y,-1)" w="1" h="1"/>
    </Unlocker>
</Lockscreen>
`;

const known = (id: string) => [...BASIC_BLOCKS, ...LOCK_BLOCKS].find((b) => b.id === id)!;
const recipe = (id: string, params: Record<string, string | number | boolean> = {}) => {
  const r = RECIPES.find((x) => x.id === id)!;
  return r.block({ ...r.defaults, ...params });
};
/** A piece drawn from its own XML; `{x}` `{y}` are its top left corner. */
const own = (id: string, w: number, h: number, body: string): LockBlock => ({ id, label: id, hint: '', w, h, body: (n) => body.replace(/\{n\}/g, n) });

const time = (size: number, format = "ifelse(#time_format,'HH:mm','h:mm')", extra = '') => `<DateTime name="{n}" x="{x}" y="{y}" size="${size}" color="#ffffffff" formatExp="${format}"${extra}/>`;
const date = (size: number, format: string, extra = '') => `<DateTime name="{n}" x="{x}" y="{y}" size="${size}" color="#e6ffffff" format="${format}"${extra}/>`;
const swipe = own('hint', 480, 40, `<Text name="{n}" x="{cx}" y="{y}" align="center" size="34" color="#ccffffff" text="Swipe up to unlock"/>`);

function build(pieces: [LockBlock, number, number?][], blank = BLANK_LOCK): string {
  let text = blank;
  for (const [block, y, x] of pieces) text = insertBlock(text, block, 0, 1080, y, x)?.text ?? text;
  return text;
}

export const LOCK_STARTERS: LockStarter[] = [
  {
    id: 'big',
    label: 'Big clock',
    hint: 'The time in the middle, date above, weather below',
    xml: build([
      [known('date'), 300],
      [own('clock', 900, 300, time(270).replace('x="{x}"', 'x="{cx}" align="center"')), 370],
      [recipe('wline'), 720],
      [swipe, 2230],
    ]),
  },
  {
    id: 'side',
    label: 'Stacked clock',
    hint: 'Hours over minutes on the left, for a picture on the right',
    xml: build([
      [own('hours', 420, 340, time(330, "ifelse(#time_format,'HH','hh')", ' bold="true"')), 260, 90],
      [own('minutes', 420, 340, time(330, "'mm'")), 570, 90],
      [own('date', 480, 60, date(50, 'EEEE, MMMM d')), 960, 100],
      [recipe('bbar'), 2160],
    ]),
  },
  {
    id: 'cards',
    label: 'Cards',
    hint: 'Clock with weather, steps and battery on cards',
    xml: build([
      [own('clock', 700, 220, time(200, undefined, ' bold="true"')), 260, 90],
      [own('date', 640, 60, date(48, 'EEEE, MMMM d')), 510, 98],
      [known('weather'), 660, 90],
      [known('steps'), 660, 550],
      [known('battery'), 1000, 120],
      [known('charging'), 1240],
    ]),
  },
  {
    id: 'round',
    label: 'Round clock',
    hint: 'A clock face with turning hands',
    xml: build([
      [recipe('analog', { size: 560 }), 340],
      [known('date'), 980],
      [recipe('wline'), 1070],
      [swipe, 2230],
    ]),
  },
  {
    id: 'corner',
    label: 'In the corner',
    hint: 'Small and low, so the wallpaper does the talking',
    xml: build([
      [own('clock', 420, 150, time(130)), 1930, 90],
      [own('date', 480, 50, date(42, 'EEE, MMM d')), 2100, 98],
      [own('battery', 200, 50, `<Text name="{n}" x="980" y="{y}" align="right" size="42" color="#e6ffffff" format="%d%%" paras="#battery_level"/>`), 2100],
    ]),
  },
  { id: 'blank', label: 'Just the wallpaper', hint: 'Empty, with a swipe up to unlock. Build your own on it', xml: BLANK_LOCK },
];

/** An empty 4x2 clock widget; a tap on it opens the Clock app. */
export const BLANK_WIDGET = `<?xml version="1.0" encoding="utf-8"?>
<Clock version="2" frameRate="30" type="awesome" useVariableUpdater="Battery,DateTime.Minute" screenWidth="1080" resDensity="480" scaleByDensity="false">
    <!-- A tap opens the Clock app -->
    <Button name="open_clock" x="0" y="0" w="1080" h="550">
        <Triggers>
            <Trigger action="up">
                <IntentCommand action="android.intent.action.MAIN" package="com.android.deskclock" class="com.android.deskclock.DeskClockTabActivity"/>
            </Trigger>
        </Triggers>
    </Button>
</Clock>
`;

const panel = (w: number, h: number) => own('panel', w, h, `<Rectangle name="{n}" x="{x}" y="{y}" w="${w}" h="${h}" cornerRadius="56" fillColor="#33ffffff"/>`);

/** Home screen clocks, 1080 wide and about 550 high. */
export const WIDGET_STARTERS: LockStarter[] = [
  {
    id: 'big',
    label: 'Big time',
    hint: 'The time in the middle with the date below',
    xml: build(
      [
        [own('clock', 900, 240, time(210).replace('x="{x}"', 'x="{cx}" align="center"')), 105],
        [own('date', 900, 60, date(46, 'EEEE, MMMM d').replace('x="{x}"', 'x="{cx}" align="center"')), 365],
      ],
      BLANK_WIDGET,
    ),
  },
  {
    id: 'side',
    label: 'Time and day',
    hint: 'Time on the left, the day beside it',
    xml: build(
      [
        [own('clock', 560, 220, time(180, undefined, ' bold="true"')), 155, 90],
        [own('bar', 6, 170, '<Rectangle name="{n}" x="{x}" y="{y}" w="6" h="170" cornerRadius="3" fillColor="#80ffffff"/>'), 185, 640],
        [own('day', 340, 70, date(58, 'EEEE')), 190, 690],
        [own('date', 340, 60, date(44, 'MMMM d')), 285, 690],
      ],
      BLANK_WIDGET,
    ),
  },
  {
    id: 'card',
    label: 'Card',
    hint: 'Time, date and battery on a see-through card',
    xml: build(
      [
        [panel(960, 380), 85],
        [own('clock', 560, 200, time(170)), 125, 120],
        [own('date', 560, 60, date(44, 'EEEE, MMMM d')), 355, 126],
        [own('battery', 240, 60, `<Text name="{n}" x="960" y="{y}" align="right" size="56" color="#ffffffff" format="%d%%" paras="#battery_level"/>`), 165],
      ],
      BLANK_WIDGET,
    ),
  },
  {
    id: 'round',
    label: 'Round clock',
    hint: 'A clock face with hands, the date beside it',
    xml: build(
      [
        [recipe('analog', { size: 400, seconds: false }), 75, 90],
        [own('day', 460, 80, date(70, 'EEEE')), 185, 560],
        [own('date', 460, 60, date(48, 'MMMM d')), 295, 560],
      ],
      BLANK_WIDGET,
    ),
  },
  { id: 'blank', label: 'Empty', hint: 'Nothing on it yet. Add text, a clock and your own pictures', xml: BLANK_WIDGET },
];
