// What of a chat is sent to the model. Requests repeat the whole conversation at
// every tool step, so old payloads are shortened and the parts that change are
// kept at the end: providers can then reuse (cache) the unchanged beginning.

/** OpenAI chat message. */
export type ApiMessage =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[] }
  | { role: 'tool'; tool_call_id: string; content: string };

/** Past this many characters, everything but the newest results is shortened. */
const HISTORY_BUDGET = 72_000;
/** The newest messages stay whole. */
const RECENT_MESSAGES = 8;
/** Shortening moves on in steps this large; doing it at every message would change
 *  the middle of each request, and nothing after that point could be cached. */
const STEP = 8;
const OLD_RESULT = 800;
const OLD_ARGUMENTS = 1_200;
const OLD_ARGUMENT = 200;

export function historyChars(messages: ApiMessage[]) {
  return messages.reduce((n, m) => n + (m.content?.length ?? 0) + (m.role === 'assistant' ? (m.tool_calls ?? []).reduce((k, c) => k + c.function.name.length + c.function.arguments.length, 0) : 0), 0);
}

function shortResult(text: string) {
  if (text.length <= OLD_RESULT) return text;
  // Not "run it again": the result may come from a command or an edit.
  return `${text.slice(0, OLD_RESULT)}\n… [${text.length - OLD_RESULT} characters of this older result left out. Read the file again if you need it; do not repeat commands or edits to see their output.]`;
}

/** Stays valid JSON, with paths and other short values intact. */
function shortArguments(raw: string) {
  if (raw.length <= OLD_ARGUMENTS) return raw;
  try {
    const json = JSON.stringify(JSON.parse(raw), (_key, v) => (typeof v === 'string' && v.length > OLD_ARGUMENT ? `${v.slice(0, OLD_ARGUMENT)}… [${v.length - OLD_ARGUMENT} characters left out of this older call]` : v));
    if (json.length <= OLD_ARGUMENTS * 2) return json;
  } catch {
    // Broken arguments from the model: replaced below.
  }
  return '{"note":"Arguments of this older call were left out."}';
}

function shorten(m: ApiMessage): ApiMessage {
  if (m.role === 'tool') return m.content.length > OLD_RESULT ? { ...m, content: shortResult(m.content) } : m;
  if (m.role === 'assistant' && m.tool_calls?.some((c) => c.function.arguments.length > OLD_ARGUMENTS)) {
    return { ...m, tool_calls: m.tool_calls.map((c) => ({ ...c, function: { ...c.function, arguments: shortArguments(c.function.arguments) } })) };
  }
  return m;
}

/**
 * The conversation with old tool results and arguments shortened. Every message
 * stays, in order, so tool calls keep their results; what people and the model
 * wrote is never touched, nor are results the model has not answered yet.
 */
export function trimmed(messages: ApiMessage[], budget = HISTORY_BUDGET): ApiMessage[] {
  const unseen = messages.findLastIndex((m) => m.role === 'assistant');
  const newest = unseen < 0 ? messages.length : unseen;
  const cut = (end: number) => messages.map((m, i) => (i < end ? shorten(m) : m));
  const old = Math.min(newest, Math.floor(Math.max(0, messages.length - RECENT_MESSAGES) / STEP) * STEP);
  const out = cut(old);
  return historyChars(out) > budget ? cut(newest) : out;
}

/** Adds the current app state to the newest message, where it does not disturb the cached beginning. */
export function withAppState(messages: ApiMessage[], state: string): ApiMessage[] {
  const last = messages.at(-1);
  if (!last || last.role === 'assistant') return messages;
  return [...messages.slice(0, -1), { ...last, content: `${last.content}\n\n=== The open theme right now (added by the app, not written by the person) ===\n${state}` }];
}
