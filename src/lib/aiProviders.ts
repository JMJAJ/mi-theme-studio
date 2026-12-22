// AI providers the assistant knows how to reach. Most speak the OpenAI
// chat-completions API and differ only in address, key and models; the backend
// translates for OpenAI and Anthropic, and runs Claude Code and Codex itself.
import type { BrandIcon } from './brandIcons';

export interface AiProviderPreset {
  id: string;
  label: string;
  /** One line under the name in the picker. */
  note: string;
  baseUrl: string;
  /** Model used until the person picks another. Empty: pick from the list. */
  model: string;
  needsKey: boolean;
  icon?: BrandIcon;
  /** A program on this PC with its own account: no address or key, offered only when installed. */
  cli?: boolean;
  /** Keys belong to a paid account. */
  paid?: boolean;
  /** Where to get a key. */
  keyUrl?: string;
  keyHint?: string;
  /** Base URL can be edited. */
  editableUrl?: boolean;
}

export const AI_PROVIDERS: AiProviderPreset[] = [
  {
    id: 'claude-code',
    icon: 'claude',
    label: 'Claude Code (your Claude account)',
    note: 'Runs the Claude Code installed on this PC with the account it is signed in to, such as a Pro or Max plan. It only gets the assistant\'s own tools.',
    baseUrl: '',
    model: '',
    needsKey: false,
    cli: true,
  },
  {
    id: 'codex',
    icon: 'codex',
    label: 'Codex (your ChatGPT account)',
    note: 'Runs the Codex installed on this PC with the account it is signed in to, such as a ChatGPT Plus plan. It only gets the assistant\'s own tools.',
    baseUrl: '',
    model: '',
    needsKey: false,
    cli: true,
  },
  {
    id: 'anthropic',
    icon: 'anthropic',
    label: 'Anthropic API (paid key)',
    note: 'Claude models, billed per token to your Anthropic Console account.',
    baseUrl: 'https://api.anthropic.com/v1',
    model: 'claude-opus-5-5',
    needsKey: true,
    paid: true,
    keyUrl: 'https://platform.claude.com/settings/keys',
    keyHint: 'sk-ant-…',
  },
  {
    id: 'openai',
    icon: 'openai',
    label: 'OpenAI API (paid key)',
    note: 'GPT models, billed per token to your OpenAI account. A ChatGPT plan does not include this; use Codex for that.',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-6.2-sol',
    needsKey: true,
    paid: true,
    keyUrl: 'https://platform.openai.com/api-keys',
    keyHint: 'sk-…',
  },
  {
    id: 'aiproxy',
    label: 'AIProxy (local pool)',
    note: 'Your CLIProxyAPI pool on this PC. Address and key are detected automatically.',
    baseUrl: 'http://127.0.0.1:8317/v1',
    model: 'gpt-6-luna',
    needsKey: true,
    keyHint: 'Detected from AIProxy, or run `aiproxy key`',
    editableUrl: true,
  },
  {
    id: 'pollinations',
    icon: 'pollinations',
    label: 'Pollinations (free, no sign-up)',
    note: 'Works right away with no key, but allows about one reply every 45 seconds, so multi-step edits are slow (it waits and retries automatically). Use AIProxy or a free key for real work.',
    baseUrl: 'https://text.pollinations.ai/openai',
    model: 'openai',
    needsKey: false,
  },
  {
    id: 'nvidia',
    icon: 'nvidia',
    label: 'NVIDIA NIM (free key)',
    note: 'Free endpoints for big open models (Kimi, Mistral Large, Nemotron, GLM…).',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    model: 'moonshotai/kimi-k3.1-pro',
    needsKey: true,
    keyUrl: 'https://build.nvidia.com/settings/api-keys',
    keyHint: 'nvapi-…',
  },
  {
    id: 'openrouter',
    icon: 'openrouter',
    label: 'OpenRouter',
    note: 'Many models; the ones ending in ":free" cost nothing.',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: '',
    needsKey: true,
    keyUrl: 'https://openrouter.ai/keys',
    keyHint: 'sk-or-…',
  },
  {
    id: 'gemini',
    icon: 'gemini',
    label: 'Google Gemini (free key)',
    note: 'Free tier from Google AI Studio.',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: '',
    needsKey: true,
    keyUrl: 'https://aistudio.google.com/apikey',
  },
  {
    id: 'groq',
    icon: 'groq',
    label: 'Groq (free key)',
    note: 'Very fast open models with a free tier.',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: '',
    needsKey: true,
    keyUrl: 'https://console.groq.com/keys',
    keyHint: 'gsk_…',
  },
  {
    id: 'ollama',
    icon: 'ollama',
    label: 'Ollama (on this PC)',
    note: 'Models you run yourself. Pick one that supports tools to let it edit files.',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: '',
    needsKey: false,
    editableUrl: true,
  },
  {
    id: 'custom',
    label: 'Custom (OpenAI-compatible)',
    note: 'Any server with /v1/chat/completions: LM Studio, vLLM, a company gateway…',
    baseUrl: '',
    model: '',
    needsKey: false,
    editableUrl: true,
  },
];

export const providerPreset = (id: string) => AI_PROVIDERS.find((p) => p.id === id);

/** Providers that serve many makers' models. */
const SHARED = new Set(['aiproxy', 'pollinations', 'nvidia', 'openrouter', 'groq', 'ollama', 'custom']);
/** First match wins: names of tuned models often mention what they are based on. */
const MAKERS: [RegExp, BrandIcon][] = [
  [/nemotron|^nvidia\//i, 'nvidia'],
  [/deepseek/i, 'deepseek'],
  [/claude/i, 'claude'],
  [/gpt|openai|(^|\/)o\d/i, 'openai'],
  [/gemini|gemma/i, 'gemini'],
  [/kimi|moonshot/i, 'kimi'],
  [/qwen|qwq/i, 'qwen'],
  [/(^|\/|-)glm|z-ai|zai-/i, 'zai'],
  [/grok/i, 'xai'],
  [/minimax/i, 'minimax'],
  [/mi[sx]tral|codestral|devstral|magistral|ministral/i, 'mistral'],
  [/command-|cohere/i, 'cohere'],
  [/(^|\/)phi-?\d|microsoft/i, 'microsoft'],
  [/llama/i, 'meta'],
];

/** Who made a model, where the provider's own mark does not say so. */
export function modelBrand(provider: string, model: string): BrandIcon | undefined {
  return SHARED.has(provider) ? MAKERS.find(([name]) => name.test(model))?.[1] : undefined;
}

/** Models that cannot chat (embeddings, rerankers, image, speech, safety filters). */
const NON_CHAT = /(embed|realtime|transcribe|sora|davinci|babbage|rerank|safety|guard|parse|tts|whisper|speech|audio|image|dall-e|moderation|cosmos|pose|detector|noise|voice|translate|calibration|kumo|streampetr|sparsedrive|bevformer|proteina|paligemma)/i;

export function chatModels(models: string[]): string[] {
  const usable = models.filter((m) => !NON_CHAT.test(m));
  return usable.length ? usable : models;
}
