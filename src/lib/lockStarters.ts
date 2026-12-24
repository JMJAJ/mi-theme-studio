// Lock screens, home screen clocks and always-on displays to start from, for a
// theme that has none yet: complete layouts made of the same pieces the Add menu has, so every part
// can be moved, restyled or taken out afterwards.
import { insertBlock, LOCK_BLOCKS, BASIC_BLOCKS, NOTICES_BLOCK, type LockBlock } from './mamlBlocks';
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

/** Rows of the home screen a clock is high; it is always four columns wide. */
export type ClockRows = 2 | 3;
const CLOCK_HEIGHT: Record<ClockRows, number> = { 2: 550, 3: 826 };

/** An empty clock widget; a tap on it opens the Clock app. */
export const blankWidget = (rows: ClockRows = 2) => `<?xml version="1.0" encoding="utf-8"?>
<Clock version="2" frameRate="30" type="awesome" useVariableUpdater="Battery,DateTime.Minute" screenWidth="1080" resDensity="480" scaleByDensity="false">
    <!-- A tap opens the Clock app -->
    <Button name="open_clock" x="0" y="0" w="1080" h="${CLOCK_HEIGHT[rows]}">
        <Triggers>
            <Trigger action="up">
                <IntentCommand action="android.intent.action.MAIN" package="com.android.deskclock" class="com.android.deskclock.DeskClockTabActivity"/>
            </Trigger>
        </Triggers>
    </Button>
</Clock>
`;

const panel = (w: number, h: number) => own('panel', w, h, `<Rectangle name="{n}" x="{x}" y="{y}" w="${w}" h="${h}" cornerRadius="56" fillColor="#33ffffff"/>`);

const middle = (piece: string) => piece.replace('x="{x}"', 'x="{cx}" align="center"');

/** Home screen clocks, 1080 wide and two or three rows of about 275 high. */
export function widgetStarters(rows: ClockRows = 2): LockStarter[] {
  const tall = rows === 3;
  const make = (pieces: [LockBlock, number, number?][]) => build(pieces, blankWidget(rows));
  const battery = (x: number, size: number) => own('battery', 240, 60, `<Text name="{n}" x="${x}" y="{y}" align="right" size="${size}" color="#ffffffff" format="%d%%" paras="#battery_level"/>`);
  return [
    {
      id: 'big',
      label: 'Big time',
      hint: tall ? 'The time in the middle, the date and the weather below' : 'The time in the middle with the date below',
      xml: make(
        tall
          ? [
              [own('clock', 1000, 330, middle(time(290))), 130],
              [own('date', 900, 70, middle(date(52, 'EEEE, MMMM d'))), 490],
              [recipe('wline'), 600],
            ]
          : [
              [own('clock', 900, 240, middle(time(210))), 105],
              [own('date', 900, 60, middle(date(46, 'EEEE, MMMM d'))), 365],
            ],
      ),
    },
    {
      id: 'side',
      label: tall ? 'Stacked' : 'Time and day',
      hint: tall ? 'Hours over minutes, the day beside them' : 'Time on the left, the day beside it',
      xml: make(
        tall
          ? [
              [own('hours', 420, 310, time(290, "ifelse(#time_format,'HH','hh')", ' bold="true"')), 90, 90],
              [own('minutes', 420, 310, time(290, "'mm'")), 390, 90],
              [own('day', 480, 80, date(70, 'EEEE')), 440, 540],
              [own('date', 480, 70, date(52, 'MMMM d')), 540, 540],
              [recipe('bbar', { width: 420 }), 650, 540],
            ]
          : [
              [own('clock', 560, 220, time(180, undefined, ' bold="true"')), 155, 90],
              [own('bar', 6, 170, '<Rectangle name="{n}" x="{x}" y="{y}" w="6" h="170" cornerRadius="3" fillColor="#80ffffff"/>'), 185, 640],
              [own('day', 340, 70, date(58, 'EEEE')), 190, 690],
              [own('date', 340, 60, date(44, 'MMMM d')), 285, 690],
            ],
      ),
    },
    {
      id: 'card',
      label: 'Card',
      hint: tall ? 'Time and date on a see-through card, battery and steps below' : 'Time, date and battery on a see-through card',
      xml: make(
        tall
          ? [
              [panel(960, 380), 60],
              [own('clock', 560, 200, time(170)), 100, 120],
              [own('date', 560, 60, date(44, 'EEEE, MMMM d')), 330, 126],
              [known('battery'), 470],
            ]
          : [
              [panel(960, 380), 85],
              [own('clock', 560, 200, time(170)), 125, 120],
              [own('date', 560, 60, date(44, 'EEEE, MMMM d')), 355, 126],
              [battery(960, 56), 165],
            ],
      ),
    },
    {
      id: 'round',
      label: 'Round clock',
      hint: 'A clock face with hands, the date beside it',
      xml: make(
        tall
          ? [
              [recipe('analog', { size: 560, seconds: false }), 133, 70],
              [own('day', 380, 80, date(66, 'EEEE')), 330, 680],
              [own('date', 380, 60, date(48, 'MMMM d')), 430, 680],
            ]
          : [
              [recipe('analog', { size: 400, seconds: false }), 75, 90],
              [own('day', 460, 80, date(70, 'EEEE')), 185, 560],
              [own('date', 460, 60, date(48, 'MMMM d')), 295, 560],
            ],
      ),
    },
    { id: 'blank', label: 'Empty', hint: 'Nothing on it yet. Add text, a clock and your own pictures', xml: blankWidget(rows) },
  ];
}
export const WIDGET_STARTERS = widgetStarters();

/** A black always-on display with nothing on it. */
export const BLANK_AOD = `<?xml version="1.0" encoding="utf-8"?>
<Aod version="1" frameRate="30" screenWidth="1080">
</Aod>
`;

/** Its switches on the phone and how they start. The layout reads battery_enable and notification_enable. */
export const AOD_DESCRIPTION = `<?xml version='1.0' encoding='utf-8' standalone='yes' ?>
<MIUI_Theme_Values>
    <theme_type>maml_style</theme_type>
    <!-- Switches people get for it on the phone: 1 shows the switch, 0 leaves it out -->
    <support_battery>1</support_battery>
    <support_notification>1</support_notification>
    <support_lunar_calendar>0</support_lunar_calendar>
    <!-- What they are until someone changes them -->
    <battery_enable>1</battery_enable>
    <notification_enable>1</notification_enable>
    <lunar_calendar_enable>0</lunar_calendar_enable>
</MIUI_Theme_Values>
`;

/** Battery level, for as long as its switch is on. */
const level = (x: string, align: string) =>
  own('battery', 400, 50, `<Text name="{n}" x="${x}" y="{y}"${align} size="38" color="#b3ffffff" textExp="ifelse(eq(#battery_state,1)+eq(#battery_state,3),'Charging · ','')+#battery_level+'%'" visibility="#battery_enable"/>`);

/** Always-on displays: thin, dim and mostly black, since they are on all day. */
export const AOD_STARTERS: LockStarter[] = [
  {
    id: 'plain',
    label: 'Clock',
    hint: 'Time and date in the upper half, icons of new notifications below',
    xml: build(
      [
        [own('clock', 900, 240, middle(time(200))), 620],
        [own('date', 900, 60, middle(date(44, 'EEEE, MMMM d'))), 860],
        [NOTICES_BLOCK, 990],
        [level('{cx}', ' align="center"'), 2180],
      ],
      BLANK_AOD,
    ),
  },
  {
    id: 'stack',
    label: 'Stacked numbers',
    hint: 'Large hours over minutes, easy to read from across the room',
    xml: build(
      [
        [own('hours', 900, 380, middle(time(360, "ifelse(#time_format,'HH','hh')"))), 520],
        [own('minutes', 900, 380, middle(time(360, "'mm'")).replace('#ffffffff', '#80ffffff')), 870],
        [own('date', 900, 60, middle(date(44, 'EEE, MMM d'))), 1310],
        [NOTICES_BLOCK, 1440],
        [level('{cx}', ' align="center"'), 2180],
      ],
      BLANK_AOD,
    ),
  },
  {
    id: 'round',
    label: 'Round clock',
    hint: 'A thin clock face with hands',
    xml: build(
      [
        [own('ring', 640, 640, '<Circle name="{n}" x="{cx}" y="{cy}" r="320" strokeColor="#4dffffff" weight="4"/>'), 560],
        [recipe('analog', { size: 600, seconds: false, face: false }), 580],
        [own('date', 900, 60, middle(date(44, 'EEEE, MMMM d'))), 1290],
        [NOTICES_BLOCK, 1420],
        [level('{cx}', ' align="center"'), 2180],
      ],
      BLANK_AOD,
    ),
  },
  {
    id: 'corner',
    label: 'In the corner',
    hint: 'Small, at the top left',
    xml: build(
      [
        [own('clock', 420, 150, time(130)), 260, 90],
        [own('date', 640, 50, date(42, 'EEEE, MMMM d')), 420, 98],
        [level('98', ''), 490],
        [NOTICES_BLOCK, 2100],
      ],
      BLANK_AOD,
    ),
  },
  { id: 'blank', label: 'Only black', hint: 'Nothing on it yet. Add a clock and your own pictures', xml: BLANK_AOD },
];
