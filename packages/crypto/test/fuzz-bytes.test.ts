// Seeded smoke fuzz for the strict hex decoder and hex/integer encoders in packages/crypto/src/bytes.ts.
// Reference oracle: accept iff the input is a string of even length whose characters are all in [0-9a-f].
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QvCryptoError, bytesToHex, hexToBytes, isHex, u64 } from '../src/index.ts';
import { fuzzConfig, runSeeded, summaryLine, SplitMix64, type CaseOutcome, type FuzzConfig } from './helpers/fuzz.ts';

const BUDGET_MS = 15_000;
const SEED = 0x0a10_0003n;

/** Reference model, written independently of bytes.ts: lowercase ASCII hex digits only, even length. */
function refDecode(h: string): Uint8Array | null {
  if (h.length % 2 !== 0) return null;
  const digit = (c: number): number => {
    if (c >= 48 && c <= 57) return c - 48;
    if (c >= 97 && c <= 102) return c - 87;
    return -1;
  };
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < h.length; i += 2) {
    const hi = digit(h.charCodeAt(i));
    const lo = digit(h.charCodeAt(i + 1));
    if (hi < 0 || lo < 0) return null;
    out[i / 2] = hi * 16 + lo;
  }
  return out;
}

const ALPHA = '0123456789abcdef' + 'ABCDEFGgxX -٠é\n\u0000\ud800';

function genHexCandidate(rng: SplitMix64): unknown {
  const kind = rng.int(12);
  if (kind === 0) return rng.pick([undefined, null, 0, 1.5, 'x', ['00'], { length: 2 }, new String('00'), 12n]);
  if (kind === 1) return 'a'.repeat(2 * (1 + rng.int(20_000))) + rng.pick(['', 'g', 'A', '٠']);
  let s = '';
  const n = rng.int(24);
  const valid = rng.chance(2, 3);
  for (let i = 0; i < n; i++) s += valid ? '0123456789abcdef'[rng.int(16)]! : rng.pick([...ALPHA]);
  if (valid && s.length % 2 === 1) s = s.slice(0, -1);
  return s;
}

function outcomeFor(e: unknown, where: string): CaseOutcome {
  if (!(e instanceof QvCryptoError)) throw new Error(`${where}: uncaught non-QV exception ${String((e as Error)?.name)}: ${String((e as Error)?.message)}`);
  return { kind: 'typed', code: e.code };
}

test('fuzz hex: hexToBytes and isHex agree with the lowercase even-length reference', { timeout: BUDGET_MS }, () => {
  const cfg: FuzzConfig = fuzzConfig(SEED, 3000);
  const summary = runSeeded('hex-decode', cfg, (rng) => {
    const input = genHexCandidate(rng);
    const expectLen = rng.chance(1, 3) ? rng.int(12) : undefined;
    const ref = typeof input === 'string' ? refDecode(input) : null;
    // isHex(h, byteLen) is the predicate form of the same rule: valid lowercase hex and, if given, exactly byteLen bytes.
    const expectIsHex = ref !== null && (expectLen === undefined || (input as string).length === 2 * expectLen);
    assert.equal(isHex(input, expectLen), expectIsHex, `isHex disagrees with reference for ${JSON.stringify(String(input).slice(0, 40))}`);
    let out: Uint8Array;
    try {
      out = hexToBytes(input as string, expectLen);
    } catch (e) {
      const got = outcomeFor(e, 'hexToBytes');
      if (ref === null) {
        assert.equal(got.kind === 'typed' && got.code, 'E_PARSE', `expected E_PARSE for ${JSON.stringify(String(input).slice(0, 40))}`);
      } else {
        assert.equal(got.kind === 'typed' && got.code, 'E_LENGTH', 'valid hex with wrong expectLen must be E_LENGTH');
        assert.notEqual(expectLen, ref.length);
      }
      return got;
    }
    assert.ok(ref !== null, 'hexToBytes accepted input the reference rejects');
    assert.ok(expectLen === undefined || ref.length === expectLen, 'hexToBytes accepted the wrong length');
    assert.deepEqual(Array.from(out), Array.from(ref!));
    assert.equal(bytesToHex(out), input);
    return { kind: 'ok', label: 'decoded' };
  });
  console.log(summaryLine(summary));
  assert.ok(summary.ok + summary.typed_errors === cfg.cases);
});

test('fuzz hex: random bytes round-trip through bytesToHex and hexToBytes', { timeout: BUDGET_MS }, () => {
  const cfg = fuzzConfig(SEED + 1n, 3000);
  const summary = runSeeded('hex-roundtrip', cfg, (rng) => {
    const len = rng.int(64);
    const b = new Uint8Array(len);
    for (let i = 0; i < len; i++) b[i] = rng.int(256);
    const h = bytesToHex(b);
    assert.match(h, /^(?:[0-9a-f]{2})*$/);
    assert.deepEqual(Array.from(hexToBytes(h, len)), Array.from(b));
    return { kind: 'ok', label: 'roundtrip' };
  });
  console.log(summaryLine(summary));
  assert.ok(summary.ok === cfg.cases);
});

/** Reference for u64: bigint in [0, 2^64), or a safe integer number that is not -0. Anything else is E_ARG. */
function refU64(n: unknown): boolean {
  if (typeof n === 'bigint') return n >= 0n && n < 1n << 64n;
  if (typeof n === 'number') return Number.isSafeInteger(n) && n >= 0 && !Object.is(n, -0);
  return false;
}

test('fuzz hex: u64 accepts exactly the reference domain and refuses everything else with E_ARG', { timeout: BUDGET_MS }, () => {
  const cfg = fuzzConfig(SEED + 2n, 1000);
  const weird: unknown[] = [null, undefined, '5', '', true, false, -0, 2 ** 53 + 1, 2 ** 53, -(2 ** 53), 2 ** 64, -1n, 1n << 64n, { valueOf: () => 1 }, [7]];
  const summary = runSeeded('u64-range', cfg, (rng) => {
    const pick = rng.int(6);
    const n: unknown =
      pick === 0 ? rng.pick(weird)
      : pick === 1 ? rng.pick([1.5, Number.NaN, Number.POSITIVE_INFINITY, -1, -0.5])
      : pick === 2 ? BigInt(rng.int(1 << 30)) << BigInt(rng.int(40))
      : pick === 3 ? rng.next() & ((1n << 64n) - 1n)
      : pick === 4 ? 2 ** rng.int(70)
      : rng.int(1000);
    const expected = refU64(n);
    try {
      const out = u64(n as number);
      assert.ok(expected, `u64 accepted ${String(n)} outside the reference domain`);
      assert.equal(out.length, 8);
      // Exact encoding: bigint(n) as 8 big-endian bytes. A precision-losing path would differ here.
      assert.equal(bytesToHex(out), (typeof n === 'bigint' ? n : BigInt(n as number)).toString(16).padStart(16, '0'));
      return { kind: 'ok', label: 'u64' };
    } catch (e) {
      const got = outcomeFor(e, `u64(${String(n)})`);
      assert.ok(!expected, `u64 refused in-domain ${String(n)}`);
      assert.equal(got.kind === 'typed' && got.code, 'E_ARG', `u64(${String(n)}) must refuse with E_ARG`);
      return got;
    }
  });
  console.log(summaryLine(summary));
  assert.ok(summary.ok + summary.typed_errors === cfg.cases);
});

test('fuzz hex: 1 MiB inputs are decided within the budget', { timeout: BUDGET_MS }, () => {
  const big = 'ab'.repeat(512 * 1024);
  const started = Date.now();
  assert.equal(hexToBytes(big).length, 512 * 1024);
  assert.throws(() => hexToBytes(big + 'g'), (e: unknown) => e instanceof QvCryptoError && e.code === 'E_PARSE');
  assert.throws(() => hexToBytes(big.toUpperCase()), (e: unknown) => e instanceof QvCryptoError && e.code === 'E_PARSE');
  assert.ok(Date.now() - started < 5000, 'large hex decisions must stay bounded');
});

test('fuzz hex: identical seed reproduces identical summary, different seed does not', () => {
  const run = (seed: bigint) =>
    runSeeded('hex-det', { seed, cases: 300 }, (rng) => {
      const input = genHexCandidate(rng);
      try {
        hexToBytes(input as string);
        return { kind: 'ok', label: 'decoded' };
      } catch (e) {
        return outcomeFor(e, 'hex-det');
      }
    });
  const a = run(SEED);
  assert.deepEqual(run(SEED), a);
  assert.notEqual(run(SEED + 1n).digest, a.digest);
  console.log(summaryLine(a));
});
