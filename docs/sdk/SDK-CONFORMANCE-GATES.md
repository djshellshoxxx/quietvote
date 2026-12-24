# SDK conformance gates

An SDK must pass every gate marked REQUIRED before any level above L1 is claimed (see `SDK-CONTRACT.md` section 3).
Commands are exact for the selected stack. "NOT YET AVAILABLE" means the capability or configured gate is absent.
Status column: DEFINED (command exists), RAN (source-scoped evidence), NOT YET AVAILABLE. Original B8 receipts below remain historical; current focused results and limits are in [INTEGRATION.md](../engineering/INTEGRATION.md) and [the portable-core receipt](../engineering/PORTABLE-CORE-20261219.md).
Citations are in-repo `path:line` and are checked by `protocol/tools/sdk-doc-check.mjs` (see `INDEX.md`).

## A. Rust reference gates (selected stack, run from `rust/`)

| ID | Gate | Exact command | Source | Status |
|---|---|---|---|---|
| G1 | Format | `cargo fmt --all --check` | `rust/README.md:60` | RAN; pass |
| G2 | Lint (warnings are errors) | `cargo clippy --locked --workspace --all-targets -j 2 -- -D warnings` | `rust/README.md:61` | DEFINED; focused drift-target lint passed in current receipt |
| G3 | Unit and drift tests | `cargo test --locked --workspace -j 2` | `rust/README.md:62` | DEFINED; current receipt records focused tests rather than an unchanged broad rerun |
| G4 | Mock feature tests (test-only) | `cargo test --locked -p quietvote-crypto-mock-testonly --features test-only-mock -j 2` | `rust/README.md:64` | DEFINED; focused mock contract passed |
| G5 | Release guard: specific refusal required | `bash scripts/test-mock-guard.sh` | `rust/README.md:65`, `rust/scripts/test-mock-guard.sh` | RAN: three intended refusals plus successful feature-off control; unrelated failures cannot pass |
| G6 | Error-code enum and live QV-34 s9.2 excerpt | part of G3: `error_code_enum_matches_qv34_registry_exactly`, `copied_registries_match_qv34` | `rust/crates/quietvote-conformance/tests/drift_guard.rs:105`, `rust/crates/quietvote-conformance/tests/drift_guard.rs:121` | RAN in focused registry target |
| G7 | CheckId enum, fixture and live QV-34 table | part of G3: `check_ids_fixture_is_bijective_with_enum`, `copied_registries_match_qv34` | `rust/crates/quietvote-conformance/tests/drift_guard.rs:81`, `rust/crates/quietvote-conformance/tests/drift_guard.rs:105` | RAN in focused registry target |
| G8 | Error-map values are known variants | part of G3: `every_error_code_json_map_value_is_a_known_variant` | `rust/crates/quietvote-conformance/tests/drift_guard.rs:137` | RAN in focused registry target |
| G9 | Vector subset digests equal upstream digests | part of G3: `subset_digests_equal_upstream_digests` (digest only, no outcome) | `rust/crates/quietvote-conformance/tests/subset_consistency.rs:1-20` | RAN in focused subset target; file hashes, not verifier outcomes |
| G10 | Supply chain | `cargo deny check` and `cargo audit` need installed tools/policy/advisory evidence | `rust/README.md:82` | NOT YET AVAILABLE; exact pins, 22 archive hashes and licence metadata are documented in the proposed ADR, not advisory or legal approval |
| G11 | Vector outcomes through the Rust SDK | none; no Rust op runner exists | `docs/34-test-vectors-conformance.md:398-410` (protocol only) | NOT YET AVAILABLE |

Note on G6 to G8: the copied registry/check tables now also match the live QV-34 source. This does not unify the TS `ErrorCode` union with Rust's registry excerpt; D-09 remains open (`protocol/schemas/DISAGREEMENTS.md:131-144`). The normal-dependency mock graph check additionally uses `--locked --all-features --target all` (`rust/scripts/check-no-mock-in-graph.sh`).

## B. Schema and registry gates (integrated from B2a)

| ID | Gate | Exact command | Source | Status |
|---|---|---|---|---|
| G12 | Schema validation against fixtures | `python3 -I protocol/tools/validate_schemas.py --all` | `protocol/tools/validate_schemas.py:92` | RAN; five schemas pass |
| G13 | Schema vs selected checkout TS cross-check | `QV_PR71_ROOT=<selected checkout> python3 -I protocol/tools/validate_schemas.py --all --crosscheck` | `protocol/tools/validate_schemas.py:8`, `protocol/tools/validate_schemas.py:263` | RAN: 143 manifest/group-policy/governance cases, zero unexpected disagreements; documented draft gaps remain explicit |
| G14 | Error-code bridge map vs TS `ErrorCode` | none | D-09 open (`protocol/schemas/DISAGREEMENTS.md:131-144`) | NOT YET AVAILABLE |

## C. Vector and protocol gates (PR #71 tree, read-only)

| ID | Gate | Exact command | Source | Status |
|---|---|---|---|---|
| G15 | Vector tree, Python reference runner | `python3 -I -B verifier-py/qv_verifier vectors test-vectors/v1` | `verifier-py/qv_verifier/cli.py:22` (subcommand `vectors`) | RAN (see result below) |
| G16 | Adapter (JSON Lines) for an SDK under test | `node scripts/conformance/run.mjs --tree test-vectors/v1 --profile P2 -- python3 -I -B verifier-py/qv_verifier adapter --tree test-vectors/v1 --content-only` | `docs/34-test-vectors-conformance.md:398-405` (protocol); `scripts/conformance/README.md` | RAN for Python (2026-12-24): P0, P1, P2 and P3 each 290/290 passed, 0 failed, 0 not implemented, 0 code mismatches. Content-only election vectors; without `--content-only` no profile is claimed. NOT YET AVAILABLE for Rust |
| G17 | Signed conformance report (`conformance-report.json`) | none (the G16 command writes an unsigned report) | `docs/34-test-vectors-conformance.md:412` (format only) | NOT YET AVAILABLE signed. An unsigned Python report was generated (vector tree root `95dde89c16be987045e91b76ae568f6406f4a2ab5fe5a9bcd841330a10e00f3b`, `manifest_signature_valid: false`). The vectors are candidates and the runner and implementation are from this repository, so it is not independent confirmation |
| G18 | Vector set signed by release job | none | `test-vectors/MANIFEST.json:4` says "unsigned (release job signs)" | NOT YET AVAILABLE |

Historical B8 result for G15 (PR #71 head 891092b, read-only tree, `PYTHONDONTWRITEBYTECODE=1 timeout 900 python3 -I -B verifier-py/qv_verifier vectors test-vectors/v1`, exit 0; not a new combined-head run):
- `SUMMARY total=290 pass=290 fail=0 not_implemented=0`.
- `INFO MANIFEST test-vectors/MANIFEST.json: 84 file hashes match, 0 mismatch, 0 missing (signature: 'unsigned (release job signs)'; Merkle root not recomputed)`.
- Output: session-local, not durable (a copy lived under the coordinator scratch directory). Regenerate from a PR #71 checkout at `891092b`: `PYTHONDONTWRITEBYTECODE=1 python3 -I -B verifier-py/qv_verifier vectors test-vectors/v1 > py-vectors.out` (expect `SUMMARY total=290 pass=290 fail=0 not_implemented=0`; sha256 `eeeda9ab7c2058feaccf4c2e72c489137e0083bc0826e0702840c31b42fee65b` was recorded for the run in this task).
- Scope: this is the Python reference, not the TS reference, and not an SDK. The vector set is `candidate` (`test-vectors/README.md:13`). A pass here shows the Python code agrees with the candidate vectors, not that the vectors are independently confirmed.

## D. Differential and parity gates (integrated from B3)

| ID | Gate | Exact command | Source | Status |
|---|---|---|---|---|
| G19 | Recorded TS/Python differential fixtures, run twice, byte-identical | `sh protocol/differential/run.sh` (from worktree root) | `protocol/differential/run.sh:13-15` | RAN: 13 cases in seven groups; both exits zero and outputs identical; current CI runs this gate |
| G20 | Verifier report parity, TS vs Python, on B3 fixtures | `sh protocol/differential/run.sh` (TS side needs `npm ci` in the build tree) | `protocol/differential/README.md:24` | PARTIAL: recorded fixtures pass; D-95 `schema-flag-true` remains an explicit approved capability difference (TS implementation behind the flag; Python named unsupported refusal), not an all-feature parity claim |
| G21 | Shared report fields, log evidence and receipt chain | `npm run verifiers:compare -- --json` | `scripts/compare-verifiers.ts`, `docs/35-second-verifier.md:47` | PARTIAL (2026-12-24): 95/95 agree: 34 shared cases (32 content-only, default no-tally INCOMPLETE, witnessed PASS), 48 log-layer vectors, 13 receipt-chain cases. Known differences outside these cases are in `verifier-py/NOTES.md`; not complete all-target SDK conformance |

## E. Documentation and governance gates

| ID | Gate | Exact command | Source | Status |
|---|---|---|---|---|
| G22 | SDK doc citations resolve into the selected checkout | `node protocol/tools/sdk-doc-check.mjs --forbid-external` (run from selected checkout; leave `QV_PR71_ROOT` unset) | `protocol/tools/sdk-doc-check.mjs`, `.github/workflows/claims-lint.yml` | RAN; current CI uses this strict command rather than an empty-environment skip |
| G23 | Licence chosen and recorded | none | `README.md:166-168` states AGPL-3.0-or-later; main at 0bce3a6 states "No license has been selected" (main at commit 0bce3a6, README.md line 91) | NOT YET AVAILABLE (owner decision OD-01) |
| G24 | Crypto suite and provider audit | none | `docs/decisions/DR-CRYPTO-001.md:3` (PROPOSED) | NOT YET AVAILABLE (OD-02) |
| G25 | Error-code registry completeness | none | `docs/34-test-vectors-conformance.md:337` ("excerpt") | NOT YET AVAILABLE (OD-03) |

## Minimum set for any SDK claim

REQUIRED to claim L2 for an SDK: G1 to G9, G12, G22.
REQUIRED to claim L3 for an SDK: all of the above plus G11, G16 for that SDK, and a passing G15-style run of the SDK under test over the same vector tree with exact comparison (docs/34 s10.3, `docs/34-test-vectors-conformance.md:404-410`).
REQUIRED for L4: G19 style differential plus complete G20 and G21 coverage for the claimed profile. Both remain PARTIAL; the 95-case shared-capability run is not complete SDK parity.
