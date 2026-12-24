// Just enough DOM to build a view and read its structure and text.
export class Node {
  children: Node[] = []; attrs = new Map<string, string>(); private text = ''; hidden = false;
  readonly tag: string;
  constructor(tag: string) { this.tag = tag; }
  set textContent(value: string) { this.text = value; this.children = []; }
  get textContent(): string { return this.text + this.children.map((c) => c.textContent).join(''); }
  setAttribute(key: string, value: string): void { this.attrs.set(key, value); }
  getAttribute(key: string): string | null { return this.attrs.get(key) ?? null; }
  addEventListener(): void {}
  append(...children: Node[]): void { this.children.push(...children); }
  find(predicate: (n: Node) => boolean): Node[] { return [...(predicate(this) ? [this] : []), ...this.children.flatMap((c) => c.find(predicate))]; }
}

export function installDom(): void {
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    createElement: (tag: string) => new Node(tag),
    createTextNode: (text: string) => { const n = new Node('#text'); n.textContent = text; return n; },
  } });
}
