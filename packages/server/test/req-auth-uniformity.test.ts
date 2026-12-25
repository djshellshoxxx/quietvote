// @verifies QV-26-REQ-032
// Authentication and invitation failures that share a class answer with the same status and body, in similar time.
// The timing test compares medians of interleaved requests from this process. It can show a gross difference, such as a
// skipped signature check; it cannot show the 20 % class of the requirement on a shared machine, nor anything an
// attacker could learn from many more samples.
import test from 'node:test';
import assert from 'node:assert/strict';
import { b64u, unb64u } from '@quietvote/board';
import { ed25519Keypair, ed25519Sign, sha256, utf8 } from '@quietvote/crypto';
import { keyIdOf, signRequest } from '../src/auth.ts';
import { registrationMessage } from '@quietvote/protocol';
import { World } from './helpers/world.ts';

const stranger = ed25519Keypair(new Uint8Array(32).fill(9));

async function world(seed: string): Promise<World> {
  const w = new World({ seed, n: 3, t: 2, voters: 2, witnessQuorum: 0 });
  await w.start();
  await w.setupOrgAndElection();
  return w;
}

/** Status, content type and body without the per-request identifier. */
async function answer(w: World, path: string, init: { method?: string; headers: Record<string, string>; body?: string }): Promise<string> {
  const r = await fetch(w.base + path, init);
  const body = JSON.parse(await r.text()) as Record<string, unknown>;
  delete body['request_id'];
  delete body['instance'];
  return JSON.stringify([r.status, r.headers.get('content-type'), body]);
}

/** A management GET signed by `key`, claiming `claim` as its key id, with the signature spoiled unless `good`. */
function signed(w: World, path: string, key = w.owner, o: { good?: boolean; nonce?: string } = {}): Record<string, string> {
  let header = signRequest(key.secretKey, key.publicKey, 'GET', path, w.audience, new Uint8Array(0), w.nowSec, w.rng.bytes(16));
  if (o.good !== true) header = header.replace(/sig=(.{10})(.)/, (_, a: string, c: string) => `sig=${a}${c === 'A' ? 'B' : 'A'}`);
  if (o.nonce !== undefined) header = header.replace(/nonce=[^,]+/, `nonce=${o.nonce}`);
  return { authorization: header };
}

/** A registration whose proof of possession is valid for `code`. */
function registration(w: World, code: string, key = stranger): { method: string; headers: Record<string, string>; body: string } {
  const bearer = sha256(unb64u(code)!);
  return {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ invite_code: b64u(bearer), pk: b64u(key.publicKey), alg: 'ed25519',
      pop: b64u(ed25519Sign(key.secretKey, registrationMessage(w.electionId, bearer, key.publicKey))) }),
  };
}

async function invites(w: World, count: number): Promise<{ code: string; invite_id: string }[]> {
  const r = await w.signed('POST', `/api/v1/elections/${w.electionId}/invites`, { count }, w.owner, w.idemKey());
  assert.equal(r.status, 201, r.text);
  return r.json.invites;
}

const unknownCode = b64u(utf8('unknown-invite-0'));

test('authentication failures of one class have one status and body', { timeout: 60_000 }, async () => {
  const w = await world('uniform-auth');
  try {
    const path = `/api/v1/orgs/${w.orgId}/keys`;
    const unknown = await answer(w, path, { headers: signed(w, path, stranger) });
    assert.equal(await answer(w, path, { headers: signed(w, path, w.owner) }), unknown, 'known key, bad signature');
    assert.equal(await answer(w, path, { headers: signed(w, path, stranger, { good: true }) }), unknown, 'unknown key, valid signature');
    assert.match(unknown, /BAD_SIGNATURE/);

    // Uploads are checked before the body is read; a known key must not be told apart by a bad signature or nonce.
    const upload = (key: typeof w.owner, o: { nonce?: string }): Promise<string> => answer(w, '/api/v1/imports',
      { method: 'POST', headers: { ...signed(w, '/api/v1/imports', key, o), 'content-type': 'application/x-tar' }, body: 'x' });
    for (const [name, o] of [['bad signature', {}], ['bad nonce', { nonce: 'A'.repeat(17) }]] as const) {
      assert.equal(await upload(stranger, o), await upload(w.owner, o), name);
    }
    assert.equal(w.server.env.control.keyById(keyIdOf(stranger.publicKey)), undefined);
  } finally { await w.stop(); }
});

test('unknown, revoked and used invitations have one status and body', { timeout: 60_000 }, async () => {
  const w = await world('uniform-invite');
  try {
    const path = `/api/v1/elections/${w.electionId}/registrations`;
    const [used, revoked] = await invites(w, 2);
    const first = await fetch(w.base + path, registration(w, used!.code, w.voters[0]!));
    assert.equal(first.status, 201, await first.text());
    const del = await w.signed('DELETE', `/api/v1/elections/${w.electionId}/invites/${revoked!.invite_id}`, undefined, w.owner, w.idemKey());
    assert.ok(del.status < 300, del.text);
    const unknown = await answer(w, path, registration(w, unknownCode));
    assert.match(unknown, /INVITE_USED/);
    assert.equal(await answer(w, path, registration(w, used!.code)), unknown, 'used by another key');
    assert.equal(await answer(w, path, registration(w, revoked!.code)), unknown, 'revoked');
  } finally { await w.stop(); }
});

const median = (v: number[]): number => [...v].sort((a, b) => a - b)[v.length >> 1]!;

/** Alternates which case goes first, so drift and load fall on both alike. Returns the ratio of medians. */
async function ratio(a: () => Promise<unknown>, b: () => Promise<unknown>): Promise<number> {
  const times: [number[], number[]] = [[], []];
  for (let i = 0; i < 20; i++) { await a(); await b(); } // warm up
  for (let i = 0; i < 200; i++) {
    for (const k of i % 2 === 0 ? [0, 1] : [1, 0]) {
      const start = performance.now();
      await [a, b][k]!();
      times[k]!.push(performance.now() - start);
    }
  }
  return median(times[0]) / median(times[1]);
}

test('failures of one class take similar time', { timeout: 120_000 }, async (t) => {
  const w = await world('uniform-time');
  try {
    const keys = `/api/v1/orgs/${w.orgId}/keys`;
    const auth = await ratio(() => answer(w, keys, { headers: signed(w, keys, stranger) }), () => answer(w, keys, { headers: signed(w, keys) }));
    const path = `/api/v1/elections/${w.electionId}/registrations`;
    const [used] = await invites(w, 1);
    assert.equal((await fetch(w.base + path, registration(w, used!.code, w.voters[0]!))).status, 201);
    const unknown = registration(w, unknownCode);
    const taken = registration(w, used!.code);
    const invite = await ratio(() => answer(w, path, unknown), () => answer(w, path, taken));
    t.diagnostic(`median ratio: unknown/known key ${auth.toFixed(2)}, unknown/used invitation ${invite.toFixed(2)}`);
    for (const [name, r] of [['signed request', auth], ['invitation', invite]] as const) assert.ok(r > 0.6 && r < 1.67, `${name} ratio ${r.toFixed(2)}`);
  } finally { await w.stop(); }
});
