# QuietVote first engineering run — November 28, 2026 Pacific

UTC checkpoint: 2026-11-29 07:27:53 UTC. AI-assisted engineering work; not an independent professional audit. QuietVote remains experimental, unaudited and not for binding elections.

## Outcome and scope

The requested coordinator prompt was saved as an hourly task. Its explicit run-now action returned the saved prompt for execution in the originating conversation; this receipt records that actual inline run. It does not claim that an unattended scheduled run has already completed.

The open PR inventory fell from **20 to 2**. [PR #71](https://github.com/djshellshoxxx/quietvote/pull/71) is the existing canonical main-target candidate; [PR #27](https://github.com/djshellshoxxx/quietvote/pull/27) retains historical residual work. Seventeen PRs were closed as superseded after exact-head ancestry checks. GitHub recognized #74 as integrated into its base candidate branch after that branch was fast-forwarded. **No merge into main occurred.** All 83 source branches were preserved.

Main remained `019f4e789be2ff38a5fb2d348c3b225cc87cf296`. The candidate branch was non-force advanced from `45c1048e759df5a783edbf253bda268e36377dea` to the cumulative source `7802bd0c9de9b476b2f36ee355eb0f2dfae908d6`; direct remote-ref and PR readbacks confirmed it. This source already preserved 19 of the 20 open PR heads and 76 of the 83 branch tips. The final repairs/documentation publication is recorded in the current #71 body to avoid a self-referential commit ID in this file.

## Completed changes

1. **Npm lifecycle fixture:** the real-npm test inherited `npm_config_ignore_scripts=true`, correctly suppressing lifecycle hooks, while the fixture expected those hooks. The synthetic package now explicitly tests both enabled and disabled policies. Existing precheck failure, posttest failure, output, coverage and option-ordering assertions remain. Repository lifecycle policy and production launcher code are unchanged.
2. **Generated copy inventory:** regenerated `packages/web/COPY.md` from the existing English catalog, including its Experimental disclosure. No runtime catalog or guarantee changed.
3. **Offline auditor guide:** documented existing TypeScript/Python QVB commands, prerequisites, evidence options, exit codes and limitations. The Python CLI's lack of an independent manifest-hash flag is explicit. Historical parity observations are labeled historical. The Python README now identifies qualification of its implemented adapter instead of falsely listing implementation as outstanding. This is a bounded T-334 documentation slice, not full election qualification.
4. **Claims-report wording:** the previous R29 report quoted a term that its claims linter flags, even while describing its earlier correction. Rephrased that historical explanation without changing the reported event or linter rules.
5. **Durable continuation:** added the [refined coordinator prompt](HOURLY_ENGINEERING_PROMPT.md) and [run state](ENGINEERING_RUN_STATE.json), reusing the existing [unfinished-work ledger](UNFINISHED_WORK.md). No old task plan was overwritten.

## Verification

| Check | Observed result |
| --- | --- |
| Lifecycle fixture before repair | 4 passes, 1 failure under inherited ignore-scripts=true; matched hosted failure |
| Lifecycle fixture after repair | 5/5 pass |
| Repository tooling suite | 176/176 pass, zero failures/skips |
| Copy rules and generated inventory before/after | Before: 1 pass/1 fail; after: 2/2 pass |
| Full web workspace | 527/527 pass, zero failures/skips; 192.772 seconds |
| TypeScript root check | Pass |
| Separate AI engineering review | No blocking findings in the two CI fixes; focused fixture 1/1 and copy 2/2 |
| Actual Python entrypoint help | verify and adapter help pass |
| Actual TypeScript entrypoint usage | Expected usage and options; exit 2 with no input is expected |
| Repository Markdown links | Pass after guide/prompt integration; final composed validation is recorded in #71 |
| Requirement trace structure | Pass; this validates references, not completion percentages |
| Claims lint after historical wording correction | Zero findings across 447 checked files/45 rules before this receipt was added |
| Local code commit DCO | Codex-authored `9663c809c03c53cbb93fd69f9ba602d8ad46d29e` passes 1/1 |
| Exact-source ancestry | All 19 included PR heads preserved; #27 deliberately excluded from wholesale integration |

Focused counts overlap full-suite counts. Node was 24.22.3; Python was 3.12.14. Locked npm installation succeeded, and vendor installation verified two pinned packages/132 verbatim files. Python verifier has no third-party requirements. No new dependency or product runtime behavior was introduced.

The source-specific prior CI failure [46130596254](https://github.com/djshellshoxxx/quietvote/actions/runs/46130596254) identified the lifecycle fixture and COPY.md roots; its Python/build and production-browser jobs passed. That historical success does not qualify a later source. Newly published candidate CI must be inspected separately.

## Preservation map

The source heads below were read from GitHub and checked before cleanup. Their branches remain. The cumulative source is a descendant of every listed head except #27.

| PR | Preserved source head | Disposition |
| --- | --- | --- |
| #27 | `2aaf0a01816afb256a804c23dd45de86eca2a993` | held unique history |
| #43 | `810e7375ef3697a88fe903840f33494453e6777e` | closed superseded |
| #57 | `fd23cb3a481328a2b6315ae34cc2ee589b31aead` | closed superseded |
| #60 | `754c586aa65735d50514b543a62a5e3c96a4d138` | closed superseded |
| #61 | `04171611e8c8d836ede49c30f0c6f0acc9d0da05` | closed superseded |
| #63 | `0042967a76ef871d01f3726d1ff9331293e9a255` | closed superseded |
| #64 | `4b88209afb5a6c8fba1df06e0af8d1c1ac21d15f` | closed superseded |
| #65 | `0653163a3cee2b230398a572723a028c0dda6d7d` | closed superseded |
| #66 | `ae17bd0c2a33427a77b2d71673ed55787c463c6c` | closed superseded |
| #69 | `b239bc5a53098341ae634aca924dd8ccb8e2e719` | closed superseded |
| #70 | `8b417c6c8b86a7a9a9454468bf16bec0baa8517b` | closed superseded |
| #71 | `45c1048e759df5a783edbf253bda268e36377dea` | canonical integration candidate |
| #74 | `60e8f1790c129b9a1d19e5f16cf50e99cafcf241` | github recognized integration into candidate base |
| #75 | `5ae96e927b2fa63bfe6ec6fe9004efa1bad8fcf7` | closed superseded |
| #76 | `d38c55c3d6f0d8254967efea066cd282c4012553` | closed superseded |
| #77 | `6764bf231801a782a57b2778a344c6ab26063e9b` | closed superseded |
| #78 | `c110e06bc584e642e9130a82f7a16493ad8b12e3` | closed superseded |
| #79 | `f7e055d839a369f27a1be2c7a2653340a74a4862` | closed superseded |
| #80 | `492bf4c1c3451fb2d3a65eebd95a1ded02a72a91` | closed superseded |
| #81 | `7802bd0c9de9b476b2f36ee355eb0f2dfae908d6` | closed superseded |

Seven branch tips are outside the cumulative ancestry. The existing [branch inventory](BRANCH_INVENTORY.md) retains their exact dispositions: patch-equivalent visual CI repair; #27's selective recovery and held contracts; and obsolete/conflicting historical documentation/audit branches. The visual repair's equivalent patch was rechecked with `git cherry`. No unique branch was deleted.

## Main-promotion blockers

- **Provenance and commit policy:** the current checker flags 341 of the 560 historical cumulative commits. Issue counts overlap: 241 missing sign-offs, 10 author/sign-off mismatches, 103 subject-format findings and 114 subject-length findings. This is a checker result, not an assertion about anyone's legal rights. Historical attestation/policy resolution belongs to the owner and actual contributors.
- **Publication identity:** native Git push failed because this environment has no authenticated Git credential. The connected repository writer can publish reviewed tree bytes and guarded refs but does not expose commit-author selection. Local Codex-authored sign-offs are genuine; they do not match a connector-selected account author. No account-holder attestation was invented, and no DCO gate was weakened.
- **Formal review:** current #71 has no formal review submissions. Existing QV-30 promotion requirements and the ledger retain formal approvals, including a designated security reviewer for sensitive changes. The [maintainer list](../../MAINTAINERS.md) has no designated security reviewers. Agent review does not supply those approvals.
- **Qualification and contracts:** current source needs its own hosted/native outcomes. Existing platform/custody and unadopted authority, governance and freshness contracts remain in UNFINISHED_WORK. Consolidation does not resolve or activate them.

## Prompt changes based on this test

The initial prompt used general backlog discovery. Version 2 names the now-canonical #71 and closed PR dispositions, preventing another continuation chain. Ordinary runs compare changed refs first and fully reconcile every sixth run or when evidence is inconsistent. It reuses a verified environment, batches coherent source updates, preserves pending human gates without repeatedly retrying them, and uses the PR body for the final publication receipt instead of another CI-invalidating bookkeeping commit.

The test used a coordinator and three delegated workers for workflow review, consolidation/documentation and the isolated fixture repair. Workers were reassigned when their first task finished. Their handoffs carried concrete paths, source revisions, test outcomes and next actions. No paid external-agent service was started.

A prompt cannot extend platform execution or context limits. Each run continues through useful tasks while resources allow, then leaves a resumable checkpoint. The first unattended run is separate from this inline test. The configured task is hourly at minute 27 in America/Los_Angeles, starting November 29, 2026 at 00:27 local time.

## Next run

Read live #71, its post-publication receipt and exact-source CI first. Repair a newly evidenced qualification failure if one exists; otherwise select an unowned, accepted feature or acceptance gap from the existing ledger. Keep #27's unique residual work and held decisions intact. Do not reimplement these repairs, reopen superseded PRs, treat the JSON index as an atomic lock, or represent source consolidation as a main merge.

