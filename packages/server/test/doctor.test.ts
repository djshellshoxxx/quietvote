// QV-12-REQ-001: each misconfigured fixture fails with its specific code; doctor writes nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { doctorMain, runDoctor, type DoctorReport } from '../src/doctor.ts';
import { fullElection, waitJob } from './helpers/full.ts';
import { kp } from './helpers/world.ts';

/** A path as it looks inside JSON: Windows backslashes are doubled there. */
const inJson = (path: string): string => JSON.stringify(path).slice(1, -1);
const code = (r: DoctorReport, check: string): string => r.checks.find((c) => c.check === check)!.code;
/** Every file except SQLite's shared-memory index, which readers may create or update. */
function tree(dir: string): string {
  const hash = createHash('sha256');
  for (const name of (readdirSync(dir, { recursive: true }) as string[]).sort()) {
    const path = join(dir, name);
    if (name.endsWith('-shm') || !statSync(path).isFile() || (name.endsWith('-wal') && statSync(path).size === 0)) continue;
    hash.update(name).update(readFileSync(path));
  }
  return hash.digest('hex');
}
const posix = process.platform !== 'win32';

test('doctor passes a backed-up instance and names each fault without ids or paths', { timeout: 600_000 }, async () => {
  const admin = kp('doctor', 'admin');
  const w = await fullElection('doctor', { stopAt: 'OPEN', server: { adminKeys: [Buffer.from(admin.publicKey).toString('hex')] } });
  const copies: string[] = [];
  try {
    const options = (dataDir: string, extra: Record<string, unknown> = {}) => ({ dataDir, now: () => w.clock, minFreeBytes: 1, ...extra });
    const none = runDoctor(options(w.dir));
    assert.equal(none.ok, false);
    assert.equal(code(none, 'backup'), 'BACKUP_NONE');

    const job = await w.signed('POST', '/api/v1/admin/backups', { scope: 'all' }, admin, w.idemKey());
    assert.equal(job.status, 202, job.text);
    assert.equal((await waitJob(w, job.json.job_id, admin)).state, 'done');
    if (posix) chmodSync(w.dir, 0o700);

    const live = runDoctor(options(w.dir)); // read-only: the server is still running
    assert.equal(live.ok, true, JSON.stringify(live));
    assert.equal(code(live, 'database'), 'DB_OK');
    assert.equal(code(live, 'backup'), 'BACKUP_RECENT');
    assert.equal(code(live, 'clock_offset'), 'TIME_SOURCE_NOT_CHECKED');
    assert.equal(live.checks.find((c) => c.check === 'clock_offset')!.status, 'not_run');
    assert.ok(!JSON.stringify(live).includes(w.electionId) && !JSON.stringify(live).includes(inJson(w.dir)));

    await w.server.stop();
    const before = tree(w.dir);
    assert.equal(code(runDoctor(options(w.dir, { now: () => w.clock + 2 * 3_600_000 + 60_000 })), 'backup'), 'BACKUP_STALE', 'open election: 2 h');
    assert.equal(code(runDoctor(options(w.dir, { now: () => w.clock - 3_600_000 })), 'clock_local'), 'CLOCK_BEHIND_RECORDS');
    assert.equal(code(runDoctor(options(w.dir, { minFreeBytes: 0 })), 'disk_reserve'), 'DISK_GUARD_DISABLED');
    assert.equal(code(runDoctor(options(w.dir, { minFreeBytes: 1024 ** 4 })), 'disk_reserve'), 'DISK_LOW');
    assert.equal(tree(w.dir), before);

    const copy = (): string => { const d = mkdtempSync(join(tmpdir(), 'qv-doctor-')); copies.push(d); cpSync(w.dir, d, { recursive: true }); return d; };
    const db = join('elections', w.electionId.slice(0, 2), `${w.electionId}.sqlite`);
    let dir = copy();
    rmSync(join(dir, db));
    assert.equal(code(runDoctor(options(dir)), 'database'), 'DB_MISSING');
    assert.equal(existsSync(join(dir, db)), false);
    dir = copy();
    writeFileSync(join(dir, db), 'not a database');
    assert.equal(code(runDoctor(options(dir)), 'database'), 'DB_IDENTITY_OR_SCHEMA');
    dir = copy();
    const backups = join(dir, 'backups');
    truncateSync(join(backups, readdirSync(backups)[0]!, 'control.sqlite'), 100);
    assert.equal(code(runDoctor(options(dir)), 'backup'), 'BACKUP_INCOMPLETE');
    if (posix) {
      dir = copy();
      chmodSync(dir, 0o755);
      chmodSync(join(dir, 'kek', 'kek.bin'), 0o644);
      const open = runDoctor(options(dir));
      assert.equal(code(open, 'data_dir_permissions'), 'PERMS_TOO_OPEN');
      assert.equal(code(open, 'kek_permissions'), 'PERMS_TOO_OPEN');
      assert.equal(open.ok, false);
    }
  } finally {
    for (const d of copies) rmSync(d, { recursive: true, force: true });
    rmSync(w.dir, { recursive: true, force: true });
  }
});

test('doctor reports a missing data directory without creating it, and rejects bad arguments and configuration', () => {
  const root = mkdtempSync(join(tmpdir(), 'qv-doctor-'));
  try {
    const dataDir = join(root, 'data');
    const config = join(root, 'server.json');
    writeFileSync(config, JSON.stringify({ dataDir, publicUrl: 'http://127.0.0.1:8080', registrationMode: 'token', registrationTokens: ['secret-token'] }));
    let out = '';
    const sink = (t: string): void => { out += t; };
    assert.equal(doctorMain(['--config', config, '--json'], sink, sink), 1);
    const report = JSON.parse(out) as DoctorReport;
    assert.equal(report.ok, false);
    // On its own: file permissions, which also fail here, are not checked on Windows.
    assert.deepEqual(report.checks.find((c) => c.check === 'database'), { check: 'database', status: 'fail', code: 'NO_DATA_DIR' });
    assert.equal(existsSync(dataDir), false);
    assert.doesNotMatch(out, /secret-token/);
    assert.ok(!out.includes(root) && !out.includes(inJson(root)));
    for (const args of [[], ['--config'], ['--config', config, '--json', '--json'], ['--config', config, '--wat']]) assert.equal(doctorMain(args, sink, sink), 2);
    out = '';
    writeFileSync(config, '{');
    assert.equal(doctorMain(['--json', '--config', config], sink, sink), 2);
    assert.match(out, /CONFIG_INVALID/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('doctor writes text output with the not-run count', () => {
  const root = mkdtempSync(join(tmpdir(), 'qv-doctor-'));
  try {
    const config = join(root, 'server.json');
    writeFileSync(config, JSON.stringify({ dataDir: join(root, 'data'), publicUrl: 'http://127.0.0.1:8080', registrationMode: 'closed' }));
    let out = '';
    assert.equal(doctorMain(['--config', config], (t) => { out += t; }, () => {}), 1);
    assert.match(out, /^FAIL data_dir_permissions PERMS_MISSING$|^NOT_RUN data_dir_permissions/m);
    assert.match(out, /FAILED; \d+ check\(s\) not run/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
