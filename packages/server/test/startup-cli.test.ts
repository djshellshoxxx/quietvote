// The launcher's offline subcommands: stable exit codes and output, no listener, no data created.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fullElection } from './helpers/full.ts';

const bin = fileURLToPath(new URL('../bin/qv-server.ts', import.meta.url));
const run = (...args: string[]) => spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8', timeout: 60_000 });
const config = (dir: string, dataDir: string): string => {
  const path = join(dir, 'server.json');
  writeFileSync(path, JSON.stringify({ dataDir, publicUrl: 'http://127.0.0.1:8080', registrationMode: 'closed' }));
  return path;
};

test('qv-server dispatches doctor and rebuild-projections', { timeout: 600_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'qv-cli-'));
  const w = await fullElection('startup-cli', { stopAt: 'READY' });
  try {
    await w.server.stop();
    const good = config(root, w.dir);
    const rebuilt = run('rebuild-projections', '--config', good);
    assert.equal(rebuilt.status, 0, rebuilt.stderr);
    assert.equal(JSON.parse(rebuilt.stdout).elections[0].status, 'match');
    const doctor = run('doctor', '--config', good, '--json');
    assert.equal(doctor.status, 1, doctor.stderr); // this instance has no backup
    assert.ok(JSON.parse(doctor.stdout).checks.some((c: { code: string }) => c.code === 'BACKUP_NONE'));

    const missing = config(root, join(root, 'absent'));
    const refused = run('rebuild-projections', '--config', missing);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /REBUILD_UNAVAILABLE/);
    assert.equal(existsSync(join(root, 'absent')), false);
    assert.equal(run('rebuild-projections').status, 2);
    assert.equal(run('doctor').status, 2);
    assert.match(run('--help').stdout, /rebuild-projections/);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(w.dir, { recursive: true, force: true });
  }
});
