# DR-invite-token-width: 160-bit spec vs 128-bit implementation

Issue: #88 (owner decision). Classification: **OWNER-GATED**.
Base: PR #71 head 891092b (read-only tree `pr71-ro`). Paths are PR #71 paths. Not on main.
No executable fixture: a width decision is a registration wire/issuance contract; the RFC itself authorises no change.

## 1. Current requirement (verbatim)
- `docs/29-abuse-dos-prevention.md:240` (QV-29-REQ-008): "Invite tokens **shall** follow §6.4: 160-bit CSPRNG entropy, stored only as `SHA-256` hashes, single use by default, ≤ 30-day lifetime ..."
- `docs/29-abuse-dos-prevention.md:130-134` (§6.4): token = `qvi1-` + Crockford-base32 of "20 random bytes from CSPRNG". "Entropy 160 bits."
- `docs/rfcs/invite-token-width-contract.md:3` (status): "**Status:** Unadopted. This records a concrete conflict; it authorizes no token-width, encoding or registration-scheme change."
- `docs/plan/DECISIONS-2026-11-04.md` QV-ADR-028 (approved 2026-11-04): client sends `b64u(SHA-256(token))`; PoP over `(election_id, SHA-256(token), pk)`.

## 2. Conflicting interpretations
- (A) 160-bit (20-byte) tokens (QV-29 text).
- (B) 128-bit (16-byte) tokens (what the web fragment parser and the server's default token size use).
- (C) Accept both widths during migration (rejected in QV-ADR-028 alternatives: "accepting both versions (downgrade surface)").

## 3. Existing behaviour
- Web fragment: `docs/rfcs/invite-token-width-contract.md:30` (RFC quoting `packages/web/src/flow/invite.ts`, `parseFragment`): "Canonical base64url decoding must yield exactly 16 bytes."
- CLI enrolment and invite creation: RFC lines 32-33 (`packages/cli/src/cmd-online.ts`): 16 bytes.
- Server registration: `packages/server/src/app.ts:668`: `canonicalB64u(b.invite_code, scheme === 'hashed-pop-v1' ? 32 : 16)`. The 32-byte value is the SHA-256 hash that QV-ADR-028 sends for `hashed-pop-v1`; 16 bytes is the legacy raw form.
- Server token generation: `packages/server/src/app.ts:591` `randomBytes(16)` (appears to be invite issuance; **[UNVERIFIED]** that this line is the invite path). `packages/server/src/util.ts:51` `randomToken(nbytes = 16)`.
- So the implementation is 128-bit. The QV-29 text is 160-bit. The RFC says the older 160-bit issuance conflicts with "the later adopted exact 16-byte registration/hash/PoP and client-validation contract" (`docs/audits/UNFINISHED_WORK.md:119`).
- The RFC's claim of an "exact 16-byte ... hash" conflicts with QV-ADR-028's SHA-256 (32-byte) hash. **[UNVERIFIED]** which reading the owner intends.

## 4. Security implications
- 128-bit random tokens are still infeasible to guess online or offline, but they fall short of the 160-bit figure QV-29 requires. Hashed storage is in both.
- Token lives in the URL fragment (QV-19-REQ-010). Width does not change local exposure.

## 5. Privacy implications
- None from width itself.

## 6. Compatibility implications
- Changing width invalidates outstanding invitation links and files (RFC line 30: "New invitation links have no accepted token" under the proposed change). Migration cost is real.
- Registration wire contract is fixed by QV-ADR-028; the token width does not change the 32-byte hash.

## 7. Options
- **A.** Keep 128-bit (16-byte) tokens and amend QV-29-REQ-008 and §6.4 to 128 bits, with an entropy justification.
- **B.** Move to 160-bit (20-byte) tokens per QV-29, change web, CLI and server, and reissue outstanding invitations.
- **C.** Accept both widths during a migration window. Rejected in QV-ADR-028 alternatives as a downgrade surface.

## 8. Recommended option and why
**B** if the owner keeps the QV-29 Must requirement, because a silent move to 128 bits is a downgrade of a written requirement. **A** is the lower-cost choice and is sound on entropy, but it must be an explicit spec amendment, not drift. The recommendation is B because it honours the written requirement; the owner decides whether the migration cost is acceptable. [UNVERIFIED] that 128-bit tokens meet the owner's threat model.

## 9. Required owner decision
Do you require 160-bit (20-byte) invitation tokens per QV-29-REQ-008, accepting reissue of outstanding invitations (yes = B; no = A, amending the spec to 128 bits)? (yes/no)

## 10. Independent work that may proceed meanwhile
- Keep the RFC unadopted. No code change here.

## 11. Classification
OWNER-GATED.

## 12. [UNVERIFIED] markers
- [UNVERIFIED] `app.ts:591` as the invite issuance path.
- [UNVERIFIED] The RFC's "exact 16-byte hash" wording versus QV-ADR-028.
- [UNVERIFIED] Whether `packages/web/src/flow/invite.ts` and `cmd-online.ts` contain the RFC-quoted checks at head (RFC quotes them; not re-read here).
