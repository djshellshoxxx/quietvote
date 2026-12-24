// @verifies QV-18-REQ-024
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MerkleTree, b64, checkpointText, cosignLine, parseCheckpoint, signCheckpoint } from '@quietvote/board';
import { ed25519Keypair, sha256, utf8 } from '@quietvote/crypto';
import { openWitness, serveWitness, type Witness } from '../src/witness.ts';
import { World } from './helpers/world.ts';

const posix = process.platform !== 'win32';
const QV = fileURLToPath(new URL('../../cli/bin/qv.ts', import.meta.url));
const SERVER = fileURLToPath(new URL('../bin/qv-server.ts', import.meta.url));
const kp = (label: string) => ed25519Keypair(sha256(utf8(`witness-test/${label}`)));
const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');
const logKey = kp('log');
const ORIGIN = 'qv.test/election/1';

function tree(label: string, n: number): MerkleTree {
  const t = new MerkleTree();
  for (let i = 0; i < n; i++) t.appendLeaf(utf8(`${label}-${i}`));
  return t;
}
const main = tree('a', 12);
/** Shares the first 5 leaves with `main`, then diverges. */
function fork(): MerkleTree {
  const t = tree('a', 5);
  for (let i = 5; i < 12; i++) t.appendLeaf(utf8(`fork-${i}`));
  return t;
}
const note = (t: MerkleTree, size: number, origin = ORIGIN, key = logKey): string => signCheckpoint(origin, size, t.root(size), key.secretKey, key.publicKey);
const request = (old: number, t: MerkleTree, size: number, n = note(t, size), proof = old > 0 && old < size ? t.consistencyProof(old, size) : []): string =>
  `old ${old}\n${proof.map((p) => `${b64(p)}\n`).join('')}\n${n}`;

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'qv-witness-'));
  const config = join(dir, 'witness.json');
  const key = join(dir, 'witness.key');
  writeFileSync(config, JSON.stringify({ name: 'w.test', origins: [{ origin: ORIGIN, log_key: hex(logKey.publicKey) }] }), { mode: 0o600 });
  const made = spawnSync(process.execPath, [QV, 'keygen', '--no-passphrase', '--out', key], { encoding: 'utf8' });
  assert.equal(made.status, 0, made.stderr);
  const publicKey = (JSON.parse(readFileSync(key, 'utf8')) as { public_key: string }).public_key;
  const state = join(dir, 'state');
  const options = { configPath: config, keyPath: key, stateDir: state };
  return { dir, config, key, state, stateFile: join(state, 'witness-state.json'), publicKey, options, done: () => rmSync(dir, { recursive: true, force: true }) };
}
const send = (w: Witness, body: string) => w.addCheckpoint(utf8(body));
const now = () => 1_800_000_000_000;

test('cosigns only consistent growth and answers each refusal with its own status', { skip: !posix }, () => {
  const s = setup();
  try {
    const w = openWitness({ ...s.options, startAtZero: [ORIGIN], now });
    const good = send(w, request(0, main, 5));
    assert.equal(good.status, 200, good.body);
    assert.equal(good.body, cosignLineFor(s, main, 5));
    assert.equal(send(w, request(5, main, 8)).status, 200);
    assert.equal(send(w, request(8, main, 8)).status, 200, 'the same checkpoint again');

    assert.deepEqual(send(w, request(5, main, 9)), { status: 409, body: '8\n', type: 'text/x.tlog.size' });
    assert.equal(send(w, request(8, fork(), 8, note(fork(), 8), [])).status, 422, 'another root at the same size');
    assert.equal(send(w, request(8, fork(), 12)).status, 422, 'a forked history');
    assert.equal(send(w, request(5, main, 5)).status, 409, 'smaller, honest old size');
    assert.equal(send(w, request(8, main, 5, note(main, 5), [])).status, 400, 'smaller than old');
    assert.equal(send(w, request(8, main, 12, note(main, 12), [main.root(3)])).status, 422, 'bad proof');
    assert.equal(send(w, request(8, main, 12, note(main, 12), [])).status, 422, 'missing proof');
    assert.equal(send(w, request(8, main, 12, note(main, 12, ORIGIN, kp('other')))).status, 403);
    assert.equal(send(w, request(8, main, 12, note(main, 12, 'qv.test/election/2'))).status, 404);
    for (const bad of ['', 'old 8\n', `old 08\n\n${note(main, 12)}`, `new 8\n\n${note(main, 12)}`, `old 8\nnot-base64\n\n${note(main, 12)}`, `old 8\n${`${b64(main.root(1))}\n`.repeat(64)}\n${note(main, 12)}`]) {
      assert.equal(send(w, bad).status, 400, JSON.stringify(bad.slice(0, 30)));
    }
    assert.equal(w.addCheckpoint(new Uint8Array(20_000)).status, 413);
    assert.equal(send(w, request(8, main, 12)).status, 200, 'refusals did not move the head');
    w.close();
  } finally { s.done(); }
});

function cosignLineFor(s: { key: string }, t: MerkleTree, size: number): string {
  const seed = Buffer.from((JSON.parse(readFileSync(s.key, 'utf8')) as { seed: string }).seed, 'hex');
  const k = ed25519Keypair(seed);
  return cosignLine('w.test', k.secretKey, k.publicKey, checkpointText(ORIGIN, size, t.root(size)), now() / 1000);
}

test('a missing or damaged state file stops the start unless the override is typed', { skip: !posix }, () => {
  const s = setup();
  try {
    assert.throws(() => openWitness(s.options), /no saved head .*--start-at-zero qv\.test\/election\/1/);
    openWitness({ ...s.options, startAtZero: [ORIGIN] }).close();
    openWitness(s.options).close();
    assert.throws(() => openWitness({ ...s.options, startAtZero: [ORIGIN] }), /a head is already saved/);
    assert.throws(() => openWitness({ ...s.options, startAtZero: ['typo'] }), /not configured/);

    const saved = readFileSync(s.stateFile, 'utf8');
    rmSync(s.stateFile);
    assert.throws(() => openWitness(s.options), /no saved head/);
    for (const damaged of ['', saved.slice(0, -20), saved.replace('"size":0', '"size":7')]) {
      writeFileSync(s.stateFile, damaged);
      assert.throws(() => openWitness(s.options), /damaged/);
      assert.throws(() => openWitness({ ...s.options, startAtZero: [ORIGIN] }), /damaged/);
    }
    assert.throws(() => openWitness({ ...s.options, discardDamaged: true }), /no saved head/);
    writeFileSync(s.stateFile, 'x');
    openWitness({ ...s.options, discardDamaged: true, startAtZero: [ORIGIN] }).close();

    const w = openWitness(s.options);
    assert.throws(() => openWitness(s.options), /locked/, 'one process per state directory');
    mkdirSync(`${s.stateFile}.new`); // the state cannot be written: no cosignature leaves
    assert.equal(send(w, request(0, main, 5)).status, 500);
    rmdirSync(`${s.stateFile}.new`);
    assert.equal(send(w, request(0, main, 5)).status, 500, 'stays stopped until restarted');
    w.close();

    chmodSync(s.key, 0o640);
    assert.throws(() => openWitness(s.options), /owner-only/);
    chmodSync(s.key, 0o600);
    chmodSync(s.config, 0o666);
    assert.throws(() => openWitness(s.options), /writable/);
    chmodSync(s.config, 0o600);
    writeFileSync(s.config, JSON.stringify({ name: 'w.test', origins: [], auto_enroll: true }));
    assert.throws(() => openWitness(s.options), /unknown fields/);
  } finally { s.done(); }
});

test('over HTTP: loopback, limits, and two concurrent forks get exactly one cosignature', { skip: !posix }, async () => {
  const s = setup();
  const running = await serveWitness(openWitness({ ...s.options, startAtZero: [ORIGIN] }), '127.0.0.1', 0);
  const post = (body: string | Uint8Array<ArrayBuffer>, path = '/add-checkpoint') => fetch(running.url + path, { method: 'POST', body });
  try {
    assert.equal((await post(request(0, main, 5))).status, 200);
    for (let round = 0; round < 3; round++) {
      const old = [5, 7, 9][round]!;
      const left = tree('a', old); const right = tree('a', old);
      for (let i = old; i < old + 2; i++) { left.appendLeaf(utf8(`a-${i}`)); right.appendLeaf(utf8(`r-${i}`)); }
      const replies = await Promise.all([post(request(old, left, old + 2)), post(request(old, right, old + 2))]);
      const codes = replies.map((r) => r.status).sort();
      assert.deepEqual(codes, [200, 409], `round ${round}`);
      if (replies[0]!.status !== 200) break; // the head is now on the right-hand branch: later rounds would not share it
    }
    assert.equal((await post(new Uint8Array(100_000).fill(1)).then((r) => r.status, () => 413)), 413);
    assert.equal((await post('x', '/other')).status, 404);
    assert.equal((await fetch(`${running.url}/add-checkpoint`)).status, 404);
  } finally { await running.stop(); s.done(); }
});

test('a kill after the state write and before the reply cannot lead to a second history', { skip: !posix }, () => {
  const s = setup();
  try {
    openWitness({ ...s.options, startAtZero: [ORIGIN] }).close();
    const child = `import { openWitness } from ${JSON.stringify(pathToFileURL(fileURLToPath(new URL('../src/witness.ts', import.meta.url))).href)};
      const w = openWitness(${JSON.stringify(s.options)});
      const r = w.addCheckpoint(Buffer.from(process.argv[1]));
      if (r.status !== 200) process.exit(2);
      process.kill(process.pid, 'SIGKILL'); // the cosignature exists only in this process`;
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', child, request(0, main, 8)], { encoding: 'utf8', cwd: fileURLToPath(new URL('..', import.meta.url)) });
    assert.equal(run.signal, 'SIGKILL', run.stderr);
    assert.equal(run.stdout, '');
    assert.throws(() => openWitness(s.options), /locked/);
    rmdirSync(join(s.state, '.qv-server.lock')); // the documented operator recovery
    const w = openWitness(s.options);
    assert.deepEqual(send(w, request(0, fork(), 8)), { status: 409, body: '8\n', type: 'text/x.tlog.size' });
    assert.equal(send(w, request(8, fork(), 8, note(fork(), 8), [])).status, 422);
    assert.equal(send(w, request(8, main, 8)).status, 200);
    w.close();
  } finally { s.done(); }
});

async function listening(child: ChildProcess): Promise<string> {
  let text = '';
  let errors = '';
  child.stderr!.on('data', (d: Buffer) => { errors += d.toString(); });
  return new Promise((resolve, reject) => {
    child.stdout!.on('data', (d: Buffer) => { text += d.toString(); const at = /listening on (\S+)\n/.exec(text); if (at) resolve(at[1]!); });
    child.once('exit', (code) => reject(new Error(`witness exited ${code}: ${errors}`)));
  });
}

// The server does not yet submit checkpoints to witnesses itself (QV-18-REQ-021), so the test carries them across.
test('the real server reaches its quorum of 1 through `qv witness serve`', { skip: !posix, timeout: 600_000 }, async () => {
  const s = setup();
  const w = new World({ seed: 'witness-e2e', n: 3, t: 2, voters: 4, witnessQuorum: 1, freshConnections: true, server: { witnesses: [{ name: 'w.test', publicKey: s.publicKey }] } });
  let child: ChildProcess | undefined;
  try {
    await w.start(); await w.setupOrgAndElection(); await w.registerVoters();
    assert.equal((await w.publishManifest()).status, 201); await w.ceremony();
    const root = `/api/v1/elections/${w.electionId}/log`;
    const first = parseCheckpoint((await w.get(`${root}/checkpoint`)).text);
    assert.ok(first.ok);
    writeFileSync(s.config, JSON.stringify({ name: 'w.test', origins: [{ origin: first.value.origin, log_key: w.logPkHex }] }));
    const bin = join(s.dir, 'bin');
    mkdirSync(bin);
    symlinkSync(SERVER, join(bin, 'qv-server'));
    chmodSync(SERVER, 0o755);
    child = spawn(process.execPath, [QV, 'witness', 'serve', '--config', s.config, '--key', s.key, '--state-dir', s.state, '--port', '0', '--start-at-zero', first.value.origin],
      // The test server runs on its own clock and refuses future-dated cosignatures, so the process is given that clock.
      { env: { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}`, NODE_OPTIONS: `--import=data:text/javascript,Date.now=()=>${w.clock}` } });
    const url = await listening(child);
    let old = 0;
    const carry = async (): Promise<void> => {
      const note = (await w.get(`${root}/checkpoint`)).text;
      const parsed = parseCheckpoint(note);
      assert.ok(parsed.ok);
      const cp = parsed.value;
      const proof = old === 0 || old === cp.size ? [] : (await w.get(`${root}/proof/consistency?old=${old}&new=${cp.size}`)).json.path as string[];
      const reply = await fetch(`${url}/add-checkpoint`, { method: 'POST', body: `old ${old}\n${proof.map((p) => `${p}\n`).join('')}\n${note}` });
      const body = await reply.text();
      assert.equal(reply.status, 200, body);
      old = cp.size;
      const attached = await w.req('POST', `${root}/cosignatures`, { checkpoint_size: cp.size, lines: [body] });
      assert.deepEqual(attached.json.accepted, ['w.test'], attached.text);
    };
    assert.notEqual((await w.open()).status, 201, 'refused without the quorum');
    w.tick();
    await carry();
    assert.equal((await w.open()).status, 201);
    assert.equal((await w.cast(0, { budget: ['yes'], chair: ['ann'] })).status, 201);
    await carry();
    const info = (await w.get(`${root}/witnesses`)).json;
    assert.equal(info.quorum_met, true);
    assert.deepEqual(info.cosigners, ['w.test']);
  } finally {
    if (child && child.exitCode === null) { child.kill('SIGTERM'); await new Promise((r) => child!.once('exit', r)); }
    await w.stop();
    s.done();
  }
});
