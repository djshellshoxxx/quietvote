// QV-28-REQ-017: projections rebuilt from the log equal the live ones; tampering is detected; nothing is written.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { checkProjections } from '../src/rebuild.ts';
import { exportQvb, fullElection, importAndWait } from './helpers/full.ts';
import { World } from './helpers/world.ts';

const dbPath = (dir: string, id: string): string => join(dir, 'elections', id.slice(0, 2), `${id}.sqlite`);
function logDigest(path: string): string {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return createHash('sha256').update(JSON.stringify(db.prepare('SELECT seq,hex(header),hex(body),hex(leaf_hash),redacted_at FROM log_entry ORDER BY seq').all())).digest('hex');
  } finally { db.close(); }
}
/** Stops the server and hands back a disposable copy of its data directory per scenario. */
async function snapshot(w: World): Promise<{ dir: string; copy(): string; cleanup(): void }> {
  await w.server.stop();
  const made: string[] = [w.dir];
  return {
    dir: w.dir,
    copy() {
      const d = mkdtempSync(join(tmpdir(), 'qv-rebuild-'));
      made.push(d);
      cpSync(w.dir, d, { recursive: true });
      return d;
    },
    cleanup() { for (const d of made) rmSync(d, { recursive: true, force: true }); },
  };
}

test('rebuild matches after revote, spoil, pause/resume and close; detects tampering and writes nothing', { timeout: 600_000 }, async () => {
  const w = await fullElection('rebuild', { stopAt: 'OPEN' });
  const c0 = w.coord[0]!;
  await w.ok('notice', c0, w.control('pause'));
  await w.ok('notice', c0, w.control('resume'));
  const again = await w.cast(0, { budget: ['yes'], chair: ['bob'] });
  assert.equal(again.status, 201, again.text);
  assert.equal((await w.close()).status, 201);
  const snap = await snapshot(w);
  try {
    const before = logDigest(dbPath(snap.dir, w.electionId));
    const clean = checkProjections(snap.dir);
    assert.deepEqual(clean, { mode: 'check', ok: true, elections: [{ election_id: w.electionId, status: 'match', tables: [] }] });
    assert.equal(logDigest(dbPath(snap.dir, w.electionId)), before);
    assert.equal(existsSync(join(snap.dir, '.qv-server.lock')), false);

    for (const [sql, table] of [
      ['UPDATE ballot_index SET ballot_count=ballot_count+1', 'ballot_index'],
      ['DELETE FROM ballot_ref WHERE seq=(SELECT MAX(seq) FROM ballot_ref)', 'ballot_ref'],
      ["UPDATE ballot_ref SET kind='cast' WHERE kind='spoil'", 'ballot_ref'],
      ["UPDATE election SET state='OPEN'", 'election'],
      ["UPDATE election SET title='tampered-title-marker'", 'election'],
      ["UPDATE voter SET status='rejected' WHERE rowid=(SELECT MIN(rowid) FROM voter)", 'voter'],
      ['UPDATE voter SET roll_index=roll_index+100', 'voter'],
      ["INSERT INTO projection_state VALUES ('tally','{}',1)", 'projection_state'],
      ["INSERT INTO redaction VALUES (1,1,'operator')", 'redaction'],
    ] as const) {
      const dir = snap.copy();
      const db = new DatabaseSync(dbPath(dir, w.electionId), { enableForeignKeyConstraints: false });
      db.exec(sql);
      db.close();
      const report = checkProjections(dir);
      assert.equal(report.ok, false, sql);
      assert.equal(report.elections[0]!.status, 'mismatch', sql);
      assert.ok(report.elections[0]!.tables.includes(table), `${sql}: ${report.elections[0]!.tables.join()}`);
      assert.doesNotMatch(JSON.stringify(report), /tampered-title-marker/);
      assert.equal(logDigest(dbPath(dir, w.electionId)), before, sql);
    }

    // A log that no longer agrees with its own headers is never used as the rebuild source.
    const dir = snap.copy();
    const db = new DatabaseSync(dbPath(dir, w.electionId));
    db.exec('DROP TRIGGER log_entry_noupdate');
    db.exec("UPDATE log_entry SET body=CAST('{}' AS BLOB) WHERE seq=0");
    db.close();
    assert.deepEqual(checkProjections(dir).elections[0], { election_id: w.electionId, status: 'unverifiable', tables: [], code: 'LOG_INVALID' });
  } finally { snap.cleanup(); }
});

test('rebuild matches a tallied, archived election and a pre-roll election', { timeout: 600_000 }, async () => {
  for (const stopAt of ['READY', 'ARCHIVED'] as const) {
    const w = await fullElection(`rebuild-${stopAt}`, { stopAt });
    const snap = await snapshot(w);
    try {
      const report = checkProjections(snap.dir);
      assert.deepEqual(report.elections.map((e) => [e.status, e.tables]), [['match', []]], stopAt);
    } finally { snap.cleanup(); }
  }
});

test('rebuild refuses a locked data directory and a directory without a database', async () => {
  const empty = mkdtempSync(join(tmpdir(), 'qv-rebuild-'));
  try {
    assert.throws(() => checkProjections(empty));
    assert.equal(existsSync(join(empty, 'control.sqlite')), false);
    const w = await fullElection('rebuild-locked', { stopAt: 'READY' });
    try { assert.throws(() => checkProjections(w.dir), /locked/); } finally { await w.stop(); }
  } finally { rmSync(empty, { recursive: true, force: true }); }
});

test('rebuild matches an imported read-only mirror', { timeout: 600_000 }, async () => {
  const source = await fullElection('rebuild-import', { stopAt: 'ARCHIVED' });
  const mirror = new World({ seed: 'rebuild-mirror', n: 3, t: 2, voters: 1, witnessQuorum: 0 });
  let snap: Awaited<ReturnType<typeof snapshot>> | undefined;
  try {
    await mirror.start();
    await mirror.setupOrgAndElection();
    assert.equal((await importAndWait(mirror, await exportQvb(source))).state, 'done');
    snap = await snapshot(mirror);
    const report = checkProjections(snap.dir);
    assert.equal(report.ok, true, JSON.stringify(report));
    assert.equal(report.elections.length, 2);
  } finally {
    snap?.cleanup();
    await source.stop();
  }
});
