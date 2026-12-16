# DR-governance-v1: scope of "Governance v1"

Issue: #88 (owner decision). Classification: **OWNER-GATED**. Scope is undefined; the owner must say which items are in v1.
Base: PR #71 head 891092b (read-only tree `pr71-ro`). Paths are PR #71 paths. Not on main.
No executable fixture for this scope question. The Python `governance verify` subcommand is a separate, isolated profile.

## 1. Current requirement (verbatim)
- `docs/audits/BRANCH_INVENTORY_20261211.md:75`: "**Governance v1 & held future cryptography:** `GroupRules` & ratification (`QV-02-REQ-002/005`, `QV-03-REQ-001..003/011`), proposal review/attachments (`QV-02-REQ-020..023`, `QV-29-REQ-011/012`), member key rotation/removal/amendments (`QV-02-REQ-014/016`, `QV-04-REQ-002/010..012`), challenges, remedies, arbiters & `FINAL` state (`QV-02-REQ-060/063`, `QV-03-REQ-010`, `QV-29-REQ-014`), full `V13` terminal control effects & `RESUME` ..., and held future crypto (...)."
- `docs/rfcs/governance-v1-contract.md:1-6` (status): "proposed contract, 2026-11-16 ... This document does not change suite-v1 acceptance, the label registry, current board types, or any signed election bytes." It also says the isolated signed GroupRules history slice is implemented under the "experimental core contract" (`docs/GOVERNANCE-CORE.md`).

## 2. Conflicting interpretations
- (A) "Governance v1" = the isolated signed GroupRules history only (`docs/GOVERNANCE-CORE.md`, Python `governance verify`), which is implemented and experimental.
- (B) "Governance v1" = the full list in `BRANCH_INVENTORY:75`: ratification, challenges, remedies, arbiters, FINAL state, RESUME, plus held future crypto. This is the held backlog.
- (C) Split into named sub-items, each with its own owner decision.

## 3. Existing behaviour
- Python: `verifier-py/qv_verifier/cli.py` `governance verify` subcommand: "verify pinned rule history; this is not an election verdict". Module `verifier-py/qv_verifier/governance.py` (not read in detail here).
- Spec: `docs/GOVERNANCE-CORE.md` exists at head (not read here **[UNVERIFIED]** content).
- TS: governance in `packages/protocol/src/` **[UNVERIFIED]** (not searched in this review).
- The rest of the list (remedies, arbiters, RESUME, challenges) is held by the register; the RFC is "proposed".

## 4. Security implications
- Remedies, arbiters and FINAL state decide who can change or end an election. Unratified rules must not govern a live election. Scope must be explicit before any of it ships.

## 5. Privacy implications
- Challenge and membership records may reveal participants. Not analysed here **[UNVERIFIED]**.

## 6. Compatibility implications
- Governed elections change what a manifest and log mean. Any v1 that changes signed election bytes breaks suite-v1 (the RFC states it does not).

## 7. Options
- **A.** Governance v1 = isolated GroupRules history only; everything else held.
- **B.** Governance v1 = the full BRANCH_INVENTORY list (large change, mixes crypto).
- **C.** Split into named sub-items, each with an owner decision (recommended).

## 8. Recommended option and why
**C**: split "Governance v1" into named sub-items, each with its own decision. The BRANCH_INVENTORY list mixes governance semantics, held cryptography and rules that change signed election bytes, so one yes/no cannot cover it. Until each sub-item is decided, the only item in scope is the isolated GroupRules history (option A's content), which the owner should confirm as part of C.

## 9. Required owner decision
Do you approve option C, splitting "Governance v1" into named sub-items decided one at a time? (yes/no)

## 10. Independent work that may proceed meanwhile
- Read `docs/GOVERNANCE-CORE.md` and `verifier-py/qv_verifier/governance.py` and record their scope against option A (not done here).

## 11. Classification
OWNER-GATED.

## 12. [UNVERIFIED] markers
- [UNVERIFIED] Contents of `docs/GOVERNANCE-CORE.md` and `governance.py`.
- [UNVERIFIED] TS governance presence in `packages/protocol/src/`.
- [UNVERIFIED] Whether `docs/rfcs/governance-v1-contract.md` line 1-6 text is complete (read as far as shown in grep output).
