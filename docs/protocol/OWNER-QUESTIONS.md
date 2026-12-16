# Owner-gated questions (B1-SPEC-RECONCILE)

Status: **questions for the project owner, not decisions.** Nothing here is answered or assumed. Each item lists the exact citations. Items are deduplicated: one question appears once even when several reports raise it.

Citation prefixes: `main:` = `origin/main` 0bce3a6 `docs/`; `pr71:` = PR #71 commit `891092bf3f4d3443f6e97ef4cdfe022d3211876c` `docs/`; `DL` = `pr71:docs/decision-log.md`; `roadmap` = PR #96 `docs/future/CRYPTOGRAPHIC-ROADMAP.md`. Section refs point to `docs/protocol/RECONCILIATION-REPORT.md`.

Scope rule: an item is owner-gated when it changes a product, privacy, licence, governance or protocol claim, or chooses between options the specs leave open. Items that need an external reviewer rather than the owner are listed at the end and not counted here.

---

## Licence and legal

### OQ-01 Licence for code and docs
- Main says no licence is selected and no reuse is granted: `main:README.md:91`.
- PR #71 records AGPL-3.0-or-later for code and CC BY-SA 4.0 for docs as provisional: `DL:80` (QV-ADR-011); `pr71:docs/LICENSE-NOTE.md:20` says the owner approves the final wording.
- Decision needed: which licence applies, or whether none is granted yet.
- Reconcile section: (a) C-08.

### OQ-08 Legal scope of use
- Not for statutory union, co-op, corporate or government elections; model-bylaw guidance: `DL:229` (QV-ADR-P-R03-4, proposed).
- Decision needed: adopt the scope statement, and whether it must appear in the signed manifest.

## Eligibility and cryptography

### OQ-02 Phase 3 eligibility construction and cryptographic suite
- Semaphore-style Groth16 candidate: `pr71:docs/04-identity-eligibility.md:220`; ADR-005 Phase 3 "Semaphore-style": `DL:62`.
- Linkable ring signature, SNARK only if needed: `DL:109` (P04-4).
- Ristretto255 one-out-of-many with a DLEQ nullifier, "not Semaphore/Groth16", gated on a funded review: `DL:216` (P-R01-3).
- Decision needed: which construction is the Phase 3 candidate, and whether to fund the review that gates it. The QV-ADR-004 review trigger applies (`DL:59`).
- Reconcile section: (a) C-10.

### OQ-07 Eligibility model of record
- Registrar confirms the eligible set: `main:docs/15-cryptography-and-technical-design.md:20`; registrar confirms membership and registers commitments: `main:docs/17-portable-membership-credentials.md:28`.
- Phase 1 roll of voter keys in the signed manifest; Phase 3 registrar-free: `DL:62`; `pr71:docs/04-identity-eligibility.md:17`.
- Decision needed: which model is the design of record, and whether main drafts 15 and 17 are superseded.
- Reconcile section: (a) C-07.

### OQ-06 Public claim wording for "anonymous" eligibility
- Non-claim: no anonymity of participation in Phase 1, no coercion resistance, no network-observer protection: `DL:70–71` (QV-ADR-008).
- Roadmap QV-F02 asks for "anonymous eligibility" with scoped nullifiers: `roadmap` QV-F02.
- Decision needed: the claim the product may make, and in which phase. The roadmap itself says "do not claim coercion resistance or anonymity from network observers".
- Reconcile section: (f) QV-F02.

### OQ-03 Spoiled-ballot reveal default and trustee decryption of spoiled ballots
- REQ-025 "randomness-reveal … is mandatory" but priority Should: `pr71:docs/16-crypto-protocol.md:81`.
- Trustee decryption of spoiled ballots is optional and off in suite v1 unless the manifest enables it: `pr71:docs/16-crypto-protocol.md:649`; ADR-020 item 4 (`DL:288`); P-R01-5 says trustees never decrypt spoiled ballots (`DL:218`).
- Public test-ballot message: `pr71:docs/10-user-experience.md:373`.
- Open owner items on the same point: PY-01 / D-88 "is trustee-decryption spoil mode in suite v1?" (`pr71:docs/plan/DECISIONS-2026-11-04.md:138`); D-95 (`pr71:docs/plan/OPEN-DECISIONS.md:178`).
- Decision needed: (1) whether the public variant may publish the selections, and under what opt-in; (2) whether trustee spoil decryption is in suite v1.
- Reconcile section: (a) C-11, C-12; (c) and (d).

### OQ-05 Weights: public or private (Phase 2)
- Weights are public integers committed in the roll; unlinkable tokens need one class per weight: `pr71:docs/20-voting-methods.md:179`, `:181`.
- Roadmap QV-F03: "prove authorized weight … without exposing private weights".
- Decision needed: whether weights are public (as the spec says) or private (as the roadmap assumes). The answer changes the tally and the token design.
- Reconcile section: (f) QV-F03.

### OQ-04 Trustee replacement and lost-trustee recovery in v1
- No trustee replacement or resharing after `election_open` in v1: `DL:164` (QV-ADR-P17-2).
- Roadmap QV-F05 asks for lost-trustee and abort recovery: `roadmap` QV-F05.
- Decision needed: whether recovery is in scope for v1 (reopening P17-2) or deferred.
- Reconcile section: (f) QV-F05.

## Protocol and verifier semantics

### OQ-09 Invitation token width
- Older 160-bit issuance task conflicts with the adopted 16-byte hashed-invite contract: `pr71:docs/audits/UNFINISHED_WORK.md:119`; the width RFC is unadopted: `pr71:docs/audits/CONTINUATION_R26_20261127.md:154`.
- Adopted registration contract: `DL` QV-ADR-028 (owner-accepted 2026-11-04). Token width is still discussed.
- Decision needed: confirm 16 bytes (or set another width) and retire the older task.

### OQ-10 Export-derived records and server-export compatibility
- Final server-export compatibility for strict snapshot verification: `pr71:docs/audits/UNFINISHED_WORK.md:120`.
- Proposed derived-record contract (unadopted): `pr71:docs/audits/CONTINUATION_R25_20261127.md:108`.
- Decision needed: adopt or reject the derived-record contract and the export compatibility rule.

### OQ-11 PAUSED phase: authority and freshness (B3-06)
- Should the web derive PAUSED from signed control entries, and what authority and freshness rule applies (who may pause, and what if the operator withholds a newer resume): `pr71:docs/plan/DECISIONS-2026-11-04.md:319–322`.
- A stale phase is possible unless an STH-freshness bound applies: `pr71:docs/07-threat-model-security.md:567` (QV-07-REQ-041, 60 s STH).
- Decision needed: the authority rule and the freshness bound.
- Reconcile section: (e) E-2.

### OQ-12 Client checkpoint custody (QV-18-REQ-026)
- Clients persist the latest checkpoint per origin and demand a consistency proof on each visit: `pr71:docs/18-bulletin-board-transparency.md:91`.
- Open work on durable checkpoint custody and native private-file providers: `pr71:docs/audits/CONTINUATION_R15_20261120.md:5`.
- Decision needed: where the checkpoint is stored (browser, CLI, or both) and who may clear it. This is a custody policy, not a code fix.

### OQ-13 Manifest validation bounds, witness policy and tie restrictions (B1-08-open)
- Normative numeric bounds, witness schema and quorum rules, tie restrictions per method (SG10/12, QV-ERR-PY-014): `pr71:docs/plan/DECISIONS-2026-11-04.md:130–133`.
- Options: adopt the TS limits as normative (Py matches), or other limits.
- Decision needed: the bounds and the tie rule for each method.

### OQ-14 Verifier report semantics (D-92 to D-94)
- D-92: does a failed coordinator manifest signature stop the pipeline when the anchor matches: `pr71:docs/plan/OPEN-DECISIONS.md:175`.
- D-93: does `chk.result.rules` run when only a published `T` differs from the recovered `T_o`: `pr71:docs/plan/OPEN-DECISIONS.md:176`.
- D-94: what does the report's `results` member contain after a failure: `pr71:docs/plan/OPEN-DECISIONS.md:177`.
- Decision needed: the report semantics for each case. The TS and Python verifiers currently differ.

### OQ-15 Verdict vocabulary: INCOMPLETE (PY-02, D-96)
- Is INCOMPLETE part of the QV-16 and QV-34 conformance surface: `pr71:docs/plan/DECISIONS-2026-11-04.md:31–33`; D-96: `pr71:docs/plan/OPEN-DECISIONS.md:179` (QV-16 App. C says "PASS or FAIL").
- Decision needed: add INCOMPLETE to the verdict enum, or restrict to PASS and FAIL.

### OQ-16 Consolidation item B3-27 (web library code without a UI call site)
- Status "pending; interim verdict pending": `pr71:docs/audit/consolidation-2026-10-30.md:105`, detail at `:3693–3697`.
- The coordinator's brief labels this item "manifest zone". That label does not appear in the cited text, so the owner should confirm which question is meant before answering.
- Decision needed: the interim verdict and the scope of the UI call-site requirement.

## Governance, policy and operations

### OQ-17 Governance v1 scope (GroupRules and ratification)
- Held future-cryptography and governance items: `pr71:docs/audits/BRANCH_INVENTORY_20261211.md:75` (QV-02-REQ-002/005, QV-03-REQ-001..003/011, QV-02-REQ-020..023, QV-29-REQ-011/012).
- Decision needed: whether Governance v1 is in scope for the first release, and which requirement IDs it covers.

### OQ-18 Security-reviewer roster, CODEOWNERS and two-approval rule
- Formal CODEOWNERS and appointed security-reviewer roster are held: `pr71:docs/audits/BRANCH_INVENTORY_20261211.md:74`.
- Two-approval rule for crypto, protocol, policy and CI paths: `DL:202` (QV-ADR-P30-3). Maintainer and security-reviewer seat cap: `DL:190` (QV-ADR-P27-1).
- Decision needed: name the reviewers and adopt the rule.

### OQ-19 Retroactive DCO attestation (D-100)
- 196 of 340 commits lack a `Signed-off-by` trailer; the attestation is not invented: `pr71:docs/plan/OPEN-DECISIONS.md:191`.
- Decision needed: accept a retroactive attestation, or document the gap.

### OQ-20 Minimum counted-ballot floor default
- `min_counted_ballots`: "int ≥ 3; 5 if N ≥ 8 else 3": `pr71:docs/03-governance-and-policy.md:92`.
- Open question with pilot default 5: `pr71:docs/06-privacy-data-lifecycle.md:262`.
- Decision needed: confirm the default for the pilot and any change for production.

### OQ-21 Roadmap activation
- Roadmap M6: independent professional audit and owner activation decision; "No activation without independent review": `roadmap` (Status line and M6).
- Decision needed: what the owner requires before any QV-F item is activated.

---

## Not counted here (not owner-gated)

- Node 22 or 24 as the primary development line: `pr71:docs/08-architecture-deployment.md:483` names the architecture lead as decision owner.
- Ranked-choice composition: gated on external review, not an owner choice (QV-ADR-023, `DL` row P20-2).
- Browser trustee client and offline-only trustee tooling: already applied in `pr71:docs/17-key-ceremony-trustees.md:350` (QV-ADR-024).
- Spec status changes (Draft to Review): a process step, recorded in the decision log, not an item here.
