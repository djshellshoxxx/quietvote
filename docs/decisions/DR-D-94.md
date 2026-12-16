# DR-D-94: contents of the report `results` member after a failure

Issue: #86 (owner decision pending). Classification: **OWNER-GATED** (low urgency; code and spec agree on A).
Base: PR #71 head 891092b (read-only tree `pr71-ro`). Paths are PR #71 paths. Not on main.
Fixture: `protocol/differential/D-94/` (Python executed; TS not executed).

## 1. Current requirement (verbatim)
- `docs/35-second-verifier.md:47` (QV-35-REQ-003): "Results shall be emitted only when `chk.result.rules` passes; an unauthorised manifest shall not produce counts or a context prefix."
- `docs/plan/OPEN-DECISIONS.md:177` (D-94) says QV-35-REQ-003 "lists 'results' without defining them". **Premise stale**: the sentence above defines when results are emitted.

## 2. Conflicting interpretations
- (A) Emit only verified published results (the spec sentence).
- (B) Emit the verifier's recomputation in `results`.
- (C) (A) under `results`, plus a separate `recomputed_results` that is not compared until specified (`OPEN-DECISIONS.md:177` recommendation).

## 3. Existing behaviour
- TS: `packages/protocol/src/verify.ts:688-691`: `results` set only when published results equal the exact evaluation and rules pass. On mismatch, `E_RESULT` with no `results`. **From source reading.**
- Python: fixture `D-94` (observed on `mutations/result-flipped`): verdict FAIL, exit 1, codes `[E_RESULT]`, `chk.result.rules`=fail, no `results` key, no `recomputed_results` key.
- So at head both implementations implement (A). Python does not emit its own evaluation on this vector, contrary to `OPEN-DECISIONS.md:177`.
- Vector `test-vectors/v1/mutations/result-flipped.json` expects `failed_checks: [chk.result.rules]`, `codes: [E_RESULT]`.

## 4. Security implications
- A rejected record's outcome must not be presented as "the result". (A) satisfies this. (B) and (C) put a recomputed outcome next to a rejected one, which is the UI risk the register describes.

## 5. Privacy implications
- None.

## 6. Compatibility implications
- Adding `recomputed_results` (C) changes the report schema (QV-34 report). Existing vectors do not pin it, so no frozen vector breaks, but the schema changes for every consumer.

## 7. Options
- **A.** Only verified published results (current behaviour).
- **B.** Verifier recomputation in `results`.
- **C.** A plus an uncompared `recomputed_results` (needs a spec field).

## 8. Recommended option and why
**A** now. It matches the spec sentence and current code. Do not add `recomputed_results` until it is specified; adding an unspecified field is a schema change, not a fix.

## 9. Required owner decision
Do you confirm that results appear only when `chk.result.rules` passes (QV-35-REQ-003 as written), with no `recomputed_results` field until specified? (yes/no)

## 10. Independent work that may proceed meanwhile
- Re-run the fixture. No semantic work.

## 11. Classification
OWNER-GATED.

## 12. [UNVERIFIED] markers
- [UNVERIFIED] Whether the web UI shows rejected outcomes. Not checked.
- [UNVERIFIED] TS behaviour from source reading; TS not executed.
