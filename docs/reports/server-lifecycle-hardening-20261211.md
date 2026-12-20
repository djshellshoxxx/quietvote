# Server lifecycle and HTTP hardening — 2026-12-11

## Scope and guardrails

This report documents four server-hardening changes in [`@quietvote/server`](../../packages/server/NOTES.md) on branch `work/lane-b-server`, scoped exclusively to `packages/server/` and this report:

1. RFC 9110 `Range` and `If-Range` grammar hardening in [`range.ts`](../../packages/server/src/range.ts) and [`http.ts`](../../packages/server/src/http.ts).
2. Exact scaled safe-integer and `BigInt` refill arithmetic in [`RateLimiter`](../../packages/server/src/ratelimit.ts#L31-L181).
3. Canonical IPv4-mapped IPv6 and IPv6 `/56` network normalization in [`v6Prefix56`](../../packages/server/src/ratelimit.ts#L243-L246) and [`BucketKeyer`](../../packages/server/src/ratelimit.ts#L252-L286).
4. Per-election `X` export rate-limit scoping via a dedicated `exportLimiter` across [`env.ts`](../../packages/server/src/env.ts), [`app.ts`](../../packages/server/src/app.ts), [`http.ts`](../../packages/server/src/http.ts), [`export-routes.ts`](../../packages/server/src/export-routes.ts), and [`offline-backup.ts`](../../packages/server/src/offline-backup.ts).

Issue #88 owner-blocked contracts remain untouched: `logging.ip=off` (`logging: { ip: false, user_agent: false }`), `POST /api/v1/imports` network-bucket `X` admission semantics, read-key `Cache-Control: private, no-store` enforcement, idempotency semantics, signed protocol invariants, and held gossip/background boundaries keep their existing behavior.

## 1. RFC 9110 Range and If-Range hardening

* **Whitespace and header bounds ([`parseRange`](../../packages/server/src/range.ts#L25-L52)):** `parseRange` checks the `128`-character `MAX_HEADER` bound on the raw input before unit matching, returning `unsatisfiable` (`416`) for oversized headers. Whitespace trimming and `=` OWS allowance are restricted strictly to SP (`' '`) and HTAB (`'\t'`) via `trimOws`, rejecting control, vertical, and Unicode whitespace (`\r`, `\n`, `\v`, `\f`, `\u00a0`, `\ufeff`) as `unsatisfiable`, while preserving the existing `' bytes = 1-2 '` contract in [`range.test.ts`](../../packages/server/test/range.test.ts#L34).
* **Range unit tokens and representation length:** `parseRange` accepts any valid RFC 9110 `token` unit (`^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$`) other than `bytes` with a valid non-empty `other-range` list as `ignore` (`200`), and rejects invalid unit syntax, empty/invalid non-`bytes` range sets, multi-range requests, malformed `bytes` specs, `length === 0` on `bytes`, or non-safe-integer / negative `length` values as `unsatisfiable` (`416`).
* **Strong entity-tag validation ([`ifRangeHolds`](../../packages/server/src/range.ts#L55-L60)):** `ifRangeHolds` validates RFC 9110 §8.8.3 strong quoted entity-tag syntax (`^"[\x21\x23-\x7e\x80-\xff]*"$`) on both `If-Range` and the server `ETag`. Weak `W/` tags, HTTP-dates, unquoted values, internal spaces/control characters, or mismatched tags return `false` so `http.ts` serves the full `200` representation.
* **HTTP handling ([`http.ts`](../../packages/server/src/http.ts#L432-L454)):** Inspects `rawHeaders` to detect duplicate `Range` header fields (`416` with `Content-Range: bytes */<len>` and `Accept-Ranges: bytes`, even when a non-`bytes` unit appears first) and duplicate `If-Range` header fields (treated as invalid -> full `200`), while preserving `If-None-Match` (`304`) precedence before `If-Range` and `Range`.

Tests: [`range.test.ts`](../../packages/server/test/range.test.ts), [`range-grammar.test.ts`](../../packages/server/test/range-grammar.test.ts), and [`range-grammar-http.test.ts`](../../packages/server/test/range-grammar-http.test.ts).

## 2. Exact Safe-Integer and BigInt RateLimiter

* **Scaled integer arithmetic ([`RateLimiter.take`](../../packages/server/src/ratelimit.ts#L47-L176)):** Replaces floating-point `limit / (windowSec * 1000)` accumulation with exact scaled integer units (`tokens * windowMs`, `cap * windowMs`, adding `limit` per elapsed millisecond). Previously, sub-unit hourly rates such as the default `2/hour` export limit suffered IEEE-754 rounding drift, failing to refill at the exact `1800 s` boundary and emitting `Retry-After: 1801` / `RateLimit-Reset: 3601`.
* **Safe-integer fast path and `BigInt` promotion:** Bounded calls run exact integer arithmetic in `Number` (`floorDivSafe` / `ceilDivSafe`) without floating-point division rounding. Before any intermediate (`windowSec * 1000`, `cap * windowMs`, `cost * windowMs`, `elapsed * limit`, `limit * 1000`, or backward-gap terms) can exceed `Number.MAX_SAFE_INTEGER`, `take` promotes cleanly to `BigInt`.
* **Floating-point fallback and invariants:** Falls back to floating-point only when `limit`, `windowSec`, `burst`, `cost`, or the clock timestamp is non-integer/unsafe or when `windowSec` changes on an existing bucket. Preserves backward wall-clock high-water protection (`b.at`), weighted costs, `retryAfterSec` (`0` when allowed, exact ceiling `>= 1` when refused), `resetSec` exact ceiling, and LRU eviction (`maxEntries`).

Tests: [`ratelimit-clock.test.ts`](../../packages/server/test/ratelimit-clock.test.ts), [`ratelimit-hour-boundary.test.ts`](../../packages/server/test/ratelimit-hour-boundary.test.ts), [`ratelimit-refill-partitions.test.ts`](../../packages/server/test/ratelimit-refill-partitions.test.ts) (compared against an independent `BigInt` rational oracle), and [`ratelimit-safe-integer.test.ts`](../../packages/server/test/ratelimit-safe-integer.test.ts).

## 3. Canonical IPv4-mapped and IPv6 address normalization

* **Strict parsing (`node:net`):** [`v6Prefix56`](../../packages/server/src/ratelimit.ts#L243-L246) and [`BucketKeyer.bucket`](../../packages/server/src/ratelimit.ts#L260-L285) validate addresses and embedded dotted-quad tails strictly using `isIPv4` and `isIPv6` from `node:net`, eliminating permissive octal/hex/short-quad coercion.
* **IPv4-mapped canonicalization vs non-mapped IPv6:** All valid IPv4-mapped IPv6 representations (`::ffff:192.0.2.1`, uppercase `::FFFF:...`, expanded `0:0:0:0:0:ffff:...`, hex `::ffff:c000:0201`, and zone-suffixed variants) map to the identical `v4:<a.b.c>` `/24` prefix. Non-mapped IPv6 addresses with dotted tails (`64:ff9b::192.0.2.1`, `::192.0.2.1`, `::ffff:0:192.0.2.1`) stay on the `v6:<prefix>/56` branch. Domain prefixes (`v4:`, `v6:`, `p:`, `none`, `raw:`) keep valid addresses, `proxyId`, absent addresses, and unparseable fallback strings isolated while preserving 24-hour HMAC key rotation.

Tests: [`ratelimit-ipv6.test.ts`](../../packages/server/test/ratelimit-ipv6.test.ts), [`audit.test.ts`](../../packages/server/test/audit.test.ts), and [`ratelimit-address-representations.test.ts`](../../packages/server/test/ratelimit-address-representations.test.ts).

## 4. Per-election X export rate-limit scope

* **Dedicated `exportLimiter`:** [`Env`](../../packages/server/src/env.ts#L14) and [`assembleServer`](../../packages/server/src/app.ts#L89) allocate a dedicated `exportLimiter` (`maxEntries = 100_000`) separate from `env.limiter` so network-bucket churn cannot evict election export quotas (also wired in [`offline-backup.ts`](../../packages/server/src/offline-backup.ts#L204)).
* **Pre-auth gate and post-auth per-election charge:** The three election export routes (`GET /api/v1/elections/:id/export.qvb`, `GET /api/v1/elections/:id/export.json`, `POST /api/v1/elections/:id/exports`) declare `scope: 'election'`. In [`http.ts`](../../packages/server/src/http.ts#L330-L339), they perform a cheap pre-auth network check under `xpre:R:` (`read` rate) or `xpre:M:` (`manage` rate) before body/export work. Inside the handlers ([`app.ts`](../../packages/server/src/app.ts#L1019-L1045) and [`export-routes.ts`](../../packages/server/src/export-routes.ts#L22-L46)), `c.chargeExport(rt.id)` charges `export:<election_id>` on `exportLimiter` only after election lookup, read-key/signature verification, and manifest checks pass — and inside the `idem(...)` creation callback on `POST /exports` so idempotent replays do not double-charge.
* **Headers and preserved import admission:** `RateLimit-*` and `Retry-After` headers reflect the governing limiter on `200`/`202`/`304`/`206`/`416`/`429` responses, including signed management `M:` `429` refusals ([`http.ts`](../../packages/server/src/http.ts#L389-L393)). `POST /api/v1/imports` omits `scope: 'election'` and preserves its existing pre-auth network-bucket `X:${bucket}` admission path unchanged.

Tests: [`export-scope.test.ts`](../../packages/server/test/export-scope.test.ts), [`recorded-exports.test.ts`](../../packages/server/test/recorded-exports.test.ts), and [`imports.test.ts`](../../packages/server/test/imports.test.ts).

## Verification

All checks ran inside `/home/antigravity/worktrees/lane-b-server` on branch `work/lane-b-server` after the final edits:

* `npm run vendor:check`: passed (`vendor: check OK; 2 pinned packages, 132 verbatim files`).
* `npm run typecheck`: passed (`tsc -p tsconfig.json --noEmit`, exit `0`).
* `npm test -w @quietvote/server`: an unsharded sequential run reached the ~592 s per-command execution ceiling on this 2-vCPU VM (`exit -1`), so the full suite (`99` files under `packages/server/test/`) was run across an exact disjoint partition using Node's `--test-shard` runner flag (`1/8`, `2/8`, `3/8`, `4/8`, `5/16`, `13/16`, `6/16`, `14/16`, `7/8`, `8/8`):
  * Aggregate across all `99` test files: `727` tests run (`726` passed, `0` failed, `0` cancelled, `0` todo, `1` skipped).
  * `1/8`: `131` passed, `0` failed (`305340.84 ms`).
  * `2/8`: `77` passed, `0` failed, `1` skipped (`425123.90 ms`) — Windows-only test `Windows case aliases use native spelling without weakening lock exclusivity` in [`data-lock-canonical-path.test.ts`](../../packages/server/test/data-lock-canonical-path.test.ts#L48) (`process.platform !== 'win32'`).
  * `3/8`: `61` passed, `0` failed (`327028.63 ms`).
  * `4/8`: `77` passed, `0` failed (`243626.78 ms`).
  * `5/16`: `104` passed, `0` failed (`149810.38 ms`).
  * `13/16`: `26` passed, `0` failed (`130435.16 ms`).
  * `6/16`: `60` passed, `0` failed (`246044.61 ms`).
  * `14/16`: `56` passed, `0` failed (`155575.65 ms`).
  * `7/8`: `61` passed, `0` failed (`237322.11 ms`).
  * `8/8`: `73` passed, `0` failed (`72110.71 ms`).
* `node scripts/lint-claims.mjs`: passed (`claims-lint: 0 finding(s) in 0 file(s); 457 file(s) and 45 rule(s) checked.`).
* `node scripts/check-links.mjs`: passed (`check-links: 3236 links in 478 files: none broken.`).
