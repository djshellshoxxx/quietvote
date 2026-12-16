# S1 — Static adversarial review of PR #71 source (Issue #93, Lane 28)

**Status:** AI-assisted static review, revision 2 (after two independent reviewer passes). Not a professional cryptographic or election-security assessment. Not a penetration test. Experimental prototype: do not use for real elections.
**Base:** PR #71 head `891092bf3f4d3443f6e97ef4cdfe022d3211876c`. Review worktree `s1-security-audit` (branch `qv/s1-security-audit`).
**Method:** read-only source review. **No repository code was built, installed, tested or executed** in this pass or in the reviewer passes (no `npm`, no tests, no exploit code, no network calls to real hosts). The only execution was one standalone `python3 -I` arithmetic check by reviewer B, using no repository code (evidence `<session-scratch>/evidence/REVIEW-S1-SECURITY-B/notes.txt:2`). All regression tests below are unexecuted red sketches.
**Actors:** all actors are synthetic (Voter V1, Coordinator C, Admin A, Attacker X, Trustee T).
**Licence:** no code is copied from PR #71 into this document; paths and line numbers only. Licence remains unresolved (see the main README); nothing here selects one.
**Reviewer evidence (outside the repo):** `<session-scratch>/evidence/REVIEW-S1-SECURITY-A/S1-01-test-sketch.ts.txt`, `<session-scratch>/evidence/REVIEW-S1-SECURITY-B/notes.txt`.

## 0. Method

Trail of Bits guidance was fetched on 2026-12-16:
- `https://github.com/trailofbits/skills` README: lists `audit-context-building`, `insecure-defaults`, `sharp-edges`, `fp-check`, `variant-analysis`, `differential-review`, `spec-to-code-compliance`.
- `https://github.com/trailofbits/skills/tree/main/plugins/audit-context-building`: method = map pieces and entry points → persisted state → highest-weight functions → per-function assumptions → cross-function rules → unchecked assumptions with the line where a check belongs.
- `fp-check`: the fetched page did not describe its steps. Not used beyond the general rule below.

Checklist used:
1. Assets and trust boundaries: `docs/07-threat-model-security.md` §3–§6, `docs/29-abuse-dos-prevention.md`.
2. Entry points: `packages/server/src/app.ts` route table, `ext-routes.ts` (imports, admin, gossip), `http.ts` pipeline.
3. Persisted state: `electiondb.ts` (election, voter, voter_invite, ballot index), `controldb.ts` (account_key, nonce, idem), runtime state in `election.ts` (`castAlphas`, `spoilAlphas`, `spoiledCodes`, `controlSeq`).
4. Invariant per surface, abuse case per invariant, checked at both admission (`election.ts`) and independent verification (`protocol/src/ballotlog.ts`, `imports.ts`).
5. Insecure-defaults pass (`registrationMode`, `bucketHeader`, upload caps) and sharp-edges pass (pre-auth allocation, trusted headers, optional pins).
6. Confidence: CONFIRMED only after a second, separate re-read of the cited lines. PLAUSIBLE otherwise. Reviewer A hand-traced S1-01 (no execution). Reviewer B's invite-id entropy figure is a standalone `python3 -I` arithmetic check with no repository code (`notes.txt:2`); the derivation is reproduced in S2-04.

## 1. Results summary

Severity totals (28 findings, §3; refuted candidates are listed separately in §5.4 and are not counted):

| Severity | Count | IDs |
|---|---|---|
| critical | 0 | — |
| high | 0 | — |
| med | 1 | S3-05 (policy, owner-gated) |
| low-med | 1 | S1-01 (upper bound MED) |
| low | 9 | S1-02, S1-04, S2-02, S2-06, S3-06, S4-02, S5-01, S5-03, S5-06 |
| info | 17 | S1-03, S2-01, S2-03, S2-04, S2-05, S2-07, S2-08, S2-09, S3-01, S3-02, S3-03, S3-04, S3-07, S4-01, S5-02, S5-04, S5-07 |

No HIGH or CRITICAL finding was confirmed in the five surfaces. Two earlier readings were corrected in revision 2:
- The org-route delete does apply the state gate (`pool.ts:231-240`). An earlier draft said it did not.
- The invite-width item is a spec conflict, not a code defect (see S2-01). An earlier draft called it a defect.

## 2. Coverage

| Surface | Depth | Notes |
|---|---|---|
| S1 Ballot acceptance, replay, spoil/cast separation | Deep | Admission and verifier paths; placeholder gap; reverse direction via trustee-mode spoil (reviewer A). |
| S2 Eligibility, invites, enrollment, roll | Deep (chain) | Issue → redeem → roll → ballot chain traced (§5). |
| S3 Authorization, signed requests, admin, control records | Medium-deep | Authorization table (§5.2). Witness cosignature path in `admin.ts` read only at the gate. |
| S4 Parsers and serializers | Medium | Strict JSON, strict tar, archive checksums, static, import pipeline, pinned roll, draft, gossip note, webhook URL. `verifyBundle` body and `verifier-py` not read. |
| S5 DoS and resources | Medium | Rate limiter, body caps, SSE, pool, verify queue, spoil-shares cost (refuted as amplifier). SQLite growth and worker internals not fully traced. |

Not re-verified this pass: QV2P-02/03/04 (verifier PASS semantics, manifest pin, Python parity), QV2P-07 (KEK co-location), QV2P-13/14/15/17/18.

## 3. Findings

Format per finding: severity | class | evidence (file:line, re-read) | narrative (synthetic actors) | confidence | remediation | regression-test sketch.

### S1-01 | LOW-MED (upper bound MED) | Incomplete ciphertext-reuse invariant (placeholder `ph`) | CONFIRMED (gap in code, two reads); exploit construction and impact PLAUSIBLE (not executed)

- Evidence: `packages/protocol/src/ballotlog.ts:192-203` (`collectAlphas` reads only `contests[].sel`); `packages/server/src/election.ts:1360-1361` (cast branch vs `spoilAlphas`), `:1366-1367` (spoil branch vs `castAlphas`), `:763-768` (replay collection); `packages/protocol/src/ballot.ts:45` (`bits.push(k <= L - set.size ? 1 : 0)`), `:97` (`bc.ph = items.slice(N)`), `:195` (`all` includes `ph`), `:215-223` (CDS over `sel` and `ph`, binds `ctx`, binder, `cid`, `oid`, `K`, `ct`); `packages/protocol/src/schema.ts:134` (`ph` optional).
- Narrative: S1-02 of the prior audit (spoil-then-cast) was fixed by overlap checks on `sel` alphas only. Each limited contest also has placeholder ciphertexts `~ph1..~phL` with valid CDS proofs. Synthetic Voter V1 can publish a spoil B whose reveal is public, then build a cast C with fresh `sel` ciphertexts, the `ph` entries of B copied verbatim (proofs still verify, since CDS binds only `ctx`/binder/`cid`/`oid`/`ct`), and a fresh limit proof over all slots. No overlap guard sees `ph`.
- Impact (reviewer A, hand-traced): count-only. Placeholder bit k is 1 iff `k <= L - |selected|`, so the public spoil reveal fixes the count of C's limited contest. Options are not leaked; tally is unaffected. Reverse direction: a publish-mode spoil is refused by `verifySpoilReveal` (`ballot.ts:272-281`). A trustee-mode spoil (`spoil_trustee_decrypt=true`, no reveal) that reuses cast C's `ph` is admitted by the server, because the spoil branch checks only `sel` against `castAlphas` (`election.ts:1367`). Trustee layer mitigation: `packages/trustee/src/trustee.ts:836-838` builds `castA` from both `sel` and `ph` A-components of cast ballots, and `:859-860` refuses any spoil whose `sel` or `ph` reuses one (`CIPHERTEXT_WAS_CAST`). So the trustees will not decrypt such a spoil, and the count-exposure path through trustees is blocked. The server-side gap remains: the server still admits the spoil (`election.ts:1367`, with trustee share checks at `:1537-1545` not reached until shares are posted). Count exposure via trustees is therefore blocked at the trustee layer only. Impact remains count-only. Preconditions: limited contest, roll membership, spoil budget ≥ 1, supersedes chain, `minBallotIntervalSec` spacing. Breaks the CP-01/TR-01 invariant that a spoil never exposes a counted cast (QV-16 §5.13.2 item 4). Voter-initiated; no third-party selection leak.
- Severity justification: upper bound MED; LOW-MED defensible because the leak is a count and the author initiates it.
- Remediation: include `c.ph` alphas in the single shared `collectAlphas` (used by admission, replay, analysis, CP-01). Do not change `castAlphas`/`spoilAlphas` semantics. Existing rewrap test is not affected.
- Regression sketches (reviewer A, `<session-scratch>/evidence/REVIEW-S1-SECURITY-A/S1-01-test-sketch.ts.txt`). **Not runnable as written:** the sketch file cites `collectAlphas` at `ballotlog.ts:200` (the export is at `:192`, the add at `:200`), and its helpers `makeBallotWithLimit` and `buildPlaceholderRewrapCast` are undefined stubs. A limited-contest fixture must be added to `packages/server/test/helpers/world.ts` (test-only) before these can run. Labels below mean "red once a fixture exists", not "red today":
  - Test A (fastest, protocol): `packages/protocol/test/s1-placeholder-alphas.test.ts`: for a ballot with a limited contest, `collectAlphas(body, got)` must equal the set of `a` over `[...sel, ...ph]`. Expected RED today.
  - Test B (server): `packages/server/test/s1-placeholder-rewrap.test.ts`, following `s1-spoil-then-cast-rewrap.test.ts`: publish-mode spoil B, then cast C reusing `B.ph` with a fresh limit proof and matching selection count; assert `422` and `reason === 'E_SPOILED_CODE_CAST'`. Expected RED today (`201`).
  - Test D (reverse, trustee mode): trustee-mode spoil reusing cast C's `ph` must be refused with `422`. Expected RED today.
  - Analysis parity: `analyzeBallotLog` on the same entries must give `checkFailures.benaloh === false` with an `E_SPOILED_CODE_CAST` ALARM. Ballotlog.ts:147-152 currently misses `ph`.
  - To execute (not done): `npm ci` in a writable copy (not in the RO worktree), using the heavy-lock wrapper; add a limited contest to the World fixture manifest (`packages/server/test/helpers/world.ts`) if none exists. Test-only change. Also add a trustee-layer check to confirm the `trustee.ts:859-860` refusal, which the server-side test D does not exercise.

### S1-02 | LOW | Spoil branch lacks duplicate-ciphertext and chain checks (budget consumption) | CONFIRMED

- Evidence: `election.ts:1362-1369` (spoil branch: budget `st.spoils`, `codeOwner`, `castAlphas`, trustee-mode check); `:1358` (`spoiledCodes.has` only in cast branch); `:1352-1355` (`supersedes` only in cast branch).
- Narrative: synthetic Voter V1 re-wraps the same spoiled ciphertexts under different `supersedes` values until `max_spoils_per_voter` is exhausted; later legitimate spoils get `429`. Self-budget only.
- Remediation: in the spoil branch, reject overlap with `st.spoilAlphas` (or `spoiledCodes.has(code)`) with an explicit code; decide whether identical re-spoil is an error or idempotent.
- Regression sketch: `packages/server/test/` (new): admit spoil B, then spoil B' = B with another `supersedes`; assert refusal and unchanged `st.spoils` count.

### S1-03 | INFO | Cast branch does not check `castAlphas` (intra-voter reuse) | CONFIRMED (absence; reviewer A)

- Evidence: `election.ts:1352-1361` (cast branch references `spoiledCodes` and `spoilAlphas`, never `castAlphas`).
- Narrative: cross-voter copy is blocked by proofs bound to the voter binder (`ballot.ts:32-34`). Intra-voter reuse of `sel` across successive casts in one supersedes chain is not blocked. Only the latest cast counts; the public chain already links them. Linkage only.
- Remediation: add the symmetric check or record the decision as accepted.

### S1-04 | LOW | Documented abuse controls: spec status overstates implementation | CONFIRMED (absence; defect in documentation conformance)

- Evidence: `docs/29-abuse-dos-prevention.md:4` (`**Status:** Draft`), `:108` (§6.3 PoW, `GET /pow/challenge`, `X-QV-PoW`), `:214` (§9 load levels), `:240` (REQ-008 token rules), `:248` (REQ-016 "shall implement" load levels, Must), `:223` (published `/status`). Code: no PoW, load-level or public `/status` route in `packages/server/src`; the only status route is authenticated `GET /api/v1/admin/status` (`ext-routes.ts:132`).
- Narrative: registration `POST /elections/:id/registrations` (`app.ts:646`, cls A, per bucket), invite issuance `POST /elections/:id/invites` (`app.ts:565`, cls M, keyed by `M:keyId` at `http.ts:390`, not per bucket), and log writes (`app.ts:751`, cls W) rely on token buckets only (`http.ts:333`). Attacker X with many /24 or /56 buckets is limited by bucket count alone.
- Remediation (defect now, scope is owner's O-6): correct `docs/29` status and §6.3/REQ-016 claims so the spec does not claim implemented controls; then owner decides whether to implement. Release notes must not claim DoS coverage.
- Regression sketch: doc-lint test that fails if `docs/29` marks a control implemented without a matching route; after the scope decision, `POST …/registrations` without `X-QV-PoW` at level ≥ L1 returns `E_POW_REQUIRED`.

### S2-01 | INFO | Invite-token width and encoding: spec conflict, not a code defect (replaces earlier "hashed-pop mismatch") | CONFIRMED (spec conflict); earlier defect claim REFUTED

- Evidence: clients hash before redemption: `web/src/flow/invite.ts:37-38`, `web/src/flow/onboarding.ts:137-144`, `cli/src/cmd-online.ts:225-232`, `server/test/helpers/world.ts:228-231`. Spec: `docs/09-api-data-contracts.md:63` (QV-ADR-028: raw token omitted; redemption sends `b64u(SHA-256(T))`; fresh elections advertise `hashed-pop-v1`). Server: issuance `app.ts:591-595` (16-byte code, stored `storedInviteHash(sha256(code))`), redemption `app.ts:668-672` (32-byte bearer = `sha256(code)`). The server matches the ADR. Pool sets `hashed-pop-v1` for new elections (`pool.ts:158`).
- Conflict to resolve (O-2): `docs/04-identity-eligibility.md:93` says 128-bit, base32, 26 characters. `docs/29-abuse-dos-prevention.md:134` (`qvi1-` + Crockford base32 of 20 random bytes, 32 characters) and `:240` (REQ-008, 160-bit) say 160-bit. Code: 16 random bytes, base64url, 22 characters.
- Narrative: the earlier draft said hashed-pop elections cannot register anyone. That is wrong: clients send the hash. A redemption that sends the raw 22-character code returns `400` by design. The regression test in revision 1 (redeem the raw code expecting `201`) is withdrawn because it encodes the wrong contract.
- Remediation: owner picks the width and encoding (O-2) and the spec set is made consistent. No code change is required for the ADR path.

### S2-02 | LOW | Legacy registration proof of possession not bound to invite (legacy scheme only) | CONFIRMED

- Evidence: `app.ts:670` (`message = scheme === 'hashed-pop-v1' ? registrationMessage(rt.id, bearer, pk) : QV-REG-v1 ‖ rt.id ‖ pk`), `:671` (verify).
- Narrative: under `legacy-raw-v1`, the PoP does not cover the invite. If Attacker X observes a registration (TLS expected at a reverse proxy) it can resubmit the same key and PoP with another valid invite. The key is enrolled using X's invite; X cannot vote as that key. Low impact. New elections are `hashed-pop-v1` (`pool.ts:158`), so this affects legacy and migrated rows only (`electiondb.ts:170` column default).
- Remediation: bind the invite into the legacy PoP, or retire the scheme (O-5).
- Regression sketch: legacy election, PoP from registration with I1 replayed with I2 must be refused. Expect RED until O-5.

### S2-03 | INFO | Invite-to-voter correlation at hour granularity in the same database | PLAUSIBLE (privacy; owner O-3)

- Evidence: `app.ts:686-687` (`consumeInvite(..., hourRounded)` and `addVoter({ ..., registered_at: hourRounded })` in one transaction), `electiondb.ts:685-688` (conditional consume), `electiondb.ts:47-53` (`voter_invite` with `label_enc`/`contact_enc`; `voter` table), `config.ts:122-123` (7-day label/contact retention). Spec note `docs/28-data-model-storage.md:404` says the invite→voter relation is "deliberately not stored".
- Narrative: timestamps match at hour granularity. An operator with database access can match invite labels to voter keys within the same hour when few registrations occur. The code and the spec's unlinkability note disagree on what is stored. Whether the DEK is co-located is QV2P-07 (not re-verified).
- Remediation (owner O-3): batch or delay `registered_at`/`closed_at`, or move labels outside the election DB.

### S2-04 | INFO | Invite identifier mapping reduces entropy (measured ≈106.56 bits) | CONFIRMED (standalone arithmetic only; reviewer B `notes.txt:2`)

- Evidence: `app.ts:592` (`b64u(randomBytes(16)).slice(0, 26).toLowerCase().replace(/[^a-z2-7]/g, 'a').padEnd(26, 'a')`); `electiondb.ts:48` (`invite_id TEXT PRIMARY KEY`).
- Derivation: base64url alphabet is 64 symbols; after lowercasing and mapping, `a` receives 2 preimages (`A`, `a`) plus 6 unallowed symbols (`0,1,8,9,-,_`) = 8/64; `b`–`z` 2/64 each; `2`–`7` 1/64 each. Shannon entropy per character H = 3×(1/8) + 25×(1/32)×5 + 6×(1/64)×6 = 4.84375 bits. Over 22 sampled characters, H_total = 22 × 4.84375 = 106.5625 bits. The four trailing `padEnd` characters are fixed `a` and add 0 bits. The mapping is non-uniform, so the figure is entropy, not a uniform-alphabet count.
- Narrative: IDs are not secrets (revocation is signed). Impact is collision-driven PRIMARY KEY errors during a batch, and a weaker-than-stated identifier.
- Remediation: map the full random bytes to the target alphabet without discarding symbols (for example RFC 4648 base32 of the full bytes), or use a random UUID.
- Regression sketch: measure the empirical or analytic entropy of the generated id and assert 10^4 ids are unique and match `^[a-z2-7]{26}$`. The required entropy width is owner-gated (O-2: 128 vs 160 bits per `docs/04:93`, `docs/29:134,240`); do not hard-code a width here.

### S2-05 | INFO | No lower bound on invite `expires_at` | CONFIRMED

- Evidence: `app.ts:577-580` (upper bound 30 days only). An invite can be created already expired. Harmless; document or enforce `exp > issuedAt`.

### S2-06 | LOW | Invite issuance state gate is by name; accepts after roll commit in non-listed states | CONFIRMED (code)

- Evidence: `app.ts:584` (`if (['READY', 'OPEN'].includes(rt.state) || rt.terminal)`), versus registration `app.ts:658` (`… 'PAUSED' … || rt.st.rollSet !== undefined`).
- Narrative: after roll commit, invites can still be issued in PAUSED, CLOSED, TALLYING, STALLED, TALLIED, CHALLENGED or AUDIT states. Registration itself is closed (`:658`), so there is no eligibility effect, but unused invites accumulate on a committed roll.
- Remediation: also throw when `rt.st.rollSet !== undefined` in issuance (same condition as `:658`).
- Regression sketch: invite issuance after `roll_commit` must return `403 REGISTRATION_CLOSED` in every post-commit state.

### S2-07 | INFO (policy, owner O-7) | Registration auto-approves; spec describes steward approval

- Evidence: `app.ts:687` (`status: 'approved'` on insert); no `pending` writer found in `packages/server/src`. Spec: `docs/07-threat-model-security.md:207` (AS-19 "steward reviews pending registrations"), `:348` (C10 mitigation), QV-07-REQ-067.
- Narrative: the single-use invite is the only gate. No route removes an enrolled voter before roll commit.
- Remediation: owner decides whether an approval step exists (O-7). Otherwise align the spec.

### S2-08 | INFO | Idempotent replay of invite issuance returns `code_withheld` | CONFIRMED

- Evidence: `app.ts:168-177` (journal stores the redacted reply), `app.ts:603` (redact to `code_withheld: true`).
- Narrative: if the first response is lost, the codes cannot be recovered; the operator must revoke and reissue. Not a secrecy failure (codes are not stored in plaintext).

### S2-09 | INFO | Retry of a registered invite after expiry returns `422` | CONFIRMED

- Evidence: `app.ts:677` (expiry check precedes the registered-state idempotent branch at `:679-681`).
- Narrative: a voter who registered, then retries after expiry, gets `INVITE_EXPIRED` instead of the idempotent `201`. Availability only.

### S3-01 | INFO (owner O-4) | Instance administrator may delete an election through the org route | CONFIRMED (authority question; state gate present)

- Evidence: `app.ts:128-138` (`orgElection(c, 'delete')` admits `instance_admin`), `app.ts:547-553` (route; role check admits `instance_admin`; `pool.assertDeletable`), `pool.ts:231-240` (`checkDeletion`: registry and log state must be DRAFT/ARCHIVED/CANCELLED/ABORTED/IMPORTED), `pool.ts:243-249`; admin route `ext-routes.ts:206-220` uses the same states.
- Narrative: the state gate holds. What remains is whether operator keys may delete org data at all (D-84 pending, `admin.ts:12-18`).
- Regression sketch: `packages/server/test/admin-org-boundary.test.ts`: instance admin `DELETE /api/v1/elections/:id` on an `OPEN` election returns `409` (guard; should pass today).

### S3-02 | INFO (owner O-5) | Open organization registration by default

- Evidence: `packages/server/src/config.ts:213` (`registrationMode: o.registrationMode ?? 'open'`); `app.ts:284-286` (`POST /api/v1/orgs`, `auth: 'self'`, `cls: 'A'`, closed-mode check at `:286`).
- Narrative: any fresh Ed25519 key can create an organization; volume limited per bucket only. Known QV2P-11.

### S3-03 | INFO | Control-record sequencing enforced at admission (B2-05 mitigated server-side)

- Evidence: `packages/server/src/records.ts:36` (`controlSchema = controlAdmissionSchema`), `packages/protocol/src/controls.ts:18-20` (`control_seq` required), `controls.ts:36-43` (`advanceControlSeq`: exactly `current + 1`), `packages/server/src/election.ts:1202`, `:1206-1210` (admission returns 409 `CONTROL_SEQUENCE`).
- Residual (verifier only, O-1): `controls.ts:38` (`current === 0` accepts an unsequenced control, with no limit) and `packages/server/src/imports.ts:332-337`.

### S3-04 | INFO | Admin gate depends on a pending owner decision

- Evidence: `admin.ts:12-25` (`authorizeAdmin`: signed, role `instance_admin`, `orgId === null`; comment "owner decision D-84 is pending"). Gate correct as implemented.

### S3-05 | MED (policy; owner O-4) | Instance administrator may import an election into any organization

- Evidence: `ext-routes.ts:95` (`POST /api/v1/imports`, `cls: 'X'`, `auth: 'sig'`), `:99-101` (`orgId = org_id ?? a.orgId`; `if (a.role !== 'instance_admin' && a.orgId !== orgId) throw notFound`). Spec: `docs/09-api-data-contracts.md:444` and `:456` list `org/admin` for `POST /imports`.
- Narrative: an instance admin can create an election under any organization's `org_id`. The spec grants this to admin, so the code matches the spec; this is an authority decision.
- Remediation: owner decides (O-4). Either restrict to org members or record the admin write authority in the spec.

### S3-06 | LOW (policy; owner O-4) | Instance administrator can read any organization's webhook list and target URLs

- Evidence: `app.ts:961-964` (`GET /api/v1/orgs/:org/webhooks`; `orgOf(c, 'read')` at `:963`; `ownerOnly(c, 'read')` at `:964`), `app.ts:922-923` (definition: `ownerOnly` admits `instance_admin` only for `read`), `webhooks.ts:106-111` (`view` returns `url`). Spec matrix `docs/09-api-data-contracts.md:83-85` does not list webhooks.
- Narrative: target URLs may embed credentials; an admin reads them. Read-only; not in the spec matrix.
- Remediation: owner decides (O-4); add the row to the spec matrix or restrict to owner.

### S3-07 | INFO | Authority drift between spec matrix and code (code stricter)

- Evidence: spec `docs/09-api-data-contracts.md:83-84` grants admin on invites, exports, drafts, org keys and election deletion. Code denies: invites `app.ts:567` and `:625`, drafts `app.ts:410` and `:421` (all `orgElection(c)` with no admin flag), org keys `app.ts:323` and `:342` (`orgOf` rejects admin for non-read).
- Remediation: owner decides which is intended (O-4), then align the spec or the code. Code is the stricter reading.

### S4-01 | INFO | Latent lax tar reader exported from the board and server packages (QV2P-16 still open)

- Evidence: `packages/board/src/tar.ts:47-65` (`readTar`). Path checks present: absolute, `.`/`..`, empty, backslash (`:58`); duplicate check (`:59`). Missing: checksum verification, typeflag check, ustar prefix handling (`:54` takes the first 100 bytes only). Exported from `packages/board` (via `tar.ts` used by `archive.ts`) and `packages/server/src/index.ts:4` and `packages/server/src/tar.ts:2`.
- Not used by the import path: `archive.ts:13` uses `readTarStrict`; `public-exports.ts:32` uses strict.
- Remediation: remove the export or rename it internal; board test that untrusted input paths use only the strict reader.

### S4-02 | LOW (hygiene) | Draft JSON stored unvalidated

- Evidence: `app.ts:412-415` (`PUT /elections/:id/draft`: strict JSON via `rawJson`, object check, 256 KiB route cap at `:408`), `electiondb.ts:515-516` (`setDraft` stores `JSON.stringify(j)` verbatim). Strict parser depth bound `packages/crypto/src/json.ts:12` (`MAX_DEPTH = 32`).
- Narrative: draft content is never a manifest until a signed manifest is posted. Unvalidated storage is a hygiene issue (organizer tooling would receive arbitrary content; no server-side use found).

### S5-01 | LOW | Upload buffer allocated before body signature check

- Evidence: `http.ts:200` (`preflightAuth` for `sig` routes), `:209` (in-flight cap check), `:210` (`uploads++`), `:212` (`Buffer.allocUnsafe(cl)`, `cl` from `Content-Length`, before any body or signature check). `auth.ts:90-94` (`preflightAuth`: timestamp window and `keyById` only). Route cap `ext-routes.ts:95` (`maxBody: cfg.maxImportBytes`).
- Narrative: a request with a known `keyid` and `Content-Length` near `maxImportBytes` allocates before signature verification. Unknown keyid is refused before allocation (`auth.ts:90-94`), so the attacker needs a known keyid. Defaults: `maxImportUploads` 2 (`config.ts:266`, HARD 16), `maxImportBytes` 64 MiB (`config.ts:264`, HARD 1 GiB `config.ts:182`); default worst case about 128 MiB. A known-key attacker can hold both slots, so legitimate imports get `503 BUSY`. Availability only.
- Remediation: allocate lazily or stream to a temp file behind a signature check; cap pre-auth allocation.
- Regression sketch: known keyid, bad signature, `Content-Length` 1 GiB → `401` with no allocation of `cl` (spy on `Buffer.allocUnsafe`).

### S5-02 | INFO | Failure counter evicts oldest key at 100 000 regardless of block state

- Evidence: `packages/server/src/ratelimit.ts:197-205` (`FailureCounter.fail`: `if (this.m.size > 100_000)` deletes the first-inserted key). Invite failure limit `config.ts:164` (5 per 600 s).
- Narrative: about 100 000 distinct buckets (cheap over IPv6 /56) reset a target's failure record. Those buckets already give ~5 × 100 000 guesses per window without eviction, so eviction adds little. Invite codes are 128-bit.
- Remediation: evict unblocked keys first.

### S5-03 | LOW (config-dependent) | Client-supplied bucket header trusted when configured

- Evidence: `packages/server/src/http.ts:259` (`cfg.bucketHeader ? req.headers[...] : undefined`), `config.ts:48-49` ("proxy-supplied"), default undefined (`config.ts:220`).
- Narrative: if an operator sets `bucketHeader` without a proxy that overwrites it, any client chooses its bucket. No check that the socket peer is a trusted proxy.
- Remediation: accept the header only from configured proxy addresses; document.
- Regression sketch: with `bucketHeader` set and a direct client, two requests with different header values must share one bucket.

### S5-04 | INFO | SSE outbox has no per-election size cap (QV2P-08 still open)

- Evidence: `packages/server/src/election.ts:381` is retention only (outbox dropped 30 days after ARCHIVED). A search of `electiondb.ts` and `sse.ts` found no per-election cap.

### S5-06 | LOW | Rate-limiter eviction also resets ordinary token buckets at 100 000 keys

- Evidence: `ratelimit.ts:35-43` (`evictIfNeeded` deletes the oldest key of the token-bucket map when `size > max`, `maxEntries = 100_000`).
- Narrative: the earlier §4 statement "rate limiter cap OK" was incomplete. Eviction is not per-key fair; an attacker with 100 000 buckets resets a victim's token bucket.
- Remediation: evict least-recently-used with a per-class floor, or size the map by configuration with a monitored alarm.

### S5-07 | INFO | Key-existence timing oracle on signed routes (not measured)

- Evidence: `auth.ts:90-94` (`preflightAuth` throws immediately for unknown keyid), `http.ts:200`; for a known keyid the body is read (`readUpload` up to the route cap, or `readBody` for JSON routes) before `authenticate` at `auth.ts:66-79`. Comment `auth.ts:72` claims uniform failure, and the error text is the same, but the timing is not.
- Narrative: response latency reveals whether a keyid exists. Confidence MED; not measured.
- Remediation: run a dummy verification and read-or-discard budget on the unknown path, or accept and document.

### S5-05 | REFUTED as DoS amplifier (kept for coverage; not counted)

`POST /elections/:id/spoil-shares` (`app.ts:506`, cls W, no auth): the trustee signature is checked before any proof work (ctx check `election.ts:1569`, signature `:1571`; key-confirmation gate `:1572`; `spoilSetValid` is queued after them at `:1591-1592`). The body cap is `app.ts:506` (`maxBody: 1_048_576`); the schema check is `election.ts:1556`. Remaining unauthenticated cost is that 1 MiB JSON parse and one Ed25519 verification, both rate-limited per bucket.

## 4. Owner-gated decisions (not resolved here)

- **O-1 Verifier control cutoff.** Unsequenced controls are accepted while `controlSeq === 0` (`controls.ts:38`, `imports.ts:332-337`). Make the historical cutoff explicit or drop it. Owner decides (B2-05 residual).
- **O-2 Invite-token width and encoding.** Conflict among `docs/04:93` (128-bit, base32-26), `docs/29:134,240` (160-bit), `docs/09:63` (hash-on-wire), code (16 bytes, base64url-22). Owner picks one. Gates S2-01 and S2-04.
- **O-3 Timestamps and co-located labels.** `docs/28:404` says invite→voter is not stored; code stores hour-rounded linkage and sealed labels in the same DB (S2-03). Privacy/logging bucket (QV-09/QV-29).
- **O-4 Instance-admin authority.** Delete (S3-01), import into any org (S3-05), webhook read (S3-06), and the spec-versus-code matrix (S3-07). Also D-84 (S3-04).
- **O-5 Registration scheme and open registration.** Open org registration default (S3-02); legacy PoP binding (S2-02). New elections are `hashed-pop-v1` (`pool.ts:158`); legacy default `electiondb.ts:170` affects migrated/imported rows only.
- **O-6 Scope of PoW and load levels.** Owner decides scope and timing (S1-04). The documentation-status correction in S1-04 is not a policy choice and is required now.
- **O-7 Steward approval.** Whether registration should be approved by a steward (S2-07; `app.ts:687`; `docs/07:207,348`).

## 5. Checked and OK, and eligibility chain

### 5.1 Eligibility chain (issue → redeem → roll → ballot)

- Issue: org gate `app.ts:567`; state gate `:584` (see S2-06); CSPRNG `:591-592`; hash `:595`; atomic write `:601` (`electiondb.ts` batch insert, `voter_invite` UNIQUE on `code_hash`, `electiondb.ts:48-49`).
- Redeem `app.ts:646-692`: rate-limit failures `:657`; mutex `:655`; closed if state or roll committed `:658`; strict pk and PoP point check `:665-667`; PoP verified before lookup `:670-671`; lookup `:672`; revoked `:675`, expired state and time `:676-677`; pinned roll membership `:678`; registered-idempotent `:679-681`; duplicate key `:683`; roll cap `:684`; conditional consume `:686` with `electiondb.ts:685-688`; voter insert `:687`, `voter.pk UNIQUE` `electiondb.ts:53`.
- Roll binding: `election.ts:402-428` (canonical roll keys, `requireRegistrationMember` around `:420`); pinned roll `election.ts:431-447`; roll commit `election.ts:1313-1326` and replay `:738-751`; roll persistence `electiondb.ts:709-720`.
- Ballot: `vBallot` `election.ts:1336-1349` (author is roll voter, `ctx` match), supersedes `:1352-1354`, per-voter cap `:1355`, code cross-voter duplicate `:1356-1357`.
- Refuted in this chain: invite reuse after expiry (expiry precedes consume); double redemption race (mutex and conditional UPDATE); cross-election replay (election ctx hashes the manifest hash, `packages/protocol/src/dkg.ts:175`; ballot signatures are over `castDigest`/`spoilDigest` which include ctx, `ballot.ts:136-141`, verified at `ballot.ts:259-262`); post-open voter addition (`app.ts:658`, `:684`); "revoked member ballots" not applicable (no voter revocation; roll fixed at commit).

### 5.2 Authorization table (route | method | gate | location)

| Route | Method | Gate | Location |
|---|---|---|---|
| `/api/v1/orgs` | POST | self-PoP signature, cls A, open by default | `app.ts:284-302` |
| `/api/v1/orgs/:org` | GET | sig, org read (instance_admin read) | `app.ts:140-147` (orgOf) |
| `/api/v1/orgs/:org/keys` | POST | sig, org_owner, PoP over org and key | `app.ts:323-324`, `:330-336` |
| `/api/v1/orgs/:org/keys/:keyid` | DELETE | sig, org_owner, last-owner guard | `app.ts:342-346` |
| `/api/v1/orgs/:org/elections` | POST | sig, org member (any role) | `app.ts:364-366` |
| `/api/v1/elections/:id/draft` | PUT | sig, org member, state DRAFT | `app.ts:408-412` |
| `/api/v1/elections/:id/invites` | POST | sig, org member, state gate | `app.ts:565-567`, `:584` |
| `/api/v1/elections/:id/invites/:invite` | DELETE | sig, org member | `app.ts:625` |
| `/api/v1/elections/:id/registrations` | POST | none; invite + PoP | `app.ts:646-692` |
| `/api/v1/elections/:id` | DELETE | sig, org member or instance_admin; state gate | `app.ts:547-553`, `pool.ts:231-249` |
| `/api/v1/elections/:id/log/entries` | POST | none; signed entry headers (cls W) | `app.ts:751` |
| `/api/v1/elections/:id/spoil-shares` | POST | none; trustee signature | `app.ts:506`, `election.ts:1572` |
| `/api/v1/imports` | POST | sig; org or instance_admin | `ext-routes.ts:95-101` |
| `/api/v1/orgs/:org/webhooks` | GET | sig; org owner or instance_admin read | `app.ts:961-963`, `:923` |
| `/api/v1/admin/*` | all | sig; instance_admin, `orgId` null | `ext-routes.ts:132-206`, `admin.ts:19-25` |
| `/api/v1/elections/:id/gossip/checkpoints`, `/gossip/*` | POST | none; cls G; note text checks | `ext-routes.ts:42-64`, `gossip.ts:28`, `:50-56` |
| Public reads (roll, voters, events, SSE) | GET | none; read-key gate when `access=link` | `app.ts:116-127` (`readable`) |

### 5.3 Other checked-OK invariants

- Ballot window and phase: `election.ts:1330-1334`.
- Cast of a ballot already spoiled by code: `election.ts:1358`, `ballotlog.ts:178`.
- Spoil-then-cast ciphertext reuse on the `sel` set (prior QV2P-01): fixed on this head. Admission `election.ts:1360-1361`, replay `:763-768`, analysis CP-01 both orders `ballotlog.ts:147-152`; test `packages/server/test/s1-spoil-then-cast-rewrap.test.ts` (not executed).
- Strict JSON: `packages/crypto/src/json.ts:139` (`Object.create(null)`), duplicate keys refused, safe integers, depth 32 (`json.ts:12`).
- Strict tar reader: checksum `board/src/tar.ts:88-90`, typeflag `:99`, names `:78`, `:98`, duplicates `:106`, sizes `:105`, trailing data `:82`. Archive checksums `board/src/archive.ts:14-38` (no unlisted or missing members; no extraction).
- Import pipeline: entry cap `imports.ts:196`, worker verification `imports.ts:36-85`.
- Pinned roll parser: `pinned-roll.ts:14-23` (1..maximum keys, canonical lowercase 32-byte hex; maximum `maxVotersPerElection` default 10 000, HARD 100 000 `config.ts:241`; request body cap `MAX_ENTRY_REQ` 1 153 434 at `app.ts:52` limits practical size to about 17 000 keys).
- Gossip note text: `gossip.ts:28` (printable ASCII and LF), `:50-56`; unauthenticated route capped at 16 KiB (`ext-routes.ts:42`).
- Webhook URL policy (own re-read): `ssrf.ts:149` (https only), `:150` (credentials in URL refused), `:177-187` (resolved address selected, literal IPs handled), `:233-237` (connection uses the checked address `cb(null, r.ip, r.family)`). Redirect and DNS rebinding behaviour beyond these lines not traced.
- Static serving: `static.ts:64-72` (map lookup, SPA fallback only for extensionless paths).
- Route body caps and content type: `http.ts:180-191`, `:364-366`, `:201-206`. Pre-body rate limit: `http.ts:330-337`.
- Request authentication: `auth.ts:35-58` (header shape, duplicate parameter refusal), `:66` (±120 s window), `:73` (uniform failure path), `:79` (nonce recorded after signature), `controldb.ts:305` (revoked keys excluded).
- Org boundary: `app.ts:140-147`, `:324`, `:343`, `:346`.
- Roll membership with pinned roll: `election.ts:420-426`.
- Quarantine clearing requires configured witnesses and checkpoint evidence: `admin.ts:276-283`.
- Rate limiter token buckets: cap at `ratelimit.ts:35-43` (see S5-06: eviction is not fair).
- Concurrency bounds: verify queue `election.ts:934` (503 when full), runtime pool `pool.ts:74-82` (503 when all busy), import uploads `http.ts:209`, SSE total and per-bucket `sse.ts:60-68`, slow-client drop `sse.ts:150-151`.
- Idempotency and journal: redacted reply persisted (`app.ts:168-177`, `:603`); no plaintext invite codes after issuance.
- Ed25519 strict verification: `packages/crypto/src/ed25519.ts:37-45` (reviewer A). Scalar canonicality not independently verified: [UNVERIFIED].
- Integer handling: safe-integer checks in JSON parse and bounds on request fields (reviewer A). Not exhaustively checked: [UNVERIFIED].
- Close/accept race: pre-check and state transitions under the per-election mutex (`election.ts:929-951`). Close-path mutex coverage not traced: [UNVERIFIED].

### 5.4 Reviewer-A refuted-as-new-issue list

Cross-election replay (ctx binds manifest hash); unknown fields rejected (closed schema `schema.ts` `obj`); revote counts consistent; integer overflow not reachable from the parsers read; spoil-shares cost (S5-05). Each is listed so coverage is visible; none is an issue on this head.

### 5.5 Candidate gaps not traced (UNVERIFIED)

Raised by the rev-2 reviewer. Each cited line was opened; none was traced to a conclusion. Do not treat as findings. Owner items are not decided here.

1. **Per-voter cast timing may be public.** Log entries are stamped with the server clock `at = this.env.nowSec()` (`packages/server/src/election.ts:951`). Spacing is limited by `minBallotIntervalSec` default 10 (`packages/server/src/config.ts:234`). If entry times are exposed in public reads, per-voter cast timing is observable. Not traced: whether `at` appears in public log or SSE output.
2. **Ballot-to-voter linkage and ph count.** The cast body carries the voter key (`packages/protocol/src/schema.ts:131`, `voter: hex(32)`). Public reads apply when `access` is public (`packages/server/src/app.ts:116-127`, `readable`). Linkage of ballot to voter is by design for verification; whether the placeholder count (S1-01) is then public, and what privacy intent is stated, is not traced.
3. **Ballot code as receipt.** `ballotCode = H(jcs(body))` (`packages/protocol/src/ballot.ts:65-67`) is public and computable by the voter. Coercion and receipt-freeness were not assessed; the voter can prove a code to a coercer. <!-- claims-lint-ignore -->
4. **Spoil-share storage before publication.** `spoil_share` stores the trustee-signed `record` as plain text (`packages/server/src/electiondb.ts:111-117`, `record TEXT`), inserted at `electiondb.ts:727` (`insertSpoilShare`). Whether the record is sealed before insert, or only published after threshold, was not traced. QV2P-07 (KEK/DEK custody) is also not re-verified.
5. **Clock trust.** Voting window and phase checks use the server clock (`packages/server/src/election.ts:1330-1334`, `:951`). Invite expiry uses the same clock (`packages/server/src/app.ts:677`). Clock skew, operator clock control and `clock_skew_s` handling were not traced.

## 6. Prior findings: status on this head

| Prior ID | Prior status | This pass | Evidence |
|---|---|---|---|
| QV2P-01 / S1-02 (spoil-then-cast on `sel`) | Open on integration ref | FIXED on PR #71 head; placeholder gap remains (S1-01) | `election.ts:1360-1361`, `ballotlog.ts:147-152`, test file |
| QV2P-11 (open registration default) | Open | STILL OPEN | `config.ts:213` |
| QV2P-08 (SSE outbox unbounded) | Open | STILL OPEN | `election.ts:381` (retention only) |
| QV2P-12 / B3-01 (registration contract) | Blocked | Reclassified: spec-level invite-width conflict (S2-01/O-2); no client defect | `app.ts:591-595`, `:668`; `docs/09:63` |
| QV2P-16 (lax tar reader) | Open | STILL OPEN as latent export | `board/src/tar.ts:47`, `server/src/index.ts:4` |
| QV2P-19 / B2-05 (control replay) | Open | Server-side MITIGATED; verifier residual O-1 | `controls.ts:36-43`, `election.ts:1202-1210` |
| QV2P-03, QV2P-07, QV2P-02, QV2P-04 | Open | NOT RE-VERIFIED | — |

## 7. Limits

- Static only. Nothing was built, installed or executed by the author or reviewers. Every regression sketch is unexecuted and must be run in a writable copy under the heavy-lock wrapper.
- CONFIRMED items were re-read by a separate pass. PLAUSIBLE items (S1-01 exploit construction, S2-03, S5-07) are flagged.
- No independent cryptographic review of the ZK construction (CDS, limit proof, Benaloh check). Nothing here is a cryptographic assurance.
- No exploit code or PoC was written.
- This is AI review evidence only. A professional cryptographic and election-security assessment is still required before any real use.
