import { bytesToHex, jcs, parseQvJson, pointToBytes, type Point } from '@quietvote/crypto';
import { aggregate, analyzeBallotLog, analyzeBallotLogCooperatively, collectAlphas, countedRoot, type Finding, type FindingClass } from './ballotlog.ts';
import { ballotCode, type ElectionParams } from './ballot.ts';
import { checkpoint, VerificationSchedulingError, type CooperativeVerification } from './cooperative.ts';
import { advanceControlSeq, checkControlRecord, type ControlBody } from './controls.ts';
export type { CooperativeVerification, VerificationProgress } from './cooperative.ts';
export { VerificationSchedulingError } from './cooperative.ts';
import { adjudicateDkg, verifyKeyconf, type DkgOutcome, type MarkerSeqs } from './dkg.ts';
import {
  CONTROL_ENTRY, verifyLogStructure, verifyReceiptClaims, verifyWitnessing, type LogEvidence, type LogStructure, type PhaseSeqs,
} from './logcheck.ts';
import { effectiveMinCounted, manifestHash, rollRoot, validateManifest } from './manifest.ts';
import { verifyMultiSig, verifySig } from './records.ts';
import { evaluateAll } from './rules.ts';
import { S, check, manifestSchema, tallySchema, type Schema } from './schema.ts';
import { decryptAggregates, decryptSpoiled, shareFromHex, shareKey, type ShareSet } from './tally.ts';
import type {
  CommitBody, ComplaintBody, DealingBody, ErrorCode, KeyconfBody, Manifest, MarkerBody, MultiSignedRecord, RollCommitBody,
  SharesBody, SignedRecord, TallyBody,
} from './types.ts';

export type CheckId =
  | 'chk.manifest.hash' | 'chk.manifest.sig' | 'chk.keys.trustees' | 'chk.board.append_only' | 'chk.board.witness'
  | 'chk.ballots.valid' | 'chk.ballots.latest' | 'chk.tally.aggregate' | 'chk.tally.decrypt' | 'chk.result.rules'
  | 'chk.benaloh.spoiled' | 'chk.receipts.sample' | 'chk.encoding.canonical' | 'chk.time.window';
export type CheckStatus = 'pass' | 'fail' | 'not_run';

export interface VerificationReport {
  verdict: 'PASS' | 'FAIL' | 'INCOMPLETE';
  checks: Record<CheckId, CheckStatus>;
  findings: Finding[];
  warnings: string[];
  caveats: string[];
  counts: { cast: number; spoiled: number; counted: number; ignored: Record<string, number> };
  /** QV-07-REQ-033, once the ballots were examined. `exceeded`: more ballots are counted, or claimed counted, than the roll has keys. */
  roll?: { size: number; superseded: number; exceeded: boolean };
  ctxPrefix?: string;
  /** Joint election public key K and full ctx (hex), once the DKG verified. Lets a voter client build ballots (QV-ADR-020 audit device). */
  jointKey?: string;
  ctx?: string;
  /** Public (voter key, ballot code) pairs counted: lets a voter check that their final receipt code was counted. */
  countedBallots?: { voter: string; code: string }[];
  results?: TallyBody['results'];
  verifier: string;
}

/** A comparison of an unsigned proposal with one supplied pre-publication snapshot. */
export interface TallyDraftReport extends Omit<VerificationReport, 'verdict'> {
  scope: 'tally-draft';
  verdict: 'MATCH' | 'FAIL' | 'INCOMPLETE';
  bodyMatchesSnapshot: boolean;
  published: false;
  freshnessVerified: false;
}

export const VERIFIER_ID = 'quietvote-protocol-verify/0.1.0';
const H = bytesToHex;
const ALL_CHECKS: CheckId[] = [
  'chk.manifest.hash', 'chk.manifest.sig', 'chk.keys.trustees', 'chk.board.append_only', 'chk.board.witness',
  'chk.ballots.valid', 'chk.ballots.latest', 'chk.tally.aggregate', 'chk.tally.decrypt', 'chk.result.rules',
  'chk.benaloh.spoiled', 'chk.receipts.sample', 'chk.encoding.canonical', 'chk.time.window',
];

type Entry = { seq: number; entry: unknown };

export interface VerifyElectionOptions {
  /** Trusted caller opt-out for content-only verification. Never read from the bundle.
   * Supplied evidence is still verified; only absent evidence or an authenticated
   * append-only log whose signed manifest explicitly requires zero witnesses may
   * retain a content-only PASS. Malformed/unchecked supplied logs cannot use it.
   */
  allowNoLog?: boolean;
  /** Optional main-thread scheduling; cancellation/callback failure rejects, never returns a partial report. */
  cooperative?: CooperativeVerification;
  /**
   * QV-18 log-layer evidence (C3 step 11): the log export whose entry bodies are the records of `bundle.log`, plus optional
   * witness anchors, externally observed tree heads and voter receipts. Without it `chk.board.*` and `chk.receipts.sample`
   * stay `not_run` and the default verdict is INCOMPLETE unless a fatal finding makes it FAIL.
   */
  log?: LogEvidence;
}

/** Verifies a strictly parsed JSON text (QV-JSON profile) end to end. */
export async function verifyElectionText(text: string | Uint8Array, opts: VerifyElectionOptions = {}): Promise<VerificationReport> {
  if (opts.cooperative) await checkpoint(opts.cooperative, { stage: 'parse', completed: 0, total: 1 });
  let v: unknown;
  try {
    v = parseQvJson(text);
  } catch {
    const r = blank();
    r.findings.push({ code: 'E_PARSE', cls: 'F', detail: 'bundle is not valid QV-JSON' });
    r.checks['chk.encoding.canonical'] = 'fail';
    r.verdict = 'FAIL';
    if (opts.cooperative) await checkpoint(opts.cooperative, { stage: 'complete', completed: 1, total: 1 });
    return r;
  }
  return verifyElection(v, opts);
}

function blank(): VerificationReport {
  const checks = {} as Record<CheckId, CheckStatus>;
  for (const c of ALL_CHECKS) checks[c] = 'not_run';
  return {
    verdict: 'FAIL', checks, findings: [], warnings: [], caveats: [],
    counts: { cast: 0, spoiled: 0, counted: 0, ignored: {} }, verifier: VERIFIER_ID,
  };
}


/**
 * Appendix C verifier. No I/O, clock or randomness by default; never throws on hostile input.
 * Opt-in cooperative control can reject on cancellation/callback failure. Keep caller-owned input and log evidence immutable.
 * C3 (tree heads, entry/record binding, witness cosignatures and gating, witnessed times, receipts) runs when
 * `opts.log` supplies the QV-18 log export (logcheck.ts, NOTES X-21..X-30); otherwise those checks are `not_run`.
 */
export async function verifyElection(input: unknown, opts: VerifyElectionOptions = {}): Promise<VerificationReport> {
  return guardedRun(input, opts);
}

/** Reuses the full verified prefix and tally checks without adding a record or signature to the log.
 * A matching draft does not establish publication, currentness or election finality. */
export async function verifyTallyDraft(input: unknown, body: unknown, opts: VerifyElectionOptions = {}): Promise<TallyDraftReport> {
  const report = await guardedRun(input, opts, { body });
  const bodyChecks = ['chk.tally.aggregate', 'chk.tally.decrypt', 'chk.result.rules', 'chk.benaloh.spoiled'] as const;
  const bodyMatchesSnapshot = report.verdict !== 'FAIL' && bodyChecks.every((id) => report.checks[id] === 'pass');
  const failed = report.verdict === 'FAIL' || bodyChecks.some((id) => report.checks[id] === 'fail');
  return { ...report, verifier: 'quietvote-tally-draft/0.1.0', scope: 'tally-draft',
    verdict: failed ? 'FAIL' : report.verdict === 'PASS' && bodyMatchesSnapshot ? 'MATCH' : 'INCOMPLETE',
    bodyMatchesSnapshot, published: false, freshnessVerified: false };
}

async function guardedRun(input: unknown, opts: VerifyElectionOptions, draft?: { body: unknown }): Promise<VerificationReport> {
  const R = blank();
  try {
    const report = await run(R, input, opts, draft);
    if (opts.cooperative) await checkpoint(opts.cooperative, { stage: 'complete', completed: 1, total: 1 });
    return report;
  } catch (e) {
    if (opts.cooperative && e instanceof VerificationSchedulingError) throw e;
    const r = blank();
    r.findings = R.findings; // what was proven before stays proven
    r.findings.push({ code: 'E_SCHEMA', cls: 'F', detail: `verifier internal rejection: ${e instanceof Error ? e.message : 'unknown'}` });
    if (opts.cooperative) await checkpoint(opts.cooperative, { stage: 'complete', completed: 1, total: 1 });
    return r;
  }
}

async function run(R: VerificationReport, input: unknown, opts: VerifyElectionOptions, draft?: { body: unknown }): Promise<VerificationReport> {
  // C3 log layer state, completed in done() so that it runs on every exit path once the structure was checked.
  let logLayer: { m: Manifest; ls: LogStructure; ev: LogEvidence } | undefined;
  let phaseSeqs: PhaseSeqs | undefined;
  let ctxBytes: Uint8Array | undefined;
  let zeroWitnessPolicy = false;
  let logUnavailable = false;
  const unavailableLog = (): void => {
    logUnavailable = true;
    for (const c of ['chk.board.append_only', 'chk.board.witness', 'chk.receipts.sample'] as const) {
      if (R.checks[c] !== 'fail') R.checks[c] = 'not_run';
    }
    R.caveats.push('Supplied log evidence could not be fully checked; verification is INCOMPLETE unless another check fails');
  };
  // Below, `concat` and loops append what the input sizes: a call spread throws at about 130,000 elements.
  /** One step of the log layer. What it proved is kept in any case; a step that breaks off can only add INCOMPLETE to that. */
  const logStep = (check: CheckId, step: (found: Finding[]) => void): void => {
    const found: Finding[] = [];
    try {
      step(found);
    } catch {
      unavailableLog();
      if (found.some((f) => f.cls === 'F')) R.checks[check] = 'fail';
    }
    // Anyone can provoke class I findings without a key: equal ones are listed once, with their number.
    const junk = new Map<string, { f: Finding; n: number }>();
    for (const f of found) {
      const id = f.cls + f.seq + f.detail;
      const same = junk.get(id);
      if (same) same.n++;
      else {
        R.findings.push(f);
        if (f.cls === 'I') junk.set(id, { f, n: 1 });
      }
    }
    for (const { f, n } of junk.values()) if (n > 1) f.detail += ` (${n} times)`;
  };
  const finishLog = (): void => {
    if (logLayer === undefined) return;
    const { m, ls, ev } = logLayer;
    logLayer = undefined;
    logStep('chk.board.witness', (found) => {
      const w = verifyWitnessing(m, ls, ev, phaseSeqs, { requireClosedSnapshot: draft !== undefined }, found);
      R.caveats = R.caveats.concat(w.caveats);
      R.checks['chk.board.witness'] = w.status;
      if (w.windowFailed) R.checks['chk.time.window'] = 'fail';
      if (w.timesWitnessed) R.caveats = R.caveats.filter((c) => !c.startsWith('election times are unwitnessed'));
    });
    const codeAt = (seq: number): string | undefined => {
      const e = ls.records.get(seq) as { body?: unknown } | undefined;
      if (ctxBytes === undefined || e === undefined) return undefined;
      try {
        return H(ballotCode(ctxBytes, e.body as never));
      } catch {
        return undefined;
      }
    };
    logStep('chk.receipts.sample', (found) => {
      R.checks['chk.receipts.sample'] = verifyReceiptClaims(ls, Array.isArray(ev.receipts) ? ev.receipts : [], codeAt, found).status;
    });
  };
  const F = (code: ErrorCode, detail: string, seq?: number, cls: FindingClass = 'F'): void => {
    R.findings.push(seq === undefined ? { code, cls, detail } : { code, cls, seq, detail });
  };
  const fatal = (): boolean => R.findings.some((f) => f.cls === 'F');
  const done = (): VerificationReport => {
    finishLog();
    for (const f of R.findings) if (f.cls === 'L' || f.cls === 'ALARM') R.counts.ignored[f.code] = (R.counts.ignored[f.code] ?? 0) + 1;
    const incompleteLog = R.checks['chk.board.append_only'] !== 'pass' || R.checks['chk.board.witness'] !== 'pass';
    const contentOnly = !logUnavailable && opts.allowNoLog === true && (opts.log === undefined ||
      (R.checks['chk.board.append_only'] === 'pass' && zeroWitnessPolicy));
    if (contentOnly && incompleteLog) R.caveats.push('CONTENT-ONLY verification explicitly requested by the caller; PASS does not establish witnessed log integrity');
    R.verdict = fatal() ? 'FAIL' : R.checks['chk.tally.decrypt'] === 'not_run' || (incompleteLog && !contentOnly) ? 'INCOMPLETE' : 'PASS';
    return R;
  };
  R.checks['chk.board.append_only'] = 'not_run';
  R.checks['chk.board.witness'] = 'not_run';
  R.caveats.push('log integrity (tree heads, inclusion/consistency, witness cosignatures) not verified by this component');

  // ---- C1: bundle shape, manifest
  if (opts.cooperative) await checkpoint(opts.cooperative, { stage: 'manifest', completed: 0, total: 1 });
  const b = input as { manifest?: unknown; manifest_hash?: unknown; roll?: unknown; log?: unknown } | null;
  if (typeof b !== 'object' || b === null || !Array.isArray(b.roll) || !Array.isArray(b.log) || typeof b.manifest_hash !== 'string' || typeof b.manifest !== 'object' || b.manifest === null) {
    F('E_SCHEMA', 'bundle must be {manifest, manifest_hash, roll[], log[]}');
    R.checks['chk.encoding.canonical'] = 'fail';
    return done();
  }
  const roll = b.roll as unknown[];
  if (!roll.every((x) => typeof x === 'string')) {
    F('E_SCHEMA', 'roll must be hex strings');
    R.checks['chk.encoding.canonical'] = 'fail';
    return done();
  }
  const rollHex = roll as string[];
  const mrec = b.manifest as MultiSignedRecord<Manifest>;
  const mv = validateManifest(mrec.body, rollHex.length);
  if (!mv.ok) {
    F(mv.error, `manifest: ${mv.detail ?? ''}`);
    if (mv.error === 'E_SCHEMA' || mv.error === 'E_PARSE') R.checks['chk.encoding.canonical'] = 'fail';
    return done();
  }
  const manifestShape = check({ t: 'obj', req: { body: manifestSchema(), sigs: { t: 'arr', item: S.sig, min: 0, max: 8 } } }, mrec);
  if (manifestShape !== null) {
    F('E_SCHEMA', `manifest envelope: ${manifestShape}`);
    R.checks['chk.encoding.canonical'] = 'fail';
    return done();
  }
  const m = mv.value.manifest;
  zeroWitnessPolicy = m.bb.witness_quorum === 0;
  R.warnings = R.warnings.concat(mv.value.warnings);
  const mhb = manifestHash(m);
  if (H(mhb) !== b.manifest_hash) {
    R.checks['chk.manifest.hash'] = 'fail';
    F('E_MANIFEST_HASH', 'manifest hash differs from the out-of-band value');
    return done();
  }
  R.checks['chk.manifest.hash'] = 'pass';
  const sigsOk = Array.isArray(mrec.sigs) && verifyMultiSig(mhb, { body: m, sigs: mrec.sigs }, m.coordinator.keys, m.coordinator.m);
  if (!sigsOk) {
    R.checks['chk.manifest.sig'] = 'fail';
    F('E_MANIFEST_SIG', 'fewer than m valid coordinator signatures');
    return done();
  }
  R.checks['chk.manifest.sig'] = 'pass';
  // chk.encoding.canonical ("all objects canonically encoded") becomes `pass` only once the voter envelopes were examined (C4);
  // an earlier stop leaves it `not_run` unless a record already failed it (QV-35-REQ-003: no `pass` without its evidence).

  // ---- roll
  const rr = rollRoot(rollHex);
  if (!rr.ok) {
    F('E_ROLL', rr.detail ?? 'roll invalid');
    return done();
  }
  const rootHex = H(rr.value);
  if (m.roll.root !== undefined && (m.roll.root !== rootHex || m.roll.size !== rollHex.length)) {
    F('E_ROLL', 'roll does not match manifest roll.root/size');
    return done();
  }

  // ---- log classification
  const log: Entry[] = [];
  let prevSeq = -1;
  for (const e of b.log as unknown[]) {
    if (opts.cooperative && log.length % 32 === 0) await checkpoint(opts.cooperative, { stage: 'log', completed: log.length, total: b.log.length });
    const x = e as { seq?: unknown; entry?: unknown } | null;
    if (typeof x !== 'object' || x === null || typeof x.seq !== 'number' || !Number.isSafeInteger(x.seq) || x.seq <= prevSeq || x.seq < 0) {
      F('E_LOG_ORDER', 'log sequence numbers must be strictly increasing non-negative integers');
      return done();
    }
    prevSeq = x.seq;
    log.push({ seq: x.seq, entry: x.entry });
  }

  // ---- C3 (QV-18 log layer): entries <-> records, tree, tree heads, observed views. Witnessing/receipts finish in done().
  if (opts.log !== undefined) {
    const ev = opts.log;
    logStep('chk.board.append_only', (found) => {
      const ls = verifyLogStructure(m, mrec, rollHex, log, ev, found);
      R.warnings = R.warnings.concat(ls.warnings.map((w) => `log: ${w}`));
      R.checks['chk.board.append_only'] = ls.ok ? 'pass' : 'fail';
      R.caveats = R.caveats.filter((c) => !c.startsWith('log integrity'));
      logLayer = { m, ls, ev };
    });
  }

  const trusteeKey = (idx: number): string | undefined => m.trustees[idx - 1]?.sign_pk;
  const noteBad = (code: ErrorCode, seq: number, d: string): void => {
    R.checks['chk.encoding.canonical'] = 'fail';
    F(code, d, seq, 'L');
  };

  const markers = new Map<string, { seq: number; body: MarkerBody; rec: MultiSignedRecord<MarkerBody> }>();
  const rollCommits: { seq: number; body: RollCommitBody }[] = [];
  const commits: { seq: number; body: CommitBody }[] = [];
  const dealings: { seq: number; body: DealingBody }[] = [];
  const shares: { seq: number; body: SharesBody }[] = [];
  const complaints: { seq: number; body: ComplaintBody }[] = [];
  const keyconfs: { seq: number; body: KeyconfBody }[] = [];
  const tallies: { seq: number; rec: SignedRecord<TallyBody> }[] = [];
  const voterEntries: { seq: number; raw: unknown }[] = [];
  const pendingCtxMarkers: { seq: number; rec: MultiSignedRecord<MarkerBody> }[] = [];

  const sigOk = (seq: number, scope: Uint8Array, body: { type: string }, sig: { key: string; sig: string }, key: string | undefined): boolean => {
    if (!verifySig(scope, body.type, body, sig, key)) {
      F('E_SIG', `record signature invalid for ${body.type}`, seq, 'L');
      return false;
    }
    return true;
  };

  let recordsCompleted = 0;
  let controlSeq = 0;
  for (const { seq, entry } of log) {
    if (opts.cooperative) await checkpoint(opts.cooperative, { stage: 'records', completed: recordsCompleted++, total: log.length });
    const o = entry as Record<string, unknown> | null;
    if (typeof o !== 'object' || o === null) {
      noteBad('E_SCHEMA', seq, 'entry is not an object');
      continue;
    }
    if ('intent' in o) {
      voterEntries.push({ seq, raw: entry });
      continue;
    }
    const body = o.body as { type?: unknown; proto?: unknown } | undefined;
    const type = body?.type;
    if (typeof body !== 'object' || body === null || typeof type !== 'string') {
      noteBad('E_SCHEMA', seq, 'unrecognised entry');
      continue;
    }
    if (body.proto !== 'qv1-r255-sha2') {
      F('E_VERSION', 'unknown proto', seq, 'L');
      R.checks['chk.encoding.canonical'] = 'fail';
      continue;
    }
    const bad = (sch: Schema): boolean => {
      const e = check(sch, entry);
      if (e !== null) {
        noteBad('E_SCHEMA', seq, e);
        return true;
      }
      return false;
    };
    switch (type) {
      case 'control': {
        // Keep the established content-only treatment of an entirely legacy prefix.
        if (!Object.hasOwn(body, 'control_seq') && controlSeq === 0) {
          F('E_VERSION', 'unknown record type control', seq, 'L');
          R.checks['chk.encoding.canonical'] = 'fail';
          break;
        }
        const malformed = checkControlRecord(entry);
        if (malformed !== null) { noteBad('E_SCHEMA', seq, malformed); break; }
        const rec = entry as MultiSignedRecord<ControlBody>;
        if (!Object.hasOwn(CONTROL_ENTRY, rec.body.action)) { noteBad('E_SCHEMA', seq, 'unknown control action'); break; }
        if (!verifyMultiSig(mhb, rec, m.coordinator.keys, m.coordinator.m)) {
          F('E_SIG', 'control lacks m valid coordinator signatures', seq, 'L');
          break;
        }
        const next = advanceControlSeq(controlSeq, rec.body);
        if (!next.ok) {
          R.checks['chk.time.window'] = 'fail';
          F(next.error, next.detail ?? 'invalid control sequence', seq);
          return done();
        }
        controlSeq = next.value;
        break;
      }
      case 'marker': {
        if (bad(S.multiSigned(S.marker))) break;
        const rec = entry as MultiSignedRecord<MarkerBody>;
        if (rec.body.name !== 'election-open' && (rec.body.manifest_hash !== undefined || rec.body.joint_key_seq !== undefined || rec.body.roll_commit_seq !== undefined)) {
          noteBad('E_SCHEMA', seq, `marker ${rec.body.name} must not carry election-open binding fields`);
          break;
        }
        if (rec.body.name === 'election-open' || rec.body.name === 'election-close') {
          pendingCtxMarkers.push({ seq, rec });
        } else if (verifyMultiSig(mhb, rec, m.coordinator.keys, m.coordinator.m)) {
          if (markers.has(rec.body.name)) F('E_MARKERS', `duplicate marker ${rec.body.name}`, seq, 'L');
          else markers.set(rec.body.name, { seq, body: rec.body, rec });
        } else F('E_SIG', 'marker lacks m valid coordinator signatures', seq, 'L');
        break;
      }
      case 'roll-commit': {
        if (bad(S.multiSigned(S.rollCommit))) break;
        const rec = entry as MultiSignedRecord<RollCommitBody>;
        if (verifyMultiSig(mhb, rec, m.coordinator.keys, m.coordinator.m)) rollCommits.push({ seq, body: rec.body });
        else F('E_SIG', 'roll-commit lacks coordinator signatures', seq, 'L');
        break;
      }
      case 'dkg-commit':
        if (bad(S.signed(S.dkgCommit))) break;
        {
          const r = entry as SignedRecord<CommitBody>;
          if (r.body.i <= m.n && sigOk(seq, mhb, r.body, r.sig, trusteeKey(r.body.i))) commits.push({ seq, body: r.body });
        }
        break;
      case 'dkg-dealing':
        if (bad(S.signed(S.dkgDealing(m.t)))) break;
        {
          const r = entry as SignedRecord<DealingBody>;
          if (r.body.i <= m.n && sigOk(seq, mhb, r.body, r.sig, trusteeKey(r.body.i))) dealings.push({ seq, body: r.body });
        }
        break;
      case 'dkg-shares':
        if (bad(S.signed(S.dkgShares))) break;
        {
          const r = entry as SignedRecord<SharesBody>;
          if (r.body.i <= m.n && sigOk(seq, mhb, r.body, r.sig, trusteeKey(r.body.i))) shares.push({ seq, body: r.body });
        }
        break;
      case 'dkg-complaint':
        if (bad(S.signed(S.dkgComplaint))) break;
        {
          const r = entry as SignedRecord<ComplaintBody>;
          if (r.body.accuser <= m.n && sigOk(seq, mhb, r.body, r.sig, trusteeKey(r.body.accuser))) complaints.push({ seq, body: r.body });
        }
        break;
      case 'dkg-keyconf':
        if (bad(S.signed(S.dkgKeyconf))) break;
        {
          const r = entry as SignedRecord<KeyconfBody>;
          if (r.body.j <= m.n && sigOk(seq, mhb, r.body, r.sig, trusteeKey(r.body.j))) keyconfs.push({ seq, body: r.body });
        }
        break;
      case 'tally': {
        // signature is a convenience (QV-16 §5.19.1); it is checked after ctx is known. Schema is checked now.
        const e = check(S.signed(tallySchema()), entry);
        if (e !== null) {
          F('E_SCHEMA', `tally record: ${e}`, seq);
          R.checks['chk.encoding.canonical'] = 'fail';
        } else tallies.push({ seq, rec: entry as SignedRecord<TallyBody> });
        break;
      }
      default:
        F('E_VERSION', `unknown record type ${type}`, seq, 'L');
        R.checks['chk.encoding.canonical'] = 'fail';
    }
  }

  // ---- roll commitment when the manifest carries none (QV-ADR-015)
  // Every valid coordinator-signed roll commitment must agree on both root and size.
  // Otherwise a coordinator could present inconsistent eligibility snapshots to observers.
  if (rollCommits.some((c) => c.body.root !== rootHex || c.body.size !== rollHex.length)) {
    F('E_ROLL', 'coordinator-signed roll-commit conflicts with the supplied roll');
    return done();
  }
  if (m.roll.root === undefined) {
    const rc = rollCommits[0];
    if (rc === undefined) {
      F('E_ROLL', 'manifest has no roll.root and the log has no roll-commit');
      return done();
    }
    if (rc.body.root !== rootHex || rc.body.size !== rollHex.length) {
      F('E_ROLL', 'roll-commit does not match the supplied roll');
      return done();
    }
  } else if (rollCommits.some((c) => c.body.root !== rootHex)) {
    F('E_ROLL', 'roll-commit differs from manifest roll.root');
    return done();
  }

  // ---- C2: DKG
  const need = ['dkg-open', 'dkg-r1-open', 'dkg-r1-close', 'dkg-r2-close', 'dkg-r3-close', 'dkg-final'] as const;
  const mk = {} as MarkerSeqs;
  for (const n of need) {
    const x = markers.get(n);
    if (x === undefined) {
      R.checks['chk.keys.trustees'] = 'fail';
      F('E_DKG_MARKERS', `missing phase marker ${n}`);
      return done();
    }
    mk[n] = x.seq;
  }
  if (opts.cooperative) await checkpoint(opts.cooperative, { stage: 'dkg', completed: 0, total: 1 });
  const adj = await adjudicateDkg({ mh: mhb, n: m.n, t: m.t, markers: mk, commits, dealings, shares, complaints });
  if (!adj.ok) {
    R.checks['chk.keys.trustees'] = 'fail';
    F(adj.error, adj.detail ?? 'DKG failed');
    return done();
  }
  const dkg: DkgOutcome = adj.value;
  for (const ev of dkg.events) F(ev.code, `trustee ${ev.who}: ${ev.detail}`, undefined, 'I');
  const fin = markers.get('dkg-final')!.body;
  if (fin.qmask !== undefined && (fin.qmask !== dkg.qmask || fin.K !== H(pointToBytes(dkg.K)))) {
    F('E_DKG_FINAL', 'coordinator dkg-final differs from recomputed Q/K', undefined, 'L');
    R.checks['chk.keys.trustees'] = 'fail';
  }
  const decrypters = new Set<number>();
  const seenKc = new Set<number>();
  let keyconfsCompleted = 0;
  for (const k of keyconfs) {
    if (opts.cooperative) await checkpoint(opts.cooperative, { stage: 'keyconfs', completed: keyconfsCompleted++, total: keyconfs.length });
    if (!(k.seq > mk['dkg-r3-close'] && k.seq < mk['dkg-final'])) continue;
    const Yj = dkg.Y.get(k.body.j);
    if (Yj === undefined || seenKc.has(k.body.j)) continue;
    // P9 (§5.7.8: T = { j in Q : valid timely keyconf }): only a VALID keyconf settles j; an invalid one does not shadow a later valid one.
    if (verifyKeyconf(dkg.ctx, Yj, k.body)) {
      seenKc.add(k.body.j);
      decrypters.add(k.body.j);
    }
    else F('E_DKG_KEYCONF', `trustee ${k.body.j}: key confirmation proof invalid`, k.seq, 'L');
  }
  if (decrypters.size < m.t) {
    R.checks['chk.keys.trustees'] = 'fail';
    F('E_DKG_KEYCONF', `|T|=${decrypters.size} < t=${m.t}`);
    return done();
  }
  if (R.checks['chk.keys.trustees'] !== 'fail') R.checks['chk.keys.trustees'] = 'pass';
  R.ctxPrefix = H(dkg.ctx).slice(0, 16);
  R.ctx = H(dkg.ctx);
  R.jointKey = H(pointToBytes(dkg.K));
  const p: ElectionParams = { manifest: m, mh: mhb, K: dkg.K, ctx: dkg.ctx };
  ctxBytes = dkg.ctx;

  // ---- election markers (scope = ctx)
  let markersCompleted = 0;
  for (const { seq, rec } of pendingCtxMarkers) {
    if (opts.cooperative) await checkpoint(opts.cooperative, { stage: 'markers', completed: markersCompleted++, total: pendingCtxMarkers.length });
    if (verifyMultiSig(dkg.ctx, rec, m.coordinator.keys, m.coordinator.m)) {
      const previous = markers.get(rec.body.name);
      if (previous === undefined) markers.set(rec.body.name, { seq, body: rec.body, rec });
      else if (H(jcs(previous.body)) === H(jcs(rec.body))) F('E_MARKERS', `duplicate marker ${rec.body.name}`, seq, 'L');
      else {
        // QV-ADR-027 / P10: authenticated body equivocation makes the voting window untrustworthy.
        F('E_MARKERS', `conflicting marker ${rec.body.name}: body differs from the first authenticated marker`, seq);
        R.checks['chk.time.window'] = 'fail';
        return done();
      }
    } else F('E_SIG', 'election marker lacks m valid coordinator signatures', seq, 'L');
  }
  const open = markers.get('election-open');
  const close = markers.get('election-close');
  if (open === undefined || close === undefined) {
    F('E_MARKERS', 'election-open/close marker missing; ballots cannot be windowed', undefined, 'I');
    R.checks['chk.time.window'] = 'not_run';
    return done();
  }
  // Roll commitments are setup records: none may be appended after voting opens.
  // Checking every commitment also prevents a late duplicate from being ignored.
  if (rollCommits.some((c) => c.seq >= open.seq)) {
    F('E_ROLL', 'roll-commit must precede election-open');
    R.checks['chk.time.window'] = 'fail';
    return done();
  }
  if (!(mk['dkg-final'] < open.seq && open.seq < close.seq)) {
    F('E_MARKERS', 'marker order violated (dkg-final < election-open < election-close)');
    return done();
  }
  // ---- QV-ADR-015: election-open binds (manifest_hash, joint_key_seq, roll_commit_seq); every reference must point at the right EARLIER record (fail closed)
  {
    const ob = open.body;
    const bindErr = ((): string | undefined => {
      if (ob.manifest_hash === undefined || ob.joint_key_seq === undefined || ob.roll_commit_seq === undefined) return 'election-open lacks manifest_hash/joint_key_seq/roll_commit_seq';
      if (ob.manifest_hash !== H(mhb)) return 'election-open manifest_hash differs from the manifest hash';
      if (ob.joint_key_seq >= open.seq || ob.roll_commit_seq >= open.seq) return 'election-open references a record that is not earlier in the log';
      if (ob.joint_key_seq !== mk['dkg-final']) return 'election-open joint_key_seq does not point at the dkg-final marker';
      const rc = rollCommits.find((c) => c.seq === ob.roll_commit_seq);
      if (rc === undefined) return 'election-open roll_commit_seq does not point at a valid roll-commit record';
      if (rc.body.root !== rootHex || rc.body.size !== rollHex.length) return 'the roll-commit bound by election-open does not match the supplied roll';
      return undefined;
    })();
    if (bindErr !== undefined) {
      F('E_MARKERS', bindErr, open.seq);
      R.checks['chk.time.window'] = 'fail';
      return done();
    }
  }
  R.caveats.push('election times are unwitnessed (no witness cosignatures checked)');
  phaseSeqs = {
    setupEnd: rollCommits.reduce((end, c) => Math.max(end, c.seq), mk['dkg-final']), open: open.seq, close: close.seq,
    ...(tallies[0] === undefined ? {} : { tally: tallies[0].seq }),
  };

  // ---- C4: ballots
  const rollSet = new Set(rollHex);
  const an = opts.cooperative
    ? await analyzeBallotLogCooperatively(p, rollSet, voterEntries, open.seq, close.seq, opts.cooperative)
    : analyzeBallotLog(p, rollSet, voterEntries, open.seq, close.seq);
  R.findings = R.findings.concat(an.findings);
  R.counts.cast = an.castSeen;
  R.counts.spoiled = an.spoilSeen;
  R.counts.counted = an.counted.length;
  R.checks['chk.ballots.valid'] = an.checkFailures.ballotsValid ? 'pass' : 'fail';
  R.checks['chk.ballots.latest'] = an.checkFailures.ballotsLatest ? 'pass' : 'fail';
  R.checks['chk.time.window'] = an.checkFailures.window ? 'pass' : 'fail';
  R.checks['chk.benaloh.spoiled'] = an.checkFailures.benaloh ? 'pass' : 'fail';
  if (!an.checkFailures.encoding) R.checks['chk.encoding.canonical'] = 'fail';
  else if (R.checks['chk.encoding.canonical'] !== 'fail') R.checks['chk.encoding.canonical'] = 'pass';
  const V = an.counted.length;
  R.roll = { size: rollHex.length, superseded: an.superseded, exceeded: V > rollHex.length };
  R.countedBallots = an.counted.map((c) => ({ voter: c.voter, code: c.code }));

  // ---- C6/C7: tally
  if (draft === undefined && tallies.length === 0) return done();
  if (draft !== undefined && tallies.length !== 0) {
    F('E_STRUCTURE', 'draft checking requires a snapshot before a tally is published');
    return done();
  }
  if (draft !== undefined && check(tallySchema(), draft.body) !== null) {
    F('E_SCHEMA', 'unsigned tally draft does not match the tally body schema');
    R.checks['chk.encoding.canonical'] = 'fail';
    return done();
  }
  const tr = tallies[0];
  const tb = draft === undefined ? tr!.rec.body : draft.body as TallyBody;
  // P3: an identical repeat is only logged; a second tally record with a different body is a conflicting result (fatal).
  for (const other of tallies.slice(1)) {
    if (H(jcs(other.rec.body)) === H(jcs(tb))) F('E_SCHEMA', 'duplicate tally record; only the first is examined', other.seq, 'L');
    else F('E_RESULT', 'conflicting tally records: a later tally body differs from the first', other.seq);
  }
  R.checks['chk.tally.aggregate'] = 'pass';
  // P7/TSV-03: chk.tally.decrypt is set only by the share verification / combination step below; it stays not_run if that never ran.
  const failCheck = (c: CheckId, code: ErrorCode, d: string): void => {
    R.checks[c] = 'fail';
    F(code, d);
  };
  if (tb.ctx !== H(dkg.ctx)) {
    failCheck('chk.tally.aggregate', 'E_CTX', 'tally record ctx mismatch');
    return done();
  }
  R.checks['chk.result.rules'] = 'pass';
  if (tr !== undefined && (!verifySig(dkg.ctx, 'tally', tb, tr.rec.sig) || !m.coordinator.keys.includes(tr.rec.sig.key))) {
    F('E_SIG', 'tally convenience signature invalid or not a coordinator key', tr.seq, 'I');
  }
  const floor = effectiveMinCounted(m, rollHex.length);
  if (V < floor) failCheck('chk.result.rules', 'E_BELOW_FLOOR', `${V} counted < floor ${floor}`);
  if (tb.n_counted > rollHex.length) {
    R.roll.exceeded = true;
    failCheck('chk.tally.aggregate', 'E_COUNTED_ROOT', `published tally counts ${tb.n_counted} ballots but the roll has ${rollHex.length} keys`);
  }
  if (tb.n_counted !== V || tb.counted_root !== H(countedRoot(an.counted))) {
    failCheck('chk.tally.aggregate', 'E_COUNTED_ROOT', 'n_counted/counted_root differ from recomputation');
  }
  if (opts.cooperative) await checkpoint(opts.cooperative, { stage: 'aggregate', completed: 0, total: 1 });
  const aggs = V > 0 ? aggregate(p, an.counted) : new Map<string, Map<string, { A: Point; B: Point }>>();
  const shareSets = new Map<number, ShareSet>();
  let structural = tb.contests.length === m.contests.length;
  for (let ci = 0; structural && ci < m.contests.length; ci++) {
    const mc = m.contests[ci]!;
    const tc = tb.contests[ci]!;
    if (tc.id !== mc.id || tc.options.length !== mc.options.length) structural = false;
    for (let k = 0; structural && k < mc.options.length; k++) {
      const to = tc.options[k]!;
      if (to.id !== mc.options[k]!.id) {
        structural = false;
        break;
      }
      const a = aggs.get(mc.id)?.get(to.id);
      if (V > 0 && a !== undefined && (a.A.is0() || a.B.is0())) failCheck('chk.tally.aggregate', 'E_AGG_IDENTITY', `${mc.id}/${to.id}`);
      if (a === undefined || to.A !== H(pointToBytes(a.A)) || to.B !== H(pointToBytes(a.B))) {
        failCheck('chk.tally.aggregate', 'E_AGG_MISMATCH', `${mc.id}/${to.id}`);
      }
      for (const sh of to.shares) {
        const parsed = shareFromHex(sh);
        let set = shareSets.get(sh.j);
        if (set === undefined) {
          set = new Map();
          shareSets.set(sh.j, set);
        }
        if (!parsed.ok) {
          F(parsed.error, `share of trustee ${sh.j} undecodable`, undefined, 'I');
        } else if (set.has(shareKey(mc.id, to.id))) F('E_DEC_PROOF', `duplicate share from ${sh.j}`, undefined, 'I');
        else set.set(shareKey(mc.id, to.id), parsed.value);
      }
    }
  }
  if (!structural) failCheck('chk.tally.aggregate', 'E_AGG_MISMATCH', 'tally contest/option structure differs from manifest');

  if (opts.cooperative) await checkpoint(opts.cooperative, { stage: 'tally', completed: 0, total: 1 });
  let counts: Map<string, Map<string, number>> | undefined;
  if (R.checks['chk.tally.aggregate'] === 'pass' && V >= floor && V > 0) {
    const dec = decryptAggregates(p, dkg.Y, decrypters, aggs, V, shareSets);
    if (!dec.ok) failCheck('chk.tally.decrypt', dec.error, dec.detail ?? '');
    else {
      R.checks['chk.tally.decrypt'] = 'pass';
      for (const j of dec.value.invalid) F('E_DEC_PROOF', `trustee ${j}: share set invalid, ignored`, undefined, 'I');
      // P11 (§5.19 / REQ-019): `decrypters` is T_valid and is recomputed like every other field.
      if (H(jcs(tb.decrypters)) !== H(jcs(dec.value.validSet))) {
        failCheck('chk.tally.decrypt', 'E_DEC_PROOF', `tally decrypters [${tb.decrypters.join(',')}] differ from recomputed T_valid [${dec.value.validSet.join(',')}]`);
      }
      counts = dec.value.counts;
      for (const mc of m.contests) {
        for (const o of mc.options) {
          const published = tb.contests.find((c) => c.id === mc.id)!.options.find((x) => x.id === o.id)!.T;
          if (published !== counts.get(mc.id)!.get(o.id)) failCheck('chk.tally.decrypt', 'E_DLOG_RANGE', `published T differs for ${mc.id}/${o.id}`);
        }
      }
    }
  } else if (R.checks['chk.tally.aggregate'] === 'pass' && V === 0 && V >= floor) {
    R.checks['chk.tally.decrypt'] = 'pass'; // nothing to decrypt
    counts = new Map(m.contests.map((c) => [c.id, new Map(c.options.map((o) => [o.id, 0]))]));
  }
  if (counts !== undefined && R.checks['chk.tally.decrypt'] === 'pass') {
    const expected = evaluateAll(m, counts, V, rollHex.length);
    if (H(jcs(expected)) !== H(jcs(tb.results))) failCheck('chk.result.rules', 'E_RESULT', 'published results differ from exact evaluation');
    else if (R.checks['chk.result.rules'] === 'pass') R.results = expected;
  } else if (R.checks['chk.result.rules'] === 'pass') {
    R.checks['chk.result.rules'] = 'not_run'; // P7: never overwrite an earlier failure (e.g. E_BELOW_FLOOR)
  }

  // ---- C5: spoiled ballots listed in the tally record
  let spoiledCompleted = 0;
  for (const sp of tb.spoiled) {
    if (opts.cooperative) await checkpoint(opts.cooperative, { stage: 'spoiled', completed: spoiledCompleted++, total: tb.spoiled.length });
    const rec = an.spoiled.get(sp.code);
    if (rec === undefined) {
      R.checks['chk.benaloh.spoiled'] = 'fail';
      F('E_SPOIL_MISMATCH', 'tally lists a spoiled code that is not a valid spoil record', undefined, 'ALARM');
      continue;
    }
    if (sp.mode === 'reveal') {
      const rv = rec.env.reveal;
      if (rv === undefined || H(jcs(rv.selections)) !== H(jcs(sp.selections))) {
        R.checks['chk.benaloh.spoiled'] = 'fail';
        F('E_SPOIL_MISMATCH', 'published selections differ from the reveal', undefined, 'ALARM');
      }
    } else {
      const sets = new Map<number, ShareSet>();
      for (const s of sp.shares ?? []) {
        const pr = shareFromHex(s);
        if (!pr.ok) continue;
        let set = sets.get(s.j);
        if (set === undefined) sets.set(s.j, (set = new Map()));
        set.set(shareKey(s.contest, s.opt), pr.value);
      }
      const rewrap = (() => {
        const mine = new Set<string>();
        collectAlphas(rec.env.body, mine);
        for (const a of mine) if (an.castAlphas.has(a)) return true;
        return false;
      })();
      if (rewrap) {
        R.checks['chk.benaloh.spoiled'] = 'fail';
        F('E_SPOILED_CODE_CAST', 'trustee-mode spoil shares ciphertexts that also appear in a cast envelope (TR-01)', undefined, 'ALARM');
        continue;
      }
      const ok = m.spoil_trustee_decrypt === true && rec.env.reveal_digest === '00'.repeat(32);
      const dr = ok ? decryptSpoiled(p, dkg.Y, decrypters, { code: sp.code, body: rec.env.body }, sets) : null;
      if (dr === null || !dr.ok || H(jcs(dr.value.selections)) !== H(jcs(normalise(sp.selections, m)))) {
        R.checks['chk.benaloh.spoiled'] = 'fail';
        F('E_SPOIL_MISMATCH', 'trustee-mode spoil does not verify', undefined, 'ALARM');
      }
    }
  }
  return done();
}

function normalise(sel: Record<string, string[]>, m: Manifest): Record<string, string[]> {
  const o: Record<string, string[]> = {};
  for (const c of m.contests) o[c.id] = sel[c.id] ?? [];
  return o;
}
