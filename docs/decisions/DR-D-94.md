# DR-D-94: contents of the report `results` member after a failure

Issue: #86. Classification: **APPROVED** (QV-ADR-027; `docs/plan/DECISIONS-2026-11-04.md` section A, item `DIFF-result-flipped`, recommended and approved A = empty results on failure). Implementation observed at head on both verifiers. No residual semantic item.
Base: PR #71 head 891092b (read-only tree `pr71-ro`). Paths are PR #71 paths. Not on main.
Fixture: `protocol/differential/D-94/`.

## 1. Current requirement (verbatim)
- `docs/35-second-verifier.md:47` (QV-35-REQ-003): "Results shall be emitted only when `chk.result.rules` passes; an unauthorised manifest shall not produce counts or a context prefix."
- `docs/plan/DECISIONS-2026-11-04.md` section A, `DIFF-result-flipped`: "Recommended: A" (A: "empty (TS)"); approved by QV-ADR-027.

## 2. Interpretations
- (A) Empty `results` on failure (approved).
- (B) Recomputed results in `results` (not approved).
- The register's (C) `recomputed_results` idea is not in the approved text and is not part of this record.

## 3. Existing behaviour (observed)
- Python, `python.election-verify`: exit 1, FAIL, codes `[E_RESULT]`, `chk.result.rules`=fail, `has_results` false, `has_recomputed_results` false.
- TS, `typescript.observed.election-verify`: exit 1, FAIL, `E_RESULT` (cls F), `has_results` false. Source: `packages/protocol/src/verify.ts:688-691`.
- Both empty. Parity at head.
- Vector `mutations/result-flipped.json` expects `failed_checks: [chk.result.rules]`, `codes: [E_RESULT]`.

## 4. Security implications
- Rejected records do not show an outcome. Approved behaviour.

## 5. Privacy implications
- None.

## 6. Compatibility implications
- None. No vector changes.

## 7. Options
- **A** (approved). **B** (not approved).

## 8. Recommended option and why
A, approved and implemented on both sides.

## 9. Owner decision
None required. Approved by QV-ADR-027.

## 10. Independent work
- Re-run `sh protocol/differential/run.sh`.

## 11. Classification
APPROVED.

## 12. Markers
- None outstanding for this item.
