# A8 Lane B report: UX copy, readability and contrast

Branch `qv/a8-lane-b`, base `891092bf3f4d3443f6e97ef4cdfe022d3211876c` (PR #71 head). Source: `docs/engineering/A8-ux-audit.md` section 5 (Lane B). Evidence (outside repo): `/tmp/claude-0/s/533104602673/scratchpad/evidence/A8-LANE-B/`.
Not pushed. No guarantee (`g()`) string edited. `app.ts` not touched.

## Commits (TDD: red then green per mission)

| Mission | Red test commit | Green fix commit | Findings |
|---|---|---|---|
| M5 duplicate-ballot copy | `99a9a68` | `b40958a` | A8-13 |
| M10a overclaim copy | `4a5fe8e` | `cd516df` | A8-12, A8-21 |
| M10b readability (partial) | `d1968b9` | `64c48de` | A8-15 (pin only; see blocked) |
| M11 high-contrast `--err` | `2531874` | `ba1c455` | A8-23 |

## M5: duplicate-ballot copy (A8-13)

- Key: `qv.err.E-VOT-DUP.body` (en.ts:517, `n()`).
- Before: `It was already counted. Show your receipt to check it.`
- After: `It was already recorded. Show your receipt to check its status.`
- Deviation: the audit's suggested text ("...to check whether it is counted.") contains `counted`, which its own assertion `!/\bcounted\b/` forbids. I used wording that does not claim the ballot is counted.
- Assertion added to existing `packages/web/test/copy.test.ts` (new test; other tests unchanged; import widened from `MESSAGE_KEYS` to `EN, MESSAGE_KEYS`). Scoped to this key only; en.ts:329 untouched.
- Red: `copy.test.ts` exit 1, 2 pass / 1 fail (`duplicate-ballot error does not say the ballot was counted`). Log `M5-red.log`.
- Green: exit 0, 3 pass / 0 fail. Log `M5-green.log`. `COPY.md` regenerated with `UPDATE_COPY=1`, as the test's own procedure documents.

## M10a: overclaim copy (A8-12, A8-21)

Normal strings only. Guarantee strings (en.ts:129-132, 299, 458) untouched.

| Key | Before | After |
|---|---|---|
| `qv.how.s2` | Your vote is locked, so nobody can read it. | Your vote is locked on your device before it is sent. |
| `qv.how.s3` | Everyone can check that the count is right. | The published results can be checked with free software. |
| `qv.home.title` | Private votes that anyone can check | Private votes with a public record that can be checked |
| `qv.ballot.reviewPrivate` | ...hidden from the receipt and from this device after you leave. | ...are not kept in your receipt. They may stay on this device until you clear it. |

- Wording is consistent with `qv.privacy.g1` (lock on own device before sending) and `qv.privacy.g3` (free software can re-check), and with `qv.storage.loss` ("Leaving does not guarantee erasure").
- New file `packages/web/test/copy-overclaim-a8.test.ts` (2 tests):
  - `/nobody can read|everyone can check/i` must not match `qv.how.s2`, `qv.how.s3`, `qv.home.title`; each asserted `normal`.
  - `/hidden .*from this device after you leave/i` must not match `qv.ballot.reviewPrivate`; must contain `may stay` or `until you clear`.
- Red: `copy-overclaim-a8.test.ts` 2 fail (`qv.how.s2 overclaims: Your vote is locked, so nobody can read it.`; reviewPrivate matched). Evidence: the full web run `M5-webtest.log`, which was taken before the M10a copy change (en.ts was still the original).
- Knock-on fix: `packages/web/test/precompile.test.ts:178` pins the old `qv.home.title` text as an expected `sourceFallback`. Updated that literal to the new title. This is a data update to an existing expectation, not a weakened assertion.
- Gates after green: `precompile.test.ts` + `copy.test.ts` + `copy-overclaim-a8.test.ts` exit 0, 10 pass (`M10a-green2.log`). The first full web run after the fix (`M10a-webtest.log`, exit 1) showed the precompile expectation failure (fixed as above) and the M10b red test (expected).

## M10b: readability (A8-15), partial

- Done: `qv.receipt.standing.pin` (en.ts:334, `n()`).
  - Before: `Saved rules code (64 characters, using 0–9 and a–f)`
  - After: `Saved rules code: 64 characters, using 0–9 and a–f. For example, 3fa9c2d8…e41b07.`
  - The `3fa9c2d8…e41b07` value is an illustrative 14-character fragment, not a real code.
  - `packages/web/e2e/receipt-standing.ts:67` locates this field with `getByLabel(<old label>, { exact: true })`. Updated the locator to the new label. Without this the browser e2e breaks.
- Test: new `packages/web/test/readability-a8.test.ts` asserts `sensitivity === 'normal'` and `/for example|e\.g\./i` on the message.
- Red: `M10b-red.log` exit 1 (`The input did not match the regular expression /for example|e\.g\./i`).
- Green: `M10b-green.log` exit 0, 11 pass (covers copy, overclaim, readability, precompile).
- BLOCKED, not done: `qv.ballot.recoveryStorage` (en.ts:253). The audit lists it as a normal string, but it is `g(...)` (guarantee sensitivity). Per the brief's rule and OD-A8-5, I did not edit it and did not add a red test for it. It remains grade 8.5 (audit heuristic). Needs protocol-owner approval (OD-A8-5) or the owner must confirm it is not a guarantee.

## M11: high-contrast `--err` (A8-23)

- `packages/web/static/styles.css` line 5, `:root[data-contrast]` block: added `--err:#ff6b6b`. Before: block had no `--err`, so the base `#9b1c1c` applied (2.58:1 on `#000`). After: 7.57:1.
- Red test: new `packages/web/test/contrast-a8.test.ts` (1 test). It parses the data-contrast block and requires `--err` to be defined with at least 3:1 against `--bg`. Red: `M11-red.log` exit 1, `--err must be a hex colour in this block`.
- Contrast script: the audit script `docs/engineering/a8/contrast.mjs` was run on this branch's `styles.css` (not copied into the branch).
  - Before: `M11-contrast-red.txt` (sha256 `ac6fde1e…`, identical to the audit's recorded `contrast-v2.txt` hash), `summary: scenarios=7 pairs_checked=49 failures=1 skipped=0 unmodelled=0`.
  - After: `M11-contrast-green.txt`, `summary: scenarios=7 pairs_checked=49 failures=0 skipped=0 unmodelled=0`. The `--err` on `--bg #000` pair reads `PASS ... = 7.57:1 (min 3:1)`.
  - Note: the script exits 0 even when it reports a FAIL, so the check is the output text, not the exit code.
- Green: `M11-green.log` exit 0, 1 pass.

## Gates

Exit codes. Heavy commands run under `flock -w 7200 heavy.lock`.

| Gate | Command | Result |
|---|---|---|
| Setup | `npm ci --no-audit --no-fund`; `npm run vendor:install` | EXIT=0 (`setup.log`; vendor install OK, 2 pinned packages, 132 verbatim files) |
| i18n | `npm run i18n:check -w @quietvote/web` | EXIT=0 at M5, M10a, M10b, M11 |
| typecheck | `npm run typecheck` | EXIT=0 at each mission |
| web tests | `npm test -w @quietvote/web` | Final: EXIT=0, 563 tests, 563 pass, 0 fail, 90.2 s. Baseline was 558; the 5 added tests are M5 (1), M10a (2), M10b (1), M11 (1). |
| browser e2e | `QV_CHROMIUM=/opt/pw-browsers/chromium QV_REQUIRE_BROWSER=1 npm run e2e -w @quietvote/web` | EXIT=0, 14 ok, 0 not ok (`final-e2e.log`) |
| a11y | `QV_CHROMIUM=... QV_REQUIRE_BROWSER=1 node packages/web/e2e/a11y.ts` | EXIT=0, 49/49 automated checks (`final-a11y.log`). Automated only; not a WCAG conformance claim. |
| receipt-standing e2e | `QV_CHROMIUM=... QV_REQUIRE_BROWSER=1 node packages/web/e2e/receipt-standing.ts` | EXIT=0 (run directly because its locator changed; `final-receipt-standing.log`) |
| trace | `npm run trace:check` | EXIT=0 (`final-trace.log`) |
| tools | `npm run tools:test` | EXIT=0, 176 pass, 0 fail (`final-tools.log`) |

Gate-run note: the M5 full web-test run (`M5-webtest.log`, exit 1) included the M10a red test file, which was already on disk. Its two failures were the expected M10a reds, not an M5 regression. The full suite was re-run after M10a, M10b and M11 (final row above).

Gate logs are in `/tmp/claude-0/s/533104602673/scratchpad/evidence/A8-LANE-B/` (`final-gates.txt`, `M*-gates.txt`, `M*-webtest.log`). Hashes: `final-e2e.log` `1f524134750639484aaa7e60000167f17ed59f4c8edfbdb8b8d3628ef611e248`; `final-a11y.log` `a890337d0728aa5b1786f20d5ca614ed09eb4703179f2ce9af33b0e7d6c2e569`.

## Skipped and blocked

- `qv.ballot.recoveryStorage` (A8-15 part): guarantee string, see M10b. Blocked on OD-A8-5.
- A8-14 (`qv.receipt.proves`, `g()`) and A8-22 (`g1-g3`, `g()`): not touched. OD-A8-5.
- `i18n:check` gate: passes. The hash gate in `locales-core.ts` applies only to `guarantee` keys (`GUARANTEE_KEYS`). None of the changed keys is a guarantee key, so no review record is invalidated. No other locale file was edited.

## Residual risks and findings for the owner

1. Other locales still carry the old wording for changed keys. `catalogs/{es,fr,de,pt-BR,ar}.ts` translate `qv.how.s2`, `qv.ballot.reviewPrivate` and `qv.err.E-VOT-DUP.body` with the old claims, for example de `Er wurde bereits gezählt`, es `Ya se contó`, fr `Il a déjà été compté`. These locales are not offered (`review` maps are empty), so no voter sees them today. They must be re-translated before any locale is offered.
2. Overclaim left in place (not a mission key): `qv.home.intro` (en.ts:98) "Vote in secret with your group. Everyone can check that the count is right." Same claim as the changed `qv.how.s3`. Needs a decision whether to extend M10a.
3. Spec drift: `docs/10-user-experience.md:236` still has the old reviewPrivate wording. I did not change the spec document.
4. `qv.receipt.standing.pin` label change affects `getByLabel` consumers; only `e2e/receipt-standing.ts` was found by grep. The pseudo-locale visual check was not re-run.
5. Copy changes need native/translation review and screen-reader verification. Neither was done. Automated a11y (49 checks) is not AT testing.
6. Contrast: the audit script was run on the branch's CSS. Only the `data-contrast` pair was changed; no other token changed.
7. Not done: A8-16, A8-18 and the other Lane A items (`app.ts`), which are outside this lane.
