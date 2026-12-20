#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Reproducible protocol and offline verifier scaling benchmark (QV-M08 / Lane F).
 *
 * Usage:
 *   node scripts/bench-stress.ts [--sizes=0,1,25,100,500] [--json=out.json] [--no-python]
 *
 * Measures end-to-end deterministic protocol lifecycles across representative election sizes:
 *   - DKG (n=3, t=2)
 *   - Manifest and roll root generation
 *   - Ballot seal + ZK proof generation + signature (buildBallot + makeCast)
 *   - Ballot verification (verifyEnvelope)
 *   - Homomorphic tally accumulation (aggregate)
 *   - Threshold share decryption + Lagrange combination + BSGS discrete log recovery
 *   - TypeScript offline verification (verifyElectionText, allowNoLog: true)
 *   - Python independent verification (verifier-py/qv_verifier, allow_no_log=True)
 *
 * Note on small sizes (N=0 and N=1):
 *   The protocol enforces a minimum counted ballot privacy floor of 3 (QV-ADR-021) and requires
 *   roll.size >= 1 in manifest/roll-commit schemas. Consequently:
 *     - N=0 (empty roll, 0 ballots) exercises DKG, empty rollRoot, 0-ballot aggregation, and
 *       verifies expected rejection (FAIL: E_ROLL) in both TS and Python verifiers.
 *     - N=1 (1 voter, 1 ballot) exercises full setup, ballot seal/verify/aggregate, BSGS(1),
 *       expected E_BELOW_FLOOR refusal on trusteeDecryptTally, and expected INCOMPLETE verdict
 *       (with chk.ballots.valid = pass) in both TS and Python verifiers.
 *     - N >= 3 completes full decryption and tally verification with PASS in both verifiers.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import {
  baseMul, bytesToHex, dlogSolve, dlogTable, ed25519Keypair, pointToBytes, polyEval, sha256, streamRng, utf8,
  type Ed25519Keypair, type Point, type Scalar,
} from '@quietvote/crypto';
import {
  PROTO_ID, NO_SUPERSEDES, adjudicateDkg, aggregate, ballotCode, buildBallot, buildTally, checkDealing, dkgDeal,
  dkgFinalShare, dkgKeyconf, dkgMakeShares, dkgReceiveShare, electionOpenBody, makeCast, manifestHash, rollRoot,
  signRecord, signRecordRaw, trusteeDecryptTally, validateManifest, verifyElectionText, verifyEnvelope,
  type CountedBallot, type DealerSecret, type ElectionBundle, type ElectionParams, type LogEntry, type Manifest,
  type ManifestContest, type ParsedDealing, type Selections, type ShareSet,
} from '@quietvote/protocol';

const H = bytesToHex;
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEFAULT_SIZES = [0, 1, 25, 100, 500];

interface MemSnapshot {
  rssMb: number;
  heapUsedMb: number;
  heapTotalMb: number;
  externalMb: number;
}

interface ScaleMetrics {
  voters: number;
  countedBallots: number;
  bundleBytes: number;
  dkgMs: number;
  manifestRollMs: number;
  sealBallotsMs: number;
  sealMsPerBallot: number | null;
  sealBallotsPerSec: number | null;
  verifyBallotsMs: number;
  verifyMsPerBallot: number | null;
  verifyBallotsPerSec: number | null;
  aggregateMs: number;
  trusteeDecryptMs: number;
  combineAndBsgsMs: number;
  bsgsWorstCaseMs: number;
  bsgsWorstCaseOk: boolean;
  tsVerifyMs: number;
  tsVerifyBallotsPerSec: number | null;
  tsVerdict: string;
  tsChecksSummary: { pass: number; fail: number; notRun: number };
  pySubprocessMs: number | null;
  pyVerifyMs: number | null;
  pyVerifyBallotsPerSec: number | null;
  pyVerdict: string | null;
  pyPeakRssMb: number | null;
  verdictsAgree: boolean | null;
  resultsAgree: boolean | null;
  countsMatch: boolean;
  tallyOutcome: string;
  nodePeakRssMb: number;
  nodePeakHeapUsedMb: number;
  stageTotalMs: number;
}

interface BenchReport {
  generatedAt: string;
  machine: {
    cpu: string;
    nproc: number;
    totalMemGiB: number;
    platform: string;
    arch: string;
    node: string;
    python: string;
    loadavgStart: number[];
    loadavgEnd: number[];
  };
  config: {
    dkg: string;
    contestShape: string;
    sizes: number[];
    pythonEnabled: boolean;
  };
  results: ScaleMetrics[];
  overallPeakRssMb: number;
  overallPeakHeapUsedMb: number;
  totalWallMs: number;
}

function memNow(): MemSnapshot {
  const m = process.memoryUsage();
  const toMb = (b: number) => Math.round((b / (1024 * 1024)) * 100) / 100;
  return {
    rssMb: toMb(m.rss),
    heapUsedMb: toMb(m.heapUsed),
    heapTotalMb: toMb(m.heapTotal),
    externalMb: toMb(m.external),
  };
}

class PeakMemTracker {
  peakRssMb = 0;
  peakHeapUsedMb = 0;
  sample(): void {
    const m = memNow();
    if (m.rssMb > this.peakRssMb) this.peakRssMb = m.rssMb;
    if (m.heapUsedMb > this.peakHeapUsedMb) this.peakHeapUsedMb = m.heapUsedMb;
  }
}

function hrMs<T>(fn: () => T): { ms: number; value: T } {
  const t0 = process.hrtime.bigint();
  const value = fn();
  return { ms: Number(process.hrtime.bigint() - t0) / 1e6, value };
}

async function hrMsAsync<T>(fn: () => Promise<T>): Promise<{ ms: number; value: T }> {
  const t0 = process.hrtime.bigint();
  const value = await fn();
  return { ms: Number(process.hrtime.bigint() - t0) / 1e6, value };
}

function kp(seed: string, label: string): Ed25519Keypair {
  return ed25519Keypair(sha256(utf8(`${seed}/${label}`)));
}

function referendumContests(): ManifestContest[] {
  return [
    {
      id: 'budget',
      title: 'Adopt the budget?',
      method: 'yes-no',
      options: [
        { id: 'yes', label: 'YES' },
        { id: 'no', label: 'NO' },
      ],
      selection_limit: 1,
      min_selections: 0,
      rule: { type: 'threshold', num: 1, den: 2, basis: 'yes+no', strict: true },
      tie_break: { type: 'status-quo', option: 'no' },
    },
  ];
}

function selectionFor(i: number): Selections {
  if (i % 7 === 0) return { budget: [] }; // deterministic abstention (~14%)
  return { budget: [i % 3 === 0 ? 'no' : 'yes'] };
}

function runPythonVerify(bundleJson: string): {
  subprocessMs: number;
  verifyMs: number;
  peakRssMb: number;
  report: { verdict: string; counts: { cast: number; spoiled: number; counted: number }; results?: unknown[]; checks: Record<string, string> };
} {
  const pyCode = String.raw`
import json, resource, sys, time
sys.path.insert(0, sys.argv[1])
from qv_verifier.election import verify_bundle
bundle = json.load(sys.stdin)
t0 = time.perf_counter()
report = verify_bundle(bundle, allow_no_log=True)
dt_ms = (time.perf_counter() - t0) * 1000.0
rss_mb = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024.0
json.dump({"verify_ms": dt_ms, "peak_rss_mb": rss_mb, "report": report}, sys.stdout)
`;
  const t0 = process.hrtime.bigint();
  const res = spawnSync(process.env.QV_PYTHON ?? 'python3', ['-I', '-c', pyCode, `${ROOT}/verifier-py`], {
    input: bundleJson,
    encoding: 'utf8',
    maxBuffer: 128 * 1024 * 1024,
    timeout: 600_000,
  });
  const subprocessMs = Number(process.hrtime.bigint() - t0) / 1e6;
  if (res.error || res.status !== 0) {
    throw new Error(`Python verifier failed (status=${res.status}): ${res.error?.message ?? res.stderr}`);
  }
  const parsed = JSON.parse(res.stdout) as {
    verify_ms: number;
    peak_rss_mb: number;
    report: { verdict: string; counts: { cast: number; spoiled: number; counted: number }; results?: unknown[]; checks: Record<string, string> };
  };
  return {
    subprocessMs,
    verifyMs: parsed.verify_ms,
    peakRssMb: Math.round(parsed.peak_rss_mb * 100) / 100,
    report: parsed.report,
  };
}

async function runSize(nVoters: number, runPython: boolean, globalPeak: PeakMemTracker): Promise<ScaleMetrics> {
  const localPeak = new PeakMemTracker();
  const sampleMem = (): void => {
    localPeak.sample();
    globalPeak.sample();
  };
  sampleMem();

  const seed = `bench-stress/n=${nVoters}`;
  const rng = streamRng(seed);
  const contests = referendumContests();
  const nTrustees = 3;
  const threshold = 2;
  const coord = [kp(seed, 'coord0'), kp(seed, 'coord1')];
  const trusteeKeys = Array.from({ length: nTrustees }, (_, i) => kp(seed, `trustee${i + 1}`));

  const multiSign = <B extends { type: string }>(scope: Uint8Array, body: B) => ({
    body,
    sigs: [0, 1].map((idx) => signRecordRaw(coord[idx]!.secretKey, coord[idx]!.publicKey, scope, body.type, body)),
  });

  // 1. Manifest + Roll Generation
  let voters: Ed25519Keypair[] = [];
  let rollHex: string[] = [];
  let manifest!: Manifest;
  let mh!: Uint8Array;
  let manifestEnv!: ReturnType<typeof multiSign<Manifest>>;

  const manifestRollTimed = hrMs(() => {
    voters = Array.from({ length: nVoters }, (_, i) => kp(seed, `voter${i}`)).sort((a, b) =>
      H(a.publicKey) < H(b.publicKey) ? -1 : 1,
    );
    rollHex = voters.map((v) => H(v.publicKey));
    const rr = rollRoot(rollHex);
    assert.ok(rr.ok, 'rollRoot failed');
    const rollField: Manifest['roll'] =
      nVoters > 0
        ? { scheme: 'ed25519-roll-v1', weights: 'uniform', root: H(rr.value), size: nVoters }
        : { scheme: 'ed25519-roll-v1', weights: 'uniform' };
    manifest = {
      proto: PROTO_ID,
      type: 'manifest',
      election_id: H(sha256(utf8(seed)).slice(0, 16)),
      title: `Stress Qualification N=${nVoters}`,
      created: '2026-10-21T12:00:00Z',
      voting_open: '2026-11-01T09:00:00Z',
      voting_close: '2026-11-08T21:00:00Z',
      clock_skew_s: 300,
      contests,
      roll: rollField,
      trustees: trusteeKeys.map((k, i) => ({ index: i + 1, name: `T${i + 1}`, sign_pk: H(k.publicKey) })),
      n: nTrustees,
      t: threshold,
      coordinator: { keys: coord.map((k) => H(k.publicKey)), m: 2 },
      ballots: { max_per_voter: 4, max_spoils_per_voter: 4 },
      bb: { log_id: H(sha256(utf8('log')).slice(0, 32)), log_pk: H(kp(seed, 'log').publicKey), witness_quorum: 0 },
      privacy_ack: true,
    };
    const vm = validateManifest(manifest, rollHex.length);
    assert.ok(vm.ok, `validateManifest failed: ${vm.ok ? '' : vm.detail}`);
    mh = manifestHash(manifest);
    manifestEnv = multiSign(mh, manifest);
    return rr.value;
  });
  const rollRootBytes = manifestRollTimed.value;
  sampleMem();

  // 2. DKG (n=3, t=2)
  const log: LogEntry[] = [];
  let seq = 0;
  const push = (entry: unknown): number => {
    seq += 1;
    log.push({ seq, entry });
    return seq;
  };
  const pushMarker = (name: string, scope: Uint8Array, extra: Record<string, unknown> = {}): number =>
    push(multiSign(scope, { proto: PROTO_ID, type: 'marker', name, ...extra }));
  const signT = <B extends { type: string }>(i: number, body: B) =>
    signRecord(trusteeKeys[i - 1]!.secretKey, trusteeKeys[i - 1]!.publicKey, mh, body);

  let params!: ElectionParams;
  let Y!: Map<number, Point>;
  let Q!: number[];
  const tShares = new Map<number, Scalar>();

  const dkgTimed = await hrMsAsync(async () => {
    pushMarker('dkg-open', mh);
    const secrets = new Map<number, DealerSecret>();
    const dealings = new Map<number, ReturnType<typeof dkgDeal>>();
    for (let i = 1; i <= nTrustees; i++) {
      const d = dkgDeal(mh, i, threshold, rng);
      secrets.set(i, d.secret);
      dealings.set(i, d);
      push(signT(i, d.commit));
    }
    pushMarker('dkg-r1-open', mh);
    for (let i = 1; i <= nTrustees; i++) push(signT(i, dealings.get(i)!.body));
    pushMarker('dkg-r1-close', mh);

    const parsed = new Map<number, ParsedDealing>();
    for (const e of log) {
      const b = (e.entry as { body?: { type?: string } }).body;
      if (b?.type === 'dkg-dealing') {
        const r = checkDealing(mh, threshold, b as never);
        assert.ok(r.ok);
        parsed.set(r.value.i, r.value);
      }
    }
    const pkgs = new Map<number, Awaited<ReturnType<typeof dkgMakeShares>>>();
    for (let i = 1; i <= nTrustees; i++) {
      const pkg = await dkgMakeShares(mh, secrets.get(i)!, parsed, rng);
      pkgs.set(i, pkg);
      push(signT(i, pkg));
    }
    pushMarker('dkg-r2-close', mh);

    const received = new Map<number, Map<number, Scalar>>();
    for (let j = 1; j <= nTrustees; j++) {
      const mine = new Map<number, Scalar>([[j, polyEval(secrets.get(j)!.coeffs, j)]]);
      received.set(j, mine);
      for (let i = 1; i <= nTrustees; i++) {
        if (i === j) continue;
        const ent = pkgs.get(i)!.shares.find((s) => s.j === j)!;
        const r = await dkgReceiveShare(mh, j, secrets.get(j)!.e, parsed.get(i)!, ent);
        assert.ok(r.ok);
        mine.set(i, r.y);
      }
    }
    pushMarker('dkg-r3-close', mh);

    const mk: Record<string, number> = {};
    for (const e of log) {
      const b = (e.entry as { body?: { type?: string; name?: string } }).body;
      if (b?.type === 'marker' && b.name) mk[b.name] = e.seq;
    }
    mk['dkg-final'] = seq + nTrustees + 1;
    const take = <T>(type: string): { seq: number; body: T }[] =>
      log.filter((e) => (e.entry as { body?: { type?: string } }).body?.type === type).map((e) => ({ seq: e.seq, body: (e.entry as { body: T }).body }));

    const adj = await adjudicateDkg({
      mh,
      n: nTrustees,
      t: threshold,
      markers: mk as never,
      commits: take('dkg-commit'),
      dealings: take('dkg-dealing'),
      shares: take('dkg-shares'),
      complaints: [],
    });
    assert.ok(adj.ok);
    Y = adj.value.Y;
    Q = adj.value.Q;
    for (const j of Q) {
      const fs = dkgFinalShare(Q, received.get(j)!, Y.get(j)!);
      assert.ok(fs.ok);
      tShares.set(j, fs.value);
      push(signT(j, dkgKeyconf(adj.value.ctx, j, Y.get(j)!, fs.value, rng)));
    }
    const dkgFinalSeq = pushMarker('dkg-final', mh, { qmask: adj.value.qmask, K: H(pointToBytes(adj.value.K)) });
    params = { manifest, mh, K: adj.value.K, ctx: adj.value.ctx };
    if (nVoters > 0) {
      const rcSeq = push(multiSign(mh, { proto: PROTO_ID, type: 'roll-commit', root: H(rollRootBytes), size: nVoters }));
      push(multiSign(adj.value.ctx, electionOpenBody(PROTO_ID, H(mh), dkgFinalSeq, rcSeq)));
    } else {
      // N=0 has no valid roll-commit (schema requires roll size >= 1); open still carries nominal refs so election structure is exercised
      push(multiSign(adj.value.ctx, electionOpenBody(PROTO_ID, H(mh), dkgFinalSeq, dkgFinalSeq)));
    }
  });
  sampleMem();

  // 3. Voter Ballot Seal + Proof Generation
  const counted: CountedBallot[] = [];
  const expectedCounts = { yes: 0, no: 0 };
  const sealTimed = hrMs(() => {
    for (let i = 0; i < nVoters; i++) {
      const v = voters[i]!;
      const sel = selectionFor(i);
      for (const opt of sel.budget ?? []) {
        if (opt === 'yes') expectedCounts.yes++;
        else if (opt === 'no') expectedCounts.no++;
      }
      const built = buildBallot(params, v.secretKey, v.publicKey, NO_SUPERSEDES, sel, rng, 0);
      assert.ok(built.ok, `buildBallot failed at ${i}`);
      const env = makeCast(params, v.secretKey, built.value);
      const entrySeq = push(env);
      counted.push({ seq: entrySeq, voter: H(v.publicKey), code: H(ballotCode(params.ctx, env.body)), env });
    }
  });
  pushMarker('election-close', params.ctx);
  sampleMem();

  // 4. Ballot Verification (verifyEnvelope across all cast ballots)
  const rollSet = new Set(rollHex);
  const verifyTimed = hrMs(() => {
    for (const c of counted) {
      const vr = verifyEnvelope(params, rollSet, c.env);
      assert.ok(vr.ok, `verifyEnvelope failed at seq ${c.seq}`);
    }
  });
  sampleMem();

  // 5. Homomorphic Tally Accumulation
  const aggTimed = hrMs(() => aggregate(params, counted));
  const aggs = aggTimed.value;
  sampleMem();

  // 6. Threshold Share Decryption + BSGS Recovery
  const shares = new Map<number, ShareSet>();
  let tallyOutcome = 'PASS';
  let countsMatch = true;
  const trusteeTimed = hrMs(() => {
    for (const j of [1, 2]) {
      const r = trusteeDecryptTally(params, { j, sj: tShares.get(j)!, Yj: Y.get(j)! }, counted, aggs, nVoters, rng);
      if (!r.ok) {
        assert.equal(r.error, 'E_BELOW_FLOOR');
        tallyOutcome = r.error;
        return;
      }
      shares.set(j, r.value);
    }
  });
  sampleMem();

  let bsgsWorstCaseMs = 0;
  let bsgsWorstCaseOk = false;
  const combineTimed = hrMs(() => {
    // Explicit BSGS table + worst-case solve(T = bound) check at this scale
    const bound = Math.max(1, nVoters);
    const tBsgs0 = process.hrtime.bigint();
    const table = dlogTable(bound);
    const solved = dlogSolve(baseMul(BigInt(bound)), table);
    bsgsWorstCaseMs = Number(process.hrtime.bigint() - tBsgs0) / 1e6;
    bsgsWorstCaseOk = solved === bound;
    assert.ok(bsgsWorstCaseOk, `BSGS worst-case failed at bound=${bound}`);

    if (tallyOutcome !== 'PASS') return;
    const tRes = buildTally(params, {
      analysis: { counted },
      shares,
      Y,
      decrypters: new Set(Q),
      rollSize: nVoters,
      spoiled: [],
    });
    assert.ok(tRes.ok, `buildTally failed: ${tRes.ok ? '' : tRes.error}`);
    const yesDec = tRes.value.counts.get('budget')?.get('yes') ?? -1;
    const noDec = tRes.value.counts.get('budget')?.get('no') ?? -1;
    countsMatch = yesDec === expectedCounts.yes && noDec === expectedCounts.no;
    assert.ok(countsMatch, `counts mismatch: got yes=${yesDec}, no=${noDec}, expected yes=${expectedCounts.yes}, no=${expectedCounts.no}`);
    push(signRecord(coord[0]!.secretKey, coord[0]!.publicKey, params.ctx, tRes.value.body));
  });
  sampleMem();

  const bundle: ElectionBundle = {
    manifest: manifestEnv,
    manifest_hash: H(mh),
    roll: rollHex,
    log,
  };
  const bundleJson = JSON.stringify(bundle);
  const bundleBytes = Buffer.byteLength(bundleJson);

  // 7. TypeScript Offline Verification
  const tsTimed = await hrMsAsync(() => verifyElectionText(bundleJson, { allowNoLog: true }));
  const tsRep = tsTimed.value;
  sampleMem();
  if (nVoters === 0) {
    assert.equal(tsRep.verdict, 'FAIL');
  } else if (nVoters === 1) {
    assert.equal(tsRep.verdict, 'INCOMPLETE');
    assert.equal(tsRep.checks['chk.ballots.valid'], 'pass');
    assert.equal(tsRep.checks['chk.ballots.latest'], 'pass');
  } else {
    assert.equal(tsRep.verdict, 'PASS', JSON.stringify(tsRep.findings));
    assert.equal(tsRep.counts.counted, nVoters);
  }
  const tsChecksSummary = {
    pass: Object.values(tsRep.checks).filter((s) => s === 'pass').length,
    fail: Object.values(tsRep.checks).filter((s) => s === 'fail').length,
    notRun: Object.values(tsRep.checks).filter((s) => s === 'not_run').length,
  };

  // 8. Python Offline Verification
  let pySubprocessMs: number | null = null;
  let pyVerifyMs: number | null = null;
  let pyVerifyBallotsPerSec: number | null = null;
  let pyVerdict: string | null = null;
  let pyPeakRssMb: number | null = null;
  let verdictsAgree: boolean | null = null;
  let resultsAgree: boolean | null = null;

  if (runPython) {
    const py = runPythonVerify(bundleJson);
    pySubprocessMs = Math.round(py.subprocessMs * 100) / 100;
    pyVerifyMs = Math.round(py.verifyMs * 100) / 100;
    pyVerifyBallotsPerSec = nVoters > 0 ? Math.round((nVoters / (py.verifyMs / 1000)) * 100) / 100 : null;
    pyVerdict = py.report.verdict;
    pyPeakRssMb = py.peakRssMb;
    verdictsAgree = tsRep.verdict === py.report.verdict;
    resultsAgree = isDeepStrictEqual(tsRep.results ?? [], py.report.results ?? []);
    assert.ok(verdictsAgree, `TS verdict=${tsRep.verdict} != Python verdict=${py.report.verdict}`);
    assert.ok(resultsAgree, `TS results != Python results at N=${nVoters}`);
  }
  sampleMem();

  const round2 = (x: number) => Math.round(x * 100) / 100;
  const stageTotalMs =
    manifestRollTimed.ms +
    dkgTimed.ms +
    sealTimed.ms +
    verifyTimed.ms +
    aggTimed.ms +
    trusteeTimed.ms +
    combineTimed.ms +
    tsTimed.ms +
    (pySubprocessMs ?? 0);

  return {
    voters: nVoters,
    countedBallots: nVoters,
    bundleBytes,
    dkgMs: round2(dkgTimed.ms),
    manifestRollMs: round2(manifestRollTimed.ms),
    sealBallotsMs: round2(sealTimed.ms),
    sealMsPerBallot: nVoters > 0 ? round2(sealTimed.ms / nVoters) : null,
    sealBallotsPerSec: nVoters > 0 ? round2(nVoters / (sealTimed.ms / 1000)) : null,
    verifyBallotsMs: round2(verifyTimed.ms),
    verifyMsPerBallot: nVoters > 0 ? round2(verifyTimed.ms / nVoters) : null,
    verifyBallotsPerSec: nVoters > 0 ? round2(nVoters / (verifyTimed.ms / 1000)) : null,
    aggregateMs: round2(aggTimed.ms),
    trusteeDecryptMs: round2(trusteeTimed.ms),
    combineAndBsgsMs: round2(combineTimed.ms),
    bsgsWorstCaseMs: round2(bsgsWorstCaseMs),
    bsgsWorstCaseOk,
    tsVerifyMs: round2(tsTimed.ms),
    tsVerifyBallotsPerSec: nVoters > 0 ? round2(nVoters / (tsTimed.ms / 1000)) : null,
    tsVerdict: tsRep.verdict,
    tsChecksSummary,
    pySubprocessMs,
    pyVerifyMs,
    pyVerifyBallotsPerSec,
    pyVerdict,
    pyPeakRssMb,
    verdictsAgree,
    resultsAgree,
    countsMatch,
    tallyOutcome,
    nodePeakRssMb: localPeak.peakRssMb,
    nodePeakHeapUsedMb: localPeak.peakHeapUsedMb,
    stageTotalMs: round2(stageTotalMs),
  };
}

function parseCli(argv: readonly string[]): { sizes: number[]; jsonOut: string | undefined; runPython: boolean } {
  let sizes = DEFAULT_SIZES;
  let jsonOut: string | undefined;
  let runPython = true;
  for (const arg of argv) {
    if (arg.startsWith('--sizes=')) {
      sizes = arg
        .slice('--sizes='.length)
        .split(',')
        .map((s) => Number(s.trim()));
      if (sizes.length === 0 || sizes.some((n) => !Number.isSafeInteger(n) || n < 0)) {
        throw new Error('--sizes must be comma-separated non-negative integers');
      }
    } else if (arg.startsWith('--json=')) {
      jsonOut = arg.slice('--json='.length);
    } else if (arg === '--no-python') {
      runPython = false;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return { sizes, jsonOut, runPython };
}

async function main(): Promise<void> {
  const { sizes, jsonOut, runPython } = parseCli(process.argv.slice(2));
  const pyVer = runPython
    ? spawnSync(process.env.QV_PYTHON ?? 'python3', ['--version'], { encoding: 'utf8' }).stdout.trim()
    : 'disabled';
  const loadStart = os.loadavg().map((x) => Math.round(x * 100) / 100);
  const tStart = process.hrtime.bigint();
  const globalPeak = new PeakMemTracker();
  globalPeak.sample();

  console.log(`# QuietVote Stress Scaling Benchmark (DKG n=3, t=2; referendum shape; sizes=${sizes.join(',')})`);
  console.log(
    `Machine: ${os.cpus()[0]?.model ?? 'unknown'}, nproc=${os.availableParallelism()}, ` +
      `RAM=${Math.round((os.totalmem() / 2 ** 30) * 10) / 10} GiB, ${os.platform()}/${os.arch()}, ` +
      `Node ${process.version}, ${pyVer}, loadavg=[${loadStart.join(', ')}]`,
  );

  const results: ScaleMetrics[] = [];
  for (const n of sizes) {
    const m = await runSize(n, runPython, globalPeak);
    results.push(m);
    const pyPart =
      m.pyVerifyMs !== null
        ? ` | Py=${m.pyVerifyMs.toFixed(0)}ms (${m.pyVerifyBallotsPerSec ?? '-'} b/s, sub=${m.pySubprocessMs?.toFixed(0)}ms, rss=${m.pyPeakRssMb}MB, ${m.pyVerdict})`
        : '';
    console.log(
      `N=${String(n).padStart(4)} | bundle=${(m.bundleBytes / 1024).toFixed(1).padStart(7)}KiB | ` +
        `dkg=${m.dkgMs.toFixed(0)}ms | seal=${m.sealBallotsMs.toFixed(0)}ms (${m.sealBallotsPerSec ?? '-'} b/s) | ` +
        `verEnv=${m.verifyBallotsMs.toFixed(0)}ms (${m.verifyBallotsPerSec ?? '-'} b/s) | ` +
        `agg=${m.aggregateMs.toFixed(0)}ms | dec=${m.trusteeDecryptMs.toFixed(0)}ms | comb+bsgs=${m.combineAndBsgsMs.toFixed(0)}ms | ` +
        `TS=${m.tsVerifyMs.toFixed(0)}ms (${m.tsVerifyBallotsPerSec ?? '-'} b/s, ${m.tsVerdict})${pyPart} | ` +
        `NodePeak=${m.nodePeakRssMb}/${m.nodePeakHeapUsedMb}MB`,
    );
  }

  const totalWallMs = Math.round((Number(process.hrtime.bigint() - tStart) / 1e6) * 100) / 100;
  const loadEnd = os.loadavg().map((x) => Math.round(x * 100) / 100);
  const report: BenchReport = {
    generatedAt: new Date().toISOString(),
    machine: {
      cpu: os.cpus()[0]?.model ?? 'unknown',
      nproc: os.availableParallelism(),
      totalMemGiB: Math.round((os.totalmem() / 2 ** 30) * 10) / 10,
      platform: os.platform(),
      arch: os.arch(),
      node: process.version,
      python: pyVer,
      loadavgStart: loadStart,
      loadavgEnd: loadEnd,
    },
    config: {
      dkg: 'n=3,t=2',
      contestShape: 'referendum (1 yes-no contest, 3 ciphertexts + 1 limit proof per ballot)',
      sizes,
      pythonEnabled: runPython,
    },
    results,
    overallPeakRssMb: globalPeak.peakRssMb,
    overallPeakHeapUsedMb: globalPeak.peakHeapUsedMb,
    totalWallMs,
  };

  console.log(
    `Total wall time: ${(totalWallMs / 1000).toFixed(2)} s | Peak Node RSS=${globalPeak.peakRssMb} MB, HeapUsed=${globalPeak.peakHeapUsedMb} MB | loadavgEnd=[${loadEnd.join(', ')}]`,
  );
  if (jsonOut !== undefined) {
    writeFileSync(jsonOut, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`Wrote JSON metrics to ${jsonOut}`);
  }
}

await main();
