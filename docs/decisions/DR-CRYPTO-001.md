# DR-CRYPTO-001 — Cryptographic base for the QV-F01 encrypted tally

**Status:** PROPOSED — owner decision required. This record adopts no option and selects no suite.
**Date prepared:** 2026-12-16 (revision 2, remediation of reviewer findings)
**Owner:** project owner (decision). Prepared by the B6 research agent.
**Evidence:** `docs/research/CRYPTO-LANDSCAPE.md` (sources `[S#]`, tags as defined there); PR #96 roadmap QV-CRYPTO-01 (QV-F01..F08); PR #71 `docs/16-crypto-protocol.md` (QV-16).
**Scope:** QV-F01 (threshold additive ElGamal; yes/no, approval, plurality). Out of scope: ranked/weighted (QV-F03/F04), eligibility credentials (QV-F02), each with its own record.

---

## 1. Decision needed

Which cryptographic base QuietVote builds the encrypted tally on, and whether third-party code is reused. The choice gates any implementation beyond synthetic prototypes. It does **not** gate the independent B7 measurements (see §6).

## 2. Context (facts only)

- PR #71 defines a complete byte-level protocol (`docs/16`, suite `qv1-r255-sha2`): ristretto255 via pinned `@noble/curves` 2.4.0 and `@noble/hashes` 2.4.0; Joint-Feldman DKG with PoK and complaints; Chaum–Pedersen decryption proofs; Lagrange any-t-of-n; BSGS discrete log bounded by `V ≤ roll.size ≤ 2^31` (`docs/16` L795); Benaloh cast-or-spoil. Its non-claims: no coercion resistance, no receipt-freeness (`docs/16` §5.22, ADR-008). Independent cryptographic review is required before any non-experimental claim (`docs/16` header).
- Reuse candidates and their state (primary where fetched; see landscape §2):
  - **ElectionGuard**: MIT. Spec list tops at 2.1 `[S10]`. Rust reference is MIT, "INCOMPLETE, EXPERIMENTAL", targets 2.1.0 `[S7]`. Python reference is MIT, "reference implementation", spec 0.95.0 `[S8]`. C++ is MIT, pre-release, "should not be used for production applications", spec 0.95.0 `[S9]`. Machine-checked universal verifiability of transcripts `[S13 search]`. No independent security audit found `[search]`.
  - **Helios**: Apache-2.0 `[S1]`. Academic analyses only `[search S24]`. Lost trustee key voided the 2025 IACR election (secondary source: The Register, 24 Nov 2025 `[S25]`; IACR primary unreachable).
  - **Belenios**: AGPL-3.0 `[S3]`. Threshold trustees (U of T) `[search S32]`. Pre-1.13 verifiability/privacy failures under corruption cases `[search S15]`. Certification campaign 2024 `[search S14]`. Findings not read.
  - **Swiss Post sVote**: 12 March 2019 universal-verifiability flaw `[S19]`; 2020 fake-proof finding `[S20b]`; temporary suspension 2019 `[search S19]`. Licence not established.
  - **Verificatum**: MIT, "Copyright 2008-2019 Douglas Wikstrom" `[S26b]`; mixnet, OpenJDK 10+ `[S26]`.
  - **Civitas**: coercion-resistance design `[search S22]`; research prototype `[S22b]`; no licence found `[S22b]`. <!-- claims-lint-ignore -->
  - **OpenFHE** (BSD-2-Clause `[S5b]`) and **TFHE-rs** (BSD-3-Clause-Clear with commercial patent licence `[S6]`): relevant only to QV-F04.
- Licence is unresolved on main. PR #71 code is AGPL-3.0-or-later `[PR71 packages/crypto/package.json L6]`. MIT (ElectionGuard, Verificatum), Apache-2.0 (Helios) and BSD (OpenFHE, TFHE-rs) differ from AGPL in obligations. The licence decision is separate (QV-ADR-011).

## 3. Options

Parameters are candidate-conditional. If the owner picks Option C, the parameters are PR #71's existing suite `qv1-r255-sha2`. If the owner picks any other option, parameters follow that option. No option is pre-selected by this record.

### Option A — Adopt ElectionGuard-compatible tallying

- **What:** Re-base QV-16's tally, DKG and proofs on the ElectionGuard specification, and reuse an ElectionGuard implementation or wire-compatible code.
- **Pros:** Published spec with a machine-checked transcript-verifiability result `[S13 search]`. MIT licence `[S2, S7, S8]`. Spec defines guardian records and compensated decryption `[S10 list; detail UNVERIFIED]`.
- **Cons:** No independent security audit found `[search]`. Rust reference is EXPERIMENTAL and targets 2.1.0 `[S7]`. Python and C++ targets are 0.95.0 `[S8, S9]`. Compensated decryption is an assertion in PR #71 that PR #71 itself marks UNVERIFIED-OFFLINE `[PR71 docs/16 L747]`; it is a larger attack surface than the any-t rule in `docs/16` QV-ADR-P16-4. Wire-format change means rewriting QV-16 byte rules and test vectors (QV-34). Browser support `[UNVERIFIED]`. PR #71 reports (search snippet, mechanism not read) that ElectionGuard 2.0 eliminated placeholder selections (`docs/16` L540); a range-style limit proof is an open question there (`docs/16` L993, OQ-3). Adopting A would reopen QV-ADR-P16-3 (`docs/16` L1031).
- **Effort:** High.

### Option B — Belenios-style

- **What:** Follow Belenios's Helios-C lineage: threshold trustees, credential-signed ballots, and reuse or close following of Belenios design.
- **Pros:** Threshold trustee support `[search S32]`. Machine-checked privacy and verifiability analyses (2018) `[search S16]`. Certification campaign run `[search S14]`. Deployment reported at >2,000 elections (2023 talk) and >7,000 (VCAST, self-reported) `[search]`.
- **Cons:** AGPL-3.0 `[S3]`. OCaml implementation `[search]`, outside QuietVote's TypeScript/Node stack (ADR-003). Pre-1.13 verifiability/privacy failures under corruption cases `[search S15]`. Belenios does not guarantee cast-as-intended (2022 follow-up `[search]`). Registrar-generated credentials conflict with QV-F02 separation goals unless redesigned.
- **Effort:** Medium for design; High to port.

### Option C — Retain PR #71's composition of established primitives, plus independent review (recommended)

- **What:** Keep the QV-16 protocol already in PR #71 (ristretto255, Feldman DKG with PoK and complaints, Chaum–Pedersen, CDS, Lagrange, BSGS). Use ElectionGuard spec text, Helios and Belenios published attack lists, and the Swiss Post finding `[S20b]` as review checklists and test-vector sources. Do not copy their code. Commission independent cryptographic review before any non-experimental claim.
- **Pros:** Matches the existing built and pinned stack `[PR71 packages/crypto/package.json]`. No reuse-licence entanglement (PR #71's own licence still needs a decision). Uses RFC-standard ristretto255 `[S27]` and standard sigma protocols. `docs/16` cites Bernhard–Pereira–Warinschi 2012 `[S21]` for strong Fiat–Shamir with statement hashing `[PR71 docs/16 §5.3–5.4, §5.22]`; this addresses the weak-FS class only. `docs/16` contains no Swiss Post reference, so the Swiss Post 2020 proof-construction class (`[S20b]`) is not explicitly covered and must be added to the review checklist.
- **Cons:** Protocol composition is unreviewed. Historical failures in this family were composition errors `[search S20, S21]`. Needs review budget and time. No external implementation to interoperate with or compare against.
- **Risk control:** The review is a gate for any non-experimental claim (`docs/16` header; PR #96 M6). Cross-check against ElectionGuard vectors where published `[UNVERIFIED availability]`.
- **Effort:** Low for implementation (exists in PR #71); Medium–High for review.

### Option D (considered; not recommended for M1) — Verificatum mixnet tallying

- **What:** Replace additive tally with a verifiable mixnet `[S26]`.
- **Pros:** Could support ranked rules later without revealing intermediate counts (QV-F04).
- **Cons:** Heavier proofs. Java toolchain `[S26]`. MIT licence `[S26b]` is compatible with many choices but is not a QV-F01 fit. Not listed as a reuse candidate in PR #96.

## 4. Recommendation

**Option C**, with these conditions:

1. PR #71's QV-16 remains the baseline. This record does not change suite `qv1-r255-sha2` or any PR #71 code.
2. Independent cryptographic review of QV-16 (protocol, DKG, proofs, Fiat–Shamir framing, Swiss-Post-class proof construction) is scheduled as the gate for any non-experimental claim (PR #96 M6).
3. ElectionGuard spec text and test vectors (if published) are an external cross-check. No ElectionGuard code is copied. Its Python reference describes itself as a "reference implementation" `[S8]`; its C++ build is pre-release and "should not be used for production" `[S9]`; its Rust build is "EXPERIMENTAL" `[S7]`. Any reuse also needs the licence decision O2a.
4. The Helios, Belenios and Swiss Post published attack lists are added to the review checklist `[search S15, S20b, S21, S24]`.
5. Revisit Option A if ElectionGuard-Rust leaves EXPERIMENTAL and an audit is published. Revisit Option B only if the owner selects AGPL-compatible reuse and the certification report is obtained and read.

## 5. Owner decisions

Items are split so that each has one decision. "Gating" means it blocks the listed work.

| # | Decision | Gates | Default if no answer | Notes |
|---|---|---|---|---|
| O1 | Choose Option A, B, C or D | Any implementation choice beyond synthetic prototypes; B7 E4+ on non-PR71 code | None | Recommendation: C |
| O2a | Licence for any reused third-party code (MIT / Apache-2.0 / BSD / AGPL) | Any code reuse | No reuse | Owner decision |
| O2b | Licence for QuietVote code | Any publication or distribution of QuietVote code | Unresolved | Separate from O2a; not decided here |
| O3 | Budget and reviewer for independent cryptographic review of QV-16 | Any non-experimental claim | None | |
| O4 | Trustee threshold defaults (t, n) | Manifest defaults only | `docs/16` §5.22 applies; no default chosen here | Warning rule: `t < ⌊n/2⌋+1` is a secrecy warning; `n−t < ⌈n/3⌉` is an availability warning |
| O5 | Browser support target (browser versions, WebCrypto availability, Tor) | Only the browser pass/fail threshold in B7 E9(d). Not the bundle ceilings (B7 §2), which are fixed by existing PR #71 requirements | Not chosen | Owner policy. Does not gate any synthetic PR #71 measurement |
| O6 | DKG abort policy when qualified trustees fall below threshold (QV-F05) | Ceremony design | Not chosen; `docs/16` §5.17 says tally fails with `E_TALLY_INSUFFICIENT` | Owner policy |
| O7 | Coercion and bribery goal statement: which, if any, is a QuietVote goal, and what is claimed about receipts | Any privacy claim | Non-claim per `docs/16` §5.22 | Owner policy |
| O8 | Whether compensated decryption (ElectionGuard-style) is wanted | Option A only | Not wanted (PR #71 any-t rule) | Affects A vs C |

**Not owner-gated (no decision needed; default applies):** whether synthetic B7 experiments may run on PR #71 code. This is default Yes, on synthetic data, without parameter weakening (`B7 plan` §1).

## 6. Work that proceeds now, without a decision

- B7 synthetic measurements on PR #71 code, per `docs/research/B7-encrypted-tally-qualification-plan.md`. Synthetic data only; parameters fixed to `docs/16`; no reuse of third-party code.
- Review checklist from Helios, Belenios and Swiss Post published findings (landscape §2).
- Reading the unparsed sources (ElectionGuard 2024 design paper; Belenios certification article; Swiss Post Scope 3 report) and recording their claims in the landscape doc.
- Adding GitHub read access (`add_repo`) to fill release and commit dates.
- Drafting a reviewer brief for QV-16 (scope and questions only).

## 7. Risks

| Risk | Option(s) | Mitigation |
|---|---|---|
| Composition error in QV-16 (FS, DKG adjudication, proof construction) | C (A and B also exposed) | Independent review gate; QV-34 vectors; negative tests per proof type |
| Trustee key loss ends election | All | Threshold slack `n−t ≥ 1` (`docs/17` guidance); ceremony rehearsal; `[S25 secondary]` |
| Licence mismatch on reuse | A, B | O2a before any reuse |
| Overclaiming privacy (coercion, receipt-freeness, vote-selling) | All | Keep `docs/16` non-claims; O7 |
| Post-quantum or long-term privacy | All | `docs/16` ADR-013 non-claim |
| Browser performance and bundle size | All | B7 bundle and browser measurements; ceilings in B7 §2 |
| Unread PDF sources | All | Marked `[search]`/`[UNVERIFIED]`; read before O1 is taken |

## 8. Non-decisions (explicit)

This record does **not**: select a suite; change QV-16 or PR #71 code; decide any licence (O2a, O2b); choose trustee thresholds (O4); decide eligibility (QV-F02) or coercion goals (O7); approve any production or real-election use.

## 9. Sources

`docs/research/CRYPTO-LANDSCAPE.md` Appendix A (S1–S32). Decision-relevant facts are cited there.
