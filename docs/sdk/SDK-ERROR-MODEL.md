# SDK error model

Scope: how protocol codes, check ids and runtime failures map to SDK result types.
Citations are in-repo `path:line` and are checked by `protocol/tools/sdk-doc-check.mjs` (see `INDEX.md`).

## 1. Three code families (not unified today)

| Family | Count | Where | Used by |
|---|---|---|---|
| TS/Python `E_*` (QV-16 s5.20 style) | 50 TS members | `packages/protocol/src/types.ts:4-14` | TS verifier; Python verifier (`verifier-py/qv_verifier/errors.py:4-10`); vectors `expect.error` |
| QV-34 s9.2 `ERR_*` registry | 24 | `docs/34-test-vectors-conformance.md:338` (excerpt, heading at `docs/34-test-vectors-conformance.md:337` says "excerpt") | Rust `ErrorCode` (`rust/crates/quietvote-types/src/lib.rs:87-114`) |
| Crypto package `E_*` | 8 | `packages/crypto/src/errors.ts:1-9` | Crypto primitives; includes `E_LENGTH`, `E_DOMAIN_UNKNOWN`, `E_ARG`, `E_AEAD` |
| Governance `E_RULES_*` | 5 | `packages/protocol/src/governance.ts:38` | Rule-history profile only |

Checks on consistency:
- QV-16 s5.20 (`docs/16-crypto-protocol.md:797-861`) names 27 `E_*` codes. All 27 are TS members. 23 TS members do not appear there: E_AGG_MISMATCH, E_DKG_COMPLAINT, E_DKG_EQUIVOCATION, E_DKG_FINAL, E_DKG_KEYCONF, E_DKG_MARKERS, E_DKG_QUORUM, E_DKG_R1, E_DKG_R2, E_LOG_BINDING, E_LOG_CHECKPOINT, E_LOG_FORK, E_LOG_FORMAT, E_LOG_RECEIPT, E_LOG_RECEIPT_CLASH, E_LOG_ROLLBACK, E_LOG_WITNESS, E_MANIFEST, E_MANIFEST_HASH, E_MANIFEST_SIG, E_ROLL, E_TALLY_MISSING, E_TRUSTEE_REFUSE.
- QV-34 s9.2 names 24 `ERR_*` codes. None of them is a TS member by exact name (0 exact names). One identical suffix among TS `ErrorCode` members: `E_SCALAR_RANGE` (`packages/protocol/src/types.ts:6`) / `ERR_SCALAR_RANGE`. Two more suffix matches are crypto-only codes, not `ErrorCode` members: `E_LENGTH`, `E_DOMAIN_UNKNOWN` (`packages/crypto/src/errors.ts:1-9`). The same 24 names appear in the Rust enum and in the copied registry fixture `rust/crates/quietvote-conformance/fixtures/registry/qv34-s9.2-error-codes.txt` (set-equal; checked by `sort` + `diff`). Drift test: `rust/crates/quietvote-conformance/tests/drift_guard.rs:88`.
- docs/34 s9.5 says log-layer codes are "QV-16 `E_LOG_*` / `E_TIME_WINDOW` codes verbatim (no §9.2 registry entry yet)" (`docs/34-test-vectors-conformance.md:373`).

## 2. Bridge map (QV-34 registry from TS codes)

`protocol/schemas/data/error-codes.json:3-21` maps TS codes to registry codes. Its `$comment` says codes without an entry are used verbatim.
- 18 map keys. 16 are TS `ErrorCode` members. 2 (`E_LENGTH`, `E_DOMAIN_UNKNOWN`) are crypto-package codes only.
- 14 distinct registry targets.
- 34 TS members have no map entry: E_AGG_IDENTITY, E_AGG_MISMATCH, E_BELOW_FLOOR, E_COUNTED_ROOT, E_DEC_PROOF, E_DKG_COMPLAINT, E_DKG_EQUIVOCATION, E_DKG_FINAL, E_DKG_KEYCONF, E_DKG_MARKERS, E_DKG_R1, E_DKG_R2, E_DUP_CODE, E_LOG_BINDING, E_LOG_CHECKPOINT, E_LOG_FORK, E_LOG_FORMAT, E_LOG_ORDER, E_LOG_RECEIPT, E_LOG_RECEIPT_CLASH, E_LOG_ROLLBACK, E_LOG_WITNESS, E_MANIFEST_HASH, E_MANIFEST_SIG, E_MARKERS, E_RESULT, E_REVOTE_LIMIT, E_ROLL, E_SPOIL_MISMATCH, E_STRUCTURE, E_SUPERSEDES, E_TALLY_MISSING, E_TIME_WINDOW, E_TRUSTEE_REFUSE.
- 10 registry codes are never a map target: ERR_PROOF_STATEMENT, ERR_MERKLE_PROOF, ERR_EQUIVOCATION, ERR_TREE_REGRESS, ERR_SHARE_INVALID, ERR_DUP_INDEX, ERR_TALLY_NONINTEGER, ERR_RULES, ERR_BIDI_CONTROL, ERR_LANG_TAG.
- The mismatch between TS `ErrorCode` and the map is recorded as D-09 (`protocol/schemas/DISAGREEMENTS.md:131-144`). "B2b should decide whether TS or the registry is authoritative." Not decided.

Consequence for the SDK: a conformance report can only use `ERR_*` names for 16 TS codes. The other 34 have no registry name. A conformance claim on those needs an owner decision (see `SDK-CONTRACT.md`, OD-03).

## 3. Check ids

The 14 `CheckId` strings are identical in four places: `packages/protocol/src/verify.ts:22-25`, `rust/crates/quietvote-types/src/lib.rs:117-134`, `protocol/schemas/data/check-ids.json:2-17`, and docs/34 s9.1 (`docs/34-test-vectors-conformance.md:301-335`). Rust variants map 1:1 (e.g. `ManifestHash` = `chk.manifest.hash`).
Per-check status: `pass | fail | not_run` (`packages/protocol/src/verify.ts:26`; docs/34 `docs/34-test-vectors-conformance.md:335`).

## 4. Result types (SDK contract, proposed; SPEC-ONLY)

No shared SDK `SdkError` result type is implemented in the selected stack. Proposed shape, derived from the TS and Rust surfaces above:

1. Protocol rejection of an input (a single artifact or operation): `Result<T, SdkError>`, where `SdkError` carries (TS-only shape; see the BLOCKER in `SDK-CONTRACT.md` section 4: no Rust `E_*` representation exists)
   - `code`: a TS-family `E_*` value (canonical for the TS reference),
   - `registry`: optional `ERR_*` value, present only when the bridge map has an entry (section 2),
   - `detail`: free text. Not compared by conformance (`docs/34-test-vectors-conformance.md:408`).
2. Verification outcome: NOT an error. `verifyElection` returns a report with `verdict` PASS / FAIL / INCOMPLETE and a per-check map (`packages/protocol/src/verify.ts:28-43`). A FAIL report is a successful call returning `Ok(report)`.
3. Unparseable JSON input to `verifyElectionText`: TS returns a FAIL report with an `E_PARSE` finding (`packages/protocol/src/verify.ts:87-93`). The SDK should keep this behaviour so the report shape is identical for TS and SDK.
4. Cancellation or callback failure in cooperative mode: a distinct error kind, `VerificationSchedulingError` (`packages/protocol/src/cooperative.ts:16`). It must never return a partial report (`packages/protocol/src/verify.ts:71`).
5. Hostile input: the verifier "never throws on hostile input" (`packages/protocol/src/verify.ts:109`). Lower layers do throw: `parseQvJson` (`packages/crypto/src/json.ts:14-16`), `hexToBytes` (`packages/crypto/src/bytes.ts:32`). The SDK must convert these to `Result` at the L1 boundary.
6. Enum parsing (Rust): an unknown wire string returns `ParseEnumError` carrying the input verbatim (`rust/crates/quietvote-types/src/lib.rs:15-20`, `rust/crates/quietvote-types/src/lib.rs:68-76`). The `Display` output is Debug-quoted to block control-character injection (`rust/crates/quietvote-types/src/lib.rs:34-37`).

## 5. Panics and exit codes

- Rust: the workspace lints forbid `unsafe_code` (`rust/Cargo.toml:12-13`) and enable clippy `all` at warn (`rust/Cargo.toml:15-16`). There is no lint against `unwrap`, `expect`, `panic!`, or indexing in library code. "No panics across the API boundary" is therefore NOT ENFORCED today. Adding that lint is an engineering step, not a protocol decision.
- Python CLI exit code 3 has three meanings: `NOT-IMPLEMENTED` (`verifier-py/qv_verifier/cli.py:76`), `INCOMPLETE` verdict (`verifier-py/qv_verifier/cli.py:81`), and governance `INCOMPLETE` (`verifier-py/qv_verifier/cli.py:66`). Exit 2 is usage or error (`verifier-py/qv_verifier/cli.py:64`, `verifier-py/qv_verifier/cli.py:79`, `verifier-py/qv_verifier/cli.py:82`). docs/34 says CLI verification returns 0, 1 or 3 (`docs/34-test-vectors-conformance.md:304-308`). The SDK must not reuse exit 3 for "not implemented" (see OD-11 in `SDK-CONTRACT.md`).
- Python ops: `run_op` returns `{"ok": false, "error": code, "detail": detail}` for `QVError` (`verifier-py/qv_verifier/ops.py:264-265`). Unknown ops are reported as NOT-IMPLEMENTED by the runner (`verifier-py/qv_verifier/ops.py:4`).

## 6. Status

| Item | Status |
|---|---|
| TS codes and check ids | EXISTS-IN-TS |
| Registry enums (Rust) | EXISTS-IN-RUST (types only; no error-producing code) |
| Bridge map | EXISTS in the selected #97 stack; not implemented as a Rust error-producing protocol adapter |
| SDK result type | SPEC-ONLY (this document) |
| No-panic rule enforcement | MISSING |
| Code-family unification | OPEN (OD-03) |
