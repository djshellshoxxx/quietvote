# Application qualification coordination — 2026-12-19

QuietVote is experimental, unaudited software, not for real elections. This receipt coordinates application work on existing PR #71 while the protocol/SDK team owns PR #97. The historical PR body is not current qualification evidence.

## Pinned baseline

- main: `0bce3a64e8ca35a274cbbfa9f96645cbe2f43a7f`.
- #71: `fe83e83efb74705cb7b762ca43e770728a420ceb`.
- #97: `000d8e79958eb0584911abb3fef13fff43ff209c`, targets the #71 branch; common ancestor `891092bf3f4d3443f6e97ef4cdfe022d3211876c`.
- [Machine-readable inventory](app-qualification-inventory-20261219.json): 86 remote branches, four open PRs, 11 open issue/PR records, no assignees. Existing source records are historical receipts, not exclusive ownership locks. Review submissions and inline threads on #71/#97 are empty at this snapshot.

## One ownership map

| Owner | Files | Boundary |
|---|---|---|
| App coordinator | This receipt and inventory; integration commits | Sole remote publisher for this application run; no #97 ref rewrite |
| Trustee worker | `packages/trustee/**` | Persistence/process-isolation investigation and refusal regression |
| App journey worker | `packages/web/**` | Existing review/edit/re-review/seal journey; selective #97 UI reuse |
| Gate worker | `.github/workflows/**`, `scripts/**`, `docs/reports/app-qualification-gates-20261219.md` | Evidence first; coordinator agreement before CI edits |
| Independent reviewer | `docs/reports/app-qualification-independent-review-20261219.md` | No production edits; exact integrated source review |
| Separate protocol/SDK team | `packages/protocol/**`, `packages/crypto/**`, `packages/board/**`, `packages/verifier/**`, `verifier-py/**`, `rust/**`, shared contracts/schemas | No edits by this application run; interface changes handed off |

Workers have disjoint Git worktrees. Only the coordinator integrates. Existing #27 and other donor refs remain preserved. Donor reuse requires interface, provenance and licence inspection; unresolved repository licence conflict is retained as an owner gate.

## Baseline evidence and scope

See the [gate report](app-qualification-gates-20261219.md) for source-bound checks and owner actions. Cancelled, missing and skipped gates are not passes.

The Windows log reports `0 !== 1` at `audit.test.ts:157`: zero fulfilled operations in the final concurrent-release assertion. That test uses two objects within one process; its title is not proof of two OS processes. The log does not establish acceptance of inconsistent state or identify both refusal codes. Investigation and a true child-process proof are required before a conclusion.

No protocol construction, custody policy, deadline, replay control, DCO rule, named approval, deployment or activation gate is changed. Full external security review remains required.

## Completed bounded application patch

The trustee production delta is zero. A controlled schedule reproduced a legitimate two-refusal interleaving: after the first writer saves `TALLYING`, a stale competitor takes the lock before the first writer's final save. The writers refuse with `BUNDLE_LOCKED` and `BUNDLE_CHANGED`; the durable bundle contains no release. This explains a possible mechanism for the hosted symptom; the original Windows refusal codes were not captured.

The regression now pre-opens two contenders at the durable `TALLYING` boundary so they compete for one final save. It retains the literal exactly-one-fulfilled assertion, requires the losing refusal class, and compares the winner with both the sealed bundle and public ledger. Existing stale-object, held-lock, poisoned-object and restore-ledger refusals remain. A real separate Node CLI process must then refuse the different counted set with exit 60 / `RELEASE_CONFLICT`, emit no packet and leave both files byte-identical. The test helper supplies only existing synthetic fixture KDF and passphrase hooks; production custody, locking, state transitions and deadlines are unchanged.

The application now offers a named Change control for each review contest, returns keyboard focus to that contest, preserves prior selections and edits, and completes re-review, seal, send and receipt. It reuses #97 M3 donor behavior (`079716a` / `d8d551e`) through the existing controller and existing catalog keys. No dependency or shared interface was added. The donor root licence blob matches #71; its author attribution is recorded, no donor sign-off copied, and the main/candidate licence conflict remains unresolved.

## Exact stack and independent proof

The [independent engineering review](app-qualification-independent-review-20261219.md) covers all five changed application/trustee files and the integration overlap, with no unresolved blocking finding in that bounded scope. It is an AI engineering review, not the required external security or named maintainer approval.

| Assembly | Value |
|---|---|
| Application source before review-only docs | `8ea8dd7546049399f0fbac1138f71a0730e178cd` |
| Published code milestone | `e73ffe0f098d92fec8028747c0031184c0d6e07c` |
| Code milestone tree, verified by native fetch and zero diff | `f62494e9f9e58d6f659273e4c709dc9e4dd2d7d0` |
| SDK input | `000d8e79958eb0584911abb3fef13fff43ff209c` |
| Reviewed assembly commit | `fbb4f636c46f271d77613e71900181da69bbec7c` |
| Reviewed assembly tree | `18455a9ea57d6e9cdd12faec87275554a000c4ea` |
| Assembly's `packages/web/src/ui/app.ts` Git blob | `8966201` (full blob obtainable from the preserved assembly commit) |

One `app.ts` conflict is resolved: preserve #97's inline selection-limit/refusal handling and closing-notice cleanup, add named-contest focus, and use the reviewed two-column review renderer. The SDK ref is untouched. The original assembly and file hashes are preserved in the provenance bundle and review report. The shared crypto/protocol/board/verifier source, Python verifier, Rust tree and lockfile exactly equal #97's input; this application patch does not claim to qualify the SDK team's whole change.

| Proof on the reviewed assembly | Observed result |
|---|---|
| Independent `node --test --test-name-pattern='TR-03' packages/trustee/test/audit.test.ts` | 4/4 pass, zero skips; real child refusal included |
| Independent `node --test packages/web/test/session-storage-ui.test.ts` | 18/18 pass, zero skips |
| Independent existing `a11y-election.ts` journey | Pass through keyboard contest edit, re-review, seal/send, receipt and verified results; 320/768/1280 px checks |
| `node --max-old-space-size=768 node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | Exit 0 on the assembly; prior default compiler attempt was killed with exit 137 and no diagnostic |
| TypeScript vectors | 438/438 pass |
| Independent Python vector sweep | 290/290 pass, zero not-implemented |
| TS/Python comparison | 32/32 agree within shared capabilities; board append-only/witness/receipt checks explicitly excluded |
| Package boundaries, lockfile, vendor bytes and action pins | Pass, preserving two declared D-97 deviations |
| App-only full web suite | **558/559, failed**: organizer-timezone timeout; isolated unchanged timezone file subsequently 2/2 pass |
| App-only typecheck | Pass |
| Docs links, structural trace, claims and release-note checks | Pass; release tooling 24/24 |
| Source-tree secret scan before final evidence packaging | Complete, pass, 1,699 text files; nine binary exclusions disclosed |
| Own authored source commits through application implementation | DCO and subject check 4/4 pass; historical range remains failing |

The local browser is Chrome for Testing `151.0.7922.34`, explicitly selected through `QV_CHROMIUM`, not Playwright 1.57's pinned hosted Chromium. Linux Node is `24.24.0`. Local proof does not replace native Windows or pinned hosted browser qualification. An initial coordinator web invocation used a nonmatching test-name filter and supplied no useful objective evidence; only the independently executed 18-case file is counted above. Failed/interrupted attempts remain in the evidence archive.

## Publication, tools and provenance

Native Git fetch works with the environment's supplied CA bundle; native push lacks GitHub credentials. The connected GitHub publisher uploaded exact trees and moved #71 with expected-head, non-force updates. Connector commits receive account metadata, so no account-holder sign-off was added. Original Codex-authored, author-matched signed commits and the reviewed synthetic merge are retained in the [incremental Git bundle](../provenance/quietvote-app-qualification-20261219.bundle). It requires the two pinned baseline commits and excludes its own later receipt commit. The [provenance instructions](../provenance/quietvote-app-qualification-20261219.md) explain recovery, artifact hashes and source/metadata differences. The [evidence archive](../provenance/quietvote-app-qualification-evidence-20261219.zip) preserves raw logs and the controlled scheduling probe.

Context7 Node 24 documentation was retrieved before the child-process work. Installed Caveman, Engineering Suite and Trail of Bits instructions were used. Haiku was not among the available worker models; bounded implementation/gate tasks used the available lower-cost Sol model. Specialized upstream audit workflow tooling was not available; a separate native review worker performed the bounded review without claiming professional certification. No new Python package was required; artifact tooling uses the standard library.

## Remaining qualification and owner actions

1. Obtain successful **final-head** full-matrix CI, especially Windows Node 24 trustee and Windows Node 22 cli+board, plus pinned browser, conformance, dependency/security and release checks. A cancelled job, an earlier head's pass and a focused local pass do not satisfy this gate. #71 already carries `ci:full-matrix`; no stale defective-head rerun is needed.
2. Appoint the actual named maintainer/security reviewers and obtain the required independent approvals on the final reviewed stack. #71/#97 have no submitted approvals at the pinned snapshot. CODEOWNERS remains explicitly placeholder. This engineering review is not an approval.
3. Resolve the main/candidate licence conflict and historical/publisher DCO with the actual contributors. No history or sign-off is rewritten by this run. #97's 178 missing attestations stay with its own team.
4. Reconcile QV-30's required status names with owner-controlled settings, including absent CodeQL/reproducible-build workflows. The branch-protection API returned 403 to this integration; public rulesets returned an empty list. Required settings therefore cannot be certified by this account. No workflow, checker or assertion was weakened.
5. The SDK coordinator must adopt the preserved `app.ts` resolution checked by the separate AI engineering reviewer while composing the latest #71 and #97. Shared-contract decisions, version impact and the SDK team's security/protocol qualification remain with that team. Re-check final refs before publication; the preserved source is not an ownership lock.
6. Preserve external security review, release, deployment and activation gates. No PR was merged or software activated by this application run.
