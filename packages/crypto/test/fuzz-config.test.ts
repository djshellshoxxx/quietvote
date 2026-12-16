// Pins the seeded-harness environment contract: QV_FUZZ_CASES in 1..1000000, QV_FUZZ_SEED decimal or 0x-hex.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fuzzConfig } from './helpers/fuzz.ts';

const DEFAULT_SEED = 0x0a10_0001n;

test('fuzz config: QV_FUZZ_CASES bounds 1..1000000 are enforced', () => {
  assert.throws(() => fuzzConfig(DEFAULT_SEED, 3000, { QV_FUZZ_CASES: '0' }), /out of range|invalid/);
  assert.throws(() => fuzzConfig(DEFAULT_SEED, 3000, { QV_FUZZ_CASES: '1000001' }), /out of range/);
  assert.throws(() => fuzzConfig(DEFAULT_SEED, 3000, { QV_FUZZ_CASES: '-1' }), /invalid/);
  assert.throws(() => fuzzConfig(DEFAULT_SEED, 3000, { QV_FUZZ_CASES: '1.5' }), /invalid/);
  assert.equal(fuzzConfig(DEFAULT_SEED, 3000, { QV_FUZZ_CASES: '1' }).cases, 1);
  assert.equal(fuzzConfig(DEFAULT_SEED, 3000, { QV_FUZZ_CASES: '1000000' }).cases, 1_000_000);
  assert.equal(fuzzConfig(DEFAULT_SEED, 3000, {}).cases, 3000);
});

test('fuzz config: QV_FUZZ_SEED accepts decimal and 0x-hex, refuses malformed values', () => {
  assert.equal(fuzzConfig(DEFAULT_SEED, 1, { QV_FUZZ_SEED: '42' }).seed, 42n);
  assert.equal(fuzzConfig(DEFAULT_SEED, 1, { QV_FUZZ_SEED: '0xff' }).seed, 255n);
  assert.throws(() => fuzzConfig(DEFAULT_SEED, 1, { QV_FUZZ_SEED: 'abc' }), /invalid/);
  assert.throws(() => fuzzConfig(DEFAULT_SEED, 1, { QV_FUZZ_SEED: '0x' }), /invalid/);
});
