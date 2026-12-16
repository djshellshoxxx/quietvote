# SDK conformance gates

An SDK must pass every gate marked REQUIRED before any level above L1 is claimed (see `SDK-CONTRACT.md` section 3).
Commands are exact where a branch defines them. "NOT YET AVAILABLE" means no command exists in any source read.
Status column: DEFINED (command exists on a branch, not run here), RAN (run in this task, result shown), NOT YET AVAILABLE.
Citations are in-repo `path:line` and are checked by `protocol/tools/sdk-doc-check.mjs` (see `INDEX.md`).

## A. Rust SDK gates (branch `qv/b5-rust-core`, run from `rust/`)

| ID | Gate | Exact command | Source | Status |
|---|---|---|---|---|
| G1 | Format | `cargo fmt --all --check` | `rust/README.md:60` | DEFINED |
| G2 | Lint (warnings are errors) | `cargo clippy --workspace --all-targets -j 2 -- -D warnings` | `rust/README.md:61` | DEFINED |
| G3 | Unit and drift tests | `cargo test --workspace -j 2` | `rust/README.md:62` | DEFINED |
| G4 | Mock feature tests (test-only) | `cargo test -p quietvote-crypto-mock-testonly --features test-only-mock -j 2` | `rust/README.md:64` | DEFINED |
| G5 | Release guard: must FAIL to compile | `cargo check --release -p quietvote-crypto-mock-testonly --features test-only-mock` (expect non-zero) | `rust/README.md:69`, `rust/crates/quietvote-crypto-mock-testonly/src/lib.rs:6-9` | DEFINED |
| G6 | Error-code enum equals QV-34 s9.2 registry | part of G3: `error_code_enum_matches_qv34_registry_exactly` | `rust/crates/quietvote-conformance/tests/drift_guard.rs:88` | DEFINED |
| G7 | CheckId enum equals fixture | part of G3: `check_ids_fixture_is_bijective_with_enum` | `rust/crates/quietvote-conformance/tests/drift_guard.rs:64` | DEFINED |
| G8 | Error-map values are known variants | part of G3: `every_error_code_json_map_value_is_a_known_variant` | `rust/crates/quietvote-conformance/tests/drift_guard.rs:104` | DEFINED |
| G9 | Vector subset digests equal upstream digests | part of G3: `subset_digests_equal_upstream_digests` (digest only, no outcome) | `rust/crates/quietvote-conformance/tests/subset_consistency.rs:1-20` | DEFINED (narrow: file hashes, not verifier outcomes) |
| G10 | Supply chain | `cargo deny check` and `cargo audit` | `rust/README.md:74` (not installed; not run) | NOT YET AVAILABLE |
| G11 | Vector outcomes through the Rust SDK | none; no Rust op runner exists | `docs/34-test-vectors-conformance.md:398-410` (protocol only) | NOT YET AVAILABLE |

Note on G6 to G8: they compare Rust enums with fixtures copied from PR #71. They do not compare the TS `ErrorCode` union (50 members) with the registry, and no gate does (`protocol/schemas/DISAGREEMENTS.md:25`: "no TS validator"; D-09 at `protocol/schemas/DISAGREEMENTS.md:131-144`).

## B. Schema and registry gates (branch `qv/b2a-schemas`)

| ID | Gate | Exact command | Source | Status |
|---|---|---|---|---|
| G12 | Schema validation against fixtures | `python3 -I protocol/tools/validate_schemas.py --all` | `protocol/tools/validate_schemas.py:92` | DEFINED |
| G13 | Schema vs PR #71 TS cross-check | `QV_PR71_ROOT=<pr71 checkout> python3 -I protocol/tools/validate_schemas.py --crosscheck` | `protocol/tools/validate_schemas.py:8`, `protocol/tools/validate_schemas.py:263` | DEFINED (expected: 44 fixtures, 29 agree, 15 documented gaps, 0 unexpected; `protocol/schemas/DISAGREEMENTS.md:10`) |
| G14 | Error-code bridge map vs TS `ErrorCode` | none | D-09 open (`protocol/schemas/DISAGREEMENTS.md:131-144`) | NOT YET AVAILABLE |

## C. Vector and protocol gates (PR #71 tree, read-only)

| ID | Gate | Exact command | Source | Status |
|---|---|---|---|---|
| G15 | Vector tree, Python reference runner | `python3 -I -B verifier-py/qv_verifier vectors test-vectors/v1` | `verifier-py/qv_verifier/cli.py:24` (subcommand `vectors`) | RAN (see result below) |
| G16 | Adapter (JSON Lines) for an SDK under test | `python3 -I -B verifier-py/qv_verifier adapter --tree test-vectors/v1` | `docs/34-test-vectors-conformance.md:398-405` (protocol); Python implementation exists | DEFINED for Python; NOT YET AVAILABLE for Rust |
| G17 | Signed conformance report (`conformance-report.json`) | none | `docs/34-test-vectors-conformance.md:412` (format only) | NOT YET AVAILABLE |
| G18 | Vector set signed by release job | none | `test-vectors/MANIFEST.json:4` says "unsigned (release job signs)" | NOT YET AVAILABLE |

RAN result for G15 (this task, PR #71 head 891092b, read-only tree, `PYTHONDONTWRITEBYTECODE=1 timeout 900 python3 -I -B verifier-py/qv_verifier vectors test-vectors/v1`, exit 0):
- `SUMMARY total=290 pass=290 fail=0 not_implemented=0`.
- `INFO MANIFEST test-vectors/MANIFEST.json: 84 file hashes match, 0 mismatch, 0 missing (signature: 'unsigned (release job signs)'; Merkle root not recomputed)`.
- Output: session-local, not durable (a copy lived under the coordinator scratch directory). Regenerate from a PR #71 checkout at `891092b`: `PYTHONDONTWRITEBYTECODE=1 python3 -I -B verifier-py/qv_verifier vectors test-vectors/v1 > py-vectors.out` (expect `SUMMARY total=290 pass=290 fail=0 not_implemented=0`; sha256 `eeeda9ab7c2058feaccf4c2e72c489137e0083bc0826e0702840c31b42fee65b` was recorded for the run in this task).
- Scope: this is the Python reference, not the TS reference, and not an SDK. The vector set is `candidate` (`test-vectors/README.md:13`). A pass here shows the Python code agrees with the candidate vectors, not that the vectors are independently confirmed.

## D. Differential and parity gates (branch `qv/b3-verifier-diff`)

| ID | Gate | Exact command | Source | Status |
|---|---|---|---|---|
| G19 | Python differential fixtures, run twice, byte-identical | `sh protocol/differential/run.sh` (from worktree root) | `protocol/differential/run.sh:13-15` | RAN in B3 (`run1 exit=0 run2 exit=0 outputs=IDENTICAL`); not re-run here |
| G20 | Verifier report parity, TS vs Python, on B3 fixtures | `sh protocol/differential/run.sh` (TS side needs `npm ci` in the build tree) | `protocol/differential/README.md:24` (both sides observed on the B3 fixtures; recorded observations, not a parity assertion) | PARTIAL: executed on B3 fixtures; known TS/Python divergence D-95 `schema-flag-true` (`docs/decisions/INDEX.md:41`); not a parity claim |
| G21 | Parity for every complete election bundle (verdict, 14 checks, counts, ctx, results) | none | `docs/35-second-verifier.md:47` (QV-35-REQ-003) | NOT YET AVAILABLE |

## E. Documentation and governance gates

| ID | Gate | Exact command | Source | Status |
|---|---|---|---|---|
| G22 | SDK doc citations resolve into PR #71 | `QV_PR71_ROOT=<pr71 checkout> node protocol/tools/sdk-doc-check.mjs` (defaults to the repository root when unset; skips with exit 0 only when set to an empty string) | this branch, `protocol/tools/sdk-doc-check.mjs` | DEFINED (run in this task; see `INDEX.md`) |
| G23 | Licence chosen and recorded | none | `README.md:164-166` states AGPL-3.0-or-later; main at 0bce3a6 states "No license has been selected" (main at commit 0bce3a6, README.md line 91) | NOT YET AVAILABLE (owner decision OD-01) |
| G24 | Crypto suite and provider audit | none | `docs/decisions/DR-CRYPTO-001.md:3` (PROPOSED) | NOT YET AVAILABLE (OD-02) |
| G25 | Error-code registry completeness | none | `docs/34-test-vectors-conformance.md:337` ("excerpt") | NOT YET AVAILABLE (OD-03) |

## Minimum set for any SDK claim

REQUIRED to claim L2 for an SDK: G1 to G9, G12, G22.
REQUIRED to claim L3 for an SDK: all of the above plus G11, G16 for that SDK, and a passing G15-style run of the SDK under test over the same vector tree with exact comparison (docs/34 s10.3, `docs/34-test-vectors-conformance.md:404-410`).
REQUIRED for L4: G19 style differential plus G20 and G21. G20 is PARTIAL (see its row); G21 does not exist yet.
