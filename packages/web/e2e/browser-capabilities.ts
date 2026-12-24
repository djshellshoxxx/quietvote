// @verifies QV-13-REQ-044
// @verifies QV-08-REQ-003
// Production bootstrap under the real CSP; unavailable features are removed before any page script runs.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as bundle } from 'esbuild';
import { buildSite, csp } from '../src/build/site.ts';
import { EN } from '../src/i18n/en.ts';
import { launchBrowser } from './browser.ts';

const dist = mkdtempSync(join(tmpdir(), 'qv-capabilities-'));
await buildSite(dist);
const mime: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' };
const server = createServer((request, response) => {
  const path = new URL(request.url ?? '/', 'http://localhost').pathname;
  const file = path.startsWith('/assets/') && existsSync(join(dist, path)) ? path : '/index.html';
  response.writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream',
    'Content-Security-Policy': csp().header, 'X-Content-Type-Options': 'nosniff' });
  response.end(readFileSync(join(dist, file)));
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
let browser: Awaited<ReturnType<typeof launchBrowser>> | undefined;
try {
  browser = await launchBrowser();
  for (const capability of ['BigInt', 'random', 'denied-random', 'dialog', 'module'] as const) {
    const context = await browser.newContext();
    try {
      await context.addInitScript((missing) => {
        const state = window as unknown as { startupStorageOpens: number }; state.startupStorageOpens = 0;
        const open = IDBFactory.prototype.open;
        IDBFactory.prototype.open = function (...args: Parameters<IDBFactory['open']>): IDBOpenDBRequest {
          state.startupStorageOpens++; return open.apply(this, args);
        };
        if (missing === 'BigInt') Reflect.set(window, 'BigInt', undefined);
        if (missing === 'random') Object.defineProperty(crypto, 'getRandomValues', { value: undefined });
        if (missing === 'denied-random') Object.defineProperty(crypto, 'getRandomValues', { value: () => { throw new Error('refused'); } });
        if (missing === 'dialog') Reflect.set(HTMLDialogElement.prototype, 'showModal', undefined);
        if (missing === 'module') Reflect.deleteProperty(HTMLScriptElement.prototype, 'noModule');
      }, capability);
      const page = await context.newPage();
      const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(origin, { waitUntil: 'load' });
      const status = page.locator('#qv-startup[data-qv-error="E-GEN-UNSUPPORTED"]');
      assert.equal(await status.innerText(), EN['qv.shell.unsupportedBrowser'].message);
      assert.equal(await page.locator('script[type="module"]').count(), 0, 'the application element remains inert');
      assert.equal(await page.evaluate(() => (window as unknown as { startupStorageOpens: number }).startupStorageOpens), 0);
      assert.deepEqual(errors, []);
      console.log(`ok - ${capability}: visible CLI guidance before application initialization`);
    } finally { await context.close(); }
  }
  for (const optional of ['none', 'IndexedDB', 'SubtleCrypto'] as const) {
    const context = await browser.newContext();
    try {
      await context.addInitScript((missing) => {
        if (missing === 'IndexedDB') IDBFactory.prototype.open = () => { throw new DOMException('refused', 'SecurityError'); };
        if (missing === 'SubtleCrypto') Object.defineProperty(crypto, 'subtle', { value: undefined });
      }, optional);
      const page = await context.newPage();
      const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (event) => { if (/Content Security|Trusted Type/i.test(event.text())) errors.push(event.text()); });
      await page.goto(origin);
      await page.getByRole('heading', { name: 'How this works', exact: true }).waitFor();
      assert.equal(await page.locator('#qv-startup').count(), 0);
      assert.equal(await page.locator('script[type="module"][integrity]').count(), 1);
      if (optional === 'IndexedDB') {
        await page.getByRole('button', { name: 'Use this page only', exact: true }).click();
        await page.getByRole('heading', { name: 'Session-only storage', exact: true }).waitFor();
      }
      assert.deepEqual(errors, []);
      console.log(`ok - ${optional}: supported read-only startup${optional === 'IndexedDB' ? ' and explicit page-session choice' : ''}`);
    } finally { await context.close(); }
  }
  // QV-08-REQ-003: the crypto package, unmodified, gives the corpus's known answers inside the browser. The same
  // operation table as `qv vectors check` is bundled for the browser; a Node built-in would fail the bundle.
  const corpus = fileURLToPath(new URL('../../../test-vectors/v1/', import.meta.url));
  const files = ['primitives', 'protocol'].flatMap((top) => readdirSync(join(corpus, top), { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.json')).map((name) => JSON.parse(readFileSync(join(corpus, top, name), 'utf8')) as { operation: string; vectors: { id: string; input: unknown; expect: { ok: boolean; output?: unknown; error?: string } }[] }));
  const script = await bundle({
    stdin: { contents: `import { runners } from './vectors-ops.ts'; import { canonicalize } from '@quietvote/crypto';
      globalThis.qvVectors = async (files) => {
        const failed = []; let passed = 0;
        for (const file of files) for (const v of file.vectors) {
          const got = await runners[file.operation](v.input);
          const same = v.expect.ok ? !got.__err && canonicalize(got) === canonicalize(v.expect.output) : got.__err === v.expect.error;
          if (same) passed++; else failed.push(file.operation + ' ' + v.id);
        }
        return { passed, failed };
      };`, resolveDir: fileURLToPath(new URL('../../cli/src/', import.meta.url)), loader: 'ts' },
    bundle: true, write: false, platform: 'browser', format: 'iife', target: 'es2022',
  });
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(origin);
    await page.evaluate(script.outputFiles[0]!.text);
    const run = (input: typeof files): Promise<{ passed: number; failed: string[] }> => page.evaluate((all) => (window as unknown as { qvVectors(f: unknown): Promise<{ passed: number; failed: string[] }> }).qvVectors(all), input);
    // Positive control: a wrong expected answer is reported.
    const wrong = structuredClone(files.find((f) => f.operation === 'hash.sha256')!);
    wrong.vectors[0]!.expect.output = { digest_hex: '00' };
    assert.equal((await run([wrong])).failed.length, 1);
    const result = await run(files);
    assert.deepEqual(result.failed, []);
    assert.equal(result.passed, files.reduce((n, f) => n + f.vectors.length, 0));
    assert.ok(result.passed > 100 && files.some((f) => f.operation.startsWith('ed25519.')) && files.some((f) => f.operation.startsWith('ristretto.')));
    console.log(`ok - ${result.passed} known-answer vectors from ${files.length} files match in the browser`);
  } finally { await context.close(); }
} finally {
  await browser?.close(); server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(dist, { recursive: true, force: true });
}
