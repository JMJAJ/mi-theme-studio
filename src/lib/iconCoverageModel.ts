// Which apps get an icon of the theme's own, and what the others will look
// like, worked out from file names the way the phone looks icons up.
import { KNOWN_APPS, knownApp } from './appCatalog';
import { PIECE_FILES, type Piece } from './iconMask';
import { fileName } from './paths';
import type { DeviceApp, FileInfo } from './types';

export interface CoverageApp {
  label: string;
  /** Names its icon can have; one of them is enough. */
  packages: string[];
  system: boolean;
}

/**
 * `own`: the theme has its icon. `part`: only for one of its screens, so the
 * app's main icon may still be its own. `mask`: the app's own icon, drawn with
 * the theme's plate and shape. `stock`: just as without the theme.
 */
export type Covered = 'own' | 'part' | 'mask' | 'stock';

export interface CoverageRow {
  app: CoverageApp;
  state: Covered;
  /** The icon in the theme. */
  file: FileInfo | null;
}

export interface Coverage {
  rows: CoverageRow[];
  count: Record<Covered, number>;
  /** Icons for apps that are not in the list, by package. */
  others: string[];
  /** The pieces the theme puts around icons it does not have. */
  pieces: Piece[];
}

const PIECES = Object.keys(PIECE_FILES) as Piece[];
const ICON = /\.(png|webp|jpe?g)$/i;
/** `com.app`, but not `icon_mask` or `icon_folder`. */
const NAMED = /^[a-z]\w*(\.\w+)+(#.+)?$/i;

/** The phone's apps as the report counts them. */
export const phoneApps = (apps: DeviceApp[]): CoverageApp[] => apps.map((a) => ({ label: a.label, packages: [a.package], system: a.system }));
/** Without a phone: apps people usually have. */
export const usualApps = (): CoverageApp[] => KNOWN_APPS.map((a) => ({ label: a.label, packages: a.packages, system: a.group === 'Xiaomi' }));

/** The package an icon's name is about: activities (`com.app.ui.Main`, `com.app#org.x.Main`) belong to their app. */
function owner(name: string, packages: ReadonlySet<string>): string {
  const [pkg, activity] = name.split('#');
  if (activity || packages.has(pkg) || knownApp(pkg)) return pkg;
  const parts = pkg.split('.');
  for (let n = parts.length - 1; n > 1; n--) {
    const shorter = parts.slice(0, n).join('.');
    if (packages.has(shorter)) return /^[A-Z]/.test(parts[parts.length - 1]) ? shorter : pkg;
  }
  return pkg;
}

/** Which of `apps` the theme's icons cover. `files` are those of the icons part. */
export function iconCoverage(apps: CoverageApp[], files: FileInfo[]): Coverage {
  const icons = new Map<string, FileInfo>();
  const pieces = new Set<Piece>();
  for (const f of files) {
    if (!ICON.test(f.path)) continue;
    const name = fileName(f.path).replace(ICON, '');
    const piece = PIECES.find((p) => PIECE_FILES[p] === name);
    if (piece) pieces.add(piece);
    else if (NAMED.test(name) && !icons.has(name)) icons.set(name, f);
  }
  const packages = new Set(apps.flatMap((a) => a.packages));
  const parts = new Map<string, FileInfo>();
  const others = new Set<string>();
  for (const [name, file] of icons) {
    if (packages.has(name)) continue;
    const pkg = owner(name, packages);
    if (packages.has(pkg)) parts.set(pkg, parts.get(pkg) ?? file);
    else others.add(pkg);
  }
  const masked = pieces.size > 0;
  const rows = apps.map((app): CoverageRow => {
    const find = (from: Map<string, FileInfo>) => app.packages.map((p) => from.get(p)).find((f) => f) ?? null;
    const own = find(icons);
    const part = own ?? find(parts);
    return { app, state: own ? 'own' : part ? 'part' : masked ? 'mask' : 'stock', file: part };
  });
  const count: Record<Covered, number> = { own: 0, part: 0, mask: 0, stock: 0 };
  for (const r of rows) count[r.state]++;
  return { rows, count, others: [...others].sort(), pieces: PIECES.filter((p) => pieces.has(p)) };
}

export const COVERED: Record<Covered, { label: string; hint: string }> = {
  own: { label: 'Own icon', hint: 'The theme has an icon for the app' },
  part: { label: 'Some screens', hint: "The theme has an icon for one of the app's screens, but none for the app itself" },
  mask: { label: 'On the plate', hint: "The app's own icon, put on the theme's plate" },
  stock: { label: 'Untouched', hint: "The app's own icon, just as without the theme" },
};

/** The report as text, to paste into a note or a to-do list. */
export function coverageText({ rows, count, others }: Coverage, theme: string, phone: boolean): string {
  const lines = [`Icon coverage of ${theme}`, `Checked against ${rows.length} ${phone ? 'apps on the phone' : 'well-known apps'}`, ''];
  for (const state of ['own', 'part', 'mask', 'stock'] as const) if (count[state]) lines.push(`${COVERED[state].label}: ${count[state]}`);
  if (others.length) lines.push(`Icons for other apps: ${others.length}`);
  const missing = rows.filter((r) => r.state !== 'own');
  if (missing.length) lines.push('', 'No icon of their own:', ...missing.map((r) => `- ${r.app.label} (${r.app.packages[0]}.png)`));
  return `${lines.join('\n')}\n`;
}
