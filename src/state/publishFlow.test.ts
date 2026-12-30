// Publishing a theme that is in the store already, with the native side played by `answers`:
// one press of Publish has to be enough to get to what only the designer can say.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MetadataView, ProjectSnapshot } from '../lib/types';

const calls: { command: string; args: Record<string, unknown> }[] = [];
const answers: Record<string, (args: Record<string, unknown>) => unknown> = {};
const stored = new Map<string, string>();

vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  g.window = { setTimeout, clearTimeout, setInterval, clearInterval, addEventListener() {}, removeEventListener() {} };
});
vi.stubGlobal('localStorage', { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k) });
vi.mock('@tauri-apps/api/core', async (original) => ({
  ...(await original<object>()),
  invoke: async (command: string, args: Record<string, unknown>) => {
    calls.push({ command, args });
    return answers[command]?.(args) ?? null;
  },
}));

const { useStore } = await import('./store');
const { useNotes } = await import('./publishNotes');
const { cancelPublishing, publishSeparately, runPublish, startPublishing, updateForm, usePublish, usePublished } = await import('./publish');

let rev = 1;
let meta: MetadataView;
const snapshot = () =>
  ({ name: 'Vagabond.mtz', title: 'Vagabond', sourcePath: 'C:/Vagabond.mtz', dirty: false, files: [{ path: 'description.xml', rev, component: 'metadata', kind: 'xml' }], containers: [] }) as unknown as ProjectSnapshot;
const plain = (name: string) => meta.fields.find((f) => f.name === name)?.value;
const sent = (command: string) => calls.filter((c) => c.command === command).map((c) => c.args);
const psd = { path: 'C:/Lock.psd', rel: 'Lock.psd', size: 1, root: 'C:/Lock.psd', source: true, layers: 9 };
const row = { productId: 'p1', productName: 'Vagabond', productStatus: 'ONLINE', auditState: null as string | null, auditMiuiVersion: 'V15', versionName: '1.0' };
const opened = () => vi.waitFor(() => expect(usePublish.getState()).toMatchObject({ active: true, opening: false }));

beforeEach(() => {
  calls.length = 0;
  rev = 1;
  row.auditState = null;
  // As it was refused: made for HyperOS 3, with its names in English only.
  meta = {
    exists: true,
    root: 'MIUI-Theme',
    error: null,
    localized: ['title', 'designer', 'author'].map((field) => ({ field, locale: 'en_US', value: field === 'title' ? 'Vagabond' : 'Jxint' })),
    fields: Object.entries({ title: 'Vagabond', designer: 'Jxint', author: 'Jxint', version: '1.0', uiVersion: '17', miuiAdapterVersion: '3.3', editorVersion: '2.0.8', resourceType: 'theme', moduleVersion: 'x', description: 'Musashi' }).map(
      ([name, value]) => ({ name, value, attributes: [], complex: false }),
    ),
  };
  Object.assign(answers, {
    metadata_get: () => meta,
    metadata_update: ({ fields, localized }: { fields: { name: string; value: string }[]; localized?: MetadataView['localized'] }) => {
      meta = {
        ...meta,
        fields: [...meta.fields.filter((f) => !fields.some((n) => n.name === f.name)), ...fields.map((f) => ({ ...f, attributes: [], complex: false }))],
        localized: [...meta.localized, ...(localized ?? [])],
      };
      rev++;
      return snapshot();
    },
    designer_proof_info: () => ({ title: 'Vagabond', designer: 'Jxint', author: 'Jxint', version: plain('version'), description: 'Musashi', keywords: '', artworkFiles: 0, artworkBytes: 0, artwork: [], attributions: [] }),
    designer_proof_scan: () => [psd],
    designer_tags: () => [],
    designer_products: () => ({ data: [row] }),
    designer_product: () => ({ ...row, tags: ['Dark'], designerName: 'Jxint', authorName: 'Jxint', description: 'Musashi' }),
    designer_upload_package: () => ({ auditId: 'a1' }),
    designer_proof_build: () => ({ path: 'p.zip', bytes: 1, files: 1 }),
    designer_upload_copyright: () => ({ fileId: 'f', filename: 'p.zip' }),
  });
  cancelPublishing();
  stored.clear();
  useNotes.setState({ records: [] });
  usePublished.setState({ rows: [], loaded: false, loading: false, error: null });
  useStore.setState({ project: snapshot(), drafts: {}, colorEdits: {}, dialog: null, designer: { signedIn: true, nickname: 'Jxint' } as never, validation: { errors: 0, warnings: 0 } as never });
});

describe('publishing a theme that is in the store', () => {
  it('goes up as a new version, complete but for what changed', async () => {
    startPublishing();
    await opened();
    expect(usePublish.getState()).toMatchObject({ updateOf: { productId: 'p1', live: true }, miuiVersion: 'V17', tags: ['Dark'], step: 'proof' });
    expect(usePublish.getState().form).toMatchObject({ productName: 'Vagabond', versionName: '1.1' });

    usePublish.setState({ extraFiles: [psd.path], extraEntries: [psd] });
    await runPublish();
    // Nothing goes out without it, and it is asked for on the last step.
    expect(usePublish.getState().step).toBe('submit');
    expect(sent('designer_upload_package')).toEqual([]);

    updateForm({ changeLog: 'Made for HyperOS 3' });
    await runPublish();
    expect(usePublish.getState()).toMatchObject({ step: 'done', taskError: null });
    expect(sent('designer_upload_package')).toEqual([expect.objectContaining({ miuiVersion: 'V17', productId: 'p1' })]);
    expect(plain('version')).toBe('1.1');
    expect(meta.localized.filter((t) => t.locale === 'zh_CN').map((t) => t.field)).toEqual(['title', 'designer', 'author']);
  });

  it('opens on the last step once the proof is known', async () => {
    startPublishing();
    await opened();
    usePublish.setState({ extraFiles: [psd.path], extraEntries: [psd], step: 'details' });
    startPublishing();
    await opened();
    expect(usePublish.getState().step).toBe('submit');
  });

  it('can be sent as a theme of its own, and stays that', async () => {
    startPublishing();
    await opened();
    await publishSeparately();
    expect(usePublish.getState()).toMatchObject({ updateOf: null, separate: true, step: 'details' });
    startPublishing();
    await opened();
    expect(usePublish.getState()).toMatchObject({ updateOf: null, separate: true });
  });

  it('is not sent twice while a review is running', async () => {
    row.auditState = 'WAIT_AUDIT';
    startPublishing();
    await opened();
    expect(usePublish.getState().updateOf).toBeNull();
    usePublish.setState({ tags: ['Dark'], extraEntries: [psd] });
    await runPublish();
    expect(sent('designer_upload_package')).toEqual([]);
  });

  it('sends nothing when the theme cannot be got ready', async () => {
    startPublishing();
    await opened();
    updateForm({ changeLog: 'x' });
    answers.metadata_update = () => Promise.reject({ code: 'io', message: 'no' });
    await runPublish();
    expect(sent('designer_upload_package')).toEqual([]);
    expect(usePublish.getState().taskError).toMatch(/nothing was sent/);
  });
});
