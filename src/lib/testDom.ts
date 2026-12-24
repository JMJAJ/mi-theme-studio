// Tests run without a browser: just enough of an XML document for the lock
// screen code. Strict, so XML that does not add up fails the test.
class Node_ {
  parentElement: El | null = null;
  constructor(
    public nodeType: number,
    public nodeValue: string | null,
  ) {}
}

class El extends Node_ {
  childNodes: Node_[] = [];
  constructor(
    public tagName: string,
    private attrs: Map<string, string>,
  ) {
    super(1, null);
  }
  get children() {
    return this.childNodes.filter((n): n is El => n instanceof El);
  }
  get attributes() {
    return Array.from(this.attrs, ([name, value]) => ({ name, value }));
  }
  getAttribute = (name: string) => this.attrs.get(name) ?? null;
  hasAttribute = (name: string) => this.attrs.has(name);
  getElementsByTagName(tag: string): El[] {
    return this.children.flatMap((c) => [...(tag === '*' || c.tagName === tag ? [c] : []), ...c.getElementsByTagName(tag)]);
  }
  /** Only `Tag[attribute]`. */
  querySelectorAll(selector: string): El[] {
    const m = /^(\w+)\[(\w+)\]$/.exec(selector);
    if (!m) throw new Error(`unsupported selector: ${selector}`);
    return this.getElementsByTagName(m[1]).filter((e) => e.hasAttribute(m[2]));
  }
}

const PIECE = /<\?[\s\S]*?\?>|<!--([\s\S]*?)-->|<\/([\w.:-]+)\s*>|<([\w.:-]+)((?:\s+[\w.:-]+="[^"<]*")*)\s*(\/?)>/y;

/** Every element in document order, the root first: what the editor calls ordinals. */
export function parseXml(xml: string): Element[] {
  const top = new El('#document', new Map());
  let at = top;
  const add = (node: Node_) => {
    node.parentElement = at;
    at.childNodes.push(node);
  };
  for (let i = 0; i < xml.length; ) {
    if (xml[i] !== '<') {
      i++;
      continue;
    }
    PIECE.lastIndex = i;
    const m = PIECE.exec(xml);
    if (!m) throw new Error(`Not XML: ${xml.slice(i, i + 80)}`);
    i = PIECE.lastIndex;
    const [, comment, close, open, attrs, self] = m;
    if (comment !== undefined) add(new Node_(8, comment));
    else if (close) {
      if (at.tagName !== close || !at.parentElement) throw new Error(`</${close}> closes <${at.tagName}>`);
      at = at.parentElement;
    } else if (open) {
      const pairs = [...attrs.matchAll(/([\w.:-]+)="([^"]*)"/g)].map((a) => [a[1], a[2].replace(/&lt;/g, '<').replace(/&quot;/g, '"').replace(/&amp;/g, '&')] as const);
      if (new Set(pairs.map(([name]) => name)).size !== pairs.length) throw new Error(`<${open}> has an attribute twice`);
      const el = new El(open, new Map(pairs));
      add(el);
      if (!self) at = el;
    }
  }
  if (at !== top) throw new Error(`<${at.tagName}> is never closed`);
  if (top.children.length !== 1) throw new Error(`${top.children.length} roots`);
  return [top.children[0], ...top.getElementsByTagName('*').slice(1)] as unknown as Element[];
}
