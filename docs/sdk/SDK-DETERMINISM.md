# SDK determinism rules

Citations are in-repo `path:line` and are checked by `protocol/tools/sdk-doc-check.mjs` (see `INDEX.md`).
Scope: L1 (codec), L2 (validation) and L3 (verifier core) in `SDK-LAYERS.md`.

## 1. What "deterministic" means here

For a fixed input byte string and fixed options, an implementation must produce:
1. the same verdict (PASS / FAIL / INCOMPLETE) and the same per-check map (`packages/protocol/src/verify.ts:28-30`);
2. the same counts and, when emitted, the same `results` (`packages/protocol/src/verify.ts:41`);
3. identical canonical serialization within one implementation for fixed input/options (QV-JSON functions at `packages/crypto/src/json.ts:207`, `packages/crypto/src/json.ts:245`); cross-language parity compares the specified fields, not an unspecified serialized finding order;
4. the same exit code for the CLI (docs/34 says 0, 1 or 3: `docs/34-test-vectors-conformance.md:304-308`).

Comparison basis in the spec: hex outputs byte-exact, error codes exact strings, check results exact maps, `details` informational and not compared (`docs/34-test-vectors-conformance.md:408`). Any SDK claim of determinism must use these comparison rules, not a stronger one.

The report is compared, not the finding order. Finding order is NOT specified in any source read here [UNVERIFIED: no ordering rule found in docs/34 or docs/35]. Do not promise a finding order in the SDK API until the spec says so (open item OD-12).

## 2. Forbidden inside L1, L2 and L3

| Source of nondeterminism | Rule | Evidence (PR #71 head) |
|---|---|---|
| Wall clock | No clock reads. Date parsing of supplied strings is allowed for calendar validation. | TS: only `new Date(s...)` parse at `packages/protocol/src/manifest.ts:14`; no `Date.now`, no no-arg `new Date()`, no `performance` in `packages/protocol/src` or `packages/crypto/src`. Python: `datetime.strptime` only, at `verifier-py/qv_verifier/logcheck.py:422` and `verifier-py/qv_verifier/manifest.py:75`; no `time`, `random`, `secrets` import. |
| Randomness | None. Verifier does not take an RNG. | `Rng` and `systemRng` exist for producers (`packages/crypto/src/rng.ts:7`, `packages/crypto/src/rng.ts:11-16`). No `rng` parameter in `verify.ts`, `logcheck.ts`, `ballotlog.ts`, `rules.ts`, `manifest.ts` (grep). |
| Network | None. | `docs/34-test-vectors-conformance.md:410`. |
| Filesystem, environment | TS core: none (`packages/protocol/src` has no `node:fs`; no `process.env`). TS adapters import `node:fs`: `packages/verifier/src/main.ts:4`, `packages/verifier/src/canary.ts:4`. Python core: `verify_bundle` (`verifier-py/qv_verifier/election.py:206`) takes parsed dicts. Python file reads are outside the core: `verifier-py/qv_verifier/logio.py:44` (`load_json`, imported by `verifier-py/qv_verifier/api.py:16`), `verifier-py/qv_verifier/governance.py:390-391` (`read_export`, lazy import `verifier-py/qv_verifier/cli.py:54`), `verifier-py/qv_verifier/archive.py:176` (`load_archive`, `verifier-py/qv_verifier/api.py:13`), `verifier-py/qv_verifier/runner.py:96`, `verifier-py/qv_verifier/runner.py:144`, `verifier-py/qv_verifier/runner.py:192`, `verifier-py/qv_verifier/runner.py:205`, `verifier-py/qv_verifier/runner.py:222` (vector runner, `verifier-py/qv_verifier/cli.py:11`), `verifier-py/qv_verifier/adapter.py:38-39`, `verifier-py/qv_verifier/adapter.py:61-65` (adapter, `verifier-py/qv_verifier/cli.py:51`). |
| Floating point, null, out-of-range numbers | Rejected at parse, so no formatting variance. | `packages/crypto/src/json.ts:42-46` (rules); `packages/crypto/src/json.ts:215` (`Number.isSafeInteger`, `-0` rejected). Python `verifier-py/qv_verifier/qvjson.py:29-33` rejects floats and constants (`_reject_float`, `_reject_constant`). |
| Cooperative scheduling | Scheduling may pause between steps but must not change the result. | `packages/protocol/src/cooperative.ts:11` (callback yields; no result effect stated). Cancellation rejects instead of returning a partial report (`packages/protocol/src/verify.ts:71`). |

Rule for SDK: an L3 call that reads any of the above is a conformance failure, even if the output happens to match.

## 3. Stable ordering and canonical bytes

- Object keys are sorted by UTF-16 code unit before serialisation (`packages/crypto/src/json.ts:225`). This is the only ordering rule read in the codec.
- Strings must be NFC with no lone surrogates (`packages/crypto/src/json.ts:115-116`, `packages/crypto/src/json.ts:237-240`). The same string rules apply to output (`packages/crypto/src/json.ts:237`).
- Lower-case hex only (`packages/crypto/src/bytes.ts:28`, `packages/crypto/src/bytes.ts:30`). Upper case is rejected, not normalised.
- Array order is input order. Arrays are not sorted by the codec.
- Python must match: `qvjson.py` applies the same profile (`verifier-py/qv_verifier/qvjson.py:1-12` docstring).

## 4. Report identity and versioning of output

- `VERIFIER_ID` = `quietvote-protocol-verify/0.1.0` (`packages/protocol/src/verify.ts:54`). Python `IMPL_NAME` = `py-qv-verify`, version `0.1.0` (`verifier-py/qv_verifier/__init__.py:15-16`). The two reports differ by design in this field.
- Proposed rule (not in any spec): any change to verifier output for an unchanged input bumps the verifier version. Recorded as OD-12 with the ordering question.

## 5. Evidence and source scope

- Historical B8 Python-only evidence: `protocol/differential/run.sh:13-15` ran twice with identical output, sha256 `c77269c461b3207de988a27f171d1e656ac86f6d9be697d2194fb430e2fb04ba`. This session-local original receipt is not the current combined-source result.
- Current stack: the recorded TS/Python differential passed all 13 cases in seven groups twice with byte-identical output. The separate shared-report comparison passes 34 cases, including default no-tally and witnessed known answers. See [the current receipt](../engineering/PORTABLE-CORE-20261219.md). D-95 schema-flag-true is an explicit approved capability difference: TS retains the feature behind its flag; Python returns its named unsupported refusal. No all-feature or finding-order parity is claimed.
- The B3 index marks the register claim of a TS/Python difference as stale (`docs/decisions/INDEX.md:31`; fixture `protocol/differential/B1-05/`). Earlier register entries of such differences are at `docs/decisions/INDEX.md:50-62`. Any confirmed difference is semantic, not nondeterminism within one implementation.
- Vector set: 258 vector objects in `vectors[]` across `test-vectors/v1` have unique `id` values (measured by this run, no duplicates). A vector run compares exact outputs (docs/34 s10.3).

## 6. Deterministic report: what a conforming SDK must reproduce

| Output | Compared by | Status |
|---|---|---|
| verdict, check map | exact | Spec: docs/34 s10.3. Python runner compares (`verifier-py/qv_verifier/runner.py:76`). |
| counts | exact in election-report vectors | Python runner compares `counts` (`verifier-py/qv_verifier/runner.py:149`). |
| results | only when `chk.result.rules` passes | Spec: `docs/35-second-verifier.md:47` (QV-35-REQ-003). Adopted D-94 behavior is recorded in `docs/decisions/INDEX.md:14`; the older open register is superseded. The current comparison checks both presence and value. |
| findings | not specified | `docs/34-test-vectors-conformance.md:408` names only `details` as not compared; whether `findings` are compared is not stated there. [UNVERIFIED] Ordering OPEN (OD-12). |
| details | not compared | `docs/34-test-vectors-conformance.md:408`. |

## 7. Status

| Rule | Status |
|---|---|
| No clock, RNG, network, filesystem in L1-L3 | Direct-source observations above do not prove a capability-closed transitive import surface. D-97 and verify-only export boundaries remain explicit; G9 checks file digests, not this property. |
| Byte-identical output across runs | Recorded TS/Python differential repeated identically on the tested host (section 5). |
| Cross-implementation report parity | PARTIAL: 34 shared-report cases pass; feature scope and unspecified finding order remain explicit. |
| Rust verifier determinism | MISSING (no verifier core in Rust). |
| Rust hash-only primitives | PARTIAL: the Rust and Python adapters give equal answers on the 44 vectors the Rust adapter supports (`rust/crates/quietvote-core/tests/python_parity.rs:32`). This says nothing about other inputs or any verifier behaviour. |
