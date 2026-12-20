# CRYPTO-LANDSCAPE — E2E-verifiable voting systems for QuietVote encrypted tally

**Status:** Research only. No suite chosen. No code. Licence not decided.
**Task:** B6-CRYPTO-RESEARCH (input to B7). Revision 2 (remediation of reviewer findings on commit 94e7f55).
**Access date for all sources:** 2026-12-16 (UTC) unless a row says otherwise.
**Companion docs:** `docs/decisions/DR-CRYPTO-001.md`, `docs/research/B7-encrypted-tally-qualification-plan.md`.
**Read-only inputs:** PR #71 head `891092bf3f4d3443f6e97ef4cdfe022d3211876c` (copy `<session-scratch>/wt/pr71-ro`); PR #96 roadmap `origin/docs/owner-crypto-direction-20261210:docs/future/CRYPTOGRAPHIC-ROADMAP.md` (QV-CRYPTO-01).

**Legend.**
- `[S#]` = source in Appendix A (URL, access date, how obtained).
- `[F]` = fetched page text in this session.
- `[search]` = search-result snippet only; page not opened or not parseable. Treat as a lead to re-check before external citation.
- `[UNVERIFIED]` = not confirmed from a primary source in this session.
- `[M]` = taken from the PR #71 R-01 author's memory, not re-fetched here.
- `[PR71 Lnn]` = line in PR #71 file cited.

---

## 0. Scope and non-claims

- Compares candidates against QuietVote's approved direction: threshold additive ElGamal, yes/no, approval, plurality first (QV-F01).
- Does **not** decide suite, licence, reuse, or any owner-gated item (see DR-CRYPTO-001).
- Does **not** claim any system meets coercion resistance or receipt-freeness for QuietVote's deployment.
- Performance: no primary-source numbers were retrieved for any candidate. All performance cells are `[UNVERIFIED]`.

---

## 1. PR #71 baseline (what already exists)

| Area | PR #71 state | Evidence |
|---|---|---|
| Group | ristretto255 (RFC 9496), 32-byte canonical encodings, prime order ℓ = 2^252 + 27742317777372353535851937790883648493 | `docs/16-crypto-protocol.md` [PR71 L91, L112-116]; QV-16-REQ-001/002 |
| Primitive libs | `@noble/curves` 2.4.0, `@noble/hashes` 2.4.0 (exact pins) | `packages/crypto/package.json` [PR71 L17-18] |
| Licence (PR #71) | `"license": "AGPL-3.0-or-later"` in `packages/crypto/package.json` [PR71 L6]; LICENSE file is GNU AGPL v3 | PR71 files; main has no licence (unresolved) |
| Ballot encryption | ElGamal over ristretto255; placeholder ciphertexts for the selection limit | `docs/16` §5.9; `packages/crypto/src/elgamal.ts` (55 lines) |
| Ballot proofs | Chaum–Pedersen sum proof, CDS 0/1 (`cdsProve`/`cdsVerify`), `LimitStatement` | `packages/crypto/src/proofs.ts` (308 lines); `docs/16` §5.10 |
| Selection-limit design | Placeholders kept. PR #71 reports (search snippet, mechanism not read) that ElectionGuard 2.0 eliminated placeholder selections [PR71 L540, "[VERIFIED (search); mechanism not read]"]. A range-style limit proof is only an open question in PR #71 [PR71 L993, OQ-3]; QV-ADR-P16-3 keeps placeholders [PR71 L1031] | `docs/16` §5.9, §13 OQ-3, QV-ADR-P16-3 |
| Fiat–Shamir | Strong FS: statement and commitments hashed; framed hash with label registry | `docs/16` §5.3–5.4, §5.22; `packages/crypto/src/transcript.ts` |
| Nonces | Hedged deterministic ξ; CSPRNG with additional entropy | `docs/16` §5.11; `additional-entropy.ts`, `rng.ts` |
| DKG | Joint-Feldman, commit-then-reveal, PoK per coefficient, DH-reveal complaints | `docs/16` §5.7; `feldman.ts` (89 lines); `proofs.ts` `pokProve`/`pokVerify` |
| Share transport | Ephemeral-static ristretto DH + HKDF-SHA-256 + AES-256-GCM | `docs/16` QV-ADR-P16-6 [PR71 L1043]; `share-cipher.ts`, `bundle-cipher.ts` |
| Trustee decryption | Partial decryption + Chaum–Pedersen proof; Lagrange any-t-of-n; no compensation | `docs/16` §5.16–5.17; "no compensation scheme" [PR71 L747] |
| Discrete log | Baby-step giant-step. Suite v1 bound: `V ≤ roll.size ≤ 2^31` [PR71 L795]. `docs/16` L763 uses 10^6 only as a worked example. Code accepts bound up to 2^40 [PR71 `dlog.ts` L13] | `packages/crypto/src/dlog.ts` (40 lines) |
| Election types | yes-no, single-choice, approval, k-of-n in suite v1; ranked gated to Phase 2 | `docs/20-voting-methods.md` §2 [L18], §4 [L55]; §5 method definitions |
| Threat stance | Coercion resistance and receipt-freeness not claimed (ADR-008) | `docs/16` §5.22 "Not claimed"; `docs/07` property-first analysis |

**Mapping (what each candidate would add or replace).**

| PR #71 component | Helios | ElectionGuard | Belenios | Verificatum | Civitas | Semaphore |
|---|---|---|---|---|---|---|
| ristretto255 + noble | Different stack `[UNVERIFIED params]` | Spec defines own group `[UNVERIFIED detail]` | ElGamal family `[UNVERIFIED params]` | ElGamal mixnet `[F S26]` | ElGamal `[search S22]` | Baby Jubjub + Poseidon, Groth16 `[search S29]` |
| Threshold DKG | Threshold support `[UNVERIFIED]` | Guardians `[S10 list; detail UNVERIFIED]` | Threshold U-of-T `[search S32]` | Fully distributed mixers `[F S26]` | `[UNVERIFIED]` | Trusted setup, not trustees |
| Compensated decryption | Not stated | Spec-defined `[UNVERIFIED]` | Not stated | Not stated | Not stated | N/A |

---

## 2. Comparison tables

### 2.1 Helios (benadida/helios-server; Helios design 2008)

| Criterion | Fact | Source |
|---|---|---|
| Security assumptions | ElGamal with CDS-style proofs. Exact assumptions `[UNVERIFIED]` (2008 paper not parseable). | S23 [search, title only] |
| Ballot privacy | Ballot secrecy analysed (Cortier, Kremer, Warinschi, CSF 2011); concluded to hold under the authors' model with assumptions the authors call non-standard `[search S24]`. Ballot copy/replay weakness in Helios 2.0 `[M, R-01 §1.1]`. | S24 [search] |
| Tally correctness | Homomorphic tally for single-choice/approval `[M, R-01 §1.1]`; exact arithmetic `[UNVERIFIED]`. | — |
| Eligibility | Admin/credential handling `[UNVERIFIED]`. | — |
| Individual verifiability | Open-audit voting per title `[S23 title]`; detail `[UNVERIFIED]`. | S23 [search, title only] |
| Universal verifiability | Public board. Tamarin analysis (2021) reports attacks/gaps under some corruption patterns `[search S24]`. | S24 [search] |
| Trustee / threshold | Fetched README gives no trustee or threshold detail `[F S1]`. Threshold support in helios-server `[UNVERIFIED]`. | S1 [F] |
| Coercion / receipt-freeness | Not claimed in the sources checked `[UNVERIFIED primary quote]`. | — |
| Availability | A lost trustee key voided the 2025 IACR election run on Helios; rerun from 21 Nov to 20 Dec 2025 `[S25 secondary: The Register, 24 Nov 2025 (F); IACR primary 403]`. Secondary-only. | S25 |
| Audit history | No third-party code or deployment audit found `[search]`. Academic analyses: 2011 secrecy, 2021 Tamarin `[search S24]`. | S24 [search] |
| Maturity / last release | Repo: 1,175 commits `[F S1]`. No release tags on releases page `[F S1]`. Last commit date `[UNVERIFIED]`. | S1 [F] |
| Licence (SPDX) | Apache-2.0 `[F S1]` | S1 [F] |
| Rust compat | No Rust implementation known `[UNVERIFIED]`. | — |
| Browser compat | Web-based voting per title `[S23 search]`. Client-JS served by server; client-trust issue `[M, R-01 §1.1]`. | S23 [search] |
| Performance | `[UNVERIFIED]` | — |
| Invalid ballots | `[UNVERIFIED]` | — |
| Election types | Single-choice and approval `[M, R-01 §1.1]` | — |
| Tally arithmetic | Additive ElGamal, discrete-log for small counts `[UNVERIFIED]` | — |
| Failure recovery | Lost trustee key ended the 2025 IACR election `[S25 secondary]`. | S25 |

### 2.2 ElectionGuard (Microsoft; spec and implementations)

| Criterion | Fact | Source |
|---|---|---|
| Security assumptions | Design paper: Benaloh, Naehrig, Pereira, Wallach, "ElectionGuard: a Cryptographic Toolkit to Enable Verifiable Elections", USENIX Security 2024, pp. 5485–5502 `[S12 title/venue: search, confirmed by reviewer fetch]`. Exact assumptions `[UNVERIFIED — PDF not parseable]`. | S12 |
| Ballot privacy | `[UNVERIFIED]` | — |
| Tally correctness | Haines, Goré, Stodart machine-checked universal verifiability of spec transcripts (NordSec 2020) `[S13 search]`. Scope is verifiability of transcripts, not implementation security `[S13 search]`. | S13 [search] |
| Eligibility | Manifest/roll `[UNVERIFIED detail]` | — |
| Individual / universal verifiability | Spec verification procedures `[UNVERIFIED detail]`; machine-checked universal verifiability `[S13 search]`. | S13 [search] |
| Trustee / threshold | Guardians with threshold `[S10 F, list only]`. 2.1 changes (three guardian key sets; guardian record) `[search, UNVERIFIED detail]`. | S10 [F] |
| Coercion / receipt-freeness | Not a stated property `[UNVERIFIED]`. Spec publishes spoiled ballots in clear `[M, R-01 §1.2]`. | — | <!-- claims-lint-ignore -->
| Availability | Compensated decryption with backup shares is an assertion in PR #71 `[PR71 L747 and docs/16 §5.17, marked UNVERIFIED-OFFLINE by PR #71 author]`. Not verified here. | PR71 |
| Audit history | No independent security audit found for spec 2.0 or implementations `[search]`. Formal transcript verification only `[S13 search]`. | S13 [search] |
| Maturity / last release | Spec versions 2.1, 2.0, 1.1, 1.0, 0.95, 0.85 `[F S10]`, dates not shown on spec page. Releases page (`github.com/microsoft/electionguard/releases`) `[F S11]`: v2.1 (15 Aug, Latest), v2.0 (05 Sep), v1.1 (25 Aug), v1.0 (28 Jan), v0.95.0 (28 Sep, pre-release), v0.85.0 (18 Sep, pre-release). **Years not shown** `[UNVERIFIED]`; a search snippet places v2.1 in 2024 `[search, UNVERIFIED]`. The page owner breadcrumb shows the Election-Tech-Initiative/electionguard mirror `[F S11]`. | S10, S11 [F] |
| Licence (SPDX) | MIT for the core repo `[F S2]`; raw LICENSE MIT `[F S2]`. | S2 [F] |
| Rust compat | `microsoft/electionguard-rust`: MIT `[F S7]`; "INCOMPLETE, EXPERIMENTAL"; targets ElectionGuard 2.1.0 `[F S7]`; 58 commits `[F S7 reviewer]`. No crates.io crate found under this name (crates.io API 404, reviewer check). | S7 [F] |
| Python / C++ | Python: MIT, "reference implementation", spec badge 0.95.0 `[F S8]`. C++ `electionguard-cpp`: MIT, "pre-release software" that "is not feature complete and should not be used for production applications", spec 0.95.0 `[F S9]`. | S8, S9 [F] |
| Browser compat | `[UNVERIFIED]` | — |
| Performance | `[UNVERIFIED]` | — |
| Invalid ballots | Spec-defined rejection `[UNVERIFIED detail]` | — |
| Election types | Contests with selections and placeholders `[UNVERIFIED primary]`. | — |
| Tally arithmetic | Additive ElGamal `[UNVERIFIED primary]` | — |

### 2.3 Belenios (glondu/belenios; INRIA lineage)

| Criterion | Fact | Source |
|---|---|---|
| Security assumptions | Helios-like ElGamal; "partly implements the Helios-C protocol" `[F S3]`. Exact assumptions `[UNVERIFIED]`. | S3 [F] |
| Ballot privacy | Machine-checked privacy and verifiability proofs (2018) `[search S16]`. ProVerif analysis (Cortier, Debant, 2022–2023): some verifiability/privacy failures in versions before 1.13 under certain corruption cases `[search S15]`. | S15, S16 [search] |
| Tally correctness | As above; corruption-case failures before 1.13 `[search S15]`. | S15 [search] |
| Eligibility | Registrar per voter; trusted for eligibility, not secrecy `[M, R-01 §1.3]`. | — |
| Individual / universal verifiability | Verifiable system `[F S3]`; formal analyses `[search S15, S16]`. | S3 [F] |
| Trustee / threshold | Threshold U of T: "A threshold of U trustees are needed (among all T trustees, with U <= T) to validate the vote" `[search, INRIA GitLab S32 — page now blocked by Anubis; NOT re-verifiable here]`. Threshold corroborated only by search snippets `[search]`. Fetched README mentions trustees collectively decrypting, no threshold detail `[F S3]`. | S32 [search], S3 [F] |
| Coercion / receipt-freeness | BeleniosRF receipt-free variant, CCS 2016 `[M, R-01 §1.3]`. Mainline coercion resistance `[UNVERIFIED]`. | — | <!-- claims-lint-ignore -->
| Cast-as-intended | Belenios does not guarantee cast-as-intended; 2022 follow-up `[search, UNVERIFIED primary]`. | — |
| Availability | Liveness depends on U online trustees `[search S32]`. | S32 [search] |
| Audit history | French first-level certification campaign, time-boxed 35 days (25 technical + 10 crypto) `[search S14]`. Findings `[UNVERIFIED — PDF not parseable]`. No public Belenios audit report URL found. | S14 [search] |
| Deployment scale | ">200 elections" in a 2018 analysis `[search S16]` conflicts with ">2,000 elections" (2023 talk) `[search]`; VCAST self-reports >7,000 `[search]`. Treat all as self-reported, `[UNVERIFIED]`. | S16, S-talk [search, 2023 talk; no URL retained] |
| Maturity / last release | GitHub mirror `glondu/belenios`: 5,704 commits, releases empty `[F S3]`. **Mirror caveat:** the GitLab tags page `gitlab.com/vcast.vote/belenios/-/tags` `[F S3b, reviewer fetch]` lists 3.4.0 (24 Nov 2026), 3.3.0 (02 Jul 2026), 3.2.0 (28 Apr 2026), 3.1 (22 May 2025), 3.0 (08 Oct 2024). This may not be upstream; upstream status `[UNVERIFIED]`. The earlier "version 2.4" figure is stale. | S3, S3b [F] |
| Licence (SPDX) | AGPL-3.0 with OpenSSL linking exemption text `[F S3]` | S3 [F] |
| Rust compat | No native Rust. Implementation is OCaml `[search, from repo summary; UNVERIFIED on fetched page]`. | — |
| Browser compat | `[UNVERIFIED]` | — |
| Performance | `[UNVERIFIED]` | — |
| Invalid ballots | `[UNVERIFIED]` | — |
| Election types | Questions and tallies `[UNVERIFIED primary]` | — |
| Tally arithmetic | ElGamal homomorphic `[UNVERIFIED primary]` | — |

### 2.4 Swiss Post e-voting (sVote; Scytl lineage)

| Criterion | Fact | Source |
|---|---|---|
| Security assumptions | Proof-construction errors in Fiat–Shamir/proof handling (Haines et al. 2020) `[search S20]`. Trapdoor-commitment finding in Bayer–Groth proofs (Lewis, Pereira, Teague 2019) `[M, R-01 §1.6]`. | S20 [search] |
| Ballot privacy | `[UNVERIFIED]` | — |
| Tally correctness | Haines, Lewis, Pereira, Teague, "How Not To Prove Your Election Outcome", IEEE S&P 2020, DOI 10.1109/SP40000.2020.00048 `[search S20]`. Quote from the authors' page: **"These failures allow for the construction of proofs of an accurate election outcome that pass verification"** `[F S20b, openprivacy.ca]`. | S20b [F] |
| Eligibility | `[UNVERIFIED]` | — |
| Individual / universal verifiability | 12 March 2019 flaw on universal verifiability `[F S19, admin.ch media release]`. A second flaw in the same area reported later `[search only]`. | S19 [F] |
| Trustee / threshold | `[UNVERIFIED]` | — |
| Coercion / receipt-freeness | `[UNVERIFIED]` | — | <!-- claims-lint-ignore -->
| Availability | Swiss Post temporarily suspended its system in 2019. Title: "Ballot box not hacked, errors in the source code - Swiss Post temporarily suspends its e-voting system" `[search S19]`. No sVote version used in the May 2019 referendum or October 2019 federal elections `[secondary: search summary of S20; not re-verified]`. | S19, S20 [search] |
| Audit history | 2019 public intrusion test, 25 Feb–24 Mar 2019; 173 findings submitted, 16 confirmed, **none critical in the findings table**; a separate source-code table lists **3 critical** `[search S19; qualification from reviewer]`. Federal examinations listed from 29.11.2021 onward `[F S17 index]`; the page text also says "Since July 2021" `[F S17]` (inconsistent; both recorded). Scope 4 report dated 27.08.2026 `[F S17]`. Scope 3 (Post) report dated 16.12.2025, listed under January 2026 `[F S17]`; PDF not parseable `[S18]`. A "March 2026 audit of e-voting 1.5.3.2" appeared only in a search summary and is **not on the bk.admin.ch index** `[UNVERIFIED, conflicting]`. | S17, S18, S19 |
| Source code | Cantons must ensure source code is published `[F S17]`. Swiss Post GitLab group exists `[F, reviewer fetch, gitlab.com/swisspost-evoting]`. Licence `[UNVERIFIED]`. | S17 [F] |
| Maturity / last release | `[UNVERIFIED]` | — |
| Rust / browser / performance / invalid ballots / election types / tally arithmetic / failure recovery | `[UNVERIFIED]` | — |

### 2.5 Verificatum (mixnet, distributed tallying)

| Criterion | Fact | Source |
|---|---|---|
| Security assumptions | "first implementation of a fully distributed and provably secure mix-net" `[F S26]`. Exact assumptions `[UNVERIFIED]`. | S26 [F] |
| Ballot privacy | Mixnet unlinkability `[UNVERIFIED]`. | — |
| Tally correctness | Universal verifiability by design `[F S26]` | S26 [F] |
| Eligibility | Out of mixnet scope `[UNVERIFIED]` | — |
| Individual / universal verifiability | Universal `[F S26]`; individual `[UNVERIFIED]` | S26 [F] |
| Trustee / threshold | Fully distributed mixers `[F S26]` | S26 [F] |
| Coercion / receipt-freeness | Not claimed `[UNVERIFIED]` | — |
| Availability | `[UNVERIFIED]` | — |
| Audit history | None found in this session `[search]` | — |
| Maturity / last release | README: "VMN was completed 2008" `[F S26]`. No releases `[F S26]`. | S26 [F] |
| Licence (SPDX) | **MIT**, "Copyright 2008-2019 Douglas Wikstrom" `[F S26b, LICENSE file, reviewer fetch]`. README itself names no licence `[F S26]`. | S26b [F] |
| Rust compat | No Rust. Build requires OpenJDK 10+ `[F S26]` | S26 [F] |
| Browser compat | No browser client shown `[UNVERIFIED]` | — |
| Performance / invalid ballots / election types / tally arithmetic / failure recovery | `[UNVERIFIED]` | — |

**Relevance.** Mixnet tallying could support ranked rules later (QV-F04). It does not match QV-F01's additive aggregate-only tally, and it adds shuffle-proof complexity.

### 2.6 Civitas (coercion-resistant remote voting) <!-- claims-lint-ignore -->

| Criterion | Fact | Source |
|---|---|---|
| Security assumptions | Security proofs for the design; information-flow analysis of the implementation `[search S22]`. | S22 [search] |
| Ballot privacy | Coercion-resistant design: "the first electronic voting system that is coercion-resistant, universally and voter verifiable, and suitable for remote voting" `[search S22]`. Critique of coercion-resistance claims: arXiv 0903.0802 `[search, lead only]`. | S22 [search] | <!-- claims-lint-ignore -->
| Tally correctness | Universal verifiability `[search S22]` | S22 [search] |
| Eligibility | Registration with credentials `[M, R-01 §1.4]` | — |
| Individual / universal verifiability | Voter- and universally verifiable `[search S22]` | S22 [search] |
| Trustee / threshold | `[UNVERIFIED]` (tech report "Civitas: Implementation of a Threshold Cryptosystem" is listed on the project page `[F S22b]`; content not read). | S22b [F] |
| Coercion / receipt-freeness | Claims coercion resistance `[search S22]`. Costs: quadratic tally in JCJ design `[M, R-01 §1.4]`. Authors describe the prototype as not suitable for national elections `[search summary; UNVERIFIED]`. | S22 [search] | <!-- claims-lint-ignore -->
| Availability | Anonymous channel and untappable registration channel assumed `[M, R-01 §1.4]` | — |
| Audit history | None found `[search]` | — |
| Maturity / last release | Research prototype per project page `[F S22b]`; release info none `[F S22b]`. | S22b [F] |
| Licence (SPDX) | **Not found** on the project page or sources checked `[F S22b]`. | S22b [F] |
| Rust / browser | Language not stated on the page `[F S22b]`. | S22b [F] |
| Performance | Quantitative evaluation exists in the paper `[search S22]`; numbers `[UNVERIFIED]`. | S22 [search] |
| Invalid ballots / election types / tally arithmetic / failure recovery | `[UNVERIFIED]` | — |

**Relevance.** The only system in this table whose primary design claims coercion resistance. Its costs (quadratic tally, anonymous channel, untappable registration) and the critique above conflict with QuietVote's no-identity and availability goals. Use as a limits reference.

### 2.7 Semaphore (eligibility and nullifiers; research only)

| Criterion | Fact | Source |
|---|---|---|
| Security assumptions | Zero-knowledge group membership; Groth16 proofs `[search S29]`. Trusted-setup assumption "1 of N honest" `[search S29; S29 trusted-setup URL returns 404 — UNVERIFIED]`. | S29 [search] |
| Ballot privacy | Not a voting protocol. Anonymous group membership `[F S4]`. | S4 [F] |
| Tally correctness | N/A | — |
| Eligibility | Group membership proof `[F S4]` | S4 [F] |
| Verifiability | N/A (no tally) | — |
| Trustee / threshold | Trusted setup ceremony, not a trustee threshold `[search S29]` | S29 [search] |
| Coercion / receipt-freeness | Not a stated property. Nullifier = hash of scope and identity private key, giving one action per scope; linkable within a scope `[F S29 glossary]` | S29 [F] | <!-- claims-lint-ignore -->
| Availability | `[UNVERIFIED]` | — |
| Audit history | ABDK Consulting audit, commissioned by Ethereum Foundation and POA Network, undated `[F S29a: docs.semaphore.pse.dev/V1/audit]`. Veridise audit of Semaphore Groups v3, 16 person-weeks, report "COMPLETED January 5, 2023" `[F S29b: veridise.com/?p=10962]`. Semaphore 4.0.0 audit PDF exists `[S29c: semaphore.pse.dev/Semaphore_4.0.0_Audit.pdf]`; auditor not confirmed (PDF body not parseable). No Trail of Bits audit cited. | S29a, S29b, S29c |
| Maturity / last release | Repo: releases empty `[F S4]`. | S4 [F] |
| Licence (SPDX) | MIT `[F S4]` | S4 [F] |
| Rust compat | A third-party Rust crate `semaphore-rs` exists `[search, docs.rs]`; its use of ark-groth16 `[UNVERIFIED]`. | — |
| Browser compat | JS proof package exists `[search S29]` | S29 [search] |
| Performance | `[UNVERIFIED]` | — |

**Relevance to QuietVote (QV-F02).** Nullifier design would give one ballot per scope but needs a SNARK stack with trusted setup. That conflicts with the "established libraries, no new primitives" rule and R-01's poor-fit assessment for SNARK membership (`docs/research/R-01 §6`, item 3). Research only; no adoption recommended.

### 2.8 Anonymous credentials (research only)

| Item | Fact | Source |
|---|---|---|
| RSA blind signatures | RFC 9474, October 2023, Informational `[F S28]` | S28 [F] |
| ristretto255 | RFC 9496, December 2023, Informational `[F S27]` | S27 [F] |
| Use in PR #71 | Phase-2 blind-signature hook only, not implemented `[PR71 docs/16 §5.21]` | PR71 |

Idemix, BBS-family and Privacy Pass were not researched in depth in this pass `[UNVERIFIED]`.

---

## 3. FHE / MPC (OpenFHE, TFHE-rs) — QV-F04 only

| System | Licence / terms | Fact | Source |
|---|---|---|---|
| OpenFHE | BSD-2-Clause `[F S5b, LICENSE]` | "Open-Source Fully Homomorphic Encryption Library". About text states "current version is 1.6.1 (released on October 9, 2026)" `[F S5]`, page-stated only. No audit or production statement on page `[F S5]`. | S5, S5b [F] |
| TFHE-rs | BSD-3-Clause-Clear `[F S6]` | Pure Rust. FAQ: free for development, research, prototyping; commercial use needs Zama's patent licence; all Zama technologies patented `[F S6]`. "Mitigation for side-channel attacks has not yet been implemented" `[F S6]`. v1.0.0, Feb 2025 `[F S6 reviewer]`. | S6 [F] |

**Assessment.** For QV-F01 (yes/no, approval, plurality with additive tally), threshold additive ElGamal suffices: sum ciphertexts, then bounded discrete log (`docs/16` §5.15–5.18). FHE is needed only for QV-F04 comparisons on encrypted intermediates. TFHE-rs's commercial patent licence and missing side-channel mitigation argue against it now. FHE does not prove correct tally (PR #96 QV-F04). MPC is out of scope for M1–M3.

---

## 4. Cross-cutting limitations

- **Coercion.** Only Civitas has a primary design claiming coercion resistance in this table. BeleniosRF (receipt-free variant of Belenios, `[M]`) is a related line. Both need a trusted registration channel and/or anonymous channel. QuietVote's non-claims (`docs/16` §5.22, ADR-008) stand.
- **Vote-selling and bribery.** Distinct from coercion. Receipts, verifiable audit codes and revoting interact with buying. Not addressed by any candidate here `[UNVERIFIED]`.
- **Compromised voter devices.** Helios client-delivery trust (server-served JS) `[M, R-01 §1.1]`. Swiss Post cast-as-intended failures `[search S20]`. Belenios does not guarantee cast-as-intended `[search]`. Benaloh audits help only if enough voters audit.
- **Trustee collusion.** Secrecy requires fewer than t colluders (`docs/16` §5.22). Collusion at or above t reveals individual ballots. Holds for every candidate.
- **Operational trust and bulletin-board equivocation.** The board operator can censor, reorder, or show different views to different voters (split view) unless monitored (QV-18). Helios 2025 IACR election: lost trustee key ended the election `[S25 secondary]`.
- **Denial of service and rate limits.** QV-F08 requires rate limits without identity-ballot linkage. No candidate here addresses this `[UNVERIFIED]`.
- **Small-group inference.** Tallies over small groups reveal individual votes for any additive scheme. PR #96 QV-F05 names this risk.
- **Network and metadata observers.** Anonymity from network observers is not established by any candidate here (QV-F02 non-claim).
- **Post-quantum and long-term privacy.** DDH-based ballot secrecy is not claimed to survive a quantum adversary (`docs/16` ADR-013 and §5.22 "Not claimed"). No candidate here addresses this.
- **Ballot encryption alone does not establish integrity.** Verifiability needs proofs, board checks, and independent verifiers. The Swiss Post 2020 finding and the Helios 2012 analysis were proof-construction failures, not ElGamal breaks `[search S20, S21]`.
- **Availability.** Fewer than t online trustees means no tally (`docs/16` §5.17). Lost-key failure is the observed real-world mode `[S25 secondary]`.

---

## 5. Gaps and unverifiable items

- Unparseable PDFs: S12 body, S14 (Belenios certification), S18 (Swiss Post Scope 3), S23 (Helios 2008), S24 (CSF 2011/21 papers), S13 (NordSec 2020). Their claims are `[search]` or `[UNVERIFIED]`.
- Blocked pages: IACR 2025 announcement (403); INRIA GitLab threshold page (Anubis); SSTIC 2024 article (403/binary); Semaphore trusted-setup page (404); crates.io electionguard (404).
- GitHub API (`gh api`, `api.github.com`) returned 403 for candidate repos in this session. Release and commit dates come from github.com HTML only, and several are missing.
- No primary-source performance numbers for any candidate.
- Context7 not used: no library API is written or stated, beyond PR #71's pinned `@noble/*` versions.

---

## Appendix A — Sources

Access date for all: 2026-12-16 (UTC). `[F]` = fetched text; `[search]` = search snippet; "reviewer" = reviewer fetch recorded in `<session-scratch>/evidence/REVIEW-B6-CRYPTO-{1,2}/notes.txt`.

| ID | URL | How obtained | Outcome |
|---|---|---|---|
| S1 | https://github.com/benadida/helios-server | F | Apache-2.0; 1,175 commits; releases empty; one-line README; no trustee text |
| S2 | https://github.com/microsoft/electionguard ; raw LICENSE | F | MIT |
| S3 | https://github.com/glondu/belenios | F | AGPL-3.0 with OpenSSL exemption; 5,704 commits; releases heading empty (mirror) |
| S3b | https://gitlab.com/vcast.vote/belenios/-/tags | F (reviewer) | Tags 3.4.0 (24 Nov 2026), 3.3.0 (02 Jul 2026), 3.2.0 (28 Apr 2026), 3.1 (22 May 2025), 3.0 (08 Oct 2024); mirror, upstream status unverified |
| S4 | https://github.com/semaphore-protocol/semaphore | F | MIT; no audit or setup text; releases empty |
| S5 | https://github.com/openfheorg/openfhe-development | F | About: "current version is 1.6.1 (released on October 9, 2026)"; no audit statement |
| S5b | https://github.com/openfheorg/openfhe-development/blob/main/LICENSE | F (reviewer) | BSD 2-Clause |
| S6 | https://github.com/zama-ai/tfhe-rs | F | BSD-3-Clause-Clear; patent and commercial terms; side-channel mitigation not implemented |
| S7 | https://github.com/microsoft/electionguard-rust | F | MIT; "INCOMPLETE, EXPERIMENTAL"; targets 2.1.0; 58 commits (reviewer) |
| S8 | https://github.com/microsoft/electionguard-python | F | MIT; "reference implementation"; spec badge 0.95.0 |
| S9 | https://github.com/microsoft/electionguard-cpp | F | MIT; "pre-release software ... should not be used for production applications"; spec 0.95.0 |
| S10 | https://www.electionguard.vote/spec/ | F | Spec versions 2.1, 2.0, 1.1, 1.0, 0.95, 0.85; no dates |
| S11 | https://github.com/microsoft/electionguard/releases | F | v2.1 (15 Aug), v2.0 (05 Sep), v1.1 (25 Aug), v1.0 (28 Jan), v0.95.0 (28 Sep), v0.85.0 (18 Sep); years not shown |
| S12 | https://www.usenix.org/conference/usenixsecurity24/presentation/benaloh | search + reviewer | Title and venue confirmed; pp. 5485–5502; PDF body not parsed |
| S13 | https://eprint.iacr.org/2020/1477 | search | Haines, Goré, Stodart machine-checked universal verifiability |
| S14 | SSTIC 2024 Belenios certification article (sstic.org) | search | Scope 35 days (25+10); PDF not parsed |
| S15 | https://fc23.ifca.ai/voting/papers/CDGG23.pdf | search | ProVerif analysis; pre-1.13 failures (snippet) |
| S16 | https://hal.archives-ouvertes.fr/hal-01900081 | search | Machine-checked Belenios proofs (2018) |
| S17 | https://www.bk.admin.ch/en/examination-of-systems | F | Examinations listed; Scope 4 27.08.2026; Scope 3 (Post) 16.12.2025 under Jan 2026; source-code publication requirement; text says "Since July 2021" |
| S18 | Scope 3 (Post) report PDF, bk.admin.ch | Unparseable | Contents not read |
| S19 | https://www.admin.ch/gov/en/start/documentation/media-releases.msg-id-74307.html | F | Dated 12 March 2019; significant flaw on universal verifiability. Intrusion-test figures from search |
| S20 | https://computer.org/csdl/proceedings-article/sp/2020/349700b042/1j2Lg4wdalG | search | IEEE S&P 2020, DOI 10.1109/SP40000.2020.00048 |
| S20b | https://openprivacy.ca/research/HowNotToProveYourElectionOutcome-IEEESP2020/ | F | Title "How Not To Prove Your Election Outcome"; quote verbatim |
| S21 | https://rd.springer.com/chapter/10.1007/978-3-642-34961-4_38 ; https://eprint.iacr.org/2016/771 | search | Bernhard, Pereira, Warinschi, ASIACRYPT 2012, weak vs strong FS |
| S22 | https://web.eecs.umich.edu/~bchandra/courses/papers/Clarkson_Civitas.pdf | search | Clarkson, Chong, Myers, IEEE S&P 2008, pp. 354–368 |
| S22b | https://www.cs.cornell.edu/projects/civitas/ | F (reviewer) | Lists tech report "Civitas: Implementation of a Threshold Cryptosystem"; no licence stated |
| S23 | https://static.usenix.org/event/sec08/tech/full_papers/adida/adida.pdf | search, title only | Helios 2008; PDF not parsed |
| S24 | https://satoss.uni.lu/jun/papers/CSF21.pdf | search | Tamarin analysis (snippet); CSF 2011 secrecy result also from search, no URL retained |
| S25 | https://www.theregister.com/2025/11/24/cryptologic_research_election_rerun/ | F (reviewer) | Helios; trustee lost key; voided; rerun 21 Nov–20 Dec 2025; "plans to adopt a two-out-of-three threshold". Secondary source. IACR primary https://iacr.org/elections/2025/announcement.html returned 403 |
| S25b | https://www.schneier.com/blog/archives/2025/11/iacr-nullifies-election-because-of-lost-decryption-key.html | search | Corroborates S25 |
| S26 | https://github.com/verificatum/verificatum-vmn | F | "VMN was completed 2008"; OpenJDK 10+; licence not on README |
| S26b | https://github.com/verificatum/verificatum-vmn/blob/master/LICENSE | F (reviewer) | MIT, "Copyright 2008-2019 Douglas Wikstrom" |
| S27 | https://www.rfc-editor.org/rfc/rfc9496 | F | RFC 9496, Dec 2023, Informational |
| S28 | https://www.rfc-editor.org/rfc/rfc9474 | F | RFC 9474, Oct 2023, Informational |
| S29 | https://docs.semaphore.pse.dev/glossary | F (reviewer) | Nullifier definition |
| S29a | https://docs.semaphore.pse.dev/V1/audit | F (reviewer) | ABDK Consulting audit; undated |
| S29b | https://www.veridise.com/?p=10962 | F (reviewer) | Veridise Groups v3; 16 person-weeks; COMPLETED January 5, 2023 |
| S29c | https://semaphore.pse.dev/Semaphore_4.0.0_Audit.pdf | F (metadata only, reviewer) | Auditor not confirmed |
| S29d | https://docs.semaphore.pse.dev/trusted-setup (and /V4/trusted-setup) | 404 (reviewer) | Not available |
| S30 | `git show origin/docs/owner-crypto-direction-20261210:docs/future/CRYPTOGRAPHIC-ROADMAP.md` | local git | QV-F01..F08, reuse candidates, milestones M1–M6 |
| S31 | PR #71 head `891092b` (read-only copy `.../wt/pr71-ro`): `docs/16`, `docs/20`, `docs/17`, `docs/07`, `docs/decision-log.md`, `docs/research/R-01-*.md`, `packages/crypto/package.json`, `packages/crypto/src/*.ts`, `packages/web/e2e/receipt-standing.ts`, `packages/web/test/app-precompile.test.ts`, `docs/30` | local read | Baseline §1; bundle ceilings in B7 |
| S32 | https://gitlab.inria.fr/gaudry/belenios/-/blob/master/doc/election_test_scenario_4_specification.md | search (page now Anubis-blocked) | Threshold procedure; not re-verifiable |
| S-none | "No audit found" statements | search | Absence of evidence from limited search; not proof of absence |

**Not fetchable / not verified:** S12, S14, S18, S23, S24 PDF bodies; S13 PDF; IACR primary; INRIA GitLab; Semaphore trusted-setup; Semaphore 4.0.0 auditor; Civitas licence; Swiss Post licence; all performance figures.

---

## Appendix B — Sourced-cell count

Count method: each criterion row in the §2 and §3 tables is counted as sourced if its fact or source cell carries `[F]`, `[search]`, `[M]`, `[PR71`, or a source ID. Rows that carry only `[UNVERIFIED]` or `—` count as unsourced. Result: **80 of 115 rows carry any source tag (69.6%)**, of which only **38 of 115 (33%) are fetched primary sources (`[F]`)**. The remaining 42 sourced rows rely on search snippets (`[search]`), memory (`[M]`), or PR #71 text. The headline 69.6% is therefore not a primary-source figure; the fetched-primary share is the one to use. Both are below the 80% acceptance target for primary sourcing. The shortfall is mainly unfetched criteria (performance, browser, Rust, election types, tally arithmetic, invalid ballots) for Helios, ElectionGuard, Belenios, Swiss Post, Verificatum and Civitas. Closing it needs primary fetches (blocked for several repos; see §5). Note that `[search]` cells are not primary-sourced. Re-run the count after any edit.
