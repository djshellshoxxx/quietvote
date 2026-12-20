# QuietVote continuation — December 2, 2026

This continuation repairs concrete integrity, compatibility and input-handling
defects in the existing experimental candidate, [PR #71](https://github.com/djshellshoxxx/quietvote/pull/71).
The starting candidate is `f74883a756cbf24b2f215bd7bf8c055bbabd1997`, tree
`ad7e59767cb26dbba8106ec9110b0ed9c694201c`. Current main is
`aad54123144534478e4e0a70a6c10342dbbbba80`. The first-cycle implementation changes are
composed at local `4e14fc3d3328eeb2927aa514df152caccc8c1d00`; the browser
fixture correction is `e20fc0e5ac814bae993f9ef1b3e30041fbf7df23`. The first
publication `4110f7edf2eeb9634fc2f8dc494d3fdeca48d1c7` has exactly the same tree
(`1330bdad6fe8f5cf1cbafa35a99852e2e71d2998`) as local receipt `7044084`, verified
by Git-data readback, native fetch and a complete zero-diff comparison.

The subsequent SQLite startup-check implementation is original local commit
`5d34f8c990f04d30fc049ae8ea7d1c8a588cc605`, integrated by genuine local merge
`a42862b876ae8d317229ba16520c148a5507e005`, tree
`b12dd767319992b66a374e0ad6b5e8a5a5852090`. Its full server qualification is
recorded separately below. Receipt/provenance edits do not change product code.
The live PR publication receipt must bind the final local tree to the actual
published checkpoint and its own hosted checks; an earlier passing run does not
qualify later source.

The later rate-limiter correction is original source
`6802a20d7104f3f3d81da628c1988b07603b9b92`, integrated without rewriting its
history by `e19d51aed35b13d7ccf77d257425219557997b48`. Its source and tests match
the independently checked blobs. Current integrated qualification remains
source-specific; the earlier SQLite-only full-server result is retained.

## Implementation and separate engineering review

### Prevent duplicate rate-limit credit after backward clock steps

A subsequent worker reproduced a concrete admission bypass: after exhausting a
one-token bucket at time 10,000 ms, observing 9,000 ms rewound the refill marker;
returning to 10,000 ms then granted another token without new forward time.
The actual HTTP regression received 200 where 429 was required. The original
five-case baseline had one pass and four failures.

The correction retains the latest refill time for each bucket. Separate review
also found that the first correction understated retry/reset headers during
clock catch-up. Three revised cases failed against that interim patch. The
final code includes the backward gap while refill is pending, rounds the total
wait once, keeps full buckets at zero reset delay, and preserves admitted
requests' zero retry delay. Available credit, ordinary refill, weighted costs,
capacity and LRU eviction remain supported. Epoch-key rotation, signed-request
time and election freshness are unchanged.

The final Node 24 focused batch passes 18/18; exact Node 22.23.5 passes the seven
new cases, including actual HTTP headers. Separate AI engineering review passes
seven focused cases and twelve independent probes covering 12,000 ordinary
admission comparisons, 20,000 oscillating-clock conservation observations and
200 retry/reset histories. These are nested probe observations, not additional
independent test-case totals. Original commit `6802a20` and integration `e19d51a`
preserve the accepted source, regression test and NOTES blobs.

The related trace entry is conservatively downgraded to partial. Its old IPv6
/64 note is false: canonical /56 grouping already exists. Separate existing
QV-09 section 4.7 gaps remain: export admission is per network bucket rather
than per election, and `logging.ip=off` does not select one shared unauthenticated
bucket. This accounting correction does not silently choose new bucket policy
or claim those scope requirements complete.

### Verify SQLite settings before initialization and migration

The next engineering cycle implements the configured-setting slice of
QV-28-REQ-003 in `5d34f8c`, integrated at `a42862b`. `openDb` reads back foreign
keys, trusted schema, cell-size checking and the busy-timeout result's `timeout`
column. Writers additionally require WAL, the exact requested FULL or NORMAL
synchronous value and secure deletion ON; FAST is rejected. Only the existing
exact `:memory:` schema-helper path accepts SQLite's native MEMORY journal.
File-backed writers cannot use that exception. Read-only DELETE-mode archives
retain their supported settings and bytes.

Identity, schema lineage and migration-policy preflight still precede persistent
PRAGMA changes. Configuration refusal closes the handle before an empty database
is claimed or a migration/backup begins. Independent review found that moving
the original two checks would lose their post-migration protection; real SQLite
fault injection reproduced that regression. The final patch retains both the
new early gate and the original final foreign-key/trusted-schema checks. A
configuration refusal is not a promise that prior writable journal-setting
changes were rolled back.

Before repair, the first 23 regressions produced seven passes and 16 failures.
The review's two additional post-COMMIT cases then failed against the interim
patch (23 passes/two failures); after repair, all 25 pass independently. The
combined DB/migration/archive acceptance batch passes 139/139 on Node 24, and
38 database cases pass on exact Node 22.23.5. Root typechecking passes. The
complete integrated server suite passes 695 tests with one Windows-only skip
and zero failures on `a42862b`.

This does not change schema, dependencies, integrity-recovery policy or native
filesystem durability. Auxiliary native `DatabaseSync` handles remain outside
`openDb`'s configuration gate, so the literal every-connection requirement stays
partial. Historical migration and stable read-only archive protections are
represented accurately in the maintained trace without claiming native crash
qualification or eliminating automatic bootstrap maintenance.

### Authenticate stored checkpoint notes

Local `a25787cd23dd5e37d6efc2749be97a3e02bb7b69` repairs a gap between the
authenticated checkpoint note, its indexed metadata and the recomputed log.
`BoardLog` startup and `selfAudit()` now require strict note parsing, the expected
origin and size, agreement between the signed root and stored root, the correct
recomputed prefix root, and a valid signature under the configured log public
key. Public-key-only readers retain their keyless operation. Inconsistent stored
notes quarantine the log and refuse further appends/signing.

The server audit previously authenticated a note and independently checked its
indexed root without connecting those two roots. It now checks that binding
both in the audit snapshot and for a checkpoint created after an asynchronous
yield. An actual SQLite regression verifies that an audit incident persists
through repair of the note and a server restart; repairing a row alone does not
clear the existing quarantine.

Five new board negative cases and three server cases failed before repair.
Healthy signer/keyless controls remain. Final affected admin, scheduler, SQLite,
server-checkpoint and board-checkpoint execution passes 33 cases; the complete
board suite passes 90. Source review found no remaining blocker in this scope.
The change adds signature work per stored checkpoint at startup/audit, not per
append. It does not change signed bytes, witness policy, custody, freshness or
finality contracts.

### Honor the production ES2020 syntax floor

Local `4560f5ee2f5e008c308a9aaddafd9c0d46f2581a` changes the common production
build target from ES2022 to ES2020, following QV-13-REQ-044. Application entries,
shared/lazy chunks, the sealing worker and standalone verifier all use this
floor; the independent bootstrap retains ES2015. The production-artifact test
checks every emitted JavaScript asset and the embedded verifier script, with
positive controls distinguishing newer class fields/logical assignment from
valid ES2020 BigInt/optional chaining. It failed against the former output.

All 27 focused build, lazy-load, bootstrap, precompiled-message and built-worker
cases pass. Independent review repeated five build cases and measured the
unchanged budgets: 197,072 gzip bytes across application JavaScript, within
204,800; the entry is 56.8 KiB within 110 KiB; the standalone verifier is 205,195
bytes within 409,600. Build ID is `11beedc3e405`. SRI, CSP, reproducibility and
worker sealing parity remain covered. The draft QV-19 build overview still says
ES2022; this implementation follows the explicit compatibility floor rather
than changing a protocol or weakening a budget.

Actual Chromium capability and demo runs pass. Lowered syntax does not by itself
qualify old runtime APIs, particular supported versions, physical devices or Tor.
The existing SubtleCrypto and worker-integrity design boundaries remain open.

### Recover the exact archive text/shape refusal repair

Local `79d6fba1e0e0fbb3f65d11de66970df5c9c15ac0` reconstructs the exact
[previously recorded archive repair](https://github.com/djshellshoxxx/quietvote/pull/71#issuecomment-7256400833).
`verifier-py/qv_verifier/archive.py` changes from blob
`2a0044c1b1a239ecc413ae28fd1738d1c394fa9e` to the byte-identical recorded postimage
`f64ac919c1c10fb231b60470a3f83b1e8ca65e5e`. Non-ASCII ustar names, invalid UTF-8
checkpoint notes and malformed nested manifest/log-key containers now produce
the existing controlled `E_ARCHIVE` input error. Checksums, framing, size limits,
signed processing and verdict policy remain unchanged.

The new regression file uses complete frozen election/board fixtures and actual
implementations, including checksummed ustar files. Before repair six negative
subcases raised raw Unicode, type or missing-key exceptions; both positive
controls passed. The final archive suite passes 12/12, full Python discovery
274/274, and the frozen runner 290/290 with zero NOT-IMPLEMENTED. The vector JSON
contains 290 distinct `(file, vid, op)` identities across 55 files and 25
operations. These reconstructed tests are not claimed to be byte-identical to
the earlier unpublished tests or to recover the later 17-path kit.

### Isolate the actual-server CLI test by process

Local `4e14fc3d3328eeb2927aa514df152caccc8c1d00` changes only the actual-server
case in `packages/cli/test/export-verify.test.ts` and its notes. Each command now
starts the shipped CLI asynchronously in a child process, so synchronous client
verification does not block the reference server's event loop or reuse another
CLI invocation's HTTP pool. Test cancellation reaches the child. Spawn,
cancellation and output-limit errors reject rather than becoming ordinary CLI
exit statuses. The 120-second case limit, transport deadlines, private-file,
independent-pin, no-overwrite and derived-record refusal assertions remain.

The exact integrated case passes on Linux Node 24.22.3 (33.467 seconds) and
22.23.5 (78.025 seconds), sequentially and without changing the test bound. A
separate Node 22 loopback probe reproduced a stale pooled connection reset after
synchronous work beyond the server keep-alive window. This supports process
isolation but does not prove the earlier Windows failure's precise cause.
Production transport is unchanged; native Windows qualification remains required.

### Bind the verifier browser fixture to the appended response

Local `e20fc0e5ac814bae993f9ef1b3e30041fbf7df23` repairs a separately demonstrated
race in the gated-chart browser fixture. The previous URL-only response matcher
could select an empty tail read already snapshotted when the live stream connected.
Both subsequent event hints could then coalesce into one legitimate reread:
the product incorporated the append, but the test waited for a third request
that was no longer owed.

A controlled HTTP/SSE probe used the actual ApiClient, LiveElection, FakeBoard
and a signed appended record. The old selector chose the first empty response,
requested cursors 21/21 and reached 22 records with zero product errors but no
new-end request. Requiring the appended sequence in the response chose the
second response and produced cursors 21/21/22, with the same correct record count
and zero errors. This demonstrates the fixture defect; it does not prove that
the earlier uninstrumented browser timeout had this precise cause.

The existing browser regression now requires HTTP 200 and the actual appended
sequence before emitting the next hint. It retains the new-end response check,
gated chart load, final failed-verification/no-table assertions and every timeout.
Separate review accepted the change; root typechecking passes, and the corrected
actual verifier journey passes all 29 checks on Chromium 143 in 54.961 seconds.
The final complete runner is qualified separately below. No product retry,
transport, live-update or lifecycle policy was changed.

### Preserve current main and the separate demo

Local merge `4ba9b0ea10b09d8f5d0826c09e0592545466fd4b` reconciles main `aad5412`
with the existing candidate. Demo, assets, wiki pages and the root entrypoint
remain byte-identical to main. The README overlap retains current demo branding,
screenshots and setup while clearly distinguishing the concept demo from the
experimental implementation and preserving the existing license/disclosures.
Independent review found no lost source in the reconciliation. Actual demo
tests pass 9/9, including the 320-pixel enlarged-text footer, focus behavior and
the no-external/API-request boundary. No promotion to remote main or deployment
is performed.

### Correct the existing requirement trace

Seven maintained trace entries now describe implemented behavior instead of
retaining obsolete absence claims. The first cycle corrected capability/bootstrap,
checkpoint and six-hour scheduler entries. QV-18-REQ-012 stays partial: detecting
a coherent whole-disk rollback still needs newer external evidence, and native
crash durability is unqualified. The SQLite cycle corrects QV-28-REQ-003, -010
and -015 for actual startup readbacks, verified migration backups/invariants and
native read-only terminal handles. All three remain partial; auxiliary handles,
historical-release/native qualification and automatic bootstrap maintenance are
explicit limits. The rate-limit entry also records actual /56 grouping, tested
clock accounting and the remaining export/anonymous-bucket scope gaps; it is
partial. No other maintained status, note or requirement text changed. The existing generated matrix, summary and gap files were
refreshed; their additional differences are source locations and links derived
from previously unreflected annotations. All 730 requirement identities remain.
Structural trace checks pass; these classifications are not executed-test counts
or a claim that the release coverage gate is satisfied.

## Executed integrated verification

The environment uses Linux Node 24.22.3, exact supplementary Node 22.23.5 and
Python 3.12.16. Locked npm dependencies were installed with lifecycle scripts
disabled; two pinned Noble packages and 132 verbatim files were verified. The
Python verifier uses only the standard library. Temporary Chromium 158.0.8127.0
is outside the repository; the later full run also uses Chromium 143.0.7499.0,
in the same Chromium 143 release line as the installed Playwright version.
Playwright 1.57.0 declares Chromium 143.0.7499.4; the temporary local binary is
143.0.7499.0 and is not the exact pinned build. The earlier hosted browser job
actually downloaded and passed with the declared 143.0.7499.4 build. No repository
dependency or lockfile was changed for testing.

| Check | Observed result | Scope |
| --- | --- | --- |
| Root TypeScript check through SQLite gate | Pass | First-cycle and SQLite-gate source |
| Current integrated TypeScript check | Incomplete; compiler processes received SIGKILL without a diagnostic | `e19d51a`, serial Node 24 and Node 22 attempts; unchanged compiler/configuration |
| Rate-limiter focused acceptance | Node 24: 18/18; Node 22: 7/7; zero skips | Actual HTTP refusal/recovery/headers and ordinary controls |
| Independent limiter acceptance | 7/7 focused plus 12 probe wrappers; zero skips | Accepted final blobs; probe observation counts are not summed as unique tests |
| Latest integrated server invocation | Failed: 550 pass, 22 fail, one Windows-only skip; 573 reported tests; exit 1 | Clean `b324c8c`, tree `ba3dbf9a`; 268.828 seconds. File failures prevent complete case coverage. |
| Latest integrated browser invocation | Failed/incomplete: two journeys failed, third interrupted, 15 unexecuted | Application source at `b324c8c`; temporary Chromium 143.0.7499.0. Owned session interrupted with exit 130; runner exit unobserved. |
| Complete server suite after SQLite gate | 695 pass, zero fail/cancel/todo, one Windows-only skip; exit 0 | Clean `a42862b`, tree `b12dd767`; 460.982 seconds |
| Earlier complete server suite | 670 pass, zero fail/cancel/todo, one Windows-only skip; exit 0 | Clean `7044084`, same tree as first publication `4110f7e`; 471.125 seconds |
| SQLite DB/migration/archive acceptance | 139/139; zero skips | Node 24; includes new gate cases and existing real migration/archive paths |
| SQLite focused supported-Node acceptance | 38/38; zero skips | Exact Node 22.23.5; `db-open` and `db-pragmas` |
| Independent SQLite new-suite verification | 25/25; zero skips | Final reviewed blobs, actual SQLite settings; Node 24 |
| Complete board suite | 90/90; zero skips | Startup, audit, ordinary log and independent Merkle cases |
| Affected server/board audit and scheduler batch | 33/33; zero skips | Includes the nine new board/server cases; overlaps the board suite |
| Focused production web build/runtime tests | 27/27; zero skips | ES2020 assets, bootstrap, lazy loading, worker and message compilation |
| Complete web suite | 556/556; zero skips | 315.408 seconds on combined application source |
| First-cycle required production browser journeys | All 18 pass; exit 0; no reported skips | Corrected fixture at `e20fc0e`, Chromium 143; 205.136 seconds |
| SQLite-cycle required production browser journeys | Failed: 16/18 journeys pass; all 18 execute, no reported skips | Source `a42862b`, Chromium 143; stale-file verifier timeout and server-page crash, 216.534 seconds |
| Earlier required browser attempts | Each completed 17/18 successfully; both failed | Chromium 158: main journey renderer crash. Chromium 143: verifier response timeout. No skipped groups. |
| Isolated main browser journey | 14/14 substeps pass, exit 0 | Chromium 158; includes the previously crashed lost-response recovery |
| Isolated verifier browser journey | Failed with an earlier page crash | Chromium 143; did not reach the response-timeout scenario |
| Corrected isolated verifier browser journey | 29/29 checks pass, exit 0 | Chromium 143; body-qualified response matcher, 54.961 seconds |
| Actual browser capability journey | Eight scenarios pass | Chromium 158; required and optional capabilities |
| Actual demo browser suite | 9/9; zero skips | Separate concept demo |
| Actual-server CLI export | 1/1 on each Node 24 and 22; zero skips | Linux; native Windows remains separate |
| Archive Python suite | 12/12; zero skips | Includes the five new regression methods |
| Complete Python unittest discovery | 274/274; zero skips | 228.433 seconds; includes the archive suite |
| Complete frozen Python vectors | 290 PASS, zero FAIL/NOT-IMPLEMENTED | 48.615 seconds; complete fixture inventory |
| Python import boundary | Zero findings across 26 runtime modules | Standard-library/local dependency boundary |
| Root and demo locked dependency audits | Both exit 0; zero reported vulnerabilities at every severity | Current npm advisory results; no dependency/lockfile change |
| Lockfile, dependency and vendor checks | Pass; two existing D-97 deviations remain reported | 35 registry entries, eight workspaces, two pinned packages/132 files |
| Workflow action pins | Pass, six workflows | Existing guard unchanged |
| Documentation, trace and claims | Links/structural trace pass; zero claim findings | Existing handoff and generated trace refreshed; no coverage-completion claim |
| Current-tree secret scan | Complete; zero findings across 1,675 text files before final evidence/source archival | Eight binary exclusions recorded; raw evidence reviewed separately before archival |

The complete server command is `npm test -w @quietvote/server -- --test-concurrency=1`.
The SQLite-cycle invocation recorded clean before/after HEAD/tree, reviewed
source blobs and the dependency-lock hash. Its 72,241-byte log has SHA-256
`8f2946d3f323feef5d27a498075f03c71b0915e864bdd5083eb18bff90643157`.
The sole skip is "Windows case aliases use native spelling without weakening
lock exclusivity." The earlier 69,820-byte server log has SHA-256
`97552547fc62d234e93a5616cde7cc0a27907b54c8d24f0c3f94f26dace63f4a`.
A transient execution-service outage prevented an earlier preflight from issuing
any test command; it was not a started or successful test run. Both subsequent
complete invocations have explicit zero exits and final summaries.

Counts overlap and are not additive. Independent AI engineering reviews cover
the SQLite gate, checkpoint source, production output, archive recovery, CLI
test, browser fixture and main reconciliation. They do not replace formal human or cryptographic review.

### Failed and incomplete attempts retained

- The last integrated browser invocation started three of eighteen journeys.
  `run` completed with two passing/twelve failing substeps after an organizer
  wait timeout, a navigation page crash and cascading closed-page failures.
  `help` later failed while creating a page. `a11y` recorded repeated page
  crashes without reaching a completed summary. The coordinator stopped this
  owned invocation through the supported session interrupt once recurring
  crashes and stalled progress made useful qualification unavailable.
  Session exit 130 is observed; the aggregate runner's own exit remains
  unobserved. Two complete journeys failed, one is incomplete, and fifteen
  were unexecuted. They are not relabeled as skips or passes. No assertion,
  launcher flag or product/test deadline changed; no retry followed.
  All 950 scoped source hashes stayed unchanged. The 3,743-byte partial log
  has SHA-256
  `37c6b3455e020c89106f998feb9e2b5acc16dc1fee94a4274691d4a521a35115`.
  The receipt's 447.827 seconds is the post-stop capture interval, not an
  observed aggregate-test duration. No common cause for the browser crashes,
  server failures and compiler terminations is established. Current-source
  hosted execution with the declared pinned browser remains required.


- The final integrated server invocation on clean `b324c8c` completed with
  550 passes, 22 failures and one Windows-only skip (573 reported tests), exit 1
  after 268.828 seconds. Twenty failures are file-level `test failed` records
  with no exit code/signal. Two named archive/registry replay cases fail during
  setup because a supplemental crash child does not return expected code 73;
  their helper discards the actual exit code/signal. No failure block reports
  SIGKILL, SIGTERM, OOM or an AssertionError diagnostic. A shared memory or
  application cause is unproven. This failed aggregate does not qualify the
  final source or inherit the earlier 695-pass result.
  The 62,118-byte raw log has SHA-256
  `cb23b243716417dd087d86d9e58741312cfe15387777ddf9acf64fb3d854e1aa`.
  Clean before/after HEAD/tree, five reviewed blobs and lockfile match.
  A subsequent single isolated TAP invocation of the affected
  `registration-review.test.ts` passes 8/8 on exact current application source
  `6802a20`, with no skip/failure in 2.473 seconds; therefore no older-source
  comparison was run. It does not explain or replace the aggregate failure.


- The limiter worker's initial root typecheck was killed with exit 137. A
  subsequent serial `npm run typecheck` on `e19d51a` was also killed (0.745 s),
  without a TypeScript diagnostic. A bounded diagnostic invoked the same compiler
  and unchanged project options directly with a 512 MiB heap limit; it received
  SIGKILL in 0.808 s after an observed peak RSS of 146,472 KiB. The supported
  Node 22.23.5 alternative also received SIGKILL (11.153 s, observed peak RSS
  123,024 KiB). No compiler/configuration assertion was weakened, and no memory
  cause is established. These attempts do not qualify the final source; its
  source-specific hosted compiler remains a required gate.


- The first SQLite-cycle browser invocation on `a42862b` ran all 18 journeys
  and passed 16. The verifier timed out at its unchanged 30-second wait for the
  replacement bad-file result, before the delayed old file read was released.
  The server group passed three cases, then recorded `page.goto: Page crashed`
  in its organizer-ceremony case. These are distinct from the repaired SSE
  response-order fixture. The 15,184-byte log has SHA-256
  `3d4a70c922cdb25d6abceefaaea832cab504472967076227620d778b250e549a`.
  All 949 application/script/test/vector/vendor/config file hashes were
  unchanged. No renderer or timeout cause is established. A temporary missing
  Chromium executable was restored from the already-installed exact package
  before this run; that preflight issued no browser test and is not a pass.
  A source-first investigation then ran one isolated actual-build diagnostic
  of both delayed-read replacement cases. Both passed in 6.180 seconds, with
  no page errors/crashes and correct change-before-click ordering; the rejected
  replacement stayed authoritative after old-read success and rejection. The
  exact unchanged organizer-ceremony case separately passed 1/1 in 5.140 seconds;
  its other three file-level cases were unexecuted by the diagnostic. Neither
  pass replaces the failed aggregate or establishes a resource/renderer cause.


- The first required 18-journey run on Chromium 158 passed 17 journeys and hit
  `locator.click: Target crashed` during the main journey's lost-response
  recovery case. This is a failed aggregate run, not a complete browser pass.
  That unchanged journey passes all 14 substeps in isolation (14.134 seconds).
  A second complete run on Chromium 143 passes 17 journeys but the verifier
  times out at its unchanged 30-second response wait during a gated chart load.
  Its isolated retry instead crashes a page earlier (8.735 seconds). No renderer
  cause or out-of-memory conclusion is established; the verifier response-order
  condition was subsequently reproduced and corrected as a separate fixture
  defect, with a passing 29-check isolated journey. Both earlier complete runs executed
  all 18 groups without skips and remain failures. The corrected full run on
  `e20fc0e` then passed all 18 journeys in 205.136 seconds; no earlier failure is
  relabelled as a pass and no renderer-crash cause is inferred.

- The initial archive composition had 11 passes and an unchanged 90-second CLI
  timeout. The final 12-case and full 274-case runs pass that case unchanged.
- An early adjacent audit batch passed 14 cases and failed two admin fixture
  assertions during an execution-service disruption. The correctly named,
  integrated 33-case rerun passes; the failed attempt is not counted as a pass.
- An original Node 22 diagnostic run reached its external 180-second cap, and
  a separate in-process mechanism probe reached an external 60-second cap.
  Neither is a successful suite or a proven Windows root cause.
- The direct Playwright-pinned browser download was denied. Temporary Chromium
  binaries obtained outside the repository ran the recorded actual scenarios;
  their versions and failures are distinguished above. The broader supported
  browser/device/Tor matrix is not qualified.
- Scratch disk exhaustion briefly prevented a notes copy. Reproducible caches
  from retired worktrees were removed, the file was restored from its source,
  and the final whitespace/status checks passed. No unique source was discarded.

## Hosted, source-preservation and release boundaries

The first published checkpoint `4110f7e` triggered
[required CI 47027663216](https://github.com/djshellshoxxx/quietvote/actions/runs/47027663216).
At the recorded December 2, 7:33 p.m. Pacific snapshot, its 27 required jobs had
no assigned runners and remained queued; optional coverage was skipped. Its
Windows Node 22 CLI/board job therefore had no execution result. Claims, visual,
secret-scan and demo runs were also queued. PR-body edits can cancel and replace
queued DCO runs through the existing concurrency rule; cancellation is not a
DCO pass. Later source publication requires its own current-head result.

A later December 2, 8:24 p.m. Pacific readback found first-publication
`4110f7e` had completed the hosted production-browser, typecheck/supply-chain,
vector/Python/build and Windows Node 24 protocol/verifier jobs successfully;
visual, demo and claims workflows also passed. The browser log shows all 18
journeys and checkout of `0e140b1366969f53eeffd23a7b5b40e69a27b749`. Git readback
confirms that merge has main `aad5412` and candidate `4110f7e` as parents and the
same complete tree `1330bdad6fe8f5cf1cbafa35a99852e2e71d2998`. Most required
matrix jobs, including Windows Node 22 CLI/board, still lacked a completed
result. These earlier-source passes do not qualify the added SQLite/limiter
source or replace its locally failed browser attempt.

At the starting head, [CI run 46635765308 attempt 3](https://github.com/djshellshoxxx/quietvote/actions/runs/46635765308)
has 26 successful required jobs and a cancelled Windows Node 22 CLI/board job
whose log contains an explicit actual-server export failure; optional coverage
was skipped. The [earlier completed Windows job](https://github.com/djshellshoxxx/quietvote/actions/runs/46635765308/job/142677294674)
records the server-request failure before private-file publication; the cancelled
attempt does not retain that final error detail. This is not evidence of a native custody defect. These old-source
results do not qualify the new checkpoint or establish its Windows outcome.

The starting [DCO run](https://github.com/djshellshoxxx/quietvote/actions/runs/46638149166)
accepted 219 of 562 commits and flagged 343 with one or more overlapping
author/sign-off/format findings. Local commits retain genuine Codex authorship
and sign-offs. Native Git publication has no write credentials; the connected
publisher selects its account author and cannot preserve local author metadata.
Any exact-tree draft publication must preserve the genuine source history and
explicitly retain that author-match gate. No account holder's attestation is
invented. Formal approvals and the appointed security reviewer remain absent.

The historical first-cycle bundle is preserved at immutable publication
[`4110f7e`](https://github.com/djshellshoxxx/quietvote/blob/4110f7edf2eeb9634fc2f8dc494d3fdeca48d1c7/docs/provenance/quietvote-continuation-20261202.bundle).
It contains original history through `10cf1a9`, is 43,823 bytes and has SHA-256
`e7407c5eae3321daab7c1dfbc782b3db0ec7ac250e506555aa71cbe741fa7231`.
The [current source bundle](../provenance/quietvote-continuation-20261202.bundle)
and [recovery instructions](../provenance/README.md) preserve the later genuine
local implementation/review history and state its prerequisites. The final
archive-metadata commit stays outside its own bundle. The PR receipt binds the
complete local/published tree without inventing account-holder attestations;
first publisher `4110f7e` has a verified `DCO_AUTHOR_MISMATCH`.

The [verification evidence archive](../provenance/quietvote-verification-evidence-20261202.zip)
preserves 44 immutable logs/receipts/diagnostic sources plus a per-file manifest.
It is 492,181 bytes, SHA-256
`9cc1a7eb4c1f82f9c85cf2588f36039b0758ef11b98544f0a8a07234952cf13d`.
CRC, original-byte comparisons and recorded hashes were checked. The manifest
explicitly identifies older logs without contemporaneous source/exit receipts
and the absent standalone artifact for the reported independent 25-case DB
review. It preserves the failed final gates without inventing their cause.

The latest missing Python artifact is
`quietvote-strict-proof-fixture-qualification.zip`, SHA-256
`ce04e043d41ab34c2d4d6c659d625b1d1380192583908d57e3706b425cb5d06c`, described in
[the later handoff](https://github.com/djshellshoxxx/quietvote/pull/71#issuecomment-7364405768).
It was not in the available files, and its recorded projected trees/blobs were
unavailable from GitHub. Its later 17-path resource, runner, proof, DKG and
adapter changes are not integrated here. Recover the exact kit before replacing
those paths; the recovered archive slice is only the exact earlier postimage.
The complete frozen 20-voter fixture is present and hash-verified; the final
290-vector run does not inherit the earlier partial-environment fixture omission.

Existing PR #71 remains canonical. Historical PR #27 and all original branch
tips are preserved; no new remote branch or PR is needed. Main remains `aad5412`.
The [unfinished-work ledger](UNFINISHED_WORK.md) retains governed manifest and
ratification, membership recovery, challenge/FINAL, authenticated time/freshness,
strict final-server derived-record compatibility, durable custody, native ACLs,
device/browser qualification, translations and formal release evidence. The held
background-runtime investigation and excluded protocol features remain held.

## Next execution handoff

1. Read live PR #71 and its latest exact-tree publication receipt; preserve any
   concurrent changes. Final integrated compiler attempts are incomplete and
   the full server gate failed. Diagnose actual current-source failed-worker
   exit codes/signals (use TAP or finite child-exit diagnostics), repair a
   demonstrated defect or recover execution capability, then requalify. Read the current-source Windows Node 22 CLI/board result
   and all other required jobs. Resolve the browser gate with source-bound
   evidence: the verifier response-order fixture is repaired, while the earlier
   renderer crashes have no established cause. Reproduce before changing source.
2. Keep the actual-server test's separate shipped-CLI process boundary, fixed
   deadlines and custody assertions. A Linux pass does not close Windows, and
   a cancelled job with a failed case is not a successful qualification.
3. Do not repeat the completed SQLite startup readbacks, rate-limit clock
   accounting, note/root authentication, ES2020 target or exact archive repair. Recover the named latest Python kit if available, verify its
   checksum/postimages, review its full 17-path delta, then run full unit and
   all 290 frozen vectors without missing identities or NOT-IMPLEMENTED cases.
4. While external gates are blocked, choose the next adopted unowned slice from
   the existing ledger. The known QV-09 section 4.7 export-per-election and
   no-IP-logging shared-anonymous-bucket mismatches need contract/source
   reconciliation and actual admission/header regressions before integration. Unclean-start/control-database integrity needs its
   failure policy; do not invent held governance, freshness or author contracts.
5. Use isolated workers, actual tests and independent review. Update the existing
   run state and this continuation chain; publish to the existing draft only by
   a fresh expected-head, non-force update. Main requires every formal gate.

QuietVote remains experimental, unaudited and not for real elections.
