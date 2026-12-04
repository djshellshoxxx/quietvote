# QuietVote continuation — December 1, 2026

This continuation completes additional accepted implementation slices in the
existing experimental application candidate, [PR #71](https://github.com/djshellshoxxx/quietvote/pull/71).
It starts from `032c152ed341da7631a93c6e9bbd3413bd107a7a` and preserves the
separately merged concept demo and its publishing correction through main
`5488f58139881e89705284aa1dc1279a8bccde5e`.
The PR publication receipt binds the final local source tree to the published
commit and records that exact source's hosted qualification.

## Implemented scope

### Browser capability admission — QV-13-REQ-044

An independent ES2015 bootstrap checks BigInt, typed arrays, a usable random
source, dialog methods, module scripts and HTML templates before it loads the
application. An unsupported browser retains visible guidance and the existing
CLI fallback. The existing SRI-bound module is cloned from an inert template;
there is no new script URL assignment or Trusted Types policy. CSP remains
unchanged. IndexedDB and SubtleCrypto remain optional at startup so the existing
session and read-only paths stay available.

Source: local `0494b81`; [implementation and execution receipt](../reports/browser-capabilities-20261201.md).
The application target remains ES2022. ES2020 target alignment, the supported
browser/version matrix and Tor qualification are separate unfinished parts of
the broader requirement.

### Voter backup confirmation — QV-02-REQ-011 / QV-04-REQ-006 / QV-10-REQ-021

Invitation enrollment now requires either an authenticated saved-key restoration
that matches the complete current public key, or an initially unchecked risk
acknowledgment followed by an explicit continue action. Creating, unlocking or
downloading a key alone does not satisfy this gate. Successful existing file
import and recovery-code restoration count as restoration evidence.

The client stores only `restored` or `waived`, bound to the full board/election
context and public key. The settings transaction must commit and the originating
key/view must remain current before enrollment can proceed. Backup checking uses
the existing authenticated QVKEY1 parser/unwrap, limits input to 64 KiB, wipes the
decrypted seed, and never replaces or rewraps the active key. Inputs clear before
asynchronous work and when the key view is retired. The registration request is
unchanged and contains no backup/waiver metadata.

Source: local `089e5d3` and announcement correction `a4755c1`, preserving the
original lane commits `f8051c7` and `24f3c02`. Returning
voters without an invitation retain their existing flow. Explicit session-only
storage still requires its separate Download action after either acknowledgment.
An acknowledgment is a local user-flow record, not proof of durable off-device
custody or a recovery guarantee. Five translation catalogs remain unreviewed and
unoffered; their existing review requirements were preserved.

### Scheduled election-database integrity — QV-28-REQ-020

Election databases receive hourly `PRAGMA quick_check(1)` scans. Six-hour audits
and operator audits perform `PRAGMA integrity_check(1)` before the existing log
audit. The existing FIFO runner limits each group to one pending sweep without
letting queued quick checks starve a due full audit. Cancellation is rechecked
after asynchronous runtime acquisition and after the log audit.

Failed or unavailable checks return fixed, sanitized diagnostics and quarantine
native elections. Imported-mirror failures are reported without quarantine
writes. If
election-local incident persistence fails, the runtime immediately refuses work
and retains the forced-quarantine flag in the independent control registry when
that registry is writable. Clearing quarantine also requires a full SQLite check.
Healthy scheduled archive and imported-mirror checks retain their existing
keyless read-only handling and unchanged database bytes. A failed native archive
check can persist quarantine and alerts through the existing maintenance path.

Source: local `5b137cb`. The `(1)` limit bounds diagnostics, not query duration;
synchronous SQLite scans cannot be cancelled mid-query. Post-unclean-start
detection/auditing, control-database integrity and its failure policy, and native
crash durability remain unfinished.

### Recovered native archive and migration portability

Six exact file postimages were recovered and checked against the existing
[portability handoff](https://github.com/djshellshoxxx/quietvote/pull/71#issuecomment-7274530770).
Archive subprocess preloads retain `file:` URLs on Windows. Direct preflight
fixtures provide the native-resolved root expected by production containment.
Regular backup, manifest and archive files use writable descriptors for flushes.
Directory synchronization, containment, custody, publication order and failure
behavior were preserved.

Source: local `c62d1fa`. The changes address concrete portability defects; Linux
execution does not establish Windows/macOS qualification or explain every earlier
Windows server failure.

### Main/demo reconciliation

The separately authorized [PR #82](https://github.com/djshellshoxxx/quietvote/pull/82)
was merged to main during this continuation. Local merge `983c828` preserves it
without conflicts. Its demo branch `b855f9da53ce3d0add8992c81e6989bdf5d115b3` has
the same full tree as squash commit `1eb4ae88838169f47ddb6db291db6e0742253dd8`.
Local `8700eb6` converts the demo workflow's branch lists to equivalent block
syntax accepted by the existing action-pin guard. The concept demo is separate
from the election backend and cryptographic implementation. A merge alone is not
a Pages deployment receipt.

The concurrent [PR #83](https://github.com/djshellshoxxx/quietvote/pull/83) later
merged as `5488f58139881e89705284aa1dc1279a8bccde5e`. Local merge `dfb98a8`
preserves that correction without conflicts, including the root redirect,
existing main/root Pages source and the removal of the competing custom
uploader/deployer. Its full tree equals demo tip
`d71ace64ece00cd3847e1030ea4f442514bc1937`. The candidate's demo and root entrypoint
are byte-identical to that main commit; the workflow retains equivalent block
branch lists and passes the pin guard. All application packages, scripts and
Python files are unchanged from the tested application source `a4755c1`.

## Executed local qualification

The prepared environment uses Node 24.22.3 and Python 3.12.14. Locked dependencies
were installed with lifecycle scripts disabled, then the two pinned Noble
packages and 132 verbatim vendor files were verified. Python verifier requirements
remain standard-library-only. The temporary Chromium installation is outside the
repository and does not change its package dependencies or lockfile.

| Check | Observed result | Scope |
| --- | --- | --- |
| Native migration backup, retention, preflight and archive tests | 93/93 pass; zero skips | Recovered native source on Linux |
| Full TypeScript verifier suite, serial execution | 65/65 pass; zero skips | Integrated native/browser/storage composition |
| Affected server admin, audit scheduler and SQLite scheduler tests | 24/24 pass; zero skips | Integrated admin/storage code |
| Actual browser capability journey | Eight scenarios pass | Chromium 143.0.7499.0 with unchanged repository launch flags, CSP and Trusted Types |
| Full web suite | 555/555 pass; zero skips | Final application source `a4755c1`, including backup and announcement correction |
| Required production browser runner | All 18 journeys pass; no reported skips | Final application source `a4755c1`; actual Chromium, including the real-server backup flow |
| Root TypeScript check | Pass | Final application source `a4755c1` |
| Repository tooling | 176/176 pass; zero skips | Composition including the demo merge |
| Workflow tooling | 22/22 pass | Action-pin, workflow-input and required-journey runner regressions |
| Actual action-pin guard | Pass, six workflows | Includes the repaired demo workflow |
| Lockfile lint and dependency boundaries | Pass with the existing two D-97 deviations reported | No new dependency or package-layer change |
| Source, documentation and claim checks | Secret scan complete with zero findings; relative links, requirement traceability, claim lint and whitespace pass | Final code and updated handoff; no claim of complete coverage or formal assurance |

Counts from focused and complete suites overlap and must not be added as unique
tests. The subsequent main reconciliation changes only the separate demo,
its workflow and README; the tested application files remain byte-identical.

### Failed or incomplete attempts retained

- The first parallel verifier run encountered an archive child timeout under
  concurrent host load and was stopped. The completed serial run above passes
  all 65 cases; no timeout or assertion was weakened.
- The browser lane initially found a Chromium wrapper with no binary, and its
  first typecheck was killed with exit 137. Pinned browser downloads were
  unavailable in this environment and a system installation lacked permission.
  A temporary Chromium binary subsequently ran all eight actual capability
  cases, and the integrated typecheck passed.
- The broad server attempt reported 268 passing checks before its execution
  session became unavailable. It has no final suite result and is not a pass.
  The directly affected admin/audit files then completed all 24 cases above.
- The first full web composition completed 552 passing checks and one failure:
  the new backup feedback node duplicated the shell's live-region contract.
  The implementation now uses the existing shared polite/urgent announcer with
  current-key/view and message guards. The unchanged accessibility contract and
  new delayed/replacement/storage-failure regressions pass; the complete corrected
  suite result is reported above. All 18 browser journeys passed on the earlier
  composition and were rerun after the correction for a final-source result.

## Independent engineering review

Separate AI workers reviewed the scheduled SQLite implementation, browser
bootstrap, native portability changes and their composition through `8700eb6`.
The storage review identified a cancellation boundary after asynchronous
acquisition; the final code fixes it and adds a distinguishing regression.
The subsequent source review found no remaining blocker in that reviewed scope.
These are bounded engineering reviews, not formal human approvals or independent
cryptographic assurance.

A separate worker reviewed the backup helper, storage transaction, actual app
gate and browser assertions, independently executing six helper regressions.
That review prompted immediate clearing of captured input fields, which was
fixed and retested. The actual app suite passed 25 cases, including eight new
backup/lifecycle cases; the real-server registration journey passed with no skip.
No blocking finding remained. Aggregate evidence above qualifies the combined
source separately from these lane-specific checks.

The full-suite live-region finding triggered a second independent review. It
also caught a duplicate unguarded generic error announcement in the new backup
handlers. The final correction removes that path and guards each delayed notice.
The reviewer independently passed seven accessibility cases and three selected
actual-app notice regressions; the owner passed all 17 focused cases. No broader
announcer API or accessibility requirement was changed.

## Source preservation and unfinished work

Fresh enumeration covers all 84 remote branch tips. Seventy-six are ancestors
of this composition. Seven historical exceptions retain their earlier selective
dispositions; the eighth is the tree-equivalent, squash-merged demo branch.
[The inventory](BRANCH_INVENTORY.md) records the reconciliation. Existing PR #71
remains canonical. PR #27 and its nine unique history commits remain preserved;
retired continuation PRs are not reopened and no new continuation PR is created.
After that snapshot, the independently managed demo branch advanced to
`d71ace64ece00cd3847e1030ea4f442514bc1937` in
[PR #83](https://github.com/djshellshoxxx/quietvote/pull/83), which was separately
merged and then reconciled here. Both demo snapshots are preserved by their
tree-equivalent squash commits. Final ancestry counts remain 76 of 84, with the
same seven historical exceptions and the separately preserved demo branch.

The latest later Python kit, `quietvote-corpus-traversal-integration.zip`, was
described in [the existing handoff](https://github.com/djshellshoxxx/quietvote/pull/71#issuecomment-7306928621)
with SHA-256 `d469ac82d050d779b285580ae85156233fa167ee18c1a03719e80df639a2e87c`.
That exact kit was not recoverable from the available files. Older kits supplied
the six verified native postimages only. This continuation does not modify the
Python implementation or claim the later corpus/resource changes were integrated.
Recover and compare the exact later kit before adopting its nine Python paths.

The starting head's [hosted CI](https://github.com/djshellshoxxx/quietvote/actions/runs/46238429361)
had 21 successful jobs, six failed native jobs and one optional skipped job.
Windows verifier failures exposed the preload-URL defect; macOS server failures
exposed the fixture-root mismatch. The Windows server failures included broader
migration/backup/archive cascades. Only execution of the new source can establish
which failures the recovered fixes resolve.

The starting head's [DCO run](https://github.com/djshellshoxxx/quietvote/actions/runs/46238560297)
accepted 219 of 561 commits and reported one or more format/sign-off findings in
342. These are overlapping kinds of findings, not 342 missing signatures.
Native Git publication lacks write credentials. The connected publisher selects
its account author and cannot preserve the locally authored commit identity.
Preserve genuine Codex-authored source and sign-offs; do not forge an account
holder's attestation or claim the connector commit satisfies the author-match
gate. Historical provenance remains an owner decision.

The [source archive](../provenance/quietvote-continuation-20261201.bundle)
preserves original local commits through `b0f23f5` and all three implementation
lanes, including the backup announcement correction. Its verified SHA-256 is
`77373238dd7fd82631717cfc7101d050138eafd12ec834de4c4b286577d111fd`.
[Inspection instructions](../provenance/README.md) describe its existing-source
prerequisites. The final PR receipt records the publisher commit and exact tree
comparison; no account holder's sign-off is invented.

No formal approvals or appointed security reviewer are recorded. The repository's
sensitive main-promotion requirements remain in force. This continuation does
not adopt the held governance/ratification, membership recovery, challenge/FINAL,
freshness, derived-record author or durable checkpoint custody contracts, and
does not resume the held background-runtime investigation. The full remaining
scope stays in [UNFINISHED_WORK.md](UNFINISHED_WORK.md).

## Next worker handoff

1. Read the live PR #71 head, its publication receipt and exact-source hosted
   jobs before changing source. Use the existing candidate and a fresh expected
   head for publication; this file is not a lock.
2. Resolve any newly demonstrated native or integration failure while preserving
   custody, containment, deadlines, tests and truthful evidence. Do not repeat
   the already implemented portability, bootstrap or scheduler work.
3. Recover the exact later Python kit if it becomes available; do not substitute
   an older patch or silently drop its latest traversal/resource protections.
4. Select another adopted, unowned feature slice while the formal provenance and
   review gates are blocked. Keep unclean-start/control-database behavior and
   the other unadopted contracts explicit rather than declaring the whole
   application finished.

QuietVote remains experimental, unaudited and not for real elections.
