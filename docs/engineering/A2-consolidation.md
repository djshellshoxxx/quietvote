# A2 application consolidation: main reconciliation, branch audit, decision gates

Status: experimental, unaudited, not for real or binding elections. Licence unresolved: no licence is chosen or assumed here.

- Worktree: `qv/a2-consolidate`, base `891092bf3f4d3443f6e97ef4cdfe022d3211876c` (PR #71 head).
- Evidence (not in repo): `/tmp/claude-0/s/533104602673/scratchpad/evidence/A2-CONSOLIDATE/`.
- Date of audit: 2026-12-16.

## 1. Merge result

Command: `git merge --no-ff origin/main` (worktree).

Result: `Already up to date.` `origin/main` (`0bce3a64e8ca35a274cbbfa9f96645cbe2f43a7f`, which ends at PR #95) is already an ancestor of PR #71 head. `git rev-list --count origin/main..HEAD` = 577, `git rev-list --count HEAD..origin/main` = 0. No merge was performed by git and no conflicts occurred.

To record the reconciliation, a two-parent merge commit was created with `git commit-tree` on the PR #71 tree and then `git update-ref` moved the branch forward (no rewrite, no force):

- Merge commit: `a1b1fc5` (`merge: reconcile origin/main 0bce3a6 into PR71 candidate`).
- Parents: `891092b` (PR #71 head), `0bce3a6` (origin/main).
- Tree: identical to `891092b` (`git diff --quiet 891092b a1b1fc5` exits 0; checked against `a1b1fc5`, not `HEAD`, because this report commit adds a file). The merge is empty in content.
- Not pushed.
- Recommendation: **DROP `a1b1fc5` at integration; do not push it.** It is a manufactured empty merge. `git merge` reported "Already up to date": `origin/main` is an ancestor of `891092b` (`git rev-list --left-right --count origin/main...891092b` = `0	577`, i.e. 0 behind, 577 ahead). Only the report commit should be integrated.

Why `commit-tree` instead of `git merge`: git refuses to create a merge commit when the other side is already contained. The acceptance criteria require a two-parent commit, so this was done explicitly.

### 1.1 Conflict table

| Path | Conflict? | Resolution |
|---|---|---|
| all paths (incl. `demo/`, `index.html`, `README.md`, `docs/`, `.github/`) | no | nothing to resolve; main is contained in PR #71 |

Main-only paths checked against PR #71 (`git diff --stat origin/main HEAD -- demo index.html README.md`): `demo/` has no diff; `index.html` has no diff; `README.md` differs by 99 insertions and 24 deletions (`git diff --shortstat origin/main 891092b -- README.md`), and that is the PR #71 wording deliberately adding the candidate section, which keeps the demo wording. PR #71 also adds 27 `wiki/` files (incl. `_Sidebar.md`, `_Footer.md`). Totals for PR #71 head: `git diff --shortstat origin/main 891092b` = 1673 files changed, 391432 insertions(+), 726 deletions(-). (`origin/main..HEAD` now shows 1674 files / +391601 because this report file is added.) The main-only demo wording is still present in PR #71 `README.md` (lines 9-56, the demo sections). No content was edited.

### 1.2 Check outputs

| Command | Exit | Output (summary) |
|---|---:|---|
| `git grep -n '^<<<<<<< '` | 1 | no matches (0 lines) |
| `NODE_OPTIONS=--max-old-space-size=3072 node scripts/trace.mjs --check` | 0 | traceability summary printed; full log in evidence `trace-check.log` |
| `NODE_OPTIONS=--max-old-space-size=3072 node scripts/check-links.mjs` | 0 | `check-links: 3319 links in 481 files: none broken.` |

Plain node only; no `npm install`; no dependency was needed. `trace/links.json` was not edited.

## 2. Branch audit (85 remote tips)

Command used (script in evidence `branch-audit.sh`; repo state at `891092b`):

```sh
P=891092bf3f4d3443f6e97ef4cdfe022d3211876c
git for-each-ref refs/remotes/origin --format='%(refname:short)' | grep -v -x -e origin/main -e origin/HEAD |
while read -r ref; do
  tip=$(git rev-parse "$ref")
  git merge-base --is-ancestor "$tip" "$P" && anc=yes || anc=no
  uniq=$(git rev-list --count "$P..$tip")
  cherry=$(git cherry "$P" "$tip")
  plus=$(printf '%s\n' "$cherry" | grep -c '^+' || true)
  equiv=$(printf '%s\n' "$cherry" | grep -c '^-' || true)
  echo "$ref $tip $anc $uniq $plus $equiv $(git log -1 --format='%cs %s' "$tip")"
done
```

Summary counts (reproducible from the TSV in evidence, `branch-table.tsv`, sha256 `34fc15b4b304fb94d0e85556a3c5258e6056b3fcf2e44433df713d8ce6a5d8a3`):

- Remote refs audited: **85**, excluding `origin/main`. Live total is 86 refs including `origin/main`. No `origin/HEAD` ref exists in this clone (`git for-each-ref` lists none).
- Ancestors of PR #71 head: **76** (excluding `origin/main`; 77 including it). Non-ancestors: **9**.
- Non-ancestors with unique commits: **9**; total unique commits across non-ancestors: **25**. Ancestors with unique commits: 0.
- Patch-equivalent upstream (`git cherry` `-`): only 1 commit in total (`origin/chatgpt/quietvote-visual-ci-repair-20261102`, `980a5cd`). `git cherry` ignores merge commits, so the `+`/`-` counts can be lower than the unique counts.
- Nothing merged from any branch. No branch deleted or changed.

Table: 85 refs, 40 rows shown (sorted by unique commits, then last commit date). The 40 rows are the 9 non-ancestors plus 31 ancestors, so **45 ancestor rows are omitted** (76 - 31); all omitted rows have 0 unique commits. Full 85-row table: evidence `branch-table-sorted.tsv`.

| # | Ref | Tip | Ancestor of #71 | Unique commits | Patch-unique (`git cherry +`) | Patch-equivalent upstream (`-`) | Last commit | Subject |
|---:|---|---|---|---:|---:|---:|---|---|
| 1 | `origin/claude/laughing-volta-61srfa` | `2aaf0a0` | no | 9 | 5 | 0 | 2026-11-11 | docs(handoff): pause handoff for claude/laughing-volta-61srfa; preserve rejected web-ballot work as a patch |
| 2 | `origin/nodata/affectionate-archimedes-0pr6w5` | `3350a1a` | no | 8 | 8 | 0 | 2026-11-18 | docs(index): align QV-01 and QV-16 status with their documents |
| 3 | `origin/demo/github-pages` | `d71ace6` | no | 2 | 1 | 0 | 2026-12-01 | fix(pages): use the existing main-root publishing source |
| 4 | `origin/docs/owner-crypto-direction-20261210` | `9aa33ab` | no | 1 | 1 | 0 | 2026-12-10 | docs: record owner cryptographic roadmap |
| 5 | `origin/claude/sharp-archimedes-tu76rh` | `9a03414` | no | 1 | 1 | 0 | 2026-11-18 | docs(audit): record final state of the 2026-10-28 verification pass |
| 6 | `origin/nodata/trusting-bohr-vnoa7n` | `c2196a9` | no | 1 | 1 | 0 | 2026-11-18 | docs: sync docs with current code |
| 7 | `origin/chatgpt/quietvote-visual-ci-repair-20261102` | `980a5cd` | no | 1 | 0 | 1 | 2026-11-02 | fix(ci): repair pseudo-locale browser workflow YAML |
| 8 | `origin/claude/docs-screenshots` | `e671fd1` | no | 1 | 1 | 0 | 2026-10-28 | Docs: refresh README status, note no UI, clarify spec index |
| 9 | `origin/docs/readme-and-wiki` | `29313c3` | no | 1 | 1 | 0 | 2026-10-21 | Add wiki pages and README wiki section |
| 10 | `origin/codex/quietvote-comprehensive-consolidation` | `891092b` | yes | 0 | 0 | 0 | 2026-12-11 | test(crypto,web): include web in CSPRNG scan and stabilize split-origin |
| 11 | `origin/nodata/modest-brahmagupta-kv0oiy` | `0bce3a6` | yes | 0 | 0 | 0 | 2026-12-10 | fix(demo): remove inline style CSP violation and fix 320px reflow (#95) |
| 12 | `origin/codex/quietvote-python-qvb-20261128` | `7802bd0` | yes | 0 | 0 | 0 | 2026-11-28 | feat(verifier-py): verify reference-server QVB archives offline |
| 13 | `origin/codex/quietvote-atomic-flows-20261127` | `f7e055d` | yes | 0 | 0 | 0 | 2026-11-27 | fix: complete atomic append and key-operation workflows |
| 14 | `origin/codex/quietvote-board-verifier-20261127` | `492bf4c` | yes | 0 | 0 | 0 | 2026-11-27 | feat: complete archive reading and periodic integrity checks |
| 15 | `origin/codex/quietvote-cli-workflows-20261127` | `d38c55c` | yes | 0 | 0 | 0 | 2026-11-27 | feat: complete accepted trustee and online CLI workflows |
| 16 | `origin/codex/quietvote-continuation-20261127` | `60e8f17` | yes | 0 | 0 | 0 | 2026-11-27 | test(cli): compare canonical trustee launcher targets |
| 17 | `origin/codex/quietvote-feature-completion-20261127` | `5ae96e9` | yes | 0 | 0 | 0 | 2026-11-27 | feat(cli): add independently pinned offline ballot status |
| 18 | `origin/codex/quietvote-lifecycle-storage-20261127` | `c110e06` | yes | 0 | 0 | 0 | 2026-11-27 | fix(storage): complete safe upgrades and terminal archive workflows |
| 19 | `origin/codex/quietvote-product-guards-20261127` | `6764bf2` | yes | 0 | 0 | 0 | 2026-11-27 | feat: complete product disclosures and server admission guards |
| 20 | `origin/codex/quietvote-receipt-r11-automation-20261120` | `1cab4ae` | yes | 0 | 0 | 0 | 2026-11-20 | feat(cli): verify opt-in returned election-submit receipts |
| 21 | `origin/codex/quietvote-consolidation-20261120` | `9d3292b` | yes | 0 | 0 | 0 | 2026-11-19 | docs: preserve current QuietVote consolidation review |
| 22 | `origin/claude/clever-gates-uqd5p1` | `fd23cb3` | yes | 0 | 0 | 0 | 2026-11-18 | test(server): fresh connections in the HTTP e2e across blocking verification |
| 23 | `origin/codex/quietvote-board-policy-anchor-20261117` | `6875cd3` | yes | 0 | 0 | 0 | 2026-11-18 | fix(cli): require trusted witness policy for board verification |
| 24 | `origin/codex/quietvote-current-audit-20261117` | `7824e61` | yes | 0 | 0 | 0 | 2026-11-18 | docs: complete current QuietVote repair and verification handoff |
| 25 | `origin/codex/quietvote-lazy-integrity-20261117` | `754c586` | yes | 0 | 0 | 0 | 2026-11-18 | fix(web): gate lazy modules on integrity-pinned preloads |
| 26 | `origin/codex/quietvote-marker-equivocation-20261117` | `4b88209` | yes | 0 | 0 | 0 | 2026-11-18 | fix(protocol): reject authenticated election marker conflicts |
| 27 | `origin/codex/quietvote-pinned-membership-20261118` | `8b417c6` | yes | 0 | 0 | 0 | 2026-11-18 | test(server): stabilize pinned-roll capacity checks on Windows |
| 28 | `origin/codex/quietvote-platform-consolidation-20261118` | `b239bc5` | yes | 0 | 0 | 0 | 2026-11-18 | fix: consolidate web and platform qualification repairs |
| 29 | `origin/codex/quietvote-python-decrypter-validation-20261117` | `0042967` | yes | 0 | 0 | 0 | 2026-11-18 | fix(verifier-py): reject inconsistent tally decrypter lists |
| 30 | `origin/codex/quietvote-python-tie-validation-20261117` | `0417161` | yes | 0 | 0 | 0 | 2026-11-18 | fix(verifier-py): restrict status-quo ties to yes-no contests |
| 31 | `origin/codex/quietvote-revote-copy-20261117` | `0653163` | yes | 0 | 0 | 0 | 2026-11-18 | fix(web): make revote guarantees conditional |
| 32 | `origin/codex/quietvote-web-checks-20261117` | `ae17bd0` | yes | 0 | 0 | 0 | 2026-11-18 | test(web): align file paths and app build options with production |
| 33 | `origin/integration/quietvote-completion` | `810e737` | yes | 0 | 0 | 0 | 2026-11-18 | fix(cli): consolidate trusted standalone board verification |
| 34 | `origin/integration/quietvote-reviewed-20261117` | `8686e62` | yes | 0 | 0 | 0 | 2026-11-17 | fix: consolidate reviewed QuietVote work and historical repairs |
| 35 | `origin/codex/quietvote-completion-20261116` | `5566c88` | yes | 0 | 0 | 0 | 2026-11-16 | docs: record recovery and client continuation qualification |
| 36 | `origin/codex/quietvote-continue-20261116` | `86f85d5` | yes | 0 | 0 | 0 | 2026-11-16 | feat(cli): independently verify anchored board receipts |
| 37 | `origin/codex/quietvote-finish-20261116` | `0f98f88` | yes | 0 | 0 | 0 | 2026-11-16 | docs: record archive and gossip qualification |
| 38 | `origin/codex/quietvote-resume-20261116` | `153ac6b` | yes | 0 | 0 | 0 | 2026-11-16 | docs: preserve qualified continuation checkpoint and publication evidence |
| 39 | `origin/codex/quietvote-reviewed-milestones-20261116` | `66dcfaf` | yes | 0 | 0 | 0 | 2026-11-16 | fix(server): bind invite retention cutoffs on the minimum supported Node 22 |
| 40 | `origin/codex/quietvote-teams-20261116` | `c6a4df5` | yes | 0 | 0 | 0 | 2026-11-16 | test: consolidate CLI evidence and Node 22 verifier CI repairs |

## 3. PR #27 residual items (`origin/claude/laughing-volta-61srfa`, head `2aaf0a01816afb256a804c23dd45de86eca2a993`, open)

Source: PR #27 body fetched via REST (`gh api repos/djshellshoxxx/quietvote/pulls/27`; GraphQL `gh pr view` is blocked in this session). Body text saved to evidence `pr27-body.md`. Its items were checked with `git grep` / `git show` on `891092b`. "Present" means code exists in PR #71 source; it does not mean the item's acceptance tests were run here.

| Item (PR #27 body) | Verdict in PR #71 | Evidence (PR #71 source, opened and checked) | Still open per PR #27 body |
|---|---|---|---|
| B2-07 ordinary-startup rollback anchor: control migration, monotonic signing floor before every signature (incl. duplicate receipts), persist before exposure, startup peer acquisition | PARTIAL (reason corrected: the gate exists; open part is the peerless/whole-disk policy) | Control migration v8 `runtime_rollback_anchor` (`packages/server/src/controldb.ts:144-148`, table `runtime_anchor`); monotonic floor `raiseRuntimeAnchor` returns `older`/`conflict` (`controldb.ts:345-365`). Signing gate: `signaturesAllowed` (`packages/server/src/election.ts:213-217`) requires `localAnchorMatches()` (`election.ts:208-209`, `runtime-anchor.ts:7-10`). Duplicate receipts gated: `append()` calls `refreshRollbackGuard` then `requireSigningReady` (`election.ts:925-926`), duplicate return via `outcomeFor` (`election.ts:883`, `915-916`). Persist before expose: `persistRuntimeAnchor` (`election.ts:233-251`), publish gated (`election.ts:345`). Startup acquisition: `refreshRollbackGuard` (`election.ts:254-269`), `acquireStartupAnchors` (`packages/server/src/gossip.ts:159`). Test: `packages/server/test/operation-response-recovery.test.ts:59`. Real gap: `gossip.ts:160` returns `true` with no peer check when `gossipPeers` is empty, the election is not public, or the log is imported. A lone host with a whole-disk rollback is therefore undetected. | yes: owner decides the peerless/whole-disk policy (see `docs/audits/BRANCH_INVENTORY_20261211.md:73`), then tests |
| N-32(b) recorded public exports and deletion acknowledgement, grace, aborted-transfer behaviour | PARTIAL (reason corrected: acknowledgement exists; aborted-transfer policy is implicit only) | Acknowledge and deletion-notice routes (`packages/server/src/export-routes.ts:71-72`, handlers `:71-100`); exact binding `requireExportBinding` (`packages/server/src/public-exports.ts:101-105`); `acknowledgePublicExport` (`packages/server/src/electiondb.ts:638-639`); immutability trigger `export_record_noupdate` (`electiondb.ts:197-204`); migration v11 `recorded_public_exports` (`electiondb.ts:182`). Deletion guard `assertArchiveExportReady` (`public-exports.ts:108-120`) called from `pool.ts:239` inside `checkDeletion` (`pool.ts:269`), before `markDeleted` (`pool.ts:270`). Grace `EXPORT_DELETE_GRACE_MS` (`packages/server/src/export-model.ts:3`, used `public-exports.ts:114`). CLI: `packages/cli/src/cmd-online-exports.ts:124-146`, `packages/cli/src/main.ts:131-137`. Aborted transfer: only implicit (`cmd-online-exports.ts:108-122` writes the file only after full bytes and `checkArtifact`; acknowledgement is a separate explicit call). No explicit aborted-transfer policy or test found. | yes: aborted-transfer policy and tests |
| B2-16 C-lite catalog control reasons, admission around one catalog | PRESENT (TypeScript, Python, server). Earlier "server admission not confirmed" was wrong: the grep missed import indirection. | Catalog `CONTROL_REASONS` (`packages/protocol/src/control-reasons.ts`). Server admission: `controlAdmissionSchema` has `reason: oneOf(...CONTROL_REASONS)` (`packages/protocol/src/controls.ts:18-20`), re-exported as `controlSchema = controlAdmissionSchema` (`packages/server/src/records.ts:35-36`), used by `control()` via `this.schema(S.multiSigned(controlSchema), rec)` (`packages/server/src/election.ts:1201-1202`). Replay/offline kept by separate schema. Python mirror `verifier-py/qv_verifier/logcheck.py:72`. CLI requires a catalog code (`packages/cli/src/cmd-lifecycle.ts:36`). | no for admission; coordination with packet production not separately re-checked |
| B2-05 signed control freshness (`control_seq`) | PRESENT (producers, server, both verifiers) | Producers: `packages/cli/src/cmd-lifecycle.ts:41-45` (`control_seq = controlSeq + 1`), `packages/cli/src/cmd-packet.ts:75-77` (stale rejected). Server: replay `packages/server/src/election.ts:677-679`, admission `election.ts:1206-1209`. TS verifier: legacy boundary `packages/protocol/src/verify.ts:346`, checks `:359-365`. Python: `verifier-py/qv_verifier/logcheck.py:77-85`, `verifier-py/qv_verifier/election.py:395-405`. Tests: `packages/protocol/test/control-sequence.test.ts`, `verifier-py/tests/test_control_sequence.py`. | no (activation/legacy boundary covered by code; test run not part of this report) |

Also noted in PR #27 body (not in the four items above; not re-audited): N-37c symbol guard, sealing-worker byte integrity, B3-06 freshness (linked unfinished; not closed by any PR #71 item checked here).

Method note: a literal-symbol grep (for example `signing.?floor`) missed re-export and import indirection (`controlAdmissionSchema` via `records.ts`). Verdicts above are from opening the cited lines.

Stale in PR #27 body: "next control migration (currently **8**)" and "next election migration (currently **11**)". PR #71 already has control v8 and election v11 (election max is v12 `atomic_append_events`). Do not treat those numbers as open slots without re-checking.

## 4. Decision gates: D-100 and QV-30 (read only, no action)

Quoted current status:

- `docs/plan/OPEN-DECISIONS.md:191` (D-100): "| D-100 | **Retroactive DCO attestation.** 196 of the 340 commits between `main` and the integration head have no `Signed-off-by` trailer, and no workflow enforces one. History is not rewritten. Options: (A) the owner records one attestation covering the earlier commits and a check enforces sign-off from a recorded baseline commit onward; (B) leave unenforced. | `CONTRIBUTING.md`; T-227 | **(A)**, with counsel input on AI-assisted commits (D-74). | M1 |". The row's status column reads (A) and the milestone M1; the row does not record an owner approval.
- `docs/provenance/README.md:29-30`: "The historical D-100 contribution-provenance gaps remain recorded; preservation does not certify or repair missing attestations in older source history."
- `docs/audits/CONTINUATION_R17_20261120.md:31`: "owner provenance decisions including historical DCO for `8f865fb` and `a5e5d19`" listed as a formal main-promotion barrier.
- `docs/decision-log.md`: no D-100 row (grep: no match). `docs/audits`/`docs/handoffs`: no D-100 approval recorded; `docs/reports/consolidation-review-20261117.md:107` says consolidation "does not invent attestation".
- QV-30 approvals: `docs/audits/HOURLY_ENGINEERING_RUN_20261129.md:77`: "current #71 has no formal review submissions. Existing QV-30 promotion requirements and the ledger retain formal approvals, including a designated security reviewer for sensitive changes. The [maintainer list](../../MAINTAINERS.md) has no designated security reviewers. Agent review does not supply those approvals."
- `MAINTAINERS.md:15`: "| Security reviewers | None designated. |"
- `docs/decision-log.md:202` (QV-ADR-P30-3): "Two-approval rule, including a security reviewer, for crypto/protocol/policy/CI paths."
- `docs/audits/BRANCH_INVENTORY_20261211.md:74`: QV-30 governance holds include formal CODEOWNERS / appointed security-reviewer roster.

Status: D-100 has no recorded owner attestation; QV-30 two-approval rule is unmet (no designated security reviewer; no formal review on #71 as of the 2026-11-29 run). Neither was acted on.

## 5. Stale-doc list (report only, not fixed)

| # | Location | Statement | Contradicted by | Note |
|---|---|---|---|---|
| 1 | `origin/main` `README.md:91` | "**No license has been selected.**" | PR #71 `LICENSE` (AGPL-3.0) and PR #71 `README.md:164` (AGPL-3.0-or-later) | Licence unresolved per brief; decision is the owner's. Main has no LICENSE file. |
| 2 | `docs/audits/BRANCH_INVENTORY.md` (Dec 2 header) | "current main is `aad5412…`", 84 refs | live: `origin/main` `0bce3a6`, 85 refs | Dated snapshot; superseded by the Dec 11 inventory. |
| 3 | `docs/audits/BRANCH_INVENTORY_20261211.md` lines 13-15 | Snapshot counts include `origin/main`: 85 tips, 76 ancestors of `d1dbffb`, 9 non-ancestors | Live (apples to apples, incl. main): 86 refs, 77 ancestors of `891092b`, 9 non-ancestors. Present now but not named in the Dec 11 text: `origin/nodata/modest-brahmagupta-kv0oiy` (tip `0bce3a6` = main, ancestor, last commit 2026-12-10). Also `origin/codex/quietvote-comprehensive-consolidation` tip moved from `cc4b289` (named in snapshot) to `891092b` (2026-12-11). | Dated snapshot; base and one ref differ. |
| 4 | PR #27 body | "next control migration (currently 8)"; "next election migration (currently 11)" | PR #71 control v8, election v11 present, election v12 exists | Stale residual numbers. |
| 5 | `docs/audits/BRANCH_INVENTORY.md` text "the same eight nonancestor refs" | eight non-ancestors | live: 9 non-ancestors | Historical count; not re-verified against an earlier tip. |

Not checked and not claimed: other stale statements in docs/ (scope limited to the paths named in the brief).

## 6. Recommended next micro-missions

1. Owner: decide licence (LICENSE and README on PR #71 disagree with main's README). Owner only.
2. Owner: decide D-100 (retroactive DCO attestation, option A or B) and name a security reviewer to satisfy QV-30 two-approval rule. Do not pick these in an agent mission.
3. Owner decides the B2-07 peerless / whole-disk policy (lone host with empty `gossipPeers`, non-public election, or imported log: `packages/server/src/gossip.ts:159-160` returns `true` without a peer check). Then add tests for that policy. The signing-floor gate itself exists (see section 3).
4. Owner decides the N-32(b) aborted-transfer policy (acknowledgement exists; the aborted-transfer path is only implicit). Then add tests.
5. No mission: B2-16 admission already uses the catalog through `controlAdmissionSchema` (section 3).
6. Micro-mission B2-05: run `packages/protocol/test/control-sequence.test.ts` and `verifier-py/tests/test_control_sequence.py` to confirm the legacy boundary.
7. Branch hygiene (owner): the 9 non-ancestor branches hold 25 unique commits; keep unmerged. Owner decides whether any is superseded.
8. Update `trace/links.json` only through its owner flow (report need only here; not edited in this mission).

## 7. Reproducibility

- Merge commit: `a1b1fc5`; parents `891092bf3f4d3443f6e97ef4cdfe022d3211876c`, `0bce3a64e8ca35a274cbbfa9f96645cbe2f43a7f`.
- Evidence directory: `/tmp/claude-0/s/533104602673/scratchpad/evidence/A2-CONSOLIDATE/` (`branch-table.tsv`, `branch-table-sorted.tsv`, `branch-audit.sh`, `pr27-body.md`, `trace-check.log`, `check-links.log`, `conflict-markers.txt`).
