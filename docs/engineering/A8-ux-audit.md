# A8 application UX and accessibility audit (voter ballot journey, static)

Status: static audit, no build, no browser, no npm install. Base commit `891092bf3f4d3443f6e97ef4cdfe022d3211876c` (PR #71 head). Audit date 2026-12-16.
Scope: `packages/web/src` (ui/app.ts, flow/ballot-machine.ts, i18n/en.ts, ui/dom.ts), `packages/web/static/styles.css`, `docs/10-user-experience.md`, `docs/13-accessibility-localization.md`.
Licence: unresolved (see brief). Code excerpts below are short quotes for audit reference only; no file was copied.
Evidence: `/tmp/claude-0/s/533104602673/scratchpad/evidence/A8-UX-AUDIT/` (contrast.txt sha256 `3c5aa1105c8280ce4a64e5c267c5e0c873428dc132065ae8e09ff998d35642a2`, readability.txt sha256 `b664f89f5ea32ba22be12cbe15eb8958708b48fb1b564eab1bc04aab107db087`).

Line references: `app.ts` = `packages/web/src/ui/app.ts`; `en.ts` = `packages/web/src/i18n/en.ts`; `ballot-machine.ts` = `packages/web/src/flow/ballot-machine.ts`; `styles.css` = `packages/web/static/styles.css`.

## 1. Summary

- The core choice controls are sound: native `fieldset`/`legend`, native radio (plurality) and checkbox (approval, k-of-n), no default selection, identical `.choice` targets at 48 px, correction keeps selections, undervote copy is neutral.
- Largest risks: (1) over-selection and join-address errors are announced but not shown inline or linked to their control; (2) focus moves onto "Send my vote" right after sealing; (3) review has only a generic "Back", no per-contest Change links; (4) a copy line says "It was already counted" in a duplicate-ballot state with no tally evidence; (5) spec'd closing-minute and loading-slow messages are catalogued but never rendered.
- Theme and contrast: all computed text ratios pass AA in light, dark and high-contrast token sets (contrast.txt). The tokens in `styles.css` are valid CSS; no selector bug was found (an initial reading suspected `::root`, verified false via `od -c`).
- No blocker found by static reading. Several items need a browser (reflow, 200% text, forced colours, screen reader); see section 5.

## 2. Findings

Severity: blocker = voter cannot complete or is misled about outcome; major = WCAG/APG/GOV.UK or spec failure with real user harm; minor = quality or plain-language issue.

| ID | severity | where | criterion (ref) | evidence quote | fix | failing-test sketch |
|---|---|---|---|---|---|---|
| A8-01 | major | app.ts:1011 (overvote); en.ts:509 | WCAG 3.3.1 Error Identification (A) [NOT FETCHED this run, https://www.w3.org/WAI/WCAG22/Understanding/error-identification.html]; 4.1.3 Status Messages (AA), fetched 2026-12-16 https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html (Updated 04 Oct 2026); QV-10 approval/k-of-n spec (docs/10-user-experience.md:232) requires "inline error `E-VOT-OVERVOTE` plus keeping state" | `if (cur.size >= max) { el.checked = false; say.say(t('qv.err.E-VOT-OVERVOTE.body', ...), true); return; }` — error is only announced; no visible text is rendered | Render an inline error `<p class="error">` inside the fieldset, referenced by `aria-describedby` on the group; keep the refused box unchecked and keep the announcement | Unit (jsdom or Playwright-free DOM test in packages/web/test): check 4 of 3 options; assert `fieldset.querySelector('.error')?.textContent` contains `You can choose up to 3`; assert 4th `checkbox.checked === false`; assert `fieldset.getAttribute('aria-describedby')` resolves to an element whose text is that message |
| A8-02 | major | app.ts:1005 (counter `aria-live="off"`); app.ts:1007 (limit text is outside legend) | WCAG 4.1.3 (AA); C-CHOICE spec: docs/13-accessibility-localization.md:86 ("counter via polite live region ... debounced"; "group instructions (limit) in legend description"); WCAG 1.3.1 | `const counter = h('p', { class: 'hint', 'aria-live': 'off' });` | Counter `aria-live="polite"`, debounced; move limit sentence into the legend or link it with `aria-describedby` | DOM test: counter element has `aria-live="polite"`; legend text (or describedby target) includes `Choose up to 2 options` for a k=2 contest |
| A8-03 | major | app.ts:1041 | WCAG 2.4.3 Focus Order (A) [NOT FETCHED this run, https://www.w3.org/WAI/WCAG22/Understanding/focus-order.html]; error prevention for irreversible actions, NN/g heuristic 5 [NOT FETCHED this run, https://www.nngroup.com/articles/ten-usability-heuristics/]. Ballot cast is irreversible (en.ts:257 "Send it now.") | `queueMicrotask(() => { ... (castB as HTMLElement).focus(); });` moves focus to "Send my vote" (irreversible) as soon as the code renders | Focus the sealed heading (new `h2.step-heading` "Your ballot is sealed.") instead; leave Send reachable by Tab | DOM test: after entering `sealed`, `document.activeElement.textContent` equals `qv.ballot.sealed` text, and `document.activeElement.id !== 'cast-btn'` |
| A8-04 | major (OWNER DECISION) | app.ts:1038 (`checked: true`); en.ts:295; en.ts:274 | Brief check (a) "no default pre-selection"; QV-ADR-020 referenced in en.ts:274/275 (owner-gated; do not decide here) | `h('label', {}, h('input', { type: 'checkbox', id: 'post-chk', checked: true }), ' ', t('qv.audit.postOpt'))` — public posting pre-selected; en.ts:295 comment says "(default on)" | Owner decides default. Until decided, the audit recommends default unchecked with the consequence stated beside the box | Owner decision record needed. Test once decided: `document.getElementById('post-chk').checked === <owner value>` |
| A8-05 | major | en.ts:270 (`qv.ballot.closingSoon`), en.ts:260 (`qv.ballot.unconfirmedReminder`), en.ts:63 (`qv.shell.loadingSlow`); no caller in packages/web/src (grep, 2026-12-16) | QV-13-REQ-094 (docs/13-accessibility-localization.md:275): final minute must show "Closing in less than 1 minute — submit now or it won't count" as polite announcement; QV-13 loading (en.ts:63 "Shown after 8 seconds") | defined in catalog only; grep `closingSoon|unconfirmedReminder|loadingSlow` returns only catalog files | Wire each to its trigger: closing timer (fake clock), Election ID reminder once at V6, 8 s slow-loading text. Keep text as catalogued | Fake-clock test: at `closes_at - 59 s` the `#live-polite` text equals the closingSoon string; at `closes_at - 9 s` the same text is in `#live-urgent` (assertive only at <=10 s per docs/13:275); at `closes_at - 61 s` neither region contains it |
| A8-06 | major | app.ts:1022-1026 (review); en.ts:244 (`qv.ballot.change`, unused); ballot-machine.ts:70-71 (EDIT keeps selections, PASS) | GOV.UK check-answers, fetched 2026-12-16: "You should provide a 'Change' link next to each section ... 'Change' links contain hidden text" (https://design-system.service.gov.uk/patterns/check-answers/); WCAG 2.4.4 Link Purpose (A) [NOT FETCHED] | review has only `btn(t('qv.shell.back'), () => { ctl.edit(); draw(); })` | Per-contest "Change" control with visually hidden name `Change choice for {contest}` (key exists) that returns to `selecting` with the same selections | DOM test: review renders one control per contest whose accessible name equals `Change choice for <title>`; activating it yields `selecting` state where `input[name=<id>]` checked state equals prior selection |
| A8-07 | major | app.ts:516, 526-527 (join address error) | GOV.UK error-message, fetched 2026-12-16: "Show an error message next to the field ..." and the example associates message and input with `aria-describedby` (https://design-system.service.gov.uk/components/error-message/); WCAG 3.3.1 (A) [NOT FETCHED] | `const err = h('p', { class: 'hint' });` ... `err.textContent = t('qv.home.badLink'); say.say(...)` — no `aria-invalid`, no association, error styled as hint | Add error class, `id`, set `aria-invalid="true"` and `aria-describedby` on the input; clear both on valid input | DOM test: after invalid submit, `input.getAttribute('aria-invalid') === 'true'`, `input.getAttribute('aria-describedby')` contains `err.id`, `err.textContent === t('qv.home.badLink')` |
| A8-08 | minor | app.ts:294-306 (`errorBox`) | GOV.UK error-summary, fetched 2026-12-16: "move keyboard focus to the error summary" for form validation (https://design-system.service.gov.uk/components/error-summary/); WCAG 2.4.3 [NOT FETCHED] | errors go to `say.say` only; the error box `<div class="error">` is not focused | On form-level errors move focus to the error heading (`tabindex=-1`) | Test: after failing cast, `document.activeElement` is the error `h2` |
| A8-09 | minor | app.ts:1022 (review heading is a table caption), app.ts:1073-1074 (focus only queries `area`) | WCAG 2.4.3 (A) [NOT FETCHED]; WCAG 1.3.1 (A) [NOT FETCHED]; APG has no review pattern; docs/13 C-CHOICE "option order ... focus" | After "Review my choices", focus lands on page h1 "Your ballot", not on review content; `caption` is not a heading | Make `Review your choices` an `h2.step-heading`; focus it on entering `reviewing` | DOM test: after `ctl.review()`, `document.activeElement.textContent === 'Review your choices'` and its tagName is H2 |
| A8-10 | minor | app.ts:1046-1051 (audit result, matchQ radios); app.ts:1049 (`qv.audit.ok` / `qv.audit.mismatch`) | WCAG 4.1.3 (AA), fetched 2026-12-16 (status messages may be exposed without focus when programmatically determinable) | result text is plain `<p>`, no live region, no announcement | Announce result through existing polite/assertive `say` (once), not a new region (docs/13:121 allows one of each per page) | DOM test: after audit completes `#live-polite` or `#live-urgent` contains the `qv.audit.ok` or `qv.audit.mismatch` text |
| A8-11 | minor | app.ts:494 (`main.append(h('p', {}, t('qv.shell.loading')))`) | WCAG 4.1.3 (AA); en.ts:63 (slow-loading text, unused, see A8-05) | loading text is plain paragraph; no status role; no slow-path text | Use `role="status"` on the loading paragraph; add 8 s slow message | DOM test: loading paragraph has `role="status"`; with fake timer at 8000 ms `textContent` includes `qv.shell.loadingSlow` text |
| A8-12 | minor | en.ts:97 ("Private votes that anyone can check"), en.ts:98, en.ts:218-219 ("Your vote is locked, so nobody can read it."; "Everyone can check that the count is right.") | Brief check (b): copy must not imply verified/counted before evidence exists; docs/13 has no equivalent, so this is a copy-accuracy rule | home and explainer assert checkability before any verifier run | Soften to "Anyone can check the count with the verifier" or a truthful equivalent; owner to review wording | copy test: `en.ts` home and how strings must not match /nobody can read|everyone can check/i |
| A8-13 | major | en.ts:517 (`qv.err.E-VOT-DUP.body`), en.ts:309 | Brief check (b) "submitted/accepted copy NEVER implies counted/verified"; receipt standing rule in en.ts:329 requires snapshot qualification for "counted" | `It was already counted. Show your receipt to check it.` | `It was already recorded. Show your receipt to check whether it is counted.` (or snapshot-qualified text) | copy-rules test: `en.ts['qv.err.E-VOT-DUP.body'].message` must not match `/\bcounted\b/` unless the string contains `check` or `snapshot` |
| A8-14 | minor | en.ts:299 (`qv.receipt.proves`) | Brief check (f); GOV.UK plain language (no separate URL fetched) | Grade approx 10.7, 27 words in one sentence; "public log" (readability.txt) | Split into two sentences; replace "public log" with "public record" (already used elsewhere) | readability test: every sentence in the string <= 20 words, FK approx <= 8 |
| A8-15 | minor | en.ts:334-337 (standing.pin, pinHint, incomplete); en.ts:283 (`qv.audit.check.proofs`); en.ts:253 (`qv.ballot.recoveryStorage`, approx 8.5 grade) | Brief check (f): no crypto jargon required to vote. Core vote path (en.ts:221-224, 232-259) grades approx 3-6 (readability.txt) so PASS; optional verification copy is jargon-heavy | "Saved rules code (64 characters, using 0–9 and a–f)" | Keep optional; rewrite with examples and "from your organizer" wording | readability test: `qv.receipt.standing.pin` FK approx <= 8 and contains an example |
| A8-16 | minor | app.ts:1002-1019 (radio plurality); en.ts:236 (`qv.ballot.blank`, unused) | GOV.UK radios, fetched 2026-12-16: "Users cannot go back to having no option selected once they have selected one ... include a 'None of the above' ... where those answers are valid" (https://design-system.service.gov.uk/components/radios/) | No way to clear a radio; no abstain option rendered in UI | Render a neutral "Abstain / blank" option only when the manifest provides one; keep rules text (en.ts:237) | DOM test: plurality contest with manifest blank option renders an extra radio labelled `Abstain / blank` |
| A8-17 | minor | app.ts:1024 (undervote hint); en.ts:239 | Brief check (d) neutral undervote | PASS: `You've selected fewer than the maximum. That is allowed.` | none | none (keep) |
| A8-18 | minor | app.ts:840 (recovery text field nested inside key-mode radio fieldset); app.ts:838-841 | GOV.UK radios and fieldset rules; WCAG 1.3.1 [NOT FETCHED] | label `Restore from recovery code` appears twice (radio label and field label) | Move the recovery field after the fieldset, linked by `aria-controls` from the radio | DOM test: text field is not a descendant of the `fieldset` element |
| A8-19 | minor (UNKNOWN) | app.ts:1022-1025 (review table, no scroll wrapper); styles.css:25 | WCAG 1.4.10 Reflow (AA) https://www.w3.org/WAI/WCAG22/Understanding/reflow.html [NOT FETCHED]; docs/13:133 | table is `inline-size:100%` with no overflow container | Browser check at 320 px (see section 5) | Playwright at 320 px: `document.documentElement.scrollWidth <= 320` on review |
| A8-20 | minor (UNKNOWN) | styles.css:6 (`font:1.125rem/1.6`), styles.css:14 (`.btn` min-block-size 48px) | WCAG 1.4.12 Text Spacing (AA) https://www.w3.org/WAI/WCAG22/Understanding/text-spacing.html [NOT FETCHED] | fixed heights are minimums only (`min-block-size`), so spacing overrides should not clip | Browser check with text-spacing bookmarklet | Playwright: apply spacing overrides, assert no `.btn` text overflow (`scrollHeight <= clientHeight`) |

### Checked items (mandatory checks a-g)

Status: PASS / FAIL / UNKNOWN with evidence. 34 items.

| # | check | result | evidence |
|---|---|---|---|
| C01 | a: choice controls share class, size, order (manifest order) | PASS | app.ts:1014 `h('label', { class: 'choice' }, inp, ' ', o.label)`; styles.css:23 `.choice{...min-block-size:48px...}` |
| C02 | a: order is randomised or neutral | UNKNOWN | order taken from manifest (app.ts:1008); randomisation is server-side (docs/10 O3); needs manifest check |
| C03 | a: no default pre-selection on ballot choices | PASS | ballot-machine.ts:48 `selections: {}`; app.ts:1009 `checked: (sel[c.id] ?? []).includes(o.id)` |
| C04 | a: no default-on option that makes a public action | FAIL | app.ts:1038 `checked: true` (A8-04) |
| C05 | a: no colour-only meaning | PASS | every ballot state has a text heading or paragraph (app.ts:994-1072); receipt standing colour (styles.css:43-44) is secondary to heading text (receipt-standing.ts:9) |
| C06 | b: receipt/accepted copy does not claim counted | PASS | en.ts:298 "Your vote was recorded."; en.ts:299 "received and recorded in the public log" (not counted); en.ts:300 "cannot be used to prove" |
| C07 | b: duplicate/error copy does not claim counted | FAIL | en.ts:517 "It was already counted." (A8-13) |
| C08 | b: tally counts on verify page tied to verified evidence | UNKNOWN | en.ts:372 `{cast} ballots cast, {counted} counted`; needs verifier run with real snapshot |
| C09 | b: self-check labels not shown as cryptographic proof | PARTIAL | en.ts:285 `These checks run in the same software that sealed your ballot.` (honest); en.ts:283 "The proofs on the ballot are valid" rendered as PASS badge (app.ts:1045) |
| C10 | c: radio for single choice, checkbox for multi | PASS | app.ts:1003 `multi = c.method === 'approval' || c.method === 'k-of-n'`; app.ts:1009 `type: multi ? 'checkbox' : 'radio'` |
| C11 | c: fieldset/legend grouping | PASS | app.ts:1007 `h('fieldset', {}, h('legend', {}, c.title), ...)` |
| C12 | c: accessible names on controls | PASS | label wraps input (app.ts:1014); key-mode radios inside fieldset (app.ts:838-841) |
| C13 | c: focus management on route change | PARTIAL | app.ts:1073-1074 focuses `.step-heading` in `area` only; reviewing has none (A8-09); app.ts:410-420 render focuses main heading |
| C14 | c: error summary / inline error for multi-selection | FAIL | app.ts:1011 (A8-01) |
| C15 | c: live region for selection count | FAIL | app.ts:1005 `'aria-live': 'off'` (A8-02) |
| C16 | c: error association on text input | FAIL | app.ts:516, 526-527 (A8-07) |
| C17 | d: review allows correction without losing selections | PASS | app.ts:1026 `ctl.edit()`; ballot-machine.ts:70-71 EDIT keeps `selections` |
| C18 | d: per-contest change links | FAIL | app.ts:1026 only generic Back; en.ts:244 unused (A8-06) |
| C19 | d: undervote and overvote copy neutral | PASS | en.ts:239 "That is allowed."; en.ts:509 "You can choose up to {k}. You've chosen {x}." |
| C20 | d: review heading and focus | FAIL | app.ts:1022 caption, no heading (A8-09) |
| C21 | e: target size >= 24 CSS px | PASS | styles.css:14 `.btn{min-block-size:48px}`; styles.css:23 `.choice{min-block-size:48px}`; styles.css:21 `.row.equal>div>.btn` min 4.5em; docs/13:51 (44 px internal target) |
| C22 | e: focus visible | PASS | styles.css:12 `:focus-visible{outline:3px solid var(--focus)...}`; focus ratio 5.02:1 light (contrast.txt) |
| C23 | e: contrast token ratios (light, dark, high contrast) | PASS | contrast.txt: body 15.97:1 light, 16.27:1 dark; border 3.06:1 light (min 3:1); all text pairs >= 4.5:1 |
| C24 | e: reflow at 320 px | UNKNOWN | needs browser (A8-19) |
| C25 | e: reduced motion | PASS | styles.css:27 only `progress{transition}` inside `prefers-reduced-motion:no-preference` |
| C26 | e: text scaling 200% | UNKNOWN | needs browser (A8-20) |
| C27 | f: core vote path readability | PASS | readability.txt: en.ts:232-259 keys mostly grade 3-6 |
| C28 | f: receipt copy readability | FAIL (minor) | readability.txt: en.ts:299 grade approx 10.7 (A8-14) |
| C29 | g: loading state | PARTIAL | app.ts:494 plain text, no role (A8-11); slow text unused (A8-05) |
| C30 | g: error state | PASS | app.ts:294-306 errorBox with assertive `say` (app.ts:299); dom.ts:33-40 announcer clears then sets text |
| C31 | g: empty state | PASS | en.ts:325 "No receipts are saved on this device." used at app.ts:1194; en.ts:390 `qv.results.notYet` used at app.ts:1205 |
| C32 | closing-minute announcement (REQ-094) | FAIL | en.ts:270 defined, no caller (A8-05) |
| C33 | clear-device confirmation | PASS | app.ts:168-186 modal `dialog.showModal()`, Cancel listed first, Escape cancels (app.ts:179 `cancel` listener) |
| C34 | sealed-state focus does not land on irreversible control | FAIL | app.ts:1041 (A8-03) |

Totals (recounted from the table above): 34 checked; PASS 17, FAIL 10 (C04, C07, C14, C15, C16, C18, C20, C28, C32, C34), PARTIAL 3 (C09, C13, C29), UNKNOWN 4 (C02, C08, C24, C26).

## 3. Standards cross-check (primary sources)

Fetched 2026-12-16 unless marked:
- WCAG 2.5.8 Target Size (Minimum), AA: https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html (page "Updated 16 November 2026"). 24x24 CSS px minimum with spacing exception.
- WCAG 2.4.11 Focus Not Obscured (Minimum), AA: https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html (page "Updated 15 June 2026"). No sticky UI in styles.css, so PASS by static reading.
- WCAG 4.1.3 Status Messages, AA: https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html (page "Updated 04 October 2026").
- GOV.UK Design System, error summary: https://design-system.service.gov.uk/components/error-summary/ (no explicit date; latest change log Jun 2026 refers to a CSS fix).
- GOV.UK Design System, error message: https://design-system.service.gov.uk/components/error-message/ (no explicit date; latest entry Jan 2024).
- GOV.UK Design System, radios: https://design-system.service.gov.uk/components/radios/ (clearing a radio; use checkboxes for multi-select).
- GOV.UK Design System, check answers: https://design-system.service.gov.uk/patterns/check-answers/ (Change links with hidden text).
- WAI-ARIA APG, radio group: https://www.w3.org/WAI/ARIA/apg/patterns/radio/ (Tab into group; arrow keys move checked state; space checks only unchecked radio).
- Center for Civic Design, Designing Usable Ballots (Field Guide Vol. 1): https://civicdesign.org/fieldguides/designing-usable-ballots/ (plain language No. 06; contest header prominence No. 10; © 2025 footer, no guide date). Anywhere Ballot principles page not retrieved in this run.
- NOT FETCHED this run (cited from knowledge, must be fetched before publishing): WCAG 3.3.1, 2.4.3, 2.4.4, 1.3.1, 1.4.10, 1.4.12 pages; APG checkbox, dialog, alert patterns; NN/g ten heuristics (https://www.nngroup.com/articles/ten-usability-heuristics/). These are marked [NOT FETCHED] inline.

Material 3 / Apple HIG / Fluent 2 were not consulted; brief limited them to button hierarchy and selection controls, and the findings above do not depend on them.

## 4. Owner decisions (not decided here)

OD-A8-1 (A8-04): default state of "Post the test ballot to the public record" (app.ts:1038). Protocol-adjacent (QV-ADR-020). Options: default off with explicit consequence; default on as currently shipped. Record owner choice before implementation.
OD-A8-2 (A8-13 / A8-12): whether the copy "counted" may ever appear before a verifier run. Copy-only, but it touches the verified-tally claim. Owner sign-off on final wording.
OD-A8-3 (A8-05): whether the closing-minute announcement and Election ID reminder are required for this release or deferred. Spec says required (docs/13:275); catalog exists.

## 5. Micro-missions (top 10, by user impact, test first)

Note for all missions: changing any key in `en.ts` invalidates translation review hashes (en.ts:2, locales.ts hash check). Owned files should include the catalogs only if a key's text changes, and each change needs re-review. Use `packages/web/test/` for new tests. Heavy commands wrapped in `flock` per brief.

1. M1 over-selection and group description (A8-01, A8-02). Owned: `packages/web/src/ui/app.ts`, `packages/web/test/ballot-selection-a8.test.ts` (new). Red test: the A8-01 and A8-02 assertions above.
2. M2 sealed focus (A8-03). Owned: `packages/web/src/ui/app.ts`, `packages/web/test/ballot-focus-a8.test.ts` (new). Red: `activeElement.id !== 'cast-btn'` after seal.
3. M3 per-contest Change and review heading (A8-06, A8-09). Owned: `packages/web/src/ui/app.ts`, `packages/web/test/ballot-review-a8.test.ts` (new), `packages/web/src/i18n/en.ts` only if text changes. Red: Change name and focus assertions.
4. M4 join field error association (A8-07, A8-08). Owned: `packages/web/src/ui/app.ts`, `packages/web/test/home-error-a8.test.ts` (new). Red: aria-invalid and describedby assertions.
5. M5 duplicate-ballot copy (A8-13). Owned: `packages/web/src/i18n/en.ts`, `packages/web/test/copy.test.ts` (existing, add one assertion; do not weaken). Red: `/\bcounted\b/` assertion. Owner sign-off on wording (OD-A8-2).
6. M6 closing-minute and reminders (A8-05). Owned: `packages/web/src/ui/app.ts`, `packages/web/test/closing-announce-a8.test.ts` (new). Red: fake-clock assertions. Requires OD-A8-3 first.
7. M7 public-post default (A8-04). Owned: `packages/web/src/ui/app.ts`, `packages/web/test/audit-default-a8.test.ts` (new). BLOCKED on OD-A8-1; do not implement a default without owner decision.
8. M8 loading status and slow text (A8-11). Owned: `packages/web/src/ui/app.ts`, `packages/web/test/loading-a8.test.ts` (new). Red: role=status and 8000 ms fake-timer assertion.
9. M9 audit and result announcements (A8-10). Owned: `packages/web/src/ui/app.ts`, `packages/web/test/audit-announce-a8.test.ts` (new). Red: `#live-polite` contains result text.
10. M10 plain-language and overclaim copy (A8-12, A8-14, A8-15). Owned: `packages/web/src/i18n/en.ts`, `packages/web/test/readability-a8.test.ts` (new; may reuse the logic of docs/engineering/a8/readability.mjs, which must not be imported from `packages/**` without review). Red: sentence-length and overclaim regexes.

Lower-priority, not in top 10: A8-16 (blank option), A8-18 (recovery field placement).

## 6. Dynamic checks for the browser-qualification agent

These cannot be decided statically. Run with the real build, not this audit.
1. Reflow at 320 CSS px (WCAG 1.4.10; docs/13:65 requires 320 px and 400% zoom): review table (app.ts:1022) and receipt standing panels.
2. Text spacing overrides and 200% zoom (WCAG 1.4.12): `.btn`, `.choice`, `.field input`.
3. Forced colours (`forced-colors:active`, styles.css:40): focus ring, `.btn` borders, `.qv-standing` left-border state signal.
4. Screen-reader pass (NVDA+Firefox, VoiceOver+Safari, TalkBack+Chrome per docs/13 C-CHOICE): over-selection, sealed announcement, undervote, audit result.
5. Keyboard-only walk: join, choose, review, seal, cast; check focus order after each redraw (A8-03, A8-09).
6. Dialog focus return after clear-device (app.ts:168-200): focus must return to the trigger or to the cleared heading.
7. Verify-page counts (en.ts:372) against a real snapshot for claim (b).
8. Manifest option order (C02) across three contests with different option counts.

## 7. What was run

- `node docs/engineering/a8/contrast.mjs packages/web/static/styles.css` (run from worktree root), exit 0, output in evidence/A8-UX-AUDIT/contrast.txt.
- `node docs/engineering/a8/readability.mjs packages/web/src/i18n/en.ts`, exit 0, output in evidence/A8-UX-AUDIT/readability.txt (heuristic syllable count, about +/-1.5 grade).
- Static greps and reads listed inline. No build, test or install was run, per the brief.
