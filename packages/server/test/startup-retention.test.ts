// QV-06-REQ-005: a start on an old (restored) database applies retention before the server accepts any request.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readLauncherConfig } from '../src/launcher-config.ts';
import { World } from './helpers/world.ts';

test('a 40-day-old database holds no expired invite data once start() returns', async () => {
  const w = new World({ seed: 'restore-retention', n: 3, t: 2, voters: 2 });
  await w.start();
  try {
    await w.setupOrgAndElection();
    const made = await w.signed('POST', `/api/v1/elections/${w.electionId}/invites`,
      { items: [{ label: 'synthetic label one' }, { label: 'synthetic label two' }] }, w.owner, w.idemKey());
    assert.equal(made.status, 201, made.text);
    await w.server.stop();
    const path = join(w.dir, 'elections', w.electionId.slice(0, 2), `${w.electionId}.sqlite`);
    const kept = (): number => {
      const db = new DatabaseSync(path, { readOnly: true });
      try { return Number(db.prepare('SELECT COUNT(*) AS n FROM voter_invite WHERE label_enc IS NOT NULL').get()!['n']); }
      finally { db.close(); }
    };
    assert.equal(kept(), 2);
    w.clock += 40 * 86_400_000;
    await w.start();
    assert.equal(kept(), 0);
  } finally { await w.stop(); }
});

test('the launcher refuses to switch retention off', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qv-retention-config-'));
  try {
    const path = join(dir, 'server.json');
    writeFileSync(path, JSON.stringify({ dataDir: dir, publicUrl: 'http://127.0.0.1:8080', registrationMode: 'closed', retentionSweepMs: 0 }));
    assert.throws(() => readLauncherConfig(path), /retentionSweepMs/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
