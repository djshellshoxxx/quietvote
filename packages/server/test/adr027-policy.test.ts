// QV-ADR-027 server decisions that no other test pinned. Recovered from PR #27 (07fd61c); its B2-10 and N-32(b) cases are already
// covered by invite-expiry-cap.test.ts and the recorded public export tests.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { fullElection } from './helpers/full.ts';
import { World } from './helpers/world.ts';

let w: World;
const worlds: World[] = [];
before(async () => {
  w = new World({ seed: 'adr027-policy', n: 3, t: 2, voters: 0 });
  worlds.push(w);
  await w.start();
  await w.setupOrgAndElection();
});
after(async () => {
  for (const x of worlds) await x.stop();
});

test('N-20: the retired QV-09 /auth/* challenge and session routes do not exist, and a bearer token authenticates nothing', async () => {
  for (const [m, p] of [['POST', '/api/v1/auth/challenge'], ['POST', '/api/v1/auth/session'], ['DELETE', '/api/v1/auth/session']] as const) {
    const body = m === 'POST' ? { key_id: 'x'.repeat(22) } : undefined;
    assert.equal((await w.req(m, p, body)).status, 404, `${m} ${p}`);
    assert.equal((await w.signed(m, p, body)).status, 404, `${m} ${p} (signed)`);
  }
  const bearer = await w.req('GET', `/api/v1/elections/${w.electionId}/invites`, undefined, { headers: { authorization: 'Bearer qvs_' + 'a'.repeat(43) } });
  assert.equal(bearer.status, 401);
  assert.equal(bearer.json.code, 'UNAUTHENTICATED');
});

test('N-16: rate-limit headers keep the early-draft names (E-002, D-90 option A)', async () => {
  const r = await w.get('/api/v1/instance');
  assert.equal(r.status, 200);
  for (const h of ['ratelimit-limit', 'ratelimit-remaining', 'ratelimit-reset']) assert.match(r.headers.get(h) ?? '', /^\d+$/, h);
  assert.equal(r.headers.get('ratelimit-policy'), null);
  assert.equal(r.headers.get('ratelimit'), null);
});

test('N-21: the server never closes an election on its own; late ballots are refused until the coordinator posts election_close', { timeout: 120_000 }, async () => {
  const e = await fullElection('adr027-n21', { stopAt: 'OPEN' });
  worlds.push(e);
  e.clock = Date.UTC(2026, 10, 10, 12, 0, 0); // two days after the manifest's voting_close
  await e.server.retention.runOnce();
  const phase = async (): Promise<string> => (await e.get(`/api/v1/elections/${e.electionId}/state`)).json.phase as string;
  assert.equal(await phase(), 'OPEN');
  assert.notEqual((await e.cast(0, { budget: ['no'], chair: ['bob'] })).status, 201);
  assert.equal((await e.close()).status, 201);
  assert.notEqual(await phase(), 'OPEN');
});
