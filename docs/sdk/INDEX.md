# QuietVote SDK contracts: index

Status: DRAFT, experimental. Not for real or binding elections. No licence is selected. No production readiness is claimed.
Branch: `qv/b8-sdk-contracts` (base `main` 0bce3a6). Docs only, plus one node-only citation checker.

## Documents

| File | Content |
|---|---|
| `SDK-CONTRACT.md` | Scope, compatibility and versioning, maturity levels L1 to L8 with evidence, open owner decisions (OD-01 to OD-19) |
| `SDK-LAYERS.md` | Layers L0 to L5: public surfaces, status, vectors that exercise each layer |
| `SDK-ERROR-MODEL.md` | Error code families, the QV-34 bridge map, check ids, SDK result shape (proposed), panics and exit codes |
| `SDK-DETERMINISM.md` | What must be deterministic, forbidden sources in the core, canonical ordering, evidence |
| `SDK-CONFORMANCE-GATES.md` | Gate table with exact commands where a branch defines them; NOT YET AVAILABLE otherwise |

## Citation legend

| Form | Meaning | Checked by `protocol/tools/sdk-doc-check.mjs` |
|---|---|---|
| `` `path:line` `` or `` `path:start-end` `` | PR #71 head `891092b`, read-only checkout (`QV_PR71_ROOT`) | Yes: file must exist, lines must be within the file |
| `` `main:path:line` `` | `main` at `0bce3a6` (this branch's base) | No |
| `` `b2a:path:line` `` | `qv/b2a-schemas` at `4b1a8c2` | No |
| `` `b3:path:line` `` | `qv/b3-verifier-diff` at `55984fc` | No |
| `` `b5:path:line` `` | `qv/b5-rust-core` at `d7e4ffe` | No |
| `` `b6:path:line` `` | `qv/b6-crypto-research` at `a6df978` | No |

Branch citations are read with `git show <branch>:<path>`. Branch tips moved during this run, so the SHAs above are the ones read. An earlier read of `qv/b3-verifier-diff` at `0e09cbb` and of `qv/b2a-schemas` at `afdd41b` gave different status text in places. Those differences are noted where they matter (OD-04).

Other evidence:
- Python vector run output: `/tmp/claude-0/s/533104602673/scratchpad/evidence/B8-SDK-CONTRACTS/py-vectors.out` (`SUMMARY total=290 pass=290 fail=0 not_implemented=0`).
- B3 differential run: `/tmp/claude-0/s/533104602673/scratchpad/evidence/B3-VERIFIER-DIFF/run-sh-output.txt`.
- Maturity levels L1 to L8 come from the project brief for this task. No repository file defines them.

## Checking citations

```
QV_PR71_ROOT=/tmp/claude-0/s/533104602673/scratchpad/wt/pr71-ro node protocol/tools/sdk-doc-check.mjs docs/sdk
node --test protocol/tools/sdk-doc-check.test.mjs
```

Without `QV_PR71_ROOT` the checker prints `SKIP` and exits 0. Only backticked `path:line` citations are checked. Branch-prefixed citations are not. Prose line numbers are not checked.

## Rules for editing these documents

- No licence text or licence field. No `license` key in any manifest.
- Owner-gated items stay OPEN. Do not resolve them in these documents.
- Every factual claim about code or spec carries a citation. Anything not verified is marked `[UNVERIFIED]`.
- No custom cryptography. The contract names audited-library providers only.
