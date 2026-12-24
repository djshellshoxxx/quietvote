// QV-34-REQ-008: scripts/conformance/run.mjs against small fake adapters over a small generated tree.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const RUN = join(ROOT, 'scripts', 'conformance', 'run.mjs');

const sha = (...p: (string | Uint8Array)[]): Buffer => p.reduce((h, x) => h.update(x), createHash('sha256')).digest();

/** A tree with one positive and two negative vectors and a correct manifest. */
function tree(t: { after(f: () => void): void }, o: { strict?: boolean; op?: string } = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'qv-runner-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const vector = (id: string, value: string, expect: object, tags: string[] = []): object => ({ id, input: { value }, expect, tags });
  const files: Record<string, string> = {
    'v1/a.json': JSON.stringify({
      format_version: 1, protocol_version: 'qv1', operation: o.op ?? 'hash.sha256',
      vectors: [
        vector('good', 'good', { ok: true, output: { n: 1 } }),
        vector('bad', 'bad', { ok: false, error: 'E_SIG' }, o.strict ? ['strict_error'] : []),
        vector('bridge', 'bridge', { ok: false, error: 'E_CDS' }),
      ],
    }),
    'schema/error-codes.json': JSON.stringify({ map: { E_CDS: 'ERR_PROOF_INVALID' } }),
  };
  const listed = Object.keys(files).sort().map((path) => ({ path, sha256: sha(files[path]!).toString('hex') }));
  const leaf = listed.map((f) => sha(Uint8Array.of(0), `${f.path}\n${f.sha256}`));
  const root = sha(Uint8Array.of(1), leaf[0]!, leaf[1]!).toString('hex');
  files['MANIFEST.json'] = JSON.stringify({ protocol_version: 'qv1', merkle_root_sha256_rfc9162: root, files: listed });
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), body);
  }
  return dir;
}

// MODE selects the defect; with no defect the fake answers every vector correctly.
const FAKE = `
const mode = process.argv[2];
const claims = process.argv[3] ? process.argv[3].split(',') : [];
let buffer = '';
process.stdin.on('data', (d) => {
  buffer += d;
  for (let nl = buffer.indexOf('\\n'); nl !== -1; nl = buffer.indexOf('\\n')) {
    const m = JSON.parse(buffer.slice(0, nl));
    buffer = buffer.slice(nl + 1);
    const send = (v) => process.stdout.write(JSON.stringify(v) + '\\n');
    if (m.hello) {
      if (mode === 'no-handshake') process.exit(3);
      send({ impl: 'fake-' + mode, version: '0', protocol_versions: ['qv1'], profiles: claims });
      continue;
    }
    const v = m.input.value;
    const right = v === 'good' ? { id: m.id, ok: true, output: { n: 1 } }
      : { id: m.id, ok: false, error: v === 'bridge' ? 'ERR_PROOF_INVALID' : 'E_SIG' };
    if (mode === 'hang' && v === 'bad') return;
    if (mode === 'crash' && v === 'bad') process.exit(9);
    if (mode === 'wrong-id' && v === 'bad') send({ ...right, id: 'other' });
    else if (mode === 'extra' && v === 'bad') process.stdout.write(JSON.stringify(right) + '\\n' + JSON.stringify(right) + '\\n');
    else if (mode === 'trailing' && v === 'bridge') { send(right); process.stdin.on('end', () => send(right)); }
    else if (mode === 'accept' && v === 'bad') send({ id: m.id, ok: true, output: {} });
    else if (mode === 'code' && v === 'bad') send({ ...right, error: 'E_OTHER' });
    else if (mode === 'internal' && v === 'bad') send({ ...right, error: 'ERR_INTERNAL' });
    else if (mode === 'unsupported') send({ id: m.id, ok: false, error: 'ERR_UNSUPPORTED_OP' });
    else if (mode === 'oversize' && v === 'bad') process.stdout.write('x'.repeat(100000));
    else if (mode === 'garbage' && v === 'bad') process.stdout.write('not json\\n');
    else send(right);
  }
});
`;

function run(dir: string, mode: string, profile = 'P0', extra: string[] = []): { code: number; report: any; raw: string } {
  const fake = join(dir, '..', `${dir.split('/').at(-1)}.fake.cjs`);
  writeFileSync(fake, FAKE);
  const out = `${fake}.report.json`;
  rmSync(out, { force: true });
  const r = spawnSync(process.execPath, [RUN, '--tree', join(dir, 'v1'), '--profile', profile, '--out', out, '--date', '2026-01-01T00:00:00Z',
    '--timeout-ms', '3000', ...extra, '--', process.execPath, fake, mode], { encoding: 'utf8' });
  let raw = '';
  try { raw = readFileSync(out, 'utf8'); } catch { /* refused runs write no report */ }
  rmSync(fake, { force: true });
  rmSync(out, { force: true });
  return { code: r.status ?? -1, report: raw === '' ? undefined : JSON.parse(raw), raw };
}

test('a conforming adapter passes, deterministically, and the report makes no signature claim', (t) => {
  const dir = tree(t);
  const a = run(dir, 'ok');
  assert.equal(a.code, 0, a.raw);
  assert.equal(a.report.profile_passed, true);
  assert.deepEqual([a.report.results.total, a.report.results.passed, a.report.results.failed], [3, 3, 0]);
  assert.equal(a.report.vector_tree.manifest_signature_valid, false);
  assert.equal(a.report.impl.build_hash, null);
  assert.equal(run(dir, 'ok').raw, a.raw);
});

test('hang, crash, wrong id, extra output, internal error, garbage and oversize are failures, not passes', (t) => {
  const dir = tree(t);
  for (const [mode, reason] of [
    ['hang', /timeout/], ['crash', /exited/], ['wrong-id', /id does not match/], ['extra', /more than one|extra output|unsolicited/],
    ['internal', /adapter error/], ['garbage', /not a JSON object/], ['oversize', /size limit/],
  ] as const) {
    const r = run(dir, mode, 'P0', ['--max-response-bytes', '1000']);
    assert.equal(r.code, 1, mode);
    const bad = r.report.failures.find((f: any) => f.id === 'bad');
    assert.match(bad?.reason ?? '', reason, mode);
    // The runner restarts the adapter, so the vectors after the fault are still judged.
    assert.equal(r.report.results.passed, 2, mode);
  }
});

test('output written after the last response is a failure', (t) => {
  const r = run(tree(t), 'trailing');
  assert.equal(r.code, 1);
  assert.equal(r.report.failures.length, 1);
});

test('accepting a negative vector fails; another code is a warning unless the vector is strict_error', (t) => {
  const accepted = run(tree(t), 'accept');
  assert.equal(accepted.code, 1);
  assert.match(accepted.report.failures[0].reason, /accepted an input that must be rejected/);
  const warned = run(tree(t), 'code');
  assert.equal(warned.code, 0);
  assert.equal(warned.report.results.code_mismatch, 1);
  assert.deepEqual(warned.report.code_mismatches[0].actual_error, 'E_OTHER');
  const strict = run(tree(t, { strict: true }), 'code');
  assert.equal(strict.code, 1);
  assert.equal(strict.report.results.strict_error_mismatch, 1);
});

test('unsupported operations are never passes: they fail the claimed profile only when the op is in it', (t) => {
  const dir = tree(t);
  const inside = run(dir, 'unsupported', 'P0');
  assert.equal(inside.code, 1);
  assert.deepEqual([inside.report.results.not_implemented, inside.report.results.not_implemented_in_profile, inside.report.results.passed], [3, 3, 0]);
  const outside = run(tree(t, { op: 'ballot.encrypt' }), 'unsupported', 'P0');
  assert.equal(outside.code, 0);
  assert.deepEqual([outside.report.results.not_implemented, outside.report.results.not_implemented_in_profile, outside.report.results.passed], [3, 0, 0]);
  assert.equal(run(tree(t, { op: 'ballot.encrypt' }), 'unsupported', 'P2').code, 1);
  // An operation that no profile names is counted against every profile.
  assert.equal(run(tree(t, { op: 'new.operation' }), 'unsupported', 'P0').code, 1);
});

test('a failed handshake fails every vector', (t) => {
  const r = run(tree(t), 'no-handshake');
  assert.equal(r.code, 1);
  assert.deepEqual([r.report.results.failed, r.report.results.passed], [3, 0]);
});

test('a tree that disagrees with its manifest is refused before the implementation starts', (t) => {
  for (const damage of [
    (d: string) => appendFileSync(join(d, 'v1', 'a.json'), ' '),
    (d: string) => writeFileSync(join(d, 'v1', 'unlisted.json'), '{}'),
    (d: string) => rmSync(join(d, 'schema', 'error-codes.json')),
    (d: string) => symlinkSync(join(d, 'v1', 'a.json'), join(d, 'v1', 'link.json')),
    (d: string) => writeFileSync(join(d, 'MANIFEST.json'), readFileSync(join(d, 'MANIFEST.json'), 'utf8').replace(/"merkle_root_sha256_rfc9162":"../, '"merkle_root_sha256_rfc9162":"zz')),
  ]) {
    const dir = tree(t);
    damage(dir);
    const r = run(dir, 'ok');
    assert.equal(r.code, 4);
    assert.equal(r.report, undefined);
  }
});

test('usage errors exit 2', () => {
  for (const args of [[], ['--tree', 'x', '--profile', 'P9', '--', 'x'], ['--tree', 'x', '--profile', 'P0']]) {
    assert.equal(spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8' }).status, 2);
  }
});

test('several implementations in one call give a deterministic profile x implementation table', (t) => {
  const dir = tree(t);
  const fake = `${dir}.multi.cjs`;
  writeFileSync(fake, FAKE);
  t.after(() => { rmSync(fake, { force: true }); rmSync(`${fake}.json`, { force: true }); });
  const call = (...extra: string[]) => spawnSync(process.execPath, [RUN, '--tree', join(dir, 'v1'), '--profile', 'P0,P1', '--out', `${fake}.json`,
    '--date', '2026-01-01T00:00:00Z', ...extra, '--', process.execPath, fake, 'ok', ':::', process.execPath, fake, 'accept', ':::', process.execPath, fake, 'ok'], { encoding: 'utf8' });
  const a = call();
  assert.equal(a.status, 1, a.stderr);
  const raw = readFileSync(`${fake}.json`, 'utf8');
  const doc = JSON.parse(raw);
  assert.deepEqual(Object.keys(doc.support), ['P0-primitives', 'P1-verifier']);
  assert.deepEqual(doc.support['P0-primitives'], { 'fake-ok': 'pass', 'fake-accept': 'FAIL failed=1 missing=0 outside=0', 'fake-ok#3': 'pass' });
  assert.equal(doc.reports.length, 6);
  assert.match(a.stdout, /^profile +fake-ok +fake-accept +fake-ok#3$/m);
  assert.equal(call('--report-only').status, 0);
  assert.equal(readFileSync(`${fake}.json`, 'utf8'), raw);
  assert.equal(call('--build-hash', 'x').status, 2);
});

test('check-claims: a lying adapter is an over-claim; an honest or silent one is not', (t) => {
  const dir = tree(t);
  const fake = `${dir}.claims.cjs`;
  writeFileSync(fake, FAKE);
  t.after(() => rmSync(fake, { force: true }));
  const check = (mode: string, claims = '') => spawnSync(process.execPath,
    [join(ROOT, 'scripts', 'conformance', 'check-claims.mjs'), '--tree', join(dir, 'v1'), '--', process.execPath, fake, mode, claims], { encoding: 'utf8' });
  assert.equal(check('ok', 'P0,P1-verifier').status, 0);
  assert.equal(check('unsupported').status, 0);
  for (const [mode, claim] of [['accept', 'P0'], ['unsupported', 'P0'], ['crash', 'P1'], ['ok', 'P9'], ['no-handshake', 'P0']] as const) {
    const r = check(mode, claim);
    assert.equal(r.status, 1, `${mode} ${claim}: ${r.stdout}`);
  }
  assert.match(check('accept', 'P0').stdout, /OVER-CLAIM P0: failed=1/);
});
