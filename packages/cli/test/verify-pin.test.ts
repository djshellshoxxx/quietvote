// QV-08-REQ-026 (partial): `verify` accepts a per-election tree head the caller saved earlier; nothing is persisted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { exportQvb, fullElection } from '../../server/test/helpers/full.ts';
import { ROOT, qv, spawnQv } from './helpers.ts';

test('a saved tree head newer than the export is a rollback finding in qv and qv-verify', { timeout: 120_000 }, async () => {
  const w = await fullElection('cli-verify-pin', { stopAt: 'OPEN' });
  try {
    const earlier = join(w.dir, 'earlier.qvb'), pin = join(w.dir, 'head.note');
    writeFileSync(earlier, await exportQvb(w));
    const head = async () => (await w.get(`/api/v1/elections/${w.electionId}/log/checkpoint`)).text;
    writeFileSync(pin, await head());
    const base = ['verify', earlier, '--skip-selftest', '--json'];
    const same = await qv([...base, '--pin-file', pin]);
    assert.equal(JSON.parse(same.out).checks.V4.status, JSON.parse((await qv(base)).out).checks.V4.status);
    assert.equal((await w.cast(0, { budget: ['no'], chair: ['ann'] })).status, 201);
    writeFileSync(pin, await head());
    const rolled = await qv([...base, '--pin-file', pin]);
    assert.equal(rolled.code, 1, rolled.out);
    assert.match(rolled.out, /E_LOG_ROLLBACK|ROLLBACK/);
    const bin = spawnSync(process.execPath, [join(ROOT, 'packages/verifier/src/bin.ts'), earlier, '--skip-selftest', '--pin-file', pin], { encoding: 'utf8' });
    assert.equal(bin.status, 1, bin.stdout + bin.stderr);
    assert.equal(spawnQv([...base, '--pin-file', join(w.dir, 'absent')]).code, 4);
  } finally { await w.stop(); }
});
