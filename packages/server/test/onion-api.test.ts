// @verifies QV-09-REQ-019 (partial: no tor process and no onion network; the onion profile behind a byte relay)
// A Tor onion service hands the server a plain byte stream. The relay below does the same into the profile's Unix socket,
// and a whole election runs through it over HTTP/1.1, including the event stream.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { signRecord } from '@quietvote/protocol';
import { buildServer } from '../src/app.ts';
import { World } from './helpers/world.ts';
import { SseClient } from './helpers/sse.ts';

test('a full election and the event stream work over HTTP/1.1 through the onion socket', { skip: process.platform === 'win32' && 'the onion profile is POSIX only', timeout: 300_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qv-oa-'));
  mkdirSync(join(dir, 'run'), { mode: 0o750 });
  const socketPath = join(dir, 'run', 'http.sock');
  let requests = '';
  let responses = '';
  const open = new Set<Socket>();
  const relay = createServer((client) => {
    const upstream = connect(socketPath);
    for (const s of [client, upstream]) { open.add(s); s.on('error', () => { client.destroy(); upstream.destroy(); }); }
    client.on('data', (d) => { requests += d.toString('latin1'); });
    upstream.on('data', (d) => { responses += d.toString('latin1'); });
    client.pipe(upstream);
    upstream.pipe(client);
  });
  const w = new World({ seed: 'onion-api', n: 3, t: 2, voters: 4, witnessQuorum: 0 });
  w.owner = w.coord[0]!;
  w.start = async function start() {
    this.server = buildServer({
      dataDir: this.dir, now: () => this.clock, logSink: () => {}, minFreeBytes: 0, minBallotIntervalSec: 2, auditWindowSec: 0,
      publicUrl: `http://${'a'.repeat(56)}.onion`, onion: { socketPath, socketMode: '0600' },
    });
    await this.server.start();
    await new Promise<void>((resolve) => relay.listen(0, '127.0.0.1', resolve));
    this.base = `http://127.0.0.1:${(relay.address() as AddressInfo).port}`;
    const instance = (await this.get('/api/v1/instance')).json;
    this.audience = `qv:${instance.instance_id}@http://${'a'.repeat(56)}.onion`;
  };
  let events: SseClient | undefined;
  try {
    await w.start();
    await w.setupOrgAndElection();
    events = await SseClient.open(w.base, `/api/v1/elections/${w.electionId}/events`);
    await w.registerVoters();
    assert.equal((await w.publishManifest()).status, 201);
    await w.ceremony();
    assert.equal((await w.open()).status, 201);
    for (let i = 0; i < 4; i++) assert.equal((await w.cast(i, { budget: ['yes'], chair: ['cy'] })).status, 201);
    assert.equal((await w.close()).status, 201);
    for (const j of [1, 3]) { assert.equal((await w.trusteeShares(j)).status, 201); w.tick(); }
    const draft = await w.get(`/api/v1/elections/${w.electionId}/tally/draft?decrypters=1,3`);
    const c0 = w.coord[0]!;
    const tally = await w.post('tally_result', c0, signRecord(c0.secretKey, c0.publicKey, w.params.ctx, draft.json.body));
    assert.equal(tally.status, 201, tally.text);
    assert.equal((await w.post('audit_close', c0, w.control('audit-close'))).status, 201);
    assert.equal((await w.get(`/api/v1/elections/${w.electionId}/state`)).json.phase, 'ARCHIVED');
    assert.equal((await fetch(`${w.base}/api/v1/elections/${w.electionId}/export.qvb`)).status, 200);
    // The stream delivered events while the election ran.
    await events.until((c) => c.events.some((e) => e.event === 'checkpoint'), 30_000);
    assert.equal(events.status, 200);

    const statusLines = [...responses.matchAll(/(?:^|\r\n\r\n|\n)(HTTP\/\d\.\d \d{3})/g)].map((m) => m[1]!);
    assert.ok(statusLines.length > 20);
    assert.ok(statusLines.every((l) => l.startsWith('HTTP/1.1 ') && !l.startsWith('HTTP/1.1 101')), 'only HTTP/1.1, no protocol switch');
    assert.doesNotMatch(responses, /^(?:upgrade|alt-svc):/im);
    assert.match(requests, / HTTP\/1\.1\r\n/);

    // A WebSocket upgrade is not honoured.
    const answer = await new Promise<string>((resolve, reject) => {
      const s = connect(socketPath, () => s.write('GET /api/v1/instance HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n'));
      s.once('data', (d) => { resolve(d.toString('latin1')); s.destroy(); });
      s.once('error', reject);
    });
    assert.doesNotMatch(answer, /^HTTP\/1\.1 101/);
  } finally {
    events?.close();
    for (const s of open) s.destroy();
    relay.close();
    await w.server?.stop();
    rmSync(w.dir, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});
