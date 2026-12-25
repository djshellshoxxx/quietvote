# @quietvote/web notes

Framework-free TypeScript SPA (QV-19). `npm run build -w @quietvote/web` -> `dist/` (hashed assets, SRI, CSP meta + `_headers`,
`asset-manifest.json`, offline `verifier.html`). `npm run e2e -w @quietvote/web` uses the pinned Playwright development dependency and supported shared loader against `test/helpers/fake-board.ts`. Set `QV_REQUIRE_BROWSER=1` to fail on unavailable tooling, as CI does; only optional local runs may skip. Browser checks are separate from `npm test`.

## Organizer console (2026-12-24)

`/e/:id/admin` is `ui/organizer-console.ts`: the existing lifecycle packets (`ui/admin.ts`), a status summary
(`flow/status.ts`), confirmed pause/resume/cancel/abort/invalidate with catalog reason codes (`flow/control.ts`,
single-coordinator only) and invitation status, revoke and issue (`flow/invite-manage.ts`). The create view can list an
existing organization's elections. Trustee packets pass `flow/relay.ts` (packet shape, trustee signatures, schema,
election binding, secret-file refusal). Decryption proofs are still verified only by the server and the verifier.

The public export omits decryption shares, so their count comes from the log route. A "verified" result here means record
contents only, not board freshness or witnessing. Resume keeps the signed closing time. Not implemented here: CHALLENGED,
extension, auto-scheduling, co-signing controls, audit-close and security notices. Older text below saying roll commitment
or DKG markers are not wired is out of date. Tests: `test/organizer-console-ui.test.ts` and `e2e/organizer-http.test.ts`
(real server, run by hand; not part of `npm test`). `e2e/live-server.ts` covers status and a confirmed pause in a browser.

## Voter privacy, rules summary and diagnostics (2026-12-24)

* The guarantee panel (`ui/privacy-panel.ts`) shows on the first voter screen of an election until `rulesSeen` is set, and every
  election header links to it with `qv.nav.privacy`. The link opens a modal dialog so selections stay on screen. Its legend has four
  visibility classes. `max_per_voter = 1` selects `qv.privacy.g4.one`. Before rules are published, trustee lines are omitted.
* `ui/rules-glance.ts` derives from the verified manifest only. `ui/user-text.ts` isolates authored strings (QV-13-REQ-082).
* `flow/diagnostics.ts` is a field allowlist; add a field only with a canary test.
* Unused voter catalog keys were removed to stay under the 200 KiB all-JavaScript budget (196.1 kB after this change).
  New translations are unreviewed machine drafts and remain unoffered.

## ES2020 production syntax (2026-12-02)

The application, sealing worker, shared/lazy chunks and standalone verifier now
target the ES2020 syntax floor in QV-13-REQ-044. The previous ES2022 output left
class fields and logical assignment in shipped scripts, despite the startup
capability check. The independent bootstrap retains its ES2015 target. Runtime
APIs, protocol bytes, module integrity, CSP and the existing 200 KiB aggregate
JavaScript gzip budget retain their existing behavior.

The production-artifact regression normalizes every emitted JavaScript asset
and the embedded verifier script at ES2020 and compares them with syntax-preserving
latest-target output. Positive controls distinguish newer class-field/logical-assignment
syntax from valid ES2020 BigInt/optional-chaining syntax. It fails on the previous
production output and passes after lowering. All 27 focused build, lazy-load,
bootstrap, precompiled-message and built-worker tests pass with zero skips,
including sealing parity, reproducible assets, SRI and the unchanged size limits.
Root TypeScript checking and the production CLI build also pass. The resulting
build reports 192.5 KiB aggregate JavaScript gzip, a 56.8 KiB entry and a
200.4 KiB standalone verifier, within the unchanged 200/110/400 KiB limits.

The draft build overview in QV-19 section 3 still records the former ES2022
target; this output correction follows the explicit QV-13 compatibility floor.
Lowered syntax alone does not qualify old runtime APIs, particular browser
versions, physical devices or Tor Browser. Those matrix checks and the existing
SubtleCrypto/worker-integrity contract boundaries remain separate.

## Verifier browser response ordering (2026-12-02)

The gated-chart regression now waits for a successful response containing the
appended sequence before emitting its next phase hint. A URL-only match could
select an already snapshotted empty read scheduled when the live stream connected.
The entry and phase hints could then correctly coalesce into a single reread,
leaving the test waiting for an unnecessary third request.

A deterministic HTTP/SSE probe with the actual ApiClient, LiveElection, FakeBoard
and a signed appended record demonstrates the order. The old selector chooses
the empty first response, requests cursors 21/21 and correctly reaches 22 records
without an error; the body-qualified selector chooses the second response and
requests 21/21/22, also with 22 records and zero errors. The existing new-end
response assertion, gated chart import, failed-verification/no-table assertions
and every timeout remain. Separate source review accepted this narrower
synchronization condition. Actual browser results and unrelated renderer crashes
remain separately recorded in the [continuation receipt](../../docs/audits/CONTINUATION_20261202.md).

## Voter backup confirmation before enrollment (2026-12-01)

QV-02-REQ-011 / QV-04-REQ-006 now gate invitation enrollment on an authenticated restoration or an explicit,
initially unchecked risk acknowledgment. Checking a saved file uses the existing QVKEY1 parser and Argon2id/AES
unwrap, compares the complete public key, wipes the decrypted seed and leaves the active stored key untouched.
Successful file import or recovery-code restoration also supplies actual restoration evidence. Creating, unlocking
or downloading a key does not. Files larger than 64 KiB are refused before derivation.

The existing client settings store records only `restored` or `waived`, bound to the full board/election context and
full public key. A committed write and a current key/view are required before signing or sending enrollment. No
backup status, waiver or extra metadata enters the registration protocol. Navigation, lock and device clear retire
pending checks; an aborted or rejected settings write cannot authorize enrollment. Non-invitation returning voters
retain their normal unlock/membership flow. Session-only storage still requires its separate Download action after
either acknowledgment, and loses the acknowledgment with the page session. Durable-storage users may choose the
waiver without exporting, as QV-10-REQ-021 permits.

Focused qualification: `key-single-flight-ui.test.ts` passed 25/25 cases (including eight backup-gate/lifecycle
cases). The extended required `registration` browser journey passed on Chromium 143 with the actual CSP, real
server and no browser skip: fresh-key restoration, wrong backup/password refusal, import/reload, explicit waiver,
session Download ordering, full-key binding and unchanged request fields. Helper checks cover authenticated
restoration, seed wiping, byte limits, context isolation, settings copies, clear and stale/failed writes. New catalog
entries follow the existing machine-draft policy in all five unoffered translated catalogs; review status is unchanged.
Aggregate web/typecheck and all required browser journeys remain integration checks for the parent branch.

## Browser startup capability checks (2026-12-01)

QV-13-REQ-044 now has a separate ES2015 bootstrap that checks BigInt, typed arrays,
usable `crypto.getRandomValues`, dialog open/close methods and module-script support
before evaluating the application. The initial HTML supplies the existing unsupported-browser
explanation and CLI alternative, so a parser that cannot run even the bootstrap still has text.
The app module stays inert in a template until admitted. Cloning its original script element
preserves SRI and cross-origin attributes; script failure uses the generic startup error.
The existing CSP, Trusted Types policy, module pins and offline verifier remain unchanged.

IndexedDB, SubtleCrypto and Worker are not global startup requirements. Existing read-only,
explicit page-session storage and worker-fallback paths retain their own checks. In particular,
the current key-wrapping workflow still requires SubtleCrypto; this does not implement another
provider or resolve QV-26's conflicting wrapping requirement. This initial implementation targeted
ES2022; the December 2 correction above lowers the production output. These primitive checks are not a claim that every older browser can parse/run that
application, that the full browser-version matrix is qualified, or that Tor/platform testing ran.

The normal web test glob includes bootstrap refusal/dispatch regressions. The required browser
runner includes `browser-capabilities`, which checks the built app under its actual CSP and
preserves the storage-refusal/session choice. Source-specific evidence and outstanding checks
are recorded in [the implementation note](../../docs/reports/browser-capabilities-20261201.md).

## Explicit deadline and receipt time zones (2026-11-27)

Inventory web task 3 now uses the existing deadline templates and `formatDeadline` output for the overview's opening
and closing times and the accepted-recorded receipt line. Each shown time includes its numeric UTC offset and IANA
zone name. The current manifest has no display-zone field, so these views use the browser's actual local display zone
once. The shared formatter can show a distinct independently selected display/viewer pair without duplicating equal
zones; this does not add a signed field, saved preference, organizer-input behavior or inferred election zone.

Offsets are calculated for each displayed instant. Deadlines retain minute precision, while receipt timestamps retain
seconds through an additive `formatDeadline` option. Receipts use only `rep.sequencedAt` from the verified signed promise,
not the device clock. Missing or unrenderable presentation timestamps omit the logged-time line instead of inventing
epoch zero; this is defensive handling of an optional field, not a claim that ordinary accepted reports lacked a time.
No clock-freshness, skew-correction or countdown behavior is introduced. Existing locale templates and review metadata
remain unchanged. Tests cover DST gaps/folds in Berlin and New York, a half-hour zone, distinct/equal display zones,
timestamp precision and absence. The built-app journey imports a real key and records a ballot in each browser zone:
`QV_REQUIRE_BROWSER=1 node packages/web/e2e/display-time.ts` (`QV_CHROMIUM` selects an installed executable).

## Result disclosure notices (2026-11-27)

The results page now shows the display-only notices from inventory product task T2 / QV-07-REQ-017, after the existing
`canShowResults` verification gate succeeds. A roll below 10 shows the specified "Results may reveal individual votes"
message. Each option with zero votes or the full positive counted-voter total has a notice inside that option's table
row. The required unanimity wording is explicitly prefixed "For this option" and followed by whether all counted voters
selected it or none did. It does not claim the rest of a ballot is known. The denominator is `report.counts.counted`,
not the roll size or the sum of option counts. No participant-choice notice is produced for a zero counted-voter total.

This adds no manifest fields, publication thresholds, count suppression or verifier semantics. Missing/failed evidence
and absent tallies continue to withhold counts and their disclosure inferences. Existing guarantee copy and locale
review metadata are unchanged; the five translated catalogs remain unreviewed and unoffered. Tests use real manifests,
ballots, threshold tallies and witness evidence at the roll-size 9/10 boundary, for single-choice and approval contests.
The built-app journey also covers a fully selected single-choice option, zero-valued options, no notices, an empty
election, missing evidence and a coordinator-signed false tally. Run with
`QV_REQUIRE_BROWSER=1 node packages/web/e2e/result-disclosures.ts` (set `QV_CHROMIUM` when needed).

## Manifest warning visibility (2026-11-27)

The election overview, rules page and successful organizer preview now display the warnings already returned by
`validateManifest` (inventory product task T1, QV-03-REQ-012 / QV-02-REQ-032 / QV-06-REQ-010). The shared
`ui/manifest-warnings.ts` renderer covers `W-NO-THRESHOLD`, `W-SECRECY`, `W-AVAILABILITY` and `W-SMALL-ROLL`.
It does not calculate thresholds or alter manifest acceptance, frozen rules, tally behavior or existing guarantee copy.
Known codes use fixed advisory copy; unknown diagnostics stay visible as literal text. No warnings means no panel,
without making an all-clear claim. The panel is a labelled section and does not add a live announcement region.

The small-roll message uses QV-06 section 9 M1 wording. New catalog entries follow the existing machine-draft policy;
all translated locale review maps remain empty, and only English is offered. `COPY.md` is regenerated from the catalog.
Focused unit tests cover real validated manifest triggers, multiple/empty warnings, unknown and prototype-like codes,
hostile diagnostic text and locale gating. The built-app journey covers overview, rules, changing organizer previews
and literal-text rendering under the page CSP. Run it with
`QV_REQUIRE_BROWSER=1 node packages/web/e2e/manifest-warnings.ts`; `QV_CHROMIUM` can select an installed executable.
This UI change does not implement the proposed minimum-turnout publication policy.

## Current audit consolidation (2026-10-30)

This section supersedes older gap/status statements in the implementation history below. The original B1/B2/B3 reports
remain evidence of the audited revision, not claims that the current tree has passed an independent audit.

* Results now run the shared protocol verifier on the exact loaded record snapshot, the derived manifest hash and the full
  paginated voter list. Counts/charts are drawn only after aggregate, decryption and result-rule checks pass. Signed but false
  coordinator counts are hidden. The itemized report and caveats are visible: board/witness/receipt evidence is not supplied
  by this in-page path, so those checks remain not run. An independent verifier/client and an outside Election ID still matter.
* Both verifier UIs make an outside Election-ID mismatch a visible failure. The English PASS headline is “Supplied checks
  passed”; not-run checks and caveats remain explicit. Protocol report verdict rules are unchanged. Both file inputs reject
  more than 64 MiB before reading. The offline verifier remains on the main thread without a worker pool/progress/resume.
* The build pins transitive **static** app imports with integrity modulepreloads. Lazy catalog/chart chunks and the module
  worker still lack SRI. Unreviewed/unoffered catalogs are not preloaded. The common generated CSP permits only the exact
  offline inline script/style hashes, and the verifier route adds its closed offline policy; simultaneous matching policies
  work. The app's strict meta policy continues to reject inline script/style. The server independently recomputes the
  offline file's hashes and recognizes only this closed policy before serving its route exception.
* Vote entry rereads the signed record before deriving the next supersedes link. Concurrent cast calls share one submission.
  Signed promise-only receipts remain downloadable and optionally stored for inclusion checks; unknown delivery retries the
  same signed bytes with pending copy. A local save failure preserves the verified recorded receipt. “Logged” uses the signed
  promise timestamp. Rejected links no longer claim a newer ballot was recorded; refused ballots do not show receipt proof.
* L4 (cast delivery honesty): a board alarm (E-BOARD-INCL-FAIL, or a transport failure) raised after the board accepted the
  ballot POST keeps and stores that receipt, and the failed view offers Save receipt. Fork/rollback heads stay withheld (W2).
  "Seal a new ballot" renders only where NEW_SEAL is accepted (`canNewSeal`). Unknown-delivery retry is still memory-only:
  persisting it would mean storing the signed cast entry (ciphertext), so it is not persisted. No new strings; no catalog changed.
* No-invite key completion checks the committed voter list rather than claiming registration. A 409 is not registration
  success. **Registration remains blocked pending protocol-owner review:** QV-19/QV-04 and QV-09 disagree on invitation/PoP
  bytes; this change does not reconcile them. The existing server-contract negative evidence remains relevant.
* Backup/recovery actions are available after later unlock and before registration, so a failed registration does not hide
  the backup. Recovery-code restore is wired. Mandatory backup restore-check/enrolment gating is still absent; the new
  backup/recovery UI needs its own full browser journey. Clear actions require native-dialog confirmation. Idle lock warns,
  visibly removes active seal/send controls, clears displayed key secrets and prevents sealing with a locked signer. Hidden
  duration is checked before reset on resume. Actual suspended-tab behavior across browsers/devices remains unverified.
* Read-only rules and proof-gated results work when IndexedDB opening fails. This does not introduce memory-only voting or
  claim WebCrypto-free key wrapping. Confirmation is bound to the manifest hash. Route epochs discard stale asynchronous
  views/redraws. Unlock autocomplete, malformed-key copy, fast-device rewrap, prototype-named selectors and the duplicate
  shared Help link have focused fixes. Send/Test share their primary style and equal width/minimum height; an exact browser
  dimension assertion remains to be added.
* Final review adds unconditional wiping of the unwrapped seed when an upgrade KDF or storage write fails, and rechecks
  the result snapshot after lazy chart import. The production regression delivers a real SSE reread while holding the chart
  HTTP response; a newly appended conflicting signed tally must fail before any table is drawn. Both regressions failed
  before these fixes and pass afterward.
* At that consolidation, paused-state machine reasons/copy, normative one-ballot guarantee wording and web/CLI passphrase normalization
  remained owner review gates. B3-25 normalization is now implemented under the recorded QV-ADR-027 approval (see below).
  Existing normal English error/verifier wording was corrected; no guarantee string/review hash was changed,
  no translation was endorsed, and every draft locale remains unoffered. Draft normal-string wording needs review against
  the changed English source before release.

Browser tooling is a pinned root dev dependency in CI, with supported managed/legacy installation fallbacks in
`e2e/browser.ts`; `QV_CHROMIUM` selects a binary and `QV_REQUIRE_BROWSER=1` fails when tools cannot run. Production browser
checks use actual served pages/CSP, not request-routing interception. Current successful receipts: app 12/12, production Help 64/64,
ordinary accessibility heuristics 49/49, and verifier 16/16 (generated policies, actual reference-server static serving, honest/forged
results, anchor mismatch, skipped evidence, static-chunk tamper, stale navigation, blocked IndexedDB and file bounds).
The final package unit suite passed 186/186, including local-save-failure and final-review seed cleanup regressions.
The final consolidated validation record at its recorded commit supersedes these package receipts.

These automated checks are **not WCAG conformance**, security certification, manual assistive-technology testing, Tor/mobile
acceptance or a release/reproducibility/signing claim. Announcement truncation/extra live regions, organizer invite-link UX,
remaining unwired flows, KDF ceiling costs and chart/banner semantics still need work. See the consolidated B3 ledger for
per-finding evidence and review gates.

## Historical implementation record

## Layout
`src/flow` (state machines, controllers, election derivation, receipts, receipt standing, live refresh, chart model, organizer logic), `src/net` (SSE client), `src/key` (QVKEY1, passphrase, signer,
lock, storage), `src/api`, `src/i18n` (ICU subset, catalog, locales), `src/ui` (DOM views), `src/build`, `src/verifier`, `src/worker`.
All logic is node-testable; `src/ui` and `main.ts` are covered by the e2e only. `COPY.md` is generated from the catalog.

## Ordinary Help and navigation changes (2026-10-24)
* Help now exposes the existing catalog's Colour theme selector (Follow my device, Light, Dark). Explicit themes set
  `data-theme`; automatic removes it and follows the device. Native controls use the matching `color-scheme`.
* Theme and High contrast controls read their current document attributes when Help is revisited. Contrast overrides
  the chosen palette while enabled. Preferences last for this page session; a full reload restores device defaults.
* Internal links use SPA routing only for unmodified primary clicks. Modified/non-primary/already-cancelled clicks
  retain browser behavior. `test/navigation.test.ts` covers the click predicate.
* `node packages/web/e2e/help.ts` is a separate Help/Home-only smoke runner with empty in-memory storage. It checks
  display controls, computed palettes, navigation and focus in light/dark device modes. `QV_CHROMIUM` selects the binary.
  **Not verified in the saved environment:** Chromium returned no DOM; a minimal static-page diagnostic also timed out
  (DBus/font/runtime errors were reported; root cause not established). This is no browser or accessibility acceptance.
* Fresh checks on this work: repository typecheck, the smoke runner's separate TypeScript check, 22 focused
  copy/catalog/chart/navigation tests and the web build passed. The full election/verifier browser suite was not run.
  No locale messages, guarantee strings or review records were edited. Draft translations remain unoffered.

### Ordinary continuation
* Existing global and election-tab links now expose `aria-current="page"` and a weight/underline treatment for the
  current route. Matching uses the existing route parser; trailing slashes and the overview alias are equivalent.
* The existing step indicator is a native ordered list with one `aria-current="step"` item and localized progress
  label. This changes presentation only; it does not create step routes or alter state transitions.
* Election page titles include the already-loaded election name (QV-13 C-SHELL). The footer includes the specified
  source-code repository link using the existing catalog label (QV-10 section 5.3).
* README links the expanded contributor/reviewer translation checklist. Per-locale style and terminology decisions
  remain pending qualified human review; no catalogs, review gates or guarantee copy changed.
* The original failed browser evidence above still applies. Chromium was not rerun in this continuation: no materially
  different supported ordinary-browser path was identified. See `docs/handoffs/2026-10-24-ordinary-inventory.md`
  for requirement status and evidence, including incomplete items. No browser/AT or security acceptance is implied.

### Catalog extraction and literal-copy lint
* `npm run i18n:check -w @quietvote/web` validates English entry metadata/ICU, checks static catalog references, and
  flags ordinary DOM text, titles, field hints, copy attributes and literal/translation concatenation in the bounded UI
  scan. The web test script runs it before unit tests. `i18n:extract` (or the CLI's `--json`) emits catalog metadata,
  static/dynamic references, findings and explicit exclusions as JSON. TypeScript is existing build-time tooling only.
* Scope: `main.ts`, `ui/app.ts`, `ui/dom.ts`, `ui/charts.ts`; `verifyView` and standalone verifier files are excluded
  under this task's restrictions. Dynamic translator expressions are reported, not claimed statically resolved. This is
  a scoped REQ-060/061 check, not proof that every string in the repository has been extracted.
* The seven reported ordinary literals (four document titles, browser fallback, organizer field label/hint) now use
  source IDs. The existing invalid-date detail and initial app HTML copy also use catalog text. English wording,
  routing, authority and validation behavior are preserved. New es/fr/de/pt-BR/ar entries are machine drafts, unreviewed
  and unoffered. Spanish `Error` is an explicit cognate for the new title, not an untranslated placeholder.

### Ordinary app ICU precompilation
* The app-only esbuild plugin parses English and all five draft tables at build time. Exact plain-text messages use
  direct string formatters; ICU/quote-normalized messages use build-emitted AST formatter wrappers with the existing
  evaluator. The emitted ordinary app has no ICU parser or eval/Function fallback. Source/test `index.ts` and `icu.ts`
  are unchanged, and the plugin is not attached to the standalone verifier build.
* Lazy catalogs register their build-compiled formatters only when imported. Existing offer/review gates and source
  lookup/fallback rules are unchanged. Runtime-created messages must have a formatter included at build time; arbitrary
  string compilation is intentionally absent from the app path. No translated locale is newly offered.
* Fixture tests execute emitted ESM and compare all 487 messages in all six catalogs against source formatting, plus
  fallback/missing-message, plural/select, bidi, malformed ICU and canonical module-resolution cases. App-only tests
  verify repeated output bytes, parser-marker absence and the existing gzip limits. CLI tests verify JSON, cwd and errors.
* Fresh combined evidence: typecheck, scoped i18n check, 42 focused tests and build passed. Build `335206de1931` is
  190.1 KiB gzip for all JS, 92.9 KiB for the entry, below unchanged 200/110 KiB test limits. Browser/AT/contrast/RTL
  acceptance remains unverified. Full security suites and the excluded browser-verifier tranche were not run.

## Decisions and deviations
* Added `argon2idKdf*` to `packages/crypto` (the only `@noble` importer). Web depends on workspace crypto/protocol/board; esbuild 0.28.2 pinned (dev).
* Voter-facing copy follows the plain-language rules (<= 20 words/sentence, banned jargon; `test/copy.test.ts`). Normative QV-10 section 7
  guarantee strings are kept verbatim except: `qv.privacy.g2` uses `{trustee_names, list}`; `qv.audit.public` follows QV-ADR-020
  (spoil is posted, its reveal stays private unless the voter opts in), so it differs from QV-10 wording. They sit under "More details".
* Registration: `invite_code` carries SHA-256(token) (QV-19-REQ-010) and the PoP signs (election id, SHA-256(token), pk) under `QV-REG-v1`
  (QV-19 over QV-09 wording). Passphrase policy (>= 12 chars or 6 words) follows QV-19, not QV-10 "optional".
* Entry bodies are JCS bytes of protocol records/envelopes; ballots use type `ballot`, tests `ballot_audit`. Organizer auth
  challenge message and `bb.log_id = SHA-256(origin)` are my choices (undefined in specs).
* Organizer management calls (createElection, putDraft, createInvites) are QV-08 signed requests (`api/signing.ts`, mirrors
  server `auth.ts`), because the server has no `/auth/*` session routes. The QV-09 challenge/session bearer code (`authChallenge`, `authSession`,
  `setSessionToken`, the `Challenge`/`Session` types) was removed under QV-ADR-027 (N-20); signed requests are the sole organizer auth. The audience (`qv:<instance_id>@<publicUrl>`) is supplied by the caller.
* Client derives K/ctx itself by re-running DKG adjudication from the log. Word list is generated (placeholder, QV-19 open question).
* Sealing runs in a Worker via a Trusted Types policy `qv-default` (script URL only); falls back in-thread.
* Under hash-pinned CSP the standalone verifier page has inline script/style by spec (QV-19 section 7); index.html has none.

## Audit changes (docs/audit/web-verifier.md)
* WV-4: the client now trusts the manifest's `bb.log_pk` and `logOrigin(manifest)` (`bindServerLog`), not the server's `log_pk`/`origin`; a mismatch makes the election fail to load (`E-ORG-MANIFEST` box). `test/helpers/fake-board.ts` now uses the conformant origin.
* WV-3: `parseFragment` ignores a malformed `%` escape instead of throwing. WV-5: `csp()`/`headersFile()` reject any connect origin that is not a bare https origin (http only for localhost/127.0.0.1/.onion); `version`/`build` meta values are HTML-escaped; the inline verifier script has `<script` and `<!--` escaped.
* Offline `verifier.html` page: file-size bound, any exception is shown as FAIL, unknown check keys fall back to the raw key, an Election ID mismatch is also announced in the live region. Blob URLs for downloads are revoked.
## Live updates, standing, charts, chunks
* SSE (`net/sse.ts`, `flow/live.ts`): fetch-streaming client, not `EventSource`, so the cursor (`Last-Event-ID`) and read key (`QV-Read-Key`) travel in headers and the URL is only `/api/v1/elections/{id}/events`. Strict parser (bounded line/event size, CR/LF/CRLF, BOM) and per-event validation of the five server event types (entry, checkpoint, phase, alert, witness); unknown names are skipped, malformed known ones are skipped and reported (`onInvalid`), a frame without its own id is malformed. Duplicates (id <= last delivered) are dropped. Reconnect: equal-jitter exponential backoff 1 s..30 s, server `retry:` as base (1..60 s), `Retry-After` honoured, idle watchdog 60 s (server heartbeats are 5..60 s), backoff resets after progress or a connection older than 10 s. 410 drops the cursor and calls `onResync` once the stream is open again; other 4xx (not 408/429) and a non-event-stream answer stop for good (`failed`). `close()` aborts the request and ends the loop.
* Events are hints only. `LiveElection` coalesces them (100 ms), re-reads the log from the first sequence it lacks, appends the records and re-derives the context (phase, tally) from the signed log, then calls `onChange`. A forged or lost event can delay but not change what the page shows. The UI (`ui/app.ts`) starts one stream per opened election, closes it when leaving election pages, shows a `qv.live.*` status line, and repaints only the receipt and results views in place. The vote view is not repainted (it would discard input), so a close that happens while a voter is on the ballot is still found when they cast (WRONG_PHASE).
* Receipt standing (`flow/supersede.ts`): `BallotIndex` incrementally verifies cast/spoil envelopes (voter signature over the cast digest) and answers current / superseded / unknown / mismatch for a receipt's (entry, code). It walks the voter's `supersedes` chain like `analyzeBallotLog`: first admissible link wins, only entries between the open and close markers, `max_per_voter`, spoiled codes excluded. "Superseded" means a later admissible ballot of the same voter key exists in the log loaded in the page; it says nothing about the counted tally. The receipt view shows it for every saved receipt and for an uploaded receipt file, updating live. Mismatch (entry exists but is another ballot or its signature fails) is never shown as current.
* i18n: new keys `qv.receipt.standing.*`, `qv.live.*`, `qv.results.chartLabel|barValue|barCount|winnerTag` are `normal` (not guarantee) strings, added to `en.ts` and the five catalogs as machine drafts like the rest; no `review` record was added for any of them.
* Results chart (`flow/chart.ts` model, `ui/charts.ts` DOM): horizontal bars, inline SVG (no dependency). Every bar has a text label, printed count and share, a distinct hatch pattern (6, then reused), an outline, and a "Winner" text tag. Colours are CSS classes only (no inline colour or style), with `forced-colors` (system colours) and print overrides. Geometry is mirrored for RTL. The existing results table stays as the text alternative; if the chart chunk fails to load the table still shows. Lengths are proportional to counts on a common axis scaled to the largest option.
* Chunks: `build/site.ts` uses esbuild splitting. Catalog tables (`i18n/runtime.ts`) and the chart are separate chunks; `locales-core.ts` has no tables, `locales.ts` (all tables) is for tests/tooling only and `index.ts` no longer re-exports `LOCALES` (use `locales.ts`; `src/index.ts` still does). `main.ts` awaits `loadLocaleDefs()`, which fetches a table only for locales with review records (none today, so no catalog is downloaded). Review records now live in `LOCALE_META` (`locales-core.ts`). Sizes are printed by `npm run build -w @quietvote/web` (entry vs all files). The 200 kB total JS warning and the verifier.html < 400 KB check are unchanged.

## Gaps
* es/fr/de/pt-BR/ar have complete message tables (`src/i18n/catalogs/*.ts`), drafted by an AI model and not native-reviewed (the publish strings added later are drafts in the same way). They stay unoffered (only `en`) until each locale's `review` map holds a hash for every guarantee key; the matching-review path is tested in `test/i18n-catalogs.test.ts`. RTL CSS is logical-only; the ar layout has not been checked visually.
* App ICU messages are precompiled at build time (REQ-062; see "Ordinary app ICU precompilation"). Lazy chunks exist (see "Live updates, standing, charts, chunks"), but chunks loaded by `import()` carry no SRI and there is no import-map integrity (it would need an inline script); they are same-origin, content-hashed by esbuild, listed in `asset-manifest.json`, and covered by `script-src 'self'`. Whoever can alter a chunk on the host can also alter `index.html`, which carries the entry's SRI.
* No QR codes (text/file alternatives only). `/verify-client` not done.
* Organizer publish: `flow/publish.ts` (`publishElection`: election, signed manifest, dkg-open marker, invites; `commitRoll`:
  roll-commit) is unit-tested against a fake client and against the real `ApiClient` over a fake fetch. The create view
  (`ui/app.ts`) shows a "Publish election" section after a valid roll preview: organization ID, organizer key passphrase, then
  `flow/publish-ui.ts` `runPublish` (unlocks `organizer` key, reads the instance ID, signs requests with audience
  `qv:<instance_id>@<page origin>`, runs `publishElection`). A failed run keeps its state in memory so the same button resumes it;
  invite codes are shown once and are not stored. `test/publish-ui.test.ts` covers the DOM-free part and checks the view wiring
  by source. Assumption: the server's `publicUrl` equals the page origin; if not, the signed requests are refused.
  Not done: no run against a live server or e2e; `commitRoll` is not wired (it needs approved registrations, a separate step);
  the organization ID is typed by the organizer (no lookup or creation in the web client); other ceremony markers (r1..r3,
  dkg-final) and trustee invites are not driven from the web; withheld invite codes on a replayed request are not recoverable
  (the batch is re-issued, the old invites stay open).
  Trustee flows are CLI-only (ADR-024).
* Standalone verifier does bundle verification only (no audit-package or canary self-test; packages/verifier was in flux).
* Live/standing/chart UI wiring is checked by source assertions only; the e2e stub server (`e2e/run.ts`, FakeBoard) has no `/events` route, so the e2e shows "live updates are off". No browser run of the chart in forced-colors/RTL or with a screen reader was done.
* Not covered: `witness` events are ignored; the `checkpoint` event is a re-read hint only (no head pinning from it); a voter's ballot count/`max_per_voter` edge cases beyond the verifier's chain walk are not cross-checked against `analyzeBallotLog` output on the same log (roll membership is not checked for standing).
* Unit tests cover no DOM; a11y checks (axe), RTL visual and AT matrix are not automated here.

## Second-wave triage (behaviour changes, see docs/audit/web-verifier.md)
* Cast: any 5xx, 429, `BAD_RESPONSE` (non-JSON answer) or network/timeout after the ballot was sent is an unknown delivery: `PENDING_UNCONFIRMED`, secrets and the signed entry kept, retry resends the SAME bytes. Only a 4xx problem answer is `REJECTED`/`AFTER_CLOSE`/etc.
* Cast: the checkpoint in the append receipt is checked against the pinned head (rollback, fork, consistency proof via `api.consistency`) before it replaces the pin; on alarm the pin is kept, no receipt is saved, and the screen shows the board alarm.
* State machine: after a failed CAST that is not retryable (e.g. a board alarm) `NEW_SEAL` is refused (the ballot may be recorded; a new seal would carry a stale `supersedes`). A failed SEAL or a failed audit still allows a new seal. New event `LOCK`.
* `BallotController.lockSession()` is called from the app's auto-lock/`lockAll`: an unsubmitted sealed/sealing ballot goes back to review (randomness wiped, code dropped); a submission in flight keeps its signed bytes. `seal()` catches a rejecting sealer (-> failed) and drops a result that arrives after a lock.
* `deriveElectionContext`: a `tally` record counts (phase `tallied`, `ctx.tally`) only if `body.ctx` equals the derived ctx and it is signed under ctx by a manifest coordinator key. Unsigned/foreign tallies are ignored.
* Live: highest local seq is found by a loop (no `Math.max(...)` spread). A refresh error now shows `qv.live.failed` in the status line (it was swallowed).
* UI: registration failures are shown (HTTP 409 = already registered counts as success); `clearAll()` failures are announced (E-KEY-STORAGE) not reported as cleared; invalid organizer dates give an error instead of throwing (`isoUtc`); the garbled "Election ID see Election ID after signing" line was removed from the roll preview; ballot code groups use visible-to-AT text instead of `aria-label` on a span; the "test ballot is public" warning (`qv.audit.public`) and its two checkboxes are no longer inside a collapsed `details`.

## Automated accessibility browser checks (e2e/a11y.ts, e2e/help.ts)
* `node packages/web/e2e/a11y.ts` (repo root) drives the real production build (`buildSite`, real CSP header) of the ordinary pages only (Home `/`, Help `/help`, not-found) with Playwright + Chromium. Neither is a repo dependency (global install, loaded via `createRequire('/opt/node22/lib/node_modules/')`); the script skips with exit 0 when missing. `e2e/help.ts` is the same pattern (Playwright, not `chrome --dump-dom`, which returns an empty DOM in CI containers) and keeps its original 12 palette/control/navigation assertions.
* Checks: landmarks (one main, banner, named nav, contentinfo, one h1, html lang/dir); skip link (first Tab after load, visible on focus, Enter focuses main); Tab traversal reaches every link/control with a computed outline or box-shadow and `:focus-visible`; `aria-current="page"`; Help controls found by label; WCAG contrast ratios from computed colour over the composited effective background (light, prefers dark, explicit dark, high contrast, high contrast + dark; 4.5:1 normal text, 3:1 large); forced-colors emulation; reflow at 320x640 and 200% root font size at 640px (no horizontal scroll, no text running past its box); pseudo-locales en-XA and ar-XB (test entry bundles `startApp` with tables built by `i18n/pseudo.ts`, registered as tier 1 with computed review hashes because tier `pseudo` is never offered to `?lang=`), lang/dir, 320px reflow, overflow; no CSP/Trusted Types violations.
* These are automated heuristics, NOT a WCAG conformance claim and NOT a substitute for manual keyboard testing, screen reader / voice control / switch testing, or review by disabled users. Not covered: target size (2.5.8), non-text contrast of borders, focus appearance size, any election/vote/key/verifier/receipt/API page, real RTL visual review.
* Found by these checks, then fixed (checks unchanged and strict): (1) the first Tab after page load skipped the skip link and nav because `render()` moved focus to the step heading on every render; it now moves focus only after client-side navigation (`go`/popstate) or after the first keydown/pointerdown, so initial-load renders (including async election loads) keep the browser start position while in-place renders after a click or key press still move focus to the new heading. `e2e/run.ts` asserts focus does not fall back to `<body>` after the review render; that run reaches the page by navigation, so the direct-load + interaction path is covered by code reasoning only. (2) Long unbreakable runs (pseudo-locale padding; also real long words) scrolled horizontally at 320px; `body` now has `overflow-wrap:break-word`. Result: 45/45 automated checks pass; `help.ts` 12/12 in light and dark device modes.
* The pseudo-locale review hashes exist only inside the test bundle so `gate()` lets the harness render them; no catalog, review map or offer gate changes, and no translation is marked reviewed.
* The shared header exposes one Help and accessibility link in the primary navigation; the previous duplicate link beside Privacy was removed and is asserted by `e2e/help.ts`.

### Locale preference and isolated pseudo-locale browser checks (2026-11-02)
* QV-13 REQ-063 now saves the optional BCP 47 UI-language value in the existing IndexedDB device settings. Startup reads it with fail-open behavior, after which negotiation remains query > stored > `navigator.languages` > English. The picker only appears for offered locales; all machine-translated catalogs remain unreviewed and unoffered. Saving preserves other settings. A write failure restores the prior URL/selection and announces catalog copy.
* The draft spec now reserves `Accept-Language` for server-rendered no-JavaScript pages, where it may select display language only and must not be logged or persisted. That server path is not implemented or tested. Accessibility-preference storage remains outside this decision.
* QV-13 REQ-065 has a separate `.github/workflows/pseudo-locale-visual.yml` path and `e2e/pseudo-locale-visual-ci.mjs`; neither edits the existing CI workflow or `e2e/a11y.ts`. The runner bundles only `startApp`, creates test-only pseudo-locale tables, and fulfills browser requests in memory without a web/API server. It checks stored/query precedence, `lang`/`dir`, Home/Help navigation fit and horizontal overflow at 320px and 1280px, and unexpected external requests/errors.
* Local validation: `node --test --test-reporter=spec packages/web/test/locale-preference.test.ts packages/web/test/i18n-catalogs.test.ts` (12/12); `npm run typecheck`; `npm test -w @quietvote/web` (180/180); `npm run build -w @quietvote/web` (190.9 KiB total JS gzip, 93.5 KiB entry); i18n check (285 static, 13 resolved dynamic, 0 unresolved, 1 translator forwarder, 1 explicit restricted `verifyView` exclusion); browser command `QV_PLAYWRIGHT_MODULE_ROOT=/tmp/qv-playwright/node_modules QV_CHROMIUM=/usr/bin/chromium node packages/web/e2e/pseudo-locale-visual-ci.mjs` passed all eight locale/page/viewport combinations. Action pins and `git diff --check` passed.
* Earlier red checks were resolved: the first package suite found `packages/web/COPY.md` missing the new catalog entry, then the generated copy inventory was updated; the first browser bundle attempt used IIFE output with top-level `await`, then was changed to an ES module. No failed assertion was weakened.
* Limits: GitHub has not run the new workflow; this is a local UI fixture smoke test, not a screenshot-baseline regression or full app-flow test. No server/API/election, human translation, RTL/AT acceptance, security review, WCAG conformance, Pages deployment or real-vote readiness is established.

## B3 web UI audit fixes (B3-18, B3-23, B3-32)

* **B3-18 live regions:** the shell owns the only two live regions (`#live-polite` role=status, `#live-urgent` role=alert). Local
  status/alert nodes, `errorBox` and the Home error line no longer carry live roles; their text stays visible and is routed through
  the `Announcer`. `Announcer` no longer slices to 140 characters. QV-13-REQ-021's 140-char limit is met by catalog copy instead:
  the Election ID mismatch announces the short `qv.phish.announce` while the full normative `qv.phish.mismatch` stays on screen.
  The five locale tables carry machine-drafted text for the two new keys (unreviewed; locales remain unoffered).
* **B3-23 invitation links:** after publish, each invitation is shown as a complete link `<origin>/e/<id>#inv=<token>` (the format
  `flow/invite.ts` `parseFragment` accepts) with a per-row Copy button (`ui/invites.ts`). Copy uses `navigator.clipboard`; if it is
  unavailable or rejects, the link text is selected and the failure is announced. The token is the one the server already issued and
  the page already showed once; no new exposure. A malformed code is shown unchanged.
* **B3-32:** the experimental/demo notices are inside `<header>` (`ui/shell.ts`); chart `<figure>` no longer has `role=group` (it is
  labelled by its `figcaption`).
* Unit coverage: `test/audit3-ui.test.ts` (fake DOM). Browser/axe-style confirmation is the e2e runs recorded by the integrator.

## B3-26: standalone verifier Worker reverted (2026-11-04)

* A blob: Worker version of the offline verifier was merged and then reverted: QV-ADR-027 approved B3-26 option A (cooperative
  yielding with progress on the main thread, closed offline verifier CSP kept, no Worker). Option A needs a progress/yield hook in
  `@quietvote/protocol` `verifyElection` (owned by the #26 integration line); the page wiring follows once that hook lands.
  B3-26 is therefore open again; the verifier CSP is unchanged (no worker-src).

## Spoil-share panel error recovery and route lifetime (2026-11-09)

* A rejected uploaded-file read now shows the existing unreadable-share message and permits a subsequent valid upload.
  Completing a file read after leaving the panel no longer starts a POST or announces a stale error on the new page.
  This does not cancel share submissions already in flight or alter verification/admission rules.
* The upload form starts hidden until spoil targets are derived. Every refresh updates its availability, so a successful
  retry after an initial voter-list read failure restores the form without requiring a page reload.
* The panel uses the shell's existing announcement regions exclusively; result/error text remains visible without adding
  another status or alert region (the B3-18 rule already applied to the other views).
* Five regressions in `test/spoil-shares-ui.test.ts` failed against the unchanged source and pass after these repairs.
  They use a minimal DOM, a real signed trustees-mode spoil fixture and a fake HTTP client. Full-package and typecheck
  validation are recorded in the integration receipt. Chromium launch was attempted but failed at process-singleton
  socket creation with `Operation not permitted`; no browser or assistive-technology acceptance is claimed.
* No catalog, guarantee, locale review, registration, protocol, CSP or dependency changes. AI-assisted implementation;
  QuietVote remains unaudited and not for real elections.

## 2026-11-09 next-phase signed-share relay recovery

* Upload submission is single-flight while a file is read, locally checked and sent; the submit control is disabled and the form exposes `aria-busy` until completion or failure.
* A partly accepted or interrupted batch stays in the input for correction/retry. Only a complete set of accepted/duplicate responses clears it. Retries relay the original signed public records under existing server duplicate handling; they never generate a new trustee release.
* Editing the text or choosing another file invalidates a pending read/completion. An old result cannot clear replacement input or announce over it. Navigation retains its prior stale-view protection. Already-started POSTs and the remainder of an already-started multi-record batch are not cancelled by navigation.
* Five new behavioral regressions supplement the five existing route/file/announcer tests; the first four fail against baseline production source. The production-app browser journey uses real signed fixtures, simulated HTTP failure and duplicate responses, keyboard retry, a 375px viewport, real CSP and navigation during a pending response.
* Local Chromium launch is blocked at `socket() EPERM` before browser assertions. Exact-candidate hosted browser execution is required. No secret custody, protocol, registration, KDF, guarantee language, offered locale, CSP or dependency changes.

## B3-26 cooperative standalone page (2026-11-09 continuation)

The standalone verifier now uses the shared protocol scheduling hook on the main thread, yields browser tasks between safe
batches, displays labelled stage progress separately from the final verdict, and supports cancel/retry. Cancellation, file
replacement, anchor edits and `pagehide` invalidate pending reads/reports; old catch/finally paths cannot overwrite a new run.
The closed offline CSP and no-network/no-Worker design are unchanged. Parsing and individual verification stages remain
synchronous; progress is work completed, not authenticity. The earlier main-thread-without-progress note is superseded.

Deterministic DOM tests exercise cancellation, stale successful/rejected file reads, anchor/page lifetime and read-error retry.
Required Chromium journeys add mobile/desktop cancel/retry, progress labels, no verification requests and stale-read checks.
Local Chromium could not launch (`socket() EPERM`); this does not qualify those browser assertions. Hosted exact-candidate
browser qualification remains required; see `docs/reports/next-offline-20261109.md`.

## Web fixes, second batch (QV-ADR-027)

* N-20: organizer/admin auth is QV-08 signed requests only. The QV-09 challenge/session bearer code is gone from `ApiClient`
  and `api/types.ts` (test `no-bearer.test.ts`); `docs/09-api-data-contracts.md` section 3.2 and REQ-005/006 still describe it
  and need the rewrite proposed in the work report.
* B3-28 (option A): a key file whose Argon2id parameters exceed the defaults in `m`, `t` or `p` needs an explicit confirm before any
  derivation (`kdfCostDecision`, `KeystoreDeps.confirmCost`); cancel throws `E_KEY_CANCELLED` with no KDF run. Floor and ceiling are
  unchanged and previously valid files still unlock. Callers that pass no `confirmCost` (headless/tests) keep the old behaviour;
  the UI key view, recovery-code display and organizer publish unlock all pass it. A cancelled organizer publish unlock shows the
  generic error (there is no dedicated copy). `qv.key.cost*` locale entries are machine-drafted and unreviewed.
* B3-06 (decision-free piece only): `uxPresentation` supplies `{time}`/`{seconds}` for the error codes that take them, so the
  screen no longer falls back to the generic error. When a closed/not-open phase has no known time the unavailable copy is shown.
  A PAUSED phase and its freshness/authority policy are NOT implemented (owner decision still open). `E-ORG-LANG`,
  `E-BOARD-STALE` and `E-VERSION` have placeholders but are raised nowhere (test `error-args.test.ts` fails when one starts being).
* W7: `LiveElection` reports `onRecovered` after the first good refresh following a failure; the status line is then re-derived
  from the connection state instead of staying at "reload the page".

## Connected organizer console — 2026-11-16

`/e/:id/admin` now works before the key ceremony is complete. An explicit saved
manifest hash authenticates the manifest and coordinator set. The console
prepares the existing DKG round markers, roll commitment, bound opening, scheduled
closing and tally records, then requires a separate Send action. It can review
and relay bounded public `qv-trustee export-entry` packets without trustee secrets.

Organizer unlocks use `rewrap: false`, lock after each preparation, and discard
late work after navigation or device clearing. A failed send retains the exact
public packet for download and explicit retry; no mutation is retried automatically.
Tally preparation checks the existing full content verifier, including aggregate,
decryption and result rules, before releasing any packet. Manifest/scoped-record
checks do not establish board freshness or witness qualification. The server
remains authoritative for admission. Content verification uses the existing
verifier behavior without changing policy or report expectations.

Coordinator records can accumulate distinct authorized signatures through public
packet or record files. Every existing signature and the current action body is
checked before adding a signature; Send stays disabled until the manifest quorum
is met. Saved coordinator packets can also be restored without unlocking or
changing their signed bytes, including after an uncertain POST and page reload.
Only a receipt authenticated to the pinned log, origin and packet leaf clears a
pending packet. Malformed, forged or mismatched acknowledgments retain it for retry.

Signing rejects malformed, forged, duplicate or misordered lifecycle markers,
incorrect opening references, incomplete key confirmations and roll data that
conflicts with the pinned manifest. Sequence references remain within the wire
schema's uint32 range. The final focused run passed 23 tests, including ten fresh
review regressions and all ten coordinator stages over actual HTTP. Build and
typecheck passed; this does not establish browser acceptance. Registration
decisions remain held. Native locale review remains outstanding; translations
are drafts.

## QVKEY1 passphrase compatibility — 2026-11-16

QV-ADR-027/B3-25 now uses one shared existing-web canonicalizer for new CLI and
web containers. Unlock tries canonical input and then distinct legacy CLI NFKC
input, at most two KDF derivations. Immutable old-writer fixtures retain legacy
compatibility; old CLI files still require their original spelling. The version,
parameter bounds and read-only organizer unlock behavior are unchanged. Password,
derived-key, encryption plaintext and failed-signer-import PKCS8 buffers are wiped
on errors. See the [milestone handoff](../../docs/handoffs/QUIETVOTE-PASSPHRASE-COMPATIBILITY-20261116.md)
for executed cross-client tests, full web unit results and reciprocal review.

## Single-flight device and page-session clearing (2026-11-27)

Inventory web task 8 now keeps one clearing operation active across its confirmation dialog, storage transaction and
completion view. Repeated requests during that operation open no extra dialog and start no extra clear. The guard
releases after cancellation, success or failure so a later explicit action remains available. A storage failure still
announces `E-KEY-STORAGE`, preserves saved data and shows no success confirmation. Existing signer invalidation,
page-session isolation and the visible, focused completion message are unchanged.

Actual `startApp` regressions defer storage clearing to cover repeated requests while confirmation and storage are
pending, one completion, and explicit retry after cancellation or failure, in both storage modes. The production-browser
device-settings journey checks repeated requests against the native dialog and retains the existing confirmed-clear,
saved-data and page-session behavior checks. Run with
`QV_REQUIRE_BROWSER=1 node packages/web/e2e/device-settings.ts` (`QV_CHROMIUM` selects an installed executable).

## Approval, k-of-n and post-sealing DOM acceptance (2026-11-27)

Inventory web task 4 adds a required `vote-methods` browser journey against the production bundle and real protocol
fixture. It checks approval's counter up to all options even when fewer winners are elected, k-of-n overvote rejection
and its announcement, deselection and replacement, and the explicit review's selected labels. Unique option-label
canaries must disappear from the entire document after sealing and after casting, including hidden markup, attributes
and current form values. The journey also checks that no ballot was posted before Cast, exactly one valid voter-signed
ballot was recorded, and a receipt download remains available. It uses existing ballot validation and submission behavior.
These DOM assertions do not establish that JavaScript memory is cleared or replace a manual shared-screen review.

Run with `QV_REQUIRE_BROWSER=1 node packages/web/e2e/vote-methods.ts`; `QV_CHROMIUM` selects an installed executable.
The required browser-journey runner includes this check without changing assertions or deadlines in other journeys.

## Election-page automated accessibility checks (2026-11-27)

Inventory web task 6 adds the required `a11y-election` browser journey for overview, rules, key setup, vote review,
receipt lookup and verified results. It checks named landmarks, one primary heading, the offered English locale,
320/768/1280 px reflow, skip-link operation, visible focus at every native Tab stop, and the existing text-contrast
thresholds in all five supported theme modes. Native radio groups retain one Tab stop and their arrow-key operation
is exercised. Closed disclosures omit hidden descendants from the Tab expectations; keyboard expansion then checks
their newly visible content, reflow and controls as well.

The production bundle imports a real voter key, records a ballot, checks its inclusion and shows a genuine witnessed
tally before the receipt/results assertions. The fixture uses canonical base32 API IDs so its by-entry route is exercised.
The six-view run checks 2,040 text-colour samples. The existing ordinary-page accessibility journey and production UI
are unchanged. These are bounded automated heuristics, not WCAG conformance, native assistive-technology testing or
native translation review; translated catalogs remain unreviewed and unoffered.

Run with `QV_REQUIRE_BROWSER=1 node packages/web/e2e/a11y-election.ts`; `QV_CHROMIUM` selects an installed executable.
The composed browser runner retains all 12 R26 journeys and adds `vote-methods` and `a11y-election`.

## Receipt standing for adopted closed snapshots — 2026-11-27

The closed-snapshot portion of inventory task 5 now shares one inclusion/status
operation across typed codes, uploaded cast receipts and saved cast receipts.
Inclusion remains usable without a key or login. A separately obtained full
manifest hash, any independently supplied supplemental author keys, all 13
snapshot checks, no fatal/alarm findings, exact inclusion-head binding and an
exact manifest-anchored witness quorum are required before status is qualified.
Replacement follows the checked same-voter predecessor chain; no global latest,
ownership, freshness or finality claim is made. Existing verifier caveats remain
visible. Input changes, cancellation and navigation clear the current panel.

**Ordinary final-server exports still refuse qualified status:** their
`tally-aggregate` and `dec-shares` records fail the current canonical-encoding
check, including when independent author pinning resolves their headers. A real
server test preserves inclusion and verifies this refusal. No records or checks
are dropped. **Pre-close replacement status also remains unverified** pending
an adopted prefix-evidence contract; no closing marker is invented. This is a
bounded increment, not completion of those held contracts.

The new export reader caps streamed data at 64 MiB, covers the body with a deadline,
supports cancellation and performs no retry. HTTP error bodies are discarded;
raw failure text is not displayed as status. All 63 English guarantee entries are
unchanged, translated catalogs remain unreviewed machine drafts, and only English
is offered. The required browser runner preserves all 14 earlier journeys and adds
`receipt-standing`. See
[`product-receipt-standing-20261127.md`](../../docs/reports/product-receipt-standing-20261127.md)
for the evidence gates, test scope and remaining boundaries.

## Real-server live-update recovery — 2026-11-27

`LiveElection` now rereads missing signed records whenever an event stream opens. This closes the demonstrated initial-load/stream gap and reconnect gap before any event ID has arrived. Existing replay, record verification, coalescing and close semantics remain in use; no API, protocol or freshness contract changed.

The actual-server Node test covers those gaps, retained cursor replay, real outbox-pruned HTTP 410 and stream/runtime release. The required `live-server` browser journey verifies those paths with production assets, then observes a signed tally update an already-open Results view while the existing verification refusal remains intact. It is the sixteenth required journey; all previous journeys remain. See [implementation and acceptance](../../docs/reports/web-live-server-20261127.md).

## Key-operation and preview single-flight — 2026-11-27

The voter key view now admits one Create, Unlock, recovery display or encrypted-backup continuation at a time. Related controls disable and their regions expose `aria-busy` until the work finishes. Mode, password and file selection are captured before asynchronous use. Failure and cancelled cost confirmation restore the controls; existing generation and storage checks still reject stale results after navigation or confirmed clearing. Recovery display preserves the unlocked signer, and Hide also suppresses a pending redisplay. The organizer panel's existing busy state now disables and guards Freeze election during key work.

This completes inventory web task 2 without changing KDF floors, encrypted files, installation or signer contracts, copy or locale review. Seventeen actual-UI cases and a five-step built-browser journey cover duplicate work, input changes, retry, clearing/navigation and the previously unlocked organizer. The runner retains all 16 earlier journeys and adds `key-single-flight`. Run with `QV_REQUIRE_BROWSER=1 node packages/web/e2e/key-single-flight.ts`; `QV_CHROMIUM` selects an installed executable. See [implementation, source bindings and acceptance](../../docs/reports/web-key-single-flight-20261127.md).

## Device clock notice (QV-13-REQ-093)

The only signed time the client uses is `sequenced_at` in a receipt that verified, bounded by
when this device signed the ballot and when the answer arrived (`clockOffBy`). Checkpoints
carry no time, and a witness cosignature time or an older record only bounds the present from
below, so a quiet board is never read as a wrong clock. The offset moves the advisory closing
notices; open or closed still comes from the log. A device that has not cast has no offset.

## Verifier self-test (QV-10-REQ-014)

`verifier.html` carries the verifier package's `canary-election` sample (the QV-34 §9.4 canary).
"Run verifier self-test" passes only if exactly the sample's named checks fail, and lists them in
its own region with no verdict heading. The app's `/verify` view does not offer it: the sample
would cost about 12 kB of the app's script budget.

## Display collation (QV-13-REQ-072)

`displayOrder` sorts by the viewer's locale the lists that carry no authored order: an
organization's elections, the winners sentence and the language menu. Ballot options, contests,
trustees and result tables keep the manifest's order; anything signed or hashed stays byte order.

## No choice made in advance (QV-10-REQ-024)

Forms start with nothing chosen: how to set up a key, the organizer and election action, and the
voting method are `required` and use the browser's own prompt if left unset.
`test/no-preselection.test.ts` scans for new cases. One exception stays for the owner: the test
ballot is posted by default (QV-ADR-P10-3) although REQ-024 bans pre-checked options.

## Closing notices (QV-13-REQ-094)

At most two announcements per election in a page session: polite in the last minute, assertive in
the last 10 s. A ballot opened inside that window gets the one that then applies. The same
sentence is shown on screen until the close. Delays past a browser's 32-bit timer are re-armed.
Only the board decides `E-VOT-CLOSED`.

## Trust declaration (QV-07-REQ-004, QV-02-REQ-004)

Overview and rules pages state trustees, witness policy, revoting and eligibility from the signed
manifest. Manifest v1 has no field for overlap or witness independence: both read "not stated".
The coordinator keys are read as the stewards; a single key shows "Single point of failure" in
every election page header and in the organizer preview. New wording is marked in COPY.md.

## Residual risks in the open (QV-04-REQ-014, QV-19-REQ-038)

The key and vote pages show, outside any disclosure: two keys may be one person (QV-04 §3.4),
the delivered software or device may be hostile (`qv.key.residual`), and coercion is not
prevented (`qv.privacy.nc3`). The vote page drops the block once a ballot is cast or tested.

## The sealing worker has no integrity check (QV-19-REQ-020, open)

Measured in Chromium 159 with a server that swaps the bytes: the worker still ran tampered code
with a wrong `WorkerOptions.integrity`, a `modulepreload` (`as=worker` or plain) carrying the
right hash, an import map `integrity` entry, and `require-sri-for`. A preload is a separate
request (`Sec-Fetch-Dest: script`, the worker's is `worker`), so gating on it would not bind the
bytes that run. A hash source in `worker-src` blocks the untouched worker too, and `blob:` is
refused under `worker-src 'self'`. Nothing was changed; the choice is the owner's:

- A: allow `blob:` in `worker-src` and the Trusted Types policy, fetch a self-contained worker,
  check its SHA-384, start it from the blob. Holds; widens the CSP, and the self-contained worker
  is 20 kB gzipped (the split entry is 135 B), far over the script budget's remaining 2 kB.
- B: seal on the main thread from the pinned modules. Holds; the page freezes while sealing.
- C: keep the gap, with hashed same-origin names, the release manifest and split origin
  (a hostile operator is outside what SRI can stop either way).
