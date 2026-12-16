# A10 seeded fuzz smoke harness, TypeScript side (crypto, protocol)

Status: smoke harness, not the fuzzing required by QV-11-REQ-007 and docs/11-testing-assurance.md section 7.2.
It is deterministic and seeded, runs under `node:test`, and needs no dependencies and no network.
It does not use coverage guidance, a corpus, jazzer.js, or a differential second implementation.

## Files

- `packages/crypto/test/helpers/fuzz.ts`: SplitMix64, seed/case configuration, summary line, runner.
- `packages/protocol/test/helpers/fuzz.ts`: identical copy of the helper. The two packages do not share test helpers, so it is duplicated on purpose.
- `packages/crypto/test/fuzz-json.test.ts`: QV-JSON parser and RFC 8785 serializer (`json.ts`).
- `packages/crypto/test/fuzz-bytes.test.ts`: strict hex decoder, `isHex`, `u64` (`bytes.ts`).
- `packages/protocol/test/fuzz-manifest.test.ts`: `validateManifest` and schema `check()`.
- `packages/protocol/test/fuzz-verify.test.ts`: bundle verifier `verifyElection`.

The scripts discover these files through the existing `test/**/*.test.ts` glob in `scripts/test-workspace.mjs`.

## Running

```
npm test -w @quietvote/crypto
npm test -w @quietvote/protocol
QV_FUZZ_SEED=<decimal or 0x-hex> QV_FUZZ_CASES=<1..1000000> npm test -w @quietvote/protocol
```

- `QV_FUZZ_SEED` overrides the constant seed of each target. Each target has its own constant.
- `QV_FUZZ_CASES` overrides the case count. Values outside 1..1000000 are refused.
- Defaults: 3000 cases per parser target. The verifier target uses 60 cases because each case is a full
  `verifyElection` run, about 70 ms each. Every test has a 15 s `timeout` option, which is the budget.
- Each target prints one line: `fuzz <target> seed=<s> cases=<n> ok=<a> typed_errors=<b>`.
  `ok` counts accepted or well-formed results. `typed_errors` counts structured refusals: `QvCryptoError` codes for
  crypto targets, `Result` errors for `validateManifest`, and FAIL verdicts with an `E_*` finding for the verifier.
- A failing case throws with the target, seed, case index and per-case sub-seed. Replay with the same `QV_FUZZ_SEED`
  and at least `index + 1` cases.
- Each target has a determinism test: the same seed gives the same summary and digest, and a different seed does not.

## Targets and results (default budget, green state)

| Target | Entry point (file:line) | Cases | ok | typed errors | Defects found |
|---|---|---|---|---|---|
| json-parse (mutated canonical text) | `packages/crypto/src/json.ts:47` `parseQvJson` | 3000 | 295 | 2705 | none |
| json-bytes (invalid UTF-8, BOM, overlong) | `json.ts:47` `parseQvJson` (Uint8Array path) | 3000 | 524 | 2476 | none |
| json-shape (depth 30..500, huge strings, number forms) | `json.ts:47` | 400 | 181 | 219 | none |
| json-ser (in- and out-of-profile values) | `json.ts:207` `canonicalize` | 3000 | 1324 | 1676 | F1 (fixed) |
| hex-decode (strict lowercase even-length) | `packages/crypto/src/bytes.ts:31` `hexToBytes`, `:39` `isHex` | 3000 | 1241 | 1759 | none |
| hex-roundtrip | `bytes.ts:31`, `bytesToHex` | 3000 | 3000 | 0 | none |
| u64-range | `bytes.ts:56` `u64` | 1000 | 776 | 224 | F2 (fixed) |
| manifest (structure-aware mutations) | `packages/protocol/src/manifest.ts:54` `validateManifest` | 3000 | 542 | 2458 | F3 (fixed) |
| schema (reference predicates) | `packages/protocol/src/schema.ts:32` `check` (int case `:36`) | 3000 | 3000 | 0 | F3 (same root cause) |
| verify (bundle mutations) | `packages/protocol/src/verify.ts:114` `verifyElection` | 60 | 10 | 50 | B1 (open, todo) |

Last run (`verify`, seed 168820742): strict verdicts FAIL 50 and INCOMPLETE 10; content-only verdicts FAIL 50,
INCOMPLETE 3 and PASS 7. The content-only PASS cases are no-op, log-only or extra-key (B1) mutations. Log-only edits
are accepted in content-only mode by design: the caveat says PASS does not establish log integrity.

Not in this table: `packages/server` body parsers. The one pure parser found is `parsePinnedRoll`
(`packages/server/src/pinned-roll.ts:14`). It was skipped because it is outside the crypto/protocol lane and the
brief limits new tests to those packages. It is a candidate for a follow-up.

## Findings

- **F1 (fixed)**: `canonicalize(new Array(3))` returned `"[,,]"`, which `parseQvJson` rejects. This breaks the C5 invariant
  in `json.ts`. Red commit `93268b4`, green fix `266ae54`. The fix uses `Array.from`, so holes become `undefined` and are refused.
- **F2 (fixed)**: `u64(1.5)`, `u64(NaN)`, `u64(Infinity)` and `u64(-0.5)` threw a non-QV `RangeError` from `BigInt()`.
  Red `1b4207e`, green `b5bd91d`. The fix refuses non-integer numbers with `E_ARG`, like `u8`, `u16` and `u32`.
- **F3 (fixed)**: the `int` schema accepted `-0`, because `Number.isSafeInteger(-0)` is true. A manifest with
  `contests[0].rule.num = -0` validated, though the QV-JSON profile and `jcs()` refuse `-0`. Red `ab9a9b4`, green
  `7b5f18a`. The fix adds `!Object.is(v, -0)` to the int check.
  - Judgment call for the reviewer: F3 sits in manifest validation, close to the verifier. I treated it as schema input
    validation, not ballot, tally or cryptographic verification logic, so I fixed it rather than stopping. No
    cryptographic path changed. Checked after the fix: `validateManifest` refuses the -0 manifest, and `manifestHash`
    (`jcs()`) throws `E_PARSE` on the same value, so before the fix the failure surfaced later, not as a silent accept.
- **B1 (open BLOCKER, not fixed, owner decision)**: `verifyElection(bundle, { allowNoLog: true })` returns PASS when
  an extra top-level key is added to the untouched bundle. Minimal reproducer:
  `doc = {...bundle, manifest_x: bundle.manifest}` gives `verdict === 'PASS'`. The C1 check at `verify.ts:202-205`
  states `bundle must be {manifest, manifest_hash, roll[], log[]}`, but it does not reject extra keys. With default
  options the fuzz runs never produced PASS, so the problem is limited to the content-only opt-out.
  This is verifier semantics. It needs an owner decision and two independent reviews. The reproducer is kept as a
  node:test `todo` (`BLOCKER A10-B1`) so that the suite stays green, and the content-only oracle excludes this one
  mutation class, counted as `blocker_A10_B1_excluded`. Remove the todo once the owner decides. Strict default
  verification never PASSed a mutated bundle in the fuzz runs.

## What the oracles check

- Parsers: a `QvCryptoError` with code `E_PARSE` (any other exception is a defect), or an accepted value whose
  canonical form is a byte-identical fixed point and reparses to the same value. Canonical text generated from
  in-profile values round-trips byte-for-byte.
- Serializer: a typed refusal, or output that the parser accepts and that is a fixed point.
- Hex: an independent reference that accepts iff the input is a string of even length with only `[0-9a-f]`.
  `isHex` must agree with the same reference.
- Manifest: never throws a non-QV exception, a call takes under 1 s, `Object.prototype` keys are unchanged,
  accepted manifests contain only safe non-`-0` numbers, and any change of JSON kind or unknown key must not validate.
- Schema: `check()` equals a reference predicate for each schema type.
- Verifier: never rejects, verdict is in {PASS, INCOMPLETE, FAIL}, default options never PASS a content change, and
  content-only PASS never follows a non-log content change (B1 excluded).

## Not covered

- Coverage-guided fuzzing and corpus management (QV-11-REQ-007, docs/11 section 7.2), jazzer.js, and the 8 h weekly budget.
- Differential oracles against a second implementation (ATK-013).
- The HTTP API routes (QV-09 schema-guided fuzzing), including `packages/server` body parsers.
- Locale catalogs, CSV roll import, the ICS generator, the receipt decoder, Merkle proof decoders, and base32/base64 decoders.
  `unb64` lives in `packages/board`, outside this lane.
- Memory bounds. The harness only asserts time bounds.
- Whole-bundle time scaling. Only fixed 1 MiB hex and 512 KiB JSON-string cases are timed.
- Verifier fuzzing beyond 60 cases per run.
