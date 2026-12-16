# QuietVote SDK contracts: index

Status: DRAFT, experimental. Not for real or binding elections. No licence is selected. No production readiness is claimed.
Branch: `qv/b8-sdk-contracts` (base `main` 0bce3a6). Docs, plus one node-only citation checker.

## Blocker

Rust SDK result types for protocol rejections are unspecified until OD-03 (error-code family) and D-09 (TS `ErrorCode` vs registry) are decided. The Rust `ErrorCode` has 24 `ERR_*` variants and no `E_*` variant. See `SDK-CONTRACT.md` section 4 (BLOCKER row) and `SDK-ERROR-MODEL.md` sections 1 to 4.

## Documents

| File | Content |
|---|---|
| `SDK-CONTRACT.md` | Scope, compatibility and versioning, maturity levels L1 to L8 with evidence, open owner decisions (BLOCKER and OD-01 to OD-19) |
| `SDK-LAYERS.md` | Layers L0 to L5: public surfaces, status, vectors that exercise each layer |
| `SDK-ERROR-MODEL.md` | Error code families, the QV-34 bridge map, check ids, SDK result shape (proposed), panics and exit codes |
| `SDK-DETERMINISM.md` | What must be deterministic, forbidden sources in the core, canonical ordering, evidence |
| `SDK-CONFORMANCE-GATES.md` | Gate table with exact commands where a branch defines them; NOT YET AVAILABLE otherwise |

## Citation legend

| Form | Meaning | Checked by `protocol/tools/sdk-doc-check.mjs` |
|---|---|---|
| `` `path:line` ``, `` `path:N-M` ``, `` `path:N–M` ``, `` `path:LN` ``, `` `path#LN` `` | PR #71 head `891092b`, read-only checkout (`QV_PR71_ROOT`) | Yes: file must exist (symlinks resolved, must stay inside the checkout), lines within the file |
| `` `main:path:line` `` | `main` at `0bce3a6` (this branch's base) | Counted as external, not checked |
| `` `b2a:path:line` `` | `qv/b2a-schemas` (pinned SHA below) | Counted as external, not checked |
| `` `b3:path:line` `` | `qv/b3-verifier-diff` (pinned SHA below) | Counted as external, not checked |
| `` `b5:path:line` `` | `qv/b5-rust-core` (pinned SHA below) | Counted as external, not checked |
| `` `b6:path:line` `` | `qv/b6-crypto-research` (pinned SHA below) | Counted as external, not checked |

Anything else that looks like a citation and does not parse (comma lists, `docs/34 section 9.2`, absolute paths, citations outside a code span) is reported broken by the checker. Fail closed.

## Branch pins

Cites to other branches are pinned to the "read at" SHA. They were read with `git show <branch>:<path>`.

| Branch | Read at (cited) | Tip at review | Note |
|---|---|---|---|
| `main` | 0bce3a6 | 0bce3a6 | this branch's base |
| PR #71 head | 891092b | 891092b | read-only tree `pr71-ro`; checked by the checker |
| `qv/b2a-schemas` | 4b1a8c2 | d6ff23f | tip moved after the cites were read |
| `qv/b3-verifier-diff` | 55984fc | 55984fc | earlier read at 0e09cbb gave different D-92..D-96 status (see OD-04) |
| `qv/b5-rust-core` | d7e4ffe | 0c38b1e | tip now includes an ErrorCode note (`b5:rust/README.md:47-48`) |
| `qv/b6-crypto-research` | a6df978 | a6df978 | unchanged |

Cites to other branches are pinned to the SHAs shown; they will be re-pinned at integration, when those branches are merged and the cites become in-repo paths.

## Evidence (session-local, not durable)

The files below live in the coordinator scratch directory and may be lost on reboot. Regenerate them with the commands given.
- Python vector run (`SUMMARY total=290 pass=290 fail=0 not_implemented=0` in this task): from a PR #71 checkout at `891092b`, run `PYTHONDONTWRITEBYTECODE=1 python3 -I -B verifier-py/qv_verifier vectors test-vectors/v1`.
- B3 differential run (`outputs=IDENTICAL`): from the B3 branch, run `sh protocol/differential/run.sh`. It writes its evidence to a scratch path by default (`EVID` variable in `run.sh`).
- Maturity levels L1 to L8 come from the project brief for this task. No repository file defines them.

## Checking citations

```
QV_PR71_ROOT=<pr71 checkout at 891092b> node protocol/tools/sdk-doc-check.mjs docs/sdk
node --test protocol/tools/sdk-doc-check.test.mjs
```

Without `QV_PR71_ROOT` the checker prints `SKIP` and exits 0. Prose outside code spans that looks like a citation is reported (fail closed). Non-citation prose is not machine-checked.

## Rules for editing these documents

- No licence text or licence field. No `license` key in any manifest.
- Owner-gated items stay OPEN. Do not resolve them in these documents.
- Every factual claim about code or spec carries a citation. Anything not verified is marked `[UNVERIFIED]`.
- No custom cryptography. The contract names audited-library providers only.
