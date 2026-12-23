// theme_values.xml files: where they are and how entries go into them. Text in,
// text out; formatting, comments and every other entry stay as they are.
import type { Mode } from './colorTokens';
import { NESTED_SEP, splitNested } from './paths';

const VALUES_RE = /^(.*?)(nightmode\/)?theme_values\.xml$/i;

/** The part and mode of a theme_values.xml, or null for any other file. */
export function valuesFile(path: string): { part: string; mode: Mode } | null {
  const [outer, inner] = splitNested(path);
  const m = VALUES_RE.exec(inner ?? outer);
  if (!m || (m[1] && !m[1].endsWith('/'))) return null;
  const folder = m[1].replace(/\/$/, '');
  const part = inner === null ? folder : folder ? `${outer}${NESTED_SEP}${folder}` : outer;
  return { part: part || outer, mode: m[2] ? 'night' : 'light' };
}

/** The dark mode file next to a light one, and the other way round. */
export function twinFile(path: string): string {
  return /nightmode\/theme_values\.xml$/i.test(path) ? path.replace(/nightmode\/(theme_values\.xml)$/i, '$1') : path.replace(/(theme_values\.xml)$/i, 'nightmode/$1');
}

/** The part's file for a mode: the one in the theme, or where it belongs. */
export function valuesPath(paths: Iterable<string>, part: string, mode: Mode): string {
  for (const path of paths) {
    const at = valuesFile(path);
    if (at?.part === part && at.mode === mode) return path;
  }
  return `${part}${part.includes(NESTED_SEP) ? '/' : NESTED_SEP}${mode === 'night' ? 'nightmode/' : ''}theme_values.xml`;
}

/** Comments blanked out with offsets kept, so a commented-out entry is not taken for a real one. */
export const withoutComments = (text: string) => text.replace(/<!--[\s\S]*?-->/g, (c) => ' '.repeat(c.length));

const EMPTY = "<?xml version='1.0' encoding='utf-8' standalone='yes'?>\n<MIUI_Theme_Values>\n</MIUI_Theme_Values>\n";
export const escapeAttr = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** Add lines before the closing root tag, indented like the ones already there. */
export function insertLines(text: string, lines: string[]): string {
  const source = text.trim() ? text : EMPTY;
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const indent = /(?:^|\n)([ \t]+)<\w/.exec(source)?.[1] ?? '    ';
  const block = lines.map((l) => `${indent}${l}${eol}`).join('');
  // `<MIUI_Theme_Values/>` has nothing to insert into yet.
  const empty = /<(MIUI_Theme_Values)\b([^>]*?)\s*\/>\s*$/.exec(source);
  if (empty) return `${source.slice(0, empty.index)}<${empty[1]}${empty[2]}>${eol}${block}</${empty[1]}>${eol}`;
  const close = source.lastIndexOf('</');
  if (close < 0) return source;
  const head = source.slice(0, close).replace(/[ \t]+$/, '');
  return `${head}${head.endsWith('\n') ? '' : eol}${block}${source.slice(close)}`;
}

/** Set entries of one kind by name: every copy of a name is changed, new names are added, null takes a name out. */
export function setValues(text: string, tag: 'color' | 'dimen', values: Record<string, string | null>): string {
  const found = new Set<string>();
  const changes: { from: number; to: number; put: string }[] = [];
  for (const m of withoutComments(text).matchAll(new RegExp(`<${tag}\\b[^>]*?\\bname\\s*=\\s*["']([^"']+)["'][^>]*>([^<]*)</${tag}>`, 'g'))) {
    const value = values[m[1]];
    if (value === undefined) continue;
    found.add(m[1]);
    const end = m.index + m[0].length;
    if (value !== null) {
      const to = end - `</${tag}>`.length;
      changes.push({ from: to - m[2].length, to, put: value });
      continue;
    }
    // An entry on a line of its own takes the line with it.
    const before = /(?:^|\n)[ \t]*$/.exec(text.slice(0, m.index));
    const after = /^[ \t]*(?:\r?\n|$)/.exec(text.slice(end));
    if (before && after) changes.push({ from: m.index - (before[0].length - Number(before[0].startsWith('\n'))), to: end + after[0].length, put: '' });
    else changes.push({ from: m.index, to: end, put: '' });
  }
  let out = text;
  for (const { from, to, put } of changes.reverse()) out = out.slice(0, from) + put + out.slice(to);
  const added = Object.entries(values).filter((e): e is [string, string] => e[1] !== null && !found.has(e[0]));
  return added.length ? insertLines(out, added.map(([name, value]) => `<${tag} name="${escapeAttr(name)}">${value}</${tag}>`)) : out;
}
