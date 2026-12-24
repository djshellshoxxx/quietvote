# Rust cryptographic provider and Unicode NFC dependencies

| Field | Value |
|---|---|
| Status | Proposed |
| Decision ID | Pending owner allocation |
| Date | 2026-12-24 |
| Decision owner | Project owner |

## Context

The experimental Rust workspace (`rust/`) currently uses only four pinned direct crates.io dependencies (`sha2 = "=0.11.3"`, `hex = "=0.4.3"`, `serde_json = "=1.0.157"`, `libc = "=0.2.191"`), as recorded in the [existing conformance dependency ADR](rust-conformance-dependencies.md). With those dependencies alone, `quietvote-core` and `qv-rs-adapter` answer **56 of 258** candidate operation vectors in `test-vectors/v1` (`hash.sha256` 3, `hash.sha512` 2, `hash.tagged` `H256`/`H512` + unknown label 17, `enc.canon_json` provably-NFC subset 22, `rules.evaluate` 11, and `ballot.encrypt` pure-hash `xi`-derivation 1) and honestly claim `"profiles": []`.

The remaining **202 of 258** operation vectors — **201** blocked on cryptographic primitives plus **1** blocked solely on full Unicode NFC tables (`enc.canon_json` `reject-non-nfc`), together with **32** election-level and mutation cases (`4` `verify.election` + `28` `verify.mutation`, out of 290 total conformance runner cases) — cannot be implemented without introducing new crates. In-tree custom implementations of Ed25519, Ristretto255, or curve25519 modular scalar reduction are explicitly forbidden; all crypto-dependent operations remain `ERR_UNSUPPORTED_OP` until owner approval.

Two owner decisions gate adding any crate below to `rust/Cargo.toml` and `rust/Cargo.lock`:

1. **[DR-CRYPTO-001](../decisions/DR-CRYPTO-001.md)** (Status: PROPOSED) — selects the cryptographic base and suite for QV-F01. This proposal assumes Option C (retaining suite `qv1-r255-sha2`: ristretto255, Ed25519, SHA-2, AES-256-GCM/HKDF-SHA-256). If the owner selects another option, this candidate crate list must be superseded before adoption.
2. **Owner dependency ADR and review approval (this proposal)** — exact `=` version pins, `Cargo.lock` archive checksum verification, minimal feature selection, advisory scanning, licence resolution ([Licence note](../LICENSE-NOTE.md)), and QV-30-REQ-021 compliance ([QV-30](../30-engineering-standards.md)).

## Proposed decision

Do **not** add any new crate to `rust/Cargo.lock` now. Upon owner approval of DR-CRYPTO-001 (Option C) and this ADR, introduce a dedicated provider crate (implementing the traits in `quietvote-crypto-api` and remaining separated from `quietvote-crypto-mock-testonly`) backed by exact `=` pinned, minimal-feature releases of the candidate crates below, followed by a fresh dependency review mirroring [DEPENDENCY-REVIEW-20261219.md](../engineering/DEPENDENCY-REVIEW-20261219.md).

### Candidate crates

No version is locked yet; exact versions, SHA-256 archive digests, transitive dependency graphs, and `no_std`/feature flags must be pinned and reviewed in the adoption PR. Upstream review history of a third-party crate does not constitute an independent cryptographic review of QuietVote's protocol composition (`docs/16-crypto-protocol.md`).

| Candidate crate | Role in `qv1-r255-sha2` | Review and policy requirements |
|---|---|---|
| `curve25519-dalek` | Ristretto255 canonical point decode/encode, group arithmetic, base and variable-base scalar multiplication, canonical scalar decode (`< l`), `Scalar::from_bytes_mod_order_wide` for `hs`/`hs_nz`, Edwards prime-subgroup checks | Pin exact version with `default-features = false` and minimal pure-Rust/backend features. Verify constant-time scalar paths and exact rejection of identity/non-canonical points per `test-vectors/v1/primitives/ristretto/`. |
| `ed25519-dalek` | Ed25519 key generation/signing and strict prime-subgroup verification (`verify_strict`), voter roll key validation, manifest/ballot/log/governance signature verification | Verify alignment with QuietVote's strict non-malleability and small-order key/signature rejection policy (`test-vectors/v1/primitives/ed25519/verify.json`, `roll-merkle.json`, `conformance/governance/v1/cases.json`). |
| `subtle` | Constant-time equality (`ConstantTimeEq`) and conditional selection (`ConditionallySelectable`) for secret scalars, nonces, and key comparisons | Already a transitive dependency of `curve25519-dalek`; pin directly where `quietvote-core` or provider code performs secret-dependent comparisons. |
| `zeroize` | Explicit zeroization (`Zeroize`, `ZeroizeOnDrop`) of secret keys, trustee shares, ElGamal nonces, and ballot seed `xi` buffers on drop | Verify zeroization is not elided on secret-bearing structs and buffers before any signing or decryption claim (`zeroize` feature on dalek crates). |
| `unicode-normalization` | UAX #15 Unicode NFC check (`is_nfc`) for strict QV-JSON string validation (`QV-16 s5.5`) | Replaces the conservative provably-NFC range list in `quietvote-core/src/nfc.rs`, unblocking the 1 remaining `enc.canon_json` vector (`reject-non-nfc`) and arbitrary NFC text in manifests, ballots, and governance exports. |

**Companion scope note (DKG Round-3 complaint decryption):** Full `dkg.adjudicate` (8 vectors) and `log.verify_election` / election-level verification (48 + 32 cases) also require AES-256-GCM and HKDF-SHA-256 (`docs/16-crypto-protocol.md` s5.7.5) to decrypt trustee share complaints. Achieving P3 or full P1 election verification in Rust will require adding vetted AEAD and KDF crates (for example, `aes-gcm` and `hkdf` from RustCrypto, pinned with exact versions) in either an amendment to this ADR or a dedicated companion ADR.

### Mapping of the remaining 202 operation vectors (and 32 election/mutation cases)

Total candidate operation vectors in `test-vectors/v1`: **258** (**56** answered today + **202** remaining = **201** crypto-blocked + **1** NFC-only).

| Operation | Profile(s) | Remaining / Total | Blocking gate(s) | Candidate crate(s) |
|---|---|---|---|---|
| `enc.canon_json` (`reject-non-nfc`) | P0, P1, P2, P3 | 1 / 23 | Owner dependency ADR (NFC only) | `unicode-normalization` |
| `hash.tagged` (`hs` / `hs_nz`) | P0, P1, P2, P3 | 17 / 34 | DR-CRYPTO-001 + dependency ADR | `curve25519-dalek` |
| `ed25519.sign` | P0, P1, P2, P3 | 2 / 2 | DR-CRYPTO-001 + dependency ADR | `ed25519-dalek`, `zeroize` |
| `ed25519.verify` | P0, P1, P2, P3 | 5 / 5 | DR-CRYPTO-001 + dependency ADR | `ed25519-dalek` |
| `ristretto.decode` | P0, P1, P2, P3 | 26 / 26 | DR-CRYPTO-001 + dependency ADR | `curve25519-dalek` |
| `ristretto.encode_base_mul` | P0, P1, P2, P3 | 17 / 17 | DR-CRYPTO-001 + dependency ADR | `curve25519-dalek`, `subtle` |
| `scalar.decode` | P0, P1, P2, P3 | 6 / 6 | DR-CRYPTO-001 + dependency ADR | `curve25519-dalek`, `subtle` |
| `pok.verify` | P1, P2 | 6 / 6 | DR-CRYPTO-001 + dependency ADR | `curve25519-dalek` |
| `cp.verify_dh` | P1, P2 | 3 / 3 | DR-CRYPTO-001 + dependency ADR | `curve25519-dalek` |
| `cds.verify` | P1, P2 | 12 / 12 | DR-CRYPTO-001 + dependency ADR | `curve25519-dalek` |
| `limit.verify` | P1, P2 | 5 / 5 | DR-CRYPTO-001 + dependency ADR | `curve25519-dalek` |
| `tally.partial_verify` | P1, P2, P3 | 4 / 4 | DR-CRYPTO-001 + dependency ADR | `curve25519-dalek` |
| `roll.merkle_root` | P1, P2 | 8 / 8 | DR-CRYPTO-001 + dependency ADR | `ed25519-dalek` (strict key check) |
| `manifest.validate_hash` | P1, P2 | 12 / 12 | DR-CRYPTO-001 + dependency ADR | `ed25519-dalek`, `unicode-normalization` |
| `ballot.encrypt` (`ballot-yes-p-q`) | P2 | 1 / 2 | DR-CRYPTO-001 + dependency ADR | `curve25519-dalek`, `ed25519-dalek`, `subtle`, `zeroize` |
| `ballot.verify` | P1, P2 | 13 / 13 | DR-CRYPTO-001 + dependency ADR | `curve25519-dalek`, `ed25519-dalek`, `unicode-normalization` |
| `benaloh.verify_spoiled` | P2 | 3 / 3 | DR-CRYPTO-001 + dependency ADR | `curve25519-dalek`, `zeroize` |
| `benaloh.private_audit` | P2 | 5 / 5 | DR-CRYPTO-001 + dependency ADR | `curve25519-dalek`, `ed25519-dalek`, `zeroize`, `unicode-normalization` |
| `dkg.adjudicate` | P3 | 8 / 8 | DR-CRYPTO-001 + dependency ADR (+ AEAD/KDF) | `curve25519-dalek`, AES-256-GCM + HKDF-SHA-256 |
| `log.verify_election` | P1, P2 | 48 / 48 | DR-CRYPTO-001 + dependency ADR (+ AEAD/KDF) | `ed25519-dalek`, `curve25519-dalek`, AES-256-GCM + HKDF-SHA-256, `unicode-normalization` |
| **Total remaining operation vectors** | | **202 / 258** | **201 crypto + 1 NFC-only** | |

Outside the 258 operation vectors, the conformance runner also evaluates **4** `verify.election` bundles and **28** `verify.mutation` bundles (32 additional P1/P2 cases; 290 runner cases total), all of which require `ed25519-dalek`, `curve25519-dalek`, `unicode-normalization`, and AES-256-GCM + HKDF-SHA-256 (plus local file reading outside `qv-rs-adapter`'s current zero-filesystem sandbox). Similarly, completing signature and prime-subgroup validation for `quietvote-core::governance` (`small-order-identity`, `small-order-steward`, `signature-flipped`) and `quietvote-core::board` requires `ed25519-dalek`.

With `curve25519-dalek`, `ed25519-dalek`, `subtle`, `zeroize`, and `unicode-normalization` approved and wired, the Rust adapter can complete **P0-primitives** in full (118/118 P0 operation vectors, adding the 74 currently unsupported P0 vectors: 73 crypto + 1 NFC) plus **72** non-AEAD P1/P2 operation vectors (**146** additional operation vectors in total across `pok.verify`, `cp.verify_dh`, `cds.verify`, `limit.verify`, `tally.partial_verify`, `roll.merkle_root`, `manifest.validate_hash`, `ballot.encrypt`, `ballot.verify`, `benaloh.verify_spoiled`, and `benaloh.private_audit`). Full P1, P2, and P3 profile claims additionally require the companion AEAD/KDF crates for `dkg.adjudicate` (8), `log.verify_election` (48), and the 32 election/mutation bundle cases.

## Alternatives considered

- **Implement Ed25519, Ristretto255, or curve25519 scalar reduction in-tree.** Rejected: hand-written elliptic-curve and modular scalar arithmetic risks subtle constant-time, canonical-encoding, and small-subgroup vulnerabilities and contradicts QV-30 engineering standards.
- **Add `unicode-normalization` independently before DR-CRYPTO-001.** Considered: adding `unicode-normalization` alone would lift `enc.canon_json` from 22/23 to 23/23 (57/258), but would still not unlock any conformance profile (`P0` still needs 73 crypto vectors) while requiring a separate lockfile review cycle. Bundling the Rust dependency approval under a single owner review avoids incremental lockfile churn.
- **Keep Rust limited to hash-only and exact-integer primitives permanently.** Viable if the owner decides not to ship a native Rust verifier/SDK; `quietvote-core` remains useful as a zero-crypto portable reference for QV-JSON, framed hashing, Merkle proofs, `rules.evaluate`, and unsigned structural checks, while TypeScript and Python remain the full verifiers.

## Consequences and requirements affected

- Until owner approval of DR-CRYPTO-001 and this ADR, `rust/Cargo.lock` stays unchanged, `qv-rs-adapter` continues returning `ERR_UNSUPPORTED_OP` for all 202 remaining vectors and claiming `"profiles": []`, and `rust/README.md` retains its experimental non-production notice.
- Adding the candidate crates will expand `rust/Cargo.lock`, introduce additional build/feature surfaces, and require:
  - exact `=` pinning and `--locked` offline verification,
  - updated dependency review and SBOM evidence ([QV-30](../30-engineering-standards.md)),
  - constant-time and zeroization checks on secret-handling code,
  - independent cryptographic review of QuietVote's protocol composition before any non-experimental claim ([DR-CRYPTO-001](../decisions/DR-CRYPTO-001.md) O3, [SDK conformance gates](../sdk/SDK-CONFORMANCE-GATES.md) G24),
  - resolution of project licensing ([Licence note](../LICENSE-NOTE.md)) and SDK error-code family unification ([SDK error model](../sdk/SDK-ERROR-MODEL.md) OD-03).

## Review triggers

Revisit this proposal when:
- DR-CRYPTO-001 is decided (especially if an option other than Option C is chosen),
- the owner approves opening `rust/Cargo.lock` for Rust P0/P1/P2/P3 conformance work,
- an upstream security advisory, soundness issue, or licence change affects any candidate crate, or
- the companion AES-256-GCM / HKDF-SHA-256 crate selection is proposed for Rust DKG and full election verification.
