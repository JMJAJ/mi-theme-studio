import { describe, expect, it } from 'vitest';
import { explainRefusal } from './stationRefusal';

describe('station refusals', () => {
  it('says in one line what several of the station’s lines are about', () => {
    const said =
      'The Design Station refused the request: Content name is required as part of the description.xml.; Designer information is required as part of the description.xml.; Creator information is required as part of the description.xml.; The MIUI version of the mtz you uploaded is not the same as the MIUI version you selected';
    expect(explainRefusal(said).map((r) => [r.text, r.to])).toEqual([
      ['Xiaomi could not read the theme’s name, designer or creator.', 'details'],
      ['The theme is made for another system than the one it was sent as.', 'target'],
    ]);
  });

  it('explains nothing it does not know', () => {
    expect(explainRefusal('The Design Station refused the request: Something new')).toEqual([]);
  });
});
