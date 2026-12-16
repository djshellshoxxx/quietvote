# Owner decision records: index

Lane B3 (verifier differential, Issue #86; owner-decision register, Issue #88).
Base: PR #71 head 891092b (read-only tree). Not on main 0bce3a6.
Approval sources re-read for this revision: `docs/decision-log.md:334-342` (QV-ADR-027, Accepted 2026-11-04) and `docs/plan/DECISIONS-2026-11-04.md` section A (lines 9-146).
Executable fixtures: `protocol/differential/` (both verifiers executed; TypeScript from the npm-installed build at `wt/a1-build`, head 891092b).

## Records

| Record | Issue | Item | Classification | Owner question (yes/no) |
|---|---|---|---|---|
| [DR-D-92](DR-D-92.md) | #86 | Failed manifest signature, anchor matches | APPROVED (QV-ADR-027, DIFF-manifest-signature-removed = A stop) | None (approved) |
| [DR-D-93](DR-D-93.md) | #86 | Rules when published T differs from recovered T_o | APPROVED (QV-ADR-027, DIFF-count-altered = A); DEFECT-CANDIDATE for report shape (`E_SIG` info vs note) | None (approved). Report-shape alignment is not an owner decision (spec: convenience signature is non-authoritative, `docs/16-crypto-protocol.md:769`) |
| [DR-D-94](DR-D-94.md) | #86 | Contents of `results` after failure | APPROVED (QV-ADR-027, DIFF-result-flipped = A) | None (approved) |
| [DR-D-95](DR-D-95.md) | #86 | PY-01 spoil_trustee_decrypt flag; zero-digest spoils | MIXED: flag refusal APPROVED (PY-01 A) with TS parity DEFECT-CANDIDATE; ballot-level alarm OWNER-GATED | Do you approve option (A) for ballot-level zero-digest spoils (ALARM `E_SPOIL_MISMATCH`, code still counted as spoiled) in manifests without `spoil_trustee_decrypt: true`? |
| [DR-D-96](DR-D-96.md) | #86 | PY-02 INCOMPLETE verdict | APPROVED (QV-ADR-027, PY-02 = A); residual: no-tally vector | None (approved) |
| [DR-B1-08](DR-B1-08.md) | #86 | Manifest validation vs reference (ADR-027 conditional) | MIXED: time/calendar probes resolved; spec-derived limits APPROVED (B1-08-open A where spec-derived); non-spec limits OWNER-GATED | Do you accept the TS manifest limits that have no written spec source (numeric bounds, witness rules, tie restrictions) as normative for verifier-py? |
| [DR-QV09-bucket](DR-QV09-bucket.md) | #88 | Shared anonymous bucket under `logging.ip=off` | OWNER-GATED | Do you choose option B (per-prefix keyed in-memory buckets in all logging modes)? |
| [DR-export-derived](DR-export-derived.md) | #88 | Verification of server-derived export records | OWNER-GATED | Do you approve drafting the caller-selected export-derived verification profile for review? |
| [DR-invite-token-width](DR-invite-token-width.md) | #88 | 160-bit spec vs 128-bit implementation | OWNER-GATED | Do you require 160-bit (20-byte) invitation tokens per QV-29-REQ-008, accepting reissue of outstanding invitations? |
| [DR-REQ-026-custody](DR-REQ-026-custody.md) | #88 | QV-18 REQ-026 durable checkpoint custody | OWNER-GATED (gap, not defect) | Do you approve drafting a reviewed durable-checkpoint custody decision for QV-18 REQ-026? |
| [DR-B3-06-freshness](DR-B3-06-freshness.md) | #88 | Signed live-phase freshness; late/paused screens | MIXED: UX residual DEFECT-CANDIDATE; freshness OWNER-GATED | Do you approve using the signed STH (QV-07-REQ-041, 60 s cadence) as the freshness source for voter-facing phase gating? |
| [DR-B3-27-manifest-zone](DR-B3-27-manifest-zone.md) | #88 | Display time zone in signed suite-v1 manifest | OWNER-GATED | Do you accept that the display time zone stays out of the signed suite-v1 manifest? |
| [DR-governance-v1](DR-governance-v1.md) | #88 | Scope of "Governance v1" | OWNER-GATED (recommendation C) | Do you approve option C, splitting "Governance v1" into named sub-items decided one at a time? |

## B1-05 (bidi, U+061C): stale-register row, no separate record
Approved by QV-ADR-027 (`docs/plan/DECISIONS-2026-11-04.md:114-120`, B1-05, option A "Exclude U+061C; Py drops U+061C"). Implemented on both sides at head:
- TS: `packages/protocol/src/manifest.ts:10` regex excludes U+061C. Observed: title with U+061C accepted.
- Python: `verifier-py/qv_verifier/manifest.py:29-31` excludes U+061C. Observed: title with U+061C accepted.
- Both reject U+202E (observed: Python `E_MANIFEST`, TS `E_MANIFEST`).
Register claim of a TS/Python difference is stale. Fixture: `protocol/differential/B1-05/`.

## Fixture status (observed, this worktree, head 891092b)

| Fixture | Case | Python | TypeScript |
|---|---|---|---|
| D-92 | election-verify | exit 1 FAIL `E_MANIFEST_SIG`; 12 later `not_run` | exit 1 FAIL `E_MANIFEST_SIG`; V2-V14 `not_run` |
| D-93 | election-verify | exit 1 FAIL `E_DLOG_RANGE`; rules `not_run`; note on convenience sig | exit 1 FAIL `E_DLOG_RANGE`; rules `not_run`; plus info `E_SIG` (cls I, seq 27) |
| D-94 | election-verify | exit 1 FAIL `E_RESULT`; no `results` | exit 1 FAIL `E_RESULT`; no `results`; plus info `E_SIG` |
| D-95 | schema-flag-false | accepted | accepted |
| D-95 | schema-flag-true | rejected `E_UNSUPPORTED` | **accepted** (divergence) |
| D-95 | verify-flag-false / -true | exit 1 FAIL `E_MANIFEST_HASH` (body edited, not re-signed) | exit 1 FAIL `E_MANIFEST_HASH` |
| D-96 | verify-no-tally | exit 3 INCOMPLETE | exit 3 INCOMPLETE |
| D-96 | verify-unknown-field-tally | exit 1 FAIL `E_SCHEMA` | exit 1 FAIL `E_SCHEMA` |
| B1-05 | title U+061C / U+202E | accepted / rejected `E_MANIFEST` | accepted / rejected `E_MANIFEST` |
| B1-08 | created-after-open / feb30 | rejected `E_MANIFEST` (both) | rejected `E_MANIFEST` (both) |

Runner: `sh protocol/differential/run.sh` (both verifiers, each pass under the heavy lock; outputs compared byte-for-byte).

## Register items that are stale at head (approved by QV-ADR-027 unless marked)

| Register entry | Register premise | Observed at head | Approval |
|---|---|---|---|
| `docs/plan/OPEN-DECISIONS.md:175` (D-92) | Python continues after a bad manifest signature | Both stop | DIFF-manifest-signature-removed, A (approved) |
| `docs/plan/OPEN-DECISIONS.md:176` (D-93) | Python rules `pass` on altered counts | Both `not_run` | DIFF-count-altered, A (approved) |
| `docs/plan/OPEN-DECISIONS.md:177` (D-94) | Python emits its own evaluation | Both emit no results | DIFF-result-flipped, A (approved) |
| `docs/plan/OPEN-DECISIONS.md:178` (D-95) | Python rejects every flagged manifest with generic `E_SCHEMA` | Python: `false` accepted, `true` `E_UNSUPPORTED` | PY-01, A (approved); TS parity open (DR-D-95) |
| `docs/plan/OPEN-DECISIONS.md:179` (D-96) | Python FAIL on absent tally | Python and TS INCOMPLETE | PY-02, A (approved); spec already says so (`docs/16-crypto-protocol.md:1157`) |
| `docs/plan/DECISIONS-2026-11-04.md:114-120` (B1-05) | TS and Python differ on U+061C | Both accept U+061C, both reject U+202E | B1-05, A (approved) |
| `docs/audit/2026-10-28/B1-quietvote-crypto-protocol.md:56` and `:194` (B1-08 time probes) | Python accepts created-after-open and impossible dates | Both reject both probes | B1-08 (partly approved; probes already fixed) |

Note: `docs/plan/OPEN-DECISIONS.md` has no B1-08 entry. The B1-08 register text is `docs/plan/DECISIONS-2026-11-04.md:130-137` (B1-08-open). Original finding: `docs/audit/2026-10-28/B1-quietvote-crypto-protocol.md:56` (table row) and `:194` (section).

Owners should not close D-92..D-96 or B1-05 on the register text alone. QV-ADR-027 approves the recommended defaults (A) for these items; the observed behaviour above is the implementation state, and the residual work is listed in each record.

## Out of #86 scope, noted by reviewer
These were named by the reviewer and are not in #86. No records are written and no recommendation is given.
- B1-02: verifier-py non-ballot record anomalies are fatal, where TS treats them as class L (`docs/plan/DECISIONS-2026-11-04.md:105`).
- B1-07: honest-election verdict disagreements between TS and Python from open errata (`docs/plan/DECISIONS-2026-11-04.md:122`).
- N-17: second-verifier errata QV-ERR-PY-001..015 need QV-16 owner resolution (`docs/plan/DECISIONS-2026-11-04.md:76`).
- P10: duplicate election-open/close markers are class L, first wins (`docs/plan/DECISIONS-2026-11-04.md:85`).
- TSV-04: a board-layer throw can leave PASS reachable in the verifier (`docs/plan/DECISIONS-2026-11-04.md:21`).
- D-98: small-roll rule, where and at what threshold (`docs/plan/OPEN-DECISIONS.md:189`).
