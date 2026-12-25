// @verifies QV-07-REQ-065
// The real server process, started from a shell with the usual umask 022, creates owner-only files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bytesToHex, ed25519Keypair, sha256, utf8 } from '@quietvote/crypto';
import { World } from './helpers/world.ts';

const bin = fileURLToPath(new URL('../bin/qv-server.ts', import.meta.url));

test('every file the server creates is owner-only, also -wal, -shm and backups', { timeout: 60_000, skip: process.platform === 'win32' && 'no POSIX modes' }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'qv-modes-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dataDir = join(dir, 'data'), config = join(dir, 'config.json');
  const admin = ed25519Keypair(sha256(utf8('modes:admin')));
  writeFileSync(config, JSON.stringify({ dataDir, publicUrl: 'http://localhost', registrationMode: 'open', port: 0, adminKeys: [bytesToHex(admin.publicKey)] }));

  const usual = process.umask(0o022);
  const child = spawn(process.execPath, [bin, '--config', config], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  process.umask(usual);
  t.after(() => { child.kill('SIGKILL'); });
  const exited = once(child, 'close');
  const address = await new Promise<{ host: string; port: number }>((resolve, reject) => {
    child.stdout!.setEncoding('utf8').on('data', (chunk: string) => { if (chunk.startsWith('{')) resolve(JSON.parse(chunk.split('\n')[0]!)); });
    child.stderr!.resume();
    child.once('exit', (code) => reject(new Error(`server exited ${code}`)));
  });

  // A client only: this World starts no server of its own.
  const w = new World({ seed: 'modes', n: 3, t: 2, voters: 1 });
  t.after(() => rmSync(w.dir, { recursive: true, force: true })); // never started
  w.base = `http://${address.host}:${address.port}`;
  w.clock = Date.now();
  w.audience = `qv:${(await w.get('/api/v1/instance')).json.instance_id}@http://localhost`;
  await w.setupOrgAndElection();
  const backup = await w.signed('POST', '/api/v1/admin/backups', { scope: 'all' }, admin, w.idemKey());
  assert.equal(backup.status, 202, backup.text);
  for (let i = 0; i < 500 && (await w.signed('GET', `/api/v1/jobs/${backup.json.job_id}`, undefined, admin)).json.state !== 'done'; i++) await new Promise((r) => setTimeout(r, 10));

  const names: string[] = [];
  const open: string[] = [];
  for (const entry of readdirSync(dataDir, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    names.push(relative(dataDir, path));
    const mode = statSync(path).mode & 0o777;
    if ((mode & 0o077) !== 0) open.push(`${relative(dataDir, path)} ${mode.toString(8)}`);
  }
  for (const wanted of [/^control\.sqlite-wal$/, /^control\.sqlite-shm$/, /^elections\/.*\.sqlite-wal$/, /^elections\/.*\.sqlite-shm$/, /^backups\/.*\.sqlite$/]) {
    assert.ok(names.some((n) => wanted.test(n)), `no file matched ${wanted}: ${names.join(' ')}`);
  }
  assert.deepEqual(open, []);
  child.send('qv-server:shutdown');
  assert.deepEqual(await exited, [0, null]);
});

/** Runs a bin from a shell with umask 022 and reports the umask it ends with. */
function underUsualUmask(name: string, args: string[]): { status: number | null; stderr: string } {
  const report = "data:text/javascript,process.on('exit',()=>process.stderr.write('umask='+process.umask().toString(8)))";
  const usual = process.umask(0o022);
  try {
    const r = spawnSync(process.execPath, ['--import', report, fileURLToPath(new URL(`../bin/${name}`, import.meta.url)), ...args], { encoding: 'utf8', timeout: 30_000 });
    return { status: r.status, stderr: r.stderr };
  } finally { process.umask(usual); }
}

for (const name of ['qv-backup.ts', 'qv-migrate-archive.ts']) {
  test(`${name} takes the same umask as the server`, { skip: process.platform === 'win32' && 'no POSIX modes' }, () => {
    const r = underUsualUmask(name, ['--help']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /umask=77$/);
  });
}
