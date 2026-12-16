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

## Citations

All citations are in-repo `path:line`, `path:N-M` or `path#LN` and point at the integrated tree. They are checked by `node protocol/tools/sdk-doc-check.mjs`. Branch-prefixed forms (a main, b2a, b3, b5 or b6 label before the colon) are retired; `--forbid-external` makes any that reappear fail the check. Line numbers are valid at the commit that carries this document. Anything that looks like a citation and does not parse is reported broken (fail closed).

## Evidence (session-local, not durable)

The files below live in the coordinator scratch directory and may be lost on reboot. Regenerate them with the commands given.
- Python vector run (`SUMMARY total=290 pass=290 fail=0 not_implemented=0` in this task): from a PR #71 checkout at `891092b`, run `PYTHONDONTWRITEBYTECODE=1 python3 -I -B verifier-py/qv_verifier vectors test-vectors/v1`.
- B3 differential run (`outputs=IDENTICAL`): from the B3 branch, run `sh protocol/differential/run.sh`. It writes its evidence to a scratch path by default (`EVID` variable in `run.sh`).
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
