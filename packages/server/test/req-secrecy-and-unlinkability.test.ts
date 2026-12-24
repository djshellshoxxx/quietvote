// @verifies QV-02-REQ-047 QV-08-REQ-005
// One full run with generated secrets, then two searches of everything the server kept or said: no secret value in any
// form, and no stored value that joins an invitation to a voter. Documented limit (QV-28, non-claim): both rows carry the
// registration time rounded to the hour, so an hour with a single registration does link them by time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { bytesToHex, reconstructSecret, scalarToBytes, sha256, utf8 } from '@quietvote/crypto';
import { makeCast, makeSpoil, signRecord, voterNonceKey, type Selections } from '@quietvote/protocol';
import { World } from './helpers/world.ts';

const HOUR = 3_600_000;
const token = (code: string): Uint8Array => Buffer.from(code, 'base64url');

interface Row { db: string; table: string; values: Buffer[] }
function rows(dir: string): Row[] {
  const out: Row[] = [];
  for (const f of readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith('.sqlite'))) {
    const db = new DatabaseSync(join(dir, f), { readOnly: true });
    for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]) {
      for (const r of db.prepare(`SELECT * FROM "${name}"`).all()) {
        out.push({ db: f, table: name, values: Object.values(r).filter((v) => v !== null).map((v) => typeof v === 'object' ? Buffer.from(v as Uint8Array) : Buffer.from(String(v))) });
      }
    }
    db.close();
  }
  return out;
}
const files = (dir: string): Buffer[] => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => readFileSync(join(e.parentPath, e.name)));
/** Every encoding a value could plausibly be written in. */
function forms(bytes: Uint8Array): Buffer[] {
  const b = Buffer.from(bytes);
  return [b, Buffer.from(b.toString('hex')), Buffer.from(b.toString('hex').toUpperCase()), Buffer.from(b.toString('base64').replace(/=+$/, '')), Buffer.from(b.toString('base64url'))];
}
const found = (haystack: readonly Buffer[], needle: Uint8Array): boolean => forms(needle).some((n) => haystack.some((h) => h.includes(n)));
const scalarForms = (s: bigint): Uint8Array[] => { const le = scalarToBytes(s as never); return [le, Uint8Array.from(le).reverse()]; };

test('no generated secret is stored, logged or returned, and nothing stored joins an invitation to a voter', { timeout: 240_000 }, async () => {
  const w = new World({ seed: 'secrecy', n: 3, t: 2, voters: 4, witnessQuorum: 0 });
  await w.start();
  const said: Buffer[] = [];
  const req = w.req.bind(w);
  w.req = async (...args) => { const r = await req(...args); said.push(Buffer.from(r.text)); return r; };
  let stopped = false;
  try {
    await w.setupOrgAndElection();
    const inv = await w.signed('POST', `/api/v1/elections/${w.electionId}/invites`, { items: [0, 1, 2, 3].map((i) => ({ label: `member-${i}` })) }, w.owner, w.idemKey());
    assert.equal(inv.status, 201, inv.text);
    const invites = inv.json.invites as { invite_id: string; code: string }[];
    const issuedAnswer = said.pop()!; // the one response that may carry the bearer codes: shown once to the steward
    // Two registrations in each of two different hours, minutes apart.
    const t0 = (Math.ceil(w.clock / HOUR) + 1) * HOUR; // not the hour the invitations were issued in
    for (let i = 0; i < 4; i++) {
      w.clock = t0 + Math.floor(i / 2) * HOUR + (i % 2) * 7 * 60_000 + 13_000;
      const r = await w.req('POST', `/api/v1/elections/${w.electionId}/registrations`, w.registrationBody(invites[i]!.code, w.voters[i]!));
      assert.equal(r.status, 201, r.text);
    }
    w.rollHex = w.voters.map((v) => bytesToHex(v.publicKey)).sort();
    assert.equal((await w.publishManifest()).status, 201); await w.ceremony();
    assert.equal((await w.open()).status, 201);

    const ballotSecrets: Uint8Array[] = [];
    const choices: Selections[] = [{ budget: ['yes'], chair: ['ann'] }, { budget: ['no'], chair: ['bob'] }, { budget: ['no'], chair: ['cy'] }, { budget: ['yes'], chair: ['bob'] }];
    let published: Uint8Array | undefined;
    for (let i = 0; i < 4; i++) {
      const v = w.voters[i]!, b = w.build(i, choices[i]!);
      ballotSecrets.push(b.xi);
      assert.equal((await w.post('ballot', v, makeCast(w.params, v.secretKey, b))).status, 201);
      w.tick();
    }
    for (const [i, mode] of [[1, 'private'], [2, 'publish']] as const) {
      const v = w.voters[i]!, b = w.build(i, choices[i]!);
      if (mode === 'private') ballotSecrets.push(b.xi); else published = b.xi;
      assert.equal((await w.post('ballot_audit', v, makeSpoil(w.params, v.secretKey, b, mode))).status, 201);
      w.tick();
    }
    assert.equal((await w.close()).status, 201);
    for (const j of [1, 3]) { const r = await w.trusteeShares(j); assert.equal(r.status, 201, r.text); w.tick(); }
    const base = `/api/v1/elections/${w.electionId}`;
    const draft = await w.get(`${base}/tally/draft?decrypters=1,3`);
    assert.equal(draft.status, 200, draft.text);
    const c0 = w.coord[0]!;
    assert.equal((await w.post('tally_result', c0, signRecord(c0.secretKey, c0.publicKey, w.params.ctx, draft.json.body))).status, 201);
    assert.equal((await w.post('audit_close', c0, w.control('audit-close'))).status, 201);
    for (const path of [base, `${base}/roll`, `${base}/export.json`, `${base}/log/entries?limit=1000`, `${base}/invites?include_label=true`, `${base}/tally`, '/status']) {
      const r = path.includes('invites') ? await w.signed('GET', path) : await w.get(path);
      assert.equal(r.status, 200, `${path}: ${r.text}`);
    }

    // ---- secrets (QV-08-REQ-005)
    const Q = new Map([...w.tkeys].map(([j, k]) => [j, k.s] as const));
    const secrets: [string, Uint8Array][] = [];
    w.voters.forEach((v, i) => secrets.push([`voter ${i} seed`, v.secretKey], [`voter ${i} nonce key`, voterNonceKey(v.secretKey)]));
    ballotSecrets.forEach((xi, i) => secrets.push([`ballot randomness ${i}`, xi]));
    for (const [j, k] of w.tkeys) for (const f of scalarForms(k.s)) secrets.push([`trustee ${j} key share`, f]);
    for (const f of scalarForms(reconstructSecret([1, 2], Q))) secrets.push(['election secret key', f]);
    for (const [j, d] of w.dealerSecrets) for (const s of [...d.coeffs, d.e]) for (const f of scalarForms(s)) secrets.push([`dealer ${j} secret`, f]);
    w.trustees.forEach((k, i) => secrets.push([`trustee ${i + 1} signing seed`, k.secretKey]));
    [w.owner, ...w.coord].forEach((k, i) => secrets.push([`steward/coordinator ${i} seed`, k.secretKey]));
    invites.forEach((x, i) => { const t = token(x.code); secrets.push([`invite token ${i}`, t]); });
    assert.ok(w.dealerSecrets.size === 3 && secrets.length > 40);

    const stored = [...files(w.dir), ...rows(w.dir).flatMap((r) => r.values)];
    await w.server.stop(); stopped = true;
    stored.push(...files(w.dir), ...rows(w.dir).flatMap((r) => r.values));
    const everything = [...stored, ...said, ...w.logs.map((l) => Buffer.from(l))];
    // Positive controls: the same search does find what is meant to be public.
    assert.ok(found(stored, w.voters[0]!.publicKey), 'a voter public key is stored');
    assert.ok(found(said, published!), 'a voluntarily published spoil reveal is served');
    assert.ok(found(stored, published!), 'and stored');
    for (const [what, value] of secrets) assert.ok(!found(everything, value), `${what} found on the server`);
    // The bearer codes were in exactly one place: the answer that issued them.
    for (const x of invites) {
      assert.ok(issuedAnswer.includes(x.code));
      assert.ok(!found(everything, utf8(x.code)), 'invite code text');
    }

    // Plaintext choices: a stored cast ballot has the same shape whatever was chosen, and no selection record.
    const shapes = new Set<string>();
    const log = JSON.parse(said.map(String).findLast((s) => s.includes('"body_b64u"'))!) as { entries: { type: string; body_b64u: string }[] };
    for (const e of log.entries.filter((e) => e.type === 'ballot')) {
      const body = Buffer.from(e.body_b64u, 'base64url').toString();
      assert.ok(!body.includes('selections'), 'no plaintext selection record');
      shapes.add(body.replace(/[0-9a-f]{64}/g, '#'));
    }
    assert.equal(log.entries.filter((e) => e.type === 'ballot').length, 4);
    assert.equal(shapes.size, 1, 'ciphertext-only ballots: identical but for hex values');

    // ---- invitation / voter join (QV-02-REQ-047)
    const all = rows(w.dir);
    const invNeedles = invites.flatMap((x) => [utf8(x.invite_id), sha256(token(x.code))].flatMap(forms));
    const voterNeedles = w.voters.flatMap((v) => [v.publicKey, utf8(Buffer.from(sha256(v.publicKey)).toString('hex'))].flatMap(forms));
    const kids = (JSON.parse(said.map(String).find((s) => s.includes('"voter_kid"') && s.includes('"roll_size"'))!) as { items: { voter_kid: string }[] }).items;
    assert.equal(kids.length, 4);
    voterNeedles.push(...kids.map((k) => Buffer.from(k.voter_kid)));
    const mentions = (r: Row, needles: Buffer[]): boolean => r.values.some((v) => needles.some((n) => v.includes(n)));
    const inviteRows = all.filter((r) => mentions(r, invNeedles) || r.table === 'voter_invite');
    const voterRows = all.filter((r) => mentions(r, voterNeedles));
    assert.ok(inviteRows.length >= 4 && voterRows.some((r) => r.table === 'voter'), 'both sides were located');
    for (const r of inviteRows) assert.ok(!mentions(r, voterNeedles), `${r.db}:${r.table} row names both an invitation and a voter`);
    // No third value (request id, idempotency key, exact time) is shared between the two sides either.
    const distinct = (list: Row[]): Set<string> => new Set(list.flatMap((r) => r.values).filter((v) => v.length >= 8).map((v) => v.toString('base64')));
    const voterValues = distinct(voterRows);
    const shared = [...distinct(inviteRows)].filter((v) => voterValues.has(v)).map((v) => Buffer.from(v, 'base64').toString());
    const hours = [String(t0), String(t0 + HOUR)];
    const electionWide = shared.filter((v) => !hours.includes(v) && v !== w.electionId);
    assert.deepEqual(electionWide, [], 'values shared between invitation rows and voter rows');
    // Each hour value covers two invitations and two voters, so it does not pick one out.
    const count = (table: string, value: string): number => all.filter((r) => r.table === table && r.values.some((v) => v.toString() === value)).length;
    for (const h of hours) { assert.equal(count('voter_invite', h), 2); assert.equal(count('voter', h), 2); }
    for (const line of w.logs) assert.ok(!(invNeedles.some((n) => line.includes(n.toString())) && voterNeedles.some((n) => line.includes(n.toString()))), line);
  } finally {
    if (stopped) w.server.stop = async () => {};
    await w.stop();
  }
});
