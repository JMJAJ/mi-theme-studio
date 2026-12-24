// What people call a part of a theme, from its component id or the name of its archive.
import { knownApp } from './appCatalog';
import { AREA } from './stockModel';

const NAMES: Record<string, string> = {
  previews: 'Preview pictures',
  wallpapers: 'Wallpaper',
  lockscreen: 'Lock screen',
  aod: 'Always-on display',
  icons: 'Icons',
  systemui: 'Status bar & notifications',
  framework: 'System colours and controls',
  settings: 'Settings',
  home: 'Home screen',
  fonts: 'Font',
  sounds: 'Sounds',
  boot: 'Boot animation',
};

export function partName(part: string): string {
  if (NAMES[part]) return NAMES[part];
  // clock_2x4 is two rows of four: the widget people know as 4×2.
  const grid = /^(clock|widget|photoframe)_(\d)x(\d)$/i.exec(part);
  if (grid) return `${grid[3]}×${grid[2]} ${{ clock: 'clock', widget: 'widget', photoframe: 'photo frame' }[grid[1].toLowerCase()]}`;
  return AREA[part] ?? knownApp(part)?.label ?? part;
}
