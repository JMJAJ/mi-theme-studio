// A tick-box file tree for choosing what goes into the proof of copyright: folders keep
// their structure, a folder's box ticks everything inside it, and any file can be unticked.
// Files say what they are to a reviewer: layered, flattened, a document, an image.
import { useMemo, useState } from 'react';
import { ChevronRight, File, FileImage, FileText, Folder, Layers, Search, X } from 'lucide-react';
import { formatBytes } from '../../lib/format';

export interface PickTag {
  text: string;
  tone: 'ok' | 'warn' | 'plain';
}

export interface PickEntry {
  /** Identifies the file (what is sent back through onToggle). */
  key: string;
  /** Where it sits: `Folder/sub/file.psd`; nested package paths use `/` as well. */
  rel: string;
  size: number;
  /** The picked item the file belongs to; its top node gets a remove button. */
  root?: string;
  tag?: PickTag;
}

interface Node {
  path: string;
  name: string;
  folder: boolean;
  root?: string;
  tag?: PickTag;
  keys: string[];
  size: number;
  children: Node[];
}

/** More files than this get a search box. */
const MANY = 12;
const DOCUMENT = /\.(pdf|docx?|txt|md|rtf|odt|html?)$/i;
const IMAGE = /\.(png|jpe?g|webp|gif|bmp|heic|svg|tiff?)$/i;

/** What a picked file is worth to a reviewer. */
export function proofTag(file: { path: string; source: boolean; layers: number | null }): PickTag | undefined {
  if (file.source) {
    if (file.layers === null) return { text: 'source file', tone: 'ok' };
    return file.layers > 1 ? { text: `${file.layers} layers`, tone: 'ok' } : { text: 'no layers', tone: 'warn' };
  }
  if (DOCUMENT.test(file.path)) return { text: 'document', tone: 'plain' };
  return IMAGE.test(file.path) ? { text: 'image', tone: 'plain' } : undefined;
}

function build(entries: PickEntry[]): Node[] {
  const top: Node[] = [];
  const index = new Map<string, Node>();
  for (const entry of entries) {
    const parts = entry.rel.replace(/!\//g, '/').split('/').filter(Boolean);
    let siblings = top;
    let prefix = '';
    const trail: Node[] = [];
    parts.forEach((part, i) => {
      prefix = prefix ? `${prefix}/${part}` : part;
      const isFile = i === parts.length - 1;
      const id = isFile ? `${prefix}\u0000${entry.key}` : prefix;
      let node = index.get(id);
      if (!node) {
        node = { path: id, name: part, folder: !isFile, root: i === 0 ? entry.root : undefined, tag: isFile ? entry.tag : undefined, keys: [], size: 0, children: [] };
        index.set(id, node);
        siblings.push(node);
      }
      trail.push(node);
      siblings = node.children;
    });
    for (const node of trail) {
      node.keys.push(entry.key);
      node.size += entry.size;
    }
  }
  const sort = (nodes: Node[]) => {
    nodes.sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    nodes.forEach((n) => sort(n.children));
  };
  sort(top);
  return top;
}

function Box({ state, onChange, label }: { state: 'all' | 'some' | 'none'; onChange: (include: boolean) => void; label: string }) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      checked={state === 'all'}
      ref={(el) => {
        if (el) el.indeterminate = state === 'some';
      }}
      onChange={() => onChange(state !== 'all')}
      onClick={(e) => e.stopPropagation()}
    />
  );
}

function FileIcon({ node }: { node: Node }) {
  if (node.folder) return <Folder className="tree-icon folder" />;
  if (node.tag?.text.includes('layers') || node.tag?.text === 'source file') return <Layers className="tree-icon" />;
  if (DOCUMENT.test(node.name)) return <FileText className="tree-icon" />;
  return IMAGE.test(node.name) ? <FileImage className="tree-icon" /> : <File className="tree-icon" />;
}

export function ProofTree({
  entries,
  excluded = [],
  onToggle,
  onRemove,
  empty,
}: {
  entries: PickEntry[];
  excluded?: string[];
  /** Without it the tree is only for looking. */
  onToggle?: (keys: string[], include: boolean) => void;
  /** Called with a picked item's root when its top node's remove button is used. */
  onRemove?: (root: string) => void;
  empty?: string;
}) {
  const [query, setQuery] = useState('');
  const [tickedOnly, setTickedOnly] = useState(false);
  const out = useMemo(() => new Set(excluded), [excluded]);
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = useMemo(
    () => (words.length || tickedOnly ? entries.filter((e) => (!tickedOnly || !out.has(e.key)) && words.every((w) => e.rel.toLowerCase().includes(w))) : entries),
    [entries, query, tickedOnly, tickedOnly ? out : null],
  );
  const nodes = useMemo(() => build(shown), [shown]);
  // Top-level folders start open; the rest start closed until the user opens them.
  const [open, setOpen] = useState<Record<string, boolean>>({});

  if (!entries.length) return empty ? <div className="field-hint">{empty}</div> : null;

  const rows = (list: Node[], depth: number): React.ReactNode =>
    list.map((node) => {
      const ticked = node.keys.filter((k) => !out.has(k)).length;
      const state = ticked === 0 ? 'none' : ticked === node.keys.length ? 'all' : 'some';
      // Few results are worth seeing without opening every folder.
      const isOpen = node.folder && (open[node.path] ?? (depth === 0 || (words.length > 0 && shown.length <= 60)));
      return (
        <div key={node.path}>
          <div
            className={`pick-row ${state === 'none' ? 'is-off' : ''}`}
            style={{ paddingLeft: 6 + depth * 16 }}
            onClick={() => node.folder && setOpen((o) => ({ ...o, [node.path]: !isOpen }))}
          >
            <span className={`tree-twisty ${isOpen ? 'is-open' : ''}`}>{node.folder && <ChevronRight />}</span>
            {onToggle && <Box state={state} label={`Include ${node.name}`} onChange={(include) => onToggle(node.keys, include)} />}
            <FileIcon node={node} />
            <span className="tree-name" title={node.name}>{node.name}</span>
            {node.tag && <span className={`pick-tag tone-${node.tag.tone}`}>{node.tag.text}</span>}
            <span className="tree-meta">
              {node.folder ? (onToggle ? `${ticked}/${node.keys.length} · ` : `${node.keys.length} · `) : ''}
              {formatBytes(node.size)}
            </span>
            {onRemove && node.root && (
              <button
                className="btn btn-sm btn-icon"
                aria-label={`Remove ${node.name}`}
                title="Remove from the list"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove(node.root!);
                }}
              >
                <X />
              </button>
            )}
          </div>
          {isOpen && rows(node.children, depth + 1)}
        </div>
      );
    });

  const all = entries.map((e) => e.key);
  const tickedAll = all.filter((k) => !out.has(k)).length;
  // All and None act on what is in sight, so a search picks one part of the theme.
  const inSight = shown.map((e) => e.key);
  const tickedHere = inSight.filter((k) => !out.has(k)).length;
  const narrowed = shown.length !== entries.length;
  return (
    <div className="pick-tree">
      {(onToggle || entries.length > MANY) && (
        <div className="pick-head">
          {onToggle && (
            <span className="muted">
              {tickedAll} of {all.length} ticked
            </span>
          )}
          {entries.length > MANY && (
            <label className="pick-search">
              <Search />
              <input value={query} placeholder="Find files" aria-label="Find files" onChange={(e) => setQuery(e.target.value)} />
            </label>
          )}
          <span className="grow" />
          {onToggle && entries.length > MANY && (
            <label className="check">
              <input type="checkbox" checked={tickedOnly} onChange={(e) => setTickedOnly(e.target.checked)} /> Ticked only
            </label>
          )}
          {onToggle && (
            <>
              <button className="btn btn-sm" onClick={() => onToggle(inSight, true)} disabled={tickedHere === inSight.length}>
                {narrowed ? `Tick these ${inSight.length}` : 'All'}
              </button>
              <button className="btn btn-sm" onClick={() => onToggle(inSight, false)} disabled={tickedHere === 0}>
                {narrowed ? 'Untick these' : 'None'}
              </button>
            </>
          )}
        </div>
      )}
      <div className="pick-body">{nodes.length ? rows(nodes, 0) : <div className="field-hint pick-empty">No file matches.</div>}</div>
    </div>
  );
}
