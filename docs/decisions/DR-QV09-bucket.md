# DR-QV09-bucket: shared anonymous bucket under logging.ip=off (QV-09 vs QV-29)

Issue: #88 (owner decision). Classification: **OWNER-GATED**.
Base: PR #71 head 891092b (read-only tree `pr71-ro`). Paths are PR #71 paths. Not on main.
No executable fixture: this is a server rate-limit contract, not a verifier difference.

## 1. Current requirement (verbatim)
- `docs/09-api-data-contracts.md:183`: "with `logging.ip=off` and on onion deployments all unauthenticated callers share one bucket, and per-key limits dominate."
- `docs/29-abuse-dos-prevention.md:103-105` (§6.2 "Network buckets without IP logging"): bucket key is `HMAC-SHA-256(k_epoch, ip_prefix)`, IPv4 /24 or IPv6 /56, key in memory only. Behind onion, "the bucket is global, so onion mode replaces per-bucket limits with PoW (§6.3) plus per-key limits".
- `docs/28-data-model-storage.md:79`: "`logging.ip=on` is an explicit operator option, documented as weakening privacy and recorded in `/instance` capabilities".
- `docs/audits/CONTINUATION_20261202.md:59` (cited by `docs/audits/BRANCH_INVENTORY_20261211.md:96`): literal QV-09 §4.7 divergence: "`logging.ip=off` does not select one shared unauthenticated bucket".

## 2. Conflicting interpretations
- (A) Shared unauthenticated bucket whenever `logging.ip=off` (`docs/09:183`).
- (B) Keyed, in-memory network-prefix buckets regardless of logging mode (`docs/29` §6.2, and what the code does).
- The two spec files disagree. `docs/29` §6.2 makes the global bucket an onion-only consequence, not a logging-mode consequence.

## 3. Existing behaviour
- `packages/server/src/app.ts:267`: `/instance` always reports `logging: { ip: false, user_agent: false }`. The value is a constant.
- `packages/server/src/config.ts` and `launcher-config.ts`: no `logging` setting found (grep). So `logging.ip=on` does not exist in code, and `docs/28:79` describes an option the server does not have.
- `packages/server/src/ratelimit.ts:260-275` `bucket(address, proxyId)`: network prefix from the socket address (IPv4 /24, IPv6 prefix), HMAC with an in-memory epoch key rotated every 24 h. `'none'` prefix only if the address is undefined and no proxy id is given. No `ip=off` branch.
- `packages/server/src/http.ts:259` always calls `keyer.bucket(...)`.
- Result: per-prefix buckets at all times. The "shared bucket under ip=off" in `docs/09:183` is not implemented.

## 4. Security implications
- A single shared bucket lets one client exhaust limits for all anonymous users (global DoS). Per-prefix buckets resist this but depend on the address the server sees; behind a proxy this needs a trusted header.

## 5. Privacy implications
- Per-prefix keyed buckets are in memory and not logged (`docs/29` §6.2). This is the privacy-preserving option.
- A shared bucket reveals less but removes per-network fairness. It does not add data collection.

## 6. Compatibility implications
- `/instance` `logging` flags are a client-visible contract (`docs/09:201`, QV-09-REQ-013: "truthfully advertise logging mode"). A new `ip=on` or `ip=off` config would change that surface.
- No effect on signed election history (server-side limits only).

## 7. Options
- **A.** Implement the shared anonymous bucket under `logging.ip=off` (per `docs/09:183`). Needs a config knob and `/instance` change.
- **B.** Keep per-prefix keyed buckets in all modes; amend `docs/09:183` and `docs/28:79` to match `docs/29` §6.2.
- **C.** Per-election export buckets (the other half of the CONTINUATION_20261202 divergence). Separate decision.

## 8. Recommended option and why
**B.** It matches the privacy design (`docs/29` §6.2), the code, and `/instance`. A shared bucket creates a global DoS path. The spec text to fix is `docs/09:183` and `docs/28:79`. Note: B means the `logging.ip` option is not part of v1 and should be removed from `docs/28:79` if the owner agrees.

## 9. Required owner decision
Do you choose option B, so that per-prefix keyed in-memory buckets apply in all logging modes and the shared-bucket sentence in `docs/09:183` is withdrawn? (yes/no)

## 10. Independent work that may proceed meanwhile
- Add a test that `/instance` advertises `logging.ip=false` (already true; no test found in this review). Not done here.
- Measure DoS under a shared bucket (not done).

## 11. Classification
OWNER-GATED.

## 12. [UNVERIFIED] markers
- [UNVERIFIED] Whether a `logging` setting exists in an uncommitted or other branch. Not checked beyond `config.ts` and `launcher-config.ts`.
- [UNVERIFIED] Export-bucket behaviour (option C). Not checked.
- [UNVERIFIED] Proxy header trust configuration (`cfg.bucketHeader`). Not checked.
