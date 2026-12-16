# DR-D-92: failed coordinator manifest signature with matching anchor

Issue: #86 (owner decision pending). Classification: **OWNER-GATED**.
Base: PR #71 head 891092b (read-only tree `pr71-ro`). Paths are PR #71 paths. Not on main.
Fixture: `protocol/differential/D-92/` (Python executed; TS not executed, see section 3).

## 1. Current requirement (verbatim)
- `docs/35-second-verifier.md:49` (QV-35-REQ-005): "An anchor mismatch or insufficient valid coordinator signatures shall make every later check `not_run`. Checks already completed retain their result."
- `docs/plan/OPEN-DECISIONS.md:175` (D-92) says the spec "names only the anchor mismatch as a stop". **That premise is stale**: the text at `docs/35-second-verifier.md:49` also names insufficient coordinator signatures.

## 2. Conflicting interpretations
- (A) Stop: a manifest signature failure ends the pipeline; later checks `not_run`. This matches the normative sentence above.
- (B) Continue: the out-of-band `manifest_hash` (`docs/16-crypto-protocol.md` App. C inputs) authenticates the body and the coordinator keys in it, so only the signature failure stays fatal. This is the `OPEN-DECISIONS.md:175` recommendation.

## 3. Existing behaviour
- TS: `packages/protocol/src/verify.ts:238-243`: `sigsOk` false sets `chk.manifest.sig` = fail, emits `E_MANIFEST_SIG`, then `return done()`. Stop (A). **From source reading.**
- Python: fixture `D-92` (observed by running `verify --content-only` on `mutations/manifest-signature-removed`): verdict FAIL, exit 1, codes `[E_MANIFEST_SIG]`, `chk.manifest.sig`=fail, 12 later checks `not_run`. Stop (A), same as TS.
- Consequence: the divergence recorded in `OPEN-DECISIONS.md:175` ("Python goes on") does not reproduce at head. Both implementations currently implement (A).
- Vector: `test-vectors/v1/mutations/manifest-signature-removed.json` expects `failed_checks: [chk.manifest.sig]`, `codes: [E_MANIFEST_SIG]`. The Python vector runner passes it (290/290 on the full tree).

## 4. Security implications
- (A) is fail-closed: no counts, ctx prefix or results are produced for a bundle whose coordinator signatures do not verify.
- (B) would produce counts and results for a manifest the coordinator did not sign. A UI could then show a result under a failed signature. The verdict stays FAIL, but the diagnostic content grows.

## 5. Privacy implications
- None material. (B) would publish more aggregate counts for a bundle that is already rejected.

## 6. Compatibility implications
- Frozen vector `manifest-signature-removed` pins only the failing check set. Option (B) changes the check map for that vector, so the vector and `expected-report.json` would need regeneration. QV-35-REQ-006 forbids changing a vector to make a verifier pass.
- Signed history: no signed bytes change. Option (B) changes verifier report semantics only.

## 7. Options
- **A.** Stop on insufficient or invalid coordinator signatures (as QV-35-REQ-005 is written and as both implementations do).
- **B.** Continue after a signature failure when the anchor matches (`OPEN-DECISIONS.md:175` recommendation). Needs: `verify.ts` `sigsOk` early return removed, Python change, QV-35-REQ-005 rewritten, vector regeneration.

## 8. Recommended option and why
**A.** The normative text already says stop. Both implementations agree. B needs a spec rewrite and vector regeneration, and it weakens the fail-closed reading. The `OPEN-DECISIONS.md` recommendation (B) was written against an older spec text and should be withdrawn or re-argued.

## 9. Required owner decision
Do you confirm option A, so that QV-35-REQ-005 stands as written and OPEN-DECISIONS D-92 option B is withdrawn? (yes/no)

## 10. Independent work that may proceed meanwhile
- Keep the fixture and re-run it (`sh protocol/differential/run.sh`).
- Run `scripts/compare-verifiers.ts` (`npm run verifiers:compare`) after `npm ci` to confirm the TS side. Not done here.

## 11. Classification
OWNER-GATED. Code and spec text agree on A, but no decision record exists and the register still recommends B.

## 12. [UNVERIFIED] markers
- [UNVERIFIED] TS behaviour is from source reading only; TS was not executed (needs `npm ci`).
- [UNVERIFIED] No `D-92` entry in `docs/decision-log.md` (grep found none).
