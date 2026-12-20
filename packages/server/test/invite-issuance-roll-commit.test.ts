// Audit S2-06: invite issuance must close with registration at roll_commit (docs/09 §7.1: "Registration closes
// automatically at roll_commit"; 403 REGISTRATION_CLOSED). Synthetic fixtures only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { signRecord } from '@quietvote/protocol';
import { World } from './helpers/world.ts';

const invitesPath = (w: World): string => `/api/v1/elections/${w.electionId}/invites`;
const phaseOf = async (w: World): Promise<string> => (await w.get(`/api/v1/elections/${w.electionId}/state`)).json.phase as string;

async function assertIssuanceRefused(w: World, phase: string): Promise<void> {
  const rt = (await w.server.pool.get(w.electionId))!;
  assert.equal(await phaseOf(w), phase, `fixture must be in ${phase}`);
  const before = rt.edb.inviteCount();
  const refused = await w.signed('POST', invitesPath(w), { count: 1 }, w.owner, w.idemKey());
  assert.equal(refused.status, 403, `${phase}: ${refused.text}`);
  assert.equal(refused.json.code, 'REGISTRATION_CLOSED', `${phase}: ${refused.text}`);
  assert.equal(rt.edb.inviteCount(), before, `${phase}: refused issuance must not write invites`);
}

test('invite issuance is refused after roll_commit in every reachable post-commit state; allowed before it', { timeout: 300_000 }, async () => {
  const w = new World({ seed: 'invite-after-roll-commit', n: 3, t: 2, voters: 3, freshConnections: true });
  await w.start();
  try {
    await w.setupOrgAndElection();
    // Positive control: issuance before roll_commit (DRAFT) succeeds.
    const pre = await w.signed('POST', invitesPath(w), { count: 1 }, w.owner, w.idemKey());
    assert.equal(pre.status, 201, pre.text);
    await w.registerVoters();
    assert.equal((await w.publishManifest()).status, 201);
    await w.ceremony(); // ends with roll_commit
    await assertIssuanceRefused(w, 'READY');
    assert.equal((await w.open()).status, 201);
    await assertIssuanceRefused(w, 'OPEN');
    // Three counted ballots meet the default floor for a roll under eight (manifest.ts effectiveMinCounted = 3); below it the aggregate is blocked and the election stays CLOSED.
    for (const i of [0, 1, 2]) assert.equal((await w.cast(i, { budget: ['yes'], chair: ['ann'] })).status, 201);
    assert.equal((await w.post('notice', w.coord[0]!, w.control('pause', 'AVAILABILITY'))).status, 201);
    await assertIssuanceRefused(w, 'PAUSED');
    assert.equal((await w.post('notice', w.coord[1]!, w.control('resume'))).status, 201);
    assert.equal((await w.close()).status, 201);
    await assertIssuanceRefused(w, 'TALLYING');
    w.tick(31 * 86_400); // past the default stalledMaxSec (30 days): derived view reports STALLED
    await assertIssuanceRefused(w, 'STALLED');
    for (const j of [1, 2]) assert.equal((await w.trusteeShares(j)).status, 201);
    const draft = await w.get(`/api/v1/elections/${w.electionId}/tally/draft?decrypters=1,2`);
    assert.equal(draft.status, 200, draft.text);
    const c0 = w.coord[0]!;
    assert.equal((await w.post('tally_result', c0, signRecord(c0.secretKey, c0.publicKey, w.params.ctx, draft.json.body))).status, 201);
    await assertIssuanceRefused(w, 'AUDIT');
    assert.equal((await w.post('audit_close', c0, w.control('audit-close'))).status, 201);
    await assertIssuanceRefused(w, 'ARCHIVED');
  } finally {
    await w.stop();
  }
});

test('invite issuance is refused after roll_commit while the election stays CLOSED below the counted-ballot floor', { timeout: 180_000 }, async () => {
  const w = new World({ seed: 'invite-after-roll-commit-closed', n: 3, t: 2, voters: 3, freshConnections: true });
  await w.start();
  try {
    await w.setupOrgAndElection();
    await w.registerVoters();
    assert.equal((await w.publishManifest()).status, 201);
    await w.ceremony();
    assert.equal((await w.open()).status, 201);
    // Two counted ballots stay below the floor of 3 (effectiveMinCounted for a roll under eight), so the aggregate is blocked.
    for (const i of [0, 1]) assert.equal((await w.cast(i, { budget: ['yes'], chair: ['ann'] })).status, 201);
    assert.equal((await w.close()).status, 201);
    await assertIssuanceRefused(w, 'CLOSED');
  } finally {
    await w.stop();
  }
});

test('invite issuance is refused after roll_commit once the election is INVALIDATED',{ timeout: 180_000 }, async () => {
  const w = new World({ seed: 'invite-after-roll-commit-invalidated', n: 3, t: 2, voters: 3, freshConnections: true });
  await w.start();
  try {
    await w.setupOrgAndElection();
    await w.registerVoters();
    assert.equal((await w.publishManifest()).status, 201);
    await w.ceremony();
    assert.equal((await w.open()).status, 201);
    assert.equal((await w.post('notice', w.coord[0]!, w.control('invalidate'))).status, 201);
    await assertIssuanceRefused(w, 'INVALIDATED');
  } finally {
    await w.stop();
  }
});

// Reviewer finding: a pre-commit success replayed (same idempotency key) after roll_commit returns the stored receipt
// (app.ts idem() checks the stored receipt before calling the handler), while a fresh key is refused.
test('a pre-commit invite issuance replayed with the same idempotency key after roll_commit returns the stored receipt', { timeout: 180_000 }, async () => {
  const w = new World({ seed: 'invite-after-roll-commit-replay', n: 3, t: 2, voters: 3, freshConnections: true });
  await w.start();
  try {
    await w.setupOrgAndElection();
    const key = w.idemKey();
    const first = await w.signed('POST', invitesPath(w), { count: 1 }, w.owner, key);
    assert.equal(first.status, 201, first.text);
    await w.registerVoters();
    assert.equal((await w.publishManifest()).status, 201);
    await w.ceremony();
    assert.equal(await phaseOf(w), 'READY');
    const rt = (await w.server.pool.get(w.electionId))!;
    const before = rt.edb.inviteCount();
    const replay = await w.signed('POST', invitesPath(w), { count: 1 }, w.owner, key);
    assert.equal(replay.status, 201, replay.text);
    assert.equal(replay.headers.get('idempotent-replay'), 'true');
    assert.equal(rt.edb.inviteCount(), before, 'replay must not issue new invites');
    await assertIssuanceRefused(w, 'READY'); // a fresh key is still refused
  } finally {
    await w.stop();
  }
});
