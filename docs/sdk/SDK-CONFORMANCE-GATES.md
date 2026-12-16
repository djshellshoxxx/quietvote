# SDK conformance gates

An SDK must pass every gate marked REQUIRED before any level above L1 is claimed (see `SDK-CONTRACT.md` section 3).
Commands are exact where a branch defines them. "NOT YET AVAILABLE" means no command exists in any source read.
Status column: DEFINED (command exists on a branch, not run here), RAN (run in this task, result shown), NOT YET AVAILABLE.
Bare `path:line` = PR #71 head 891092b; `b3:`, `b5:`, `b2a:` = branch pins in `INDEX.md`.

## A. Rust SDK gates (branch `qv/b5-rust-core`, run from `rust/`)

| ID | Gate | Exact command | Source | Status |
|---|---|---|---|---|
| G1 | Format | `cargo fmt --all --check` | `b5:rust/README.md:27` | DEFINED |
| G2 | Lint (warnings are errors) | `cargo clippy --workspace --all-targets -j 2 -- -D warnings` | `b5:rust/README.md:28` | DEFINED |
| G3 | Unit and drift tests | `cargo test --workspace -j 2` | `b5:rust/README.md:29` | DEFINED |
| G4 | Mock feature tests (test-only) | `cargo test -p quietvote-crypto-mock-testonly --features test-only-mock -j 2` | `b5:rust/README.md:30` | DEFINED |
| G5 | Release guard: must FAIL to compile | `cargo check --release -p quietvote-crypto-mock-testonly --features test-only-mock` (expect non-zero) | `b5:rust/README.md:32`, `b5:rust/crates/quietvote-crypto-mock-testonly/src/lib.rs:6-9` | DEFINED |
| G6 | Error-code enum equals QV-34 s9.2 registry | part of G3: `error_code_enum_matches_qv34_registry_exactly` | `b5:rust/crates/quietvote-conformance/tests/drift_guard.rs:66` | DEFINED |
| G7 | CheckId enum equals fixture | part of G3: `check_ids_fixture_is_bijective_with_enum` | `b5:rust/crates/quietvote-conformance/tests/drift_guard.rs:50` | DEFINED |
| G8 | Error-map values are known variants | part of G3: `every_error_code_json_map_value_is_a_known_variant` | `b5:rust/crates/quietvote-conformance/tests/drift_guard.rs:82` | DEFINED |
| G9 | Vector subset digests equal upstream digests | part of G3: `subset_digests_equal_upstream_digests` (digest only, no outcome) | `b5:rust/crates/quietvote-conformance/tests/subset_consistency.rs:1-20` | DEFINED (narrow: file hashes, not verifier outcomes) |
| G10 | Supply chain | `cargo deny check` and `cargo audit` | `b5:rust/README.md:39` (not installed; not run) | NOT YET AVAILABLE |
| G11 | Vector outcomes through the Rust SDK | none; no Rust op runner exists | `docs/34-test-vectors-conformance.md:398-410` (protocol only) | NOT YET AVAILABLE |

Note on G6 to G8: they compare Rust enums with fixtures copied from PR #71. They do not compare the TS `ErrorCode` union (50 members) with the registry, and no gate does (`b2a:protocol/schemas/DISAGREEMENTS.md:25`: "no TS validator"; D-09 at `b2a:protocol/schemas/DISAGREEMENTS.md:124-131`).

## B. Schema and registry gates (branch `qv/b2a-schemas`)

| ID | Gate | Exact command | Source | Status |
|---|---|---|---|---|
| G12 | Schema validation against fixtures | `python3 -I protocol/tools/validate_schemas.py --all` | `b2a:protocol/tools/validate_schemas.py:399` | DEFINED |
| G13 | Schema vs PR #71 TS cross-check | `QV_PR71_ROOT=<pr71 checkout> python3 -I protocol/tools/validate_schemas.py --crosscheck` | `b2a:protocol/tools/validate_schemas.py:8`, `:403` | DEFINED (expected: 44 fixtures, 29 agree, 15 documented gaps, 0 unexpected; `b2a:protocol/schemas/DISAGREEMENTS.md:10`) |
| G14 | Error-code bridge map vs TS `ErrorCode` | none | D-09 open (`b2a:protocol/schemas/DISAGREEMENTS.md:124-131`) | NOT YET AVAILABLE |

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
| G19 | Python differential fixtures, run twice, byte-identical | `sh protocol/differential/run.sh` (from worktree root) | `b3:protocol/differential/run.sh:11-12` | RAN in B3 (`run1 exit=0 run2 exit=0 outputs=IDENTICAL`); not re-run here |
| G20 | Verifier report parity, TS vs Python, on B3 fixtures | none executable yet; TS side needs `npm ci` | `b3:protocol/differential/README.md:24` (TS NOT-EXECUTED) | NOT YET AVAILABLE |
| G21 | Parity for every complete election bundle (verdict, 14 checks, counts, ctx, results) | none | `docs/35-second-verifier.md:47` (QV-35-REQ-003) | NOT YET AVAILABLE |

## E. Documentation and governance gates

| ID | Gate | Exact command | Source | Status |
|---|---|---|---|---|
| G22 | SDK doc citations resolve into PR #71 | `QV_PR71_ROOT=<pr71 checkout> node protocol/tools/sdk-doc-check.mjs` (skips with exit 0 if unset) | this branch, `protocol/tools/sdk-doc-check.mjs` | DEFINED (run in this task; see `INDEX.md`) |
| G23 | Licence chosen and recorded | none | `main:README.md:91` ("No license has been selected") | NOT YET AVAILABLE (owner decision OD-01) |
| G24 | Crypto suite and provider audit | none | `b6:docs/decisions/DR-CRYPTO-001.md:3` (PROPOSED) | NOT YET AVAILABLE (OD-02) |
| G25 | Error-code registry completeness | none | `docs/34-test-vectors-conformance.md:337` ("excerpt") | NOT YET AVAILABLE (OD-03) |

## Minimum set for any SDK claim

REQUIRED to claim L2 for an SDK: G1 to G9, G12, G22.
REQUIRED to claim L3 for an SDK: all of the above plus G11, G16 for that SDK, and a passing G15-style run of the SDK under test over the same vector tree with exact comparison (docs/34 s10.3, `docs/34-test-vectors-conformance.md:404-410`).
REQUIRED for L4: G19 style differential plus G20 and G21, which do not exist yet.
