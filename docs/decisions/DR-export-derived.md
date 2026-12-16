# DR-export-derived: verification of server-derived records in exports

Issue: #88 (owner decision). Classification: **OWNER-GATED**.
Base: PR #71 head 891092b (read-only tree `pr71-ro`). Paths are PR #71 paths. Not on main.
No executable fixture in this task. A refusal fixture would need an export containing server-derived records; not built.

## 1. Current requirement (verbatim)
- `docs/16-crypto-protocol.md:847-851`: unknown record types and unknown protocol versions are class L (not counted), see "class L" in that section.
- `docs/audits/UNFINISHED_WORK.md:120`: "The protocol deliberately treats them as unknown class L and sets `chk.encoding.canonical=fail`, even when its aggregate verdict is PASS. ... Adopt and validate the board-derived record/author-pin contract in both relevant pipelines before claiming the ordinary final-server flow is verified."
- `docs/rfcs/export-derived-record-contract.md:3` (status): "**Status: proposed; no protocol, authority or compatibility rule is adopted by this document.**"

## 2. Conflicting interpretations
- (A) Keep the strict default: derived records are unknown class L, so ordinary final-server exports are refused for qualified standing.
- (B) Caller-selected verification profile (the RFC): authenticate every board record, validate derived records against independently recomputed data, bind them to a complete board.
- (C) Stop emitting derived records. The audit says dropping them breaks complete-board binding (`UNFINISHED_WORK.md:120`).

## 3. Existing behaviour
- Server emits derived records: `packages/server/src/election.ts:1411-1428` (posts `type: 'tally-aggregate'` after the close checkpoint is witnessed) and `packages/server/src/records.ts:3,22` (`tally-aggregate` authored by the server key, "derived data, recomputable by anyone"). `dec-shares` emission not located **[UNVERIFIED]**.
- TS verifier: a board entry whose body has no string `type` is `noteBad('E_SCHEMA', ...)` at `packages/protocol/src/verify.ts:325-328`. How a well-formed `tally-aggregate` / `dec-shares` body is refused was **not traced** [UNVERIFIED]; the audit (`UNFINISHED_WORK.md:120`) states the result (`chk.encoding.canonical=fail`).
- Python verifier: `verifier-py/qv_verifier/election.py:391-393` and `:421`: a tally record that fails the closed schema is rejected with `E_SCHEMA` (fatal, `chk.encoding.canonical`). Derived records other than `tally` are not examined.
- Result: both verifiers refuse derived records by default (strict).

## 4. Security implications
- Accepting server-derived records without author pinning would let the server inject tally aggregates. The RFC requires author authentication against independently recomputed data. Option (B) is safe only if the pinning and recomputation are both implemented and reviewed.

## 5. Privacy implications
- Derived `dec-shares` records may contain trustee share material. **[UNVERIFIED]** Their exposure in exports has not been analysed in this record.

## 6. Compatibility implications
- Caller-selected profile (B) leaves the strict default unchanged, so existing signed exports keep their current verdict.
- Changing the canonical-encoding class for these records (not proposed) would change verdicts for all existing exports.

## 7. Options
- **A.** Keep strict default; no profile.
- **B.** Adopt the RFC's caller-selected profile, after review.
- **C.** Stop emitting derived records. Rejected by the audit as it breaks complete-board binding.

## 8. Recommended option and why
Keep **A** as the default now. Option **B** only as a separately approved profile after the RFC's review steps. Do not choose **C**: it breaks binding. The owner must decide whether B is to be drafted at all.

## 9. Required owner decision
Do you approve drafting the caller-selected export-derived verification profile in `docs/rfcs/export-derived-record-contract.md` for review, with the strict default unchanged? (yes/no)

## 10. Independent work that may proceed meanwhile
- Build a fixture that refuses a final-server export with derived records (needs a real export; not done).

## 11. Classification
OWNER-GATED.

## 12. [UNVERIFIED] markers
- [UNVERIFIED] `dec-shares` emission location.
- [UNVERIFIED] Privacy exposure of `dec-shares` in exports.
- [UNVERIFIED] Exact text of `docs/16-crypto-protocol.md:847-851` beyond the lines shown in grep output.
