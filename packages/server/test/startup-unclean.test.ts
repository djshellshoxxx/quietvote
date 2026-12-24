// QV-28-REQ-020: a start after an unclean shutdown runs the full self-audit; a failure quarantines and is never repaired.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AUDIT_PENDING, RUN_STATE } from '../src/self-audit.ts';
import { fullElection } from './helpers/full.ts';
import type { World } from './helpers/world.ts';

function control<T>(w: World, fn: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(join(w.dir, 'control.sqlite'));
  try { return fn(db); } finally { db.close(); }
}
const meta = (w: World, key: string): string | undefined =>
  control(w, (db) => db.prepare('SELECT value FROM instance_meta WHERE key=?').get(key)?.['value'] as string | undefined);
const audits = (w: World): { state: string; params: string; result: string | null }[] => control(w, (db) =>
  db.prepare("SELECT state,params,result FROM job WHERE kind='self_audit' ORDER BY created_at").all() as never);
async function finished(w: World): Promise<void> {
  for (let i = 0; i < 2000; i++) {
    if (audits(w).every((j) => j.state === 'done' || j.state === 'failed')) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('audit did not finish');
}

test('clean restarts schedule no audit; an unclean one audits and quarantines without repair', { timeout: 120_000 }, async () => {
  const w = await fullElection('unclean', { stopAt: 'READY' });
  try {
    await w.server.stop();
    assert.equal(meta(w, RUN_STATE), 'stopped');
    await w.start();
    assert.equal(meta(w, RUN_STATE), 'running');
    assert.equal(audits(w).length, 0);
    await w.server.stop();

    // As left by a process that never reached its stop path, with damage that opening the election does not notice.
    control(w, (db) => db.prepare('UPDATE instance_meta SET value=? WHERE key=?').run('running', RUN_STATE));
    const path = join(w.dir, 'elections', w.electionId.slice(0, 2), `${w.electionId}.sqlite`);
    const db = new DatabaseSync(path);
    db.prepare('UPDATE checkpoint SET root_hash=zeroblob(32) WHERE tree_size=2').run();
    db.close();

    await w.start();
    await finished(w);
    const [job] = audits(w);
    assert.equal(audits(w).length, 1);
    assert.equal(JSON.parse(job!.params).trigger, 'unclean_start');
    assert.equal(job!.state, 'done');
    assert.equal(JSON.parse(job!.result!).mismatched, 1);
    assert.equal((await w.get(`/api/v1/elections/${w.electionId}/state`)).json.integrity, 'quarantined');
    assert.equal(meta(w, AUDIT_PENDING), '0');
    await w.server.stop();
    const after = new DatabaseSync(path, { readOnly: true });
    assert.deepEqual(after.prepare('SELECT root_hash FROM checkpoint WHERE tree_size=2').get()!['root_hash'], new Uint8Array(32), 'the audit never repairs');
    after.close();
    await w.start();
    assert.equal(audits(w).length, 1, 'a completed audit is not owed again');
  } finally { await w.stop(); }
});

test('an owed audit that never ran survives a clean stop', { timeout: 120_000 }, async () => {
  const w = await fullElection('unclean-owed', { stopAt: 'READY' });
  try {
    await w.server.stop();
    control(w, (db) => db.prepare('INSERT OR REPLACE INTO instance_meta(key,value) VALUES (?,?)').run(AUDIT_PENDING, '1'));
    await w.start();
    await finished(w);
    assert.equal(audits(w).length, 1);
    assert.equal(meta(w, AUDIT_PENDING), '0');
  } finally { await w.stop(); }
});
