import { describe, expect, it } from 'vitest';
import { partName } from './partNames';

describe('part names', () => {
  it('uses the words people use', () => {
    expect(partName('lockscreen')).toBe('Lock screen');
    expect(partName('com.android.systemui')).not.toContain('com.');
    expect(partName('clock_2x4')).toBe('4×2 clock');
    expect(partName('com.example.nobody')).toBe('com.example.nobody');
  });
});
