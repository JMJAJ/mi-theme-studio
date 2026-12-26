import { useEffect, useRef } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { listen } from '@tauri-apps/api/event';
import { TitleBar } from './components/shell/TitleBar';
import { Rail } from './components/shell/Rail';
import { PhonePanel } from './components/shell/PhonePanel';
import { DesignView } from './components/views/DesignView';
import { CatalogView } from './components/views/CatalogView';
import { LibraryView } from './components/views/LibraryView';
import { GuideView } from './components/views/GuideView';
import { PhoneView } from './components/views/PhoneView';
import { BuildView } from './components/views/BuildView';
import { AssistantChat, AssistantView } from './components/assistant/Assistant';
import { StatusBar } from './components/shell/StatusBar';
import { Explorer } from './components/explorer/Explorer';
import { Workspace } from './components/views/Workspace';
import { Inspector } from './components/inspector/Inspector';
import { Dock } from './components/dock/Dock';
import { DialogHost, Toasts } from './components/dialogs/Dialogs';
import { SwapHost, openSwap } from './components/views/SwapPart';
import { ComponentTemplateHost } from './components/views/ComponentTemplateDialog';
import { ThemeMixerHost } from './components/views/ThemeMixer';
import { IconMakerHost } from './components/views/IconMaker';
import { BackdropHost } from './components/views/Backdrop';
import { PreviewHost } from './components/views/PreviewGenerator';
import { WallpaperCropHost, openWallpaperCrop } from './components/views/WallpaperCrop';
import { SoundTrimHost } from './components/views/SoundTrim';
import { CommandPalette } from './components/dialogs/CommandPalette';
import { ContextMenuHost } from './components/common/Menu';
import { Splitter } from './components/common/Splitter';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { getState, hasPendingEdits, updateLayout, useStore, choiceDialog, log, toast } from './state/store';
import { COMMANDS, isEnabled, targetFolder } from './state/commands';
import { matches, isTextTarget } from './lib/shortcuts';
import { api, type DesignerStatus, type DesignerUploadProgress } from './lib/api';
import { onDesignerSession, usePublish } from './state/publish';
import { notifyLiveThemeOnOpen } from './state/publishNotes';
import * as A from './state/actions';
import { installZoom } from './state/zoom';
import { startUpdateChecks } from './state/updater';
import { useDeviceSummary } from './components/shell/deviceSummary';
import { lockDrop } from './components/views/MamlPreview';
import { dropOnPhone } from './components/views/SurfaceEditor';

const PACKAGE_RE = /\.(mtz|zip)$/i;

function useGlobalShortcuts() {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const state = getState();
      if (state.dialog || state.palette) return;
      for (const command of COMMANDS) {
        const keys = [command.shortcut, ...(command.alt ?? [])].filter(Boolean) as string[];
        if (!keys.some((k) => matches(k, event))) continue;
        if (!command.global && isTextTarget(event.target)) return;
        event.preventDefault();
        if (isEnabled(command, state)) void command.run();
        return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

function useInterfaceZoom() {
  useEffect(() => installZoom(), []);
}

const onPhone = (el: HTMLElement) => !!(el.dataset.pic || el.dataset.spot || el.dataset.dropLock);

function useFileDrop() {
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;
    let highlighted: HTMLElement | null = null;
    const targetAt = (x: number, y: number) => {
      const ratio = window.devicePixelRatio || 1;
      const el = document.elementFromPoint(x / ratio, y / ratio) as HTMLElement | null;
      return el?.closest<HTMLElement>('[data-pic], [data-spot], [data-drop-lock], [data-drop-part], [data-drop-folder]') ?? null;
    };
    const clear = () => {
      highlighted?.classList.remove('is-drop');
      highlighted = null;
    };
    getCurrentWebview()
      .onDragDropEvent(async (event) => {
        const payload = event.payload;
        if (payload.type === 'over') {
          const target = targetAt(payload.position.x, payload.position.y);
          if (target !== highlighted) {
            clear();
            if (target && (target.classList.contains('tree-row') || target.dataset.dropPart || onPhone(target))) {
              target.classList.add('is-drop');
              highlighted = target;
            }
          }
          return;
        }
        if (payload.type === 'leave') {
          clear();
          return;
        }
        if (payload.type !== 'drop') return;
        clear();
        const paths = payload.paths;
        if (!paths.length) return;
        const state = getState();
        const packages = paths.filter((p) => PACKAGE_RE.test(p));
        if (!state.project) {
          if (packages[0]) await A.openPackage(packages[0]);
          else log('warning', 'Drop a .mtz or .zip package to open it.');
          return;
        }
        const target = targetAt(payload.position.x, payload.position.y);
        // Pictures on the phone: they go to what they were dropped on.
        if (target && onPhone(target) && paths.every((p) => /\.(png|jpe?g|webp)$/i.test(p))) {
          const ratio = window.devicePixelRatio || 1;
          if (target.dataset.dropLock) lockDrop.take?.(paths, payload.position.x / ratio, payload.position.y / ratio);
          else await dropOnPhone(paths, target);
          return;
        }
        const part = target?.dataset.dropPart;
        if (part) {
          const project = state.project;
          const def = project.components.find((c) => c.id === part);
          // A theme package on a part card: take that part from it.
          if (packages.length === 1 && paths.length === 1) {
            const snapshot = await api.referenceOpen(packages[0]).catch(() => null);
            if (snapshot) {
              useStore.setState({ reference: snapshot, refIndex: new Map(snapshot.files.map((f) => [f.path, f])) });
              openSwap({ part });
            } else toast('error', 'Could not read that theme package.');
            return;
          }
          // One picture on Wallpapers: ask where it goes and name it for the phone.
          if (part === 'wallpapers' && paths.length === 1 && /\.(jpe?g|png|webp)$/i.test(paths[0])) {
            const where = await choiceDialog({
              title: 'Use this picture as wallpaper',
              message: 'Where should it show?',
              choices: [
                { id: 'both', label: 'Home & lock screen', primary: true },
                { id: 'home', label: 'Home screen' },
                { id: 'lock', label: 'Lock screen' },
                { id: 'cancel', label: 'Cancel' },
              ],
            });
            if (where === 'both' || where === 'home' || where === 'lock') {
              if (await A.setWallpaperFromFile(paths[0], where)) {
                // Straight on to cropping it for the screen (lock screen copy when that is the only one set).
                const re = where === 'lock' ? /(^|\/)default_lock_wallpaper\./i : /(^|\/)default_wallpaper\./i;
                const set = getState().project?.files.find((f) => re.test(f.path));
                if (set) openWallpaperCrop(set.path);
              }
            }
            return;
          }
          const container = project.containers.find((c) => c.component === part);
          const existing = project.files.find((f) => f.component === part);
          const dest = container ? `${container.name}!/` : existing ? existing.path.split('/').slice(0, -1).join('/') : def && !def.archive ? def.defaultRoot : null;
          if (dest === null && def?.archive && def.defaultRoot) {
            // Parts kept in an archive get it created on the first drop.
            if (await A.ensureContainer(def.defaultRoot)) await A.importFiles(paths, `${def.defaultRoot}!/`);
            return;
          }
          if (dest === null) {
            A.goTo('design', part);
            toast('info', `Set up ${def?.label ?? part} here first, then drop the files again.`);
            return;
          }
          await A.importFiles(paths, dest);
          return;
        }
        const folder = target?.dataset.dropFolder ?? targetFolder();
        if (packages.length === paths.length && packages.length === 1) {
          const choice = await choiceDialog({
            title: 'Dropped a theme package',
            message: `What should happen with ${packages[0].split(/[\\/]/).pop()}?`,
            choices: [
              { id: 'open', label: 'Open it', primary: true },
              { id: 'reference', label: 'Open as reference' },
              { id: 'add', label: 'Add as a file' },
              { id: 'cancel', label: 'Cancel' },
            ],
          });
          if (choice === 'open') await A.openPackage(packages[0]);
          if (choice === 'reference') {
            const snapshot = await api.referenceOpen(packages[0]).catch(() => null);
            if (snapshot) {
              useStore.setState({ reference: snapshot, refIndex: new Map(snapshot.files.map((f) => [f.path, f])), sideTab: 'reference' });
            }
          }
          if (choice === 'add') await A.importFiles(paths, folder);
          return;
        }
        await A.importFiles(paths, folder);
      })
      .then((fn) => {
        // Gone again before it was ready: a second listener would do everything twice.
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
}

/** Keeps the Design Station sign-in (saved between runs) in the store. */
function useDesignerSession() {
  useEffect(() => {
    let disposed = false;
    const unlisteners: (() => void)[] = [];
    const keep = (p: Promise<() => void>) => p.then((fn) => (disposed ? fn() : unlisteners.push(fn))).catch(() => undefined);
    const adopt = (designer: DesignerStatus) => {
      const before = useStore.getState().designer?.message;
      useStore.setState({ designer });
      onDesignerSession(designer.signedIn);
      if (designer.signedIn) void notifyLiveThemeOnOpen();
      // Why signing in did not work, said once.
      if (designer.message && designer.message !== before) toast('warning', designer.message);
    };
    api.designerStatus().then((designer) => {
      useStore.setState({ designer });
      if (designer.signedIn) void notifyLiveThemeOnOpen();
    }).catch(() => undefined);
    keep(listen<DesignerStatus>('designer-session', (event) => adopt(event.payload)));
    keep(listen('designer-login-closed', () => {
      usePublish.setState({ signingIn: false });
      // They may have registered as a designer in that window.
      if (useStore.getState().designer?.unregistered) api.designerStatus().then(adopt).catch(() => undefined);
    }));
    keep(listen<DesignerUploadProgress>('designer-upload', (event) => usePublish.setState({ progress: event.payload })));
    return () => {
      disposed = true;
      unlisteners.forEach((fn) => fn());
    };
  }, []);
}

/** Opens a .mtz double-clicked in Explorer, at launch or while the app is running. */
function useOpenedPackages() {
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;
    listen<string>('open-package', (event) => void A.openPackage(event.payload))
      .then((fn) => (disposed ? fn() : (unlisten = fn)))
      .catch(() => undefined);
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
}

function useCloseGuard() {
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;
    const win = getCurrentWindow();
    win
      .onCloseRequested(async (event) => {
        // The window closes after this unless it is prevented.
        if (!(await A.ensureCanDiscard('quit'))) return event.preventDefault();
        // Saved or given up: no copy to offer at the next start.
        await api.projectClose().catch(() => undefined);
      })
      .then((fn) => {
        // Gone again before it was ready: a second listener would do everything twice.
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
}

function useBackgroundTasks() {
  const interval = useStore((s) => (s.settings?.autosaveEnabled ? s.settings.autosaveIntervalSeconds : 0));
  useEffect(() => {
    if (!interval) return;
    const timer = window.setInterval(() => void A.autosaveTick(), interval * 1000);
    return () => window.clearInterval(timer);
  }, [interval]);

  // Poll `adb devices` while the window is visible so the device chip stays truthful.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && getState().adb?.location) void A.refreshAdb(true);
    }, 5000);
    return () => window.clearInterval(timer);
  }, []);

  const title = useStore((s) => (s.project ? `${s.project.dirty || hasPendingEdits(s) ? '● ' : ''}${s.project.title} — Mi Theme Studio` : 'Mi Theme Studio'));
  useEffect(() => {
    document.title = title;
    void getCurrentWindow()
      .setTitle(title)
      .catch(() => undefined);
  }, [title]);
}

/** Files: the advanced, file-level editor (explorer, tabs, inspector). */
function FilesSection() {
  const layout = useStore((s) => s.layout);
  return (
    <div className="files-section">
      {layout.sidebar && (
        <>
          <aside className="sidebar" style={{ width: layout.sidebarWidth }} aria-label="Files">
            <ErrorBoundary name="Explorer">
              <Explorer />
            </ErrorBoundary>
          </aside>
          <Splitter orientation="vertical" label="Resize file list" value={layout.sidebarWidth} min={220} max={560} onChange={(sidebarWidth) => updateLayout({ sidebarWidth })} />
        </>
      )}
      <div className="files-main">
        <ErrorBoundary name="Editor">
          <Workspace />
        </ErrorBoundary>
      </div>
      {layout.inspector && (
        <>
          <Splitter orientation="vertical" label="Resize details" value={layout.inspectorWidth} min={240} max={520} direction={-1} onChange={(inspectorWidth) => updateLayout({ inspectorWidth })} />
          <div style={{ width: layout.inspectorWidth, display: 'flex', minHeight: 0 }}>
            <ErrorBoundary name="Details">
              <Inspector />
            </ErrorBoundary>
          </div>
        </>
      )}
    </div>
  );
}

function SectionView() {
  const section = useStore((s) => s.section);
  const project = useStore((s) => s.project);
  switch (section) {
    case 'files':
      return project ? <FilesSection /> : <DesignView />;
    case 'store':
      return <CatalogView />;
    case 'library':
      return <LibraryView />;
    case 'guide':
      return <GuideView />;
    case 'phone':
      return <PhoneView />;
    case 'assistant':
      return <AssistantView />;
    case 'check':
      return project ? <BuildView /> : <DesignView />;
    default:
      return <DesignView />;
  }
}

export function App() {
  const layout = useStore((s) => s.layout);
  const section = useStore((s) => s.section);
  const deviceReady = useDeviceSummary().ready;
  const started = useRef(false);
  useGlobalShortcuts();
  useInterfaceZoom();
  useFileDrop();
  useCloseGuard();
  useOpenedPackages();
  useDesignerSession();
  useBackgroundTasks();

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void A.init().then(async () => {
      const launched = await api.launchPackageTake().catch(() => null);
      if (!launched) return;
      await A.openPackage(launched);
      // The start screen offers this, but it was skipped.
      const { project, recoveryOffer } = getState();
      if (project && recoveryOffer) toast('info', `Unsaved work on “${recoveryOffer.name}” was kept from a session that ended without saving. You can also restore it on the start screen, after closing this theme.`, undefined, [{ label: 'Restore', run: () => void A.restoreRecovery() }]);
    });
    startUpdateChecks();
  }, []);

  return (
    <div className="app">
      <TitleBar />
      <div className="main">
        <Rail />
        <div className="stage">
          <main className="center">
            <ErrorBoundary key={section} name="This section">
              <SectionView />
            </ErrorBoundary>
            {layout.dock && (
              <>
                <Splitter orientation="horizontal" label="Resize bottom panel" value={layout.dockHeight} min={90} max={560} direction={-1} onChange={(dockHeight) => updateLayout({ dockHeight })} />
                <div style={{ height: layout.dockHeight, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                  <ErrorBoundary name="Bottom panel">
                    <Dock />
                  </ErrorBoundary>
                </div>
              </>
            )}
          </main>
        </div>
        {layout.assistant && section !== 'assistant' && (
          <div className="assistant-dock">
            <Splitter orientation="vertical" label="Resize assistant" value={layout.assistantWidth} min={300} max={720} direction={-1} onChange={(assistantWidth) => updateLayout({ assistantWidth })} />
            <div style={{ width: `clamp(300px, ${layout.assistantWidth}px, 40vw)`, display: 'flex', minHeight: 0 }}>
              <ErrorBoundary name="Assistant">
                <AssistantChat mode="side" />
              </ErrorBoundary>
            </div>
          </div>
        )}
        {layout.phone && !(section === 'phone' && !deviceReady) && (
          <div className="phone-dock">
            <Splitter orientation="vertical" label="Resize phone preview" value={layout.phoneWidth} min={280} max={620} direction={-1} onChange={(phoneWidth) => updateLayout({ phoneWidth })} />
            {/* Scales with the window: never more than about a third of it. */}
            <div style={{ width: `clamp(280px, ${layout.phoneWidth}px, 30vw)`, display: 'flex', minHeight: 0 }}>
              <ErrorBoundary name="Phone preview">
                <PhonePanel />
              </ErrorBoundary>
            </div>
          </div>
        )}
      </div>
      <StatusBar />
      <ErrorBoundary name="Dialog">
        <DialogHost />
        <SwapHost />
        <PreviewHost />
        <ThemeMixerHost />
        <ComponentTemplateHost />
        <IconMakerHost />
        <BackdropHost />
        <WallpaperCropHost />
        <SoundTrimHost />
      </ErrorBoundary>
      <CommandPalette />
      <ContextMenuHost />
      <Toasts />
    </div>
  );
}
