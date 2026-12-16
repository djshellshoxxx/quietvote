# QuietVote Rust reference core (experimental)

**Status: experimental, non-production.** Not a secure voting implementation. Not for real or binding elections.
Test data only. This workspace implements no cryptographic protocol.

## Crate map

| Crate | Purpose | Status |
|---|---|---|
| `quietvote-types` | `ErrorCode` = QV-34 s9.2 registry (`ERR_*`, 24 documented codes); `CheckId` = QV-34 s9.1 (14 checks) | done, drift-guarded |
| `quietvote-conformance` | Lib and bin `qv-conformance`: digest-only verifier for a manifest of test-vector files; fixture drift guards | done |
| `quietvote-crypto-api` | Trait definitions only (`HashFunction`, `SignatureScheme`, `CryptoError`). No providers | done |
| `quietvote-crypto-mock-testonly` | INSECURE test double behind feature `test-only-mock` (off by default) | done, guarded |

Crates are added under `crates/*` (workspace glob). Parallel work adds crates without editing this file.

## Cryptography statement

- No cryptographic protocol is implemented here. No custom primitives.
- `sha2` (SHA-256) is used for two things only: comparing file digests in `qv-conformance`, and as the backing hash of the INSECURE test double.
- The test double's tag is `SHA-256(key || message)`. This is a plain concatenation construction, length-extendable and forgeable by design. It exists only to exercise verify paths in tests.

## Trust assumptions

- Manifest and vector inputs are untrusted until their digests match. Paths are validated before any filesystem access.
- The verifier checks SHA-256 digests only. It does not check signatures, Merkle roots, or protocol semantics. 5 of 87 upstream manifest entries are present in the fixtures (full set is 2.84 MB).
- The mock is a test double. Its guard is accidental-use protection, not a security boundary: anyone who controls the build environment can still build it. Guards: feature off by default; `compile_error!` and a `build.rs` refusal for `PROFILE=release` with the feature on; `scripts/test-mock-guard.sh` covers the env-var bypasses; `scripts/check-no-mock-in-graph.sh` asserts no workspace package depends on the mock.

## Verifier behaviour (`qv-conformance`)

- Manifest paths: ASCII letters, digits, `.`, `_`, `-`, `/` only. Max 255 bytes per component, 1024 bytes total. No `.`, `..`, empty components, or absolute paths. Duplicates are detected on the ASCII-lowercase key. Windows reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1-9`, `LPT1-9`) are rejected per component in any case and with any extension.
- Symlinks are not followed: every component under the root is checked with lstat. A symlink or a non-directory intermediate component gives `FAIL ... io-error "symlink not followed: ..."`.
- Files are opened with `O_NOFOLLOW` and `O_NONBLOCK` on Linux. The type and length are then checked on the open handle (fstat). FIFOs and devices are rejected without blocking.
- Bounds: manifest read limit `--max-manifest-bytes` (default 16 MiB, refused with exit 2); per-file limit `--max-file-bytes` (default 16 MiB, reported as `oversized`).
- Output quotes every path (Debug formatting), so a path cannot inject report lines.
- Exit codes: 0 all pass; 1 any file failed; 2 usage or manifest error.

### Platform limits

- Linux: full no-follow open as described above.
- Other Unix: `O_NOFOLLOW`/`O_NONBLOCK` values are not used (macOS values not verified on this machine). The lstat walk still runs, but a local writer could race between lstat and open.
- Residual race everywhere: an intermediate directory can be swapped between the lstat walk and the open. Acceptable for read-only static vectors, not for hostile concurrent writers.
- Windows is not supported.

## Error-code families (do not conflate)

- `ErrorCode` in this workspace is the QV-34 s9.2 registry, `ERR_*` codes. It is 24 unique codes, hand-extracted from `docs/34-test-vectors-conformance.md` section 9.2 (heading at line 337). The doc labels that list an **"excerpt"**, so the registry may be incomplete.
- The TypeScript verifier uses a different family: `E_*` codes in `packages/protocol/src/types.ts` (lines 4-14, 50 unique members, verified by count). Shared names with the `ERR_*` set: 0.
- Mapping between the two families is an **OPEN owner/spec question** (`qv/b8-sdk-contracts`, `docs/sdk/SDK-ERROR-MODEL.md`, OD-03). No bridge is implemented in this workspace.
- Registry completeness owner note: `ERR_UNSUPPORTED_OP` appears at `docs/34-test-vectors-conformance.md` line 402 and in `docs/handoffs/QUIETVOTE-PYTHON-ADAPTER-20261116.md` line 27, but is not in the s9.2 list. Owner decision needed on whether it belongs in the registry.

## Build and gates

Run from `rust/`. Heavy commands use `-j 2` and the shared machine lock.

```
cargo fmt --all --check
cargo clippy --workspace --all-targets -j 2 -- -D warnings
cargo test --workspace -j 2
cargo clippy -p quietvote-crypto-mock-testonly --all-targets --features test-only-mock -j 2 -- -D warnings
cargo test -p quietvote-crypto-mock-testonly --features test-only-mock -j 2
scripts/test-mock-guard.sh          # release + feature must FAIL, including both env bypasses; release without feature must PASS
scripts/check-no-mock-in-graph.sh   # no workspace package depends on the mock
```

Manual release check: `cargo check --release -p quietvote-crypto-mock-testonly --features test-only-mock` must fail.

## Toolchain

- `rust-version = "1.97"`: verified only on rustc 1.97.0, the sole toolchain installed. Older MSRVs are `[UNVERIFIED]`.
- `cargo-deny` and `cargo-audit` are not installed; no advisory or licence scan has been run.

## Licence

Unresolved. The repository has no licence selected on main. No `license` field is set. Crates are `publish = false`. Fixture provenance is in `crates/quietvote-conformance/fixtures/NOTICE`.

## Dependencies and provenance

All versions are exact pins (`=`). Resolved from crates.io; the full resolution is in `rust/Cargo.lock`.

| Crate | Version | Used by | Purpose | Docs consulted |
|---|---|---|---|---|
| `sha2` | =0.11.3 | `quietvote-conformance`, `quietvote-crypto-mock-testonly` | SHA-256 for digest checks; backing hash of the insecure test double | Context7 `/websites/rs_sha2_sha2` (ID from `resolve-library-id`, 2026-12-16) |
| `hex` | =0.4.3 | `quietvote-conformance` | Lower-case hex encoding of digests | Context7 `/kokakiwi/rust-hex` (ID from `resolve-library-id`, 2026-12-16) |
| `serde_json` | =1.0.157 | `quietvote-conformance` | Parse manifest and fixture JSON | Context7 `/serde-rs/json` (ID from `resolve-library-id`, 2026-12-16) |

- The Context7 IDs were returned by `resolve-library-id` in this session. The API shapes were taken from `query-docs` results. Version-specific behaviour is not separately re-verified. `[UNVERIFIED]` for anything beyond those shapes.
- No custom cryptography. `sha2` is not used for any protocol primitive.
- Not audited.
