# QV-34 conformance runner

Experimental and unaudited. A passing report says an implementation agrees with the candidate test vectors for the
named profile. It is not a security claim.

Implements `docs/34-test-vectors-conformance.md` section 10 (QV-34-REQ-008) for any program that speaks the adapter
protocol: one JSON object per line on stdin and stdout, logs on stderr.

```sh
# TypeScript reference
node scripts/conformance/run.mjs --tree test-vectors/v1 --profile P2 --out conformance-report.json \
  -- node packages/cli/bin/qv.ts vectors adapter --tree test-vectors/v1 --content-only
# Python verifier
node scripts/conformance/run.mjs --tree test-vectors/v1 --profile P1 --out conformance-report.json \
  -- python3 -I -B verifier-py/qv_verifier adapter --tree test-vectors/v1 --content-only
```

`--content-only` is needed because the election corpus carries no board log. It is the adapter caller's choice; the
runner never asks for it.

Other options: `--date <ISO 8601>` (or `SOURCE_DATE_EPOCH`) for byte-identical reports, `--timeout-ms` (default 60000,
per request), `--max-response-bytes` (default 4 MiB), `--language`, `--source`, `--build-hash` (copied into the report,
`null` when not given), `--iut-stderr`.

| Exit | Meaning |
|---|---|
| 0 | profile passed |
| 1 | a failure anywhere, or a `not_implemented` operation inside the claimed profile |
| 2 | usage error |
| 4 | vector tree refused (hash, file list, Merkle root, symlink or format); nothing was run |
| 70 | internal error |

## Several implementations, claims and the export lock

```sh
# Support table (profile x implementation). Separate commands with ':::'. --report-only: exit 0 even if a cell fails.
node scripts/conformance/run.mjs --tree test-vectors/v1 --profile P0,P1,P2,P3 --report-only --date 2026-01-01T00:00:00Z \
  -- node packages/cli/bin/qv.ts vectors adapter --tree test-vectors/v1 --content-only \
  ::: python3 -I -B verifier-py/qv_verifier adapter --tree test-vectors/v1 --content-only \
  ::: rust/target/debug/qv-rs-adapter
# Fails if an adapter's hello claims a profile it does not pass
node scripts/conformance/check-claims.mjs --tree test-vectors/v1 -- rust/target/debug/qv-rs-adapter
# Exported names of crypto, board, protocol and verifier (--update after review)
node scripts/conformance/api-surface.mjs
```

A table cell that did not pass reads `FAIL failed=<in profile> missing=<not implemented in profile> outside=<failed
outside the profile>`. With one implementation and one profile the report is the section 10.4 document.

## Operations and profiles

Accepted `--profile` values are the exact canonical identifiers `P0`, `P0-primitives`, `P1`, `P1-verifier`, `P2`,
`P2-producer`, `P3`, and `P3-trustee` (comma-separated, without duplicates; any unrecognized name exits `2`).

Vector files use their `operation`. Whole elections and the canary are sent as `verify.election {path}`, mutants as
`verify.mutation {path}` (verify the `bundle` member of that file). Paths are relative to the tree root. `judge.mjs`
lists the operations of each profile; an operation that no profile lists counts against every profile.

## Comparison

- Accepted inputs: exact output. Elections compare `verdict`, `checks`, `counts`, `ctx_prefix`, `results`.
- Rejected inputs: the response must be `ok: false`, with the same `failed_checks` where the vector gives them (and,
  for rejected elections that declare `codes`, the expected error codes). A different error code is listed under
  `code_mismatches` and fails only vectors tagged `strict_error`. A code also matches through the `map` in
  `test-vectors/schema/error-codes.json`.
- `ERR_UNSUPPORTED_OP` is `not_implemented`, never a pass. Adapter errors (`ERR_INTERNAL`, `ERR_PROTOCOL`,
  `ERR_REQUEST_TOO_LARGE`, `ERR_RESPONSE_TOO_LARGE`, `E_IO`), timeouts, crashes, wrong ids, extra or oversized output
  are always failures, never protocol rejections; the adapter is restarted (at most 5 times).
- Log-layer vectors tagged `verdict:` or `surfaces:` also need `details.verdict` and `details.notes` in the response.

## Limits

- The MANIFEST is unsigned, so `manifest_signature_valid` is always `false`.
- A rejected election carries only `failed_checks`, so `not_run` and `pass` are not told apart there.
- The runner opens no network connection, but it does not sandbox the implementation it starts.
