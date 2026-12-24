// SPDX-License-Identifier: AGPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import { baseMul, bytesToHex, jcs, pointToBytes, streamRng } from '@quietvote/crypto';
import {
  GOVERNANCE_MAX_BYTES,
  NO_SUPERSEDES,
  PROTO_ID,
  analyzeBallotLog,
  ballotCode,
  buildBallot,
  encryptBallot,
  makeCast,
  selvecDigest,
  validateManifest,
  verifyBallotContent,
  verifyElection,
  verifyEnvelope,
  verifyGroupRulesJson,
  type ElectionBundle,
  type ManifestContest,
  type MarkerBody,
} from '../src/index.ts';
import {
  bundleOf,
  castBallot,
  clone,
  closeElection,
  defaultContests,
  multiSign,
  publishTally,
  setup,
  spoilBallot,
} from './helpers/sim.ts';
import { governanceFixtures } from './governance-fixtures.ts';

const H = bytesToHex;

async function makeBaselineBundle() {
  const contests = [defaultContests()[0]!];
  const sim = await setup({ seed: 'proto-hardening-base', n: 3, t: 2, voters: 5, contests });
  castBallot(sim, 0, { budget: ['yes'] });
  castBallot(sim, 1, { budget: ['no'] });
  castBallot(sim, 2, { budget: ['yes'] });
  spoilBallot(sim, 3, { budget: ['no'] }, 'publish');
  closeElection(sim);
  publishTally(sim, [1, 2]);
  return { sim, bundle: clone(bundleOf(sim)) };
}

test('1a: contest id "constructor" succeeds in selvecDigest, encryptBallot, buildBallot, verifyEnvelope, and normalise (trustee spoil)', async () => {
  const ctorContest: ManifestContest = {
    id: 'constructor',
    title: 'Constructor contest',
    method: 'approval',
    options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }],
    min_selections: 0,
    tie_break: { type: 'lexicographic' },
  };
  const sim = await setup({
    seed: 'proto-hardening-ctor',
    n: 3,
    t: 2,
    voters: 4,
    contests: [ctorContest],
    spoilTrustees: true,
  });
  const p = sim.params!;
  assert.equal(validateManifest(sim.manifest, sim.rollHex.length).ok, true);

  const sv = selvecDigest(p.manifest, p.ctx, {});
  assert.equal(sv.ok, true, 'selvecDigest must ignore Object.prototype.constructor');

  const v0 = sim.voters[0]!;
  const xi = new Uint8Array(64).fill(7);
  const enc = encryptBallot(p, v0.publicKey, NO_SUPERSEDES, {}, xi);
  assert.equal(enc.ok, true, 'encryptBallot must ignore Object.prototype.constructor');

  const rng = streamRng('proto-hardening-ctor-ballot');
  const built = buildBallot(p, v0.secretKey, v0.publicKey, NO_SUPERSEDES, {}, rng, 0);
  assert.equal(built.ok, true, 'buildBallot must succeed with empty selections');
  if (built.ok) {
    const cast = makeCast(p, v0.secretKey, built.value);
    assert.equal(verifyEnvelope(p, new Set(sim.rollHex), cast).ok, true);
  }

  // End-to-end with trustee-mode spoil whose published selections omit the 'constructor' key (exercises verify.ts normalise)
  castBallot(sim, 0, { constructor: ['a'] });
  castBallot(sim, 1, {});
  castBallot(sim, 2, { constructor: ['b'] });
  spoilBallot(sim, 3, {}, 'trustees');
  closeElection(sim);
  publishTally(sim, [1, 2], { spoilTrustees: true });
  const bundle = clone(bundleOf(sim));
  const tally = bundle.log.find((e) => (e.entry as { body?: { type?: string } }).body?.type === 'tally')!;
  const tb = (tally.entry as { body: { spoiled: Array<{ selections: Record<string, string[]> }> } }).body;
  assert.equal(tb.spoiled.length, 1);
  tb.spoiled[0]!.selections = {};

  const rep = await verifyElection(bundle, { allowNoLog: true });
  assert.equal(rep.verdict, 'PASS', JSON.stringify(rep.findings));
  assert.equal(rep.checks['chk.benaloh.spoiled'], 'pass');
});

test('1b: verifyBallotContent returns err Result on malformed body.voter instead of throwing QvCryptoError', async () => {
  const { sim } = await makeBaselineBundle();
  const p = sim.params!;
  const v0 = sim.voters[0]!;
  const built = buildBallot(p, v0.secretKey, v0.publicKey, NO_SUPERSEDES, { budget: ['yes'] }, streamRng('bad-voter'), 0);
  assert.ok(built.ok);

  for (const badVoter of ['not-hex', '00', '00'.repeat(33), 'AA'.repeat(32), '', undefined as unknown as string, 123 as unknown as string]) {
    const body = { ...clone(built.value.body), voter: badVoter };
    let res;
    assert.doesNotThrow(() => {
      res = verifyBallotContent(p, body);
    }, `verifyBallotContent threw for voter=${String(badVoter)}`);
    assert.equal(res!.ok, false, `verifyBallotContent unexpectedly accepted voter=${String(badVoter)}`);
  }
});

test('1c-i: outer bundle.log wrapper rejects -0 seq, arrays, inherited seq/entry, and missing own entry while tolerating extra keys', async () => {
  const { bundle } = await makeBaselineBundle();
  assert.equal((await verifyElection(bundle, { allowNoLog: true })).verdict, 'PASS');

  // -0 as first seq (when prevSeq is -1)
  {
    const b = clone(bundle);
    b.log[0] = { seq: -0, entry: b.log[0]!.entry };
    const r = await verifyElection(b, { allowNoLog: true });
    assert.equal(r.verdict, 'FAIL');
    assert.ok(r.findings.some((f) => f.code === 'E_LOG_ORDER' && f.cls === 'F'));
  }

  // Array masquerading as { seq, entry } wrapper
  {
    const b = clone(bundle);
    const arrWrapper = Object.assign([], { seq: b.log[0]!.seq, entry: b.log[0]!.entry });
    b.log[0] = arrWrapper as unknown as ElectionBundle['log'][number];
    const r = await verifyElection(b, { allowNoLog: true });
    assert.equal(r.verdict, 'FAIL');
    assert.ok(r.findings.some((f) => f.code === 'E_LOG_ORDER' && f.cls === 'F'));
  }

  // Inherited seq and entry via prototype chain
  {
    const b = clone(bundle);
    b.log[0] = Object.create(b.log[0]!) as ElectionBundle['log'][number];
    const r = await verifyElection(b, { allowNoLog: true });
    assert.equal(r.verdict, 'FAIL');
    assert.ok(r.findings.some((f) => f.code === 'E_LOG_ORDER' && f.cls === 'F'));
  }

  // Missing own 'entry' property
  {
    const b = clone(bundle);
    b.log.push({ seq: b.log.at(-1)!.seq + 1 } as unknown as ElectionBundle['log'][number]);
    const r = await verifyElection(b, { allowNoLog: true });
    assert.equal(r.verdict, 'FAIL');
    assert.ok(r.findings.some((f) => f.code === 'E_LOG_ORDER' && f.cls === 'F'));
  }

  // Control: extra own property on wrapper remains tolerated (matches fuzz-protocol-verify.test.ts:305-309)
  {
    const b = clone(bundle);
    b.log[0] = { ...b.log[0]!, extra: 1 } as unknown as ElectionBundle['log'][number];
    const r = await verifyElection(b, { allowNoLog: true });
    assert.equal(r.verdict, 'PASS');
  }
});

test('1c-ii: inherited prototype intent does not classify a non-voter entry as a voter envelope', async () => {
  const { bundle } = await makeBaselineBundle();
  const baseRep = await verifyElection(bundle, { allowNoLog: true });
  assert.equal(baseRep.verdict, 'PASS');

  const b = clone(bundle);
  b.log.push({ seq: b.log.at(-1)!.seq + 1, entry: Object.create({ intent: 'cast' }) });
  const r = await verifyElection(b, { allowNoLog: true });
  assert.equal(r.counts.cast, baseRep.counts.cast, 'inherited intent must not be routed to voterEntries');
  assert.equal(r.checks['chk.ballots.valid'], 'pass');
  assert.equal(r.checks['chk.encoding.canonical'], 'fail');
  assert.ok(r.findings.some((f) => f.code === 'E_SCHEMA' && f.detail === 'unrecognised entry'));
});

test('1c-iii: missing or non-string body.proto reports E_SCHEMA rather than E_VERSION', async () => {
  const { bundle } = await makeBaselineBundle();

  // Missing proto on non-tally record
  {
    const b = clone(bundle);
    const seq = b.log.at(-1)!.seq + 1;
    b.log.push({ seq, entry: { body: { type: 'marker', name: 'dkg-open' }, sigs: [] } });
    const r = await verifyElection(b, { allowNoLog: true });
    const at = r.findings.filter((f) => f.seq === seq);
    assert.ok(at.some((f) => f.code === 'E_SCHEMA'), JSON.stringify(at));
    assert.ok(!at.some((f) => f.code === 'E_VERSION'), JSON.stringify(at));
    assert.equal(r.checks['chk.encoding.canonical'], 'fail');
  }

  // Non-string proto on non-tally record
  {
    const b = clone(bundle);
    const seq = b.log.at(-1)!.seq + 1;
    b.log.push({ seq, entry: { body: { proto: 123, type: 'mystery' } } });
    const r = await verifyElection(b, { allowNoLog: true });
    const at = r.findings.filter((f) => f.seq === seq);
    assert.ok(at.some((f) => f.code === 'E_SCHEMA'), JSON.stringify(at));
    assert.ok(!at.some((f) => f.code === 'E_VERSION'), JSON.stringify(at));
  }

  // Missing proto on tally record is fatal E_SCHEMA
  {
    const b = clone(bundle);
    const tallyEntry = b.log.find((e) => (e.entry as { body?: { type?: string } }).body?.type === 'tally')!;
    delete (tallyEntry.entry as { body: { proto?: unknown } }).body.proto;
    const r = await verifyElection(b, { allowNoLog: true });
    assert.equal(r.verdict, 'FAIL');
    assert.ok(r.findings.some((f) => f.seq === tallyEntry.seq && f.code === 'E_SCHEMA' && f.cls === 'F'), JSON.stringify(r.findings));
    assert.ok(!r.findings.some((f) => f.seq === tallyEntry.seq && f.code === 'E_VERSION'));
  }

  // Control: unknown string proto still reports E_VERSION
  {
    const b = clone(bundle);
    const seq = b.log.at(-1)!.seq + 1;
    b.log.push({ seq, entry: { body: { proto: 'qv2-future', type: 'marker', name: 'dkg-open' }, sigs: [] } });
    const r = await verifyElection(b, { allowNoLog: true });
    const at = r.findings.filter((f) => f.seq === seq);
    assert.ok(at.some((f) => f.code === 'E_VERSION'), JSON.stringify(at));
  }
});

test('1c-iv: dkg-final verifies K even when qmask is omitted, and non-dkg-final markers forbid qmask/K', async () => {
  const { sim, bundle } = await makeBaselineBundle();

  // dkg-final with mismatched K and omitted qmask must fail chk.keys.trustees with E_DKG_FINAL
  {
    const b = clone(bundle);
    const finIdx = b.log.findIndex((e) => (e.entry as { body?: { name?: string } }).body?.name === 'dkg-final');
    const badK = H(pointToBytes(baseMul(1n)));
    assert.notEqual(badK, H(pointToBytes(sim.outcome!.K)));
    const finBody: MarkerBody = { proto: PROTO_ID, type: 'marker', name: 'dkg-final', K: badK };
    b.log[finIdx]!.entry = multiSign(sim, sim.mh, finBody);
    const r = await verifyElection(b, { allowNoLog: true });
    assert.equal(r.checks['chk.keys.trustees'], 'fail');
    assert.ok(r.findings.some((f) => f.code === 'E_DKG_FINAL'), JSON.stringify(r.findings));
  }

  // non-dkg-final DKG marker carrying qmask or K must be rejected with E_SCHEMA
  for (const extra of [{ qmask: sim.outcome!.qmask }, { K: H(pointToBytes(sim.outcome!.K)) }]) {
    const b = clone(bundle);
    const openDkgIdx = b.log.findIndex((e) => (e.entry as { body?: { name?: string } }).body?.name === 'dkg-open');
    const badMarker: MarkerBody = { proto: PROTO_ID, type: 'marker', name: 'dkg-open', ...extra };
    b.log[openDkgIdx]!.entry = multiSign(sim, sim.mh, badMarker);
    const r = await verifyElection(b, { allowNoLog: true });
    assert.equal(r.checks['chk.encoding.canonical'], 'fail');
    assert.ok(
      r.findings.some((f) => f.seq === b.log[openDkgIdx]!.seq && f.code === 'E_SCHEMA'),
      JSON.stringify(r.findings),
    );
  }

  // election-close marker carrying K must also be rejected with E_SCHEMA
  {
    const b = clone(bundle);
    const closeIdx = b.log.findIndex((e) => (e.entry as { body?: { name?: string } }).body?.name === 'election-close');
    const badClose: MarkerBody = { proto: PROTO_ID, type: 'marker', name: 'election-close', K: H(pointToBytes(sim.outcome!.K)) };
    b.log[closeIdx]!.entry = multiSign(sim, sim.params!.ctx, badClose);
    const r = await verifyElection(b, { allowNoLog: true });
    assert.equal(r.checks['chk.encoding.canonical'], 'fail');
    assert.ok(
      r.findings.some((f) => f.seq === b.log[closeIdx]!.seq && f.code === 'E_SCHEMA'),
      JSON.stringify(r.findings),
    );
  }
});

test('1c-v: dkg-final < election-open < election-close violation sets chk.time.window to fail', async () => {
  const { bundle } = await makeBaselineBundle();
  const b = clone(bundle);
  const openIdx = b.log.findIndex((e) => (e.entry as { body?: { name?: string } }).body?.name === 'election-open');
  const closeIdx = b.log.findIndex((e) => (e.entry as { body?: { name?: string } }).body?.name === 'election-close');
  const tmp = b.log[openIdx]!.entry;
  b.log[openIdx]!.entry = b.log[closeIdx]!.entry;
  b.log[closeIdx]!.entry = tmp;

  const r = await verifyElection(b, { allowNoLog: true });
  assert.equal(r.verdict, 'FAIL');
  assert.equal(r.checks['chk.time.window'], 'fail');
  assert.ok(r.findings.some((f) => f.code === 'E_MARKERS'));
});

test('1c-vi: duplicate sp.code entries in tally.spoiled are rejected fail-closed', async () => {
  const { bundle } = await makeBaselineBundle();
  const b = clone(bundle);
  const tallyEntry = b.log.find((e) => (e.entry as { body?: { type?: string } }).body?.type === 'tally')!;
  const tb = (tallyEntry.entry as { body: { spoiled: unknown[] } }).body;
  assert.equal(tb.spoiled.length, 1);
  tb.spoiled.push(clone(tb.spoiled[0]));

  const r = await verifyElection(b, { allowNoLog: true });
  assert.equal(r.verdict, 'FAIL');
  assert.equal(r.checks['chk.benaloh.spoiled'], 'fail');
  assert.ok(r.findings.some((f) => f.code === 'E_SPOIL_MISMATCH' && f.cls === 'F'), JSON.stringify(r.findings));
});

test('1d: verifyGroupRulesJson passes string directly to parseQvJson so lone surrogates fail as E_RULES_SCHEMA', () => {
  const f = governanceFixtures();
  // Invalid anchor forces verifyGroupRulesExport to emit E_RULES_ANCHOR if JSON parsing succeeds.
  const badAnchorTrust = { identityKey: f.pins.identityKey, genesisRulesHash: 'not-a-hash' };

  for (const raw of ['{"a":"\ud800"}', '{"a":"\udfff"}']) {
    const rep = verifyGroupRulesJson(raw, badAnchorTrust);
    assert.equal(rep.status, 'INVALID');
    assert.equal(rep.errors[0]?.code, 'E_RULES_SCHEMA', `expected parse rejection, got ${JSON.stringify(rep.errors)}`);
    assert.equal(rep.errors[0]?.message, 'invalid governance JSON');
  }

  // Controls: valid JSON string still verifies, and oversized string still reports E_RULES_BOUND
  const validWire = new TextDecoder().decode(jcs(f.makeExport([f.genesis])));
  assert.equal(verifyGroupRulesJson(validWire, f.pins).status, 'VERIFIED');
  assert.equal(verifyGroupRulesJson(' '.repeat(GOVERNANCE_MAX_BYTES + 1), f.pins).errors[0]?.code, 'E_RULES_BOUND');
});

test('1e (characterization): cross-voter reused alpha in analyzeBallotLog (owner-gated policy unchanged)', async () => {
  // Documents current behavior without changing owner-gated verdict rules:
  // encryptBallot derives ElGamal nonce r from (xi, cid, oid) independent of voterPk, while CDS proofs
  // bind (ctx, binder(ctx, voterPk)). Two distinct voters encrypting with identical xi therefore produce
  // identical ElGamal `a` (alpha) values with distinct valid proofs and ballot codes; analyzeBallotLog
  // currently counts both casts with no findings and records the shared alpha once in castAlphas.
  const contests = [defaultContests()[0]!];
  const sim = await setup({ seed: 'proto-char-cross-alpha', n: 3, t: 2, voters: 3, contests });
  const p = sim.params!;
  const roll = new Set(sim.rollHex);
  const sharedXi = new Uint8Array(64).fill(0x42);

  const b0 = encryptBallot(p, sim.voters[0]!.publicKey, NO_SUPERSEDES, { budget: ['yes'] }, sharedXi);
  const b1 = encryptBallot(p, sim.voters[1]!.publicKey, NO_SUPERSEDES, { budget: ['yes'] }, sharedXi);
  assert.ok(b0.ok && b1.ok);

  const a0 = b0.value.contests[0]!.sel[0]!.a;
  const a1 = b1.value.contests[0]!.sel[0]!.a;
  assert.equal(a0, a1, 'precondition: distinct voters share the same ElGamal alpha');

  const env0 = makeCast(p, sim.voters[0]!.secretKey, {
    body: b0.value,
    code: ballotCode(p.ctx, b0.value),
    xi: sharedXi,
    selections: { budget: ['yes'] },
    voterPk: sim.voters[0]!.publicKey,
  });
  const env1 = makeCast(p, sim.voters[1]!.secretKey, {
    body: b1.value,
    code: ballotCode(p.ctx, b1.value),
    xi: sharedXi,
    selections: { budget: ['yes'] },
    voterPk: sim.voters[1]!.publicKey,
  });

  assert.equal(verifyEnvelope(p, roll, env0).ok, true);
  assert.equal(verifyEnvelope(p, roll, env1).ok, true);

  const an = analyzeBallotLog(p, roll, [{ seq: 11, raw: env0 }, { seq: 12, raw: env1 }], 10, 20);
  assert.equal(an.counted.length, 2);
  assert.deepEqual(an.findings, []);
  assert.equal(an.castAlphas.has(a0), true);
  assert.deepEqual(an.checkFailures, {
    ballotsValid: true,
    ballotsLatest: true,
    window: true,
    benaloh: true,
    encoding: true,
  });
});
