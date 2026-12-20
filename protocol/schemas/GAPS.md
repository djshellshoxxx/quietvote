# Schema gaps and owner decision records

Status: no owner decision is recorded here. Each item below is OPEN. The schemas in this directory do not encode any owner-gated choice; where a shape is needed for validation it is marked `draft` and points at this file.

## Owner decision records (ODR)

### ODR-01 Governance v1 (governance-rules.schema.json)
- Question: is Governance v1 final, and which fields of the genesis and amendment envelope are normative.
- Schema state: `x-qv-status: draft`. Genesis (version 1) has no `prev_rules_hash` and no `decision_class`; later versions require both. Source: docs/GOVERNANCE-CORE.md:3-8, :7-8.
- Needed from owner: decision on v1 field set and on whether `ratification` is allowed on version 1.

### ODR-02 Control-entry shape and signature scope (D-87 / N-12)
- Question: exact shape of control entries and what the signature covers.
- Evidence: docs/plan/OPEN-DECISIONS.md:140 (D-87); docs/plan/TODO.md:61 (N-12).
- Lifecycle file lists this under `owner_gated`. No lifecycle schema encodes the control-entry payload.

### ODR-03 Authority matrix (QV-ADR-022)
- Question: who may pause, resume, invalidate, and which steward actions are allowed in STALLED.
- Evidence: docs/decision-log.md:298 (Accepted, provisional; stalledMax default 30 days; steward INVALIDATE).
- Lifecycle L10, L14, L16, L13 and D01 carry `owner_gated` shape notes. The state graph itself does not depend on the matrix.

### ODR-04 Licence
- Status: UNRESOLVED. No licence field is added to any schema. Copied files carry provenance in `protocol/NOTICE.md` and `protocol/schemas/data/provenance.json`.

### ODR-05 Other owner-gated items from the B2A brief
- QV-09 / QV-29 logging, export-derived records, invite-token width, QV-18 REQ-026 custody, B3-06, B3-27, D-92..D-96, PY-01/02, ADR-027 (B1-08), D-100, QV-30, crypto suite.
- No schema or fixture makes a choice on these. Each needs its own owner record before any schema is written.

## M5 gaps (definitions not clear enough to schema)

### GAP-01 Eligibility record
- Code only checks the author key against the roll set: `packages/server/src/election.ts:1348` (`E_VOTER_NOT_ELIGIBLE`). No record type named eligibility exists in the PR #71 source or docs searched.
- Roll shape is covered by the manifest `roll` block (manifest.schema.json). Per-voter eligibility records are not defined. No schema written.

### GAP-02 Verification record
- No verification record type with a fixed shape was found in the PR #71 source searched. Ballot verification vectors exist in `test-vectors/v1/protocol/ballot/ballot-verify.json` but are not a schema-level definition. No schema written.

### GAP-03 Ballot submission envelopes (not attempted)
- Candidate: `packages/protocol/src/schema.ts:141-146` (`castEnvelopeSchema`, `spoilEnvelopeSchema`) with the spoil extra `reveal_digest` at `schema.ts:122`. Used by `packages/protocol/src/ballot.ts:252`.
- Not attempted in this lane: budget and the need for fixture derivation from `ballot-verify.json`. Next step: add `ballot-envelope.schema.json` and derive fixtures in `derive_fixtures.py`.

## Lifecycle items carried forward

- Findings F01–F09 and unspecified U01–U09 in `protocol/state/election-lifecycle.json` are open. Not repeated here.
- Board vs server disagreement on `election_cancel` from CEREMONY (F05) is open.
