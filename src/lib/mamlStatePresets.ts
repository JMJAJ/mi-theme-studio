// What a phone can be doing while a lock screen is tried out: battery, music,
// notifications, weather. Everything here is made up and works offline; the
// numbers follow what the phone reports (battery_state, the Weather app's
// condition numbers), so a layout reacts to them as it would there.
import { SAMPLE_COLUMNS } from './sampleData';

export interface Notice {
  key: number;
  app: string;
  title: string;
  content: string;
  time: string;
}

export type MusicState = 'off' | 'paused' | 'playing';

export interface PhoneState {
  /** battery_level, 0-100. */
  battery: number;
  /** battery_state: 0 normal, 1 charging, 2 low, 3 full. */
  power: number;
  music: MusicState;
  /** Which of SONGS. */
  song: number;
  notices: readonly Notice[];
  /** One of WEATHERS, or null for the columns the preview was given (live or sample weather). */
  weather: string | null;
  sms: number;
  calls: number;
}

export const POWER = ['On battery', 'Charging', 'Battery low', 'Fully charged'] as const;

export const SONGS = [
  { title: 'Paper Boats', artist: 'Harbour Lane', album: 'Low Tide', length: 214_000 },
  { title: 'Night Bus Home', artist: 'Mira Falk', album: 'Streetlights', length: 187_000 },
  { title: 'Slow Orbit', artist: 'The Quiet Engine', album: 'Perigee', length: 253_000 },
] as const;

/** Newest first, as the phone lists them. */
export const NOTICES: readonly Notice[] = [
  { key: 1, app: 'com.android.mms', title: 'Mia', content: 'Are we still on for tonight?', time: '14:02' },
  { key: 2, app: 'com.android.calendar', title: 'Dentist', content: 'Tomorrow, 9:30', time: '13:45' },
  { key: 3, app: 'com.android.email', title: 'Library', content: 'Your book is ready to pick up', time: '12:10' },
  { key: 4, app: 'com.miui.weather2', title: 'Weather', content: 'Rain from about 18:00', time: '11:30' },
  { key: 5, app: 'com.android.deskclock', title: 'Timer', content: 'The tea is ready', time: '10:58' },
];

export interface Weather {
  id: string;
  label: string;
  /** The Weather app's condition number (weather_type). */
  type: number;
  temp: number;
  high: number;
  low: number;
  humidity: number;
  wind: number;
}

// The Weather app's numbers, as real lock screens read them: 0 clear, 1 cloudy,
// 2 overcast, 3 fog, 4-6 and 8-11 rain, 7 thunderstorm, 12 sleet, 13-17 snow,
// 18-21 and 23 dust, 22 hail, 24 haze.
export const WEATHERS: readonly Weather[] = [
  { id: 'clear', label: 'Clear', type: 0, temp: 24, high: 27, low: 15, humidity: 40, wind: 2 },
  { id: 'cloudy', label: 'Cloudy', type: 1, temp: 19, high: 22, low: 13, humidity: 55, wind: 3 },
  { id: 'overcast', label: 'Overcast', type: 2, temp: 16, high: 18, low: 11, humidity: 66, wind: 3 },
  { id: 'fog', label: 'Fog', type: 3, temp: 9, high: 13, low: 6, humidity: 95, wind: 1 },
  { id: 'rain', label: 'Light rain', type: 8, temp: 14, high: 16, low: 10, humidity: 84, wind: 4 },
  { id: 'downpour', label: 'Heavy rain', type: 5, temp: 13, high: 15, low: 10, humidity: 93, wind: 6 },
  { id: 'storm', label: 'Thunderstorm', type: 7, temp: 18, high: 24, low: 16, humidity: 90, wind: 7 },
  { id: 'snow', label: 'Snow', type: 14, temp: -2, high: 0, low: -6, humidity: 80, wind: 3 },
  { id: 'hail', label: 'Hail', type: 22, temp: 6, high: 9, low: 3, humidity: 85, wind: 6 },
  { id: 'dust', label: 'Dust', type: 18, temp: 28, high: 32, low: 20, humidity: 18, wind: 7 },
  { id: 'haze', label: 'Haze', type: 24, temp: 21, high: 25, low: 16, humidity: 60, wind: 1 },
];

/** The columns the Weather app gives for one of WEATHERS, over `base`. */
export function weatherColumns(id: string | null, base: Record<string, string[]> = SAMPLE_COLUMNS): Record<string, string[]> {
  const w = WEATHERS.find((x) => x.id === id);
  if (!w) return base;
  // The days after today, drifting back to ordinary weather.
  const days = [0, 1, -1, 2, 0];
  return {
    ...SAMPLE_COLUMNS,
    city_name: base.city_name ?? SAMPLE_COLUMNS.city_name,
    description: [w.label],
    weather_type: days.map((_, i) => String(i === 0 ? w.type : [1, 0, 2, 0][i - 1])),
    temperature: [`${w.temp}℃`],
    temperature_range: [`${w.low}℃~${w.high}℃`],
    somatosensory: [`${w.temp - 1}℃`],
    tmphighs: days.map((d) => String(w.high + d)),
    tmplows: days.map((d) => String(w.low + d)),
    humidity: [String(w.humidity)],
    wind: [String(w.wind)],
  };
}

/** A phone lying on the table: nothing playing, nothing new. */
export const RESTING_PHONE: PhoneState = { battery: 82, power: 0, music: 'off', song: 0, notices: [], weather: null, sms: 0, calls: 0 };

export interface StatePreset {
  id: string;
  label: string;
  hint: string;
  set: Partial<PhoneState>;
  /** Minutes after midnight the clock is put to; leaves it alone when missing. */
  clock?: number;
}

/** Whole situations, one click each. Every one starts from a resting phone. */
export const STATE_PRESETS: readonly StatePreset[] = [
  { id: 'rest', label: 'Nothing new', hint: '82%, no notifications, no music', set: {} },
  { id: 'morning', label: 'Morning', hint: '7:15, clear, full battery', set: { battery: 100, weather: 'clear' }, clock: 7 * 60 + 15 },
  { id: 'busy', label: 'Busy day', hint: '5 notifications, 3 messages, a missed call', set: { battery: 54, notices: NOTICES, sms: 3, calls: 1, weather: 'cloudy' }, clock: 14 * 60 + 5 },
  { id: 'music', label: 'Listening', hint: 'A song is playing', set: { battery: 71, music: 'playing' } },
  { id: 'rain', label: 'Rainy evening', hint: '19:10, heavy rain, 2 notifications', set: { battery: 38, weather: 'downpour', notices: NOTICES.slice(0, 2) }, clock: 19 * 60 + 10 },
  { id: 'charge', label: 'On the charger', hint: '23:20, charging at 35%', set: { battery: 35, power: 1 }, clock: 23 * 60 + 20 },
  { id: 'low', label: 'Almost empty', hint: '6%, battery low', set: { battery: 6, power: 2 } },
];

/** What a change of state is called in the log. */
export function describeState(set: Partial<PhoneState>, before: PhoneState): string {
  const out: string[] = [];
  if (set.power !== undefined && set.power !== before.power) out.push(POWER[set.power] ?? `battery_state ${set.power}`);
  if (set.battery !== undefined && set.battery !== before.battery) out.push(`battery ${set.battery}%`);
  if (set.music !== undefined && set.music !== before.music) out.push(set.music === 'playing' ? 'music plays' : set.music === 'paused' ? 'music pauses' : 'music stops');
  if (set.song !== undefined && set.song !== before.song) out.push(`next song: ${SONGS[set.song]?.title ?? set.song}`);
  if (set.notices && set.notices !== before.notices) out.push(set.notices.length ? `${set.notices.length} notification${set.notices.length === 1 ? '' : 's'}` : 'no notifications');
  if (set.weather !== undefined && set.weather !== before.weather) out.push(`weather: ${WEATHERS.find((w) => w.id === set.weather)?.label ?? 'as before'}`);
  if (set.sms !== undefined && set.sms !== before.sms) out.push(`${set.sms} unread message${set.sms === 1 ? '' : 's'}`);
  if (set.calls !== undefined && set.calls !== before.calls) out.push(`${set.calls} missed call${set.calls === 1 ? '' : 's'}`);
  const text = out.join(', ');
  return text ? text[0].toUpperCase() + text.slice(1) : '';
}
