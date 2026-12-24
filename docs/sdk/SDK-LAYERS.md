# SDK layers L0-L5 (portable contract, draft)

Status of this document: DRAFT, experimental, not reviewed. QuietVote is not for real or binding elections.
Main at 0bce3a6 says no licence is selected (main at commit 0bce3a6, README.md line 91). This tree says AGPL-3.0-or-later (`README.md:166-168`). Nothing here adds a licence field.
Citation rules: see `INDEX.md`. All citations are in-repo `path:line`, checked by `protocol/tools/sdk-doc-check.mjs`; line numbers are valid at the commit carrying this document.

Status values: EXISTS-IN-TS, EXISTS-IN-RUST, EXISTS-IN-PY, SPEC-ONLY, MISSING.
"Public surface" = names in the PR #71 TS barrel `packages/protocol/src/index.ts:1-21` unless stated.

Dependency rule: a layer may call only layers below it. L3 must not call L5.

## L0 Types, error codes, check ids

| Name | Where | Semantics |
|---|---|---|
| `PROTO_ID` = `qv1-r255-sha2` | `packages/protocol/src/types.ts:2`; also `packages/protocol/src/schema.ts:29` | Protocol identifier. Duplicated constant, not one source. |
| `ErrorCode` (50 members, `E_*`) | `packages/protocol/src/types.ts:4-14` | Protocol rejection codes used by TS verifier. |
| `Result<T,E>`, `ok()`, `err()` | `packages/protocol/src/types.ts:16-19` | Tagged result; `err` may carry `detail`. |
| `CheckId` (14), `CheckStatus` | `packages/protocol/src/verify.ts:22-26` | Named checks, `pass`/`fail`/`not_run`. |
| `VERIFIER_ID` | `packages/protocol/src/verify.ts:54` | Report producer string. |
| `CryptoErrorCode` (8), `QvCryptoError` | `packages/crypto/src/errors.ts:1-9`, `packages/crypto/src/errors.ts:12-19` | Crypto-package errors; include `E_LENGTH`, `E_DOMAIN_UNKNOWN`, which are not `ErrorCode` members. |
| `GovernanceErrorCode` (5) | `packages/protocol/src/governance.ts:38` | `E_RULES_*`, separate family. |
| Rust `ErrorCode` (24, `ERR_*`), `CheckId` (14) | `rust/crates/quietvote-types/src/lib.rs:87-114`, `rust/crates/quietvote-types/src/lib.rs:117-134` | QV-34 s9.2 registry names. Closed enums. |
| Rust `ParseEnumError` | `rust/crates/quietvote-types/src/lib.rs:15-20` | Error for unknown wire strings; `FromStr` at `rust/crates/quietvote-types/src/lib.rs:68-76`. |
| Python `QVError(code)` | `verifier-py/qv_verifier/errors.py:4-10` | Exception carrying a QV-16 code string. |

Inputs/outputs: wire strings in, enum values out. No I/O.
Vectors that exercise L0: none directly. The schema data files `test-vectors/schema/check-ids.json` and `test-vectors/schema/error-codes.json` are the registry copies. Negative vectors pin codes and failing check sets (`docs/34-test-vectors-conformance.md:47`).

Status: EXISTS-IN-TS (types); EXISTS-IN-RUST (enums only); EXISTS-IN-PY (`QVError` only).
Error-code families are not unified. See `SDK-ERROR-MODEL.md`.

## L1 Canonical codec

| Name | Where | Semantics |
|---|---|---|
| `parseQvJson(input)` | `packages/crypto/src/json.ts:47` | Strict QV-JSON parse: UTF-8 without BOM, no duplicate keys, no null, no floats, safe integers, NFC, depth <= 32 (`packages/crypto/src/json.ts:12`, rules `packages/crypto/src/json.ts:42-46`). Throws `QvCryptoError` (`packages/crypto/src/json.ts:14-16`). |
| `parseJsonContainer(input, allowNullAt)` | `packages/crypto/src/json.ts:56` | Container-only exception allowing null at predicate-approved paths. Must not be used for signed artifacts (`packages/crypto/src/json.ts:52-54`). |
| `canonicalize(v)` | `packages/crypto/src/json.ts:207` | RFC 8785 style serialisation under the QV-JSON profile. Keys sorted in UTF-16 code-unit order (`packages/crypto/src/json.ts:225`). |
| `jcs(v)` | `packages/crypto/src/json.ts:245` | `canonicalize` as UTF-8 bytes. |
| `decodeUtf8Strict(bytes)` | `packages/crypto/src/json.ts:19` | Fatal UTF-8 decode, BOM rejected. |
| `hexToBytes(h, expectLen?)` | `packages/crypto/src/bytes.ts:31` | Lower-case hex only; upper case and odd length rejected (`packages/crypto/src/bytes.ts:28`, `packages/crypto/src/bytes.ts:30`). |
| Python `parse`, `check_value`, `_ser_str` | `verifier-py/qv_verifier/qvjson.py:93`, `verifier-py/qv_verifier/qvjson.py:64`, `verifier-py/qv_verifier/qvjson.py:124` | Python QV-JSON profile; same rules. |
| Python canonical op | `verifier-py/qv_verifier/ops.py:61` | Op `enc.canon_json`. |

Hex rule: lower-case, no prefix, two characters per byte (`docs/16-crypto-protocol.md:104`).
Base64url rule: not defined in `docs/16-crypto-protocol.md` [UNVERIFIED: no `base64` match in that file]. TS protocol and crypto source contain no base64url code. Python does: `verifier-py/qv_verifier/logwire.py:60` rejects non-canonical base64url, and `verifier-py/qv_verifier/archive.py:24` mentions it. Any SDK base64url rule needs an owner decision (see `SDK-CONTRACT.md`).

Vectors: `test-vectors/v1/primitives/encoding/` (op `enc.canon_json`, 23 vectors in `vectors[]`, status candidate).

Rust (`quietvote-core`, experimental): `parse` (`rust/crates/quietvote-core/src/qvjson.rs:37`), `canonicalize` (`rust/crates/quietvote-core/src/qvjson.rs:265`), `hex_decode` (`rust/crates/quietvote-core/src/encoding.rs:6`). NFC is partial: text outside a short always-NFC range list is refused as unsupported, so 22 of the 23 `enc.canon_json` vectors are answered. No base64url rule is defined by this.

Status: EXISTS-IN-TS; EXISTS-IN-PY; EXISTS-IN-RUST (partial: NFC limit).

## L2 Records, envelopes, manifest validation

| Name | Where | Semantics |
|---|---|---|
| `check(schema, v, path)` | `packages/protocol/src/schema.ts:32` | Returns error string or `null`. Does not throw. |
| `S`, `manifestSchema()`, `ballotBodySchema()`, `castEnvelopeSchema()`, `spoilEnvelopeSchema()`, `tallySchema()` | `packages/protocol/src/schema.ts:97`, `packages/protocol/src/schema.ts:186`, `packages/protocol/src/schema.ts:125`, `packages/protocol/src/schema.ts:141`, `packages/protocol/src/schema.ts:144`, `packages/protocol/src/schema.ts:148` | Schema builders. |
| `validateManifest(body, rollSize)` | `packages/protocol/src/manifest.ts:54` | `Result<ManifestInfo>`. Enforces cross-field rules that JSON Schema cannot (see b2a DISAGREEMENTS D-02). |
| `manifestHash(m)` | `packages/protocol/src/manifest.ts:6` | Hash of manifest bytes. |
| `validTs(s)` | `packages/protocol/src/manifest.ts:13-14` | Timestamp validation via `Date` parse of a given string. No clock read. |
| `rollRoot(rollHex)` | `packages/protocol/src/manifest.ts:26` | Roll Merkle root. |
| `recordDigest`, `verifySig`, `verifyMultiSig` | `packages/protocol/src/records.ts:10`, `packages/protocol/src/records.ts:22`, `packages/protocol/src/records.ts:32` | Record digest and signature checks. |
| `verifyEnvelope(p, roll, raw)` | `packages/protocol/src/ballot.ts:247` | Ballot envelope check. |
| `checkControlRecord(record)` | `packages/protocol/src/controls.ts:26` | Control record shape. |
| Python manifest / record checks | `verifier-py/qv_verifier/manifest.py`, `verifier-py/qv_verifier/election.py:103` (`_record_schema_ok`), `verifier-py/qv_verifier/election.py:155` (`record_msg`) | Python equivalents. |

JSON Schema files (`manifest`, `group-policy-draft`, `governance-rules`, `check-ids`, `error-codes`) were added by the B2a lane. They are not in PR #71 or main@0bce3a6; in this tree they are at `protocol/schemas/`. Their status is `draft` per status line `protocol/schemas/GAPS.md:9` (`x-qv-status: draft`; ODR-01 heading at `protocol/schemas/GAPS.md:7`).
The original B2a cross-check recorded 44 manifest fixtures, 29 agreements and 15 documented gaps (`protocol/schemas/DISAGREEMENTS.md:10`). The current stack receipt records 143 manifest/group-policy/governance cases with zero unexpected disagreements. Draft gaps remain explicit (`protocol/schemas/DISAGREEMENTS.md:41`); the current run does not freeze the schemas.
Unit mismatch: TS counts UTF-16 code units, the schema counts code points (`protocol/schemas/DISAGREEMENTS.md:91-97`, D-05). Left open.

Vectors: `test-vectors/v1/protocol/manifest/` (op `manifest.validate_hash`, 12 vectors); `test-vectors/v1/protocol/ballot/` (`ballot.verify` 13, `ballot.encrypt` 2).

Status: EXISTS-IN-TS; EXISTS-IN-PY (partial); MISSING in Rust; draft JSON Schema files are integrated in this selected stack.

## L3 Deterministic verifier core (pure)

| Name | Where | Semantics |
|---|---|---|
| `verifyElection(input, opts)` | `packages/protocol/src/verify.ts:114` | Full election verification. Returns `Promise<VerificationReport>` (`async`, `packages/protocol/src/verify.ts:114`). Never throws on hostile input (`packages/protocol/src/verify.ts:109`). |
| `verifyElectionText(text, opts)` | `packages/protocol/src/verify.ts:82` | Parses QV-JSON first; invalid JSON returns a FAIL report with `E_PARSE` (`packages/protocol/src/verify.ts:87-93`). |
| `verifyTallyDraft(input, body, opts)` | `packages/protocol/src/verify.ts:120` | Compares an unsigned tally draft with the recomputed tally. Returns `Promise<TallyDraftReport>` (`async`, `packages/protocol/src/verify.ts:120`). Not a publication claim. |
| `VerifyElectionOptions` | `packages/protocol/src/verify.ts:64-79` | `allowNoLog`, `cooperative`, `log` (log evidence). |
| `VerificationReport` | `packages/protocol/src/verify.ts:28-43` | `verdict` PASS/FAIL/INCOMPLETE (`packages/protocol/src/verify.ts:29`), `checks` map (`packages/protocol/src/verify.ts:30`), `findings`, `counts`, optional `results`. |
| `analyzeBallotLog`, `countedRoot`, `aggregate` | `packages/protocol/src/ballotlog.ts:42`, `packages/protocol/src/ballotlog.ts:206`, `packages/protocol/src/ballotlog.ts:217` | Ballot log analysis and aggregation. |
| `decryptAggregates`, `decryptSpoiled` | `packages/protocol/src/tally.ts:95`, `packages/protocol/src/tally.ts:157` | Verify decryption shares of aggregates and spoiled ballots. |
| `adjudicateDkg(inp)` | `packages/protocol/src/dkg.ts:180` | DKG adjudication. Async. |
| `verifyLogStructure`, `verifyWitnessing`, `verifyReceiptClaims`, `verifyReceiptChain` | `packages/protocol/src/logcheck.ts:237`, `packages/protocol/src/logcheck.ts:503`, `packages/protocol/src/logcheck.ts:626`, `packages/protocol/src/logcheck.ts:713` | QV-18 log-layer checks (`chk.board.*`, `chk.receipts.sample`). |
| `evaluateAll(m, counts, V, rollSize)` | `packages/protocol/src/rules.ts:49` | Result rules (`chk.result.rules`). |
| `mth(leaves)` | `packages/protocol/src/merkle.ts:9` | RFC 9162 style Merkle tree hash. |
| `completeSteps`, `VerificationSchedulingError` | `packages/protocol/src/cooperative.ts:34`, `packages/protocol/src/cooperative.ts:16` | Cooperative scheduling for browser callers. Cancellation rejects; never a partial report (`packages/protocol/src/verify.ts:71`). |

Python: `verify_bundle(bundle, *, log, allow_no_log)` at `verifier-py/qv_verifier/election.py:206`; `run_tree` at `verifier-py/qv_verifier/runner.py:216`; op table `OPS` at `verifier-py/qv_verifier/ops.py:233-256`; `run_op` at `verifier-py/qv_verifier/ops.py:259`. The Python package calls itself a skeleton and "unaudited, NOT for real elections" (`verifier-py/qv_verifier/__init__.py:3`).
Rust (`quietvote-core`, hash-only, not a verifier): `tree_hash`, `verify_inclusion`, `verify_consistency` (`rust/crates/quietvote-core/src/merkle.rs:33`, `rust/crates/quietvote-core/src/merkle.rs:46`, `rust/crates/quietvote-core/src/merkle.rs:72`); framed `H256`/`H512` (`rust/crates/quietvote-core/src/framed.rs:97`); and `check_board_structure_signatures_not_checked` (`rust/crates/quietvote-core/src/board.rs:267`), which compares a board export with its own stated size, root and body digests. It checks no signature and reports no check id or verdict.
Rust: no verifier core. `rust/crates/quietvote-conformance/src/lib.rs:177` (`verify`) checks file SHA-256 digests only; the crate header says it "does not verify signatures, Merkle roots, or protocol semantics" (`rust/crates/quietvote-conformance/src/lib.rs:3-4`).

Vectors exercising L3: 48 `log.verify_election` vectors in `test-vectors/v1/elections/log-layer-4v/vectors.json`; election bundles in `test-vectors/v1/elections/small-approval-20v/` and `tiny-yesno-3v/`; 28 mutation files in `test-vectors/v1/mutations/` (each pins the failing check set); 2 canary files in `test-vectors/v1/canary/`; and the protocol-op vectors listed under L1 to L2.

Status: EXISTS-IN-TS; EXISTS-IN-PY (skeleton); MISSING in Rust (hash-only primitives are not a verifier core).

## L4 Crypto-API traits

| Name | Where | Semantics |
|---|---|---|
| Rust `CryptoError` {Malformed, Invalid, Unsupported} | `rust/crates/quietvote-crypto-api/src/lib.rs:10-17` | Typed crypto failure. |
| Rust `HashFunction` {`output_len`, `hash`} | `rust/crates/quietvote-crypto-api/src/lib.rs:32-38` | Fixed-length hash trait. |
| Rust `SignatureScheme` {`verify`} | `rust/crates/quietvote-crypto-api/src/lib.rs:41-52` | Verification side only. No providers in the crate (`rust/crates/quietvote-crypto-api/src/lib.rs:1-2`). |
| Rust test mock | `rust/crates/quietvote-crypto-mock-testonly/src/lib.rs:6-9`, `rust/crates/quietvote-crypto-mock-testonly/src/lib.rs:16-18` | Feature `test-only-mock`; `compile_error!` in release; named insecure test double over SHA-256 from the pinned `sha2` crate (lines 16-18). Test-only, not an SDK provider. |
| TS `sha256`, `sha512` | `packages/crypto/src/hash.ts:1-9` | Wrap `@noble/hashes` (`packages/crypto/src/hash.ts:1`). |
| TS Ed25519 | `packages/crypto/src/ed25519.ts:1`, `packages/crypto/src/ed25519.ts:8-37` | Wrap `@noble/curves` (`packages/crypto/src/ed25519.ts:1`). |
| TS ristretto255 | `packages/crypto/src/ristretto.ts:1` | Wrap `@noble/curves` (`packages/crypto/src/ristretto.ts:1`). |
| TS `Rng`, `systemRng`, `streamRng` | `packages/crypto/src/rng.ts:7`, `packages/crypto/src/rng.ts:12`, `packages/crypto/src/rng.ts:22` | Injected randomness (producer side). Not used by the verifier core. |
| TS `argon2idKdf` | `packages/crypto/src/kdf.ts:15` | Wraps `@noble/hashes/argon2`. |
| Pins | `packages/crypto/package.json:17-18` | `@noble/curves` 2.4.0, `@noble/hashes` 2.4.0. |
| Python primitives | `verifier-py/qv_verifier/ed25519.py:1-12`, `verifier-py/qv_verifier/ristretto.py:1-3`, `verifier-py/qv_verifier/aead.py:1-4` | Hand-written pure-Python Ed25519, ristretto255, HKDF and AES-GCM. Timing: `verifier-py/qv_verifier/__init__.py:10` says the arithmetic is not constant-time (package-wide); `verifier-py/qv_verifier/aead.py:3-4` says "variable time"; `ed25519.py` and `ristretto.py` do not say so [UNVERIFIED for their timing behaviour]. |

Rule (proposed for the SDK): implementations come from audited libraries only. No custom primitives. The Python primitives above break this rule for the SDK; they stay conformance-only. The audit status of `@noble/*` is [UNVERIFIED]. <!-- claims-lint-ignore -->
Group, encryption and threshold traits: SPEC-ONLY. The crypto base is OPEN: `docs/decisions/DR-CRYPTO-001.md:3` says PROPOSED, owner decision required, no suite selected.

Vectors: `test-vectors/v1/primitives/ed25519/`, `ristretto/` (`ristretto.decode` 26, `ristretto.encode_base_mul` 17, `scalar.decode` 6 in `ristretto/scalars.json`), `hash/` (`hash.tagged` 34), and `ed25519/` (`ed25519.verify` 5, `ed25519.sign` 2).

Status: EXISTS-IN-TS (noble-backed); EXISTS-IN-RUST (traits only); Python primitives EXISTS but are not SDK-eligible; group/encryption/threshold SPEC-ONLY, OPEN.

## L5 I/O adapters (outside the core)

| Concern | Where | Note |
|---|---|---|
| TS file reads | `packages/verifier/src/main.ts:4`, `packages/verifier/src/canary.ts:4` | `node:fs` imports. Adapters, not core. |
| TS core has no I/O | `packages/protocol/src/verify.ts:109` | Comment says "No I/O, clock or randomness by default." No `node:fs` import in `packages/protocol/src` (grep). |
| Rust file reads | `rust/crates/quietvote-conformance/src/lib.rs:177`, `rust/crates/quietvote-conformance/src/lib.rs:245` (`hash_bounded`) | Reads under a root with a size cap. |
| Rust JSON Lines adapter (hash-only) | `rust/crates/quietvote-core/src/adapter.rs:143` | `hash.sha256`, `hash.sha512`, `hash.tagged` (`H256`/`H512`), `enc.canon_json`. Claims no profile; other ops give `ERR_UNSUPPORTED_OP`. |
| Python JSON Lines adapter | `verifier-py/qv_verifier/adapter.py`; dispatched from `verifier-py/qv_verifier/cli.py:50` (subcommand `adapter`) | Protocol in `docs/34-test-vectors-conformance.md:398-405`. |
| Network | `docs/34-test-vectors-conformance.md:410` | Runner has no network access. Core must not either. |

Status: EXISTS (TS, Python, Rust digest tool and hash-only adapter); an SDK-level adapter contract is SPEC-ONLY (docs/34 s10.2 is the only spec).
