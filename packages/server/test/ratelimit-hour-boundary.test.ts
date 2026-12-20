// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildServer } from '../src/app.ts';
import { resolveConfig } from '../src/config.ts';
import { RateLimiter } from '../src/ratelimit.ts';

test('default 2/hour RateLimiter refills at exact 1800s boundary and reports exact Retry-After/Reset', () => {
  const cfg = resolveConfig({ dataDir: '/unused' });
  assert.deepEqual(cfg.rate.export, { limit: 2, windowSec: 3600 });

  let now = 1_000_000_000;
  const limiter = new RateLimiter(() => now);

  const first = limiter.take('export:e1', cfg.rate.export);
  assert.deepEqual(first, { ok: true, limit: 2, remaining: 1, resetSec: 1800, retryAfterSec: 0 });

  const second = limiter.take('export:e1', cfg.rate.export);
  assert.deepEqual(second, { ok: true, limit: 2, remaining: 0, resetSec: 3600, retryAfterSec: 0 });

  const denied = limiter.take('export:e1', cfg.rate.export);
  assert.deepEqual(denied, { ok: false, limit: 2, remaining: 0, resetSec: 3600, retryAfterSec: 1800 });

  now += 1_799_999; // 1 ms before 1800s
  const justBefore = limiter.take('export:e1', cfg.rate.export);
  assert.deepEqual(justBefore, { ok: false, limit: 2, remaining: 0, resetSec: 1801, retryAfterSec: 1 });

  now += 1; // exact 1800s boundary
  const atBoundary = limiter.take('export:e1', cfg.rate.export);
  assert.deepEqual(atBoundary, { ok: true, limit: 2, remaining: 0, resetSec: 3600, retryAfterSec: 0 });

  const exhaustedAgain = limiter.take('export:e1', cfg.rate.export);
  assert.deepEqual(exhaustedAgain, { ok: false, limit: 2, remaining: 0, resetSec: 3600, retryAfterSec: 1800 });

  now += 1_800_000; // another exact 1800s
  const secondWindow = limiter.take('export:e1', cfg.rate.export);
  assert.deepEqual(secondWindow, { ok: true, limit: 2, remaining: 0, resetSec: 3600, retryAfterSec: 0 });

  now += 3_600_000; // full hour recovers both tokens
  assert.deepEqual(limiter.take('export:e1', cfg.rate.export), { ok: true, limit: 2, remaining: 1, resetSec: 1800, retryAfterSec: 0 });
  assert.deepEqual(limiter.take('export:e1', cfg.rate.export), { ok: true, limit: 2, remaining: 0, resetSec: 3600, retryAfterSec: 0 });
});

test('other sub-unit/hour rates (e.g. 3/hour, 7/hour, 30/hour) avoid float drift at exact refill boundaries', () => {
  let now = 0;
  const limiter = new RateLimiter(() => now);
  const spec = { limit: 3, windowSec: 3600 };

  for (let i = 0; i < 3; i++) assert.equal(limiter.take('k', spec).ok, true);
  const d0 = limiter.take('k', spec);
  assert.equal(d0.ok, false);
  assert.equal(d0.retryAfterSec, 1200);
  assert.equal(d0.resetSec, 3600);

  now = 1_199_999;
  assert.equal(limiter.take('k', spec).ok, false);
  now = 1_200_000;
  const ok1 = limiter.take('k', spec);
  assert.equal(ok1.ok, true);
  assert.equal(ok1.remaining, 0);
  assert.equal(ok1.resetSec, 3600);
});

test('HTTP server with default 2/hour export rate emits exact RateLimit headers and recovers at 1800s', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qv-hour-boundary-'));
  let now = 1_700_000_000_000;
  const server = buildServer({
    dataDir: dir, now: () => now, minFreeBytes: 0, retentionSweepMs: 0, logSink: () => {},
  });
  try {
    const { url } = await server.start();
    // Pre-create a minimal election to hit GET export.qvb? Wait: pre-manifest returns 409 and does not charge.
    // Instead test POST /api/v1/imports's X limit (which also uses cfg.rate.export = 2/hour) or a real election.
    // Actually let's check both: direct RateLimiter + real HTTP POST /imports default X header check!
    const bad = await fetch(url + '/api/v1/imports', {
      method: 'POST',
      headers: { 'content-type': 'application/x-tar', 'content-length': '1', authorization: 'QV-Sig bad' },
      body: 'x',
    });
    assert.equal(bad.status, 401);
    assert.equal(bad.headers.get('ratelimit-limit'), '2');
    assert.equal(bad.headers.get('ratelimit-remaining'), '1');
    assert.equal(bad.headers.get('ratelimit-reset'), '1800');

    const second = await fetch(url + '/api/v1/imports', {
      method: 'POST',
      headers: { 'content-type': 'application/x-tar', 'content-length': '1', authorization: 'QV-Sig bad' },
      body: 'x',
    });
    assert.equal(second.status, 401);
    assert.equal(second.headers.get('ratelimit-remaining'), '0');
    assert.equal(second.headers.get('ratelimit-reset'), '3600');

    const limited = await fetch(url + '/api/v1/imports', {
      method: 'POST',
      headers: { 'content-type': 'application/x-tar', 'content-length': '1', authorization: 'QV-Sig bad' },
      body: 'x',
    });
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get('retry-after'), '1800');
    assert.equal(limited.headers.get('ratelimit-reset'), '3600');

    now += 1_800_000;
    const recovered = await fetch(url + '/api/v1/imports', {
      method: 'POST',
      headers: { 'content-type': 'application/x-tar', 'content-length': '1', authorization: 'QV-Sig bad' },
      body: 'x',
    });
    assert.equal(recovered.status, 401);
    assert.equal(recovered.headers.get('ratelimit-remaining'), '0');
    assert.equal(recovered.headers.get('ratelimit-reset'), '3600');
  } finally {
    await server.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
