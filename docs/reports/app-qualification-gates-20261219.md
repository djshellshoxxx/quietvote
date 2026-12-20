# Application qualification gate evidence

| Ref | Pinned commit |
| --- | --- |
| `main` | `0bce3a64e8ca35a274cbbfa9f96645cbe2f43a7f` |
| [PR #71](https://github.com/djshellshoxxx/quietvote/pull/71) | `fe83e83efb74705cb7b762ca43e770728a420ceb` |
| [PR #97](https://github.com/djshellshoxxx/quietvote/pull/97) | `000d8e79958eb0584911abb3fef13fff43ff209c` |
| Local merge tree of #71 and #97 | `276d4278037bc4d7a7a276ecb0e9c2731df7dc77` |

The PRs have merge base `891092bf3f4d3443f6e97ef4cdfe022d3211876c`. The command `git merge-tree fe83e83 000d8e79` assembled both inputs without conflicts. #97's integration report references the older base. Its hosted results apply to its published run, and the exact merged tree still requires qualification.

## Hosted results on the pinned heads

| Check | #71 | #97 |
| --- | --- | --- |
| Typecheck, dependency boundaries, action pins, lockfile, SBOM emission and high/critical dependency audit | Passed | Passed |
| Workspace tests | 22 of 24 matrix jobs passed, one failed, one cancelled | All eight Linux jobs passed. Regular PR configuration omitted the macOS and Windows jobs. |
| Vectors, Python verifier, comparator, web build, i18n and dependency licence snapshot | Passed | Passed |
| Browser journeys, CSP and automated accessibility | Passed | Passed |
| Pseudo-locale visual checks | Passed | Passed |
| Claims lint, documentation links and traceability | Passed | Passed |
| Repository secret scan | Passed on the tree | Passed on the tree |
| Demo | Passed | Workflow restricted to PRs targeting `main` and qualifying paths |
| Rust | Workflow introduced by #97 | Passed |
| DCO and commit format | Failed | Failed |
| Optional coverage | Skipped as configured | Skipped as configured |

Sources are the [#71 CI run](https://github.com/djshellshoxxx/quietvote/actions/runs/50582749715), [#97 CI run](https://github.com/djshellshoxxx/quietvote/actions/runs/49778359393) and [#97 Rust run](https://github.com/djshellshoxxx/quietvote/actions/runs/49778359524). The hosted PR secret scan uses tree mode. History mode is scheduled or manually dispatched. #97's integration report records an incomplete local history scan at its configured limit.

- Windows Node 24 `trustee+crypto` failed TR-03 at the assertion requiring exactly one successful release. It observed zero. The log omits the reasons for the two rejections. Carry the strict one-success requirement into the corrected candidate's Windows qualification. [Failed job](https://github.com/djshellshoxxx/quietvote/actions/runs/50582749715/job/156079309423)
- Windows Node 22 `cli+board` was cancelled during workspace tests after approximately 20 minutes, the configured job limit. Setup and dependency installation passed. The last test output preceded cancellation by over three minutes. The log supplies neither a completed CLI verdict nor a board verdict, and it gives no cause for the stall. Capture the exact job outcome on the corrected candidate. [Cancelled job](https://github.com/djshellshoxxx/quietvote/actions/runs/50582749715/job/156079309226)
- The #71 snapshot includes a neutral Mergify check. Both PRs were drafts with no submitted reviews, review threads or requested reviewers.

The workflow helper suites for action pins, input coverage and the browser runner passed all 22 tests on `fe83e83`. These tests check workflow configuration and runner behavior. Hosted exact-stack results are still needed.

## Repository gates and ownership

[QV-30 sections 9–10](../30-engineering-standards.md#91-required-status-checks-branch-protection-on-main-and-release) describe the intended branch protection. Current workflows provide broader combined contexts for typecheck, dependency checks, workspace tests, conformance, browser journeys, SBOM emission, documentation and DCO. This inventory identified no CodeQL or byte-for-byte reproducible-build workflow. The intended required-status mapping, stale-review dismissal and merge queue policy need confirmation from repository settings. Approval enforcement cannot be inferred from observed check names or the neutral Mergify result. The repository lacks the settings snapshot named by QV-30-REQ-016.

The owners must provide the required two approvals for restricted paths, including an appointed security reviewer. [CODEOWNERS](../../.github/CODEOWNERS) identifies a wildcard owner and labels the maintainer and security-reviewer setup a placeholder. Qualification and approval apply to the final reviewed candidate and its merge-queue revision.

The local DCO checker reproduced the hosted failures using their actual PR bases.

| Range | Commits examined | Commits with issues | Issue counts, with overlap |
| --- | ---: | ---: | --- |
| `0bce3a64..fe83e83` | 578 | 345 | 241 missing sign-offs, 14 author mismatches, 103 invalid subjects, 114 overlong subjects |
| `fe83e83..000d8e79` | 178 | 178 | 178 missing sign-offs |

The repository owner must resolve the historical ranges with the actual contributors and approve the licensing decision. `main` states that no licence has been selected. Both PR trees carry AGPL-3.0-or-later. The hosted dependency licence snapshot measures dependency metadata. The [contribution policy](../../CONTRIBUTING.md#sign-off-dco) requires each contributor's own attestation.

Use the exact merged tree for integration qualification while preserving both forward branches. Keep #97's shared contracts, Rust and SDK under the protocol/SDK reviewers. Once the candidate includes the application fixes, run the full matrix using the existing `ci:full-matrix` trigger and record results for the precise candidate tree. Check Rust, browser, conformance, supply-chain, docs and DCO together with the platform jobs. The repository owner controls any landing after the required checks, reviews and attestations are complete.
