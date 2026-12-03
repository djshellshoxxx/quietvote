# QuietVote continuation — December 2, 2026

This continuation repairs concrete integrity, compatibility and input-handling
defects in the existing experimental candidate, [PR #71](https://github.com/djshellshoxxx/quietvote/pull/71).
The starting candidate is `f74883a756cbf24b2f215bd7bf8c055bbabd1997`, tree
`ad7e59767cb26dbba8106ec9110b0ed9c694201c`. Current main is
`aad54123144534478e4e0a70a6c10342dbbbba80`. All implementation changes below are
composed at local `4e14fc3d3328eeb2927aa514df152caccc8c1d00`; the later browser
fixture correction is `e20fc0e5ac814bae993f9ef1b3e30041fbf7df23` and does not
change product code. Later receipt/provenance commits likewise do not change
application code. The PR publication receipt
must bind the final local tree to any published checkpoint and its own hosted
checks. An earlier passing run does not qualify this new source.

## Implementation and separate engineering review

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

Three maintained trace entries now describe the implemented capability/bootstrap,
checkpoint checks and six-hour scheduler instead of retaining obsolete absence
claims. QV-18-REQ-012 is conservatively classified as partial: detecting a coherent
whole-disk rollback still depends on newer external evidence, and native crash
durability remains unqualified. No other maintained status, note or requirement
text was changed. The existing generated matrix, summary and gap files were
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
matching the installed Playwright release's Chromium version. No repository
dependency or lockfile was changed for testing.

| Check | Observed result | Scope |
| --- | --- | --- |
| Root TypeScript check | Pass | Combined application source |
| Complete board suite | 90/90; zero skips | Startup, audit, ordinary log and independent Merkle cases |
| Affected server/board audit and scheduler batch | 33/33; zero skips | Includes the nine new board/server cases; overlaps the board suite |
| Focused production web build/runtime tests | 27/27; zero skips | ES2020 assets, bootstrap, lazy loading, worker and message compilation |
| Complete web suite | 556/556; zero skips | 315.408 seconds on combined application source |
| Final required production browser journeys | All 18 pass; exit 0; no reported skips | Corrected fixture at `e20fc0e`, Chromium 143; 205.136 seconds |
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
| Current-tree secret scan | Complete; zero findings across 1,673 text files before the source archive | Existing binary exclusions remain; original source checked before archival |

Counts overlap and are not additive. Independent AI engineering reviews cover
the checkpoint source, production output, archive recovery, CLI test and main
reconciliation. They do not replace formal human or cryptographic review.

### Failed and incomplete attempts retained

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

The [verified source bundle](../provenance/quietvote-continuation-20261202.bundle)
preserves original local history through `10cf1a996dc5c004bf5713761de585ef7c36745d`.
It is 43,823 bytes with SHA-256
`e7407c5eae3321daab7c1dfbc782b3db0ec7ac250e506555aa71cbe741fa7231`.
[Recovery instructions](../provenance/README.md) name the two existing parent
prerequisites. The archive-metadata commit follows the preserved tip; the final
PR receipt records its exact local/published tree comparison separately.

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
   concurrent changes. Read the current-source Windows Node 22 CLI/board result
   and all other required jobs. Resolve the browser gate with source-bound
   evidence: the verifier response-order fixture is repaired, while the earlier
   renderer crashes have no established cause. Reproduce before changing source.
2. Keep the actual-server test's separate shipped-CLI process boundary, fixed
   deadlines and custody assertions. A Linux pass does not close Windows, and
   a cancelled job with a failed case is not a successful qualification.
3. Do not repeat the completed note/root authentication, ES2020 target or exact
   archive repair. Recover the named latest Python kit if available, verify its
   checksum/postimages, review its full 17-path delta, then run full unit and
   all 290 frozen vectors without missing identities or NOT-IMPLEMENTED cases.
4. While external gates are blocked, choose the next adopted unowned slice from
   the existing ledger. Unclean-start/control-database integrity needs its
   failure policy; do not invent held governance, freshness or author contracts.
5. Use isolated workers, actual tests and independent review. Update the existing
   run state and this continuation chain; publish to the existing draft only by
   a fresh expected-head, non-force update. Main requires every formal gate.

QuietVote remains experimental, unaudited and not for real elections.
