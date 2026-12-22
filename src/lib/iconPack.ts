// Which apps an icon pack import covers. Kept apart from the dialog so it can be tested.
import { fileName } from './paths';

/** Package an icon file is for: `com.app.png` or `com.app#Activity.png`. */
export function iconPackage(path: string) {
  return fileName(path).replace(/\.(png|webp|jpg)$/i, '').split('#')[0];
}

/** Well-known apps, for samples when no phone is connected. */
const FAMILIAR = [
  'com.android.camera', 'com.miui.gallery', 'com.android.settings', 'com.android.contacts', 'com.android.mms', 'com.android.calendar',
  'com.android.deskclock', 'com.android.chrome', 'com.android.vending', 'com.google.android.gm', 'com.google.android.youtube', 'com.google.android.apps.maps',
  'com.whatsapp', 'com.instagram.android', 'org.telegram.messenger', 'com.spotify.music', 'com.discord', 'org.mozilla.firefox', 'org.videolan.vlc',
];

export interface PackChoice {
  /** Packages the pack covers. */
  covered: string[];
  /** Packages on the phone, or null for every app in the pack. */
  phone: string[] | null;
  /** Packages the theme has an icon for, or null to replace those too. */
  keep: Set<string> | null;
}

/** Packages whose icons are imported. */
export function packagesToImport({ covered, phone, keep }: PackChoice): string[] {
  const wanted = phone && new Set(phone);
  return covered.filter((p) => (!wanted || wanted.has(p)) && !keep?.has(p));
}

/** Up to `count` packages to show, the best known first. */
export function samplePackages(packages: string[], count: number): string[] {
  const has = new Set(packages);
  const known = FAMILIAR.filter((p) => has.has(p));
  const rest = packages.filter((p) => !known.includes(p));
  // Spread over the list, which is alphabetical: neighbours are often one maker's apps.
  const missing = Math.max(0, count - known.length);
  const step = Math.max(1, Math.floor(rest.length / Math.max(1, missing)));
  return [...known, ...rest.filter((_, i) => i % step === 0)].slice(0, count);
}
