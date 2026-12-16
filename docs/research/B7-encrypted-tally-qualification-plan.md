# B7 — Encrypted-tally qualification plan (research phase, not yet run)

**Status:** PLAN ONLY. No experiment is run by this document. Blocked on owner decision O1/O5 in `docs/decisions/DR-CRYPTO-001.md`, except the items marked **(unblocked)**.
**Scope:** QV-F01 threshold additive ElGamal (yes/no, approval, plurality). Synthetic data only.
**Evidence basis:** `docs/research/CRYPTO-LANDSCAPE.md`; PR #71 `docs/16-crypto-protocol.md` §5.15–5.18, §5.22.

## 1. Ground rules

- Synthetic voters and ballots only. No real names, roll data, or real election parameters.
- No parameter weakening: group ristretto255 ℓ ≈ 2^252; challenge 252-bit; `t ≥ ⌊n/2⌋+1` tested as a secrecy-warning case, not as a default; no reduced nonce entropy; no skipped proofs in the timed path.
- Measurements are for planning only. No performance claim leaves the repo without an exact-head evidence file.
- Any code run is TDD-gated in its own task; this plan does not authorize new code.
- Heavy commands run under the shared lock (`flock -w 3600 /tmp/claude-0/s/533104602673/scratchpad/heavy.lock <cmd>`), Node with `NODE_OPTIONS=--max-old-space-size=3072`.

## 2. Questions the experiments must answer

| ID | Question | Why it matters | Source anchor |
|---|---|---|---|
| Q1 | Browser cost to encrypt and prove one ballot (yes/no, approval over k options, plurality over m options) | Client feasibility; `docs/16` §12 says tens of ms per ciphertext is the expected bound | `docs/16` §12 (claim is design estimate, not measured) |
| Q2 | Verifier cost per ballot (proof check) and per election at V = 10^3, 10^4, 10^5 | Verifier scalability | `docs/16` §5.15, §5.22 |
| Q3 | Aggregation and BSGS discrete-log cost for tally bound V up to 10^6 | Tally finishing time; `m = 1000` sized baby-step table | `docs/16` §5.18 |
| Q4 | Trustee partial-decryption and proof cost for t-of-n, n ≤ 32 | Trustee laptop feasibility | `docs/16` §5.16–5.17 |
| Q5 | DKG cost (n trustees, t thresholds) and complaint-resolution path under injected misbehaviour | Ceremony duration and adjudication correctness | `docs/16` §5.7 |
| Q6 | Behaviour under missing trustees: any-t reconstruction; failure at `|T_valid| < t` | Availability floor | `docs/16` §5.17 (`E_TALLY_INSUFFICIENT`) |
| Q7 | Correctness: tally equals plaintext count for generated ballots (property test) | Tally correctness | `docs/16` §5.15 |
| Q8 | Negative cases: malformed ciphertext, out-of-range selection-limit violation, duplicate ballot, replayed proof, wrong context binding — each must be rejected | Invalid-ballot handling | `docs/16` §5.20, Appendix B |
| Q9 | Small-group inference demonstration: tallies over groups of size 1–5 reveal individual votes | Makes the risk visible to the owner, not a fix | PR #96 QV-F05; `CRYPTO-LANDSCAPE` §4 |
| Q10 | Browser memory and worker needs for contests with 2, 10, 64 options | Large-contest UX bound (`docs/16` §12) | `docs/16` §12 |

## 3. Experiment matrix (bounded)

| Exp | Inputs (synthetic) | Parameters held fixed | Measured | Pass criterion (planning) |
|---|---|---|---|---|
| E1 | 1 000 generated yes/no ballots | ristretto255; suite `qv1-r255-sha2` | Encrypt+prove time per ballot; verify time per ballot | All proofs accept; tally equals plaintext count |
| E2 | approval over k ∈ {2, 5, 10}, 1 000 ballots each | same | As E1 plus proof size | Same as E1 |
| E3 | plurality over m ∈ {2, 10, 64} | same | As E1; ballot size | Same as E1 |
| E4 | n ∈ {3, 5, 9, 32}, t ∈ {⌊n/2⌋+1, n−1}, V ∈ {10^3, 10^4} | same | DKG time; partial decrypt time; combine time; total tally time | All tallies match plaintext; `|T_valid| < t` case fails with `E_TALLY_INSUFFICIENT` |
| E5 | Injected bad trustee share proof, bad PoK, bad complaint | same | Complaint path time; exclusion effects | Bad trustee excluded; tally still correct when `|qualified| ≥ max(t, ⌊n/2⌋+1)` |
| E6 | BSGS table for V up to 10^6, `m = 1000` | same | Table build and lookup time | `T_o ≤ V` enforced; out-of-range fails `E_DLOG_RANGE` |
| E7 | Negative suite: Q8 cases | same | Reject rate | 100% rejection, error code matches §5.20 |
| E8 | Group-size inference (Q9) with groups 1–5 | synthetic only | Recovered individual votes | Reported as a risk; no mitigation claimed |

## 4. Metrics and reporting

- Median and p95 per operation, with device class and browser build recorded. No numbers without the exact commit hash and command.
- Output to `/tmp/claude-0/s/533104602673/scratchpad/evidence/<TASKID>/` with sha256 in the report; not committed to the repo unless a later task asks.
- Failure mode recorded verbatim (first error line).

## 5. Independent-review hooks

- Every E-case maps to a `docs/16` section so a reviewer can check the expected behaviour against the spec, not against the code.
- Negative cases (E7) must be generated independently of the implementation under test where practical.
- Reviewer gets: this plan, `CRYPTO-LANDSCAPE.md`, `DR-CRYPTO-001.md`, and the evidence files.

## 6. Sequencing

1. **(unblocked)** Read the unparseable sources and record claims in the landscape doc (ElectionGuard 2024 design, Belenios certification article, Swiss Post Scope 3 report).
2. **(unblocked)** Write the reviewer brief for QV-16.
3. **(blocked on O1)** Choose candidate path; only then add code for E1–E8.
4. **(blocked on O5)** Run E1–E3 on PR #71 code in a separate task with TDD and red/green evidence.
5. E4–E6 after E1–E3 pass. E8 last, as a documented risk demonstration.

## 7. Out of scope for B7

- FHE or MPC (QV-F04).
- Weighted voting (QV-F03).
- Credential/nullifier designs (QV-F02, Semaphore research only).
- Any coercion-resistance measurement: no protocol in scope claims it.
- Real-election parameters, real roll sizes, network-level metadata.

## 8. Stop conditions

- Any test requires weakening a parameter in `docs/16` §5.22: stop and report.
- A tally mismatch with no injected fault: stop; treat as a correctness bug, not a performance result.
- Browser memory exceeds limits for contests within `docs/16` §5.22 bounds: report, do not raise bounds.
