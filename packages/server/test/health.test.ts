// QV-31-REQ-005/011: /health/live, /health/ready, /health/integrity and the aggregate /status.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { statfsSync } from 'node:fs';
import { readyFailure } from '../src/health.ts';
import { World } from './helpers/world.ts';
import { Secret } from '../src/secret.ts';

let w: World;
before(async () => {
  w = new World({ seed: 'health', n: 3, t: 2, voters: 1, server: { minFreeBytes: 0 } });
  await w.start();
  await w.setupOrgAndElection();
});
after(async () => { await w.stop(); });

const body = async (path: string, init: RequestInit = {}): Promise<[number, string]> => {
  const r = await fetch(w.base + path, init);
  return [r.status, await r.text()];
};

test('live, ready, integrity and status have static bodies, identical for every caller', async () => {
  const expected: [string, string][] = [
    ['/health/live', '{"status":"ok"}'], ['/health/ready', '{"status":"ready"}'], ['/health/integrity', '{"consistent":true}'],
    ['/status', '{"load_level":"L0"}'], ['/healthz', '{"status":"ok"}'], ['/readyz', '{"status":"ready"}'],
  ];
  for (const [path, text] of expected) {
    assert.deepEqual(await body(path), [200, text], path);
    assert.deepEqual(await body(path, { headers: { authorization: 'QV-Sig junk', 'qv-read-key': 'x', 'user-agent': 'other', origin: 'https://a.example' } }), [200, text], path);
  }
});

test('readiness: each failing check flips to 503 with only a coarse reason', async (t) => {
  const env = w.server.env;
  const expect = async (reason: string): Promise<void> => {
    assert.deepEqual(await body('/health/ready'), [503, `{"status":"unready","reason":"${reason}"}`]);
  };
  const tx = t.mock.method(env.control, 'tx', () => { throw new Error('SQLITE secret detail'); });
  await expect('db');
  tx.mock.restore();
  const { dataDir, minFreeBytes } = env.cfg;
  env.cfg.dataDir = `${dataDir}-missing`;
  await expect('log');
  env.cfg.dataDir = dataDir;
  const s = statfsSync(dataDir, { bigint: true });
  env.cfg.minFreeBytes = Number(s.blocks * s.bsize) + 1;
  await expect('disk');
  env.cfg.minFreeBytes = minFreeBytes;
  const kek = env.kek;
  env.kek = new Secret(Buffer.alloc(0));
  await expect('key');
  env.kek = kek;
  assert.equal(readyFailure(env), undefined);
  assert.equal((await body('/health/live'))[0], 200);
});

test('integrity reports a recorded quarantine without naming the election', async () => {
  w.server.env.control.setQuarantineFlag(w.electionId, JSON.stringify({ code: 'LOG_INCONSISTENT' }));
  try {
    assert.deepEqual(await body('/health/integrity'), [200, '{"consistent":false}']);
  } finally {
    w.server.env.control.setQuarantineFlag(w.electionId, null);
  }
  assert.deepEqual(await body('/health/integrity'), [200, '{"consistent":true}']);
});
