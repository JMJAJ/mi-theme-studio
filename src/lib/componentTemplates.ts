// New parts for a theme, made from nothing: complete layouts for the parts that
// are drawn (lock screen, home clock, always-on display) and colour files for
// apps and system parts. Each is a set of files that opens, draws and exports
// as it is, and is changed from there like any other part.
import { darkName } from './colorTokens';
import type { SchemeColor } from './colorScheme';
import { AOD_DESCRIPTION, AOD_STARTERS, LOCK_STARTERS, widgetStarters, type ClockRows, type LockStarter } from './lockStarters';
import { NESTED_SEP } from './paths';
import { setValues } from './themeValues';

/** The parts that have layouts to start from, by their component id. */
export type DrawnPart = 'lockscreen' | 'widgets' | 'aod';

/** A file of a new part, by its path inside the part's archive. */
export interface TemplateFile {
  path: string;
  text: string;
}

export interface PartTemplate {
  id: string;
  label: string;
  hint: string;
  /** The archive at the package root it lives in. */
  root: string;
  files: TemplateFile[];
}

/** One with a layout: `xml` is what the phone draws. */
export interface LayoutTemplate extends PartTemplate {
  xml: string;
  /** Path of the layout inside the archive. */
  layout: string;
}

const drawn = ({ id, label, hint, xml }: LockStarter, root: string, layout: string, others: TemplateFile[] = []): LayoutTemplate => ({ id, label, hint, xml, root, layout, files: [...others, { path: layout, text: xml }] });

/** Layouts to start a part from; `rows` is how high a home clock is. */
export function layoutTemplates(part: DrawnPart, rows: ClockRows = 2): LayoutTemplate[] {
  if (part === 'lockscreen') return LOCK_STARTERS.map((s) => drawn(s, 'lockscreen', 'advance/manifest.xml'));
  // The phone names a clock after its rows and columns, in that order.
  if (part === 'widgets') return widgetStarters(rows).map((s) => drawn(s, `clock_${rows}x4`, 'manifest.xml'));
  return AOD_STARTERS.map((s) => drawn(s, 'aod', 'content/manifest.xml', [{ path: 'aod_description.xml', text: AOD_DESCRIPTION }]));
}

// ---------- apps and system parts ----------

export interface AppPart {
  id: string;
  label: string;
}
export const APP_GROUPS: { label: string; parts: AppPart[] }[] = [
  {
    label: 'System',
    parts: [
      { id: 'com.android.systemui', label: 'Status bar & shade' },
      { id: 'miui.systemui.plugin', label: 'Control center & volume' },
      { id: 'com.miui.notification', label: 'Notifications' },
      { id: 'com.miui.home', label: 'Home screen' },
      { id: 'com.android.settings', label: 'Settings' },
      { id: 'framework-res', label: 'Android resources' },
      { id: 'framework-miui-res', label: 'HyperOS resources' },
    ],
  },
  {
    label: 'Apps',
    parts: [
      { id: 'com.android.contacts', label: 'Phone & Contacts' },
      { id: 'com.android.incallui', label: 'Call screen' },
      { id: 'com.android.mms', label: 'Messages' },
      { id: 'com.miui.securitycenter', label: 'Security' },
      { id: 'com.android.thememanager', label: 'Themes' },
      { id: 'com.miui.gallery', label: 'Gallery' },
      { id: 'com.android.camera', label: 'Camera' },
      { id: 'com.android.fileexplorer', label: 'File manager' },
      { id: 'com.mi.android.globalFileexplorer', label: 'File manager (global)' },
      { id: 'com.android.deskclock', label: 'Clock' },
      { id: 'com.android.calendar', label: 'Calendar' },
      { id: 'com.miui.weather2', label: 'Weather' },
      { id: 'com.miui.notes', label: 'Notes' },
      { id: 'com.miui.calculator', label: 'Calculator' },
      { id: 'com.android.soundrecorder', label: 'Recorder' },
      { id: 'com.miui.screenrecorder', label: 'Screen recorder' },
      { id: 'com.miui.player', label: 'Music' },
      { id: 'com.miui.videoplayer', label: 'Video' },
      { id: 'com.miui.compass', label: 'Compass' },
      { id: 'com.xiaomi.scanner', label: 'Scanner' },
      { id: 'com.mi.globalbrowser', label: 'Browser' },
      { id: 'com.android.updater', label: 'System updater' },
      { id: 'com.miui.packageinstaller', label: 'App installer' },
      { id: 'com.xiaomi.account', label: 'Xiaomi Account' },
      { id: 'com.miui.cleaner', label: 'Cleaner' },
    ],
  },
];
export const APP_PARTS = APP_GROUPS.flatMap((g) => g.parts);

/** What is wrong with a package name as the name of a part, or null when it can be one. */
export function badPart(name: string): string | null {
  const id = name.trim();
  if (!id) return 'Type the app’s package name';
  if (/^framework(-\w+)*-res$/.test(id)) return null;
  return /^[A-Za-z]\w*(\.[A-Za-z]\w*)+$/.test(id) ? null : 'A package name looks like com.miui.weather2';
}

const LIGHT = 'theme_values.xml';
const NIGHT = 'nightmode/theme_values.xml';

const emptyValues = (id: string, night: boolean) => `<?xml version='1.0' encoding='utf-8' standalone='yes'?>
<MIUI_Theme_Values>
    <!-- Colours ${id} shows in ${night ? 'dark' : 'light'} mode, by the names its own resources have, like this:
         <color name="miuix_color_blue_${night ? 'dark' : 'light'}_primary_default">#ff3482ff</color> -->
</MIUI_Theme_Values>
`;

/** An app's or system part's colour files for light and dark mode, with colours in them or ready for them. */
export function appTemplate(id: string, colors: SchemeColor[] = []): PartTemplate {
  const mine = colors.filter((c) => c.part === id);
  const known = APP_PARTS.find((p) => p.id === id);
  const file = (path: string, night: boolean): TemplateFile => ({
    path,
    text: mine.length ? setValues('', 'color', Object.fromEntries(mine.map((c) => (night ? [darkName(c.name), c.night] : [c.name, c.light])))) : emptyValues(id, night),
  });
  return { id, label: known?.label ?? id, hint: '', root: id, files: [file(LIGHT, false), file(NIGHT, true)] };
}

// ---------- into the theme ----------

/** The paths of a theme that belong to a part, packed or as a plain folder. */
export const pathsIn = (paths: Iterable<string>, root: string): string[] => {
  const heads = [`${root}${NESTED_SEP}`, `${root}/`].map((h) => h.toLowerCase());
  return [...paths].filter((p) => heads.some((h) => p.toLowerCase().startsWith(h)));
};

export interface Placed {
  files: TemplateFile[];
  /** Files of the part the theme has now that the new one does without. */
  remove: string[];
}

/** Where a template's files go in a theme, in place of the part it has. */
export function placeTemplate(template: PartTemplate, paths: Iterable<string>): Placed {
  const old = pathsIn(paths, template.root);
  // A theme that is still unpacked keeps its folders.
  const folder = old.length > 0 && old.every((p) => !p.toLowerCase().startsWith(`${template.root}${NESTED_SEP}`.toLowerCase()));
  const files = template.files.map((f) => ({ path: `${template.root}${folder ? '/' : NESTED_SEP}${f.path}`, text: f.text }));
  const kept = new Set(files.map((f) => f.path.toLowerCase()));
  return { files, remove: old.filter((p) => !kept.has(p.toLowerCase())) };
}
