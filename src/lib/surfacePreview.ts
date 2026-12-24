// What the system screens are drawn from: for every spot (a card, a title, a
// button) the theme colours and pictures that paint it. The names come from
// real theme packages. Which spot a colour paints follows from its name and
// from screenshots of a phone; the phone may use it in more places.
import { fileName, splitNested } from './paths';
import { contrast, darkName, flatten, MIN_CONTRAST, parseColor, valueOf, type ColorEdits, type ColorRow, type Mode } from './colorTokens';
import type { FileInfo } from './types';

export type SurfaceId = 'status' | 'shade' | 'control' | 'volume' | 'home' | 'recents' | 'settings' | 'phone' | 'messages' | 'chat';

export const SURFACES: { id: SurfaceId; label: string }[] = [
  { id: 'status', label: 'Status bar' },
  { id: 'shade', label: 'Notifications' },
  { id: 'control', label: 'Control center' },
  { id: 'volume', label: 'Volume' },
  { id: 'home', label: 'Home' },
  { id: 'recents', label: 'Recents' },
  { id: 'settings', label: 'Settings' },
  { id: 'phone', label: 'Phone' },
  { id: 'messages', label: 'Messages' },
  { id: 'chat', label: 'Chat' },
];

export const PARTS = {
  ui: 'com.android.systemui',
  cc: 'miui.systemui.plugin',
  note: 'com.miui.notification',
  home: 'com.miui.home',
  set: 'com.android.settings',
  tel: 'com.android.contacts',
  sms: 'com.android.mms',
  icons: 'icons',
} as const;

interface SlotDef {
  surface: SurfaceId;
  label: string;
  /**
   * `part:name`, best first. A name also stands for its `…_light` version, and
   * for `…_dark` in dark mode; a leading `=` takes it literally.
   */
  colors?: string[];
  /** Pictures that are drawn in place of the colour when the theme has them. */
  pictures?: string[];
  /** The spot is a row of things with a picture each: `*` in `pictures` stands for these. */
  series?: readonly string[];
  /** What HyperOS shows when the theme sets nothing (light, dark), read from its Settings and System UI where they have the name. */
  base: [string, string];
  /** The spot behind this one (a slot id); `wall` is the blurred wallpaper. */
  on?: string;
  /** Text or an icon that has to stay readable on `on`. */
  reads?: boolean;
}

const slot = (surface: SurfaceId, label: string, base: string | [string, string], rest: Omit<SlotDef, 'surface' | 'label' | 'base'> = {}): SlotDef => ({
  surface,
  label,
  base: typeof base === 'string' ? [base, base] : base,
  ...rest,
});

const W = '#ffffffff';
/** The dial pad's keys, by the names of their pictures. */
export const DIAL_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'star', '0', 'pound'] as const;
const appBar = (part: string) => [`${part}:miuix_appcompat_action_bar_title_text_color`];

const DEFS = {
  // ----- notification shade -----
  shadeTime: slot('shade', 'Clock', W, { colors: ['ui:notification_panel_time_color'], on: 'wall', reads: true }),
  shadeDate: slot('shade', 'Date', '#ccffffff', { colors: ['ui:notification_panel_date_color'], on: 'wall', reads: true }),
  shadeWeather: slot('shade', 'Weather', '#ccffffff', { colors: ['ui:status_bar_expanded_weather'], on: 'wall', reads: true }),
  shadeCard: slot('shade', 'Notification', ['#f3fafafa', '#e6171717'], { colors: ['ui:notification_bg_color', 'note:notification_item_bg_color'], pictures: ['ui:notification_item_bg'], on: 'wall' }),
  shadeTitle: slot('shade', 'Notification title', ['#e6000000', '#e6ffffff'], { colors: ['ui:notification_primary_text_color'], on: 'shadeCard', reads: true }),
  shadeText: slot('shade', 'Notification text', ['#a6000000', '#a6ffffff'], { colors: ['ui:notification_secondary_text_color'], on: 'shadeCard', reads: true }),
  shadeWhen: slot('shade', 'Notification time', ['#4d000000', '#4dffffff'], { colors: ['ui:notification_time_color'], on: 'shadeCard', reads: true }),
  shadeAction: slot('shade', 'Action button', ['#14000000', '#1affffff'], { colors: ['ui:notification_action_bg_color'], on: 'shadeCard' }),
  shadeActionText: slot('shade', 'Action button text', ['#99000000', '#b3ffffff'], { colors: ['ui:notification_action_text_color', 'ui:notification_actions_button_color'], on: 'shadeAction', reads: true }),
  shadeMore: slot('shade', 'Hidden count', ['#1a000000', '#1affffff'], { colors: ['ui:hybrid_overflow_number_bg'], on: 'shadeCard' }),
  shadeMoreText: slot('shade', 'Hidden count number', ['#99000000', '#ccffffff'], { colors: ['ui:notification_overflow_number_color'], on: 'shadeMore', reads: true }),
  shadeExpand: slot('shade', 'Expand arrow', ['#66000000', '#66ffffff'], { colors: ['ui:notification_expand_button_color'], on: 'shadeCard', reads: true }),
  shadeTrack: slot('shade', 'Progress track', ['#1f000000', '#1affffff'], { colors: ['ui:notification_progress_horizontal_bg_color'], on: 'shadeCard' }),
  shadeProgress: slot('shade', 'Progress', ['#ff0099ff', '#ff0077ff'], { colors: ['ui:notification_progress_horizontal_progress_color'], on: 'shadeTrack' }),
  shadeClear: slot('shade', 'Clear all button', ['#e6ffffff', '#66000000'], { pictures: ['ui:btn_clear_all'], on: 'wall' }),
  shadeClearIcon: slot('shade', 'Clear all icon', ['#99000000', '#ccffffff'], { on: 'shadeClear' }),

  // ----- control center -----
  // HyperOS's own values here are the ones it uses under a theme; without one it draws glass.
  ccDate: slot('control', 'Date', [W, '#e6ffffff'], { colors: ['cc:header_date_text_color', 'ui:qs_control_header_date_color'], on: 'wall', reads: true }),
  ccCarrier: slot('control', 'Header message', W, { colors: ['cc:header_qs_message_text_color'], on: 'wall', reads: true }),
  ccCardOn: slot('control', 'Card, on', '#ebffffff', { colors: ['cc:qs_card_enabled_color'], pictures: ['cc:qs_card_background_enabled'], on: 'wall' }),
  ccCardOnTitle: slot('control', 'Card title, on', '#ff000000', { colors: ['cc:qs_card_primary_text_enabled_color'], on: 'ccCardOn', reads: true }),
  ccCardOnText: slot('control', 'Card text, on', '#80000000', { colors: ['cc:qs_card_secondary_text_enabled_color'], on: 'ccCardOn', reads: true }),
  // Older HyperOS versions have a colour and pictures of their own for this card; HyperOS 3 only colours its icon.
  ccCardData: slot('control', 'Mobile data card, on', '#ebffffff', { colors: ['cc:qs_card_cellular_color', 'cc:qs_card_enabled_color'], pictures: ['cc:qs_card_cell_background_enabled', 'cc:qs_card_background_enabled'], on: 'wall' }),
  ccDataIcon: slot('control', 'Mobile data icon, on', '#ff1dcd3a', { colors: ['cc:qs_miui_cellular_icon_enabled_color'], on: 'ccCardData', reads: true }),
  ccCardOff: slot('control', 'Card, off', '#66000000', { colors: ['cc:qs_card_disabled_color'], pictures: ['cc:qs_card_background_disabled'], on: 'wall' }),
  ccCardOffTitle: slot('control', 'Card title, off', W, { colors: ['cc:qs_card_primary_text_disabled_color'], on: 'ccCardOff', reads: true }),
  ccCardOffText: slot('control', 'Card text, off', '#80ffffff', { colors: ['cc:qs_card_secondary_text_disabled_color'], on: 'ccCardOff', reads: true }),
  ccCardNone: slot('control', 'Card, not available', '#66000000', { colors: ['cc:qs_card_unavailable_color'], pictures: ['cc:qs_card_background_unavailable'], on: 'wall' }),
  ccCardNoneTitle: slot('control', 'Card title, not available', '#4dffffff', { colors: ['cc:qs_card_primary_text_unavailable_color'], on: 'ccCardNone' }),
  ccCardNoneText: slot('control', 'Card text, not available', '#4dffffff', { colors: ['cc:qs_card_secondary_text_unavailable_color'], on: 'ccCardNone' }),
  ccMedia: slot('control', 'Player', '#66000000', { colors: ['cc:external_entry_background_color'], pictures: ['cc:media_player_background'], on: 'wall' }),
  ccMediaTitle: slot('control', 'Song title', W, { colors: ['cc:media_player_title_text_color'], on: 'ccMedia', reads: true }),
  ccMediaArtist: slot('control', 'Artist', '#80ffffff', { colors: ['cc:media_player_artist_text_color'], on: 'ccMedia', reads: true }),
  ccSlider: slot('control', 'Slider', '#66000000', { colors: ['cc:toggle_slider_progress_background_color'], pictures: ['cc:toggle_slider_background'], on: 'wall' }),
  ccSliderFill: slot('control', 'Slider level', '#ebffffff', { colors: ['cc:toggle_slider_progress_color'], pictures: ['cc:toggle_slider_progress_background'], on: 'ccSlider' }),
  ccSliderSun: slot('control', 'Brightness icon', '#ffff9f05', { colors: ['cc:toggle_slider_brightness_icon_color', 'cc:toggle_slider_icon_color'], on: 'ccSliderFill', reads: true }),
  ccSliderSound: slot('control', 'Volume icon', '#ff3482ff', { colors: ['cc:toggle_slider_volume_icon_color', 'cc:toggle_slider_icon_color'], on: 'ccSliderFill', reads: true }),
  ccEntry: slot('control', 'Smart Hub', '#66000000', { colors: ['cc:external_entry_background_color'], pictures: ['cc:external_entry_background'], on: 'wall' }),
  ccEntryText: slot('control', 'Smart Hub text', '#e6ffffff', { colors: ['cc:external_entry_primary_text_color'], on: 'ccEntry', reads: true }),
  ccOn: slot('control', 'Toggle, on', '#ebffffff', { colors: ['cc:qs_enabled_color'], pictures: ['cc:qs_background_enabled'], on: 'wall' }),
  ccOnIcon: slot('control', 'Icon, on', '#ff3482ff', { colors: ['cc:qs_icon_enabled_color'], on: 'ccOn', reads: true }),
  ccMuteIcon: slot('control', 'Silent icon, on', '#ffff4f3f', { colors: ['cc:qs_mute_icon_enabled_color'], on: 'ccOn', reads: true }),
  ccSaverIcon: slot('control', 'Battery saver icon, on', '#ffff9f05', { colors: ['cc:qs_power_safer_icon_enabled_color'], on: 'ccOn', reads: true }),
  ccOff: slot('control', 'Toggle, off', '#66000000', { colors: ['cc:qs_disabled_color'], pictures: ['cc:qs_background_disabled'], on: 'wall' }),
  ccOffIcon: slot('control', 'Icon, off', W, { colors: ['cc:qs_icon_disabled_color'], on: 'ccOff', reads: true }),
  ccWarn: slot('control', 'Toggle, warning', '#ffffb21d', { colors: ['cc:qs_warning_color'], pictures: ['cc:qs_background_warning'], on: 'wall' }),
  ccNone: slot('control', 'Toggle, not available', '#61000000', { colors: ['cc:qs_unavailable_color'], pictures: ['cc:qs_background_unavailable'], on: 'wall' }),
  ccNoneIcon: slot('control', 'Icon, not available', '#4dffffff', { colors: ['cc:qs_icon_unavailable_color'], on: 'ccNone' }),
  ccEdit: slot('control', 'Edit button', '#26000000', { colors: ['cc:qs_customize_entry_button_background_color'], pictures: ['cc:qs_customize_button_background'], on: 'wall' }),
  ccEditText: slot('control', 'Edit button text', '#e6ffffff', { colors: ['cc:qs_customize_entry_button_text_color', 'ui:qs_control_header_edit_color'], on: 'ccEdit', reads: true }),

  // ----- volume -----
  volPanel: slot('volume', 'Panel', '#ff6e6e6e', { colors: ['cc:miui_volume_expand_background', 'cc:miui_volume_expand_background_cc'], pictures: ['cc:o3_miui_volume_expand_background'], on: 'wall' }),
  volBar: slot('volume', 'Slider', ['#40e3e3e3', '#1fffffff'], { colors: ['cc:miui_volume_bg_color', 'cc:miui_volume_seekbar_bg_color_cc'], pictures: ['cc:o3_miui_volume_seekbar_backgroud_expand'], on: 'volPanel' }),
  volCollapsed: slot('volume', 'Small slider', ['#ff999b9d', '#ff2e2e31'], { colors: ['cc:miui_volume_bg_color_collapse'], pictures: ['cc:o3_miui_volume_seekbar_backgroud'], on: 'wall' }),
  volFill: slot('volume', 'Level', W, { colors: ['cc:miui_volume_color_accent'], on: 'volBar' }),
  volMuted: slot('volume', 'Level, silent', '#80ffffff', { colors: ['cc:miui_volume_disabled_color', 'cc:miui_volume_disabled_color_cc'], on: 'volBar' }),
  volIcon: slot('volume', 'Icon', '#ff3482ff', { colors: ['cc:vp_o3_volume_icon_normal'], on: 'volFill', reads: true }),
  volButton: slot('volume', 'Button, on', W, { colors: ['cc:vp_o3_volume_color_btn_selected', 'cc:miui_volume_color_btn_seleted', 'ui:miui_volume_color_btn_seleted'], on: 'volPanel' }),
  volButtonIcon: slot('volume', 'Silent icon, on', '#ffff4f3f', { colors: ['cc:vp_o3_silent_on'], on: 'volButton', reads: true }),
  volButtonOff: slot('volume', 'Button, off', ['#40e3e3e3', '#1fffffff'], { colors: ['cc:miui_volume_bg_color'], on: 'volPanel' }),
  volButtonOffIcon: slot('volume', 'Do not disturb icon, off', W, { colors: ['cc:vp_o3_dnd_off'], on: 'volButtonOff', reads: true }),
  volExpand: slot('volume', 'Expand button', '#99ffffff', { colors: ['cc:miui_volume_expand_button_color_blur', 'cc:miui_volume_expand_button_color_cc'], on: 'volCollapsed', reads: true }),

  // ----- home and recents -----
  homeLabel: slot('home', 'App name', '#e6ffffff', { colors: ['=home:icon_title_text'], on: 'wall' }),
  homeLabelDark: slot('home', 'App name on a light wallpaper', '#cc000000', { colors: ['=home:icon_title_text_dark'], on: 'wall' }),
  homeShadow: slot('home', 'App name shadow', '#4d000000', { colors: ['=home:icon_title_text_shadow'] }),
  homeShadowLight: slot('home', 'App name shadow on a light wallpaper', '#00000000', { colors: ['=home:icon_title_text_shadow_light'] }),
  homeSearch: slot('home', 'Search bar', '#26ffffff', { colors: ['=home:search_bar_bg_color_dark'], pictures: ['=home:bg_search_bar_dark'], on: 'wall' }),
  homeSearchLight: slot('home', 'Search bar on a light wallpaper', '#1a000000', { colors: ['=home:search_bar_bg_color_light'], pictures: ['=home:bg_search_bar_light'], on: 'wall' }),
  homeBadge: slot('home', 'Badge', '#fff22424', { colors: ['home:icon_notification_message_bg_color'], pictures: ['home:icon_notification_bg'], on: 'wall' }),
  homeBadgeText: slot('home', 'Badge number', W, { colors: ['=home:icon_message_text'], on: 'homeBadge', reads: true }),
  recentsTitle: slot('recents', 'App name', W, { colors: ['=home:task_manager_text'], on: 'wall', reads: true }),
  recentsMemory: slot('recents', 'Free memory', '#99ffffff', { colors: ['=home:txt_memory_info_color'], on: 'wall', reads: true }),
  recentsClear: slot('recents', 'Clear button', '#ffffffff', { pictures: ['home:btn_clear_all'], on: 'wall' }),
  recentsClearIcon: slot('recents', 'Clear icon', '#99000000', { on: 'recentsClear' }),

  // ----- settings -----
  setPage: slot('settings', 'Page', ['#fff7f7f7', '#ff000000'], { colors: ['set:main_page_background'], pictures: ['set:miuix_appcompat_settings_window_bg'] }),
  setTitle: slot('settings', 'Page title', ['#ff000000', '#f2ffffff'], { colors: appBar('set'), on: 'setPage', reads: true }),
  setSearch: slot('settings', 'Search box', ['#0f000000', '#24ffffff'], { colors: ['set:miuix_appcompat_edit_text_search_bg_solid', 'set:miuix_appcompat_edit_text_search_bg_color'], pictures: ['set:miuix_appcompat_search_mode_edit_text_bg'], on: 'setPage' }),
  setHint: slot('settings', 'Search hint', ['#4d000000', '#4dffffff'], { colors: ['set:miuix_appcompat_edit_text_search_hint_color'], on: 'setSearch', reads: true }),
  setCard: slot('settings', 'Card', ['#ffffffff', '#24ffffff'], { colors: ['set:miuix_recyclerview_card_group_background'], pictures: ['set:miuix_preference_card_group_background'], on: 'setPage' }),
  setGroup: slot('settings', 'Group title', ['#ff8c93b0', '#ff787e96'], { colors: ['set:miuix_preference_category_text_color'], on: 'setPage', reads: true }),
  setText: slot('settings', 'Setting', ['#ff000000', '#f2ffffff'], { colors: ['set:miuix_preference_primary_text_color'], on: 'setCard', reads: true }),
  setNote: slot('settings', 'Description', ['#99000000', '#80ffffff'], { colors: ['set:miuix_preference_secondary_text_color'], on: 'setCard', reads: true }),
  setValue: slot('settings', 'Value', ['#66000000', '#80ffffff'], { colors: ['set:miuix_preference_right_text_color_normal'], on: 'setCard', reads: true }),
  setArrow: slot('settings', 'Arrow', ['#4d000000', '#4dffffff'], { colors: ['set:miuix_appcompat_arrow_right_normal_fill_color'], on: 'setCard' }),
  setSwitchOn: slot('settings', 'Switch, on', ['#ff3482ff', '#ff277af7'], { colors: ['set:miuix_appcompat_sliding_button_bar_on', 'set:miuix_color_blue_light_primary_default'], on: 'setCard' }),
  setSwitchOff: slot('settings', 'Switch, off', ['#1a000000', '#33ffffff'], { colors: ['set:miuix_appcompat_sliding_button_bar_off_normal_color', 'set:miuix_appcompat_sliding_button_bar_off'], on: 'setCard' }),
  setChecked: slot('settings', 'Selected description', ['#ff3482ff', '#ff4788ff'], { colors: ['set:miuix_preference_secondary_text_color_checked'], on: 'setCard', reads: true }),

  // ----- phone -----
  telPage: slot('phone', 'Page', ['#ffffffff', '#ff000000'], { pictures: ['tel:miuix_appcompat_window_bg'] }),
  telTitle: slot('phone', 'Page title', ['#ff000000', '#f2ffffff'], { colors: ['tel:dialer_title_text_color', ...appBar('tel')], on: 'telPage', reads: true }),
  telName: slot('phone', 'Name', ['#ff000000', '#e6ffffff'], { colors: ['tel:contact_title_color'], on: 'telPage', reads: true }),
  telNote: slot('phone', 'Call details', ['#99000000', '#80ffffff'], { colors: ['tel:contact_subtitle_color'], on: 'telPage', reads: true }),
  telMissed: slot('phone', 'Missed call', '#fff22424', { colors: ['tel:missed_call_text'], on: 'telPage', reads: true }),
  telMatch: slot('phone', 'Matching digits', '#ff3482ff', { colors: ['tel:high_light_text', 'tel:t9_list_item_text_highlight'], on: 'telPage', reads: true }),
  telPad: slot('phone', 'Dial pad', ['#ffffffff', '#ff1c1c1e'], { pictures: ['tel:dialerpad_background'], on: 'telPage' }),
  telTyped: slot('phone', 'Typed number', '#ff1dcd3a', { colors: ['tel:contacts_accent_color'], on: 'telPad', reads: true }),
  telPlace: slot('phone', 'Number location', ['#99000000', '#80ffffff'], { colors: ['tel:dialer_digits_location_text_color'], on: 'telPad', reads: true }),
  // Theme pictures of the keys hold the digit and its letters.
  telKey: slot('phone', 'Key', ['#ff000000', '#e6ffffff'], { colors: ['tel:dialer_item_number_color'], pictures: ['tel:dial_num_*'], series: DIAL_KEYS, on: 'telPad', reads: true }),
  telLetters: slot('phone', 'Key letters', ['#66000000', '#66ffffff'], { colors: ['tel:dialer_item_letter_color'], pictures: ['tel:dial_num_2'], on: 'telPad', reads: true }),
  telDelete: slot('phone', 'Delete key', ['#66000000', '#66ffffff'], { pictures: ['tel:dialer_digits_clear_btn_os3', 'tel:dialer_digits_clear_btn', 'tel:dialer_digits_clear_btn_normal'], on: 'telPad' }),
  telMenu: slot('phone', 'Menu key', ['#99000000', '#99ffffff'], { pictures: ['tel:btn_dial_menu_bg', 'tel:dialer_btn_menu_dialpad_normal'], on: 'telPad' }),
  telHide: slot('phone', 'Hide keys', ['#99000000', '#99ffffff'], { pictures: ['tel:btn_close_dialpad', 'tel:dialer_btn_close_dialpad_normal'], on: 'telPad' }),
  telCall: slot('phone', 'Call button', '#ff1dcd3a', { pictures: ['tel:dialer_btn_call_bg'], on: 'telPad' }),
  telCallIcon: slot('phone', 'Call icon', W, { pictures: ['tel:dialer_btn_call_normal'], on: 'telCall' }),
  telTabs: slot('phone', 'Tab bar', ['#ffffffff', '#ff1c1c1e'], { pictures: ['tel:bottom_navigation_background'], on: 'telPage' }),
  telTab: slot('phone', 'Open tab', ['#ff000000', '#e6ffffff'], { colors: ['tel:miuix_navigator_bottom_tab'], on: 'telTabs', reads: true }),
  telTabOff: slot('phone', 'Other tab', ['#66000000', '#66ffffff'], { colors: ['tel:miuix_navigator_bottom_tab_unchecked'], on: 'telTabs', reads: true }),

  // ----- messages -----
  smsPage: slot('messages', 'Page', ['#ffffffff', '#ff000000'], { pictures: ['sms:miuix_appcompat_window_bg'] }),
  smsTitle: slot('messages', 'Page title', ['#ff000000', '#f2ffffff'], { colors: appBar('sms'), on: 'smsPage', reads: true }),
  // Themes have no name for it: the page's picture only shows behind the title.
  smsList: slot('messages', 'List', ['#ffffffff', '#ff000000'], { on: 'smsPage' }),
  smsSearch: slot('messages', 'Search box', ['#0f000000', '#24ffffff'], { colors: ['sms:miuix_appcompat_edit_text_search_bg_solid', 'sms:miuix_appcompat_edit_text_search_bg_color'], pictures: ['sms:miuix_appcompat_search_mode_edit_text_bg'], on: 'smsList' }),
  smsHint: slot('messages', 'Search hint', ['#4d000000', '#4dffffff'], { colors: ['sms:miuix_appcompat_edit_text_search_hint_color'], on: 'smsSearch', reads: true }),
  smsName: slot('messages', 'Name', ['#ff000000', '#e6ffffff'], { colors: ['sms:flat_list_title_color'], on: 'smsList', reads: true }),
  smsText: slot('messages', 'Last message', ['#99000000', '#80ffffff'], { colors: ['sms:list_secondary_text_color_normal_light_message', 'sms:list_secondary_text_color_normal'], on: 'smsList', reads: true }),
  smsUnread: slot('messages', 'Unread dot', '#fff22424', { colors: ['sms:unread_color'], on: 'smsList' }),
  smsNew: slot('messages', 'New message button', '#ff1dcd3a', { colors: ['sms:fab_bg_color'], pictures: ['sms:miuix_appcompat_fab_empty_holder'], on: 'smsList' }),
  chatPage: slot('chat', 'Page', ['#ffffffff', '#ff000000'], { pictures: ['sms:miuix_appcompat_window_bg'] }),
  chatName: slot('chat', 'Contact name', ['#ff000000', '#f2ffffff'], { colors: ['sms:recipient_text_color', ...appBar('sms')], on: 'chatPage', reads: true }),
  chatDate: slot('chat', 'Date', ['#66000000', '#66ffffff'], { colors: ['sms:conversation_date_color'], on: 'chatPage', reads: true }),
  chatIn: slot('chat', 'Received message', ['#0f000000', '#ff242424'], { colors: ['sms:message_bubble_in_bg_n'], pictures: ['sms:message_bubble_in_bg_n'], on: 'chatPage' }),
  chatInText: slot('chat', 'Received text', ['#e6000000', '#e6ffffff'], { colors: ['sms:text_color_message_in'], on: 'chatIn', reads: true }),
  chatOut: slot('chat', 'Sent message', '#ff3482ff', { colors: ['sms:mi_message_bubble_out_bg_n', 'sms:message_bubble_out_bg_n'], pictures: ['sms:mi_message_bubble_out_bg_n', 'sms:message_bubble_out_bg_n'], on: 'chatPage' }),
  chatOutText: slot('chat', 'Sent text', W, { colors: ['sms:text_color_message_out_mx', 'sms:text_color_message_out'], on: 'chatOut', reads: true }),
  chatLink: slot('chat', 'Link', '#ff3482ff', { colors: ['sms:text_color_message_in_highlight', 'sms:recommend_msg_color'], on: 'chatIn', reads: true }),
  chatBox: slot('chat', 'Message box', ['#0f000000', '#24ffffff'], { pictures: ['sms:compose_message_editor_bg'], on: 'chatPage' }),
  chatSend: slot('chat', 'Send button', '#ff28d244', { pictures: ['sms:ic_send_btn_n'], on: 'chatPage' }),
} satisfies Record<string, SlotDef>;

export type SlotId = keyof typeof DEFS;
export const SLOTS: Record<SlotId, SlotDef> = DEFS;
export const SLOT_IDS = Object.keys(DEFS) as SlotId[];

/**
 * The tiles drawn in the control center and the pictures HyperOS takes their
 * icons from (System UI part). It paints them in the icon colour, so only
 * their shape counts.
 */
export const TILES = {
  wifi: { label: 'Wi-Fi', on: 'ic_cc_qs_wifi_on', off: 'ic_cc_qs_wifi_off' },
  data: { label: 'Mobile data', on: 'ic_cc_qs_cellular_on', off: 'ic_cc_qs_cellular_off' },
  bluetooth: { label: 'Bluetooth', on: 'ic_cc_qs_bluetooth_on', off: 'ic_cc_qs_bluetooth_off' },
  hotspot: { label: 'Hotspot', on: 'ic_cc_qs_hotspot_on', off: 'ic_cc_qs_hotspot_off' },
  airplane: { label: 'Flight mode', on: 'ic_cc_qs_airplane_on', off: 'ic_cc_qs_airplane_off' },
  mute: { label: 'Silent', on: 'ic_cc_qs_mute_on', off: 'ic_cc_qs_mute_off' },
  flashlight: { label: 'Torch', on: 'ic_cc_qs_flashlight_on', off: 'ic_cc_qs_flashlight_off' },
  location: { label: 'Location', on: 'ic_cc_qs_location_on', off: 'ic_cc_qs_location_off' },
  power: { label: 'Battery saver', on: 'ic_cc_qs_power_save_on', off: 'ic_cc_qs_power_save_off' },
  rotation: { label: 'Rotation lock', on: 'ic_cc_qs_rotation_lock_on', off: 'ic_cc_qs_rotation_lock_off' },
  settings: { label: 'Settings', on: 'ic_cc_qs_settings', off: 'ic_cc_qs_settings' },
  nfc: { label: 'NFC', on: 'ic_cc_qs_nfc_on', off: 'ic_cc_qs_nfc_off' },
} as const;
export type TileId = keyof typeof TILES;

export interface ColorSource {
  /** Id of the colour row. */
  row: string;
  name: string;
}

export interface ResolvedSlot {
  /** Android notation; what is painted when there is no picture. */
  value: string;
  /** The theme colour behind `value`; null when HyperOS's own look is shown. */
  color: ColorSource | null;
  /** The theme colours this in light mode only, so a dark screen shows HyperOS's own look. */
  lightOnly: ColorSource | null;
  /** Drawn in place of the colour. */
  picture: FileInfo | null;
  /** The pictures of a series, by item; the first one is `picture` too. */
  series?: Record<string, FileInfo>;
}

export type ResolvedSlots = Record<SlotId, ResolvedSlot>;

/** A colour's row and value in one mode's file, undefined when it is not set there. A dark name leads to the row of its light one. */
export type ColorLookup = (part: string, name: string, mode: Mode) => { row: string; value: string } | undefined;

/** Look colours up by name. A name can be set for several packages; the part's own comes first. */
export function colorLookup(rows: ColorRow[], edits: ColorEdits = {}): ColorLookup {
  const byName = new Map<string, ColorRow[]>();
  for (const row of rows) {
    const key = `${row.part}\n${row.name}`;
    byName.set(key, [...(byName.get(key) ?? []), row].sort((a, b) => Number(a.pkg !== null) - Number(b.pkg !== null)));
  }
  return (part, name, mode) => {
    for (const row of byName.get(`${part}\n${name}`) ?? []) {
      const value = valueOf(row, mode, edits);
      if (value !== undefined && parseColor(value)) return { row: row.of ?? row.id, value };
    }
    return undefined;
  };
}

function parse(ref: string): { part: string; name: string; exact: boolean } {
  const exact = ref.startsWith('=');
  const [part, name] = ref.slice(exact ? 1 : 0).split(':');
  return { part: PARTS[part as keyof typeof PARTS], name, exact };
}

/** The names to look for in the files of a mode, best first. Dark mode never falls back to the light files. */
function namesFor(name: string, exact: boolean, mode: Mode): string[] {
  if (exact) return [name];
  const names = [`${name}_light`, name];
  return mode === 'light' ? names : names.map(darkName);
}

const DENSITY_RANK = ['xxhdpi', 'xxxhdpi', 'nxhdpi', 'xhdpi', 'hdpi', 'mdpi'];
const rank = (f: FileInfo) => DENSITY_RANK.indexOf(f.density ?? '') + 1 || 9;

const indexed = new WeakMap<FileInfo[], Map<string, FileInfo>>();
const DRAWN_PARTS: ReadonlySet<string> = new Set(Object.values(PARTS));

/** The theme's pictures by part, mode and name, best density for a 1080-pixel phone first. */
export function pictureIndex(files: FileInfo[]): Map<string, FileInfo> {
  const done = indexed.get(files);
  if (done) return done;
  const map = indexPictures(files, DRAWN_PARTS);
  indexed.set(files, map);
  return map;
}

/** The same for other parts of the theme. */
export function indexPictures(files: FileInfo[], parts: ReadonlySet<string>): Map<string, FileInfo> {
  const map = new Map<string, FileInfo>();
  for (const f of files) {
    if (f.kind !== 'image') continue;
    const [outer, inner] = splitNested(f.path);
    const part = inner === null ? outer.split('/')[0] : outer;
    if (!parts.has(part)) continue;
    const within = inner ?? outer.slice(part.length + 1);
    const key = `${part}\n${/^nightmode\//i.test(within) ? 'night' : 'light'}\n${fileName(f.path).toLowerCase().replace(/(\.9)?\.(png|webp|jpe?g)$/, '')}`;
    const known = map.get(key);
    if (!known || rank(f) < rank(known)) map.set(key, f);
  }
  return map;
}

/** Every name the spots know, in both modes: what each colour and picture of an app paints. */
export function spotNames(): { slot: SlotId; kind: 'color' | 'picture'; part: string; name: string }[] {
  const out: { slot: SlotId; kind: 'color' | 'picture'; part: string; name: string }[] = [];
  for (const slot of SLOT_IDS) {
    const { colors = [], pictures = [], series = [''] } = SLOTS[slot];
    const add = (kind: 'color' | 'picture', ref: string) => {
      const { part, name, exact } = parse(ref);
      for (const n of new Set([...namesFor(name, exact, 'light'), ...namesFor(name, exact, 'night')])) out.push({ slot, kind, part, name: n });
    };
    for (const ref of colors) add('color', ref);
    for (const ref of pictures) for (const item of series) add('picture', ref.replace('*', item));
  }
  return out;
}

/** Colours that real themes only know with a light and a dark version, apart from the ones named `miuix_…`. */
const TWO_NAMES = new Set(['notification_primary_text_color', 'notification_secondary_text_color', 'list_secondary_text_color_normal']);

/** Every name a spot's colour goes by, best first, as real themes spell them: names in light mode. */
export function colorNames(id: SlotId): { part: string; name: string }[] {
  return (SLOTS[id].colors ?? []).map((ref) => {
    const { part, name } = parse(ref);
    const versions = TWO_NAMES.has(name) || (name.startsWith('miuix_') && !name.includes('_light'));
    return { part, name: versions ? `${name}_light` : name };
  });
}

/** Where a spot's own colour goes when the theme has none yet; null when HyperOS has no name for it. */
export const colorHome = (id: SlotId): { part: string; name: string } | null => colorNames(id)[0] ?? null;

/** Pictures of apps that come without a light and a dark version, unlike the others named `miuix_…`. */
const ONE_NAME = new Set(['miuix_appcompat_fab_empty_holder']);

/**
 * The files of a spot's picture, by their names in light mode (`darkName` gives
 * the other ones): those the theme has, or the one it would get. Null when a
 * spot takes no picture of its own.
 */
export function pictureNames(id: SlotId, inTheme: (part: string, name: string) => boolean): { part: string; names: string[] } | null {
  const { pictures, series } = SLOTS[id];
  if (!pictures?.length || series) return null;
  const refs = pictures.map(parse);
  const part = refs[0].part;
  const found = refs.flatMap((r) => namesFor(r.name, r.exact, 'light')).filter((name) => inTheme(part, name));
  // Pictures that belong to another spot as well are left to it.
  const own = found.filter((name) => !SLOT_IDS.some((other) => other !== id && SLOTS[other].pictures?.some((ref) => parse(ref).name === name && parse(ref).part === part)));
  if (found.length) return { part, names: own.length ? own : found };
  const { name } = refs[refs.length - 1];
  return { part, names: [name.startsWith('miuix_') && !ONE_NAME.has(name) ? `${name}_light` : name] };
}

export function resolveSlots(mode: Mode, colors: ColorLookup, pictures: Map<string, FileInfo>): ResolvedSlots {
  const out = {} as ResolvedSlots;
  const pictureOf = (refs: string[], item = ''): FileInfo | null => {
    for (const ref of refs) {
      const { part, name, exact } = parse(ref.replace('*', item));
      for (const candidate of namesFor(name, exact, mode)) {
        const found = pictures.get(`${part}\n${mode}\n${candidate}`);
        if (found) return found;
      }
    }
    return null;
  };
  const colorOf = (refs: string[], from: Mode) => {
    for (const ref of refs) {
      const { part, name, exact } = parse(ref);
      for (const candidate of namesFor(name, exact, from)) {
        const found = colors(part, candidate, from);
        if (found) return { ...found, name: candidate };
      }
    }
    return null;
  };
  for (const id of SLOT_IDS) {
    const def = SLOTS[id];
    const found = colorOf(def.colors ?? [], mode);
    const color = found && { row: found.row, name: found.name };
    const value = found?.value ?? def.base[mode === 'light' ? 0 : 1];
    const light = mode === 'night' && !color ? colorOf(def.colors ?? [], 'light') : null;
    const lightOnly = light && { row: light.row, name: light.name };
    const refs = def.pictures ?? [];
    if (def.series) {
      const series = Object.fromEntries(def.series.map((item) => [item, pictureOf(refs, item)]).filter(([, file]) => file)) as Record<string, FileInfo>;
      out[id] = { value, color, lightOnly, picture: Object.values(series)[0] ?? null, series };
      continue;
    }
    let picture = pictureOf(refs);
    // Cards and search boxes of apps are painted from their colour when the theme sets one.
    if (picture && color && COLOR_FIRST.has(id)) picture = null;
    out[id] = { value, color, lightOnly, picture };
  }
  return out;
}

const COLOR_FIRST = new Set<SlotId>(['setCard']);

/** Every spot a theme colour paints, by row id. */
export function drawnSlots(resolved: ResolvedSlots): Map<string, SlotId[]> {
  const map = new Map<string, SlotId[]>();
  for (const id of SLOT_IDS) {
    const c = resolved[id].color;
    if (!c) continue;
    map.set(c.row, [...(map.get(c.row) ?? []), id]);
  }
  return map;
}

export interface ReadIssue {
  slot: SlotId;
  ratio: number;
}

/** The opaque colour of a spot and everything under it, or null while a picture's colour is unknown. */
function painter(wall: string, paint: (id: SlotId) => string | undefined) {
  const memo = new Map<SlotId, string | null>();
  const behind = (on: string | undefined): string | null => {
    if (on === undefined) return '#ff000000';
    if (on === 'wall') return wall;
    const id = on as SlotId;
    if (memo.has(id)) return memo.get(id)!;
    const own = paint(id);
    const under = behind(SLOTS[id].on);
    const color = own && under ? flatten(own, under) : null;
    memo.set(id, color);
    return color;
  };
  return behind;
}

/**
 * Text and icons that are hard to make out on what is behind them. `middle`
 * gives a picture's colour (Android notation) where text stands on it; spots
 * on pictures it does not know yet are left out. HyperOS dims some text on
 * purpose, so a spot only counts when it is fainter than HyperOS draws it.
 */
export function readIssues(resolved: ResolvedSlots, mode: Mode, wall: string, middle: (file: FileInfo) => string | undefined): ReadIssue[] {
  const stock = (id: SlotId) => SLOTS[id].base[mode === 'light' ? 0 : 1];
  const behind = painter(wall, (id) => (resolved[id].picture ? middle(resolved[id].picture!) : resolved[id].value));
  const stockBehind = painter('#ff404040', stock);
  const issues: ReadIssue[] = [];
  for (const id of SLOT_IDS) {
    const def = SLOTS[id];
    if (!def.reads) continue;
    const r = resolved[id];
    // Only what the theme decides: its own text colour, or its own background.
    const card = def.on && def.on !== 'wall' ? resolved[def.on as SlotId] : null;
    if (r.picture || (!r.color && !card?.color && !card?.picture)) continue;
    // Colours the theme hides on purpose are not a mistake.
    if ((parseColor(r.value)?.alpha ?? 0) === 0) continue;
    const under = behind(def.on);
    if (!under) continue;
    const ratio = contrast(r.value, under);
    const limit = Math.min(MIN_CONTRAST, contrast(stock(id), stockBehind(def.on)!) * 0.9);
    if (ratio < limit) issues.push({ slot: id, ratio });
  }
  return issues;
}
