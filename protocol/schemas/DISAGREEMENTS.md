# Schema vs implementation disagreements (B2A-SCHEMAS)

Rule: any accept/reject difference between a JSON Schema in `protocol/schemas/` and the
PR #71 implementation is recorded here. It is not silently resolved. Where the
implementation and the spec agree, the implementation is the reference. The schema
is then changed to match, or the rule is left as a documented semantic-only gap.

Evidence: `protocol/tools/validate_schemas.py --crosscheck` with `QV_PR71_ROOT` set,
run at PR #71 commit `891092bf3f4d3443f6e97ef4cdfe022d3211876c`
(44 manifest fixtures: 29 agree, 15 documented gaps, 0 unexpected).
Run output and sha256 are in the B2A evidence directory.

## Method limits

- TS side: `packages/protocol/src/manifest.ts` `validateManifest`, run under
  `node --experimental-strip-types` (Node 22.23.5) with a test-only
  `@quietvote/crypto` stub. `ed25519IsStrictPoint` is stubbed to accept any 32-byte
  value, so curve-point validity is not exercised (D-07).
- Schema side: python3 `jsonschema` 4.26.0, Draft 2020-12. Patterns use explicit
  end-of-input (`(?![\s\S])`); see D-06.
- `manifest` and `group-policy-draft` are run against PR #71 TS (`--crosscheck`).
  `governance-rules` is checked against the PR #71 conformance expectations in
  `conformance/governance/v1/cases.json` (`governance.ts` needs the crypto package for
  hashing and signatures, so it is not run). `error-codes` and `check-ids` are data
  registries with no TS validator. The lifecycle has its own node:test validator.

## Findings

### D-01 beacon tie-break (resolved to implementation)

- Schema source: `packages/protocol/src/schema.ts:196` lists `beacon` in the
  `tie_break.type` enum.
- Implementation: `packages/protocol/src/manifest.ts:128` rejects it (`E_MANIFEST`,
  "beacon tie-break unavailable in suite v1"). Vector `manifest-beacon-tie-break`
  expects `E_MANIFEST`.
- Resolution: `manifest.schema.json` excludes `beacon`, matching the implementation and
  the vector. The schema.ts enum is internally inconsistent with manifest.ts; that
  inconsistency is left in place (no PR #71 change allowed).
- Fixture: `fixtures/manifest/invalid/manifest-beacon-tie-break.json` (keyword `enum`).

### D-02 schema accepts, TS rejects: cross-field rules (15 documented gaps)

JSON Schema 2020-12 cannot compare two fields or count array items against another
field. Each of these is accepted by `manifest.schema.json` and rejected by TS. They
are kept as semantic-only fixtures (`fixtures/manifest/semantic-only/`) so the gap is
visible and tested. They must be enforced by the B2b implementation or by a semantic
validator layer.

| Fixture | TS error | TS line | Rule |
|---|---|---|---|
| manifest-t-greater-than-n | E_MANIFEST | manifest.ts:71 | t > n |
| manifest-n-not-trustee-count | E_MANIFEST | manifest.ts:71 | n != trustees.length |
| manifest-trustee-index-order | E_MANIFEST | manifest.ts:75 | trustee index must be 1..n in order |
| manifest-duplicate-trustee-key | E_MANIFEST | manifest.ts:76 | duplicate sign_pk |
| manifest-time-order | E_MANIFEST | manifest.ts:95 | created <= voting_open < voting_close |
| manifest-impossible-calendar-date | E_MANIFEST | manifest.ts:93 via validTs (13-19) | 2026-02-30 matches the regex but is not a real date |
| manifest-duplicate-contest | E_MANIFEST | manifest.ts:99 | duplicate contest id |
| manifest-k-equals-n | E_MANIFEST | manifest.ts:121 | k-of-n requires k < n |
| manifest-approval-winners-over-options | E_MANIFEST | manifest.ts:118 | winners > option count |
| manifest-rule-num-over-den | E_MANIFEST | manifest.ts:126 | rule fraction > 1 |
| manifest-status-quo-option-unknown | E_MANIFEST | manifest.ts:130 | status-quo option not among contest options |
| manifest-quorum-fraction-num-over-den | E_MANIFEST | manifest.ts:136 | quorum num > den |
| manifest-witness-quorum-over-witnesses | E_MANIFEST | manifest.ts:90 | witness_quorum > witnesses.length |
| manifest-title-not-nfc | E_MANIFEST | manifest.ts:68 | free text not NFC (Unicode normalization is not a JSON Schema feature) |
| manifest-title-length-utf16 | E_SCHEMA | schema.ts:39 | see D-05 |

Resolution: left as semantic-only (schema is weaker by design, documented here).

### D-03 error-class labels differ (accept/reject agree)

For the 25 agreeing fixtures the accept/reject verdicts match, but the TS error class
is often `E_MANIFEST` where a schema keyword failure would naturally be read as
`E_SCHEMA` (QV-16 section 5.20 class). Examples: `mutation-roll-root-without-size`
(`dependentRequired`), `mutation-quorum-count-with-num` (`not`),
`mutation-rule-on-single-choice` (`not`), `mutation-yes-no-selection-limit-2` (`const`),
`mutation-witness-quietvote-prefix` (`pattern`), `mutation-floor-below-10-without-ack`
(`required`).

Resolution: not picked. The schema does not emit QV-16 codes. B2b must map a schema
failure to a QV-16 code using the implementation's class for that rule, not the
keyword name. The fixture `ts_expect` records what TS returns.

### D-04 vector error codes checked

All 11 negative manifest vectors from `test-vectors/v1/protocol/manifest/manifest.json`
produce the same error code from TS as the vector's `expect.error`. The cross-check
reports any mismatch as `ts_error_mismatch`. A mismatch is counted as UNEXPECTED and fails
`validate_schemas.py --crosscheck` (review item 8; unit test
`test_mismatched_ts_error_code_fails_the_run`). None were found in the pinned run.

### D-05 string length units

- Implementation: `schema.ts:39` `v.length <= s.max` counts UTF-16 code units.
- Schema: `maxLength` counts Unicode code points.
- Example: 200 copies of U+1F5F3 (astral, 2 UTF-16 units each) is 400 units (TS rejects,
  `E_SCHEMA`) but 200 code points (schema accepts). Fixture
  `manifest-title-length-utf16`.
- Resolution: left as a documented gap. B2b must count UTF-16 units to match TS, or the
  spec must pick one unit. The spec is silent (not picked here).

### D-06 regex end-of-input semantics

- Implementation: `schema.ts:24` `ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/` (JS, no `m`
  flag, so `$` is end of input).
- Python `re` treats `$` as also matching before a final newline, so a naive pattern
  would accept `budget\n` where TS rejects it.
- Resolution: schema patterns end with `(?![\s\S])` instead of `$`. Fixture
  `mutation-contest-id-trailing-newline` (keyword `pattern`) is an invalid fixture, so
  this is tested.
- Review correction: an earlier version of this note said all patterns were fixed. That
  was false for `error-codes.schema.json` (map key, value and `$defs`) and
  `check-ids.schema.json` (bare `$`). Both are now anchored. Fixtures
  `error-codes/invalid/map-key-trailing-newline`, `error-codes/invalid/map-value-trailing-newline`
  and `check-ids/invalid/check-id-trailing-newline` cover them.

### D-07 stubbed curve-point check (not a disagreement; a limit)

- `manifest.ts:35,76,80,81,88` call `ed25519IsStrictPoint` (35 is `rollRoot`). The real check uses
  `@noble/curves` and is not runnable without `npm install`, which this lane prohibits.
- The stub accepts any 32-byte value. Invalid-point rejections are therefore not
  cross-checked. Those rules are not encoded in the schema either (not expressible).
- Resolution: none in the schema. B2b must test curve-point validity with the real
  implementation.

### D-08 `docs/34` example refers to `#/$defs/code` in the registry

- `docs/34-test-vectors-conformance.md:210` uses `error-codes.json#/$defs/code`.
- The PR #71 `error-codes.json` (pinned, not edited) has no `$defs`.
- Resolution: `error-codes.schema.json` defines `$defs/code` for that reference. The data file is unchanged.

### D-09 `types.ts` ErrorCode union does not contain every mapped code

- `error-codes.json` map keys include `E_LENGTH` and `E_DOMAIN_UNKNOWN`. The
  `packages/protocol/src/types.ts:4-14` `ErrorCode` union does not list them.
- Both codes exist in the crypto package. `packages/crypto/src/errors.ts:5-6`
  (`CryptoErrorCode`) defines them. They are thrown at `packages/crypto/src/bytes.ts:35`
  (`E_LENGTH`) and `packages/crypto/src/transcript.ts:53` (`E_DOMAIN_UNKNOWN`), and
  also at `transcript.ts:54` and `:101` and `share-cipher.ts:68`, `ristretto.ts:43`.
- Governance codes `E_RULES_*` (`packages/protocol/src/governance.ts:38`,
  `GovernanceErrorCode`) are not in the map. Left as is (owner-gated Governance v1, ODR-01).
- Resolution: not picked. Recorded here; the registry schema accepts any `E_[A-Z0-9_]+`
  key so the data is not rejected. B2b should decide whether TS or the registry is
  authoritative.

### D-10 group policy draft: schema accepts, TS rejects (9 documented gaps)

`group-policy-draft.ts:116-147` cross-field bounds. JSON Schema cannot compare fields
against each other, so these are semantic-only. Fixture stems:

`approval-k-over-n` (k <= n, ts:116), `trustee-min-t-not-majority` (2*min_t > min_n, ts:120),
`trustee-min-t-over-n` (min_t <= min_n, ts:119), `max-voting-below-min` (ts:118),
`threshold-num-over-den` (ts:127), `class-min-voting-over-max` (ts:128),
`suggested-voting-below-effective-min` (ts:134-137), `entrenched-ratio-below-three-quarters`
(4*num >= 3*den, ts:132), `literal-template-collective-T3` (the literal T3 template is
invalid because its 48h suggestion is below the 168h effective minimum; documented in
`docs/GROUP-POLICY-DRAFT.md:49-53`).

Resolution: the schema encodes what JSON Schema can express (sponsored needs >= 1
sponsor, odd arbiter count, unique exclusions and grounds, enabled halt needs >= 1 halt,
entrenched quorum >= 6000 and gte, closed objects). The rest is semantic-only.

Template transcription check: the three templates in `derive_fixtures.group_policy_template`
equal the PR #71 `groupPolicyTemplate` output exactly (`crosscheck` rows marked `equal`).

### D-11 governance cases: schema accepts, PR #71 expects INVALID (22 documented gaps)

From `conformance/governance/v1/cases.json`, 22 INVALID cases are accepted by the
schema. Each is a rule that needs curve arithmetic, hashing, signature checks, chain
history, or a cross-field comparison. None is a schema-level omission except where noted.

- Anchor (`E_RULES_ANCHOR`, governance.ts:166,174): `wrong-genesis-pin`, `wrong-identity-pin`.
- Signature (`E_RULES_SIG`, governance.ts:156-159): `duplicate-signers`, `reversed-signers`,
  `missing-identity-signature`, `insufficient-stewards`, `signature-flipped`,
  `foreign-signature`, `replacement-self-authorizes`.
- Chain (`E_RULES_CHAIN`, governance.ts:187-192): `wrong-predecessor`, `competing-amendment`,
  `missing-version`.
- Bound, cross-field (`E_RULES_BOUND`): `count-key-mismatch` (governance.ts:99),
  `threshold-too-large` (group-policy-draft.ts:127), `entrenched-threshold-low`
  (group-policy-draft.ts:132), `vote-min-beyond-max` (group-policy-draft.ts:118),
  `trustee-nonmajority` (group-policy-draft.ts:120), `protected-change-ordinary-vote`
  (governance.ts:193, needs the previous body).
- Schema-coded but semantic: `wrong-group-id` (governance.ts:87, hash), `small-order-identity`
  and `small-order-steward` (curve point, governance.ts:61), `unsorted-stewards`
  (governance.ts:93, sort order).

Resolution: left as semantic-only, implemented in `governance.ts`. The schema is not
the place to check them. `duplicate-stewards` is rejected by the schema (uniqueItems on
steward_keys), so it agrees with the implementation and is not a gap.

Error-class note (as D-03): a schema failure such as `minItems` on `sigs` corresponds to
TS `E_RULES_SIG` in `no-signatures`. The class is not inferred from the keyword.

### D-12 witness name whitespace: Python `\s` differs from JS `\s`

- Implementation: `packages/protocol/src/schema.ts:27` `WITNESS_NAME_RE = /^[^\s+]{1,64}$/`
  (JS `\s`: ECMAScript WhiteSpace and LineTerminator). U+001C to U+001F are not in JS `\s`;
  U+FEFF is.
- Previous schema used Python `\s` (`manifest.schema.json`): it rejected `a\u001cb` (TS accepts)
  and accepted `a\ufeffb` (TS rejects). Found in review.
- Resolution: the schema now spells the ECMAScript set out explicitly:
  `\t \n \v \f \r space U+00A0 U+1680 U+2000-U+200A U+2028 U+2029 U+202F U+205F U+3000 U+FEFF`.
  Fixtures: `manifest/valid/manifest-valid-witness-name-c0-separator` (accepted by both) and
  `manifest/invalid/mutation-witness-name-zwnbsp` (rejected by both). The cross-check reports
  both as `agree`.
- Other patterns: no `\s`, `\S`, `\d` or `\w` class is used in any schema pattern. Digits are
  written `[0-9]`.

### D-13 lifecycle findings (protocol/state/election-lifecycle.json)

The lifecycle file records each finding with its code and spec citation. Nothing here
is picked. Each row is an open question for an owner or for B2b.

| ID | Finding | Where |
|---|---|---|
| F01 | TALLIED unreachable in code; docs/18 uses it as the post-tally state. `packages/server/NOTES.md:222` says it is folded into AUDIT. | known_unreachable |
| F02 | Tally path: docs/18 `CLOSED -> TALLIED -> AUDIT` vs code `CLOSED -> TALLYING -> AUDIT`. | lifecycle.ts:20-21 |
| F03 | STALLED guard: code and QV-ADR-022 use elapsed time; docs/03:170, docs/07:168 use fewer than t trustees. No docs line shows STALLED --tally_result--> AUDIT (L21 is code-only). | D01, L21 |
| F04 | election_cancel from SETUP_KEYED implemented but absent from docs/18 diagram. | L07 |
| F05 | Board and server disagree on election_cancel from CEREMONY. Board comment `entry.ts:231`, rule `entry.ts:233`. | U03 |
| F06 | AUDIT -> ARCHIVED "window elapsed" guard in spec, no time check in code. | L24 |
| F07 | PAUSED -> CLOSED implemented, not in any table. | L15, U01 |
| F08 | CHALLENGED stored, no transition in code or in the diagram. | known_unreachable |
| F09 | Control-entry shape and signature scope undecided (D-87, N-12). Owner-gated. | L10, L13, L14 |
| F10 | ceremony_abort window: code allows only during CEREMONY (`lifecycle.ts:15`, `entry.ts:232`); docs/17:229 allows anytime before election_open. | L05, U10 |
| F11 | security_notice control type has no transition and no lifecycle.ts entry. Server CONTROL_ACTIONS spells it `security-notice` (`packages/protocol/src/controls.ts:6`); docs spell `security_notice`. | control_notes C01 |

## Files

- Schema: `protocol/schemas/manifest.schema.json`
- Fixtures: `protocol/fixtures/manifest/{valid,invalid,semantic-only}/`
- Generator: `protocol/tools/derive_fixtures.py`
- Cross-check: `protocol/tools/validate_schemas.py --crosscheck`, driver
  `protocol/tools/ts_crosscheck/driver.ts`, stub `protocol/tools/ts_crosscheck/stubs/`
