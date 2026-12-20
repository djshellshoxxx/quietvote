# Portable core checks, 2026-12-19

QuietVote is experimental and unaudited. Keep it out of real or binding elections.

The checks exercised SDK #97 source at `000d8e79958eb0584911abb3fef13fff43ff209c`
with this continuation. The exercised source and fixtures also match the
coordinator's local integration of dependency #71 `fe83e83e` at `0bc0ae1`
before this continuation. Node 24.24.0, Python 3.12.16 and Rust 1.97.0 ran the
focused checks below.

## TypeScript and Python report comparison

The [comparison runner](../../scripts/compare-verifiers.ts) validates registry
membership and compares verdicts, in-scope check statuses, cast/spoiled/counted
counts, context prefixes and the exact presence and value of `results`. The
existing content corpus still requests its trusted opt-out. For cases without
log evidence, the runner requires board append-only, board witness and receipt
statuses to be `not_run`. Only the witnessed case compares log verification
outcomes.

| Scope | Cases | Observed |
| --- | ---: | --- |
| Existing content corpus | 32 | TypeScript and Python agreed on all shared report fields. |
| Default verifier, [D-96 no tally](../../protocol/differential/D-96/expected.json) | 1 | Both returned `INCOMPLETE`. The aggregate, decryption and result-rule checks were `not_run`. Counts were preserved and `results` was absent. |
| Default verifier, [witnessed positive vector](../../test-vectors/v1/elections/log-layer-4v/vectors.json) | 1 | Both returned `PASS` and matched the expected map of 14 passing checks, including append-only, witnesses and receipts. |

Run `npm ci --ignore-scripts`, `npm run vendor:install` and
`npm run verifiers:compare -- --json` from the repository root. The comparison
reported 34 agreements and zero differences. The witnessed case supplies the
candidate board export, observed checkpoints and voter receipts. Both APIs use
the bundle's manifest hash, so this run covers internal consistency within
those fixtures.

The selected protocol and verifier suites passed 33 TypeScript tests. The
selected Python suites passed 24 tests covering approved report dependencies,
the incomplete verdict, manifest compatibility and default log policy.

```sh
node --test packages/protocol/test/approved-semantic-parity.test.ts \
  packages/protocol/test/report-semantics.test.ts packages/protocol/test/log-required.test.ts \
  packages/verifier/test/log-policy-fresh-review.test.ts
(
  cd verifier-py
  python3 -I -B -c 'import pathlib, sys, unittest; sys.path.insert(0, str(pathlib.Path.cwd())); unittest.main(module=None, argv=["unittest", *sys.argv[1:]])' \
    tests.test_approved_report_parity tests.test_incomplete_verdict \
    tests.test_manifest_compatibility tests.test_log_required
)
```

## Rust registry and mock guards

- The Rust registry tests compare check IDs in the live QV-34 table and the
  error-code excerpt with the committed Rust snapshots.
  [QV-34](../34-test-vectors-conformance.md#91-named-check-registry-schemacheck-idsjson)
  and [registry tests](../../rust/crates/quietvote-conformance/tests/drift_guard.rs)
- The [release mock check](../../rust/scripts/test-mock-guard.sh) requires
  Cargo's nonzero exit and the release guard's diagnostic. All three feature-on
  configurations hit the intended refusal and the feature-off release control
  passed. A simulated unrelated Cargo failure in each feature-on configuration
  made the script fail while its feature-off control still passed.
- The [dependency-graph check](../../rust/scripts/check-no-mock-in-graph.sh)
  verified locked normal dependency edges across Cargo targets with all features
  enabled. No other package depended on the test-only mock.

From `rust/`, the following focused checks passed.

```sh
cargo fmt --all --check
cargo clippy -j 2 --locked -p quietvote-conformance --test drift_guard -- -D warnings
cargo test -j 2 --locked -p quietvote-conformance --test drift_guard --test subset_consistency
cargo test -j 2 --locked -p quietvote-crypto-api --test contract
cargo test -j 2 --locked -p quietvote-crypto-mock-testonly --features test-only-mock --test insecure_mock
bash scripts/test-mock-guard.sh
bash scripts/check-no-mock-in-graph.sh
```

The test commands passed 19 tests. The Rust digest CLI also reported `pass=5`
and `fail=0` on its bundled subset in two byte-identical runs. The five passes
cover file digests. Verifier outcomes come from the TypeScript and Python runs.

## Contract decisions

- D-92 and D-94 retain their approved stop and result rules. For D-93, both
  verifiers stop rule evaluation after failed tally decryption and omit results.
  TypeScript reports a convenience-signature diagnostic as informational
  `E_SIG` and Python reports it as a note. Diagnostic representation is outside
  the shared fields compared here. [Decision index](../decisions/INDEX.md)
- PY-01 explicitly preserves the TypeScript implementation behind the
  trustee-mode flag. Python accepts `false` and refuses `true` as `E_UNSUPPORTED`.
  Ballot-level policy for zero-digest spoils without the flag remains open.
  [Approved register](../plan/DECISIONS-2026-11-04.md) and [D-95](../decisions/DR-D-95.md)
- D-96 uses the existing differential fixture as a known-answer case. The
  vector tree retains its candidate status and unsigned manifest.
  [Vector tree](../../test-vectors/README.md)
- Bundle-envelope and protocol-layer boundaries, D-97 layering and protocol
  versioning are pending owner decisions. Rust SDK protocol results still need an
  approved `E_*`/`ERR_*` contract and production provider decisions. Licence,
  personal DCO, independent security and protocol review, and release approval
  remain outstanding. [SDK contract](../sdk/SDK-CONTRACT.md)
