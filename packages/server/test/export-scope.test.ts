// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import test from 'node:test';
import { b64u } from '@quietvote/board';
import { bytesToHex } from '@quietvote/crypto';
import { waitJob, upload, exportQvb } from './helpers/full.ts';
import { World, kp } from './helpers/world.ts';

const admin = kp('export-scope', 'admin');

interface CreatedElection {
  id: string;
  origin: string;
  logPkHex: string;
  readKey?: string;
}

async function createElection(w: World, title: string, access: 'public' | 'link' = 'public'): Promise<CreatedElection> {
  const r = await w.signed('POST', `/api/v1/orgs/${w.orgId}/elections`, { title, access }, w.owner, w.idemKey());
  assert.equal(r.status, 201, r.text);
  return { id: r.json.election_id, origin: r.json.origin, logPkHex: r.json.log_pk_hex, readKey: r.json.read_key };
}

async function publishManifestFor(w: World, created: CreatedElection): Promise<void> {
  const prevId = w.electionId;
  const prevOrigin = w.origin;
  const prevLogPkHex = w.logPkHex;
  w.electionId = created.id;
  w.origin = created.origin;
  w.logPkHex = created.logPkHex;
  const res = await w.publishManifest();
  assert.equal(res.status, 201, res.text);
  w.electionId = prevId;
  w.origin = prevOrigin;
  w.logPkHex = prevLogPkHex;
}

test('export quota is shared across networks and all 3 export routes for one election, isolated per election, and immune to network bucket churn', async () => {
  const w = new World({
    seed: 'export-scope-shared',
    n: 3,
    t: 2,
    voters: 1,
    server: {
      bucketHeader: 'x-net-bucket',
      adminKeys: [bytesToHex(admin.publicKey)],
      rate: {
        read: { limit: 100_000, windowSec: 60 },
        proof: { limit: 100_000, windowSec: 60 },
        writeKey: { limit: 100_000, windowSec: 60 },
        writePre: { limit: 100_000, windowSec: 60 },
        auth: { limit: 100_000, windowSec: 60 },
        manage: { limit: 100_000, windowSec: 60 },
        export: { limit: 2, windowSec: 3600 },
        gossip: { limit: 100_000, windowSec: 60 },
        inviteFail: { limit: 100_000, windowSec: 60 },
      },
    },
  });
  await w.start();
  try {
    await w.setupOrgAndElection();
    await w.publishManifest();
    const e1 = w.electionId;
    const e2Created = await createElection(w, 'Second Election');
    await publishManifestFor(w, e2Created);
    const e2 = e2Created.id;

    // Caller on net-a uses 1/2 via GET export.qvb
    const r1 = await w.get(`/api/v1/elections/${e1}/export.qvb`, { 'x-net-bucket': 'net-a' });
    assert.equal(r1.status, 200);
    assert.equal(r1.headers.get('ratelimit-limit'), '2');
    assert.equal(r1.headers.get('ratelimit-remaining'), '1');
    assert.equal(r1.headers.get('ratelimit-reset'), '1800');

    // Caller on net-b uses 2/2 via GET export.json?board=1
    const r2 = await w.get(`/api/v1/elections/${e1}/export.json?board=1`, { 'x-net-bucket': 'net-b' });
    assert.equal(r2.status, 200);
    assert.equal(r2.headers.get('ratelimit-limit'), '2');
    assert.equal(r2.headers.get('ratelimit-remaining'), '0');
    assert.equal(r2.headers.get('ratelimit-reset'), '3600');

    // Caller on net-c hits 429 on GET export.json
    const r3 = await w.get(`/api/v1/elections/${e1}/export.json`, { 'x-net-bucket': 'net-c' });
    assert.equal(r3.status, 429);
    assert.equal(r3.headers.get('ratelimit-limit'), '2');
    assert.equal(r3.headers.get('ratelimit-remaining'), '0');
    assert.equal(r3.headers.get('ratelimit-reset'), '3600');
    assert.equal(r3.headers.get('retry-after'), '1800');

    // Signed management POST /exports on net-d also sees the exhausted election quota with accurate headers
    const r4 = await w.signed('POST', `/api/v1/elections/${e1}/exports`, { kind: 'public' }, w.owner, { ...w.idemKey(), 'x-net-bucket': 'net-d' });
    assert.equal(r4.status, 429);
    assert.equal(r4.headers.get('ratelimit-limit'), '2');
    assert.equal(r4.headers.get('ratelimit-remaining'), '0');
    assert.equal(r4.headers.get('ratelimit-reset'), '3600');
    assert.equal(r4.headers.get('retry-after'), '1800');

    // Election e2 is completely isolated from e1
    const e2Post = await w.signed('POST', `/api/v1/elections/${e2}/exports`, { kind: 'public' }, w.owner, { ...w.idemKey(), 'x-net-bucket': 'net-a' });
    assert.equal(e2Post.status, 202);
    assert.equal(e2Post.headers.get('ratelimit-limit'), '2');
    assert.equal(e2Post.headers.get('ratelimit-remaining'), '1');
    assert.equal(e2Post.headers.get('ratelimit-reset'), '1800');
    await waitJob(w, e2Post.json.job_id);

    // Churn network limiter past 100,000 entries: must NOT evict per-election exportLimiter
    for (let i = 0; i < 100_005; i++) {
      w.server.env.limiter.take(`R:churn-${i}`, { limit: 10, windowSec: 60 });
    }
    const stillLimited = await w.get(`/api/v1/elections/${e1}/export.qvb`, { 'x-net-bucket': 'net-e' });
    assert.equal(stillLimited.status, 429);
    assert.equal(stillLimited.headers.get('retry-after'), '1800');

    // Exact 1800s boundary refills one token for e1
    w.tick(1800);
    const recovered = await w.get(`/api/v1/elections/${e1}/export.qvb`, { 'x-net-bucket': 'net-f' });
    assert.equal(recovered.status, 200);
    assert.equal(recovered.headers.get('ratelimit-remaining'), '0');
    assert.equal(recovered.headers.get('ratelimit-reset'), '3600');
  } finally {
    await w.stop();
  }
});

test('unauthorized/invalid callers cannot exhaust election export quota and idempotent POST /exports replays do not double-charge', async () => {
  const w = new World({
    seed: 'export-scope-auth',
    n: 3,
    t: 2,
    voters: 1,
    server: {
      bucketHeader: 'x-net-bucket',
      adminKeys: [bytesToHex(admin.publicKey)],
      rate: {
        read: { limit: 100_000, windowSec: 60 },
        proof: { limit: 100_000, windowSec: 60 },
        writeKey: { limit: 100_000, windowSec: 60 },
        writePre: { limit: 100_000, windowSec: 60 },
        auth: { limit: 100_000, windowSec: 60 },
        manage: { limit: 100_000, windowSec: 60 },
        export: { limit: 2, windowSec: 3600 },
        gossip: { limit: 100_000, windowSec: 60 },
        inviteFail: { limit: 100_000, windowSec: 60 },
      },
    },
  });
  await w.start();
  try {
    await w.setupOrgAndElection();
    const preManifestId = w.electionId;

    // Pre-manifest refusals do not burn quota
    assert.equal((await w.get(`/api/v1/elections/${preManifestId}/export.qvb`)).status, 409);
    assert.equal((await w.get(`/api/v1/elections/${preManifestId}/export.json`)).status, 409);
    assert.equal((await w.signed('POST', `/api/v1/elections/${preManifestId}/exports`, { kind: 'public' }, w.owner, w.idemKey())).status, 409);

    // Link election: unauthenticated / wrong read-key / wrong sig / admin / invalid body / missing idem cannot burn quota
    const linkCreated = await createElection(w, 'Link', 'link');
    const linkId = linkCreated.id;
    const readKey = linkCreated.readKey!;
    await publishManifestFor(w, linkCreated);

    const stranger = kp('export-scope-auth', 'stranger');
    const regStranger = await w.req('POST', '/api/v1/orgs', { name: 'Other', owner_key: { alg: 'ed25519', pk: b64u(stranger.publicKey) } }, { key: stranger, headers: w.idemKey() });
    assert.equal(regStranger.status, 201);

    for (let i = 0; i < 5; i++) {
      assert.equal((await w.get(`/api/v1/elections/${linkId}/export.qvb`)).status, 403);
      assert.equal((await w.get(`/api/v1/elections/${linkId}/export.json`, { 'qv-read-key': 'wrong' })).status, 403);
      assert.equal((await w.get(`/api/v1/elections/${'f'.repeat(32)}/export.qvb`)).status, 404);
      assert.equal((await w.req('POST', `/api/v1/elections/${linkId}/exports`, { kind: 'public' }, { headers: w.idemKey() })).status, 401);
      assert.equal((await w.signed('POST', `/api/v1/elections/${linkId}/exports`, { kind: 'public' }, admin, w.idemKey())).status, 404);
      assert.equal((await w.signed('POST', `/api/v1/elections/${linkId}/exports`, { kind: 'public' }, stranger, w.idemKey())).status, 404);
      assert.equal((await w.signed('POST', `/api/v1/elections/${linkId}/exports`, { kind: 'operator' }, w.owner, w.idemKey())).status, 422);
      assert.equal((await w.signed('POST', `/api/v1/elections/${linkId}/exports`, { kind: 'public' }, w.owner)).status, 400);
    }

    // Idempotent POST /exports: first charges 1/2, replay charges 0, second key charges 2/2
    const k1 = w.idemKey();
    const p1 = await w.signed('POST', `/api/v1/elections/${linkId}/exports`, { kind: 'public' }, w.owner, k1);
    assert.equal(p1.status, 202);
    assert.equal(p1.headers.get('ratelimit-remaining'), '1');
    await waitJob(w, p1.json.job_id);

    for (let i = 0; i < 4; i++) {
      const replay = await w.signed('POST', `/api/v1/elections/${linkId}/exports`, { kind: 'public' }, w.owner, k1);
      assert.equal(replay.status, 202);
      assert.equal(replay.headers.get('idempotent-replay'), 'true');
      assert.equal(replay.json.job_id, p1.json.job_id);
    }

    // Mismatched idempotency key does not burn quota
    const mismatch = await w.signed('POST', `/api/v1/elections/${linkId}/exports`, { kind: 'public', 'x-extra': 1 }, w.owner, k1);
    assert.equal(mismatch.status, 422);

    // Authorized link reader still has 1 token left and gets private, no-store
    const getLink = await w.get(`/api/v1/elections/${linkId}/export.qvb`, { 'qv-read-key': readKey });
    assert.equal(getLink.status, 200);
    assert.equal(getLink.headers.get('cache-control'), 'private, no-store');
    assert.equal(getLink.headers.get('ratelimit-remaining'), '0');

    // Original idempotent replay still succeeds at 0 remaining tokens
    const replayExhausted = await w.signed('POST', `/api/v1/elections/${linkId}/exports`, { kind: 'public' }, w.owner, k1);
    assert.equal(replayExhausted.status, 202);
    assert.equal(replayExhausted.headers.get('idempotent-replay'), 'true');

    // Fresh idempotency key is refused 429 and cleans up its in-progress row so retry works after refill
    const k2 = w.idemKey();
    const refused = await w.signed('POST', `/api/v1/elections/${linkId}/exports`, { kind: 'public' }, w.owner, k2);
    assert.equal(refused.status, 429);
    assert.equal(refused.headers.get('ratelimit-limit'), '2');
    assert.equal(refused.headers.get('ratelimit-remaining'), '0');
    assert.equal(refused.headers.get('retry-after'), '1800');

    w.tick(1800);
    const retried = await w.signed('POST', `/api/v1/elections/${linkId}/exports`, { kind: 'public' }, w.owner, k2);
    assert.equal(retried.status, 202);
    await waitJob(w, retried.json.job_id);
  } finally {
    await w.stop();
  }
});

test('pre-auth xpre gate stops network DoS without burning election quota and management M 429 headers are accurate', async () => {
  const w = new World({
    seed: 'export-scope-xpre',
    n: 3,
    t: 2,
    voters: 1,
    server: {
      bucketHeader: 'x-net-bucket',
      rate: {
        read: { limit: 3, windowSec: 60 },
        proof: { limit: 100, windowSec: 60 },
        writeKey: { limit: 100, windowSec: 60 },
        writePre: { limit: 100, windowSec: 60 },
        auth: { limit: 100, windowSec: 60 },
        manage: { limit: 2, windowSec: 60 },
        export: { limit: 4, windowSec: 3600 },
        gossip: { limit: 100, windowSec: 60 },
        inviteFail: { limit: 100, windowSec: 60 },
      },
    },
  });
  await w.start();
  try {
    await w.setupOrgAndElection();
    const linkCreated = await createElection(w, 'Link', 'link');
    const linkId = linkCreated.id;
    const readKey = linkCreated.readKey!;
    await publishManifestFor(w, linkCreated);

    // Pre-auth xpre:R check blocks unauthenticated attacker flood on net-bad at read limit (3)
    for (let i = 0; i < 3; i++) {
      assert.equal((await w.get(`/api/v1/elections/${linkId}/export.qvb`, { 'x-net-bucket': 'net-bad' })).status, 403);
    }
    const blockedGet = await w.get(`/api/v1/elections/${linkId}/export.qvb`, { 'x-net-bucket': 'net-bad' });
    assert.equal(blockedGet.status, 429);
    assert.equal(blockedGet.headers.get('ratelimit-limit'), '3');
    assert.equal(blockedGet.headers.get('ratelimit-remaining'), '0');
    assert.equal(blockedGet.headers.get('ratelimit-reset'), '60');
    assert.equal(blockedGet.headers.get('retry-after'), '20');

    // Authorized caller on net-good still has full election export quota (4)
    const okGet = await w.get(`/api/v1/elections/${linkId}/export.qvb`, { 'x-net-bucket': 'net-good', 'qv-read-key': readKey });
    assert.equal(okGet.status, 200);
    assert.equal(okGet.headers.get('ratelimit-limit'), '4');
    assert.equal(okGet.headers.get('ratelimit-remaining'), '3');

    // Pre-auth xpre:M check blocks unauthenticated POST /exports flood on net-bad2 at manage limit (2)
    for (let i = 0; i < 2; i++) {
      assert.equal((await w.req('POST', `/api/v1/elections/${linkId}/exports`, { kind: 'public' }, { headers: { ...w.idemKey(), 'x-net-bucket': 'net-bad2' } })).status, 401);
    }
    const blockedPost = await w.req('POST', `/api/v1/elections/${linkId}/exports`, { kind: 'public' }, { headers: { ...w.idemKey(), 'x-net-bucket': 'net-bad2' } });
    assert.equal(blockedPost.status, 429);
    assert.equal(blockedPost.headers.get('ratelimit-limit'), '2');
    assert.equal(blockedPost.headers.get('ratelimit-remaining'), '0');
    assert.equal(blockedPost.headers.get('ratelimit-reset'), '60');
    assert.equal(blockedPost.headers.get('retry-after'), '30');

    // Authenticated M:${keyId} 429 refusal emits accurate manage RateLimit-* headers (even across different network buckets)
    w.tick(60);
    const m1 = await w.signed('GET', `/api/v1/orgs/${w.orgId}`, undefined, w.owner, { 'x-net-bucket': 'm-net-1' });
    assert.equal(m1.status, 200);
    const m2 = await w.signed('GET', `/api/v1/orgs/${w.orgId}`, undefined, w.owner, { 'x-net-bucket': 'm-net-2' });
    assert.equal(m2.status, 200);
    const m3 = await w.signed('GET', `/api/v1/orgs/${w.orgId}`, undefined, w.owner, { 'x-net-bucket': 'm-net-3' });
    assert.equal(m3.status, 429);
    assert.equal(m3.headers.get('ratelimit-limit'), '2');
    assert.equal(m3.headers.get('ratelimit-remaining'), '0');
    assert.equal(m3.headers.get('ratelimit-reset'), '60');
    assert.equal(m3.headers.get('retry-after'), '30');
  } finally {
    await w.stop();
  }
});

test('POST /api/v1/imports preserves pre-auth X network-bucket admission semantics independent of election exportLimiter', async () => {
  const src = new World({ seed: 'export-scope-imp-src', n: 3, t: 2, voters: 1 });
  const w = new World({
    seed: 'export-scope-imp-dst',
    n: 3,
    t: 2,
    voters: 1,
    server: {
      bucketHeader: 'x-net-bucket',
      rate: {
        read: { limit: 100, windowSec: 60 },
        proof: { limit: 100, windowSec: 60 },
        writeKey: { limit: 100, windowSec: 60 },
        writePre: { limit: 100, windowSec: 60 },
        auth: { limit: 100, windowSec: 60 },
        manage: { limit: 100, windowSec: 60 },
        export: { limit: 2, windowSec: 3600 },
        gossip: { limit: 100, windowSec: 60 },
        inviteFail: { limit: 100, windowSec: 60 },
      },
    },
  });
  await Promise.all([src.start(), w.start()]);
  try {
    await src.setupOrgAndElection();
    await src.publishManifest();
    const bundle = await exportQvb(src);

    await w.setupOrgAndElection();
    await w.publishManifest();

    // Exhaust w's election export quota
    assert.equal((await w.get(`/api/v1/elections/${w.electionId}/export.qvb`, { 'x-net-bucket': 'e-a' })).status, 200);
    assert.equal((await w.get(`/api/v1/elections/${w.electionId}/export.qvb`, { 'x-net-bucket': 'e-b' })).status, 200);
    assert.equal((await w.get(`/api/v1/elections/${w.electionId}/export.qvb`, { 'x-net-bucket': 'e-c' })).status, 429);

    // POST /api/v1/imports retains per-network X:${bucket} admission (2/hour/bucket)
    const imp1 = await upload(w, bundle, { headers: { 'x-net-bucket': 'imp-net-1' } });
    assert.equal(imp1.status, 202);
    assert.equal(imp1.headers.get('ratelimit-limit'), '2');
    assert.equal(imp1.headers.get('ratelimit-remaining'), '1');
    assert.equal(imp1.headers.get('ratelimit-reset'), '1800');
    await waitJob(w, imp1.json.job_id);

    const imp2 = await upload(w, bundle, { headers: { 'x-net-bucket': 'imp-net-1' } });
    assert.equal(imp2.status, 202);
    assert.equal(imp2.headers.get('ratelimit-limit'), '2');
    assert.equal(imp2.headers.get('ratelimit-remaining'), '0');
    assert.equal(imp2.headers.get('ratelimit-reset'), '3600');
    await waitJob(w, imp2.json.job_id);

    const imp429 = await upload(w, bundle, { headers: { 'x-net-bucket': 'imp-net-1' } });
    assert.equal(imp429.status, 429);
    assert.equal(imp429.headers.get('ratelimit-limit'), '2');
    assert.equal(imp429.headers.get('ratelimit-remaining'), '0');
    assert.equal(imp429.headers.get('ratelimit-reset'), '3600');
    assert.equal(imp429.headers.get('retry-after'), '1800');

    // Distinct network bucket still has its own X quota for POST /imports
    const impOtherNet = await upload(w, bundle, { headers: { 'x-net-bucket': 'imp-net-2' } });
    assert.equal(impOtherNet.status, 202);
    await waitJob(w, impOtherNet.json.job_id);
  } finally {
    await Promise.all([src.stop(), w.stop()]);
  }
});
