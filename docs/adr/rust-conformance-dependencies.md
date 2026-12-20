# Rust conformance dependencies

| Field | Value |
|---|---|
| Status | Proposed |
| Decision ID | Pending owner allocation |
| Date | 2026-12-19 |
| Decision owner | Project owner |

## Context

PR #97 adds a private, experimental Rust workspace with a test-vector file digest checker, registry types, provider traits, and a test double. Its four direct registry dependencies already appear in the branch. The PR template asks for a linked dependency ADR, QV-30-REQ-021 requires review for production dependencies, and QV-19 §11 and QV-ADR-024 govern the npm production allowlist. The Rust digest tool has a separate lockfile and runs offline against local fixtures once Cargo has its dependencies. [Integration notes](../engineering/INTEGRATION.md) · [QV-30 §13](../30-engineering-standards.md#13-definition-of-done) · [QV-19 §11](../19-client-supply-chain.md#11-npm-dependency-policy)

## Proposed decision

Retain the existing crates.io pins for the experimental Rust workspace and use the committed `Cargo.lock` with `--locked` in validation. The proposal covers the exact versions, feature selection, and review boundaries recorded below and in the accompanying evidence. The existing npm production allowlist continues to apply to the application. Keep the Rust crates private with `publish = false` while the owner resolves the project licence and reviews any future distribution.

| Direct pin | Call site and purpose | Boundary |
|---|---|---|
| `sha2 = "=0.11.3"` | `quietvote-conformance` hashes local fixture bytes with SHA-256. The feature-gated Rust test double also uses its hash API. | Fixture integrity requires a separately trusted manifest. The test double is restricted to tests. A protocol provider would need its own proposal and review. |
| `hex = "=0.4.3"` | `quietvote-conformance` renders digests as lowercase hex. | The manifest parser enforces its own lowercase, 64-character digest field. |
| `serde_json = "=1.0.157"` | `quietvote-conformance` parses the fixture manifest into a JSON value. | Fixture manifest format only. The signed QV-JSON profile is a separate SDK codec requirement. |
| `libc = "=0.2.191"` | `quietvote-conformance` gets target-specific Unix `O_NOFOLLOW` and `O_NONBLOCK` constants for standard-library file opens. | File access is local. The intended operating boundary is a trusted, static fixture directory. Linux build and test evidence covers the tested host. |

The library and CLI perform digest comparison. Election bundle verification, signer trust, release-manifest authentication, and protocol operations need their respective verifier and release gates. Reserve the mock feature for test builds. Unavailable cryptographic operations must remain unsupported in application and SDK integrations. [Rust crate guide](../../rust/README.md) · [Locked graph and review evidence](../engineering/DEPENDENCY-REVIEW-20261219.md)

## Alternatives considered

- Keep Rust fixture verification in TypeScript and Python. This avoids a Cargo graph and defers the existing Rust fixture and type work.
- Replace the parser, digest, hex, and open-flag dependencies with in-tree code. This adds parser or platform maintenance and conflicts with the project direction of using established primitives for hashing.
- Introduce a production Rust protocol provider or publish a general SDK. That expands the dependency, interoperability, audit, licensing, and release scope beyond this proposal.

## Consequences and requirements affected

The workspace can verify file digests independently of the TypeScript and Python installations. The lockfile gives reviewers exact package releases and content checksums. Cargo itself and upstream build scripts are part of the build trust boundary. Each graph change needs a fresh dependency diff, version and source verification, and a check of the affected target and feature sets. Publication or production integration remains subject to QV-30-REQ-021, the applicable allowlist and SBOM process, maintainer approval, and the licence and external-review gates. Third-party package declarations are recorded as metadata. Project-level licensing and contribution attestations remain owner decisions. [QV-30](../30-engineering-standards.md) · [Licence note](../LICENSE-NOTE.md)

## Review triggers

Revisit this decision on a manifest or lockfile change, new target or feature, upstream licence or advisory change, a new build script or source registry, a dependency from another compartment into the mock, or a request to publish or run Rust protocol operations.
