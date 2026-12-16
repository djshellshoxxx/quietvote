# S1 — Static adversarial review of PR #71 source (Issue #93, Lane 28)

**Status:** AI-assisted static review. Not a professional cryptographic or election-security assessment. Not a penetration test. Experimental prototype: do not use for real elections.
**Base:** PR #71 head `891092bf3f4d3443f6e97ef4cdfe022d3211876c` (branch `qv/s1-security-audit`, worktree `s1-security-audit`).
**Method:** read-only source review. No builds, no tests executed, no exploit execution, no network calls to real hosts. Test sketches below are not run.
**Actors:** all actors are synthetic (Voter V1, Coordinator C, Admin A, Attacker X).
**Licence:** no code is copied from PR #71 into this document. Paths and line numbers only. Licence remains unresolved (see the main README); nothing here selects one.

## 0. Method

Trail of Bits guidance was fetched (2026-12-16):
- `https://github.com/trailofbits/skills` README: lists `audit-context-building`, `insecure-defaults`, `sharp-edges`, `fp-check`, `variant-analysis`, `differential-review`, `spec-to-code-compliance`.
- `https://github.com/trailofbits/skills/tree/main/plugins/audit-context-building`: 10-step method (map pieces and entry points → persisted state → highest-weight functions → per-function assumptions and promises → cross-function rules → record unchecked assumptions with the line where a check belongs).
- `fp-check`: the fetched page did not describe its verification steps. Not used beyond the general "second independent read before CONFIRMED" rule below.

Checklist actually used (distilled):
1. Assets and trust boundaries from `docs/07-threat-model-security.md` §3–§6 and `docs/29-abuse-dos-prevention.md`.
2. Entry points: `packages/server/src/app.ts` route table, `ext-routes.ts` (admin, imports), `http.ts` request pipeline.
3. Persisted state: `electiondb.ts` (voter, voter_invite, ballot index), `controldb.ts` (account_key, nonce, idem), `election.ts` runtime state (`castAlphas`, `spoilAlphas`, `spoiledCodes`, `controlSeq`).
4. Invariants per surface; abuse case per invariant; check both admission (`election.ts`) and independent verification (`protocol/src/ballotlog.ts`, `imports.ts`).
5. Insecure-defaults pass (`registrationMode`, `bucketHeader`, upload caps) and sharp-edges pass (footguns: pre-auth allocation, trusted headers, optional pins).
6. Confidence rule: CONFIRMED only after a second, independent re-read of the cited lines (done with a separate Grep/Read pass for every CONFIRMED item). Otherwise PLAUSIBLE.

Severity: critical / high / med / low / info. No HIGH or CRITICAL finding was confirmed in the five surfaces in this pass.

## 1. Coverage (honest)

| Surface | Depth | Notes |
|---|---|---|
| S1 Ballot acceptance, replay, spoil/cast separation | Deep | Admission and verifier paths read; placeholder gap found. |
| S2 Eligibility, invites, enrollment | Medium | Issuance, redemption, roll binding read. Hashed-pop contract cross-checked against known B3-01. |
| S3 Authorization, signed requests, admin, control records | Medium-deep | Auth pipeline, org boundary, admin routes, control sequencing read. Witness cosignature path in `admin.ts` read only at the gate. |
| S4 Parsers and serializers | Medium | Strict JSON, strict tar, archive checksums, static serving, import pipeline read. Full `verifyBundle` body and `verifier-py` not read. |
| S5 DoS and resources | Medium-light | Rate limiter, body caps, SSE, pool, verify queue read. SQLite growth and worker pool internals not fully traced. `spoil-shares` (`app.ts` ~506) cost not analysed. |

Not verified this pass: prior items QV2P-03 (manifest pin), QV2P-07 (KEK co-location), QV2P-02 and QV2P-04 (verifier PASS semantics and Python parity), QV2P-13/14/15/17/18. They are carried as "not re-verified" in §5.

## 2. Findings

Format: ID | severity | class | file:line | narrative | evidence | confidence | remediation | regression test sketch.

### S1-01 | MED | Incomplete ciphertext-reuse invariant (ballot secrecy) | CONFIRMED (gap in code, two reads); exploit construction PLAUSIBLE (not executed)

- Files: `packages/server/src/election.ts:763`, `:768`, `:1360-1361`, `:1366-1367`; `packages/protocol/src/ballotlog.ts:192-203` (`collectAlphas`), `:147-152`; `packages/protocol/src/ballot.ts:45`, `:97`, `:195`, `:229`; `packages/protocol/src/schema.ts:134`.
- Narrative: S1-02 (spoil-then-cast) was fixed by tracking alphas of spoils and casts. The ciphertext set is collected from `contests[].sel` only. Each contest also carries placeholder ciphertexts `ph` (`~ph1..~phL`) that are real ElGamal encryptions with valid CDS proofs. Synthetic Voter V1 publishes a spoil (reveal published, so `xi` is public). V1 then casts a ballot that keeps the spoil's `ph` ciphertexts and proofs, uses fresh `sel` ciphertexts, and builds a fresh limit proof. Every overlap guard passes because `ph` is never collected. The counted cast's placeholder plaintexts are then derivable from the public spoil reveal.
- Why the leak is real: `selectionBits` sets placeholder bit k to 1 iff `k <= L - |selected|` (`ballot.ts:45`). The placeholder plaintexts therefore encode the number of selections in the contest. CDS proofs bind `(ctx, binder, cid, oid, K, ct)` only (`ballot.ts:215-223`), so reused `ph` entries verify under the same voter binder without any change.
- Impact: partial plaintext disclosure of a counted ballot (selection count per contest) after a spoil reveal. The author is the only party who can perform the reuse, so harm to third parties requires coercion or cooperation. It still breaks the stated invariant "a spoil never opens a counted cast" (CP-01/TR-01, QV-16 §5.13.2 item 4).
- Evidence (quoted):
  - `ballotlog.ts:192-203`: `const contests = (body as { contests?: unknown } | null)?.contests; ... const sel = (c as { sel?: unknown } | null)?.sel; ... for (const x of sel) { ... into.add(a); }`. No read of `ph`.
  - `ballot.ts:195`: `const all = body.contests.flatMap((c) => [...c.sel, ...(c.ph ?? [])]);`, so the protocol already treats `ph` as ciphertexts. Inconsistent with `collectAlphas`.
  - `ballot.test.ts:91` defines its own `alphas` helper that includes `c.ph`, which shows the intended invariant.
- Remediation: collect `c.ph` alphas in `collectAlphas` (single shared function used by admission, analysis and CP-01). Keep `castAlphas`/`spoilAlphas` semantics unchanged. Add a re-read of `ballotlog.ts` parity tests.
- Regression test sketch:
  - `packages/protocol/test/ballot.test.ts`: `collectAlphas(B, s)` must contain every `B.contests[i].ph[k].a` (assert `s.size === sel.length + ph.length` over all contests).
  - `packages/server/test/s1-spoil-then-cast-rewrap.test.ts` (new sibling `s1-placeholder-rewrap.test.ts`): admit spoil B (reveal published); build cast C with `sel` fresh, `ph` copied from B, and a fresh `lim` proof; assert `422` and `reason === 'E_SPOILED_CODE_CAST'`.
  - Analysis: `analyzeBallotLog` on the same two entries must set `checkFailures.benaloh === false` with an `E_SPOILED_CODE_CAST` ALARM.

### S1-02 | LOW | Spoil path lacks duplicate-ciphertext and chain checks (budget consumption) | CONFIRMED

- File: `packages/server/src/election.ts:1362-1369` (spoil branch of `vBallot`); contrast `:1358` (cast-only `spoiledCodes` check) and `:1352-1355` (cast-only `supersedes` check).
- Narrative: a spoil is not chain-checked (the regression test comment says so) and is not rejected when its ciphertexts already appear in an admitted spoil. Synthetic Voter V1 re-wraps the same spoiled ciphertexts under different `supersedes` values until `max_spoils_per_voter` is exhausted, so later legitimate spoils return 429. Only the voter's own budget is affected.
- Evidence: `election.ts:1358` is the only `spoiledCodes.has` check and sits in the cast branch. The spoil branch checks `st.spoils` (budget), `st.codeOwner`, `castAlphas` only.
- Remediation: in the spoil branch, reject when `alphas` overlap `st.spoilAlphas` (or when `spoiledCodes.has(code)`) with an explicit error code. Decide whether re-spoil of identical ciphertext is an error or idempotent (owner-neutral; defect-level fix).
- Regression test sketch: `packages/server/test/` new test: admit spoil B, then spoil B' = B with another `supersedes`; assert the second is refused and `max_spoils_per_voter` budget unchanged (`st.spoils` count).

### S1-03 | INFO | Cast path does not check `castAlphas` (intra-voter reuse) | PLAUSIBLE

- File: `election.ts:1355-1361` (cast branch checks `spoiledCodes` and `spoilAlphas` only).
- Narrative: cross-voter copy is blocked because proofs bind the voter binder (`ballot.ts:33`, `binderFor(ctx, voterPk)`). Intra-voter reuse of `sel` ciphertexts across two casts in the same supersedes chain is not blocked at admission. Only the latest cast counts, so impact is limited to linkability of a voter's own successive ballots, which the public supersedes chain already exposes.
- Remediation: either add the symmetric `castAlphas` check or document the decision as accepted. Low priority.

### S1-04 | MED | Documented abuse controls are not implemented | CONFIRMED (absence)

- Files: spec `docs/29-abuse-dos-prevention.md:108-127` (§6.3 PoW: `GET /pow/challenge`, header `X-QV-PoW`), `:214-250` (§9 load levels, REQ-016 "shall implement" = Must), `:223` (published `/status`). Code: no PoW, no load-level logic and no `/pow/challenge` or public `/status` route in `packages/server/src`. Grep for `pow|PoW|loadLevel|load_level` returned no PoW symbols (only an unrelated comment at `controldb.ts:273`).
- Narrative: registration (`app.ts:646`), invite issuance (`app.ts:565`), and ballot/log writes (`app.ts:751`, cls W) rely on per-bucket token-bucket limits only (`http.ts:330-337`). Synthetic Attacker X with many /24 or /56 buckets is limited only by bucket count. The QV-29 design treats this as a load lever, not Sybil defence.
- Status: `docs/29` header says `Draft`. The requirement wording is Must.
- Remediation: owner decides whether PoW and load levels are in scope for the current milestone (see O-6). If deferred, downgrade REQ-016 and §6.3 claims in docs. Do not claim DoS coverage in release notes.
- Regression test sketch: after the scope decision, `POST /api/v1/elections/:id/registrations` without a valid `X-QV-PoW` at load level ≥ L1 returns 428/403 `E_POW_REQUIRED`. Until then, a doc-lint test that fails if `docs/29` claims implemented status without a matching route.

### S2-01 | MED | Hashed-pop invite contract mismatch (availability) | CONFIRMED (cross-reference: known as B3-01; owner-gated width decision O-2)

- Files: issuance `packages/server/src/app.ts:591-595` (`randomBytes(16)`, `storedInviteHash(sha256(unb64u(code)!))`); redemption `app.ts:668-672` (`canonicalB64u(b.invite_code, scheme === 'hashed-pop-v1' ? 32 : 16)`; `storedInviteHash(bearer)`).
- Narrative: in a `hashed-pop-v1` election the issued invite code is 16 bytes (22 base64url characters). Redemption requires a 32-byte bearer, so a code exactly as issued returns `400 BAD_REQUEST` (`app.ts:669`). The stored verifier is `storedInviteHash(sha256(code))`, but redemption hashes the raw 32-byte bearer. Only a client that sends `sha256(code)` as `invite_code` could succeed, and no such client is issued by the server.
- Impact: hashed-pop elections cannot register voters as shipped. Not a confidentiality or integrity break.
- Remediation: owner decides invite-token width and the bearer definition (O-2). Then align issuance, redemption and `storedInviteHash` input in one function with a round-trip test.
- Regression test sketch: `packages/server/test/registration.test.ts`: create `hashed-pop-v1` election, issue invite, redeem the issued code with a valid PoP; assert `201`. Currently fails with `400`.

### S2-02 | LOW | Legacy registration proof of possession is not bound to the invite | CONFIRMED (legacy scheme)

- File: `packages/server/src/app.ts:670` (`const message = scheme === 'hashed-pop-v1' ? registrationMessage(rt.id, bearer, pk) : new Uint8Array([...utf8(`QV-REG-v1\0${rt.id}\0`), ...pk]);`).
- Narrative: under `legacy-raw-v1` the PoP covers only election id and key. A registration observed by Attacker X on the wire (TLS is expected at a reverse proxy, see QV2P-11/S5) can be resubmitted with a different valid invite code. The effect is that the key is enrolled and the other invite is consumed. X cannot vote as that key (it lacks the secret key). Victim can still be enrolled by X's invite. Low impact.
- Remediation: bind the invite hash into the legacy PoP only for new elections, or migrate to `hashed-pop-v1` (owner decision O-5 covers scheme defaults).
- Regression test sketch: `registration.test.ts`: for a legacy election, PoP from registration with invite I1 replayed with invite I2 must be refused. Expect failure until the scheme decision.

### S2-03 | INFO | Invite-to-voter correlation at hour granularity in the same database | PLAUSIBLE (privacy; owner-gated O-3)

- Files: `app.ts:686-687` (`consumeInvite(inv.invite_id, Math.floor(nowMs() / 3_600_000) * 3_600_000)` and `addVoter({ ..., registered_at: Math.floor(nowMs() / 3_600_000) * 3_600_000 })` in the same transaction); `electiondb.ts:47-51` (`voter_invite` with `label_enc`, `contact_enc` in the same DB); `config.ts:122-123` (label/contact retention 7 days).
- Narrative: the two timestamps match at hour granularity. An operator with database access (and, per QV2P-07 not re-verified here, a DEK stored alongside the data) can match invite labels to voter keys within the same hour bucket when few registrations occur. Voter-to-ballot linkage is by design public (`voter_kid` ↔ ballot), so this chains invite label → key → ballot within the retention window.
- Status: privacy-logging bucket is owner-gated (QV-09/QV-29 bucket). Not resolved here.
- Remediation (proposed, owner to decide): delay or batch `registered_at` and `closed_at`; or store invite label outside the election database.

### S2-04 | INFO | Lossy invite identifier derivation | CONFIRMED

- File: `app.ts:592` (`const id = b64u(randomBytes(16)).slice(0, 26).toLowerCase().replace(/[^a-z2-7]/g, 'a').padEnd(26, 'a');`), table `electiondb.ts:48` (`invite_id TEXT PRIMARY KEY`).
- Narrative: base64url characters `0,1,8,9,-,_` are replaced by `a`, so 16 random bytes yield far less than 128 bits of identifier entropy. Identifiers are not secrets (revocation is signed), but collisions produce a PRIMARY KEY error during the batch.
- Remediation: `base32` (RFC 4648 alphabet) of the full random bytes, or a random UUID. Regression: 10^4 generated ids unique and match `^[a-z2-7]{26}$`.

### S2-05 | INFO | No lower bound on invite `expires_at` | CONFIRMED

- File: `app.ts:578-582` (upper bound 30 days only). An invite may be created already expired. Harmless; document or enforce `exp > issuedAt`.

### S3-01 | INFO (owner-gated) | Instance administrator may delete an election through the org route | CONFIRMED (documented exception; state gate present)

- Files: `app.ts:128-138` (`orgElection(c, 'delete')` lets `instance_admin` through), `app.ts:547-553` (`DELETE /api/v1/elections/:id`; role check admits `instance_admin`; then `pool.assertDeletable`); `pool.ts:231-240` (`checkDeletion`: state must be DRAFT/ARCHIVED/CANCELLED/ABORTED/IMPORTED for both registry and log state); `pool.ts:243-249`.
- Narrative: an instance admin key can delete an election of any organization, but only in the same deletable states as the admin route (`ext-routes.ts:206-220`). The state gate is not bypassed (corrects an earlier reading of this pass). What remains is the authority question: may operator keys delete org data at all. The comment at `app.ts:128` says operator exceptions are named per route; this is one.
- Note: whether an instance admin may delete at all is owner decision O-4 (D-84 pending per `admin.ts:12-18`).
- Regression test sketch: `packages/server/test/admin-org-boundary.test.ts`: instance admin `DELETE /api/v1/elections/:id` on an `OPEN` election returns `409` (guard test; should pass today). If O-4 removes the exception, flip to `403`.

### S3-02 | INFO | Open organization registration by default | CONFIRMED (known QV2P-11)

- File: `packages/server/src/config.ts:213` (`registrationMode: o.registrationMode ?? 'open'`); `app.ts:284-286` (`POST /api/v1/orgs`, `auth: 'self'`, `cls: 'A'`, closed-mode check at `:286`).
- Narrative: any holder of a fresh Ed25519 key can create organizations. Rate class A limits volume per bucket only. Decision owner-gated (O-5).

### S3-03 | INFO | Control-record sequencing is enforced at admission (B2-05 mitigated server-side)

- Files: `packages/protocol/src/records.ts:36` (`controlSchema = controlAdmissionSchema`) requires `control_seq`; `controls.ts:19` (`control_seq: int(1, MAX_SAFE_INTEGER)` required); `controls.ts:36-43` (`advanceControlSeq` requires exactly `current + 1`); `election.ts:1201-1212` (control admission uses it, returns 409 `CONTROL_SEQUENCE`).
- Status: server admission rejects replayed or stale pause/resume. Verifier residual is O-1.

### S3-04 | INFO | Admin authorization gate depends on a pending owner decision

- File: `packages/server/src/admin.ts:12-25` (`authorizeAdmin`, comment "owner decision D-84 is pending"). Gate itself is correct: signed request, role `instance_admin`, `orgId === null` (`admin.ts:19-24`).

### S4-01 | INFO | Latent lax tar reader exported from the board package (QV2P-16 still open)

- File: `packages/board/src/tar.ts:47-65` (`readTar`): no checksum verification, accepts any typeflag, no duplicate or `..` check beyond path segments.
- Not used by the server (`archive.ts:13` uses `readTarStrict`; `public-exports.ts:32` uses strict). `packages/server/src/tar.ts:2` re-exports it. Latent: any future caller on untrusted input inherits the lax behaviour.
- Remediation: remove the export or rename it to a non-public name; add a board test that `readTar` is not used on untrusted input paths.

### S5-01 | LOW | Upload buffer allocated before body signature check | PLAUSIBLE

- Files: `packages/server/src/http.ts:199-212` (`preflightAuth` then `Buffer.allocUnsafe(cl)` with `cl` from `Content-Length`, before any body or signature verification); `auth.ts:90-94` (`preflightAuth` checks only timestamp window and `keyById` existence).
- Narrative: a request carrying a known `keyid` (public or leaked) and a `Content-Length` up to `maxImportBytes` causes an allocation before the signature check. Bounds: `maxImportUploads` default 2 (`config.ts:266`, HARD 16), `maxImportBytes` default 64 MiB (`config.ts:264`, HARD 1 GiB `config.ts:182`). Default worst case about 128 MiB per instance.
- Remediation: cap pre-auth allocation to a small value until a signature over headers is verified, or stream to a temp file with the signature check first.
- Regression test sketch: `packages/server/test/imports.test.ts`: request with known keyid and bad signature and `Content-Length: 1 GiB` must return `401` without the process allocating `cl` bytes (spy on `Buffer.allocUnsafe` or RSS bound).

### S5-02 | LOW | Failure-counter eviction can reset a throttled invite bucket | CONFIRMED (code); exploit needs ~100k distinct buckets

- File: `packages/server/src/ratelimit.ts:197-205` (`FailureCounter.fail`: when `m.size > 100_000`, deletes the oldest key regardless of whether it is blocked).
- Narrative: Attacker X with ≥100k distinct buckets (cheap over IPv6 /56) evicts the failure record of a target bucket, resetting `inviteFail` (5 per 600 s, `config.ts:164`). Invite codes are 128-bit, so brute force remains infeasible; this is defence-in-depth loss.
- Remediation: evict oldest unblocked keys first, or keep blocked keys until expiry.
- Regression test sketch: `packages/server/test/ratelimit*.test.ts`: fill 100_001 keys, assert a blocked key is still blocked.

### S5-03 | LOW (config-dependent) | Client-supplied bucket header trusted when configured

- Files: `packages/server/src/http.ts:259` (`cfg.bucketHeader ? req.headers[...] : undefined`); `config.ts:48-49` ("proxy-supplied"); default `bucketHeader` undefined (`config.ts:220`).
- Narrative: if an operator sets `bucketHeader` without a proxy that overwrites the header, any client chooses its bucket and evades per-bucket limits. No validation that the socket peer is a trusted proxy.
- Remediation: accept the header only from configured trusted peer addresses; otherwise ignore it. Document in deployment notes.
- Regression test sketch: `packages/server/test/config-rate-finite.test.ts`: with `bucketHeader` set and a direct client peer, two requests with different header values must share one bucket.

### S5-04 | INFO | Known: SSE outbox has no per-election size cap (QV2P-08 still open)

- File: `packages/server/src/election.ts:381` (outbox dropped only 30 days after ARCHIVED). No per-election cap found in `electiondb.ts` or `sse.ts`.

### S5-05 | INFO | Unverified cost: `POST /elections/:id/spoil-shares`

- File: `packages/server/src/app.ts:506` (cls W, `auth: 'none'`, body 1 MiB). Each accepted body triggers `spoilSetValid` DLEQ-style verification (`election.ts:1537-1545`). Rate-limited per bucket only. Not traced further; flagged for a dedicated pass.

## 3. Owner-gated decisions (not resolved here)

- O-1 Verifier: unsequenced control records are accepted while `controlSeq === 0` (`controls.ts:38`, `imports.ts:330-338`). Replayable within a legacy log. Historical compatibility vs B2-05. Owner decides.
- O-2 Invite-token width and bearer definition (S2-01). Owner decides; AUTH width is listed as owner-gated in the brief.
- O-3 Hour-granularity timestamps and co-located label/contact in the election DB (S2-03). Privacy/logging bucket (QV-09/QV-29).
- O-4 Instance-admin authority: delete on the org route and D-84 bearer vs signed key (S3-01, `admin.ts:12-18`).
- O-5 Open registration default and legacy-raw-v1 default scheme (S3-02, S2-02; `config.ts:213`, `electiondb.ts:169-170`).
- O-6 Scope and timing of PoW and load levels (S1-04, `docs/29` §6.3, §9).

## 4. Checked and OK (invariants, with locations)

- Ballot binding to election context and voter: `election.ts:1348-1349` (author must be roll member and voter key), `:1349` (`ctx` must match). Proofs bind `(ctx, binder)` (`ballot.ts:32-34`, `:215-223`).
- Duplicate cast and replay of identical cast body: `election.ts:1354` (`supersedes` must equal last admissible code), `:1357` (`codeOwner` cross-voter duplicate refused).
- Spoil-then-cast ciphertext reuse (S1-02 of prior audit, QV2P-01): fixed on this head. Admission `election.ts:1360-1361`, replay `:763-768`, analysis CP-01 both orders `ballotlog.ts:147-152`. Regression test present: `packages/server/test/s1-spoil-then-cast-rewrap.test.ts` (not executed here).
- Cast of a ballot already spoiled by code: `election.ts:1358`, `ballotlog.ts:178`.
- Ballot-window and phase checks: `election.ts:1330-1334`.
- Strict JSON (no prototype pollution, duplicate keys refused, safe integers, depth bound): `packages/crypto/src/json.ts:139` (`Object.create(null)`), duplicate-key check after it, `parseNumber` safe-integer check.
- Strict tar reader: checksum `board/src/tar.ts:88-90`, typeflag `:99`, names `:78`, `:98`, duplicates `:106`, sizes `:105`, trailing data `:82`.
- Archive checksums: `board/src/archive.ts:14-38` (SHA256SUMS exact map, no unlisted members, no missing members). No extraction to disk.
- Import pipeline: `imports.ts:154`, `:196` (entry count cap), `:187`-`:199` checks; worker-thread verification (`imports.ts:36-85`).
- Static serving: `static.ts:64-72` (map lookup, SPA fallback only for extensionless paths, no filesystem read at request time).
- Route-level body caps and content type: `http.ts:180-191`, `:364-366`, `:201-206`.
- Pre-body rate limit before body work: `http.ts:330-337`.
- Request authentication: `auth.ts:35-58` (header shape, duplicate parameter refusal), `:66` (±120 s window), `:73` (uniform failure path), `:79` (nonce recorded only after signature), `controldb.ts:305` (revoked keys excluded).
- Org boundary: `app.ts:140-147` (cross-org probes return 404), `:324`, `:343` (owner-only key management), `:346` (last owner cannot be removed).
- Registration: duplicate key refused `app.ts:683`; consumption conditional inside transaction `app.ts:686`; per-bucket failure throttle `app.ts:657`; PoP strict point check `app.ts:665-667`.
- Roll membership enforcement when a pinned roll exists: `election.ts:420-426`.
- Quarantine clearing requires configured witnesses and checkpoint evidence: `admin.ts:276-283`.
- Rate limiter cap (token buckets): `ratelimit.ts:35-43` (100 000 entries, oldest evicted).
- Concurrency bounds: verify queue `election.ts:934` (503 when full), runtime pool `pool.ts:74-82` (503 when all busy), import uploads `http.ts:209`, SSE total and per-bucket `sse.ts:60-68`, slow-client drop `sse.ts:150-151`.
- Idempotency records persist the redacted reply (invite codes withheld in journal): `app.ts:168-173`, `:601`.
- No plaintext invite codes in journal after issuance: `app.ts:595`-`:603`.
- Static asset traversal: none (`static.ts:64-72`).

## 5. Prior findings: status on this head

| Prior ID | Prior status | This pass | Evidence |
|---|---|---|---|
| QV2P-01 / S1-02 (spoil-then-cast) | Open on integration ref | FIXED on PR #71 head (admission + analysis + test). Placeholder gap remains (S1-01 here). | `election.ts:1360-1361`, `ballotlog.ts:147-152`, test file |
| QV2P-11 (open registration default) | Open | STILL OPEN | `config.ts:213` |
| QV2P-08 (SSE outbox unbounded) | Open | STILL OPEN | `election.ts:381` |
| QV2P-12 / B3-01 (registration contract) | Blocked | STILL OPEN; S2-01 confirms hashed-pop mismatch | `app.ts:591-595`, `:668` |
| QV2P-16 (lax tar reader) | Open | STILL OPEN as latent export | `board/src/tar.ts:47` |
| QV2P-19 / B2-05 (control replay) | Open | Server-side MITIGATED (sequenced controls); verifier residual O-1 | `controls.ts:36-43`, `election.ts:1201-1212` |
| QV2P-03, QV2P-07, QV2P-02, QV2P-04 | Open | NOT RE-VERIFIED this pass | — |

## 6. Not done / limits

- No test or build was executed (static audit, per brief). Every regression sketch is unexecuted.
- Two-reader rule applied to CONFIRMED items; PLAUSIBLE items were read once and flagged.
- No independent cryptographic review of the ZK construction (CDS, limit proof, Benaloh check). Nothing here is a cryptographic assurance.
- No exploit code or PoC was written.
- Results are AI review evidence only. A professional cryptographic and election-security assessment is still required before any real use.
