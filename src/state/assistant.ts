// The AI assistant: provider settings, the conversation, and the agent loop
// (ask the model, run the tools it calls, feed results back, repeat).
import { create } from 'zustand';
import { listen } from '@tauri-apps/api/event';
import { api, errorCode, errorMessage, newOpId } from '../lib/api';
import type { AiCliStatus, AiSettings, AiSettingsPatch, AiStreamDelta, AiToolCall } from '../lib/types';
import { chatModels, providerPreset } from '../lib/aiProviders';
import { toast, confirmDialog, getState as appState, setState as setAppState, updateLayout } from './store';
import { historyGoto } from './actions';
import type { ProjectSnapshot } from '../lib/types';
import { WRITE_TOOLS, runTool, toolLabel, toolsForPermissionMode, type EditLocation, type Proposal } from './assistantTools';
import { trimmed, withAppState, type ApiMessage } from './assistantHistory';
import { THEME_KNOWLEDGE, themeContext } from './assistantContext';
import { DEFAULT_PERMISSION_MODE, isPermissionMode, PERMISSION_INFO, type PermissionMode } from './assistantPermissions';
import { addUsage, NO_USAGE, readUsage, type TokenUsage } from '../lib/tokens';
import { DEFAULT_REASONING_EFFORT, isReasoningEffort, type ReasoningEffort } from './assistantReasoning';

export type ChatItem =
  | {
      id: string;
      role: 'user';
      text: string;
      /** When it was sent, and where the theme's undo history stood then. */
      at?: number;
      checkpoint?: Checkpoint;
      /** Index in `messages` of this prompt, so a rewind can cut the model's history too. */
      msgIndex?: number;
    }
  | { id: string; role: 'assistant'; text: string; reasoning: string; streaming: boolean; model?: string }
  | {
      id: string;
      role: 'tool';
      name: string;
      label: string;
      status: 'running' | 'pending' | 'done' | 'error' | 'declined';
      summary?: string;
      proposal?: Proposal;
      /** Where the change landed, for "go to line" buttons. */
      locations?: EditLocation[];
    }
  | { id: string; role: 'error'; text: string };

/** The theme's state just before a prompt: the last applied history step. */
export interface Checkpoint {
  project: string;
  /** null = the package as it was opened. */
  id: number | null;
  atMs: number | null;
}

export interface ChatSummary {
  id: string;
  title: string;
  updatedAt: number;
  project?: string;
}

export interface FavoriteModel {
  provider: string;
  model: string;
}

interface ModelList {
  models: string[];
  loading: boolean;
  error: string | null;
}

interface AssistantState {
  settings: AiSettings | null;
  /** Claude Code and Codex on this PC; null until checked. */
  clis: AiCliStatus[] | null;
  models: string[];
  modelsLoading: boolean;
  modelsError: string | null;
  /** Models per provider, for the picker in the message box. */
  modelLists: Record<string, ModelList>;
  favoriteModels: FavoriteModel[];
  /** The open conversation and the saved ones, newest first. */
  chatId: string;
  chats: ChatSummary[];
  items: ChatItem[];
  messages: ApiMessage[];
  /** Text in the message box (kept here so a rewind can put a prompt back). */
  draft: string;
  running: boolean;
  /** Short status under the conversation ("Thinking…", "Waiting for your OK"). */
  status: string | null;
  /** Tools turned off for this chat after the model refused them. */
  noTools: boolean;
  /** Per-chat access level for theme changes and local terminal commands. */
  permissionMode: PermissionMode;
  permissionModeExplicit: boolean;
  /** Requested model reasoning effort for this chat; Auto leaves the provider default. */
  reasoningEffort: ReasoningEffort;
  /** Tokens used by this chat so far. */
  usage: TokenUsage;
}

const OLD_CHAT_KEY = 'mts.assistant.chat.v1';
const FAVORITES_KEY = 'mts.assistant.favoriteModels.v1';
const INDEX_KEY = 'mts.assistant.chats.v2';
const chatKey = (id: string) => `mts.assistant.chat.v2.${id}`;
const MAX_CHATS = 60;
const MAX_STEPS = 30;
/** Claude Code and Codex return one step per tool call, so a turn has more of them. */
const MAX_CLI_STEPS = 120;

type SavedChat = Pick<AssistantState, 'items' | 'messages'> & { permissionMode?: PermissionMode; reasoningEffort?: ReasoningEffort; usage?: TokenUsage };

const newChatId = () => `chat${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function readChat(id: string): Pick<AssistantState, 'items' | 'messages' | 'permissionMode' | 'permissionModeExplicit' | 'reasoningEffort' | 'usage'> {
  const saved = readJson<SavedChat>(chatKey(id));
  if (!saved) return { items: [], messages: [], permissionMode: DEFAULT_PERMISSION_MODE, permissionModeExplicit: false, reasoningEffort: DEFAULT_REASONING_EFFORT, usage: NO_USAGE };
  // A reload ends any run: unfinished steps cannot resume.
  const items = (saved.items ?? []).map((i): ChatItem => (i.role === 'tool' && (i.status === 'running' || i.status === 'pending') ? { ...i, status: 'declined' } : i.role === 'assistant' ? { ...i, streaming: false } : i));
  const savedMode = saved.permissionMode;
  const explicit = isPermissionMode(savedMode);
  const reasoningEffort = isReasoningEffort(saved.reasoningEffort) ? saved.reasoningEffort : DEFAULT_REASONING_EFFORT;
  return { items, messages: saved.messages ?? [], permissionMode: explicit ? savedMode : DEFAULT_PERMISSION_MODE, permissionModeExplicit: explicit, reasoningEffort, usage: readUsage(saved.usage) };
}

function chatTitle(items: ChatItem[]): string {
  const first = items.find((i) => i.role === 'user');
  const text = first?.role === 'user' ? first.text.replace(/\s+/g, ' ').trim() : '';
  return text.length > 80 ? `${text.slice(0, 79)}…` : text || 'New chat';
}

function loadChats(): Pick<AssistantState, 'chatId' | 'chats' | 'items' | 'messages' | 'permissionMode' | 'permissionModeExplicit' | 'reasoningEffort' | 'usage'> {
  let chats = readJson<ChatSummary[]>(INDEX_KEY) ?? [];
  // Move the single chat older versions kept into the list.
  const old = readJson<SavedChat>(OLD_CHAT_KEY);
  if (old) {
    try {
      localStorage.removeItem(OLD_CHAT_KEY);
      if (old.items?.length) {
        const id = newChatId();
        localStorage.setItem(chatKey(id), JSON.stringify(old));
        chats = [{ id, title: chatTitle(old.items), updatedAt: Date.now() }, ...chats];
        localStorage.setItem(INDEX_KEY, JSON.stringify(chats));
      }
    } catch {
      /* ignore */
    }
  }
  const last = chats[0];
  return last
    ? { chatId: last.id, chats, ...readChat(last.id) }
    : { chatId: newChatId(), chats, items: [], messages: [], permissionMode: DEFAULT_PERMISSION_MODE, permissionModeExplicit: false, reasoningEffort: DEFAULT_REASONING_EFFORT, usage: NO_USAGE };
}

const initialChats = loadChats();

function loadFavorites(): FavoriteModel[] {
  const saved = readJson<FavoriteModel[]>(FAVORITES_KEY);
  return Array.isArray(saved) ? saved.filter((f) => typeof f?.provider === 'string' && typeof f?.model === 'string') : [];
}

export const useAssistant = create<AssistantState>(() => ({
  settings: null,
  clis: null,
  models: [],
  modelsLoading: false,
  modelsError: null,
  modelLists: {},
  favoriteModels: loadFavorites(),
  ...initialChats,
  draft: '',
  running: false,
  status: null,
  noTools: false,
}));

const get = useAssistant.getState;
const set = useAssistant.setState;

function writeIndex(chats: ChatSummary[]) {
  try {
    localStorage.setItem(INDEX_KEY, JSON.stringify(chats));
  } catch {
    /* ignore */
  }
}

function forget(id: string) {
  try {
    localStorage.removeItem(chatKey(id));
  } catch {
    /* ignore */
  }
}

/** Save the open chat and move it to the top of the list. */
function saveChat(s: AssistantState = get()) {
  if (!s.items.length) {
    // Rewound to nothing: it is no longer a saved chat.
    if (s.chats.some((c) => c.id === s.chatId)) {
      forget(s.chatId);
      const chats = s.chats.filter((c) => c.id !== s.chatId);
      writeIndex(chats);
      set({ chats });
    }
    return;
  }
  // `items` is what the person sees; `messages` is only for the model, and storing old
  // results whole would push other chats out of the browser's few megabytes.
  const data = JSON.stringify({ items: s.items.slice(-400), messages: trimmed(s.messages), reasoningEffort: s.reasoningEffort, usage: s.usage, ...(s.permissionModeExplicit ? { permissionMode: s.permissionMode } : {}) });
  // A huge chat simply is not remembered.
  if (data.length > 3_000_000) return;
  const previous = s.chats.find((c) => c.id === s.chatId);
  const summary: ChatSummary = { id: s.chatId, title: chatTitle(s.items), updatedAt: Date.now(), project: appState().project?.title || previous?.project };
  let chats = [summary, ...s.chats.filter((c) => c.id !== s.chatId)];
  for (const dropped of chats.slice(MAX_CHATS)) forget(dropped.id);
  chats = chats.slice(0, MAX_CHATS);
  // Out of space: forget the oldest chats until it fits.
  for (;;) {
    try {
      localStorage.setItem(chatKey(s.chatId), data);
      break;
    } catch {
      const oldest = chats.length > 1 ? chats.pop() : undefined;
      if (!oldest) return;
      forget(oldest.id);
    }
  }
  writeIndex(chats);
  set({ chats });
}

let saveTimer: number | undefined;
function flushSave() {
  if (saveTimer === undefined) return;
  window.clearTimeout(saveTimer);
  saveTimer = undefined;
  saveChat();
}
useAssistant.subscribe((s, prev) => {
  if (s.chatId !== prev.chatId || (s.items === prev.items && s.messages === prev.messages && s.permissionMode === prev.permissionMode && s.permissionModeExplicit === prev.permissionModeExplicit && s.reasoningEffort === prev.reasoningEffort)) return;
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    saveTimer = undefined;
    saveChat();
  }, 400);
});
window.addEventListener('beforeunload', flushSave);

// ---- settings ----

export async function loadAiSettings() {
  try {
    const settings = await api.aiSettings();
    set({ settings });
    if (!get().clis) void checkClis();
    // Carry forward the previous global auto-apply preference for old chats that
    // do not have a saved per-chat permission level yet.
    if (settings.autoApply && !get().permissionModeExplicit) setPermissionMode('workspace');
    return settings;
  } catch {
    return null;
  }
}

let cliCheck: Promise<void> | null = null;
/** Look for Claude Code and Codex, and whether they are signed in. */
export function checkClis(): Promise<void> {
  cliCheck ??= api
    .aiCliStatus()
    .then((clis) => set({ clis: clis ?? [] }))
    .catch(() => set({ clis: [] }))
    .finally(() => {
      cliCheck = null;
    });
  return cliCheck;
}

export async function updateAiSettings(patch: AiSettingsPatch) {
  const settings = await api.aiSettingsUpdate(patch);
  set({ settings });
  return settings;
}

export function setPermissionMode(permissionMode: PermissionMode) {
  set({ permissionMode, permissionModeExplicit: true });
}

export function setReasoningEffort(reasoningEffort: ReasoningEffort) {
  set({ reasoningEffort });
}

/** Load a provider's models without switching to it. */
export async function loadProviderModels(id: string) {
  const put = (patch: Partial<ModelList>) =>
    set((s) => ({ modelLists: { ...s.modelLists, [id]: { ...(s.modelLists[id] ?? { models: [], loading: false, error: null }), ...patch } } }));
  if (get().modelLists[id]?.loading) return;
  put({ loading: true, error: null });
  try {
    put({ models: chatModels(await api.aiModels(id)), loading: false });
  } catch (error) {
    put({ loading: false, error: errorMessage(error) });
  }
}

/** Use a model for the next request, switching provider if needed. */
export async function chooseModel(provider: string, model: string) {
  const switched = get().settings?.active !== provider;
  try {
    await updateAiSettings({ active: provider, provider: { id: provider, model } });
  } catch (error) {
    toast('error', `Change model: ${errorMessage(error)}`);
    return;
  }
  // The new model may support tools even if the last one did not.
  set({ noTools: false, ...(switched ? { models: get().modelLists[provider]?.models ?? [], modelsError: null } : {}) });
}

export function toggleFavoriteModel(provider: string, model: string) {
  const all = get().favoriteModels;
  const rest = all.filter((f) => f.provider !== provider || f.model !== model);
  const favoriteModels = rest.length === all.length ? [...all, { provider, model }] : rest;
  set({ favoriteModels });
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(favoriteModels));
  } catch {
    /* ignore */
  }
}

/** Switch provider, filling in its preset address and model the first time. */
export async function chooseProvider(id: string) {
  const preset = providerPreset(id);
  const current = get().settings?.providers[id];
  await updateAiSettings({
    active: id,
    provider: { id, baseUrl: current?.baseUrl || preset?.baseUrl || '', model: current?.model || preset?.model || '' },
  });
  set({ models: [], modelsError: null });
  if (id === 'aiproxy' && !current?.hasKey) await detectAiproxy();
  else void refreshModels();
}

export async function detectAiproxy() {
  const result = await api.aiDetectAiproxy();
  await loadAiSettings();
  if (result.models.length) set({ models: chatModels(result.models), modelsError: null });
  else set({ modelsError: result.running ? null : result.message });
  return result;
}

export async function refreshModels() {
  set({ modelsLoading: true, modelsError: null });
  try {
    const models = chatModels(await api.aiModels());
    set({ models });
    // Nothing picked yet: take the first one (a free one on OpenRouter).
    const s = get().settings;
    const active = s?.active;
    if (active && s && !s.providers[active]?.model && models.length) {
      const pick = (active === 'openrouter' && models.find((m) => m.endsWith(':free'))) || models[0];
      await updateAiSettings({ provider: { id: active, model: pick } });
    }
  } catch (error) {
    set({ models: [], modelsError: errorMessage(error) });
  } finally {
    set({ modelsLoading: false });
  }
}

export function activeModel(): string {
  const s = get().settings;
  return (s && s.providers[s.active]?.model) || '';
}

export function isConfigured(s: AiSettings | null = get().settings): boolean {
  return !!s?.active && !!s.providers[s.active]?.model && isProviderReady(s, s.active);
}

/** The provider has an address, and a key if it needs one; a program is installed and signed in. */
export function isProviderReady(s: AiSettings, id: string): boolean {
  if (providerPreset(id)?.cli) {
    const clis = get().clis;
    // Not checked yet: trust the earlier choice. The backend says so if it is gone.
    if (!clis) return s.active === id;
    return clis.some((c) => c.id === id && c.installed && c.signedIn);
  }
  const p = s.providers[id];
  return !!p?.baseUrl && (!providerPreset(id)?.needsKey || p.hasKey);
}

// ---- conversation ----

let itemCounter = 0;
const itemId = () => `c${Date.now().toString(36)}${++itemCounter}`;

function patchItem(id: string, patch: Partial<ChatItem>) {
  set((s) => ({ items: s.items.map((i) => (i.id === id ? ({ ...i, ...patch } as ChatItem) : i)) }));
}

function pushItem(item: ChatItem) {
  set((s) => ({ items: [...s.items, item] }));
}

let currentRequest: string | null = null;
let streamTarget: string | null = null;
let currentTerminalRunId: string | null = null;
let stopped = false;
const approvals = new Map<string, (ok: boolean) => void>();

let listening = false;
function ensureListener() {
  if (listening) return;
  listening = true;
  void listen<AiStreamDelta>('ai-stream', ({ payload }) => {
    if (payload.requestId !== currentRequest || !streamTarget) return;
    const target = streamTarget;
    set((s) => ({
      items: s.items.map((i) =>
        i.id === target && i.role === 'assistant' ? { ...i, text: i.text + (payload.content ?? ''), reasoning: i.reasoning + (payload.reasoning ?? '') } : i,
      ),
      status: payload.tool ? toolLabel(payload.tool, '') : payload.content ? 'Writing…' : payload.reasoning ? 'Thinking…' : s.status,
    }));
  }).catch(() => {
    listening = false;
  });
}

/** The same text at every step, so providers can cache it; what changes goes to `withAppState`. */
function systemPrompt(): string {
  const permission = PERMISSION_INFO[get().permissionMode];
  return [
    'You are the assistant inside Mi Theme Studio, a desktop app for making MIUI/HyperOS theme packages (.mtz).',
    'You help the person design, explain, fix and build their theme. You can read and change the open theme with your tools and transform supported local raster images on this PC.',
    '',
    THEME_KNOWLEDGE,
    '',
    'Rules:',
    '- The newest message ends with a summary of the open theme. It is current; use it to find the right files. Read a file before editing it, and copy text exactly for edit_file (the "12| " line numbers in the summary are not part of the file).',
    '- Keep XML well-formed. Prefer small edit_file changes over rewriting whole files; keep the file\'s own style.',
    '- For local image work, use list_local_images to find raster files in the folder the person named, then use colorize_image when its luminance mapping fits. For custom processing, use run_terminal in Supervised or Full access mode and import the generated files with import_local_files. Use export_theme_files when the person asks to copy files or folders from the open theme to their PC; use list_files for package paths and ask for an absolute destination folder if they have not given one. If multiple source files or destinations are plausible, ask which one. Local image bytes stay on this PC; describe each import or export destination before applying it.',
    '- For image operations other than the available local luminance colorization, explain what the app can do and ask before promising edits. Do not claim you can create or edit fonts or sounds.',
    `- Current chat permission: ${permission.label}. ${permission.description}`,
    '- In Supervised mode, call tools normally; the app asks before each theme change, local import or export, or terminal command. Do not try to bypass a declined action.',
    "- In Full access mode, run only commands needed for the request. Commands use the user's account rights. Prefer working in the folder the person named, use import_local_files to add generated files to the theme, and export_theme_files to copy theme files back to the PC. Terminal writes and local exports are outside theme undo history; imports through the app are undoable.",
    '- Theme changes made by app tools are undoable with Ctrl+Z. Saving the package is the person’s job (Ctrl+S).',
    '- For terminal work, pass an absolute working_directory and a useful timeout. Explain the command and destination briefly. If the command creates an asset for the theme, import it with import_local_files after checking its output.',
    '- After a large XML change, run check_theme. When you finish, say briefly what you changed and where.',
    '- Answer in the language the person writes in. Be brief and practical; use Markdown with code blocks for XML.',
  ].join('\n');
}

function approve(toolItem: string, proposal: Proposal, permissionMode: PermissionMode): Promise<boolean> {
  if (permissionMode === 'workspace' || permissionMode === 'full-access') {
    patchItem(toolItem, { proposal } as Partial<ChatItem>);
    return Promise.resolve(true);
  }
  patchItem(toolItem, { status: 'pending', proposal } as Partial<ChatItem>);
  set({ status: 'Waiting for your OK' });
  return new Promise((resolve) => approvals.set(toolItem, resolve));
}

export function answerApproval(toolItem: string, ok: boolean) {
  const resolve = approvals.get(toolItem);
  approvals.delete(toolItem);
  patchItem(toolItem, { status: ok ? 'running' : 'declined' } as Partial<ChatItem>);
  set({ status: ok ? 'Applying…' : 'Thinking…' });
  resolve?.(ok);
}

/** Seconds to wait when a provider says it is rate limiting, or null for other errors. */
export function retryDelay(error: unknown): number | null {
  if (errorCode(error) !== 'ai_http') return null;
  const message = errorMessage(error);
  const after = /retry (?:after|in) (\d+(?:\.\d+)?)\s*s/i.exec(message);
  if (after) return Math.min(90, Math.ceil(Number(after[1])) + 1);
  if (/HTTP 429|rate.?limit|limit reached|too many requests/i.test(message)) return 20;
  return null;
}

/** Ask the model, waiting out short rate limits (free tiers allow one reply every few seconds). */
async function chatWithRetry(requestId: string, body: object) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await api.aiChat(requestId, body);
    } catch (error) {
      const wait = retryDelay(error);
      if (wait === null || attempt >= 4 || stopped) throw error;
      for (let left = wait; left > 0 && !stopped; left--) {
        set({ status: `Provider is rate limiting; trying again in ${left} s…` });
        await new Promise((r) => window.setTimeout(r, 1000));
      }
      if (stopped) throw error;
      set({ status: 'Thinking…' });
    }
  }
}

/** Starts a turn; false when nothing was sent (empty, busy, or not set up). */
export function sendMessage(text: string): boolean {
  const content = text.trim();
  if (!content || get().running) return false;
  if (!get().settings) {
    // Settings still loading: check once they are in.
    void loadAiSettings().then(() => (isConfigured() ? runTurn(content) : setAppState({ dialog: { type: 'settings', section: 'ai' } })));
    return true;
  }
  if (!isConfigured()) {
    setAppState({ dialog: { type: 'settings', section: 'ai' } });
    return false;
  }
  void runTurn(content);
  return true;
}

/** Providers known to accept `stream_options`; a strict unknown server could refuse the request. */
const REPORTS_USAGE = new Set(['aiproxy', 'nvidia', 'openrouter', 'gemini', 'groq', 'ollama']);

async function runTurn(content: string) {
  if (get().running) return;
  ensureListener();
  stopped = false;
  const reasoningEffort = get().reasoningEffort;
  // A turn of Claude Code or Codex stays open between steps; one per provider used.
  const turn = newOpId('turn');
  const sessions = new Set<string>();
  pushItem({ id: itemId(), role: 'user', text: content, at: Date.now(), checkpoint: checkpointNow() ?? undefined, msgIndex: get().messages.length });
  set((s) => ({ messages: [...s.messages, { role: 'user', content }], running: true, status: 'Thinking…' }));

  try {
    for (let step = 0; !stopped; step++) {
      const active = get().settings?.active ?? '';
      const maxSteps = providerPreset(active)?.cli ? MAX_CLI_STEPS : MAX_STEPS;
      if (step >= maxSteps) {
        pushItem({ id: itemId(), role: 'error', text: `Stopped after ${maxSteps} steps. Say "continue" to let it keep going.` });
        break;
      }
      const session = providerPreset(active)?.cli ? `${turn}-${active}` : null;
      // An open turn has already seen the app state; it only needs the results.
      const resumed = !!session && sessions.has(session);
      if (session) sessions.add(session);
      const history = trimmed(get().messages);
      const answerId = itemId();
      pushItem({ id: answerId, role: 'assistant', text: '', reasoning: '', streaming: true });
      streamTarget = answerId;
      currentRequest = newOpId('ai');
      const permissionMode = get().permissionMode;
      const availableTools = toolsForPermissionMode(permissionMode);
      const useTools = !get().noTools && availableTools.length > 0;
      const body = {
        messages: [{ role: 'system', content: systemPrompt() }, ...(resumed ? history : withAppState(history, await themeContext()))],
        ...(session ? { session } : {}),
        ...(useTools ? { tools: availableTools } : {}),
        ...(reasoningEffort === 'auto' ? {} : { reasoning_effort: reasoningEffort }),
        ...(REPORTS_USAGE.has(active) ? { stream_options: { include_usage: true } } : {}),
      };
      let reply;
      try {
        reply = await chatWithRetry(currentRequest, body);
      } catch (error) {
        // Some models (small local ones) reject tools: carry on as plain chat.
        if (useTools && errorCode(error) === 'ai_http' && /tool|function/i.test(errorMessage(error))) {
          set((s) => ({ noTools: true, items: s.items.filter((i) => i.id !== answerId) }));
          pushItem({ id: itemId(), role: 'error', text: 'This model cannot use tools, so it can answer questions but not edit the theme. Pick another model in Settings → AI to let it make changes.' });
          step--;
          continue;
        }
        throw error;
      }
      const received = reply.content.length + reply.reasoning.length + reply.toolCalls.reduce((n, c) => n + c.name.length + c.arguments.length, 0);
      const usage = addUsage(get().usage, reply.usage, JSON.stringify(body).length, received);
      set({ usage });
      // Stream events can trail the reply; the reply is the full text.
      patchItem(answerId, { text: reply.content, reasoning: reply.reasoning, streaming: false, model: reply.model ?? undefined } as Partial<ChatItem>);
      if (!reply.content && !reply.reasoning && (reply.cancelled || reply.toolCalls.length)) set((s) => ({ items: s.items.filter((i) => i.id !== answerId) }));
      const calls: AiToolCall[] = reply.cancelled ? [] : reply.toolCalls;
      set((s) => ({
        messages: [
          ...s.messages,
          calls.length
            ? { role: 'assistant', content: reply.content || null, tool_calls: calls.map((c) => ({ id: c.id, type: 'function' as const, function: { name: c.name, arguments: c.arguments } })) }
            : { role: 'assistant', content: reply.content || (reply.cancelled ? '(stopped)' : '') },
        ],
      }));
      if (!calls.length) {
        if (!reply.content && !reply.cancelled) pushItem({ id: itemId(), role: 'error', text: `The model sent an empty answer${reply.finishReason ? ` (${reply.finishReason})` : ''}. Try again or pick another model.` });
        break;
      }

      for (const call of calls) {
        let outcome;
        const toolId = itemId();
        if (stopped) {
          outcome = { result: 'Stopped by the person.', ok: false, summary: 'Stopped' };
        } else {
          pushItem({ id: toolId, role: 'tool', name: call.name, label: toolLabel(call.name, call.arguments), status: 'running' });
          set({ status: toolLabel(call.name, call.arguments) });
          const permissionMode = get().permissionMode;
          outcome = await runTool(call.name, call.arguments, {
            permissionMode,
            approve: (p) => approve(toolId, p, permissionMode),
            onTerminalRun: (runId) => { currentTerminalRunId = runId; },
          });
          const declined = WRITE_TOOLS.has(call.name) && !outcome.ok && /declined/i.test(outcome.summary);
          patchItem(toolId, { status: declined ? 'declined' : outcome.ok ? 'done' : 'error', summary: outcome.summary, locations: outcome.locations } as Partial<ChatItem>);
        }
        set((s) => ({ messages: [...s.messages, { role: 'tool', tool_call_id: call.id, content: outcome.result }] }));
      }
      set({ status: 'Thinking…' });
    }
  } catch (error) {
    pushItem({ id: itemId(), role: 'error', text: errorMessage(error) });
    set((s) => ({ items: s.items.filter((i) => !(i.role === 'assistant' && i.streaming && !i.text)) }));
  } finally {
    for (const session of sessions) void api.aiCancel(session).catch(() => undefined);
    currentRequest = null;
    streamTarget = null;
    set((s) => ({ running: false, status: null, items: s.items.map((i) => (i.role === 'assistant' && i.streaming ? { ...i, streaming: false } : i)) }));
  }
}

export function stopAssistant() {
  stopped = true;
  if (currentRequest) void api.aiCancel(currentRequest).catch(() => undefined);
  if (currentTerminalRunId) void api.terminalCancel(currentTerminalRunId).catch(() => undefined);
  for (const [id, resolve] of approvals) {
    patchItem(id, { status: 'declined' } as Partial<ChatItem>);
    resolve(false);
  }
  approvals.clear();
}

/** Stop any run and wait until it has wound down. */
async function whenIdle() {
  if (!get().running) return;
  stopAssistant();
  await new Promise<void>((resolve) => {
    const off = useAssistant.subscribe((s) => {
      if (!s.running) {
        off();
        resolve();
      }
    });
  });
}

const emptyChat = () => ({ chatId: newChatId(), items: [], messages: [], noTools: false, status: null, permissionMode: DEFAULT_PERMISSION_MODE, permissionModeExplicit: true, reasoningEffort: DEFAULT_REASONING_EFFORT, usage: NO_USAGE });

export async function newChat() {
  await whenIdle();
  flushSave();
  set(emptyChat());
}

export async function openChat(id: string) {
  if (id === get().chatId) return;
  await whenIdle();
  flushSave();
  const chat = readChat(id);
  if (!chat.permissionModeExplicit && get().settings?.autoApply) {
    chat.permissionMode = 'workspace';
    chat.permissionModeExplicit = true;
  }
  set({ chatId: id, ...chat, noTools: false, status: null });
}

export async function deleteChat(id: string) {
  if (id === get().chatId) await whenIdle();
  window.clearTimeout(saveTimer);
  saveTimer = undefined;
  forget(id);
  const chats = get().chats.filter((c) => c.id !== id);
  writeIndex(chats);
  set({ chats, ...(id === get().chatId ? emptyChat() : {}) });
}

// ---- checkpoints ----

const projectKey = (p: ProjectSnapshot) => p.sourcePath || p.name;

function checkpointNow(): Checkpoint | null {
  const project = appState().project;
  if (!project) return null;
  const top = [...project.history].reverse().find((h) => h.done);
  return { project: projectKey(project), id: top?.id ?? null, atMs: top?.atMs ?? null };
}

/**
 * Theme changes made since a prompt was sent, or null when the theme can no
 * longer go back there (another theme is open, or that step is gone).
 */
export function changesSince(item: Extract<ChatItem, { role: 'user' }>, project: ProjectSnapshot | null = appState().project): string[] | null {
  const cp = item.checkpoint;
  if (!project || !cp || cp.project !== projectKey(project)) return null;
  const history = project.history;
  let from: number;
  if (cp.id === null) {
    // "As opened" only means this session if every step came after the prompt.
    if (history.some((h) => h.atMs < (item.at ?? 0) - 1000)) return null;
    from = 0;
  } else {
    const at = history.findIndex((h) => h.id === cp.id && h.atMs === cp.atMs);
    if (at < 0) return null;
    from = at + 1;
  }
  return history.slice(from).filter((h) => h.done).map((h) => h.label);
}

/**
 * Rewind to just before a prompt: undo the theme changes made since, drop the
 * prompt and everything after it, and put its text back in the message box.
 */
export async function rewindTo(itemId: string) {
  const index = get().items.findIndex((i) => i.id === itemId);
  const item = get().items[index];
  if (!item || item.role !== 'user') return;
  await whenIdle();
  const changes = changesSince(item);
  const count = changes?.length ?? 0;
  const ok = await confirmDialog({
    title: 'Rewind to this message?',
    message: [
      count
        ? `${count} change${count === 1 ? '' : 's'} made to the theme since you sent it will be undone. You can redo them from History.`
        : changes
          ? 'The theme has not changed since you sent it.'
          : item.checkpoint
            ? 'The theme cannot go back to this point (another theme is open, or that history is gone), so only the chat rewinds.'
            : 'No theme checkpoint was saved with this message, so only the chat rewinds.',
      'This message and everything after it leave the chat, and the message goes back into the box to change and send again.',
    ].join(' '),
    detail: count ? changes!.slice(-10).reverse() : undefined,
    confirmLabel: count ? 'Undo changes and rewind' : 'Rewind chat',
    danger: count > 0,
  });
  if (!ok) return;
  if (count && item.checkpoint && !(await historyGoto(item.checkpoint.id))) return;
  set((s) => ({
    items: s.items.slice(0, index),
    messages: s.messages.slice(0, item.msgIndex ?? s.messages.length),
    draft: item.text,
  }));
}

/** Ask about something from elsewhere in the app ("Explain this file"). */
export function askAssistant(text: string): boolean {
  const state = appState();
  if (state.section !== 'assistant') updateLayout({ assistant: true });
  return sendMessage(text);
}
