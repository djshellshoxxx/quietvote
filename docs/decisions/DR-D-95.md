# DR-D-95: PY-01 zero-digest spoil when the manifest does not enable trustee mode

Issue: #86 (owner decision pending). Classification: **MIXED**. The named-error part is implemented per an approved option. The ballot-level semantics are OWNER-GATED.
Base: PR #71 head 891092b (read-only tree `pr71-ro`). Paths are PR #71 paths. Not on main.
Fixture: `protocol/differential/D-95/` (Python executed; TS not executed).

## 1. Current requirement (verbatim)
- `docs/16-crypto-protocol.md:606` (§5.12.2): "(c) `reveal` absent and `reveal_digest` = zeros: trustee-decryption mode (§5.13.4), valid only if the manifest enables it (off by default in suite v1)."
- `docs/35-second-verifier.md:56` (QV-35-REQ-012): "Trustee-decryption spoil mode ... shall be implemented or explicitly marked out of scope for suite v1." Its status column says: "Boolean `false` accepted; Boolean `true` rejected with named `E_UNSUPPORTED`."
- `docs/plan/OPEN-DECISIONS.md:178` (D-95) asks for an alarm, a fatal schema error, or private-audit treatment. It says Python "rejects every manifest that carries `spoil_trustee_decrypt`... with a generic `E_SCHEMA`". **Premise stale** at head (see section 3).

## 2. Conflicting interpretations
- (A) `ALARM E_SPOIL_MISMATCH` on `chk.benaloh.spoiled`, code still counted as spoiled (`OPEN-DECISIONS.md:178`, recommended).
- (B) Fatal `E_SCHEMA` on `chk.ballots.valid` and `chk.encoding.canonical`, code not spoiled.
- (C) Treat a zero-digest spoil as a private audit (the Python behaviour described in the register).

## 3. Existing behaviour
- TS, schema: `packages/protocol/src/schema.ts:235` `spoil_trustee_decrypt: bool` (both values schema-valid).
- TS, spoil check: `packages/protocol/src/verify.ts:726-737`. For a non-reveal spoil, `ok = m.spoil_trustee_decrypt === true && reveal_digest` is zero. If not ok, `chk.benaloh.spoiled`=fail and `E_SPOIL_MISMATCH` ALARM (`:736`). So TS already gives option (A) for every non-reveal spoil when the flag is not true. **From source reading.**
- Python, schema: `verifier-py/qv_verifier/manifest.py:193` (default False); `:303` `spoil_trustee_decrypt=true` raises `E_UNSUPPORTED` ("not implemented by this verifier").
- Fixture `D-95` observed: flag `false` accepted; flag `true` rejected with `E_UNSUPPORTED`. The named-error path is in place. Consistent with `docs/plan/DECISIONS-2026-11-04.md:138-141` (PY-01 option A, approved 2026-11-04).
- Python behaviour for a zero-digest spoil in a manifest with the flag false, at ballot level: **[UNVERIFIED]**. No vector in `test-vectors/` covers trustee-mode spoils (grep found none), so the fixture does not reach it.
- The manifest in the fixture was modified without re-signing. The `verify` run stops at `chk.manifest.hash` (E_MANIFEST_HASH). The schema check was therefore observed with `validate()` directly.

## 4. Security implications
- A zero-digest spoil in a manifest that does not enable trustee decryption cannot be authenticated as a reveal. Accepting it silently would let a spoiled-ballot record carry unverified content. (A) makes this visible (ALARM) and keeps the code in the spoiled set.

## 5. Privacy implications
- Trustee-mode spoils disclose the spoiled ballot's selections to trustees. Making the mode default-off (QV-16 §5.12.2) protects privacy. Enabling it is an owner decision with privacy consequences.

## 6. Compatibility implications
- `spoil_trustee_decrypt` is inside the signed manifest body: `false` vs absent are different signed bytes. Python now accepts `false`, so any manifest with an explicit `false` verifies there (signature still required).
- No frozen vector covers trustee mode. A mutation vector for option (A) would be new.

## 7. Options
- **A.** ALARM `E_SPOIL_MISMATCH` on `chk.benaloh.spoiled`, code remains spoiled. (TS current behaviour.)
- **B.** Fatal `E_SCHEMA`, code not spoiled.
- **C.** Private audit (not what TS does).

## 8. Recommended option and why
**A** for both verifiers. It matches TS now and the D-88 default (`docs/plan/DECISIONS-2026-11-04.md:141`). Python should add a mutation vector and a named error. The `E_UNSUPPORTED` name for `true` is already set; the owner may still prefer a different name.

## 9. Required owner decision
Do you confirm that a non-reveal (trustee-mode) spoil in a manifest without `spoil_trustee_decrypt: true` is an ALARM `E_SPOIL_MISMATCH` with the code still counted as spoiled (option A)? (yes/no)

## 10. Independent work that may proceed meanwhile
- Keep the named `E_UNSUPPORTED` path. Re-run the fixture.
- A trustee-mode spoil vector needs trustee keys and a signed manifest. Not in `test-vectors/`. Feasibility **[UNVERIFIED]**.

## 11. Classification
MIXED. Named error for `true`: implemented under an approved option (no action). Ballot-level alarm: OWNER-GATED.

## 12. [UNVERIFIED] markers
- [UNVERIFIED] Python ballot-level handling of zero-digest spoils.
- [UNVERIFIED] Whether a trustee-mode vector can be built without trustee secrets.
- [UNVERIFIED] TS behaviour from source reading; TS not executed.
