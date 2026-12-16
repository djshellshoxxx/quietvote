// Seeded smoke fuzz for the QV-JSON parser and the RFC 8785 serializer (packages/crypto/src/json.ts).
// Not coverage-guided. See docs/engineering/A10-fuzz-ts.md. Default: 3000 cases, 15 s budget per test.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QvCryptoError, canonicalize, parseQvJson, type QvJson } from '../src/index.ts';
import { fuzzConfig, runSeeded, summaryLine, SplitMix64, type CaseOutcome, type FuzzConfig } from './helpers/fuzz.ts';

const BUDGET_MS = 15_000;
const DEFAULT_CASES = 3000;
const SEED_PARSE = 0x0a10_0001n;
const SEED_SER = 0x0a10_0010n;

const NFC_CHARS = ['a', 'Z', '0', ' ', '"', '\\', '/', '\u0000', '\u001f', '\u007f', 'é', 'ß', ' ', ' ', '￾', '￿', '日', '😀', '\u{10ffff}'];
// Supplementary-plane and above-U+E000 names separate UTF-16 code-unit order from code-point order (R3-1).
const KEYS = ['a', 'b', 'k', '', '__proto__', 'constructor', 'toString', 'hasOwnProperty', 'é', '日本', 'x y', '\u{10000}', '\uffff'];
const JSON_NOISE = ['{', '}', '[', ']', '"', ',', ':', '\\', '/', ' ', '\t', '\r', '\n', '-', '+', '.', 'e', 'E', '0', '1', 'n', 't', 'f', 'u', ' ', '​', '﻿', '\ud800', '\udc00', '\u0000'];

const SAFE_MAX = BigInt(Number.MAX_SAFE_INTEGER);

function genString(rng: SplitMix64, pool: readonly string[] = NFC_CHARS): string {
  let s = '';
  const n = rng.int(8);
  for (let i = 0; i < n; i++) s += rng.pick(pool);
  return s.normalize('NFC');
}

function genSafeInt(rng: SplitMix64): number {
  const mag = rng.chance(1, 4) ? rng.pick([0n, 1n, 9n, SAFE_MAX, SAFE_MAX - 1n]) : rng.next() % (SAFE_MAX + 1n);
  if (mag === 0n) return 0;
  return rng.bool() ? Number(mag) : -Number(mag);
}

/** Generates an in-profile QV-JSON value (no null, no floats, NFC strings, plain objects with own keys). */
function genValue(rng: SplitMix64, depth: number): QvJson {
  const kind = depth >= 5 ? rng.int(4) : rng.int(10);
  switch (kind) {
    case 0:
    case 1:
      return rng.bool();
    case 2:
    case 3:
      return genSafeInt(rng);
    case 4:
    case 5:
      return genString(rng);
    case 6:
    case 7: {
      const xs: QvJson[] = [];
      const n = rng.int(5);
      for (let i = 0; i < n; i++) xs.push(genValue(rng, depth + 1));
      return xs;
    }
    default: {
      const entries: [string, QvJson][] = [];
      const n = rng.int(5);
      for (let i = 0; i < n; i++) entries.push([rng.pick(KEYS), genValue(rng, depth + 1)]);
      // Object.fromEntries defines own properties, so a "__proto__" key stays data instead of setting the prototype.
      return Object.fromEntries(entries) as QvJson;
    }
  }
}

/** Structural equality for own enumerable data; works for null-prototype and plain objects. */
function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a !== typeof b) return false;
  if (typeof a !== 'object' || a === null || b === null) return Object.is(a, b);
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    return a.length === bb.length && a.every((x, i) => sameValue(x, bb[i]));
  }
  const ka = Object.keys(a as object).sort();
  const kb = Object.keys(b as object).sort();
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/**
 * Independent RFC 8785 member-order oracle: in emitted canonical text, every object's member names must be strictly
 * ascending by UTF-16 code unit at every depth. It uses JSON.parse and an explicit comparator, not canonicalize.
 * Valid only because KEYS contains no array-index-like names (JS orders those first regardless of text order).
 */
function assertMemberOrder(text: string): void {
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) {
      v.forEach(walk);
    } else if (typeof v === 'object' && v !== null) {
      const keys = Object.keys(v);
      const ascending = [...keys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      assert.deepEqual(keys, ascending, 'RFC 8785 member order violated');
      for (const k of keys) walk((v as Record<string, unknown>)[k]);
    }
  };
  walk(JSON.parse(text));
}

function expectTyped(e: unknown, code: string, where: string): CaseOutcome {
  // A non-QV exception (TypeError, RangeError, ...) is the defect class this harness is looking for.
  if (!(e instanceof QvCryptoError)) throw new Error(`${where}: uncaught non-QV exception ${String((e as Error)?.name)}: ${String((e as Error)?.message)}`);
  assert.equal(e.code, code, `${where}: typed code`);
  return { kind: 'typed', code: e.code };
}

/** Oracle for parseQvJson: typed E_PARSE refusal, or a value whose canonical form is byte-identical and idempotent. */
function oracleParse(input: string | Uint8Array): CaseOutcome {
  let v: QvJson;
  try {
    v = parseQvJson(input);
  } catch (e) {
    return expectTyped(e, 'E_PARSE', 'parseQvJson');
  }
  const c1 = canonicalize(v);
  const v2 = parseQvJson(c1);
  assert.equal(canonicalize(v2), c1, 'canonical form must be a fixed point');
  assert.ok(sameValue(v, v2), 'reparse must yield the same value');
  return { kind: 'ok', label: 'accepted' };
}

const INSERTS = ['﻿', ',', ']', '}', ' x', '\u0000', '\n', ' ', '.5', '-0', '01', '1e3', '9007199254740992', '-9007199254740992', 'NaN', 'Infinity', 'null', '"\\ud800"', '"\\uDC00\\ud83d\\ude00"', '"\\u0065\\u0301"', '{"__proto__":1}', ',"a":0'];

function mutateText(rng: SplitMix64, text: string): string {
  let t = text;
  const rounds = 1 + rng.int(3);
  for (let r = 0; r < rounds; r++) {
    const at = rng.int(t.length + 1);
    switch (rng.int(9)) {
      case 0:
        t = t.slice(0, at) + rng.pick(INSERTS) + t.slice(at);
        break;
      case 1:
        t = t.slice(0, at) + rng.pick(JSON_NOISE) + t.slice(at + 1);
        break;
      case 2:
        t = t.slice(0, at);
        break;
      case 3:
        t = t.slice(0, at) + t.slice(at + 1 + rng.int(4));
        break;
      case 4:
        t = '['.repeat(rng.pick([31, 32, 33, 34, 40])) + t + ']'.repeat(rng.pick([31, 32, 33, 34, 40]));
        break;
      case 5:
        t = '[' + t + ',' + rng.pick(INSERTS.slice(0, 5)) + ']';
        break;
      case 6:
        t = t.normalize('NFD');
        break;
      case 7:
        t = '﻿' + t;
        break;
      default:
        t = t + rng.pick(INSERTS);
    }
  }
  return t;
}

test('fuzz json-parse: seeded mutations of canonical QV-JSON (typed E_PARSE or byte-stable value)', { timeout: BUDGET_MS }, () => {
  const cfg: FuzzConfig = fuzzConfig(SEED_PARSE, DEFAULT_CASES);
  const summary = runSeeded('json-parse', cfg, (rng) => {
    const base = canonicalize(genValue(rng, 0));
    assertMemberOrder(base);
    // Byte-identity for valid canonical text: parse then canonicalize must reproduce the exact bytes.
    const clean = parseQvJson(base);
    assert.equal(canonicalize(clean), base, 'canonical text must round-trip byte-identically');
    const mutated = mutateText(rng, base);
    if (rng.bool()) return oracleParse(mutated);
    return oracleParse(new TextEncoder().encode(mutated));
  });
  console.log(summaryLine(summary));
  assert.ok(summary.ok + summary.typed_errors === cfg.cases);
});

test('fuzz json-parse: raw byte mutations (invalid UTF-8, BOM, overlong, surrogate encodings)', { timeout: BUDGET_MS }, () => {
  const cfg = fuzzConfig(SEED_PARSE + 1n, DEFAULT_CASES);
  const summary = runSeeded('json-bytes', cfg, (rng) => {
    const bytes = Array.from(new TextEncoder().encode(canonicalize(genValue(rng, 0))));
    const extra = [[0xef, 0xbb, 0xbf], [0xc0, 0x80], [0xed, 0xa0, 0x80], [0xff], [0xf4, 0x90, 0x80, 0x80], [0x7b], [0x00]];
    const n = 1 + rng.int(3);
    for (let i = 0; i < n; i++) {
      const at = rng.int(bytes.length + 1);
      if (rng.bool()) bytes.splice(at, 0, ...rng.pick(extra));
      else bytes.splice(at, rng.int(3));
    }
    return oracleParse(Uint8Array.from(bytes));
  });
  console.log(summaryLine(summary));
  assert.ok(summary.ok + summary.typed_errors === cfg.cases);
});

test('fuzz json-parse: adversarial shapes (nesting at and past the depth limit, huge strings, number forms)', { timeout: BUDGET_MS }, () => {
  const cfg = fuzzConfig(SEED_PARSE + 2n, 400);
  const numberForms = ['0', '-0', '00', '01', '1.0', '1e2', '1E+2', '-', '+1', '9007199254740991', '9007199254740992', '-9007199254740991', '-9007199254740992', '123456789012345678901234567890', '1.', '.1', '0x10'];
  const summary = runSeeded('json-shape', cfg, (rng) => {
    const pick = rng.int(4);
    if (pick === 0) {
      const depth = rng.pick([30, 31, 32, 33, 34, 64, 500]);
      return oracleParse('['.repeat(depth) + ']'.repeat(depth));
    }
    if (pick === 1) {
      const s = 'a'.repeat(1 + rng.int(200_000));
      return oracleParse(rng.bool() ? `"${s}"` : `{"k":"${s}"}`);
    }
    if (pick === 2) return oracleParse(`[${rng.pick(numberForms)}]`);
    return oracleParse(`{"${rng.pick(KEYS)}":${rng.pick(numberForms)},"${rng.pick(KEYS)}":1}`);
  });
  console.log(summaryLine(summary));
  assert.ok(summary.ok + summary.typed_errors === cfg.cases);
});

test('fuzz json-ser: canonicalize on in-profile and out-of-profile values (typed refusal or re-parseable output)', { timeout: BUDGET_MS }, () => {
  const cfg = fuzzConfig(SEED_SER, DEFAULT_CASES);
  const weird: (() => unknown)[] = [
    () => 1.5,
    () => Number.NaN,
    () => Number.POSITIVE_INFINITY,
    () => -0,
    () => Number.MAX_SAFE_INTEGER + 2,
    () => undefined,
    () => null,
    () => 1n,
    () => Symbol('s'),
    () => () => 1,
    () => new Map(),
    () => new Date(0),
    () => new Uint8Array(2),
    () => '\ud800',
    () => 'é',
    () => ({ k: undefined }),
    () => [undefined],
    () => new Array(3),
    () => [1, , 2], // eslint-disable-line no-sparse-arrays
    () => Object.assign(Object.create({ inherited: 1 }), { own: 2 }),
    () => new (class Thing {})(),
    () => ({ '\ud800': 1 }),
  ];
  const summary = runSeeded('json-ser', cfg, (rng) => {
    let v: unknown;
    if (rng.chance(1, 2)) {
      v = genValue(rng, 0);
    } else {
      const w = rng.pick(weird)();
      v = rng.bool() ? w : [genValue(rng, 0), w, { z: w }];
    }
    if (rng.chance(1, 8)) {
      let deep: unknown = 0;
      for (let i = 0; i < 33 + rng.int(4); i++) deep = [deep];
      v = deep;
    }
    let text: string;
    try {
      text = canonicalize(v);
    } catch (e) {
      return expectTyped(e, 'E_PARSE', 'canonicalize');
    }
    assertMemberOrder(text);
    // C5 invariant (json.ts): canonicalize never emits text the parser rejects.
    let back: QvJson;
    try {
      back = parseQvJson(text);
    } catch (e) {
      throw new Error(`canonicalize emitted text the parser rejects: ${JSON.stringify(text.slice(0, 80))} (${(e as Error).message})`);
    }
    assert.equal(canonicalize(back), text, 'emitted canonical text must be a fixed point');
    return { kind: 'ok', label: 'emitted' };
  });
  console.log(summaryLine(summary));
  assert.ok(summary.ok + summary.typed_errors === cfg.cases);
});

test('fuzz json: identical seed reproduces identical summary (digest included), different seed does not', () => {
  const run = (seed: bigint) =>
    runSeeded('json-det', { seed, cases: 200 }, (rng) => {
      const text = mutateText(rng, canonicalize(genValue(rng, 0)));
      try {
        parseQvJson(text);
        return { kind: 'ok', label: 'accepted' };
      } catch (e) {
        return expectTyped(e, 'E_PARSE', 'det');
      }
    });
  const a = run(SEED_PARSE);
  const b = run(SEED_PARSE);
  assert.deepEqual(a, b);
  assert.notEqual(run(SEED_PARSE + 99n).digest, a.digest);
  console.log(summaryLine(a));
});
