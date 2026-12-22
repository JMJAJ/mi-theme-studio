import { describe, expect, it } from 'vitest';
import { addUsage, formatTokens, NO_USAGE, readUsage } from './tokens';

describe('token usage', () => {
  it('prefers what the provider reports and estimates the rest', () => {
    const first = addUsage(NO_USAGE, { input: 100, output: 20 }, 4000, 400);
    expect(first).toEqual({ input: 100, output: 20, estimated: false });
    expect(addUsage(first, null, 4000, 400)).toEqual({ input: 1100, output: 120, estimated: true });
  });

  it('reads chats saved without usage', () => {
    expect(readUsage(undefined)).toEqual(NO_USAGE);
    expect(readUsage({ input: 'x', output: 5 })).toEqual({ input: 0, output: 5, estimated: false });
  });

  it('formats short', () => {
    expect([0, 950, 1000, 12_440, 99_960, 999_499, 999_600, 1_240_000].map(formatTokens)).toEqual(['0', '950', '1k', '12.4k', '100k', '999k', '1M', '1.2M']);
  });
});
