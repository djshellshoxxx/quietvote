// @verifies QV-08-REQ-016 QV-19-REQ-034 QV-25-REQ-007 QV-27-REQ-023
// Egress deny with the SHIPPED configuration: every outbound socket, DNS lookup and fetch is intercepted and refused
// (helpers/egress-worker.ts), a whole election is run, and the offline tools verify the result. Zero attempts expected.
// The browser app is not executed here; its half is the static audit of the built site below.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { signRecord } from '@quietvote/protocol';
import { buildSite } from '../../web/src/build/site.ts';
import { isolated } from './helpers/egress-isolated.ts';
import { World } from './helpers/world.ts';

test('default configuration: a full election lifecycle and offline verification attempt no outbound traffic', { timeout: 300_000 }, async (t) => {
  const w = new World({ seed: 'egress-shipped', n: 3, t: 2, voters: 4, witnessQuorum: 0, freshConnections: true });
  const server = await isolated(w, undefined, true);
  const out = mkdtempSync(join(tmpdir(), 'qv-egress-offline-'));
  try {
    const probes = await server.send('probe');
    for (const api of ['dns.lookup', 'dns/promises.lookup', 'http.request', 'https.request', 'http2.connect', 'net.connect',
      'net.Socket.connect', 'tls.connect', 'dgram.send', 'fetch', 'WebSocket']) assert.ok(probes.guards?.includes(api), `guard installed: ${api}`);
    assert.deepEqual(probes.calls.map((c) => c.api).sort(), [...probes.guards!].sort(), 'every guard refused its positive control');
    assert.deepEqual((await server.send('clear')).calls, []);

    await w.setupOrgAndElection(); await w.registerVoters();
    w.tick(120);
    const pub = await w.publishManifest(); assert.equal(pub.status, 201, pub.text); w.tick(120);
    await w.ceremony();
    const opened = await w.open(); assert.equal(opened.status, 201, opened.text);
    for (let i = 0; i < 4; i++) { w.tick(120); assert.equal((await w.cast(i, { budget: [i % 2 ? 'yes' : 'no'], chair: ['ann'] })).status, 201); }
    w.tick(120);
    assert.equal((await w.cast(1, { budget: ['no'], chair: ['bob'] })).status, 201, 'revote');
    w.tick(120);
    assert.equal((await w.spoil(2, { budget: ['yes'], chair: ['cy'] }, 'publish')).status, 201);
    const closed = await w.close(); assert.equal(closed.status, 201, closed.text);
    for (const j of [1, 3]) { const r = await w.trusteeShares(j); assert.equal(r.status, 201, r.text); w.tick(120); }
    const draft = await w.get(`/api/v1/elections/${w.electionId}/tally/draft?decrypters=1,3`);
    assert.equal(draft.status, 200, draft.text);
    const c0 = w.coord[0]!;
    assert.equal((await w.post('tally_result', c0, signRecord(c0.secretKey, c0.publicKey, w.params.ctx, draft.json.body))).status, 201);
    // The shipped audit window is 7 days after the tally.
    w.tick(8 * 86_400);
    const audit = await w.post('audit_close', c0, w.control('audit-close')); assert.equal(audit.status, 201, audit.text);
    assert.equal((await w.get(`/api/v1/elections/${w.electionId}/state`)).json.phase, 'ARCHIVED');
    const json = await w.get(`/api/v1/elections/${w.electionId}/export.json`);
    assert.equal(json.status, 200, json.text);

    const bundle = join(out, 'bundle.json');
    writeFileSync(bundle, json.text);
    // One step each: `selftest`, and the self-test inside `verify`, take seconds of CPU apiece.
    for (const argv of [['version'], ['selftest'], ['verify', bundle]]) {
      assert.deepEqual((await server.send('offline', JSON.stringify(argv))).calls, [], `qv ${argv[0]}`);
    }
    const idle = await server.send('idle');
    assert.equal(idle.outbox, 0); assert.deepEqual(idle.calls, []);
    assert.deepEqual((await server.stop()).calls, [], 'shutdown');
    t.diagnostic(`${probes.guards!.length} outbound entry points guarded; 0 attempts over startup, lifecycle, offline tools and shutdown`);
  } finally { await server.dispose(); rmSync(out, { recursive: true, force: true }); }
});

test('site audit: the built default site loads nothing from another origin and carries no telemetry endpoint', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qv-site-audit-'));
  try {
    await buildSite(dir);
    const files = (readdirSync(dir, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
    assert.ok(files.length >= 5);
    const urls = new Set<string>();
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/(?:https?|wss?):\/\/[A-Za-z0-9._~:/?#@!$&=+-]+/g)) urls.add(m[0]);
      // Loading attributes must be same-origin paths or inline data: (protocol-relative "//host" is foreign).
      if (f.endsWith('.html')) for (const m of text.matchAll(/<(?:script|link|img|iframe|source|video|audio|object|embed)\b[^>]*?\s(?:src|href|data)="([^"]*)"/g)) assert.match(m[1]!, /^(\/(?!\/)|data:)/, f);
    }
    // Exhaustive: the XML namespace and the two footer links a user must click. Anything new needs review here.
    assert.deepEqual([...urls].sort(), ['http://www.w3.org/2000/svg', 'https://djshellshoxxx.github.io/circuitdriftlabs/', 'https://github.com/djshellshoxxx/quietvote']);
    const headers = readFileSync(join(dir, '_headers'), 'utf8');
    for (const m of headers.matchAll(/connect-src ([^;\n]*)/g)) assert.match(m[1]!.trim(), /^'(self|none)'$/);
    assert.ok(headers.includes("default-src 'none'"));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
