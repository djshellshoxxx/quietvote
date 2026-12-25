# @quietvote/server: implementation notes, errata, gaps

Runtime uses node:http, node:sqlite, node:crypto and node:net plus the declared workspace crypto/board/protocol packages.

## Range/If-Range grammar, exact RateLimiter arithmetic, IPv4-mapped/IPv6 normalization, and per-election export scope (2026-12-11)

* **Range and If-Range (`range.ts`, `http.ts`):** `parseRange` confines whitespace trimming and `=` OWS allowance strictly to SP and HTAB (rejecting `\r`, `\n`, `\v`, `\f` and Unicode whitespace as `unsatisfiable`), checks the 128-character header ceiling at parser input before matching unit tokens, accepts any valid RFC 9110 `token` non-`bytes` range unit with a valid non-empty `range-set` as `ignore` (`200`), and requires a non-negative safe-integer `length` (`length === 0` for `bytes` -> `416`). `ifRangeHolds` validates RFC 9110 §8.8.3 strong entity-tag grammar (`etagc` inside quotes without `W/`) on both the request `If-Range` and server `ETag`, returning `false` (serve full `200`) on weak tags, dates, unquoted values or malformed tags. `http.ts` inspects `rawHeaders` to reject duplicate `Range` headers (`416`) even when a non-`bytes` unit appears first, rejects duplicate `If-Range` headers (`200`), and preserves `If-None-Match` (`304`) precedence before range evaluation. Covered by `test/range.test.ts`, `test/range-grammar.test.ts` and `test/range-grammar-http.test.ts`.
* **Exact integer/BigInt `RateLimiter` (`ratelimit.ts`):** `RateLimiter.take` performs exact scaled integer refill arithmetic (`tokens * windowMs`, `cap * windowMs`, `+ limit` per elapsed ms) on a safe-integer `Number` fast path when bounded, promoting cleanly to `BigInt` whenever any intermediate (`windowMs`, `cap * windowMs`, `cost * windowMs`, `elapsed * limit`, or backward-gap delay products) can exceed `Number.MAX_SAFE_INTEGER`. Floating-point fallback is used only when `limit`, `windowSec`, `burst`, `cost`, or clock time is non-integer/unsafe or when `windowSec` changes on an existing bucket. This eliminates sub-unit hourly drift (e.g. default `2/hour` now refills at exact `1800 s` and emits `Retry-After: 1800` / `RateLimit-Reset: 3600` instead of `1801` / `3601`) while preserving backward wall-clock protection, weighted costs and LRU eviction. Covered by `test/ratelimit-clock.test.ts`, `test/ratelimit-hour-boundary.test.ts`, `test/ratelimit-refill-partitions.test.ts` and `test/ratelimit-safe-integer.test.ts`.
* **Canonical IPv4-mapped and IPv6 bucketing (`ratelimit.ts`):** `BucketKeyer.bucket` and `v6Prefix56` validate IPv4 and dotted-quad IPv6 tails strictly with `isIPv4` / `isIPv6` from `node:net` (rejecting permissive octal, hex or short-quad spellings to the raw fallback). All IPv4-mapped IPv6 forms (`::ffff:192.0.2.1`, uppercase, expanded `0:0:0:0:0:ffff:...`, hex `::ffff:c000:0201`, and zone-suffixed variants) normalize to the identical IPv4 `/24` prefix; non-mapped IPv6 addresses with dotted tails (e.g. NAT64 `64:ff9b::192.0.2.1`, `::192.0.2.1`, `::ffff:0:192.0.2.1`) stay on the IPv6 `/56` branch, domain-separated from IPv4, `proxyId`, `none` and unparseable fallback keys. Covered by `test/ratelimit-ipv6.test.ts` and `test/ratelimit-address-representations.test.ts`.
* **Per-election `X` export scope (`env.ts`, `app.ts`, `http.ts`, `export-routes.ts`, `offline-backup.ts`):** `Env` now holds a dedicated `exportLimiter` (100,000 entries) isolated from network-bucket churn. The three election export routes (`GET /api/v1/elections/:id/export.qvb`, `GET /api/v1/elections/:id/export.json`, `POST /api/v1/elections/:id/exports`) use a cheap pre-auth `xpre:R:` / `xpre:M:` network check (`read` / `manage` rate) before body/export work, then charge `exportLimiter` (`export:<election_id>`) only after election lookup, read-key/signature authorization, and manifest validation pass — and inside idempotency creation on `POST /exports` so replays do not double-charge. Accurate `RateLimit-*` and `Retry-After` headers are emitted on `200`/`202`/`429` responses (including management `M:` 429 refusals). `POST /api/v1/imports` keeps its existing network-bucket `X:` admission semantics unchanged. Covered by `test/export-scope.test.ts`, `test/recorded-exports.test.ts` and `test/imports.test.ts`.
* See [the server hardening report](../../docs/reports/server-lifecycle-hardening-20261211.md).

## Rate-limit accounting across backward clock steps (2026-12-02)

Each token bucket retains its latest observed refill timestamp. A backward
wall-clock adjustment can no longer rewind that timestamp and credit the same
elapsed interval again when the clock catches up. Already available burst
credit remains usable; refill resumes when the clock advances beyond that
bucket's last observed time. Retry/reset delay estimates include this backward
gap only when refill is pending; full buckets need no refill delay, and admitted
requests still report zero retry delay. Rate settings, weighted costs, capacity
and LRU eviction retain their existing behavior.

`test/ratelimit-clock.test.ts` covers repeated rewinds, fractional credit,
weighted costs, ordinary refill/eviction and actual HTTP 429 admission and delay
headers followed by recovery. The change is limited to local token accounting:
network-key epoch rotation, signature timestamps and election freshness are
unchanged.

## Startup checks for configured SQLite protections (2026-12-02)

`openDb` now reads back all operational PRAGMAs it configures, under
QV-28-REQ-003. Every connection requires foreign keys enabled, trusted schema
disabled, cell-size checks enabled and a 5000 ms busy timeout. Writers also
require WAL, the exact requested `FULL` or `NORMAL` synchronous setting, and
secure deletion enabled (`FAST` does not satisfy this check). The existing exact
`:memory:` path used to construct expected archive schemas retains its native
memory journal; file-backed writers cannot use that exception.

Application identity, schema lineage and migration policy are still validated
before persistent PRAGMA changes. A failed pre-migration settings check closes
the native handle before assigning an empty database's application ID or
starting a migration or its backup. The original final foreign-key and
trusted-schema checks also remain after migration work. Read-only archives
receive only the existing connection-local settings, so supported DELETE-mode
archives retain their stored bytes and do not need writer-specific settings.

`test/db-pragmas.test.ts` injects configuration faults into real SQLite
connections, measures the degraded values, and checks refusal, handle closure,
unclaimed initialization and unchanged migration state. It also exercises both
synchronous options, read-only byte preservation and the real election/control
archive schema helpers. These are startup configuration checks; they do not
change integrity-recovery policy or establish native filesystem durability.

## Atomic append events and legacy completion recovery (2026-11-27)

Server inventory task 5 / QV-28-REQ-005 now commits the leaf, Merkle/checkpoint
rows, existing ballot/roll projections, persisted lifecycle/title/tree-size
projection and append-generated entry/checkpoint/phase/alert events in one
synchronous election transaction. The shared lifecycle-event mapping uses the
existing transition table for both persisted projection and in-memory application.
Publication remains after commit and after the independent runtime anchor is
durable. A failed transaction return after an append was produced also retires the
handle, including when COMMIT succeeded, so a stale handle cannot return an
outcome before anchor/projection recovery.

Election migration 12 adds `append_completion.events_committed` with default 0.
Old pending intents retain their timestamped event reconstruction. New intents
store 1 atomically with the complete outbox; completion and replay never recreate
their event rows, including when rows were deliberately pruned in a test. They
still retain recovery intent until asynchronous DKG/application, archive key
destruction and registry synchronization finish. Physical archive reader
retirement remains after completion, and standalone witness/quarantine events
keep their existing maintenance transactions.

The 11 existing migration descriptors and SQL strings are unchanged. The new
column is C3 operations metadata in the data inventory. Existing OPEN upgrade
refusal, migration backups and explicit terminal-archive migration rules remain
in force; older binaries refuse the new schema. No protocol encoding, signature,
author authority or verifier policy changes. This section supersedes the earlier
historical notes that phase/alert generation follows the append transaction.
See [the implementation and verification report](../../docs/reports/append-outbox-atomicity-20261127.md).

## Explicit terminal-archive schema upgrades (2026-11-27)

`qv-migrate-archive` implements QV-28 §13's explicit `VACUUM INTO` upgrade path;
`qv migrate-archive` delegates to that installed server binary. Stable terminal
read handles remain current-schema/read-only and never silently migrate an old
archive. The command uses the existing directory lock, retained native SQLite
backup, unchanged migration catalog and invariant checks, plus exact old-column
preservation for non-board tables, receipts, erased fields and sequence floors.
Its publication boundary reports uncertainty for any failed replacement attempt
or post-rename directory sync. Default text and JSON errors name a completed
retained backup while withholding arbitrary exception text.

Control storage is inspected read-only and checked against its declared historical
schema. Existing independent anchors, recovery intents, floors and registry rows
are never changed. Older matching anchor prefixes remain older; historical
absence remains absence and cannot become new trust. The report explicitly says
`storage_preservation`, not a full signature/freshness/finality verdict. Pre-v9
registration rows receive the already-shipped `legacy-raw-v1` default; the command
does not reinterpret them as modern invitation credentials. No SQL bytes,
protocol encoding, public authority or acceptance rule changes.

See [the command and recovery guide](README.md#explicit-archive-schema-migration)
and [source-bound evidence](../../docs/reports/archive-migration-20261127.md) for
historical-schema, committed-WAL, refusal, interruption and native-platform limits.

## Instance administration and organization authority (QV-12-REQ-003)

Organization management now requires a key belonging to that organization.
Instance-admin keys cannot grant or revoke organization keys, create elections,
edit drafts, attach pinned rolls, issue or revoke invites, change webhooks, or
create/acknowledge recorded exports or publish their deletion notices. These
requests receive the existing `404 NOT_FOUND` organization/election response
before the corresponding mutation. Closing key management is part of the same
boundary: an operator cannot obtain organization authority by granting another
key an owner role.

Existing admin exceptions are explicit at each management read and confirmed
election-delete route. Imports, job visibility and `/admin/*` retain their own
authorization checks. Election deletion still requires its existing title,
lifecycle and export-evidence conditions. Organization owners and organizers keep
their existing roles; public/link read access and signed protocol authority keep
their existing checks. No storage or signed-record migration is required.

See [the source-bound plan and verification report](../../docs/reports/admin-org-role-boundary-20261127.md).

## Invitation issuance lifetime

New invitations reject explicit `expires_at` values beyond 30 days from the request's captured issuance time with
`422 VALIDATION_FAILED`, before invitation purge/creation or idempotency journaling. Exactly 30 days is accepted;
the default remains 14 days. Malformed timestamps still return `400 BAD_REQUEST`, and explicitly past deadlines
retain their existing behavior: issuance succeeds, redemption returns `INVITE_EXPIRED`.
Existing stored expiry values (including longer lifetimes and legacy NULL values) are not rewritten.

Issuance and client parsing retain the current QV-ADR-028 16-byte token contract. The older QV-29 160-bit requirement
conflicts with that adopted contract and four current client input gates; the unadopted options are recorded in
`docs/rfcs/invite-token-width-contract.md`. `test/invite-expiry-cap.test.ts` covers the boundary, absence of rejected-request
mutations, current browser enrollment, legacy raw-code compatibility and reopening with existing expiry policies.

## Data inventory and schema coverage

`docs/data-inventory.json` records the existing control and election SQLite columns using QV-06's C0–C4 classes,
with source references and field-specific explanations for mixed JSON, unpublished drafts and private operational data.
It includes SQLite's `sqlite_sequence` tables. QV-28's P0–P4 taxonomy is separate; the inventory does not introduce
encryption, retention or disclosure guarantees. C3 for operational containers follows the D24/D25 operator-only precedent.

`test/data-inventory.test.ts` runs the actual migrations and compares all tables/columns through SQLite schema introspection
(`table_xinfo`, the `table_info` superset that includes generated columns). Negative fixtures add real columns/tables,
including a generated column, and check missing/stale entries, duplicate entries, unknown classes and invalid bases.
Persisted columns cannot be classified C4 (memory-only). The normal server test glob includes this CI check.
Nested JSON fields, other stores and unchanged-schema writer changes still require content/privacy review.

## Disk-space admission reserve (2026-11-27)

With the existing disk probe enabled, append admission now refuses when available
blocks are below 5% of total blocks, as well as below the configured absolute
byte floor (default 500 MiB). It returns the existing `507 LOG_FULL` error before
appending; reads and exports continue. Bigint statistics preserve exact boundary
comparisons on large volumes; fractional configured byte minima retain their
previous comparison semantics. The log-size cap still precedes filesystem I/O.

`test/disk-guard.test.ts` demonstrates the original missing-percentage check and
covers strict/equal boundaries, fractional minima, large block counts, unchanged
board evidence, continued reads and exact-request recovery. Existing explicit
`minFreeBytes: 0` disabling and unsupported/failed-statfs handling are unchanged.
This qualifies admission checks, not physical disk-full or power-loss recovery,
and does not add an operator alert-delivery mechanism.

## Design summary
* `http.ts` routing, limits (Content-Length + streamed counter, 413/414/415, header/headers/request timeouts, keep-alive,
  max connections), security headers, CORS (public GET `*`, others only `allowedOrigins`), problem+json, ETag/304.
  `auth.ts` signed requests (below). `ratelimit.ts` in-memory token buckets keyed by HMAC(epoch key, address prefix).
* `controldb.ts` / `electiondb.ts` per QV-28: control.sqlite + one STRICT, trigger-protected DB per election;
  `SqliteBoardStore` implements the board's `BoardStore`. `election.ts` = admission validator + board service + lifecycle
  projection (rebuilt by replay on open, no proof re-verification) + trustee coordinator views + tally relay.
  `export.ts`/`tar.ts` = `.qvb` (deterministic tar) and `export.json` (protocol `ElectionBundle`, feeds `verifyElection`).
* Admission order (QV-29-REQ-001): size -> bucket limit -> header decode/origin -> idempotent replay -> entry signature +
  authorization -> per-key limits -> phase gate -> (under the election mutex) strict canonical JSON + schema -> cheap chain
  checks -> proofs (`stats.proofVerifications` counts them; tests prove bad-sig/non-roll requests never reach it) -> append,
  projections and checkpoint in ONE sqlite transaction. A checkpoint is signed after every append (receipts are `included`).

## Mapping of protocol records to board entry types (spec gap: QV-18 §5.2 does not say)
manifest->`manifest`; marker dkg-open->`ceremony_start`; markers r1-open..r3-close->`notice`; dkg-final->`joint_key`;
dkg-commit+dkg-dealing->`dkg_round1`; dkg-shares->`dkg_round2`; complaint->`dkg_complaint`; keyconf->`key_confirm`;
roll-commit->`roll_commit`; election-open/close->`election_open`/`election_close`; cast->`ballot`; spoil->`ballot_audit`;
tally->`tally_result`. Bodies are the JCS bytes of the protocol record and must be canonical (E_NONCANONICAL otherwise).
Controls are included in `export.json` so their signed ordering can be independently checked:
pause/resume/invalidate/security-notice in `notice`; audit-close->`audit_close`; cancel->`election_cancel`;
abort->`ceremony_abort`. Derived server records remain `.qvb`-only:
`tally-aggregate` (server key, `tally_aggregate`) and `dec-shares` (trustee, `decryption_share`).

New control admission implements QV-ADR-027 B2-16 C-lite: optional `reason` is a QV-07 section 15.2
catalog code shared with the CLI, never arbitrary public text. `OTHER` has no text field. Historical
signed controls are replayed without rewriting or re-admitting them under this new-input restriction.
The offline verifiers preserve their existing legacy read contract. The separate B2-05
sequence contract is described below; neither feature proves a snapshot is the latest history.

New control admission implements QV-ADR-027 B2-16 C-lite: optional `reason` is a QV-07 section 15.2
catalog code shared with the CLI, never arbitrary public text. `OTHER` has no text field. Historical
signed controls are replayed without rewriting or re-admitting them under this new-input restriction.
The offline verifiers preserve their existing legacy read contract. This admission change alone does
not add control sequencing or authenticated freshness.

## Spec ambiguities / errata
* **Auth**: QV-08 (signed requests, `Authorization: QV-Sig keyid,ts,nonce,sig`, +-120 s, nonce cache) was implemented, NOT QV-09's
  challenge/session bearer (no `/auth/*`, no sessions). Signed message adds the audience (`qv:<instance>@<publicUrl>`).
  Org registration is signed by the new key itself (proof of possession). Replay nonces persist in `control.replay_nonce`.
* **election_id**: API uses the 32-hex manifest `election_id` (QV-09 `ElectionId`); board origin = `quietvote/v1/` + base32(16 bytes)
  (26 chars, matching the board regex; QV-28's `quietvote/v1/<election_id>` would not parse). Org/invite ids are 26-char base32.
* **Entry authors**: manifest by an org organizer key; coordinator records by manifest coordinator keys (m-of-k signatures inside
  the record AND the entry author must be one signer); DKG/shares by the manifest trustee `sign_pk`; ballots by roll keys.
  Trustee invites/`redeem`/`trustee_accept` are not implemented: trustees are bound by manifest keys.
* **Server key**: each election has a second Ed25519 key (`srv_pk`, in `GET /elections/{id}`) authorised only for
  `tally_aggregate`; the server posts it automatically after `election_close` (and after a witness quorum if required).
  If counted ballots < floor, no aggregate is posted (`tally.blocked`). The tally record is built by `GET /tally/draft`,
  signed by a coordinator and posted; the server derives it from the admitted aggregate and received shares and rejects any difference.
* **Time**: ballots need `voting_open - clock_skew <= now < voting_close` (server clock, QV-18 §5.3 step 8) in addition to
  OPEN; `election_open` needs `now >= voting_open - skew`; `election_close` needs `now >= voting_close` (no early close).
  Advisory scheduler (auto open/close) NOT implemented (no closer key in manifest).
* **TALLIED** is folded into AUDIT immediately (checkpoint exists at once). STALLED is derived (TALLYING > `stalledMaxSec`).
  CHALLENGED exists in the enum but no entry produces it. `max_total_hours` pause cap and RESUME-with-new-close-time not implemented; `maxHalts` is.
* **Roll**: voters auto-approved on registration (no approval policy in the manifest); roll_commit must equal the server's
  approved set and its size must be >= the effective `min_counted_ballots`. Invite->voter link is not stored; replay of
  `(code, same pk)` returns the voter id. Idempotent replay of `POST invites` returns invite ids with `code_withheld:true`
  (codes are never stored). Fresh elections use QV-ADR-028 hashed bearer and invite-bound PoP; legacy elections retain their recorded raw-v1 scheme. See the 2026-11-16 addendum below.
* Spoil `trustees` mode (QV-ADR-020) is accepted only if the manifest enables it; its share relay, storage and tally inclusion are implemented below.
* `reveal` verification (`verifySpoilReveal`) is done at admission (costly); rejected with E_SPOIL_MISMATCH.
* IPv6 network buckets use /56 (QV-29 §6.1; approved QV-ADR-027 N-32(a)), so all 256 constituent /64s share one allowance.
  Address expansion preserves compressed spellings and zone handling; IPv4 and IPv4-mapped addresses retain /24 grouping.
  This selective recovery of PR #27's `07fd61c` is covered by the SRV-002 and `ratelimit-ipv6.test.ts` regressions.
  Deletion of an ARCHIVED, CANCELLED, ABORTED or IMPORTED election additionally requires a recorded PUBLIC export of the final tree and an explicit signed acknowledgement,
  or 30 days after an explicit signed deletion notice for that snapshot. Merely downloading bytes never acknowledges delivery.
  Election migration 11 stores immutable bounded snapshot bytes, so later checkpoint cosignatures cannot change a recorded download.
  See [the implementation note](../../docs/reports/recorded-public-exports-20261118.md) for expiry, job recovery and remaining terminal-state policy.
* `max_per_voter`/`max_spoils` overruns answer 429 `REVOTE_LIMIT` with `retryable:false` (QV-09 table).

## Event stream and webhooks (QV-09 §9, §6.3; QV-09-REQ-010/014)
* **Outbox**: election DB migration 2 adds the QV-28 `event` table (types `entry|checkpoint|phase|witness|alert`, P0 data only, no entry bodies).
  `entry` + `checkpoint` rows are written in the SAME transaction as the append; `phase`/`alert` rows right after (a crash in between can lose a
  phase row, never an entry; clients can always resync from the log). `witness` rows are written when a valid new cosignature is attached.
  Rows are published to live subscribers only after commit. Failed/rejected writes emit nothing.
* **SSE** (`sse.ts`): `GET /api/v1/elections/{id}/events`, class R, public (link elections need `QV-Read-Key`). Resume via `Last-Event-ID` header
  (wins) or `?last_event_id=`; malformed -> 400; id beyond the last issued, or older than the retained window -> `410 EVENT_GONE`. Without an id the
  stream starts at "now". Each client owns a cursor into the outbox and is fed in batches (`sseBatch`), so per-client memory is one batch plus the socket
  buffer; a socket that stays backpressured for `sseSlowClientMs` or queues more than `sseMaxBufferBytes` is dropped (reconnect resumes). Heartbeat
  comment every `sseHeartbeatMs` (default 15 s, hard max 20 s); no event for `sseIdleCloseMs` (10 min) -> closed. Caps: `maxSseStreams` per network
  bucket (429 + Retry-After), `maxSseTotal` per process (503 BUSY). Streams end when the runtime is evicted/deleted or the server stops.
  Outbox is pruned 30 days after ARCHIVED (checked lazily on connect). The outbox is not otherwise size-capped (3 rows per entry).
* **Webhooks** (`webhooks.ts`, `ssrf.ts`): `POST/GET /orgs/{org}/webhooks`, `DELETE /orgs/{org}/webhooks/{id}` (owner, signed, POST needs Idempotency-Key).
  Body `{url, events[], election_id?}`; response includes the signing secret exactly once (`whsec_...`); URL and secret are sealed in `control.webhook`
  under the bound election's DEK, or under the KEK for organization-wide hooks and imported mirrors (no DEK). Startup
  reseals older KEK-sealed election rows in one transaction; deleting an election deletes its hooks (with `webhook.delete`
  audit rows). A full older copy of `control.sqlite` that still holds the wrapped DEK, plus the KEK, can still open them
  (`test/req-webhook-sealing.test.ts`); the idempotency cache drops `secret` and `url`. Quota `maxWebhooksPerOrg` (10). Delivery: `POST` JSON with `QV-Webhook-Id`
  (stable across retries), `-Event`, `-Timestamp`, `-Signature: v1=hex(HMAC-SHA256(secret, "<ts>.<id>.<body>"))`. 2xx = delivered; 408/429/5xx/network/
  DNS failure = retry with exponential backoff (`webhookBackoffBaseMs` x2^n, cap `webhookMaxBackoffMs`, `webhookMaxAttempts` incl. first); other 4xx and
  3xx are permanent (redirects are NEVER followed). `webhookDisableAfter` consecutive failed deliveries disable the hook. Bounds: per-attempt deadline
  (`webhookTimeoutMs`, hard max 30 s), response read up to `webhookMaxResponseBytes` then dropped, body <= `webhookMaxBodyBytes`, queue+retry-wait
  <= `webhookMaxQueue` (oldest dropped), `webhookMaxInflight` concurrent sends. Pending retries and failure counts persist across restart (details below).
* **SSRF policy**: https only; no credentials; ports 443/8443 only; no `localhost`, single-label, `.local/.internal/.lan/...` names; IP literals in any
  spelling are canonicalised by the URL parser then range-checked (v4: 0/8, 10/8, 100.64/10, 127/8, 169.254/16, 172.16/12, 192.0.0/24, 192.0.2/24,
  192.168/16, 198.18/15, test nets, multicast, 240/4; v6: only 2000::/3 minus Teredo/ORCHID/documentation, IPv4-mapped/NAT64/6to4 judged by the embedded
  v4). Names are resolved and EVERY address must be public. The check runs at registration and again before every attempt; the socket then connects
  to the validated address (lookup is overridden: no second resolution, TLS still verifies the certificate and SNI against the URL host).
* Not covered / limits: no per-election event size cap; webhook statistics counters reset on restart; `webhookResolver`/`webhookTransport` options exist
  only as test seams. Real-TLS transport tests need `openssl` (skipped without it). The 30-day post-ARCHIVED pruning (`pruneEventsIfExpired`) is not covered by a test (only the resulting 410 on a pruned window is).

## Audit hardening (docs/audit/server.md, 2026-10-21; behaviour changes)
* A refused request that asks for `Connection: close` no longer throws when the peer already disconnected (`req.socket` is null): this was an
  unauthenticated remote crash (SRV-001).
* Responses to read-key (`access: link`) elections are `Cache-Control: private, no-store` on every route (`Ctx.restricted`), including the otherwise
  immutable/public proofs, entries and manifest (SRV-003).
* `GET .../log/entries` pages stop at `maxPageBytes` (default 4 MiB, hard max 16 MiB; a page always holds >= 1 entry) as well as at `limit`; a cut page
  is `no-cache` and `next_from` continues it (SRV-004). Clients must follow `next_from` rather than assume `limit` rows.
* `readTar` rejects non-octal/negative/oversize size fields, truncated members, duplicate names and `.`/`..`/empty/backslash path segments (SRV-005).
* The static handler never answers `/api` or `/api/...` (unknown API paths are 404 problem+json, not the SPA shell) (SRV-006).
* The failed-idempotency cleanup uses a bound statement instead of a string-built one (SRV-007).

## Not implemented (known gaps)
OpenAPI/JSON-Schema generation (imports, jobs, `/admin/*`, gossip and single-range `Range` are implemented, see the last section),
proof-of-work challenges and L0-L3 load levels (queue shedding via `maxVerifyQueue` -> 503 BUSY exists), `merkle_node` table and `rebuild-projections`
command (tree is rebuilt from leaf hashes at open), encrypted backups, scheduled integrity checks, TLS termination, per-org quotas
beyond election/voter/invitation counts, separate `witness` table (cosignature lines live in the stored checkpoint note; the event table exists).

## Webhook retry state persistence (QV-09 §6.3)
* **Outbox**: control.sqlite migration 3 adds `webhook_outbox` (one row per pending delivery: `delivery_id`, `webhook_id`, `event_type`,
  `body` = the public P0 payload the receiver gets, `attempt`, `next_at` in ms). The row is written before the delivery is queued and is removed
  on success, on a terminal failure, when the hook is disabled or deleted, or when pruned. The control DB still holds no URL or secret in
  this table (those stay sealed in `webhook`).
* **Restart**: `WebhookService` reloads the outbox in its constructor. Rows due now are queued at once; the rest get a timer for their persisted
  `next_at`. A retry is persisted (`attempt+1`, new `next_at`) before its timer is set, including when the process is stopping.
* **Crash semantics**: at-least-once. A delivery in flight at crash time is re-sent with the same attempt number, the same `QV-Webhook-Id` and body,
  and a fresh timestamp/signature. Receivers dedupe on `QV-Webhook-Id`.
* **Failure counts**: `webhook.failures` (migration 3) persists the consecutive terminal-failure count, so `webhookDisableAfter` counts across restarts.
  A successful delivery resets it. Disabling a hook also removes its pending rows.
* **Cap and policy** (`webhookMaxQueue`, default 1000, existing config option, no new option): queued plus retry-waiting rows per process are capped.
  Admitting a delivery beyond the cap prunes the OLDEST queued/waiting rows (stats.dropped, timer cancelled); the newcomer is kept. In-flight
  deliveries are never pruned and not counted (unchanged from the in-memory behaviour, which the bounded-queue test relies on). Lowering the cap
  across a restart prunes the oldest persisted rows at startup. Worst case on disk is about 1000 rows x body (<= webhookMaxBodyBytes, 8 KiB default).
* **Still not persisted**: stats counters (in memory, reset on restart); the SSE outbox is unchanged (pruned by its own rules).
* **Tests**: `test/webhooks-persist.test.ts` (direct `WebhookService` over a real `ControlDb`, restarted on the same directory): retry resumes at its
  persisted attempt/time with identical id and body; a restart before the due time waits; cap pruning of queued and waiting rows and of persisted
  rows at a lower cap; failure count across restart and disable purging rows.

## Gossip, imports, jobs, /admin, Range (QV-09 §8/§10, QV-18 §9.5/§12, QV-28 §8.1/§11)
Files: `gossip.ts`, `imports.ts`, `jobs.ts`, `admin.ts`, `ext-routes.ts`, `range.ts`; control.sqlite migration 4 (`job`, `election_registry.quarantine`),
election DB migration 3 (`gossip_seen`, append-only `equivocation_evidence`); `tar.ts` gained `readTarStrict`. Tests: `gossip.test.ts`, `imports.test.ts`,
`admin.test.ts`, `range.test.ts` (helpers in `test/helpers/full.ts`: a full small election, hostile-tar builder, bundle rewriter).

**D-84 (OWNER DECISION PENDING).** `/admin/*` follows QV-08 (signed `QV-Sig` requests; key registered as `instance_admin`, seeded from `adminKeys`), the
recommended default, not QV-09 §3.2's session bearer (there is still no `/auth/*`). The whole admin authorization decision is ONE function:
`authorizeAdmin(c)` in `admin.ts` (the request signature is verified earlier by the HTTP layer for every `auth: 'sig'` route). If the owner picks the
bearer model, only that function and the token check in `http.ts` change. Admin responses are `no-store` and never CORS-readable; every admin POST/DELETE
requires `Idempotency-Key`.

**Gossip (`POST /gossip/checkpoints`, class G).** Body `{note}` only (`16 KiB` request, note <= 8192 chars, printable ASCII + em dash + LF, <= 24 lines,
<= 20 signature lines). Origin -> election (`quietvote/v1/<26 base32>` decoded back to the 128-bit id); unknown/odd origins 404, `link` elections require
`QV-Read-Key` (stricter than QV-09's "anon": otherwise the endpoint would leak existence and tree size). A note only counts if the origin's LOG KEY signed
it (else 422). Judgement is always recomputed from our own tree, so a peer cannot make us quarantine ourselves with a bogus proof: `same`, `peer_behind`
(answer carries a consistency proof, std base64, and the latest note), `peer_ahead` (rollback), `diverged` (fork / inconsistent). Evidence is built from
local data (`fork`: our stored note + theirs, checked with `checkFork`; `inconsistent`: ours-furnished proof that cannot verify; additive kind `rollback`).
Evidence rows are append-only (max 64 per election, deduped by SHA-256 of the signed texts); `gossip_seen` is keyed by SHA-256 of the signed TEXT (extra
signature lines cannot multiply rows), max `gossipSeenMax` rows (5000), 30 d. A live log that meets evidence is quarantined (`forcedQuarantine`, persisted in
`election.quarantine` as `{code,incident,min_size}`, alert event `equivocation|rollback`, registry flag for `/admin/status`); appends then answer 503
`QUARANTINED`, reads continue. An IMPORTED mirror records `fork` evidence (integrity `compromised`) but is never quarantined for `peer_ahead`.
Additive: `GET /elections/{id}/log/evidence`; response members `relation`, `tree_size`; problem members `evidence`, `incident`.
**Outbound** (`GossipService`, config `gossipPeers` https base URLs, `gossipIntervalMs` 0=off, `gossipTimeoutMs`): peers are checked with `parseTargetUrl` when
the config is resolved (a bad peer refuses start) and with `validateTarget` (every resolved address must be public) before EVERY send; the socket is pinned to
the validated address, no redirects, answer capped at 32 KiB, JSON parsed strictly. Only `public` elections that left DRAFT are pushed (just the public note).
A peer's answer (`latest_note`, or `evidence.notes` of a 409) is only used as input to the same signature check + local judgement. Test seams:
`gossipResolver`, `gossipTransport`. `ssrf.ts` transport got `captureBody` (bounded) and `method` (GET for witnesses).

**Witness rollback guard (QV-18-REQ-053, `witness-watch.ts`).** A `witnesses` entry with a `url` (https, SSRF policy) is asked
`GET <url>/<hex SHA-256(origin)>/checkpoint` before an election first signs, at server start, and every `gossipIntervalMs` (default 60 s; 0 leaves only the
start-up and first-use checks). An answer counts only with this log's signature and a valid cosignature by the pinned key; it is then judged like gossip
(larger size or different root quarantines). Anything else, including 409, proves nothing: the election keeps signing (REQ-051) and `/status`,
`/admin/status` and `doctor` say `not_confirmed`. A link election is named only to witnesses its manifest lists. Recovery is QV-28 §10.2.
Mirrors (`gossipPeers`) keep their stricter rule: a public election does not sign until every peer has answered at first open.
The timer sweep takes `max(256, ceil(live/10))` elections a round and resumes after the last one served, so
every live election is asked within 10 timer intervals; a later turn sets `ROLLBACK_SWEEP_OVERDUE` (`doctor`, log) and `/status` shows
`not_confirmed` until all are back in time. A runtime that is not open is judged from the stored checkpoint and opened only when an answer
does not match it (so a matching answer for it leaves no `gossip_seen` row). The cursor is in memory: a process restarted more often than
one full cycle serves the same first elections again.

**Witness submission (QV-18-REQ-021, `witness-submit.ts`).** The same `url` is the submission prefix (`<url>/add-checkpoint`) and the monitoring prefix; a
witness with two different prefixes cannot be configured. One queue per witness holds election ids, so only the newest checkpoint is sent; 2 requests in flight
per witness, `gossipTimeoutMs` each, backoff 1..60 s (whole queue when the witness does not serve, one election when it refuses that election). Queue state is
in memory: start-up looks at every election's stored checkpoint, one per turn of the event loop, and opens only those that lack a cosignature of a
configured witness; a forgotten size costs one 409.
Nothing is sent while the election may not sign or is quarantined.
`422` quarantines (§9.2, §14) on the witness's unsigned word; a 409 with a larger size does not. A policy witness without a configured `url` is left to
`POST log/cosignatures`. Not done: manifest submission URL (REQ-020, signed encoding), ML-DSA-44, interop against a third-party reference witness.

**Imports (`POST /imports`, class X, `application/x-tar`).** Request: signed (QV-08) over the whole body; headers (shape, +-120 s, key known) are pre-checked
BEFORE the body is read; `Content-Length` mandatory (chunked -> 411) and <= `maxImportBytes` (default 64 MiB, hard 1 GiB; `limits.max_import_bytes` in
`/instance`); at most `maxImportUploads` (2) bodies held in memory (503 BUSY); `Idempotency-Key` required; query `org_id` (default: caller's org; admins must
name one; other orgs' keys get 404), `access=public|link` (link: fresh read key returned ONCE in the 202 body, only its hash stored), `manifest_hash`
(out-of-band H_m); unknown params 400. Org election quota applies (429). Result: `202` + `Location: /api/v1/jobs/{id}` + Job. At most `importQueueMax` (2) jobs
queued/running, further 503 BUSY. Verification yields between stages and entry batches, but `verifyElection` and its proof work still run synchronously
on the main event loop (B2-02 remains open): strict tar (regular files only, checksummed headers, safe names, no prefix/links/
dup/trailing data, `maxImportEntries` files) -> every file in `SHA256SUMS` and vice versa -> `bundle.json` -> `entries.jsonl` (exact 3-key lines, gapless seq,
bodies required, <= `maxImportEntries`) -> checkpoint files (name = size) -> `verifyElection(election.json)` (all protocol records, proofs, tally) -> manifest
binds origin (`originOf(election_id)`), `bb.log_pk` = bundle log key, entry 0 = canonical manifest record -> `verifyLog` with a resolver derived from the
manifest (coordinators, trustees, roll voters, `tally_result` by its own `sig.key`; organizer and server keys from `bundle.json`, id-bound to the header) for
EVERY entry signature/authorisation, tree, checkpoint signatures/prefix roots, witness gates (manifest witnesses, else instance `witnesses`) -> election.json log
== entry bodies byte for byte, nothing hidden. Exact failing `{rule, detail, seq?}` in `Job.error`. Commit: election DB written first (one tx), registry row
last, then a replay self-test through the pool; any failure removes the files. Result state `IMPORTED` (registry `imported=1`, no DEK, no signing keys,
store read-only, voters/ballot index rebuilt, `TERMINAL`); `verdict` PASS or INCOMPLETE (no tally yet). **Spec deviations/limits:** (a) `bundle.json` now carries
`server_pk_b64u` and `organizer_pk_b64u` (entry authors that the header only names by id; self-attested but id-bound and signature-checked; the manifest hash /
`log_pk` remain the trust anchors); bundles from other producers without them are refused. (b) Bundles with redactions are refused (replay needs bodies).
(c) Receipts, anchors and `bundle.json.sig` in a bundle are checksummed but ignored. (d) `.qvx` operator restore and `?at_size=` are not implemented.
(e) Witness status uses manifest `bb.witnesses` when present, with instance-configured witnesses as the legacy fallback. (f) The 15 s default `requestTimeoutMs` bounds
an upload; raise it (hard max 120 s) for large bundles. (g) Unlike QV-28 §11.4, org owners may delete an IMPORTED mirror without a prior export.

**Jobs.** `GET /jobs/{id}` (signed): creator key or instance admin, else 404. In-process FIFO runner (`jobs.ts`), one job at a time, state in `job`
(retention `jobRetentionMs` 7 d); inputs live in memory, so queued/running jobs are marked failed `INTERRUPTED` at the next start. Errors are reduced to
`{code, detail, ...}` (no stacks). Admin jobs (backup/self-audit/delete) are capped at 4 queued+running (503 BUSY + Retry-After).

**/admin.** `GET /admin/status` (`migrations.control` and `.version` both report the control DB schema version: QV-09 does not define `version`),
`GET /admin/elections` (registry columns only, `state`/`cursor`/`limit`), `POST /admin/backups` (SQLite online `backup` into `<data>/backups/<job>/`, 0700/0600,
`PRAGMA quick_check` of each copy, `manifest.json` with SHA-256, never the KEK; NOT encrypted at rest beyond the already-sealed fields; no retention/pruning yet),
`POST /admin/elections/{id}/self-audit` (leaf hashes, body digests, root, every checkpoint signature/root; mismatch quarantines a live log; the same audit also runs
in the six-hour periodic sweep described below), `POST .../quarantine/clear` (needs `ack` = incident id, `verified_against` = `witness:<election-policy name>` entries, a fresh replay + full
audit, log size >= the largest size our key signed for, a stored checkpoint of at least that size cosigned by each named witness; `fork`/`inconsistent`
evidence is permanent -> 409 `COMPROMISED`; this uses stored cosignatures, it does not query witnesses live), `DELETE /admin/elections/{id}` (`confirm` = title; same state
preconditions as the org delete: DRAFT, ARCHIVED, CANCELLED, ABORTED, IMPORTED; ARCHIVED, CANCELLED, ABORTED and IMPORTED additionally require the recorded final PUBLIC export and explicit acknowledgement or 30 days after its signed deletion notice).
Idempotency lookup precedes precondition checks on the admin POST/DELETE routes, so a replay after completion returns the stored job.

**Range.** `export.qvb` / `export.json` set `Accept-Ranges: bytes`; exactly one range -> 206 + `Content-Range`; multi-range, malformed, `a>b`, `-0`, start >= length,
>128-char header, empty body -> 416 `Content-Range: bytes */len` (RFC 9110 allows rejecting; nothing is ever expanded); unknown unit ignored; `If-Range` only with the
current strong ETag; `If-None-Match` -> 304 first. ETag is `"<size>:<root16>:<gen>"` (gen bumps only when new valid cosignatures are attached).
Built `.qvb` and JSON bytes share a bounded cache (10 min, 128 MiB total LRU); exact current-ETag 304 responses avoid serialization even on a cold cache.
The class-X rate limit still counts every request, including range requests; responses larger than the cache budget are served without retaining their bytes.

**Other changes.** `election.ts` (minimal edits): `forcedQuarantine`, `imported`, `markQuarantine`/`clearForcedQuarantine`/`raiseAlert`, `syncQuarantineFlags`, IMPORTED
state mapping, `quarantineReason` used by the admission phase gate. `problem.ts`: `extra.headers`/`extra.body`. `http.ts`: `body: 'tar'` routes, `Reply.ranges`.
`/instance`: `limits.max_import_bytes`, features `gossip imports range-export admin`. State view `integrity` can now be `compromised`.

**Open questions for the owner.** D-84 (above). Should `link` elections accept anonymous gossip (QV-09 says anon; implemented stricter)? Should the bundle format carry the
organizer/server keys officially (QV-18 §12 file list)? Should the verifier's `bind()` accept the organizer key for the manifest entry (per `logcheck.ts` `bind()` it allows only coordinator
keys for the manifest entry, while this server has an org organizer key sign it; not run end to end, which is why the importer verifies the board layer itself instead of passing `{log}` to `verifyElection`)? Retention/encryption of backups?

## Security review 2026-10-21 (AI-assisted, not an independent audit)
Report: `docs/reports/security-review-2026-10-21.md`. Regression tests: `test/security-review.test.ts` (SR-1..SR-4; SR-5 is in `packages/protocol`).
* **SR-1 (`auth.ts`)**: the `(key, nonce)` replay record now lives until `max(now, ts) + 120 + 5 s` (was `now + 125 s`, which let a future-dated request be
  replayed after its nonce expired while its `ts` was still inside the window).
* **SR-2 (`admin.ts` `clearQuarantine`)**: fork evidence, the current incident id and the rollback minimum size are re-checked on the freshly re-opened runtime
  after the last `await`; evidence that arrives through gossip during the clear can no longer be cleared away.
* **SR-3 (`admin.ts` `auditLog`)**: the self-audit compares against the in-memory root at the audited size and checks checkpoints signed during the audit
  against the in-memory tree, so appends during a yielding audit no longer cause a false quarantine.
* **SR-4 (`ssrf.ts`)**: host names with empty labels (`localhost..`, `a..b`) are refused statically.
* **Flagged, not changed**: `control.webhook_outbox.body` keeps the public P0 delivery payload in the control DB, a literal deviation from QV-28-REQ-019 (owner
  decision: store only `(election_id, event_id)` and rebuild at send time, or record an erratum). See the report for unconfirmed suspicions (SSE slot release
  when the client vanishes before attach, pre-auth upload reservation, duplicate witness keys in `cfg.witnesses`).
* **Webhook receivers** should reject deliveries whose `QV-Webhook-Timestamp` is outside their own window (e.g. +-5 min), compare the `v1=` signature in
  constant time, dedupe on `QV-Webhook-Id`, and take the event type from the signed body (the `QV-Webhook-Event` header is not signed).

## Trustees-mode spoil shares (QV-ADR-020)
* **Endpoints** (not board log records; QV-16 closed list): `POST /api/v1/elections/{id}/spoil-shares` (class W, `auth: none`, the record authenticates itself, max 1 MiB) takes a
  `spoil-share` record signed by manifest trustee `j` under scope = ctx (`201 accepted`, `200 duplicate` for a byte-identical replay, `409` for a different record from the same
  trustee for the same code). `GET .../spoil-shares` lists `{code, trustees[]}`; `?code=<hex32>` returns the stored signed records.
* **Admission** (`ElectionRuntime.addSpoilShare`, under the append mutex): manifest `spoil_trustee_decrypt` true; election closed (409 `WRONG_PHASE` before close and after `tally_result`);
  schema; body ctx; trustee signature; trustee completed key confirmation; code is an analysed spoil (`an.spoiled`, so re-wrapped/cast codes are 404); not reveal-mode (zero `reveal_digest`);
  `spoil_seq` equals the spoil's log seq; exactly one share per option; every share DLEQ-verified with `spoilDecVerify`. Per-trustee `writeKey` rate limit, taken only after the signature verifies (an anonymous caller cannot exhaust a trustee's bucket).
* **Storage**: election DB migration 4 `spoil_share(code, j, spoil_seq, record, received_at)`, PK `(code, j)`. Old DBs migrate forward; nothing else changed.
* **Tally**: `buildTallyDraft` includes a trustees-mode spoil only when `decryptSpoiled` finds >= t valid distinct-trustee sets, publishing exactly the t lowest-index valid sets
  as `spoiled[].shares`. Consequence: a draft fetched before the t-th share of some spoil arrives will be refused by `vTally` (byte-exact recomputation); re-fetch the draft.
  A trustees-mode spoil with < t shares is silently omitted from the tally (verifier then sees fewer `spoiled` entries; decide operationally whether to wait).
* Tests: `test/spoil-shares.test.ts`; `World` gained `spoilTrustees`, `analysis()`, `spoilShareRecord()`, `postSpoilShare()`.
- Backup directory/file mode assertions (0700/0600) run on POSIX only; Windows ACLs are not asserted (no ACL check implemented).

## Consolidation regressions and remaining gates (2026-10-30)
* B2-01: native tally drafts reject fewer than `t` selected received shares before ballot work, then use the stored admitted aggregate
  (`n_counted`, `counted_root`, points) and admitted spoil projection. They never reaggregate or replay ballot proofs after eviction.
  Up to 16 trustee-subset drafts are cached, invalidated by accepted aggregate/spoil decryption shares. Read-only imported mirrors return
  `409 STATE_CONFLICT` for this convenience endpoint; their published tally and exports remain available. Import logs can contain ignored ballot
  records, so a raw import projection is not substituted for the protocol's admission analysis. The first native draft still checks decryption proofs
  and decodes counts; overall proof admission/import processing still needs bounded worker isolation and load measurements.
* B2-03: startup revokes previously active `instance_admin` keys absent from `adminKeys`, recording `admin.revoke` in the operator audit.
  Rotate by adding a new distinct key to configuration, restarting, then removing the old key and restarting. Revoked key ids are not silently reactivated.
* B2-04: the manifest's witness keys govern quorum, cosignatures, state, exports and quarantine-clear evidence when provided; instance keys are the fallback.
* CP-01/TR-01 server admission now rejects a spoil sharing ciphertext alphas with any admitted cast, even if `supersedes` gives it another code.
  Stored drafts also apply the protocol's existing exclusion to aliases in older native databases, preserving the earlier analysis result.
* B2-09/B2-13: the `2 * maxVotersPerElection` invitation cap counts all invitation rows, including consumed/revoked rows; public roll pages use ascending
  public-key order with key-based continuation, never enrollment row order. Idempotent invite replays do not consume quota again.
* B2-14: malformed/bad cosignatures are refused (422), unknown policy keys are refused (403), mixed valid/rejected batches report `rejected`, and
  duplicate valid lines do not change export generation. Valid newly attached names are reported for the requested checkpoint, including older checkpoints.
* B3-03: `/verifier.html` uses its closed offline hash CSP only after the server recomputes the sole inline script/style hashes and matches the exact meta policy.
  It retains `frame-ancestors 'none'` and the normal response security headers. Other static assets keep the app policy.
* **Still open:** B2-02 synchronous import verification and late duplicate detection; B2-05 signed control freshness/replay; B2-07 is closed for
  a restored older election database (runtime anchor) and, with gossip peers, for a public election's whole-disk
  rollback; a whole-disk rollback of a non-public election or without external gossip stays undetected; B2-10 invite expiry/oracle/idempotency contract; B2-11 invite-label/contact retention; B2-12 keyless duplicate receipts;
  B2-16 request-log precision/fields and public free-text control reasons. These are not closed by historical branch integration.
* **B3-01 remains blocked for owner protocol review:** server registration expects raw issued `invite_code` and PoP over `(election_id, pk)` (QV-09),
  while the web helper sends a token hash and invite-bound PoP (QV-19/QV-04). Neither acceptance set is broadened here.
  `test/consolidation.test.ts` drives actual `registrationBody` into the real HTTP server and retains the observed `401 BAD_SIGNATURE` as explicit
  unresolved evidence; permitted raw-token registration, roll freeze, vote/revote/refusal, spoil, close/tally/export and mirror behavior are exercised separately.

## Consolidation repairs B2-02, B2-11, B2-16 (2026-11-04; AI-assisted, unaudited; supersedes the "still open" entries above for these three IDs)
* **B2-02 (import DoS).** (a) `verifyBundle` now refuses an election id that already exists (`ELECTION_EXISTS`, 409, same failed-job contract) right after
  tar framing/checksums and `bundle.json`, before any proof work; the id is derived from the bundle's claimed `origin` (cheap, unauthenticated), so the
  authoritative check in `commitImport` still runs after verification (race, forged origin). (b) `verifyElection` (all protocol records, proofs, tally) runs in a
  `node:worker_threads` Worker (`verify-worker.ts`, input = copy of `election.json` bytes) under a wall-clock budget `importVerifyTimeoutMs` (default 120 s,
  hard max 1 h); on expiry the worker is terminated and the job fails `IMPORT_REJECTED` rule `IMPORT_TIMEOUT` (status 503). A worker crash/early exit fails
  `PROTOCOL_VERIFY`. (c) Concurrency is unchanged and now documented: the job runner executes one job at a time and `importQueueMax` (2) bounds queued+running
  imports (503 BUSY + Retry-After). `env.stats.importVerifications` counts verifications for tests. **Residual:** `verifyLog` (board layer: every entry
  signature, tree, checkpoints), tar parsing and checksums still run on the main thread (the PoC's multi-second stall was `verifyElection`); a bundle that fails
  a later check (e.g. wrong `manifest_hash`) still costs one worker verification; there is no per-org import rate beyond the class-X limit and quota. Memory
  of a 64 MiB bundle is held twice while verifying (copy for the worker). The statement at "Verification yields between stages" above is superseded: yields still
  happen between stages, and the proof work is off-thread. Measured 2026-11-04 on the 4-voter test bundle: main-thread `verifyElection` takes ~1 s wall
  with only ~5 ms max loop lag (the current protocol verifier yields between steps), so the worker's effect is CPU isolation from this thread plus the hard
  timeout, not lag removal; the import-path lag seen under full-suite CPU load comes from contention and the main-thread residual above. Tests:
  `test/b2-fixes.test.ts` (duplicate refused with zero verifications; event-loop-utilisation ratio, main-thread control vs worker path, which a
  main-thread mutant of `verifyElectionOffThread` fails; timeout path; one slot -> second import 503 BUSY). The first version asserted an absolute 600 ms
  lag bound, which failed 2 of 3 full-suite runs under load and was replaced.
* **B2-16 (logging).** `logger.ts` now emits only the QV-31 §4.2 allowlist (`ts`, `level`, `event`, `route`, `status`, `dur_bucket`, `code`, `component`, `msg`,
  `tree_size`; `LOG_ALLOWLIST`), every `ts` is rounded to the minute (the second-precision default is gone), exact `latency_ms` becomes `dur_bucket`, `outcome`
  becomes `level`, `error_code` becomes `code`, `rate_class` becomes `component`, `note` becomes `msg` only if it is a static token (`[a-z0-9_ ./-]{1,64}`).
  `request_id`, `method`, `bytes_in`, `election_id`, `seq`, `entry_type` and the per-line counter `n` (and `v`) are no longer written; non-emitted fields are
  counted in `Logger.droppedFields` (QV-31-REQ-001). Voter-path appends (`ballot`, `ballot_audit`) carry no `tree_size`. The `X-Request-Id` response header is
  unchanged. Operational cost: logs no longer correlate a request line with a response header or election. Tests: `test/b2-fixes.test.ts` (unit + live lines).
  **Not changed (owner gate):** the `control` record's free-text `reason` (`records.ts` `reason: str(256)`, copied into the public log). QV-07 §15.2 lists
  reason codes (`OTHER` "with text") but defines no field layout for the record, and changing it alters the protocol wire format. Decide: enumerated
  `reason_code` plus optional bounded `reason_text` only for `OTHER`, and whether existing free-text records stay accepted. QV-31-REQ-002 (CI check for new
  fields) is not implemented.
* **B2-11 (invite retention, QV-28 §11.1 / REQ-013).** Election DB migration 5 adds `voter_invite.closed_at` (hour-rounded time of registration or revocation;
  legacy rows are backfilled with `registered_at`, else `created_at`, so they are purged no later than the spec allows). `label_enc` and `contact_enc` are NULLed
  (`secure_delete` is ON) `inviteRetentionMs` (default 7 d, the QV-28 value; config bound 0..30 d) after the earliest of: invite registered, invite revoked,
  invite `expires_at` passed while still issued/sent, or `election_open` entry received. Registration still NULLs the contact immediately (stricter than the
  spec) and keeps the label until the grace ends. Two triggers: lazy purge on `POST/GET/DELETE .../invites` (`purgeInvites` in `app.ts`) and a periodic sweep
  (`retention.ts`, `retentionSweepMs` default 1 h, 0 disables) that briefly opens each non-imported election DB (no runtime load). Each purge writes an
  `invite.purge` operator-audit row with a row count only. **Owner decisions:** the 7 d period is QV-28's default and unconfirmed for production; the sweep period is
  an implementation choice; contacts are still accepted although server-side delivery is unsupported (QV-28/QV-09 allow the optional field; refusing it
  until delivery exists is the audit's stricter suggestion and would be an API change); `trustee_invite` (not implemented) is untouched; backups made before a
  purge keep the data until the backup policy (QV-28 §11.1: 12 months) removes them, which is not implemented. Tests: `test/b2-fixes.test.ts`.

## SSE disconnect cleanup (2026-11-09; AI-assisted, unaudited)
* A client can disconnect while the events route awaits election loading. The response's `close` event then precedes stream attachment;
  waiting for another `close` left its SSE capacity and runtime reference reserved until the slow-client/idle timeout or shutdown.
  Attachment now releases an already destroyed/ended response immediately, before installing a timer or election subscription.
* `test/sse-lifecycle.test.ts` reproduces the disconnect over real HTTP, checks that stream/runtime references and subscriptions are absent,
  and reconnects successfully with a single available stream slot. It fails on the earlier implementation. This closes the SSE slot-release
  suspicion listed in the 2026-10-21 notes; the other listed suspicions and protocol/authority decisions are unchanged.

## Import availability and publication boundaries (2026-11-09 next phase; AI-assisted, unaudited)
* The existing verifier worker now also runs `verifyLog` (entry signatures/authorization, tree and checkpoint/witness checks),
  sequentially after protocol verification under the existing one-job FIFO and unchanged import queue/upload caps. The parent
  resolves author keys with the existing manifest/roll policy; board verification still checks author-id binding and signatures.
  Decoded entry header/body buffers transfer to the worker and back for exact log/protocol correspondence and database staging.
  No extra archive copy or second pool is introduced; the existing protocol JSON copy is transferred instead of cloned again.
* Each worker phase uses `importVerifyTimeoutMs` (default 120 s each). Success, error, early exit, timeout and shutdown all await
  termination before the import can release its job slot. Shutdown aborts worker verification, fails queued imports and waits
  for any active import's staging/replay cleanup before closing the control database, including beyond the old five-second cutoff.
  A disconnected partial upload returns its upload reservation. Accepted jobs remain detached from their submitting HTTP client;
  disconnecting after acceptance does not cancel them. There is no new user-facing cancellation endpoint.
* Database replay now occurs before registry publication, without adding a runtime to the pool. A final cancellation tick precedes
  one synchronous registry transaction that rechecks duplicate identity and organization quota, inserts the row and writes the audit.
  Replay failure leaves no registry row/tombstone. Typed failures also remove unpublished database files. Filesystem cleanup failure
  is `IMPORT_REJECTED / IMPORT_CLEANUP` (503), with no exposed election; an orphan can remain until cleanup succeeds on retry.
* Remaining synchronous work: upload/authentication hashes, tar/checksums, strict JSON/base64 decoding, key/header preparation,
  exact protocol/log correspondence, SQLite staging and runtime replay. This does not isolate the entire import path or establish a
  production p99 bound. Successful staged replay is closed; the first reader performs the normal pool replay again. Graceful import
  shutdown prioritizes completing cleanup over a fixed five-second deadline; replay itself has no independent wall-clock timeout.
* Evidence, bounded stage/loop/RSS measurements and design rationale: `docs/reports/next-server-20261109.md`.
* Hosted Windows follow-up: the disconnect-capacity fixture now awaits a signed header-only 503/BUSY response before disconnecting
  the held partial upload, then still requires a full upload to complete. The competing archive body is withheld during early refusal;
  production HTTP behavior is unchanged. A missing-release mutation still fails recovery (503 rather than 202). See the report's
  Windows follow-up for the observed reset and qualification boundary.

## KEK startup guard (lane L2)
* `kek.ts` `loadOrCreateKek` refuses to start when `kek/kek.bin` is missing but `control.sqlite` already holds KEK-wrapped data
  (`election_registry.dek_wrapped` not NULL, or any `webhook` row). It never writes a replacement KEK in that case. A fresh data
  directory (no such rows) still creates the KEK. Regression tests: `test/kek-missing.test.ts`. Restore the original `kek.bin` to recover.

## L3 server reliability (tally crash window, delete guard)
* **Delete guard**: the registry row is written after the election's own state row (`syncState`), so a crash can leave it behind.
  `ElectionPool.remove` keeps the registry check as a fast refusal, then opens the election (replay heals the registry) and
  refuses on the replayed `logState`. Test: `test/delete-authoritative-state.test.ts`.
* **Tally aggregate**: `maybeAggregateLocked` is a no-op once `aggregateSeq` is set (no second aggregate). A close that is durable
  but has no aggregate (crash in between) is retried when the election is loaded. Test: `test/tally-crash-window.test.ts`.
  A failed aggregate append is also retried by the 1 s tick (backoff 1 s doubling to 60 s, memory only); startup opens
  every `CLOSED` election, so a restart completes it too. `qv-server doctor` fails `tally_aggregate`
  (`TALLY_AGGREGATE_MISSING`) while a local election is `CLOSED` without one, which also covers a below-floor election and
  one awaiting a witness cosignature. Test: `test/req-aggregate-retry.test.ts`.

## S1-02 reverse spoil/cast guard (2026-11-14; AI-assisted, pending CI)

Admission now records the ElGamal ciphertext alpha values from admitted spoils and rejects a later cast if any alpha is reused, regardless of a changed `supersedes` value or ballot code. This mirrors the existing cast-then-spoil exclusion. The projection is rebuilt from the append-only log on runtime replay. Regression: `test/s1-spoil-then-cast-rewrap.test.ts` exercises the reverse order, preserves the existing cast-then-spoil refusal control, and checks the exported verifier result. No wire format, cryptographic primitive, vector, or verifier rule changes. This fix has not yet received a local or hosted test result; do not treat the regression as passing until CI reports it.
## OPS-A launcher (2026-11-16)

Added `qv-server` with explicit JSON data directory, public audience origin and
registration mode, strict argument/config validation and `--check-config`, plus
SIGINT/SIGTERM cleanup through the existing service lifecycle. Real-server
launcher tests cover readiness and clean shutdown. Deployment examples are
reviewable scaffolding; Docker/systemd execution, offline restore and the full
`quietvote doctor` gate remain unqualified. See `deploy/README.md`.

## Durable gossip contact health (BT-13) — 2026-11-16

Control schema migration 5 adds a bounded `gossip_health` table: configured peer hashes and one scheduler
row. A startup transaction removes rows for unconfigured peers; no URL, IP, election ID or raw exception
is stored. Last attempt/success/failure times, capped consecutive failures and catalog error codes survive
restart. Success requires at least one valid log-signed note; a syntactically successful HTTP response
alone does not reset durable failures. Existing in-memory request counters keep their historical meaning.

Authenticated `/api/v1/admin/status` includes `gossip`: configured/healthy/stale counts, hashed peer
rows, scheduler state and `stale_after_ms`. A peer is healthy only after a validated exchange, with no
subsequent failed exchange and no stale/future success timestamp. Staleness uses three configured
intervals (three minutes when manual) or twice the request timeout, whichever is longer. Monitor
`healthy_peers < configured_peers`, nonzero consecutive failures and stale scheduler contact externally;
`scheduler_enabled` distinguishes manual-only deployments. No notification service is added.

Failures and recovery emit safe static log events on outcome/code transitions. DNS/SSRF rejection,
transport error, HTTP status, truncation, malformed JSON/notes and unexpected sweep failures are distinct.
Logs omit peer hashes and addresses. A valid fork report still records quarantine evidence; contact health
does not override election integrity. This measures peer contact, not successful coverage of every election.
The existing 256-election round limit and enumeration behavior are unchanged. No public health endpoint
or configuration default is changed. Tests cover real database reopen, outage, malformed response, DNS
rebinding, recovery, stale contact, scheduler failure and log privacy.

## Interrupted election file cleanup

Control schema v6 records a cleanup cursor atomically with the DELETED tombstone
and wrapped-DEK removal. The cursor remains until DB, WAL and SHM unlink succeeds;
completion audit and cursor removal commit together. On startup, before election
handles or HTTP work exist, the pool resumes every pending cleanup. Existing
DELETED rows are queued by the migration so older interrupted deletions recover.
A persistent filesystem failure refuses startup; correct the filesystem problem
and restart. The tombstone stays inaccessible and its wrapped DEK stays absent.
Tests: `test/delete-recovery.test.ts` injects an unlink failure after main-file
removal, exercises failed and successful restart, verifies audit idempotence and
qualifies migration of a historical tombstone. The later [recorded export slice](../../docs/reports/recorded-public-exports-20261118.md)
adds the export condition (ARCHIVED, CANCELLED, ABORTED, IMPORTED) before tombstoning. Backup-purge policy,
overwrite guarantees on SSDs and recall of exported copies remain outside these changes.

## Interrupted management request outcomes

With exclusive directory ownership, startup can distinguish orphaned idempotency
markers from active work. It reserves orphaned keys until their original 24-hour
expiry and responds with `409 STATE_CONFLICT`, reason
`IDEMPOTENCY_INTERRUPTED`, `retryable: false`. The operation may have committed;
inspect its resources/jobs before issuing a new request. A hash mismatch still
returns `422 IDEMPOTENCY_MISMATCH`. Internal failures and response-cache failures
also preserve this binding; known API refusals before successful completion
release it. A currently active request retains the existing retryable
`IDEMPOTENCY_IN_PROGRESS` behavior. The marker is not an exactly-once transaction
across the control/election databases. Tests: `test/idempotency-recovery.test.ts`.

Supplemental phase/alert events are staged separately from committed append
rows and enter SSE/webhook publication only after their own transaction commits.
A rollback cannot publish a phantom event ID which SQLite might later reuse.
`test/outbox-rollback.test.ts` injects a commit failure after phase insertion and
checks callbacks, durable rows, later ID uniqueness and election replay. Phase
and alert generation still follow the append transaction; cross-database webhook
enqueue and missing supplemental event recovery remain separate work.
Cleanup also requires the canonical `elections/<id-prefix>/<id>.sqlite` path
before any unlink. Malformed tombstone metadata refuses startup without touching
DB/WAL/SHM targets; correcting the metadata permits cleanup to resume. This is
an input path boundary, with privately owned filesystem parents still required.
## Offline local backup recovery

`qv-backup verify|restore` verifies full local server snapshots using an independently
retained KEK and restores only into a new directory. See
[the recovery runbook](../../docs/OFFLINE-BACKUP-RESTORE.md) for commands, the required
minimum-history backup, activation gates and bounded verification claims.

## Durable webhook event bridge — 2026-11-16

Election event rows now forward through a control-database cursor. Each source event's matching delivery rows,
queue-cap pruning and cursor advance share one transaction. Memory queues and network sends start only after
commit. Failed forwarding leaves the source row pending; startup scans live elections, and runtime access or
the next event retries it. Event retention refuses to prune an unforwarded source history. Delivery remains
at least once with the existing stable ID, bounded queue, body-size cap and terminal-failure policy.

Control schema 7 stores forwarding cursors; election schema 6 records an upgrade floor. Pre-upgrade event
history has no delivered receipt and is not replayed wholesale. Existing control outbox rows still resume as
before. Forwarding uses subscriptions still enabled when recovery runs and excludes hooks created after the
source timestamp; it is not an immutable historical subscription snapshot. Missing/corrupt election storage
is logged with static tokens and remains pending. No remote delivery guarantee, power-loss or cross-platform
qualification is claimed. Supplemental phase/witness events that never committed remain a separate gap.

## Atomic control-management replay receipts — 2026-11-16

Organization and webhook creation, and import/backup/self-audit/deletion job admission, now store their
redacted idempotency response in the same control transaction as the mutation. Job execution is enqueued
after commit. A cache/audit write failure rolls that mutation back; a lost completion after commit replays
the original resource/job identifier. Read keys, invite codes, webhook secrets and webhook URLs are not
added to the plaintext cache. Job inputs still live in memory, so interrupted jobs remain failed on restart.

Webhook removal and its deletion audit now commit atomically; that audit is a restore-floor tombstone.
DELETE callers may optionally supply Idempotency-Key for durable 204 replay; existing no-key calls remain
supported. Election creation, invitation creation and quarantine clearing still cross store boundaries and
retain conservative IDEMPOTENCY_INTERRUPTED handling if their final response cannot be saved.

## Integrated recovery completion — 2026-11-16

This section supersedes the recovery gaps described in the earlier checkpoints
above. Election schema 7 stores append-completion intents atomically with the
authenticated log row. Recovery reconstructs supplemental phase/alert events
using original timestamps; witness event/checkpoint updates are atomic, and
retention cannot prune unresolved completion evidence. Archive replay removes
the existing wrapped signing-key material and restores read-only state before
clearing its intent. A second-crash regression exposed early intent deletion;
intents now survive until final registry/lifecycle projections commit.

Election schema 8 stores redacted operation receipts in the mutation transaction
for creation, invitations and quarantine clearing. Startup bridges only the
matching live interrupted control-marker generation and original expiry. It
replays no invitation codes, raw credentials or new mutation. Private restore
floors protect receipt generations/outcomes, invitation terminal/erasure state,
event cursors and credential revocation/deletion/suspension. Snapshot checksums
stream in bounded chunks. These are local recovery guarantees, not external
witness freshness, offsite backup custody or power-loss qualification.

See [the integrated continuation](../../docs/handoffs/QUIETVOTE-TEAMS-CONTINUATION-20261116.md)
and its server/private-recovery/fresh-review handoffs for the source-specific
tests and remaining operational boundaries.

### Registration implementation — 2026-11-16 (QV-ADR-028, B2-10)

Fresh elections now use `hashed-pop-v1`, with exact existing web PoP bytes and a distinct verifier hash at rest. Schema 9 preserves existing rows as legacy; no opportunistic signature fallback or destructive migration exists. The authenticated migration-preview route reports outstanding invitations and non-convertibility. Web enrollment works before DKG/roll commitment; the CLI offers token-file enrollment. New invites default to 14 days; unknown/revoked matches used 409 and expired 422. These changes implement the recorded approvals and supersede the historical B3-01 blanket hold above for this narrow endpoint.

D99 pinned-roll membership, group/label enrollment and original invite-to-voter retry linkage remain separate unresolved contracts. External protocol/security review remains required. Exact framing, migration, validation and limits: [implementation report](../../docs/reports/registration-implementation-20261116.md).

## Keyless duplicate receipts — 2026-11-17 (B2-12 interim A)

Imported mirrors and reloaded archived elections with erased log keys now return
`503 LOG_UNAVAILABLE` for duplicate submissions that would reissue a promise
receipt. The runtime passes an absent key to BoardLog rather than substituting a
zero seed. Direct receipt calls also refuse, while existing authentic checkpoints,
proofs and exports remain readable. Keyed active runtimes retain normal duplicate
receipt behavior; receipt bytes and database schemas are unchanged.

This supersedes the historical B2-12 open entry for the approved interim refusal.
Persisting original promise signatures for later replay remains separate work.
An already loaded archived runtime still retains its actual in-memory keys until
eviction; this change does not claim immediate memory erasure at archive time.

## Test harness: fresh connections in the HTTP e2e (2026-11-18)

`test/e2e.test.ts` (22-voter full election) failed twice on Node 24 CI (jobs 134564744091, 134599231351) with
`fetch failed: read ECONNRESET`; Node 22 and the base branch passed. The failing runs took 72-77 s against about 46 s
for passing ones. The test blocks the event loop for many seconds between requests: four full in-process
verifications plus `spawnSync` of the CLI verifier. On a slow runner that block can outlast the 30 s test keep-alive
window, and the next `fetch` can then pick the pooled idle socket before timers run while the server's expired
keep-alive timer destroys it. This is a hypothesis consistent with the evidence, not a local reproduction (a
standalone Node 22 reproduction did not trigger; Node 24 was not available locally).

Change (test-only; production code and defaults are unchanged): `WorldOpts.freshConnections` sends
`connection: close` on every World request, and the e2e enables it and closes its direct `export.qvb` fetch. Every
World request failure now names the method, path and idle time, so a recurrence is diagnosable from the CI log.
No assertion, timeout or test was removed. Server suite 294/294 locally (Node 22).

## Signed control counters (QV-ADR-027 B2-05)

New control admission requires `control_seq` and checks it after coordinator record
quorum and outer-author authorization, under the existing serialized append path.
The value must be exactly one above `ElectionState.controlSeq`. Rejection does not
append, consume a number or change lifecycle state. Exact outer-packet duplicate
retries still return the original receipt; fresh envelopes around an old signed
counter receive `409 STATE_CONFLICT` with reason `CONTROL_SEQUENCE`.

Replay authenticates stored control shapes, quorum signatures and entry bindings,
then derives the same counter. Historical unsequenced controls may form a prefix;
the first new control is one, regardless of prefix length. An entirely legacy
archive stays readable, including recognized imported witness-waiver/extension
notices that this server does not newly admit. After the first sequenced control,
an unsequenced control is an invalid downgrade. No database migration or invented
counter on historical signed bytes is used.

Content exports retain controls, including terminal controls. Import requires each
numbered control in `election.json` and checks every physical control's inner
authority and order after board authorization. Historical archives may omit
unnumbered controls from their old content-only export; these records are still
authenticated from the physical log and retain their original bytes on replay.

Public state adds `control_seq` and `next_control_seq` (null if exhausted). These
are operational hints from the server. Signing clients derive authority and order
from a verified archive, not from that unauthenticated state response. The counter
does not establish checkpoint freshness or protection against every rollback.

## Ballot retry after restart

`test/idempotency-restart.test.ts` covers exact ballot resubmission after stopping and reopening a real 2-of-3 election.
With an unchanged tree, the signed promise and inclusion receipt are identical; public ballot counts, internal cast quota,
checkpoint and stored body bytes remain unchanged. Valid revotes exhaust the original configured allowance. A second reopen
preserves that limit, permits the original idempotent retry, and refuses a new over-limit cast without appending.
The test independently checks receipt signatures/inclusion and all board entry/checkpoint signatures using fixture-owned keys.
Its zero-witness fixture establishes board integrity, not witnessed full-election verification or power-loss durability.



## Seeded HTTP eligibility coverage — 2026-11-27

`test/eligibility-property.test.ts` runs three deterministic operation sequences
against real 2-of-3 elections. An independent per-voter model supplies each
accepted predecessor, cast count and final selection. Non-roll authors, wrong
contexts, stale predecessors, copied ballot bodies, exhausted quotas and ballots
after voting close receive the expected typed refusals. Every refusal leaves the
checkpoint, all public voter indexes and stored board-body byte count unchanged.
Accepted receipts and the final board are cryptographically verified; counted
codes and decrypted totals must match the model.

The code includes the body voter, so a literal copied code under another author's
entry is refused as `E_VOTER_NOT_ELIGIBLE`; a fresh-nonce copy by its original
author is refused as `E_SUPERSEDES`. The test does not fabricate a hash collision
to exercise the deeper `E_DUP_CODE` guard. The standard protocol verifier remains
`INCOMPLETE` for these zero-witness fixtures; checked ballot/tally evidence is not
described as full witnessed verification. Details and scope qualifications:
[eligibility coverage report](../../docs/reports/product-eligibility-20261127.md).

## Privacy marker lifecycle coverage (T7, 2026-11-27)

`test/privacy-markers.test.ts` runs a real local HTTP election from invitation
issuance and enrollment through casting, public/private spoils, close, tally,
archive, recorded PUBLIC export and retention. Its 42 private marker families
cover invitation labels/contacts/raw codes, client signing keys, final trustee
secret shares, cast/private-spoil `xi`, and complete private selection-map
serializations. It scans every runtime file, explicitly requires both live
SQLite database/WAL/SHM sets, captures server logs, and also reads logical
idempotency/operation responses and decoded JSON/QVB board bodies so page splits
and base64 wrapping do not make those checks vacuous.

The test asserts that both durable invitation-response writers store only IDs
and `code_withheld:true` before cleanup; replay returns that redacted response.
Registered contacts are immediately NULL, labels remain encrypted during grace,
and a later sweep NULLs registered, revoked and expired invite private fields.
The second sweep is a no-op. Public options, aggregate tally data and an explicit
published spoil opening remain positive controls. The persisted server KEK is
expected and its file is still scanned for forbidden client markers.

This is bounded literal-encoding evidence, not a proof of anonymity or absence of
all possible encodings, memory/core dumps, backups, traffic inference or forensic
erasure. It does not establish export verification/finality, change token width,
retention policy or protocol rules, or resolve the derived-record/server-author
verification contract. See the [scope and source evidence](../../docs/reports/privacy-marker-coverage-20261127.md).

## Bounded server egress coverage — 2026-11-27

`test/egress.test.ts` runs the actual server in a worker with network guards
installed before server imports, separating client HTTP traffic from server
egress. A real 2-of-3 election through archive, JSON/QVB export, an empty-peer
gossip run and shutdown makes no outbound attempts. Positive controls exercise
module DNS and resolver instances, HTTP/HTTPS, TLS, TCP and fetch guards.

The webhook case uses the actual system resolver and HTTPS transport with
deterministic DNS answers and one narrowly mapped local TLS endpoint. It verifies
the production transport's validated address pin before mapping, then checks real
TLS/SNI and the delivery HMAC. Static/private target rejection, no redirect
following and private rebinding are checked without contacting third parties.
This is a bounded Node API regression test, not an OS network sandbox or coverage
of unimplemented SMTP/witness polling. Real TLS requires OpenSSL; its case is
explicitly skipped if the executable is absent. See the
[egress coverage report](../../docs/reports/product-egress-20261127.md).

## Lifecycle graph and HTTP-pair coverage — 2026-11-27

`test/lifecycle-model.test.ts` checks an independent declared graph, all 266
state/event and 494 state/type gate pairs, and 1,500 seeded event steps. Its real
2-of-3 fixture retains cleanly stopped snapshots at signed transitions and uses
same-election bodies that were actually admitted. Fifty distinct authenticated
HTTP pairs across 15 reached phases return `WRONG_PHASE` without changing the
checkpoint, stored body bytes, state, halt count or control counter.

A real witness keeps CLOSED observable until its checkpoint is cosigned. The
derived STALLED view starts strictly after `stalledMaxSec`; equality stays
TALLYING, no entry is added, and real trustee shares/tally recover to AUDIT.
ARCHIVED, INVALIDATED, CANCELLED and ABORTED refuse new packets while their exact
existing packet retries retain the signed promise without appending. Keyless
reloaded archives retain their separate `LOG_UNAVAILABLE` contract. No new
CHALLENGED, extension or second-ceremony policy is introduced. Full scope:
[lifecycle coverage report](../../docs/reports/product-lifecycle-20261127.md).

## Pause/resume authority and halt-limit coverage — 2026-11-27

`test/pause-resume.test.ts` drives real coordinator-signed pause/resume cycles to
a configured halt cap, reopens the server, and verifies that the next pause is
refused without consuming a control counter. Valid single-coordinator signatures
and a real instance admin's operator signatures are insufficient for pause,
resume and invalidate. Thirteen refusals preserve the board, voter index, phase,
halt count and control counter. Quorum-signed invalidate then reaches INVALIDATED.

Ballots are refused while paused and accepted after an in-window resume. A pause
spanning the original signed close time does not extend it: the resumed state is
OPEN with its voting-window gate false, and new ballots remain refused. The signed
manifest stays byte-identical. The test also refuses a fresh ceremony-start packet
after invalidation; no second-ceremony or close-extension policy is introduced.
Evidence and verification scope:
[pause/resume coverage report](../../docs/reports/product-pause-resume-20261127.md).

## Physical archive readers and explicit maintenance (2026-11-27)

Server inventory task 9 now opens current-schema ARCHIVED/IMPORTED election databases with native SQLite `readOnly: true`.
The stored lifecycle/imported fields are probed read-only before choosing the validated opener, so a stale control-registry
state cannot silently upgrade a terminal database. Live archive completion retires its writer after the existing durable
key-erasure, projection, event and receipt ordering; failure to acquire the reader closes and invalidates that runtime.
Clean replay builds the in-memory projection without rewriting archive bytes. Incomplete durable recovery still runs before
the pool publishes the reader, using an explicit current-schema writer and the existing recovery ordering.

The normal reader stays unchanged during named, synchronous maintenance. A separate short-lived writer handles retained
export snapshots/acknowledgements, native witness cosignatures, gossip/quarantine evidence, supported management retries,
and retention. These paths do not authorize new protocol records or import mutations. In particular, an incomplete imported
mirror now explicitly refuses trustee spoil shares with `STATE_CONFLICT` instead of reaching the read-only database and
returning an internal error. Online backup owns a separate reader across its asynchronous native copy, so live archive
retirement cannot close the handle being copied. Expired operation receipts are purged by retention, not by a read query.

Tests cover stable native readers, actual DB/WAL preservation on clean reload, terminal import, failed retirement, late
witness rollback/retry, export acknowledgement recovery, lazy 30-day event retention, deletion, and an incomplete imported
spoil. Existing crash recovery, rollback-floor, export integrity, gossip, retention and backup checks remain enforced.
See [the scoped evidence report](../../docs/reports/archive-readonly-storage-20261127.md).

Historical terminal schemas are deliberately refused before persistent mutation. The QV-28 §13 historical compatibility
reader / explicit `migrate-archive` command remains a separate follow-on; this change does not silently migrate archives.
Read-only SQLite connections may create locking side files or retain already committed WAL bytes. Terminal checkpoint
maintenance reconstructs a keyless `BoardLog` through the existing verifier, which can be linear in log size; it does not
duplicate or weaken witness verification policy. This local evidence is not native-platform CI or an independent audit.

## Ballot limits and overlapping admission acceptance (2026-11-27)

`test/ballot-limits.test.ts` completes the bounded missing server inventory task 3
checks: over-cap casts stop before proof verification; both directions of
same-code cast/spoil exclusion leave the checkpoint, body bytes, persisted
references/indexes and runtime counters unchanged; two valid same-predecessor
casts overlap behind the real election mutex and yield one append plus
`E_SUPERSEDES`; and 100 distinct `hashed-pop-v1` registration keys overlap on one
invite and yield one voter plus 99 `INVITE_USED` refusals. The cast race advances
the injected clock between queued arrivals, so the interval limiter cannot
substitute for predecessor admission. Accepted controls exercise real proofs,
and receipt/board verification uses fixture-owned keys.

Five temporary local mutation controls fail at the intended assertions; all
production bytes are restored. These are real HTTP/SQLite tests in one server
process, not throughput, multiple-writer or native durability qualification.
Zero-witness fixtures do not establish witnessed full-election verification.
Production limits, invitation widths, wire contracts and trust policy are unchanged.

## Periodic full self-audit and gossip timer acceptance (2026-11-27)

QV-18-REQ-054 now has a six-hour scheduler, armed after successful server startup.
Each interval admits at most one pending `self_audit` sweep to the existing FIFO
job runner. The first interval is six hours after startup; the supported offline
restore path already performs full replay and `auditLog` before publication.
Each sweep pages all non-deleted elections and uses the existing `selfAuditWork`
implementation. Native mismatch quarantine and alerts, imported-mirror policy,
keyless readers and manual clearing requirements are unchanged. Unavailable
elections do not prevent checking later entries: the job finishes as
`SELF_AUDIT_INCOMPLETE` with aggregate counts and fixed diagnostics.

The scheduler stops admission before the job runner cancels/drains work and before
storage or directory ownership closes. Repeated ticks do not accumulate another
sweep behind a queued/running one. No new configuration knob or database schema
was added. Deterministic tests cover six-hour boundaries, corruption, queueing,
cancellation, retry, pagination and actual keyless archive/import byte preservation.

The existing real gossip timer smoke remains. Added mocked-interval coverage proves
that an authenticated ahead-peer response at a configured 60-second interval
persists the rollback anchor, quarantine and alert, and refuses another append.
`gossipIntervalMs` now defaults to 60 s (REQ-053, addendum above); this increment does not change it.
QV-28-REQ-020's scheduled SQLite integrity/quick checks
and unclean-start obligations are separate from this six-hour log-audit increment.
See [the scoped evidence report](../../docs/reports/periodic-integrity-20261127.md).

## Scheduled SQLite election checks (2026-12-01)

The existing six-hour self-audit now runs `PRAGMA integrity_check(1)` before
recomputing the election log. An hourly `PRAGMA quick_check(1)` sweep shares the
same FIFO runner. At most one quick sweep and one full sweep may be pending;
a pending full sweep suppresses new quick work, and a queued quick sweep cannot
suppress a due full audit. Both timers stop before job cancellation and storage
shutdown. The checks use each runtime's existing SQLite connection, including
native read-only archive/import readers, without changing signing capability.

Only a single `ok` result passes. SQLite diagnostics and exceptions are replaced
by fixed `SQLITE_INTEGRITY` or `SQLITE_CHECK_UNAVAILABLE` codes; raw database
details do not enter job results, audit records or logs. Native election failure
uses the existing persistent quarantine/alert path. If the election cannot write
its quarantine record, the independent control registry retains the refusal when
that registry remains writable, and
the sweep reports incomplete while continuing with later elections. Imported
mirrors report failure under their existing non-signing policy. Clearing a
quarantine now also requires a successful full SQLite check.

This implements the scheduled **election-database** part of QV-28-REQ-020.
Unclean start: `instance_meta.server_run_state` is `running` from before startup
recovery until a clean stop has drained all writers. A start that finds `running`
sets `unclean_audit_pending` and, once listening, queues one full sweep
(job trigger `unclean_start`); the flag clears only when no election was
unavailable. A data directory from before this marker is not treated as unclean.
It still does not add a control-database integrity/failure policy or native
crash-durability qualification (`startup-kill.test.ts` covers process death only). `auditLog` remains the log-only
recomputation helper; this extra SQLite check is composed by `selfAuditWork` and
quarantine clearing. The first-diagnostic bound limits reported SQLite errors,
not database scan duration; the checks use the existing synchronous SQLite API.

## Signed checkpoint root consistency (2026-12-02)

The full log audit now requires the root inside each authenticated checkpoint
note to equal the separately indexed checkpoint root. That indexed root must
still match the reconstructed log prefix. The same binding applies to checkpoints
created after an audit yields, using the existing in-memory prefix check.
Previously, a valid signature over an inconsistent note could pass while the
independent root column remained correct.

Paired regressions cover valid and inconsistent notes within the audit snapshot
and after a yield. An actual SQLite case verifies that the existing self-audit
incident refuses work and remains persisted after the note is repaired and the
server restarts. The three new cases failed on the original implementation and
passed after repair. Existing quarantine authorization and recovery requirements
remain; this repair does not define a new protocol, freshness or finality rule.

The first adjacent admin batch had two failures in its shared queue fixture
during an execution-service disruption. They are retained as failed verification,
not excused or counted as passes; final-source reruns are recorded in the
continuation receipt.

## Operator safety: projection rebuild, append guards, doctor (2026-12-24)

This supersedes the `rebuild-projections` entry under "Not implemented". Experimental and unaudited, like the rest.

* **`qv-server rebuild-projections --config FILE` (QV-28-REQ-017), check only.** Takes the data lock (stop the server
  first), rebuilds `election(state, phase_seq, tree_size, title)`, `voter(status, roll_index)`, `ballot_ref`,
  `ballot_index`, `redaction` and the unused `projection_state` in an in-memory database from `log_entry`, and compares
  canonical dumps. It prints election ids and differing table names, never rows. Exit 0 all match, 1 mismatch or
  unverifiable (`SCHEMA_NOT_CURRENT`, `LOG_INVALID`, `LOG_NOT_REPLAYABLE`). The registrations themselves, invitations,
  the draft title, outbox and other operator data are not in the log and are not checked. The control registry is not
  compared (startup already re-syncs it).
* **No repair mode.** Membership rows cannot be rebuilt from the log (it holds only the roll root), and a mismatch is
  evidence to preserve. Recovery is restoring a verified backup (`qv-backup`).
* **Protocol guard (QV-12-REQ-006).** Appends to an election whose stored manifest names another protocol id return
  503 `LOG_UNAVAILABLE`, reason `E_VERSION`. A log this build cannot replay at all still fails to open, as before.
  No protocol-version policy is defined here.
* **Clock guard (QV-12-REQ-004).** A new append returns 503 `LOG_UNAVAILABLE`, reason `CLOCK_ROLLBACK`, when the
  server clock is more than 1 s behind the last sequenced entry. Retries of an already stored entry still get their
  receipt. A clock that once ran ahead blocks appends until real time catches up. Absolute offset against NTP is not
  measured, so QV-08-REQ-017 and QV-12-REQ-004 are only partly met.
* **`qv-server doctor --config FILE [--json]` (QV-12-REQ-001), read-only.** Checks the server's own log allowlist, data
  and KEK permissions, the disk reserve, database identity and `quick_check`, the newest all-scope backup under
  `<dataDir>/backups` (26 h, or 2 h with an OPEN or PAUSED election; file sizes only) and the clock against recorded
  times. `clock_offset` is always `not_run`; permissions are `not_run` on Windows. Exit 1 if any check fails. Proxy
  logs, off-host copies and restorability are not checked.
* **Held:** refusing `election_open` on a failed doctor run. No existing gate consumes these results, and which failures
  block opening needs an owner decision.

## Metrics, health and load levels (2026-12-24, experimental)

- **Metrics** (QV-31): off unless `ServerOptions.metrics` is set (`{port, host?}` on loopback only, or `{socketPath}`). Served as
  `GET /metrics` by a second listener; the public listener has no such route and nothing is sent outbound. `metrics.ts` holds
  the allowlist; unknown names, labels and values are dropped and counted. Route labels are the public route templates.
  `3xx` is an added `status_class` value (QV-31 lists 2xx/4xx/5xx) and needs privacy review. Not emitted: ballot accepted and
  rejected counters, STH, tree size, epoch, backup age, Tor, certificate and clock metrics.
  The launcher accepts `metrics` and `loadShedding` (deploy/README.md). The socket is POSIX only, mode 0600; database sizes
  are cached for 5 s.
- **Health**: `/health/live`, `/health/ready` (reasons `db`, `log`, `disk`, `key`), `/health/integrity`; `/healthz` and
  `/readyz` are unchanged. No clock check exists, so `clock` is never reported. Integrity returns only `consistent`, from
  recorded quarantine flags (no audit per request); `tree_size`/`sth_age_s` are omitted because each election has its own log.
- **Load levels** (QV-29 §9): `load-level.ts`, ticked once a second, level at `/status`. At L1+ the rate buckets of static,
  board/export read, registration and creation routes are halved; ballot submission, receipts/proofs, management and gossip
  are not. `loadShedding: false` turns the reduction off. CPU is percent of one core. Ratio triggers need 20 requests and the
  latency trigger 5 submissions in the 30 s window. **Unsupported:** proof of work, emergency voting token (owner-gated),
  precomputed read-only board, automatic pause/extend. Operators get only a `load_level` log event.
- **One noisy client can raise the level.** The §9 trigger "429 rate above 10% of requests" counts refusals instance-wide, so a
  single client hammering its own limit can bring the instance to L1 (and keep it there for 5 minutes after it stops). L1
  affects everyone: static, board/export read, registration and creation limits are halved. It does not affect ballot
  submission, checkpoint/proof/receipt retrieval, management, gossip or health. A reduced route uses its own half-sized
  bucket in front of the shared one, so it cannot shrink what receipts have left.
- **Webhook bridge** replay commits one control transaction per page of 256 events, not per event.
- **OpenAPI**: `/api/v1/openapi.json` and the checked-in `openapi.json` are generated from the route table (`openapi.ts`);
  `test/openapi.test.ts` fails on drift, and `test/openapi-docs.test.ts` compares it with the docs/09 endpoint tables against
  a reviewed list of differences. Body schemas are not covered (QV-09-REQ-002 partial).

## Retention before the listener opens (2026-12-24)

QV-06-REQ-005: `start()` runs one retention sweep after recovery and before it listens.
`retentionSweepMs: 0` still disables all sweeps for embedding and tests; the launcher now refuses it. A single election that
cannot be swept is counted in retention health and retried later; invite reads still purge it
lazily. A sweep that cannot record its audit entry fails the start.

QV-28 older-database detection (B2-07) is already covered by the control-database runtime anchor
and startup peer anchors (`runtime-anchor.test.ts`). It does not detect a whole-disk rollback of a
non-public election or of an instance without gossip peers.

## Onion-only listener (2026-12-24)

`onion` (`src/onion.ts`) replaces the TCP listener with one Unix socket, mode 0600 or 0660 with a
named group (`listenForGroup` in `metrics-socket.ts`). Settings that imply a clearnet path are
refused; see `deploy/README.md` for limits. QV-26-REQ-010 is still partial: no dual-publish
profile (`Onion-Location`) and no integration test with `tor`.

## Alerts and telemetry lint (2026-12-24)

`deploy/alerts.rules.yml` covers disk free, checkpoint age and backup age and lists three missing
metrics; QV-12-REQ-011 stays partial. `qv_sth_age_seconds` is absent when no election is open or an
open one cannot be read. `qv_backup_age_seconds{kind="full"}` uses the same manifest evidence as
`doctor` (`backup-evidence.ts`); no incremental backups exist. The telemetry lint now
requires a privacy-review label for log fields as well as metrics, and refuses identifier labels.
`MAX_SERIES` caps exposed series per metric: a histogram label set counts as seven (four buckets,
+Inf, sum, count). Only the templates in `HISTOGRAM_ROUTES` get a duration histogram, so which routes
appear never depends on traffic; consistency proofs, `export.json` and all other routes keep the
request counter only.

## Ballot verification workers

Proof checks take most of a ballot's append time, so they run in `verifyWorkers` threads (default cores - 1, at most 4; 0 =
inline) before the election lock. A ballot is sent only after it passes the state checks; all of them run again under the
lock. A worker's answer counts only with the request id and the digests of the exact body and parameters; a crash,
timeout (`verifyTimeoutMs`), wrong answer or shutdown is a retryable 503 `BUSY` and nothing is appended. Waiting appends
count toward `maxVerifyQueue`. Ballots of different voters are sequenced in verification order (QV-18 §15 claims no order
for concurrent arrivals); any other entry, and a voter's own replacement ballot, waits for the ballots that came first.
Test: `test/req-verify-pool.test.ts`.

## Requirement evidence tests (2026-12-24)

`test/req-*.test.ts` hold direct evidence for QV-01-REQ-006, QV-28-REQ-001/002/006/009/016/021 and
QV-18-REQ-011. Changes they forced: a failed `tally_aggregate` append no longer turns a committed
`election_close` into a 500 (retried by the running server); the launcher refuses `minFreeBytes` below 500 MiB
and names an outdated SQLite.

Limits:

- QV-18-REQ-011: every `included` response is covered by a checkpoint (same transaction), but 50
  ballot appends/s was **not** reached. On 4 x Xeon 2.30 GHz shared with other work (load average 7-10),
  500 ballots: inline 12.0 and 14.4/s (p99 31 and 24 s), 3 workers 20.4 and 14.7/s (p99 15 and 24 s).
  Run `QV_LOAD=1` on an idle target machine.
- QV-28-REQ-006: there is no `qv audit-schema` command; the column check is a test.
- QV-28-REQ-009: the KEK is `<dataDir>/kek/kek.bin`, beside the databases, so a copy of the whole data
  directory made before deletion can still decrypt. Election-bound webhooks are sealed with the election
  DEK and deleted with the election.
- QV-28-REQ-021: an old Node.js is not detected at run time; only the declared `engines` and SQLite.

## Unhandled errors end the server process (QV-30-REQ-032)

`bin/qv-server.ts` handles `uncaughtException` and `unhandledRejection` by writing one fixed line (`qv-server: fatal <code>; stopping`) and exiting 1.
Node's default also exits 1 but prints the message, stack and attached properties of the error, which can carry ids or tokens. No cleanup runs:
the next start sees an unclean stop (QV-28-REQ-020), and `.qv-server.lock` stays, so a restart needs the operator to remove it after checking that
no process uses the volume (`data-lock.ts`). A supervisor that restarts automatically will therefore fail until then. `qv-backup` and
`qv-migrate-archive` are one-shot tools and are not covered.

## Secret types and the reference benchmark

- QV-30-REQ-005 (server only): the KEK, DEKs, server signing seed, webhook secrets, registration tokens and release seed
  are `Secret` values (`src/secret.ts`), and `BoardLog` keeps the log signing key in a #private field. Not covered:
  other packages' own secrets and a lint rule for `unsafeExport`.
- QV-08-REQ-020: `bench/reference-10k.ts` (off unless `QV_BENCH=1`) reports the M-tier rows one process can measure. No
  reference hardware, baseline or release gate is defined, so the requirement is open.

## Self-hosted witness and schema audit (QV-18-REQ-024, QV-28-REQ-006)

- `qv witness serve` runs `qv-server witness serve` from PATH. POSIX only, loopback by default, plain HTTP: put it behind TLS.
- Config: `{"name":"w.example","origins":[{"origin":"<checkpoint origin>","log_key":"<hex>"}]}`. Key: a `qv keygen --no-passphrase`
  file, owner-only. The server's witness entry uses the same name and public key.
- First enrolment of an origin needs `--start-at-zero <origin>` once. Never type it to get past a lost state file.
  Restoring an old copy of `--state-dir` is not detectable: keep it out of roll-back backups.
- After a crash, remove `<state-dir>/.qv-server.lock` once no witness process is running.
- The server reaches it through the witness entry's `url` (https to a public address): `POST <url>/add-checkpoint`, and the
  rollback guard reads `GET <url>/<hex SHA-256 of the origin>/checkpoint` (checkpoint, log signature, own cosignature; 404
  before the first cosignature). No auto-enrolment.
- `qv-server audit-schema --data-dir DIR` reads column names only; exit 1 on a finding.

## Log policy and source URL

- QV-26-REQ-050: `GET /.well-known/quietvote/privacy` is built from the running configuration (`src/privacy.ts`). It covers
  only this process; a proxy or host in front may log more, and says so. Retention is `null`: the server does not set it.
- QV-25-REQ-004: config `sourceUrl` (https, no credentials) is published as `source_url` in `/api/v1/instance`; `null`
  when not configured. No default is invented.
- QV-17-REQ-003: the server refuses a new manifest with more than 15 trustees. The manifest schema, verifiers, imports
  and existing elections keep the limit of 32.

## Uniform failures (QV-26-REQ-032)

Unknown, revoked and known keys with a bad signature or nonce answer alike. Unknown, revoked and used invitations answer
alike. Distinct codes that docs/09 promises stay. Known gap on `POST /imports`: an unknown key is refused before the
header checks and before the body is read, so a length or content-type error, and the response time, tell whether a key
is registered. Test: `test/req-auth-uniformity.test.ts`; its timing bound is wide and does not demonstrate the 20 % class.
