// The system screens a theme colours: notification shade, control center,
// volume, launcher and the main apps, drawn from the theme's own colours and
// pictures. Positions and sizes are measured from HyperOS screenshots and
// written in dp on a phone 360 dp wide; the control center and the volume
// panel follow the theme's sizes (surfaceLayout.ts). Texts are samples.
import { createContext, useContext, type CSSProperties, type ReactNode } from 'react';
import {
  AlarmClock,
  ArrowLeft,
  Bell,
  Bluetooth,
  BellOff,
  Cast,
  ChevronDown,
  ChevronRight,
  Delete,
  Ellipsis,
  Flashlight,
  Grip,
  MapPin,
  Menu,
  Moon,
  Nfc,
  Phone,
  Plane,
  Play,
  RotateCw,
  Search,
  Send,
  Settings,
  SkipBack,
  SkipForward,
  Sun,
  UserRound,
  Volume2,
  Wifi,
  X,
  ArrowDownUp,
  RadioTower,
  BatteryCharging,
  type LucideIcon,
} from 'lucide-react';
import { resourceUrl } from '../../lib/api';
import { HOME_SCREEN, type KnownApp } from '../../lib/appCatalog';
import { contrast, cssColor, flatten } from '../../lib/colorTokens';
import { DIAL_TEXT, pictureGroups, pictureItem, type ArtLookup } from '../../lib/pictureCatalog';
import type { SizeName, Sizes } from '../../lib/sizeTokens';
import { CARD_TILES, controlLayout, DP, TOGGLE_TILES, volumeLayout } from '../../lib/surfaceLayout';
import { DIAL_KEYS, SLOTS, type ResolvedSlots, type SlotId, type SurfaceId, type TileId } from '../../lib/surfacePreview';
import type { FileInfo } from '../../lib/types';
import { StatusBar, ThemeBattery } from './PhoneMock';
import { AppArt, FileArt, ItemArt } from './pictureArt';
import { PictureFill, pictureSize, type PictureLookup } from './surfacePictures';

const SYSTEM_FONT = 'MiSans, "Mi Sans", Roboto, "Segoe UI", system-ui, sans-serif';

interface Pen {
  u: number;
  h: number;
  slots: ResolvedSlots;
  pictures: PictureLookup;
  picked: ReadonlySet<SlotId>;
  /** The picked picture of the catalogue, or `app:` and a package. */
  pickedPic: string | null;
  onPick?: Picker;
  sizes: Sizes;
  /** The theme's pictures of icons and apps. */
  art: ArtLookup;
  /** A tile shown in another state than the sample has it in. */
  posed: Pose | null;
}

/** What a click on the phone picks: a spot, a picture, or a picture standing on a spot. */
export interface Picked {
  spot: SlotId | null;
  tile?: TileId;
  pic?: string;
  /** The piece it lies on. */
  within?: SlotId | null;
}
export type Picker = (pick: Picked) => void;

export type TileState = 'On' | 'Off' | 'None' | 'Warn';
export interface Pose {
  tile: TileId;
  state: TileState;
}

/** The state a tile is in while one of its spots is edited. */
export function poseOf(spot: SlotId | null, tile: TileId | null): Pose | null {
  const state = tile && spot && /^cc(?:Card)?(On|Off|None|Warn|Data)/.exec(spot)?.[1];
  return state ? { tile, state: state === 'Data' ? 'On' : (state as TileState) } : null;
}
const PenContext = createContext<Pen | null>(null);
const usePen = () => useContext(PenContext)!;
/** The piece the ones inside it lie on. */
const Within = createContext<SlotId | null>(null);

/** Marks an element as painted by a spot, or as a picture: named on hover, clickable, outlined when picked. */
function useSpot(id: SlotId | null, tile?: TileId, pic?: string, title?: string) {
  const { picked, pickedPic, onPick } = usePen();
  const within = useContext(Within);
  const label = title ?? [id && SLOTS[id].label, pic && pictureItem(pic)?.label].filter(Boolean).join(': ');
  return {
    'data-spot': id ?? undefined,
    'data-pic': pic,
    className: `sf-spot ${onPick ? 'can-pick' : ''} ${(id && picked.has(id)) || (pic && pic === pickedPic) ? 'is-picked' : ''}`,
    title: label,
    onClick: onPick
      ? (e: { stopPropagation: () => void }) => {
          e.stopPropagation();
          onPick({ spot: id, tile, pic, within });
        }
      : undefined,
  };
}

/** A filled shape at x, y in dp: the theme's picture, or its colour. */
function Box({ id, x, y, w, h, r = 0, z, tile, children, style }: { id: SlotId; x: number; y: number; w: number; h: number; r?: number; z?: number; tile?: TileId; children?: ReactNode; style?: CSSProperties }) {
  const { u, slots, pictures } = usePen();
  const spot = useSpot(id, tile);
  const { picture, value } = slots[id];
  const drawn = picture && pictures(picture);
  return (
    <div {...spot} style={{ position: 'absolute', left: x * u, top: y * u, width: w * u, height: h * u, borderRadius: Math.min(r, w / 2, h / 2) * u, background: picture ? undefined : cssColor(value), zIndex: z, ...style }}>
      {picture && drawn && <PictureFill file={picture} picture={drawn} w={w * u} h={h * u} u={u} />}
      <Within.Provider value={id}>{children}</Within.Provider>
    </div>
  );
}

/** Text at x, y in dp; `y` is the middle of the first line. */
function Text({ id, x, y, size, weight = 400, w, align = 'left', tile, pic, children, style }: { id: SlotId; x: number; y: number; size: number; weight?: number; w?: number; align?: 'left' | 'center' | 'right'; tile?: TileId; pic?: string; children: ReactNode; style?: CSSProperties }) {
  const { u, slots } = usePen();
  const spot = useSpot(id, tile, pic);
  const shift = align === 'center' ? '-50%' : align === 'right' ? '-100%' : '0';
  return (
    <span
      {...spot}
      style={{
        position: 'absolute',
        left: x * u,
        top: (y - size * 0.66) * u,
        transform: `translateX(${shift})`,
        width: w === undefined ? undefined : w * u,
        fontSize: size * u,
        lineHeight: 1.32,
        fontWeight: weight,
        color: cssColor(slots[id].value),
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        textAlign: align,
        ...style,
      }}
    >
      {children}
    </span>
  );
}

/** An icon centred at x, y in dp. With `pic` it is one of the pictures a theme can replace: painted in the spot's colour when HyperOS does so. */
function Glyph({ id, icon: Shape, x, y, size, fill, stroke = 2, pic, which, tile, art = size * 1.25 }: { id: SlotId; icon: LucideIcon; x: number; y: number; size: number; fill?: boolean; stroke?: number; pic?: string; which?: number; tile?: TileId; /** Size of the theme's picture. */ art?: number }) {
  const { u, slots, art: look } = usePen();
  const spot = useSpot(id, tile, pic);
  const color = cssColor(slots[id].value);
  const item = pictureItem(pic);
  const version = item && which !== undefined ? item.versions[Math.min(which, item.versions.length - 1)] : undefined;
  const file = pic ? look.item(pic, true, version) : undefined;
  const side = file ? art : size;
  return (
    <span {...spot} style={{ position: 'absolute', left: (x - side / 2) * u, top: (y - side / 2) * u, width: side * u, height: side * u, display: 'block' }}>
      {file ? <FileArt file={file} tint={(version ?? item!.versions[0]).make === 'shape' ? color : undefined} /> : <Shape style={{ width: '100%', height: '100%', color, display: 'block' }} strokeWidth={stroke} fill={fill ? color : 'none'} />}
    </span>
  );
}

/** The icon of a tile, 30 dp large on the phone. */
const TileGlyph = ({ tile, on, ...rest }: { id: SlotId; tile: TileId; on: boolean; icon: LucideIcon; x: number; y: number }) => <Glyph {...rest} tile={tile} pic={`tile-${tile}`} which={on ? 0 : 1} size={30 * DP} art={30 * DP} />;

/** A picture that no colour of the theme paints, centred at x, y in dp: the theme's, or a stand-in for HyperOS's own. */
function Pic({ pic, x, y, w, h = w, light = false, ink, children }: { pic: string; x: number; y: number; w: number; h?: number; light?: boolean; ink?: string; children?: ReactNode }) {
  const { u, art } = usePen();
  const spot = useSpot(null, undefined, pic);
  const item = pictureItem(pic)!;
  return (
    <span {...spot} style={{ position: 'absolute', left: (x - w / 2) * u, top: (y - h / 2) * u, width: w * u, height: h * u, display: 'block' }}>
      {children ?? <ItemArt item={item} file={art.item(pic, light)} ink={ink ?? (light ? '#1b1c20' : '#ffffff')} />}
    </span>
  );
}

/** A theme picture at its own size, centred at x, y in dp. */
function Natural({ id, file, x, y, pic }: { id: SlotId; file: FileInfo; x: number; y: number; pic?: string }) {
  const { u, pictures } = usePen();
  const spot = useSpot(id, undefined, pic);
  const drawn = pictures(file);
  if (!drawn) return null;
  const [w, h] = pictureSize(file, drawn);
  return (
    <div {...spot} style={{ position: 'absolute', left: (x - w / 2) * u, top: (y - h / 2) * u, width: w * u, height: h * u }}>
      <PictureFill file={file} picture={drawn} w={w * u} h={h * u} u={u} />
    </div>
  );
}

/** The theme's picture of an icon, or HyperOS's own icon in the spot's colour. */
function Icon(props: { id: SlotId; icon: LucideIcon; x: number; y: number; size: number; fill?: boolean }) {
  const { picture } = usePen().slots[props.id];
  return picture ? <Natural id={props.id} file={picture} x={props.x} y={props.y} /> : <Glyph {...props} stroke={props.fill ? 0 : 2} />;
}

const appId = (app: KnownApp) => `app:${app.packages[0]}`;

function AppIcon({ app, x, y, size }: { app: KnownApp | undefined; x: number; y: number; size: number }) {
  const { u, art } = usePen();
  const file = app && art.app(app.packages);
  const spot = useSpot(null, undefined, app && appId(app), app && (file ? app.label : `${app.label}: the app's own icon`));
  if (!app) return null;
  return (
    <span {...spot} style={{ position: 'absolute', left: (x - size / 2) * u, top: (y - size / 2) * u, width: size * u, height: size * u, display: 'block' }}>
      <AppArt app={app} file={file} plate={art.item('icon-pattern')} />
    </span>
  );
}

function Wall({ file, blur, dim }: { file: FileInfo | undefined; blur: boolean; dim: number }) {
  const { u } = usePen();
  const spread = blur ? 40 * u : 0;
  return (
    <>
      {file ? (
        <img
          src={resourceUrl('main', file.path, file.rev)}
          alt=""
          draggable={false}
          style={{ position: 'absolute', left: -spread, top: -spread, width: `calc(100% + ${spread * 2}px)`, height: `calc(100% + ${spread * 2}px)`, objectFit: 'cover', filter: blur ? `blur(${18 * u}px)` : undefined }}
        />
      ) : (
        <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(160deg, #4b5263, #1d1f26)' }} />
      )}
      {dim > 0 && <div style={{ position: 'absolute', inset: 0, background: `rgba(0, 0, 0, ${dim})` }} />}
    </>
  );
}

// ---------- status bar ----------

/** The status bar as it looks on dark and on light, and every icon of it in large. */
function StatusScreen() {
  const { u, art } = usePen();
  const strip = (light: boolean, y: number) => {
    const ink = light ? '#1b1c20' : '#ffffff';
    const at = (x: number, pic: string, w = 18.3) => <Pic key={pic} pic={pic} x={x} y={19} w={w} h={18.3} light={light} ink={ink} />;
    const [frame, level] = [art.item('battery', light), art.item('battery-level', light)];
    return (
      <div style={{ position: 'absolute', left: 12 * u, top: y * u, width: 336 * u, height: 38 * u, borderRadius: 13 * u, background: light ? '#f7f7f9' : 'rgba(0, 0, 0, 0.62)' }}>
        <span style={{ position: 'absolute', left: 14 * u, top: 11.5 * u, fontSize: 11.5 * u, lineHeight: 1.3, color: ink, opacity: 0.75 }}>{light ? 'On light' : 'On dark'}</span>
        {['alarm', 'silent', 'location', 'bluetooth', 'hotspot'].map((pic, i) => at(118 + i * 21, pic))}
        {at(228, 'signal', 20)}
        {at(251, 'wifi')}
        <Pic pic="battery" x={280} y={19} w={27.6} h={18.3} light={light}>
          {frame ? <ThemeBattery frame={frame} level={level} height={18.3 * u} charge={0.82} color={ink} /> : <ItemArt item={pictureItem('battery-level')!} file={undefined} ink={ink} />}
        </Pic>
        <span style={{ position: 'absolute', right: 12 * u, top: 11 * u, fontSize: 12.5 * u, lineHeight: 1.3, color: ink }}>82%</span>
      </div>
    );
  };
  let y = 134;
  return (
    <>
      {strip(false, 44)}
      {strip(true, 86)}
      {pictureGroups('status').map(({ title, items }) => {
        const top = y;
        y += 21 + Math.ceil(items.length / 5) * 60;
        return (
          <span key={title}>
            <span style={{ position: 'absolute', left: 16 * u, top: top * u, fontSize: 11 * u, lineHeight: 1.3, color: 'rgba(255, 255, 255, 0.75)' }}>{title}</span>
            {items.map((item, i) => (
              <StatusCell key={item.id} id={item.id} x={12 + (i % 5) * 67.8} y={top + 18 + Math.floor(i / 5) * 60} />
            ))}
          </span>
        );
      })}
    </>
  );
}

function StatusCell({ id, x, y }: { id: string; x: number; y: number }) {
  const { u, art } = usePen();
  const spot = useSpot(null, undefined, id);
  const item = pictureItem(id)!;
  const wide = Math.min(1.7, item.size[0] / item.size[1]);
  return (
    <span {...spot} style={{ position: 'absolute', left: x * u, top: y * u, width: 64.8 * u, height: 56 * u, borderRadius: 11 * u, background: 'rgba(255, 255, 255, 0.09)' }}>
      <span style={{ position: 'absolute', left: (32.4 - 15 * Math.max(1, wide)) * u, top: 7 * u, width: 30 * Math.max(1, wide) * u, height: 30 * u }}>
        <ItemArt item={item} file={art.item(id)} />
      </span>
      <span style={{ position: 'absolute', left: 3 * u, right: 3 * u, bottom: 4 * u, fontSize: 8.6 * u, lineHeight: 1.3, textAlign: 'center', color: 'rgba(255, 255, 255, 0.85)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.label}</span>
    </span>
  );
}

// ---------- notification shade ----------

function Shade({ time, date, app }: { time: string; date: string; app: (label: string) => KnownApp | undefined }) {
  const { u } = usePen();
  const card = (y: number, h: number, children: ReactNode) => (
    <Box id="shadeCard" x={13} y={y} w={334} h={h} r={20}>
      {children}
    </Box>
  );
  const line = (y: number, who: string, what: string, w: number) => (
    <span style={{ position: 'absolute', left: 54 * u, top: (y - 14 * 0.66) * u, width: w * u, display: 'flex', gap: 7 * u }}>
      <Text id="shadeTitle" x={0} y={0} size={14} weight={500} style={{ position: 'static', transform: 'none', flex: 'none' }}>
        {who}
      </Text>
      <Text id="shadeText" x={0} y={0} size={14} style={{ position: 'static', transform: 'none', minWidth: 0 }}>
        {what}
      </Text>
    </span>
  );
  return (
    <>
      <Text id="shadeTime" x={26} y={68} size={46} weight={300}>
        {time}
      </Text>
      <Text id="shadeDate" x={26} y={100} size={13}>
        {date}
      </Text>
      <Text id="shadeWeather" x={334} y={100} size={13} align="right">
        21° Sunny
      </Text>
      {card(
        124,
        86,
        <>
          <AppIcon app={app('Messages')} x={28} y={43} size={26} />
          {line(18, 'Alex', 'See you at 7 then!', 268)}
          {line(43, 'Mum', 'Did you get home okay?', 268)}
          {line(68, 'Sam', 'Sent you the photos', 224)}
          <Box id="shadeMore" x={286} y={58} w={36} h={19} r={10}>
            <Text id="shadeMoreText" x={18} y={9.5} size={11} align="center" weight={500}>
              +6
            </Text>
          </Box>
        </>,
      )}
      {card(
        217,
        78,
        <>
          <AppIcon app={app('Security')} x={28} y={39} size={26} />
          <Text id="shadeTitle" x={54} y={19} size={14} weight={500}>
            Battery saver is on
          </Text>
          <Text id="shadeText" x={54} y={39} size={14}>
            Turns off when the
          </Text>
          <Text id="shadeText" x={54} y={58} size={14}>
            phone is 50% charged
          </Text>
          <Box id="shadeAction" x={252} y={22} w={70} h={34} r={17}>
            <Text id="shadeActionText" x={35} y={17} size={13} weight={500} align="center">
              Turn off
            </Text>
          </Box>
        </>,
      )}
      {card(
        302,
        78,
        <>
          <AppIcon app={app('Browser')} x={28} y={39} size={26} />
          <Text id="shadeTitle" x={54} y={19} size={14} weight={500}>
            Downloading
          </Text>
          <Text id="shadeText" x={54} y={39} size={14}>
            holiday.zip · 3 min left
          </Text>
          <Text id="shadeWhen" x={322} y={19} size={12} align="right">
            62%
          </Text>
          <Box id="shadeTrack" x={54} y={56} w={268} h={5} r={3}>
            <Box id="shadeProgress" x={0} y={0} w={166} h={5} r={3} />
          </Box>
        </>,
      )}
      {card(
        387,
        62,
        <>
          <AppIcon app={app('Calendar')} x={28} y={31} size={26} />
          <Text id="shadeTitle" x={54} y={20} size={14} weight={500}>
            Dinner with Alex
          </Text>
          <Text id="shadeText" x={54} y={42} size={14}>
            Today, 19:00 to 21:00
          </Text>
          <Text id="shadeWhen" x={300} y={20} size={12} align="right">
            18:30
          </Text>
          <Glyph id="shadeExpand" icon={ChevronDown} x={315} y={20} size={15} />
        </>,
      )}
      <Box id="shadeClear" x={154} y={474} w={52} h={52} r={26}>
        <ClearIcon id="shadeClearIcon" size={52} />
      </Box>
    </>
  );
}

/** The cross on a clear button: the theme's picture, or HyperOS's own. */
const ClearIcon = ({ id, size }: { id: 'shadeClearIcon' | 'recentsClearIcon'; size: number }) => <Glyph id={id} icon={X} pic="shade-clear" x={size / 2} y={size / 2} size={size * 0.42} art={size * 0.46} />;

// ---------- control center ----------

const ICON_SLOT = { On: 'ccOnIcon', Off: 'ccOffIcon', None: 'ccNoneIcon', Warn: 'ccOnIcon' } as const;
/** Tiles HyperOS gives an icon colour of their own while they are on. */
const ICON_ON: Partial<Record<TileId, SlotId>> = { data: 'ccDataIcon', mute: 'ccMuteIcon', power: 'ccSaverIcon' };
const STATE_TEXT = { On: 'On', Off: 'Off', None: 'Not available', Warn: 'On' };

function Control({ date }: { date: string }) {
  const { sizes, slots, posed } = usePen();
  const l = controlLayout(sizes);
  const text = (name: SizeName) => sizes[name] * DP;
  const stateOf = (tile: TileId, sample: TileState) => (posed?.tile === tile ? posed.state : sample);
  const iconOf = (tile: TileId, state: TileState) => (state === 'On' && ICON_ON[tile]) || ICON_SLOT[state];
  const card = (tile: TileId, sample: Exclude<TileState, 'Warn'>, icon: LucideIcon, title: string) => {
    const state = stateOf(tile, sample);
    const kind = state === 'Warn' ? 'On' : state;
    const r = l.cards[CARD_TILES.indexOf(tile)];
    const middle = r.h / 2;
    const [big, small] = [text('qs_card_item_title_text_size'), text('qs_card_item_sub_title_text_size')];
    return (
      <Box id={tile === 'data' && kind === 'On' ? 'ccCardData' : `ccCard${kind}`} tile={tile} {...r}>
        <TileGlyph id={iconOf(tile, kind)} tile={tile} on={kind === 'On'} icon={icon} x={l.cardIcon} y={middle} />
        <Text id={`ccCard${kind}Title`} tile={tile} x={l.cardText} y={middle - small * 0.68} size={big} weight={500}>
          {title}
        </Text>
        <Text id={`ccCard${kind}Text`} tile={tile} x={l.cardText} y={middle + big * 0.74} size={small}>
          {STATE_TEXT[kind]}
        </Text>
      </Box>
    );
  };
  const toggle = (tile: TileId, sample: TileState, icon: LucideIcon) => {
    const kind = stateOf(tile, sample);
    const r = l.toggles[TOGGLE_TILES.indexOf(tile)];
    return (
      <Box id={`cc${kind}`} tile={tile} {...r}>
        <TileGlyph id={iconOf(tile, kind)} tile={tile} on={kind === 'On' || kind === 'Warn'} icon={icon} x={r.w / 2} y={r.h / 2} />
      </Box>
    );
  };
  const slider = (i: number, level: number, icon: 'ccSliderSun' | 'ccSliderSound', glyph: LucideIcon) => {
    const r = l.sliders[i];
    return (
      <Box id="ccSlider" {...r} style={{ overflow: 'hidden' }}>
        <Box id="ccSliderFill" x={0} y={r.h * (1 - level)} w={r.w} h={r.h * level} r={slots.ccSliderFill.picture ? 0 : l.level} />
        <Glyph id={icon} icon={glyph} pic={icon === 'ccSliderSun' ? 'cc-sun' : 'cc-sound'} which={0} x={r.w / 2} y={r.h - 34 * DP} size={27} art={28 * DP} />
      </Box>
    );
  };
  const p = l.player;
  const button = p.h - 31 * DP;
  return (
    <>
      <Text id="ccCarrier" x={326} y={68} size={12} weight={500} align="right">
        Emergency calls only
      </Text>
      <Text id="ccDate" x={34} y={94} size={13} weight={500}>
        {date}
      </Text>
      <Pic pic="cc-edit" x={300} y={94} w={21} />
      <Pic pic="cc-settings" x={327} y={94} w={21} />
      {card('wifi', 'On', Wifi, 'Wi-Fi')}
      {card('data', 'On', ArrowDownUp, 'Mobile data')}
      {card('bluetooth', 'Off', Bluetooth, 'Bluetooth')}
      {card('hotspot', 'None', RadioTower, 'Hotspot')}
      <Box id="ccMedia" {...p}>
        <Glyph id="ccMediaTitle" icon={Cast} x={p.w - 21} y={21} size={18} />
        <Text id="ccMediaTitle" x={15 * DP + 2} y={56} size={text('media_player_title_text_size')} weight={500}>
          Night Drive
        </Text>
        <Text id="ccMediaArtist" x={15 * DP + 2} y={56 + text('media_player_title_text_size') * 0.7 + text('media_player_artist_text_size') * 0.85} size={text('media_player_artist_text_size')}>
          The Lamplighters
        </Text>
        <Glyph id="ccMediaTitle" icon={SkipBack} x={p.w * 0.2} y={button} size={19} fill />
        <Glyph id="ccMediaTitle" icon={Play} x={p.w / 2} y={button} size={24} fill />
        <Glyph id="ccMediaTitle" icon={SkipForward} x={p.w * 0.8} y={button} size={19} fill />
      </Box>
      {slider(0, 0.62, 'ccSliderSun', Sun)}
      {slider(1, 0.4, 'ccSliderSound', Volume2)}
      <Box id="ccEntry" {...l.entry}>
        <Text id="ccEntryText" x={l.entry.w / 2} y={l.entry.h / 2} size={text('external_entry_title_text_size')} align="center">
          Xiaomi Smart Hub
        </Text>
      </Box>
      {toggle('airplane', 'Off', Plane)}
      {toggle('mute', 'On', BellOff)}
      {toggle('flashlight', 'Off', Flashlight)}
      {toggle('location', 'Warn', MapPin)}
      {toggle('power', 'On', BatteryCharging)}
      {toggle('rotation', 'On', RotateCw)}
      {toggle('settings', 'Off', Settings)}
      {toggle('nfc', 'None', Nfc)}
      <Box id="ccEdit" {...l.edit}>
        <Text id="ccEditText" x={l.edit.w / 2} y={l.edit.h / 2} size={12} align="center">
          Edit
        </Text>
      </Box>
    </>
  );
}

// ---------- volume ----------

function Volume() {
  const l = volumeLayout(usePen().sizes);
  const bar = (i: number, level: number, icon: LucideIcon, pic: string, fill: 'volFill' | 'volMuted' = 'volFill') => {
    const r = l.bars[i];
    return (
      <Box id="volBar" {...r} style={{ overflow: 'hidden' }}>
        <Box id={fill} x={0} y={r.h * (1 - level)} w={r.w} h={r.h * level} />
        <Glyph id="volIcon" icon={icon} pic={pic} which={0} x={r.w / 2} y={r.h - 28 * DP} size={24} art={27} />
      </Box>
    );
  };
  const s = l.small;
  return (
    <>
      <Box id="volPanel" {...l.panel}>
        {bar(0, 0.7, Volume2, 'vol-media')}
        {bar(1, 0.5, Bell, 'vol-ring')}
        {bar(2, 0.3, AlarmClock, 'vol-alarm', 'volMuted')}
        <Box id="volButton" {...l.buttons[0]}>
          <Glyph id="volButtonIcon" icon={BellOff} pic="vol-silent" which={0} x={l.buttons[0].w / 2} y={l.buttons[0].h / 2} size={24} />
        </Box>
        <Box id="volButtonOff" {...l.buttons[1]}>
          <Glyph id="volButtonOffIcon" icon={Moon} pic="vol-dnd" which={1} x={l.buttons[1].w / 2} y={l.buttons[1].h / 2} size={24} />
        </Box>
        <Box id="volBar" {...l.timers[0]} />
        <Box id="volBar" {...l.timers[1]} />
      </Box>
      <Box id="volCollapsed" {...s} style={{ overflow: 'hidden' }}>
        <Box id="volFill" x={0} y={s.h * 0.38} w={s.w} h={s.h * 0.62} />
        <Glyph id="volExpand" icon={Ellipsis} pic="vol-more" which={0} x={s.w / 2} y={18} size={19} />
        <Glyph id="volIcon" icon={Volume2} pic="vol-media" which={1} x={s.w / 2} y={s.h - 26 * DP} size={24} />
      </Box>
      <Box id="volCollapsed" {...l.smallButtons[0]}>
        <Glyph id="volButtonOffIcon" icon={BellOff} pic="vol-silent" which={1} x={l.smallButtons[0].w / 2} y={l.smallButtons[0].h / 2} size={21} />
      </Box>
      <Box id="volCollapsed" {...l.smallButtons[1]}>
        <Glyph id="volButtonOffIcon" icon={Moon} pic="vol-dnd" which={1} x={l.smallButtons[1].w / 2} y={l.smallButtons[1].h / 2} size={21} />
      </Box>
    </>
  );
}

// ---------- launcher ----------

/** Spots that only show over a light wallpaper. */
const LIGHT_WALL = new Set<SlotId>(['homeLabelDark', 'homeSearchLight', 'homeShadowLight']);

function Home({ apps, light }: { apps: KnownApp[]; light: boolean }) {
  const { h, u, slots } = usePen();
  const cols = [53.6, 137.5, 222, 306.4];
  const label: SlotId = light ? 'homeLabelDark' : 'homeLabel';
  const shadow = slots[light ? 'homeShadowLight' : 'homeShadow'];
  const grid = apps.slice(4, 24);
  return (
    <>
      {grid.map((app, i) => {
        const x = cols[i % 4];
        const y = h - 222 - Math.floor((Math.min(grid.length, 20) - 1) / 4 - Math.floor(i / 4)) * 92;
        return (
          <span key={app.label}>
            <AppIcon app={app} x={x} y={y} size={54.7} />
            <Text id={label} x={x} y={y + 37.8} size={11.5} align="center" w={80} style={{ textShadow: `0 ${u}px ${3 * u}px ${cssColor(shadow.value)}` }}>
              {app.label}
            </Text>
          </span>
        );
      })}
      <Box id={light ? 'homeSearchLight' : 'homeSearch'} x={130} y={h - 145} w={100} h={30} r={15}>
        <Glyph id={label} icon={Search} pic="home-search" which={light ? 1 : 0} x={35} y={15} size={13} art={17} />
        <Text id={label} x={46} y={15} size={11.5}>
          Search
        </Text>
      </Box>
      {apps.slice(0, 4).map((app, i) => (
        <AppIcon key={app.label} app={app} x={cols[i]} y={h - 75} size={54.7} />
      ))}
      <Box id="homeBadge" x={cols[1] + 12} y={h - 106} w={20} h={20} r={10}>
        <Text id="homeBadgeText" x={10} y={10} size={11} weight={600} align="center">
          3
        </Text>
      </Box>
    </>
  );
}

function Recents({ apps, dark }: { apps: KnownApp[]; dark: boolean }) {
  const { u, h } = usePen();
  return (
    <>
      <Text id="recentsMemory" x={180} y={72} size={12} align="center">
        5.2 GB available | 12 GB
      </Text>
      {apps.slice(0, 4).map((app, i) => {
        const x = 16 + (i % 2) * 172;
        const y = 150 + Math.floor(i / 2) * 372;
        return (
          <span key={app.label}>
            <AppIcon app={app} x={x + 19} y={y - 20} size={22} />
            <Text id="recentsTitle" x={x + 36} y={y - 20} size={12}>
              {app.label}
            </Text>
            {i === 0 && <Pic pic="task-locked" x={x + 146} y={y - 20} w={12} h={14} />}
            <span style={{ position: 'absolute', left: x * u, top: y * u, width: 156 * u, height: 326 * u, borderRadius: 18 * u, background: dark ? '#1c1c1e' : '#f7f7f7' }}>
              {[0, 1, 2, 3, 4].map((n) => (
                <span key={n} style={{ position: 'absolute', left: 16 * u, top: (54 + n * 40) * u, width: (120 - ((n * 37) % 50)) * u, height: 8 * u, borderRadius: 4 * u, background: dark ? '#3a3a3e' : '#dedee2' }} />
              ))}
            </span>
          </span>
        );
      })}
      <Box id="recentsClear" x={157} y={h - 74} w={46} h={46} r={23} z={2}>
        <ClearIcon id="recentsClearIcon" size={46} />
      </Box>
    </>
  );
}

// ---------- apps ----------

function SettingsPage() {
  const { slots, u } = usePen();
  const toggle = (on: boolean, y: number) => (
    <Box id={on ? 'setSwitchOn' : 'setSwitchOff'} x={281} y={y - 12} w={42} h={24} r={12}>
      <span style={{ position: 'absolute', left: (on ? 21 : 3) * u, top: 3 * u, width: 18 * u, height: 18 * u, borderRadius: '50%', background: '#fff' }} />
    </Box>
  );
  const row = (y: number, pic: string, name: string, end?: string | boolean, note?: string, checked?: boolean) => (
    <>
      <Pic pic={pic} x={28} y={y} w={26} light />
      <Text id="setText" x={54} y={note ? y - 9 : y} size={15} weight={500}>
        {name}
      </Text>
      {note && (
        <Text id={checked ? 'setChecked' : 'setNote'} x={54} y={y + 10} size={12}>
          {note}
        </Text>
      )}
      {typeof end === 'boolean' ? (
        toggle(end, y)
      ) : (
        <>
          {end && (
            <Text id="setValue" x={308} y={y} size={13} align="right">
              {end}
            </Text>
          )}
          <Glyph id="setArrow" icon={ChevronRight} x={317} y={y} size={16} />
        </>
      )}
    </>
  );
  return (
    <>
      <Text id="setTitle" x={24} y={112} size={29}>
        Settings
      </Text>
      <Box id="setSearch" x={12} y={146} w={336} h={42} r={21}>
        <Glyph id="setHint" icon={Search} pic="bar-search" which={0} x={22} y={21} size={16} />
        <Text id="setHint" x={39} y={21} size={14.5}>
          Search settings
        </Text>
      </Box>
      <Box id="setCard" x={12} y={202} w={336} h={108} r={18}>
        {row(28, 'set-phone', 'About phone', 'HyperOS')}
        {row(80, 'set-update', 'System updates', '', 'Up to date')}
      </Box>
      <Text id="setGroup" x={28} y={332} size={12.5}>
        Connections
      </Text>
      <Box id="setCard" x={12} y={348} w={336} h={212} r={18}>
        {row(28, 'set-wifi', 'Wi-Fi', 'Home', 'Connected', true)}
        {row(80, 'set-bluetooth', 'Bluetooth', true)}
        {row(132, 'set-sim', 'Mobile networks', 'On')}
        {row(184, 'set-hotspot', 'Portable hotspot', false)}
      </Box>
      <Box id="setCard" x={12} y={574} w={336} h={160} r={18} style={slots.setCard.picture ? undefined : { overflow: 'hidden' }}>
        {row(28, 'set-home', 'Home screen')}
        {row(80, 'set-themes', 'Wallpaper', '', 'Pictures and styles')}
        {row(132, 'set-display', 'Display', 'Auto')}
      </Box>
    </>
  );
}

function PhonePage({ light }: { light: boolean }) {
  const { h, slots } = usePen();
  const pad = h - 465;
  const call = (y: number, name: ReactNode, note: string, pic: string, missed = false) => (
    <>
      <Pic pic={pic} x={30} y={y + 11} w={13} light={light} ink={missed ? '#ff3b30' : '#8c93b0'} />
      <Text id={missed ? 'telMissed' : 'telName'} x={24} y={y - 9} size={15} weight={500}>
        {name}
      </Text>
      <Text id="telNote" x={41} y={y + 11} size={12}>
        {note}
      </Text>
      <Text id="telNote" x={336} y={y} size={12} align="right">
        {missed ? '17:05' : '18:42'}
      </Text>
    </>
  );
  return (
    <>
      <Text id="telTitle" x={180} y={58} size={17} weight={500} align="center">
        Recents
      </Text>
      {call(118, 'Alex', 'Mobile · Outgoing', 'tel-out')}
      {call(172, 'Mum', 'Mobile · 2 missed calls', 'tel-missed', true)}
      {call(226, 'Sam', 'Home · Incoming', 'tel-in')}
      <Text id="telName" x={24} y={271} size={15} weight={500}>
        Jordan
      </Text>
      <Text id="telMatch" x={24} y={291} size={12}>
        010 555 0142
      </Text>
      <Box id="telPad" x={0} y={pad} w={360} h={392}>
        <Text id="telTyped" x={180} y={45} size={27} align="center">
          010
        </Text>
        <Icon id="telDelete" icon={Delete} x={312} y={45} size={20} />
        <Text id="telPlace" x={180} y={70} size={11.5} align="center">
          Beijing
        </Text>
        {DIAL_KEYS.map((key, i) => {
          const x = [74.5, 180, 285][i % 3];
          const y = 107.5 + Math.floor(i / 3) * 62.2;
          const file = slots.telKey.series?.[key];
          if (file) return <Natural key={key} id="telKey" pic={`key-${key}`} file={file} x={x} y={y} />;
          const [sign, letters] = DIAL_TEXT[key];
          return (
            <span key={key}>
              <Text id="telKey" pic={`key-${key}`} x={x} y={letters ? y - 2 : y} size={27} align="center">
                {sign}
              </Text>
              {letters && (
                <Text id="telLetters" x={x} y={y + 16} size={9.5} align="center">
                  {letters}
                </Text>
              )}
            </span>
          );
        })}
        <Icon id="telMenu" icon={Menu} x={74.5} y={355} size={20} />
        <Box id="telCall" x={152.5} y={328.5} w={55} h={55} r={27.5}>
          <Icon id="telCallIcon" icon={Phone} x={27.5} y={27.5} size={24} fill />
        </Box>
        <Icon id="telHide" icon={Grip} x={285} y={355} size={20} />
      </Box>
      <Box id="telTabs" x={0} y={h - 73} w={360} h={73}>
        <Glyph id="telTab" icon={Phone} pic="tel-tab-calls" which={0} x={91} y={19} size={19} art={24} fill stroke={0} />
        <Text id="telTab" x={91} y={38} size={10.5} weight={500} align="center">
          Recents
        </Text>
        <Glyph id="telTabOff" icon={UserRound} pic="tel-tab-contacts" which={1} x={268.5} y={19} size={19} art={24} fill />
        <Text id="telTabOff" x={268.5} y={38} size={10.5} align="center">
          Contacts
        </Text>
      </Box>
    </>
  );
}

const CHATS = [
  ['Alex', 'See you at 7 then!', '18:42'],
  ['Mum', 'Did you get home okay?', '17:05'],
  ['Sam', 'Sent you the photos', '14:20'],
  ['Jordan', 'Thanks, that works for me', 'Yesterday'],
  ['Taylor', 'Happy birthday!', 'Mon'],
  ['Robin', 'On my way', 'Sun'],
];

function MessagesPage() {
  const { h, u, art } = usePen();
  return (
    <>
      <Text id="smsTitle" x={24} y={107} size={30}>
        Messages
      </Text>
      <Box id="smsList" x={0} y={133} w={360} h={h - 133} />
      <Box id="smsSearch" x={21} y={135} w={318} h={40} r={20}>
        <Glyph id="smsHint" icon={Search} pic="bar-search" which={0} x={23} y={20} size={15} />
        <Text id="smsHint" x={40} y={20} size={14}>
          Search messages
        </Text>
      </Box>
      {CHATS.map(([name, text, time], i) => {
        const y = 224 + i * 70;
        return (
          <span key={name}>
            {i > 2 ? (
              <Pic pic="sms-face" x={44} y={y} w={44} light />
            ) : (
              <span style={{ position: 'absolute', left: 22 * u, top: (y - 22) * u, width: 44 * u, height: 44 * u, borderRadius: '50%', background: ['#9fb8e8', '#e8b79f', '#a9d3b0'][i], color: '#fff', display: 'grid', placeItems: 'center', fontSize: 17 * u }}>{name[0]}</span>
            )}
            <Text id="smsName" x={80} y={y - 10} size={15} weight={500}>
              {name}
            </Text>
            <Text id="smsText" x={80} y={y + 11} size={12.5}>
              {text}
            </Text>
            <Text id="smsText" x={338} y={y - 10} size={11} align="right">
              {time}
            </Text>
            {i < 2 && <Box id="smsUnread" x={329} y={y + 7} w={9} h={9} r={5} />}
          </span>
        );
      })}
      <Box id="smsNew" x={273} y={h - 105} w={59} h={59} r={29.5}>
        <Pic pic="sms-new" x={29.5} y={29.5} w={art.item('sms-new') ? 49.5 : 27} />
      </Box>
    </>
  );
}

function ChatPage({ light }: { light: boolean }) {
  const { h } = usePen();
  const bubble = (mine: boolean, y: number, w: number, lines: ReactNode[]) => (
    <Box id={mine ? 'chatOut' : 'chatIn'} x={mine ? 343 - w : 17} y={y} w={w} h={22 + lines.length * 20} r={20}>
      {lines.map((text, i) =>
        typeof text === 'string' ? (
          <Text key={i} id={mine ? 'chatOutText' : 'chatInText'} x={16} y={21 + i * 20} size={14}>
            {text}
          </Text>
        ) : (
          text
        ),
      )}
    </Box>
  );
  return (
    <>
      <Text id="chatName" x={52} y={71} size={17} weight={500}>
        Alex
      </Text>
      <Glyph id="chatName" icon={ArrowLeft} pic="bar-back" which={0} x={28} y={71} size={20} />
      <Text id="chatDate" x={180} y={128} size={11} align="center">
        Today 18:30
      </Text>
      {bubble(false, 154, 238, ['Hey! Are we still on for dinner', 'tonight?'])}
      {bubble(true, 230, 206, ['Booked a table for 7'])}
      {bubble(
        false,
        286,
        238,
        [
          'Perfect. Is this the place?',
          <Text key="link" id="chatLink" x={16} y={41} size={14}>
            maps.example/lamp-street
          </Text>,
        ],
      )}
      {bubble(true, 362, 118, ['That’s it'])}
      {bubble(false, 418, 152, ['See you at 7 then!'])}
      <Pic pic="chat-plus" x={30} y={h - 54} w={32} light={light} ink="#8c93b0" />
      <Box id="chatBox" x={54} y={h - 76} w={292} h={44} r={22}>
        <Text id="chatDate" x={18} y={22} size={14}>
          Text message
        </Text>
      </Box>
      <Box id="chatSend" x={306} y={h - 72} w={36} h={36} r={18}>
        <SendIcon />
      </Box>
    </>
  );
}

/** Themes draw the arrow into their send button. */
function SendIcon() {
  const { slots } = usePen();
  if (slots.chatSend.picture) return null;
  return (
    <span style={{ position: 'absolute', inset: '26%', color: '#fff', pointerEvents: 'none' }}>
      <Send style={{ width: '100%', height: '100%', display: 'block' }} fill="#fff" strokeWidth={0} />
    </span>
  );
}

const PAGES: Partial<Record<SurfaceId, SlotId>> = { settings: 'setPage', phone: 'telPage', messages: 'smsPage', chat: 'chatPage' };

export function SurfaceFrame({
  surface,
  dark,
  width,
  height,
  slots,
  pictures,
  wallpaper,
  lightWall,
  font,
  now,
  picked,
  pickedPic = null,
  onPick,
  onStatus,
  sizes,
  art,
  posed = null,
}: {
  surface: SurfaceId;
  /** Dark mode, for what the theme does not colour. */
  dark: boolean;
  width: number;
  height: number;
  slots: ResolvedSlots;
  pictures: PictureLookup;
  wallpaper: FileInfo | undefined;
  /** The wallpaper is light behind the icons. */
  lightWall: boolean;
  font?: string;
  now: Date;
  /** Spots to outline. */
  picked: ReadonlySet<SlotId>;
  pickedPic?: string | null;
  onPick?: Picker;
  /** A click on the status bar. */
  onStatus?: () => void;
  /** Sizes of the control center and the volume panel. */
  sizes: Sizes;
  art: ArtLookup;
  posed?: Pose | null;
}) {
  const u = width / 360;
  const h = height / u;
  const time = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  const date = now.toLocaleDateString('en', { weekday: 'short', month: 'short', day: 'numeric' });
  const app = (label: string) => HOME_SCREEN.find((a) => a.label === label);
  const page = PAGES[surface];
  const pageColor = page && (slots[page].picture ? pictures(slots[page].picture!)?.middle : slots[page].value);
  const onLight = pageColor ? contrast('#ff000000', flatten(pageColor, '#ffffffff')) > 7 : false;
  // A colour meant for light wallpapers shows on one, whatever the theme's wallpaper is.
  const pickedLight = [...picked].some((id) => LIGHT_WALL.has(id));
  const pickedDark = picked.has('homeLabel') || picked.has('homeSearch') || picked.has('homeShadow');
  const light = pickedLight || (lightWall && !pickedDark);
  const body = {
    status: () => <StatusScreen />,
    shade: () => <Shade time={time} date={date} app={app} />,
    control: () => <Control date={date} />,
    volume: () => <Volume />,
    home: () => <Home apps={HOME_SCREEN} light={light} />,
    recents: () => <Recents apps={HOME_SCREEN} dark={dark} />,
    settings: () => <SettingsPage />,
    phone: () => <PhonePage light={onLight} />,
    messages: () => <MessagesPage />,
    chat: () => <ChatPage light={onLight} />,
  }[surface];
  const homeSwap = surface === 'home' && light !== lightWall;
  const statusDark = page ? onLight : surface === 'home' && light;
  return (
    <PenContext.Provider value={{ u, h, slots, pictures, picked, pickedPic, onPick, sizes, art, posed }}>
      <div className="sf" data-spot="wall" data-mode={dark ? 'night' : 'light'} style={{ position: 'absolute', inset: 0, overflow: 'hidden', fontFamily: font ? `${font}, ${SYSTEM_FONT}` : SYSTEM_FONT }}>
        {page ? (
          <Box id={page} x={0} y={0} w={360} h={h} />
        ) : homeSwap ? (
          <div style={{ position: 'absolute', inset: 0, background: light ? 'linear-gradient(170deg, #f4f1ec, #dfe3ea)' : 'linear-gradient(170deg, #3a4152, #15171d)' }} />
        ) : (
          <Wall file={wallpaper} blur={surface !== 'home' && surface !== 'volume'} dim={surface === 'home' ? 0 : surface === 'volume' ? 0.12 : 0.42} />
        )}
        {surface !== 'shade' && surface !== 'control' && <StatusBar w={width} left={time} font={font} dark={statusDark} night={dark} onClick={surface === 'status' ? undefined : onStatus} />}
        {body()}
        <div style={{ position: 'absolute', left: '34.5%', width: '31%', bottom: 6 * u, height: 4 * u, borderRadius: 4 * u, background: statusDark ? 'rgba(0,0,0,0.75)' : 'rgba(255,255,255,0.85)', pointerEvents: 'none', zIndex: 3 }} />
      </div>
    </PenContext.Provider>
  );
}

/** How much the system screens darken the wallpaper behind them (42%, as in `Wall` above). */
export const WALL_DIM = '#6b000000';
