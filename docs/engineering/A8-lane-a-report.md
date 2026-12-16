# A8 lane A report: UX/accessibility on `packages/web/src/ui/app.ts`

Task: A8-LANE-A. Base: `891092bf3f4d3443f6e97ef4cdfe022d3211876c` (PR #71 head). Branch `qv/a8-lane-a`, not pushed.
Source of missions: `docs/engineering/A8-ux-audit.md` section 5 (audit in `/tmp/claude-0/s/533104602673/scratchpad/wt/a8-ux-audit`).
Evidence (outside repo): `/tmp/claude-0/s/533104602673/scratchpad/evidence/A8-LANE-A/` (logs, `SHA256SUMS.txt`).
Synthetic elections only (`FakeBoard`, sim seeds). No real data.

## Summary

| Mission | Findings | Status | RED commit | GREEN commit(s) |
|---|---|---|---|---|
| M4 join-field error association | A8-07, A8-08 | DONE | `f7e7b55` | `26328ef` |
| M1 over-selection inline error, linked limit | A8-01, A8-02 (part) | PARTIAL: counter politeness blocked | `d17c10e` | `2caee19` (test scope), `0cd0367` |
| M9 audit result announcement | A8-10 | BLOCKED, reverted | `2d6eeb9` | reverted by `9f90c46`; patch kept in evidence |
| M8 loading status and slow text | A8-11 | DONE (polite region, not role) | `454a56e` | `b2bc31e` (test scope), `bfb4b0c` |
| M3 per-contest Change, review heading focus | A8-06, A8-09 | DONE | `752c641` | `990a419` (test fix), `89ff378`, `607dce6` (reflow fix) |
| M6 closing minute + Election ID reminder | A8-05 (REQ-094) | DONE | `bb2d746` (closing), `95bd6af` (reminder) | `7b401f7` (closing), `d9041ad` (reminder) |
| M2 sealed-state focus | A8-03 | SKIPPED: blocked on OD-A8-4 | none | none |
| M7 public-post default | A8-04 | SKIPPED: blocked on OD-A8-1 | none | none |

Lane branch at HEAD `d9041ad`: `npm test -w @quietvote/web` 565/565, typecheck exit 0, e2e and both a11y journeys exit 0.

## Commits (in order, `891092b..HEAD`)

```
f7e7b55 test(web): red join-field error association (A8-07)
26328ef fix(web): show join-address error next to the field (A8-07, A8-08)
d17c10e test(web): red over-selection inline error and counter (A8-01, A8-02)
2caee19 test(web): scope A8-02 counter assertion to the single polite region
0cd0367 fix(web): inline over-selection refusal and linked selection limit (A8-01, A8-02)
2d6eeb9 test(web): red audit result announcement (A8-10)
9f90c46 Revert "test(web): red audit result announcement (A8-10)"
454a56e test(web): red loading status and slow text (A8-11)
b2bc31e test(web): announce loading state via the shared polite region (A8-11)
bfb4b0c fix(web): announce loading and show the slow-connection text (A8-11)
752c641 test(web): red per-contest Change controls and review heading focus (A8-06, A8-09)
990a419 test(web): compare Change names without bidi isolates; fix board expectation (A8-06)
89ff378 fix(web): per-contest Change controls and review heading focus (A8-06, A8-09)
607dce6 fix(web): keep review table within 320 CSS px (A8-06)
bb2d746 test(web): red final-minute closing announcement (A8-05, QV-13-REQ-094)
7b401f7 fix(web): announce the final minute of voting (A8-05, QV-13-REQ-094)
95bd6af test(web): red Election ID reminder at the sealed step (A8-05)
d9041ad fix(web): show the Election ID reminder once at the sealed step (A8-05)
```

`docs/engineering/A8-lane-a-report.md` is the commit after `d9041ad`.

## Per mission

### M4 join-field error association (A8-07, A8-08)

- Premise check: `app.ts:516` (`err` as `hint`), `app.ts:526-527` (`textContent` + `say`). Matched at this commit.
- Red assertions (`test/home-error-a8.test.ts`): a `p` with the `qv.home.badLink` text exists; it has an `id`; `input[aria-invalid]="true"`; the input's `aria-describedby` contains that id; `live-urgent` holds the text; focus does not move (`dom.focused` unchanged).
- Red observed: `AssertionError`, the error paragraph has no id (first failing assertion).
- Green: error paragraph `class="error"` with an id, placed after the field; `aria-invalid` and `aria-describedby` set on the submit failure; all cleared at the start of each submit.
- Visual: `.error` adds the app's existing 6 px red left rule. Not checked on screen.

### M1 over-selection inline error and limit (A8-01, A8-02)

- Premise check: `app.ts:1005` counter `aria-live off`, `1011` overvote branch. Matched.
- Red (`test/ballot-selection-a8.test.ts`, contests: `Panel` k-of-n limit 3 with 4 options; `Board` k-of-n limit 2):
  - Fourth box is unchecked; a `p` inside the fieldset reads `You can choose up to 3. You've chosen 4.`; it has an id; the fieldset `aria-describedby` includes that id; `live-urgent` holds the text; counter reads `3 of 3 selected`; a valid uncheck clears the refusal.
  - The `Board` fieldset's `aria-describedby` resolves to text matching `Choose up to 2 options`.
- Green: refusal inside the contest, shown and announced; limit sentence linked from the fieldset (`aria-describedby`).
- Blocked, not done: the counter as `aria-live="polite"`. The audit's assertion (`2caee19` removed it) conflicts with two rules that already exist:
  - `QV-13-REQ-021` (docs/13:121): at most one polite and one assertive region per page.
  - `packages/web/test/audit3-ui.test.ts` B3-18: exactly one `role` status and one alert in `app.ts`, and no `aria-live` polite or assertive declaration. This test was run and passes; it was not weakened.
  - Owner decision needed: (a) keep counter `off`, announce counts through `#live-polite` (debounced), with B3-18 and REQ-021 kept; or (b) amend REQ-021/B3-18 to allow one counter region. The spec also says debounced (docs/13:86); no debounce was implemented.

### M9 audit result announcement (A8-10): BLOCKED, reverted

- Test (`test/audit-announce-a8.test.ts`, copy at `evidence/A8-LANE-A/M9-audit-announce-a8.test.ts.txt`): the passed-audit announcement is in `#live-polite` once, and the announcement text is at most 140 characters.
- Why the audit's assertion (full `qv.audit.ok` text in `#live-polite`) was not used: that text is 166 characters, and QV-13-REQ-021 caps messages at 140. The repo precedent is a separate short key (`qv.phish.announce`, B3-18). I followed it with two new `n()` keys: `qv.audit.announceOk` and `qv.audit.announceMismatch`.
- What blocked it: adding en.ts keys requires the five locale catalogs (`catalogs/{ar,de,es,fr,pt-BR}.ts`, `satisfies` typecheck, key parity test in `i18n-catalogs.test.ts`) and `COPY.md` regeneration (`copy.test.ts`). Those files are outside lane ownership, and the brief says to report rather than work around locale gates.
- Result: with the change in place, the test passed and typecheck and the copy/catalog gates failed for those reasons only. The M9 work is reverted (`9f90c46`) to keep the lane green.
- Preserved for the next agent:
  - `evidence/A8-LANE-A/M9-blocked-working-tree.diff` (sha256 in `SHA256SUMS.txt`): en.ts keys, `app.ts` announcement in the test-ballot handler, and a helper change where `until` also runs timers of 30 ms or less.
  - `evidence/A8-LANE-A/M9-audit-announce-a8.test.ts.txt`.
  - Next step: grant ownership of the 5 catalogs and `COPY.md` (draft translations, not reviewed, consistent with existing practice), re-apply the diff, then run the gates.

### M8 loading status and slow text (A8-11)

- Premise check: `app.ts:494` plain loading paragraph; `en.ts:63` `qv.shell.loadingSlow` unused. Matched.
- Red (`test/loading-a8.test.ts`): the audit asked for `role="status"`. This was changed (`b2bc31e`) because it adds a third live role in `app.ts`, which B3-18 forbids. The same rule as M1.
- Green: loading text goes to `#live-polite` via `say`. At 8000 ms (fake clock) the visible paragraph and `#live-polite` switch to `qv.shell.loadingSlow`. The timer is cleared on route change and on render.
- Not tested: real timing in a browser.

### M3 per-contest Change controls and review heading (A8-06, A8-09)

- Premise check: `app.ts:1022` caption-as-heading; `1073-1074` focus lookup; `en.ts:244` `qv.ballot.change` unused. Matched (line numbers shifted during edits).
- Red (`test/ballot-review-a8.test.ts`): focus on an `h2` "Review your choices" after Review; one button per contest with accessible name `Change choice for <title>`; activating one returns to selecting with the same checked boxes.
- Green:
  - Heading: `h2.step-heading` with an id, focused by the existing `draw()` lookup. The table is named from it (`aria-labelledby`), so the table keeps its name for the browser journey (`e2e/a11y-election.ts` locates the table by name).
  - Change control: one `button` per contest inside the choice cell, `aria-label` from `qv.ballot.change`, visible text `Change` (label-in-name satisfied). It calls the existing `ctl.edit()`. The generic Back button is kept.
- Test note: the translator wraps interpolated values in invisible bidi isolates (U+2068/U+2069). The test strips them before comparing names. This is not a weakening.
- Reflow: a third table column made the review table 323 px at 320 css px (`a11y-election` failed). The control moved into the choice cell (`607dce6`). This is the only run that failed in the lane; it is fixed.

### M6 closing minute and Election ID reminder (A8-05, QV-13-REQ-094)

- Closing: `scheduleClosingNotices` runs when the open ballot is shown. `#live-polite` at `voting_close - 60 s`, `#live-urgent` at `voting_close - 10 s`; cleared on route change. If the page opens inside the last minute, the message is announced at once. Test (`test/closing-announce-a8.test.ts`, fake clock via `startBeforeCloseMs`): 61 s before close neither region; 59 s polite; 9 s urgent.
- Reminder: `docs/10-user-experience.md:208` says an unconfirmed Election ID gets one reminder at V6. Implemented: `qv.ballot.unconfirmedReminder` on the sealed step when `settings.confirmed[manifestHashHex]` is not `true`; once per election per page session (in memory); a failed settings read shows nothing. Test: first sealed ballot shows it; a second sealed ballot in the same page session does not.
- Not persisted across reloads. "Once" in the spec may mean once per device; that needs device-settings storage and an owner call.
- Client clock is used for the timer. QV-13-REQ-093 says eligibility and countdown use board time; this is not done here.

## Gate table

Exit codes are from the lane logs in `evidence/A8-LANE-A/`. Under `flock` on `heavy.lock`, `NODE_OPTIONS=--max-old-space-size=3072`.

| Gate | After | Command | Exit | Result |
|---|---|---|---|---|
| setup | start | `npm ci --no-audit --no-fund && npm run vendor:install` | 0 | `vendor: install OK; 2 pinned packages, 132 verbatim files` (`00-setup.log`) |
| new tests | M4 | `node --test test/home-error-a8.test.ts test/home-origin-ui.test.ts` | 0 | 6/6 (new file 1, existing home-origin-ui 5) |
| typecheck | M4 | `npm run typecheck` | 0 | clean |
| web suite | M4 | `npm test -w @quietvote/web` | 0 | 559/559 |
| new tests | M1 | `node --test test/ballot-selection-a8.test.ts` | 0 | 2/2 |
| typecheck | M1 | `npm run typecheck` | 0 | clean |
| web suite | M1 | `npm test -w @quietvote/web` | 0 | 561/561 |
| e2e | M1 | `QV_CHROMIUM=/opt/pw-browsers/chromium QV_REQUIRE_BROWSER=1 npm run e2e -w @quietvote/web` | 0 | 14 ok |
| a11y | M1 | `node packages/web/e2e/a11y.ts` | 0 | 49/49 |
| a11y-election | M1 | `node packages/web/e2e/a11y-election.ts` | 0 | 6 ok |
| new tests | M9 | `node --test test/audit-announce-a8.test.ts` | 1 (red), then 0 | red on missing key, then pass; reverted |
| new tests | M8 | `node --test test/loading-a8.test.ts` | 1 (red), then 0 | red on role; then 0 after polite change |
| web suite | M8 | `npm test -w @quietvote/web` | 0 | 562/562 |
| new tests | M3 | `node --test test/ballot-review-a8.test.ts` | 1 (red), then 0 | red on h2; green after fix |
| typecheck | M3 | `npm run typecheck` | 0 | clean |
| web suite | M3 | `npm test -w @quietvote/web` | 0 | 563/563 |
| e2e | M3 | e2e | 0 | 14 ok |
| a11y | M3 | `node packages/web/e2e/a11y.ts` | 0 | 49/49 |
| a11y-election | M3 | `node packages/web/e2e/a11y-election.ts` | 1, then 0 | first run: 320 px overflow 323 (fixed in `607dce6`); final: 0, 6 ok |
| new tests | M6 | `node --test test/closing-announce-a8.test.ts` | 0 | 2/2 |
| typecheck | M6 | `npm run typecheck` | 0 | clean |
| web suite | M6 | `npm test -w @quietvote/web` (includes `i18n:check`) | 0 | 565/565 |
| e2e | M6 | e2e | 0 | 14 ok |
| a11y | M6 | `node packages/web/e2e/a11y.ts` | 0 | 49/49 |
| a11y-election | M6 | `node packages/web/e2e/a11y-election.ts` | 0 | 6 ok |
| trace | end | `npm run trace:check` | 0 | clean |
| tools | end | `npm run tools:test` | 0 | 176/176 |

Baseline before the lane: 558 web tests (A9 report). The lane adds 7 passing tests: 1 (M4), 2 (M1), 1 (M8), 1 (M3), 2 (M6).

## Files touched

- `packages/web/src/ui/app.ts` (all missions)
- `packages/web/test/home-error-a8.test.ts` (new), `ballot-selection-a8.test.ts` (new), `loading-a8.test.ts` (new), `ballot-review-a8.test.ts` (new), `closing-announce-a8.test.ts` (new), `audit-announce-a8.test.ts` (reverted)
- Test helpers, not named in the missions (deviation, needed for the DOM tests): `packages/web/test/helpers/a8-dom.ts` (deterministic DOM/task/fetch adapter) and `packages/web/test/helpers/a8-ballot.ts` (real `startApp` booted to an unlocked vote view against `FakeBoard`, optional fake clock).
- No en.ts change is committed (the M9 change was reverted). No guarantee string (`g()`) was touched. No styles.css change. No existing test was weakened; one of my own RED assertions (M1 counter politeness, M8 role) was rewritten before GREEN, and each rewrite is its own commit.

## Items skipped and why

- M2 (A8-03, sealed-state focus): blocked on OD-A8-4. Not implemented, no default chosen.
- M7 (A8-04, public-post default): blocked on OD-A8-1. Not implemented, no default chosen.
- M9 (A8-10): blocked by locale and copy ownership (see above). Patch kept.
- Counter politeness and debounce (A8-02 second half): blocked by QV-13-REQ-021 and B3-18 (owner decision).
- Not in the mission list, not attempted: A8-12 to A8-23 other than those named above.

## Residual risks

- Reminder is per page session only; the spec's "once" may mean per device.
- Closing notices use the client clock, not board time (QV-13-REQ-093).
- Counter announcements have no debounce, and the counter remains silent to screen readers.
- Visual check of `.error` on the join field and the review Change button not done.
- Test helper files are new in `test/helpers/` (not in the mission owned list); they are test-only.
- Browser checks are automated heuristics only (`a11y.ts` says not a WCAG conformance claim).

## Not verified (needs browser or screen reader)

- Screen reader pass (NVDA + Firefox, VoiceOver + Safari, TalkBack + Chrome): join error, review heading focus, Change control names, loading announcement, closing announcements, reminder text.
- Keyboard walk: focus after review and after Change.
- Real timing: the 8 s loading message and the 60 s and 10 s closing announcements with a real clock.
- Forced colours and high contrast for the new `.error` join message and the review table.
- 200% zoom and text-spacing overrides (A8-20), 320 px reflow beyond the existing journey.

## Next action

- Owner: decide counter politeness (a new decision, not in the audit's OD list, against REQ-021 and B3-18); decide OD-A8-4 and OD-A8-1 (M2, M7); grant catalog and COPY.md ownership for M9, then re-apply `evidence/A8-LANE-A/M9-blocked-working-tree.diff`.
- Independent reviewer: review the 18 commits above; run the browser checks in the list above on a real screen reader.
