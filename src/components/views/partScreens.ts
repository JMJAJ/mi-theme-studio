// Which drawn screen shows the parts of the theme that are otherwise only files.
import type { SurfaceId } from '../../lib/surfacePreview';
import { goTo } from '../../state/actions';
import { useColors } from '../../state/colors';

export const PART_SCREEN: Record<string, SurfaceId | undefined> = {
  systemui: 'control',
  settings: 'settings',
  home: 'home',
  apps: 'phone',
};

/** Open the screen editor on the screen this part paints. */
export function editOnPhone(part: string) {
  const surface = PART_SCREEN[part];
  if (surface) useColors.setState({ surface });
  goTo('design', 'screens');
}
