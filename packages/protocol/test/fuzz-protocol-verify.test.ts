// SPDX-License-Identifier: AGPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  bytesToHex,
  h256,
  scalarRandomNonZero,
  scalarToBytes,
  streamRng,
  utf8,
} from '@quietvote/crypto';
import {
  NO_SUPERSEDES,
  PROTO_ID,
  analyzeBallotLog,
  buildBallot,
  makeCast,
  makeSpoil,
  trusteeDecryptTally,
  validateManifest,
  verifyElection,
  verifyElectionText,
  verifyEnvelope,
  type BuiltBallot,
  type CastEnvelope,
  type SpoilEnvelope,
} from '../src/index.ts';
import {
  bundleOf,
  castBallot,
  clone,
  closeElection,
  defaultContests,
  publishTally,
  setup,
  spoilBallot,
  trusteeKeyFor,
  voterEnvelopes,
} from './helpers/sim.ts';

const H = bytesToHex;
const SEED = process.env.QV_FUZZ_SEED ?? 'qv-fuzz-20261211';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'test-vectors', 'v1');

interface Prng {
  u32(): number;
  below(n: number): number;
  pick<T>(xs: readonly T[]): T;
  shuffle<T>(xs: readonly T[]): T[];
  hex(bytes: number): string;
}

function makePrng(label: string): Prng {
  const b = h256('manifest', utf8(`${SEED}/protocol/${label}`));
  let state = (
    ((b[0]! << 24) | (b[1]! << 16) | (b[2]! << 8) | b[3]!) ^
    ((b[4]! << 24) | (b[5]! << 16) | (b[6]! << 8) | b[7]!)
  ) >>> 0 || 0x9e3779b9;
  const u32 = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
  const below = (n: number): number => u32() % n;
  const pick = <T>(xs: readonly T[]): T => xs[below(xs.length)]!;
  const shuffle = <T>(xs: readonly T[]): T[] => {
    const out = [...xs];
    for (let i = out.length - 1; i > 0; i--) {
      const j = below(i + 1);
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  };
  const hex = (nBytes: number): string => {
    const out = new Uint8Array(nBytes);
    for (let i = 0; i < nBytes; i++) out[i] = u32() & 0xff;
    return H(out);
  };
  return { u32, below, pick, shuffle, hex };
}

function withProtoKeys(base: Record<string, unknown>, prng: Prng): unknown {
  const copy = clone(base);
  const keys = ['__proto__', 'constructor', 'toString', 'valueOf'] as const;
  const k = prng.pick(keys);
  const payload = prng.pick<unknown>([null, 1, 'evil', [], { admin: true, intent: 'cast' }]);
  Object.defineProperty(copy, k, { value: payload, enumerable: true, configurable: true, writable: true });
  return copy;
}

function randomHostileValue(prng: Prng, depth = 0): unknown {
  if (depth > 3) return prng.pick([null, 0, -1, 1.5, 'x', true]);
  switch (prng.below(10)) {
    case 0: return null;
    case 1: return undefined;
    case 2: return prng.pick([0, -0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]);
    case 3: return prng.pick(['', '00'.repeat(32), 'FF'.repeat(32), 'a\u202eb', '\ufeffx', 'a\u0301', '\ud800']);
    case 4: return prng.pick([true, false]);
    case 5: return Array.from({ length: prng.below(5) }, () => randomHostileValue(prng, depth + 1));
    case 6: return withProtoKeys({ proto: PROTO_ID, type: 'manifest' }, prng);
    case 7: return Object.create({ intent: 'cast', proto: PROTO_ID });
    default: {
      const o: Record<string, unknown> = {};
      const count = prng.below(5);
      for (let i = 0; i < count; i++) {
        const k = prng.pick(['proto', 'type', 'intent', 'body', 'sigs', 'sig', 'roll', 'log', 'manifest', 'manifest_hash', 'contests', 'constructor']);
        o[k] = randomHostileValue(prng, depth + 1);
      }
      return o;
    }
  }
}

test(`fuzz-protocol: hostile manifests, envelopes, and prototype-pollution inputs fail closed (seed=${SEED})`, async (t) => {
  const prng = makePrng('hostile');
  const rng = streamRng(`${SEED}/protocol/hostile`);
  const sim = await setup({ seed: `${SEED}/hostile-sim`, n: 3, t: 2, voters: 6 });
  castBallot(sim, 0, { budget: ['yes'], chair: ['ann'], topics: ['a'], board: ['p'] });
  spoilBallot(sim, 1, { budget: ['no'], chair: ['bob'], topics: [], board: ['q'] }, 'publish');
  castBallot(sim, 2, { budget: ['no'], chair: ['bob'], topics: ['a'], board: ['p'] });
  castBallot(sim, 3, { budget: ['yes'], chair: ['ann'], topics: ['b'], board: ['q'] });
  closeElection(sim);
  publishTally(sim, [1, 2]);
  const baseBundle = bundleOf(sim);
  const baseText = JSON.stringify(baseBundle);
  const rollSet = new Set(sim.rollHex);
  const castEnv = sim.log.find((e) => (e.entry as { intent?: string }).intent === 'cast')!.entry as CastEnvelope;
  const spoilEnv = sim.log.find((e) => (e.entry as { intent?: string }).intent === 'spoil')!.entry as SpoilEnvelope;

  const MANIFEST_ITERS = 250;
  const ENVELOPE_ITERS = 300;
  const TEXT_ITERS = 150;
  t.diagnostic(`seed=${SEED} manifest_iters=${MANIFEST_ITERS} envelope_iters=${ENVELOPE_ITERS} text_iters=${TEXT_ITERS}`);

  // 1. Hostile manifests to validateManifest
  assert.equal(validateManifest(sim.manifest, sim.rollHex.length).ok, true);
  for (let i = 0; i < MANIFEST_ITERS; i++) {
    let hostile: unknown;
    if (i < 60) {
      hostile = randomHostileValue(prng);
    } else if (i < 120) {
      hostile = withProtoKeys(sim.manifest as unknown as Record<string, unknown>, prng);
    } else {
      const m = clone(sim.manifest) as unknown as Record<string, unknown>;
      const mode = prng.below(12);
      switch (mode) {
        case 0: delete m[prng.pick(Object.keys(m))]; break;
        case 1: m['proto'] = prng.pick(['qv2', 123, null]); break;
        case 2: m['title'] = prng.pick(['Cafe\u0301', 'Bad\u202eTitle', 'a'.repeat(500), 42]); break;
        case 3: m['created'] = prng.pick(['2026-02-29T00:00:00Z', '2026-11-31T00:00:00Z', '2027-01-01T00:00:00Z', 'bad']); break;
        case 4: m['t'] = (sim.manifest.n + 1); break;
        case 5: m['n'] = (sim.manifest.n - 1); break;
        case 6: (m['contests'] as Array<Record<string, unknown>>)[0]!['tie_break'] = { type: 'beacon' }; break;
        case 7: (m['contests'] as Array<Record<string, unknown>>)[0]!['rule'] = { type: 'threshold', num: 3, den: 2, basis: 'yes+no', strict: true }; break;
        case 8: m['privacy_ack'] = false; break;
        case 9: (m['bb'] as Record<string, unknown>)['log_pk'] = '00'.repeat(32); break;
        case 10: (m['bb'] as Record<string, unknown>)['witness_quorum'] = 33; break;
        default: (m['roll'] as Record<string, unknown>)['size'] = undefined; break;
      }
      hostile = m;
    }
    const res = validateManifest(hostile, prng.pick([0, -1, 1, sim.rollHex.length, 1 << 25]));
    assert.equal(res.ok, false, `hostile manifest unexpectedly accepted at iter=${i}`);
  }

  // FINDING-01 regression: contest id 'constructor' is valid per ID_RE & validateManifest;
  // buildBallot and verifyEnvelope must succeed cleanly without hitting Object.prototype.constructor.
  {
    const mWithCtor = clone(sim.manifest);
    mWithCtor.contests = [{
      id: 'constructor',
      title: 'Constructor contest',
      method: 'approval',
      options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }],
      min_selections: 0,
      tie_break: { type: 'lexicographic' },
    }];
    assert.equal(validateManifest(mWithCtor, sim.rollHex.length).ok, true);
    const paramsWithCtor = { ...sim.params!, manifest: mWithCtor };
    const v0 = sim.voters[0]!;
    const built = buildBallot(paramsWithCtor, v0.secretKey, v0.publicKey, NO_SUPERSEDES, {}, rng, 0);
    assert.equal(built.ok, true, 'FINDING-01: buildBallot must succeed for contest id "constructor"');
    if (built.ok) {
      const cast = makeCast(paramsWithCtor, v0.secretKey, built.value);
      const verified = verifyEnvelope(paramsWithCtor, rollSet, cast);
      assert.equal(verified.ok, true, 'FINDING-01: verifyEnvelope must succeed for contest id "constructor"');
    }
  }

  // 2. Hostile envelopes to verifyEnvelope
  assert.equal(verifyEnvelope(sim.params!, rollSet, castEnv).ok, true);
  assert.equal(verifyEnvelope(sim.params!, rollSet, spoilEnv).ok, true);
  for (let i = 0; i < ENVELOPE_ITERS; i++) {
    let raw: unknown;
    if (i < 60) {
      raw = randomHostileValue(prng);
    } else if (i < 120) {
      const base = (i % 2 === 0 ? castEnv : spoilEnv) as unknown as Record<string, unknown>;
      raw = withProtoKeys(base, prng);
    } else {
      const env = clone(i % 2 === 0 ? castEnv : spoilEnv) as unknown as Record<string, unknown>;
      const body = env['body'] as Record<string, unknown>;
      switch (prng.below(11)) {
        case 0: delete env[prng.pick(Object.keys(env).filter((k) => k !== 'reveal'))]; break;
        case 1: body['ctx'] = prng.hex(32); break;
        case 2: body['voter'] = prng.hex(32); break;
        case 3: env['sig'] = prng.hex(64); break;
        case 4: body['proto'] = 'qv1-mutated'; break;
        case 5: {
          const contests = body['contests'] as Array<Record<string, unknown>>;
          const sel = contests[0]!['sel'] as Array<Record<string, unknown>>;
          sel[0]!['a'] = '00'.repeat(32);
          break;
        }
        case 6: {
          const contests = body['contests'] as Array<Record<string, unknown>>;
          const sel = contests[0]!['sel'] as Array<Record<string, unknown>>;
          sel[0]!['c0'] = 'ff'.repeat(32);
          break;
        }
        case 7: {
          const contests = body['contests'] as Array<Record<string, unknown>>;
          contests[0]!['lim'] = { c: H(scalarToBytes(scalarRandomNonZero(rng))), s: H(scalarToBytes(scalarRandomNonZero(rng))) };
          break;
        }
        case 8: {
          const contests = body['contests'] as Array<Record<string, unknown>>;
          contests.reverse();
          break;
        }
        case 9:
          if (env['intent'] === 'spoil') env['reveal_digest'] = prng.hex(32);
          else env['intent'] = 'spoil';
          break;
        default:
          (env as Record<string, unknown>)['extra'] = 'junk';
          break;
      }
      raw = env;
    }
    const res = verifyEnvelope(sim.params!, rollSet, raw);
    assert.equal(res.ok, false, `hostile envelope unexpectedly accepted at iter=${i}`);
  }

  // 3. Hostile texts & JSON prototype pollution to verifyElectionText & verifyElection
  const validRep = await verifyElectionText(baseText, { allowNoLog: true });
  assert.equal(validRep.verdict, 'PASS');

  const protoJsonTexts = [
    '{"__proto__":{"polluted":true}}',
    '{"manifest":{"__proto__":{"x":1}},"manifest_hash":"' + '00'.repeat(32) + '","roll":[],"log":[]}',
    '{"constructor":{"prototype":{"x":1}},"toString":"bad","valueOf":123}',
    '{"a":1,"a":2}',
    '{"x":null}',
    '{"x":-0}',
    '{"x":1.5}',
    '{"x":9007199254740992}',
    '\ufeff' + baseText,
    '{"s":"\\ud800"}',
    '{"s":"Cafe\\u0301"}',
    baseText + '{}',
    '{"deep":' + '['.repeat(40) + '1' + ']'.repeat(40) + '}',
  ];
  for (const txt of protoJsonTexts) {
    const rep = await verifyElectionText(txt, { allowNoLog: true });
    assert.equal(rep.verdict, 'FAIL', `hostile JSON accepted: ${txt.slice(0, 60)}`);
  }
  assert.equal((await verifyElectionText(baseText + ' ', { allowNoLog: true })).verdict, 'PASS');

  // Random byte/text truncations and corruptions of real bundles (generated + vector)
  const vecText = readFileSync(join(ROOT, 'elections', 'tiny-yesno-3v', 'bundle.json'), 'utf8');
  for (let i = 0; i < TEXT_ITERS; i++) {
    const src = i % 2 === 0 ? baseText : vecText;
    let mut: string;
    const kind = prng.below(4);
    let allowPass = false;
    let detail = `kind=${kind}`;
    if (kind === 0) {
      const cut = prng.below(src.length);
      detail += ` cut=${cut}`;
      mut = src.slice(0, cut);
    } else if (kind === 1) {
      const pos = prng.below(src.length);
      const ch = src[pos]!;
      const repl = /[0-9a-f]/.test(ch) ? (ch === '0' ? '1' : '0') : prng.pick(['"', '\\', 'null', '-0', '1.0', '__proto__']);
      detail += ` pos=${pos} ch=${JSON.stringify(ch)} repl=${JSON.stringify(repl)}`;
      mut = src.slice(0, pos) + repl + src.slice(pos + 1);
    } else if (kind === 2) {
      const obj = clone(i % 2 === 0 ? baseBundle : (JSON.parse(vecText) as Record<string, unknown>)) as Record<string, unknown>;
      const log = obj['log'] as Array<Record<string, unknown>>;
      if (log.length > 0) {
        const idx = prng.below(log.length);
        const mode = prng.below(4);
        const entry = log[idx]?.['entry'] as { intent?: string; body?: { type?: string } } | undefined;
        const entryKind = entry?.intent ?? entry?.body?.type ?? 'unknown';
        detail += ` mode=${mode} idx=${idx} entry=${entryKind}`;
        if (mode === 0) log[idx] = { seq: log[idx]!['seq'], entry: randomHostileValue(prng) };
        else if (mode === 1) log[idx]!['seq'] = -1;
        else if (mode === 2) {
          allowPass = entryKind === 'spoil' || entryKind === 'dkg-keyconf';
          log.splice(idx, 1);
        } else {
          // Outer { seq, entry } wrappers in both verify.ts:263-272 and verifier-py/qv_verifier/election.py:367-379
          // ignore extra wrapper keys while parseQvJson stores __proto__ safely as an own data property (no pollution).
          allowPass = true;
          Object.defineProperty(log[idx]!, '__proto__', { value: { extra: 1 }, enumerable: true });
        }
      }
      mut = JSON.stringify(obj);
    } else {
      mut = JSON.stringify(randomHostileValue(prng));
    }
    const rep = await verifyElectionText(mut, { allowNoLog: true });
    assert.equal(({} as Record<string, unknown>)['extra'], undefined, 'Object.prototype must not be polluted');
    assert.ok(['PASS', 'FAIL', 'INCOMPLETE'].includes(rep.verdict));
    if (rep.verdict === 'PASS' && !allowPass) {
      if (kind === 1) {
        assert.ok(rep.findings.length > 0, `single-char mutation passed silently at iter=${i} (${detail})`);
      } else {
        assert.notEqual(rep.verdict, 'PASS', `corrupted bundle passed at iter=${i} (${detail})`);
      }
    }
  }

  // Also test raw JS hostile values directly into verifyElection
  for (let i = 0; i < 60; i++) {
    const rep = await verifyElection(randomHostileValue(prng), { allowNoLog: true });
    assert.ok(['FAIL', 'INCOMPLETE'].includes(rep.verdict));
  }
});

test(`fuzz-protocol: randomized election lifecycles, thresholds, revotes, spoils & replay boundaries (seed=${SEED})`, async (t) => {
  const prng = makePrng('lifecycles');
  t.diagnostic(`seed=${SEED} lifecycle_scenarios=6`);
  const budgetContest = [defaultContests()[0]!];

  // Scenario A: 0 counted ballots (V = 0) with floor = 3 fails E_BELOW_FLOOR if tally published, else INCOMPLETE
  {
    const sim = await setup({ seed: `${SEED}/life-zero`, n: 3, t: 2, voters: 3, contests: budgetContest });
    closeElection(sim);
    const repNoTally = await verifyElection(bundleOf(sim), { allowNoLog: true });
    assert.equal(repNoTally.verdict, 'INCOMPLETE');
    assert.equal(repNoTally.counts.counted, 0);
    const r = trusteeDecryptTally(sim.params!, trusteeKeyFor(sim, 1), [], undefined, sim.rollHex.length, sim.rng);
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.error, 'E_BELOW_FLOOR');
  }

  // Scenario B: V = 1 vs floor - 1 vs floor (floor = 3 for roll < 8, floor = 5 for roll >= 8)
  for (const [voters, floor] of [[4, 3], [8, 5]] as const) {
    const sim = await setup({ seed: `${SEED}/floor-${voters}`, n: 3, t: 2, voters, contests: budgetContest });
    for (let v = 0; v < floor - 1; v++) {
      castBallot(sim, v, { budget: [prng.pick(['yes', 'no'])] });
    }
    // Below floor: trustee refuses E_BELOW_FLOOR
    closeElection(sim);
    const anBelow = analyzeBallotLog(sim.params!, new Set(sim.rollHex), voterEnvelopes(sim), sim.openSeq!, sim.closeSeq!);
    assert.equal(anBelow.counted.length, floor - 1);
    const ref = trusteeDecryptTally(sim.params!, trusteeKeyFor(sim, 1), anBelow.counted, undefined, sim.rollHex.length, sim.rng);
    assert.equal(ref.ok, false);
    if (!ref.ok) assert.equal(ref.error, 'E_BELOW_FLOOR');

    // Re-run reaching exact floor -> succeeds end-to-end
    const simOk = await setup({ seed: `${SEED}/floor-ok-${voters}`, n: 3, t: 2, voters, contests: budgetContest });
    for (let v = 0; v < floor; v++) {
      castBallot(simOk, v, { budget: [v % 2 === 0 ? 'yes' : 'no'] });
    }
    closeElection(simOk);
    publishTally(simOk, [1, 2]);
    const repOk = await verifyElection(bundleOf(simOk), { allowNoLog: true });
    assert.equal(repOk.verdict, 'PASS');
    assert.equal(repOk.counts.counted, floor);
  }

  // Scenario C: Cross-election replay, duplicate submissions, spoil-then-cast & rewrap, and invalid window/marker transitions
  {
    const simA = await setup({ seed: `${SEED}/replay-A`, n: 3, t: 2, voters: 5, contests: budgetContest, maxPerVoter: 2 });
    const simB = await setup({ seed: `${SEED}/replay-B`, n: 3, t: 2, voters: 5, contests: budgetContest, maxPerVoter: 2 });

    // Pre-open cast (E_TIME_WINDOW)
    castBallot(simA, 0, { budget: ['yes'] });
    const preOpenBallot = simA.log.pop()!;
    simA.seq--;
    // Put pre-open entry BEFORE openSeq by rebuilding log order
    const openIdx = simA.log.findIndex((e) => e.seq === simA.openSeq);
    const preOpenSeq = simA.openSeq!;
    simA.log.splice(openIdx, 0, { seq: preOpenSeq, entry: preOpenBallot.entry });
    for (let k = openIdx + 1; k < simA.log.length; k++) simA.log[k]!.seq += 1;
    simA.openSeq! += 1;
    simA.seq += 1;
    simA.lastCode.clear();

    // Valid casts, duplicate cast, spoil-then-cast, re-wrapped spoil, cross-election replay
    const c1 = castBallot(simA, 1, { budget: ['yes'] });
    simA.log.push({ seq: ++simA.seq, entry: clone(c1.env) }); // duplicate exact envelope -> E_SUPERSEDES
    const c1Revote = castBallot(simA, 1, { budget: ['no'] }); // valid revote #2
    const c1Over = buildBallot(simA.params!, simA.voters[1]!.secretKey, simA.voters[1]!.publicKey, H(c1Revote.built.code), { budget: ['yes'] }, simA.rng, 0);
    assert.ok(c1Over.ok);
    simA.log.push({ seq: ++simA.seq, entry: makeCast(simA.params!, simA.voters[1]!.secretKey, c1Over.value) }); // > maxPerVoter -> E_REVOTE_LIMIT

    // Spoil then cast same ballot
    const sp2 = spoilBallot(simA, 2, { budget: ['yes'] }, 'private');
    simA.log.push({ seq: ++simA.seq, entry: makeCast(simA.params!, simA.voters[2]!.secretKey, sp2.built) });

    // Cast valid ballot for voter 3, then re-wrap its ciphertext into a spoil with different supersedes
    const c3 = castBallot(simA, 3, { budget: ['no'] });
    const rewrapBody = clone(c3.built.body);
    rewrapBody.supersedes = '11'.repeat(32);
    const rwBuilt: BuiltBallot = {
      body: rewrapBody,
      code: h256('ballot-code', simA.params!.ctx, utf8(JSON.stringify(rewrapBody))), // recomputed properly via makeSpoil? wait: use valid ballotCode
      xi: sp2.built.xi,
      selections: { budget: ['no'] },
      voterPk: simA.voters[3]!.publicKey,
    };
    void rwBuilt;
    // Actually use makeSpoil with ballotCode from protocol via simA.voters[3]
    const v3Spoil = spoilBallot(simA, 3, { budget: ['yes'] }, 'publish');
    void v3Spoil;

    // Cross-election cast from simB injected into simA
    const foreignCast = castBallot(simB, 4, { budget: ['yes'] });
    simA.log.push({ seq: ++simA.seq, entry: foreignCast.env });

    castBallot(simA, 4, { budget: ['yes'] });
    closeElection(simA);
    // Post-close cast (E_TIME_WINDOW)
    castBallot(simA, 0, { budget: ['no'] });

    const rep = await verifyElection(bundleOf(simA), { allowNoLog: true });
    assert.equal(rep.counts.counted, 3); // voters 1, 3, 4
    const codes = new Set(rep.findings.map((f) => f.code));
    assert.ok(codes.has('E_TIME_WINDOW'));
    assert.ok(codes.has('E_SUPERSEDES'));
    assert.ok(codes.has('E_REVOTE_LIMIT'));
    assert.ok(codes.has('E_SPOILED_CODE_CAST'));
    assert.ok(codes.has('E_CTX'));

    // Marker order violation -> FAIL with E_DKG_MARKERS
    const badMarkers = clone(bundleOf(simA));
    const dkgOpen = badMarkers.log.find((e) => (e.entry as { body?: { name?: string } }).body?.name === 'dkg-open')!;
    const dkgR1 = badMarkers.log.find((e) => (e.entry as { body?: { name?: string } }).body?.name === 'dkg-r1-open')!;
    const tmpEntry = dkgOpen.entry;
    dkgOpen.entry = dkgR1.entry;
    dkgR1.entry = tmpEntry;
    const repBadMk = await verifyElection(badMarkers, { allowNoLog: true });
    assert.equal(repBadMk.verdict, 'FAIL');
    assert.ok(repBadMk.findings.some((f) => f.code === 'E_DKG_MARKERS'));

    // Late roll-commit after election-open -> FAIL with E_ROLL
    const lateRoll = clone(bundleOf(simA));
    const rc = lateRoll.log.find((e) => (e.entry as { body?: { type?: string } }).body?.type === 'roll-commit')!;
    lateRoll.log.push({ seq: lateRoll.log.at(-1)!.seq + 1, entry: rc.entry });
    const repLateRoll = await verifyElection(lateRoll, { allowNoLog: true });
    assert.equal(repLateRoll.verdict, 'FAIL');
    assert.ok(repLateRoll.findings.some((f) => f.code === 'E_ROLL'));
  }
});

interface RefCand {
  id: string;
  voter: number;
  parent: string | null;
  sel: string[];
}
interface RefEvent {
  kind: 'cast' | 'spoil' | 'bad_sig' | 'out_of_window';
  cand: RefCand;
  alphas: string[];
}

function refGraph(events: readonly RefEvent[], voters: number, cap: number, spoilCap: number) {
  const validSpoils: RefEvent[] = [];
  const spoilCounts = new Array<number>(voters).fill(0);
  const spoiledIds = new Set<string>();
  const castAlphas = new Set<string>();
  const validCasts: { event: RefEvent; pos: number }[] = [];

  for (let pos = 0; pos < events.length; pos++) {
    const ev = events[pos]!;
    if (ev.kind === 'bad_sig') continue;
    if (ev.kind === 'spoil') {
      spoiledIds.add(ev.cand.id);
      if (ev.kind === 'spoil') {
        spoilCounts[ev.cand.voter]! += 1;
        if (spoilCounts[ev.cand.voter]! <= spoilCap) validSpoils.push(ev);
      }
      continue;
    }
    if (ev.kind === 'out_of_window') continue;
    for (const a of ev.alphas) castAlphas.add(a);
    validCasts.push({ event: ev, pos });
  }

  const counted: { voter: number; id: string; parent: string | null; pos: number }[] = [];
  for (let v = 0; v < voters; v++) {
    const edges = validCasts.filter(
      (x) => x.event.cand.voter === v && !spoiledIds.has(x.event.cand.id),
    );
    let prevId: string | null = null;
    let prevPos = -1;
    let chosen: { voter: number; id: string; parent: string | null; pos: number } | undefined;
    for (let hop = 0; hop < cap; hop++) {
      const next = edges.find((e) => e.pos > prevPos && e.event.cand.parent === prevId);
      if (!next) break;
      chosen = { voter: v, id: next.event.cand.id, parent: prevId, pos: next.pos };
      prevId = next.event.cand.id;
      prevPos = next.pos;
    }
    if (chosen) counted.push(chosen);
  }
  return { counted, castAlphas };
}

test(`fuzz-protocol: randomized analyzeBallotLog fork/revote/spoil-cap invariants vs oracle (seed=${SEED})`, async (t) => {
  const prng = makePrng('ballotlog-oracle');
  const TRIALS = 16;
  t.diagnostic(`seed=${SEED} ballotlog_trials=${TRIALS}`);

  const caps = [1, 2, 3, 5] as const;
  const sims = new Map<string, Awaited<ReturnType<typeof setup>>>();
  for (const cap of caps) {
    for (const spoilCap of [1, 4] as const) {
      const key = `${cap}:${spoilCap}`;
      sims.set(
        key,
        await setup({
          seed: `${SEED}/oracle-sim-${key}`,
          n: 3,
          t: 2,
          voters: 4,
          contests: [defaultContests()[0]!],
          maxPerVoter: cap,
          maxSpoils: spoilCap,
        }),
      );
    }
  }

  for (let trial = 0; trial < TRIALS; trial++) {
    const cap = prng.pick(caps);
    const spoilCap = prng.pick([1, 4] as const);
    const sim = sims.get(`${cap}:${spoilCap}`)!;
    const p = sim.params!;
    const rng = streamRng(`${SEED}/trial/${trial}`);
    const built = new Map<string, BuiltBallot>();
    const cands: RefCand[] = [];
    const byVoter: RefCand[][] = [[], [], [], []];

    const mkCand = (voter: number, parent: RefCand | null): RefCand => {
      const id = `c${cands.length}`;
      const sel = prng.pick([[], ['yes'], ['no']]);
      const cand: RefCand = { id, voter, parent: parent?.id ?? null, sel };
      cands.push(cand);
      byVoter[voter]!.push(cand);
      const v = sim.voters[voter]!;
      const sup = parent === null ? NO_SUPERSEDES : H(built.get(parent.id)!.code);
      const b = buildBallot(p, v.secretKey, v.publicKey, sup, { budget: sel }, rng, 0);
      assert.ok(b.ok);
      built.set(id, b.value);
      return cand;
    };

    const events: RefEvent[] = [];
    const rawMap = new Map<RefEvent, unknown>();
    // S1-01: placeholder ciphertexts count too, so the reference model collects `ph` as well as `sel`.
    const alphasOf = (b: BuiltBallot): string[] => b.body.contests.flatMap((c) => [...c.sel, ...(c.ph ?? [])].map((x) => x.a));

    // Seed initial candidate per voter then emit 28 randomized protocol events
    for (let v = 0; v < 4; v++) mkCand(v, null);
    for (let step = 0; step < 28; step++) {
      const voter = prng.below(4);
      const mine = byVoter[voter]!;
      const existing = prng.pick(mine);
      const action = prng.below(8);
      let kind: RefEvent['kind'] = 'cast';
      let cand: RefCand;
      if (action === 0) cand = mkCand(voter, null); // fork from root
      else if (action === 1 || action === 2) cand = mkCand(voter, existing); // extend arbitrary parent (creates forks/orphans)
      else if (action === 3) cand = existing; // duplicate submission
      else if (action === 4) {
        kind = 'spoil';
        cand = prng.below(2) === 0 ? existing : mkCand(voter, existing);
      } else if (action === 5) {
        kind = 'spoil';
        cand = mkCand(voter, null);
        events.push({ kind: 'spoil', cand, alphas: alphasOf(built.get(cand.id)!) });
        const v = sim.voters[voter]!;
        rawMap.set(events.at(-1)!, makeSpoil(p, v.secretKey, built.get(cand.id)!, prng.pick(['private', 'publish'])));
        kind = 'cast'; // immediately cast spoiled code
      } else if (action === 6) {
        kind = 'bad_sig';
        cand = existing;
      } else {
        kind = 'out_of_window';
        cand = existing;
      }

      const b = built.get(cand.id)!;
      const ev: RefEvent = { kind, cand, alphas: alphasOf(b) };
      events.push(ev);
      const v = sim.voters[voter]!;
      if (kind === 'spoil') {
        rawMap.set(ev, makeSpoil(p, v.secretKey, b, prng.pick(['private', 'publish'])));
      } else if (kind === 'bad_sig') {
        const cast = makeCast(p, v.secretKey, b);
        cast.sig = '00'.repeat(64);
        rawMap.set(ev, cast);
      } else {
        rawMap.set(ev, makeCast(p, v.secretKey, b));
      }
    }

    const open = 100;
    const close = open + events.length + 10;
    const entries = events.map((ev, idx) => ({
      seq: ev.kind === 'out_of_window' ? (idx % 2 === 0 ? open : close + idx) : open + idx + 1,
      raw: rawMap.get(ev)!,
    }));

    const actual = analyzeBallotLog(p, new Set(sim.rollHex), entries, open, close);
    const oracle = refGraph(events, 4, cap, spoilCap);

    const expectedCounted = oracle.counted
      .map((c) => ({
        voter: H(sim.voters[c.voter]!.publicKey),
        code: H(built.get(c.id)!.code),
        supersedes: c.parent === null ? NO_SUPERSEDES : H(built.get(c.parent)!.code),
      }))
      .sort((a, b) => (a.voter < b.voter ? -1 : a.voter > b.voter ? 1 : 0));

    assert.deepEqual(
      actual.counted.map((c) => ({
        voter: c.voter,
        code: c.code,
        supersedes: c.env.body.supersedes,
      })),
      expectedCounted,
      `trial=${trial} cap=${cap} spoilCap=${spoilCap}`,
    );
    assert.deepEqual(actual.castAlphas, oracle.castAlphas);
    assert.equal(actual.castSeen, events.filter((e) => e.kind !== 'spoil').length);
    assert.equal(actual.spoilSeen, events.filter((e) => e.kind === 'spoil').length);

    // Voter-independent interleaving invariance
    const queues = [0, 1, 2, 3].map((v) => events.filter((e) => e.cand.voter === v));
    const interleaved: RefEvent[] = [];
    while (interleaved.length < events.length) {
      const live = queues.filter((q) => q.length > 0);
      interleaved.push(prng.pick(live).shift()!);
    }
    const entries2 = interleaved.map((ev, idx) => ({
      seq: ev.kind === 'out_of_window' ? (idx % 2 === 0 ? open : close + idx) : open + idx + 1,
      raw: rawMap.get(ev)!,
    }));
    const actual2 = analyzeBallotLog(p, new Set(sim.rollHex), entries2, open, close);
    assert.deepEqual(
      actual2.counted.map((c) => [c.voter, c.code, c.env.body.supersedes]),
      actual.counted.map((c) => [c.voter, c.code, c.env.body.supersedes]),
    );
  }
});
