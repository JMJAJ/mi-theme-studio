// The settings a theme offers on the phone (config.xml next to the manifest,
// aod_description.xml for an always-on display): switches, numbers, texts and
// choices that the layout reads as variables.

export interface ThemeSetting {
  id: string;
  label: string;
  hint: string;
  kind: 'switch' | 'number' | 'text' | 'choice';
  options: { value: string; label: string }[];
  /** What it is until someone changes it. */
  value: string | number;
}

const KINDS: Record<string, ThemeSetting['kind']> = { CheckBox: 'switch', NumberInput: 'number', StringInput: 'text', NumberChoice: 'choice', StringChoice: 'choice' };

/** The value a setting's text stands for: the phone keeps texts as text and everything else as numbers. */
export const settingValue = (tag: string, raw: string): string | number => (!tag.startsWith('String') && raw.trim() !== '' && !Number.isNaN(Number(raw)) ? Number(raw) : raw);

const AOD_SWITCHES: Record<string, string> = { battery_enable: 'Battery level', notification_enable: 'Notifications', lunar_calendar_enable: 'Lunar calendar' };

/** The switches of a parsed aod_description.xml, as they are until someone changes them. */
export const aodSettings = (root: Element): ThemeSetting[] =>
  Array.from(root.children).flatMap((el) => (AOD_SWITCHES[el.tagName] ? [{ id: el.tagName, label: AOD_SWITCHES[el.tagName], hint: '', kind: 'switch' as const, options: [], value: Number(el.textContent) ? 1 : 0 }] : []));

/** The settings of a parsed config.xml that a layout can read as a variable. Pictures and apps are picked on the phone. */
export function themeSettings(root: Element): ThemeSetting[] {
  return Array.from(root.getElementsByTagName('*')).flatMap((el) => {
    const id = el.getAttribute('id');
    const kind = KINDS[el.tagName];
    if (!id || !kind) return [];
    const options = kind === 'choice' ? Array.from(el.children).filter((c) => c.tagName === 'Item').map((c) => ({ value: c.getAttribute('value') ?? '', label: c.getAttribute('text') || c.getAttribute('value') || '' })) : [];
    const raw = el.getAttribute('default') ?? '';
    return [{ id, label: el.getAttribute('text')?.trim() || id, hint: el.getAttribute('summary')?.trim() ?? '', kind, options, value: raw === '' && el.tagName !== 'StringInput' && el.tagName !== 'StringChoice' ? 0 : settingValue(el.tagName, raw) }];
  });
}
