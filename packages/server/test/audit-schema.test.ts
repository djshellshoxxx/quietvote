// @verifies QV-28-REQ-006 (the `audit-schema` column check; the log and database content scans are separate tests)
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { auditSchema, auditSchemaMain } from '../src/audit-schema.ts';
import { fullElection } from './helpers/full.ts';

const BIN = fileURLToPath(new URL('../bin/qv-server.ts', import.meta.url));
const run = (...args: string[]) => spawnSync(process.execPath, [BIN, 'audit-schema', ...args], { encoding: 'utf8' });
function tree(dir: string): string {
  const hash = createHash('sha256');
  for (const name of (readdirSync(dir, { recursive: true }) as string[]).sort()) {
    const path = join(dir, name);
    if (name.endsWith('-shm') || !statSync(path).isFile() || (name.endsWith('-wal') && statSync(path).size === 0)) continue;
    hash.update(name).update(readFileSync(path));
  }
  return hash.digest('hex');
}

test('a real data directory is clean and unchanged; planted columns are reported without cell contents', { timeout: 600_000 }, async () => {
  const w = await fullElection('audit-schema', { stopAt: 'OPEN' });
  try {
    const live = auditSchema(w.dir); // the server is still running
    assert.deepEqual(live.findings, []);
    assert.equal(live.databases, 2);
    assert.ok(live.columns > 100);
    await w.server.stop();

    const before = tree(w.dir);
    const clean = run('--data-dir', w.dir);
    assert.equal(clean.status, 0, clean.stdout + clean.stderr);
    assert.equal(tree(w.dir), before, 'nothing written');

    const election = join(w.dir, 'elections', w.electionId.slice(0, 2), `${w.electionId}.sqlite`);
    const db = new DatabaseSync(election);
    db.exec("CREATE TABLE planted (client_ip TEXT, user_agent TEXT, note TEXT); INSERT INTO planted VALUES ('203.0.113.77', 'SENTINEL-AGENT', 'SENTINEL-NOTE')");
    db.close();
    const control = new DatabaseSync(join(w.dir, 'control.sqlite'));
    control.exec('ALTER TABLE org ADD COLUMN contact_email TEXT');
    control.close();
    const found = run('--data-dir', w.dir, '--json');
    assert.equal(found.status, 1, found.stderr);
    const report = JSON.parse(found.stdout) as { findings: { column: string; problem: string }[] };
    assert.deepEqual(report.findings.map((f) => `${f.column}:${f.problem}`), [
      'org.contact_email:forbidden_name', 'org.contact_email:unclassified_column',
      'planted.client_ip:forbidden_name', 'planted.client_ip:unclassified_column', 'planted.note:unclassified_column',
      'planted.user_agent:forbidden_name', 'planted.user_agent:unclassified_column',
    ]);
    assert.doesNotMatch(found.stdout + run('--data-dir', w.dir).stdout, /SENTINEL|203\.0\.113/);

    // A registry that classifies a never-stored column does not make it acceptable.
    const registry = JSON.parse(readFileSync(new URL('../../../schema/columns.json', import.meta.url), 'utf8')) as { tables: Record<string, Record<string, string>> };
    registry.tables['election.planted'] = { client_ip: 'P4', user_agent: 'P4', note: 'P2' };
    const loose = join(w.dir, 'loose.json');
    writeFileSync(loose, JSON.stringify(registry));
    assert.deepEqual(auditSchema(w.dir, loose).findings.filter((f) => f.database === 'election').map((f) => `${f.column}:${f.problem}`),
      ['planted.client_ip:forbidden_name', 'planted.note:cleartext_confidential', 'planted.user_agent:forbidden_name']);
  } finally { await w.stop(); }
});

test('a missing directory, a broken database and bad arguments are not a clean result', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qv-audit-schema-'));
  const sink = (): void => {};
  try {
    assert.equal(auditSchemaMain(['--data-dir', join(dir, 'none')], sink, sink), 2);
    assert.equal(auditSchemaMain([], sink, sink), 2);
    assert.equal(auditSchemaMain(['--data-dir', dir, '--write'], sink, sink), 2);
    mkdirSync(join(dir, 'elections', 'ab'), { recursive: true });
    writeFileSync(join(dir, 'control.sqlite'), 'not a database, long enough to be refused by sqlite as a header'.repeat(4));
    assert.deepEqual(auditSchema(dir).findings.map((f) => f.problem), ['unreadable_database']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
