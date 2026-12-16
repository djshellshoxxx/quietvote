# DR-D-96: PY-02 INCOMPLETE verdict

Issue: #86 (owner decision pending). Classification: **OWNER-GATED** (confirmation only). The spec and both code paths already implement INCOMPLETE for an absent tally. The premise in the register is stale.
Base: PR #71 head 891092b (read-only tree `pr71-ro`). Paths are PR #71 paths. Not on main.
Fixture: `protocol/differential/D-96/` (Python executed; TS not executed).

## 1. Current requirement (verbatim)
- `docs/16-crypto-protocol.md:1157` (App. C): "Output: PASS, FAIL or INCOMPLETE with located error codes. CLI exits are 0 for PASS, 1 for FAIL and 3 for INCOMPLETE (QV-ADR-027, PY-02)."
- `docs/16-crypto-protocol.md:1195` (App. C step 22): "An `F`-class error yields FAIL. Otherwise, if `chk.tally.decrypt` is `not_run`, report INCOMPLETE."
- `docs/34-test-vectors-conformance.md:304-306`: "The report verdict is `PASS`, `FAIL` or `INCOMPLETE` (QV-ADR-027, PY-02)." and "An absent tally is incomplete evidence".
- `docs/plan/OPEN-DECISIONS.md:179` (D-96) says Python returns FAIL for a missing tally. **Premise stale** at head (section 3).

## 2. Conflicting interpretations
- (A) INCOMPLETE is a verdict state; an absent tally gives INCOMPLETE; a malformed tally gives FAIL (register recommendation, and now the spec text).
- (B) INCOMPLETE is TS UX only; conformance verdict is PASS/FAIL (`docs/plan/DECISIONS-2026-11-04.md:31-38`, option B). Not adopted in the spec text.

## 3. Existing behaviour
- TS: `packages/protocol/src/verify.ts:593` `if (draft === undefined && tallies.length === 0) return done();` leaves tally checks `not_run`. Verdict at `:193`: `INCOMPLETE` when `chk.tally.decrypt` is `not_run`. **From source reading.** A malformed tally: `verify.ts:429` `F('E_SCHEMA', ...)`, which is FAIL.
- Python, absent tally: fixture `verify-no-tally` (observed): exit **3**, verdict **INCOMPLETE**, codes `[]`, `chk.tally.*` and `chk.result.rules` `not_run`. Implemented in `verifier-py/qv_verifier/election.py:248-263` (verdict) and `:655-663` (`_stop`). This contradicts `OPEN-DECISIONS.md:179`.
- Python, malformed tally (unknown field): fixture `verify-unknown-field-tally` (observed): exit 1, FAIL, codes `[E_SCHEMA]`, `chk.encoding.canonical`=fail. Matches vector `mutations/unknown-field-in-tally.json` (expects FAIL, `E_SCHEMA`).
- So absent tally: INCOMPLETE in both. Malformed tally: FAIL in both (from source for TS).
- Gap: no `test-vectors/` entry expects INCOMPLETE (`grep -rln "INCOMPLETE" test-vectors` returned nothing). The register asked for one (`DECISIONS-2026-11-04.md:31-38`).

## 4. Security implications
- INCOMPLETE must never be shown as PASS. A missing tally means no verified outcome. Both implementations are fail-closed here: exit 3 is not 0. Option (B) would fold missing evidence into FAIL and lose the distinction for operators.

## 5. Privacy implications
- None.

## 6. Compatibility implications
- The spec text already names INCOMPLETE (exit 3). Option (B) would contradict `docs/16:1157` and `docs/34:304-306`, and would change conformance outputs for any absent-tally case.
- A no-tally vector is still missing. Adding one changes `test-vectors/` (frozen corpus), which needs owner approval.

## 7. Options
- **A.** INCOMPLETE is a verdict; absent tally gives INCOMPLETE (current spec and code).
- **B.** Drop INCOMPLETE from the conformance surface; map to FAIL.

## 8. Recommended option and why
**A.** It is already in the spec and implemented in both verifiers. B would contradict the spec text. Remaining work is a no-tally vector (needs owner approval to add to the frozen corpus).

## 9. Required owner decision
Do you confirm that an absent tally yields verdict INCOMPLETE (exit 3), as `docs/16-crypto-protocol.md:1157` and `docs/34-test-vectors-conformance.md:304-306` state, which closes OPEN-DECISIONS D-96? (yes/no)

## 10. Independent work that may proceed meanwhile
- Re-run the fixture. Propose a no-tally vector to the owner for `test-vectors/` (not added here).

## 11. Classification
OWNER-GATED (confirmation). No code defect at head for the absent-tally case.

## 12. [UNVERIFIED] markers
- [UNVERIFIED] TS verdict behaviour from source reading; TS not executed.
- [UNVERIFIED] Whether the 2026-10-28 "no-tally -> FAIL E_SCHEMA" observation (`docs/audit/consolidation-2026-10-30.md:2200`) came from a different input (for example, a malformed tally). Not reproduced.
