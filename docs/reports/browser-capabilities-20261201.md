# Browser capability startup — 2026-12-01

Requirement: QV-13-REQ-044. Base: `032c152`.

The previous entry tested only whether the application root existed. Missing
BigInt, random generation or dialog support could reach application imports or
controls before an unsupported-browser explanation appeared. The new independent
ES2015 bootstrap leaves the existing CLI fallback visible until required primitive
checks succeed, then clones the integrity-pinned module from an inert HTML template.
It does not introduce a dynamic script-URL assignment, new Trusted Types policy,
inline script, external dependency or alternate key-wrapping provider.

## Executed evidence

- Locked offline dependency installation and `vendor:install` / `vendor:check`: pass.
- Final existing build/lazy suites: 11/11 pass, including deterministic output,
  SRI, unchanged CSP and JavaScript size budgets.
- Final focused bootstrap and split-origin suites: 17/17 pass. They exercise
  absent/throwing capabilities, a refused random source, intact module attributes,
  optional facilities, failed dispatch and the deployment-policy HTML adapter.
- Required browser-runner tooling: 3/3 pass, including failure propagation from
  the new eighteenth journey and refusal to report success when Node is absent.
- `node --check packages/web/e2e/browser-capabilities.ts`: pass (syntax only).
- `git diff --check`: pass at the inspected source.

## Initial execution limits

The attempted existing production app journey stopped before assertions because
`/usr/bin/chromium` pointed to absent `/usr/lib/chromium/chromium`. This is not a
browser-test pass. The full repository typecheck was killed with exit 137 and no
compiler diagnostics under concurrent host load; it is not a typecheck result.
Run the integrated source's typecheck and required browser journeys on the prepared
host, including `QV_REQUIRE_BROWSER=1 node packages/web/e2e/browser-capabilities.ts`.

The new browser journey covers five required-capability refusals, normal startup,
blocked IndexedDB with explicit session selection, and read-only startup without
SubtleCrypto. It has not yet executed in this lane. Existing key/session tests and
the normal production app journey remain important integration checks.

The ES2022 application target and platform/version matrix remain separate limits.
The standalone verifier entry is unchanged. No release, audit, native browser or
Tor qualification is claimed.

## Later integrated execution

Root prepared a temporary Chromium 143.0.7499.0 binary outside the repository
after the pinned Playwright download was unavailable and the system Chromium
wrapper lacked its binary. Using the unchanged repository browser launch flags,
`QV_REQUIRE_BROWSER=1 QV_CHROMIUM=/tmp/chromium node packages/web/e2e/browser-capabilities.ts`
passes all eight scenarios described above. CSP and Trusted Types remain enabled;
no browser-package dependency or lockfile change was added to QuietVote.

The root TypeScript check also passes after the bootstrap, native portability and
scheduled SQLite changes were composed. These later results resolve the missing
local execution evidence; they do not convert the initial failed attempts into
passes or establish the supported native browser/version matrix. Final composed
qualification is recorded in [the continuation receipt](../audits/CONTINUATION_20261201.md).

The final application composition `a4755c1`, including voter backup confirmation
and its shared-announcer correction, passes the complete 555-case web suite,
root TypeScript check and all 18 required browser journeys. The capability
journey is part of that required runner; no reported browser skip was accepted.
