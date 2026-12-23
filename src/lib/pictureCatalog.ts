// The pictures of a phone's system screens that a theme can replace: icons of
// the status bar, the settings list, tabs, buttons and so on, in plain words,
// with every file the phone reads for each of them. The names come from real
// theme packages. One picture usually needs several files: a copy for light
// backgrounds, one for every signal level, a paler one for a disabled button.
import { darkName, type Mode } from './colorTokens';
import type { GlyphId } from './glyphs';
import { DIAL_KEYS, PARTS, pictureIndex, TILES, type SurfaceId, type TileId } from './surfacePreview';
import type { FileInfo } from './types';

/**
 * How a file is made from the one picture somebody picked.
 * - keep: as it is
 * - white / black: one-colour pictures in white or black, coloured ones as they are
 * - ink: like black, and like white in dark mode
 * - shape: always black, the phone paints it in a colour of its own
 */
export type Make = 'keep' | 'white' | 'black' | 'ink' | 'shape';

export interface PictureVersion {
  name: string;
  label: string;
  make: Make;
  /** Paler, for buttons that are pressed or cannot be used. */
  alpha?: number;
  /** Shows this much of the picture in full and the rest pale (0 to 1). */
  level?: number;
  /** A colour of its own, for a battery that is low or charging. */
  color?: string;
}

export interface PictureItem {
  id: string;
  label: string;
  group: string;
  surface: SurfaceId;
  /** The packages it is read from. */
  parts: string[];
  /** Pixels at xxhdpi (3 per dp). */
  size: [number, number];
  versions: PictureVersion[];
  /** Symbol to draw when a set is made in the app. */
  glyph: GlyphId;
  /** Colour of the plate HyperOS puts it on; without one it is a bare symbol. */
  color?: string;
  /** Which way levels fill. */
  fill?: 'right' | 'up';
  /** Drawn as text instead of the symbol: a key of the dial pad and its letters. */
  text?: [string, string];
}

/** The dial pad's keys: the end of their files' names, what is on them and the letters below. */
export const DIAL_TEXT: Record<(typeof DIAL_KEYS)[number], [string, string]> = {
  1: ['1', ''],
  2: ['2', 'ABC'],
  3: ['3', 'DEF'],
  4: ['4', 'GHI'],
  5: ['5', 'JKL'],
  6: ['6', 'MNO'],
  7: ['7', 'PQRS'],
  8: ['8', 'TUV'],
  9: ['9', 'WXYZ'],
  star: ['*', ''],
  0: ['0', '+'],
  pound: ['#', ''],
};

const v = (name: string, label: string, make: Make, rest: Partial<PictureVersion> = {}): PictureVersion => ({ name, label, make, ...rest });

/** Status bar icons come in white, in black for light backgrounds, and as a shape the phone tints. */
const status = (name: string, rest: Partial<PictureVersion> = {}, label = ''): PictureVersion[] => {
  const named = (what: string) => (label ? `${label}, ${what}` : what[0].toUpperCase() + what.slice(1));
  return [v(name, named('on dark'), 'white', rest), v(`${name}_darkmode`, named('on light'), 'black', rest), v(`${name}_tint`, named('tinted'), 'shape', rest)];
};
/** The battery's files end in `_dark` instead. */
const battery = (name: string, label: string, color?: string): PictureVersion[] => [
  v(name, `${label}, on dark`, 'white', { color }),
  v(`${name}_dark`, `${label}, on light`, 'black', { color }),
  v(`${name}_tint`, `${label}, tinted`, 'shape'),
];
const levels = (base: string, count: number) => Array.from({ length: count + 1 }, (_, n) => status(`${base}_${n}`, { level: n / count }, `Level ${n}`)).flat();

const [CHARGING, LOW, SAVER, FAST] = ['#34c759', '#ff3b30', '#ffb300', '#3482ff'];
/** The states a battery level is coloured for. */
const LEVEL_STATES: [string, string, string?][] = [
  ['normal', 'Normal'],
  ['low', 'Low', LOW],
  ['power_save', 'Battery saver', SAVER],
  ['charging', 'Charging', CHARGING],
  ['quick_charging', 'Fast charging', CHARGING],
  ['performance', 'Performance', FAST],
  ['performance_charging', 'Performance, charging', CHARGING],
  ['performance_quick_charging', 'Performance, fast charging', CHARGING],
];

type Row = [id: string, label: string, glyph: GlyphId, versions: PictureVersion[] | string, extra?: { size?: [number, number]; color?: string; fill?: 'right' | 'up' }];

function group(surface: SurfaceId, title: string, parts: (keyof typeof PARTS)[], size: [number, number], make: Make, rows: Row[]): PictureItem[] {
  return rows.map(([id, label, glyph, versions, extra]) => ({
    id,
    label,
    glyph,
    group: title,
    surface,
    parts: parts.map((p) => PARTS[p]),
    size: extra?.size ?? size,
    versions: typeof versions === 'string' ? [v(versions, 'Picture', make)] : versions,
    color: extra?.color,
    fill: extra?.fill,
  }));
}

/** Buttons at the top of apps; the phone reads `…_light`, and `…_dark` in dark mode. */
const bar = (name: string) => [v(`miuix_action_icon_${name}_light`, 'Picture', 'ink')];
const attach = (name: string) => [v(`ic_attach_${name}`, 'Picture', 'ink'), v(`ic_attach_${name}_n`, 'Older versions', 'ink'), v(`ic_attach_${name}_p`, 'Pressed', 'ink', { alpha: 0.6 }), v(`ic_attach_${name}_d`, 'Not available', 'ink', { alpha: 0.35 })];
const tab = (name: string) => [v(`ic_bottom_tab_${name}_selected`, 'Open', 'ink'), v(`ic_bottom_tab_${name}`, 'Other', 'ink', { alpha: 0.45 })];
const nav = (name: string) => [v(`ic_sysbar_${name}`, 'On dark', 'white'), v(`ic_sysbar_${name}_darkmode`, 'On light', 'black')];
const contact = (name: string) => [v(`ic_new_send_${name}`, 'Picture', 'keep'), v(`send_${name}_ic`, 'Older versions', 'keep')];
const entry = (name: string) => [
  v(`thumbnail_entry_${name}_n`, 'On dark', 'white'),
  v(`thumbnail_entry_${name}_n_dark`, 'On light', 'black'),
  v(`thumbnail_entry_${name}_p`, 'Pressed, on dark', 'white', { alpha: 0.6 }),
  v(`thumbnail_entry_${name}_p_dark`, 'Pressed, on light', 'black', { alpha: 0.6 }),
];

const BLUE = '#3482ff';
const GREEN = '#2fc463';
const ORANGE = '#ff9f0a';
const RED = '#ff5a36';
const VIOLET = '#7c6bff';
const GREY = '#8c93b0';

const TILE_GLYPH: Record<TileId, GlyphId> = {
  wifi: 'wifi',
  data: 'arrow-down-up',
  bluetooth: 'bluetooth',
  hotspot: 'radio-tower',
  airplane: 'plane',
  mute: 'bell-off',
  flashlight: 'flashlight',
  location: 'map-pin',
  power: 'battery-charging',
  rotation: 'rotate-cw',
  settings: 'settings',
  nfc: 'nfc',
};
/** Tiles HyperOS has besides the twelve drawn in the control center. */
const MORE_TILES: [string, string, GlyphId][] = [
  ['auto_brightness', 'Auto brightness', 'sun-medium'],
  ['night_mode', 'Dark mode', 'moon'],
  ['paper_mode', 'Reading mode', 'eye'],
  ['quiet', 'Do not disturb', 'moon-star'],
  ['vibrate', 'Vibrate', 'vibrate'],
  ['screen_lock', 'Lock screen', 'lock'],
  ['screen_shot', 'Screenshot', 'scissors'],
];

export const PICTURES: PictureItem[] = [
  // ----- status bar -----
  ...group('status', 'Signal', ['ui'], [60, 60], 'white', [
    ['signal', 'Mobile signal', 'signal', levels('stat_sys_signal', 5), { size: [66, 60], fill: 'right' }],
    ['wifi', 'Wi-Fi', 'wifi', levels('stat_sys_wifi_signal', 4), { fill: 'up' }],
    ['wifi-none', 'Wi-Fi without internet', 'wifi', levels('stat_sys_wifi_signal_unavailable', 3), { fill: 'up' }],
    ['wifi-second', 'Second Wi-Fi', 'wifi', levels('stat_sys_slave_wifi_signal', 4), { fill: 'up' }],
    ['flight', 'Flight mode', 'plane', status('stat_sys_signal_flightmode'), { size: [65, 60] }],
    ['no-signal', 'No signal', 'x', status('stat_sys_signal_null'), { size: [66, 60] }],
    ['no-sim', 'No SIM card', 'card-sim', status('stat_sys_no_sim'), { size: [66, 60] }],
    ['hotspot', 'Hotspot', 'radio-tower', status('stat_sys_wifi_ap_on'), { size: [57, 60] }],
    ['hotspot-signal', "Another phone's hotspot", 'smartphone', levels('stat_sys_hotspot_signal', 3), { fill: 'up' }],
    [
      'traffic',
      'Data arrows',
      'arrow-down-up',
      [...status('stat_sys_signal_inout_left', {}, 'Both ways'), ...status('stat_sys_signal_in_left', {}, 'Down'), ...status('stat_sys_signal_out_left', {}, 'Up'), ...status('stat_sys_signal_data_left', {}, 'Idle')],
      { size: [19, 60] },
    ],
    ['wifi-traffic', 'Wi-Fi arrows', 'arrow-down-up', [...status('stat_sys_wifi_inout', {}, 'Both ways'), ...status('stat_sys_wifi_in', {}, 'Down'), ...status('stat_sys_wifi_out', {}, 'Up')], { size: [18, 60] }],
  ]),
  ...group('status', 'Battery', ['ui'], [92, 61], 'white', [
    [
      'battery',
      'Battery frame',
      'battery',
      [
        ...battery('battery_meter_bg', 'Normal'),
        ...battery('battery_meter_bg_charge', 'Charging'),
        ...battery('battery_meter_bg_quick_charge', 'Fast charging'),
        ...battery('battery_meter_bg_performance', 'Performance'),
        ...battery('battery_meter_bg_performance_charge', 'Performance, charging'),
        ...battery('battery_meter_bg_performance_quick_charge', 'Performance, fast charging'),
      ],
    ],
    [
      'battery-level',
      'Battery level',
      'battery-full',
      [
        ...LEVEL_STATES.flatMap(([state, label, color]) => {
          const all = battery(`battery_meter_progress_${state}`, label, color);
          // These states share one tinted picture.
          return state === 'normal' ? [...all.slice(0, 2), v('battery_meter_progress_tint', 'Tinted', 'shape')] : state === 'low' || state === 'power_save' ? all.slice(0, 2) : all;
        }),
        ...LEVEL_STATES.flatMap(([state, label, color]) => {
          const alpha = color ? undefined : 0.45;
          return [
            v(`battery_meter_progress_${state}_digit`, `${label}, behind the number`, 'white', { color, alpha }),
            v(`battery_meter_progress_${state}_digit_dark`, `${label}, behind the number, on light`, 'black', { color, alpha }),
          ];
        }),
      ],
      { size: [54, 21] },
    ],
    ['battery-charging', 'Charging sign', 'zap', battery('battery_meter_charging', 'Charging'), { size: [22, 64] }],
    ['battery-fast', 'Fast charging sign', 'zap', battery('battery_meter_quick_charging', 'Fast charging'), { size: [21, 64] }],
  ]),
  ...group('status', 'Signs', ['ui'], [60, 60], 'white', [
    [
      'bluetooth',
      'Bluetooth',
      'bluetooth',
      [
        ...status('stat_sys_data_bluetooth_connected', {}, 'Connected'),
        ...status('stat_sys_data_bluetooth', {}, 'On'),
        ...status('stat_sys_data_bluetooth_in', {}, 'Receiving'),
        ...status('stat_sys_data_bluetooth_out', {}, 'Sending'),
        ...status('stat_sys_data_bluetooth_inout', {}, 'Both ways'),
      ],
      { size: [48, 60] },
    ],
    ['earbuds', 'Bluetooth battery', 'headphones', Array.from({ length: 5 }, (_, n) => status(`stat_sys_bluetooth_handsfree_battery_${n + 1}`, { level: (n + 1) / 5 }, `${(n + 1) * 20}%`)).flat(), { size: [75, 60], fill: 'up' }],
    ['alarm', 'Alarm', 'alarm-clock', status('stat_sys_alarm')],
    ['silent', 'Silent', 'bell-off', status('stat_sys_ringer_silent')],
    ['vibrate', 'Vibrate', 'vibrate', status('stat_sys_ringer_vibrate')],
    ['dnd', 'Do not disturb', 'moon', status('stat_sys_quiet_mode')],
    ['headset', 'Headset', 'headset', status('stat_sys_headset')],
    ['headphones', 'Headphones', 'headphones', status('stat_sys_headset_without_mic')],
    ['wireless', 'Wireless earphones', 'headphones', status('stat_sys_wireless_headset')],
    ['location', 'Location', 'navigation', status('stat_sys_gps_on')],
    ['nfc', 'NFC', 'nfc', status('stat_sys_nfc')],
    ['vpn', 'VPN', 'key-round', status('stat_sys_vpn')],
    ['hd-calls', 'HD calls', 'phone-call', status('stat_sys_speech_hd')],
  ]),
  ...group('status', 'Navigation buttons', ['ui'], [96, 96], 'white', [
    ['nav-back', 'Back', 'chevron-left', nav('back')],
    ['nav-home', 'Home', 'circle', nav('home')],
    ['nav-recent', 'Recents', 'menu', nav('recent')],
    ['nav-hide', 'Hide keyboard', 'chevron-down', nav('back_ime')],
  ]),

  // ----- notifications -----
  ...group('shade', 'Buttons', ['ui', 'home'], [80, 80], 'ink', [['shade-clear', 'Clear all cross', 'x', 'notifications_clear_all']]),
  ...group('shade', 'Buttons', ['ui'], [80, 80], 'ink', [
    ['shade-manage', 'Manage notifications', 'settings-2', [v('notification_panel_manage_icon', 'Picture', 'white')], { size: [180, 180] }],
    ['shade-swipe-close', 'Swipe: dismiss', 'x', 'miui_notification_menu_ic_close', { size: [85, 85] }],
    ['shade-swipe-more', 'Swipe: settings', 'settings', 'miui_notification_menu_ic_more_setting', { size: [78, 78] }],
  ]),

  // ----- control center -----
  ...group('control', 'Tile icons', ['ui'], [90, 90], 'shape', [
    ...(Object.keys(TILES) as TileId[]).map((id): Row => {
      const { label, on, off } = TILES[id];
      return [`tile-${id}`, label, TILE_GLYPH[id], on === off ? on : [v(on, 'On', 'shape'), v(off, 'Off', 'shape')]];
    }),
    ...MORE_TILES.map(([id, label, glyph]): Row => [`tile-${id}`, label, glyph, [v(`ic_cc_qs_${id}_on`, 'On', 'shape'), v(`ic_cc_qs_${id}_off`, 'Off', 'shape')]]),
  ]),
  ...group('control', 'Buttons', ['cc'], [78, 78], 'white', [
    ['cc-settings', 'Settings button', 'settings', 'ic_header_settings', { size: [68, 68] }],
    ['cc-edit', 'Edit button', 'pencil', 'ic_header_customize', { size: [68, 68] }],
    ['cc-sun', 'Brightness', 'sun', [v('ic_brightness_slider', 'Picture', 'shape')], { size: [84, 84] }],
    ['cc-sound', 'Volume', 'volume-2', [v('ic_volume_slider_media_enabled', 'On', 'shape'), v('ic_volume_slider_media_disabled', 'Off', 'shape')], { size: [84, 84] }],
    ['cc-add', 'Add a tile', 'circle-plus', [v('ic_qs_tile_mark_add', 'Tile', 'keep'), v('ic_controls_edit_add', 'Card', 'keep')]],
    ['cc-remove', 'Remove a tile', 'circle-minus', [v('ic_qs_tile_mark_remove', 'Tile', 'keep'), v('ic_controls_edit_remove', 'Card', 'keep')]],
  ]),

  // ----- volume -----
  ...group('volume', 'Icons', ['cc'], [88, 88], 'shape', [
    ['vol-media', 'Media', 'volume-2', [v('ic_miui_volume_media', 'Picture', 'shape'), v('ic_miui_volume_media_collpased', 'Small slider', 'shape'), v('ic_miui_volume_media_animate_icon', 'While changing', 'shape')]],
    ['vol-media-off', 'Media, silent', 'volume-x', [v('ic_miui_volume_media_mute', 'Picture', 'shape'), v('ic_miui_volume_media_mute_collpased', 'Small slider', 'shape')]],
    ['vol-ring', 'Ringtone', 'bell', [v('ic_miui_volume_ringer', 'Picture', 'shape'), v('ic_miui_volume_ringer_on_seekbar', 'On the slider', 'shape')]],
    ['vol-ring-off', 'Ringtone, silent', 'bell-off', [v('ic_miui_volume_ringer_mute', 'Picture', 'shape'), v('ic_miui_volume_ringer_mute_on_seekbar', 'On the slider', 'shape')]],
    ['vol-alarm', 'Alarm', 'alarm-clock', 'ic_miui_volume_alarm'],
    ['vol-voice', 'Calls, silent', 'phone-off', 'ic_miui_volume_voice_mute'],
    ['vol-assist', 'Assistant', 'mic', [v('ic_miui_volume_assist', 'Picture', 'shape'), v('ic_miui_volume_assist_mute', 'Silent', 'shape', { alpha: 0.45 })]],
    ['vol-silent', 'Silent button', 'bell-off', [v('ic_miui_silent_mode_on_collpased', 'On', 'shape'), v('ic_miui_silent_mode_off_collpased', 'Off', 'shape'), v('ic_miui_silent_mode_off', 'Off, large', 'shape')]],
    ['vol-dnd', 'Do not disturb button', 'moon', [v('ic_miui_volume_dnd_on_collpased', 'On', 'shape'), v('ic_miui_volume_dnd_off_collpased', 'Off', 'shape')]],
    ['vol-more', 'More', 'ellipsis', 'ic_miui_volume_more'],
  ]),

  // ----- home and recents -----
  ...group('home', 'Home screen', ['home'], [66, 66], 'keep', [
    ['home-search', 'Search icon', 'search', [v('icon_search_dark', 'On dark wallpapers', 'white'), v('icon_search_light', 'On light wallpapers', 'black')]],
    ['home-assistant', 'Assistant icon', 'sparkles', [v('icon_xiaoai_dark', 'On dark wallpapers', 'white'), v('icon_xiaoai_light', 'On light wallpapers', 'black')]],
    ['home-dot-on', 'Page dot, this page', 'circle', [v('workspace_seekpoint_highlight', 'On dark wallpapers', 'white'), v('workspace_seekpoint_highlight_dark', 'On light wallpapers', 'black')], { size: [40, 40] }],
    ['home-dot', 'Page dot, other pages', 'circle', [v('workspace_seekpoint_normal', 'On dark wallpapers', 'white', { alpha: 0.45 }), v('workspace_seekpoint_normal_dark', 'On light wallpapers', 'black', { alpha: 0.35 })], { size: [40, 40] }],
    ['home-wallpaper', 'Edit mode: wallpaper', 'image', entry('set_wallpaper'), { size: [188, 188] }],
    ['home-widgets', 'Edit mode: widgets', 'layout-grid', entry('tools'), { size: [188, 188] }],
    ['home-settings', 'Edit mode: settings', 'settings', entry('setting'), { size: [188, 188] }],
  ]),
  ...group('home', 'Folders and other apps', ['icons'], [180, 180], 'keep', [
    ['icon-folder', 'Folder', 'layout-grid', [v('icon_folder', 'On dark wallpapers', 'keep'), v('icon_folder_light', 'On light wallpapers', 'keep')]],
    ['icon-folder-large', 'Large folder', 'layout-grid', [v('folder_bg_grid_four_reserved', 'On dark wallpapers', 'keep'), v('folder_bg_grid_four_light_reserved', 'On light wallpapers', 'keep')], { size: [440, 440] }],
    ['icon-pattern', 'Plate behind other apps', 'square', 'icon_pattern'],
    ['icon-mask', 'Shape other apps are cut to', 'circle', 'icon_mask'],
    ['icon-border', 'Frame over other apps', 'square', 'icon_border'],
  ]),
  ...group('recents', 'App menu', ['home'], [60, 60], 'keep', [
    ['task-lock', 'Lock', 'lock', 'ic_task_lock'],
    ['task-unlock', 'Unlock', 'lock-open', 'ic_task_unlock'],
    ['task-split', 'Split screen', 'columns-2', 'ic_task_multi'],
    ['task-window', 'Floating window', 'picture-in-picture-2', 'ic_task_small_window'],
    ['task-info', 'App info', 'settings', 'ic_task_setting'],
    ['task-locked', 'Lock on a card', 'lock', 'icon_task_lock', { size: [30, 36] }],
  ]),

  // ----- settings -----
  ...group('settings', 'Settings list', ['set'], [84, 84], 'keep', [
    ['set-phone', 'About phone', 'smartphone', 'ic_my_device', { color: GREY }],
    ['set-update', 'System updates', 'circle-arrow-up', 'ic_system_apps_updater', { color: RED }],
    ['set-account', 'Xiaomi Account', 'user-round', 'ic_account_settings', { color: BLUE }],
    ['set-sim', 'SIM cards & networks', 'arrow-down-up', 'ic_settings_dualsim', { color: GREEN }],
    ['set-wifi', 'Wi-Fi', 'wifi', 'ic_wifi_settings', { color: BLUE }],
    ['set-bluetooth', 'Bluetooth', 'bluetooth', 'ic_bluetooth_settings', { color: BLUE }],
    ['set-hotspot', 'Portable hotspot', 'link', 'ic_portable_wlan_hotspot_settings', { color: BLUE }],
    ['set-vpn', 'VPN', 'globe', 'ic_vpn', { color: GREEN }],
    ['set-sharing', 'Connection & sharing', 'share-2', 'ic_device_connection', { color: GREY }],
    ['set-connect', 'Interconnectivity', 'monitor-smartphone', 'ic_interconnection', { color: VIOLET }],
    ['set-satellite', 'Satellite', 'satellite', 'ic_settings_satellite', { color: VIOLET }],
    ['set-themes', 'Wallpaper & themes', 'paintbrush', [v('com_android_thememanager', 'Themes', 'keep'), v('ic_wallpaper_settings', 'Wallpaper', 'keep')], { color: BLUE }],
    ['set-lock', 'Lock screen', 'lock', 'ic_unlock_set_settings', { color: RED }],
    ['set-display', 'Display & brightness', 'sun', 'ic_display_settings', { color: ORANGE }],
    ['set-sound', 'Sound & vibration', 'volume-2', 'ic_sound_settings', { color: GREEN }],
    ['set-notify', 'Notifications', 'bell', 'ic_notification_center', { color: BLUE }],
    ['set-home', 'Home screen', 'house', 'ic_miui_home_settings', { color: VIOLET }],
    ['set-security', 'Passwords & security', 'fingerprint-pattern', 'ic_security_settings_settings', { color: VIOLET }],
    ['set-privacy', 'Privacy', 'shield', 'ic_privacy_protection', { color: BLUE }],
    ['set-safety', 'Safety & emergency', 'siren', 'ic_settings_safety_emergency', { color: RED }],
    ['set-battery', 'Battery', 'battery-full', 'ic_battery_settings', { color: ORANGE }],
    ['set-guard', 'Security app', 'shield-check', 'ic_security_center_settings', { color: GREEN }],
    ['set-apps', 'Apps', 'layout-grid', [v('ic_system_app_settings', 'Picture', 'keep'), v('ic_system_app_settings_new', 'Newer versions', 'keep')], { color: BLUE }],
    ['set-more', 'Additional settings', 'ellipsis', 'ic_other_advanced_settings', { color: GREY }],
    ['set-time', 'Digital wellbeing', 'hourglass', [v('ic_app_timer', 'Picture', 'keep'), v('healthy_use_device_icon', 'Older versions', 'keep')], { color: ORANGE }],
    ['set-kids', 'Parental controls', 'baby', 'ic_minors_control', { color: ORANGE }],
    ['set-features', 'Special features', 'sparkles', 'ic_enhanced', { color: VIOLET }],
    ['set-ai', 'HyperAI', 'sparkle', 'ic_hyper_ai', { color: VIOLET }],
    ['set-assistant', 'Assistant', 'mic', [v('xiaoai', 'Picture', 'keep'), v('ic_super_xiaoai_open', 'On', 'keep'), v('ic_super_xiaoai_off', 'Off', 'keep')], { color: BLUE }],
    ['set-google', 'Google', 'search', 'ic_google_settings', { color: BLUE, size: [90, 90] }],
    ['set-location', 'Location', 'map-pin', 'ic_location_info_settings', { color: ORANGE }],
    ['set-access', 'Accessibility', 'accessibility', [v('ic_accessibility_function', 'Picture', 'keep'), v('ic_accessibility_generic', 'Other', 'keep')], { color: BLUE }],
    ['set-feedback', 'Services & feedback', 'message-circle-question-mark', 'ic_bugreport_settings', { color: BLUE }],
    ['set-guide', 'User guide', 'book-open', [v('ic_user_guide', 'Picture', 'keep'), v('ic_userguide', 'Older versions', 'keep')], { color: ORANGE }],
    ['set-vip', 'Community', 'heart', 'ic_vip_service_settings', { color: RED }],
    ['set-emergency', 'Emergency SOS', 'phone-call', 'emergency_sos_icon', { color: RED, size: [90, 90] }],
    ['set-wallet', 'Wallet', 'wallet', 'wallet_icon', { color: ORANGE, size: [90, 90] }],
    ['set-fan', 'Cooling fan', 'fan', 'ic_cooling_fan', { color: BLUE }],
    ['set-rear', 'Rear display', 'panel-top', 'ic_rear_display', { color: VIOLET }],
  ]),
  ...group('settings', 'About phone', ['set'], [84, 84], 'ink', [
    ['dev-model', 'Model', 'smartphone', 'device_description_model'],
    ['dev-cpu', 'Processor', 'cpu', 'device_description_cpu'],
    ['dev-battery', 'Battery size', 'battery-full', 'device_description_battery'],
    ['dev-camera', 'Camera', 'camera', 'device_description_camera'],
    ['dev-screen', 'Screen', 'monitor-smartphone', 'device_description_screen'],
    ['dev-resolution', 'Resolution', 'expand', 'device_description_resolution'],
    ['dev-ram', 'Memory', 'memory-stick', 'device_description_ram'],
  ]),
  ...group('settings', 'Buttons at the top of apps', ['set', 'tel', 'sms'], [78, 78], 'ink', [
    ['bar-back', 'Back', 'arrow-left', [...bar('back'), v('miuix_appcompat_action_bar_back_light', 'Older versions', 'ink')]],
    ['bar-more', 'More', 'ellipsis-vertical', [...bar('more'), ...bar('immersion_more')]],
    ['bar-settings', 'Settings', 'settings', bar('settings')],
    ['bar-new', 'New', 'plus', bar('new')],
    ['bar-edit', 'Edit', 'pencil', bar('edit')],
    ['bar-delete', 'Delete', 'trash-2', [...bar('delete'), ...bar('immersion_delete')]],
    ['bar-done', 'Done', 'check', [...bar('confirm'), ...bar('immersion_confirm'), ...bar('immersion_done')]],
    ['bar-cancel', 'Cancel', 'x', [...bar('cancel'), ...bar('immersion_cancel'), ...bar('immersion_close')]],
    ['bar-all', 'Select all', 'list-checks', bar('select_all')],
    ['bar-none', 'Select none', 'list-x', bar('deselect_all')],
    ['bar-star', 'Favourite', 'star', bar('favorite')],
    ['bar-save', 'Save', 'save', bar('save')],
    ['bar-scan', 'Scan', 'scan-line', bar('scan')],
    ['bar-search', 'Search box icon', 'search', [v('miuix_appcompat_ic_edit_text_search_light', 'Picture', 'ink', { alpha: 0.6 })], { size: [60, 60] }],
  ]),

  // ----- phone -----
  ...group('phone', 'Tabs', ['tel'], [78, 78], 'ink', [
    ['tel-tab-calls', 'Calls tab', 'phone', tab('dial')],
    ['tel-tab-contacts', 'Contacts tab', 'user-round', tab('contacts')],
    ['tel-tab-business', 'Services tab', 'briefcase', tab('business')],
  ]),
  ...group(
    'phone',
    'Dial pad',
    ['tel'],
    [90, 148],
    'ink',
    DIAL_KEYS.map((key): Row => [`key-${key}`, `Key ${DIAL_TEXT[key][0]}`, 'grip', `dial_num_${key}`]),
  ).map((item, i) => ({ ...item, text: DIAL_TEXT[DIAL_KEYS[i]] })),
  ...group('phone', 'Buttons', ['tel'], [174, 174], 'keep', [
    ['tel-pad', 'Open the dial pad', 'grip', 'action_button_open_dialpad', { color: GREEN }],
    ['tel-add', 'New contact', 'plus', 'action_button_main_new', { color: GREEN }],
    ['tel-call', 'Contact: call', 'phone', contact('call'), { size: [120, 120], color: GREEN }],
    ['tel-sms', 'Contact: message', 'message-square-text', contact('sms'), { size: [120, 120], color: BLUE }],
    ['tel-video', 'Contact: video call', 'video', contact('video'), { size: [120, 120], color: ORANGE }],
    ['tel-mail', 'Contact: email', 'mail', [v('ic_new_send_email', 'Picture', 'keep'), v('send_email_new_ic', 'Older versions', 'keep')], { size: [120, 120], color: VIOLET }],
  ]),
  ...group('phone', 'Pictures', ['tel'], [42, 42], 'keep', [
    ['tel-in', 'Incoming call', 'phone-incoming', [v('dialer_ic_call_log_header_incoming_call', 'Picture', 'ink', { alpha: 0.6 })]],
    ['tel-out', 'Outgoing call', 'phone-outgoing', [v('dialer_ic_call_log_header_outgoing_call', 'Picture', 'ink', { alpha: 0.6 })], { size: [51, 51] }],
    ['tel-missed', 'Missed call', 'phone-missed', [v('dialer_ic_call_log_header_missed_call', 'Picture', 'keep', { color: LOW })]],
    ['tel-face', 'Contact without a photo', 'user-round', 'ic_contact_circle_photo', { size: [120, 120], color: GREY }],
    ['tel-group', 'Group', 'users-round', 'ic_contact_group_photo', { size: [120, 120], color: ORANGE }],
    ['tel-empty-calls', 'No calls yet', 'phone', [v('no_call_log', 'Picture', 'ink', { alpha: 0.5 })], { size: [204, 204] }],
    ['tel-empty-people', 'No contacts yet', 'users-round', [v('no_contact', 'Picture', 'ink', { alpha: 0.5 })], { size: [204, 204] }],
  ]),

  // ----- messages -----
  ...group('messages', 'Pictures', ['sms'], [78, 78], 'keep', [
    ['sms-new', 'New message icon', 'plus', [v('miuix_appcompat_action_button_main_new', 'Picture', 'white')], { size: [162, 162] }],
    ['sms-tab', 'Messages tab', 'message-square-text', [v('tab_icon_sms', 'Picture', 'ink')]],
    ['sms-tab-promo', 'Notifications tab', 'bell', [v('tab_icon_promo', 'Picture', 'ink')]],
    ['sms-face', 'Contact without a photo', 'user-round', [v('ic_default_contact', 'Picture', 'keep'), v('sp_contact_pic', 'Services', 'keep')], { size: [120, 120], color: GREY }],
    ['sms-empty', 'No messages yet', 'messages-square', [v('ic_conversation_empty', 'Picture', 'ink', { alpha: 0.5 })], { size: [204, 204] }],
  ]),
  ...group('chat', 'Message box', ['sms'], [120, 120], 'ink', [
    ['chat-plus', 'Add button', 'circle-plus', [v('insert_attachment_button_n', 'Picture', 'ink'), v('insert_attachment_button_p', 'Pressed', 'ink', { alpha: 0.6 }), v('insert_attachment_button_checked_n', 'Open', 'ink')]],
    ['chat-voice', 'Voice button', 'mic', [v('ic_chat_icon_voice_n', 'Picture', 'ink'), v('chat_icon_voice_n', 'Older versions', 'ink'), v('chat_icon_voice_p', 'Pressed', 'ink', { alpha: 0.6 })]],
    ['chat-send-off', 'Send button, empty message', 'send-horizontal', 'ic_send_btn_disable', { color: GREY }],
  ]),
  ...group('chat', 'Attachments', ['sms'], [90, 90], 'ink', [
    ['att-photo', 'Photo', 'image', attach('photo')],
    ['att-camera', 'Camera', 'camera', attach('take_photo')],
    ['att-video', 'Video', 'video', attach('video')],
    ['att-sound', 'Audio', 'music', attach('sound')],
    ['att-contact', 'Contact', 'user-round', attach('contact')],
    ['att-smiley', 'Emoji', 'smile', attach('smiley')],
    ['att-phrase', 'Frequent phrases', 'message-square-text', attach('phrase')],
    ['att-timing', 'Send later', 'clock', attach('timing')],
    ['att-subject', 'Subject', 'type', attach('subject')],
    ['att-slides', 'Slideshow', 'images', [...attach('slide_show'), v('ic_attach_slide_show_new', 'Newer versions', 'ink')]],
    ['att-file', 'File', 'file-text', attach('rcs_file')],
    ['att-place', 'Location', 'map-pin', attach('rcs_location')],
  ]),
];

const BY_ID = new Map(PICTURES.map((p) => [p.id, p]));
export const pictureItem = (id: string | null | undefined): PictureItem | undefined => (id ? BY_ID.get(id) : undefined);

/** A version's file name in one mode. */
export const versionName = (version: PictureVersion, mode: Mode) => (mode === 'light' ? version.name : darkName(version.name));

/** Icons of apps have no dark version. */
export const modesOf = (part: string): Mode[] => (part === PARTS.icons ? ['light'] : ['light', 'night']);

/** The version that shows an item best: full strength, and made for what is behind it. */
export function bestVersions(item: PictureItem, light = false): PictureVersion[] {
  const score = ({ alpha = 1, level = 1, color, make }: PictureVersion) => alpha + level - (color ? 1 : 0) + (make === (light ? 'black' : 'white') ? 1.5 : make === 'shape' ? 0 : 0.5);
  return [...item.versions].sort((a, b) => score(b) - score(a));
}

/** The theme's picture of an item in one mode: a version of it, or the one that shows it best on a dark or light background. */
export function itemFile(pictures: Map<string, FileInfo>, item: PictureItem, mode: Mode, light = false, only?: PictureVersion): FileInfo | undefined {
  for (const version of only ? [only] : bestVersions(item, light)) {
    for (const part of item.parts) {
      const found = pictures.get(`${part}\n${part === PARTS.icons ? 'light' : mode}\n${versionName(version, mode)}`);
      if (found) return found;
    }
  }
  return undefined;
}

/** An app's icon in the theme, by any of the names it goes by. */
export function appFile(pictures: Map<string, FileInfo>, packages: string[]): FileInfo | undefined {
  for (const pkg of packages) {
    const found = pictures.get(`${PARTS.icons}\nlight\n${pkg.toLowerCase()}`);
    if (found) return found;
  }
  return undefined;
}

/** The theme's pictures of icons and apps. */
export interface ArtLookup {
  /** An item of the picture catalogue; `light` is what it stands on. */
  item: (id: string, light?: boolean, only?: PictureVersion) => FileInfo | undefined;
  app: (packages: string[]) => FileInfo | undefined;
}

export function artLookup(files: FileInfo[], mode: Mode): ArtLookup {
  const index = pictureIndex(files);
  return {
    item: (id, light, only) => {
      const item = pictureItem(id);
      return item && itemFile(index, item, mode, light, only);
    },
    app: (packages) => appFile(index, packages),
  };
}

/** The groups of a screen, in order. */
export function pictureGroups(surface: SurfaceId): { title: string; items: PictureItem[] }[] {
  const groups = new Map<string, PictureItem[]>();
  for (const item of PICTURES) if (item.surface === surface) groups.set(item.group, [...(groups.get(item.group) ?? []), item]);
  return [...groups].map(([title, items]) => ({ title, items }));
}

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** The item a picture on disk belongs to: by the phone's own file name, or by what it is called here (`Wi-Fi.png`). */
export function matchPicture(file: string, items: PictureItem[]): { item: PictureItem; version?: PictureVersion } | undefined {
  const stem = file.replace(/(\.9)?\.(png|webp|jpe?g)$/i, '').toLowerCase();
  for (const item of items) for (const version of item.versions) if (version.name === stem || versionName(version, 'night') === stem) return { item, version };
  const wanted = plain(stem);
  if (!wanted) return undefined;
  const item = items.find((i) => plain(i.label) === wanted || plain(i.id) === wanted);
  return item && { item };
}
