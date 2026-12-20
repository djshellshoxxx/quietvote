// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import test from 'node:test';
import type { RateSpec } from '../src/config.ts';
import { RateLimiter, type Take } from '../src/ratelimit.ts';

class RationalOracle {
  private num = 0n;
  private den = 1n;
  private at = 0;
  private init = false;

  private static gcd(a: bigint, b: bigint): bigint {
    let x = a < 0n ? -a : a;
    let y = b < 0n ? -b : b;
    while (y !== 0n) {
      const t = x % y;
      x = y;
      y = t;
    }
    return x;
  }

  private norm(): void {
    const g = RationalOracle.gcd(this.num, this.den);
    this.num /= g;
    this.den /= g;
  }

  take(t: number, spec: RateSpec, cost = 1): Take {
    const cap = BigInt(spec.burst ?? spec.limit);
    const lim = BigInt(spec.limit);
    const wMs = BigInt(spec.windowSec) * 1000n;
    if (!this.init) {
      this.init = true;
      this.num = cap;
      this.den = 1n;
      this.at = t;
    } else {
      const elapsed = t > this.at ? BigInt(t - this.at) : 0n;
      // tokens = min(cap, num/den + elapsed * lim / wMs)
      const n = this.num * wMs + elapsed * lim * this.den;
      const d = this.den * wMs;
      if (n >= cap * d) {
        this.num = cap;
        this.den = 1n;
      } else {
        this.num = n;
        this.den = d;
        this.norm();
      }
      if (t > this.at) this.at = t;
    }
    const c = BigInt(cost);
    const ok = this.num >= c * this.den;
    if (ok) {
      this.num -= c * this.den;
      this.norm();
    }
    const remaining = Number(this.num / this.den);
    const isFull = this.num >= cap * this.den;
    const gapMs = !isFull && this.at > t ? BigInt(this.at - t) : 0n;
    const ceilDiv = (a: bigint, b: bigint): bigint => (a <= 0n ? 0n : (a + b - 1n) / b);
    const denom = this.den * lim * 1000n;
    let retryAfterSec = 0;
    if (!ok) {
      const needNum = c * this.den - this.num;
      const sec = ceilDiv(needNum * wMs + this.den * lim * gapMs, denom);
      retryAfterSec = Number(sec < 1n ? 1n : sec);
    }
    const missingNum = isFull ? 0n : cap * this.den - this.num;
    const resetSec = isFull ? 0 : Number(ceilDiv(missingNum * wMs + this.den * lim * gapMs, denom));
    return { ok, limit: spec.limit, remaining, resetSec, retryAfterSec };
  }
}

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s;
  };
}

test('RateLimiter matches exact BigInt rational model across prime windows, bursts, weighted costs, and clock steps', () => {
  const specs: RateSpec[] = [
    { limit: 2, windowSec: 3600 },
    { limit: 3, windowSec: 7, burst: 5 },
    { limit: 7, windowSec: 13, burst: 10 },
    { limit: 17, windowSec: 60, burst: 4 },
    { limit: 1, windowSec: 3, burst: 1 },
  ];
  const rand = lcg(0x5eed1234);
  for (const spec of specs) {
    let now = 1_000_000;
    const limiter = new RateLimiter(() => now);
    const oracle = new RationalOracle();
    for (let step = 0; step < 300; step++) {
      const r = rand();
      const mode = r % 10;
      if (mode < 2) now -= (r % 2500); // backward clock step
      else if (mode < 7) now += (r % 5000); // small forward ms step
      else now += (r % 400_000); // larger jump
      const cost = (r >>> 4) % 4; // includes 0, 1, 2, 3
      const actual = limiter.take('k', spec, cost);
      const expected = oracle.take(now, spec, cost);
      assert.deepEqual(actual, expected, `spec=${JSON.stringify(spec)} step=${step} now=${now} cost=${cost}`);
    }
  }
});

test('partitioned time increments yield exact identical token accumulation to single jumps', () => {
  const spec: RateSpec = { limit: 7, windowSec: 3600, burst: 10 };
  const partitions = [
    [1000, 2000, 3000, 17, 983, 180_000],
    Array.from({ length: 100 }, () => 1870),
    [1, 1, 1, 186_997],
  ];
  const total = 187_000;
  let nowBulk = 50_000;
  const bulk = new RateLimiter(() => nowBulk);
  assert.equal(bulk.take('k', spec, 10).ok, true);
  nowBulk += total;
  const bulkTake = bulk.take('k', spec, 0);

  for (const parts of partitions) {
    let nowPart = 50_000;
    const part = new RateLimiter(() => nowPart);
    assert.equal(part.take('k', spec, 10).ok, true);
    for (const dt of parts) {
      nowPart += dt;
      part.take('k', spec, 0);
    }
    assert.deepEqual(part.take('k', spec, 0), bulkTake, `partition sum=${parts.reduce((a, b) => a + b, 0)}`);
  }
});

test('floating-point fallback handles fractional config, cost, clock, and windowSec transitions cleanly', () => {
  let now = 0;
  const limiter = new RateLimiter(() => now);
  // Fractional cost on integer spec
  assert.equal(limiter.take('frac-cost', { limit: 2, windowSec: 1 }, 0.5).ok, true);
  assert.equal(limiter.take('frac-cost', { limit: 2, windowSec: 1 }, 1.5).ok, true);
  assert.equal(limiter.take('frac-cost', { limit: 2, windowSec: 1 }, 0.5).ok, false);
  now += 250;
  assert.equal(limiter.take('frac-cost', { limit: 2, windowSec: 1 }, 0.5).ok, true);

  // Fractional spec limit/window
  assert.equal(limiter.take('frac-spec', { limit: 1.5, windowSec: 0.5 }, 1).ok, true);
  assert.equal(limiter.take('frac-spec', { limit: 1.5, windowSec: 0.5 }, 1).ok, false);

  // Changed windowSec on existing integer bucket
  now = 10_000;
  assert.deepEqual(limiter.take('win-change', { limit: 2, windowSec: 3600 }), { ok: true, limit: 2, remaining: 1, resetSec: 1800, retryAfterSec: 0 });
  now += 15_000; // +1 token under new spec (4/60s), capped at 4 -> 2 tokens -> cost 1 leaves 1
  const changed = limiter.take('win-change', { limit: 4, windowSec: 60 }, 1);
  assert.equal(changed.ok, true);
  assert.equal(changed.remaining, 1);

  // Fractional timestamp
  now = 20_000.5;
  assert.equal(limiter.take('frac-time', { limit: 2, windowSec: 1 }).ok, true);
});
