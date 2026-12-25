// @verifies QV-07-REQ-052
// The pages the server serves carry the Content-Security-Policy in the response, not only in the build's <meta>.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { World } from './helpers/world.ts';

test('served assets get the closed policy, including Trusted Types with the one policy the web build creates', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qv-static-csp-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>app</title>');
  const w = new World({ seed: 'static-csp', n: 3, t: 2, voters: 0, server: { staticDir: dir } });
  await w.start();
  try {
    const sent = (await w.get('/')).headers.get('content-security-policy')!.split('; ');
    for (const directive of ["default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:", "font-src 'self'", "connect-src 'self'",
      "worker-src 'self'", "manifest-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
      "require-trusted-types-for 'script'", 'trusted-types qv-default']) assert.ok(sent.includes(directive), `missing ${directive}: ${sent.join('; ')}`);
  } finally { await w.stop(); rmSync(dir, { recursive: true, force: true }); }
});
