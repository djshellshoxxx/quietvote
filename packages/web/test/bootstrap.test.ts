import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const built = await build({ entryPoints: [fileURLToPath(new URL('../src/bootstrap.ts', import.meta.url))], bundle: true,
  format: 'iife', target: 'es2015', write: false, minify: true, logLevel: 'silent' });
const source = built.outputFiles![0]!.text;

function fixture() {
  const attributes = new Map([['data-qv-error', 'E-GEN-UNSUPPORTED'], ['data-loading', 'Loading'], ['data-failed', 'Startup failed']]);
  const status = { textContent: 'Use the command-line voter.', getAttribute: (key: string) => attributes.get(key) ?? null,
    setAttribute: (key: string, value: string) => attributes.set(key, value), removeAttribute: (key: string) => attributes.delete(key) };
  const listeners = new Map<string, () => void>();
  const original = { integrity: 'sha384-pinned-module', src: '/assets/app.test.js', type: 'module', crossOrigin: 'anonymous',
    cloneNode(deep: boolean) { assert.equal(deep, true); return { ...this, addEventListener: (kind: string, callback: () => void) => listeners.set(kind, callback) }; } };
  let removed = false;
  const template = { content: { querySelector: () => original }, remove: () => { removed = true; } };
  const appended: unknown[] = [];
  let randomCalls = 0;
  const crypto = { getRandomValues: (bytes: Uint8Array) => { randomCalls++; return bytes; } };
  const dialog = { showModal() {}, close() {} };
  const moduleSupport: { noModule?: boolean } = { noModule: false };
  const document = { getElementById: (id: string) => id === 'qv-startup' ? status : template,
    createElement: (name: string) => name === 'dialog' ? dialog : moduleSupport,
    body: { appendChild: (script: unknown) => { appended.push(script); } } };
  const sandbox = { document, window: { crypto }, BigInt, Uint8Array };
  return { sandbox, attributes, status, original, appended, listeners, moduleSupport, dialog, crypto,
    randomCalls: () => randomCalls, removed: () => removed };
}

test('bootstrap executes the existing pinned module only after a usable capability check', () => {
  const f = fixture(); runInNewContext(source, f.sandbox);
  assert.equal(f.randomCalls(), 1);
  assert.equal(f.appended.length, 1);
  assert.notEqual(f.appended[0], f.original, 'the template element stays inert until cloned');
  const script = f.appended[0] as typeof f.original;
  for (const key of ['integrity', 'src', 'type', 'crossOrigin'] as const) assert.equal(script[key], f.original[key]);
  assert.equal(f.status.textContent, 'Loading'); assert.equal(f.attributes.has('data-qv-error'), false);
  assert.equal(f.removed(), true);
  f.listeners.get('error')!();
  assert.equal(f.status.textContent, 'Startup failed');
  assert.equal(f.attributes.get('data-qv-error'), 'E-GEN-UNKNOWN', 'transport failure is not a missing-capability claim');
});

for (const [name, mutate] of [
  ['BigInt', (f) => { Reflect.set(f.sandbox, 'BigInt', undefined); }],
  ['typed arrays', (f) => { Reflect.set(f.sandbox, 'Uint8Array', undefined); }],
  ['crypto', (f) => { Reflect.set(f.sandbox.window, 'crypto', undefined); }],
  ['getRandomValues', (f) => { Reflect.set(f.crypto, 'getRandomValues', undefined); }],
  ['refused randomness', (f) => { f.crypto.getRandomValues = () => { throw new Error('policy denied'); }; }],
  ['throwing capability getter', (f) => { Object.defineProperty(f.sandbox.window, 'crypto', { get() { throw new Error('denied'); } }); }],
  ['dialog open', (f) => { Reflect.set(f.dialog, 'showModal', undefined); }],
  ['dialog close', (f) => { Reflect.set(f.dialog, 'close', undefined); }],
  ['module scripts', (f) => { delete f.moduleSupport.noModule; }],
] as [string, (f: ReturnType<typeof fixture>) => void][]) {
  test(`bootstrap preserves visible CLI guidance without evaluating the app when missing ${name}`, () => {
    const f = fixture(); mutate(f); runInNewContext(source, f.sandbox);
    assert.equal(f.appended.length, 0);
    assert.equal(f.removed(), false);
    assert.equal(f.status.textContent, 'Use the command-line voter.');
    assert.equal(f.attributes.get('data-qv-error'), 'E-GEN-UNSUPPORTED');
  });
}

test('bootstrap does not require IndexedDB, SubtleCrypto or Worker for read-only startup', () => {
  const f = fixture(); runInNewContext(source, f.sandbox);
  assert.equal(f.appended.length, 1, 'optional/operation-specific facilities are checked by their existing workflows');
});

test('bootstrap reports a refused script dispatch without leaving a loading claim', () => {
  const f = fixture(); f.sandbox.document.body.appendChild = () => { throw new Error('DOM refused'); };
  runInNewContext(source, f.sandbox);
  assert.equal(f.appended.length, 0);
  assert.equal(f.status.textContent, 'Startup failed');
  assert.equal(f.attributes.get('data-qv-error'), 'E-GEN-UNKNOWN');
});
