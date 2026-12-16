# DR-D-93: rules check when a published T differs from the recovered T_o

Issue: #86 (owner decision pending). Classification: **OWNER-GATED**.
Base: PR #71 head 891092b (read-only tree `pr71-ro`). Paths are PR #71 paths. Not on main.
Fixture: `protocol/differential/D-93/` (Python executed; TS not executed).

## 1. Current requirement (verbatim)
- `docs/35-second-verifier.md:49` (QV-35-REQ-005): "An unconfirmed aggregate shall make `chk.tally.decrypt` and `chk.result.rules` `not_run`; any decryption failure shall make `chk.result.rules` `not_run`."
- `docs/plan/OPEN-DECISIONS.md:176` (D-93) says QV-35-REQ-005 makes rules `not_run` "only for an *unconfirmed aggregate*". **Premise stale**: the text at `docs/35-second-verifier.md:49` also says any decryption failure makes rules `not_run`.
- `docs/16-crypto-protocol.md` App. C step 21 is at line 1192 (the register cites :1143, which is stale).

## 2. Conflicting interpretations
- (A) Any `chk.tally.decrypt` failure leaves `chk.result.rules` `not_run` (QV-35-REQ-005 as written).
- (B) Evaluate rules on the recovered counts whenever every `T_o` was recovered with valid proofs (`OPEN-DECISIONS.md:176` recommendation).

## 3. Existing behaviour
- TS: `packages/protocol/src/verify.ts:620` sets `chk.result.rules` = pass; `:668-681` decrypt failure on a published `T` difference sets `chk.tally.decrypt` = fail with `E_DLOG_RANGE` (`:680`); `:688-693` then sets rules to `not_run` because decrypt is not pass. Option (A). **From source reading.**
- Python: fixture `D-93` (observed): verdict FAIL, exit 1, codes `[E_DLOG_RANGE]`, `chk.tally.decrypt`=fail, `chk.result.rules`=not_run, counts 4/1/4. Option (A).
- Vector `test-vectors/v1/mutations/count-altered.json` expects `failed_checks: [chk.tally.decrypt]`, `codes: [E_DLOG_RANGE]`.
- The `OPEN-DECISIONS.md:176` observation (Python rules `pass`) does not reproduce at head.

## 4. Security implications
- Option (B) would emit a result derived from counts that the published tally record contradicts. The record is FAIL either way, but a rules `pass` on unauthenticated counts is misleading evidence. (A) is fail-closed.

## 5. Privacy implications
- None.

## 6. Compatibility implications
- The runner compares the full check map for whole-election bundles (QV-35-REQ-003) but only the failed-check set for mutants (`verifier-py/qv_verifier/runner.py:_run_mutation`). Option (B) changes `chk.result.rules` from `not_run` to pass or fail for this bundle, so `expected-report.json` of any whole-bundle vector covering this case would change.
- No signed bytes change.

## 7. Options
- **A.** Any decryption failure makes `chk.result.rules` `not_run` (spec text; both implementations).
- **B.** Run rules on recovered counts when all `T_o` are recovered (register recommendation). Needs `verify.ts` rules gating change, Python change, QV-35-REQ-005 and QV-16 App. C step 21 rewritten.

## 8. Recommended option and why
**A.** The spec is explicit, both implementations already do it, and a decrypt failure means the published tally is not authenticated. Rules on unauthenticated counts could generate a result.

## 9. Required owner decision
Do you confirm option A (any `chk.tally.decrypt` failure leaves `chk.result.rules` `not_run`, as QV-35-REQ-005 is written), withdrawing OPEN-DECISIONS D-93 option B? (yes/no)

## 10. Independent work that may proceed meanwhile
- Re-run the fixture. Run `npm run verifiers:compare` after `npm ci` to confirm the TS side.

## 11. Classification
OWNER-GATED. Spec and code agree on A. The register still recommends B.

## 12. [UNVERIFIED] markers
- [UNVERIFIED] TS behaviour from source reading; TS not executed.
- [UNVERIFIED] Whether any whole-bundle `expected-report.json` in `test-vectors/v1` covers this exact case. Not checked.
