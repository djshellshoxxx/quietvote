# QuietVote Rust reference core (experimental)

**Status: experimental, non-production.** Not a secure voting implementation. Not for real or binding elections.
Test data only. No cryptographic primitives are implemented in this workspace.

## Crate map

| Crate | Purpose | Status |
|---|---|---|
| `quietvote-types` | Typed error-code and check-id enums | M1 skeleton |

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
```

Heavy commands run under `flock -w 3600 <lock> <cmd>` on the shared machine.

## Toolchain

- `rust-version = "1.97"`: verified only on rustc 1.97.0. Older MSRVs are `[UNVERIFIED]`.
- `cargo-deny` and `cargo-audit` are not installed in the build environment; no supply-chain audit has been run.

## Licence

Unresolved. The repository states no licence has been selected. No `license` field is set. Crates are `publish = false`.

## Dependencies and provenance

None yet. This section is updated as dependencies are added (M3: `sha2`, `hex`, `serde`, `serde_json`).
