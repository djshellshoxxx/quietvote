# DR-CRYPTO-001 — Cryptographic base for the QV-F01 encrypted tally

**Status:** PROPOSED — owner decision required. No option is adopted by this record.
**Date prepared:** 2026-12-16
**Owner:** project owner (decision). Prepared by B6 research agent.
**Evidence:** `docs/research/CRYPTO-LANDSCAPE.md` (sources `[S#]`), PR #96 roadmap QV-CRYPTO-01 (QV-F01..F08), PR #71 `docs/16-crypto-protocol.md` (QV-16).
**Scope:** QV-F01 (threshold additive ElGamal; yes/no, approval, plurality). Not in scope: ranked/weighted (QV-F03/F04), eligibility credentials (QV-F02), which are separate records.

---

## 1. Decision needed

Which cryptographic base QuietVote builds the encrypted tally on, and whether any third-party code is reused, before B7 (qualification experiments) and any implementation beyond the synthetic prototype.

## 2. Context (facts only)

- PR #71 already defines a complete byte-level protocol (`docs/16`, suite `qv1-r255-sha2`): ristretto255 via pinned `@noble/curves` 2.4.0 and `@noble/hashes` 2.4.0, Joint-Feldman DKG with PoK and complaints, Chaum–Pedersen decryption proofs, Lagrange t-of-n, BSGS discrete log, Benaloh cast-or-spoil. Its own non-claims: no coercion resistance, no receipt-freeness (`docs/16` §11, ADR-008). Independent cryptographic review is required before any non-experimental claim (`docs/16` header).
- Reuse candidates (PR #96) and their current state, from primary sources (see `CRYPTO-LANDSCAPE.md` §2):
  - **ElectionGuard**: spec 2.1 listed as newest; MIT; Rust reference (`electionguard-rust`) is MIT, "INCOMPLETE, EXPERIMENTAL", targets 2.1.0; Python reference is MIT, targets 0.95.0, "reference implementation"; C++ is pre-release, "should not be used for production" (0.95.0). Machine-checked universal verifiability of the spec's transcript design (2020). No independent security audit found. `[S7–S10, S13]`
  - **Helios**: Apache-2.0; academic analyses (2011 secrecy; 2012 weak Fiat–Shamir attacks; 2021 Tamarin). No third-party audit found. Trustee key loss voided an IACR election in 2025. `[S1, S21, S24, S25]`
  - **Belenios**: AGPL-3.0; threshold trustees (U of T); ProVerif analysis found failures in versions before 1.13 under some corruption cases; French first-level certification campaign (2024; 35 days). Findings not read (PDF unparseable). `[S3, S14–S16, S32]`
  - **Swiss Post sVote**: 2019 flaws in universal verifiability; public source; system withdrawn/suspended in 2019; cantonal examinations ongoing. Not a candidate for reuse as code without licence clarity (licence unverified). `[S17–S20]`
  - **Verificatum**: mixnet, OpenJDK; licence not confirmed. `[S26]`
  - **Civitas**: coercion-resistant design, research prototype; costs and channel assumptions. `[S22]`
  - **OpenFHE** (BSD-2-Clause) and **TFHE-rs** (BSD-3-Clause-Clear, patent licence for commercial use): relevant only for QV-F04. `[S5, S6]`
- Licence is unresolved on main; PR #71 is AGPL-3.0-or-later. Licence choice constrains reuse: MIT (ElectionGuard) and BSD/Apache (Helios, OpenFHE) differ from AGPL (Belenios, PR #71) in obligations. Licence decision is separate (QV-ADR-011).

## 3. Options

### Option A — Adopt ElectionGuard-compatible tallying

- **What:** Re-base QV-16's tally, DKG and proofs on the ElectionGuard specification; reuse an ElectionGuard implementation (or wire-compatible code) for ballot encryption, proofs and tally.
- **Pros:** Published spec with a machine-checked verifiability proof of its transcript design (`[S13]`); MIT licence (`[S7, S8]`) compatible with many licence choices; spec defines compensated decryption and guardian records (`[S10]` lists 2.1 changes; detail `[UNVERIFIED]`).
- **Cons:** No independent security audit found for the spec or implementations (`[S13]` covers transcript verifiability only). Rust reference is EXPERIMENTAL and targets 2.1.0; Python/C++ target 0.95.0 (mismatched versions in one ecosystem). Compensated decryption is a larger attack surface than QV-16's "any t shares" rule (`docs/16` QV-ADR-P16-4). Wire-format change means rewriting QV-16 byte rules and test vectors (QV-34). Browser support for the Rust/Python reference is `[UNVERIFIED]`.
- **Effort:** High (spec-conformance work, vector regeneration, new serialization).

### Option B — Belenios-style

- **What:** Follow Belenios's Helios-C lineage: threshold trustees, Belenios-like ballot signing with credentials, and reuse or closely follow Belenios's design.
- **Pros:** Threshold trustee support documented (`[S32]`); verifiability and privacy machine-checked in earlier analyses (`[S16]`); a national certification campaign was run (`[S14]`, findings not verified); used in >200 elections `[S16]`.
- **Cons:** AGPL-3.0 (`[S3]`) and OCaml codebase (language `[UNVERIFIED]`; not in QuietVote's TypeScript/Node stack per ADR-003). Confirmed weaknesses before 1.13 under corruption cases (`[S15]`). Its credential model (registrar generates signing keys) conflicts with QV-F02 separation goals unless re-designed. Licence coupling to AGPL is a constraint if PR #71's AGPL choice is reconsidered.
- **Effort:** Medium for design; High for porting to TS/Rust.

### Option C — Retain PR #71's own composition of established primitives, plus independent review (recommended)

- **What:** Keep the QV-16 byte-level protocol already in PR #71 (ristretto255, Feldman DKG with PoK and complaints, Chaum–Pedersen, CDS, Lagrange, BSGS). Use ElectionGuard spec text, Helios/Belenios analyses and their attack lists as **review checklists and test-vector sources**, not as code to copy. Commission independent cryptographic review of QV-16 before any non-experimental claim.
- **Pros:** Matches the existing built, tested, pinned stack (`@noble/*` 2.4.0; TypeScript/Node per ADR-003). No licence entanglement with reuse (licence still needs a decision for PR #71's own code). Already designed against the attack classes found in Helios (strong FS, statement binding, `docs/16` §5.3–5.4) and Swiss Post (proof-handling, `[S20]`). Keeps the "no-new-primitives" rule (uses only RFC-standard ristretto255 and standard sigma protocols). Limits are documented.
- **Cons:** Protocol composition is ours and unreviewed; the historical failures in this family were composition errors (`[S20, S21]`). Requires independent review budget and time. No external implementation to lean on for interop.
- **Risk control:** make the review a gate for any non-experimental claim (already in `docs/16`), and cross-check against ElectionGuard vectors where the spec defines them (`[UNVERIFIED availability of vectors]`).
- **Effort:** Low for implementation (already exists in PR #71); Medium–High for review.

### Option D (considered, not recommended for M1) — Verificatum mixnet tallying

- **What:** Replace additive tally with a verifiable mixnet (`[S26]`).
- **Pros:** Enables richer rules later (ranked/STV-type) without revealing intermediate counts.
- **Cons:** Heavier proofs; Java toolchain; licence not confirmed `[S26]`; does not match QV-F01's additive aggregate scope; PR #96 does not list it as a reuse candidate.

## 4. Recommendation

**Option C**, with these conditions:

1. PR #71's QV-16 remains the baseline; no change to suite `qv1-r255-sha2` is made by this record.
2. Independent cryptographic review of QV-16 (protocol, DKG, proofs, Fiat–Shamir framing) is scheduled as the gate for any non-experimental claim (PR #96 M6).
3. ElectionGuard spec text and its test vectors (if published) are used as an external cross-check; no ElectionGuard code is copied (its implementations are not production-ready per `[S7–S9]`, and licence pairing with AGPL needs owner review).
4. Helios and Belenios published attack lists are added to the review checklist (`[S15, S21, S24]`).
5. Revisit Option A if ElectionGuard-Rust leaves EXPERIMENTAL and publishes an audit; revisit Option B only if the owner selects AGPL-compatible reuse and a Belenios certification report is obtained and read.

## 5. Owner decisions required

| # | Decision | Default if no answer | Notes |
|---|---|---|---|
| O1 | Choose Option A, B, C or D | None (blocks M2 prototype choice) | Recommendation: C |
| O2 | Licence for any reused third-party code (MIT / Apache / BSD / AGPL) and for QuietVote code | Unresolved; no reuse until decided | Licence is not decided here |
| O3 | Budget and reviewer for independent cryptographic review of QV-16 | None | Gate for any non-experimental claim |
| O4 | Threshold defaults (t, n) for trustees | `docs/16` §5.22 warnings apply; no default chosen here | Owner policy |
| O5 | Whether synthetic B7 experiments may run on PR #71 code | Yes, synthetic data only, no parameter weakening | See B7 plan |
| O6 | Whether ElectionGuard spec compatibility is a goal | No | Needed to choose between A and C |

## 6. Independent work that can proceed now (no decision needed)

- B7 synthetic experiments per `docs/research/B7-encrypted-tally-qualification-plan.md` (fictional data, no real votes).
- Build the review checklist from Helios/Belenios/Swiss Post findings (`CRYPTO-LANDSCAPE.md` §2).
- Obtain and read the unparseable sources (ElectionGuard 2024 design paper, Belenios certification article, Swiss Post Scope 3 report), and record their claims in the landscape doc.
- Obtain GitHub read access for candidate repos (`add_repo`) to fill release/commit dates.
- Draft a reviewer brief for QV-16 (scope, questions, out-of-scope items).

## 7. Risks

| Risk | Option(s) | Mitigation |
|---|---|---|
| Composition error in QV-16 (Fiat–Shamir, DKG adjudication) | C (A, B also exposed) | Independent review gate; QV-34 vectors; negative tests per proof type |
| Trustee key loss ends election | All | Threshold slack `n−t ≥ 1` (`docs/17` guidance); ceremony rehearsal; `[S25]` |
| Licence mismatch on reuse | A, B | Owner decision O2 before any reuse |
| Overclaiming privacy (coercion, receipt-freeness) | All | Keep `docs/16` non-claims; no claim without evidence |
| Performance unknown in browser | All | B7 measurements; no published numbers exist in sources here |
| Sources not fully read (PDF) | All | Listed as `[UNVERIFIED]`; must be read before owner decision O1 |

## 8. Non-decisions (explicit)

This record does **not**: select a suite; change QV-16 or PR #71 code; decide the licence; choose trustee thresholds; decide eligibility (QV-F02) or coercion goals; approve any production or real-election use.

## 9. Sources

See `docs/research/CRYPTO-LANDSCAPE.md` Appendix A (S1–S32). Decision-relevant facts are cited there.
