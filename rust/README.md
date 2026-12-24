# QuietVote Rust reference core (experimental)

**Status: experimental, non-production.** Not a secure voting implementation. Not for real or binding elections.
Test data only. This workspace implements no cryptographic protocol: no group or scalar arithmetic, no signature or proof verification, no encryption, no election verdict.

## Crate map

| Crate | Purpose | Status |
|---|---|---|
| `quietvote-types` | `ErrorCode` = QV-34 s9.2 registry (`ERR_*`, 24 documented codes); `CheckId` = QV-34 s9.1 (14 checks) | done, drift-guarded |
| `quietvote-conformance` | Lib and bin `qv-conformance`: digest-only verifier for a manifest of test-vector files; fixture drift guards | done |
| `quietvote-crypto-api` | Trait definitions only (`HashFunction`, `SignatureScheme`, `CryptoError`). No providers | done |
| `quietvote-crypto-mock-testonly` | INSECURE test double behind feature `test-only-mock` (off by default) | done, guarded |
| `quietvote-core` | Hash-only primitives (QV-JSON, hex, framing, SHA-2, RFC 9162 Merkle), exact-integer `rules.evaluate`, pure-hash ballot/receipt helpers, hash-only board & governance structural checks, and bin `qv-rs-adapter` | partial, see below |

Crates are added under `crates/*` (workspace glob). Parallel work adds crates without editing this file.

## Portable capabilities (`quietvote-core`)

Checked against the candidate vectors in `test-vectors/v1` and governance fixtures in `conformance/governance/v1` and `protocol/fixtures/governance-rules`. A passing known answer is not an audit.

| Capability | Library | Adapter op | Vectors answered by the adapter |
|---|---|---|---|
| SHA-256, SHA-512 | yes | `hash.sha256`, `hash.sha512` | 3 of 3, 2 of 2 |
| Framed hash `H256` / `H512` | yes | `hash.tagged` | 17 of 34 (includes the unknown-label rejection) |
| Framed hash `hs` / `hs_nz` | preimage only | `ERR_UNSUPPORTED_OP` | 0 of the remaining 17 (needs scalar reduction) |
| Strict QV-JSON and RFC 8785 | yes, with the NFC limit below | `enc.canon_json` | 22 of 23 (1 `reject-non-nfc` unsupported) |
| Exact-integer outcome evaluation (QV-16 s5.19.3, ADR-027/N-27) | yes (`rules::evaluate`, `rules::evaluate_input`) | `rules.evaluate` | 11 of 11 |
| Ballot `xi` seed derivation (QV-16 s5.11) | yes (`ballot::derive_xi`) | `ballot.encrypt` (without `params` only) | 1 of 2 (`ballot-yes-p-q` with `params` returns `ERR_UNSUPPORTED_OP`) |
| Pure-hash ballot, receipt, record and unvalidated manifest helpers | library only (`ballot::ballot_code`, `binder_roll`, `sig_cast_msg`, `sig_spoil_msg`, `sig_record_msg`, `selvec_digest`, `reveal_digest`, `voter_nonce_key`, `ctx_prefix`, `manifest_hash_unvalidated_keys`) | none | cross-checked against candidate vector bytes; keys and signatures are **not** verified |
| RFC 9162 tree hash, inclusion and consistency checks | yes | none | no inclusion or consistency vectors exist as ops; tested on all trees up to 33 leaves |
| Board export structure | library only: `board::check_board_structure_signatures_not_checked` | none | 13 board exports in `log-layer-4v` are consistent. **Signatures are not checked**, so this is not log verification |
| Governance rule-history structure (`qv-governance/1`) | library only: `governance::verify_rule_history_signatures_not_checked` | none | 6 valid + 56 exact structural rejections across 64 cases in `conformance/governance/v1/cases.json` and 25 fixtures in `protocol/fixtures/governance-rules/`. **Signatures and Ed25519 key validity are not checked**; returns no governance verdict |
| Voter roll hashing | hashing only, keys **not** validated | `ERR_UNSUPPORTED_OP` | library reproduces 5 roots and 2 rejections; the small-order-key rejection is not implemented |
| Signatures, ristretto255, proofs, DKG, encrypted ballots, tally, manifest validation, election and log verification | no | `ERR_UNSUPPORTED_OP` | 0 (201 crypto-blocked + 1 NFC-blocked = 202 remaining) |

The adapter answers 56 of 258 operation vectors (`hash.sha256` 3, `hash.sha512` 2, `hash.tagged` 17, `enc.canon_json` 22, `rules.evaluate` 11, `ballot.encrypt` `xi`-derivation 1). It claims no conformance profile (`"profiles": []`).

- **NFC limit:** no Unicode tables are available without a new dependency. A string is accepted only if every character is in a short list of ranges that are always NFC (`crates/quietvote-core/src/nfc.rs`: Latin up to U+02FF, basic Greek and Cyrillic, Arabic letters without marks, Hiragana, common CJK, Hangul syllables, some punctuation, currency, fullwidth and emoticon ranges). Anything else is `unsupported`, including valid NFC text.
- **Board check:** recomputes leaf hashes, size and root, compares bodies with header length and digest, and parses checkpoint note text. It skips author authorization, entry types, references, receipts, policy and witnesses. Where the TypeScript and Python note parsers differ it returns `ReferencesDisagree`.
- **Governance check:** validates QV-JSON (up to 4 MiB export / 64 KiB body), closed `qv-governance/1` policy schema and bounds, `group_id` derivation, canonical `rules_hash` and `signature_digest`, version sequence, predecessor hash chain, conservative `entrenched` amendment-class protection, and structural signer-set membership/quorum counts. It skips Ed25519 prime-subgroup key checks, signature verification, and ratification evidence, and returns no governance verdict.
- **No-panic enforcement:** all four library crates (`quietvote-types`, `quietvote-crypto-api`, `quietvote-core`, `quietvote-conformance`) deny `clippy::unwrap_used`, `clippy::expect_used`, `clippy::panic`, and `clippy::indexing_slicing` in non-test code (`docs/sdk/SDK-ERROR-MODEL.md` s5).
- **Guards:** `tests/label_drift.rs` compares the label registry with the QV-16 s5.4 table. `tests/python_parity.rs` compares the Rust and Python adapters across all 56 supported vectors and needs `python3`.
- **Errors:** `CoreError` is local to this crate. Its wire strings repeat what the candidate vectors expect. It defines no mapping to the `ERR_*` registry (OD-03 open).
- **Adapter:** `cargo run --locked -p quietvote-core --bin qv-rs-adapter`. No arguments and no file access. Request lines are limited to 1 MiB and JSON nesting to depth 32.
- **Crypto provider roadmap:** adding cryptographic and Unicode NFC crates requires owner approval of [DR-CRYPTO-001](../docs/decisions/DR-CRYPTO-001.md) and the [Proposed Rust crypto-provider dependency ADR](../docs/adr/rust-crypto-provider-dependencies.md).

## Cryptography statement

- No cryptographic protocol is implemented here. No custom primitives.
- `sha2` is used for file digests in `qv-conformance`, for the hashing in `quietvote-core`, and as the backing hash of the INSECURE test double.
- The mock provides deterministic test data for exercising success and failure paths. It is unsuitable for authentication and must stay out of application and SDK dependency graphs.

## Trust assumptions

- Supply a trusted manifest and a static, caller-controlled fixture root. The tool reports whether each vector file's digest matches its manifest entry. Relative entry paths are validated before opening vector files.
- The verifier checks SHA-256 digests only. It does not check signatures, Merkle roots, or protocol semantics. 5 of 87 upstream manifest entries are present in the fixtures (full set is 2.84 MB).
- The mock is a test double. Its guard is accidental-use protection, not a security boundary: anyone who controls the build environment can still build it. Guards: feature off by default; `compile_error!` and a `build.rs` refusal for `PROFILE=release` with the feature on; `scripts/test-mock-guard.sh` covers the env-var bypasses; `scripts/check-no-mock-in-graph.sh` asserts no workspace package depends on the mock.
- Scope of the `build.rs` refusal (verified): it refuses whenever cargo reports `PROFILE=release` with the feature on. That includes custom profiles that inherit release (verified: `profile.dist.inherits="release"` is refused). It does NOT refuse custom profiles that inherit dev, even with `opt-level=3` (verified: `profile.perf.inherits="dev"` builds). Keeping the mock out of those is the operator's responsibility. No optimisation-level heuristic is implemented.

## Verifier behaviour (`qv-conformance`)

- Manifest paths: ASCII letters, digits, `.`, `_`, `-`, `/` only. Max 255 bytes per component, 1024 bytes total. No `.`, `..`, empty components, or absolute paths. Duplicates are detected on the ASCII-lowercase key. Windows reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1-9`, `LPT1-9`) are rejected per component in any case and with any extension.
- Symlinks are not followed: every component under the root is checked with lstat. A symlink or a non-directory intermediate component gives `FAIL ... io-error "symlink not followed: ..."`.
- On Unix vector files are opened with `O_NOFOLLOW | O_NONBLOCK`. The type and length are checked on the open handle. A non-regular file found during the path walk is refused before opening.
- The manifest itself is opened the same way and must be a regular file; a symlink or FIFO manifest exits 2.
- Bounds: manifest read limit `--max-manifest-bytes` (default 16 MiB, refused with exit 2); per-file limit `--max-file-bytes` (default 16 MiB, reported as `oversized`).
- Output quotes every path (Debug formatting), so a path cannot inject report lines.
- Exit codes: 0 all pass; 1 any file failed; 2 usage or manifest error.

### Platform limits (what is guaranteed where)

- **Unix (all targets):** the open uses the libc `O_NOFOLLOW | O_NONBLOCK` constants (libc 0.2.191 supplies the per-target value). The final component is not followed, FIFOs do not block, and the type and length are checked on the open handle. The lstat walk runs too.
- **Linux, macOS, BSD:** same as Unix. These targets were not built or run on this machine apart from the host, so the libc values are trusted, not tested here.
- **Windows:** not supported. No open flags are applied; the lstat walk and handle checks still run, but no no-follow guarantee is claimed.
- **Accepted residual (all platforms):** an intermediate directory can be swapped for a symlink between the lstat walk and the open. The open follows intermediate components. Acceptable for read-only static vectors; not safe against a hostile concurrent local writer.
  - Remediation, not implemented: Linux `openat2(RESOLVE_NO_SYMLINKS | RESOLVE_BENEATH)`, or a per-component `openat(dirfd, name, O_DIRECTORY | O_NOFOLLOW)` walk. Either needs a libc-level change and its own review.

## Error-code families (do not conflate)

- `ErrorCode` in this workspace is the QV-34 s9.2 registry, `ERR_*` codes. It is 24 unique codes, hand-extracted from `docs/34-test-vectors-conformance.md` section 9.2 (heading at line 337). The doc labels that list an **"excerpt"**, so the registry may be incomplete.
- The TypeScript verifier uses a different family: `E_*` codes in `packages/protocol/src/types.ts` (lines 4-14, 50 unique members, verified by count). Shared names with the `ERR_*` set: 0.
- Mapping between the two families is an **OPEN owner/spec question** (`qv/b8-sdk-contracts`, `docs/sdk/SDK-ERROR-MODEL.md`, OD-03). No bridge is implemented in this workspace.
- Registry completeness owner note: `ERR_UNSUPPORTED_OP` appears at `docs/34-test-vectors-conformance.md` line 402 and in `docs/handoffs/QUIETVOTE-PYTHON-ADAPTER-20261116.md` line 27, but is not in the s9.2 list. Owner decision needed on whether it belongs in the registry.

## Build and gates

Run from `rust/`. Builds and tests use `--locked` and two jobs.

```
cargo fmt --all --check
cargo clippy --locked --workspace --all-targets -j 2 -- -D warnings
cargo test --locked --workspace -j 2
cargo clippy --locked -p quietvote-crypto-mock-testonly --all-targets --features test-only-mock -j 2 -- -D warnings
cargo test --locked -p quietvote-crypto-mock-testonly --features test-only-mock -j 2
scripts/test-mock-guard.sh          # release + feature must FAIL, including both env bypasses; release without feature must PASS
scripts/check-no-mock-in-graph.sh   # verify normal edges across Cargo targets and features
```

Manual release check: `cargo check --locked --release -p quietvote-crypto-mock-testonly --features test-only-mock` must fail with the mock-specific release guard message.

## Seeded fuzz tests

Deterministic, run by plain `cargo test` (no extra dependencies, no network). Files: `crates/quietvote-conformance/tests/fuzz_*.rs` and `crates/quietvote-types/tests/fuzz_enums.rs`. Each prints `fuzz <target> seed=<s> cases=<n> accepted=<a> rejected=<r>` (run with `--nocapture`).

- `QV_FUZZ_CASES` (usize, 1..=5000000) overrides the case count. Default 20000 for pure-CPU targets, 4000–5000 for file-system targets. Other values abort the test.
- `QV_FUZZ_SEED` (u64) overrides the seed. Default is a constant in each file. Failures print the seed and case index.
- Each target has a `same_seed_gives_equal_summary` test.

## Toolchain

- `rust-version = "1.97"`. The dependency review used Rust and Cargo 1.97.0 on `x86_64-unknown-linux-gnu`. Other toolchains and targets remain unqualified.
- The review records package licence metadata and verifies archive checksums. Advisory scanning and upstream code review remain open.

## Licence

Project licence resolution remains with the owner. Main at `0bce3a64` says no licence is selected, while the PR stack includes an AGPL licence file and declarations. The Rust manifests omit `license` and set `publish = false`. [Licence note](../docs/LICENSE-NOTE.md) · [Fixture provenance](crates/quietvote-conformance/fixtures/NOTICE)

## Dependencies and provenance

The four direct crates.io dependencies use exact `=` declarations. The locked graph, features, source checksums, published licence declarations, and review limits are recorded with the proposed decision. [Cargo.lock](Cargo.lock) · [Dependency review](../docs/engineering/DEPENDENCY-REVIEW-20261219.md) · [Proposed Rust dependency ADR](../docs/adr/rust-conformance-dependencies.md)

| Exact pin | Workspace use | Documentation consulted in the original Rust lane |
|---|---|---|
| `sha2 = "=0.11.3"` | File digest checks in `quietvote-conformance`, hashing in `quietvote-core` and the hash behind the test double | Context7 `/websites/rs_sha2_sha2` |
| `hex = "=0.4.3"` | Lowercase hex in `quietvote-conformance` and `quietvote-core` | Context7 `/kokakiwi/rust-hex` |
| `serde_json = "=1.0.157"` | Fixture manifest and test JSON parsing in `quietvote-conformance`; adapter responses and tests in `quietvote-core` | Context7 `/serde-rs/json` |
| `libc = "=0.2.191"` | Per-target Unix open constants in `quietvote-conformance` | Context7 `/rust-lang/libc` |

The original lane used those documents to confirm API shapes. The 2026-12-19 review examined the published package metadata and executed Cargo on the pinned toolchain. This workspace remains experimental and unaudited.

Windows remains unsupported. The lexical path allowlist permits trailing dots, and the Windows path aliasing and 8.3 short-name cases need platform-specific qualification before any support claim.
