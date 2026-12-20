# DR-D-96: PY-02 INCOMPLETE verdict

Issue: #86. Classification: **APPROVED** (QV-ADR-027; `docs/plan/DECISIONS-2026-11-04.md:31-38`, PY-02, recommended and approved A = add INCOMPLETE to the spec and implement it in Python). Implementation observed at head on both verifiers. Residual: a no-tally test vector (the approved item asks for one; not added here, since `test-vectors/` is outside this lane).
Base: PR #71 head 891092b (read-only tree `pr71-ro`). Paths are PR #71 paths. Not on main.
Fixture: `protocol/differential/D-96/`.

## 1. Current requirement (verbatim)
- `docs/16-crypto-protocol.md:1157` (App. C): "Output: PASS, FAIL or INCOMPLETE with located error codes. CLI exits are 0 for PASS, 1 for FAIL and 3 for INCOMPLETE (QV-ADR-027, PY-02)."
- `docs/16-crypto-protocol.md:1195` (App. C step 22): "An `F`-class error yields FAIL. Otherwise, if `chk.tally.decrypt` is `not_run`, report INCOMPLETE."
- `docs/34-test-vectors-conformance.md:304-306`: "The report verdict is `PASS`, `FAIL` or `INCOMPLETE` (QV-ADR-027, PY-02)." and "An absent tally is incomplete evidence".
- `docs/plan/DECISIONS-2026-11-04.md:31-38` (PY-02): "Recommended: A".

## 2. Interpretations
- (A) INCOMPLETE is a verdict; absent tally gives INCOMPLETE (approved).
- (B) PASS/FAIL only (not approved).

## 3. Existing behaviour (observed)
- Absent tally, `verify-no-tally`: Python exit 3, INCOMPLETE, no codes, tally checks `not_run`. TS exit 3, INCOMPLETE (see `expected.json` `typescript.observed`). TS source: `packages/protocol/src/verify.ts:593` returns before tally checks; verdict at `:193`.
- Malformed tally, `verify-unknown-field-tally` (vector `mutations/unknown-field-in-tally.json`, expects FAIL `E_SCHEMA`): Python exit 1, FAIL, `E_SCHEMA`, `chk.encoding.canonical`=fail. TS exit 1, FAIL, `E_SCHEMA` (`verify.ts:429`).
- Parity at head for both cases.
- No `test-vectors/` entry expects INCOMPLETE (`grep -rln INCOMPLETE test-vectors` returned nothing).

## 4. Security implications
- INCOMPLETE must not read as PASS; exit 3 is distinct from 0. Approved.

## 5. Privacy implications
- None.

## 6. Compatibility implications
- Spec text already names INCOMPLETE. The missing no-tally vector is the only residual.

## 7. Options
- **A** (approved). **B** (not approved).

## 8. Recommended option and why
A, approved and implemented.

## 9. Owner decision
None required. Approved by QV-ADR-027.

## 10. Independent work
- Propose a no-tally vector for `test-vectors/` (needs frozen-corpus change; not done here).
- Re-run `sh protocol/differential/run.sh`.

## 11. Classification
APPROVED. Residual: test vector (not a semantic question).

## 12. Markers
- The "no-tally -> FAIL E_SCHEMA" observation in `docs/audit/consolidation-2026-10-30.md:2200` is not reproduced with an absent tally. Its input is unknown [UNVERIFIED].
