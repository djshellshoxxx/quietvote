# Auditor and Verifier Guide

> **Experimental and unaudited; not for real elections.** This guide describes the verification tools in the development checkout. Passing their tests does **not** certify ballot privacy, eligibility, tally correctness or the trustworthiness of the code you run.

Independent verification remains a design goal with external-review and release-qualification requirements. Start with [[User Guide]] for general limitations. The [current work ledger](../docs/audits/UNFINISHED_WORK.md) records implementation boundaries; the [consolidation report](../docs/audits/CONSOLIDATION_REPORT.md) distinguishes source preservation, test evidence and main promotion. Record the exact checkout revision with `git rev-parse HEAD` before relying on a report from that checkout.

## Prepare the input and trust information

Keep the original election export and separately obtained election identity, manifest hash, expected log keys, witness information and previously observed checkpoints. A checksum or key copied from the same export does not establish an independent trust anchor. The commands below read local files; they do not contact the election server to discover trusted keys or newer evidence.

Both command-line implementations accept election JSON and the existing uncompressed reference-server `.qvb` archive. A `.qvb` reader checks the tar framing and checksums, reconstructs election input from the board rows, and retains every available board body. It does not silently discard server-derived records to obtain a passing result. A convenience `election.json` alone may omit those records, so it is not the equivalent full-board comparison input.

The readers have different bounds and optional-member support. Both cap archive input at 64 MiB and read it without extracting files. Check the [TypeScript archive input contract](../packages/verifier/README.md#offline-archive-input) and [Python input contract](../verifier-py/README.md#running) for their exact member and entry limits. Compressed `.tar.zst` files are not supported by these commands.

## Run the TypeScript verifier offline

Use Node.js 22.18 or later and complete the repository's [development setup](../CONTRIBUTING.md#development) before going offline. From the repository root, replace `INDEPENDENT_MANIFEST_HASH` with the expected manifest hash obtained separately:

```sh
node packages/verifier/src/bin.ts election.qvb \
  --manifest-hash INDEPENDENT_MANIFEST_HASH --json
```

The installed command is `qv-verify`; the main CLI also provides `qv verify`. Replace `election.qvb` with a complete election JSON input when appropriate. The default command runs its canary self-test and includes the outcome in the report. Keep that self-test enabled.

For supplemental board authors, the existing `--extra-author-key PUBLIC_KEY_HEX` option accepts an independently obtained public signing key; it may be repeated up to 32 times. It does not grant coordinator, trustee, voter or control authority, and does not replace witness evidence. The [verifier README](../packages/verifier/README.md) describes those trust controls.

## Run the Python verifier offline

Use Python 3.11 or later. The verifier needs only the standard library; its dependency declaration intentionally contains no packages. From the repository root:

```sh
python3 -I verifier-py/qv_verifier verify election.qvb
```

The Python command writes its JSON report to standard output. It also accepts a JSON election and a separate board export:

```sh
python3 -I verifier-py/qv_verifier verify election.json --board board.json
```

A `.qvb` contains its own board; Python rejects `--board` with archive input. Optional `--receipts`, `--observed`, `--witnesses` and repeated `--extra-author-key` arguments supply the existing evidence formats described in the [Python README](../verifier-py/README.md#running). Supplemental keys must be obtained independently. Witness-key input applies only when the manifest has no witness list.

The Python election command currently has **no `--manifest-hash` option**. Running the two commands above therefore does not apply identical caller-supplied trust controls. Establish and compare the expected election identity and manifest through a separately reviewed procedure; do not treat the Python run as proof that the TypeScript command's independent manifest pin was checked again.

For the options in the checked-out Python version:

```sh
python3 -I verifier-py/qv_verifier verify --help
```

## Read the report and process exit status

Inspect the verdict, individual checks, findings and caveats. Default verification requires both the append-only board check and witness check to pass before returning `PASS`. Missing evidence remains incomplete; a fatal finding remains a failure. A tally display or an exit status alone does not explain which evidence was assessed.

| Outcome | Standalone TypeScript `qv-verify` | Python `verify` |
| --- | --- | --- |
| `PASS` | Exit 0 | Exit 0 |
| `FAIL` | Exit 1; also used when the canary self-test fails | Exit 1 |
| `INCOMPLETE` | Exit 3 | Exit 3; also used for a named unsupported capability |
| Usage error | Exit 2 | Exit 2 |
| Unreadable input | Exit 4 | Exit 2 |

Python also uses exit 2 for malformed input it cannot load. TypeScript reports parsed verification failures through its report. Consult the reported error as well as the exit status.

`--content-only` is an explicit, narrower check. Its `PASS` does not establish witnessed log integrity. It cannot turn supplied malformed or partial board evidence into `PASS`, or waive required witnesses. Use the ordinary commands above when assessing the supplied election and board evidence together.

### Archive and comparison limitations

- Ordinary final reference-server exports still contain derived records whose encoding/author contract prevents strict full-snapshot verification. Reading a supported `.qvb` does not close that separate [export compatibility gap](../docs/audits/UNFINISHED_WORK.md#remaining-engineering-and-qualification-boundaries).
- Redacted bodies remain absent evidence. Depending on other findings, the result can be `INCOMPLETE` or `FAIL`; content-only mode does not repair the missing board evidence.
- Optional receipt, signature and anchor attachments in an archive do not automatically become verified evidence. Follow each reader's documented input contract.
- Matching top-level verdicts do not establish identical reports or equivalent trust inputs. The content-only cross-verifier comparison excludes board, witness and sampled-receipt checks; those require their own evidence.

The older [PR #38 CI run](https://github.com/djshellshoxxx/quietvote/actions/runs/42883444584) recorded 27/27 matching top-level verdicts but 24/27 matching complete reports and correctly failed its comparison job. That is historical evidence for its recorded source. Later [approved parity work](../docs/reports/approved-python-parity-fresh-review-20261116.md) and the current work ledger describe subsequent changes and remaining limits. Neither an old pass nor an old failure qualifies a different checkout.

## Limits and operator checks

- The evidence can be incomplete or self-attested; supply and independently verify expected log keys, checkpoints, election context and the software build. An untrusted bundle alone does not establish authenticity.
- A verifier cannot establish real-world voter eligibility, freedom from coercion, a clean voting device, correct served browser code or secrecy against a colluding trustee threshold. See [[Privacy and Guarantees]].
- Do not infer release provenance from an unverified binary or a displayed build hash. Review [spec 19](../docs/19-client-supply-chain.md) and actual independently verifiable artifacts when they exist.
- External cryptographic/protocol review, human accessibility and translation acceptance, and owner sign-off remain missing. The current prototype is suitable only for nonbinding experiments.
