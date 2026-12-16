# DR-D-93: rules check when a published T differs from the recovered T_o

Issue: #86. Classification: **APPROVED** (QV-ADR-027; `docs/plan/DECISIONS-2026-11-04.md` section A, item `DIFF-count-altered`, recommended A = rules `not_run`). Implementation observed at head on both verifiers. One residual parity item: the tally convenience-signature note (see section 3, DEFECT-CANDIDATE, report shape).
Base: PR #71 head 891092b (read-only tree `pr71-ro`). Paths are PR #71 paths. Not on main.
Fixture: `protocol/differential/D-93/`.

## 1. Current requirement (verbatim)
- `docs/35-second-verifier.md:49` (QV-35-REQ-005): "An unconfirmed aggregate shall make `chk.tally.decrypt` and `chk.result.rules` `not_run`; any decryption failure shall make `chk.result.rules` `not_run`."
- `docs/plan/DECISIONS-2026-11-04.md` section A, `DIFF-count-altered`: "Recommended: A"; approved by QV-ADR-027.
- `docs/16-crypto-protocol.md:769`: the tally record is "signed by the tally coordinator (a convenience signature; **the record is verified, not trusted**)".

## 2. Interpretations
- (A) Any decrypt failure leaves rules `not_run` (approved).
- (B) Evaluate rules on recovered counts (not approved; register option B).

## 3. Existing behaviour (observed)
- Python, `python.election-verify`: exit 1, FAIL, codes `[E_DLOG_RANGE]`, `chk.tally.decrypt`=fail, `chk.result.rules`=not_run, counts 4/1/4. Note: "tally convenience signature does not verify (record is verified, not trusted)" (`verifier-py/qv_verifier/election.py:673`).
- TS, `typescript.observed.election-verify`: exit 1, FAIL. Findings: `E_SIG` cls I seq 27 (`packages/protocol/src/verify.ts:622`), `E_DLOG_RANGE` cls F. Check map: `chk.tally.decrypt`=fail, `chk.result.rules`=not_run (`verify.ts:620`, `:688-693`).
- Verdict and rules status match. The only difference is the convenience-signature channel: TS reports an info finding, Python a note. Both are non-fatal, consistent with `docs/16-crypto-protocol.md:769`.
- Vector `mutations/count-altered.json` expects `failed_checks: [chk.tally.decrypt]`, `codes: [E_DLOG_RANGE]`.

## 4. Security implications
- Option (A) avoids a result on unauthenticated counts (approved).

## 5. Privacy implications
- None.

## 6. Compatibility implications
- Approved option: no vector change ("no vector expectation changes", register DIFF-count-altered).
- Report shape: TS `findings` vs Python `notes` for the convenience signature. Changing either is a report-schema change; not proposed here.

## 7. Options
- **A** (approved). **B** (not approved).

## 8. Recommended option and why
A, approved. Parity item: align the convenience-signature reporting channel (DEFECT-CANDIDATE, report shape). Not a fatal-class question, because `docs/16-crypto-protocol.md:769` makes the signature non-authoritative.

## 9. Owner decision
None required. Approved by QV-ADR-027. The convenience-signature channel question does not need an owner decision: the spec already makes it non-fatal.

## 10. Independent work
- Align the report channel for the convenience-signature finding (Python note vs TS info finding) in a separate, scoped change.
- Re-run `sh protocol/differential/run.sh`.

## 11. Classification
APPROVED (semantics). DEFECT-CANDIDATE (report-shape parity, `E_SIG` info vs note).

## 12. Markers
- [OBSERVED] TS and Python outputs above are from `expected.json`, re-run on this worktree.
