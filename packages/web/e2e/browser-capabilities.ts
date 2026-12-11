// @verifies QV-13-REQ-044
// Production bootstrap under the real CSP; unavailable features are removed before any page script runs.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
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
} finally {
  await browser?.close(); server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(dist, { recursive: true, force: true });
}
