# DR-B3-06-freshness: signed live-phase freshness and the B3-06 late/paused ballot screens

Issue: #88 (owner decision). Classification: **MIXED**. The late/paused UX defect is partly fixed at head (DEFECT-CANDIDATE, residual). The signed freshness clock is OWNER-GATED.
Base: PR #71 head 891092b (read-only tree `pr71-ro`). Paths are PR #71 paths. Not on main.
No executable fixture: web client behaviour, not a verifier difference.

## 1. Current requirement (verbatim)
- `docs/07-threat-model-security.md:567` (QV-07-REQ-041): "A new STH **shall** be issued at least every **60 s** while an election is OPEN or PAUSED, and every accepted ballot **shall** be covered by an STH within **MMD = 30 s**."
- `docs/audits/UNFINISHED_WORK.md:112` (B3-06 row): "A checkpoint signs origin/size/root, not a renewable timestamp. Existing witness notes do not define a 60-second renewable clock, same-head renewal or zero-witness behavior. Unsigned SSE time cannot prove freshness. Needs: precise signed renewal/age/skew/expiry rules, then pause/resume action gating and stale-feed browser regressions."
- Original finding, `docs/audit/2026-10-28/B3-quietvote-web.md:202` (B3-06): late, paused or refused ballots are misreported.

## 2. Conflicting interpretations
- (A) Client UX only: show "may be stale" and rely on the server's gating.
- (B) Signed freshness: the client verifies that the phase is current from a signed, renewable time source (the STH cadence of QV-07-REQ-041 is the existing candidate).
- (C) New signed renewable clock object (a new wire type).

## 3. Existing behaviour
- Error mapping, the B3-06 "missing args" part, is **fixed at head**: `packages/web/src/api/errors.ts:70-80` passes `{ time: ... }` for `E-VOT-CLOSED` and falls back to `E-API-UNAVAILABLE` if no time is known. The 2026-10-28 line references (`app.ts:138-148,500-509`) are stale.
- `packages/web/src/api/errors.ts:46`: `WRONG_PHASE` maps to `E-VOT-CLOSED` or `E-VOT-NOTOPEN` by English text match on `detail`. This is the sub-reason gap (B3 audit G3). Still present at head.
- `packages/web/src/ui/app.ts:301-302`: generic error `E-GEN-UNKNOWN` path is still used.
- Receipt-proof text for unrecorded ballots and PAUSED handling: **[UNVERIFIED]** at head (not re-read in full).
- No signed freshness check in the web client found. `chk.time.window` exists only in verifier code (`verifier-py` and `packages/protocol`), and it is a manifest-time check, not live freshness.

## 4. Security implications
- A stale or spoofed phase feed can show "open" after close (or "closed" when open), causing a voter to believe a ballot was or was not sent. Unsigned SSE time cannot prove freshness (UNFINISHED_WORK:112).

## 5. Privacy implications
- A renewable signed clock adds server-side requests per client if clients poll for it. Low, but to be bounded.

## 6. Compatibility implications
- A new signed object is a protocol change: new record type, vectors, signed history. Option (B) reusing STH avoids a new wire type.

## 7. Options
- **A.** UX-only caveat; no freshness proof.
- **B.** Use the signed STH (QV-07-REQ-041 cadence, 60 s and MMD 30 s) as the freshness source; define age and skew rules.
- **C.** New signed renewable clock object.

## 8. Recommended option and why
**B**, reusing the signed STH, because it needs no new wire type and the 60 s cadence is already in the spec. Until the owner decides, keep the UI caveat (A) and fix the residual mapping defects (`WRONG_PHASE` sub-reason, generic fallback).

## 9. Required owner decision
Do you approve using the signed STH (QV-07-REQ-041, 60 s cadence) as the freshness source for voter-facing phase gating, with no new signed clock object (option B)? (yes/no)

## 10. Independent work that may proceed meanwhile
- Verify the residual B3-06 defects at head (PAUSED text, receipt text for unrecorded ballots) with a browser test. Not done here.
- Give `WRONG_PHASE` a machine-readable sub-reason. This is a server API change and needs owner approval (QV-09 contract).

## 11. Classification
MIXED: UX defects are DEFECT-CANDIDATE (partly fixed). Freshness is OWNER-GATED.

## 12. [UNVERIFIED] markers
- [UNVERIFIED] PAUSED screen and receipt-proof text at head.
- [UNVERIFIED] Whether `WRONG_PHASE` now carries a sub-reason on the server.
- [UNVERIFIED] Line numbers of `packages/web/src/ui/app.ts` in the 2026-10-28 audit (stale).
