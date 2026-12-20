// Seeded smoke fuzz for validateManifest (src/manifest.ts) and the closed-schema validator check() (src/schema.ts).
// Base document: the real manifest body of test-vectors/v1/elections/tiny-yesno-3v/bundle.json (synthetic vector).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { QvCryptoError } from '@quietvote/crypto';
import { check, hex, int, lit, obj, oneOf, str, arr, bool, ID_RE, validateManifest } from '../src/index.ts';
import { fuzzConfig, runSeeded, summaryLine, SplitMix64, type CaseOutcome } from './helpers/fuzz.ts';

const BUDGET_MS = 15_000;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'test-vectors');
const bundle = JSON.parse(readFileSync(join(ROOT, 'v1', 'elections', 'tiny-yesno-3v', 'bundle.json'), 'utf8')) as { manifest: { body: Record<string, unknown> } };
const BASE = bundle.manifest.body;
const ROLL_SIZE = 5;
const PROTO_KEYS = ['__proto__', 'constructor', 'prototype', 'toString', 'hasOwnProperty', 'valueOf', 'extra'];
const PROTO_SNAPSHOT = Reflect.ownKeys(Object.prototype).map(String).sort().join(',');

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

/** Deep copy that keeps own "__proto__" keys as data (structuredClone and spread are avoided on purpose). */
function clone<T>(v: T): T {
  if (Array.isArray(v)) return v.map((x) => clone(x)) as unknown as T;
  if (typeof v === 'object' && v !== null) {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v)) Object.defineProperty(out, k, { value: clone((v as Record<string, unknown>)[k]), enumerable: true, writable: true, configurable: true });
    return out as T;
  }
  return v;
}

type Path = (string | number)[];
function allPaths(v: unknown, prefix: Path = [], out: Path[] = []): Path[] {
  out.push(prefix);
  if (Array.isArray(v)) v.forEach((x, i) => allPaths(x, [...prefix, i], out));
  else if (typeof v === 'object' && v !== null) for (const k of Object.keys(v)) allPaths((v as Record<string, unknown>)[k], [...prefix, k], out);
  return out;
}
function nodeAt(root: unknown, p: Path): Record<string | number, unknown> {
  let cur = root as Record<string | number, unknown>;
  for (const k of p) cur = cur[k] as Record<string | number, unknown>;
  return cur;
}
function kindOf(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v;
}

const RETYPES: (() => unknown)[] = [
  () => null,
  () => true,
  () => 7,
  () => -1,
  () => 1.5,
  () => Number.NaN,
  () => Number.POSITIVE_INFINITY,
  () => Number.NEGATIVE_INFINITY,
  () => -0,
  () => 2 ** 53,
  () => 1e300,
  () => 'x',
  () => '',
  () => 'a'.repeat(300_000),
  () => [],
  () => [0, 1, 2, 3, 4],
  () => Array.from({ length: 5000 }, () => 0),
  () => ({}),
  () => JSON.parse('{"__proto__":"polluted"}'),
];

/** Structure-aware mutation. Returns the mutated body and the mutation class for the oracle. */
function mutate(rng: SplitMix64, base: Record<string, unknown>): { body: unknown; cls: 'delete' | 'unknown' | 'retype' | 'dup' | 'swap' | 'noop'; kindChanged: boolean; newKind?: string; from?: string } {
  const body = clone(base);
  const paths = allPaths(body).filter((p) => p.length > 0);
  const p = rng.pick(paths);
  const parent = nodeAt(body, p.slice(0, -1));
  const key = p[p.length - 1]!;
  switch (rng.int(5)) {
    case 0: {
      if (Array.isArray(parent)) parent.splice(key as number, 1);
      else delete (parent as Record<string, unknown>)[key as string];
      return { body, cls: 'delete', kindChanged: false };
    }
    case 1: {
      const target = nodeAt(body, p);
      if (typeof target !== 'object' || target === null || Array.isArray(target)) {
        // Attach the unknown field to the root when the chosen node is a leaf.
        Object.defineProperty(body, rng.pick(PROTO_KEYS), { value: 1, enumerable: true, writable: true, configurable: true });
      } else {
        Object.defineProperty(target, rng.pick(PROTO_KEYS), { value: rng.pick([1, 'x', null, true]), enumerable: true, writable: true, configurable: true });
      }
      return { body, cls: 'unknown', kindChanged: false };
    }
    case 2: {
      const from = kindOf(parent[key]);
      const to = rng.pick(RETYPES)();
      parent[key] = to as Json;
      const newKind = kindOf(to);
      return { body, cls: 'retype', kindChanged: from !== newKind, newKind, from };
    }
    case 3: {
      const node = nodeAt(body, p);
      if (Array.isArray(node) && node.length > 0) node.push(clone(node[rng.int(node.length)]));
      else if (Array.isArray(parent)) parent.push(clone(parent[key as number]));
      return { body, cls: 'dup', kindChanged: false };
    }
    default: {
      const q = rng.pick(paths.filter((x) => x.length > 0));
      const pa = nodeAt(body, p.slice(0, -1));
      const qa = nodeAt(body, q.slice(0, -1));
      const a = pa[key], b = qa[q[q.length - 1]!];
      pa[key] = b;
      qa[q[q.length - 1]!] = a;
      return { body, cls: 'swap', kindChanged: kindOf(a) !== kindOf(b), newKind: kindOf(b), from: kindOf(a) };
    }
  }
}

function assertProfileNumbers(v: unknown, where: string, path = '$'): void {
  if (typeof v === 'number') {
    assert.ok(Number.isSafeInteger(v) && !Object.is(v, -0), `accepted out-of-profile number ${String(v)} at ${path} (mutation ${where})`);
  } else if (Array.isArray(v)) v.forEach((x, i) => assertProfileNumbers(x, where, `${path}[${i}]`));
  else if (typeof v === 'object' && v !== null) for (const k of Object.keys(v)) assertProfileNumbers((v as Record<string, unknown>)[k], where, `${path}.${k}`);
}

function assertNoPollution(where: string): void {
  assert.equal(Reflect.ownKeys(Object.prototype).map(String).sort().join(','), PROTO_SNAPSHOT, `${where}: Object.prototype changed`);
  assert.equal(({} as Record<string, unknown>)['extra'], undefined, `${where}: polluted lookup`);
}

function typedOutcome(thrown: unknown, where: string): CaseOutcome {
  if (!(thrown instanceof QvCryptoError)) throw new Error(`${where}: uncaught non-QV exception ${String((thrown as Error)?.name)}: ${String((thrown as Error)?.message)}`);
  return { kind: 'typed', code: thrown.code };
}

test('fuzz manifest: validateManifest on structure-aware mutations of the real tiny-yesno-3v manifest', { timeout: BUDGET_MS }, () => {
  const baseline = validateManifest(clone(BASE), ROLL_SIZE);
  assert.equal(baseline.ok, true, 'untouched manifest must validate');
  const cfg = fuzzConfig(0x0a10_0004n, 3000);
  const summary = runSeeded('manifest', cfg, (rng) => {
    const m = mutate(rng, BASE);
    const started = performance.now();
    let result: ReturnType<typeof validateManifest>;
    try {
      result = validateManifest(m.body, ROLL_SIZE);
    } catch (e) {
      return typedOutcome(e, `validateManifest(${m.cls})`);
    } finally {
      assertNoPollution(`validateManifest(${m.cls})`);
    }
    assert.ok(performance.now() - started < 1000, `validateManifest(${m.cls}) exceeded 1 s`);
    if (!result.ok) return { kind: 'typed', code: result.error };
    // QV-JSON profile: an accepted manifest is hashed with jcs(), which refuses -0, NaN, Infinity and unsafe integers.
    assertProfileNumbers(result.value.manifest, m.cls);
    // Accepted: a mutation that changes the JSON kind of an existing schema-typed field, or adds an unknown field,
    // must not validate. (Every manifest leaf is typed by manifestSchema, so a kind change is never a valid edit.)
    if (m.cls === 'unknown' || (m.cls === 'retype' && m.kindChanged) || (m.cls === 'swap' && m.kindChanged)) {
      assert.fail(`accepted invalid mutation class=${m.cls} newKind=${m.newKind ?? ''} from=${m.from ?? ''}`);
    }
    return { kind: 'ok', label: m.cls };
  });
  console.log(summaryLine(summary));
  assert.ok(summary.ok + summary.typed_errors === cfg.cases);
});

test('fuzz manifest: cross-field rules (n vs trustees, t <= n, coordinator.m <= keys) are refused', { timeout: BUDGET_MS }, () => {
  // Reference: a violated cross-field rule must never validate. Rules named after manifest.ts:
  //   line 71: n !== trustees.length, or t > n;  coordinator check: coordinator.m > coordinator.keys.length.
  const cfg = fuzzConfig(0x0a10_0008n, 1000);
  const summary = runSeeded('manifest-cross', cfg, (rng) => {
    const body = clone(BASE) as { n: number; t: number; trustees: unknown[]; coordinator: { m: number; keys: unknown[] } };
    const which = rng.int(3);
    if (which === 0) body.n = 1 + rng.int(32);
    else if (which === 1) body.t = 1 + rng.int(32);
    else body.coordinator.m = 1 + rng.int(8);
    const violated = body.n !== body.trustees.length || body.t > body.n || body.coordinator.m > body.coordinator.keys.length;
    const res = validateManifest(body, ROLL_SIZE);
    assertNoPollution('cross-field');
    if (violated) {
      assert.equal(res.ok, false, `cross-field violation accepted (n=${body.n} t=${body.t} m=${body.coordinator.m} trustees=${body.trustees.length} keys=${body.coordinator.keys.length})`);
      return res.ok ? { kind: 'ok', label: 'violated' } : { kind: 'typed', code: res.error };
    }
    return { kind: 'ok', label: res.ok ? 'valid' : 'refused-other' };
  });
  console.log(summaryLine(summary));
  assert.ok(summary.ok + summary.typed_errors === cfg.cases);
});

test('fuzz manifest: non-object and prototype-key roots are refused without throwing', { timeout: BUDGET_MS }, () => {
  const roots: unknown[] = [undefined, null, 0, 1, '', 'x', true, [], [BASE], Object.create(null), Object.create(BASE), { proto: 'qv1-r255-sha2' }, { proto: 5 }, { proto: { toString: 1 } }];
  for (const r of roots) {
    const res = validateManifest(r, ROLL_SIZE);
    assert.equal(res.ok, false, `root ${typeof r} must be refused`);
    assertNoPollution('root');
  }
  // A null-prototype copy of the complete valid manifest is still a valid manifest (own data only).
  assert.equal(validateManifest(Object.assign(Object.create(null), clone(BASE)), ROLL_SIZE).ok, true);
});

test('fuzz schema: check() matches reference predicates for primitives, arrays, closed objects and maps', { timeout: BUDGET_MS }, () => {
  const cfg = fuzzConfig(0x0a10_0005n, 3000);
  const schemas = {
    int: int(0, 255),
    hex: hex(3),
    str: str(4, ID_RE),
    bool: bool,
    lit: lit('qv1-r255-sha2'),
    enum: oneOf('yes', 'no'),
    arr: arr(int(0, 9), 1, 3),
    obj: obj({ a: int(0, 9) }, { b: bool }),
  };
  const sample = (rng: SplitMix64): unknown => {
    const r = rng.int(16);
    const pool: unknown[] = [0, 1, 255, 256, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, -0, Number.MAX_SAFE_INTEGER, true, false, null, undefined, '', 'yes', 'no', 'qv1-r255-sha2', 'abc', 'ab', 'abcdef', 'A1', 'a-b', '~ph1', [], [1], [1, 2, 3, 4], {}, { a: 1 }, { a: 1, b: true }, { a: 1, c: 2 }, { a: 'x' }, '00ff', '00FF', '0', 'g0g0g0'];
    if (r < 12) return rng.pick(pool);
    if (r === 12) return '00'.repeat(rng.int(5));
    if (r === 13) return Array.from({ length: rng.int(6) }, () => rng.int(12));
    if (r === 14) return Object.fromEntries([[rng.pick(['a', 'b', 'c', '__proto__', 'constructor']), rng.pick([1, true, 'x'])]]);
    return rng.bool() ? 'x'.repeat(rng.int(40)) : rng.pick(['a', 'z9', 'Z']);
  };
  const ref = (name: keyof typeof schemas, v: unknown): boolean => {
    switch (name) {
      case 'int': return typeof v === 'number' && Number.isSafeInteger(v) && !Object.is(v, -0) && v >= 0 && v <= 255;
      case 'hex': return typeof v === 'string' && /^[0-9a-f]+$/.test(v) && v.length === 6;
      case 'str': return typeof v === 'string' && v.length <= 4 && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(v);
      case 'bool': return typeof v === 'boolean';
      case 'lit': return v === 'qv1-r255-sha2';
      case 'enum': return v === 'yes' || v === 'no';
      case 'arr': return Array.isArray(v) && v.length >= 1 && v.length <= 3 && v.every((x) => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 && x <= 9);
      case 'obj': {
        if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
        const o = v as Record<string, unknown>;
        const keys = Object.keys(o);
        if (!keys.every((k) => k === 'a' || k === 'b')) return false;
        if (!Object.hasOwn(o, 'a') || !(typeof o.a === 'number' && Number.isSafeInteger(o.a) && o.a >= 0 && o.a <= 9)) return false;
        return !Object.hasOwn(o, 'b') || typeof o.b === 'boolean';
      }
    }
  };
  const names = Object.keys(schemas) as (keyof typeof schemas)[];
  const summary = runSeeded('schema', cfg, (rng) => {
    const name = rng.pick(names);
    const v = sample(rng);
    const got = check(schemas[name], v) === null;
    assert.equal(got, ref(name, v), `check(${name}) disagrees with reference on ${String(JSON.stringify(v) ?? typeof v).slice(0, 60)}`);
    assertNoPollution('check');
    return { kind: 'ok', label: name };
  });
  console.log(summaryLine(summary));
  assert.ok(summary.ok === cfg.cases);
});

test('fuzz manifest regression: -0 in an integer field is refused (QV-JSON profile has no -0)', () => {
  // Minimal reproducer found by the seeded mutation above: `int(0, ...)` accepted -0 because Number.isSafeInteger(-0) is true.
  const m = clone(BASE) as { contests: { rule: { num: number } }[] };
  m.contests[0]!.rule.num = -0;
  const res = validateManifest(m, ROLL_SIZE);
  assert.equal(res.ok, false, 'validateManifest accepted -0, which jcs() refuses later');
});

test('fuzz manifest: identical seed reproduces identical mutation summary, different seed does not', () => {
  const run = (seed: bigint) =>
    runSeeded('manifest-det', { seed, cases: 200 }, (rng) => {
      const m = mutate(rng, BASE);
      const res = validateManifest(m.body, ROLL_SIZE);
      return res.ok ? { kind: 'ok', label: m.cls } : { kind: 'typed', code: res.error };
    });
  const a = run(0x0a10_0004n);
  assert.deepEqual(run(0x0a10_0004n), a);
  assert.notEqual(run(0x0a10_0004n + 1n).digest, a.digest);
  console.log(summaryLine(a));
});
