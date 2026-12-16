# Owner-gated questions (B1-SPEC-RECONCILE)

Status: **questions for the project owner, not decisions.** Nothing here is answered or assumed. Each item lists the exact citations. Items are deduplicated: one question appears once even when several reports raise it.

Citation prefixes: `main:` = `origin/main` 0bce3a6 `docs/`; `pr71:` = PR #71 commit `891092bf3f4d3443f6e97ef4cdfe022d3211876c` `docs/`; `DL` = `pr71:docs/decision-log.md`; `roadmap` = PR #96 `docs/future/CRYPTOGRAPHIC-ROADMAP.md`. Section refs point to `docs/protocol/RECONCILIATION-REPORT.md`.

B3 owner-decision records live on branch `qv/b3-verifier-diff` (index `docs/decisions/INDEX.md`, records `docs/decisions/DR-*.md`). They are cited here by path and branch only; read them there: `git show qv/b3-verifier-diff:docs/decisions/INDEX.md`.

Scope rule: an item is owner-gated when it changes a product, privacy, licence, governance or protocol claim, or chooses between options the specs leave open. Items that need an external reviewer rather than the owner are listed at the end and not counted here.

Already approved (not re-asked): the owner approved the recommended default for every item in the 2026-11-04 register, categories A to D, recorded as QV-ADR-027 (`DL` QV-ADR-027, `pr71:docs/decision-log.md:334–342`; `pr71:docs/plan/DECISIONS-2026-11-04.md` section A). Under section A, that covers D-92, D-93, D-94, D-96 (PY-02) and PY-01, which are listed in "Confirmations only" below and are not open questions. The approval is recorded but not independent review.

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
- Phase 1 roll of voter keys in the signed manifest: `DL:62`. Phase 2 blind-signed tokens, where the registrar cannot link token to ballot: `pr71:docs/04-identity-eligibility.md:16`. Phase 3 registrar-free: `pr71:docs/04-identity-eligibility.md:17`. So PR #71 is not registrar-free overall.
- Decision needed: which model is the design of record, and whether main drafts 15 and 17 are superseded.
- Reconcile section: (a) C-07.

### OQ-06 Public claim wording for "anonymous" eligibility
- Non-claim: no anonymity of participation in Phase 1, no coercion resistance, no network-observer protection: `DL:70–71` (QV-ADR-008).
- Roadmap QV-F02 asks for "anonymous eligibility" with scoped nullifiers: `roadmap` QV-F02.
- Decision needed: the claim the product may make, and in which phase. The roadmap itself says "do not claim coercion resistance or anonymity from network observers".
- Reconcile section: (f) QV-F02.

### OQ-03 Public test-ballot reveal, and trustee spoil decryption
- REQ-025 "randomness-reveal … is mandatory" but priority Should: `pr71:docs/16-crypto-protocol.md:81`. Reveal is not published by default and publication is an opt-in with a warning: `DL:288` (item 3).
- Public test-ballot message `qv.audit.public` states that a test ballot "is published, including what it contained", with no opt-in condition in the text: `pr71:docs/10-user-experience.md:373`.
- Decision needed: whether the public variant may publish the selections, and under what opt-in. The text of `qv.audit.public` should follow the answer.
- Trustee spoil decryption in suite v1 is already answered as off by the approved PY-01 option A (see "Confirmations only").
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
- B3 record: DR-invite-token-width (branch `qv/b3-verifier-diff`): QV-29-REQ-008 says 160 bits, the implementation uses 128 bits.
- Decision needed: require 160-bit tokens (accepting reissue) or amend the spec to 128 bits, then retire the older task.

### OQ-10 Export-derived records and server-export compatibility
- Final server-export compatibility for strict snapshot verification: `pr71:docs/audits/UNFINISHED_WORK.md:120`.
- Proposed derived-record contract (unadopted): `pr71:docs/audits/CONTINUATION_R25_20261127.md:108`.
- B3 record: DR-export-derived (branch `qv/b3-verifier-diff`).
- Decision needed: adopt or reject the derived-record contract and the export compatibility rule.

### OQ-11 PAUSED phase: authority and freshness (B3-06)
- Should the web derive PAUSED from signed control entries, and what authority and freshness rule applies (who may pause, and what if the operator withholds a newer resume): `pr71:docs/plan/DECISIONS-2026-11-04.md:319–322`.
- A stale phase is possible unless an STH-freshness bound applies: `pr71:docs/07-threat-model-security.md:567` (QV-07-REQ-041, 60 s STH).
- B3 record: DR-B3-06-freshness (branch `qv/b3-verifier-diff`).
- Decision needed: the authority rule and the freshness bound.
- Reconcile section: (e) E-2.

### OQ-12 Client checkpoint custody (QV-18-REQ-026)
- Clients persist the latest checkpoint per origin and demand a consistency proof on each visit: `pr71:docs/18-bulletin-board-transparency.md:91`.
- Open work on durable checkpoint custody and native private-file providers: `pr71:docs/audits/CONTINUATION_R15_20261120.md:5`.
- B3 record: DR-REQ-026-custody (branch `qv/b3-verifier-diff`).
- Decision needed: approve drafting a reviewed custody decision (kept open until implemented), and where the checkpoint is stored (browser, CLI, or both) and who may clear it. This is a custody policy, not a code fix.

### OQ-13 Manifest validation bounds, witness policy and tie restrictions (B1-08-open)
- Normative numeric bounds, witness schema and quorum rules, tie restrictions per method (SG10/12, QV-ERR-PY-014): `pr71:docs/plan/DECISIONS-2026-11-04.md:130–133`.
- B3 record: DR-B1-08 (branch `qv/b3-verifier-diff`): the two time probes are resolved; the numeric, witness and tie limits remain.
- Options: adopt the TS limits as normative (Py matches), or other limits.
- Decision needed: the bounds and the tie rule for each method.

### OQ-14 Report semantics still open (D-94)
- D-94: what does the report's `results` member contain after a failure: `pr71:docs/plan/OPEN-DECISIONS.md:177`. Python emits no `results` on failure (observed); the spec does not say.
- Decision needed: confirm that `results` appears only when rules pass, with no `recomputed_results` until specified.
- D-92 and D-93 are no longer open; see "Confirmations only".

### OQ-22 Shared anonymous rate-limit bucket under `logging.ip=off` (DR-QV09-bucket, Issue #88)
- `pr71:docs/09-api-data-contracts.md:183`: with `logging.ip=off` and on onion deployments all unauthenticated callers share one bucket.
- `pr71:docs/29-abuse-dos-prevention.md:104–105` keys buckets by HMAC of the IPv4 /24 or IPv6 /56 prefix, and onion mode makes the bucket global.
- `pr71:packages/server/src/ratelimit.ts:260–275` maps a missing address with no proxy id to one key `none`, so the code shares one bucket in that case.
- B3 record: DR-QV09-bucket (branch `qv/b3-verifier-diff`, `docs/decisions/DR-QV09-bucket.md`): option B is per-prefix keyed buckets with the shared-bucket sentence withdrawn.
- Decision needed: withdraw the shared-bucket sentence and keep per-prefix keyed buckets (option B), or keep the shared bucket and document it.
- Reconcile section: (a) C-19; (g) patch 19.

## Governance, policy and operations

### OQ-16 Display time zone in the signed suite-v1 manifest (B3-27)
- REQ-092 requires organizer local times resolved against `display_time_zone`: `pr71:docs/13-accessibility-localization.md:273`.
- The published display zone and offsets (REQ-090/091/096) conflict with the closed suite-v1 manifest in QV-16 section 5.6.1; the held item says reconcile or version the schema: `pr71:docs/audits/UNFINISHED_WORK.md:127`.
- B3 record: DR-B3-27-manifest-zone (branch `qv/b3-verifier-diff`): the question is whether the display zone is in the signed manifest.
- Decision needed: keep the display zone out of the signed manifest (client-side only, UTC authority), or version the manifest schema to include it.

### OQ-15 Verdict vocabulary: INCOMPLETE (PY-02, D-96)
- Approved under QV-ADR-027 (option A: add INCOMPLETE to the verdict enum), per `pr71:docs/plan/DECISIONS-2026-11-04.md:31`. The spec text already has it: `pr71:docs/16-crypto-protocol.md:1157` and `:1195`; `pr71:docs/34-test-vectors-conformance.md:304–306`.
- Not re-asked. See "Confirmations only".

### OQ-17 Governance v1 scope (GroupRules and ratification)
- Held future-cryptography and governance items: `pr71:docs/audits/BRANCH_INVENTORY_20261211.md:75` (QV-02-REQ-002/005, QV-03-REQ-001..003/011, QV-02-REQ-020..023, QV-29-REQ-011/012).
- B3 record: DR-governance-v1 (branch `qv/b3-verifier-diff`).
- Decision needed: confirm that Governance v1 means only the isolated GroupRules history in `docs/GOVERNANCE-CORE.md`, with the rest held, and which requirement IDs it covers.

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

## Confirmations only (already decided; not re-asked)

These are resolved by the approved QV-ADR-027 register or by spec text that already says the answer. The owner is asked only to confirm the wording is in force.

- **D-92** (failed coordinator manifest signature with matching anchor): stop. `pr71:docs/35-second-verifier.md:49` (QV-35-REQ-005) already says insufficient valid coordinator signatures stop the pipeline. Both verifiers stop. B3 record: DR-D-92.
- **D-93** (rules when published T differs from recovered T_o): rules stay `not_run` after any decrypt failure. Same line, `pr71:docs/35-second-verifier.md:49`. B3 record: DR-D-93.
- **D-96 / PY-02** (absent tally verdict): INCOMPLETE, per QV-ADR-027 section A. Spec text: `pr71:docs/16-crypto-protocol.md:1157`, `:1195`; `pr71:docs/34-test-vectors-conformance.md:304–306`. The register text that calls docs/16 "PASS only" is stale. B3 record: DR-D-96.
- **D-95 / PY-01** (zero-digest spoil, trustee mode not enabled): Python rejects `spoil_trustee_decrypt: true` with `E_UNSUPPORTED`, and trustee spoil decryption is off in suite v1 (D-88, PY-01 option A, `pr71:docs/plan/DECISIONS-2026-11-04.md:138–144`). B3 record: DR-D-95.
- **B1-08 time probes** are resolved (Python rejects both): see DR-B1-08 on branch `qv/b3-verifier-diff`.

---

## Not counted here (not owner-gated)

- Node 22 or 24 as the primary development line: `DL:246` (QV-ADR-014, accepted provisional) runs both; `pr71:docs/12-operations-administration.md:33` and `pr71:docs/24-traceability-matrix.md:105` should be aligned to it (report C-16). No owner choice is needed.
- Ranked-choice composition: gated on external review, not an owner choice (QV-ADR-023, `DL` row P20-2).
- Browser trustee client and offline-only trustee tooling: already applied in `pr71:docs/17-key-ceremony-trustees.md:350` (QV-ADR-024).
- Spec status changes (Draft to Review): a process step, recorded in the decision log, not an item here.
