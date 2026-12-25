# SDK examples

Experimental and unaudited. Not for real or binding elections. Each script exits 0 only on PASS; FAIL is 1 and
INCOMPLETE is 3. `packages/verifier/test/sdk-examples.test.ts` runs all four over the public `log-layer-4v` vectors.

```sh
# TypeScript, from the repository root
node docs/sdk/examples/verify-export.ts export.json
node docs/sdk/examples/check-receipt.ts export.json receipts.json
# Python
PYTHONPATH=verifier-py python3 docs/sdk/examples/verify_export.py export.json
PYTHONPATH=verifier-py python3 docs/sdk/examples/check_receipt.py export.json receipts.json
```

`export.json` is an election bundle with its board log export in the `board` member; `.qvb` archives are also read.
Without log evidence the verdict is INCOMPLETE. The TypeScript verifier also needs the witness keys copied into
`board.policy.witness_policy` of the export, and reports FAIL without them.
