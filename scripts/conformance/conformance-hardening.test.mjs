// Hardening tests for scripts/conformance (api-surface, judge, run, tree, check-claims).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { differences, surface } from './api-surface.mjs';
import { judge, PROFILES } from './judge.mjs';
import { buildReport, main as runMain } from './run.mjs';
import { loadTree, TreeError } from './tree.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const RUN_SCRIPT = join(ROOT, 'scripts', 'conformance', 'run.mjs');
const CLAIMS_SCRIPT = join(ROOT, 'scripts', 'conformance', 'check-claims.mjs');
const API_SURFACE_SCRIPT = join(ROOT, 'scripts', 'conformance', 'api-surface.mjs');
const API_SURFACE_LOCK = join(ROOT, 'scripts', 'conformance', 'api-surface.json');

const sha = (...parts) => parts.reduce((h, p) => h.update(p), createHash('sha256')).digest();

function merkleRoot(leaves) {
  if (leaves.length === 0) return sha();
  if (leaves.length === 1) return leaves[0];
  let k = 1;
  while (k * 2 < leaves.length) k *= 2;
  return sha(Uint8Array.of(1), merkleRoot(leaves.slice(0, k)), merkleRoot(leaves.slice(k)));
}

function buildVectorTree(t, filesMap) {
  const dir = mkdtempSync(join(tmpdir(), 'qv-conformance-harden-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const listed = Object.keys(filesMap).sort().map((path) => ({ path, sha256: sha(filesMap[path]).toString('hex') }));
  const leaves = listed.map((f) => sha(Uint8Array.of(0), `${f.path}\n${f.sha256}`));
  const root = merkleRoot(leaves).toString('hex');
  const all = { ...filesMap, 'MANIFEST.json': JSON.stringify({ protocol_version: 'qv1', merkle_root_sha256_rfc9162: root, files: listed }) };
  for (const [rel, body] of Object.entries(all)) {
    mkdirSync(join(dir, rel, '..'), { recursive: true });
    writeFileSync(join(dir, rel), body);
  }
  return dir;
}

const SIMPLE_VECTORS = JSON.stringify({
  format_version: 1,
  protocol_version: 'qv1',
  operation: 'hash.sha256',
  vectors: [
    { id: 'v-good', input: { value: 'good' }, expect: { ok: true, output: { n: 1 } } },
    { id: 'v-bad', input: { value: 'bad' }, expect: { ok: false, error: 'E_SIG' } },
  ],
});

const COUNTING_ADAPTER = `
const fs = require('node:fs');
const counterFile = process.argv[2];
const mode = process.argv[3];
const claims = process.argv[4] ? process.argv[4].split(',') : [];
fs.appendFileSync(counterFile, '1\\n');
let buffer = '';
process.stdin.on('data', (d) => {
  buffer += d;
  for (let nl = buffer.indexOf('\\n'); nl !== -1; nl = buffer.indexOf('\\n')) {
    const m = JSON.parse(buffer.slice(0, nl));
    buffer = buffer.slice(nl + 1);
    const send = (v) => process.stdout.write(JSON.stringify(v) + '\\n');
    if (m.hello) {
      send({ impl: 'counting-' + mode, version: '0', protocol_versions: ['qv1'], profiles: claims });
      continue;
    }
    if (mode === 'fail-bad' && m.input.value === 'bad') {
      send({ id: m.id, ok: true, output: {} });
    } else if (m.input.value === 'good') {
      send({ id: m.id, ok: true, output: { n: 1 } });
    } else {
      send({ id: m.id, ok: false, error: 'E_SIG' });
    }
  }
});
`;

// ---- api-surface.mjs ----

test('api-surface: surface() matches checked-in lock and differences() catches added/removed exports', () => {
  const locked = JSON.parse(readFileSync(API_SURFACE_LOCK, 'utf8'));
  const current = surface();
  assert.deepEqual(Object.keys(current).sort(), ['@quietvote/board', '@quietvote/crypto', '@quietvote/protocol', '@quietvote/verifier']);
  assert.deepEqual(differences(locked, current), []);

  const withAdded = structuredClone(locked);
  withAdded['@quietvote/crypto'].values.push('undocumentedHelper');
  withAdded['@quietvote/verifier'].types.push('ExtraType');
  withAdded['@quietvote/board'].entryPoints.push('./extra');
  const addedDiffs = differences(locked, withAdded);
  assert.ok(addedDiffs.includes('@quietvote/crypto values: added undocumentedHelper'));
  assert.ok(addedDiffs.includes('@quietvote/verifier types: added ExtraType'));
  assert.ok(addedDiffs.includes('@quietvote/board entryPoints: added ./extra'));

  const withRemoved = structuredClone(locked);
  const removedValue = withRemoved['@quietvote/protocol'].values.pop();
  const removedDiffs = differences(locked, withRemoved);
  assert.deepEqual(removedDiffs, [`@quietvote/protocol values: removed ${removedValue}`]);

  const cli = spawnSync(process.execPath, [API_SURFACE_SCRIPT], { encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, /api-surface: unchanged/);
});

// ---- judge.mjs ----

test('judge: election FAIL checks expected error codes, codeMap bridges, codeMismatch and strict_error', () => {
  const baseCase = {
    id: 'election-fail',
    op: 'verify.election',
    file: 'elections/bad/bundle.json',
    kind: 'election',
    input: { path: 'elections/bad/bundle.json' },
    expect: {
      verdict: 'FAIL',
      checks: { 'chk.manifest.hash': 'pass', 'chk.ballots.valid': 'fail' },
      codes: ['E_BALLOT_PROOF'],
    },
    tags: [],
  };
  const codeMap = { E_BALLOT_PROOF: 'ERR_PROOF_INVALID' };

  // Exact error code passes cleanly with no codeMismatch.
  const exact = judge(baseCase, { response: { ok: false, error: 'E_BALLOT_PROOF', failed_checks: ['chk.ballots.valid'] } }, codeMap);
  assert.deepEqual(exact, { status: 'passed' });

  // Mapped code passes cleanly with no codeMismatch.
  const mapped = judge(baseCase, { response: { ok: false, error: 'ERR_PROOF_INVALID', failed_checks: ['chk.ballots.valid'] } }, codeMap);
  assert.deepEqual(mapped, { status: 'passed' });

  // Different rejection code produces a codeMismatch warning on non-strict vectors.
  const mismatch = judge(baseCase, { response: { ok: false, error: 'E_OTHER', failed_checks: ['chk.ballots.valid'] } }, codeMap);
  assert.deepEqual(mismatch, { status: 'passed', codeMismatch: { expected_error: 'E_BALLOT_PROOF', actual_error: 'E_OTHER' } });

  // buildReport records election code_mismatch counts.
  const report = buildReport(
    { cases: [baseCase], codeMap, manifestRoot: '00'.repeat(32) },
    PROFILES.P1,
    { info: { impl: 'test', version: '0' }, outcomes: [{ response: { ok: false, error: 'E_OTHER', failed_checks: ['chk.ballots.valid'] } }] },
    { date: '2026-01-01T00:00:00Z' },
  );
  assert.equal(report.profile_passed, true);
  assert.equal(report.results.code_mismatch, 1);
  assert.equal(report.code_mismatches.length, 1);
  assert.equal(report.code_mismatches[0].expected_error, 'E_BALLOT_PROOF');
  assert.equal(report.code_mismatches[0].actual_error, 'E_OTHER');

  // Strict tag turns a wrong election error code into a failure.
  const strictCase = { ...baseCase, tags: ['strict_error'] };
  const strictFail = judge(strictCase, { response: { ok: false, error: 'E_OTHER', failed_checks: ['chk.ballots.valid'] } }, codeMap);
  assert.equal(strictFail.status, 'failed');
  assert.equal(strictFail.strict, true);
  assert.match(strictFail.reason, /strict_error/);

  // Election FAIL without e.codes remains compatible (e.g. canary expected-report.json).
  const noCodesCase = { ...baseCase, expect: { verdict: 'FAIL', checks: { 'chk.ballots.valid': 'fail' } } };
  assert.deepEqual(
    judge(noCodesCase, { response: { ok: false, error: 'E_ANY', failed_checks: ['chk.ballots.valid'] } }, codeMap),
    { status: 'passed' },
  );

  // E_IO is treated as an adapter error, never a protocol rejection.
  const ioErr = judge(noCodesCase, { response: { ok: false, error: 'E_IO', failed_checks: ['chk.ballots.valid'] } }, codeMap);
  assert.equal(ioErr.status, 'failed');
  assert.equal(ioErr.reason, 'adapter error');
});

// ---- run.mjs ----

test('run: rejects unrecognized --profile names strictly while accepting all canonical names', async (t) => {
  const dir = buildVectorTree(t, { 'v1/a.json': SIMPLE_VECTORS });
  const workDir = mkdtempSync(join(tmpdir(), 'qv-conformance-work-'));
  t.after(() => rmSync(workDir, { recursive: true, force: true }));
  const fake = join(workDir, 'adapter.cjs');
  const counter = join(workDir, 'count.txt');
  writeFileSync(fake, COUNTING_ADAPTER);
  const out = join(workDir, 'report.json');

  for (const bad of ['P0-bogus', 'P1-extra', 'P2-foo', 'P3-bar', 'P0,P0-primitives', 'P0-primitives,P1-bogus', '']) {
    const r = spawnSync(process.execPath, [RUN_SCRIPT, '--tree', join(dir, 'v1'), '--profile', bad, '--out', out, '--', process.execPath, fake, counter, 'ok'], { encoding: 'utf8' });
    assert.equal(r.status, 2, `expected exit 2 for --profile ${JSON.stringify(bad)}, got ${r.status}: ${r.stderr}`);
  }

  for (const good of ['P0', 'P0-primitives', 'P1', 'P1-verifier', 'P2', 'P2-producer', 'P3', 'P3-trustee']) {
    const code = await runMain([
      '--tree', join(dir, 'v1'), '--profile', good, '--out', out, '--date', '2026-01-01T00:00:00Z',
      '--report-only', '--', process.execPath, fake, counter, 'ok',
    ]);
    assert.equal(code, 0, `expected canonical profile ${good} to be accepted`);
    const doc = JSON.parse(readFileSync(out, 'utf8'));
    assert.equal(doc.profile_claimed, PROFILES[good.slice(0, 2)].name);
  }
});

// ---- tree.mjs ----

test('tree: resolves nested subdirs up to 4 ancestors, preserves manifest verification and refuses deeper nesting', (t) => {
  const electionBundle = JSON.stringify({ manifest: {}, log: [], roll: [] });
  const electionExpect = JSON.stringify({ verdict: 'PASS', checks: {} });
  const dir = buildVectorTree(t, {
    'v1/other.json': SIMPLE_VECTORS,
    'v1/a/b/c/deep.json': SIMPLE_VECTORS,
    'v1/a/b/c/d/too-deep.json': SIMPLE_VECTORS,
    'v1/elections/demo/bundle.json': electionBundle,
    'v1/elections/demo/expected-report.json': electionExpect,
  });

  // 4 ancestors up: v1/a/b/c -> dir
  const nested = loadTree(join(dir, 'v1', 'a', 'b', 'c'));
  assert.deepEqual(nested.cases.map((c) => c.file), ['d/too-deep.json', 'd/too-deep.json', 'deep.json', 'deep.json']);

  // Direct election subdir (3 ancestors up): id falls back to directory basename, path is relative to tree.
  const directElection = loadTree(join(dir, 'v1', 'elections', 'demo'));
  assert.equal(directElection.cases.length, 1);
  assert.equal(directElection.cases[0].id, 'demo');
  assert.equal(directElection.cases[0].input.path, 'bundle.json');

  // 5 ancestors up exceeds the 4-ancestor bound.
  assert.throws(() => loadTree(join(dir, 'v1', 'a', 'b', 'c', 'd')), TreeError);

  // Tampering a sibling outside the requested subdir still fails full-manifest verification.
  appendFileSync(join(dir, 'v1', 'other.json'), ' ');
  assert.throws(() => loadTree(join(dir, 'v1', 'a', 'b', 'c')), /sha256 differs/);

  // Symlink anywhere under the manifest base is still rejected.
  const symDir = buildVectorTree(t, { 'v1/a/b/c/deep.json': SIMPLE_VECTORS });
  symlinkSync(join(symDir, 'v1', 'a', 'b', 'c', 'deep.json'), join(symDir, 'v1', 'link.json'));
  assert.throws(() => loadTree(join(symDir, 'v1', 'a', 'b', 'c')), /symbolic links/);
});

// ---- check-claims.mjs ----

test('check-claims: spawns a healthy adapter only once across handshake and vector execution', (t) => {
  const dir = buildVectorTree(t, { 'v1/a.json': SIMPLE_VECTORS });
  const workDir = mkdtempSync(join(tmpdir(), 'qv-conformance-claims-'));
  t.after(() => rmSync(workDir, { recursive: true, force: true }));
  const fake = join(workDir, 'adapter.cjs');
  writeFileSync(fake, COUNTING_ADAPTER);

  const runCheck = (mode, claims, name) => {
    const counter = join(workDir, `${name}.count`);
    const r = spawnSync(
      process.execPath,
      [CLAIMS_SCRIPT, '--tree', join(dir, 'v1'), '--', process.execPath, fake, counter, mode, claims],
      { encoding: 'utf8' },
    );
    const spawns = readFileSync(counter, 'utf8').trim().split('\n').filter(Boolean).length;
    return { ...r, spawns };
  };

  const pass = runCheck('ok', 'P0,P0-primitives', 'pass');
  assert.equal(pass.status, 0, pass.stdout + pass.stderr);
  assert.equal(pass.spawns, 1, `expected 1 spawn for passing claim check, got ${pass.spawns}`);
  assert.match(pass.stdout, /P0 holds/);

  const silent = runCheck('ok', '', 'silent');
  assert.equal(silent.status, 0, silent.stdout + silent.stderr);
  assert.equal(silent.spawns, 1);
  assert.match(silent.stdout, /claims no profile/);

  const overclaim = runCheck('fail-bad', 'P0', 'overclaim');
  assert.equal(overclaim.status, 1, overclaim.stdout + overclaim.stderr);
  assert.equal(overclaim.spawns, 1, `expected 1 spawn for over-claim check, got ${overclaim.spawns}`);
  assert.match(overclaim.stdout, /OVER-CLAIM P0: failed=1/);

  const bogus = runCheck('ok', 'P0-bogus', 'bogus');
  assert.equal(bogus.status, 1, bogus.stdout + bogus.stderr);
  assert.equal(bogus.spawns, 1);
  assert.match(bogus.stdout, /OVER-CLAIM P0-bogus: unknown profile/);
});
