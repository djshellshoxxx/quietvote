// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import test from 'node:test';
import { RateLimiter } from '../src/ratelimit.ts';

test('RateLimiter promotes cleanly to BigInt when cap * windowMs exceeds Number.MAX_SAFE_INTEGER', () => {
  let now = 0;
  const limiter = new RateLimiter(() => now);
  // 10_000_000 * 1_000_000_000 = 1e16 > Number.MAX_SAFE_INTEGER (9.007e15)
  const spec = { limit: 10_000_000, windowSec: 1_000_000 };
  const first = limiter.take('big', spec, 1);
  assert.equal(first.ok, true);
  assert.equal(first.remaining, 9_999_999);
  assert.equal(first.resetSec, 1);
  assert.equal(first.retryAfterSec, 0);

  const drain = limiter.take('big', spec, 9_999_999);
  assert.equal(drain.ok, true);
  assert.equal(drain.remaining, 0);
  assert.equal(drain.resetSec, 1_000_000);

  const denied = limiter.take('big', spec, 1);
  assert.equal(denied.ok, false);
  assert.equal(denied.retryAfterSec, 1);

  now += 100; // 100ms * 10_000_000 = 1_000_000_000 = 1 token exact
  const refilled = limiter.take('big', spec, 1);
  assert.equal(refilled.ok, true);
  assert.equal(refilled.remaining, 0);
});

test('RateLimiter promotes cleanly when windowSec * 1000 exceeds Number.MAX_SAFE_INTEGER', () => {
  let now = 0;
  const limiter = new RateLimiter(() => now);
  const spec = { limit: 2, windowSec: 10_000_000_000_000 }; // * 1000 = 1e16 > MAX_SAFE_INTEGER
  const r1 = limiter.take('huge-win', spec);
  assert.equal(r1.ok, true);
  assert.equal(r1.remaining, 1);
  assert.equal(r1.resetSec, 5_000_000_000_000);
  const r2 = limiter.take('huge-win', spec);
  assert.equal(r2.ok, true);
  assert.equal(r2.remaining, 0);
  assert.equal(r2.resetSec, 10_000_000_000_000);
  const r3 = limiter.take('huge-win', spec);
  assert.equal(r3.ok, false);
  assert.equal(r3.retryAfterSec, 5_000_000_000_000);
});

test('RateLimiter promotes cleanly when elapsed * limit or cost * windowMs exceeds MAX_SAFE_INTEGER', () => {
  let now = 1_000;
  const limiter = new RateLimiter(() => now);
  const spec = { limit: 1_000_000, windowSec: 60, burst: 5 };
  assert.equal(limiter.take('k', spec, 5).ok, true);

  // Large elapsed jump: 2e10 * 1e6 = 2e16 > MAX_SAFE_INTEGER; cap must still clamp cleanly to 5
  now += 20_000_000_000;
  const afterJump = limiter.take('k', spec, 0);
  assert.equal(afterJump.ok, true);
  assert.equal(afterJump.remaining, 5);
  assert.equal(afterJump.resetSec, 0);

  // Huge cost exceeding MAX_SAFE_INTEGER / windowMs
  const hugeCost = limiter.take('k', spec, 200_000_000_000);
  assert.equal(hugeCost.ok, false);
  assert.equal(hugeCost.remaining, 5);
  assert.equal(hugeCost.resetSec, 0);
  assert.ok(hugeCost.retryAfterSec >= 1);
});

test('RateLimiter avoids IEEE-754 rounding errors near MAX_SAFE_INTEGER on integer floor/ceil', () => {
  let now = 0;
  const limiter = new RateLimiter(() => now);
  // windowMs = 30_000_000, cap = 300_000_000 -> cap * windowMs = 9e15 < MAX_SAFE_INTEGER (9.007e15)
  const spec = { limit: 1, windowSec: 30_000, burst: 300_000_000 };
  assert.equal(limiter.take('edge', spec, 1).ok, true);
  // Now tokensScaled = 300_000_000 * 30_000_000 - 30_000_000 = 299_999_999 * 30_000_000.
  // Advance by 29_999_999 ms -> tokensScaled = 300_000_000 * 30_000_000 - 1 (exact!)
  // Plain float Math.floor((300_000_000 * 30_000_000 - 1) / 30_000_000) would round UP to 300_000_000!
  now += 29_999_999;
  const exact = limiter.take('edge', spec, 0);
  assert.equal(exact.remaining, 299_999_999, '1 scaled unit short of 300_000_000 must floor to 299_999_999');
  assert.equal(exact.resetSec, 1);

  now += 1;
  const full = limiter.take('edge', spec, 0);
  assert.equal(full.remaining, 300_000_000);
  assert.equal(full.resetSec, 0);
});

test('RateLimiter handles large backward clock gap without safe-integer overflow', () => {
  let now = 1_000_000_000_000;
  const limiter = new RateLimiter(() => now);
  const spec = { limit: 10_000_000, windowSec: 1_000_000 };
  assert.equal(limiter.take('gap', spec, 10_000_000).ok, true);
  now = 0; // 1e12 ms backward gap; limit * gap = 1e19 > MAX_SAFE_INTEGER; +0.1ms needed => ceil = 1_000_000_001
  const r = limiter.take('gap', spec, 1);
  assert.equal(r.ok, false);
  assert.equal(r.retryAfterSec, 1_000_000_001);
  assert.equal(r.resetSec, 1_001_000_000);
});
