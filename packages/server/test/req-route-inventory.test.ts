// @verifies QV-07-REQ-061 QV-29-REQ-015
// The complete HTTP route inventory, with who may call each route checked by calling it. A new route fails this test
// until someone decides its caller class here. No route is a password, reset or e-mail-link endpoint.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bytesToHex, ed25519Keypair, ed25519Sign, sha256, utf8, type Ed25519Keypair } from '@quietvote/crypto';
import { b64u } from '@quietvote/board';
import { signRequest } from '../src/index.ts';
import { keyIdOf } from '../src/auth.ts';
import { World } from './helpers/world.ts';

/** public: unsigned. self: signed by the key being registered. read: own org keys or instance admin. write: own org keys.
 * anyOrg: a key of any organization (it creates nothing inside another one). owner: own owner key. ownerOrAdmin: own owner or instance admin. admin: instance admin. creator: job creator or instance admin. */
type Class = 'public' | 'self' | 'read' | 'write' | 'owner' | 'ownerOrAdmin' | 'admin' | 'creator' | 'anyOrg';
const E = '/api/v1/elections/:id', O = '/api/v1/orgs/:org';
const INVENTORY: Record<Class, string[]> = {
  public: [
    'GET /.well-known/quietvote/privacy', 'GET /api/v1/instance', 'GET /api/v1/instance/release', 'GET /api/v1/openapi.json', 'GET /healthz', 'GET /readyz', 'GET /status',
    'GET /health/live', 'GET /health/ready', 'GET /health/integrity', 'POST /api/v1/gossip/checkpoints',
    `GET ${E}`, `GET ${E}/ceremony`, `GET ${E}/ceremony/inbox/:j`, `GET ${E}/events`, `GET ${E}/export.json`, `GET ${E}/export.qvb`,
    `GET ${E}/log/checkpoint`, `GET ${E}/log/checkpoints`, `POST ${E}/log/cosignatures`, `GET ${E}/log/entries`, `POST ${E}/log/entries`,
    `GET ${E}/log/entries/:seq`, `GET ${E}/log/entries/by-leaf/:leaf`, `GET ${E}/log/evidence`, `GET ${E}/log/proof/consistency`,
    `GET ${E}/log/proof/inclusion`, `GET ${E}/log/witnesses`, `GET ${E}/manifest`, `POST ${E}/registrations`, `GET ${E}/roll`,
    `GET ${E}/spoil-shares`, `POST ${E}/spoil-shares`, `GET ${E}/state`, `GET ${E}/tally`, `GET ${E}/tally/draft`, `GET ${E}/trustees`,
    `GET ${E}/voters/:kid`, `GET ${E}/voters/:kid/ballots`,
  ],
  self: ['POST /api/v1/orgs'],
  read: [`GET ${O}`, `GET ${O}/elections`, `GET ${O}/keys`, `GET ${E}/invites`, `GET ${E}/registration-migration`,
    `GET ${E}/exports`, `GET ${E}/exports/:export`,
    `GET ${E}/exports/:export/download`],
  write: [
    `POST ${O}/elections`, `PUT ${E}/draft`, `PUT ${E}/pinned-roll`,
    `POST ${E}/invites`, `DELETE ${E}/invites/:invite`,
    // The three export routes that write refuse an instance admin (QV-09 §10.1).
    `POST ${E}/exports`, `POST ${E}/exports/:export/acknowledge`, `POST ${E}/exports/:export/deletion-notice`,
  ],
  owner: [`POST ${O}/keys`, `DELETE ${O}/keys/:keyid`, `POST ${O}/webhooks`, `DELETE ${O}/webhooks/:wh`],
  ownerOrAdmin: [`GET ${O}/webhooks`, `DELETE ${E}`],
  anyOrg: ['POST /api/v1/imports'],
  admin: [
    'GET /api/v1/admin/status', 'GET /api/v1/admin/elections', 'POST /api/v1/admin/elections/:id/self-audit',
    'POST /api/v1/admin/elections/:id/quarantine/clear', 'POST /api/v1/admin/backups',
    'DELETE /api/v1/admin/elections/:id', // last: an allowed caller may delete the fixture election
  ],
  creator: ['GET /api/v1/jobs/:job'],
};

type Who = 'anonymous' | 'stranger' | 'voter' | 'trustee' | 'otherOwner' | 'organizer' | 'owner' | 'admin';
const WHO: Who[] = ['anonymous', 'stranger', 'voter', 'trustee', 'otherOwner', 'organizer', 'owner', 'admin'];
const ALLOWED: Record<Exclude<Class, 'public' | 'self'>, Who[]> = {
  read: ['organizer', 'owner', 'admin'], write: ['organizer', 'owner'], owner: ['owner'], ownerOrAdmin: ['owner', 'admin'], admin: ['admin'], creator: ['admin'], anyOrg: ['otherOwner', 'organizer', 'owner', 'admin'],
};

const kp = (label: string): Ed25519Keypair => ed25519Keypair(sha256(utf8(`routes:${label}`)));

test('route inventory: exactly these routes exist, each answers only its caller class, none is a credential endpoint', { timeout: 180_000 }, async () => {
  const admin = kp('admin'), organizer = kp('organizer'), other = kp('other');
  const w = new World({ seed: 'routes', n: 3, t: 2, voters: 2, witnessQuorum: 0, server: { adminKeys: [bytesToHex(admin.publicKey)] } });
  await w.start();
  try {
    const registered = w.server.http.routes.map((r) => `${r.method} ${r.path}`);
    assert.deepEqual([...registered].sort(), Object.values(INVENTORY).flat().sort(), 'route set changed: classify the route here');

    await w.setupOrgAndElection(); await w.registerVoters();
    assert.equal((await w.signed('POST', `/api/v1/orgs/${w.orgId}/keys`, {
      pk: b64u(organizer.publicKey), alg: 'ed25519', role: 'org_organizer',
      pop: b64u(ed25519Sign(organizer.secretKey, new Uint8Array([...utf8(`QV-KEY-v1\0${w.orgId}\0`), ...organizer.publicKey]))),
    }, w.owner, w.idemKey())).status, 201);
    assert.equal((await w.req('POST', '/api/v1/orgs', { name: 'Other org', owner_key: { pk: b64u(other.publicKey), alg: 'ed25519' } }, { key: other, headers: w.idemKey() })).status, 201);
    const job = await w.signed('POST', `/api/v1/admin/elections/${w.electionId}/self-audit`, undefined, admin, w.idemKey());
    assert.equal(job.status, 202, job.text);

    const fill = (path: string): string => path.replace(':id', w.electionId).replace(':org', w.orgId).replace(':job', job.json.job_id)
      .replace(':invite', 'a'.repeat(26)).replace(':keyid', keyIdOf(kp('absent').publicKey)).replace(':wh', 'a'.repeat(26))
      .replace(':export', 'a'.repeat(26)).replace(':j', '1').replace(':seq', '0').replace(':leaf', 'a'.repeat(43)).replace(':kid', keyIdOf(w.voters[0]!.publicKey));
    const keys: Record<Who, Ed25519Keypair | undefined> = {
      anonymous: undefined, stranger: kp('stranger'), voter: w.voters[0]!, trustee: w.trustees[0]!, otherOwner: other, organizer, owner: w.owner, admin,
    };
    for (const [cls, routes] of Object.entries(INVENTORY) as [Class, string[]][]) {
      if (cls === 'public' || cls === 'self') continue;
      for (const route of routes) {
        const [method, path] = route.split(' ') as [string, string];
        for (const who of WHO) {
          const key = keys[who];
          // An empty object: a caller who passes authorization is stopped by validation, so nothing is destroyed.
          const takesBody = w.server.http.routes.some((x) => `${x.method} ${x.path}` === route && x.body !== undefined);
          const r = await w.req(method, fill(path), takesBody ? {} : undefined,
            { ...(key ? { key } : {}), headers: method === 'GET' ? {} : w.idemKey() });
          const denied = r.status === 401 || r.status === 403 || (r.status === 404 && /^no such (election|organization|job)$/.test(String(r.json?.detail)));
          const may = ALLOWED[cls].includes(who);
          assert.equal(denied, !may, `${route} as ${who}: ${r.status} ${r.text.slice(0, 200)}`);
          if (!may && (who === 'anonymous' || who === 'stranger' || who === 'voter' || who === 'trustee')) assert.equal(r.status, 401, `${route} as ${who}`);
        }
      }
    }
    // An organization key cannot import into someone else's organization.
    const tar = new Uint8Array(512), path = `/api/v1/imports?org_id=${w.orgId}`;
    const cross = await fetch(w.base + path, { method: 'POST', body: tar, headers: { 'content-type': 'application/x-tar', ...w.idemKey(),
      authorization: signRequest(other.secretKey, other.publicKey, 'POST', path, w.audience, tar, w.nowSec, sha256(utf8('cross')).slice(0, 16)) } });
    assert.equal(cross.status, 404, await cross.text());
    // Self-registration needs proof of possession of the key named in the body.
    assert.equal((await w.req('POST', '/api/v1/orgs', { name: 'x', owner_key: { pk: b64u(kp('x').publicKey), alg: 'ed25519' } }, { headers: w.idemKey() })).status, 401);
    assert.equal((await w.req('POST', '/api/v1/orgs', { name: 'x', owner_key: { pk: b64u(kp('x').publicKey), alg: 'ed25519' } }, { key: kp('y'), headers: w.idemKey() })).status, 401);

    for (const path of registered) assert.doesNotMatch(path, /passw|reset|recover|forgot|login|signin|session|magic|otp|e-?mail|credential/i);
    for (const path of ['/api/v1/auth/login', '/api/v1/auth/password', '/api/v1/auth/reset', '/api/v1/auth/session', '/api/v1/password-reset']) {
      assert.equal((await w.req('POST', path, { email: 'a@b.example', password: 'x' })).status, 404, path);
    }
  } finally { await w.stop(); }
});

test('nothing a steward or admin can read carries an IP address, device data or a voter identifier beyond the public board', { timeout: 180_000 }, async () => {
  const admin = kp('admin');
  const IP = '203.0.113.77', UA = 'canary-device/9.9', BUCKET = 'canary-proxy-bucket';
  const w = new World({ seed: 'routes-ip', n: 3, t: 2, voters: 3, witnessQuorum: 0, server: { adminKeys: [bytesToHex(admin.publicKey)], bucketHeader: 'x-qv-bucket' } });
  await w.start();
  try {
    const req = w.req.bind(w);
    w.req = (method, path, body, o = {}) => req(method, path, body, { ...o, headers: { 'x-forwarded-for': IP, 'x-real-ip': IP, 'user-agent': UA, 'x-qv-bucket': BUCKET, ...o.headers } });
    await w.setupOrgAndElection(); await w.registerVoters();
    assert.equal((await w.publishManifest()).status, 201); await w.ceremony();
    assert.equal((await w.open()).status, 201);
    for (let i = 0; i < 3; i++) assert.equal((await w.cast(i, { budget: ['yes'], chair: ['ann'] })).status, 201);
    assert.equal((await w.spoil(1, { budget: ['no'], chair: ['bob'] }, 'private')).status, 201);
    const roll = (await w.get(`/api/v1/elections/${w.electionId}/roll`)).json.items as { voter_kid: string; pk: string }[];
    assert.equal(roll.length, 3);
    const identifiers = [...roll.flatMap((v) => [v.voter_kid, v.pk]), ...w.voters.map((v) => bytesToHex(v.publicKey))];
    const personal = [IP, UA, BUCKET, '127.0.0.1', '::ffff:'];

    const seen: string[] = [];
    for (const route of [...INVENTORY.read, ...INVENTORY.write, ...INVENTORY.ownerOrAdmin, ...INVENTORY.admin].filter((r) => r.startsWith('GET '))) {
      const path = route.slice(4).replace(':id', w.electionId).replace(':org', w.orgId);
      if (path.includes(':')) continue; // sub-resources that do not exist in this fixture
      const r = await w.req('GET', path + (path.endsWith('/invites') ? '?include_label=true' : ''), undefined, { key: route.includes('/admin/') ? admin : w.owner });
      assert.equal(r.status, 200, `${route}: ${r.text}`);
      seen.push(route);
      for (const s of [...personal, ...identifiers]) assert.ok(!r.text.includes(s), `${route} exposes ${s}`);
    }
    assert.ok(seen.length >= 8, seen.join());
    // Public reads carry the board, which names voter keys; they still carry no network or device data.
    for (const route of INVENTORY.public.filter((r) => r.startsWith('GET ') && !r.endsWith('/events'))) {
      const path = route.slice(4).replace(':id', w.electionId).replace(':kid', roll[0]!.voter_kid).replace(':j', '1').replace(':seq', '1').replace(':leaf', 'a'.repeat(43));
      const r = await w.get(path);
      for (const s of personal) assert.ok(!r.text.includes(s), `${route} exposes ${s}`);
    }
    assert.ok(w.logs.length > 0);
    for (const s of [...personal, ...identifiers]) assert.ok(!w.logs.join('\n').includes(s), `log exposes ${s}`);
  } finally { await w.stop(); }
});
