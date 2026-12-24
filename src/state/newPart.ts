// Adding a part made from a template: which kinds are asked for, and writing
// one into the theme as a single step to undo.
import { create } from 'zustand';
import type { SchemeColor } from '../lib/colorScheme';
import { appTemplate, placeTemplate, type DrawnPart, type LayoutTemplate } from '../lib/componentTemplates';
import { plural } from '../lib/format';
import { goTo, select, writeGenerated } from './actions';
import { getState, toast } from './store';

export type NewPartTab = DrawnPart | 'apps';
export const useNewPart = create<{ tab: NewPartTab | null }>(() => ({ tab: null }));

export function openNewPart(tab: NewPartTab = 'lockscreen') {
  if (!getState().project) toast('warning', 'Open or create a theme first.');
  else useNewPart.setState({ tab });
}

const bytes = (text: string) => new TextEncoder().encode(text);
const paths = () => getState().project?.files.map((f) => f.path) ?? [];

export const PART_NAME: Record<DrawnPart, string> = { lockscreen: 'Lock screen', widgets: 'Home clock', aod: 'Always-on display' };

/** Put a layout into the theme, in place of the part it has. Gives the path of the layout. */
export async function addLayout(part: DrawnPart, template: LayoutTemplate): Promise<string | null> {
  const { files, remove } = placeTemplate(template, paths());
  const done = await writeGenerated(
    files.map((f) => ({ path: f.path, bytes: bytes(f.text) })),
    `${PART_NAME[part]}: ${template.label}`,
    `${PART_NAME[part]} added: click any piece to change it`,
    remove,
  );
  return done ? files.find((f) => f.path.endsWith(template.layout))!.path : null;
}

/** Colour files for apps and system parts the theme has none of yet. */
export async function addAppParts(ids: string[], colors: SchemeColor[]) {
  const files = ids.flatMap((id) => placeTemplate(appTemplate(id, colors), []).files);
  const what = plural(ids.length, 'part');
  const done = await writeGenerated(files.map((f) => ({ path: f.path, bytes: bytes(f.text) })), `New ${what}`, `${what} added, light and dark`);
  if (!done) return false;
  if (colors.length) goTo('design', 'colors');
  else {
    goTo('design', getState().fileIndex.get(files[0].path)?.component ?? 'apps');
    select(files[0].path, 'single');
  }
  return true;
}
