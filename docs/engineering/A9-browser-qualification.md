# A9 browser e2e qualification (Issue #89, lane A9-BROWSER)

Base: PR #71 head `891092bf3f4d3443f6e97ef4cdfe022d3211876c`, branch `qv/a9-browser`.
Evidence (outside repo): `/tmp/claude-0/s/533104602673/scratchpad/evidence/A9-BROWSER/` (`SHA256SUMS.txt` lists every log and meta).
Synthetic elections only (`FakeBoard`, stub API). No cross-browser claim.

## Answer

- All 18 browser journeys in the CI list (`.github/scripts/run-browser-journeys.sh`), plus `npm run e2e` and the pseudo-locale check, exit 0 on Chromium 158.0.8127.88 with Playwright 1.57.0. No failure, no crash, no SIGKILL, no skipped journey.
- Declared CI browser is Chromium 143.0.7499.4 (Playwright rev 1200). Not run here. Browser evidence for the declared build still requires hosted CI.
- No product or harness code was changed. No harness commit was needed.

## Browser and override

| Item | Value |
| --- | --- |
| Playwright (pinned devDependency, `node_modules/playwright-core`) | 1.57.0 |
| Browser expected by Playwright 1.57.0 | chromium rev 1200 = 143.0.7499.4 (`browsers.json`), absent here |
| Browser used | `/opt/pw-browsers/chromium` (symlink to `chromium-1243/chrome-linux64/chrome`) |
| Reported browser version | 158.0.8127.88 (`chrome --version`; `browser.version()` from Playwright, see `browser-version.out`) |
| Override mechanism | env var `QV_CHROMIUM`, read in `packages/web/e2e/browser.ts` (`browserTools`). Launch: `chromium.launch({ executablePath, args: ['--no-sandbox'] })`. No code edit needed. |
| Other env | `QV_REQUIRE_BROWSER=1` (fail instead of skip), `NODE_OPTIONS=--max-old-space-size=3072`, `QV_PLAYWRIGHT_MODULE_ROOT` unset for `pseudo-locale-visual-ci.mjs` |
| `playwright install` | not run |
| Headless | Playwright default (headless). `--headless` not passed explicitly. `--no-sandbox` is the only extra arg, per `browser.ts`. |
| Tracing | none. No e2e file starts tracing, so `--trace off` was not needed. |

Note: `chromium.executablePath()` still points at the missing `chromium-1200` path. The override makes that irrelevant for these runs.

## Setup

| Step | Command | Exit |
| --- | --- | --- |
| npm ci + vendor | `flock -w 7200 heavy.lock sh -c 'npm ci --no-audit --no-fund && npm run vendor:install'` | 0 (`00-setup.log`: `vendor: install OK; 2 pinned packages, 132 verbatim files`) |

## Results table (one browser at a time, under `heavy.lock`, `driver.sh`)

Duration and peak RSS are from `measure-a9.sh` (ps-sampled tree RSS every 50 ms, includes browser). Pass counts are each script's own output.

| File | Exit | Duration s | Peak RSS MB | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| `e2e/run.ts` (`npm run e2e -w @quietvote/web`) | 0 | 22.638 | 1656 | PASS | 14/14 steps ok. Entry point; boots `buildSite` + stub server on 127.0.0.1. |
| `e2e/run.ts` as CI journey (`run-browser-journeys.sh`) | 0 | 21.225 | 1630 | PASS | Same 14 steps, run a second time as the first CI journey. |
| `e2e/help.ts` | 0 | 1.641 | 996 | PASS | 4 blocks (320/1280 px x light/dark), 16 checks each = 64. |
| `e2e/a11y.ts` | 0 | 9.302 | 1294 | PASS | 49/49 automated checks. Not a WCAG conformance claim. |
| `e2e/a11y-election.ts` | 0 | 7.594 | 1145 | PASS | 6 ok lines. |
| `e2e/verifier.ts` | 0 | 31.582 | 1378 | PASS | 29/29 (`verifier browser: 29/29 passed`). |
| `e2e/spoil-shares.ts` | 0 | 2.132 | 1038 | PASS | 3/3 PASS lines. |
| `e2e/server.ts` | 0 | 9.187 | 1402 | PASS | node test: 4 tests, 4 pass. |
| `e2e/registration.ts` | 0 | 12.649 | 1398 | PASS | 1 test, 1 pass; extended journey (backup gate, waiver). |
| `e2e/device-settings.ts` | 0 | 10.707 | 1156 | PASS | 10 ok. |
| `e2e/vote-methods.ts` | 0 | 4.170 | 1134 | PASS | 4 ok. |
| `e2e/split-origin.ts` | 0 | 8.330 | 1198 | PASS | 1 test, 1 pass. |
| `e2e/manifest-warnings.ts` | 0 | 3.555 | 1162 | PASS | 11 ok. |
| `e2e/result-disclosures.ts` | 0 | 6.495 | 1097 | PASS | 7 ok. |
| `e2e/display-time.ts` | 0 | 8.088 | 1129 | PASS | 3 ok. |
| `e2e/receipt-standing.ts` | 0 | 5.630 | 1096 | PASS | 7 ok. |
| `e2e/live-server.ts` | 0 | 11.602 | 1041 | PASS | 1 test, 1 pass; 8 ok inside. |
| `e2e/key-single-flight.ts` | 0 | 11.539 | 1725 | PASS | 1 test, 1 pass; 7 ok inside. Highest peak RSS in this set. |
| `e2e/browser-capabilities.ts` | 0 | 2.228 | 1014 | PASS | 8 ok. |
| `e2e/pseudo-locale-visual-ci.mjs` | 0 | 1.575 | 1002 | PASS (local runner) | 8 checks (en-XA, ar-XB; 320/1280 px; /help). Its CI workflow uses Playwright 1.62.0 from a separate install, not run here; not part of `run-browser-journeys.sh`. |

Not run as browser journeys: `e2e/browser.ts` (helper module `launchBrowser`, not a test) and `e2e/organizer-http.test.ts` (node test under `npm test`, not in the CI journey list).

Totals: 20 measured entries (`npm run e2e` + 18 CI journeys + pseudo-locale check), 20 exit 0, 0 signal, 0 skipped (`grep` for `e2e skipped` and `Browser checks unavailable` in all logs: no match). Sum of wall durations ~ 192 s. Max peak RSS 1725 MB.

## Failures

None at this head. No page crash, OOM or SIGKILL observed. No cgroup OOM counters were checked for this lane, because nothing was killed. The A1 baseline recorded `oom_kill 0` for the bash cgroup, but that counter was not re-read for this run.

## Classification

- Environment: browser-version mismatch only (158 used, 143 declared). It produced no failures here.
- Harness bugs: none found.
- Product bugs: none observed in these journeys.

## Recommended CI recipe (text only, no workflow added)

The existing `browser` job in `.github/workflows/ci.yml` (lines ~250-273) already has the right shape and is the recipe to qualify these suites in hosted CI. Keep its pins:

- `actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683 # v4.2.2` (persist-credentials false, fetch-depth 1)
- `actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4.4.0` (node-version 24, cache npm)
- `npm ci --ignore-scripts`, then `npm run vendor:install`
- `npx playwright install --with-deps chromium` (installs the Playwright-pinned revision, currently 143.0.7499.4, rev 1200; this is the declared browser)
- `bash .github/scripts/run-browser-journeys.sh` with `QV_REQUIRE_BROWSER=1`. Do NOT set `QV_CHROMIUM` in CI, so the pinned browser is the one tested.

To keep the run evidence: capture the per-journey exit codes from the script's `::group::` output, and record the browser version with `node -e` against `chromium.launch().version()`. Optional: add a `NODE_OPTIONS=--max-old-space-size=3072` env for the job. Keep the 20-minute `timeout-minutes` (this run took ~3.2 minutes locally, so there is headroom).

Separate workflow `pseudo-locale-visual.yml` installs `playwright@1.62.0` into `$RUNNER_TEMP` and runs `node packages/web/e2e/pseudo-locale-visual-ci.mjs`. Its own job qualifies that check.

## Not tested (NOT TESTED, with reason)

| Area | Reason |
| --- | --- |
| Firefox, WebKit, other engines | Not installed in `/opt/pw-browsers` (only chromium, chromium_headless_shell, ffmpeg). |
| Chromium 143.0.7499.4 (declared CI build) | Not installed here; only 158 present. |
| Mobile emulation / real devices / Android / iOS | Not installed. The 320 px viewport checks are layout widths in desktop Chromium, not device tests. |
| Screen readers (NVDA, JAWS, VoiceOver, TalkBack) | No assistive technology on this machine. a11y.ts is automated only. |
| OS high-contrast / forced-colors / reduced-motion modes | Not exercised. |
| Network-throttled or offline-flaky runs | Not run. The verifier offline cases use the test harness, not a real throttled network. |
| Tor Browser and platform-specific browsers | Not installed. |
| Real elections | Out of scope. Synthetic data only. |
| Playwright 1.62.0 (pseudo-locale CI runner) | Not installed in this lane. Ran 1.57.0 instead. |

## Evidence

- `00-setup.log`, `01-npm-run-e2e.log` and `.meta`, `10-<journey>.log` and `.meta` (18 CI journeys), `40-pseudo-locale-visual-ci.log` and `.meta`
- `driver.sh` (exact command list), `driver.out` (`DRIVER-DONE`), `measure-a9.sh` (copy of `bin/measure.sh` writing to this directory)
- `browser-version.mjs` and `browser-version.out` (`playwright 1.57.0 browser 158.0.8127.88`)
- `SHA256SUMS.txt` (sha256 of all logs, metas and scripts)

## Owner decisions / follow-up

- Decide whether the CI browser qualification of Chromium 143 is accepted as the release gate. This run only covers 158.
- Open a hosted-CI run of the `browser` job at this head to get declared-build evidence.
