// SPDX-License-Identifier: AGPL-3.0-or-later
// @verifies QV-01-REQ-004, QV-07-REQ-094, QV-11-REQ-011
// @verifies QV-26-REQ-020 (partial: application layer only; a reverse proxy and OS logs are not exercised)
// One complete election with recognisable values for everything the server must not keep, then one search of its databases,
// WAL files, backup, log, process output, metrics, responses and exports. It finds literal and common encodings only: a miss
// is not a proof against an arbitrary transform, and process memory and core dumps are out of scope.
//
// Values that legitimately appear, and why (each is asserted present below, so the scan is known to reach that place):
//   voter public keys and key ids - the roll and the signed board entries are public; never in logs, metrics or refusals;
//   election text                 - the signed manifest is public; never in logs, metrics or refusals;
//   a published test ballot       - the voter chose to publish its choices and randomness; database, backup and exports.
// The invitation code and label are returned once to the organizer who asked for them; that one response is not scanned.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { request } from 'node:http';
import { join, relative } from 'node:path';
import { authorKeyId, unb64u } from '@quietvote/board';
import { bytesToHex, jcs, scalarToBytes, utf8 } from '@quietvote/crypto';
import { makeCast, makeSpoil, signRecord, type Selections } from '@quietvote/protocol';
import { backupWork } from '../src/admin.ts';
import { readTar } from '../src/index.ts';
import { World } from './helpers/world.ts';

interface Marker { name: string; needles: Buffer[] }
interface Surface { name: string; bytes: Buffer }

function encodings(name: string, bytes: Uint8Array): Marker {
  assert.ok(bytes.length >= 16, `${name}: too short to be a marker`);
  const b = Buffer.from(bytes), hex = b.toString('hex');
  return { name, needles: [b, ...[hex, hex.toUpperCase(), b.toString('base64').replace(/=+$/, ''), b.toString('base64url'),
    JSON.stringify([...bytes])].map((s) => Buffer.from(s))] };
}
const text = (name: string, value: string): Marker => {
  const b = Buffer.from(value);
  return { name, needles: [b, Buffer.from(b.toString('hex')), Buffer.from(b.toString('base64').replace(/=+$/, ''))] };
};
const choices = (name: string, s: Selections): Marker => ({ name, needles: [Buffer.from(jcs(s)), Buffer.from(JSON.stringify(s))] });
/** "surface: marker" for every hit. Names only, so a failure never prints a secret. */
const hits = (surfaces: Surface[], markers: Marker[]): string[] => surfaces.flatMap((s) =>
  markers.filter((m) => m.needles.some((n) => s.bytes.includes(n))).map((m) => `${s.name}: ${m.name}`));
const surface = (name: string, value: string | Uint8Array): Surface => ({ name, bytes: Buffer.from(value) });

function files(root: string, dir = root): Surface[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name), stat = lstatSync(path);
    assert.ok(stat.isDirectory() || stat.isFile(), 'nothing hides behind a link or special file');
    return stat.isDirectory() ? files(root, path) : [surface(relative(root, path).replaceAll('\\', '/'), readFileSync(path))];
  });
}
/** Board bodies are base64url in exports and responses; scan them decoded as well. */
const bodies = (name: string, jsonl: string): Surface[] => [...jsonl.matchAll(/"body_b64u":"([^"]+)"/g)]
  .map((m, i) => surface(`${name}#body${i}`, unb64u(m[1]!)!));

// Addresses a proxy would report, the address the client really connects from, and client software identity.
const PEER = '127.83.91.97';
const ADDRESS6 = '2001:db8:c0de:cafe:5eed:feed:face:b00c';
const ADDRESS6_BYTES = Buffer.from('20010db8c0decafe5eedfeedfaceb00c', 'hex');
const CLIENT = {
  'x-forwarded-for': '203.0.113.201', 'x-real-ip': ADDRESS6, forwarded: 'for=192.0.2.203', 'x-bucket': 'canary-proxy-bucket-198.51.100.202',
  'user-agent': 'CanaryAgent/7.7 (device-model-canary)', referer: 'https://canary-referrer.example/page', cookie: 'session=canary-cookie-value',
};

/** A request from the canary source address, so the socket peer the server sees is itself a marker. */
function fromPeer(url: string, body: string): Promise<{ status: number; headers: string; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(url, { method: 'POST', localAddress: process.platform === 'linux' ? PEER : undefined,
      headers: { ...CLIENT, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), connection: 'close' } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode!, headers: JSON.stringify(res.headers), body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('one election: nothing the server must not keep reaches storage, backups, logs, metrics, refusals or exports', { timeout: 180_000 }, async () => {
  const w = new World({ seed: 'canary-scan', n: 3, t: 2, voters: 3, witnessQuorum: 0, freshConnections: true,
    server: { metrics: { port: 0 }, bucketHeader: 'x-bucket' } });
  const realFetch = globalThis.fetch;
  const output: string[] = [], refusals: Surface[] = [], responses: Surface[] = [];
  const streams = [process.stdout, process.stderr].map((stream) => ({ stream, write: stream.write.bind(stream) }));
  for (const { stream, write } of streams) {
    stream.write = ((chunk: string | Uint8Array, ...rest: never[]) => { output.push(Buffer.from(chunk).toString('utf8')); return write(chunk, ...rest); }) as typeof stream.write;
  }
  globalThis.fetch = async (input, init) => {
    const r = await realFetch(input, { ...init, headers: { ...CLIENT, ...(init?.headers as Record<string, string>) } });
    const url = String(input);
    responses.push(surface(`headers ${responses.length}`, JSON.stringify([...r.headers])));
    if (r.status >= 400) refusals.push(surface(`refusal ${refusals.length} ${r.status} ${new URL(url).pathname}`, await r.clone().text()));
    return r;
  };
  try {
    await w.start();
    await w.setupOrgAndElection();
    const base = `/api/v1/elections/${w.electionId}`;
    const items = w.voters.map((_, i) => ({ label: `canary-invite-label-${i}-7f3a9c`, contact: `canary-contact-${i}-7f3a9c@example.invalid` }));
    const issued = await w.signed('POST', `${base}/invites`, { items }, w.owner, w.idemKey());
    assert.equal(issued.status, 201);
    const invites = issued.json.invites as { code: string }[];

    const secret: Marker[] = items.flatMap((item, i) => [text(`label ${i}`, item.label), text(`contact ${i}`, item.contact)]);
    for (const [role, keys] of [['owner', [w.owner]], ['coordinator', w.coord], ['trustee', w.trustees], ['voter', w.voters]] as const) {
      keys.forEach((key, i) => secret.push(encodings(`${role} private key ${i}`, key.secretKey)));
    }
    invites.forEach((invite, i) => secret.push(encodings(`invite code ${i}`, unb64u(invite.code)!), text(`invite code text ${i}`, invite.code)));
    const network: Marker[] = [...[PEER, '203.0.113.201', ADDRESS6, '192.0.2.203', '198.51.100.202', '127.0.0.1'].map((a) => text(`address ${a}`, a)),
      { name: 'address bytes', needles: [ADDRESS6_BYTES] },
      ...['CanaryAgent', 'device-model-canary', 'canary-referrer', 'canary-cookie-value', 'canary-proxy-bucket'].map((c) => text(c, c))];

    for (const [i, voter] of w.voters.entries()) {
      // First with a secret in an extra field: the refusal must not echo or keep it.
      const body = w.registrationBody(invites[i]!.code, voter);
      const leaky = await fromPeer(w.base + `${base}/registrations`, JSON.stringify({ ...(body as object), secret_key: bytesToHex(voter.secretKey), passphrase: 'canary-passphrase-words-7f3a9c' }));
      assert.equal(leaky.status, 400, leaky.body);
      refusals.push(surface(`refusal leaky registration ${i}`, leaky.body + leaky.headers));
      const ok = await fromPeer(w.base + `${base}/registrations`, JSON.stringify(body));
      assert.equal(ok.status, 201, ok.body);
      responses.push(surface(`registration ${i}`, ok.body + ok.headers));
    }
    secret.push(text('passphrase', 'canary-passphrase-words-7f3a9c'));
    w.rollHex = w.voters.map((v) => bytesToHex(v.publicKey)).sort();
    assert.equal((await w.publishManifest()).status, 201);
    await w.ceremony();
    for (const [j, key] of w.tkeys) secret.push(encodings(`trustee share ${j}`, scalarToBytes(key.s)));
    assert.equal((await w.open()).status, 201);

    const cast: Selections[] = [{ budget: ['yes'], chair: ['ann'] }, { budget: ['no'], chair: ['bob'] }, { budget: [], chair: ['cy'] }];
    for (const [i, selection] of cast.entries()) {
      const ballot = w.build(i, selection), voter = w.voters[i]!;
      secret.push(encodings(`cast randomness ${i}`, ballot.xi), choices(`cast choices ${i}`, selection));
      assert.equal((await w.post('ballot', voter, makeCast(w.params, voter.secretKey, ballot))).status, 201);
      w.last.set(bytesToHex(voter.publicKey), bytesToHex(ballot.code));
      w.tick();
    }
    const hidden = w.build(0, { budget: ['no'], chair: ['cy'] });
    secret.push(encodings('private test ballot randomness', hidden.xi), choices('private test ballot choices', hidden.selections));
    assert.equal((await w.post('ballot_audit', w.voters[0]!, makeSpoil(w.params, w.voters[0]!.secretKey, hidden, 'private'))).status, 201);
    w.tick();
    const shown = w.build(1, { budget: ['yes'], chair: [] });
    assert.equal((await w.post('ballot_audit', w.voters[1]!, makeSpoil(w.params, w.voters[1]!.secretKey, shown, 'publish'))).status, 201);
    w.tick();
    // Refusals a client can provoke: a repeated ballot and an unknown route.
    assert.ok((await w.post('ballot', w.voters[0]!, makeCast(w.params, w.voters[0]!.secretKey, hidden))).status >= 400);
    assert.equal((await w.get(`${base}/no-such-route`)).status, 404);

    assert.equal((await w.close()).status, 201);
    for (const j of [1, 3]) { assert.equal((await w.trusteeShares(j)).status, 201); w.tick(); }
    const draft = await w.get(`${base}/tally/draft?decrypters=1,3`), c0 = w.coord[0]!;
    assert.equal((await w.post('tally_result', c0, signRecord(c0.secretKey, c0.publicKey, w.params.ctx, draft.json.body))).status, 201);
    assert.equal((await w.post('audit_close', c0, w.control('audit-close'))).status, 201);

    const exports: Surface[] = [];
    for (const path of ['/export.json', '/export.json?board=1', '/log/entries?from=0&limit=1000', '/roll']) {
      const r = await w.get(base + path);
      assert.equal(r.status, 200, path);
      exports.push(surface(`response ${path}`, r.text), ...bodies(path, r.text));
    }
    const qvb = new Uint8Array(await (await fetch(w.base + base + '/export.qvb')).arrayBuffer());
    exports.push(surface('export.qvb', qvb));
    for (const [name, content] of readTar(qvb)) exports.push(surface(`export.qvb/${name}`, content), ...bodies(name, Buffer.from(content).toString('utf8')));
    const metrics = await new Promise<string>((resolve, reject) => {
      request({ host: '127.0.0.1', port: w.server.telemetry!.port!, path: '/metrics' }, (res) => {
        let out = '';
        res.on('data', (c) => { out += String(c); });
        res.on('end', () => resolve(out));
      }).on('error', reject).end();
    });
    assert.match(metrics, /qv_http_requests_total/);
    await backupWork(w.server.env, w.server.pool, 'canary-backup', 'all', undefined,
      { jobId: 'canary-backup', signal: new AbortController().signal, progress: () => {}, tick: async () => {} });

    const live = files(w.dir); // databases with their WAL files, and the backup
    for (const part of ['control.sqlite-wal', 'backups/canary-backup/']) assert.ok(live.some((s) => s.name.startsWith(part)), `scan covers ${part}`);
    assert.ok(live.some((s) => s.name.startsWith('elections/') && s.name.endsWith('-wal')) || live.some((s) => s.name.endsWith('.sqlite-wal') && s.name !== 'control.sqlite-wal'), 'scan covers the election WAL');
    await w.server.stop();
    const stored = [...live, ...files(w.dir).map((s) => ({ ...s, name: `after stop ${s.name}` }))];
    const telemetry = [surface('log', w.logs.join('\n')), surface('process output', output.join('')), surface('metrics', metrics), ...refusals];
    assert.ok(w.logs.length > 0 && refusals.length >= 5 && responses.length > 20);
    const all = [...stored, ...exports, ...telemetry, ...responses];

    assert.deepEqual(hits(all, secret), [], 'private input');
    assert.deepEqual(hits(all, network), [], 'addresses and client identity');
    const identity = w.voters.flatMap((v, i) => [encodings(`voter public key ${i}`, v.publicKey), encodings(`voter key id ${i}`, authorKeyId('ed25519', v.publicKey))]);
    const words = [text('election question', 'Adopt the budget?')];
    assert.deepEqual(hits(telemetry, [...identity, ...words]), [], 'voter identifiers and election text stay out of logs, metrics and refusals');

    // Positive controls: the same search finds what is public, in each place it is allowed to be.
    const published = [encodings('published randomness', shown.xi), choices('published choices', shown.selections)];
    for (const [where, found] of [['database', stored.filter((s) => /^elections?\b|\.sqlite(-wal)?$/.test(s.name))], ['backup', stored.filter((s) => s.name.startsWith('backups/'))],
      ['export', exports.filter((s) => s.name.startsWith('export.qvb'))]] as const) {
      for (const marker of [identity[0]!, words[0]!, ...published]) assert.ok(hits(found, [marker]).length > 0, `${marker.name} is found in the ${where}`);
    }
    // And it finds a marker planted in the log in every encoding it looks for.
    for (const marker of [secret[0]!, ...network]) {
      for (const needle of marker.needles) assert.deepEqual(hits([{ name: 'planted', bytes: Buffer.concat([Buffer.from('x'), needle]) }], [marker]), [`planted: ${marker.name}`]);
    }
  } finally {
    globalThis.fetch = realFetch;
    for (const { stream, write } of streams) stream.write = write;
    await w.stop();
  }
});
