# Application qualification source and evidence

QuietVote remains experimental, unaudited and not for real elections. These artifacts preserve engineering work and its limits; they do not provide personal attestations, named security approval or release authority.

| Artifact | Bytes | SHA-256 |
|---|---:|---|
| [Incremental Git bundle](quietvote-app-qualification-20261219.bundle) | 25,449 | `f7015d44ab2502bcb152c6c4581ca1b714f41141507fe5fe119e927adc88466d` |
| [Evidence archive](quietvote-app-qualification-evidence-20261219.zip) | 85,091 | `4c81db4c3028a3ce45cec5d885178dc39a24ff0992dfaf71e3a405c80c66ecde` |

The bundle preserves original Codex author-matched sign-offs, isolated worker originals, app integration and the independently tested synthetic app/SDK merge. The connected GitHub publisher cannot preserve custom author metadata through its exposed commit tool; native Git push has no credentials. Published account-attributed commits deliberately have no invented account-holder sign-off and remain subject to DCO. The final receipt and these artifacts necessarily lie outside their own source bundle.

The bundle requires both `fe83e83efb74705cb7b762ca43e770728a420ceb` (#71 baseline) and `000d8e79958eb0584911abb3fef13fff43ff209c` (#97 baseline). In a repository containing those commits:

```sh
git bundle verify docs/provenance/quietvote-app-qualification-20261219.bundle
git bundle list-heads docs/provenance/quietvote-app-qualification-20261219.bundle
git fetch docs/provenance/quietvote-app-qualification-20261219.bundle refs/heads/codex/qv-exact-stack-20261219:refs/heads/recovered/qv-app-sdk-20261219
```

The recovered assembly commit is `fbb4f636c46f271d77613e71900181da69bbec7c`, tree `18455a9ea57d6e9cdd12faec87275554a000c4ea`. The assembly is a qualification source, not a request to merge historical branches or an approval to activate it. A fresh coordinator must re-check ownership and live refs. On the pinned pair, merging #71's app patch into #97 overlaps in `packages/web/src/ui/app.ts`; the recovered file is the resolution checked by the separate AI engineering reviewer preserving #97's limit/refusal/closing-notice logic and adding named-contest focus. Its complete source hashes are in the [independent report](../reports/app-qualification-independent-review-20261219.md). Do not overwrite a later team's changes without reconciling them.

The evidence ZIP holds 32 artifacts plus `MANIFEST.json`. CRC and every embedded SHA-256 were verified. Logs retain the failed full-web attempt, its isolated timezone rerun, the interrupted compiler, bounded successful compiler receipt, Windows baseline failure, cancelled-job evidence, focused red/green results, independent exact-stack results, conformance and source-custody checks. `execution-receipt.json` records command exit outcomes; the successful bounded compiler emits no stdout. These are overlapping observations and must not be added as unique test totals.

`trustee-interleaving-generator.mjs` preserves the controlled scheduling probe. On an authorized clean scratch checkout at the pinned application baseline, place it one directory above the repository as originally captured, run `node ../trustee-interleaving-generator.mjs`, then `node --test --test-reporter=spec packages/trustee/test/trustee-interleaving-probe.temp.ts`; remove only that generated temporary probe afterward. It uses the real unchanged persistence methods with controlled fixture scheduling. It demonstrates a possible fail-closed interleaving, not the original Windows rejection reasons. Routine qualification uses the committed TR-03 tests instead.

The final [application receipt](../reports/APP-QUALIFICATION-20261219.md) and [gate report](../reports/app-qualification-gates-20261219.md) state the required owner actions. No external audit, licence choice, historical DCO, protocol approval, production readiness or deployment approval is inferred from an artifact's existence.
