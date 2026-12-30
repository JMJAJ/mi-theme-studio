// Check & export: is the theme ready, what is left to do, and the two ways out of the app.
import { useMemo } from 'react';
import { ChevronRight } from 'lucide-react';
import { useStore } from '../../state/store';
import { formatVersion, useThemeCompatibility } from '../../state/compat';
import { useReadiness } from '../../state/readiness';
import { fileChecks, outlook, storeChecks } from '../../lib/exportReadiness';
import { plural } from '../../lib/format';
import type { ProjectSnapshot } from '../../lib/types';
import { CheckHero } from './CheckHero';
import { TodoList } from './PublishReadiness';
import { PublishWizard } from './PublishWizard';
import { PublishedThemes } from './PublishedThemes';
import { projectId, reviewState, usePublish } from '../../state/publish';

export function BuildView() {
  const project = useStore((s) => s.project);
  const publishing = usePublish((s) => s.active && s.projectId === projectId(project));
  if (!project) return <div className="empty">Open a package to build it.</div>;
  return publishing ? <PublishWizard /> : <CheckPage project={project} />;
}

function CheckPage({ project }: { project: ProjectSnapshot }) {
  const ready = useReadiness();
  const compat = useThemeCompatibility();
  const warnings = useStore((s) => s.validation?.warnings ?? 0);
  const found = useMemo(() => {
    if (!ready) return null;
    const phone = compat && { supported: compat.supported, theme: compat.themeUiVersion?.toString() ?? null, phone: compat.deviceFormat === null ? null : formatVersion(compat.deviceFormat) };
    const file = fileChecks(ready.checks, { nameless: ready.nameless, phone, warnings });
    const store = storeChecks(ready.checks, ready.waiting);
    return { file, store, look: outlook(file, store, ready.waiting && ready.entry ? reviewState(ready.entry).label : null) };
  }, [ready, compat, warnings]);

  return (
    <div className="view">
      <div className="design check-page">
        <CheckHero project={project} ready={ready} look={found?.look ?? null} />
        {found && <TodoList checks={[...found.file, ...found.store]} later={ready?.waiting} />}
        <PublishedThemes />
        <SmallPrint project={project} />
      </div>
    </div>
  );
}

/** For those who want to know; nothing here needs doing. */
function SmallPrint({ project }: { project: ProjectSnapshot }) {
  const validation = useStore((s) => s.validation);
  const backups = useStore((s) => s.settings?.backupsEnabled ?? true);
  const rebuilt = project.containers.filter((c) => c.status !== 'original');
  const borrowed = project.attributions;

  return (
    <div className="small-print">
      {borrowed.length > 0 && (
        <details>
          <summary>
            <ChevronRight /> {plural(borrowed.reduce((n, a) => n + a.files, 0), 'file')} from other themes
          </summary>
          <ul>
            {borrowed.map((a, i) => (
              <li key={i}>
                {plural(a.files, 'file')} from “{a.sourceTitle}”{a.sourceAuthor ? ` by ${a.sourceAuthor}` : ''}, {a.sourceFile}
              </li>
            ))}
          </ul>
        </details>
      )}
      <details>
        <summary>
          <ChevronRight /> How the file is written and checked
        </summary>
        <ul>
          <li>Every file in the theme is kept, also ones this app does not know.</li>
          {project.containers.length > 0 && (
            <li>
              {rebuilt.length
                ? `Parts you changed are packed again: ${rebuilt.map((c) => c.name).join(', ')}. The other ${project.containers.length - rebuilt.length} are copied exactly as they are.`
                : `None of the ${plural(project.containers.length, 'packed part')} changed, so they are copied exactly as they are.`}
            </li>
          )}
          <li>After writing, the file is read back and compared.{backups ? ' If it replaces an older file, that one is kept in the backups folder.' : ''}</li>
          {validation && (
            <li>
              {plural(validation.checkedFiles, 'file')}, {plural(validation.checkedXml ?? 0, 'XML document')} and {plural(validation.checkedReferences ?? 0, 'picture reference')} were checked.
            </li>
          )}
          {(validation?.limitations ?? []).map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}
