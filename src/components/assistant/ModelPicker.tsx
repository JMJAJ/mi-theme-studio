// Model and reasoning control in the message box: one button that opens a panel
// with providers on the left, their models in the middle and reasoning on the right.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronUp, Loader2, Plus, Search, Sparkles, Star } from 'lucide-react';
import { AI_PROVIDERS, providerPreset } from '../../lib/aiProviders';
import type { AiSettings } from '../../lib/types';
import { chooseModel, isConfigured, isProviderReady, loadProviderModels, setReasoningEffort, toggleFavoriteModel, useAssistant, type FavoriteModel } from '../../state/assistant';
import { REASONING_EFFORTS, REASONING_LABELS } from '../../state/assistantReasoning';
import { setState } from '../../state/store';
import { ModelIcon, ProviderIcon } from './ProviderIcon';

const FAVORITES = 'favorites';
const openAiSettings = () => setState({ dialog: { type: 'settings', section: 'ai' } });
const providerName = (id: string) => (providerPreset(id)?.label ?? id).replace(/ \(.*\)$/, '');
/** "moonshotai/kimi-k3" is shown as "kimi-k3" where space is short. */
const shortModel = (model: string) => model.split('/').pop() || model;

function Panel({ settings, onClose }: { settings: AiSettings; onClose: () => void }) {
  const favorites = useAssistant((s) => s.favoriteModels);
  const lists = useAssistant((s) => s.modelLists);
  const effort = useAssistant((s) => s.reasoningEffort);
  useAssistant((s) => s.clis); // isProviderReady reads it
  const active = settings.active;
  const model = settings.providers[active]?.model ?? '';
  const providers = AI_PROVIDERS.filter((p) => isProviderReady(settings, p.id));

  const [tab, setTab] = useState(() =>
    favorites.some((f) => isProviderReady(settings, f.provider)) ? FAVORITES : (providers.find((p) => p.id === active) ?? providers[0])?.id ?? FAVORITES,
  );
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const list = lists[tab];

  useEffect(() => search.current?.focus(), []);
  useEffect(() => {
    setCursor(0);
    if (tab !== FAVORITES) void loadProviderModels(tab);
  }, [tab]);

  const text = query.trim();
  const { rows, typed } = useMemo(() => {
    const own = settings.providers[tab]?.model;
    const loaded = lists[tab]?.models ?? [];
    const all: FavoriteModel[] =
      tab === FAVORITES
        ? favorites.filter((f) => isProviderReady(settings, f.provider))
        : (own && !loaded.includes(own) ? [own, ...loaded] : loaded).map((m) => ({ provider: tab, model: m }));
    const q = text.toLowerCase();
    const found = q ? all.filter((r) => r.model.toLowerCase().includes(q)) : all;
    // Not every server lists its models, so a typed name can be used as it is.
    if (!found.length && text && tab !== FAVORITES && !lists[tab]?.loading) return { rows: [{ provider: tab, model: text }], typed: true };
    return { rows: found, typed: false };
  }, [tab, text, lists, settings, favorites]);
  const at = Math.min(cursor, Math.max(0, rows.length - 1));

  const moveCursor = (to: number) => {
    setCursor(to);
    listRef.current?.children[to]?.scrollIntoView({ block: 'nearest' });
  };

  const pick = (row: FavoriteModel | undefined, close: boolean) => {
    if (!row) return;
    void chooseModel(row.provider, row.model);
    if (close) onClose();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    const digit = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && /^Digit[1-9]$/.test(e.code) ? Number(e.code.slice(5)) : 0;
    if (e.key === 'Escape') onClose();
    else if (digit) pick(rows[digit - 1], true);
    else if (e.key === 'ArrowDown' && rows.length) moveCursor((at + 1) % rows.length);
    else if (e.key === 'ArrowUp' && rows.length) moveCursor((at + rows.length - 1) % rows.length);
    else if (e.key === 'Enter' && e.target === search.current) pick(rows[at], true);
    else return;
    // Ctrl+1…9 switch sections elsewhere in the app.
    e.preventDefault();
    e.stopPropagation();
  };

  const empty = list?.loading
    ? 'Loading models…'
    : list?.error
      ? list.error
      : text
        ? 'No models match.'
        : tab === FAVORITES
          ? 'No favorites yet. Open a provider on the left and star the models you use.'
          : 'This provider lists no models. Type a model name above.';

  return (
    <div className="ai-picker" role="dialog" aria-label="Model and reasoning" tabIndex={-1} onKeyDown={onKeyDown}>
      <div className="ai-picker-body">
        <div className="ai-picker-rail" role="group" aria-label="Provider">
          <button type="button" className={tab === FAVORITES ? 'is-selected' : ''} aria-pressed={tab === FAVORITES} title="Favorites" aria-label="Favorites" onClick={() => setTab(FAVORITES)}>
            <Star />
          </button>
          {providers.map((p) => (
            <button key={p.id} type="button" className={tab === p.id ? 'is-selected' : ''} aria-pressed={tab === p.id} title={providerName(p.id)} aria-label={providerName(p.id)} onClick={() => setTab(p.id)}>
              <ProviderIcon id={p.id} />
            </button>
          ))}
          <button
            type="button"
            className="ai-picker-add"
            title="Add or change a provider"
            aria-label="Add or change a provider"
            onClick={() => {
              onClose();
              openAiSettings();
            }}
          >
            <Plus />
          </button>
        </div>
        <div className="ai-picker-models">
          <label className="ai-picker-search">
            <Search aria-hidden="true" />
            <input
              ref={search}
              value={query}
              placeholder="Search models…"
              aria-label="Search models"
              spellCheck={false}
              onChange={(e) => {
                setQuery(e.target.value);
                setCursor(0);
              }}
            />
            {list?.loading && <Loader2 className="spin" />}
          </label>
          <div className="ai-picker-list" ref={listRef}>
            {rows.map((row, i) => {
              const current = row.provider === active && row.model === model;
              const favorite = favorites.some((f) => f.provider === row.provider && f.model === row.model);
              return (
                <div key={`${row.provider}:${row.model}`} className={`ai-picker-row ${i === at ? 'is-cursor' : ''}`} onMouseMove={() => i !== at && setCursor(i)}>
                  <button type="button" className="ai-picker-model" aria-pressed={current} title={`${row.model} · ${providerName(row.provider)}`} onClick={() => pick(row, false)}>
                    <ModelIcon provider={row.provider} model={row.model} />
                    <span className="ellipsis">{typed ? `Use “${row.model}”` : row.model}</span>
                    {current && <Check aria-hidden="true" />}
                  </button>
                  {!typed && (
                    <button
                      type="button"
                      className={`ai-picker-star ${favorite ? 'is-on' : ''}`}
                      aria-pressed={favorite}
                      title={favorite ? 'Remove from favorites' : 'Add to favorites'}
                      aria-label={`Favorite ${row.model}`}
                      onClick={() => toggleFavoriteModel(row.provider, row.model)}
                    >
                      <Star />
                    </button>
                  )}
                  {i < 9 && <kbd>Ctrl+{i + 1}</kbd>}
                </div>
              );
            })}
            {(!rows.length || list?.error) && <div className="ai-picker-empty">{empty}</div>}
          </div>
        </div>
        <div className="ai-picker-reasoning" role="group" aria-label="Reasoning effort">
          <div className="ai-picker-title" title="Auto leaves reasoning to the model. Other levels are sent to providers that support them.">
            <span>Reasoning</span>
            <span className="faint ellipsis">{shortModel(model)}</span>
          </div>
          <div className="ai-picker-levels">
            {REASONING_EFFORTS.map((level) => (
              <button key={level} type="button" aria-pressed={effort === level} onClick={() => setReasoningEffort(level)}>
                <span>{REASONING_LABELS[level]}</span>
                {effort === level && <Check aria-hidden="true" />}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function ModelPicker() {
  const settings = useAssistant((s) => s.settings);
  const effort = useAssistant((s) => s.reasoningEffort);
  useAssistant((s) => s.clis); // isProviderReady reads it
  const [open, setOpen] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const model = settings && isConfigured(settings) ? settings.providers[settings.active].model : '';
  const anyReady = !!settings && AI_PROVIDERS.some((p) => isProviderReady(settings, p.id));

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!host.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', outside, true);
    return () => window.removeEventListener('pointerdown', outside, true);
  }, [open]);

  return (
    <div className="ai-model-picker" ref={host}>
      {open && settings && (
        <Panel
          settings={settings}
          onClose={() => {
            setOpen(false);
            trigger.current?.focus();
          }}
        />
      )}
      <button
        ref={trigger}
        type="button"
        className="ai-model-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        title={model && settings ? `${model} · ${providerName(settings.active)} · reasoning: ${REASONING_LABELS[effort]}` : 'Choose a model'}
        onClick={() => (anyReady ? setOpen((v) => !v) : openAiSettings())}
      >
        {model && settings ? <ModelIcon provider={settings.active} model={model} /> : <Sparkles aria-hidden="true" />}
        <span className="ellipsis">{model ? shortModel(model) : 'Choose model'}</span>
        {model && <span className="ai-model-effort">{REASONING_LABELS[effort]}</span>}
        <ChevronUp className={open ? 'is-open' : ''} aria-hidden="true" />
      </button>
    </div>
  );
}
