# Independent application qualification review — 2026-12-19

QuietVote remains experimental, unaudited software, not for real elections. This is an independent AI engineering review, not an external security approval or professional audit.

## Recommendation and coverage

The bounded application patch has no unresolved blocking finding in the reviewed scope. Merge remains **conditional and blocked** on exact-head hosted checks and the required named approvals and personal attestations. This report does not approve licensing, historical DCO, shared protocol contracts, cryptographic constructions, release, deployment or activation.

| Finding severity | Count in reviewed patch |
| --- | ---: |
| Critical | 0 |
| High | 0 |
| Medium | 0 |
| Low | 0 |

The review covers all five trustee/web files changed for this objective and the one `app.ts` integration conflict. The repository is large, so review is deliberately limited to the persistence/refusal path, the review/edit/seal path and their direct helpers. The full 410-file SDK donor change is outside this review; the protocol/SDK team owns that qualification. No assurance percentage is inferred from these counts.

## Exact source

| Source | Commit |
| --- | --- |
| Application baseline, PR #71 | `fe83e83efb74705cb7b762ca43e770728a420ceb` |
| SDK donor, PR #97 | `000d8e79958eb0584911abb3fef13fff43ff209c` |
| Application journey patch on coordinator branch | `0309086` (worker original `249a3b2653eea0a977710f6f7af4ff9abc13ff8a`) |
| Trustee regression patch on coordinator branch | `7a93362` (worker original `c3c3efb72c5864448939c8f92089b848dda14ff0`) |
| App/SDK assembly merge reviewed | `b7677beb8eed51ec7c3e08dc30cb34a4af1c7375` |
| Explicit exactly-one assertion retained | `fbb4f636c46f271d77613e71900181da69bbec7c` |
| Exact integrated tree tested | `18455a9ea57d6e9cdd12faec87275554a000c4ea` |

The coordinator owns the authoritative ref, review and check inventory. A later documentation-only receipt commit can have a different tree; these source hashes bind this evidence to the reviewed files:

| Path | SHA-256 |
| --- | --- |
| `packages/trustee/test/audit.test.ts` | `17e00813474a3a686320714bb85b29513ebeb196d49f4cfd2f4a2489a6ef672c` |
| `packages/trustee/test/helpers/tally-release-child.ts` | `43a8ea87b7487ab7b7496d01fea5ba26bd6db8cb6986701b80935446c1f6b3f4` |
| `packages/web/src/ui/app.ts` | `12a0c93d37832b9a62c31156c1d424b5375f5e232d503f231e8fa35dc0d07691` |
| `packages/web/test/session-storage-ui.test.ts` | `dc5302802e6690cfa9e1596921161f5ec92badedf7ac6b694b919a16be963f39` |
| `packages/web/e2e/a11y-election.ts` | `8f844ff69ba0b198c23b3ff991f6548f4a61792fb3e63912b16f9b829e260cbf` |

## What the Windows failure establishes

The refreshed Windows Node 24 hosted output reports an assertion at `packages/trustee/test/audit.test.ts:157`: **actual 0, expected 1**. This assertion counts fulfilled results in the final `Promise.allSettled` race. It is not a child-process exit-code assertion. Despite the previous title, that test opens two `Trustee` objects in one Node process. The output establishes zero successful competing releases in that race; it does not establish acceptance of an inconsistent set by a second OS process.

The original expression starts the first `releaseTally(a)` before awaiting the second `Trustee.open` inside `c.act`. Its open/release scheduling can overlap persistence. History (`git blame`, baseline lines 136–157) traces this expression and title to `f042330`.

The coordinator's separate controlled scheduling probe demonstrates a concrete possible interleaving using the unchanged `save` and filesystem operations: the first writer durably enters `TALLYING`; a stale second writer acquires the lock; the first writer's final save refuses with `BUNDLE_LOCKED`; the second then refuses with `BUNDLE_CHANGED`. The durable result is `TALLYING` with no release. I read the probe generator and observed log. This is a deterministic implementation-level reproduction of the mechanism, **not** a capture of the original native-Windows rejection reasons, which the hosted log omits.

The patch resumes the synthetic race at the valid durable `TALLYING` boundary, opens both competitors before starting them, and retains the literal exactly-one-fulfilled assertion. It additionally checks the refusal class, winner packet, sealed state and public ledger. It changes no production persistence or native-custody code and no existing deadline. A new child process has its own fixed 90-second completion limit.

## Persistence and refusal review

| Invariant | Reviewed implementation/proof |
| --- | --- |
| A stale object cannot overwrite a changed bundle | Unchanged `Trustee.save` compares the sealed-file fingerprint under `withLock` before ledger or bundle publication (`trustee.ts:282–289` at baseline). |
| A failed save cannot later serve an unpersisted cached output | Unchanged `save` marks `writeFailed`; `assertUsable` refuses with `BUNDLE_REOPEN_REQUIRED` (`trustee.ts:290–297`). Existing focused regression remains. |
| A reopened released share refuses a different counted set | Unchanged `releaseTally` compares `counted_root` and `n_counted` before serving cached output (`trustee.ts:780–786`). The new separate-process CLI assertion requires exit 60 and `RELEASE_CONFLICT`. |
| Durable side effects precede returned output | The final tally save synchronizes the public ledger inside the lock before returning (`trustee.ts:807–810`). Regression compares the exact winner with both on-disk stores. |
| Refusal emits no new release | The child must complete without signal/startup error, emit no stdout, create no output file, and leave sealed bundle and ledger byte-identical. |
| Restore/copy-back carries earlier authenticated releases forward | `open`, `restore` and `adoptReleases` are unchanged; existing stale-backup and target-ledger cases remain in the focused run. |
| Native private-file custody remains enforced | No changes to the native Windows backend, POSIX staging, same-descriptor bounded reads, lock or production bundle encoding. |
| Release authorization is preserved | No changes to the verified-log, locally derived aggregate or witnessed-checkpoint gates (QV-17-REQ-040/041). |

The new child helper invokes the real `trusteeMain` command with synthetic passphrase and test KDF hooks already provided by the fixture API. It does not replace the release implementation or its refusal checks. The public ledger's documented residual limit remains: a filesystem operator can delete or roll back both bundle and ledger. This review does not expand that threat model.

Blast radius: trustee production delta is zero; `releaseTally` has one non-test repository caller, `src/cli.ts:334`, which the new child invokes. The new helper is under test fixtures and is not a runtime entry point.

## Application journey and integration review

The patch uses the existing ballot controller and catalog to render a focusable review heading and one named Change control per contest. Change retains selections and focuses the selected fieldset. A separate text element prevents the choice and Change label running together. The review table retains two columns, its accessible name and `translate="no"`. The existing controller remains responsible for review, edit, seal and send; no signing or custody path is added.

The coordinator's conflict resolution was compared with both parents and the PR #97 donor. It retains #97's inline over-selection refusal, linked limit text, existing live-region policy and closing-notice cleanup, adding the bounded contest-focus behavior. The tests exercise a second contest through keyboard editing, re-review, sealing and sending with retained choices. The DOM-adapter test verifies no network submission during review/edit. No shared contract, dependency, catalog or protocol file was changed by this bounded app patch.

## Independently executed proof

Runtime: Linux, Node `v24.24.0`. Local browser: Google Chrome for Testing `151.0.7922.34`, selected explicitly through `QV_CHROMIUM`. This is an alternate local binary; it is **not** evidence for Playwright 1.57's pinned hosted Chromium build, native Windows, other browser engines, manual assistive technology or WCAG conformance.

| Command on exact integrated source above | Result |
| --- | --- |
| `node --test --test-name-pattern='TR-03' packages/trustee/test/audit.test.ts` | Exit 0; 4 passed, 0 failed/skipped; includes the new separate-process refusal. |
| `node --test packages/web/test/session-storage-ui.test.ts` | Exit 0; 18 passed, 0 failed/skipped; the new review/edit case is named in the output. |
| `QV_REQUIRE_BROWSER=1 QV_CHROMIUM=/tmp/daw19-browser/chrome-headless-shell-linux64/chrome-headless-shell node packages/web/e2e/a11y-election.ts` | Exit 0; overview, rules, key, review, receipt and results checks pass, including contest-specific keyboard edit, retained choices, seal/send and 320/768/1280 px reflow. |

The exact integrated head/tree and all five scoped source hashes were unchanged after these checks. Earlier independent app-only evidence is also retained: the new review/edit DOM-adapter test passed 1/1; the full existing `a11y-election.ts` journey completed successfully; focused TR-03 cases passed 4/4. These earlier passes do not substitute for integrated-source evidence.

Initial reviewer setup attempts refused moved/symlinked dependency paths. The local dependency layout was corrected and the unmodified vendor check passed before the successful app-only browser run; no gate was bypassed. Those setup failures are not product failures.

## Evidence and qualification limits

The working logs are coordinator evidence artifacts, not durable URLs. Identifiers below allow their contents to be checked when packaged with the receipt:

| Artifact | SHA-256 |
| --- | --- |
| `windows-node24-tr03.log` | `08ba348d34b500c018158b5721d11ee367fad0fe3be7bcc494e9467185c536a8` |
| `trustee-interleaving.log` | `b4ca2184fc69e7822828f430d69bebeee5c8ff84655f7a61c990b500ef3adeed` |
| `trustee-interleaving-generator.mjs` | `b3df0ec31d9494ed4c9573277a7fe4685be20636151c7149ea960b3868d751ff` |
| `qv-review-stack-trustee.log` | `291cd379efee15e775de154978a0a09b764d2a1a469205870eb19c7142c270eb` |
| `qv-review-stack-web.log` | `9334500d428e6fa966d2002ccb52b1ed9885a091d4b42a15fa8c6a71043a90a9` |
| `qv-review-stack-browser.log` | `8b7e3693b8824f1c79154762ac521b78a2360a792f6ed848ac3be094ab2ed2b0` |

The coordinator reports a failed aggregate web run (558/559, organizer-timezone timeout), followed by isolated passing cases, and a default stack compiler attempt terminated with exit 137 and no diagnostic. The coordinator subsequently completed the exact-stack typecheck successfully with `node --max-old-space-size=768 node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` (exit 0). Both compiler results must remain recorded; the earlier interruption is not a source diagnostic. The failed aggregate web run remains failed evidence; focused objective passes do not convert it into a full-suite pass. This reviewer did not repeat broad QA, fuzzing, stress tests, all hosted platform jobs or the SDK conformance/security work.

Required next gates remain exact-head hosted Windows and mandatory CI results, successful required app/SDK conformance and release checks, licensing resolution, genuine personal DCO treatment, required named protocol/security approvals, and any deployment/activation approval. This engineering review supplies none of those approvals.
