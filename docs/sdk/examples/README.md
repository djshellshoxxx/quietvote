# SDK examples

Experimental and unaudited. Not for real or binding elections. Each script exits 0 only on PASS; FAIL is 1, usage
errors are 2, INCOMPLETE is 3, and unreadable or refused inputs are 4. `packages/verifier/test/sdk-examples.test.ts`
runs all four over the public `log-layer-4v` vectors.

```sh
# TypeScript, from the repository root
node docs/sdk/examples/verify-export.ts export.json
node docs/sdk/examples/verify-export.ts --manifest-hash <64-hex> export.json
node docs/sdk/examples/check-receipt.ts export.json receipts.json
# Python
PYTHONPATH=verifier-py python3 docs/sdk/examples/verify_export.py export.json
PYTHONPATH=verifier-py python3 docs/sdk/examples/verify_export.py --manifest-hash <64-hex> export.json
PYTHONPATH=verifier-py python3 docs/sdk/examples/check_receipt.py export.json receipts.json
```

`export.json` is an election bundle with its board log export in the `board` member; `.qvb` archives are also read.
Without log evidence the verdict is INCOMPLETE.

## Manifest hash pinning

Pass `--manifest-hash <64-hex>` (64 lower-case hexadecimal digits obtained out of band) to `verify-export.ts` or
`verify_export.py` to pin the election identity instead of trusting the bundle's self-reported `manifest_hash`. The
TypeScript example passes `pinnedManifestHash` to `verifyBundle`; the Python example checks the verified bundle's
`manifest_hash` (in JSON or the `.qvb` archive's `election.json`) against the pinned digest and fails with
`E_MANIFEST_HASH` on mismatch.

## TypeScript vs Python `witness_policy` behavior

Both verifiers require valid schema syntax for `board.policy.witness_policy` when a board export is present, but their
witness-key lookup differs:

- **TypeScript (`@quietvote/verifier`)** runs both protocol log verification (which trusts witness keys only from the
  signature-verified manifest `manifest.body.bb.witnesses` or caller `witnesses`) and `board.verifyLog` (which checks
  cosignatures against `board.policy.witness_policy` with the quorum clamped up to `manifest.body.bb.witness_quorum`).
  If the manifest's witness keys are not copied into `board.policy.witness_policy`, TypeScript reports `FAIL`.
- **Python (`qv_verifier`)** validates the shape of `board.policy.witness_policy` only as untrusted metadata and never
  grants copied keys or quorum authority; it takes trusted witness keys strictly from the hash-pinned
  `manifest.body.bb.witnesses` (or caller-supplied `witnesses` when absent from the manifest) and quorum from
  `manifest.body.bb.witness_quorum`.
