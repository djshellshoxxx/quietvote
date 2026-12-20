# SDK contract (portable, draft)

Status: DRAFT for review. Experimental. QuietVote is not for real or binding elections. No production readiness is claimed anywhere in this set.
Licence: UNRESOLVED. This document selects no licence and adds no `license` field. PR #71 workspace manifests checked (`board`, `cli`, `crypto`) declare `AGPL-3.0-or-later` (`packages/crypto/package.json:6`); that is a fact about PR #71, not a decision for the SDK. See OD-01.
Citations are in-repo `path:line` and are checked by `protocol/tools/sdk-doc-check.mjs` (see `INDEX.md`).

Companion documents: `SDK-LAYERS.md` (architecture layers L0-L5, distinct from maturity levels L1-L8), `SDK-ERROR-MODEL.md`, `SDK-DETERMINISM.md`, `SDK-CONFORMANCE-GATES.md`. Current stack, evidence and limits: [integration receipt](../engineering/INTEGRATION.md). Proposed bundle/layering/version decisions: [owner packet](../decisions/DR-SDK-STACK-20261219.md).

## 1. What the contract is

- A set of named, language-neutral surfaces: layers L0 to L5 (`SDK-LAYERS.md`), error families and mapping (`SDK-ERROR-MODEL.md`), determinism rules (`SDK-DETERMINISM.md`), and gates (`SDK-CONFORMANCE-GATES.md`).
- Names are given in the form used by the PR #71 TypeScript source. Each SDK maps them to its own idioms. A name is part of the contract only when it has a status of EXISTS in at least one source. SPEC-ONLY names are proposals.
- The contract adds no protocol semantics. Where the sources disagree or are silent, this document records the gap and does not pick a side (section 4).
- The reference for behaviour is the selected #97-on-#71 TypeScript stack plus `docs/16-crypto-protocol.md` and `docs/34-test-vectors-conformance.md`; exact heads are in the pinned inventory. The Python verifier is a second implementation (`verifier-py/qv_verifier/__init__.py:3`: "skeleton, unaudited, NOT for real elections").

## 2. Compatibility and versioning

Protocol identifier:
- `PROTO_ID` = `qv1-r255-sha2` (`packages/protocol/src/types.ts:2`; the same string is a second constant at `packages/protocol/src/schema.ts:29`).
- Spec: suite version 1 (`docs/16-crypto-protocol.md:7`). Verifiers must reject unknown protocol identifiers (`docs/16-crypto-protocol.md:62`, QV-16-REQ-006).
- The TS check: `packages/protocol/src/ballot.ts:250` returns `E_VERSION` on a mismatch. Registry equivalent: `ERR_UNSUPPORTED_VERSION` (`protocol/schemas/data/error-codes.json:14`).

Vector set:
- `test-vectors/MANIFEST.json`: `protocol_version` "qv1" (line 2), `signature` "unsigned (release job signs)" (line 4), `merkle_root_sha256_rfc9162` `95dde89c16be987045e91b76ae568f6406f4a2ab5fe5a9bcd841330a10e00f3b` (line 5). The manifest lists 87 entries.
- Status: every set is `candidate` (`test-vectors/README.md:13`). The spec requires an independent implementation before `stable` (`docs/34-test-vectors-conformance.md:45`, QV-34-REQ-005).
- Historical B8 evidence: the Python runner reported `SUMMARY total=290 pass=290 fail=0 not_implemented=0`, and 84 file hashes matched the manifest (`SDK-CONFORMANCE-GATES.md`, G15). These are not new combined-head totals. The runner's 290 counts vector entries across election, mutation and canary files. The manifest lists 87 entries; `README.md`, `schema/check-ids.json` and `schema/error-codes.json` lie outside the supplied `v1/` root and account for the other three (`verifier-py/qv_verifier/runner.py:196-202`).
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
| L2 schema-valid | Records validate against the schemas | G12, G13 green; the 15 documented gaps closed or accepted by owner | Schemas integrated in this stack, still draft. Cross-check: 29 agree, 15 gaps (`protocol/schemas/DISAGREEMENTS.md:10`). No Rust record validation. Not reached by any SDK. |
| L3 vector-conformant | Exact match on the vector tree | An SDK adapter run (G16) over the full tree, exact comparison, profile P1 | Python reference: historical 290/290 candidate result (G15); not a new combined-head run or an SDK result. Not reached by any SDK. |
| L4 differential-verified | Two implementations agree on the fixtures | Complete G20 and G21 coverage for TS and Python | Current recorded differential repeats 13 cases identically; the separate 34-case shared-report check passes (G19/G21). Full feature/profile coverage remains partial. Not reached. |
| L5 cross-language reference | A second language reproduces the reference | A Rust or other SDK passing L3 and L4 | Python reference exists; Rust has only type tables, traits and a file-digest verifier, not an election verifier. Not reached. |
| L6 independently reviewed | External review recorded | A review record with scope and findings | None. Python says "unaudited" (`verifier-py/qv_verifier/__init__.py:3`); Rust remains experimental and unaudited (`rust/README.md:99`). Not reached. | <!-- claims-lint-ignore -->
| L7 qualified | Qualification against a stated use | Owner-defined qualification criteria | None. Owner decision required. Not reached. |
| L8 production-approved | Approved for production use | Owner approval after L6 and L7 | None. The project says it is not for real elections. Not reached. |

Conclusion: no SDK artifact reaches L2 or L3 today. The Rust crates reach at most L1, and only for the type tables. The Python reference reaches L3 against candidate vectors; that is a reference result, not an SDK level. Do not claim more.

## 4. Owner decisions and adopted defaults

Unresolved items remain OPEN; accepted defaults retain their recorded authority and do not need renewed approval. This document selects no new option. The owner records answers to the remaining questions.

| ID | Item | Evidence and what is open |
|---|---|---|
| BLOCKER | Rust SDK result types for protocol rejections | Unspecified until OD-03 and D-09 are decided. Rust `ErrorCode` has 24 `ERR_*` variants and zero `E_*` variants (`rust/crates/quietvote-types/src/lib.rs:87-114`; the b5 README now says so at `rust/README.md:48-53`). So no Rust protocol rejection can carry the TS-canonical code, and 34 TS codes have no Rust representation (`SDK-ERROR-MODEL.md` section 2). The `SdkError` shape (`SDK-ERROR-MODEL.md` section 4, item 1) is TS-only. |
| OD-01 | Licence | Main at 0bce3a6 says "No license has been selected" (main at commit 0bce3a6, README.md line 91). This tree says AGPL-3.0-or-later (`README.md:166-168`; `packages/crypto/package.json:6`). Both facts recorded; OD-01 is not resolved here. DCO retroactive attestation D-100 (`docs/plan/OPEN-DECISIONS.md:191`). No licence field added. |
| OD-02 | Crypto suite and reuse (DR-CRYPTO-001) | `docs/decisions/DR-CRYPTO-001.md:3`: PROPOSED, owner decision required, no suite selected. Gates L4 group, encryption and threshold traits. |
| OD-03 | Error-code registry completeness and family | `docs/34-test-vectors-conformance.md:337` ("excerpt"). TS 50 members, registry 24 names, no shared names. Bridge map covers 16 TS codes. D-09 open (`protocol/schemas/DISAGREEMENTS.md:131-144`). See `SDK-ERROR-MODEL.md` sections 1 to 2. |
| OD-04 | D-92 to D-96 (PY-01, PY-02 included) | QV-ADR-027 authorizes its recorded defaults; older blanket holds are superseded (`docs/plan/OPEN-DECISIONS.md:21-25`, `docs/decisions/INDEX.md:12-16`). No renewed approval is required for those defaults. D-95 ballot-level zero-digest policy stays held; PY-01 deliberately permits the TS flag while Python refuses the unsupported feature. Unspecified report ordering/error-family changes remain separate decisions. |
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

QV-30 approval requirements are in `docs/30-engineering-standards.md:181-183` and `docs/30-engineering-standards.md:266`: two approvals including a security reviewer for sensitive paths. The pinned inventory records no submitted approvals for #71 or #97; delegated engineering reviews do not satisfy these gates.
