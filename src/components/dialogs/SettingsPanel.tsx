// Settings: a large panel with searchable sections on the left and cards of
// setting rows (title + description, control on the right) on the right.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Bot, ExternalLink, Loader2, RefreshCw, FolderOpen, Info, Keyboard, MonitorSmartphone, Palette, RotateCcw, Search, Settings2, ShoppingBag, Smartphone, X, ZoomIn, ZoomOut, type LucideIcon } from 'lucide-react';
import { COMMANDS } from '../../state/commands';
import { closeDialog, updateLayout, useStore } from '../../state/store';
import { DEFAULT_LAYOUT } from '../../state/store';
import * as A from '../../state/actions';
import { MAX_ZOOM, MIN_ZOOM, resetZoom, setZoom, useZoom, zoomIn, zoomOut } from '../../state/zoom';
import { REGIONS, REGION_NOTES, setFreeOnly, setRegion, useThemeStore } from '../../state/themeStore';
import { checkForUpdate, installUpdate, useUpdater } from '../../state/updater';
import { openUrl } from '@tauri-apps/plugin-opener';
import { AI_PROVIDERS, providerPreset } from '../../lib/aiProviders';
import { errorMessage } from '../../lib/api';
import { ProviderIcon } from '../assistant/ProviderIcon';
import { checkClis, chooseProvider, detectAiproxy, isConfigured, loadAiSettings, refreshModels, updateAiSettings, useAssistant } from '../../state/assistant';

export type SettingsSection = 'general' | 'appearance' | 'phone' | 'store' | 'ai' | 'keys' | 'about';

const SECTIONS: { id: SettingsSection; label: string; icon: LucideIcon; keywords: string }[] = [
  { id: 'general', label: 'General', icon: Settings2, keywords: 'recovery autosave backup save interval data folder' },
  { id: 'appearance', label: 'Appearance', icon: Palette, keywords: 'zoom size scale interface layout phone panel' },
  { id: 'phone', label: 'Phone', icon: Smartphone, keywords: 'adb device mirror scrcpy usb' },
  { id: 'store', label: 'Theme store', icon: ShoppingBag, keywords: 'region free paid downloads catalog' },
  { id: 'ai', label: 'AI assistant', icon: Bot, keywords: 'ai assistant chat model provider api key openai chatgpt codex anthropic claude subscription plan aiproxy cliproxy nvidia nim openrouter gemini groq ollama pollinations llm' },
  { id: 'keys', label: 'Keyboard shortcuts', icon: Keyboard, keywords: 'shortcuts keys keybindings hotkeys group ungroup lock screen editor nudge' },
  { id: 'about', label: 'About', icon: Info, keywords: 'version license credits scrcpy' },
];

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className={`switch ${checked ? 'is-on' : ''}`} onClick={() => onChange(!checked)} />;
}

function Row({ title, description, children }: { title: string; description?: ReactNode; children?: ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-text">
        <div className="set-title">{title}</div>
        {description && <div className="set-desc">{description}</div>}
      </div>
      {children && <div className="set-control">{children}</div>}
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="set-group">
      <h3>{title}</h3>
      <div className="set-card">{children}</div>
    </section>
  );
}

const INTERVALS = [
  { value: 30, label: 'Every 30 seconds' },
  { value: 60, label: 'Every minute' },
  { value: 120, label: 'Every 2 minutes' },
  { value: 300, label: 'Every 5 minutes' },
  { value: 600, label: 'Every 10 minutes' },
];

function General() {
  const settings = useStore((s) => s.settings);
  const info = useStore((s) => s.appInfo);
  if (!settings) return null;
  const interval = settings.autosaveIntervalSeconds;
  return (
    <>
      <Group title="Saving and recovery">
        <Row title="Recovery copy" description="Keep a copy of unsaved work in the app data folder, so a crash or power cut never loses edits. Never written over your theme file.">
          <Switch label="Recovery copy" checked={settings.autosaveEnabled} onChange={(v) => void A.updateSettings({ autosaveEnabled: v })} />
        </Row>
        <Row title="Recovery copy interval" description="How often the recovery copy is refreshed while there are unsaved changes.">
          <select className="select" value={interval} disabled={!settings.autosaveEnabled} onChange={(e) => void A.updateSettings({ autosaveIntervalSeconds: Number(e.target.value) })}>
            {[...INTERVALS, ...(INTERVALS.some((i) => i.value === interval) ? [] : [{ value: interval, label: `Every ${interval} seconds` }])].map((i) => (
              <option key={i.value} value={i.value}>
                {i.label}
              </option>
            ))}
          </select>
        </Row>
        <Row title="Backups before overwriting" description="Save the previous version of a theme file before replacing it. The last 10 backups per theme are kept.">
          <Switch label="Backups before overwriting" checked={settings.backupsEnabled} onChange={(v) => void A.updateSettings({ backupsEnabled: v })} />
        </Row>
      </Group>
      {info && (
        <Group title="Storage">
          <Row title="App data folder" description={<span className="mono">{info.dataDir}</span>}>
            <button className="btn btn-sm" onClick={() => void A.revealPath(info.dataDir)}>
              <FolderOpen /> Show
            </button>
          </Row>
        </Group>
      )}
    </>
  );
}

function Appearance() {
  const zoom = useZoom((s) => s.zoom);
  const layout = useStore((s) => s.layout);
  return (
    <>
      <Group title="Interface">
        <Row title="Interface zoom" description="Scale everything in the window. Ctrl+mouse wheel, Ctrl+= and Ctrl+- also work; Ctrl+0 resets.">
          <div className="zoom-control">
            <button className="tb-icon" aria-label="Zoom out" disabled={zoom <= MIN_ZOOM} onClick={zoomOut}>
              <ZoomOut />
            </button>
            <input type="range" min={MIN_ZOOM} max={MAX_ZOOM} step={0.05} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} aria-label="Interface zoom level" />
            <button className="tb-icon" aria-label="Zoom in" disabled={zoom >= MAX_ZOOM} onClick={zoomIn}>
              <ZoomIn />
            </button>
            <button className="zoom-value" onClick={resetZoom} title="Reset to 100%">
              {Math.round(zoom * 100)}%
            </button>
          </div>
        </Row>
      </Group>
      <Group title="Layout">
        <Row title="Phone preview panel" description="Show the phone on the right in every section. It hides by itself in narrow windows.">
          <Switch label="Phone preview panel" checked={layout.phone} onChange={(v) => updateLayout({ phone: v })} />
        </Row>
        <Row title="Bottom panel" description="Problems, output log, ADB log and edit history under the editor.">
          <Switch label="Bottom panel" checked={layout.dock} onChange={(v) => updateLayout({ dock: v })} />
        </Row>
        <Row title="Reset layout" description="Restore panel sizes and visibility to their defaults.">
          <button className="btn btn-sm" onClick={() => updateLayout(DEFAULT_LAYOUT)}>
            <RotateCcw /> Reset
          </button>
        </Row>
      </Group>
    </>
  );
}

function Phone() {
  const settings = useStore((s) => s.settings);
  const adb = useStore((s) => s.adb);
  const mirror = useStore((s) => s.mirror);
  return (
    <>
      <Group title="Connection">
        <Row
          title="adb executable"
          description={
            settings?.adbPath ? (
              <span className="mono">{settings.adbPath}</span>
            ) : (
              <>Automatic: {adb?.location ? <span className="mono">{adb.location.path}</span> : 'not found yet'}</>
            )
          }
        >
          <div className="row" style={{ gap: 6 }}>
            {settings?.adbPath && (
              <button className="btn btn-sm btn-ghost" onClick={() => void A.resetAdbPath()}>
                Use automatic
              </button>
            )}
            <button className="btn btn-sm" onClick={() => void A.chooseAdbPath()}>
              Choose…
            </button>
          </div>
        </Row>
        <Row title="Restart ADB server" description="Fixes most “offline” or stuck devices.">
          <button className="btn btn-sm" onClick={() => void A.restartAdb()}>
            <RotateCcw /> Restart
          </button>
        </Row>
      </Group>
      <Group title="Screen mirroring">
        <Row title="scrcpy" description={mirror?.available ? `Bundled scrcpy ${mirror.version ?? ''}. Opens an interactive window of the phone screen at up to 60 fps, without audio, keeping the phone awake.` : 'The bundled scrcpy was not found. Reinstall Mi Theme Studio.'}>
          <span className={`badge ${mirror?.available ? 'badge-ok' : 'badge-warn'}`}>{mirror?.available ? 'Ready' : 'Missing'}</span>
        </Row>
      </Group>
    </>
  );
}

function Store() {
  const region = useThemeStore((s) => s.region);
  const freeOnly = useThemeStore((s) => s.freeOnly);
  const downloads = useThemeStore((s) => s.downloads);
  return (
    <>
      <Group title="Catalog">
        <Row title="Store region" description="Changes which themes and prices the store shows. US shows the full catalog in USD; IN has the most themes.">
          <select className="select" value={region} onChange={(e) => setRegion(e.target.value)}>
            {REGIONS.map((r) => (
              <option key={r} value={r}>
                {r}
                {REGION_NOTES[r] ? ` · ${REGION_NOTES[r]}` : ''}
              </option>
            ))}
          </select>
        </Row>
        <Row title="Free only" description="Hide paid items. Only free items can be downloaded.">
          <Switch label="Free only" checked={freeOnly} onChange={setFreeOnly} />
        </Row>
      </Group>
      <Group title="Downloads">
        <Row title="Downloaded items" description={`${downloads.length} item${downloads.length === 1 ? '' : 's'} kept offline in the app data folder.`}>
          <button
            className="btn btn-sm"
            onClick={() => {
              closeDialog();
              A.goTo('store');
            }}
          >
            Manage
          </button>
        </Row>
      </Group>
    </>
  );
}

/** Shortcuts that belong to one view rather than to a command. */
const FIXED: [string, [string, string][]][] = [
  [
    'Files and selection',
    [
      ['Move / extend selection', '↑ ↓ / Shift+↑ ↓'],
      ['Expand / collapse folder', '→ / ←'],
      ['Open file', 'Enter'],
      ['Toggle selection', 'Ctrl+Click'],
      ['Select range', 'Shift+Click'],
      ['Apply text edits', 'Ctrl+Enter'],
      ['Open the picture or file a value names (src="…")', 'Ctrl+Click'],
    ],
  ],
  [
    'Lock screen editor',
    [
      ['Select a piece / the piece underneath', 'Click / Click again'],
      ['Add or remove from selection', 'Shift+Click'],
      ['Select several', 'Drag on an empty spot'],
      ['Group selected pieces', 'Ctrl+G'],
      ['Ungroup', 'Ctrl+Shift+G'],
      ['Pick a piece inside a group', 'Double-click'],
      ['Move without snapping', 'Alt+Drag'],
      ['Move a tiny piece by its handles', 'Right-drag'],
      ['Nudge 1 px / 10 px', 'Arrows / Shift+Arrows'],
      ['Rotate in 15° steps', 'Shift+Drag rotate handle'],
      ['Resize freely from a corner', 'Shift+Drag corner'],
      ['Copy / paste pieces', 'Ctrl+C / Ctrl+V'],
      ['Delete selected pieces', 'Del'],
      ['Clear selection', 'Esc'],
    ],
  ],
];

function Keys({ query }: { query: string }) {
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const map = new Map<string, typeof COMMANDS>();
    for (const c of COMMANDS.filter((c) => c.shortcut && (!q || c.label.toLowerCase().includes(q) || c.shortcut.toLowerCase().includes(q)))) {
      map.set(c.group, [...(map.get(c.group) ?? []), c]);
    }
    return [...map.entries()];
  }, [query]);
  return (
    <>
      {groups.map(([group, commands]) => (
        <Group key={group} title={group}>
          {commands.map((c) => (
            <Row key={c.id} title={c.label}>
              <kbd>{c.shortcut}</kbd>
            </Row>
          ))}
        </Group>
      ))}
      {FIXED.map(([title, rows]) => {
        const q = query.trim().toLowerCase();
        const shown = rows.filter(([label, key]) => !q || label.toLowerCase().includes(q) || key.toLowerCase().includes(q) || title.toLowerCase().includes(q));
        return shown.length ? (
          <Group key={title} title={title}>
            {shown.map(([label, key]) => (
              <Row key={label} title={label}>
                <kbd>{key}</kbd>
              </Row>
            ))}
          </Group>
        ) : null;
      })}
    </>
  );
}

function AiSection() {
  const settings = useAssistant((s) => s.settings);
  const models = useAssistant((s) => s.models);
  const modelsLoading = useAssistant((s) => s.modelsLoading);
  const modelsError = useAssistant((s) => s.modelsError);
  const clis = useAssistant((s) => s.clis);
  const [key, setKey] = useState('');
  const [note, setNote] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const active = settings?.active ?? '';
  const preset = providerPreset(active);
  const provider = settings?.providers[active];
  const [url, setUrl] = useState('');
  const [model, setModel] = useState('');

  useEffect(() => {
    void loadAiSettings().then((s) => {
      if (s?.active && isConfigured(s)) void refreshModels();
    });
    // The person may have installed one or signed in since the last check.
    if (useAssistant.getState().clis) void checkClis();
  }, []);
  useEffect(() => {
    setUrl(provider?.baseUrl ?? '');
    setModel(provider?.model ?? '');
    setKey('');
  }, [active, provider?.baseUrl, provider?.model]);

  const run = async (job: () => Promise<string | void>) => {
    setBusy(true);
    setNote(null);
    try {
      const text = await job();
      if (text) setNote({ tone: 'ok', text });
    } catch (error) {
      setNote({ tone: 'err', text: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  };
  if (!settings) return null;
  const cli = preset?.cli ? clis?.find((c) => c.id === active) : undefined;
  const shown = AI_PROVIDERS.filter((p) => !p.cli || p.id === active || clis?.some((c) => c.id === p.id && c.installed));
  const options = model && !models.includes(model) ? [model, ...models] : models;
  const saveKey = () =>
    void run(async () => {
      await updateAiSettings({ provider: { id: active, apiKey: key } });
      setKey('');
      await refreshModels();
      return 'Key saved.';
    });

  return (
    <>
      <Group title="Provider">
        <Row title="AI provider" description={preset?.note ?? 'Pick where the assistant gets its answers. Claude Code and Codex are listed when they are installed on this PC.'}>
          <div className="ai-provider-select">
          {active && <ProviderIcon id={active} />}
          <select className="select" value={active} onChange={(e) => void run(() => chooseProvider(e.target.value))} aria-label="AI provider">
            {!active && <option value="">Choose…</option>}
            {shown.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
          </div>
        </Row>
        {preset?.cli && (
          <Row title="Account" description={cli ? <span className={cli.signedIn ? '' : 'ai-err-text'}>{cli.message}</span> : 'Checking…'}>
            <button
              className="btn"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await checkClis();
                  if (isConfigured() || useAssistant.getState().clis?.some((c) => c.id === active && c.signedIn)) await refreshModels();
                })
              }
            >
              {busy ? <Loader2 className="spin" /> : <RefreshCw />} Check again
            </button>
          </Row>
        )}
        {active === 'aiproxy' && (
          <Row title="Detect AIProxy" description="Reads the address and access key from your AIProxy install (%LOCALAPPDATA%\AIProxy) and checks that the pool answers.">
            <button className="btn" disabled={busy} onClick={() => void run(async () => (await detectAiproxy()).message)}>
              {busy ? <Loader2 className="spin" /> : <RefreshCw />} Detect
            </button>
          </Row>
        )}
        {active && (preset?.editableUrl || !preset) && (
          <Row title="API address" description="Base URL ending in /v1; chat goes to …/chat/completions.">
            <input
              className="input"
              style={{ width: 280 }}
              value={url}
              placeholder="http://127.0.0.1:8080/v1"
              onChange={(e) => setUrl(e.target.value)}
              onBlur={() => url !== (provider?.baseUrl ?? '') && void run(async () => void (await updateAiSettings({ provider: { id: active, baseUrl: url } })))}
            />
          </Row>
        )}
        {active && (preset?.needsKey || active === 'custom' || active === 'ollama') && (
          <Row
            title="API key"
            description={
              <>
                {provider?.hasKey ? 'A key is saved on this PC. It is only sent to this provider.' : preset?.needsKey ? 'Needed for this provider.' : 'Optional for this server.'}{' '}
                {preset?.keyUrl && (
                  <a
                    href={preset.keyUrl}
                    onClick={(e) => {
                      e.preventDefault();
                      void openUrl(preset.keyUrl!);
                    }}
                  >
                    {preset.paid ? 'Get a key' : 'Get a free key'} <ExternalLink style={{ width: 12, height: 12, verticalAlign: -1 }} />
                  </a>
                )}
              </>
            }
          >
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                className="input"
                type="password"
                style={{ width: 200 }}
                value={key}
                placeholder={provider?.hasKey ? '•••••••• (saved)' : (preset?.keyHint ?? 'API key')}
                onChange={(e) => setKey(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && key.trim()) saveKey();
                }}
                aria-label="API key"
              />
              <button className="btn" disabled={!key.trim() || busy} onClick={saveKey}>
                Save
              </button>
              {provider?.hasKey && (
                <button className="btn btn-ghost" disabled={busy} onClick={() => void run(async () => void (await updateAiSettings({ provider: { id: active, apiKey: '' } })))}>
                  Remove
                </button>
              )}
            </div>
          </Row>
        )}
        {active && (
          <Row
            title="Model"
            description={modelsError ? <span className="ai-err-text">{modelsError}</span> : models.length ? `${models.length} chat models available. Pick one that supports tool calling so it can edit files.` : 'Reload the list from the provider, or type a model name.'}
          >
            <div style={{ display: 'flex', gap: 6 }}>
              {options.length ? (
                <select className="select" style={{ maxWidth: 260 }} value={model} onChange={(e) => void run(async () => void (await updateAiSettings({ provider: { id: active, model: e.target.value } })))} aria-label="Model">
                  {!model && <option value="">Choose…</option>}
                  {options.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  className="input"
                  style={{ width: 220 }}
                  value={model}
                  placeholder="model name"
                  onChange={(e) => setModel(e.target.value)}
                  onBlur={() => model !== (provider?.model ?? '') && void run(async () => void (await updateAiSettings({ provider: { id: active, model } })))}
                  aria-label="Model"
                />
              )}
              <button className="btn btn-icon" title="Reload the model list" aria-label="Reload models" disabled={modelsLoading} onClick={() => void refreshModels()}>
                {modelsLoading ? <Loader2 className="spin" /> : <RefreshCw />}
              </button>
            </div>
          </Row>
        )}
        {note && <Row title={note.tone === 'ok' ? 'Done' : 'Problem'} description={<span className={note.tone === 'err' ? 'ai-err-text' : ''}>{note.text}</span>} />}
      </Group>
      <Group title="Editing">
        <Row title="Chat permissions" description="Choose Read only, Theme edits, Supervised, or Full access from the permission control beside the assistant message box. Full access runs local commands with your account permissions." />
        <Row title="Open the assistant" description="As a side panel next to any section, or full screen.">
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className="btn"
              onClick={() => {
                updateLayout({ assistant: true });
                closeDialog();
              }}
            >
              Side panel <kbd>Ctrl+Shift+A</kbd>
            </button>
            <button
              className="btn"
              onClick={() => {
                A.goTo('assistant');
                closeDialog();
              }}
            >
              Full screen <kbd>Ctrl+8</kbd>
            </button>
          </div>
        </Row>
      </Group>
    </>
  );
}

function UpdatesRow() {
  const { status, version, error, checkedAt, progress } = useUpdater();
  const when = checkedAt ? new Date(checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : null;
  const text =
    status === 'checking'
      ? 'Checking…'
      : status === 'available'
        ? `Version ${version} is available.`
        : status === 'downloading'
          ? `Downloading ${version}${progress !== undefined ? ` · ${Math.round(progress * 100)}%` : '…'}`
          : status === 'installing'
            ? 'Installing and restarting…'
            : status === 'none'
              ? `You have the latest version${when ? ` (checked ${when})` : ''}.`
              : status === 'error'
                ? `Could not check: ${error}`
                : 'Checks GitHub for new versions when the app starts and every few hours.';
  return (
    <Row title="Updates" description={text}>
      {status === 'available' ? (
        <button className="btn btn-primary btn-sm" onClick={() => void installUpdate()}>
          Update and restart
        </button>
      ) : (
        <button className="btn btn-sm" disabled={status === 'checking' || status === 'downloading' || status === 'installing'} onClick={() => void checkForUpdate(true)}>
          Check for updates
        </button>
      )}
    </Row>
  );
}

type ChangelogCommit = {
  sha: string;
  html_url: string;
  commit: { message: string; author?: { date?: string } | null; committer?: { date?: string } | null };
};

let changelogCache: ChangelogCommit[] | null = null;
let changelogRequest: Promise<ChangelogCommit[]> | null = null;

function loadChangelog() {
  if (changelogCache) return Promise.resolve(changelogCache);
  if (!changelogRequest) {
    changelogRequest = fetch('https://api.github.com/repos/JMJAJ/mi-theme-studio/commits?per_page=10', {
      headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`GitHub returned ${response.status}.`);
        const commits = (await response.json()) as ChangelogCommit[];
        changelogCache = commits;
        return commits;
      })
      .finally(() => {
        changelogRequest = null;
      });
  }
  return changelogRequest;
}

function Changelog() {
  const [commits, setCommits] = useState<ChangelogCommit[] | null>(changelogCache);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(!changelogCache);

  const refresh = () => {
    setLoading(true);
    setError('');
    void loadChangelog()
      .then(setCommits)
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)))
      .finally(() => setLoading(false));
  };

  useEffect(refresh, []);

  return (
    <Group title="Changelog">
      <div className="set-card changelog-card" aria-live="polite">
        {loading && <div className="changelog-state">Loading recent changes…</div>}
        {error && (
          <div className="changelog-state changelog-error">
            <span>Could not load the changelog: {error}</span>
            <button className="btn btn-sm" onClick={refresh}>Retry</button>
          </div>
        )}
        {commits?.map((entry) => {
          const [title, ...body] = entry.commit.message.split('\n');
          const date = entry.commit.author?.date ?? entry.commit.committer?.date;
          return (
            <button
              key={entry.sha}
              className="changelog-item"
              onClick={() => void openUrl(entry.html_url)}
              title="Open commit on GitHub"
            >
              <span className="changelog-copy">
                <span className="changelog-title">{title}</span>
                {body.join('\n').trim() && <span className="changelog-body">{body.join('\n').trim()}</span>}
              </span>
              <span className="changelog-meta">
                {date && <time dateTime={date}>{new Date(date).toLocaleDateString()}</time>}
                <code>{entry.sha.slice(0, 7)}</code>
              </span>
            </button>
          );
        })}
      </div>
    </Group>
  );
}

function About() {
  const info = useStore((s) => s.appInfo);
  const mirror = useStore((s) => s.mirror);
  return (
    <>
      <div className="about-card">
        <span className="tb-mark about-mark">mi</span>
        <div>
          <div className="about-name">Mi Theme Studio</div>
          <div className="muted">Version {info?.version ?? '—'}</div>
        </div>
      </div>
      <Group title="Version">
        <UpdatesRow />
      </Group>
      <Changelog />
      <Group title="About">
        <Row title="Independent tool" description="Not affiliated with or endorsed by Xiaomi. Contains no Xiaomi application code or assets; store data is loaded from the public Theme Manager service on request." />
        <Row title="License" description="MIT License." />
        <Row title="Bundled software" description={`scrcpy ${mirror?.version ?? ''} by Genymobile (Apache-2.0) with adb (Apache-2.0), FFmpeg and libusb (LGPL-2.1+), SDL2 (zlib). Notices are in the scrcpy folder next to the app.`} />
      </Group>
    </>
  );
}

export function SettingsPanel({ initial = 'general' }: { initial?: SettingsSection }) {
  const [section, setSection] = useState<SettingsSection>(initial);
  const [query, setQuery] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const settings = useStore((s) => s.settings);

  useEffect(() => {
    void A.refreshMirror();
    ref.current?.querySelector<HTMLInputElement>('.set-search input')?.focus();
  }, []);

  const q = query.trim().toLowerCase();
  const visible = SECTIONS.filter((s) => !q || s.label.toLowerCase().includes(q) || s.keywords.includes(q));
  useEffect(() => {
    if (q && visible.length && !visible.some((s) => s.id === section)) setSection(visible[0].id);
  }, [q]);
  const current = SECTIONS.find((s) => s.id === section)!;

  const restore = async () => {
    await A.updateSettings({ autosaveEnabled: true, autosaveIntervalSeconds: 60, backupsEnabled: true });
    if (settings?.adbPath) await A.resetAdbPath();
    resetZoom();
    setRegion('IN');
    setFreeOnly(false);
    updateLayout(DEFAULT_LAYOUT);
  };

  return (
    <div
      className="modal-backdrop settings-backdrop"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) closeDialog();
      }}
    >
      <div
        ref={ref}
        className="settings"
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            closeDialog();
          }
        }}
      >
        <nav className="set-nav" aria-label="Settings sections">
          <label className="set-search">
            <Search />
            <input placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search settings" />
          </label>
          {visible.map(({ id, label, icon: Icon }) => (
            <button key={id} className={`set-nav-item ${section === id ? 'is-active' : ''}`} onClick={() => setSection(id)} aria-current={section === id ? 'page' : undefined}>
              <Icon /> {label}
            </button>
          ))}
          {!visible.length && <span className="faint set-nav-empty">No matching settings</span>}
          <span className="grow" />
          <div className="set-nav-foot">
            <MonitorSmartphone /> Mi Theme Studio
          </div>
        </nav>
        <div className="set-main">
          <header className="set-head">
            <span className="muted">Settings</span>
            <span className="faint">/</span>
            <strong>{current.label}</strong>
            <span className="grow" />
            <button className="btn btn-ghost btn-sm" onClick={() => void restore()} title="Restore every setting to its default">
              <RotateCcw /> Restore defaults
            </button>
            <button className="tb-icon" aria-label="Close settings" onClick={closeDialog}>
              <X />
            </button>
          </header>
          <div className="set-body">
            <div className="set-content">
              {section === 'general' && <General />}
              {section === 'appearance' && <Appearance />}
              {section === 'phone' && <Phone />}
              {section === 'store' && <Store />}
              {section === 'ai' && <AiSection />}
              {section === 'keys' && <Keys query={q && current.id === 'keys' ? q : ''} />}
              {section === 'about' && <About />}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
