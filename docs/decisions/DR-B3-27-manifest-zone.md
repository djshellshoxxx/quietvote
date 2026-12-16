# DR-B3-27-manifest-zone: display time zone in the signed suite-v1 manifest

Issue: #88 (owner decision). Classification: **OWNER-GATED**.
Base: PR #71 head 891092b (read-only tree `pr71-ro`). Paths are PR #71 paths. Not on main.
No executable fixture: the zone is display-only; no verifier check depends on it at head.

## 1. Current requirement (verbatim)
- `docs/13-accessibility-localization.md:273` (QV-13-REQ-092): "Organizer input of local times resolved against `display_time_zone` with explicit handling of DST gaps ... and folds ...; preview shows UTC instant."
- `docs/audits/UNFINISHED_WORK.md:127` (B3-27 row): "Organizer input now follows QV-13 REQ-092. REQ-090/091/096's published display zone/offsets still conflict with QV-16 section 5.6.1's closed suite-v1 manifest; reconcile/version that schema before adding fields."
- `packages/web/src/i18n/datetime.ts:1` (code comment): "Authority is the UTC instant; the zone is display only."

## 2. Conflicting interpretations
- (A) Zone stays out of the signed manifest. Display only, client-side, with UTC as the authority.
- (B) Add a `display_time_zone` field to the signed suite-v1 manifest (REQ-090/091/096 reading), which needs a schema change.
- (C) Publish the zone in a separate, non-authoritative signed annotation.

## 3. Existing behaviour
- No `display_time_zone` in `packages/protocol/src/` or in `docs/16-crypto-protocol.md` (grep found none). The closed manifest does not have the field.
- `packages/protocol/src/schema.ts:212-235`: manifest fields `created`, `voting_open`, `voting_close`, ... `spoil_trustee_decrypt`. No zone field.
- `packages/web/src/i18n/datetime.ts:1`: UTC is authority, zone display only. Organizer input path follows REQ-092 per the audit.
- The B3 audit said `datetime.ts:57` is unused by any UI call site (`docs/audit/2026-10-28/B3-quietvote-web.md:709`). Current use **[UNVERIFIED]**.

## 4. Security implications
- Low. The zone is not authoritative. A wrong display zone can mislead about a deadline, which is a usability and attention risk, not an integrity one, as long as UTC is shown.

## 5. Privacy implications
- A published zone for the election (option B) narrows the location of the organizer. Per-viewer display (option A) avoids this.

## 6. Compatibility implications
- Option (B) changes the signed manifest bytes and the closed suite-v1 schema (QV-16 §5.6.1). Existing manifests would not carry the field, so either a new suite version or an optional field is needed. Frozen vectors would need review.

## 7. Options
- **A.** Keep the zone out of the signed manifest; show it client-side only.
- **B.** Add `display_time_zone` to the signed suite-v1 manifest (schema change).
- **C.** Separate signed non-authoritative annotation.

## 8. Recommended option and why
**A** for v1. UTC is already the authority, the schema is closed and frozen, and A adds no privacy or signed-history change. Revisit B or C only in a later suite version.

## 9. Required owner decision
Do you accept that the display time zone stays out of the signed suite-v1 manifest (option A), shown only client-side with UTC as the authority? (yes/no)

## 10. Independent work that may proceed meanwhile
- Add a UI test that the preview shows the UTC instant (not done here).

## 11. Classification
OWNER-GATED.

## 12. [UNVERIFIED] markers
- [UNVERIFIED] `datetime.ts:57` usage at head.
- [UNVERIFIED] REQ-090, REQ-091, REQ-096 text (cited by the audit; not read here).
- [UNVERIFIED] Whether any web code writes a zone into an election record.
