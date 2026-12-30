// Browser preview harness: runs the real UI with Tauri's IPC mocked, fed by
// a fixture exported from a real theme (see vite.config.ts in this folder).
// Development only; never bundled into the app.
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks';

const params = new URLSearchParams(location.search);
const withProject = params.get('project') !== '0';
const withPhone = params.get('phone') !== '0';
(globalThis as { __MTS_RESOURCE_BASE__?: string }).__MTS_RESOURCE_BASE__ = `${location.origin}/__res`;
localStorage.setItem('mts.catalog.consent.v1', '1');

const fixture = await fetch('/__fixture/snapshot.json').then((r) => r.json());
const metadata = await fetch('/__fixture/metadata.json').then((r) => r.json());
const storeHome = await fetch('/__fixture/store-home.json').then((r) => r.json()).catch(() => ({ title: null, hasMore: false, nextStart: 0, sections: [], fetchedAtMs: 0, durationMs: 0 }));
const storeCategories = await fetch('/__fixture/store-categories.json').then((r) => r.json()).catch(() => storeHome);
const storeDetail = await fetch('/__fixture/store-detail.json').then((r) => r.json()).catch(() => null);

const ai: { active: string; providers: Record<string, { baseUrl: string; model: string; hasKey: boolean }>; autoApply: boolean } = {
  active: 'pollinations',
  providers: {
    pollinations: { baseUrl: 'https://text.pollinations.ai/openai', model: 'openai', hasKey: false },
    ollama: { baseUrl: 'http://127.0.0.1:11434/v1', model: '', hasKey: false },
    openrouter: { baseUrl: 'https://openrouter.ai/api/v1', model: '', hasKey: true },
    anthropic: { baseUrl: 'https://api.anthropic.com/v1', model: 'claude-opus-5-5', hasKey: true },
    openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-6.2-sol', hasKey: true },
  },
  autoApply: false,
};
const AI_MODELS: Record<string, string[]> = {
  ollama: ['qwen3:14b', 'llama3.3:70b', 'mistral-small'],
  openrouter: ['anthropic/claude-sonnet-5.5', 'openai/gpt-6.2-sol', 'google/gemini-3-pro', 'moonshotai/kimi-k3.1-pro', 'deepseek/deepseek-v4', 'qwen/qwen3-coder:free', 'x-ai/grok-5', 'mistralai/devstral-2', 'z-ai/glm-5', 'nvidia/nemotron-3-super', 'minimax/minimax-m3', 'someone/other'],
  'claude-code': ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-2', 'claude-haiku-5-5'],
  codex: ['gpt-6.3-astra', 'gpt-6.2-sol'],
  anthropic: ['claude-opus-5-5', 'claude-sonnet-5-5'],
  openai: ['gpt-6.3-astra', 'gpt-6.2-sol'],
};

const device = { serial: '595e1e14', state: 'device', model: '2510DPC44G', product: 'annibale_eea', device: 'annibale', transportId: '3' };
const details = {
  serial: '595e1e14',
  manufacturer: 'Xiaomi',
  brand: 'POCO',
  model: '2510DPC44G',
  marketName: 'POCO F8 Pro',
  androidVersion: '16',
  sdk: 36,
  miuiVersion: null,
  hyperosVersion: 'OS3.0.302.0',
  screen: { width: 1160, height: 2504 },
  screenOverride: null,
  density: 480,
  densityOverride: null,
  abi: 'arm64-v8a',
  themeManagerVersion: '3.0.5.19-global',
  themeManagerInstalled: true,
};

// The Design Station with the open theme in the store: ?designer=live, =review (being reviewed) or =new (not there).
// ?refuse=1 answers the upload the way the station does when it cannot read the names.
const designer = params.get('designer');
const product = { productId: 'p1', productName: String(fixture.title).slice(0, 18), auditId: 'a0', auditState: designer === 'review' ? 'WAIT_AUDIT' : null, auditMiuiVersion: 'V15', productStatus: 'ONLINE', versionName: '1.0', updateTime: '2026-12-25T08:00:00.000+0000' };

const inventory = new Map<string, { item: Record<string, unknown>; files: { path: string; data: number[] }[] }>();
mockWindows('main');
mockIPC((cmd, args) => {
  switch (cmd) {
    case 'app_info':
      return { version: '0.3.0', dataDir: 'C:/Users/me/AppData/Roaming/mi-theme-studio', recovery: null, settings: { adbPath: null, recent: [{ name: 'Glass Flower.mtz', path: 'C:/Themes/Glass Flower.mtz', openedAtMs: Date.now() }], autosaveEnabled: true, autosaveIntervalSeconds: 60, backupsEnabled: true } };
    case 'file_text': {
      // Text files straight from the fixture, so layouts (lock screen MAML, theme_values.xml) draw here too.
      const { path } = args as { path: string };
      return fetch(`/__res/main/${encodeURIComponent(path)}`)
        .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`No such file: ${path}`))))
        .then((text) => ({ path, text, lossy: false, bom: false, rev: 0 }));
    }
    case 'designer_status':
      return { signedIn: !!designer, nickname: designer ? 'Preview' : null, designerType: null, registrationStatus: designer ? 'VERIFIED' : null, profilePic: null, message: null };
    case 'designer_products':
      return { total: 1, data: designer === 'new' ? [] : [product] };
    case 'designer_product':
      return { ...product, description: 'A quiet night among the lanterns.', tags: ['Dark', 'Art'], designerName: 'Preview', authorName: 'Preview' };
    case 'designer_product_versions':
      return [];
    case 'designer_tags':
      return [{ name: 'Content style', subTags: ['Cool', 'Dark', 'Retro'] }, { name: 'Design genre', subTags: ['Anime', 'Art'] }];
    case 'designer_proof_info':
      return { title: fixture.title, designer: 'Preview', author: 'Preview', version: '1.0', description: 'A quiet night among the lanterns.', keywords: 'dark', artworkFiles: 0, artworkBytes: 0, artwork: [], attributions: [] };
    case 'designer_proof_scan':
      return (args as { paths: string[] }).paths.map((path) => ({ path, rel: path.replace(/.*[\\/]/, ''), size: 48e6, root: path, source: true, layers: 24 }));
    case 'designer_proof_outline':
      return { entries: [], bytes: 0, declaration: null };
    case 'designer_upload_package':
      if (params.get('refuse')) throw { code: 'designer_http', message: 'The Design Station refused the request: Content name is required as part of the description.xml.; Designer information is required as part of the description.xml.; Creator information is required as part of the description.xml.' };
      return { auditId: 'a1', productName: '', designerName: '', authorName: '', versionName: '', miuiVersion: '', description: '', fileSize: 0 };
    case 'designer_proof_build':
      return { path: 'C:/proof.zip', bytes: 1000, files: 1 };
    case 'designer_upload_copyright':
      return { fileId: 'f', filename: 'proof.zip' };
    case 'theme_prints':
      return [];
    case 'file_write_text':
      (globalThis as { __lastWrite?: unknown }).__lastWrite = args;
      return fixture;
    case 'project_snapshot':
      return withProject ? fixture : null;
    case 'metadata_get':
      return { localized: ['title', 'designer', 'author'].map((field) => ({ field, locale: 'en_US', value: field === 'title' ? fixture.title : 'Preview' })), ...metadata };
    case 'metadata_update':
    case 'files_delete':
      return fixture;
    case 'reference_snapshot':
      return params.get('ref') ? { ...fixture, title: 'Reference copy' } : null;
    case 'inventory_list':
      return [...inventory.values()].map((v) => v.item);
    case 'inventory_save': {
      const { item, files } = args as { item: Record<string, unknown>; files: { path: string; data: number[] }[] };
      const id = (item.id as string) || `i${Date.now().toString(16)}`;
      const saved = { ...item, id, createdMs: Date.now(), files: files.map((f) => f.path) };
      inventory.set(id, { item: saved, files });
      return saved;
    }
    case 'inventory_update': {
      const { id, patch } = args as { id: string; patch: object };
      const v = inventory.get(id)!;
      v.item = { ...v.item, ...patch };
      return v.item;
    }
    case 'inventory_delete':
      inventory.delete((args as { id: string }).id);
      return null;
    case 'inventory_files':
      return inventory.get((args as { id: string }).id)?.files ?? [];
    case 'adb_log':
    case 'screenshots_list':
    case 'store_downloads':
      return [];
    case 'plugin:dialog|open':
      return params.get('pick');
    case 'icon_pack_open':
      return { name: 'Sample Icons', package: 'com.example.icons', icons: 8120, apps: ['com.android.camera', 'com.android.chrome', 'com.miui.gallery', 'org.telegram.messenger', 'com.discord', 'com.whatsapp', 'com.spotify.music', ...Array.from({ length: 9000 }, (_, i) => `com.example.app${i}`)] };
    case 'icon_pack_samples': {
      const { packages, style } = args as unknown as { packages: string[]; style: { tint: string | null; background: { color: string; scale: number } | null } };
      return Promise.all(packages.map(async (path, i) => {
        const canvas = new OffscreenCanvas(192, 192);
        const ctx = canvas.getContext('2d')!;
        if (style.background) {
          ctx.fillStyle = style.background.color;
          ctx.fillRect(0, 0, 192, 192);
        }
        ctx.strokeStyle = style.tint ?? `hsl(${i * 40} 70% 60%)`;
        ctx.lineWidth = 10;
        ctx.beginPath();
        ctx.arc(96, 96, 85 * ((style.background?.scale ?? 100) / 100), 0, 5);
        ctx.stroke();
        return { path, data: [...new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())] };
      }));
    }
    case 'icon_pack_import':
      (globalThis as { __iconPackImport?: unknown }).__iconPackImport = args;
      return { snapshot: fixture, result: { written: (args as unknown as { packages: string[] }).packages, skipped: [], overwritten: [] }, failed: [] };
    case 'adb_list_apps':
      return [
        ['Camera', 'com.android.camera', true], ['Chrome', 'com.android.chrome', true], ['Gallery', 'com.miui.gallery', true],
        ['Telegram', 'org.telegram.messenger', false], ['Discord', 'com.discord', false], ['Settings', 'com.android.settings', true],
        ['Calendar', 'com.android.calendar', true], ['Spotify', 'com.spotify.music', false],
      ].map(([label, pkg, system]) => ({ label, package: pkg, system }));
    case 'adb_cached_themes':
      return ['Dark Anime', 'Faith', 'Grey Sonnet', 'Holy Sword'].map((title, i) => ({
        localId: `00000000-0000-4000-8000-00000000000${i}`, title, author: 'Xiaomi', designer: null, description: null,
        components: ['icons', 'lockscreen', 'wallpaper'], hasPreview: false,
      }));
    case 'adb_status':
      return { location: { path: 'adb.exe', source: 'bundled' }, searched: [], version: '1.0.41', devices: withPhone ? [device] : [], error: null };
    case 'adb_details':
      return details;
    case 'adb_theme_support':
      return { installed: true, version: '3.0.5.19-global', canApply: false, twoStep: false, canOpenStore: true };
    case 'mirror_status':
      return { available: true, running: false, serial: null, startedMs: null, version: '3.3.1' };
    case 'project_validate':
      return { issues: [], errors: 0, warnings: 0, checkedFiles: fixture.files.length, durationMs: 12 };
    case 'store_page':
      return (args as { query?: { kind?: string } })?.query?.kind === 'categories' ? storeCategories : storeHome;
    case 'store_detail':
      return storeDetail;
    case 'plugin:event|listen':
      return 1;
    // AI: Pollinations (free, no key) straight from the browser, without streaming.
    case 'ai_settings_update': {
      const { patch } = args as { patch: { active?: string; provider?: { id: string; model?: string } } };
      if (patch.active) ai.active = patch.active;
      if (patch.provider) ai.providers[patch.provider.id] = { ...(ai.providers[patch.provider.id] ?? { baseUrl: '', model: '', hasKey: false }), ...patch.provider };
      return structuredClone(ai);
    }
    case 'ai_settings':
      return structuredClone(ai);
    case 'ai_models':
      return AI_MODELS[(args as { provider?: string }).provider ?? ai.active] ?? ['openai'];
    case 'ai_cli_status':
      return [
        { id: 'claude-code', installed: true, signedIn: true, message: 'Signed in with a Claude pro plan.' },
        { id: 'codex', installed: true, signedIn: params.has('codex'), message: params.has('codex') ? 'Signed in with a ChatGPT plus plan.' : 'Not signed in. Run “codex login” in a terminal, then check again.' },
      ];
    case 'ai_cancel':
      return null;
    case 'ai_chat': {
      const { body } = args as { body: Record<string, unknown> };
      if (typeof body.session === 'string') {
        // Claude Code or Codex: one tool call, then the answer.
        const done = (body.messages as { role: string }[]).at(-1)?.role === 'tool';
        return { content: done ? 'Done.' : 'Looking.', reasoning: '', toolCalls: done ? [] : [{ id: 'c1', name: 'list_files', arguments: '{}' }], finishReason: null, model: ai.providers[ai.active]?.model ?? null, usage: { input: 100, output: 10 }, cancelled: false };
      }
      return fetch('/__ai', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, model: 'openai', stream: false }) })
        .then((r) => r.json())
        .then((j) => {
          if (j.error) throw { code: 'ai_http', message: `The AI provider answered: ${j.error.message ?? JSON.stringify(j.error)}` };
          const m = j.choices?.[0]?.message ?? {};
          return { content: m.content ?? '', reasoning: m.reasoning ?? '', toolCalls: (m.tool_calls ?? []).map((c: { id: string; function: { name: string; arguments: unknown } }) => ({ id: c.id, name: c.function.name, arguments: typeof c.function.arguments === 'string' ? c.function.arguments : JSON.stringify(c.function.arguments ?? {}) })), finishReason: j.choices?.[0]?.finish_reason ?? null, model: j.model ?? null, usage: j.usage ? { input: j.usage.prompt_tokens, output: j.usage.completion_tokens } : null, cancelled: false };
        });
    }
    default:
      return null;
  }
});

await import('../../src/main');
const dialog = params.get('dialog');
if (dialog) {
  const { useStore } = await import('../../src/state/store');
  setTimeout(() => useStore.setState({ dialog: { type: 'settings', section: dialog as never } }), 900);
}
if (params.get('menu')) setTimeout(() => (document.querySelector('[aria-label="Menu"]') as HTMLButtonElement | null)?.click(), 1200);
const select = params.get('select');
if (select) {
  const { useStore } = await import('../../src/state/store');
  setTimeout(() => useStore.setState((s) => ({ selection: [select], selectionAnchor: select, layout: { ...s.layout, inspector: true, sidebar: true } }) as never), 1200);
  if (params.get('zoom')) setTimeout(() => {
    const box = document.querySelector('.zoom-box');
    const r = box?.getBoundingClientRect();
    if (box && r) for (let i = 0; i < 6; i++) box.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, clientX: r.left + r.width * 0.3, clientY: r.top + r.height * 0.4, bubbles: true, cancelable: true }));
  }, 2600);
}
const pane = params.get('pane');
if (pane) setTimeout(() => ([...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === pane) as HTMLButtonElement | undefined)?.click(), 2000);
const click = params.get('click');
if (click) {
  setTimeout(() => {
    const target = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === click || b.textContent?.trim().startsWith(click));
    target?.click();
  }, 1600);
}
if (params.get('logs')) {
  const { useStore } = await import('../../src/state/store');
  setTimeout(() => useStore.setState((s) => ({ dockTab: 'output', layout: { ...s.layout, dock: true }, logs: Array.from({ length: 120 }, (_, i) => ({ id: i, atMs: Date.now() - (120 - i) * 1000, level: i % 9 ? 'info' : 'warning', message: `Log line ${i + 1}` })) as never })), 900);
  setTimeout(() => document.querySelectorAll('.dock-body').forEach((el) => (el.scrollTop = el.scrollHeight)), 2200);
}
const section = params.get('section');
const part = params.get('part');
if (section || part) {
  const { useStore } = await import('../../src/state/store');
  setTimeout(() => useStore.setState({ section: (section ?? 'design') as never, part }), 900);
}
