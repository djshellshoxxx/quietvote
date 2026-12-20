# Rust dependency and SDK contract review

Review date 2026-12-19. The starting tree was PR #97 at `000d8e79958eb0584911abb3fef13fff43ff209c`, compared with its current dependency PR #71 at `fe83e83efb74705cb7b762ca43e770728a420ceb` and main at `0bce3a64e8ca35a274cbbfa9f96645cbe2f43a7f`. Both comparison trees lack `rust/`, `docs/sdk/`, and the Rust workflow. The Rust addition has risk concentrated in fixture ingestion, the test double's build guard, and the dependency build chain. TS and Python comparisons here cover bundle boundaries and named reports. The historical dependency graph's pinned PR #71 input `891092b` is a different snapshot from the current `fe83e83e` dependency head. [Proposed dependency ADR](../adr/rust-conformance-dependencies.md) · [Earlier integration receipt](INTEGRATION.md)

## Dependency evidence

Cargo `1.97.0 (c980f4866 2026-06-30)` and rustc `1.97.0 (2d8144b78 2026-07-07)` ran on `x86_64-unknown-linux-gnu`. The lockfile has format 4, Git blob `84593e842fbcd9d6f1e2da825b95fe41bebcd133`, and SHA-256 `21d484d0e614d83cb9a3cc67a0ee80bdf34a78ee3823c9995d7fbf3b13791dd8`. It records 26 packages, including four workspace crates and 22 crates.io packages. Independent SHA-256 calculation matched the lock checksum for all 22 downloaded `.crate` archives. The normalized registries in Cargo metadata and the lockfile agreed at `registry+https://github.com/rust-lang/crates.io-index`. Each archive had top-level licence or notice files. This establishes the correspondence between fetched bytes and this lockfile. Package author identity, upstream source-to-package correspondence, advisory status, and legal compatibility require separate evidence. [Cargo.lock](../../rust/Cargo.lock)

### Exact registry packages

`Direct` marks the four versions written with `=` in the workspace members' manifests. Host features below come from `cargo tree` on Linux x86-64. An inactive package is present in the lock but absent from that host tree. Licence expressions come from the published package manifests as reported by `cargo metadata`.

| Registry package | Version | Direct | Host features | Published licence expression | Locked SHA-256 |
|---|---|---|---|---|---|
| `block-buffer` | `0.12.2` | | None | `MIT OR Apache-2.0` | `b0f73270c90b44a606fe795a9343b4dcdde2ba004e100a2657480afc6c70dfd7` |
| `cfg-if` | `1.0.5` | | None | `MIT OR Apache-2.0` | `4e7648175b45a9a48536d676f68d918270699102aa8dab5496df06904c914600` |
| `const-oid` | `0.10.3` | | None | `Apache-2.0 OR MIT` | `be95d4a884358a21a199689323c29e9256b4a1b315e22f183d155422041d3a9a` |
| `cpufeatures` | `0.3.2` | | None | `MIT OR Apache-2.0` | `792875f53bfca91efff5671af88fdc4e2522c9f2252002f23045316c3aaaba4f` |
| `crypto-common` | `0.2.2` | | None | `MIT OR Apache-2.0` | `ce6e4c961d6cd6c9a86db418387425e8bdeaf05b3c8bc1411e6dca4c252f1453` |
| `digest` | `0.11.3` | | `alloc`, `block-api`, `default`, `oid` | `MIT OR Apache-2.0` | `f1dd6dbb5841937940781866fa1281a1ff7bd3bf827091440879f9994983d5c2` |
| `hex` | `0.4.3` | Yes | `alloc`, `default`, `std` | `MIT OR Apache-2.0` | `7f24254aa9a54b5c858eaee2f5bccdb46aaf0e486a595ed5fd8f86ba55232a70` |
| `hybrid-array` | `0.4.16` | | None | `MIT OR Apache-2.0` | `bddab54b28b8a2c2c8b5c976a5a325b3f166910cf5b0f64f0a415e9317072a89` |
| `itoa` | `1.0.19` | | None | `MIT OR Apache-2.0` | `3bd1574e617a9a6c1f8f8181bd7e841e1f20e4277607ef28945765188d6284d4` |
| `libc` | `0.2.191` | Yes | `default`, `std` | `MIT OR Apache-2.0` | `65cd87c9a6d60536580b316ad985726104730a5151c99845f2490428ef91240a` |
| `memchr` | `2.8.4` | | `alloc`, `std` | `Unlicense OR MIT` | `4566d79b1fa17cb1520b5ec00f8d8865b2121b8e2e27a6ebbac504f45d86eb36` |
| `proc-macro2` | `1.0.107` | | Inactive | `MIT OR Apache-2.0` | `985e7ec9bb745e6ce6535b544d84d6cd6f7ad8bd711c398938ae983b91a766d9` |
| `quote` | `1.0.47` | | Inactive | `MIT OR Apache-2.0` | `1fbf4db142a473a8d80c26bbf18454ed458bf8d26c8219c331daecfdbd079001` |
| `serde` | `1.0.230` | | Inactive | `MIT OR Apache-2.0` | `8437a8b4601ee770ce0c773480d21c760ee62f8fd64acfa662c4ab70a984f7a9` |
| `serde_core` | `1.0.230` | | `std` | `MIT OR Apache-2.0` | `10d1b8f4d9b0d838d1d99669695e4f1624eee663c864b8082bf19e9ee97d9d28` |
| `serde_derive` | `1.0.230` | | Inactive | `MIT OR Apache-2.0` | `b0ae7ca74a3d1f19b1f0505dd53c9be96d8f4b54175516764124da7422cfb85e` |
| `serde_json` | `1.0.157` | Yes | `default`, `std` | `MIT OR Apache-2.0` | `debc07d7854b58dfc9e9b75c1ed833dbc8fa7e5a1458fc0c7e33d217567eb9cc` |
| `sha2` | `0.11.3` | Yes | `alloc`, `default`, `oid` | `MIT OR Apache-2.0` | `820083d430c52864bf834423fc988cbcf61685d6f9d22a765a64e3f6cfe3521c` |
| `syn` | `3.0.10` | | Inactive | `MIT OR Apache-2.0` | `4ae9ccbea3a7b0b09443036490c8f34a8b1b760fd345e5c0dae0aac718faea79` |
| `typenum` | `1.20.1` | | `const-generics` | `MIT OR Apache-2.0` | `b6f5e870be6c3b371b77fe0ee0bafb859fa4964b4404c27de1d380043c4dda20` |
| `unicode-ident` | `1.0.27` | | Inactive | `(MIT OR Apache-2.0) AND Unicode-3.0` | `a2c754d6c33795a1c324727428e5a7dedb5b06195f9890bdbcba760d3e246563` |
| `zmij` | `1.0.23` | | None | `MIT` | `29666d0abbfad1e3dc4dcf6144730dd3a3ab225bbbdac83319345b1b44ccfc1b` |

### Resolved edges and feature boundary

`quietvote-conformance` has normal edges to `hex`, `libc`, `serde_json`, `sha2`, and the local `quietvote-types` member. Its types dependency is exercised by the drift tests. `quietvote-crypto-mock-testonly` has normal edges to local `quietvote-crypto-api` and `sha2` regardless of whether its code feature is enabled. The API and types members have no dependencies. All four direct crate declarations use their dependency defaults with no explicit feature overrides. The only workspace feature switch is `test-only-mock`, off by default. Enabling all workspace features adds this mock feature and retains the same resolved host nodes. The host inverse tree for the mock displayed only the mock package, which Cargo also builds as a workspace root. [Workspace manifest](../../rust/Cargo.toml) · [Conformance manifest](../../rust/crates/quietvote-conformance/Cargo.toml) · [Mock manifest](../../rust/crates/quietvote-crypto-mock-testonly/Cargo.toml)

| Package with outgoing registry edges | Normal edges in the Linux x86-64 build | Additional edges in unfiltered resolution |
|---|---|---|
| `sha2` | `cfg-if`, `cpufeatures`, `digest` | The `cpufeatures` edge is conditional on `aarch64`, `x86_64`, or `x86`. |
| `cpufeatures` | None | `libc` on `aarch64` Android, Linux, or Apple targets, and on `loongarch64` Linux. |
| `digest` | `block-buffer`, `const-oid`, `crypto-common` | |
| `block-buffer`, `crypto-common` | Each uses `hybrid-array` | |
| `hybrid-array` | `typenum` | |
| `serde_json` | `itoa`, `memchr`, `serde_core`, `zmij` | `serde` under `cfg(any())`. |
| `serde_core` | None | `serde_derive` under `cfg(any())`. |
| `serde`, `serde_derive` | Inactive | `serde` uses `serde_core`. `serde_derive` uses `proc-macro2`, `quote`, and `syn`. |
| `proc-macro2`, `quote`, `syn` | Inactive | `proc-macro2` uses `unicode-ident`. `quote` uses `proc-macro2`. `syn` uses all three. |

The filtered host resolution has 20 nodes including four workspace crates. `cargo metadata --filter-platform` also reports feature `result` for `serde_core`. The host invocation of `cargo tree -e normal,build -f '{p} [{f}]'` and its inverted feature tree both show `serde_core` with `std`. The graph table uses the latter output for active features and the unfiltered resolution for lockfile-only edges. Active registry manifests declare custom build targets for `cpufeatures`, `libc`, `serde_core`, `serde_json`, and `zmij`. The local mock has its own build script. The package metadata and name/checksum review gives no independent assurance of those scripts or dependency internals.

## Boundary and contract findings

| Requirement or boundary | Finding and consequence | Evidence |
|---|---|---|
| Fixture digest integrity and filesystem assumptions | `parse_manifest` validates relative paths, uniqueness, and digest format before `verify` opens them. The CLI bounds manifest reads and `hash_bounded` checks type and length on the open file and caps the read. The caller supplies a trusted manifest and a static local root. An intermediate path can change between checks on a concurrently modified root. The parser handles fixture JSON and therefore cannot satisfy the SDK's signed-artifact QV-JSON requirements. | [Conformance library](../../rust/crates/quietvote-conformance/src/lib.rs), [CLI](../../rust/crates/quietvote-conformance/src/main.rs), [SDK layers](../sdk/SDK-LAYERS.md) |
| Mock isolation and unavailable operations | Provider traits have no implementation in `quietvote-crypto-api`. The mock exposes its module only with an explicit feature. The build script refuses that feature under Cargo's release profile category, and the source has an independent `debug_assertions` guard. Builds inheriting the dev profile and retaining debug assertions require operational isolation. Keeping the experimental module outside application dependencies is required. | [Provider API](../../rust/crates/quietvote-crypto-api/src/lib.rs), [Mock source](../../rust/crates/quietvote-crypto-mock-testonly/src/lib.rs), [Build guard](../../rust/crates/quietvote-crypto-mock-testonly/build.rs) |
| Verifier bundle envelope | The TS verifier file adapter accepts the four content fields and optional `board`, validates the supplied board, and rejects unknown top-level keys. Direct TS and Python core calls check required fields and receive explicit log evidence through options. Python CLI recognizes `board` and accepts additional top-level keys. Its `--board` takes precedence over inline JSON evidence, while `.qvb` refuses override. QV-09 §10 already describes the public `export.json?board=1` representation. The owner decision covers a shared file envelope, duplicate evidence sources, and how decoded-core callers handle extra fields. The caller-only content opt-out must preserve fail-closed handling of supplied evidence. | [TS file adapter](../../packages/verifier/src/bundle.ts), [TS core](../../packages/protocol/src/verify.ts), [Python adapter](../../verifier-py/qv_verifier/cli.py), [Python core](../../verifier-py/qv_verifier/election.py), [QV-09](../09-api-data-contracts.md) |
| QV-08 D1 and D5 layering | `protocol` imports `board` in `logcheck.ts` and declares that dependency. `board` declares `crypto` alone and exposes storage and archive code along with verification primitives. `check-deps` reports the declaration and import as the two existing D-97 ratchet entries. The independent graph reports the same single edge through two checks. Changing the layer order requires an owner decision and synchronized rule/graph updates. Verify-only exports and an explicitly bounded core dependency surface are separate acceptance work. | [QV-08](../08-architecture-deployment.md), [Graph documentation](../architecture/DEPENDENCY-RULES.md), [Protocol dependency](../../packages/protocol/package.json), [Board barrel](../../packages/board/src/index.ts) |
| QV-30 version axis and QV-16 suite | QV-30 describes `qv-proto/<n>` and stable immutability. QV-16, TS, Python, and the draft schema use `qv1-r255-sha2` as signed `proto`. QV-34 uses `qv1` in the candidate vectors. The public archive uses `qv-bundle/v1`, and HTTP uses `/api/v1`. A version-impact decision must record these axes, determine the stable-release history, and preserve unknown-suite rejection. This review introduces no version or alias. | [QV-30 §11](../30-engineering-standards.md#11-versioning-compatibility-protocol-version-policy), [QV-16](../16-crypto-protocol.md), [TS version validation](../../packages/protocol/src/manifest.ts), [Python version validation](../../verifier-py/qv_verifier/manifest.py), [Draft manifest schema](../../protocol/schemas/manifest.schema.json), [Candidate vector manifest](../../test-vectors/MANIFEST.json) |
| SDK error and report surfaces | The TS union has 50 `E_*` members and the Rust QV-34 excerpt fixture has 24 `ERR_*` names, with no identical strings. The draft bridge covers 16 TS codes. D-09/OD-03 remains an owner decision before specifying a cross-language protocol rejection type. D-93's nonfatal convenience-signature note and info finding are outside the named shared outcome checks. PY-01's approved flag decision intentionally leaves Python refusing trustee-mode spoils with a named error while TS retains its gated path. | [SDK error model](../sdk/SDK-ERROR-MODEL.md), [D-09](../../protocol/schemas/DISAGREEMENTS.md), [D-93](../decisions/DR-D-93.md), [D-95](../decisions/DR-D-95.md), [ADR-027 decision register](../plan/DECISIONS-2026-11-04.md) |

The application branch already documents no-log evidence and experimental boundaries. The Rust five-file subset checks against supplied hashes only. It does not run election vectors, produce a conformance report, verify manifest signatures or Merkle roots, or qualify a portable SDK level. Candidate and unsigned status remains visible. [SDK gates](../sdk/SDK-CONFORMANCE-GATES.md) · [Rust fixture provenance](../../rust/crates/quietvote-conformance/fixtures/NOTICE)

## Licensing and review gates

At the reviewed main commit, the README says no licence has been selected and `git ls-tree` finds no `LICENSE` file. PR #71 and PR #97 have the same `LICENSE` blob containing GNU AGPL v3, the same README declaring `AGPL-3.0-or-later`, and the same placeholder `docs/LICENSE-NOTE.md`. The TypeScript workspace package metadata contains `AGPL-3.0-or-later`. The Rust members have `publish = false` and no licence field. Published dependency expressions and notices were recorded without selecting a project licence or interpreting the terms of distribution. PR template dependency linkage is supplied by the proposed ADR. Approval, any future production allowlist and SBOM changes, legal review as applicable, and named reviewer and personal DCO gates remain open. [PR template](../../.github/PULL_REQUEST_TEMPLATE.md) · [Licence note](../LICENSE-NOTE.md) · [Integration receipt](INTEGRATION.md)

## Reproduction and coverage

Run these from `rust/` with Rust and Cargo 1.97.0. The initial metadata run fetched registry archives. The following graph commands succeeded offline using that cache.

```sh
cargo metadata --locked --format-version 1
cargo metadata --locked --offline --format-version 1 --filter-platform x86_64-unknown-linux-gnu
cargo metadata --locked --offline --format-version 1 --filter-platform x86_64-unknown-linux-gnu --all-features
cargo tree --locked --offline --target x86_64-unknown-linux-gnu --workspace -e normal,build -f '{p} [{f}]'
cargo tree --locked --offline --target x86_64-unknown-linux-gnu --workspace --all-features -e normal,build -i quietvote-crypto-mock-testonly
```

The registry archive match was repeated with Python standard-library `hashlib`, `json`, `tarfile`, and `tomllib`. `node scripts/check-deps.mjs` passed on the PR #97 starting tree with two known D-97 records and one pre-existing dynamic-import warning. `protocol/tools/dep-graph.mjs --root . --rules docs/architecture/dependency-rules.json` returned 1 for only those two observations and emitted the committed graph byte for byte. Cargo options were checked against the Cargo documentation via Context7. The connector served current documentation, and the commands were verified on the exact toolchain above.

## Review of the continuation

| Commit reviewed | Checked behavior | Independently repeated |
|---|---|---|
| Core `66ed560861960528de04550d6f629996a5d2fa96` | The report comparison retains the trusted content scope for 32 existing cases and checks the default no-tally and witnessed paths. It checks all registry keys and status values and compares result presence separately. The QV-34 test compares the documented excerpt and check IDs with the snapshots. The release mock script requires the specific build guard refusal and the locked graph checks normal edges across targets with all features. | The shared-fields comparison passed 34/34 and the live QV-34 registry test passed. The all-target mock graph showed only the mock root. The release check confirmed the intended refusal in all three feature-on configurations and a successful feature-off build. |
| CI `1dd8df2eac53b6b9af6723d98c71a908bee44d6f` | Each Rust digest run must exit successfully before output comparison. QV-34 triggers the Rust job, including for changes to data read by the registry test. The historical dependency graph uses its pinned snapshot. The schema job isolates wheel dependencies with exact versions and hashes. Its lock covers the named Linux CPython target. | Workflow coverage tests passed 11/11 and the SDK citation checker unit tests passed 33/33. Hosted runner behavior remains to be confirmed on the resulting head. |

This bounded native review used git history, repository source, Cargo commands, and checked package archives. The upstream workflow runners and their schema-enforced per-requirement refutations were unavailable here. This record covers the named boundaries and host graph. Upstream code review, advisory scanning, other host builds, production artefact SBOM certification, external security review, and release qualification remain outside this evidence.
