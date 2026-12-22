// Token counts for the assistant: what the provider reports, or an estimate.

export interface TokenUsage {
  /** Everything sent, including the conversation repeated at each step. */
  input: number;
  output: number;
  /** Some requests had no count from the provider and were estimated from their length. */
  estimated: boolean;
}

export const NO_USAGE: TokenUsage = { input: 0, output: 0, estimated: false };

/** About four characters per token for English and code. */
const estimateTokens = (chars: number) => Math.ceil(chars / 4);

export function addUsage(total: TokenUsage, reported: { input: number; output: number } | null, sentChars: number, receivedChars: number): TokenUsage {
  const used = reported ?? { input: estimateTokens(sentChars), output: estimateTokens(receivedChars) };
  return { input: total.input + used.input, output: total.output + used.output, estimated: total.estimated || !reported };
}

const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/** Usage read back from a saved chat; chats from older versions have none. */
export function readUsage(value: unknown): TokenUsage {
  const v = (value ?? {}) as Partial<TokenUsage>;
  return { input: count(v.input), output: count(v.output), estimated: v.estimated === true };
}

/** 950, 12.4k, 1.2M */
export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  const [value, unit] = n < 999_500 ? [n / 1000, 'k'] : [n / 1_000_000, 'M'];
  return `${value < 99.95 ? value.toFixed(1).replace(/\.0$/, '') : Math.round(value)}${unit}`;
}
