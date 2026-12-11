# Web CSPRNG fix, production build, and browser qualification — 2026-12-11

Scope: Lane C web qualification on branch `work/lane-c-web` from base commit `d1dbffb5f14aac6ab42b6f6544c0b4e60f1437ab`. This report records the SSE jitter CSPRNG fix, `@quietvote/web` unit/typecheck/build/i18n checks, production Chromium browser journeys, pseudo-locale layout checks, a bounded Firefox smoke check, and explicit gaps and unavailable external environments.

## 1. SSE reconnect jitter CSPRNG fix

In [the SSE client](../../packages/web/src/net/sse.ts), `connectEvents` previously defaulted its equal-jitter reconnect RNG to `Math.random`. It now defaults to `defaultRandom`, which samples a 32-bit unsigned integer from `globalThis.crypto.getRandomValues(new Uint32Array(1))` and returns `a[0]! / 2 ** 32` in `[0, 1)`. The injectable `ConnectOptions.random` hook is preserved for deterministic tests.

A workspace search across `packages/web/src/` confirms no remaining `Math.random` calls in the web client (`packages/trustee/src/fsutil.ts` is outside `@quietvote/web`).

Two regression tests added to [the SSE test suite](../../packages/web/test/sse.test.ts) verify:
- Omitting `random` calls `globalThis.crypto.getRandomValues` once per failed attempt before giving up, never calls `Math.random`, and keeps equal-jitter `waitMs` integers within `[cap / 2, cap)` (including extreme `Uint32Array` values `0` and `0xffffffff` mapping to `500` ms and `1999` ms for `baseMs: 1000`, `maxMs: 2000`).
- Supplying a custom `random` function bypasses `crypto.getRandomValues` and produces deterministic delays.

## 2. Static checks, unit suite, i18n, and production build

| Check | Command / scope | Result |
|---|---|---|
| Vendor integrity | `npm run vendor:check` | Passed (`2 pinned packages, 132 verbatim files`) |
| Repository typecheck | `npm run typecheck` | Passed (`tsc -p tsconfig.json --noEmit`, exit `0`) |
| Web i18n check | `npm run i18n:check -w @quietvote/web` | Passed (`397` static, `30` resolved dynamic, `2` unresolved dynamic, `1` forwarder, `1` `verifyView` exclusion) |
| Focused build/security/SSE tests | `node --test packages/web/test/{sse,build,lazy,app-precompile,security}.test.ts` | `38` passed, `0` failed, `0` skipped |
| Full `@quietvote/web` unit suite | All `76` files in `packages/web/test/*.test.ts` (5 disjoint `node --test` batches) | `558` passed (`123` + `72` + `62` + `172` + `129`), `0` failed, `0` skipped |
| Production build | `npm run build -w @quietvote/web` (build `c52e57eab046`) | Passed; see asset sizes below |

Because running all 76 `@quietvote/web` test files in a single `npm test -w @quietvote/web` invocation exceeded the 600 s runner command timeout on this 2-vCPU host (due to Argon2id key-derivation tests), the full suite was run to completion in five non-overlapping alphabetical batches (`[a-d]*.test.ts`, `[e-j]*.test.ts`, `k*.test.ts`, `[l-r]*.test.ts`, `[s-z]*.test.ts`) covering all 76 files.

### Production build budgets (`c52e57eab046`)

| Artifact | Measured size | Budget limit | Status |
|---|---|---|---|
| All JavaScript (gzip) | `197,107` bytes (`192.5 kB`) | `204,800` bytes (`200 KiB`) | Within budget |
| Entry `assets/app.0f7dc1e1e7c6.js` (gzip / raw) | `58,199` bytes (`56.8 kB`) / `177,792` bytes (`173.6 kB`) | `112,640` bytes (`110 KiB` gzip) | Within budget |
| Standalone `verifier.html` | `205,195` bytes (`200.4 kB`) | `409,600` bytes (`400 KiB`) | Within budget |

[The build test suite](../../packages/web/test/build.test.ts) and [the security test suite](../../packages/web/test/security.test.ts) also verify bit-identical determinism, ES2020 syntax compatibility across all emitted scripts and the standalone verifier, SHA-384 SRI matching, strict CSP (`default-src 'none'`, `require-trusted-types-for 'script'`, `trusted-types qv-default`), offline `verifier.html` (`connect-src 'none'`), and absence of sourcemaps or banned browser storage/network sinks.

## 3. Production browser journeys and pseudo-locale visual checks

### Tested browser engines and versions

- **Chromium**: Playwright **Google Chrome for Testing 143.0.7499.4** (`/opt/ms-playwright/chromium-1200/chrome-linux64/chrome`), launched via [the browser test helper](../../packages/web/e2e/browser.ts) with `QV_REQUIRE_BROWSER=1`.
- **Firefox**: Playwright **Mozilla Firefox 159.0** (`/opt/ms-playwright/firefox-1572/firefox/firefox`), tested with a bounded 5-case smoke script against the built `packages/web/dist` directory under its `_headers` CSP.
- **WebKit**: Playwright **WebKit 26.0** (`/opt/ms-playwright/webkit-2388/pw_run.sh`) launched, then timed out against the local `http://127.0.0.1` fixture serving `_headers` (which includes `upgrade-insecure-requests`), so WebKit smoke checks did not complete.

### Chromium 143.0.7499.4 journey results (`.github/scripts/run-browser-journeys.sh`)

Running all 18 journeys in [the browser journey runner](../../.github/scripts/run-browser-journeys.sh) in one shell call hit the 600 s runner timeout during `vote-methods` after `run` through `device-settings` passed; the remaining 9 journeys (`vote-methods` through `browser-capabilities`) were then executed under `QV_REQUIRE_BROWSER=1` against the same `c52e57eab046` build. Overall result: **17 of 18 journeys passed; 1 failed (`split-origin`)**.

| Journey | Result | Observed details |
|---|---|---|
| `run` | Passed | 14/14 checks passed; no CSP/Trusted Types violations or third-party requests |
| `help` | Passed | 4/4 viewport/theme combinations (`320px`/`1280px`, light/dark) x 16 checks |
| `a11y` | Passed | 49/49 automated accessibility checks across Home, Help, Not found (not a WCAG claim) |
| `a11y-election` | Passed | 6/6 election views across 320/768/1280px reflow, keyboard stops, 5 themes |
| `verifier` | Passed | 29/29 checks passed (CSP, real server, proof gate, SRI, offline cancellation/retry) |
| `spoil-shares` | Passed | 3/3 test groups passed (partial batch, mobile layout, navigation cancellation, CSP) |
| `server` | Passed | 4/4 TAP subtests passed against real HTTP server |
| `registration` | Passed | 1/1 TAP subtest passed (backup/waiver gate, no raw token on wire) |
| `device-settings` | Passed | 10/10 checks passed (DST zones, IndexedDB aborts, page-session storage) |
| `vote-methods` | Passed | 4/4 checks passed (approval, k-of-n, review/seal label removal, receipt) |
| `split-origin` | Failed | Pre-existing test-harness defects at lines 113 and 192 (details below) |
| `manifest-warnings` | Passed | 11/11 checks passed across `/overview`, `/rules`, organizer preview, escaping |
| `result-disclosures` | Passed | 7/7 checks passed (roll 9/10 thresholds, withholding on missing/forged evidence) |
| `display-time` | Passed | 3/3 zones passed (`Europe/Berlin`, `America/New_York`, `Asia/Kolkata`) |
| `receipt-standing` | Passed | 7/7 checks passed (build `c52e57eab046` verified at `197,107` / `58,199` / `205,195` B) |
| `live-server` | Passed | 6/6 steps / 1/1 TAP subtest passed (SSE gaps, header cursor, HTTP 410, Results DOM update) |
| `key-single-flight` | Passed | 5/5 steps / 1/1 TAP subtest passed |
| `browser-capabilities` | Passed | 8/8 scenarios passed (5 capability refusals, normal, blocked IndexedDB, blocked SubtleCrypto) |

**Failure analysis for [the split-origin journey](../../packages/web/e2e/split-origin.ts)** (unmodified in this lane):
1. In the combined run, `split-origin.ts` passed enrollment, SSE resume, cast, and receipt inclusion, and then failed at line 192 (`invalid or unallowed board fails before any credential-bearing fetch`: `49 !== 48`) inside the invalid-fragment loop. Returning `location.hash` to `fragment(selected)` and waiting only for the `Check` button did not settle an asynchronous `/api/` request triggered on the valid route before `count = apiRequests().length` was sampled.
2. In two standalone reruns, `split-origin.ts` failed earlier at line 113 with a Playwright strict-mode locator violation: `getByText('Your key is locked.', { exact: true })` matched both `#main` `<p>Your key is locked.</p>` and `#live-polite` `<div role="status" class="sr-only" id="live-polite">Your key is locked.</div>` because line 113 is not scoped to `main`.

### Pseudo-locale visual and stored-language checks

Executed `node packages/web/e2e/pseudo-locale-visual-ci.mjs` (corresponding to [the pseudo-locale workflow](../../.github/workflows/pseudo-locale-visual.yml); UI fixture only, no server/API/election) in Chromium 143.0.7499.4: **8/8 checks passed** (`en-XA` LTR and `ar-XB` RTL on `/` and `/help` at `320px` and `1280px` with zero horizontal overflow, query override vs persisted IndexedDB preference, zero external requests, zero page errors).

### Bounded Firefox 159.0 smoke checks

Against `packages/web/dist` (`c52e57eab046`) served over `127.0.0.1` with the generated `_headers` policy, Mozilla Firefox 159.0 passed 5 bounded checks:
- `/` rendered `How this works`
- `/help` rendered `Help and accessibility`
- `/verifier.html` rendered `Verify an election`
- With `BigInt` removed before load, `#qv-startup[data-qv-error="E-GEN-UNSUPPORTED"]` remained visible and zero `script[type="module"]` elements ran
- With `IndexedDB` throwing `SecurityError`, clicking `Use this page only` rendered `Session-only storage`

All 5 checks completed with `0` page errors, `0` CSP/Trusted Types console violations, and `0` external requests. This smoke check does not cover SSE, key wrapping, voting, or the 18-journey Playwright suite in Firefox.

## 4. Unavailable environments and open contracts

The following external browsers, devices, and evaluations were unavailable in this environment and were **not** tested:
- **Native Tor Browser** (Desktop or Android at Standard security level)
- **Safari** on macOS and iOS (Playwright WebKit Linux is not Safari macOS/iOS and did not complete smoke checks)
- **Microsoft Edge**
- **Physical mobile devices** (iOS and Android)
- **Manual assistive-technology evaluation** (screen readers such as NVDA, JAWS, VoiceOver, and TalkBack; automated Chromium accessibility checks do not establish WCAG conformance)

**Open `B3-12` `SubtleCrypto` contract conflict**: As recorded in [the unfinished-work register](../audits/UNFINISHED_WORK.md), `QV-26` §6 / `QV-26-REQ-011` states that the client must not depend on `SubtleCrypto`, while `QV-19` §§4, 5.2, 5.3 specify WebCrypto AES-GCM and a non-extractable wrapping `CryptoKey`. Startup and read-only views tolerate missing `crypto.subtle` (verified by `browser-capabilities`), whereas the ordinary `QVKEY1` key-wrapping path still requires `crypto.subtle`. Resolving that specification conflict remains open outside this change.
