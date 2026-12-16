// Deterministic seeded smoke harness (QV-11-REQ-007 is NOT satisfied by this file: no coverage guidance, no corpus, no jazzer).
// Test-only. Zero dependencies. Every case draws from SplitMix64 so that a (seed, cases) pair reproduces byte-identical inputs.

const MASK64 = (1n << 64n) - 1n;

/** SplitMix64 (Steele, Lea, Flood 2014). Used only to generate test inputs; never for secrets. */
export class SplitMix64 {
  private state: bigint;

  constructor(seed: bigint) {
    this.state = seed & MASK64;
  }

  next(): bigint {
    this.state = (this.state + 0x9e3779b97f4a7c15n) & MASK64;
    let z = this.state;
    z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK64;
    z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK64;
    return z ^ (z >> 31n);
  }

  /** Uniform-ish integer in [0, n). Modulo bias is irrelevant for input generation. */
  int(n: number): number {
    if (!Number.isSafeInteger(n) || n <= 0) throw new RangeError('SplitMix64.int bound');
    return Number(this.next() % BigInt(n));
  }

  bool(): boolean {
    return (this.next() & 1n) === 1n;
  }

  /** True with probability num/den. */
  chance(num: number, den: number): boolean {
    return this.int(den) < num;
  }

  pick<T>(xs: readonly T[]): T {
    if (xs.length === 0) throw new RangeError('SplitMix64.pick empty');
    return xs[this.int(xs.length)]!;
  }
}

export interface FuzzConfig {
  seed: bigint;
  cases: number;
}

/** Reads QV_FUZZ_SEED (decimal or 0x-hex) and QV_FUZZ_CASES (1..1_000_000); falls back to the constants. */
export function fuzzConfig(defaultSeed: bigint, defaultCases: number, env: NodeJS.ProcessEnv = process.env): FuzzConfig {
  const rawSeed = env.QV_FUZZ_SEED;
  let seed = defaultSeed;
  if (rawSeed !== undefined && rawSeed !== '') {
    if (!/^(?:0x[0-9a-fA-F]{1,16}|[0-9]{1,20})$/.test(rawSeed)) throw new Error(`QV_FUZZ_SEED invalid: ${rawSeed}`);
    seed = BigInt(rawSeed) & MASK64;
  }
  const rawCases = env.QV_FUZZ_CASES;
  let cases = defaultCases;
  if (rawCases !== undefined && rawCases !== '') {
    if (!/^[0-9]{1,7}$/.test(rawCases)) throw new Error(`QV_FUZZ_CASES invalid: ${rawCases}`);
    cases = Number(rawCases);
    if (cases < 1 || cases > 1_000_000) throw new Error(`QV_FUZZ_CASES out of range 1..1000000: ${rawCases}`);
  }
  return { seed, cases };
}

export interface FuzzSummary {
  target: string;
  seed: bigint;
  cases: number;
  ok: number;
  typed_errors: number;
  /** FNV-1a over every case outcome label; equal summaries with equal digests mean identical runs. */
  digest: string;
}

/** Outcome label per case: 'ok' for an accepted/valid result, or a typed error code such as 'E_PARSE'. */
export type CaseOutcome = { kind: 'ok'; label?: string } | { kind: 'typed'; code: string };

export function summaryLine(s: FuzzSummary): string {
  return `fuzz ${s.target} seed=${s.seed.toString(10)} cases=${s.cases} ok=${s.ok} typed_errors=${s.typed_errors}`;
}

function fnv1a(text: string, hash = 0x811c9dc5): number {
  let h = hash >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/**
 * Runs `cases` seeded cases. Each case gets its own SplitMix64 derived from the master stream, so a failing case
 * can be replayed by rerunning with the same QV_FUZZ_SEED and at least (index + 1) cases.
 * Any exception thrown by `body` is rethrown with the target, seed, case index and sub-seed attached.
 */
export function runSeeded(target: string, config: FuzzConfig, body: (rng: SplitMix64, index: number) => CaseOutcome): FuzzSummary {
  const master = new SplitMix64(config.seed);
  let ok = 0;
  let typed = 0;
  let digest = 0x811c9dc5;
  for (let i = 0; i < config.cases; i++) {
    const sub = master.next();
    try {
      const out = body(new SplitMix64(sub), i);
      if (out.kind === 'ok') {
        ok++;
        digest = fnv1a(`ok:${out.label ?? ''};`, digest);
      } else {
        typed++;
        digest = fnv1a(`typed:${out.code};`, digest);
      }
    } catch (error) {
      const msg = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      throw new Error(`fuzz ${target} FAILED seed=${config.seed.toString(10)} case=${i} sub-seed=0x${sub.toString(16)}: ${msg}`, { cause: error });
    }
  }
  return {
    target,
    seed: config.seed,
    cases: config.cases,
    ok,
    typed_errors: typed,
    digest: (digest >>> 0).toString(16).padStart(8, '0'),
  };
}
