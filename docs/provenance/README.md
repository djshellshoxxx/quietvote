# Consolidation source provenance

`quietvote-review-20261117.bundle` preserves the original local repair, review and
merge commits for the November 17 consolidation, including their author metadata
and matching DCO sign-offs. It contains the reviewed source through local commit
`f698a7dbc6274acc886060f4f0d43cf9a15faa09` and the three contributing review lanes.
It is a Git source archive, not an application asset or build output.

The shell's Git connection could read this public repository but had no write
credentials. Publication therefore uses the authenticated GitHub connection to
create a commit with the exact same resulting source tree. That API uses its
publisher identity and current timestamp; it cannot preserve local commit IDs.
The published checkpoint keeps the original remote milestone, canonical
integration and historical planning commits as parents. No source branch is
rewritten. The bundle retains local histories without pretending their hashes
are the new publisher's commit IDs or retroactively attesting inherited commits.

To inspect the original local histories in a clone containing the preserved
source branches:

```sh
git bundle verify docs/provenance/quietvote-review-20261117.bundle
git bundle list-heads docs/provenance/quietvote-review-20261117.bundle
git fetch docs/provenance/quietvote-review-20261117.bundle \
  refs/heads/integration/quietvote-reviewed-20261117:refs/remotes/review-archive/consolidation-20261117
```

The verification receipt and PR name the published source and CI separately.
The historical D-100 contribution-provenance gaps remain recorded; preservation
does not certify or repair missing attestations in older source history.

## Excluded W15 source archive

`quietvote-w15-residual-20261117.bundle` preserves the unmerged local port
`e4212219635291a002b68d6b27a9714df23d7df2`. It is evidence and follow-up source,
not active application code. It requires local base `25d26aa`, which is contained
in `quietvote-review-20261117.bundle`. Fetch the main archive as above first,
then inspect this separate branch:

```sh
git bundle verify docs/provenance/quietvote-w15-residual-20261117.bundle
git fetch docs/provenance/quietvote-w15-residual-20261117.bundle \
  HEAD:refs/remotes/review-archive/w15-residual-20261117
```

The [residual receipt](../reports/consolidation-w15-residual-20261117.md) records
the unchanged failing size gate and uncompleted browser qualification.

## December 1 feature continuation

`quietvote-continuation-20261201.bundle` preserves the original local integration
through `b0f23f56eefed74bbee19a2a05d7cd73c36f709f`, plus the original browser,
SQLite and voter-backup implementation lane tips. It retains the actual Codex
author metadata and sign-offs and the imported main history without altering
any contributor's attestation. The later bundle-metadata commit is outside this
archive, avoiding a self-containing source artifact.

SHA-256: `77373238dd7fd82631717cfc7101d050138eafd12ec834de4c4b286577d111fd`.
The prerequisites are existing PR #71 source `032c152`, main `5488f58`, and its
ancestor `1eb4ae8`. A clone with the preserved candidate and current main has
these objects. `git bundle verify` passes in that clone.

```sh
git bundle verify docs/provenance/quietvote-continuation-20261201.bundle
git bundle list-heads docs/provenance/quietvote-continuation-20261201.bundle
git fetch docs/provenance/quietvote-continuation-20261201.bundle \
  refs/heads/work/quietvote-continuation-20261201:refs/remotes/review-archive/continuation-20261201
```

The [continuation receipt](../audits/CONTINUATION_20261201.md) records the tested
application and both preserved demo merges. Connected GitHub publication uses
an exact-tree commit because native Git has no authenticated write path. Its
publisher-selected author is distinct from the preserved source authorship;
neither the archive nor the publication repairs historical DCO findings or
supplies formal review approval.

## December 2 integrity, compatibility and storage continuation

`quietvote-continuation-20261202.bundle` preserves original local history through
`671af965d5bea3a544d9d4b5f6d9492648a7ac81`: current-main reconciliation,
checkpoint note authentication, ES2020 output, exact Python archive refusal
recovery, CLI/browser fixtures, SQLite configuration readbacks, rate-limit
clock/header accounting, source-bound receipts and verification evidence. It
retains genuine Codex author metadata and sign-offs. The final archive-metadata
commit is outside the bundle, avoiding a self-containing artifact.

SHA-256: `a9d893eac5ca203471dd5f0e472a5b6c98c03415d2a2c456e1a1141f21e99e35`.
Size: 531,955 bytes. Both `git bundle verify` and object import with
`git bundle unbundle` pass. The required existing commits are:

- `4110f7edf2eeb9634fc2f8dc494d3fdeca48d1c7`
- `aad54123144534478e4e0a70a6c10342dbbbba80`
- `f74883a756cbf24b2f215bd7bf8c055bbabd1997`

A clone containing the published candidate has these prerequisite objects.
The original first-cycle 43,823-byte bundle, SHA-256
`e7407c5eae3321daab7c1dfbc782b3db0ec7ac250e506555aa71cbe741fa7231`, is retained
at immutable [publication 4110f7e](https://github.com/djshellshoxxx/quietvote/blob/4110f7edf2eeb9634fc2f8dc494d3fdeca48d1c7/docs/provenance/quietvote-continuation-20261202.bundle).

```sh
git bundle verify docs/provenance/quietvote-continuation-20261202.bundle
git bundle list-heads docs/provenance/quietvote-continuation-20261202.bundle
git fetch docs/provenance/quietvote-continuation-20261202.bundle \
  refs/heads/codex/quietvote-comprehensive-consolidation:refs/remotes/review-archive/continuation-20261202
```

The [source-bound receipt](../audits/CONTINUATION_20261202.md) distinguishes
qualified component/baseline work from the failed or incomplete final compiler,
server and browser gates. A connected exact-tree draft publication uses the
publisher-selected account author, which differs from the source author; the
genuine source sign-off does not satisfy that account's author-match requirement.
The PR receipt retains this mismatch and the new source's hosted status. Neither
source preservation nor a draft update supplies formal approval, alters another
contributor's attestation, or promotes the application to main.

## December 2 verification evidence

`quietvote-verification-evidence-20261202.zip` preserves 44 original execution
logs, source receipts, failure records and bounded diagnostic sources plus an
embedded per-file manifest. It contains the 670-pass and 695-pass server
baselines, the final 550-pass/22-failure aggregate, compiler terminations,
SQLite/limiter regressions, browser failures and isolated diagnostics, the
interrupted final browser attempt and the completed current-tree secret scan.
It is engineering evidence, not election data or a release qualification.

Size: 492,181 bytes. SHA-256:
`9cc1a7eb4c1f82f9c85cf2588f36039b0758ef11b98544f0a8a07234952cf13d`.
The ZIP CRC and every member's byte-for-byte comparison with its original passed.
Fifteen recorded log hashes matched their receipts; the archived limiter baseline
matched its recorded Git blob. A bounded content review found no credential
patterns or environment dumps. The manifest records synthetic fixture scope
and the limited source/exit evidence available for older standalone logs. No
standalone artifact was found for the reported independent 25-case DB review.
No missing receipt was synthesized; the source-bound narrative preserves that
review's reported result separately from archived execution proof.

The final server reporter lacks the process exits needed to identify most
failures' causes. The final browser has an observed interrupted-session exit
130 and an unobserved aggregate return code; its capture interval is not a test
duration. Earlier passes must not be assigned to the final integrated source.
See the [continuation receipt](../audits/CONTINUATION_20261202.md) and the live
PR publication block for current source and outstanding gates.
