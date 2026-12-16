# SDK contract (portable, draft)

Status: DRAFT for review. Experimental. QuietVote is not for real or binding elections. No production readiness is claimed anywhere in this set.
Licence: UNRESOLVED. This document selects no licence and adds no `license` field. PR #71 workspace manifests checked (`board`, `cli`, `crypto`) declare `AGPL-3.0-or-later` (`packages/crypto/package.json:6`); that is a fact about PR #71, not a decision for the SDK. See OD-01.
Citations are in-repo `path:line` and are checked by `protocol/tools/sdk-doc-check.mjs` (see `INDEX.md`).

Companion documents: `SDK-LAYERS.md` (L0-L5 names and status), `SDK-ERROR-MODEL.md`, `SDK-DETERMINISM.md`, `SDK-CONFORMANCE-GATES.md`.

## 1. What the contract is

- A set of named, language-neutral surfaces: layers L0 to L5 (`SDK-LAYERS.md`), error families and mapping (`SDK-ERROR-MODEL.md`), determinism rules (`SDK-DETERMINISM.md`), and gates (`SDK-CONFORMANCE-GATES.md`).
- Names are given in the form used by the PR #71 TypeScript source. Each SDK maps them to its own idioms. A name is part of the contract only when it has a status of EXISTS in at least one source. SPEC-ONLY names are proposals.
- The contract adds no protocol semantics. Where the sources disagree or are silent, this document records the gap and does not pick a side (section 4).
- The reference for behaviour is the PR #71 TypeScript code plus `docs/16-crypto-protocol.md` and `docs/34-test-vectors-conformance.md`. The Python verifier is a second implementation (`verifier-py/qv_verifier/__init__.py:3`: "skeleton, unaudited, NOT for real elections").

## 2. Compatibility and versioning

Protocol identifier:
- `PROTO_ID` = `qv1-r255-sha2` (`packages/protocol/src/types.ts:2`; the same string is a second constant at `packages/protocol/src/schema.ts:29`).
- Spec: suite version 1 (`docs/16-crypto-protocol.md:7`). Verifiers must reject unknown protocol identifiers (`docs/16-crypto-protocol.md:62`, QV-16-REQ-006).
- The TS check: `packages/protocol/src/ballot.ts:250` returns `E_VERSION` on a mismatch. Registry equivalent: `ERR_UNSUPPORTED_VERSION` (`protocol/schemas/data/error-codes.json:14`).

Vector set:
- `test-vectors/MANIFEST.json`: `protocol_version` "qv1" (line 2), `signature` "unsigned (release job signs)" (line 4), `merkle_root_sha256_rfc9162` `95dde89c16be987045e91b76ae568f6406f4a2ab5fe5a9bcd841330a10e00f3b` (line 5). The manifest lists 87 entries.
- Status: every set is `candidate` (`test-vectors/README.md:13`). The spec requires an independent implementation before `stable` (`docs/34-test-vectors-conformance.md:45`, QV-34-REQ-005).
- Measured this task: the Python runner reports `SUMMARY total=290 pass=290 fail=0 not_implemented=0`, and 84 file hashes match the manifest (evidence in `SDK-CONFORMANCE-GATES.md`, G15). The 290 figure in the project brief is therefore reproduced. The runner's 290 counts vector entries across election, mutation and canary files. Inside `vectors[]` there are 258 entries, with no duplicate `id`. The manifest lists 87 entries and the runner hashes 84; the 3-entry difference is [UNVERIFIED].
- "Frozen" does not describe the set. The SDK must cite the set as `candidate` and the vector-tree root above.

Schema versions:
- JSON Schema files were added by the B2a lane; they are not in PR #71 or main@0bce3a6. In this tree they are at `protocol/schemas/`. Their state is `draft` (`protocol/schemas/GAPS.md:9`). No schema version is frozen.

SDK versions:
- Each SDK releases with its own version. It must declare: the `PROTO_ID` it implements, the vector-tree root it was run against, and the profile it claims. Profiles P0 to P4 are defined at `docs/34-test-vectors-conformance.md:386-392`; a claim must name the profile and root (`docs/34-test-vectors-conformance.md:396`, section 10.1).
- Rust crates are `publish = false` with exact dependency pins (`rust/Cargo.toml:7`; `rust/README.md` dependency table).

Deprecation:
- No deprecation rule exists in any source read. PROPOSED, not adopted: registry codes and check ids are append-only; a rename is a breaking change; removal requires a new `PROTO_ID`. Recorded as OD-13.

## 3. Maturity levels

The levels L1 to L8 come from the project brief for this task. No file in the repository defines them [UNVERIFIED as a project-wide definition]. Evidence per level is listed for the SDK as it exists today.

| Level | Meaning (brief) | Evidence needed next | Evidence today |
|---|---|---|---|
| L1 spec-consistent | Each surface cites the spec | Citation review of every surface in `SDK-LAYERS.md` | Rust enums drift-checked against the copied registry (`SDK-CONFORMANCE-GATES.md` G6 to G8). Partial. |
| L2 schema-valid | Records validate against the schemas | G12, G13 green; the 15 documented gaps closed or accepted by owner | Schemas only on `b2a`. Cross-check: 29 agree, 15 gaps (`protocol/schemas/DISAGREEMENTS.md:10`). No Rust record validation. Not reached by any SDK. |
| L3 vector-conformant | Exact match on the vector tree | An SDK adapter run (G16) over the full tree, exact comparison, profile P1 | Python reference: 290/290 on candidate vectors (G15, run this task). No SDK. Not reached by any SDK. |
| L4 differential-verified | Two implementations agree on the fixtures | G20 and G21 executed for TS and Python | B3 differential: Python run twice identical (G19). TS side executed since 2026-12 review round 2 (`protocol/differential/README.md:24`). Not reached. |
| L5 cross-language reference | A second language reproduces the reference | A Rust or other SDK passing L3 and L4 | Python skeleton exists; Rust has no verifier. Not reached. |
| L6 independently reviewed | External review recorded | A review record with scope and findings | None. Python says "unaudited" (`verifier-py/qv_verifier/__init__.py:3`); Rust says "Not audited" (`rust/README.md:94`). Not reached. | <!-- claims-lint-ignore -->
| L7 qualified | Qualification against a stated use | Owner-defined qualification criteria | None. Owner decision required. Not reached. |
| L8 production-approved | Approved for production use | Owner approval after L6 and L7 | None. The project says it is not for real elections. Not reached. |

Conclusion: no SDK artifact reaches L2 or L3 today. The Rust crates reach at most L1, and only for the type tables. The Python reference reaches L3 against candidate vectors; that is a reference result, not an SDK level. Do not claim more.

## 4. Open owner decisions (OPEN, not resolved here)

Each item is OPEN. This document does not choose an option. Where a branch shows a status, the status and its commit are given. The owner records the answer.

| ID | Item | Evidence and what is open |
|---|---|---|
| BLOCKER | Rust SDK result types for protocol rejections | Unspecified until OD-03 and D-09 are decided. Rust `ErrorCode` has 24 `ERR_*` variants and zero `E_*` variants (`rust/crates/quietvote-types/src/lib.rs:87-114`; the b5 README now says so at `rust/README.md:48-53`). So no Rust protocol rejection can carry the TS-canonical code, and 34 TS codes have no Rust representation (`SDK-ERROR-MODEL.md` section 2). The `SdkError` shape (`SDK-ERROR-MODEL.md` section 4, item 1) is TS-only. |
| OD-01 | Licence | Main at 0bce3a6 says "No license has been selected" (main at commit 0bce3a6, README.md line 91). This tree says AGPL-3.0-or-later (`README.md:164-166`; `packages/crypto/package.json:6`). Both facts recorded; OD-01 is not resolved here. DCO retroactive attestation D-100 (`docs/plan/OPEN-DECISIONS.md:191`). No licence field added. |
| OD-02 | Crypto suite and reuse (DR-CRYPTO-001) | `docs/decisions/DR-CRYPTO-001.md:3`: PROPOSED, owner decision required, no suite selected. Gates L4 group, encryption and threshold traits. |
| OD-03 | Error-code registry completeness and family | `docs/34-test-vectors-conformance.md:337` ("excerpt"). TS 50 members, registry 24 names, no shared names. Bridge map covers 16 TS codes. D-09 open (`protocol/schemas/DISAGREEMENTS.md:131-144`). See `SDK-ERROR-MODEL.md` sections 1 to 2. |
| OD-04 | D-92 to D-96 (PY-01, PY-02 included) | Status changed between two commits of `b3`. At `0e09cbb` the index said OWNER-GATED. At `55984fc` it says APPROVED (QV-ADR-027) (`docs/decisions/INDEX.md:12`, `docs/decisions/INDEX.md:15-16`, `docs/decisions/INDEX.md:50`, `docs/decisions/INDEX.md:64`). The register is stale (`docs/plan/OPEN-DECISIONS.md:175-179`). QV-ADR-027 authority is contested (`docs/plan/CONSOLIDATION-MATRIX-20261111.md:60`). Owner must confirm. |
| OD-05 | B1-08 manifest validation gaps | `docs/decisions/INDEX.md:17`; register `docs/plan/DECISIONS-2026-11-04.md:130-137`. Numeric, witness and tie limits not probed. Relates to the 15 schema gaps. |
| OD-06 | Logging bucket under `logging.ip=off` (QV-09) | `docs/decisions/INDEX.md:18`. OWNER-GATED. Not an SDK surface today; recorded for completeness. |
| OD-07 | Export-derived records (QV-09/QV-29 area) | `docs/decisions/INDEX.md:19`. OWNER-GATED. |
| OD-08 | Invite-token width | `docs/decisions/INDEX.md:20`: spec 160-bit, implementation 128-bit. OWNER-GATED. |
| OD-09 | QV-18 REQ-026 durable checkpoint custody | `docs/decisions/INDEX.md:21`. OWNER-GATED. Affects L3 log checks (`packages/protocol/src/logcheck.ts:237`). |
| OD-10 | B3-06 freshness; B3-27 manifest display zone; Governance v1 | `docs/decisions/INDEX.md:22-24`. OWNER-GATED. B3-27 would change what the signed manifest contains. |
| OD-11 | CLI exit code 3 has three meanings | `verifier-py/qv_verifier/cli.py:64` (governance INCOMPLETE), `verifier-py/qv_verifier/cli.py:90` (NOT-IMPLEMENTED), `verifier-py/qv_verifier/cli.py:95` (verdict INCOMPLETE). Contract question: which meaning the SDK CLI keeps. |
| OD-12 | Finding order and verifier output versioning | `docs/34-test-vectors-conformance.md:408` (details not compared). No ordering rule found. Ask owner whether output identity is versioned and whether finding order is part of it. |
| OD-13 | Deprecation and append-only rule for codes and check ids | Proposed in section 2. No source. |
| OD-14 | Maturity level definitions L1 to L8 | Brief-defined, not in repository. Owner to ratify or replace. |
| OD-15 | base64url rule | Used only in Python (`verifier-py/qv_verifier/logwire.py:60`, `verifier-py/qv_verifier/archive.py:24`). Not in `docs/16-crypto-protocol.md`. TS core has none. |
| OD-16 | Hand-written Python primitives | `verifier-py/qv_verifier/ed25519.py:1-12`, `verifier-py/qv_verifier/ristretto.py:1-3`, `verifier-py/qv_verifier/aead.py:1-4`. Conformance use only under the no-custom-crypto rule. Owner to confirm they never become SDK providers. |
| OD-17 | Vector set status (`candidate` to `stable`) | `docs/34-test-vectors-conformance.md:45` (QV-34-REQ-005); `test-vectors/README.md:13`. |
| OD-18 | String length unit (UTF-16 code units vs code points) | `protocol/schemas/DISAGREEMENTS.md:91-97` (D-05). Spec silent. |
| OD-19 | Schema draft state (`x-qv-status: draft`) | `protocol/schemas/GAPS.md:9`. Schemas are not frozen. |

Items the brief lists that this run did not locate in the repository: QV-30 approvals [UNVERIFIED location]. They are not resolved here.
