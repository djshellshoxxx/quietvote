// In-memory token buckets and network buckets (QV-29 §6.2). Nothing here is ever persisted or logged.
import { createHmac, randomBytes } from 'node:crypto';
import { isIPv4, isIPv6 } from 'node:net';
import type { RateSpec } from './config.ts';

export interface Take {
  ok: boolean;
  limit: number;
  remaining: number;
  resetSec: number;
  retryAfterSec: number;
}

type Bucket =
  | { mode: 'int'; tokens: number | bigint; windowSec: number; at: number }
  | { mode: 'float'; tokens: number; at: number };

const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const MAX_SEC_MS = Math.floor(MAX_SAFE / 1000);

function floorDivSafe(num: number, den: number): number {
  const rem = num % den;
  return (num - rem) / den;
}

function ceilDivSafe(num: number, den: number): number {
  const rem = num % den;
  return (num - rem) / den + (rem > 0 ? 1 : 0);
}

export class RateLimiter {
  private readonly m = new Map<string, Bucket>();
  private readonly now: () => number;
  private readonly max: number;
  constructor(now: () => number, maxEntries = 100_000) {
    this.now = now;
    this.max = maxEntries;
  }

  private evictIfNeeded(): void {
    if (this.m.size > this.max) {
      const oldest = this.m.keys().next().value;
      if (oldest !== undefined) this.m.delete(oldest);
    }
  }

  take(key: string, spec: RateSpec, cost = 1): Take {
    const t = this.now();
    const limit = spec.limit;
    const windowSec = spec.windowSec;
    const cap = spec.burst ?? limit;
    const prev = this.m.get(key);
    const canExact = Number.isSafeInteger(limit) && limit >= 1 &&
      Number.isSafeInteger(windowSec) && windowSec >= 1 &&
      Number.isSafeInteger(cap) && cap >= 1 &&
      Number.isSafeInteger(cost) && cost >= 0 &&
      Number.isSafeInteger(t) &&
      (prev === undefined || (prev.mode === 'int' && prev.windowSec === windowSec));

    if (canExact) {
      if (prev !== undefined) this.m.delete(key);
      const canFast = windowSec <= MAX_SEC_MS &&
        limit <= MAX_SEC_MS &&
        (prev === undefined || typeof prev.tokens === 'number') &&
        (() => {
          const windowMs = windowSec * 1000;
          const denom = limit * 1000;
          const maxUnits = Math.floor(MAX_SAFE / windowMs);
          if (cap > maxUnits || cost > maxUnits) return false;
          const capS = cap * windowMs;
          const costS = cost * windowMs;
          const prevS = prev === undefined ? capS : (prev.tokens as number);
          const prevAt = prev === undefined ? t : prev.at;
          if (t > prevAt) {
            if (prevAt < 0 && t > MAX_SAFE + prevAt) return false;
            const elapsed = t - prevAt;
            if (elapsed > Math.floor((MAX_SAFE - prevS) / limit)) return false;
          } else if (t < prevAt) {
            if (t < 0 && prevAt > MAX_SAFE + t) return false;
            const gap = prevAt - t;
            const maxNeeded = Math.max(capS, costS);
            if (maxNeeded + denom > MAX_SAFE) return false;
            if (gap > Math.floor((MAX_SAFE - maxNeeded - denom) / limit)) return false;
          }
          return true;
        })();

      if (canFast) {
        const windowMs = windowSec * 1000;
        const denom = limit * 1000;
        const capS = cap * windowMs;
        const costS = cost * windowMs;
        let tokS = capS;
        let at = t;
        if (prev !== undefined) {
          const elapsed = t > prev.at ? t - prev.at : 0;
          tokS = Math.min(capS, (prev.tokens as number) + elapsed * limit);
          // A backward wall-clock step cannot make an already credited interval new again.
          at = Math.max(prev.at, t);
        }
        const ok = tokS >= costS;
        if (ok) tokS -= costS;
        this.m.set(key, { mode: 'int', tokens: tokS, windowSec, at });
        this.evictIfNeeded();
        const gapMs = tokS < capS && at > t ? at - t : 0;
        const retryAfterSec = ok ? 0 : Math.max(1, ceilDivSafe(costS - tokS + limit * gapMs, denom));
        const resetSec = tokS >= capS ? 0 : ceilDivSafe(capS - tokS + limit * gapMs, denom);
        return {
          ok, limit, remaining: Math.max(0, floorDivSafe(tokS, windowMs)),
          resetSec, retryAfterSec,
        };
      }

      // Exact BigInt promotion when any intermediate could exceed Number.MAX_SAFE_INTEGER.
      const wMs = BigInt(windowSec) * 1000n;
      const lim = BigInt(limit);
      const denom = lim * 1000n;
      const capS = BigInt(cap) * wMs;
      const costS = BigInt(cost) * wMs;
      const tB = BigInt(t);
      let at = t;
      let tokS = capS;
      if (prev !== undefined) {
        const prevS = typeof prev.tokens === 'bigint' ? prev.tokens : BigInt(prev.tokens);
        const prevAt = BigInt(prev.at);
        const elapsed = tB > prevAt ? tB - prevAt : 0n;
        const refilled = prevS + elapsed * lim;
        tokS = refilled < capS ? refilled : capS;
        at = Math.max(prev.at, t);
      }
      const ok = tokS >= costS;
      if (ok) tokS -= costS;
      this.m.set(key, { mode: 'int', tokens: tokS <= BigInt(MAX_SAFE) ? Number(tokS) : tokS, windowSec, at });
      this.evictIfNeeded();
      const atB = BigInt(at);
      const gapMs = tokS < capS && atB > tB ? atB - tB : 0n;
      let retryAfterSec = 0;
      if (!ok) {
        const sec = (costS - tokS + lim * gapMs + denom - 1n) / denom;
        retryAfterSec = sec < 1n ? 1 : Number(sec);
      }
      const resetSec = tokS >= capS ? 0 : Number((capS - tokS + lim * gapMs + denom - 1n) / denom);
      const rem = tokS <= 0n ? 0 : Number(tokS / wMs);
      return { ok, limit, remaining: rem, resetSec, retryAfterSec };
    }

    // Floating-point fallback for fractional config/cost/time or a changed window spec on an existing bucket.
    const perMs = limit / (windowSec * 1000);
    let tokens = cap;
    let at = t;
    if (prev !== undefined) {
      let prevTokens: number;
      if (prev.mode === 'float') prevTokens = prev.tokens;
      else if (typeof prev.tokens === 'number') prevTokens = prev.tokens / (prev.windowSec * 1000);
      else {
        const oldWMs = BigInt(prev.windowSec) * 1000n;
        prevTokens = Number(prev.tokens / oldWMs) + Number(prev.tokens % oldWMs) / Number(oldWMs);
      }
      tokens = Math.min(cap, prevTokens + Math.max(0, t - prev.at) * perMs);
      // A backward wall-clock step cannot make an already credited interval new again.
      at = Math.max(prev.at, t);
      this.m.delete(key);
    }
    const ok = tokens >= cost;
    if (ok) tokens -= cost;
    this.m.set(key, { mode: 'float', tokens, at }); // re-insert: Map order = recency
    this.evictIfNeeded();
    const need = ok ? 0 : cost - tokens;
    // Refill waits for a backward clock to catch up; a full bucket has no such debt.
    const refillDelaySec = tokens < cap ? Math.max(0, at - t) / 1000 : 0;
    const retry = ok ? 0 : Math.max(1, Math.ceil(need / perMs / 1000 + refillDelaySec));
    return {
      ok, limit, remaining: Math.max(0, Math.floor(tokens)),
      resetSec: Math.max(0, Math.ceil((cap - tokens) / perMs / 1000 + refillDelaySec)), retryAfterSec: retry,
    };
  }

  get size(): number {
    return this.m.size;
  }
}

/** Sliding failure counter (e.g. failed invite redemptions). */
export class FailureCounter {
  private readonly m = new Map<string, number[]>();
  private readonly now: () => number;
  constructor(now: () => number) {
    this.now = now;
  }
  blocked(key: string, spec: RateSpec): boolean {
    const t = this.now() - spec.windowSec * 1000;
    const a = (this.m.get(key) ?? []).filter((x) => x > t);
    if (a.length === 0) this.m.delete(key);
    else this.m.set(key, a);
    return a.length >= spec.limit;
  }
  fail(key: string): void {
    const a = this.m.get(key) ?? [];
    a.push(this.now());
    this.m.set(key, a);
    if (this.m.size > 100_000) {
      const k = this.m.keys().next().value;
      if (k !== undefined) this.m.delete(k);
    }
  }
}

function parseV6Groups(addr: string): number[] | undefined {
  if (!isIPv6(addr)) return undefined;
  let s = addr.toLowerCase();
  const z = s.indexOf('%');
  if (z >= 0) s = s.slice(0, z);
  if (s.includes('.')) {
    const c = s.lastIndexOf(':');
    if (c < 0) return undefined;
    const v4 = s.slice(c + 1);
    if (!isIPv4(v4)) return undefined;
    const q = v4.split('.').map(Number);
    s = `${s.slice(0, c + 1)}${((q[0]! << 8) | q[1]!).toString(16)}:${((q[2]! << 8) | q[3]!).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return undefined;
  const head = halves[0] === '' ? [] : halves[0]!.split(':');
  const tail = halves.length === 2 && halves[1] !== '' ? halves[1]!.split(':') : [];
  const fill = 8 - head.length - tail.length;
  if (halves.length === 1 ? fill !== 0 : fill < 1) return undefined;
  const groups = [...head, ...Array<string>(halves.length === 2 ? fill : 0).fill('0'), ...tail];
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return undefined;
  return groups.map((x) => parseInt(x, 16));
}

function formatV6Prefix56(g: number[]): string {
  return `${g.slice(0, 3).map((x) => x.toString(16)).join(':')}:${(g[3]! >> 8).toString(16)}/56`;
}

/**
 * The /56 network prefix of an IPv6 text address (QV-29 §6.1; QV-ADR-027 N-32(a)): the first three 16-bit groups plus the high
 * byte of the fourth, after expanding `::`. Node prints zero runs compressed, so taking colon-separated tokens of the text would
 * mix host bits into the "network" part (e.g. 2001:db8::1:2:3:4) and hand one network an almost unlimited number of buckets.
 * Unparseable input falls back to the whole string (a finer bucket cannot be chosen by a client: the socket address is set by
 * the kernel).
 */
export function v6Prefix56(addr: string): string {
  const g = parseV6Groups(addr);
  return g === undefined ? addr : formatV6Prefix56(g);
}

/**
 * Network bucket = HMAC(epoch key, address prefix): IPv4 /24, IPv6 /56. The epoch key lives only in memory
 * and rotates every 24 h and at process start. A proxy may supply its own already-hashed bucket id instead.
 */
export class BucketKeyer {
  private key: Buffer = randomBytes(32);
  private epoch: number;
  private readonly now: () => number;
  constructor(now: () => number) {
    this.now = now;
    this.epoch = Math.floor(now() / 86_400_000);
  }
  bucket(address: string | undefined, proxyId?: string): string {
    const e = Math.floor(this.now() / 86_400_000);
    if (e !== this.epoch) {
      this.epoch = e;
      this.key = randomBytes(32);
    }
    let prefix = proxyId !== undefined ? `p:${proxyId.slice(0, 128)}` : 'none';
    if (proxyId === undefined && address !== undefined) {
      if (isIPv4(address)) {
        prefix = `v4:${address.split('.').slice(0, 3).join('.')}`;
      } else {
        const g = parseV6Groups(address);
        if (g !== undefined) {
          // IPv4-mapped IPv6 (::ffff:0:0/96) groups into the corresponding IPv4 /24 prefix.
          if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff) {
            prefix = `v4:${g[6]! >> 8}.${g[6]! & 0xff}.${g[7]! >> 8}`;
          } else {
            prefix = `v6:${formatV6Prefix56(g)}`; // IPv6: /56 (QV-29 §6.1, QV-ADR-027 N-32(a))
          }
        } else {
          prefix = `raw:${address}`;
        }
      }
    }
    return createHmac('sha256', this.key).update(prefix).digest('base64url').slice(0, 22);
  }
}
