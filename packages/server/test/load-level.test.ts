// QV-29-REQ-016: load levels L0-L3, triggers, hysteresis and priority order (QV-29 §9).
import test from 'node:test';
import assert from 'node:assert/strict';
import { adjustRate, LoadLevelMachine, LoadMonitor, priorityOf, SUBMIT_ROUTE, type LoadSample } from '../src/load-level.ts';
import { World } from './helpers/world.ts';

const calm: LoadSample = { queueRatio: 0, p95SubmitMs: 0, ratio429: 0, ratio503: 0, cpuPercent: 0 };

function machine(): { m: LoadLevelMachine; run(s: Partial<LoadSample>, sec: number): number } {
  let t = 0;
  const m = new LoadLevelMachine(() => t);
  return {
    m,
    run(s, sec) {
      const sample = { ...calm, ...s };
      m.update(sample);
      for (let i = 0; i < sec; i++) {
        t += 1000;
        m.update(sample);
      }
      return m.level;
    },
  };
}

test('every trigger of the §9 table raises its level only after 30 s', () => {
  const cases: [Partial<LoadSample>, number][] = [
    [{ queueRatio: 0.25 }, 1], [{ p95SubmitMs: 1001 }, 1], [{ ratio429: 0.11 }, 1],
    [{ queueRatio: 0.6 }, 2], [{ p95SubmitMs: 3001 }, 2],
    [{ queueRatio: 0.9 }, 3], [{ ratio503: 0.06 }, 3],
  ];
  for (const [s, level] of cases) {
    const x = machine();
    assert.equal(x.run(s, 29), 0, JSON.stringify(s));
    assert.equal(x.run(s, 1), level, JSON.stringify(s));
  }
  for (const s of [{ queueRatio: 0.24 }, { p95SubmitMs: 1000 }, { ratio429: 0.1 }, { ratio503: 0.05 }, { cpuPercent: 90 }]) assert.equal(machine().run(s, 120), 0, JSON.stringify(s));
});

test('CPU above 90% needs 60 s to reach L2, and an interrupted spell starts again', () => {
  const x = machine();
  assert.equal(x.run({ cpuPercent: 95 }, 59), 0);
  assert.equal(x.run(calm, 0), 0);
  assert.equal(x.run({ cpuPercent: 95 }, 59), 0);
  assert.equal(x.run({ cpuPercent: 95 }, 1), 2);
});

test('hysteresis: a level is left only after 5 minutes below its threshold, then falls to what still holds', () => {
  const x = machine();
  assert.equal(x.run({ queueRatio: 0.95 }, 30), 3);
  assert.equal(x.run({ queueRatio: 0.3 }, 299), 3);
  assert.equal(x.run({ queueRatio: 0.3 }, 2), 1, 'L2 and L3 expired, L1 still holds');
  assert.equal(x.run(calm, 200), 1);
  assert.equal(x.run({ queueRatio: 0.3 }, 5), 1, 'a return above the threshold restarts the 5 minutes');
  assert.equal(x.run(calm, 299), 1);
  assert.equal(x.run(calm, 2), 0);
});

test('priority order; only priorities 3-6 are halved, and submission and receipts never are', () => {
  const spec = { limit: 10, windowSec: 60 };
  const routes: [string, number | undefined][] = [
    [SUBMIT_ROUTE, 1], ['GET /api/v1/elections/:id/log/checkpoint', 2], ['GET /api/v1/elections/:id/log/proof/inclusion', 2],
    ['GET /api/v1/elections/:id/log/entries/by-leaf/:leaf', 2], ['(static)', 3], ['GET /api/v1/elections/:id/export.qvb', 4],
    ['GET /api/v1/elections/:id/log/entries', 4], ['POST /api/v1/elections/:id/registrations', 5], ['POST /api/v1/orgs', 6],
    ['POST /api/v1/orgs/:org/elections', 6], ['GET /health/ready', undefined], ['DELETE /api/v1/elections/:id', undefined],
  ];
  for (const [route, p] of routes) {
    assert.equal(priorityOf(route), p, route);
    for (const level of [0, 1, 2, 3] as const) {
      const reduced = level > 0 && p !== undefined && p > 2;
      assert.deepEqual(adjustRate(spec, route, level), reduced ? { limit: 5, windowSec: 60, burst: 5 } : spec, `${route} L${level}`);
    }
  }
  assert.deepEqual(adjustRate({ limit: 1, windowSec: 60 }, '(static)', 3), { limit: 1, windowSec: 60, burst: 1 });
});

test('the monitor ignores tiny samples and health probes, and sees sustained refusals', () => {
  let t = 0;
  const changes: number[] = [];
  const m = new LoadMonitor({ now: () => t, queueRatio: () => 0, cpuMs: () => 0, onChange: (l) => changes.push(l) });
  const second = (f: () => void): void => { f(); m.tick(); t += 1000; };
  for (let i = 0; i < 40; i++) second(() => { m.record('GET /api/v1/instance', i === 0 ? 429 : 200, 1); });
  assert.equal(m.level, 0);
  for (let i = 0; i < 40; i++) second(() => { m.record('GET /health/ready', 503, 1); });
  assert.equal(m.level, 0);
  for (let i = 0; i < 31; i++) second(() => { for (let k = 0; k < 5; k++) m.record(SUBMIT_ROUTE, 201, 1500); });
  assert.equal(m.level, 1, 'slow submissions');
  for (let i = 0; i < 45; i++) second(() => { m.record(SUBMIT_ROUTE, 503, 10); });
  assert.equal(m.level, 3, '503 above 5%');
  assert.deepEqual(changes, [1, 3]);
});

test('at L3 a ballot is still cast and /status shows the level; other buckets are halved', async () => {
  const w = new World({ seed: 'load-l3', n: 3, t: 2, voters: 4 });
  await w.start();
  try {
    await w.setupOrgAndElection();
    await w.registerVoters();
    await w.publishManifest();
    await w.ceremony();
    await w.open();
    const limit = async (path: string): Promise<number> => Number((await fetch(w.base + path)).headers.get('ratelimit-limit'));
    const read = w.server.env.cfg.rate.read.limit;
    const submit = w.server.env.cfg.rate.writePre.limit;
    assert.equal(await limit(`/api/v1/elections/${w.electionId}/roll`), read);
    Object.defineProperty(w.server.load, 'level', { get: () => 3 });
    assert.equal((await w.get('/status')).json.load_level, 'L3');
    assert.equal(await limit(`/api/v1/elections/${w.electionId}/roll`), Math.floor(read / 2));
    assert.equal(await limit(`/api/v1/elections/${w.electionId}/log/checkpoint`), read);
    const cast = await w.cast(0, { budget: ['yes'], chair: ['ann'] });
    assert.equal(cast.status, 201, cast.text);
    assert.equal(Number(cast.headers.get('ratelimit-limit')), submit, 'the submission bucket is not reduced');
  } finally {
    await w.stop();
  }
});

test('halved board reads never shrink the budget for receipts, add no budget, and a level flip refills nothing', async () => {
  const w = new World({ seed: 'load-bucket', n: 3, t: 2, voters: 1, server: { rate: { read: { limit: 10, windowSec: 60 }, proof: { limit: 10, windowSec: 60 } } } });
  await w.start();
  try {
    await w.setupOrgAndElection();
    let level = 3;
    Object.defineProperty(w.server.load, 'level', { get: () => level });
    const base = `/api/v1/elections/${w.electionId}`;
    const hit = async (path: string): Promise<[number, number]> => {
      const r = await fetch(w.base + base + path);
      await r.arrayBuffer();
      return [r.status === 429 ? 429 : 200, Number(r.headers.get('ratelimit-remaining'))];
    };
    const fresh = (): void => { w.clock += 3_600_000; };
    fresh();
    // one board read at L3, then a receipt read: it must still see the whole L0 bucket minus the two requests
    assert.equal((await hit('/roll'))[0], 200);
    assert.deepEqual(await hit('/log/checkpoint'), [200, 8]);
    // board reads stop at half; the rest of the shared bucket stays for receipts, 10 in total as at L0
    for (let i = 0; i < 4; i++) assert.equal((await hit('/roll'))[0], 200, `board ${i}`);
    assert.equal((await hit('/roll'))[0], 429);
    for (let i = 0; i < 4; i++) assert.equal((await hit('/log/checkpoint'))[0], 200, `receipt ${i}`);
    assert.equal((await hit('/log/checkpoint'))[0], 429);
    // flipping the level neither way refills anything
    level = 0;
    assert.equal((await hit('/roll'))[0], 429);
    level = 3;
    assert.equal((await hit('/roll'))[0], 429);
    assert.equal((await hit('/log/checkpoint'))[0], 429);
    level = 0;
    fresh();
    for (let i = 0; i < 10; i++) assert.equal((await hit('/roll'))[0], 200, `L0 ${i}`);
    level = 3;
    assert.equal((await hit('/roll'))[0], 429, 'an unused reduced bucket adds no budget to a spent one');
  } finally {
    await w.stop();
  }
});
