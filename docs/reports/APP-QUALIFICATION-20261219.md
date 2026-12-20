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

No protocol construction, custody policy, deadline, replay control, DCO rule, named approval, deployment or activation gate is changed. Full external security review remains required. Final source-bound verification and owner gates will be appended after implementation and independent review.
