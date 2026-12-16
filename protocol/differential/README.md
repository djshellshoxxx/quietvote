# protocol/differential: Python vs TypeScript verifier fixtures

Purpose: deterministic fixtures for the #86 items (D-92 to D-96, PY-01, PY-02, B1-08). Each fixture records what the Python verifier actually does on a derived input, and what the TypeScript verifier is expected to do from source reading. Decision records are in `docs/decisions/`.

## Layout
- `derive_inputs.py`: builds each `<id>/input/*.json` from the PR #71 read-only vector tree (`test-vectors/v1`). Reads `PR71_RO` (default `/tmp/claude-0/s/533104602673/scratchpad/wt/pr71-ro`). Writes only under `protocol/differential/`.
- `<id>/input/*.json`: bundles copied or mechanically derived from PR #71 head 891092b. Derived from `test-vectors/v1/mutations/*.json` (their `bundle` field) or from `test-vectors/v1/elections/tiny-yesno-3v/bundle.json`. Synthetic changes are listed in `derive_inputs.py`.
- `<id>/expected.json`: `cases` (name, op, input), `python` (observed output, recorded by `run.py --record`), `typescript` (status `NOT-EXECUTED`, reason, `from_source` citations).
- `run.py`: executes both verifiers per case (case table in `CASES`), records or compares with `expected.json`. Exit 0 iff all match.
- `run.sh`: runs `run.py` twice, each run under `flock` on the heavy lock, and checks the two outputs are byte-identical. Evidence goes to `$EVID` (default `/tmp/claude-0/s/533104602673/scratchpad/evidence/B3-VERIFIER-DIFF`).
- `ts/validate.mts`: TS manifest-schema probe (needs `TS_BUILD`).

## Ops
- `verify`: `python3 -I -B <PR71>/verifier-py/qv_verifier verify <bundle> --content-only` (full JSON report; exit 0 PASS, 1 FAIL, 3 INCOMPLETE).
- `validate`: `manifest.validate(bundle.manifest.body)` directly, with no signature or hash layer, so that the schema check is not masked by `E_MANIFEST_HASH` or `E_MANIFEST_SIG`.

## Re-running
```
sh protocol/differential/run.sh            # from the worktree root
python3 -I -B protocol/differential/run.py --record   # rewrite python blocks (review diff)
python3 -I -B protocol/differential/derive_inputs.py  # regenerate inputs
```

## TypeScript side
Executed (since 2026-12 review round 2). Build tree: `TS_BUILD` (default `wt/a1-build`, PR #71 head 891092b, `npm ci` already installed; this lane did not run any install).
- Verify: `node $TS_BUILD/packages/cli/bin/qv.ts verify <bundle> --json --content-only`, cwd `$TS_BUILD`. Observed: exit code, verdict, findings (code, class, seq), `chk.*` map, counts.
- Validate: `protocol/differential/ts/validate.mts` calls `validateManifest(body, roll.length)` from `$TS_BUILD/packages/protocol/src/manifest.ts`, same call as `verify.ts`'s manifest step.
- Source-reading citations stay in each `expected.json` under `typescript.from_source`.
- The earlier attempt in the read-only tree failed with `Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@quietvote/crypto'` because `node_modules` is absent there. That is why the build tree is used.
- Caveat (both verifiers): the bundle's own `manifest_hash` is used; no out-of-band anchor is supplied. TS reports `manifestHashSource: bundle`.

## Limits
- Each fixture checks one observation. The D-95 probe is schema-only (no signature). The D-95 ballot-level zero-digest case is not reached by any fixture (no trustee-mode vector exists).
- The B1-08 fixture covers two time probes. Numeric bounds, witness rules and tie rules are not probed.
- The B1-05 fixture covers two bidi probes in the manifest title (U+061C, U+202E). It does not cover other bidi code points.
- The fixtures do not establish security or correctness. The verifier is unaudited and experimental, and not for real elections.

## Licence and provenance
Inputs come from PR #71 head 891092b (`test-vectors/v1`, `verifier-py`). Licence unresolved (main says "no licence selected"; PR #71 carries AGPL-3.0). This directory adds no licence. Do not treat these files as licensed for reuse until the licence is resolved.
