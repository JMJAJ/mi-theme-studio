// What happens to work that is not saved yet, with the native side played by `answers`.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DownloadEvent } from '@tauri-apps/plugin-updater';
import type { ProjectSnapshot } from '../lib/types';

const calls: string[] = [];
const answers: Record<string, (args: Record<string, unknown>) => unknown> = {};
const stored = new Map<string, string>();
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  g.window = { setTimeout, clearTimeout, setInterval, clearInterval, addEventListener() {}, removeEventListener() {} };
});
vi.stubGlobal('localStorage', { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k) });
vi.mock('@tauri-apps/api/core', async (original) => ({
  ...(await original<object>()),
  invoke: async (command: string, args: Record<string, unknown>) => {
    calls.push(command);
    return answers[command]?.(args) ?? null;
  },
}));
const picker = vi.hoisted(() => ({ open: vi.fn(), save: vi.fn() }));
vi.mock('@tauri-apps/plugin-dialog', () => picker);
const update = vi.hoisted(() => ({ version: '9.0.0', download: vi.fn(), install: vi.fn() }));
vi.mock('@tauri-apps/plugin-updater', () => ({ check: async () => update }));
vi.mock('@tauri-apps/plugin-process', () => ({ relaunch: vi.fn() }));

const { useStore } = await import('./store');
const A = await import('./actions');

const project = (rev = 1) => ({ name: 'A.mtz', title: 'A', sourcePath: 'C:/A.mtz', dirty: true, files: [{ path: 'description.xml', rev, component: 'meta', kind: 'xml' }], containers: [] }) as unknown as ProjectSnapshot;
const drafts = { 'description.xml': { text: '<theme>edited</theme>', baseRev: 1 } } as unknown as ReturnType<typeof useStore.getState>['drafts'];

/** Answers the question that is on screen, once it is. */
async function answer(id: string) {
  await vi.waitFor(() => expect(useStore.getState().dialog?.type).toBe('choice'));
  const dialog = useStore.getState().dialog;
  if (dialog?.type === 'choice') dialog.resolve(id);
  useStore.setState({ dialog: null });
}

beforeEach(() => {
  calls.length = 0;
  for (const key of Object.keys(answers)) delete answers[key];
  picker.open.mockReset();
  update.download.mockReset();
  update.install.mockReset();
  useStore.setState({ project: project(), drafts, colorEdits: {}, dialog: null });
});

describe('giving up changes', () => {
  it('keeps the edits when no other theme is picked after all', async () => {
    picker.open.mockResolvedValue(null);
    const opening = A.openPackage();
    await answer('discard');
    await opening;
    expect(picker.open).toHaveBeenCalled();
    expect(calls).not.toContain('project_open');
    expect(useStore.getState().drafts).toEqual(drafts);
  });

  it('keeps the edits when the other theme cannot be opened, and drops them when it is', async () => {
    answers.project_open = () => Promise.reject({ code: 'io', message: 'gone' });
    let opening = A.openPackage('C:/B.mtz');
    await answer('discard');
    await opening;
    expect(useStore.getState().drafts).toEqual(drafts);

    answers.project_open = () => ({ ...project(), title: 'B' });
    opening = A.openPackage('C:/B.mtz');
    await answer('discard');
    await opening;
    expect(useStore.getState().project?.title).toBe('B');
    expect(useStore.getState().drafts).toEqual({});
  });
});

describe('updating the app', () => {
  it('asks about unsaved work once the update is there, and does not download it twice', async () => {
    const { checkForUpdate, installUpdate, useUpdater } = await import('./updater');
    await checkForUpdate();
    update.download.mockImplementation(async (on: (e: DownloadEvent) => void) => on({ event: 'Progress', data: { chunkLength: 1 } }));

    let installing = installUpdate();
    await answer('cancel');
    await installing;
    expect(update.install).not.toHaveBeenCalled();
    expect(useUpdater.getState().status).toBe('available');
    expect(useStore.getState().drafts).toEqual(drafts);

    installing = installUpdate();
    await answer('discard');
    await installing;
    expect(update.download).toHaveBeenCalledTimes(1);
    expect(calls).toContain('autosave_discard');
    expect(update.install).toHaveBeenCalledTimes(1);
  });

  it('does not ask when the download fails', async () => {
    const { checkForUpdate, installUpdate, useUpdater } = await import('./updater');
    await checkForUpdate();
    update.download.mockRejectedValue(new Error('offline'));
    await installUpdate();
    expect(useStore.getState().dialog).toBeNull();
    expect(useStore.getState().drafts).toEqual(drafts);
    expect(useUpdater.getState().status).toBe('available');
  });
});

describe('publishing', () => {
  const prepare = async () => {
    const publish = await import('./publish');
    useStore.setState({ designer: { signedIn: true } as never });
    publish.usePublish.setState({
      active: true,
      running: false,
      step: 'submit',
      audit: null,
      form: { productName: 'A', versionName: '1.0', designerName: 'd', authorName: 'a', description: 'x', talkToUs: '', changeLog: '' },
      tags: ['Cool'],
    });
    answers.designer_upload_package = () => ({ auditId: '1' });
    answers.designer_proof_build = () => ({ path: 'p.zip', bytes: 1, files: 1 });
    answers.designer_upload_copyright = () => ({ fileId: 'f', filename: 'p.zip' });
    return publish;
  };

  it('puts open edits into the theme before it is sent', async () => {
    const { runPublish, usePublish } = await prepare();
    answers.file_write_text = () => project(2);
    await runPublish();
    expect(usePublish.getState().step).toBe('done');
    expect(calls.indexOf('file_write_text')).toBeGreaterThanOrEqual(0);
    expect(calls.indexOf('file_write_text')).toBeLessThan(calls.indexOf('designer_upload_package'));
    expect(useStore.getState().drafts).toEqual({});
  });

  it('sends nothing when an edit cannot be applied', async () => {
    const { runPublish, usePublish } = await prepare();
    answers.file_write_text = () => Promise.reject({ code: 'io', message: 'no' });
    await runPublish();
    expect(calls).not.toContain('designer_upload_package');
    expect(usePublish.getState()).toMatchObject({ running: false, step: 'submit' });
    expect(useStore.getState().drafts).toEqual(drafts);
  });
});

describe('the apps of the stock resource browser', () => {
  it('are all remembered when one is added while they load', async () => {
    const { addApps, reopenApps, useBrowser } = await import('./resourceBrowser');
    const kept = () => (JSON.parse(stored.get('mts.stock.v1') ?? '[]') as string[]).sort();
    stored.set('mts.stock.v1', JSON.stringify(['C:/gone.apk', 'C:/one.apk', 'C:/two.apk']));
    answers.stock_open = async ({ path }) => {
      await wait(path === 'C:/new.apk' ? 5 : 40);
      if (path === 'C:/gone.apk') throw { code: 'io', message: 'gone' };
      return { info: { package: path, name: path, version: '', path, folder: false, kept: false }, list: { colors: [], sizes: [], pictures: [] } };
    };
    const loading = reopenApps();
    await wait(10);
    await addApps(['C:/new.apk']);
    expect(kept()).toEqual(['C:/gone.apk', 'C:/new.apk', 'C:/one.apk', 'C:/two.apk']);
    await loading;
    expect(useBrowser.getState().apps).toHaveLength(3);
    // Taking one off the list still takes it off.
    const { removeApp } = await import('./resourceBrowser');
    await removeApp(useBrowser.getState().apps.find((a) => a.info.path === 'C:/one.apk')!);
    expect(kept()).toEqual(['C:/gone.apk', 'C:/new.apk', 'C:/two.apk']);
  });
});
