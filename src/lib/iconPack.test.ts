import { describe, expect, it } from 'vitest';
import { iconPackage, packagesToImport, samplePackages } from './iconPack';

describe('icon pack import', () => {
  const covered = ['com.a', 'com.b', 'com.c'];

  it('reads the package from icon file names', () => {
    expect(iconPackage('icons!/res/drawable-xxhdpi/com.a.png')).toBe('com.a');
    expect(iconPackage('icons!/res/drawable-xxhdpi/com.a#org.x.Main.png')).toBe('com.a');
  });

  it('limits the import to the phone and keeps existing icons', () => {
    expect(packagesToImport({ covered, phone: null, keep: null })).toEqual(covered);
    expect(packagesToImport({ covered, phone: ['com.b', 'com.c', 'com.z'], keep: null })).toEqual(['com.b', 'com.c']);
    expect(packagesToImport({ covered, phone: ['com.b', 'com.c'], keep: new Set(['com.b']) })).toEqual(['com.c']);
    expect(packagesToImport({ covered, phone: [], keep: null })).toEqual([]);
  });

  it('shows familiar apps first, without repeats', () => {
    const many = [...Array.from({ length: 100 }, (_, i) => `app.n${i}`), 'com.whatsapp'];
    const shown = samplePackages(many, 5);
    expect(shown[0]).toBe('com.whatsapp');
    expect(new Set(shown).size).toBe(5);
    expect(samplePackages(['com.a'], 12)).toEqual(['com.a']);
    expect(samplePackages([], 12)).toEqual([]);
  });
});
