// QV-12-REQ-001: read-only operator checks. Reports stable check names and codes only: no ids, paths, keys or values.
// A check that cannot be made from evidence on this host is `not_run`, never `pass`.
import { existsSync, lstatSync, statfsSync } from 'node:fs';
import { latestBackup } from './backup-evidence.ts';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { ServerOptions } from './config.ts';
import { resolveConfig } from './config.ts';
import { MIGRATIONS as CONTROL_MIGRATIONS, type GossipHealthRow } from './controldb.ts';
import { all, closeDb, get, openDb, type Migration } from './db.ts';
import { guardStateFrom, sweepOverdue, SWEEP_OVERDUE } from './witness-watch.ts';
import { MIGRATIONS as ELECTION_MIGRATIONS } from './electiondb.ts';
import { SERVER_VERSION } from './election.ts';
import { readLauncherConfig } from './launcher-config.ts';
import { LOG_ALLOWLIST } from './logger.ts';
import { MAX_CLOCK_BACKSTEP_SEC } from './startup-guards.ts';

export type CheckStatus = 'pass' | 'fail' | 'not_run';
export interface DoctorCheck { check: string; status: CheckStatus; code: string }
/** `ok` means no check failed. It does not cover the `not_run` ones. */
export interface DoctorReport { ok: boolean; checks: DoctorCheck[] }

/** QV-12-REQ-011 backup age limits. */
const BACKUP_MAX_AGE_MS = 26 * 3_600_000;
const BACKUP_MAX_AGE_OPEN_MS = 2 * 3_600_000;

const pass = (check: string, code: string): DoctorCheck => ({ check, status: 'pass', code });
const fail = (check: string, code: string): DoctorCheck => ({ check, status: 'fail', code });
const notRun = (check: string, code: string): DoctorCheck => ({ check, status: 'not_run', code });

/** The server's own log fields. Reverse-proxy and host logs are outside what this process can inspect. */
function logPolicy(): DoctorCheck {
  const widened = [...LOG_ALLOWLIST].some((key) => /ip|addr|agent|voter|election|request|url|path/i.test(key));
  return widened ? fail('log_policy', 'LOG_ALLOWLIST_WIDENED') : pass('log_policy', 'LOG_ALLOWLIST');
}

function ownerOnly(check: string, path: string, kind: 'directory' | 'file'): DoctorCheck {
  if (process.platform === 'win32') return notRun(check, 'PERMS_NOT_CHECKED_ON_PLATFORM');
  if (!existsSync(path)) return fail(check, 'PERMS_MISSING');
  const st = lstatSync(path);
  if (kind === 'directory' ? !st.isDirectory() : !st.isFile()) return fail(check, 'PERMS_WRONG_TYPE');
  return (st.mode & 0o077) === 0 ? pass(check, 'PERMS_OWNER_ONLY') : fail(check, 'PERMS_TOO_OPEN');
}

/** The same reserve as append admission: the configured byte floor and 5% of the volume. */
function disk(dataDir: string, minFreeBytes: number): DoctorCheck {
  if (minFreeBytes === 0) return fail('disk_reserve', 'DISK_GUARD_DISABLED');
  try {
    const fs = statfsSync(dataDir, { bigint: true });
    return fs.bavail * fs.bsize < BigInt(Math.ceil(minFreeBytes)) || fs.bavail * 20n < fs.blocks
      ? fail('disk_reserve', 'DISK_LOW') : pass('disk_reserve', 'DISK_OK');
  } catch { return notRun('disk_reserve', 'DISK_NOT_CHECKED'); }
}

interface Evidence { newestMs: number; open: boolean; unaggregated: boolean; gossip: GossipHealthRow[] }

/** Opens read-only, checks identity, schema lineage and structure, and hands the connection to `read`. */
function inspect(path: string, applicationId: number, migrations: readonly Migration[], read: (db: DatabaseSync) => void): string | undefined {
  if (!existsSync(path)) return 'DB_MISSING';
  let db: DatabaseSync;
  try { db = openDb({ path, applicationId, synchronous: 'FULL', migrations, appVersion: SERVER_VERSION, readOnly: true }); }
  catch { return 'DB_IDENTITY_OR_SCHEMA'; }
  try {
    if (get<{ quick_check: string }>(db, 'PRAGMA quick_check(1)')?.quick_check !== 'ok') return 'DB_QUICK_CHECK_FAILED';
    read(db);
    return undefined;
  } catch { return 'DB_UNREADABLE'; }
  finally { closeDb(db); }
}

function databases(dataDir: string, evidence: Evidence): DoctorCheck {
  let ids: string[] = [];
  const newest = (ms: number | null | undefined): void => { if (typeof ms === 'number' && ms > evidence.newestMs) evidence.newestMs = ms; };
  const control = inspect(join(dataDir, 'control.sqlite'), 0x51564343, CONTROL_MIGRATIONS, (db) => {
    const rows = all<{ election_id: string; state: string }>(db, "SELECT election_id,state FROM election_registry WHERE state<>'DELETED'");
    ids = rows.map((r) => r.election_id);
    evidence.open = rows.some((r) => r.state === 'OPEN' || r.state === 'PAUSED');
    newest(get<{ ts: number | null }>(db, 'SELECT max(ts) AS ts FROM operator_audit')?.ts);
    evidence.gossip = all<GossipHealthRow>(db, 'SELECT * FROM gossip_health');
  });
  if (control !== undefined) return fail('database', control);
  for (const id of ids) {
    if (!/^[0-9a-f]{32}$/.test(id)) return fail('database', 'DB_REGISTRY_INVALID');
    let matches = false;
    const code = inspect(join(dataDir, 'elections', id.slice(0, 2), `${id}.sqlite`), 0x51564442, ELECTION_MIGRATIONS, (db) => {
      matches = get<{ election_id: string }>(db, 'SELECT election_id FROM election')?.election_id === id;
      newest(get<{ ts: number | null }>(db, 'SELECT max(received_at) AS ts FROM log_entry')?.ts);
      // CLOSED means no aggregate has been appended (the aggregate moves the election to TALLYING).
      evidence.unaggregated ||= get<{ state: string }>(db, 'SELECT state FROM election WHERE imported=0')?.state === 'CLOSED';
    });
    if (code !== undefined) return fail('database', code);
    if (!matches) return fail('database', 'DB_IDENTITY_MISMATCH');
  }
  return pass('database', 'DB_OK');
}

/**
 * Looks for the newest all-scope backup this instance produced and checks that its files are present with the recorded
 * sizes. Checksums, restorability and an off-host copy are not checked here (`qv-backup verify` covers the first two).
 */
function backup(dataDir: string, nowMs: number, open: boolean): DoctorCheck {
  const latest = latestBackup(dataDir);
  if (latest === undefined) return fail('backup', 'BACKUP_NONE');
  if (!latest.complete) return fail('backup', 'BACKUP_INCOMPLETE');
  return nowMs - latest.at > (open ? BACKUP_MAX_AGE_OPEN_MS : BACKUP_MAX_AGE_MS)
    ? fail('backup', 'BACKUP_STALE') : pass('backup', 'BACKUP_RECENT');
}

/** QV-18-REQ-053. `not_run` when nothing confirmed the log: the server keeps serving, so it is not a failure. */
function rollbackGuard(state: ReturnType<typeof guardStateFrom>, overdue: boolean): DoctorCheck {
  if (state !== 'not_configured' && overdue) return notRun('rollback_guard', SWEEP_OVERDUE);
  return state === 'confirmed' ? pass('rollback_guard', 'ROLLBACK_GUARD_CONFIRMED')
    : notRun('rollback_guard', state === 'not_configured' ? 'ROLLBACK_GUARD_NOT_CONFIGURED' : 'ROLLBACK_GUARD_NOT_CONFIRMED');
}

/** Runs every check without writing to the data directory. Safe to run while the server is running. */
export function runDoctor(options: ServerOptions): DoctorReport {
  const cfg = resolveConfig(options);
  const nowMs = cfg.now();
  const evidence: Evidence = { newestMs: 0, open: false, unaggregated: false, gossip: [] };
  const present = existsSync(cfg.dataDir);
  const db = present ? databases(cfg.dataDir, evidence) : fail('database', 'NO_DATA_DIR');
  const readable = db.status === 'pass';
  const checks: DoctorCheck[] = [
    logPolicy(),
    ownerOnly('data_dir_permissions', cfg.dataDir, 'directory'),
    ownerOnly('kek_dir_permissions', join(cfg.dataDir, 'kek'), 'directory'),
    ownerOnly('kek_permissions', join(cfg.dataDir, 'kek', 'kek.bin'), 'file'),
    present ? disk(cfg.dataDir, cfg.minFreeBytes) : notRun('disk_reserve', 'NO_DATA_DIR'),
    db,
    // QV-01-REQ-006: a retry is pending, or the election is below its floor or awaits a witness cosignature.
    !readable ? notRun('tally_aggregate', 'DATABASE_UNAVAILABLE')
      : evidence.unaggregated ? fail('tally_aggregate', 'TALLY_AGGREGATE_MISSING') : pass('tally_aggregate', 'TALLY_AGGREGATE_NOT_PENDING'),
    readable ? backup(cfg.dataDir, nowMs, evidence.open) : notRun('backup', 'DATABASE_UNAVAILABLE'),
    !readable ? notRun('clock_local', 'DATABASE_UNAVAILABLE')
      : evidence.newestMs - nowMs > MAX_CLOCK_BACKSTEP_SEC * 1000 ? fail('clock_local', 'CLOCK_BEHIND_RECORDS') : pass('clock_local', 'CLOCK_NOT_BEHIND_RECORDS'),
    notRun('clock_offset', 'TIME_SOURCE_NOT_CHECKED'),
    !readable ? notRun('rollback_guard', 'DATABASE_UNAVAILABLE') : rollbackGuard(guardStateFrom(cfg, evidence.gossip, nowMs), sweepOverdue(evidence.gossip)),
  ];
  return { ok: checks.every((c) => c.status !== 'fail'), checks };
}

export const DOCTOR_USAGE = 'Usage: qv-server doctor --config FILE [--json]\n';
/** Exit 0: no check failed; 1: at least one failed; 2: usage or configuration. */
export function doctorMain(args: string[], out: (text: string) => void, err: (text: string) => void): number {
  const json = args.filter((a) => a === '--json').length;
  const rest = args.filter((a) => a !== '--json');
  if (json > 1 || rest.length !== 2 || rest[0] !== '--config') { err(DOCTOR_USAGE); return 2; }
  let options: ServerOptions;
  try { options = readLauncherConfig(rest[1]!); }
  catch {
    if (json) out(JSON.stringify({ ok: false, checks: [fail('config', 'CONFIG_INVALID')] }) + '\n');
    else err('qv-server: CONFIG_INVALID\n');
    return 2;
  }
  let report: DoctorReport;
  try { report = runDoctor(options); }
  catch { err('qv-server: DOCTOR_UNAVAILABLE\n'); return 1; }
  if (json) out(JSON.stringify(report) + '\n');
  else {
    for (const c of report.checks) out(`${c.status.toUpperCase()} ${c.check} ${c.code}\n`);
    const skipped = report.checks.filter((c) => c.status === 'not_run').length;
    out(`${report.ok ? 'no failed checks' : 'FAILED'}; ${skipped} check(s) not run\n`);
  }
  return report.ok ? 0 : 1;
}
