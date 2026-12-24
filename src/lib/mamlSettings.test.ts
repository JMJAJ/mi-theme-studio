import { expect, it } from 'vitest';
import { themeSettings } from './mamlSettings';
import { parseXml } from './testDom';

it('reads the settings a theme offers, with the values they start at', () => {
  const [root] = parseXml(`<Config>
    <Group text="Clock"><CheckBox text=" Show seconds " summary="Off at first" id="secs" default="0"/><CheckBox id="plain"/></Group>
    <Group text="Name">
      <StringInput id="who" text="Your name" default="007"/>
      <NumberInput id="size" text="Size" default="1.5"/>
      <NumberChoice id="look" text="Look" default="2"><Item text="Light" value="1"/><Item value="2"/></NumberChoice>
      <ImagePicker id="photo" text="Photo"/>
    </Group>
  </Config>`);
  expect(themeSettings(root)).toEqual([
    { id: 'secs', label: 'Show seconds', hint: 'Off at first', kind: 'switch', options: [], value: 0 },
    { id: 'plain', label: 'plain', hint: '', kind: 'switch', options: [], value: 0 },
    { id: 'who', label: 'Your name', hint: '', kind: 'text', options: [], value: '007' },
    { id: 'size', label: 'Size', hint: '', kind: 'number', options: [], value: 1.5 },
    { id: 'look', label: 'Look', hint: '', kind: 'choice', options: [{ value: '1', label: 'Light' }, { value: '2', label: '2' }], value: 2 },
  ]);
});
