// SPDX-License-Identifier: AGPL-3.0-or-later
// @verifies QV-09-REQ-012
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildServer } from '../src/app.ts';
import { RateLimiter } from '../src/ratelimit.ts';

test('repeated backward clock steps cannot refill an exhausted bucket with previously observed time', () => {
  let now = 10_000;
  const limiter = new RateLimiter(() => now), rate = { limit: 1, windowSec: 1, burst: 1 };
  assert.equal(limiter.take('client', rate).ok, true);
  for (const [time, delay] of [[10_000, 1], [9_000, 2], [10_000, 1], [9_500, 2], [10_000, 1], [9_999, 2], [10_000, 1]] as const) {
    now = time;
    const result = limiter.take('client', rate);
    assert.equal(result.ok, false, `no new time at ${time}`);
    assert.equal(result.remaining, 0);
    assert.equal(result.retryAfterSec, delay);
    assert.equal(result.resetSec, delay);
  }
  now = 11_000;
  assert.equal(limiter.take('client', rate).ok, true, 'new forward time refills normally');
  assert.equal(limiter.take('client', rate).ok, false);
});

test('backward observations retain fractional credit without crediting the same interval twice', () => {
  let now = 10_000;
  const limiter = new RateLimiter(() => now), rate = { limit: 4, windowSec: 1, burst: 1 };
  assert.equal(limiter.take('client', rate).ok, true);
  for (const time of [10_125, 10_000, 10_125, 10_249]) {
    now = time;
    assert.equal(limiter.take('client', rate).ok, false, `less than one token earned at ${time}`);
  }
  now = 10_250;
  assert.equal(limiter.take('client', rate).ok, true, 'the original fractional credit is preserved');
  assert.equal(limiter.take('client', rate).ok, false);
});

test('unspent burst credit and weighted costs remain usable during a backward clock step', () => {
  let now = 10_000;
  const limiter = new RateLimiter(() => now), rate = { limit: 2, windowSec: 1, burst: 4 };
  assert.equal(limiter.take('client', rate, 2).remaining, 2);
  now = 9_000;
  assert.equal(limiter.take('client', rate).remaining, 1);
  now = 9_500;
  const last = limiter.take('client', rate);
  assert.equal(last.ok, true);
  assert.equal(last.remaining, 0);
  now = 10_000;
  assert.equal(limiter.take('client', rate).ok, false);
  now = 11_000;
  assert.equal(limiter.take('client', rate, 2).ok, true);
  assert.equal(limiter.take('client', rate).ok, false);
});

test('ordinary weighted refill, burst capacity and least-recently-used eviction remain intact', () => {
  let now = 0;
  const limiter = new RateLimiter(() => now, 2), rate = { limit: 2, windowSec: 1, burst: 3 };
  assert.equal(limiter.take('a', rate, 3).ok, true);
  assert.equal(limiter.take('b', rate, 3).ok, true);
  now = 500;
  assert.equal(limiter.take('a', rate).ok, true);
  assert.equal(limiter.take('a', rate).ok, false);
  assert.equal(limiter.take('c', rate, 3).ok, true);
  assert.equal(limiter.size, 2);
  assert.equal(limiter.take('a', rate).ok, false, 'recent bucket retains its debt');
  assert.equal(limiter.take('b', rate, 3).ok, true, 'evicted bucket starts with its configured burst');
  now = 10_000;
  assert.equal(limiter.take('b', rate, 4).ok, false, 'idle time cannot exceed the configured capacity');
  assert.equal(limiter.take('b', rate, 3).ok, true, 'a refused expensive request does not consume tokens');
});

test('retry and reset delays include the backward gap only for outstanding refill', () => {
  let now = 10_000;
  const limiter = new RateLimiter(() => now), rate = { limit: 4, windowSec: 1, burst: 2 };
  assert.equal(limiter.take('client', rate, 2).ok, true);
  now = 10_500;
  assert.equal(limiter.take('client', rate).remaining, 1);
  now = 9_000;
  const denied = limiter.take('client', rate, 2);
  assert.equal(denied.ok, false);
  assert.equal(denied.remaining, 1);
  assert.equal(denied.retryAfterSec, 2, '1.5 second backward gap plus 0.25 seconds to earn the missing token');
  assert.equal(denied.resetSec, 2);
  now = 8_500;
  const allowed = limiter.take('client', rate);
  assert.equal(allowed.ok, true, 'existing credit is immediately usable');
  assert.equal(allowed.retryAfterSec, 0);
  assert.equal(allowed.resetSec, 3, '2 second backward gap plus 0.5 seconds to refill both tokens');
  now = 10_750;
  const recovered = limiter.take('client', rate);
  assert.equal(recovered.ok, true);
  assert.equal(recovered.retryAfterSec, 0);
  assert.equal(recovered.resetSec, 1);
});

test('a full bucket needs no refill delay even while its clock is behind', () => {
  let now = 10_000;
  const limiter = new RateLimiter(() => now), rate = { limit: 4, windowSec: 1, burst: 2 };
  const before = limiter.take('client', rate, 3);
  assert.equal(before.ok, false, 'a cost exceeding capacity does not spend the full bucket');
  assert.equal(before.remaining, 2);
  assert.equal(before.resetSec, 0);
  now = 9_000;
  assert.deepEqual(limiter.take('client', rate, 3), before, 'preserve the existing impossible-cost result');
  const allowed = limiter.take('client', rate, 0);
  assert.equal(allowed.ok, true);
  assert.equal(allowed.retryAfterSec, 0);
  assert.equal(allowed.resetSec, 0);
});

test('actual HTTP admission keeps 429 through a clock rewind and recovers after new forward time', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qv-rate-clock-'));
  let now = 10_000;
  const server = buildServer({ dataDir: dir, now: () => now, minFreeBytes: 0, retentionSweepMs: 0, logSink: () => {},
    rate: { read: { limit: 1, windowSec: 1, burst: 1 } } });
  try {
    const { url } = await server.start();
    // Stay within one existing network-key epoch; this checks refill accounting.
    for (const [time, status, delay] of [[10_000, 200, 1], [10_000, 429, 1], [9_000, 429, 2], [10_000, 429, 1], [10_999, 429, 1], [11_000, 200, 1], [11_000, 429, 1]] as const) {
      now = time;
      const response = await fetch(url + '/healthz', { headers: { connection: 'close' }, signal: AbortSignal.timeout(5_000) });
      const body = await response.json() as { status?: string; code?: string };
      assert.equal(response.status, status, `admission at ${time}`);
      assert.equal(response.headers.get('ratelimit-limit'), '1');
      assert.equal(response.headers.get('ratelimit-remaining'), '0');
      assert.equal(response.headers.get('ratelimit-reset'), String(delay));
      if (status === 429) {
        assert.equal(body.code, 'RATE_LIMITED');
        assert.equal(response.headers.get('retry-after'), String(delay));
      } else assert.equal(body.status, 'ok');
    }
  } finally { await server.stop(); rmSync(dir, { recursive: true, force: true }); }
});
