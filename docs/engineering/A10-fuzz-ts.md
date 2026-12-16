# A10 seeded fuzz smoke harness, TypeScript side (crypto, protocol)

Status: smoke harness, not the fuzzing required by QV-11-REQ-007 and docs/11-testing-assurance.md section 7.2.
It is deterministic and seeded, runs under `node:test`, and needs no dependencies and no network.
It does not use coverage guidance, a corpus, jazzer.js, or a differential second implementation.

## Files

- `packages/crypto/test/helpers/fuzz.ts`: SplitMix64, seed/case configuration, summary line, runner.
- `packages/protocol/test/helpers/fuzz.ts`: byte-identical copy of the crypto helper (the packages do not share test helpers).
- `packages/crypto/test/fuzz-json.test.ts`: QV-JSON parser and RFC 8785 serializer (`json.ts`), including an independent member-order oracle.
- `packages/crypto/test/fuzz-bytes.test.ts`: strict hex decoder, `isHex`, `u64` (`bytes.ts`).
- `packages/crypto/test/fuzz-config.test.ts`: environment bounds (`QV_FUZZ_CASES`, `QV_FUZZ_SEED`).
- `packages/protocol/test/fuzz-manifest.test.ts`: `validateManifest`, schema `check()`, cross-field manifest rules.
- `packages/protocol/test/fuzz-verify.test.ts`: bundle verifier `verifyElection`.

The scripts discover these files through the existing `test/**/*.test.ts` glob in `scripts/test-workspace.mjs`.

## Running

```
npm test -w @quietvote/crypto
npm test -w @quietvote/protocol
QV_FUZZ_SEED=<decimal or 0x-hex> QV_FUZZ_CASES=<1..1000000> npm test -w @quietvote/protocol
```

- `QV_FUZZ_SEED` overrides the constant seed of each target. Each target has its own constant.
- `QV_FUZZ_CASES` overrides the case count. Values outside 1..1000000 are refused (`QV_FUZZ_CASES=0` fails the test
  with `QV_FUZZ_CASES out of range 1..1000000: 0`).
- Defaults: 3000 cases per parser target. The verifier target uses 60 cases because each case is a full
  `verifyElection` run, about 70 ms each. Each test has a 15 s `timeout` option, which is the budget.
  Large `QV_FUZZ_CASES` values (up to 1000000) can exceed the 15 s per-test budget. This is an inference from the
  per-case cost and was not measured.
- Each target prints one line: `fuzz <target> seed=<s> cases=<n> ok=<a> typed_errors=<b>`. Under the TAP reporter
  (used for the repeat diff in Gates) the line is prefixed `# `. The verify line also appends `digest=<hex>`, the
  FNV-1a digest of the verdicts of the full run.
- `QV_FUZZ_SEED` decimal values are masked with `& MASK64` (`helpers/fuzz.ts`, `fuzzConfig`). The decimal form accepts up
  to 20 digits, but 2^64 is about 1.8e19, so decimal seeds at or above 2^64 alias to a smaller seed. This is not covered
  by `fuzz-config.test.ts` (R3-3, doc only; the code is unchanged).
  `ok` counts accepted or well-formed results. `typed_errors` counts structured refusals: `QvCryptoError` codes for
  crypto targets, `Result` errors for `validateManifest`, and FAIL verdicts with an `E_*` finding for the verifier.
- A failing case throws with the target, seed, case index and per-case sub-seed. Replay with the same `QV_FUZZ_SEED`
  and at least `index + 1` cases.

## Determinism (what is actually checked)

- Exactly these targets have an in-process determinism test (same seed twice gives identical summary and digest, a
  different seed gives a different digest): `hex-det` (`fuzz-bytes.test.ts`), `json-det` (`fuzz-json.test.ts`, parse path
  only), `manifest-det` (`fuzz-manifest.test.ts`).
- `verify` (`fuzz-verify.test.ts`): the in-process test checks only the mutation generation phase (same seed gives the
  same mutation labels and canonical lengths). The full verifier run is not repeated in-process because it does not fit
  the budget. Its verdict digest is printed on the summary line. Reproducibility of the full run was checked by running
  the fuzz suite twice and comparing the `^# fuzz` lines (see Gates).
- No determinism test exists for `json-parse`, `json-bytes`, `json-shape`, `json-ser`, `u64-range`, `hex-roundtrip`,
  `schema`, `manifest-cross`, or the environment-config tests. Their reproducibility rests on the fixed seeds and on the
  repeat diff in Gates, not on an in-process assertion.

## Targets and results (default budget, round-3 HEAD)

| Target | Entry point (file:line) | Cases | ok | typed errors | Defects found |
|---|---|---|---|---|---|
| json-parse (mutated canonical text) | `packages/crypto/src/json.ts:47` `parseQvJson` | 3000 | 297 | 2703 | none |
| json-bytes (invalid UTF-8, BOM, overlong) | `json.ts:47` (Uint8Array path) | 3000 | 515 | 2485 | none |
| json-shape (depth 30..500, huge strings, number forms) | `json.ts:47` | 400 | 180 | 220 | none |
| json-ser (in- and out-of-profile values) | `json.ts:207` `canonicalize`, sort at `:226` | 3000 | 1324 | 1676 | F1 (fixed) |
| hex-decode (strict lowercase even length) | `packages/crypto/src/bytes.ts:31` `hexToBytes`, `:39` `isHex` | 3000 | 1241 | 1759 | none |
| hex-roundtrip | `bytes.ts:31` with `bytesToHex` | 3000 | 3000 | 0 | none |
| u64-range | `bytes.ts:56` `u64` | 1000 | 639 | 361 | F4 (fixed) |
| manifest (structure-aware mutations) | `packages/protocol/src/manifest.ts:54` `validateManifest` | 3000 | 542 | 2458 | F3 (fixed) |
| manifest-cross (n/trustees, t<=n, coordinator.m) | `manifest.ts:71`, `:79` | 1000 | 65 | 935 | none (rules enforced) |
| schema (reference predicates) | `packages/protocol/src/schema.ts:32` `check` (int `:36`) | 3000 | 3000 | 0 | F3 (same root) |
| verify (bundle mutations) | `packages/protocol/src/verify.ts:114` `verifyElection` | 60 | 10 | 50 | B1 (open, todo) |

Verify run detail (seed 168820742): strict verdicts FAIL 50 and INCOMPLETE 10; content-only verdicts FAIL 50,
INCOMPLETE 3 and PASS 7. The content-only PASS cases are no-op, log-only or extra-key (B1) mutations. Log-only edits
are accepted in content-only mode by design: the caveat says PASS does not establish log integrity.

Not in this table: `packages/server` body parsers. The one pure parser found is `parsePinnedRoll`
(`packages/server/src/pinned-roll.ts:14`). It was skipped because it is outside the crypto/protocol lane and the brief
limits new tests to those packages. It is a candidate for a follow-up.

## Findings

- **F1 (fixed, MAJOR review item)**: `canonicalize(new Array(3))` returned `"[,,]"`, which `parseQvJson` rejects. This
  breaks the C5 invariant in `json.ts`. Red `93268b4`, green fix `266ae54`. The fix uses `Array.from`, so holes become
  `undefined` and are refused.
  - Disclosure: the `SEED_SER` constant was changed from `0x0a100002` to `0x0a100010` inside green commit `266ae54`,
    because it collided with the `json-bytes` seed. The red commit used the old seed. The red case was re-run at HEAD
    with the old seed against the pre-fix serializer (`packages/crypto/src/json.ts` using `.map`): exit 1, case 25,
    sub-seed `0xbc0bbc993a9ce294`. The failure now surfaces in the new independent JSON.parse oracle (SyntaxError on
    `[false,[,,],...]`), before the C5 check. Log: `evidence/A10-FUZZ-TS/r2-f5-serializer-prefix-headseed.log`.
- **F2 (fixed)**: `u64(1.5)`, `u64(NaN)`, `u64(Infinity)` and `u64(-0.5)` threw a non-QV `RangeError` from `BigInt()`.
  Red `1b4207e`, green `b5bd91d`. The fix refuses non-integer numbers with `E_ARG`, as `u8`, `u16` and `u32` do.
- **F3 (fixed)**: the `int` schema accepted `-0`, because `Number.isSafeInteger(-0)` is true. A manifest with
  `contests[0].rule.num = -0` validated, though the QV-JSON profile and `jcs()` refuse `-0`. Red `ab9a9b4`, green
  `7b5f18a`. The fix adds `!Object.is(v, -0)` to the int check.
  - Disclosure: the schema reference oracle (`ref` for `int`) was changed inside green commit `7b5f18a`. Red
    `ab9a9b4` did not fail the schema oracle, because it was written before the reference encoded the profile rule.
    The red signal for F3 is the manifest mutation test plus the explicit `-0` regression test in red `ab9a9b4`.
  - Judgment call for the reviewer: F3 sits in manifest validation, close to the verifier. I treated it as schema input
    validation, not ballot, tally or cryptographic verification logic, so I fixed it rather than stopping. No
    cryptographic path changed. After the fix, `validateManifest` refuses the -0 manifest, and `manifestHash` (`jcs()`)
    throws `E_PARSE` on the same value. Before the fix the failure surfaced later, not as a silent accept.
- **F4 (fixed, MINOR review item, round 2)**: `u64` argument validation was only partly fixed in round 1.
  Probes found `u64(undefined)` and `u64(null)` throwing a TypeError, `u64("5")` and `u64(true)` encoding, `u64(-0)`
  encoding 0, and `u64(2**53+1)` silently encoding 2^53. Red `b80266f` (exit 1, case 7,
  `TypeError: Cannot convert undefined to a BigInt`). Green `8e721e6`. The domain is now `typeof bigint` in [0, 2^64),
  or `typeof number` that is a safe integer, not `-0`, and non-negative. Anything else throws `E_ARG`. The bigint path
  keeps its range check.
  - Caller audit (grep of `u64(` in `packages/*/src`, `packages/*/test`, `packages/cli`): `crypto/src/rng.ts:29` passes a
    bigint counter. `crypto/src/additional-entropy.ts:45` passes a bigint counter. `protocol/src/ballot.ts:62` is
    `deriveXi`, whose `attempt` is `number | bigint`. Its callers pass `BigInt(...)` in `cli/src/cmd-vectors.ts:135` and
    `protocol/test/vectors.test.ts:187`, and `0` in `protocol/test/vecgen/generate.ts:333`. `web/src/flow/seal.ts:53`
    passes `req.attempt`, which is a number from the web ballot-machine counter, not external input. No caller passes a
    non-safe-integer number or a string. `board/src/entry.ts` and `board/src/receipt.ts` use the board's own `Writer.u64`
    (`board/src/bytes.ts:110`, `u64be`), not the crypto `u64`, so they are not affected by this change.
- **F5 (fixed earlier)**: see the disclosure notes under F1 and F3 for the seed and oracle changes inside green commits.
- **Python u64 divergence (not changed, R3-2)**: `verifier-py/qv_verifier/framed_hash.py:62` is `x.to_bytes(8, "big")`
  with no range or type check. Checked on this machine with `python3 -I -B`:
  - `True` encodes as `0000000000000001`, `False` as `0000000000000000`.
  - `2**53+1` encodes exactly as `0020000000000001`.
  - `None`, `str`, `float`, `dict`, `list` raise `AttributeError`.
  - `-1` and `2**64` raise `OverflowError`.
  - No QV error type is raised. The TS `u64` now refuses `bool` with `E_ARG` (its domain is bigint or safe non-negative
    number), so the two implementations diverge on `bool` input and on error type. Callers pass ints, so no wrong
    result is produced today. Python was not re-run in round 3.
- **B1 (open BLOCKER, owner decision, NOT fixed)**: `verifyElection(bundle, { allowNoLog: true })` returns PASS when an
  extra top-level key is added to the untouched bundle.
  - Minimal reproducer (TS library): `doc = {...bundle, manifest_x: bundle.manifest}`, then
    `verifyElection(doc, {allowNoLog: true}).verdict === 'PASS'`. The node:test `todo` `BLOCKER A10-B1` in
    `packages/protocol/test/fuzz-verify.test.ts` keeps the suite green. The content-only oracle excludes this mutation
    class, counted as `blocker_A10_B1_excluded`.
  - The C1 check at `packages/protocol/src/verify.ts:202-205` states `bundle must be {manifest, manifest_hash, roll[], log[]}`,
    but it does not reject extra keys. The strict default never PASSed a mutated bundle in the fuzz runs.
  - Reviewer 2 evidence, relayed by the coordinator and NOT re-run by me:
    - TS library `verifyElection(doc,{allowNoLog:true})`: PASS for an extra top-level key, and PASS for an extra key in a
      log envelope `{seq, entry, extra}`.
    - An extra key inside the manifest envelope, the manifest body, a sig, or a log entry body: FAIL `E_SCHEMA`.
    - TS CLI `qv verify --content-only`: FAIL `E_SCHEMA` `unknown top-level member`. This comes from the closed allow-list
      at `packages/verifier/src/bundle.ts:132`, which also allows a `board` member.
    - Python `verifier-py verify --content-only`: PASS for both cases. `verifier-py/qv_verifier/election.py` has no
      closed check. This is a NEW divergence between the TS CLI and the Python verifier on the same file.
    - Strict mode is INCOMPLETE in both implementations.
    - Reachable PASS paths: only `allowNoLog` callers, `packages/web/src/flow/admin.ts:183` and `:262`, and Python
      `--content-only`.
    - Severity (reviewer 2): MAJOR. No verified value is read from the extra key.
  - Spec basis: `docs/16-crypto-protocol.md:218` (item 7, closed schemas, unknown fields are an error),
    `docs/16-crypto-protocol.md:1139` (item 8, no unknown fields), `docs/34-test-vectors-conformance.md:332`
    (chk.encoding.canonical, no unknown fields). I checked these three lines myself.
  - Recommendation (NOT implemented): a closed top-level member list and a log-envelope allow-list in `verify.ts` C1
    (`:202-205`) and in `verifier-py`. Before deciding, the owner must confirm whether `board` is a legal bundle member
    and check `packages/web/src/flow/verification.ts:27` first. That line passes `board` through when present.
  - Related, reviewer 2: `-0` in a manifest integer gives TS CLI `E_SCHEMA` but Python CLI `E_PARSE`. Both refuse. The
    spec row `docs/16-crypto-protocol.md:804` lists `E_SCHEMA` for missing or unknown fields. The reviewer says the
    profile-violation wording requires `E_PARSE`. I did not verify that wording.
  - Same-defect-class candidates outside this lane, NOT changed, reachability not traced:
    `packages/board/src/bytes.ts:94-98` (`u64be` throws a plain Error and accepts -0), `packages/board/src/bytes.ts:154`
    (RangeError on untrusted input), `packages/crypto/src/ristretto.ts:67`, `packages/protocol/src/rules.ts:8,20`,
    `packages/protocol/src/group-policy-draft.ts:132` (`BigInt(num)`).

## What the oracles check

- Parsers: a `QvCryptoError` with code `E_PARSE` (any other exception is a defect), or an accepted value whose canonical
  form is a byte-identical fixed point and reparses to the same value. Canonical text generated from in-profile values
  round-trips byte-for-byte.
- Member order (RFC 8785, independent of `canonicalize`): the emitted canonical text is parsed with `JSON.parse`, and at
  every depth each object's member names must equal the same names sorted with an explicit UTF-16 comparator. Nested
  arrays are compared positionally by the round-trip check. The oracle is valid only because the KEYS pool contains no
  array-index-like names, since JS orders those first regardless of text order.
  - Round 3 (R3-1): the KEYS pool now includes `\u{10000}` (a surrogate pair, U+D800 U+DC00) and `\uffff`. In UTF-16
    code-unit order the surrogate pair sorts before `\uffff`; in code-point order it sorts after. Before this change the
    pool had only BMP names below U+E000, so a code-point comparator survived.
  - Mutant proof (R3-1): a code-point comparator replacing the `.sort()` at `json.ts:226` in a scratch edit gives
    `node --test test/fuzz-json.test.ts` exit 1 (`json-parse` case 106, `json-ser` case 87, both "RFC 8785 member
    order violated"). The file was restored by `git checkout`. Log: `evidence/A10-FUZZ-TS/r3-mutant-codepoint.log`.
  - The key pool only changes which inputs are drawn. Counts for the parse targets changed in round 3 (see table);
    `json-ser` counts did not change.
  - Mutation proof (F1): removing the `.sort()` at `packages/crypto/src/json.ts:226` in a scratch edit and running
    `test/fuzz-json.test.ts` alone gives exit 1 (`json-parse` case 1 and `json-ser` case 8, both "RFC 8785 member order
    violated"). The file was then restored from git (`git checkout`). Log:
    `evidence/A10-FUZZ-TS/r2-f1-mutant-sort-removed.log`.
- Serializer: a typed refusal, or output that the parser accepts and that is a fixed point.
- Hex: an independent reference that accepts iff the input is a string of even length with only `[0-9a-f]`. `isHex`
  must agree with the same reference.
- u64: an independent domain reference (bigint in [0, 2^64), or a safe non-negative non-`-0` number). In-domain values
  must match the exact big-endian encoding of `BigInt(n)`. Out-of-domain values must throw `E_ARG`.
- Manifest: never throws a non-QV exception, a call takes under 1 s, `Object.prototype` keys are unchanged, accepted
  manifests contain only safe non-`-0` numbers, and any change of JSON kind or unknown key must not validate.
- Cross-field (manifest-cross): if `n !== trustees.length`, or `t > n`, or `coordinator.m > coordinator.keys.length`,
  the manifest must be refused.
  - Mutation proofs: dropping the `n !== trustees.length` clause at `packages/protocol/src/manifest.ts:71` gives exit 1
    (`cross-field violation accepted (n=32 t=2 m=1 trustees=3 keys=1)`). Dropping the coordinator clause at `:79` gives
    exit 1 (`cross-field violation accepted (n=3 t=2 m=8 trustees=3 keys=1)`). Both files were restored from git.
    Logs: `evidence/A10-FUZZ-TS/r2-f2-mutant-n-dropped.log`, `evidence/A10-FUZZ-TS/r2-f2-mutant-coord-dropped.log`.
- Schema: `check()` equals a reference predicate for each schema type, including the -0 profile rule.
- Verifier: never rejects, verdict is in {PASS, INCOMPLETE, FAIL}, default options never PASS a content change, and
  content-only PASS never follows a non-log content change (B1 excluded).
- Environment: `QV_FUZZ_CASES` must be an integer in 1..1000000 and `QV_FUZZ_SEED` decimal or 0x-hex (pinned by
  `fuzz-config.test.ts`). Decimal seeds at or above 2^64 alias (see Running).

## Gates

Round 3 (HEAD `e890f3e` plus this doc commit; tests and docs only, no production change), all under
`flock -w 3600 heavy.lock`, `NODE_OPTIONS=--max-old-space-size=3072`. Logs: `evidence/A10-FUZZ-TS/r3-gate-*.log`,
summary `r3-gate-summary.txt`.

- `npm run typecheck`: exit 0
- `npm test -w @quietvote/crypto`: exit 0, 130 tests, 130 pass, 0 fail
- `npm test -w @quietvote/protocol`: exit 0, 449 tests, 448 pass, 0 fail, 1 todo (B1)
- `npm run vectors:check`: exit 0, 438/438 passed
- Fuzz repeat, crypto: `node --test --test-reporter=tap test/fuzz-*.test.ts` run twice; the `^# fuzz` lines are identical
  (`diff` empty)
- Fuzz repeat, protocol: same, identical
- `QV_FUZZ_CASES=0`: exit 1 with `QV_FUZZ_CASES out of range 1..1000000: 0` (expected refusal)

Re-run independently by the reviewer in round 2 (per the coordinator): typecheck, crypto, protocol, `vectors:check`
438/438, and Python `vectors` 290/290. Python was not re-run in round 3, since round 3 touched no Python code.

Author-run only, NOT independently re-run by the reviewer (round 2, exit 0 at `182362f`, logs `gate-*.log`):
- `npm test -w @quietvote/board`: 90 tests, 90 pass
- `npm test -w @quietvote/web`: 558 tests, 558 pass
- `npm test -w @quietvote/server`: 727 tests, 726 pass, 0 fail, 1 skipped (pre-existing skip, not introduced here)
- `npm run trace:check`: exit 0
- `npm run tools:test`: exit 0, 176 pass

The board, web, server, trace and tools:test suites were last run in round 2 (HEAD `182362f`). Round 3 changed only
`packages/crypto/test/fuzz-json.test.ts`, which those suites do not import, but they were not re-run in round 3.

## Not covered

- Coverage-guided fuzzing and corpus management (QV-11-REQ-007, docs/11 section 7.2), jazzer.js, and the 8 h weekly budget.
- Differential oracles against a second implementation (ATK-013).
- HTTP API routes (QV-09 schema-guided fuzzing), including `packages/server` body parsers (`parsePinnedRoll` at
  `packages/server/src/pinned-roll.ts:14` is the candidate).
- Cross-field manifest rules other than n/trustees, t<=n and coordinator.m (no fuzz oracle yet):
  `packages/protocol/src/manifest.ts:90` (witness_quorum vs witnesses), `:95` (time ordering), `:139` (roll.root and
  roll.size pairing), `:141` (min_counted_ballots and privacy_ack), `:108` (yes-no options), `:121` (k-of-n bounds),
  `:126` (rule fraction), `:130` (status-quo option). Each is cheap to add with the same pattern if the owner wants them.
- Serializer key order is now covered by the independent member-order oracle (F1), not by a separate target.
- Locale catalogs, CSV roll import, the ICS generator, the receipt decoder, Merkle proof decoders.
- Base32/base64 decoders. `unb64` lives in `packages/board`, outside this lane.
- Memory bounds. The harness only asserts time bounds.
- Whole-bundle time scaling. Only fixed 1 MiB hex and 512 KiB JSON-string cases are timed.
- Verifier fuzzing beyond 60 cases per run. Its full run is not repeated in-process (see Determinism).
- Large `QV_FUZZ_CASES` budgets (inference only, unmeasured, see Running).
- Log-envelope and bundle-member closure (B1), pending owner decision.
