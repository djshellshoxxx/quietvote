# Owner decision records: index

Lane B3 (verifier differential, Issue #86; owner-decision register, Issue #88).
Base: PR #71 head 891092b (read-only tree). Not on main 0bce3a6.
No owner-gated item is resolved by these records. Each record ends with a yes/no question for the owner.
Executable fixtures: `protocol/differential/` (Python run; TypeScript NOT-EXECUTED, needs `npm ci`).

| Record | Issue | Item | Classification | Owner question (yes/no) |
|---|---|---|---|---|
| [DR-D-92](DR-D-92.md) | #86 | Failed manifest signature with matching anchor | OWNER-GATED | Confirm stop (option A, as QV-35-REQ-005 is written), withdrawing the D-92 "continue" recommendation? |
| [DR-D-93](DR-D-93.md) | #86 | Rules when published T differs from recovered T_o | OWNER-GATED | Confirm rules stay `not_run` after any decrypt failure (option A)? |
| [DR-D-94](DR-D-94.md) | #86 | Contents of `results` after failure | OWNER-GATED | Confirm results appear only when rules pass, with no `recomputed_results` until specified? |
| [DR-D-95](DR-D-95.md) | #86 | PY-01 zero-digest spoil, trustee mode not enabled | MIXED (named error done; ballot semantics gated) | Confirm a non-reveal spoil without `spoil_trustee_decrypt: true` is ALARM `E_SPOIL_MISMATCH`, code still spoiled? |
| [DR-D-96](DR-D-96.md) | #86 | PY-02 INCOMPLETE verdict | OWNER-GATED (confirmation; premise stale) | Confirm an absent tally yields INCOMPLETE (exit 3), closing D-96? |
| [DR-B1-08](DR-B1-08.md) | #86 | Manifest validation gaps (ADR-027 conditional) | MIXED (two time probes resolved) | Adopt TS numeric, witness and tie limits as normative for verifier-py where spec-sourced? |
| [DR-QV09-bucket](DR-QV09-bucket.md) | #88 | Shared anonymous bucket under `logging.ip=off` | OWNER-GATED | Withdraw the shared-bucket sentence (`docs/09:183`) and keep per-prefix keyed buckets (option B)? |
| [DR-export-derived](DR-export-derived.md) | #88 | Verification of server-derived export records | OWNER-GATED | Approve drafting the caller-selected verification profile for review, with the strict default unchanged? |
| [DR-invite-token-width](DR-invite-token-width.md) | #88 | 160-bit spec vs 128-bit implementation | OWNER-GATED | Require 160-bit tokens per QV-29-REQ-008, accepting reissue (yes), or amend to 128 bits (no)? |
| [DR-REQ-026-custody](DR-REQ-026-custody.md) | #88 | QV-18 REQ-026 durable checkpoint custody | OWNER-GATED | Approve drafting a reviewed custody decision for REQ-026, keeping it open until implemented? |
| [DR-B3-06-freshness](DR-B3-06-freshness.md) | #88 | Signed live-phase freshness; late/paused screens | MIXED (UX residual is a defect candidate) | Use the signed STH (QV-07-REQ-041 cadence) as the freshness source, with no new clock object? |
| [DR-B3-27-manifest-zone](DR-B3-27-manifest-zone.md) | #88 | Display time zone in signed suite-v1 manifest | OWNER-GATED | Keep the display zone out of the signed manifest (client-side only, UTC authority)? |
| [DR-governance-v1](DR-governance-v1.md) | #88 | Scope of "Governance v1" | OWNER-GATED | Confirm v1 means only the isolated GroupRules history in `docs/GOVERNANCE-CORE.md`, rest held? |

## Fixture status

| Fixture | Python (executed) | TypeScript |
|---|---|---|
| `D-92`, `D-93`, `D-94` | run; matches `expected.json` | NOT-EXECUTED (needs `npm ci`); source reading recorded |
| `D-95` | run (schema layer only) | NOT-EXECUTED |
| `D-96` | run (absent tally: INCOMPLETE; malformed tally: FAIL) | NOT-EXECUTED |
| `B1-08` | run (both time probes rejected) | NOT-EXECUTED |

Runner: `sh protocol/differential/run.sh` (runs `run.py` twice and compares outputs).

## Register items that are stale at head

The 2026-11 register (`docs/plan/OPEN-DECISIONS.md:175-179`) describes Python behaviour and spec text that PR #71 head no longer has:
- D-92: spec text at `docs/35-second-verifier.md:49` already stops on insufficient coordinator signatures. Both verifiers stop.
- D-93: same spec line makes rules `not_run` after any decrypt failure. Both verifiers do this.
- D-94: Python emits no `results` on failure (observed). TypeScript emits none (source).
- D-95: Python rejects `true` with `E_UNSUPPORTED`, not generic `E_SCHEMA`, and accepts `false` (observed; approved PY-01 option A).
- D-96: Python returns INCOMPLETE for an absent tally (observed). `docs/16-crypto-protocol.md:1157` and `docs/34-test-vectors-conformance.md:304-306` already say so.
- B1-08: Python rejects the two time probes (observed). `docs/plan/OPEN-DECISIONS.md` and the 2026-10-28 audit describe them as accepted.

Owners should not close D-92 to D-96 on the register text alone. Confirm against these records.
