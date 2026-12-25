// @verifies QV-30-REQ-033
// Real `qv` and `qv-trustee` child processes: secrets are refused on the command line, never show up in any process
// argument list while the tool runs, and are not echoed when typed at a terminal (a pseudo-terminal from python3).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { bytesToHex, sha256 } from '@quietvote/crypto';
import { nodeIo } from '../src/io.ts';
import { BIN, ROOT, TINY, tmp, utf8, writePrivateFixture } from './helpers.ts';

const TRUSTEE = join(ROOT, 'packages/trustee/src/cli.ts');
const PASS = 'Zebra-orbit-kettle-91-plum-lantern';
const SEED = bytesToHex(sha256(utf8('vec-tiny/voter0')));
const posix = { skip: process.platform === 'win32' && 'python3 pty is POSIX only; on Windows only the prompt-order test runs: real terminal echo and the process argument list are NOT covered', timeout: 300_000 };

// Runs argv on a new pseudo-terminal, answers each prompt as soon as it appears and records, while the tool runs, the
// argument list of it and of every descendant.
const DRIVER = `
import json, os, pty, select, subprocess, sys, time
spec = json.loads(sys.argv[1])
pid, fd = pty.fork()
if pid == 0:
    os.execv(spec["argv"][0], spec["argv"])
out, seen, samples, status, sent = b"", set(), 0, None, 0
answers, offset, deadline = list(spec["answers"]), 0, time.time() + 120
def sample():
    global samples
    rows = [l.split(None, 2) for l in subprocess.run(["ps", "-A", "-ww", "-o", "pid=,ppid=,args="], capture_output=True, text=True).stdout.splitlines()]
    tree = {str(pid)}
    for _ in range(6):
        tree |= {r[0] for r in rows if len(r) == 3 and r[1] in tree}
    for r in rows:
        if len(r) == 3 and r[0] in tree:
            seen.add(r[2]); samples += 1
while time.time() < deadline:
    sample()
    if select.select([fd], [], [], 0.02)[0]:
        try: chunk = os.read(fd, 4096)
        except OSError: chunk = b""
        if not chunk: break
        out += chunk
        if answers and answers[0][0].encode() in out[offset:]:
            offset = len(out)
            sample()
            os.write(fd, answers.pop(0)[1].encode() + b"\\r"); sent += 1
if time.time() >= deadline: os.kill(pid, 9)
status = os.waitpid(pid, 0)[1]
print(json.dumps({"output": out.decode("utf-8", "replace"), "code": os.waitstatus_to_exitcode(status), "args": sorted(seen), "samples": samples, "sent": sent}))
`;

function onPty(argv: string[], answers: [string, string][]) {
  const r = spawnSync('python3', ['-c', DRIVER, JSON.stringify({ argv: [process.execPath, ...argv], answers })], { encoding: 'utf8', timeout: 150_000 });
  assert.equal(r.status, 0, r.stderr || String(r.error));
  return JSON.parse(r.stdout) as { output: string; code: number; args: string[]; samples: number; sent: number };
}

test('controls: the harness sees an echoed line and a secret placed in process arguments', posix, () => {
  const r = onPty(['-e', "process.stdout.write('say: ');process.stdin.once('data',()=>setTimeout(()=>process.exit(0),200))", PASS], [['say: ', PASS]]);
  assert.equal(r.sent, 1);
  assert.match(r.output, new RegExp(PASS), 'a cooked terminal echoes');
  assert.ok(r.args.some((a) => a.includes(PASS)), 'the argument capture sees the secret');
});

test('typed passphrases are not echoed and no secret reaches any process argument list', posix, () => {
  const dir = tmp();
  try {
    const key = join(dir, 'voter.key');
    const bundle = join(dir, 'trustee.qvt');
    const seedFile = join(dir, 'seed');
    const passFile = join(dir, 'pass');
    writePrivateFixture(seedFile, `${SEED}\n`);
    writePrivateFixture(passFile, `${PASS}\n`);
    const runs: [string, string[], [string, string][]][] = [
      ['qv keygen', [BIN, 'keygen', '--seed-file', seedFile, '--out', key], [['passphrase for the new key: ', PASS], ['repeat passphrase: ', PASS]]],
      ['qv ballot encrypt', [BIN, 'ballot', 'encrypt', '--election', TINY, '--key', key, '--select', 'budget=yes', '--out', join(dir, 'ballot.json')], [['passphrase for key ', PASS]]],
      ['qv keygen with a passphrase file', [BIN, 'keygen', '--seed-file', seedFile, '--passphrase-file', passFile, '--out', join(dir, 'second.key')], []],
      ['qv-trustee keygen', [TRUSTEE, 'keygen', '--bundle', bundle], [['Bundle passphrase: ', PASS], ['Confirm bundle passphrase: ', PASS]]],
      ['qv-trustee status', [TRUSTEE, 'status', '--bundle', bundle], [['Bundle passphrase: ', PASS]]],
    ];
    for (const [name, argv, answers] of runs) {
      const r = onPty(argv, answers);
      assert.equal(r.code, 0, `${name}: ${r.output}`);
      assert.equal(r.sent, answers.length, `${name} prompted`);
      assert.ok(r.samples > 0, `${name}: arguments were observed`);
      for (const secret of [PASS, SEED]) {
        assert.ok(!r.output.includes(secret), `${name} echoed a secret`);
        assert.ok(!r.args.some((a) => a.includes(secret)), `${name} put a secret in process arguments`);
      }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('secrets offered as arguments are refused, not repeated, and nothing is written', { timeout: 120_000 }, () => {
  const dir = tmp();
  try {
    const out = join(dir, 'out');
    const cases = [
      [BIN, 'keygen', '--passphrase', PASS, '--out', out], [BIN, 'keygen', `--passphrase=${PASS}`, '--out', out],
      [BIN, 'keygen', '--seed', SEED, '--out', out], [BIN, 'keygen', PASS, '--out', out],
      [BIN, 'ballot', 'encrypt', '--election', TINY, '--key', out, '--passphrase', PASS, '--out', out],
      [BIN, 'online', 'enroll', '--invite', PASS], [BIN, 'online', 'enroll', PASS],
      [TRUSTEE, 'keygen', '--bundle', out, '--passphrase', PASS], [TRUSTEE, 'keygen', '--bundle', out, `--passphrase=${PASS}`],
      [TRUSTEE, 'keygen', '--bundle', out, PASS],
    ];
    for (const argv of cases) {
      const r = spawnSync(process.execPath, argv, { encoding: 'utf8', timeout: 30_000 });
      const what = argv.slice(1).join(' ');
      assert.ok(r.status !== 0 && r.status !== null, what);
      for (const secret of [PASS, SEED]) assert.ok(!(r.stdout + r.stderr).includes(secret), `repeated a secret: ${what}`);
      assert.ok(!existsSync(out), what);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the prompt switches echo off before it asks, so an immediate answer cannot be echoed', async () => {
  const calls: string[] = [];
  const stdin = process.stdin as unknown as Record<string, unknown>;
  const saved = ['isTTY', 'setRawMode', 'resume', 'pause', 'on', 'off'].map((k) => [k, Object.getOwnPropertyDescriptor(stdin, k)] as const);
  const write = process.stderr.write;
  let data: ((d: Buffer) => void) | undefined;
  try {
    for (const [k, v] of Object.entries({ isTTY: true, setRawMode: (on: boolean) => void calls.push(`raw:${on}`), resume: () => {}, pause: () => {}, on: (_: string, f: (d: Buffer) => void) => { data = f; }, off: () => {} })) {
      Object.defineProperty(stdin, k, { value: v, configurable: true, writable: true });
    }
    process.stderr.write = ((s: string) => { calls.push(`write:${s}`); return true; }) as typeof process.stderr.write;
    const answer = nodeIo().prompt('ask: ');
    data!(Buffer.from('ok\r'));
    assert.equal(await answer, 'ok');
  } finally {
    process.stderr.write = write;
    for (const [k, d] of saved) { if (d) Object.defineProperty(stdin, k, d); else delete stdin[k]; }
  }
  assert.deepEqual(calls.slice(0, 2), ['raw:true', 'write:ask: ']);
});
