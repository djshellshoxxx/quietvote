# Integration notes: two-team run stacked on PR #71

## Current continuation — 2026-12-19 (Pacific)

Continue the existing draft [#97](https://github.com/djshellshoxxx/quietvote/pull/97)
on dependency [#71](https://github.com/djshellshoxxx/quietvote/pull/71). The
[shared inventory](SHARED-INVENTORY-20261219.json) pins all 86 branch heads,
PR heads, observed checks, review lists and assignments. Initial #97 was
`000d8e79958eb0584911abb3fef13fff43ff209c`; #71 is
`fe83e83efb74705cb7b762ca43e770728a420ceb`; main is
`0bce3a64e8ca35a274cbbfa9f96645cbe2f43a7f`.

The dependency composes without conflicts, tree
`276d4278037bc4d7a7a276ecb0e9c2731df7dc77`. First published milestone
[`4eba67ac`](https://github.com/djshellshoxxx/quietvote/commit/4eba67ac957737294f47da910f4f2629e4d5aad7)
has #97 and current #71 as parents, exact tree
`57fdee9c9b3eb19d27356b4f93627d654ee3ac1a`. Git fetch/readback confirmed
that tree. The base remains the #71 branch; no PR was promoted to main.

At the publication boundary #71 advanced to
`498989627b8bcf9f6676f136342f570bfbe8851d`. The coordinator fetched that
head and composed it locally as `6ff2a4b6`, tree
`5f3afbb1fad4c1b98c317161828665f1f31f5706`. Its single `app.ts` conflict
uses the app team's preserved resolution covered by its separate AI review at
`fbb4f636c46f271d77613e71900181da69bbec7c`, recovered from its verified Git
bundle. All five app/trustee file SHA-256 values exactly match the independent
report. The app evidence archive hash and CRC pass. Read the
[application receipt](../reports/APP-QUALIFICATION-20261219.md) for its source
scope, failed aggregate web result and native/approval gates. The SDK tools,
registries, lockfile and reviewed changes above remain intact.

Three isolated workers owned CI/recovery assessment, portable-core conformance,
and independent dependency/contracts review. One coordinator owns app/SDK
integration. Their original local commits are `1dd8df2e` (CI), `66ed5608`
(core) and `57e71995` (review/ADR); the corresponding integration cherry-picks
are `7b338ea`, `fda9c1c` and `357a8da`. The dependency reviewer inspected both
implementation commits and independently reran the named controls. These are
separate AI engineering reviews, not appointed human/security approvals.

### Result and objective evidence

| Scope | Result and exact limit |
| --- | --- |
| TS/Python shared reports | **34/34 agree**: inherited 32-case content corpus plus default no-tally `INCOMPLETE` and witnessed `PASS` with all 14 checks. Exact result presence, check membership and no-evidence `not_run` states are enforced. Not complete all-feature parity. |
| Focused behavior | **33 TS, 24 Python and 19 Rust tests pass** in their named scopes. Counts overlap other checks and are not added as unique tests. |
| Recorded differential | **13 cases in seven groups**, both runs exit zero with byte-identical output, including the recorded approved capability difference. |
| Rust controls | Live QV-34 drift check; three mock-specific release refusals, feature-off control, unrelated-failure negative probes; locked all-target normal mock graph; five-file digest output identical twice. Rust is a digest/types/traits core, not an election/proof verifier. |
| CI coverage | Docs/SDK/tooling changes receive blocking citation, protocol/lifecycle and schema checks. Repeatable fixture differential is in main CI. Rust/QV-34 inputs trigger Rust CI; merge queue/manual runs are supported, and neither digest command failure can be masked. |
| Dependency evidence | Exact direct pins, 26 lock nodes, 22 registry archive checksums matched, published licence expressions, features/target edges and trust limits recorded. ADR remains **Proposed**. No Rust advisory/upstream/legal approval claimed. |
| Workflow/schema checks | Actionlint passed edited workflows; workflow controls, 95 protocol/lifecycle and 24 schema-tool tests pass; five schemas and 143 crosscheck rows have zero unexpected disagreements. |
| Coordinator checks | Vendor install/check, links, strict SDK citations, claims and diff checks pass. `npm audit --omit=dev --audit-level=high --json` completed with zero reported production vulnerabilities. |
| Full-root TypeScript | **Incomplete locally**: ordinary attempt printed `Killed`; serialized 512 MiB and, after composing the new app head, 768 MiB old-space attempts terminated with captured exit **137** and no compiler diagnostic. Cause is not established. Focused SDK script compilation passed. The app team's separate assembly records a bounded compiler pass; it does not replace a successful current-head full typecheck. |
| Trustee/native integration | New #71 retains the exactly-one concurrent writer assertion at the durable boundary and adds true child-process conflict refusal, with no trustee production delta. Its independent 4/4 Linux proof is bound to file hashes that match this composition. The initial Windows failure remains historical; current-head native/full-matrix results are still required. |

Reproduction and source scopes:
[portable core](PORTABLE-CORE-20261219.md), [stack/CI](STACK-CI-20261219.md),
[dependency and independent review](DEPENDENCY-REVIEW-20261219.md),
[Rust dependency ADR](../adr/rust-conformance-dependencies.md),
[SDK gate table](../sdk/SDK-CONFORMANCE-GATES.md).

### Held decisions and integration gates

The [decision packet](../decisions/DR-SDK-STACK-20261219.md) gives concrete
options and acceptance evidence for public/core bundle boundaries, D-97 layering
and version-policy mapping. It records proposals, not approvals. Accepted
QV-ADR-027 defaults remain authorized; PY-01's TS flag/Python named refusal
stays explicit. Error-family unification and other recorded owner policies
remain held. No cryptographic construction, signed encoding, identifier or
candidate vector was selected or changed by this continuation.

Licensing conflicts, personal/author-matched DCO, dependency approval, version
impact and the required two approvals including the appointed security reviewer
remain gates. API publication records the connected account as publisher;
commit prose preserves genuine Codex source attribution without inventing a
personal owner sign-off. Historical attestations are untouched. The
[SDK source bundle](../provenance/quietvote-sdk-continuation-20261219.bundle)
preserves all three worker originals and the local composition through
`6ff2a4b6` (38,760 bytes; SHA-256
`72136c523061e63694525cee7af4881fa6f086819bc41618cf6682bc4e22970f`).
It requires `000d8e79`, `4eba67ac` and `49898962`; `git bundle verify` passes.
The later final evidence-only receipt lies outside its own bundle.

No #27 patch was imported: the compatible slices are already represented or
tracked in the existing ledger. Preserve that donor and its provenance. No
discretionary fuzz, stress or broad QA campaign was launched. Existing mandatory
hosted checks remain required. New-head results supersede earlier receipts only
for the exact checkout they test; queued, skipped or cancelled checks are not
passes. Merge dependency-first only after fresh head/base checks and formal
gates permit; release and deployment stay separate.

## Original #97 assembly receipt — historical source scope

QuietVote is experimental software. It is not for real elections. Nothing in this branch changes that.

This branch collects the work of two coordinated engineering teams (application and protocol/SDK) on top of the head of PR #71 (`891092bf3f4d3443f6e97ef4cdfe022d3211876c`). It is a **stacked draft PR**: its base is `codex/quietvote-comprehensive-consolidation`, so the diff shows only this run's work. Nothing here was merged from a historical donor branch. Donor branches were read, not merged (see `A2-consolidation.md`).

Size note for the PR template: the diff is far above 400 lines. This file is the design note. Each lane has its own report under `docs/engineering/`, `docs/architecture/`, `docs/protocol/`, `docs/sdk/`, `docs/research/` or `docs/decisions/`.

## 1. What is in the branch

177 commits, linear (no merge commits), on `891092b`. Commit messages were normalised for the repo's subject rules (45 subjects shortened or re-typed; trees unchanged) and carry the controlling session's attribution. `COMMIT-MAP.tsv` maps every pushed commit to the assembly commit and to its source branch and commit.

`<session-scratch>` in the reports means the session's temporary working directory (logs, review worktrees, evidence). It is not part of the repository and is not reachable from it. Evidence cited there was produced during the run and is summarised in the reports; it is not reproducible from this tree alone.

| Source branch | Commits | What it adds | Review status |
|---|---:|---|---|
| `a1-build` | 1 | Baseline and compile recovery report (documentation only) | Accepted. The root cause of an earlier process kill during the baseline run is undetermined. |
| `a0-matrix` | 2 | Completion matrix generated by the repo's own tool | Accepted. Figures are the PR #71 baseline; see section 6. |
| `a2-consolidate` | 2 | Consolidation analysis of PR #71 and the donor-branch census | Accepted. Documentation only. |
| `a8-ux-audit` | 2 | UX and accessibility audit against WCAG 2.2 AA and the CDL identity | Accepted. Static audit. |
| `s1-security-audit` | 3 | Static security review of the application and protocol code | Accepted. AI-assisted static review; it is not an independent professional audit. |
| `a9-browser` | 1 | Browser and platform qualification report (Issue #89) | Accepted. One browser engine only (Chromium 158). |
| `fix-s2-06` | 6 | Invite issuance is refused after `roll_commit` (server gate, tests, report) | Independent review: approve with fixes. Fixes applied. |
| `fix-s1-01` | 9 | Placeholder ciphertexts counted in alpha-overlap checks, TypeScript and Python, red-then-green | Independent review rounds, fixes applied. Python parity tests included. |
| `a8-lane-a` | 24 | Join-error association, inline over-selection refusal, loading announcements, review focus and per-contest Change buttons, closing-minute notices, Election ID reminder | Two independent reviews, both approve with fixes. Round-2 fixes applied (closing notices fire once and stop on cast, lock and route change). |
| `a8-lane-b` | 18 | Copy and contrast fixes, storage-claim check in the browser journey | Independent review found three issues; fixed in round 2. |
| `fuzz-ts` | 19 | Seeded fuzz tests for the QV-JSON, hex, `u64`, manifest and verifier paths, plus three small production fixes | Three independent reviews. See `A10-fuzz-ts.md`. |
| `b1-spec-reconcile` | 5 | Reconciliation of main's specs with PR #71's, with an owner-question list | Accepted. |
| `b2a-schemas` | 11 | Machine-readable schemas and state machines with fixtures and drift checks | Accepted after review fixes. |
| `b3-verifier-diff` | 2 | Differential runner: TypeScript and Python verifiers on the same inputs | Accepted. |
| `b5-rust-core` | 27 | Rust reference core: conformance verifier, mock-guarded crypto placeholder, path and manifest hardening | Accepted after three review rounds. |
| `b5-fuzz` | 3 | Seeded fuzz and hostile-input tests for the Rust core | Accepted. No defects found. |
| `b6-crypto-research` | 3 | Cryptography landscape, decision record and encrypted-tally qualification plan | Accepted. About a third of table cells rest on primary sources; the rest are marked `[UNVERIFIED]`. |
| `b8-sdk-contracts` | 6 | Portable SDK contracts and layering | Accepted after review fixes. |
| `b8-repin` | 12 (+1 sanitisation) | Re-pinned SDK citations to in-repo files; citation checker | Accepted. 308 citations, 0 broken, 0 external. |
| `b9-compartments` | 10 | Compartmentalised architecture and dependency-rule tool | Accepted. Licence headers removed (the licence is an owner decision). |
| integration | 10 | Rust CI workflow, spec-graph pinned to a git object, secret-scan allowlist entries, link and lint fixes, one browser-journey timing fix, scratch-path sanitisation | Checked by the gate run in section 3. |

## 2. Branch-level choices

- **Linear history on PR #71.** Team A's work was based on PR #71; Team B's on main, with no file overlap. All of it applies as cherry-picks with no conflicts.
- **No `Signed-off-by` was added.** The repo's DCO workflow requires one per commit. A sign-off is a personal attestation, and `CONTRIBUTING.md` leaves historical sign-off to the owner. The `dco` check therefore fails on all 177 commits, and only on that rule. See section 5.
- **Licence untouched.** Main's README says no licence is selected. PR #71 declares AGPL-3.0-or-later. The conflict is documented and not decided. (Note, 2026-12-25: this describes that run. The README in this tree now states AGPL-3.0-or-later and `LICENSE` holds the AGPL text; licence headers are still open, item 41 of `OWNER-DECISIONS-20261225.md`.) SPDX headers were removed from the two files that carried them in Team B's dependency-graph tool.
- **Rust CI** (`.github/workflows/rust.yml`) uses only first-party actions pinned to full SHAs, `permissions: {}` at workflow level with job-level `contents: read`, stale-run cancellation, path filters, and `cargo --locked -j 2`.
- **Secret-scan allowlist.** 118 exact path-and-hash entries were added for fixtures that copy public keys already allowlisted elsewhere (the scanner flags any 64-hex value next to a field called `key`). Every value matched an existing reviewed hash; no new value is exempted. The owner should review them.
- **Claims lint.** Sixteen lines in research and non-claim wording carry the repo's inline ignore marker; one word was reworded.

## 3. Verification on this branch (final revision)

Run on the final tree with Node 22, Python 3.13, Rust 1.97, Chromium 158 (`QV_REQUIRE_BROWSER=1`), one gate at a time.

| Gate | Result |
|---|---|
| Typecheck, deps check, lockfile lint, action pin check and tests, SBOM, security.txt template, vendor check | pass |
| `trustee` / `crypto` / `protocol` / `verifier` | 166 (3 skipped) / 130 / 452 (1 todo) / 65 tests, 0 failures |
| `cli` / `board` / `web` / `server` | 259 (11 skipped) / 90 / 578 / 734 (1 skipped) tests, 0 failures |
| Repo tooling tests | 176 pass |
| TypeScript vectors | 438 of 438 |
| Python verifier | 283 unit tests pass; vector sweep 290 of 290 |
| Verifier comparison | 32 of 32 agree on the shared checks |
| Production web build, i18n check, licence snapshot | pass |
| Claims lint, link check, traceability check, release notes lint and tests | 0 findings, 0 broken links, pass |
| Secret scan, tree mode | pass |
| Browser journeys, 18 of 18 | pass (automated accessibility checks 49 of 49; not a WCAG conformance claim) |
| Rust: fmt, clippy `-D warnings`, tests, mock guard, no-mock-in-graph, conformance verify twice | pass; outputs identical |
| Team B tools: spec graph, normative lint, dependency graph, SDK doc check, lifecycle (95 node tests), schema validation and crosschecks, Python tool tests, differential run | pass. The dependency graph exits 1 for the known D-97 edge only, and its output equals the committed graph. |
| DCO check | **fails**: `DCO_MISSING` on 177 of 177 commits (section 2). No other rule fails. |
| Secret scan, history mode | **incomplete**: the input limit is reached. It is incomplete on `891092b` as well (finding limit), so this predates the branch. |

Not run: `npm audit` (needs the network), hosted CI (the branch is not pushed when this file is written), screen-reader testing, other browser engines, load or stress benchmarks.

## 4. Owner decisions left open

None of these was decided by the run. Each is recorded in the lane report named.

1. **Licence** (README says none; PR #71 says AGPL-3.0-or-later). Since then the README states AGPL-3.0-or-later; see item 41 of `OWNER-DECISIONS-20261225.md` for headers.
2. **DCO sign-off** for historical and new commits.
3. **Lost-key invite flow** versus the new issuance gate (`docs/04` section 6.3; `A4-s2-06-fix.md`).
4. **Accessibility lane A and B items:** counter announcements versus QV-13-REQ-021 and the audit's polite-region test, the loading region deviating from the audit's acceptance test, QV-13-REQ-094 visible text, the "V6" reminder mapping, client clock versus board time for the closing notices, the settings-load await, M9 catalog ownership, OD-A8-1/4/5, other locales, the recovery-storage string, and two remaining overclaim strings (`A8-lane-a-report.md`, `A8-lane-b-report.md`).
5. **B1:** an extra top-level key in a bundle verifies as PASS through the library's content-only mode. The TypeScript CLI refuses it; the Python verifier accepts it (`A10-fuzz-ts.md`). Whether `board` is a legal bundle member must be settled first.
6. **S1-02 and S1-03** (accepted residuals) and freezing any vector for S1-01.
7. **Protocol items:** error-code families (`E_*` versus `ERR_*`), D-92 to D-96 spec amendments and vectors, D-95 divergence, D-97 (protocol imports board), D-100, B3-06, B3-27, QV-30, the QV-09/QV-29 bucket, export-derived records, invite-token width, REQ-026 custody, Governance v1, PY-01 and PY-02.
8. **Dependencies:** the Rust crates `sha2`, `hex`, `serde_json` and `libc` are exact-pinned and need the ADR the PR template asks for.
9. **Secret-scan allowlist entries** added in this branch (section 2).

## 5. Limits of the evidence

- Reviews were run by delegated review agents, then checked by the controlling session by reading diffs and re-running gates. They are not independent professional reviews. They do not replace the external security review and release ceremony that `docs/` lists as required.
- Test vectors are candidate and unsigned; none is frozen.
- Fuzzing is seeded and deterministic smoke testing, not coverage-guided. It does not cover the server routes or the pinned-roll, Merkle and base32/base64 decoders.
- The Python and TypeScript `u64` helpers differ on booleans and error types (`A10-fuzz-ts.md`).
- The static security review did not run the code under attack.
- Browser qualification covers one engine.

## 6. Completion matrix

`COMPLETION-MATRIX.md` is generated from `trace/matrix.json` by the repo's tool. This branch does not change that file, so the matrix still shows the PR #71 baseline (27% of in-scope rows covered; 30% of Must rows). It is not recomputed and is not a measure of this run's progress. Moving rows to `implemented_tested` needs per-requirement linking and review that was not done here.

## 7. Reproducing the gates

```bash
npm ci --ignore-scripts && npm run vendor:install
npm run typecheck && npm test && npm run vectors:check
python3 -I -B verifier-py/qv_verifier vectors test-vectors/v1
( cd verifier-py && python3 -I -B -m unittest )
QV_REQUIRE_BROWSER=1 QV_CHROMIUM=/opt/pw-browsers/chromium bash .github/scripts/run-browser-journeys.sh
( cd rust && cargo fmt --all --check && cargo clippy -j 2 --locked --workspace --all-targets -- -D warnings && cargo test -j 2 --locked --workspace )
node scripts/lint-claims.mjs && node scripts/check-links.mjs && node scripts/trace.mjs --check && node scripts/secret-scan.mjs --json
```
