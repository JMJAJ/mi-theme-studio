import type { ReactNode } from 'react';
import { AlertTriangle, CircleX, Info, Moon, RefreshCw, Wrench } from 'lucide-react';
import type { Issue } from '../../lib/types';
import { useStore } from '../../state/store';
import { useColors } from '../../state/colors';
import * as A from '../../state/actions';
import { runCommand } from '../../state/commands';
import { api } from '../../lib/api';
import { lineOf } from '../../lib/mamlEdit';

export function issueIcon(issue: Issue) {
  if (issue.severity === 'error') return <CircleX className="err" />;
  if (issue.severity === 'warning') return <AlertTriangle className="warn" />;
  return <Info style={{ color: 'var(--info)' }} />;
}

function openIssue(issue: Issue) {
  const state = useStore.getState();
  if (!issue.path) return;
  if (state.fileIndex.has(issue.path)) {
    const path = issue.path;
    A.openFile(path);
    A.revealInExplorer(path);
    void revealIssueLine(path, issue.message);
  } else {
    A.toggleExpanded(issue.path, 'main', true);
    A.select(issue.path, 'single');
  }
}

/**
 * Problems carry a file, not a line. Find the line from what the message names
 * (`bg12.png`, or "line 12" for syntax errors), then jump there and highlight it.
 */
async function revealIssueLine(path: string, message: string) {
  const info = useStore.getState().fileIndex.get(path);
  if (!info || (info.kind !== 'xml' && info.kind !== 'text')) return;
  const lineNo = /\bline (\d+)/i.exec(message);
  const byteAt = /\bat byte (\d+)/i.exec(message);
  const token = /`([^`]+)`/.exec(message)?.[1] ?? /“([^”]+)”/.exec(message)?.[1];
  try {
    if (lineNo) return A.revealInFile(path, Number(lineNo[1]), 1, 0);
    if (byteAt) {
      // Syntax errors point at a UTF-8 byte offset in the BOM-less text.
      const { text } = await api.fileText(path);
      const at = charIndexOfByte(text, Number(byteAt[1]));
      const { line, column } = lineOf(text, at);
      return A.revealInFile(path, line, column, 0);
    }
    if (!token) return;
    const { text } = await api.fileText(path);
    // Prefer the name inside quotes (an attribute value), then anywhere.
    let at = text.search(new RegExp(`["'/]${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`));
    at = at >= 0 ? at + 1 : text.indexOf(token);
    if (at < 0) return;
    const { line, column } = lineOf(text, at);
    A.revealInFile(path, line, column, token.length);
  } catch {
    // The file opens either way; only the jump is skipped.
  }
}

/** The UTF-16 index in `text` where UTF-8 byte offset `byte` falls. */
function charIndexOfByte(text: string, byte: number) {
  let bytes = 0;
  let i = 0;
  while (i < text.length && bytes < byte) {
    const cp = text.codePointAt(i)!;
    bytes += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    i += cp > 0xffff ? 2 : 1;
  }
  return i;
}

/** The button that puts a problem right, when the app knows how. */
function IssueFix({ issue }: { issue: Issue }) {
  const act = (label: string, icon: ReactNode, title: string, run: () => void) => (
    <button
      className="btn btn-sm"
      title={title}
      onClick={(e) => {
        e.stopPropagation();
        run();
      }}
    >
      {icon} {label}
    </button>
  );
  const { fix, path } = issue;
  if (fix === 'pack-folder' && path) return act('Pack folder', <Wrench />, 'Pack the folder into one archive, the way phones read it', () => void A.packFolder(path));
  if (fix === 'convert-format' && path) return act('Convert', <Wrench />, CONVERT, () => void A.convertImages([path]));
  if (fix === 'create-description') return act('Create', <Wrench />, 'Add a description.xml', () => void A.createDescription());
  if (fix === 'dark-colors')
    return act('Show colours', <Moon />, 'List the colours without a dark value on the Colours page', () => {
      useColors.setState({ filter: 'missing' });
      A.goTo('design', 'colors');
    });
  return null;
}

const CONVERT = 'Re-encode to the format the file name says; names and references stay the same';
export const convertible = (issues: Issue[]) => issues.filter((i) => i.fix === 'convert-format' && i.path).map((i) => i.path!);

/** Names in backticks as code, the way the checker writes them. */
const worded = (message: string) => message.split('`').map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part));

/** Some of the problems, a few at a time, each with its file below and one button. */
export function ProblemDigest({ issues, max = 6 }: { issues: Issue[]; max?: number }) {
  // Many pictures with one fix are one line; the row they stand under has its button.
  const pictures = convertible(issues);
  const single = pictures.length > 1 ? issues.filter((i) => i.fix !== 'convert-format') : issues;
  const shown = single.slice(0, max);
  return (
    <div className="digest" role="list">
      {pictures.length > 1 && (
        <div className="digest-row" role="listitem">
          <span className="grow">
            {pictures.length} pictures are stored in another format than their name says
            <span className="path" title={pictures.join('\n')}>{pictures.slice(0, 4).map((p) => p.slice(p.lastIndexOf('/') + 1)).join(', ')}{pictures.length > 4 ? ` and ${pictures.length - 4} more` : ''}</span>
          </span>
        </div>
      )}
      {shown.map((issue, i) => (
        <div key={i} className="digest-row" role="listitem" title={issue.code}>
          <span className="grow">
            {worded(issue.message)}
            {issue.path && <span className="path">{issue.path}</span>}
          </span>
          {issue.fix ? (
            <IssueFix issue={issue} />
          ) : (
            issue.path && (
              <button className="btn btn-sm" onClick={() => openIssue(issue)}>
                Open file
              </button>
            )
          )}
        </div>
      ))}
      {single.length > shown.length && (
        <div className="digest-row">
          <button className="btn-link" onClick={() => runCommand('view.problems')}>
            Show all {single.length} in the Problems panel
          </button>
        </div>
      )}
    </div>
  );
}

export function ProblemList() {
  const validation = useStore((s) => s.validation);
  if (!validation) return <div className="tree-empty">Validation has not run yet.</div>;
  if (!validation.issues.length) return <div className="tree-empty">No problems found in {validation.checkedFiles} files.</div>;
  const pictures = convertible(validation.issues);
  return (
    <div role="list">
      {pictures.length > 1 && (
        <div className="problem-row problem-bulk">
          <RefreshCw className="warn" />
          <span className="ellipsis">{pictures.length} images are stored in a different format than their extension says.</span>
          <button className="btn btn-sm" title={CONVERT} onClick={() => void A.convertImages(pictures)}>
            <Wrench /> Convert all
          </button>
        </div>
      )}
      {validation.issues.map((issue, i) => (
        <div
          key={i}
          role="listitem"
          className="problem-row"
          tabIndex={0}
          onClick={() => openIssue(issue)}
          onKeyDown={(e) => e.key === 'Enter' && openIssue(issue)}
          title={issue.code}
        >
          {issueIcon(issue)}
          <span className="ellipsis">{issue.message}</span>
          <IssueFix issue={issue} />
          {issue.path && <span className="path">{issue.path}</span>}
        </div>
      ))}
    </div>
  );
}
