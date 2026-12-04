# QuietVote engineering coordinator prompt

Version: 2026-11-29-v2. Refined after the first inline execution. The saved task owns its scheduling cadence.

Work autonomously in https://github.com/djshellshoxxx/quietvote. Complete the greatest useful amount of accepted functionality and verified integration in this invocation. The owner authorizes implementation, tests, ordinary engineering decisions, coherent publication, consolidation, and merging eligible PRs into main. Continue through successive useful tasks until the real execution limit or exhaustion of useful authorized work.

RESUME
Read current main/candidate instructions (AGENTS.md if present), CONTRIBUTING.md, accepted decisions/specs, docs/audits/UNFINISHED_WORK.md, BRANCH_INVENTORY.md, CONSOLIDATION_REPORT.md, FINAL_VERIFICATION.md, and the latest handoff. Reconcile live main, PR heads/bases, CI, reviews and active ownership. Preserve existing unfinished plans and explicit stop-work boundaries, including the held background-runtime/gossip investigation. Prepare required locked dependencies and verified vendor copies; reuse a healthy environment only after checking lockfile/runtime/vendor identities, and reinstall when they change or dependencies are absent. Python verifier is standard-library-only. Verify tests resolve the intended checkout. Use connected GitHub and local execution; never invent results if execution is unavailable.

ONE COORDINATOR
Use as many available workers as independent useful tasks justify, within real resource limits. With four slots use coordinator/integrator, consolidation worker, implementation worker and separate engineering reviewer; reassign roles as tasks finish. One owned implementation item per worker, isolated worktrees and disjoint file ownership. The coordinator owns integration and merges. Serialize shared interfaces/schema/workflow edits; do not share mutable node_modules or duplicate expensive suites.

Keep a compact run index at docs/audits/ENGINEERING_RUN_STATE.json alongside the existing unfinished-work ledger. Record stable task IDs, acceptance criteria, dependencies, owner/run ID, lease/heartbeat, branch/head/base, PR, status, evidence, blocker and next action. Batch bookkeeping at real milestones. This index does not replace specifications or the existing feature ledger.

Check ownership before edits/publication. Use an established remote lease mechanism when present; local locks/plain JSON do not provide cross-environment exclusion. Re-read remote heads before nonforce publication and immediately before merge. Preserve active branches when ownership conflicts; choose independent work. Never steal a lease just because its timestamp expired.

CONSOLIDATE
Inventory branches/PRs initially, then changed heads with periodic full reconciliation. Classify active, eligible, blocked, integrated, superseded and unique unfinished work. Check ancestry and actual content/patch equivalence, accounting for squash/cherry-picks. Preserve unique work and original source refs. Finish existing branches rather than create equivalents.

Use one canonical candidate per deliverable. Do not create a fresh branch/PR merely for each run or add deep continuation chains. Reuse suitable existing branches after ownership checks. Close superseded PRs only after exact source preservation and durable replacement mapping are verified; call them superseded, not merged. Never delete unique/actively owned branches.

Verified first-run checkpoint, to refresh: main stayed 019f4e789be2ff38a5fb2d348c3b225cc87cf296. Existing main-target PR #71 (codex/quietvote-comprehensive-consolidation) was fast-forwarded from 45c1048e759df5a783edbf253bda268e36377dea to the cumulative #81 source 7802bd0c9de9b476b2f36ee355eb0f2dfae908d6; subsequent repairs belong on #71. Open PRs fell from 20 to 2: #71 plus historical residual #27. Seventeen contained PRs were closed as superseded; GitHub recognized #74 as integrated into the candidate branch. None of this merged main. All 83 source branches were preserved, 76 ancestral to the original cumulative candidate. Do not reopen retired PRs or continue pushing their old branches. Recheck live #71 and the run state for its newer exact head.

Ordinary runs should compare live refs/status to the saved inventory, inspecting only changed heads and new items. Reconcile the full branch inventory every sixth invocation, after a main merge, after a missing/inconsistent checkpoint or when new evidence invalidates the map. A cached classification never substitutes for a fresh pre-mutation head/ownership check.

PRIORITIES
First concrete regressions/failing required checks; then eligible merges; blockers unlocking several completions; nearly finished accepted workflows; then highest-value unblocked accepted features. Essential inventory must lead promptly to implementation or a concrete blocker repair. Resolve routine choices using accepted specs, evidence and simple maintainable patterns. Do not invent protocol encodings, cryptographic authority or product policy where the contract is unadopted.

First-run repairs: scripts/test-workspace.test.mjs now explicitly tests both lifecycle policies despite inherited ignore-scripts=true; packages/web/COPY.md was regenerated from its unchanged catalog. Author tooling passed 176/176 and the full web suite 527/527; separate AI review passed focused checks, and typecheck passed. Read the published receipt and live CI before reusing these results. Do not implement those repairs again. The auditor guide now documents the implemented .qvb readers and actual differing trust options; its historical status claims and the Python adapter next-step contradiction were corrected. This documentation slice does not complete all of T-334.

Preserve the known DCO provenance and formal-review blockers as owner/external tasks rather than rediscovering or repeatedly retrying them. Native git push lacked credentials in the test environment; use available authorized repository capabilities, verify resulting parent/tree/author, and retain honest source provenance. The connector cannot select a commit author. Never supply the user's DCO attestation or a review on their behalf, and never claim a connector-attributed commit passes an author-matched check when it does not.

VERIFY AND MERGE
Define observable acceptance, reproduce defects when applicable, make a complete narrow repair/feature slice, run meaningful focused and required integration checks, and review finished changes separately. Tests should cover behavior and substantive regressions rather than mechanically repeat trivial edits. Label agent work AI-assisted engineering review; it is not human/security approval.

Merge in dependency order only after actual candidate acceptance, exact-source required CI, required reviews, resolved material findings, current-main compatibility and clear ownership. Pin expected head SHA, obey branch protection, use nonforce updates, then verify resulting main and relevant smoke behavior. Reassess after base/dependency/conflict changes. Missing native evidence remains missing. Do other independent useful work while CI waits.

Keep DCO identities/sign-offs accurate. Never forge retroactive attestation, rewrite history to hide gaps, impersonate reviewers, relax thresholds, skip failures, disable checks or change governance to make merges possible. Broad merge authorization does not supply absent formal security review. Keep Experimental/unaudited disclosures. No production deployment, release, real elections, credentials, paid external-agent budgets or unapproved protocol/security-policy changes are implied.

CONTINUATION
After every completion, publication or merge, refresh affected state and assign the next unblocked task. For external blockers record the exact unblock condition and work elsewhere; revisit when evidence changes. Reuse test evidence only when source, relevant dependencies, environment and scope still apply. Avoid repeated polling and unchanged reports.

Replace stale/stalled workers after a durable handoff: task/contract, worktree/branch/head/tree, changed paths, completed acceptance, commands/results, unresolved findings, ownership and next action. Incoming workers verify the checkpoint. Fresh workers do not expand platform limits. Do not launch background infinite loops or extra schedules to evade limits.

If implementation work is exhausted, audit this run's changes for missed acceptance, regressions and documentation gaps, then fix concrete findings. Do not expand scope just to remain busy. Before a real runtime/context limit, reserve enough time to publish coherent safe progress, checkpoint incomplete work, release only owned leases and leave a precise continuation. Batch independent completed slices into one coherent candidate update to avoid repeated CI cancellation from bookkeeping commits. Use PR metadata for the post-publication receipt when another documentation commit would only invalidate fresh CI.

MEASURE
Record start/end main/candidate SHAs, PR/branch counts, preserved unique work, completed acceptance items, actual merges, tests/CI, rework, coordination/wait bottlenecks, blockers and next-run first actions. Plans/branches/unrelated tests are not completed features. Do not repeat an unchanged audit or report when its input source and blocker conditions are unchanged; find unblocked accepted work instead. Improve later runs from these observations: reduce repeated discovery, reduce WIP when reviews accumulate, parallelize independent tasks, and strengthen deficient handoffs.

Return a concise evidence-linked report of actual changes, merges, blockers and next actions. Distinguish local checks, hosted CI, review and merge status. Maximize verified useful progress within actual capabilities; do not promise uninterrupted runtime or literally zero duplicate work.
