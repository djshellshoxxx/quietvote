// QV-34 section 10.2: the TypeScript reference adapter. Framing bounds, refusals and tree confinement.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dispatch, MAX_REQUEST_BYTES, openTree, serve } from '../src/vectors-adapter.ts';

const VEC = fileURLToPath(new URL('../../../test-vectors/v1', import.meta.url));
const QV = fileURLToPath(new URL('../bin/qv.ts', import.meta.url));
const HELLO = JSON.stringify({ hello: 'qv-conformance', format_version: 1, protocol_version: 'qv1' });

async function session(input: string | string[], tree = openTree(VEC, true)): Promise<{ code: number; replies: any[]; logs: string }> {
  let out = '';
  let logs = '';
  const chunks = typeof input === 'string' ? [input] : input;
  const source = (async function* () { for (const c of chunks) yield Buffer.from(c); })();
  const code = await serve(tree, source, (s) => { out += s; }, (s) => { logs += s; });
  return { code, replies: out.split('\n').filter(Boolean).map((l) => JSON.parse(l)), logs };
}
const req = (id: string, op: string, input: unknown): string => JSON.stringify({ id, op, input });
const ask = (op: string, input: unknown, tree = openTree(VEC, true)): Promise<any> => dispatch({ id: 'x', op, input }, tree, () => {});

test('handshake, a known answer across split chunks, and a clean end of input', async () => {
  const line = `${HELLO}\n${req('a', 'hash.sha256', { msg_hex: '' })}\n`;
  const r = await session([line.slice(0, 10), line.slice(10, 90), line.slice(90)]);
  assert.equal(r.code, 0);
  assert.deepEqual(r.replies[0].protocol_versions, ['qv1']);
  assert.deepEqual(r.replies[1], { id: 'a', ok: true, output: { digest_hex: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' } });
});

test('a missing or wrong handshake ends the session', async () => {
  for (const first of [req('a', 'hash.sha256', { msg_hex: '' }), HELLO.replace('"format_version":1', '"format_version":2'), 'not json']) {
    const r = await session(`${first}\n${req('b', 'hash.sha256', { msg_hex: '' })}\n`);
    assert.equal(r.code, 2);
    assert.equal(r.replies.length, 1);
    assert.equal(r.replies[0].ok, false);
  }
  assert.equal((await session('')).code, 2);
});

test('unsupported operations, prototype names, malformed lines and envelopes are controlled errors', async () => {
  const r = await session([
    `${HELLO}\n`, `${req('1', 'blind.sign', {})}\n`, `${req('2', 'constructor', {})}\n`, '{"id":\n', '[1]\n',
    `${JSON.stringify({ id: '3', op: 'hash.sha256', input: {}, extra: 1 })}\n`, `${req('4', 'hash.sha256', { msg_hex: 'zz' })}\n`,
  ]);
  assert.equal(r.code, 0);
  assert.deepEqual(r.replies.slice(1).map((x) => [x.id, x.ok, x.error]), [
    ['1', false, 'ERR_UNSUPPORTED_OP'], ['2', false, 'ERR_UNSUPPORTED_OP'], [undefined, false, 'E_PARSE'],
    [undefined, false, 'E_SCHEMA'], ['3', false, 'E_SCHEMA'], ['4', false, r.replies[6].error],
  ]);
  assert.match(r.replies[6].error, /^E_[A-Z_]+$/);
});

test('an oversized request line is refused and ends the session, with or without a newline', async () => {
  for (const tail of ['', '\n']) {
    const r = await session([`${HELLO}\n`, 'a'.repeat(MAX_REQUEST_BYTES), `a${tail}`]);
    assert.equal(r.code, 2);
    assert.equal(r.replies[1].error, 'ERR_REQUEST_TOO_LARGE');
  }
});

test('a crash inside an operation is ERR_INTERNAL with the reason on stderr only', async () => {
  const r = await session(`${HELLO}\n${req('a', 'hash.tagged', { label: 'x' })}\n${req('b', 'rules.evaluate', {})}\n`);
  assert.equal(r.replies[2].error, 'ERR_INTERNAL');
  assert.match(r.logs, /rules\.evaluate failed internally/);
});

test('file references cannot leave the tree: traversal, absolute paths, backslashes and symlinks', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qv-adapter-'));
  try {
    const root = join(dir, 'tree');
    cpSync(join(VEC, 'elections', 'tiny-yesno-3v'), join(root, 'ok'), { recursive: true });
    cpSync(join(VEC, 'elections', 'tiny-yesno-3v'), join(dir, 'outside'), { recursive: true });
    symlinkSync(join(dir, 'outside'), join(root, 'dirlink'));
    symlinkSync(join(dir, 'outside', 'bundle.json'), join(root, 'filelink.json'));
    writeFileSync(join(root, 'junk.json'), '{');
    const tree = openTree(root, true);
    assert.equal((await ask('verify.election', { path: 'ok/bundle.json' }, tree)).ok, true);
    for (const path of ['../outside/bundle.json', 'ok/../../outside/bundle.json', join(dir, 'outside', 'bundle.json'), 'ok\\bundle.json', '', 'ok//bundle.json']) {
      assert.equal((await ask('verify.election', { path }, tree)).error, 'E_SCHEMA', path);
    }
    for (const path of ['dirlink/bundle.json', 'filelink.json', 'absent.json']) {
      assert.equal((await ask('verify.election', { path }, tree)).error, 'E_IO', path);
    }
    assert.equal((await ask('verify.election', { path: 'ok' }, tree)).error, 'E_SCHEMA');
    assert.equal((await ask('verify.mutation', { path: 'junk.json' }, tree)).error, 'E_PARSE');
    assert.equal((await ask('verify.election', { path: 'ok/bundle.json', replace: {} }, tree)).error, 'E_SCHEMA');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('content-only scope is an explicit caller opt-in', async () => {
  const input = { path: 'elections/tiny-yesno-3v/bundle.json' };
  assert.equal((await ask('verify.election', input, openTree(VEC, true))).output.verdict, 'PASS');
  const strict = await ask('verify.election', input, openTree(VEC));
  assert.notEqual(strict.output?.verdict, 'PASS');
});

test('qv vectors adapter is wired into the command line', () => {
  const r = spawnSync(process.execPath, [QV, 'vectors', 'adapter', '--tree', VEC], { input: `${HELLO}\n`, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).impl, 'qv-ts-reference');
  assert.equal(spawnSync(process.execPath, [QV, 'vectors', 'adapter'], { encoding: 'utf8' }).status, 2);
});
