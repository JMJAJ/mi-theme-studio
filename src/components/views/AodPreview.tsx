// The phone with its screen off: the theme's own always-on display when it has
// one, or a plain clock where the phone would show the style picked in its
// settings. Only a picture of it; the lock screen fades into it and back.
import { useMemo } from 'react';
import type { RunView } from '../../lib/mamlRuntime';
import { formatDate } from '../../lib/maml';
import { useStore } from '../../state/store';
import { MamlCanvas, useMamlScene } from './MamlPreview';

const AOD = /(^|\/)(com\.miui\.)?aod[^/]*\/(.*\/)?manifest\.xml$/i;
/** No wallpaper shows behind it: the screen stays black. */
const BLACK = { file: undefined, slot: 'main' as const };
/** How long the screen takes to go off and to wake, ms. */
const FADE_OFF = 450;
const FADE_ON = 250;

/** The layout of the theme's always-on display. */
export const useAodLayout = () => useStore((s) => s.project?.files.find((f) => AOD.test(f.path)));

/** How much of the always-on display shows: 1 with the screen off, less while it changes. */
export function aodShare(view: Pick<RunView, 't' | 'since' | 'on' | 'unlocked'>) {
  const gone = view.t - view.since;
  if (!view.on) return Math.min(1, gone / FADE_OFF);
  return view.since === 0 || view.unlocked ? 0 : Math.max(0, 1 - gone / FADE_ON);
}

/** The always-on display over a lock screen drawn `width` × `height`. */
export function AodPreview({ view, width, height, font }: { view: RunView; width: number; height: number; font?: string }) {
  const layout = useAodLayout();
  const share = aodShare(view);
  if (share <= 0) return null;
  return (
    <div className="aod" style={{ opacity: share }}>
      {layout ? <ThemeAod path={layout.path} component={layout.component ?? 'other'} view={view} width={width} height={height} font={font} /> : <PlainAod view={view} scale={width / 1080} font={font} />}
    </div>
  );
}

function ThemeAod({ path, component, view, width, height, font }: { path: string; component: string; view: RunView; width: number; height: number; font?: string }) {
  // An always-on display is drawn again only once a minute.
  const minute = Math.floor(view.now.getTime() / 60_000);
  const now = useMemo(() => new Date(minute * 60_000), [minute]);
  const { scene } = useMamlScene(component, { path, now, state: view.phone, ratio: height / width, wallpaper: BLACK });
  if (!scene) return null;
  const scale = Math.min(width / scene.w, height / scene.h);
  return (
    <div style={{ position: 'absolute', left: (width - scene.w * scale) / 2, top: (height - scene.h * scale) / 2, width: scene.w * scale, height: scene.h * scale }}>
      <MamlCanvas scene={scene} scale={scale} font={font} />
    </div>
  );
}

function PlainAod({ view, scale, font }: { view: RunView; scale: number; font?: string }) {
  const { battery, power, notices } = view.phone;
  return (
    <div className="aod-plain" style={{ fontFamily: font, fontSize: 40 * scale }}>
      <strong>{formatDate('HH:mm', view.now)}</strong>
      <span>{formatDate('EEEE, d MMMM', view.now)}</span>
      <span>
        {battery}%{power === 1 ? ' · charging' : ''}
        {notices.length ? ` · ${notices.length} new` : ''}
      </span>
    </div>
  );
}
