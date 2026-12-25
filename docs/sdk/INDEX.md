# QuietVote SDK contracts: index

Status: DRAFT, experimental. Not for real or binding elections. Licence conflict unresolved; this document selects none. No production readiness is claimed.
Integration: existing PR #97 on PR #71. Read the [current integration receipt](../engineering/INTEGRATION.md), [pinned inventory](../engineering/SHARED-INVENTORY-20261219.json) and [owner decision packet](../decisions/DR-SDK-STACK-20261219.md). The original source lane was `qv/b8-sdk-contracts`; its documents, schemas and tooling are now in this selected stack.

## Blocker

Rust SDK result types for protocol rejections are unspecified until OD-03 (error-code family) and D-09 (TS `ErrorCode` vs registry) are decided. The Rust `ErrorCode` has 24 `ERR_*` variants and no `E_*` variant. See `SDK-CONTRACT.md` section 4 (BLOCKER row) and `SDK-ERROR-MODEL.md` sections 1 to 4.

The Rust executable verifies vector-file digests; Rust tests check type-table consistency. It is not a Rust election/proof verifier. Traits and a test-only mock do not supply an available cryptographic provider. SDK maturity levels L1-L8 and architecture layers L0-L5 are separate naming schemes, not interchangeable completion claims.

## Documents

| File | Content |
|---|---|
| `SDK-CONTRACT.md` | Scope, compatibility and versioning, maturity levels L1 to L8 with evidence, open owner decisions (BLOCKER and OD-01 to OD-19) |
| `SDK-LAYERS.md` | Layers L0 to L5: public surfaces, status, vectors that exercise each layer |
| `SDK-ERROR-MODEL.md` | Error code families, the QV-34 bridge map, check ids, SDK result shape (proposed), panics and exit codes |
| `SDK-DETERMINISM.md` | What must be deterministic, forbidden sources in the core, canonical ordering, evidence |
| `SDK-CONFORMANCE-GATES.md` | Gate table with exact commands where a branch defines them; NOT YET AVAILABLE otherwise |

## Examples and checks

Runnable offline examples (TypeScript and Python) are in `docs/sdk/examples/`. The conformance runner, claim check and export-name lock are described in `scripts/conformance/README.md`. Capability listings: `qv-verify --capabilities --json` and `python3 -I -B verifier-py/qv_verifier capabilities`. Passing any of these is not a security claim.

## Citations

All citations are in-repo `path:line`, `path:N-M` or `path#LN` and point at the integrated tree. They are checked by `node protocol/tools/sdk-doc-check.mjs`. Branch-prefixed forms (a main, b2a, b3, b5 or b6 label before the colon) are retired; `--forbid-external` makes any that reappear fail the check. Line numbers are valid at the commit that carries this document. Anything that looks like a citation and does not parse is reported broken (fail closed).

## Evidence and historical scope

Current durable source-scoped summaries are in the [portable-core receipt](../engineering/PORTABLE-CORE-20261219.md), [CI receipt](../engineering/STACK-CI-20261219.md) and [dependency review](../engineering/DEPENDENCY-REVIEW-20261219.md). Original B8 scratch logs may be lost; their older totals are historical.
- Historical Python vector result (`SUMMARY total=290 pass=290 fail=0 not_implemented=0`): recorded on PR #71 at `891092b`; not a fresh combined-head result. Reproduce there with `PYTHONDONTWRITEBYTECODE=1 python3 -I -B verifier-py/qv_verifier vectors test-vectors/v1`.
- Current differential: run `sh protocol/differential/run.sh` from the selected stack. It writes reports to a temporary path by default (`EVID` variable). Current shared-field comparison: `npm run verifiers:compare -- --json`.
- Maturity levels L1 to L8 come from the project brief for this task. No repository file defines them.

## Checking citations

```
QV_PR71_ROOT=$PWD node protocol/tools/sdk-doc-check.mjs --forbid-external docs/sdk
node --test protocol/tools/sdk-doc-check.test.mjs
```

Without `QV_PR71_ROOT` the checker uses the repository root. Set `QV_PR71_ROOT` to an empty string to skip (prints `SKIP`, exits 0). Prose outside code spans that looks like a citation is reported (fail closed). Non-citation prose is not machine-checked.

## Rules for editing these documents

- No licence text or licence field. No `license` key in any manifest.
- Owner-gated items stay OPEN. Do not resolve them in these documents.
- Every factual claim about code or spec carries a citation. Anything not verified is marked `[UNVERIFIED]`.
- No custom cryptography. The contract names audited-library providers only. <!-- claims-lint-ignore -->
