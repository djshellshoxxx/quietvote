# CRYPTO-LANDSCAPE — E2E-verifiable voting systems for QuietVote encrypted tally

**Status:** Research only. No suite chosen. No code. Licence not decided.
**Task:** B6-CRYPTO-RESEARCH (lane B6; input to B7 qualification plan).
**Access date for all sources:** 2026-12-16 unless a row says otherwise.
**Companion docs:** `docs/decisions/DR-CRYPTO-001.md` (owner decision record), `docs/research/B7-encrypted-tally-qualification-plan.md`.
**Read-only inputs:** PR #71 head `891092bf3f4d3443f6e97ef4cdfe022d3211876c` (copy at `/tmp/claude-0/s/533104602673/scratchpad/wt/pr71-ro`); PR #96 roadmap `origin/docs/owner-crypto-direction-20261210:docs/future/CRYPTOGRAPHIC-ROADMAP.md` (QV-CRYPTO-01).

**Legend.** `[S#]` = source ID in Appendix A (URL, access date, fetch outcome). `[UNVERIFIED]` = not confirmed from a primary source in this session. Facts marked `[S#, search]` come from a search-result snippet, not a fetched page; treat them as leads to re-check before citing externally. Where a PDF could not be parsed, only its metadata or the search snippet is used and this is stated.

---

## 0. Scope and what this document is not

- Compares the candidates in the brief against QuietVote's approved direction: threshold additive ElGamal, yes/no, approval, plurality first (QV-F01).
- Does **not** decide suite, licence, or whether to reuse code. Those are owner decisions (see DR-CRYPTO-001).
- Does **not** claim any system meets coercion resistance for QuietVote's deployment model.
- Performance numbers: none were retrieved from a primary source in this session. All performance cells are `[UNVERIFIED]`.

---

## 1. What PR #71 already implements (baseline for comparison)

Source: PR #71 head `891092b` (read-only copy). Files cited are under `packages/crypto/src/` unless noted.

| Area | PR #71 current state | Evidence |
|---|---|---|
| Group | ristretto255 (RFC 9496), 32-byte canonical encodings, prime-order ℓ ≈ 2^252 | `docs/16-crypto-protocol.md` §5.2 (QV-16-REQ-001/002); `packages/crypto/src/ristretto.ts`, `elgamal.ts` (55 lines) |
| Primitive library | `@noble/curves` 2.4.0, `@noble/hashes` 2.4.0 (exact pins) | `packages/crypto/package.json` |
| Ballot encryption | ElGamal over ristretto255; placeholder ciphertexts for selection limit | `docs/16` §5.9; `elgamal.ts` |
| Ballot proofs | Chaum–Pedersen sum proof and CDS 0/1 (`cdsProve`/`cdsVerify`); limit statement (`LimitStatement`) | `packages/crypto/src/proofs.ts` (308 lines); `docs/16` §5.10; QV-ADR-P16-3 |
| Fiat–Shamir | Strong FS (statement + commitments hashed); framed hash with label registry | `docs/16` §5.3, §5.4, §11 table "Security parameters"; `packages/crypto/src/transcript.ts` |
| Nonces | Hedged deterministic ξ; CSPRNG plus additional entropy | `docs/16` §5.11; `packages/crypto/src/additional-entropy.ts`, `rng.ts` |
| DKG | Joint-Feldman with commit-then-reveal, PoK per coefficient, DH-reveal complaints | `docs/16` §5.7; `packages/crypto/src/feldman.ts` (89 lines); `proofs.ts` `pokProve`/`pokVerify` |
| Share transport | Ephemeral-static ristretto DH + HKDF-SHA-256 + AES-256-GCM | `docs/16` QV-ADR-P16-6; `packages/crypto/src/share-cipher.ts`, `bundle-cipher.ts` |
| Trustee decryption | Partial decryption with Chaum–Pedersen proof; Lagrange t-of-n; no compensation | `docs/16` §5.16–5.17; `proofs.ts` |
| Discrete log | Baby-step giant-step bounded by `V` (≤ 10^6 stated) | `packages/crypto/src/dlog.ts` (40 lines); `docs/16` §5.18 |
| Spoil / cast-or-audit | Benaloh challenge; tracking code ≥130 bits shown | `docs/16` §5.13; §5.22 |
| Election types | yes-no, single-choice, approval, k-of-n in suite v1; ranked gated to Phase 2 | `docs/20-voting-methods.md` §5, §0 "Names conformed to QV-16" |
| Threat stance | Coercion resistance and receipt-freeness **not claimed** (ADR-008) | `docs/16` §11; `docs/07-threat-model-security.md` (property-first analysis) |
| Licence (PR #71) | AGPL-3.0-or-later in `packages/crypto/package.json`; main has no licence (unresolved) | `packages/crypto/package.json`; brief |

**Mapping to candidates (what each candidate would add or replace).**

| PR #71 component | Helios | ElectionGuard | Belenios | Verificatum | Civitas | Semaphore |
|---|---|---|---|---|---|---|
| ristretto255 + noble | Different group/stack (Helios uses classic ElGamal `[UNVERIFIED params]`) | Spec 2.x uses its own group definitions `[UNVERIFIED — not fetched]` | ElGamal-family `[UNVERIFIED params]` | Mixnet over ElGamal `[S26]` | ElGamal `[S22 abstract, paper]` | Baby Jubjub/EdDSA + Poseidon, Groth16 `[S29]` |
| Threshold DKG | Trustee keys (admin default) `[UNVERIFIED]` | Guardians, spec-defined DKG `[S10 spec list; detail UNVERIFIED]` | Threshold trustees (U of T) `[S32, search]` | Distributed by design `[S26]` | Not threshold-based in original paper `[UNVERIFIED]` | N/A |
| Strong FS | **Weak FS** in older Helios; fixed by strong FS variant `[S21]` | Spec-defined `[UNVERIFIED detail]` | Helios-C lineage; fix history in 2022 analyses `[S15, search]` | N/A | N/A | Groth16 SNARK, no FS hash of the same type `[UNVERIFIED]` |

---

## 2. Comparison tables

### 2.1 Helios (benadida/helios-server; Helios 2008 design)

| Criterion | Fact | Source |
|---|---|---|
| Security assumptions | Additive/exponential ElGamal + CDS-style proofs; formal ballot-secrecy analysis (2011) concludes current implementation satisfies ballot secrecy under the authors' model, with non-standard assumptions `[S24, search]`. Exact assumptions `[UNVERIFIED]`. | S23, S24 |
| Ballot privacy | Ballot secrecy analysed (CSF 2011) `[S24, search]`. Ballot copy/replay attack in Helios 2.0 `[R-01 §1.1, search-level, UNVERIFIED primary]`. | S24 |
| Tally correctness | Homomorphic tally for single-choice/approval; decryption by trustees/admin `[S23 title; detail UNVERIFIED]`. | S23 |
| Eligibility | Credential authority / voter list administered by election admin `[UNVERIFIED primary text]`. | — |
| Individual verifiability | Voter can check own ballot on bulletin board (open audit) `[S23 title "Open-Audit Voting"; detail UNVERIFIED]`. | S23 |
| Universal verifiability | Public bulletin board and open audit; Tamarin analysis (2021) finds attacks/gaps under some corruption patterns `[S24, search]`. | S24 |
| Trustee / threshold | Fetched README gives no trustee or threshold detail (one-line description only) `[S1]`. Threshold support in helios-server `[UNVERIFIED]`. | S1 |
| Coercion / receipt-freeness | Not claimed in Helios design `[UNVERIFIED primary quote]`. Revote-based mitigation discussed generically `[R-01]`. | — |
| Availability | Trustee key loss ends an election: IACR 2025 leadership election voided, rerun after a trustee lost a key; IACR moved to 2-of-3 `[S25, search]`. | S25 |
| Audit history | No third-party security audit of the code or deployment found `[search; S-none]`. Academic formal analyses only (CSF 2011, CSF 2021 Tamarin `[S24, search]`). | S24 |
| Maturity / last release | Repo: 1,175 commits shown; no release tags shown on releases page; last commit date not shown by WebFetch `[S1]`. Last release date `[UNVERIFIED]`. | S1 |
| Licence (SPDX) | Apache-2.0 `[S1]` | S1 |
| Rust compat | No Rust crate known; server is web app `[UNVERIFIED]`. Repo topics list `javascript`, `python` `[S1]`. | S1 |
| Browser compat | Helios described as web-based voting `[S23 title]`; client-JS served from server (client-trust issue `[R-01 §1.1, UNVERIFIED primary]`). | S23 |
| Performance | `[UNVERIFIED]` | — |
| Invalid ballots | `[UNVERIFIED]` | — |
| Election types | Single-choice, approval (homomorphic) `[R-01 §1.1, UNVERIFIED primary]` | — |
| Tally arithmetic | Additive ElGamal, discrete-log recovery of small counts `[UNVERIFIED]` | — |
| Failure recovery | Lost trustee key ends election (IACR 2025) `[S25]` | S25 |

### 2.2 ElectionGuard (Microsoft; spec + implementations)

| Criterion | Fact | Source |
|---|---|---|
| Security assumptions | Spec-defined; design paper at USENIX Security 2024 `[S12, search-level title/venue]`. Exact assumptions `[UNVERIFIED — PDF not parseable]`. | S12 |
| Ballot privacy | `[UNVERIFIED — PDF not parseable]` | S12 |
| Tally correctness | Machine-checked proof of universal verifiability of spec transcripts (Haines, Goré, Stodart, NordSec 2020) `[S13, search]`. Scope is verifiability of transcripts, not implementation security `[S13, search]`. | S13 |
| Eligibility | Spec-defined manifest/roll `[UNVERIFIED detail]`. | — |
| Individual / universal verifiability | Spec defines verification; machine-checked universal verifiability `[S13]`. | S13 |
| Trustee / threshold | Guardians with threshold; spec 2.x includes guardian records and three guardian key sets (2.1 changes) `[S10 list; search summary of 2.1 changes, UNVERIFIED detail]`. | S10 |
| Coercion / receipt-freeness | Not a stated property `[UNVERIFIED]`. Spec publishes spoiled ballots in clear (design lesson) `[R-01 §1.2, UNVERIFIED primary]`. | — |
| Availability | `[UNVERIFIED]` | — |
| Audit history | No independent security audit report found for spec 2.0 or implementations `[search, S-none]`. Formal verification (Haines et al. 2020) `[S13]`. | S13 |
| Maturity / last release | Spec list: 2.1, 2.0, 1.1, 1.0, 0.95, 0.85; dates not shown `[S10]`. Core repo releases page: v2.1 (15 Aug), v2.0 (05 Sep), v1.1 (25 Aug); years not shown `[S11]` → year `[UNVERIFIED]`. | S10, S11 |
| Licence (SPDX) | MIT for the core repo and linked projects `[S2]`. | S2 |
| Rust compat | `microsoft/electionguard-rust`: MIT `[S7]`; "INCOMPLETE, EXPERIMENTAL" status; targets ElectionGuard **2.1.0** `[S7]`; no crates.io package statement `[S7]`. Python reference: MIT, spec badge 0.95.0, "reference implementation" `[S8]`. C++ `electionguard-cpp`: MIT, **pre-release, not for production**, spec 0.95.0 `[S9]`. | S7, S8, S9 |
| Browser compat | `[UNVERIFIED]` | — |
| Performance | `[UNVERIFIED]` | — |
| Invalid ballots | Spec-defined rejection `[UNVERIFIED detail]`. | — |
| Election types | Ballot = contests with selections and placeholders (per spec 1.x/2.x) `[UNVERIFIED primary]`. PR #71 QV-ADR-P16-3 mentions ElectionGuard 2.0 range-proof direction `[docs/16 §13 OQ-3, PR71]`. | PR71 |
| Tally arithmetic | Additive ElGamal `[UNVERIFIED primary]`. | — |
| Failure recovery | Compensated decryption with backup shares (PR #71 says so: `[docs/16 §5.17, UNVERIFIED-OFFLINE]`). | PR71 |

### 2.3 Belenios (glondu/belenios; INRIA lineage)

| Criterion | Fact | Source |
|---|---|---|
| Security assumptions | Helios-like ElGamal and proofs; "partly implements the Helios-C protocol" `[S3]`. Exact assumptions `[UNVERIFIED]`. | S3 |
| Ballot privacy | Machine-checked privacy and verifiability proofs (2018), covering a system used in >200 elections `[S16, search]`. ProVerif analysis (Cortier–Debant, 2022/2023) found some verifiability/privacy failures in versions before 1.13 under certain corruption cases `[S15, search]`. | S15, S16 |
| Tally correctness | Verifiability proofs `[S16]`; corruption-case failures before 1.13 `[S15]`. | S15, S16 |
| Eligibility | Registrar/credential authority per voter; trusted for eligibility, not secrecy `[R-01 §1.3, UNVERIFIED primary]`. | — |
| Individual / universal verifiability | Verifiable system per README `[S3]`; formal verifiability analysis `[S15, S16]`. | S3 |
| Trustee / threshold | Threshold trustees: "A threshold of U trustees are needed (among all T trustees, with U <= T) to validate the vote" `[S32, search from INRIA GitLab test scenario]`. README (fetched page) describes trustees collectively decrypting `[S-belenios-README]`. Feature status across releases `[UNVERIFIED]`. | S32 |
| Coercion / receipt-freeness | BeleniosRF receipt-free variant (CCS 2016) `[R-01 §1.3, UNVERIFIED primary]`. Mainline Belenios coercion-resistance `[UNVERIFIED]`. | — |
| Availability | Threshold U of T; liveness depends on U online trustees `[S32, search]`. | S32 |
| Audit history | Security certification campaign under French first-level certification (SSTIC 2024), time-boxed 35 days (25 technical + 10 crypto) `[S14, search]`. Findings `[UNVERIFIED — PDF not parseable]`. No public Belenios audit report URL found. | S14 |
| Maturity / last release | Repo: 5,704 commits shown; releases page empty `[S3]`. Version "2.4" stated in 2024 SSTIC paper `[S14, search]`. Last release date `[UNVERIFIED]`. | S3, S14 |
| Licence (SPDX) | AGPL-3.0 (with OpenSSL linking exemption as stated on repo) `[S3]`. | S3 |
| Rust compat | Implementation language `[UNVERIFIED]` (file names suggest OCaml; not stated on fetched page). No native Rust. | S3 |
| Browser compat | `[UNVERIFIED]` | — |
| Performance | Used in >200 elections `[S16, search]`; numbers `[UNVERIFIED]`. | S16 |
| Invalid ballots | `[UNVERIFIED]` | — |
| Election types | Votes with questions; tally types `[UNVERIFIED primary]`. | — |
| Tally arithmetic | ElGamal homomorphic tallies `[UNVERIFIED primary]`. | — |
| Failure recovery | Threshold setup/decryption procedure `[S32]`. | S32 |

### 2.4 Swiss Post e-voting (sVote / Scytl lineage)

| Criterion | Fact | Source |
|---|---|---|
| Security assumptions | sVote proofs built on Fiat–Shamir with implementation errors `[S20, search]`. Trapdoor-commitment finding in Bayer–Groth proofs (Lewis, Pereira, Teague 2019) `[R-01 §1.6, M — not re-fetched]`. | S20 |
| Ballot privacy | Not stated in sources retrieved `[UNVERIFIED]`. | — |
| Tally correctness | Fake proofs of accurate outcome found (Haines et al. 2020): "could be used to produce a fake proof of an accurate outcome" `[S20, search]`. | S20 |
| Eligibility | `[UNVERIFIED]` | — |
| Individual / universal verifiability | 2019 public intrusion test: a significant flaw on universal verifiability found 12 March 2019; second flaw later `[S19, search]`. | S19 |
| Trustee / threshold | `[UNVERIFIED]` | — |
| Coercion / receipt-freeness | `[UNVERIFIED]` | — |
| Availability | Post withdrew/suspended its individually verifiable system in 2019 after the audit: Swiss Post press title "Ballot box not hacked, errors in the source code — Swiss Post temporarily suspends its e-voting system" `[S19, search]`. Swiss authorities decided not to offer the system for the next May elections, citing reassessment of its security `[S20, search; year of the May election not stated in snippet]`. Current status: page does not state whether in use `[S17]`. | S17, S19, S20 |
| Audit history | Public intrusion test 25 Feb–24 Mar 2019; 173 findings, 16 confirmed, none critical `[S19, search]`. Independent examinations commissioned since July 2021 `[S17]`. Scope 4 report dated 27.08.2026, published 28 August 2026 `[S17]`. Scope 3 report file dated 16.12.2025 `[S18 URL, PDF not parseable]`. An additional search summary mentions a March 2026 audit of e-voting 1.5.3.2 `[search summary — conflicts with S18 date; UNVERIFIED]`. | S17, S18, S19 |
| Maturity / last release | Source code published per cantonal requirement `[S17]`. Versions `[UNVERIFIED]`. | S17 |
| Licence (SPDX) | `[UNVERIFIED]` (GitLab repository referenced on S17; licence not fetched). | — |
| Rust compat | `[UNVERIFIED]` | — |
| Browser compat | `[UNVERIFIED]` | — |
| Performance | `[UNVERIFIED]` | — |
| Invalid ballots | `[UNVERIFIED]` | — |
| Election types | Swiss cantonal elections and referendums `[UNVERIFIED primary]`. | — |
| Tally arithmetic | `[UNVERIFIED]` | — |
| Failure recovery | `[UNVERIFIED]` | — |

**Lesson (directly relevant):** the Haines et al. finding is an implementation/specification error in Fiat–Shamir/proof handling, not a break of ElGamal. QuietVote's strong-FS and statement-hashing rules (`docs/16` §5.3–5.4) address this class, but only independent review confirms it (`[S20]`).

### 2.5 Verificatum (mixnet and distributed tallying)

| Criterion | Fact | Source |
|---|---|---|
| Security assumptions | Provably secure, universally verifiable distributed mix-net over ElGamal `[S26]`. | S26 |
| Ballot privacy | Mixnet unlinkability; exact assumptions `[UNVERIFIED]`. | — |
| Tally correctness | Universal verifiability by design `[S26]`. | S26 |
| Eligibility | Out of scope of the mixnet `[UNVERIFIED]`. | — |
| Individual / universal verifiability | Universal `[S26]`; individual `[UNVERIFIED]`. | S26 |
| Trustee / threshold | Fully distributed mixers (no single trusted shuffler) `[S26]`. | S26 |
| Coercion / receipt-freeness | Not claimed `[UNVERIFIED]`. | — |
| Availability | `[UNVERIFIED]` | — |
| Audit history | Not found in this session `[S-none]`. | — |
| Maturity / last release | README: "VMN was completed 2008" `[S26]`; release/version not stated on page `[S26]`. Project site verificatum.org `[S26, search]`. | S26 |
| Licence (SPDX) | Not stated on fetched page `[UNVERIFIED]`. | S26 |
| Rust compat | No Rust. Build needs OpenJDK 10+ `[S26]`. | S26 |
| Browser compat | No browser client shown `[UNVERIFIED]`. | — |
| Performance | `[UNVERIFIED]` | — |
| Invalid ballots | `[UNVERIFIED]` | — |
| Election types | Generic mixnet; ballot representation depends on usage `[UNVERIFIED]`. | — |
| Tally arithmetic | Mixing + decryption, not additive `[UNVERIFIED]`. | — |
| Failure recovery | `[UNVERIFIED]` | — |

**Relevance.** Mixnet tallying supports richer rules (ranked, STV-style) than additive ElGamal, which QV-F04 defers. It does not match QV-F01's additive aggregate-only tally, and it adds shuffle-proof complexity.

### 2.6 Civitas (coercion-resistant remote voting)

| Criterion | Fact | Source |
|---|---|---|
| Security assumptions | Security proofs for design; information-flow analysis for implementation `[S22, search]`. | S22 |
| Ballot privacy | Coercion-resistant design `[S22, search: "first electronic voting system that is coercion-resistant, universally and voter verifiable, and suitable for remote voting"]`. | S22 |
| Tally correctness | Universal verifiability `[S22]`. | S22 |
| Eligibility | Registration with credentials and a registrar `[UNVERIFIED primary; JCJ lineage R-01 §1.4, M]`. | — |
| Individual / universal verifiability | Voter-verifiable and universally verifiable `[S22]`. | S22 |
| Trustee / threshold | Distributed tellers `[UNVERIFIED]`. | — |
| Coercion / receipt-freeness | Coercion-resistant `[S22]`. Costs: quadratic tally in submitted ballots in JCJ design `[R-01 §1.4, M]`. | S22 |
| Availability | Requires anonymous channel and trusted untappable registration channel `[R-01 §1.4, M]`. | — |
| Audit history | No third-party audit found `[S-none]`. | — |
| Maturity / last release | Research prototype `[UNVERIFIED]`. | — |
| Licence (SPDX) | `[UNVERIFIED]` | — |
| Rust / browser | `[UNVERIFIED]` (Java/Python prototype not verified) | — |
| Performance | Quantitative tradeoff evaluation exists in paper `[S22, search]`; numbers `[UNVERIFIED]`. | S22 |
| Invalid ballots | `[UNVERIFIED]` | — |
| Election types | Single/multi choice `[UNVERIFIED]`. | — |
| Tally arithmetic | Mix/decrypt based `[UNVERIFIED]`. | — |
| Failure recovery | `[UNVERIFIED]` | — |

**Relevance.** Only candidate here with a published coercion-resistance design. Costs (quadratic tally, anonymous channel, untappable registration) conflict with QuietVote's "no mandatory identity" and availability goals (`docs/16` §11 non-claims). Useful as a limits reference, not as the default path.

### 2.7 Semaphore (eligibility / nullifiers; research only)

| Criterion | Fact | Source |
|---|---|---|
| Security assumptions | Zero-knowledge group membership; Groth16 proofs `[S4, S29]`. Trusted setup: "1 of N honest participant" assumption (V4 docs) `[S29, search]`. Circuit change needs new setup `[S29, search, third-party]`. | S4, S29 |
| Ballot privacy | Not a voting protocol; anonymity of group membership `[S4]`. | S4 |
| Tally correctness | N/A. | — |
| Eligibility | Group (Merkle tree) membership proof `[S4]`. | S4 |
| Individual / universal verifiability | N/A (no tally). | — |
| Trustee / threshold | Trusted setup ceremony, not a trustee threshold `[S29]`. | S29 |
| Coercion / receipt-freeness | Not a stated property. Nullifier = hash of scope and identity private key (V4 glossary) gives one action per scope; linkability within a scope `[S29, search]`. | S29 |
| Availability | Depends on group tree sync and prover tooling `[UNVERIFIED]`. | — |
| Audit history | Audits not stated on fetched page `[S4]`. | S4 |
| Maturity / last release | Repo release list not shown `[S4]`. Versions V2/V4 docs differ `[S29]`. | S4, S29 |
| Licence (SPDX) | MIT `[S4]`. | S4 |
| Rust compat | Rust crate `semaphore-rs` on docs.rs uses ark-groth16 `[S29, search; third-party crate docs]`. | S29 |
| Browser compat | JS proof package exists `[S29, search]`. | S29 |
| Performance | `[UNVERIFIED]` | — |
| Invalid ballots | N/A. | — |
| Election types | N/A (membership/signalling). | — |
| Tally arithmetic | N/A. | — |
| Failure recovery | Trusted-setup dependency `[S29]`. | S29 |

**Relevance to QuietVote (QV-F02).** Nullifier design would give one-ballot-per-scope. It requires a SNARK stack with trusted setup and a Groth16 circuit, which runs against QuietVote's "no new primitives / established libs" rule and the R-01 finding that the SNARK path has a poor fit (`docs/research/R-01 §6` item 3, PR #71). Research only; no adoption recommended here.

### 2.8 Anonymous credentials (research only)

| Item | Fact | Source |
|---|---|---|
| RSA blind signatures | RFC 9474 "RSA Blind Signatures", Oct 2023, Informational `[S28]`. | S28 |
| Ristretto255 | RFC 9496, Dec 2023, Informational `[S27]`. | S27 |
| Usage in PR #71 | Phase-2 blind-signature token hook only; not implemented `[docs/16 §5.21]`. | PR71 |

Anonymous-credential systems (Idemix, BBS-family, Privacy Pass) were **not** researched in depth in this pass: `[UNVERIFIED — not in scope of the fetched sources]`. The brief permitted research only.

---

## 3. FHE/MPC (OpenFHE, TFHE-rs) — QV-F04 only

| System | Licence / terms | Fact | Source |
|---|---|---|---|
| OpenFHE | BSD-2-Clause `[S5]` | "Open-Source Fully Homomorphic Encryption Library"; version 1.6.1 stated released October 9, 2026 in About `[S5]`; no audit or production-use statement on page `[S5]`. | S5 |
| TFHE-rs | BSD-3-Clause-Clear `[S6]` | Pure Rust TFHE; FAQ: free for development/research/prototyping; commercial use requires Zama patent licence; all Zama technologies patented `[S6]`; "Mitigation for side-channel attacks has not yet been implemented" `[S6]`. | S6 |

**Short assessment.** For QV-F01 (yes/no, approval, plurality; additive tally) threshold additive ElGamal already suffices: the tally is a sum of ciphertexts followed by DLOG on a bounded count (`docs/16` §5.15–5.18). FHE is not needed for that. FHE becomes relevant only for QV-F04 comparisons and eliminations on encrypted intermediate results. Its cost and licence terms (TFHE-rs patent licence for commercial use) and the absence of side-channel mitigation in TFHE-rs make it unsuitable for the current milestone. FHE also does not prove correct tally (PR #96 QV-F04 itself says so). MPC is out of scope for M1–M3.

---

## 4. Cross-cutting limitations (must appear in any owner decision)

- **Coercion.** Only Civitas (and BeleniosRF `[UNVERIFIED mainline]`) have published coercion-resistance designs. All require a trusted registration channel or anonymous channel, or a coercer who cannot demand credentials. QuietVote's non-claims (`docs/16` §11, ADR-008) stand.
- **Compromised voter devices.** Helios's client-delivery trust problem (server-served JS) `[R-01 §1.1]`; Swiss Post cast-as-intended failures `[S20]`. Benaloh audits help only if many voters audit.
- **Trustee collusion.** Threshold secrecy needs `< t` colluders (`docs/16` §5.22). Collusion above `t` reveals individual ballots; this holds for every candidate.
- **Operational trust.** Bulletin-board operator can censor/reorder unless monitored (QV-18). Helios 2024 IACR incident shows key-custody failure ends elections `[S25]`.
- **Small-group inference.** Aggregate tallies of small groups reveal votes. Applies to every additive-tally system; PR #96 QV-F05 names it as a risk.
- **Ballot encryption alone does not establish integrity.** Verifiability needs proofs, board checks, and independent verifiers. Helios and Swiss Post show proof-construction errors, not ElGamal, were the failures `[S20, S24]`.
- **Availability.** t-of-n threshold: fewer than t online trustees means no tally (`docs/16` §5.17). Lost-key failure is the observed real-world mode `[S25]`.

---

## 5. Gaps and what could not be verified

- Most PDF papers (ElectionGuard 2024 design, Belenios certification article, Swiss Post examination reports) could not be parsed by the fetch tool. Only metadata and search snippets were available. Each such claim is marked.
- GitHub `gh api` access to the candidate repositories was refused for this session (HTTP 403, "GitHub access to this repository is not enabled"); api.github.com returned 403 to WebFetch. Release dates and last-commit dates therefore came from github.com HTML only, and several are missing. The owner may request `add_repo` read access to fill those gaps.
- No performance numbers for any candidate were retrieved from a primary source.
- Context7 was not used: no library API is written or stated here beyond PR #71's pinned `@noble/*` versions, which were read from `packages/crypto/package.json`.

---

## Appendix A — Sources

Access date for every row: 2026-12-16. "Fetched" = WebFetch returned page text. "Search" = WebSearch snippet only (page not opened). "Unparseable" = PDF returned binary.

| ID | URL | How obtained | Outcome |
|---|---|---|---|
| S1 | https://github.com/benadida/helios-server | Fetched | Apache-2.0; README "Helios is an end-to-end verifiable voting system."; no releases shown; no commit date shown |
| S2 | https://github.com/microsoft/electionguard | Fetched | MIT; sub-project links; no releases; no spec version statement |
| S3 | https://github.com/glondu/belenios | Fetched | AGPL-3.0; README "partly implements the Helios-C protocol"; no releases; no audit statement |
| S4 | https://github.com/semaphore-protocol/semaphore | Fetched | MIT; "zero-knowledge protocol for anonymous interactions"; no audit/setup/nullifier text on page |
| S5 | https://github.com/openfheorg/openfhe-development | Fetched | BSD-2-Clause; About: version 1.6.1 released October 9, 2026 |
| S6 | https://github.com/zama-ai/tfhe-rs | Fetched | BSD-3-Clause-Clear; FAQ patent/commercial terms; side-channel mitigation not implemented |
| S7 | https://github.com/microsoft/electionguard-rust | Fetched | MIT; "INCOMPLETE, EXPERIMENTAL"; targets ElectionGuard 2.1.0 |
| S8 | https://github.com/microsoft/electionguard-python | Fetched | MIT; spec badge 0.95.0; "reference implementation"; no releases |
| S9 | https://github.com/microsoft/electionguard-cpp | Fetched | MIT; "pre-release software ... should not be used for production"; spec 0.95.0 |
| S10 | https://www.electionguard.vote/spec/ | Fetched | Spec versions 2.1, 2.0, 1.1, 1.0, 0.95, 0.85; no dates; spec PDFs named |
| S11 | https://github.com/microsoft/electionguard/releases | Fetched | v2.1 (15 Aug), v2.0 (05 Sep), v1.1 (25 Aug); years not shown |
| S12 | https://www.usenix.org/system/files/usenixsecurity24-benaloh.pdf | Unparseable; title/venue from search (USENIX Security 2024, Benaloh et al.) | Contents not read |
| S13 | https://eprint.iacr.org/2020/1477 | Search | Haines, Goré, Stodart machine-checked universal verifiability |
| S14 | https://sstic.org/media/SSTIC2024/SSTIC-actes/belenios_the_certification_campaign/SSTIC2024-Article-belenios_the_certification_campaign-bossuat_brocas_kovacs_gaudry_glondu_cortier.pdf | Unparseable; search snippet for scope (35 days, 25+10) | Findings not read |
| S15 | https://fc23.ifca.ai/voting/papers/CDGG23.pdf | Search snippet | ProVerif multi-election analysis; pre-1.13 failures under corruption (snippet-level) |
| S16 | https://hal.archives-ouvertes.fr/hal-01900081 | Search | Machine-checked Belenios privacy/verifiability; >200 elections (snippet-level) |
| S17 | https://www.bk.admin.ch/en/examination-of-systems | Fetched | Examinations since July 2021; Scope 4 report 27.08.2026 published 28 Aug 2026; source code publication requirement |
| S18 | https://www.bk.admin.ch/dam/bk/en/dokumente/pore/E_Voting/Examination_reports_January_2026/Scope%203%20(Post)%20Final%20Report%20Orange%20Cyberdefense%2016.12.2025.pdf.download.pdf/Scope%203%20(Post)%20Final%20Report%20Orange%20Cyberdefense%2016.12.2025.pdf | Unparseable | Contents not read |
| S19 | https://www.admin.ch/gov/en/start/documentation/media-releases.msg-id-74307.html and https://www.bk.admin.ch/bk/en/home/politische-rechte/e-voting/ueberpruefung_systeme/oeffentlicher_intrusionstest.html | Search snippet | 2019 intrusion test dates, 173/16 findings, 12 March 2019 flaw (snippet-level) |
| S20 | https://computer.org/csdl/proceedings-article/sp/2020/349700b042/1j2Lg4wdalG (Haines, Lewis, Pereira, Teague, IEEE S&P 2020, pp. 644-660, DOI 10.1109/SP40000.2020.00048) | Search | Fake-proof finding on sVote; Swiss decision not to offer system in May elections |
| S21 | https://rd.springer.com/chapter/10.1007/978-3-642-34961-4_38 ; https://eprint.iacr.org/2016/771 | Search | Bernhard, Pereira, Warinschi, ASIACRYPT 2012, weak vs strong FS; Helios attacks |
| S22 | https://web.eecs.umich.edu/~bchandra/courses/papers/Clarkson_Civitas.pdf ; https://ecommons.cornell.edu/bitstream/handle/1813/7875/civitas-tr.pdf?sequence=5 | Search | Clarkson, Chong, Myers, IEEE S&P 2008, pp. 354-368; TR 2007-2081 |
| S23 | https://static.usenix.org/event/sec08/tech/full_papers/adida/adida.pdf | Search | Adida, Helios: Web-based Open-Audit Voting, USENIX Security 2008 (title/venue only) |
| S24 | https://satoss.uni.lu/jun/papers/CSF21.pdf (Tamarin analysis, snippet-level). Cortier/Kremer/Warinschi CSF 2011 result is from search snippet only; no URL retained (https://eprint.iacr.org/2020/982 appeared in results but its topic was not confirmed) | Search | Helios ballot-secrecy result (2011); Tamarin analysis of Helios and Belenios (2021) |
| S25 | https://www.schneier.com/blog/archives/2025/11/iacr-nullifies-election-because-of-lost-decryption-key.html ; https://www.theregister.com/2025/11/24/cryptologic_research_election_rerun/ | Search | IACR 2025 Helios election voided after trustee lost key; rerun |
| S26 | https://github.com/verificatum/verificatum-vmn (via www.github.com) ; https://www.github.com/verificatum/verificatum-vmn | Fetched (www.github.com host) | Fully distributed, provably secure mixnet; "completed 2008"; OpenJDK 10+; licence not named |
| S27 | https://www.rfc-editor.org/rfc/rfc9496 | Fetched | RFC 9496, December 2023, Informational |
| S28 | https://www.rfc-editor.org/rfc/rfc9474 | Fetched | RFC 9474, October 2023, Informational |
| S29 | https://docs.semaphore.pse.dev/glossary ; https://docs.semaphore.pse.dev/trusted-setup ; https://docs.rs/semaphore-rs/latest/src/semaphore_rs/protocol/mod.rs.html | Search | Nullifier definition; trusted setup 1-of-N; Groth16 in Rust crate (snippet-level; docs.rs is third-party) |
| S30 | `git show origin/docs/owner-crypto-direction-20261210:docs/future/CRYPTOGRAPHIC-ROADMAP.md` | Local git | QV-F01..F08, reuse candidates, milestones M1..M6 |
| S31 | PR #71 head `891092b` (read-only copy `/tmp/claude-0/s/533104602673/scratchpad/wt/pr71-ro`): `docs/16-crypto-protocol.md`, `docs/20-voting-methods.md`, `docs/17-key-ceremony-trustees.md`, `docs/07-threat-model-security.md`, `docs/decision-log.md`, `docs/research/R-01-cryptographic-protocol-research.md`, `packages/crypto/package.json`, `packages/crypto/src/*.ts` | Local read | Baseline in §1 |
| S32 | https://gitlab.inria.fr/gaudry/belenios/-/blob/master/doc/election_test_scenario_4_specification.md | Search snippet | Threshold U of T trustees procedure (snippet-level) |
| S-none | No source found for "audit history" claims flagged as none | Search | Recorded as absence of evidence, not as proof of absence |

**Not fetchable / not verified:** S12, S14, S18 (PDF binary); candidate release and commit dates (GitHub release/commit pages incomplete; API 403); licences for Verificatum, Civitas prototype, Swiss Post code; all performance figures.

---

## Appendix B — Link extraction (this file)

Recorded in the companion evidence file; see the commit message and `B6` report for the run.
