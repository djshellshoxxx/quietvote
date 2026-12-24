# Python verifier consolidation notes

Unaudited reference skeleton; not for real elections. This implementation remains independent of the TypeScript arithmetic and
does not import or call it. Audit regression tests also consume the synthetic public bundles preserved with the 2026-10-28 report.

## Log-layer differential, receipt chain and programmatic entry (2026-12-24)

`npm run verifiers:compare` now also compares both implementations on all 48
log-layer vectors and on receipt-chain cases. New modules `receiptchain.py` and
`api.py`. Archive content errors are uniformly `E_ARCHIVE`. Known differences the
vectors do not cover, not changed here because the claim or export shape is not
pinned by a spec, or the fix belongs to the other implementation:

* A receipt sample without `voter` passes here and fails `chk.receipts.sample` in TypeScript.
* Phase grammar (QV-18 §5.3 step 5): `qv-verify` applies all of it. Here a record that no
  spec names passes under `trustee_accept`, `trustee_decline`, `dkg_justification` or
  `keycheck` after the open, `ceremony_abort` after `joint_key`, `election_cancel` after the
  close, `tally_aggregate` after `tally_result`, and `key_destruction` before `audit_close`.

## Hostile log and receipt input (2026-12-24)

The comparator now also runs `packages/protocol/test/helpers/hostile-log.ts`, where
finding codes and fatality must match, not only verdicts and named checks. Changes here:

* `parse_promise` authenticates only what the log key signed. Unknown members,
  an unusable `inclusion` or a signed deadline other than +30 s no longer hide a
  broken promise; on an honoured promise each fails `chk.receipts.sample` only (X-27).
* A log-signed head that contradicts the export is `E_LOG_ROLLBACK` (larger) or
  `E_LOG_FORK` (other root) wherever it came from, no longer `E_LOG_CHECKPOINT`
  or `E_LOG_RECEIPT` (X-26).
* `log_signed_head` reads an observed or receipt head from the note text and one
  valid log signature line; other lines are unsigned and cannot discard it (X-26).
* A long name of an unknown signer no longer rejects a note (C2SP sets no limit);
  the 255-byte limit applies to trusted witness names.
* An unreadable export leaves the witness and time gates unmet (`fail`), and an
  export of another log leaves receipts `not_run` (X-35).
* `pause`, `resume`, `invalidate` and `security_notice` are no header types: the approved
  control record carries those actions in `notice` (QV-18 §5.2, N-12/D-87). Before, an
  unnamed record of an authorised author passed under them.
* Per-type body limits follow the §5.2 table; five types had 1 KiB instead of 2 or 4 KiB.
* A header above 2 KiB is still hashed into the tree, so it is one format error, not a fork.
* Header `refs` need no order and may repeat. QV-18 §5.1 says only "optional seq numbers of
  entries this one depends on", and no other text adds a rule (QV-16, QV-34 and QV-35 are silent).
  The old ascending-and-unique check let one voter, who signs that header, make this verifier
  fail an honest log. Each ref must still be an earlier entry, and empty for `ballot_audit`.
* The comparator prints input the specs do not decide as `undecided`: extra members of the
  export, note limits, a second invalid log line, a sample without `voter`. See
  `docs/engineering/LOG-VERIFIER-DECISIONS-20261224.md`.
* An excluded non-monotone witness is a non-fatal `E_LOG_WITNESS` finding (X-29). When exactly the
  quorum cosigned, the log then misses its quorum and fails; only a spare witness prevents that.
* `log_signed_head` reads the text once and each different line once, and checks length and key
  id before any curve work. Equal notes and cosignatures are verified once. Before, 0.4 MB of
  junk took 32 s.
* A sample can hold two signed promises, one in `receipt` and one around it. Both are judged (X-27).
* A witness list from the caller is refused as a whole when one entry is wrong. A manifest name
  that no cosignature can carry (C2SP) is a witness that never signs, not a fault of the log. A
  line under the log's own name is never a cosignature (X-23).

## Recovered archive text/shape refusal (2026-12-02)

The preserved [QV-PY-ARCHIVE-ERROR-BOUNDS repair](https://github.com/djshellshoxxx/quietvote/pull/71#issuecomment-7256400833)
is now reconstructed from its exact published source. `archive.py` changes from
Git blob `2a0044c1b1a239ecc413ae28fd1738d1c394fa9e` to the recorded candidate
`f64ac919c1c10fb231b60470a3f83b1e8ca65e5e`, with a byte-for-byte hash match.
Non-ASCII ustar names, invalid UTF-8 checkpoint notes and malformed nested
manifest/log-key shapes raise the existing `E_ARCHIVE` input error. Signed
protocol processing, archive checksums, size limits and verdict policy retain
their existing behavior.

The new `tests/test_archive_encoding.py` uses the complete frozen election/board
fixtures and actual QV-JSON, log-wire and archive-record implementations. It builds
real checksummed ustar files and recomputes the header checksum for the malformed
name case. The baseline reproduces six raw exception subcases (two Unicode decode
errors, three type errors and one missing-key error); both positive controls pass.
After repair all five new methods pass, including every negative subcase and the
unchanged full-election/checkpoint controls. These tests are reconstructed
regressions, not recovered byte-identical historical tests or a claim to have
recovered the later 17-path Python kit.

The combined existing/new archive run completed 12 methods in 204.454 seconds:
11 passed and one existing CLI metadata-refusal case hit its unchanged 90-second
subprocess deadline. Actual full CLI archive/JSON report parity and redaction
parity passed. That run remains a failed attempt; its timeout's cause is not
established by this receipt. Final integrated execution subsequently passed all
12 archive methods (5.008 seconds), all 274 Python unit methods (228.433 seconds)
and all 290 frozen vectors (48.615 seconds), with zero failures, skips or
NOT-IMPLEMENTED cases. The previously timed-out method passed unchanged in both
applicable runs. The static Python import boundary completed with zero findings
across 26 runtime modules. See the [final-source receipt](../docs/audits/CONTINUATION_20261202.md).
Native Windows/macOS and formal human qualification remain separate.

## Direct reference-server archive input (2026-11-28)

`verify election.qvb` now reads uncompressed QV-18 §12 exports with the Python
standard library. One new runtime module validates the container and assembles
the existing JSON verifier input. The CLI rejects a conflicting external board.
The archive cannot supply trusted supplemental authors or witness keys. Full
JSON and archive input share the existing verification and verdict policy.
Malformed archive framing or conflicting copies produce an input error. The
local diagnostic `E_ARCHIVE` identifies container errors outside the signed
protocol. See the [CLI usage](README.md#running).


## Static import/dependency check, 2026-11-27

`check_imports.py` and `tests/test_import_boundary.py` cover the mechanical
import-scan part of QV-35-REQ-001 and the current dependency declaration in
QV-35-REQ-009. The scanner uses Python's AST and never imports or executes the
scanned runtime. It preserves all 25 runtime modules and the existing guarded
launcher, and checks before unit execution in CI. Positive fixtures retain
ordinary stdlib functionality; negative fixtures cover reference-package and
third-party imports, missing locals, known process/loader/FFI references,
unrecognized import-state mutation, source/dependency failures and bounded output.
This provides no authorship or semantic-independence finding. QV-35-REQ-014's
human review remains required; existing provenance comments are preserved.

## Definite repairs, 2026-10-30

* **CP-04:** canonical A and R must be nonzero prime-subgroup points (`[L]P = O`), matching the imported TS strict policy. Tests
  independently construct mixed-order points from a base-point multiple plus two-torsion and retain honest-key/signature controls.
* **CP-01/B1-01:** ciphertext clashes use only envelope-valid casts in the voting window; junk signatures cannot plant an alpha.
  Signed spoils exclude their code from counting before window/limit checks. Rewrapped spoils raise `E_SPOILED_CODE_CAST`, including
  after close or over the audit limit, and cannot supply an accepted public audit. Audit limits are now enforced separately.
* **B1-03:** approval without `winners` defaults to one seat (QV-20 §5.3); yes-no requires `rule`; rule-evaluation errors produce a
  named fatal result finding rather than escaping as exceptions.
* **B1-04:** `recordfields.py` validates JSON integer types (booleans are rejected), lowercase fixed-width hex, nested DKG/proof/tally
  shapes and signatures before arithmetic. DKG operation inputs use the same field checks. Roll keys cannot use uppercase/whitespace.
* **B1-08 (partial):** timestamps must be real UTC calendar dates and `created <= voting_open`; coordinator, trustee, log and witness
  signing keys must satisfy strict subgroup-point validation. Numeric bounds and witness/schema choices still await reconciliation.
  Existing unit fixtures that used arbitrary repeated-byte public keys were replaced by honest generated public keys.
* **B1-13:** manifest envelope/signature members are closed; extra unsigned members are named schema failures.
* **B1-14:** full-election verification and direct DKG adjudication require all six signed phase markers in strict order.

Tests: `tests/test_audit_regressions.py`, the existing primitive/protocol tests and the unmodified shipped vectors. Current measured
results are recorded in the integration validation report; historical README numbers are not claims about this consolidation.

## Report semantics, 2026-11-04 (strict differential)

* **Stop scope.** `_stop` no longer turns completed checks into `not_run`. `chk.manifest.sig` is complete after App. C
  steps 2-4 and `chk.keys.trustees` after steps 5-10. `chk.encoding.canonical` stays `not_run` until the voter envelopes
  are examined, unless a record already failed it. QV-35-REQ-005 ("every later check"), QV-35-REQ-003 ("no check
  reported as `pass` without its evidence"), QV-ERR-PY-015. TS got the matching `chk.encoding.canonical` change.
* **Rejected tally.** A tally record that fails the closed schema, QV-JSON or `proto` is not examined. Aggregate,
  decrypt and rules are `not_run` (QV-16 §5.5 item 7, App. C step 1, §5.20). The QV-ERR-PY-007 "rest of the tally is
  still verified" reading is withdrawn.
* Tests: `tests/test_report_semantics.py`, plus TS `packages/protocol/test/report-semantics.test.ts`. The strict
  differential went from 12 report differences to 3 (`manifest-signature-removed`, `count-altered`, `result-flipped`).
  Those 3 are owner decisions D-92/D-93/D-94 in `docs/plan/OPEN-DECISIONS.md` §I. `compare-verifiers.ts` is unchanged
  and still exits 1.

### Approved report dependencies implemented, 2026-11-16

The preceding differential status is historical. QV-ADR-027 adopted the approved
register's A/A/A recommendations for DIFF-manifest-signature-removed,
DIFF-count-altered and DIFF-result-flipped. Python now stops after insufficient
manifest signatures, does not evaluate rules after any decryption failure, and
emits results only when rule verification passes. QV-35-REQ-003/005 and the errata
addendum document this existing approval. The later OPEN-DECISIONS alternatives
were proposals, not superseding decisions. The vector corpus, expected reports
and strict comparator remain unchanged; this does not resolve other report or
control semantics. See `tests/test_approved_report_parity.py` and the milestone
handoff for execution receipts and independent-review status.

## Remaining capabilities and owner gates

* **B1-02/SG7:** implemented under ADR-027: malformed non-tally records and unsupported record versions are class-L noise; bad signatures cannot occupy marker phases; the first authenticated marker wins. Identical tally bodies are log-only duplicates; conflicting bodies remain fatal. Malformed current-suite tally bodies remain fatal and unexamined.
* **B1-05/SG8:** implemented under ADR-027: U+061C is accepted, matching TS; the other 11 rejected marks remain rejected.
* **B1-07:** implemented distinguishing cases for QV-ERR-PY-003/009/010 under ADR-027: canonical count-quorum `value`, strict-threshold equality ties, deterministic winner ordering, DKG equivocation/timeliness/complaints and excluded-cast chain behavior. See the exact per-row errata addendum and paired tests; no blanket claim of every possible schema/report behavior.
* **B1-08:** the explicit QV-16 suite-v1 roll bound `2^20`, yes/no-only status-quo tie break, and single-choice minimum of two options/one winner are enforced from their source requirements. Other numeric limits, witness-name/schema constraints and method-specific field-presence policies remain to be reconciled individually; ADR-027 permits limits actually derived from the spec.
* **N-27:** ADR-027 already adopted reservation of contest threshold `basis:roll` beyond suite v1. Python rejects it through both manifest validation and the public rules adapter; an unmet quorum cannot hide the unsupported threshold. Supported `yes+no` and `counted` thresholds, valid blank ballots and participation-quorum `basis:roll` remain unchanged. The earlier eligible-base prose was not a later decision to enable the reserved threshold. Shared TS/Python cases and public-adapter regressions are in `tests/test_adopted_manifest_policy.py`.
* **PY-01/D-88:** implemented under ADR-027: Boolean `spoil_trustee_decrypt=false` is accepted; Boolean `true` is a named `E_UNSUPPORTED` refusal. Other types are schema failures. Trustee-mode spoil cryptography remains unsupported. **D-95:**
  QV-16 §5.12.2 says a zero-digest spoil is "valid only if the manifest enables it", but no spec gives the code, check or
  class for the invalid case, so it is not implemented here (TS does not enforce it at the ballot level either). See D-95.
  **PY-02/D-96:** the approved no-tally INCOMPLETE behavior is implemented below. The broader
  P1/TSV-05 missing-log default/caller opt-out is implemented in the later milestone below. The stable QV-18
  board/witness/receipt subset is implemented below; no adapter protocol was added.
* Shipped unsupported vectors stay explicit: 13 notice/control `log.verify_election` cases. Their absence is not a pass
  or a claim of cross-verifier conformance. The corpus is unsigned; constant-time, large-scale and external-audit gates remain open.

## Private Benaloh audit — 2026-11-16

`benaloh.private_audit` now verifies the strict spoil envelope, roll membership, signature over the
reveal digest, QV-JSON reveal schema, exact signed digest, and deterministic JCS equality of the full
ballot body (ciphertexts **and proofs**). Published and out-of-band reveals must also agree. The
operation returns the authenticated ballot code; it does not claim board inclusion or tally validity.
Zero-digest trustee-mode spoils cannot authenticate a private reveal; election-level enablement,
error class and verdict decisions D-95/D-96 remain unchanged.

Validation: `python3 -I -m unittest` ran **71 tests, OK**. Thirteen private-audit tests include replay
under another context, voter or key, re-signed false reveal commitments, malformed reveals, and valid
but independently re-randomized CDS/limit proofs that pass envelope verification but fail exact
reproduction. `python3 -I verifier-py/qv_verifier vectors test-vectors/v1 --quiet` reports **282 total,
234 PASS, 0 FAIL, 48 NOT-IMPLEMENTED**; all five formerly unsupported private-audit cases pass and all
79 manifest-listed file hashes match. No vector, shared comparator or D-92 through D-96 behavior changed.

## Stable QV-18 log evidence — 2026-11-16

`verify_bundle(bundle, log={"board": board, ...})` and the `verify --board` CLI now authenticate the
stable non-control board path: exact entry/record binding, header signatures/authorization/nonces,
RFC9162 roots and proofs, signed checkpoints/observations, witness quorum/gates/times, receipt
promises/inclusion and nonfatal receipt claims. The standalone proof APIs include consistency;
the full-board path proves consistency by recomputing authenticated prefix roots. Sources are
QV-18, the documented board/protocol contracts, primary RFC/C2SP specifications and public fixtures,
using the existing independent Python cryptography. No TypeScript implementation was translated.

The full vector sweep reports **282 total, 269 PASS, 0 FAIL, 13 NOT-IMPLEMENTED** with all 79 file
hashes matching. The 13 held inputs depend on X31 notice/control shape and authority and the
existing unknown-record class discrepancy. Hold detection examines input content, not IDs or
expected outputs. The core's fatal `E_SCHEMA` semantics remain unchanged. The CLI explicitly exits
3 for unsupported input; no-log API behavior is unchanged. Full Python suite: **113 tests, OK**;
the final transport-tightening focused rerun is recorded in the linked handoff.

Two independent submodules and an integration review added hostile-input, signature/replay,
Merkle boundary, timestamp-permutation and malformed receipt tests. A fresh review additionally
required complete v1 transport metadata and ballot-only ownership claims. Exported witness policy
is structurally validated but cannot supply trusted keys/quorum. Every valid witness observation
is retained so duplicate notes/lines cannot hide earlier times; malformed unsigned receipt
inclusion cannot erase an authentic broken promise. See
[`python-stable-log-20261116.md`](../docs/handoffs/python-stable-log-20261116.md) for the exact
35-supported/13-held inventory, interface, limitations, validation and continuation instructions.

## Approved legacy controls — 2026-11-16 continuation

The preceding 13-case implementation hold is superseded by QV-ADR-027's existing
N-12 / D-87 and B1-02 option-A approvals. All **48** log-evidence vectors now run;
the whole unchanged corpus reports **282 PASS, 0 FAIL, 0 NOT-IMPLEMENTED**, with
all 79 hashes matching. Unknown non-ballot string types are rejected from core
computation as nonfatal `E_VERSION`; the log layer separately checks every legacy
control's closed schema, exact bytes/header, coordinator header author and distinct
manifest-hash signature quorum. It surfaces authenticated notices and enforces
unchanged manifest witness/time requirements, including fatal post-close extensions.

The actual API/CLI accepts legacy notices. Closed body bounds are action 32/reason 256
UTF-16 units and 1..8 signature objects. Invalid extras, wrong election scope,
repeated signers, operator/trustee impersonation and unrecognised actions cannot
supply control authority. Cheap size/schema bounds precede signature arithmetic.

The three separately approved report-parity fixes were consumed as dependency
`4efcc58` (local cherry-pick `1b0d67c`); the unchanged strict comparator now reports
**27/27 verdict agreement, zero differences, exit 0**. Other B1-02 rows and full V13
terminal/window effects are not claimed. B2-05 now implements the explicit
transition in QV-18 §5.2.1: a legacy prefix leaves counter zero, the first signed
`control_seq` is one, and later authenticated controls must increase it by exactly
one without omitting it. The new member also selects catalog-only optional reasons.
Both core and board-evidence verification authenticate before advancement; bad
signatures cannot reserve a counter. Authenticated replay, gap or downgrade is
fatal `E_LOG_ORDER`, with dependent core results withheld. Historical legacy
classifications and notice gate semantics remain as above. See
[`python-controls-20261116.md`](../docs/handoffs/python-controls-20261116.md).

Final continuation validation: **128 Python tests, OK**; **282/282 vectors PASS**;
**27/27 strict comparator cases agree with zero differences**. Corpus/comparator
bytes remain unchanged. The separate fresh review qualifies the signed source.

## Approved incomplete tally verdict — 2026-11-16

QV-ADR-027 adopted PY-02's INCOMPLETE state. QV-16 Appendix C and QV-34 now state
its existing TypeScript precedence: any fatal finding yields FAIL; otherwise a
`not_run` tally-decryption check yields INCOMPLETE, otherwise PASS. Python retains
verified counts/context and other completed checks when no tally is supplied,
leaves aggregate/decrypt/rules `not_run`, and emits no outcome. Rejected or
conflicting tallies keep their errors; a malformed board or invalid manifest
still yields FAIL. Actual `verify` CLI exits are PASS=0, FAIL=1, INCOMPLETE=3.

This closes the narrow PY-02 report-enum gap without modifying the vector corpus,
its expected reports, the strict comparator, or absent-log policy. It does not
implement the separate P1/TSV-05 full-verifier default/caller opt-out migration by itself; that later milestone is recorded below.
Regression evidence: `tests/test_incomplete_verdict.py`; final receipts and
review status are in the corresponding milestone handoff.

## P1 / TSV-05 / TSV-04 evidence gate — 2026-11-16

The default now requires append-only and witness checks to pass; absent or
unverified evidence yields INCOMPLETE unless fatal evidence yields FAIL. Only
strict caller `allow_no_log=True` / CLI `--content-only` enables the narrow
content-only exception. It permits absent evidence or verified append-only
evidence with signed witness quorum zero. Malformed, unverified or interrupted
supplied evidence cannot use it, and required witnesses cannot be bypassed.
Operational exceptions preserve any previously established fatal findings.
The CLI accepts embedded `board` evidence or explicit `--board`; bundle option
fields never grant authority. Existing conformance callers opt out explicitly,
without changing vector bytes or expected reports. See the
[P1 milestone handoff](../docs/handoffs/P1-LOG-REQUIRED-20261116.md).

## QV-34 JSON Lines adapter — 2026-11-16

The earlier adapter omission is superseded by `adapter --tree DIR`. It serves
the specified handshake and known independent operations with bounded JSON Lines,
explicit unsupported responses and descriptor-confined local artifact reads.
File operations remain unsupported on platforms without the required no-follow,
directory-relative primitives; no complete conformance profile is advertised.
Default evidence policy is preserved, with an explicit caller `--content-only`
option for the corpus's scoped election reports. See the
[adapter milestone handoff](../docs/handoffs/QUIETVOTE-PYTHON-ADAPTER-20261116.md)
for exact-source validation and fresh continuation.

## Registry revision, 2026-11-04 (QV-ADR-027: CP-02, B1-12, C3) — landed 2026-11-18 on `38192a5`

* `framed_hash.LABELS` adds the QV-16 §5.4 hedged prover-nonce labels `pok-nonce`, `pok-share-nonce`, `cp-dh-nonce` (all
  `hs_nz`; 30 labels). Taken from the QV-16 registry table, not from TS code. A verifier never derives a prover nonce, so no
  verification logic changes; the labels exist so the closed registry and the `hash.tagged` vectors (`tagged-pok-nonce`,
  `tagged-pok-share-nonce`, `tagged-cp-dh-nonce`) stay complete. `cp-dec-nonce` keeps its label; only its prover field list
  changed (adds `pt(A)`, `pt(B)`), which a verifier cannot observe.
* Test: `tests/test_primitives.py` `test_registry_hedged_nonce_labels` (kind, framing with trailing counter, wrong-kind and
  near-miss labels rejected). Vectors regenerated by TS vecgen; all vector expectations unchanged.

## Proof guards, roll-commit ordering, and standalone DKG suite parity — 2026-12-11

* **Identity and scalar/index bounds (`qv_verifier/proofs.py`):**
  * Added explicit `_in_range` (`type(x) is int and 0 <= x < L`), `_u8_ok`, and `_u16_ok` checks across `pok_check`,
    `pok_share_check`, `dh_check`, `cds_check`, `limit_check`, and `dec_check`, plus explicit `Lim` uint32 integer
    validation in `limit_check` matching `packages/crypto/src/proofs.ts`.
  * Closed identity-point bypass gaps in `pok_share_check`, `cds_check` (`K`, `alpha`, `beta`), `limit_check` (`K`),
    and `dec_check`/`dec_verify` (`Y_j`): `dec_verify` now decodes `Y_hex` with `non_identity=True` (raising
    `E_DEC_PROOF`), and `dec_check` refuses `Y.is_identity()` directly even when `Y = M = R_IDENTITY`.
* **Roll-commit timing and consistency (`qv_verifier/election.py`):**
  * Pre-DKG validation rejects any coordinator-signed `roll-commit` whose `root` or `size` conflicts with the supplied
    roll (`E_ROLL`), and rejects a missing `roll-commit` when `manifest.roll.root` is omitted (`E_ROLL`), matching
    `packages/protocol/src/verify.ts`.
  * Window validation (`chk.time.window`) rejects any coordinator-signed `roll-commit` at `seq >= open_seq` with fatal
    `E_ROLL` before binding checks, while unauthenticated `roll-commit` records remain non-fatal `E_SIG` log noise.
* **Standalone `dkg.adjudicate` protocol-suite check (`qv_verifier/ops.py`):**
  * `op_dkg` now verifies `body.proto == "qv1-r255-sha2"` across all records in `commits`, `dealings`, `shares`, and
    `complaints`, raising `E_VERSION` on unknown protocol suite strings (`QV-16-REQ-006`) and `E_SCHEMA` on malformed
    records or missing/non-string `proto`. Bundle verification in `election.py` preserves class-L `E_VERSION` noise
    filtering prior to calling `dkg.adjudicate`.
* **Preserved owner-gated boundaries:** No changes were made to owner-gated D-92..D-94 report parity behavior
  (`tests/test_approved_report_parity.py`), D-95 zero-digest spoil ballot-level semantics (`spoil_trustee_decrypt`
  remains `E_UNSUPPORTED` when `true`), D-96 / P1 `INCOMPLETE` verdict behavior, or remaining B1-08 manifest bounds.
* **Tests:** `tests/test_parity_guards.py` adds direct identity/range negative checks, signed late/conflicting/missing
  `roll-commit` window regressions, and standalone `dkg.adjudicate` `E_VERSION` tests via both `ops.run_op` and
  `adapter.dispatch`.

