import { describe, expect, it } from 'vitest';
import { AI_PROVIDERS, chatModels, modelBrand } from './aiProviders';

describe('modelBrand', () => {
  it('finds the maker behind a shared provider', () => {
    expect(modelBrand('openrouter', 'anthropic/claude-sonnet-5.5')).toBe('claude');
    expect(modelBrand('openrouter', 'openai/gpt-6.2-sol')).toBe('openai');
    expect(modelBrand('nvidia', 'moonshotai/kimi-k3.1-pro')).toBe('kimi');
    expect(modelBrand('nvidia', 'nvidia/llama-3.3-nemotron-super')).toBe('nvidia');
    expect(modelBrand('groq', 'llama-3.3-70b-versatile')).toBe('meta');
    expect(modelBrand('ollama', 'deepseek-r1-distill-qwen')).toBe('deepseek');
  });
  it('leaves unknown models and single-maker providers to the provider mark', () => {
    expect(modelBrand('custom', 'my-model')).toBeUndefined();
    expect(modelBrand('codex', 'gpt-6.2-sol')).toBeUndefined();
  });
});

describe('providers', () => {
  it('have unique ids, and an address unless it is a program or typed in', () => {
    expect(new Set(AI_PROVIDERS.map((p) => p.id)).size).toBe(AI_PROVIDERS.length);
    for (const p of AI_PROVIDERS) if (p.id !== 'custom') expect(!!p.baseUrl).toBe(!p.cli);
  });
  it('leave out models that cannot chat', () => {
    expect(chatModels(['gpt-6.2-sol', 'gpt-realtime', 'gpt-4o-transcribe', 'sora-2'])).toEqual(['gpt-6.2-sol']);
  });
});
