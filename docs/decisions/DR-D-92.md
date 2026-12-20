# DR-D-92: failed coordinator manifest signature with matching anchor

Issue: #86. Classification: **APPROVED** (QV-ADR-027; `docs/plan/DECISIONS-2026-11-04.md` section A, item `DIFF-manifest-signature-removed`, recommended and approved option A = stop). Implementation observed at head on both verifiers. Residual: none in code; errata/spec wording to be checked by the implementing commit.
Base: PR #71 head 891092b (read-only tree `pr71-ro`). Paths are PR #71 paths. Not on main.
Fixture: `protocol/differential/D-92/` (both verifiers executed; see `expected.json`).

## 1. Current requirement (verbatim)
- `docs/35-second-verifier.md:49` (QV-35-REQ-005): "An anchor mismatch or insufficient valid coordinator signatures shall make every later check `not_run`. Checks already completed retain their result."
- `docs/plan/DECISIONS-2026-11-04.md` section A, `DIFF-manifest-signature-removed`: "Recommended: A". Approved by QV-ADR-027 (`docs/decision-log.md:334-342`).
- `docs/plan/OPEN-DECISIONS.md:175` (D-92 register entry) predates the approval; its "Python goes on" premise does not reproduce at head.

## 2. Interpretations
- (A) Stop: later checks `not_run` (approved; spec text).
- (B) Continue after an anchor-valid signature failure (superseded by approval).

## 3. Existing behaviour (observed)
- Python, `protocol/differential/D-92/expected.json` `python.election-verify`: exit 1, FAIL, codes `[E_MANIFEST_SIG]`, `chk.manifest.sig`=fail, 12 later checks `not_run`.
- TS, `expected.json` `typescript.observed.election-verify`: exit 1, verdict FAIL, findings `E_MANIFEST_SIG` (cls F), `V1` fail, `V2`-`V14` `not_run`. Source: `packages/protocol/src/verify.ts:238-243` (stop).
- Both stop. Parity at head.
- Vector `test-vectors/v1/mutations/manifest-signature-removed.json` expects `failed_checks: [chk.manifest.sig]`, `codes: [E_MANIFEST_SIG]`.

## 4. Security implications
- Stop is fail-closed: no counts, ctx prefix or results for an unsigned manifest.

## 5. Privacy implications
- None.

## 6. Compatibility implications
- Approved option needs no vector change. Continuing would have required one (QV-35-REQ-006).

## 7. Options
- **A** (approved). **B** (not adopted).

## 8. Recommended option and why
A, as approved. Already implemented on both sides.

## 9. Owner decision
None required. Approved by QV-ADR-027.

## 10. Independent work
- Re-run `sh protocol/differential/run.sh`.

## 11. Classification
APPROVED. Residual: none for semantics.

## 12. Markers
- No [UNVERIFIED] left for this item. Errata wording (`QV-ERR-PY-006` per register) not checked in this tree.
