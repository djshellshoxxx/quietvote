# QuietVote Rust reference core (experimental)

**Status: experimental, non-production.** Not a secure voting implementation. Not for real or binding elections.
Test data only. No cryptographic primitives are implemented in this workspace.

## Crate map

| Crate | Purpose | Status |
|---|---|---|
| `quietvote-types` | Typed `ErrorCode` (QV-34 s9.2, 24 codes) and `CheckId` (QV-34 s9.1, 14 checks) enums | M2 done |
| `quietvote-crypto-api` | Trait definitions only (`HashFunction`, `SignatureScheme`, `CryptoError`). No providers | M4 done |
| `quietvote-crypto-mock-testonly` | INSECURE test-only mock behind feature `test-only-mock` (off by default; `compile_error!` in release) | M4 done |
| `quietvote-conformance` | Lib + bin `qv-conformance`: verifies SHA-256 digests of a manifest's files; drift guards against fixtures | M3 done |

Crates are added under `crates/*` (workspace glob). Parallel work adds crates without editing this file.

## Trust assumptions

- Inputs (vectors, manifests) are untrusted until digest-checked.
- No custom cryptography. Crypto is trait-only (`quietvote-crypto-api`, planned); providers are out of scope.
- Mocks are test-only: behind feature `test-only-mock`, and a compile error is raised in release builds.

## Build and gates

```
cd rust
cargo fmt --all --check
cargo clippy --workspace --all-targets -j 2 -- -D warnings
cargo test --workspace -j 2
cargo test -p quietvote-crypto-mock-testonly --features test-only-mock -j 2   # mock tests are feature-gated
```
Release guard check (must FAIL to compile): `cargo check --release -p quietvote-crypto-mock-testonly --features test-only-mock`

Heavy commands run under `flock -w 3600 <lock> <cmd>` on the shared machine.

## Toolchain

- `rust-version = "1.97"`: verified only on rustc 1.97.0. Older MSRVs are `[UNVERIFIED]`.
- `cargo-deny` and `cargo-audit` are not installed in the build environment; no supply-chain audit has been run.

## Licence

Unresolved. The repository states no licence has been selected. No `license` field is set. Crates are `publish = false`.

## Dependencies and provenance

All versions are exact pins (`=`). Resolved via crates.io; lock in `rust/Cargo.lock`.

| Crate | Version | Used by | Purpose | Docs consulted |
|---|---|---|---|---|
| `sha2` | =0.11.3 | quietvote-conformance | SHA-256 for manifest digest checks (RustCrypto, pure Rust) | Context7 `/websites/rs_sha2_sha2` |
| `hex` | =0.4.3 | quietvote-conformance | Lower-case hex encode of digests | Context7 `/kokakiwi/rust-hex` |
| `serde_json` | =1.0.157 | quietvote-conformance | Parse manifest and fixture JSON | Context7 `/serde-rs/json` |

- No custom cryptography. `sha2` is used only to compare file digests, not for any protocol primitive.
- Not audited. `cargo-deny` and `cargo-audit` were not available; no advisory check has been run.
- Fixture provenance: see `crates/quietvote-conformance/fixtures/NOTICE`.
