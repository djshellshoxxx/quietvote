# DR-D-95: PY-01 spoil_trustee_decrypt flag and zero-digest spoils

Issue: #86. Classification: **MIXED**.
- Named refusal of the flag: **APPROVED** divergence. QV-ADR-027 / `docs/plan/DECISIONS-2026-11-04.md:138-141` (PY-01, option A): Python accepts `false`, rejects `true` with a named code; "TS keeps code behind flag". Python implements this (`verifier-py/qv_verifier/manifest.py:303`, `E_UNSUPPORTED`).
- TS parity with that approved text: **DEFECT-CANDIDATE (report/validate parity)**. TS `validateManifest` accepts `spoil_trustee_decrypt: true` (observed, see section 3). `docs/35-second-verifier.md:56` (QV-35-REQ-012) says the out-of-scope flag path "is rejected with a named error" and its status cell attributes the rejection to the Python implementation. The approved text ("TS keeps code behind flag") can be read as allowing TS to accept `true`, so I do not classify TS acceptance as a violation of the approval. It is a conflict between QV-35-REQ-012 wording and the approved PY-01 text. Reasoning recorded; no owner decision is made here.
- Ballot-level alarm for zero-digest spoils: **OWNER-GATED**. Not part of the approved PY-01 text (the approved item covers the flag only).

Base: PR #71 head 891092b (read-only tree `pr71-ro`). Paths are PR #71 paths. Not on main.
Fixture: `protocol/differential/D-95/` (validate-level and verify-level, both verifiers).

## 1. Current requirement (verbatim)
- `docs/16-crypto-protocol.md:606` (§5.12.2): "(c) `reveal` absent and `reveal_digest` = zeros: trustee-decryption mode (§5.13.4), valid only if the manifest enables it (off by default in suite v1)."
- `docs/35-second-verifier.md:56` (QV-35-REQ-012): "Trustee-decryption spoil mode ... shall be implemented or explicitly marked out of scope for suite v1." Status: "Explicit out-of-scope path implemented under ADR-027 PY-01: Boolean `false` accepted; Boolean `true` rejected with named `E_UNSUPPORTED`."
- `docs/plan/DECISIONS-2026-11-04.md:138-141` (PY-01): option A approved.

## 2. Interpretations
- Flag (approved): Python named refusal; TS keeps trustee code behind the flag.
- Ballot level (open): a non-reveal spoil in a manifest without `spoil_trustee_decrypt: true`: (A) ALARM `E_SPOIL_MISMATCH`, code still spoiled (`OPEN-DECISIONS.md:178`, register recommendation); (B) fatal `E_SCHEMA`, code not spoiled; (C) private-audit treatment.

## 3. Existing behaviour (observed)
- Python `validate()` (`verifier-py/qv_verifier/manifest.py:180`): flag `false` accepted (`schema-flag-false`); flag `true` rejected `E_UNSUPPORTED` "spoil_trustee_decrypt=true is not implemented by this verifier" (`schema-flag-true`).
- TS `validateManifest` (`packages/protocol/src/manifest.ts`, called by the fixture wrapper `protocol/differential/ts/validate.mts`), observed: flag `false` **accepted**; flag `true` **accepted** (`{"schema":"accepted"}`, exit 0). TS schema field is `bool` (`packages/protocol/src/schema.ts:235`).
- Divergence observed: Python rejects flag `true` with `E_UNSUPPORTED` and TS accepts it. TS has no `E_UNSUPPORTED` string in `packages/protocol/src` (grep). The trustee path is gated at `packages/protocol/src/tally.ts:69` (`E_TRUSTEE_REFUSE` when the flag is not true).
- Verify level, both verifiers: the body was changed without re-signing, so both stop at the hash check (`E_MANIFEST_HASH`). Recorded for completeness; not evidence about the flag.
- Ballot-level (open): TS checks zero-digest trustee spoils only for entries listed in `tb.spoiled`, loop `packages/protocol/src/verify.ts:698`; flag test `:732`; `E_SPOIL_MISMATCH` ALARM `:736`. Python behaviour at ballot level: [UNVERIFIED], no trustee-mode vector exists in `test-vectors/`.

## 4. Security implications
- A zero-digest spoil cannot be authenticated as a reveal. Accepting it silently would let unverified content sit in the spoiled set. The open alarm option makes this visible.

## 5. Privacy implications
- Trustee-mode spoils disclose selections to trustees. Default-off protects privacy (`docs/16:606`).

## 6. Compatibility implications
- `spoil_trustee_decrypt` sits inside the signed manifest body: `false` and absent are different signed bytes.
- No trustee-mode vector exists. The ballot-level alarm would need a new vector.

## 7. Options
- Flag (approved): as implemented in Python; TS retains code behind the flag.
- Ballot level (open): (A) ALARM; (B) fatal `E_SCHEMA`; (C) private audit.

## 8. Recommended option and why
- Flag: no action (approved).
- TS parity: align `validateManifest`/verify with QV-35-REQ-012 wording, or amend REQ-012. Either needs a scoped change; the choice is not made here.
- Ballot level: option (A) as the register recommends, because it makes the condition visible and keeps the code in the spoiled set. Owner decision needed (not approved).

## 9. Owner decision
One question: Do you approve option (A) for ballot-level zero-digest spoils (ALARM `E_SPOIL_MISMATCH`, code still counted as spoiled) for manifests without `spoil_trustee_decrypt: true`? (yes/no)

## 10. Independent work
- Add a TS-parity probe result to the review (done here: observed). Re-run `sh protocol/differential/run.sh`.
- Trustee-mode vector: needs trustee secrets and a signed manifest; not built here. Feasibility [UNVERIFIED].

## 11. Classification
MIXED: flag refusal APPROVED (Python) with TS parity DEFECT-CANDIDATE; ballot-level alarm OWNER-GATED.

## 12. Markers
- [UNVERIFIED] Python ballot-level handling of zero-digest spoils.
- [UNVERIFIED] Trustee-mode vector feasibility.
