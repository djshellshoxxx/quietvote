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

- SUPERSEDED in round 2 (see below): the example was moved out of the label into `qv.receipt.standing.pinHint`; the label is back to its original text.
- Round-1 change (historical): `qv.receipt.standing.pin` (en.ts:334, `n()`).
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

## Round 2 (reviewer verdict APPROVE-WITH-FIXES)

Commits (red then green per fix). Subjects of three commits are over 72 characters; left unrewritten per coordinator instruction.

| Fix | Red commit | Green commit | Notes |
|---|---|---|---|
| MAJOR-1 pin example printed as label prefix | `5de1430` (62 chars) | `da97548` (65) | Label restored to `Saved rules code (64 characters, using 0–9 and a–f)`; example moved into `qv.receipt.standing.pinHint` (`n()`, `app.ts:1192` links it with `aria-describedby`, `app.ts:220`). `receipt-standing.ts:21` now prints `label: hash` with no `.: `. |
| MAJOR-2 "free software" implies a licence | `eea3236` (76 chars, over) | `2205f54` (80 chars, over) | `qv.how.s3` is now "The published results can be checked with a verifier." Test asserts no `/free software/i` in each touched `n()` key and a `verifier` match on how.s3. |
| MAJOR-3 review choice lifetime | `abc2afc` (64) | `a82e0e3` (93, over) | `qv.ballot.reviewPrivate` is now "...are not kept in your receipt. They are held only while this page is open." |

### MAJOR-1 details
- Panel test: `packages/web/test/receipt-standing-panel-a8.test.ts` renders `receiptStandingPanel` for a counted result with a minimal fake `document`. Red: `sentence-end artifact before the hash` (text contained `...e41b07.: `). Green: `pass`.
- Readability test (`test/readability-a8.test.ts`) now asserts the pin label has no example and `pinHint` has one. Red then green.
- e2e (`e2e/receipt-standing.ts`): locator back to the short label; before filling, asserts the example string is not in the field's `placeholder` or `value`. The input is rendered by `app.ts`, which a unit test cannot reach, so this check lives in the browser step.
- Limit: the value/placeholder check has not been shown to fail on a planted value (no positive control was run).

### MAJOR-2 details
- Red: `qv.how.s3: The published results can be checked with free software.` (`copy-overclaim-a8.test.ts`, 1 fail).
- Green: `copy-overclaim-a8.test.ts` 6 pass with `copy.test.ts`. `COPY.md` regenerated.

### MAJOR-3 details: the A8-21 premise was wrong, and this is the real lifetime
- Premise of A8-21 (audit section 2, A8-21): that `qv.ballot.reviewPrivate` ("hidden ... from this device after you leave") contradicts `qv.storage.loss` ("Leaving does not guarantee erasure"). That contradiction does not hold for the choices. `qv.storage.loss` is about the page-session storage option: keys, receipts and pending ballots. The choices are not among them, because choices never reach storage.
- Evidence of where the choices live (grep of `packages/web/src`):
  - `flow/ballot-machine.ts:16-24`: `BallotState.selections` is an in-memory field of the state object.
  - `flow/ballot-controller.ts:297`: on auto-lock or page hide, `selections` are reset to `{}`.
  - No `localStorage` or `sessionStorage` use in `src`. Only one `indexedDB.open` (`key/storage.ts:162`).
  - IndexedDB stores: key blob (`keys`), receipts (`putReceipt`), pinned heads, settings, and the `PendingCast` marker (`key/storage.ts:7-13`, documented as "Public lookup data only: never ... choices"). None of them holds choices.
  - `history.replaceState(history.state, ...)` (`ui/app.ts:1524`) only carries URL state; it is not ballot state.
  - Worker: `worker/seal-worker.ts` and `worker/worker-sealer.ts` receive selections via `postMessage`. This is in-memory message passing, not persistence.
  - The public receipt JSON (`flow/receipt.ts:128`) has no choices.
- Evidence test: `packages/web/e2e/run.ts`, new helper `assertChoicesNotStored(page)`, called right after "Review my choices" renders in the existing vote step. It dumps `localStorage`, `sessionStorage` and every IndexedDB database and store, and fails if `"YES"` or `"P"` (the chosen labels) appears. Observed in the run: 1 IndexedDB database (`quietvote-v1`), 0 `localStorage` keys, 0 `sessionStorage` keys; the labels are absent. Log: `R2-MAJOR3-e2e.log` (exit 0).
- Limit: the label check uses JSON-quoted tokens `"YES"` and `"P"` and has not been shown to detect a planted value. The journey runs with a fixed fixture, so a label can match only by coincidence. The copy claim is limited to "only while this page is open". It does not claim deletion from memory, and it does not cover what the browser or OS keeps.
- Result: A8-21's original sentence was imprecise ("after you leave", "from this device") and its contradiction premise was wrong. The corrected sentence rests on the code and the e2e evidence above.

### Residual items found this round (not changed)
- `qv.vote.privacyNote` (en.ts:225): "Your choices stay secret. Everyone can see that you voted." Absolute secrecy claim, outside the mission keys. Not changed. Owner or next lane should review it.
- `qv.home.intro` (en.ts:98): unchanged, owner scope per coordinator.
- Commit subjects `a82e0e3` (93 chars), `2205f54` (80), `eea3236` (76) are over 72. Not rewritten per coordinator instruction.
- Other locales' catalogs still carry the old claims for changed keys (see round 1). Not touched.

### Round 2 gate table

Heavy commands under `flock -w 3600 heavy.lock`. Logs: `/tmp/claude-0/s/533104602673/scratchpad/evidence/A8-LANE-B/R2-*.log`.

| Gate | Result |
|---|---|
| `npm run i18n:check -w @quietvote/web` | EXIT 0 |
| `npm run typecheck` | First run EXIT 2 (unused `EN` import in my new panel test, `R2-typecheck.log`). Fixed in its own commit; re-run EXIT 0 (`R2-typecheck2.log`). |
| `npm test -w @quietvote/web` | EXIT 0, 565 tests, 565 pass, 0 fail (`R2-webtest.log`) |
| `QV_CHROMIUM=/opt/pw-browsers/chromium QV_REQUIRE_BROWSER=1 npm run e2e -w @quietvote/web` | EXIT 0, 14 ok, 0 FAIL (`R2-e2e.log`) |
| `node packages/web/e2e/a11y.ts` (with QV_CHROMIUM) | EXIT 0, 49/49 automated (`R2-a11y.log`) |
| `node packages/web/e2e/receipt-standing.ts` (with QV_CHROMIUM) | EXIT 0 (`R2-receipt-standing.log`) |
| `npm run trace:check` | EXIT 0 (`R2-trace.log`) |
| `npm run tools:test` | EXIT 0 (`R2-tools.log`) |
| `node scripts/lint-claims.mjs` | EXIT 0, 0 findings in 461 files, 45 rules (`R2-lint-claims.log`) |

