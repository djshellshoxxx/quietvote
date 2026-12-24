// QV-09-REQ-002 (code to document drift only): openapi.json is generated from the route table and served as generated.
// Regenerate after a route change with: QV_WRITE_OPENAPI=1 node --test test/openapi.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { openApiDocument } from '../src/openapi.ts';
import { SERVER_VERSION } from '../src/election.ts';
import { World } from './helpers/world.ts';

const file = new URL('../openapi.json', import.meta.url);

test('openapi.json matches the route table, deterministically, and is what the server serves', async () => {
  const w = new World({ seed: 'openapi', n: 3, t: 2, voters: 1, server: { maxImportBytes: 64 * 1024 * 1024 } });
  await w.start();
  try {
    const routes = w.server.http.routes;
    const doc = openApiDocument(routes, SERVER_VERSION);
    const text = JSON.stringify(doc, null, 2) + '\n';
    if (process.env['QV_WRITE_OPENAPI'] === '1') writeFileSync(file, text);
    assert.equal(text, readFileSync(file, 'utf8').replaceAll('\r\n', '\n'), 'openapi.json is stale');
    assert.equal(JSON.stringify(openApiDocument([...routes].reverse(), SERVER_VERSION)), JSON.stringify(doc));
    const described = Object.entries(doc['paths'] as Record<string, object>).flatMap(([p, ops]) => Object.keys(ops).map((m) => `${m.toUpperCase()} ${p.replace(/\{([a-z]+)\}/g, ':$1')}`));
    assert.deepEqual(described.sort(), routes.map((r) => `${r.method} ${r.path}`).sort());
    assert.deepEqual((await w.get('/api/v1/openapi.json')).json, doc);
  } finally {
    await w.stop();
  }
});
