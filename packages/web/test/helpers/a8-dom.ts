// SPDX-License-Identifier: AGPL-3.0-or-later
// Deterministic DOM, task and fetch adapter for the A8 accessibility tests (same adapter as session-storage-ui.test.ts).
// Each test file runs in its own process, so installing these globals once per file is safe.
import assert from 'node:assert/strict';

export type Listener = (event: { target: Element; currentTarget: Element; button: number; preventDefault(): void }) => unknown;
export interface Task { delay: number; due: number; run(): void }

/** Shared mutable adapter state: the focused element and the clock used by the fake timers. */
export const dom: { focused: Element | undefined; now: number } = { focused: undefined, now: 0 };
export const tasks = new Map<number, Task>();
let nextTask = 0;

export class Element {
  children: Element[] = []; attrs = new Map<string, string>(); listeners = new Map<string, Listener[]>();
  text = ''; value = ''; disabled = false; hidden = false; checked = false;
  /** Every text value written to this node, in order (for once-only announcement checks). */
  writes: string[] = [];
  parent: Element | undefined;
  readonly tag: string;
  constructor(tag: string) { this.tag = tag; }
  set id(value: string) { this.attrs.set('id', value); }
  get id(): string { return this.attrs.get('id') ?? ''; }
  set className(value: string) { this.attrs.set('class', value); }
  set textContent(value: string) { this.text = value; this.children = []; this.writes.push(value); }
  get textContent(): string { return this.text + this.children.map((child) => child.textContent).join(''); }
  setAttribute(key: string, value: string): void {
    this.attrs.set(key, value);
    if (key === 'disabled') this.disabled = true;
    if (key === 'hidden') this.hidden = true;
    if (key === 'checked') this.checked = true;
    if (key === 'value') this.value = value;
  }
  getAttribute(key: string): string | null { return this.attrs.get(key) ?? null; }
  hasAttribute(key: string): boolean { return this.attrs.has(key); }
  removeAttribute(key: string): void { this.attrs.delete(key); }
  append(...children: Element[]): void { for (const child of children) { child.remove(); child.parent = this; this.children.push(child); } }
  replaceChildren(...children: Element[]): void { for (const child of [...this.children]) child.remove(); this.text = ''; this.append(...children); }
  get firstChild(): Element | undefined { return this.children[0]; }
  removeChild(child: Element): void { this.children = this.children.filter((item) => item !== child); child.parent = undefined; }
  remove(): void { this.parent?.removeChild(this); }
  showModal(): void {}
  close(): void {}
  addEventListener(key: string, listener: Listener): void { this.listeners.set(key, [...(this.listeners.get(key) ?? []), listener]); }
  dispatch(key: string): void { for (const listener of this.listeners.get(key) ?? []) void listener({ target: this, currentTarget: this, button: 0, preventDefault() {} }); }
  click(): void { if (!this.disabled) this.dispatch('click'); }
  /** Simulates a user toggling a checkbox or radio, then the change event. */
  toggle(checked: boolean): void { assert.equal(this.disabled, false); this.checked = checked; this.dispatch('change'); }
  focus(): void { dom.focused = this; }
  find(predicate: (element: Element) => boolean): Element[] { return [...(predicate(this) ? [this] : []), ...this.children.flatMap((child) => child.find(predicate))]; }
  /** Supports the `.class` selector used by the SPA's heading lookup. */
  querySelector(selector: string): Element | null { return this.find((element) => element.attrs.get('class')?.split(' ').includes(selector.slice(1)) === true)[0] ?? null; }
}

export const root = new Element('root');
export const events = new Element('window');
export const documentEvents = new Element('document');

/** Forgets listeners, timers and DOM from an earlier boot so a later boot in the same file starts clean. */
export function resetDom(): void {
  events.listeners.clear(); documentEvents.listeners.clear(); tasks.clear(); root.children = []; dom.focused = undefined;
}

export const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** Runs every task that is due at the adapter clock, the way a browser would after the clock moved on. */
export function runDueTasks(): void {
  for (const [id, task] of [...tasks].filter(([, item]) => item.due <= dom.now)) { tasks.delete(id); task.run(); }
}

export async function drain(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    await tick();
    for (const [id, task] of [...tasks].filter(([, item]) => item.delay <= 30)) { tasks.delete(id); task.run(); }
  }
}

export async function until(predicate: () => boolean, label = 'UI operation'): Promise<void> {
  for (let i = 0; i < 5000; i++) { await tick(); if (predicate()) return; }
  assert.fail(`${label} did not finish`);
}

export const get = (predicate: (element: Element) => boolean, label = 'element'): Element => {
  const found = root.find(predicate)[0];
  assert.ok(found, `${label} not found`);
  return found;
};
export const button = (text: string): Element => get((element) => element.tag === 'button' && element.textContent === text, text);
export const hasButton = (text: string): boolean => root.find((element) => element.tag === 'button' && element.textContent === text).length > 0;
export const main = (): Element => get((element) => element.tag === 'main');
export const live = (kind: 'polite' | 'urgent'): Element => get((element) => element.id === `live-${kind}`);
export const byId = (id: string): Element => get((element) => element.id === id, `#${id}`);

/** Installs the browser globals the SPA reads. `fetchImpl` answers every request; SSE streams stay open until aborted. */
export function installDom(origin: string, fetchImpl: (input: string, init?: RequestInit) => Promise<Response>): URL {
  const location = new URL(`${origin}/`);
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    documentElement: new Element('html'), body: root, hidden: false, addEventListener: documentEvents.addEventListener.bind(documentEvents),
    getElementById: (id: string) => root.find((element) => element.id === id)[0] ?? null,
    createElement: (tag: string) => new Element(tag), createTextNode: (text: string) => { const element = new Element('#text'); element.textContent = text; return element; },
  } });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { addEventListener: events.addEventListener.bind(events), scrollTo() {} } });
  Object.defineProperty(globalThis, 'location', { configurable: true, value: location });
  Object.defineProperty(globalThis, 'history', { configurable: true, value: { pushState: (_state: unknown, _title: string, path: string) => { location.href = new URL(path, location).href; } } });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { languages: ['en'], clipboard: { writeText: async () => {} } } });
  Object.defineProperty(globalThis, 'setInterval', { configurable: true, value: () => 0 });
  Object.defineProperty(globalThis, 'setTimeout', { configurable: true, value: (run: () => void, delay = 0) => {
    const id = ++nextTask; tasks.set(id, { delay, due: dom.now + delay, run });
    if (delay === 0) setImmediate(() => { const task = tasks.get(id); tasks.delete(id); task?.run(); });
    return id;
  } });
  Object.defineProperty(globalThis, 'clearTimeout', { configurable: true, value: (id: number) => { tasks.delete(id); } });
  Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchImpl });
  return location;
}

/** An event stream that stays open until the request is aborted (the live election connection). */
export function openStream(init?: RequestInit): Response {
  return new Response(new ReadableStream({ start(controller) {
    init?.signal?.addEventListener('abort', () => { try { controller.close(); } catch { /* already closed */ } }, { once: true });
  } }), { headers: { 'Content-Type': 'text/event-stream' } });
}
