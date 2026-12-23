// What the Theme Mixer is about to do: which theme each part and each app icon
// comes from, and the file changes that follow. Kept apart from the dialog so it
// can be tested.
import { fileName, partPaths, splitNested } from './paths';
import type { CompositionRequest, FileInfo, ProjectSnapshot, Slot } from './types';

export interface MixTheme {
  slot: Slot;
  snapshot: ProjectSnapshot;
}

/** Where one app's icon comes from; `none` leaves the app without one. */
export type IconSource = Slot | 'none';

export interface MixChoice {
  lock: Slot;
  /** Files of the chosen lock screen to leave out. */
  lockWithout: Set<string>;
  /** Also take the lock wallpaper of the theme the lock screen comes from. */
  lockWallpaper: boolean;
  icons: Slot;
  /** Keep the open theme's icon for apps the chosen set does not cover. */
  fillGaps: boolean;
  /** Icons picked by hand, by app. */
  picks: Record<string, IconSource>;
}

export const NO_CHANGE: MixChoice = { lock: 'main', lockWithout: new Set(), lockWallpaper: true, icons: 'main', fillGaps: false, picks: {} };

/** Pictures in an icon archive that style every icon instead of being one app's icon. */
const STYLE = /^(icon_|folder_|status_bar_|statusbar_)/i;

/** What an icon file is named after (a package or an activity), or null for masks, folders and settings shared by all icons. */
export function iconName(path: string): string | null {
  const inner = splitNested(path)[1] ?? path.replace(/^icons\//i, '');
  // Animated icons are a folder of files per app: fancy_icons/com.app/manifest.xml.
  const animated = inner.match(/^[a-z_]*icons\/([^/]+)\/./i);
  if (animated) return animated[1];
  if (!/^res\/drawable[^/]*\/[^/]+\.(png|webp|jpg)$/i.test(inner)) return null;
  const name = fileName(inner).replace(/\.[a-z]+$/i, '');
  return STYLE.test(name) || name.endsWith('.9') ? null : name;
}

/** `com.app.ui.MainActivity`, or `com.app#other.MainActivity`: the icon of one activity, which the phone looks up before the app's. */
const isActivity = (name: string) => name.includes('#') || /\.[A-Z][^.]*$/.test(name);
/** Phone and Contacts are one package with two icons on the home screen. */
export const DIALER = 'com.android.contacts.activities.TwelveKeyDialer';
const isDialer = (name: string) => /^com\.android\.contacts[.#].*(Dial|Call)/.test(name) && !/ContactsEntryActivity$/.test(name);

function appOf(name: string, packages: Set<string>): string {
  if (isDialer(name)) return DIALER;
  if (name.includes('#')) return name.split('#')[0];
  if (!isActivity(name)) return name;
  for (let end = name.lastIndexOf('.'); end > 0; end = name.lastIndexOf('.', end - 1)) if (packages.has(name.slice(0, end))) return name.slice(0, end);
  return name;
}

export interface IconSet {
  /** Every file of each app: all densities, activities and animation frames belong together. */
  apps: Map<string, FileInfo[]>;
  style: FileInfo[];
}

/** The icons of each theme by app. Taken together, as one theme may name the package another only has an activity of. */
export function iconSets(themes: MixTheme[]): Map<Slot, IconSet> {
  const named = themes.map((t) => ({ slot: t.slot, files: t.snapshot.files.filter((f) => f.component === 'icons').map((file) => ({ file, name: iconName(file.path) })) }));
  const packages = new Set<string>();
  for (const t of named) for (const { name } of t.files) if (name && (name.includes('#') || !isActivity(name))) packages.add(name.split('#')[0]);
  return new Map(
    named.map(({ slot, files }) => {
      const set: IconSet = { apps: new Map(), style: [] };
      for (const { file, name } of files) {
        if (name === null) {
          set.style.push(file);
          continue;
        }
        const app = appOf(name, packages);
        if (set.apps.has(app)) set.apps.get(app)!.push(file);
        else set.apps.set(app, [file]);
      }
      return [slot, set];
    }),
  );
}

const DENSITIES = ['xxxhdpi', 'xxhdpi', 'nxhdpi', 'xhdpi', 'hdpi', 'mdpi'];

/** The picture to show for an app: the sharpest one the phone would use, else the biggest animation frame. */
export function iconPicture(app: string, files: FileInfo[]): FileInfo | undefined {
  const images = files.filter((f) => f.kind === 'image');
  const rank = (f: FileInfo) => DENSITIES.indexOf(f.density ?? '') + 1 || 9;
  const sharpest = (list: FileInfo[]) => list.sort((a, b) => rank(a) - rank(b))[0];
  const still = images.filter((f) => /\/drawable[^/]*\/[^/]+$/i.test(f.path));
  const activities = still.filter((f) => iconName(f.path) !== app);
  // A single activity icon is the launcher's; of several there is no telling, so the app's own is the better guess.
  const launcher = new Set(activities.map((f) => iconName(f.path))).size === 1 ? sharpest(activities) : undefined;
  return launcher ?? sharpest(still.filter((f) => iconName(f.path) === app)) ?? sharpest(activities) ?? images.sort((a, b) => (b.width ?? 0) * (b.height ?? 0) - (a.width ?? 0) * (a.height ?? 0))[0];
}

const GENERIC = /^(com|org|net|android|app|apps|main|mobile|client|activity|activities|ui|launcher|phone|global|lite|google|miui|xiaomi)$/i;

/** A readable name for an app nothing better is known about: `com.instagram.android` is Instagram. */
export function appName(app: string): string {
  const words = app.split(/[.#]/).filter(Boolean);
  const word = [...words].reverse().find((w) => w.length > 2 && !GENERIC.test(w)) ?? words[words.length - 1] ?? app;
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/** The theme's own lock wallpaper, when it ships one apart from the home wallpaper. */
export function lockWallpaperFile(files: FileInfo[]): FileInfo | undefined {
  return files.find((f) => f.component === 'wallpapers' && f.kind === 'image' && /^default_lock_wallpaper\./i.test(fileName(f.path)));
}

export interface Mix {
  /** Null when nothing would change. */
  request: CompositionRequest | null;
  /** Every app in any of the themes, and where its icon ends up coming from. */
  icons: Map<string, IconSource>;
  /** Apps that have an icon now and would not after. */
  lost: string[];
  /** Whether the lock wallpaper is replaced too. */
  takesWallpaper: boolean;
}

/** `themes[0]` is the open theme. */
export function planMix(themes: MixTheme[], sets: Map<Slot, IconSet>, choice: MixChoice): Mix {
  const main = themes[0].snapshot;
  const mine: IconSet = sets.get('main') ?? { apps: new Map(), style: [] };
  const base = sets.get(choice.icons) ?? mine;
  const remove = new Set<string>();
  const take = new Map<Slot, string[]>(themes.slice(1).map((t) => [t.slot, []]));

  let takesWallpaper = false;
  const lockTheme = themes.find((t) => t.slot === choice.lock);
  if (lockTheme && lockTheme.slot !== 'main') {
    partPaths(main, 'lockscreen').forEach((p) => remove.add(p));
    const files = take.get(lockTheme.slot)!;
    for (const f of lockTheme.snapshot.files) if (f.component === 'lockscreen' && !choice.lockWithout.has(f.path)) files.push(f.path);
    const wall = choice.lockWallpaper ? lockWallpaperFile(lockTheme.snapshot.files) : undefined;
    if (wall) {
      takesWallpaper = true;
      files.push(wall.path);
      // The same wallpaper under another extension would be a second one.
      for (const f of main.files) if (f.component === 'wallpapers' && /^default_lock_wallpaper\./i.test(fileName(f.path))) remove.add(f.path);
    }
  }

  const icons = new Map<string, IconSource>();
  for (const t of themes) for (const app of sets.get(t.slot)?.apps.keys() ?? []) icons.set(app, 'none');
  for (const app of icons.keys()) {
    const pick = choice.picks[app];
    if (pick && (pick === 'none' || sets.get(pick)?.apps.has(app))) icons.set(app, pick);
    else if (base.apps.has(app)) icons.set(app, choice.icons);
    else if (choice.fillGaps && mine.apps.has(app)) icons.set(app, 'main');
  }
  const lost: string[] = [];
  let keepsIcons = choice.icons === 'main' && mine.style.length > 0;
  const dropped: string[] = [];
  for (const [app, from] of icons) {
    const files = mine.apps.get(app);
    if (files && from === 'main') keepsIcons = true;
    else if (files) {
      dropped.push(...files.map((f) => f.path));
      if (from === 'none') lost.push(app);
    }
    if (from !== 'main' && from !== 'none') take.get(from)?.push(...sets.get(from)!.apps.get(app)!.map((f) => f.path));
  }
  if (choice.icons !== 'main') {
    dropped.push(...mine.style.map((f) => f.path));
    take.get(choice.icons)?.push(...base.style.map((f) => f.path));
  }
  // Nothing of the old set stays: drop the whole archive, not file by file.
  (dropped.length && !keepsIcons ? partPaths(main, 'icons') : dropped).forEach((p) => remove.add(p));

  const sources = [...take].filter(([, selection]) => selection.length).map(([slot, selection]) => ({ id: slot, selection }));
  return {
    request: sources.length || remove.size ? { sources, remove: [...remove], policy: 'overwrite' } : null,
    icons,
    lost,
    takesWallpaper,
  };
}
