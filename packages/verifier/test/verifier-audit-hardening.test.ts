// Independent verification & auditability hardening regressions (Swarm D).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { signCheckpoint, type WitnessPolicy } from '@quietvote/board';
import { bytesToHex } from '@quietvote/crypto';
import type { ElectionBundle } from '@quietvote/protocol';
import {
  MAX_BUNDLE_BYTES, formatReport, hashReport, loadBundle, loadCorpus, runSelfTest, syntheticCanaries, verifyBundle,
  verifierMain, type VerifierReport,
} from '../src/index.ts';
import { boardCanaryControl } from '../scripts/board-canaries.ts';
import { archiveFixture } from './helpers/archive.ts';
import { buildBoard, isoSec, witnessKeys, type Head } from './helpers/board.ts';
import { bundleOf, castBallot, closeElection, defaultContests, kp, publishTally, setup } from './helpers/sim.ts';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const VECTORS = join(ROOT, 'test-vectors', 'v1');
const readJson = (rel: string): any => JSON.parse(readFileSync(join(VECTORS, rel), 'utf8'));
const tiny = (): any => readJson('elections/tiny-yesno-3v/bundle.json');
let sharedArchive: ReturnType<typeof archiveFixture> | undefined;
const getArchive = () => (sharedArchive ??= archiveFixture());

// ---------------------------------------------------------------- Task 1: canary.ts

test('canary: loadCorpus enforces protocol_version === "qv1" and object structure', () => {
  const valid = loadCorpus();
  assert.equal(valid.protocol_version, 'qv1');
  assert.throws(() => loadCorpus(JSON.stringify({ ...valid, protocol_version: 'qv2' })), /canary corpus malformed/);
  const { protocol_version: _drop, ...missingVersion } = valid;
  void _drop;
  assert.throws(() => loadCorpus(JSON.stringify(missingVersion)), /canary corpus malformed/);
  assert.throws(() => loadCorpus('null'), /canary corpus malformed/);
});

test('canary: syntheticCanaries guards malformed controls without TypeError', () => {
  for (const malformed of [null, {}, [], { manifest_hash: 123, log: 'not-array' }, { manifest_hash: '', log: [] }]) {
    const out = syntheticCanaries(malformed);
    assert.ok(Array.isArray(out) && out.length >= 5);
    assert.ok(out.some((x) => x.id === 'synthetic/duplicate-key'));
  }
});

test('canary: runSelfTest catches unexpected syntheticCanaries failures cleanly', async () => {
  const corpus = loadCorpus();
  const circular: Record<string, unknown> = {};
  circular['self'] = circular;
  const result = await runSelfTest({
    ...corpus,
    control: { id: 'circular-control', expect: { verdict: 'PASS' }, bundle: circular },
    canaries: corpus.canaries.slice(0, 1),
  });
  assert.equal(result.ok, false);
  assert.equal(result.control, false);
  assert.ok(result.failures.some((f) => f.includes('synthetic')), result.failures.join('\n'));
});

test('canary: explicit empty failed_checks: [] does not mask unexpected check failures', async () => {
  const corpus = loadCorpus();
  const agg = corpus.canaries.find((c) => c.id === 'aggregate-altered')!;
  assert.ok(agg);
  const masked = await runSelfTest({
    ...corpus,
    canaries: [{ ...agg, id: 'empty-failed-checks-expect', expect: { verdict: 'FAIL', failed_checks: [] } }],
  });
  assert.equal(masked.ok, false);
  assert.ok(
    masked.failures.some((f) => f.startsWith('empty-failed-checks-expect: failed checks [chk.tally.aggregate], expected []')),
    masked.failures.join('\n'),
  );
  // Omitted failed_checks (undefined) still allows any failing checks when verdict matches.
  const omitted = await runSelfTest({
    ...corpus,
    canaries: [{ ...agg, id: 'omitted-failed-checks-expect', expect: { verdict: 'FAIL' } }],
  });
  assert.equal(omitted.ok, true, omitted.failures.join('\n'));
});

test('canary: self-test accounting distinguishes FAIL rejections from INCOMPLETE verdicts', async () => {
  const corpus = loadCorpus();
  const noTally = tiny();
  noTally.log = noTally.log.slice(0, -1);
  // A known-bad canary whose verdict is only INCOMPLETE (with no failed checks) must NOT pass as a FAIL rejection.
  const incompleteCanary = await runSelfTest({
    ...corpus,
    canaries: [{ id: 'incomplete-canary', expect: {}, bundle: noTally }],
  });
  assert.equal(incompleteCanary.ok, false);
  assert.ok(
    incompleteCanary.failures.some((f) => f.startsWith('incomplete-canary:') && /INCOMPLETE/i.test(f)),
    incompleteCanary.failures.join('\n'),
  );
  const icCase = incompleteCanary.cases.find((c) => c.id === 'incomplete-canary');
  assert.equal(icCase?.ok, false);
  assert.equal(icCase?.verdict, 'INCOMPLETE');

  // Even on a passing run, INCOMPLETE verdicts (synthetic/last-log-entry-dropped) are accounted separately from FAIL rejections.
  const small = await runSelfTest({ ...corpus, canaries: corpus.canaries.slice(0, 2) });
  assert.equal(small.ok, true, small.failures.join('\n'));
  const dropped = small.cases.find((c) => c.id === 'synthetic/last-log-entry-dropped');
  assert.equal(dropped?.verdict, 'INCOMPLETE');
  assert.notEqual(dropped?.detail, 'rejected');
  assert.equal(small.incomplete, 1);
  assert.equal(small.failed, small.cases.filter((c) => c.kind !== 'control' && c.ok && c.verdict === 'FAIL').length);
  assert.ok((small.failed ?? 0) < small.total);
});

// ---------------------------------------------------------------- Task 2: bundle.ts

test('bundle: loadBundle measures UTF-8 byte length instead of UTF-16 length', () => {
  // 23M 3-byte UTF-8 chars: UTF-16 length is 23,000,000 (< 64 MiB), UTF-8 bytes is 69,000,000 (> 64 MiB).
  const multiByte = '€'.repeat(23_000_000);
  assert.ok(multiByte.length < MAX_BUNDLE_BYTES);
  assert.ok(Buffer.byteLength(multiByte, 'utf8') > MAX_BUNDLE_BYTES);
  const res = loadBundle(multiByte);
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.ok(res.errors.some((e) => e.includes(`bundle exceeds ${MAX_BUNDLE_BYTES} bytes`)), res.errors.join('; '));
  }
});

test('bundle: loadBundle validates container invariants on pre-parsed object inputs', () => {
  const base = tiny();
  const withBoard = boardCanaryControl();

  // Misplaced nulls outside board.entries[i].body_b64u must be rejected on pre-parsed objects too.
  const badNulls: object[] = [
    { ...base, manifest: null },
    { ...base, roll: [null] },
    { ...base, log: [{ seq: 1, entry: { body_b64u: null } }] },
    { ...withBoard, board: { ...withBoard.board, policy: null } },
    { ...withBoard, board: { ...withBoard.board, entries: [{ ...withBoard.board.entries[0]!, header_b64u: null }] } },
  ];
  for (const obj of badNulls) {
    const r = loadBundle(obj);
    assert.equal(r.ok, false);
    if (!r.ok) assert.ok(r.errors.some((e) => e.includes('null not allowed')), r.errors.join('; '));
  }

  // Allowed redacted board entry null still passes pre-parsed object loading.
  const redactedBoard = structuredClone(withBoard);
  redactedBoard.board.entries[0]!.body_b64u = null;
  assert.equal(loadBundle(redactedBoard).ok, true);

  // Floats, -0, unsafe ints, non-plain containers, lone surrogates, non-NFC, sparse arrays, undefined, cycles must fail.
  class CustomBox {
    value = 1;
  }
  const sparse: unknown[] = [];
  sparse.length = 1;
  const cyclic: Record<string, unknown> = { ...base };
  cyclic['log'] = [cyclic];

  const badValues: [string, object][] = [
    ['float', { ...base, log: [{ seq: 1.5, entry: {} }] }],
    ['NaN', { ...base, log: [{ seq: Number.NaN, entry: {} }] }],
    ['Infinity', { ...base, log: [{ seq: Number.POSITIVE_INFINITY, entry: {} }] }],
    ['negative zero', { ...base, log: [{ seq: -0, entry: {} }] }],
    ['unsafe integer', { ...base, log: [{ seq: Number.MAX_SAFE_INTEGER + 1, entry: {} }] }],
    ['Date root', new Date()],
    ['Map nested', { ...base, log: [new Map()] }],
    ['Set nested', { ...base, log: [new Set()] }],
    ['custom class instance', { ...base, log: [new CustomBox()] }],
    ['nested Uint8Array', { ...base, log: [new Uint8Array([1])] }],
    ['lone surrogate', { ...base, manifest_hash: '\ud800' }],
    ['non-NFC string', { ...base, manifest_hash: 'e\u0301' }],
    ['sparse array', { ...base, log: sparse }],
    ['undefined value', { ...base, log: [undefined] }],
    ['cyclic container', cyclic],
  ];
  for (const [label, obj] of badValues) {
    const r = loadBundle(obj);
    assert.equal(r.ok, false, `expected rejection for ${label}`);
  }
});

// ---------------------------------------------------------------- Task 3: verify.ts & report.ts

test('verify: r.log.checks.append_only and witness reflect composed chk.board.* on board exception and partial integrity', async () => {
  // Case A: board.verifyLog throws while protocol C3 passes -> r.log.checks must be not_run, NEVER pass.
  const target = new URL('../src/verify.ts', import.meta.url).href;
  const fixture = join(VECTORS, 'elections', 'log-layer-4v');
  const script = `
    import { mock } from 'node:test';
    import { readFileSync } from 'node:fs';
    const original = await import('@quietvote/board');
    mock.module('@quietvote/board', { namedExports: { ...original, verifyLog() { throw new Error('boom'); } } });
    const { verifyBundle } = await import(${JSON.stringify(target)});
    const base = ${JSON.stringify(fixture)};
    const input = { ...JSON.parse(readFileSync(base + '/bundle.json', 'utf8')), board: JSON.parse(readFileSync(base + '/board.json', 'utf8')) };
    const bb = input.manifest.body.bb;
    input.board.policy.witness_policy = { quorum: bb.witness_quorum, none_acknowledged: false,
      witnesses: bb.witnesses.map((w) => ({ name: w.name, alg: 'ed25519', pk_b64: Buffer.from(w.pk, 'hex').toString('base64') })) };
    console.log(JSON.stringify(await verifyBundle(input)));
  `;
  const stdout = execFileSync(process.execPath, ['--experimental-test-module-mocks', '--input-type=module', '-e', script], {
    cwd: ROOT, encoding: 'utf8', timeout: 90_000, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const thrownReport = JSON.parse(stdout) as VerifierReport;
  assert.equal(thrownReport.verdict, 'INCOMPLETE');
  assert.equal(thrownReport.chk['chk.board.append_only'], 'not_run');
  assert.equal(thrownReport.chk['chk.board.witness'], 'not_run');
  assert.equal(thrownReport.log?.checks.append_only, 'not_run');
  assert.equal(thrownReport.log?.checks.witness, 'not_run');

  // Case B: redacted entry 0 -> board.verifyLog returns PARTIAL, so chk.board.append_only is not_run and r.log.checks must agree.
  const f = await getArchive();
  const board = structuredClone(f.board);
  (board['entries'] as { seq: number; body_b64u: string | null }[])[0]!.body_b64u = null;
  board['redactions'] = [{ seq: 0, redacted_at: 1_800_000_000, reason: 'retention' }];
  const partialReport = await verifyBundle({ ...f.content, board }, { pinnedManifestHash: f.pin });
  assert.equal(partialReport.board?.integrity, 'PARTIAL');
  assert.equal(partialReport.chk['chk.board.append_only'], 'not_run');
  assert.equal(partialReport.log?.checks.append_only, 'not_run');
  assert.equal(partialReport.log?.checks.witness, partialReport.chk['chk.board.witness']);
});

test('verify: V10/V11 mapping marks V11 as not_run (never pass) on share-proof or insufficient-shares failure', async () => {
  for (const name of ['partial-decryption-wrong.json', 'fewer-than-t-partials.json']) {
    const r = await verifyBundle(readJson(`mutations/${name}`).bundle);
    assert.equal(r.verdict, 'FAIL', name);
    assert.equal(r.chk['chk.tally.decrypt'], 'fail', name);
    assert.equal(r.checks.V10.status, 'fail', name);
    assert.equal(r.checks.V11.status, 'not_run', `${name}: V11 must not pass when share verification failed`);
    assert.ok(r.checks.V11.notes.length > 0, `${name}: V11 not_run should explain why`);
  }
  const count = await verifyBundle(readJson('mutations/count-altered.json').bundle);
  assert.equal(count.checks.V10.status, 'pass');
  assert.equal(count.checks.V11.status, 'fail');
});

test('verify: V14 note distinguishes absent tally from failed prerequisite tally check', async () => {
  const absent = tiny();
  absent.log = absent.log.slice(0, -1);
  const rAbsent = await verifyBundle(absent, { allowNoLog: true });
  assert.equal(rAbsent.checks.V14.status, 'not_run');
  assert.deepEqual(rAbsent.checks.V14.notes, ['no tally record in the bundle']);

  for (const name of ['aggregate-altered.json', 'tally-wrong-ctx.json']) {
    const r = await verifyBundle(readJson(`mutations/${name}`).bundle, { allowNoLog: true });
    assert.equal(r.checks.V14.status, 'not_run', name);
    assert.ok(r.checks.V14.notes.includes('prerequisite tally check did not pass'), `${name}: ${JSON.stringify(r.checks.V14.notes)}`);
    assert.ok(!r.checks.V14.notes.includes('no tally record in the bundle'), name);
  }
});

test('verify: boardWitness uses structured rule codes (recognizes QV_BOARD_ROLLBACK, ignores English words in detail)', async () => {
  // Case A: zero-witness election with a rollback pinned checkpoint -> board.verifyLog emits QV_BOARD_ROLLBACK.
  const seed = 'audit-rollback-rule-code';
  const sim = await setup({
    seed, n: 2, t: 2, voters: 3, boundLog: true, witnessQuorum: 0,
    contests: defaultContests().filter((c) => c.id === 'budget'),
  });
  for (let i = 0; i < 3; i++) castBallot(sim, i, { budget: [i === 2 ? 'no' : 'yes'] });
  closeElection(sim);
  publishTally(sim, [1, 2]);
  const bundle = bundleOf(sim) as ElectionBundle;
  const logKey = kp(seed, 'log');
  const bv = buildBoard(sim, bundle, [{ size: bundle.log.at(-1)!.seq + 1 }], {
    logKey, witnessPolicy: { quorum: 0, noneAcknowledged: true, witnesses: [] },
  });
  const futurePin = signCheckpoint(bv.origin, bv.tree.size + 5, new Uint8Array(32).fill(9), logKey.secretKey, logKey.publicKey);
  const rollbackReport = await verifyBundle({ ...bundle, board: bv.json }, { pinnedCheckpoint: futurePin });
  assert.equal(rollbackReport.verdict, 'FAIL');
  assert.ok(rollbackReport.board?.failures.some((f) => f.rule === 'QV_BOARD_ROLLBACK'));
  assert.equal(rollbackReport.chk['chk.board.witness'], 'fail');

  // Case B: non-witness rule whose English detail contains "witness" and "checkpoint" must NOT classify as witness failure.
  const target = new URL('../src/verify.ts', import.meta.url).href;
  const fixture = join(VECTORS, 'elections', 'log-layer-4v');
  const script = `
    import { mock } from 'node:test';
    import { readFileSync } from 'node:fs';
    const original = await import('@quietvote/board');
    mock.module('@quietvote/board', {
      namedExports: {
        ...original,
        verifyLog() {
          return {
            integrity: 'FAILED', treeSize: 24,
            witnessed: { have: 2, k: 2, latest: true }, redacted: 0,
            failures: [{ seq: 1, rule: 'QV_BOARD_AUTHOR_UNRESOLVED', detail: 'author key for witness checkpoint helper unresolved' }],
            warnings: [], manifestHash: undefined, pinnedCheckpoint: undefined,
          };
        },
      },
    });
    const { verifyBundle } = await import(${JSON.stringify(target)});
    const base = ${JSON.stringify(fixture)};
    const input = { ...JSON.parse(readFileSync(base + '/bundle.json', 'utf8')), board: JSON.parse(readFileSync(base + '/board.json', 'utf8')) };
    const bb = input.manifest.body.bb;
    input.board.policy.witness_policy = { quorum: bb.witness_quorum, none_acknowledged: false,
      witnesses: bb.witnesses.map((w) => ({ name: w.name, alg: 'ed25519', pk_b64: Buffer.from(w.pk, 'hex').toString('base64') })) };
    console.log(JSON.stringify(await verifyBundle(input)));
  `;
  const stdout = execFileSync(process.execPath, ['--experimental-test-module-mocks', '--input-type=module', '-e', script], {
    cwd: ROOT, encoding: 'utf8', timeout: 90_000, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const detailReport = JSON.parse(stdout) as VerifierReport;
  assert.equal(detailReport.verdict, 'FAIL');
  assert.equal(detailReport.chk['chk.board.append_only'], 'fail');
  assert.equal(detailReport.chk['chk.board.witness'], 'not_run');
});

test('verify: orphaned log-evidence options without a board never return PASS even with allowNoLog: true', async () => {
  const b = tiny();
  const cases: [string, Parameters<typeof verifyBundle>[1]][] = [
    ['witnesses', { allowNoLog: true, witnesses: [{ name: 'w1', pk: '11'.repeat(32) }] }],
    ['extraAuthorKeys', { allowNoLog: true, extraAuthorKeys: ['22'.repeat(32)] }],
    ['receipts', { allowNoLog: true, receipts: [{ receipt: {}, voter: '33'.repeat(32) }] }],
    ['observedCheckpoints', { allowNoLog: true, observedCheckpoints: ['note'] }],
    ['pinnedCheckpoint', { allowNoLog: true, pinnedCheckpoint: 'pin' }],
  ];
  for (const [label, opts] of cases) {
    const r = await verifyBundle(b, opts);
    assert.equal(r.verdict, 'INCOMPLETE', `${label}: must not PASS when log-bound evidence is unchecked`);
    assert.ok(r.caveats.some((c) => c.includes('not checked: the bundle carries no board log export')), `${label}: ${JSON.stringify(r.caveats)}`);
    assert.equal(r.reportHash, hashReport(r), label);
  }
  // Empty arrays with allowNoLog: true still permit explicit content-only PASS.
  const emptyOpts = await verifyBundle(b, { allowNoLog: true, witnesses: [], extraAuthorKeys: [], receipts: [], observedCheckpoints: [] });
  assert.equal(emptyOpts.verdict, 'PASS');
  // Fatal bundle with orphaned log options retains FAIL precedence.
  const fatal = await verifyBundle(readJson('mutations/manifest-field-flip.json').bundle, { allowNoLog: true, extraAuthorKeys: ['22'.repeat(32)] });
  assert.equal(fatal.verdict, 'FAIL');
});

test('verify/report: surfaces countedBallots and sorted distinct finding codes summary', async () => {
  const good = await verifyBundle(tiny(), { allowNoLog: true });
  assert.equal(good.verdict, 'PASS');
  assert.ok(Array.isArray(good.countedBallots));
  assert.equal(good.countedBallots.length, good.counts.counted);
  for (const entry of good.countedBallots) {
    assert.match(entry.voter, /^[0-9a-f]{64}$/);
    assert.match(entry.code, /^[0-9a-f]{64}$/);
  }
  assert.deepEqual(good.codes, []);
  assert.equal(good.reportHash, hashReport(good));

  const bad = await verifyBundle(readJson('canary/canary-election.json'));
  assert.deepEqual(bad.codes, [...new Set(bad.findings.map((f) => f.code))].sort());
  assert.ok((bad.codes?.length ?? 0) > 0);
  assert.equal(bad.reportHash, hashReport(bad));

  const rejected = await verifyBundle('not json');
  assert.deepEqual(rejected.codes, ['E_SCHEMA']);
  assert.equal(rejected.reportHash, hashReport(rejected));
});

// ---------------------------------------------------------------- Task 4: main.ts & format.ts

test('main: supports --manifest-hash=<hex>, --pin-file=<path>, and strict upfront 64-hex validation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qv-main-opts-'));
  const run = async (argv: string[]) => {
    let out = '';
    let err = '';
    const code = await verifierMain(argv, { out: (s) => { out += s; }, err: (s) => { err += s; } });
    return { code, out, err };
  };
  try {
    const bundlePath = join(dir, 'tiny.json');
    const b = tiny();
    writeFileSync(bundlePath, JSON.stringify(b));

    // --manifest-hash=<hex> accepted and pins manifestHashSource to caller
    const ok = await run([bundlePath, `--manifest-hash=${b.manifest_hash}`, '--content-only', '--skip-selftest', '--json']);
    assert.equal(ok.code, 0, ok.err);
    const rep = JSON.parse(ok.out) as VerifierReport;
    assert.equal(rep.verdict, 'PASS');
    assert.equal(rep.manifestHashSource, 'caller');
    assert.equal(rep.manifestHash, b.manifest_hash);

    // Upfront strict validation before reading missing file; never consumes --json as value
    const missing = join(dir, 'does-not-exist.json');
    for (const badArgs of [
      [missing, '--manifest-hash'],
      [missing, '--manifest-hash', '--json'],
      [missing, '--manifest-hash='],
      [missing, '--manifest-hash=1234'],
      [missing, `--manifest-hash=${'AA'.repeat(32)}`],
      [missing, `--manifest-hash=${'g'.repeat(64)}`],
      [missing, '--pin-file'],
      [missing, '--pin-file', '--json'],
      [missing, '--pin-file='],
    ]) {
      const r = await run(badArgs);
      assert.equal(r.code, 2, `${JSON.stringify(badArgs)}: out=${r.out} err=${r.err}`);
    }

    // --pin-file=<path> works on a board-backed bundle
    const ctrl = boardCanaryControl();
    const ctrlPath = join(dir, 'ctrl.json');
    const pinPath = join(dir, 'pin.txt');
    writeFileSync(ctrlPath, JSON.stringify(ctrl));
    writeFileSync(pinPath, ctrl.board.checkpoints.at(-1)!);
    const pinned = await run([ctrlPath, `--pin-file=${pinPath}`, '--skip-selftest', '--json']);
    assert.equal(pinned.code, 0, pinned.err);
    assert.equal(JSON.parse(pinned.out).verdict, 'PASS');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('main: wires --board, --receipts, --observed, and --witnesses into verifierMain', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qv-main-log-'));
  const run = async (argv: string[]) => {
    let out = '';
    let err = '';
    const code = await verifierMain(argv, { out: (s) => { out += s; }, err: (s) => { err += s; } });
    return { code, out, err };
  };
  try {
    const ctrl = boardCanaryControl();
    const { board, ...bareElection } = ctrl;
    const vecs = readJson('elections/log-layer-4v/vectors.json').vectors as any[];
    const honestVec = vecs.find((v) => v.id === 'log-honest-witnessed');
    const brokenVec = vecs.find((v) => v.id === 'receipt-broken-promise-dropped-revote');

    const bundlePath = join(dir, 'bundle.json');
    const boardPath = join(dir, 'board.json');
    const receiptsPath = join(dir, 'receipts.json');
    const brokenPath = join(dir, 'broken.json');
    const observedPath = join(dir, 'observed.json');
    const combinedPath = join(dir, 'combined.json');

    writeFileSync(bundlePath, JSON.stringify(bareElection));
    writeFileSync(boardPath, JSON.stringify(board));
    writeFileSync(receiptsPath, JSON.stringify(honestVec.input.receipts));
    writeFileSync(brokenPath, JSON.stringify(brokenVec.input.receipts));
    writeFileSync(observedPath, JSON.stringify(honestVec.input.observed));
    writeFileSync(combinedPath, JSON.stringify(ctrl));

    // Full pass with --board, --receipts, --observed (both space and = forms)
    const ok = await run([
      bundlePath, '--board', boardPath, `--receipts=${receiptsPath}`, '--observed', observedPath, '--skip-selftest', '--json',
    ]);
    assert.equal(ok.code, 0, ok.err);
    const rep = JSON.parse(ok.out) as VerifierReport;
    assert.equal(rep.verdict, 'PASS');
    assert.equal(rep.checks.V4.status, 'pass');
    assert.equal(rep.log?.receipt_claims, honestVec.input.receipts.length);
    assert.equal(rep.log?.observed_heads, honestVec.input.observed.length);

    // Broken log-signed promise via --receipts against adversarial view -> FAIL (exit 1)
    const advBundle = readJson('elections/log-layer-4v/adv-bundle.json');
    const advBoard = readJson('elections/log-layer-4v/adv-board.json');
    advBoard.policy.witness_policy = board.policy.witness_policy;
    const advBundlePath = join(dir, 'adv-bundle.json');
    const advBoardPath = join(dir, 'adv-board.json');
    writeFileSync(advBundlePath, JSON.stringify(advBundle));
    writeFileSync(advBoardPath, JSON.stringify(advBoard));
    const broken = await run([advBundlePath, `--board=${advBoardPath}`, '--receipts', brokenPath, '--skip-selftest', '--json']);
    assert.equal(broken.code, 1, broken.err);
    const brokenRep = JSON.parse(broken.out) as VerifierReport;
    assert.equal(brokenRep.verdict, 'FAIL');
    assert.ok(brokenRep.codes?.includes('E_LOG_RECEIPT'));

    // --witnesses used when manifest lists no witnesses
    const seed = 'main-cli-witnesses';
    const [w1, w2] = witnessKeys(seed);
    const sim = await setup({
      seed, n: 2, t: 2, voters: 3, boundLog: true, witnessQuorum: 2,
      contests: defaultContests().filter((c) => c.id === 'budget'),
    });
    for (let i = 0; i < 3; i++) castBallot(sim, i, { budget: [i === 2 ? 'no' : 'yes'] });
    closeElection(sim);
    publishTally(sim, [1, 2]);
    const nlBundle = bundleOf(sim) as ElectionBundle;
    const vo = isoSec(nlBundle.manifest.body.voting_open);
    const vc = isoSec(nlBundle.manifest.body.voting_close);
    const cos = (ts: number) => [{ name: 'w1', key: w1!, ts }, { name: 'w2', key: w2!, ts }];
    const heads: Head[] = [
      { size: sim.openSeq!, cosigs: cos(vo - 3600) },
      { size: sim.closeSeq!, cosigs: cos(vo + 3600) },
      { size: sim.closeSeq! + 1, cosigs: cos(vc + 60) },
      { size: nlBundle.log.at(-1)!.seq + 1, cosigs: cos(vc + 120) },
    ];
    const policy: WitnessPolicy = {
      quorum: 2, noneAcknowledged: false,
      witnesses: [
        { name: 'w1', alg: 'ed25519', publicKey: w1!.publicKey },
        { name: 'w2', alg: 'ed25519', publicKey: w2!.publicKey },
      ],
    };
    const nlBoard = buildBoard(sim, nlBundle, heads, { logKey: kp(seed, 'log'), witnessPolicy: policy }).json;
    const nlBundlePath = join(dir, 'nl-bundle.json');
    const nlBoardPath = join(dir, 'nl-board.json');
    const witnessesPath = join(dir, 'witnesses.json');
    writeFileSync(nlBundlePath, JSON.stringify(nlBundle));
    writeFileSync(nlBoardPath, JSON.stringify(nlBoard));
    writeFileSync(witnessesPath, JSON.stringify([
      { name: 'w1', pk: bytesToHex(w1!.publicKey) },
      { name: 'w2', pk: bytesToHex(w2!.publicKey) },
    ]));
    const witOk = await run([nlBundlePath, '--board', nlBoardPath, '--witnesses', witnessesPath, '--skip-selftest', '--json']);
    assert.equal(witOk.code, 0, witOk.err);
    const witRep = JSON.parse(witOk.out) as VerifierReport;
    assert.equal(witRep.verdict, 'PASS');
    assert.equal(witRep.log?.witness_keys, 'caller');

    // --board refuses to replace a board already embedded in the input bundle or .qvb archive (exit 2)
    const conflict = await run([combinedPath, '--board', boardPath, '--skip-selftest']);
    assert.equal(conflict.code, 2, conflict.err);
    const qvb = await getArchive();
    const qvbPath = join(dir, 'snapshot.qvb');
    writeFileSync(qvbPath, qvb.bytes);
    const qvbConflict = await run([qvbPath, '--board', boardPath, '--skip-selftest']);
    assert.equal(qvbConflict.code, 2, qvbConflict.err);

    // Orphaned --receipts without a board cannot PASS even with --content-only (exit 3)
    const orphaned = await run([bundlePath, '--receipts', receiptsPath, '--content-only', '--skip-selftest', '--json']);
    assert.equal(orphaned.code, 3, orphaned.err);
    assert.equal(JSON.parse(orphaned.out).verdict, 'INCOMPLETE');

    // Unreadable or malformed option files return exit 4
    assert.equal((await run([bundlePath, '--board', join(dir, 'missing.json'), '--skip-selftest'])).code, 4);
    const badJsonPath = join(dir, 'bad.json');
    writeFileSync(badJsonPath, '{"not":"array"}');
    assert.equal((await run([bundlePath, '--board', boardPath, '--receipts', badJsonPath, '--skip-selftest'])).code, 4);
    assert.equal((await run([bundlePath, '--board', boardPath, '--observed', badJsonPath, '--skip-selftest'])).code, 4);
    assert.equal((await run([bundlePath, '--board', boardPath, '--witnesses', badJsonPath, '--skip-selftest'])).code, 4);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('format: renders board tree size / witness quorum details and explicit summary count for >5 notes', async () => {
  const rep = await verifyBundle(boardCanaryControl(), { pinnedManifestHash: boardCanaryControl().manifest_hash });
  const text = formatReport(rep);
  assert.match(text, /board \(QV-18\):.*tree size 24.*witness quorum 2\/2/);

  // Report with 8 notes on V4 shows first 5 plus an explicit omitted/total count summary, and self-test FAIL/INCOMPLETE breakdown.
  const manyNotes: VerifierReport = {
    ...rep,
    checks: {
      ...rep.checks,
      V4: {
        ...rep.checks.V4,
        notes: Array.from({ length: 8 }, (_, i) => `note-${i + 1}`),
      },
    },
    selfTest: { ok: true, control: true, total: 44, rejected: 44, failed: 40, incomplete: 1, failures: [] },
  };
  const rendered = formatReport(manyNotes);
  assert.ok(rendered.includes('note-5'));
  assert.ok(!rendered.includes('note-6'));
  assert.match(rendered, /3 additional notes omitted/);
  assert.match(rendered, /8 total/);
  assert.match(rendered, /40 FAIL, 1 INCOMPLETE/);
});
