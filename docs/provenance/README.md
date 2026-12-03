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

## December 2 integrity and compatibility continuation

`quietvote-continuation-20261202.bundle` preserves original local commits through
`10cf1a996dc5c004bf5713761de585ef7c36745d`: current-main reconciliation, checkpoint
note authentication, ES2020 output, exact Python archive refusal recovery, the
actual CLI process fixture, the browser response-order fixture and the completed
engineering receipt. It retains genuine Codex author metadata/sign-offs. The
subsequent archive-metadata commit is outside the bundle, avoiding a
self-containing artifact.

SHA-256: `e7407c5eae3321daab7c1dfbc782b3db0ec7ac250e506555aa71cbe741fa7231`.
Size: 43,823 bytes. `git bundle verify` passes with existing prerequisites
`f74883a756cbf24b2f215bd7bf8c055bbabd1997` and
`aad54123144534478e4e0a70a6c10342dbbbba80`.

```sh
git bundle verify docs/provenance/quietvote-continuation-20261202.bundle
git bundle list-heads docs/provenance/quietvote-continuation-20261202.bundle
git fetch docs/provenance/quietvote-continuation-20261202.bundle \
  refs/heads/codex/quietvote-comprehensive-consolidation:refs/remotes/review-archive/continuation-20261202
```

The [source-bound receipt](../audits/CONTINUATION_20261202.md) records successful
local qualification and earlier failed attempts. A connected exact-tree
publication uses the publisher-selected account author, which is different from
the source author; the genuine source sign-off does not satisfy that account's
author-match requirement. The PR receipt must retain the mismatch and current
hosted result. Neither source preservation nor a draft update supplies formal
approval, changes another contributor's attestation, or promotes the application
to main.
