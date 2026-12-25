# Spec errata log

Findings where the specifications (`docs/*.md`), the test vectors (`test-vectors/`) and/or the TypeScript reference
implementation disagree or leave behaviour open. Each entry gives an id, the location, the finding, and the evidence.
Entries are reported, not resolved: the spec owner decides the fix (QV-34 §8.2 step 4: "Any discrepancy is first treated as
a specification ambiguity; QV-16 is amended, then vectors regenerated").

Current consolidation dispositions are in [CONSOLIDATION](../plan/CONSOLIDATION.md)
and its linked audit ledger. B3-01's QV-09/QV-19 registration conflict is explicitly
blocked pending protocol review by the owner's 2026-10-30 decision; no wire
contract was silently chosen. Historical observations below retain their original
SHA context even when an imported repair or new regression now supersedes them.

## Second-verifier (Python) findings, 2026-10-21

Source: the independent Python verifier skeleton in `verifier-py/` (`py-qv-verify 0.1.0`), written from QV-16, QV-34 and the
RFCs without reading the TypeScript implementation. "Evidence" cites vector files under `test-vectors/v1/` as they stood on
2026-10-21. None of these entries required changing a vector or the TypeScript code. Where the verifier had to pick a
behaviour, the choice is stated so that reviewers can check it.

| ID | Location | Finding | Evidence |
|---|---|---|---|
| QV-ERR-PY-001 | QV-16 §5.5 item 3 and §5.20 (`E_PARSE` "… bad hex"); QV-16 §11 item 3 | **Error code for upper-case or wrong-width hex is contradictory.** §5.20 assigns "bad hex" to `E_PARSE`, but the vectors expect `E_SCHEMA`. A JSON parser cannot tell that a string is meant to be hex; only the schema can. QV-16 §11 item 3 also asks for upper-case-hex rejections in the canonical-JSON vector set, and that set has none. | `protocol/manifest/manifest.json` vector `manifest-uppercase-hex` expects `E_SCHEMA`; `mutations/non-canonical-hex.json` expects `E_SCHEMA`; `primitives/encoding/canonical-json.json` (23 vectors) has no hex case. The Python verifier follows the vectors (`E_SCHEMA`). |
| QV-ERR-PY-002 | QV-16 §5.20; `test-vectors/schema/error-codes.json`; QV-34 §6.3 / §9.2 | **The vectors use error codes that no registry defines.** QV-16 §5.20 has no `E_ROLL`, `E_MANIFEST`, `E_MANIFEST_HASH`, `E_MANIFEST_SIG` or `E_AGG_MISMATCH`. `error-codes.json` maps only `E_MANIFEST`. QV-34 §6.3 requires `expect.error` to come from the `ERR_*` registry (`error-codes.json#/$defs/code`), but every vector uses QV-16 `E_*` codes and the schema file has no `$defs`. | `protocol/board/roll-merkle.json` (`E_ROLL` ×3); `mutations/manifest-field-flip.json` (`E_MANIFEST_HASH`), `manifest-signature-removed.json` (`E_MANIFEST_SIG`), `aggregate-altered.json` and `counted-ballot-dropped.json` (`E_AGG_MISMATCH`); `protocol/manifest/manifest.json` (`E_MANIFEST` ×9). |
| QV-ERR-PY-003 | QV-16 §5.19.1 ("`outcome`: { … §5.19.3 }") and §5.19.3; QV-03 §7; QV-20 | **The result `outcome` object is defined only by example in the vectors.** No spec defines its kinds (`passed`, `rejected`, `tie`, `winners`, `no-quorum`), the `reason` values (`tie-break`, `no-base`), or the `tied` and `winners` members and their order (rank order or sorted). Several semantics are also open. (a) When is a yes-no result a "tie the rule cannot decide"? The Python verifier uses `y == n` together with a failed rule, as in Appendix A.7. (b) What does `lexicographic` mean for yes-no? (c) How many winners does a `k-of-n` contest have? QV-16 says "manifest `winners` … defined by QV-20", but the vector contest has no `winners` field and the expected result implies w = `selection_limit`. (d) What is the field name for a `count` quorum? QV-16 writes only "met iff V ≥ n". (e) QV-03 §7.3 tie-break names (`status_quo`, `drand_lot`, `fail`, …) differ from QV-16 (`status-quo`, `declare-tie`, `lexicographic`, `beacon`). | `protocol/rules/rules.json`: `zero-base` → `{"kind":"rejected","reason":"no-base"}`; `majority-tie-declare` → `"tied":["no","yes"]` (sorted); `kofn-lexicographic` → 2 winners with no `winners` field; `approval-tie-at-cutoff` → `{"kind":"tie","winners":["a"],"tied":["b","c"]}`. The Python verifier reproduces all 11, but the shape comes from the vectors, not a spec. |
| QV-ERR-PY-004 | QV-34 §9.1, §9.3, §10.3; QV-16 Appendix C | **QV-34 does not say how mutation `codes` are compared.** QV-34 §10.3 defines exact comparison for check maps only. The mutation `codes` lists are not exact sets: in `ciphertext-bit-flip` the counted set loses one ballot, so the recomputed aggregates also differ from the published ones (`E_AGG_MISMATCH`), yet only `E_SIG` and `E_COUNTED_ROOT` are listed. `counted-ballot-dropped`, the same situation, does list `E_AGG_MISMATCH`. | `mutations/ciphertext-bit-flip.json` `codes: [E_SIG, E_COUNTED_ROOT]` vs `mutations/counted-ballot-dropped.json` `codes: [E_COUNTED_ROOT, E_AGG_MISMATCH]`. The Python verifier emits all three for `ciphertext-bit-flip`. Its runner therefore compares verdict and failed checks exactly, and checks that each expected code is among the emitted codes (subset). |
| QV-ERR-PY-005 | `test-vectors/v1/canary/expected-report.json`; QV-34 §9.1 (#9) and §9.4 | **The canary expected report contradicts the definition of `chk.tally.decrypt`.** The report marks `chk.tally.decrypt: "pass"`, but `chk.tally.decrypt` means "≥ t partial decryption proofs valid; combination correct". In the canary, the published aggregate `A` for `budget/yes` was replaced, and **both** published `cp-dec` proofs for that option (trustees 1 and 3) fail against the published `(A, B)`. That leaves \|T_valid\| = 0 < t = 2, and no other aggregate is available that the proofs could be valid for. The report also contradicts QV-34 §9.4 ("`chk.ballots.valid` fail, `chk.tally.aggregate` fail, **others pass**"): it marks `chk.result.rules` as `not_run`. Minor: QV-34 §9.4 names the file `canary-election.bundle`, but it is `canary-election.json`. | Running `qv_verifier.proofs.dec_check` on `canary/canary-election.json` (seq 26) with Y_j recomputed from the DKG gives `budget/yes`: j=1 False, j=3 False; `budget/no`: j=1 True, j=3 True. The Python verifier reports `chk.tally.decrypt: not_run` (aggregate unconfirmed, see QV-ERR-PY-007). The canary is therefore its only FAIL. |
| QV-ERR-PY-006 | QV-34 §9.3 table row "Manifest field flip"; `mutations/manifest-field-flip.json` | **The vector disagrees with the QV-34 table.** QV-34 §9.3 expects `chk.manifest.hash` **and** `chk.manifest.sig` to fail. The vector expects only `chk.manifest.hash`, although the coordinator signature in the bundle does not cover the altered body. Neither QV-34 nor QV-16 Appendix C says what a verifier does after the manifest fails to match its anchor. | `manifest-field-flip.json`: only `/manifest/body/title` changes, `sigs` is unchanged, `expect.failed_checks = ["chk.manifest.hash"]`. Choice made in the Python verifier: after an anchor mismatch, nothing downstream is trusted, so every other check is `not_run`. This matches the vector. |
| QV-ERR-PY-007 | QV-34 §9.1; QV-16 Appendix C and §5.20 (classes R/L/F) | **No spec says which check owns which failure, or when a check is `not_run`.** The vectors imply the mapping, but no spec states it: tally `E_CTX` and `E_COUNTED_ROOT` → `chk.tally.aggregate`; `E_SPOILED_CODE_CAST` → `chk.benaloh.spoiled`; ballot `E_SCHEMA` → both `chk.ballots.valid` and `chk.encoding.canonical`; an unknown field in the tally fails only `chk.encoding.canonical`, and the rest of the tally is still verified; a published `T` different from the recovered count → `E_DLOG_RANGE`. Also unstated: L-class findings fail a check but leave the verdict PASS; `chk.result.rules` is `not_run` when counts are unavailable. | `mutations/tally-wrong-ctx.json`, `counted-ballot-dropped.json`, `spoiled-also-cast.json`, `non-canonical-hex.json`, `unknown-field-in-tally.json`, `count-altered.json`, `ballot-replayed.json` (verdict PASS with a failed check), `canary/expected-report.json`. Choices made in the Python verifier: as listed. In addition, an unconfirmed aggregate makes `chk.tally.decrypt` and `chk.result.rules` `not_run`. |
| QV-ERR-PY-008 | QV-16 §5.4 row `sig-record`, §5.5 "Envelope", §5.6.3 | **Which scope and `record_type` a signed record uses is open.** §5.4 says `scope_hash` = `manifest_hash` "before the election context exists, else `ctx`". Key confirmations are produced after each trustee has computed `ctx` (§5.7.8), and the `dkg-final` marker carries `K`, yet both are signed under `manifest_hash`. §5.6.3 ("pre-key scope: DKG proofs and DKG records") supports that, but §5.4 reads otherwise. `record_type` is never defined. The vectors use `body.type`, so every marker is signed as `"marker"`, not by its name. | `elections/tiny-yesno-3v/bundle.json`: seqs 1–18 (DKG records, `dkg-*` markers, `dkg-keyconf`) verify only with `manifest_hash`; seqs 19, 25, 26 (`election-open`, `election-close`, `tally`) only with `ctx`; all with `record_type = body.type`. The manifest itself verifies with scope `manifest_hash` and type `"manifest"`. |
| QV-ERR-PY-009 | QV-16 §5.7.3–§5.7.6 | **DKG adjudication leaves several cases open; no vector covers them.** (a) The "distinct `A_{i,0}`" rule does not say which of two colliding dealers is disqualified. (b) Lower timeliness bounds: may a dealing appear before `dkg-r1-open`, or shares before `dkg-r1-close`? (c) Duplicate records from one trustee. (d) Complaints by or against trustees outside R1/R2. (e) Whether a `dkg-shares` list must be in ascending `j` order (the §5.7.4 example says so, the validity rule does not). | Choices made in the Python verifier: (a) every dealer whose `A_0` collides is disqualified; (b) each record must fall strictly between its opening and closing markers; (c) the first timely record counts; (d) such complaints are ignored; (e) the list must equal R1\{i} in ascending order. All 8 `protocol/dkg/dkg.json` vectors pass under these choices, so the vectors do not distinguish them. |
| QV-ERR-PY-010 | QV-16 §5.14.2, §5.14.4 checks 13–14 | **QV-16 does not say which ballot counts when a voter's latest admissible cast is excluded.** If that ballot is excluded as `E_DUP_CODE` or `E_SPOILED_CODE_CAST`, it is unstated whether an earlier admissible cast counts instead, or whether the voter has no counted ballot. It is also unstated whether an excluded ballot still advances the `supersedes` chain. | Only `mutations/spoiled-also-cast.json` touches this, for a voter with no earlier cast, so it does not distinguish. Choice made in the Python verifier: the excluded ballot stays in the chain and the voter has no counted ballot. |
| QV-ERR-PY-011 | QV-16 §5.12.2; QV-34 §16 Q-34-1 | **The strict Ed25519 policy for `R` is not pinned.** QV-16 requires rejecting `S ≥ ℓ`, a non-canonical `A` and a small-order `A`. Rejecting a non-canonical or small-order `R` is only the *proposed* QV-34 default, and no vector tests either case. | `primitives/ed25519/verify.json` has 5 vectors: wrong message, `S+ℓ`, small-order `A`, short signature, valid. The Python verifier rejects non-canonical `A`/`R`, small-order `A`/`R` and `S ≥ ℓ`, and uses the cofactorless equation. |
| QV-ERR-PY-012 | QV-16 §5.6.1 (manifest), QV-ADR-021, QV-13 | **The manifest schema is not normatively closed.** The vectors use `winners` and `privacy_ack`, which §5.6.1 does not show. Optionality of `quorum`, `rule`, `selection_limit`, `roll.root/size` and `min_counted_ballots` is spread over §5.6.1 and the ADRs. Rejecting bidi controls in labels is required only by QV-34 §7.2/QV-13; QV-16 never states it, and the error code is `E_MANIFEST` in the vectors but `ERR_BIDI_CONTROL` in QV-34 §9.2. Whether the ID regex applies to option IDs, and with which code, is unstated. | `protocol/manifest/manifest.json` (`manifest-bidi-label` → `E_MANIFEST`; the valid manifest uses `winners` and `privacy_ack`). The field sets the Python verifier accepts are listed in `verifier-py/qv_verifier/manifest.py`. |
| QV-ERR-PY-014 | QV-16 §5.6.1 (`bb`); QV-18-REQ-020; QV-34 §9.5 | **The witness-list field in the manifest is not defined consistently.** The log-layer bundles add `bb.witnesses: [{name, pk}]`. QV-16 §5.6.1 has no such field (`bb` = `log_id`, `log_pk`, `witness_quorum`), and QV-18-REQ-020 calls it a `witness_policy` with name, algorithm, public key, submission URL and quorum k. Under QV-16's closed-schema rule (§5.5 item 7) a strict verifier must reject these manifests with `E_SCHEMA`. | `elections/log-layer-4v/bundle.json` `manifest.body.bb` = `{log_id, log_pk, witness_quorum: 2, witnesses: [{name: "w1", pk}, …]}`; its `expected-report.json` expects PASS. The Python verifier accepts `bb.witnesses` as an optional `{name, pk}` list to follow the vectors (`verifier-py/qv_verifier/manifest.py`). |
| QV-ERR-PY-013 | QV-34-REQ-006, §5; `test-vectors/MANIFEST.json` | **The `merkle_root_sha256_rfc9162` value cannot be reproduced from the text.** No spec defines the leaf encoding (path? raw or hex digest? file order?). | Tried leaf = raw SHA-256 digest, path‖digest, path‖0x00‖digest, hex digest, `sha  path` line, and canonical JSON of the file entry, all over the listed order with RFC 9162 MTH. None reproduced `924f376e…864e` (73-file MANIFEST, 2026-10-21). The per-file SHA-256 values all match. |
| QV-ERR-PY-015 | QV-ADR-015; `packages/protocol/NOTES.md` X-40; QV-18 §5.4 and §5.5 row `election_open`; QV-34 note at §18 | **NOTES X-40 and the vectors disagree on how an absent binding field is rejected.** X-40 says the three `election-open` fields are "required on `election-open`" by the schema (`E_SCHEMA`, class L). The QV-34 note and the vectors `mutations/open-binding-fields-absent.json` and `open-roll-ref-absent.json` expect only `chk.time.window` to fail with `E_MARKERS`, verdict FAIL, and no other check failing. A schema rejection would also fail `chk.encoding.canonical`. Also unstated in QV-16: the body of `roll-commit` (`root`, `size`) and its signing scope. | Choices made in the Python verifier: absence of a field is not a schema error and is caught by the binding check (`E_MARKERS`, `chk.time.window`); present-but-malformed fields, or any of the three on a marker other than `election-open`, are `E_SCHEMA`; a failed binding stops all later checks (`not_run`), as the vectors expect; `roll-commit` is coordinator-signed under `manifest_hash` with `{root, size}`, as in `elections/tiny-yesno-3v/bundle.json` seq 19. Binding rules: `manifest_hash` equals the manifest hash; both seqs are earlier than the open; `joint_key_seq` is the `dkg-final` seq; `roll_commit_seq` is a validly signed `roll-commit` whose root and size match the supplied roll. All 8 `mutations/open-*` vectors pass. |

## Docs/citation findings, 2026-10-21

Append-only. Each entry records a place where the specification and the reference implementation disagree, or where a spec fact was found wrong. Entries do not change the spec silently; the owner decides which side moves.

| ID | Spec location | Spec says | Implementation / evidence | Status |
|---|---|---|---|---|
| E-001 | docs/16-crypto-protocol.md §5.12.1 (tracking-code display) | Crockford base32 (`0-9A-Z` without `I L O U`), 52 characters. Spec previously called this an "RFC 4648 alphabet variant", which is wrong: it is a separate alphabet. | `packages/protocol/src/logcheck.ts` (`B32`) and `packages/board/src/entry.ts` use the RFC 4648 lowercase alphabet `a-z2-7`, unpadded (log origin derivation). The tracking-code encoder was not checked in this docs pass. Source: part-2-standards-crypto.md S20. | **Open: owner decision needed** (change spec to RFC 4648 lowercase, or change implementation to Crockford). |
| E-002 | docs/09-api-data-contracts.md (rate-limit headers) | Spec text still names `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`; note added that the current IETF httpapi draft (-11, May 2026, not final) uses `RateLimit-Policy` and `RateLimit`. | `packages/server/src/http.ts` emits the early-draft names. Source: part-2-standards-crypto.md S12. | **Open: owner decision needed** (keep early names, or move to the current draft names once it is final). |

## Second-verifier resolution notes, 2026-11-04

Append-only addendum to the 2026-10-21 rows above, made during the strict differential (`scripts/compare-verifiers.ts`).
The full reasoning is in [OPEN-DECISIONS](../plan/OPEN-DECISIONS.md) §I.

* **QV-ERR-PY-007, tally part, withdrawn.** The earlier reading "an unknown field in the tally fails only
  `chk.encoding.canonical`, and the rest of the tally is still verified" is replaced. `unknown-field-in-tally.json` fixes
  only `failed_checks`, and QV-16 §5.5 item 7, App. C step 1 and §5.20 (`E_SCHEMA` is R/L) reject the record. Python now
  leaves a rejected tally (closed schema, QV-JSON or `proto`) unexamined: aggregate, decrypt and rules are `not_run`, as in TS.
* **QV-ERR-PY-006/-015 (stop scope).** Python now applies its recorded choice literally: a stop makes only *later*
  checks `not_run`. Checks that had already run keep their result (`chk.manifest.sig`, `chk.keys.trustees`).
  `chk.encoding.canonical` is not `pass` before the voter envelopes were examined, in both verifiers (QV-35-REQ-003).
  This changed the TS reference: `packages/protocol/src/verify.ts` no longer sets the check to `pass` right after the
  manifest. No vector changed.
* **Still open:** stopping after `E_MANIFEST_SIG` (D-92), rules after a published-`T` mismatch (D-93), the `results`
  member after a failure (D-94), the zero-digest spoil without trustee mode (D-95, PY-01), INCOMPLETE (D-96, PY-02).

## Approved report-dependency implementation, 2026-11-16

The preceding "still open" observation for D-92–D-94 is superseded by the
existing approval recorded in QV-ADR-027, which adopts the recommendations in
[the 2026-11-04 decision register](../plan/DECISIONS-2026-11-04.md):

- **DIFF-manifest-signature-removed = A:** insufficient valid coordinator
  signatures stop every dependent check. The verified manifest hash remains
  `pass`, signatures are `fail`, counts remain zero and no context or results
  are emitted. Untrusted log content is not examined.
- **DIFF-count-altered = A:** any failed decryption check, including a published
  count differing from the independently recovered count, prevents rule
  evaluation; `chk.result.rules` is `not_run` and no results are emitted.
- **DIFF-result-flipped = A:** a result mismatch is `E_RESULT`; recomputed results
  are not emitted as a report outcome when `chk.result.rules` fails.

QV-35-REQ-003/005 now state these approved dependency rules explicitly.
`verifier-py/tests/test_approved_report_parity.py` checks the unchanged mutation
corpus plus independently altered signatures/counts and an honest control.
No vector, expected report, TypeScript implementation or comparator exclusion
changed. This addendum resolves only these three report-dependency differences;
other historical errata and unsupported capabilities retain their own scope.

## Approved legacy control-evidence implementation, 2026-11-16

QV-ADR-027 adopts N-12 / D-87 and B1-02 option A. The earlier Python log hold is
superseded for the existing `qv1-r255-sha2` control-evidence corpus:

- The core rejects an unknown string non-ballot `type` with class-L `E_VERSION`
  on `chk.encoding.canonical`. It does not consume the body or give it authority.
- With board evidence, control records must satisfy the closed legacy schema,
  exact byte/header binding, coordinator header author and distinct coordinator
  signature quorum on `sig-record(manifest_hash, "control", body)`. Missing,
  malformed or falsely attributed authority produces fatal log findings.
- Authenticated notices are reported. Waiver/extension/pause/resume records
  never replace manifest witness keys/quorum or move manifest time bounds;
  a sequenced post-close extension is fatal `E_TIME_WINDOW`.

This implements the unknown-type B1-02 row and the existing N-12 / X31-X34
legacy evidence contract. Other B1-02 rows (known malformed records, first valid
marker selection and duplicate tally handling), full V13 effects and the
separately approved versioned B2-05 `control_seq` transition remain distinct
work. No legacy counter field was added, no existing vector was regenerated,
and no comparator exclusion or expected report was changed.


## Approved non-ballot and outcome reconciliation, 2026-11-16

QV-ADR-027 adopted B1-02 option A and the B1-07 recommendation to resolve each
silent/ambiguous row using the reference behavior. The following individual
rulings are now implemented independently in Python and exercised by both
implementations against unchanged public audit fixtures. No vector corpus,
expected report or comparator exclusion was changed.

| Row | Adopted behavior | Distinguishing evidence |
|---|---|---|
| B1-02 / QV-ERR-PY-007 | Malformed non-tally records and unsupported record versions are class L, rejected from computation; malformed current-suite tally schemas remain fatal. No admissible tally leaves decryption/rules unexamined and yields INCOMPLETE absent another fatal finding. | `E13-C3-close-with-binding`, malformed-record and unsupported-tally-version regressions |
| B1-02 / QV-ERR-PY-015 | Only a valid coordinator threshold can occupy a marker phase. First valid wins; bad signatures and later duplicates are visible log-only findings, except differing authenticated election-open/close bodies follow the P10 rule below. Missing required DKG markers remain fatal; missing authenticated open/close leaves the result INCOMPLETE. | `E7-bad-close-then-good`, forged DKG/roll/close probes |
| P10 | Compare canonical election-open/close **bodies**, after schema and coordinator-threshold validation. Identical repeats are class-L `E_MARKERS`, independent of signature-array spelling. A differing authenticated body is class-F `E_MARKERS`, fails `chk.time.window`, and leaves dependent ballot/tally/rule checks `not_run` with no result. Invalid/insufficient signatures cannot poison a valid marker; DKG-marker duplicate rules are unchanged. | `packages/protocol/test/marker-equivocation.test.ts`, `verifier-py/tests/test_marker_equivocation.py`; fresh signed variants, unchanged corpus |
| B1-02 / P3 | Compare canonical tally **bodies**, not signatures: exact repeats are log-only duplicates; a different later body is fatal `E_RESULT`, even when the first tally independently verifies. | `E17-tally-posted-twice`, `K-P3-second-tally-differs` |
| QV-ERR-PY-003 quorum | A count quorum has the canonical field `value`; `{type:"count",n:...}` is not an alternate encoding. Met iff participation ≥ value. | `E2-count-quorum`, boundary and old-field rejection tests |
| QV-ERR-PY-003 ties | After a strict threshold fails, apply tie-break only at exact integer equality `yes*den == num*basis`. Equal yes/no counts by themselves do not create a tie. Inclusive equality passes normally. | `E3-tie-basis-counted`, `E3b-2of3-status-quo-yes`, direct strict/inclusive cases |
| QV-ERR-PY-003 winner order | Rank descending count, then ascending option ID; this order also applies when every option wins and to the above-cutoff group. | `E4-kofn-winner-order` |
| QV-ERR-PY-009 duplicates | A dealer's distinct timely commit/dealing/share bodies constitute equivocation and exclude that phase record. Exact-body repeats and out-of-window conflicts do not. Input iteration order cannot select a preferred fork. | `D1-duplicate-different-commit`, reversed-input and identical/late-repeat checks |
| QV-ERR-PY-009 commit cutoff | Commit must precede `dkg-r1-open`; QV-16 §5.7.3 provides no additional `dkg-open` lower bound. Dealings/shares retain their strict phase bounds. | `D4-commit-before-dkg-open` |
| QV-ERR-PY-009 complaints | An R1 member's actual published share entry remains evidence for a valid-proof complaint even when its overall R2 package is incomplete. False accusers are still disqualified; existing R2 exclusion is never removed. | `D3-complaint-vs-R2-disqualified` |
| QV-ERR-PY-010 excluded casts | Only accepted, non-spoiled casts advance supersedes, the limit counter and code ownership. An excluded later cast leaves the earlier accepted vote counted. | `E15-excluded-latest-cast` |
| B1-08 explicit bound | QV-16 §7 fixes suite-v1 roll ≤ 2^20. Enforce it on signed pinned size and supplied roll size. | Boundary tests without allocating a million-key roll |

Report metadata distinguishes unassociated log findings with `check:null`; these
still carry code, fatality and detail, but do not falsely mark a completed named
check failed. This is ordinary report JSON, not signed QV-JSON or a wire-format
change. Default log/witness evidence policy and fatal-evidence precedence are
unchanged. Authenticated board evidence may independently reject the supplied
log; content-only success is not a witnessed-election claim.

The adopted QV-ADR-027 / N-27 decision reserves contest threshold `basis:roll`
beyond suite v1. The earlier QV-16/QV-20 eligible-base prose predates that decision;
retaining it during the later tie reconciliation did not adopt N-27 options B/C.
Python now rejects that threshold in manifest validation and the public
`rules.evaluate` operation, including when quorum is unmet. Existing `yes+no` and
`counted` thresholds, valid blank ballots and the participation-quorum `roll`
basis remain supported. N-27's “No change”/“freezes surface” recommendation retains
`counted`, which already existed in the reference and the approved tie corpus.

The source-backed B1-08 single-choice restrictions are also enforced: at least two
options follow from QV-16 section 5.6.1's `L = 1` and `L < |options|`; section
5.19.3 fixes one winner, including when `winners` is explicitly present. Paired
cases are in `packages/protocol/test/fixtures/adopted-manifest-policy.json`.
Other manifest differences still require individual source reconciliation.
Arbitrary reference limits without a spec source are not automatically adopted
under B1-08. Full trustee-mode spoil cryptography and D-95 remain distinct.

## Registry revision, 2026-11-04 (QV-ADR-027, category B) — landed 2026-11-18 on `38192a5`

Owner-approved defaults from [DECISIONS-2026-11-04](../plan/DECISIONS-2026-11-04.md) §B (CP-02, B1-12, C3). The spec text was
changed in the same commit as the code; owner approval is not independent cryptographic review. Prover-side only: nonces are
never transmitted, so verifiers and the wire format are unchanged; vectors with fixed-RNG prover output were regenerated (ids
and expectations unchanged; three `tagged-*` registry vectors added).

| ID | Spec location | Spec said | Change / evidence | Status |
|---|---|---|---|---|
| E-003 | docs/16-crypto-protocol.md §5.4 row `cp-dec-nonce`, §5.13.4, §5.16 (CP-02, B1-12, HANDOFF 3.1) | `cp-dec-nonce` fields `sc(s_j)`, `ctx`, `contest_id`, `option_id`, `rand32`. With a failed RNG two partial decryptions of different aggregates for the same `(ctx, cid, oid)` reuse `u` and reveal `s_j = (s1 − s2)/(c1 − c2)`. The spoil-mode ballot-code fold (E-12 in `proofs.ts`) was undocumented in QV-16. | Fields now `sc(s_j)`, `ctx`, `contest_id`, `option_id`, `pt(A)`, `pt(B)`, `rand32`; spoil mode uses `option_id ‖ 0x00 ‖ ballot_code` and `(α, β)`. `packages/crypto/src/proofs.ts` `decProve`/`spoilDecProve`; tests `packages/crypto/test/conformance-nonce-hedge.test.ts`, `packages/protocol/test/conformance-nonce-hedge.test.ts` (constant RNG; failed before the change). | **Resolved 2026-11-04 (QV-ADR-027)** |
| E-004 | docs/16-crypto-protocol.md §5.4, §5.7.2, §5.7.5, §5.7.8, §13 OQ-7 (C3, D-19, T-043, N-41) | DKG PoK, share-key PoK (`dkg-keyconf`) and complaint DLEQ nonces were plain CSPRNG (`u ← CSPRNG non-zero`); OQ-7 "add registry labels in next revision". A repeated `u` reveals `a_{i,k}`, `s_j` or `e_j`. | New `hs_nz` labels `pok-nonce` (`sc(a)`, `manifest_hash`, `u8(i)`, `u16(k)`, `pt(A)`, `rand32`), `pok-share-nonce` (`sc(s_j)`, `ctx`, `u8(j)`, `pt(Y_j)`, `rand32`), `cp-dh-nonce` (`sc(e_j)`, `manifest_hash`, `u8(i)`, `u8(j)`, `pt(E_j)`, `pt(R_ij)`, `pt(S)`, `rand32`). `packages/crypto/src/transcript.ts` (registry, 30 labels), `proofs.ts` `pokProve`/`shareKeyProve`/`dhProve`; `verifier-py/qv_verifier/framed_hash.py` registry. Same tests as E-003. | **Resolved 2026-11-04 (QV-ADR-027)** |

## Log evidence finding, 2026-12-24 — NOT APPROVED, for the spec owner

| ID | Spec location | Finding | Evidence | Status |
|---|---|---|---|---|
| E-005 | docs/18-bulletin-board-transparency.md §9.6, rows `inconsistent` and `broken_promise` (second alternative) | `inconsistent` is called "yes — conclusive": two log-signed notes of sizes `a<b` plus "a consistency proof furnished by the *server* that does not verify". Nothing in the file shows who furnished the proof, because consistency proofs are unsigned. Any two honest tree heads and a few random hashes satisfy the definition, so anyone can make such a file against an honest server. The second alternative of `broken_promise` ("a later note … whose consistency with a note containing L fails") has the same defect. `fork`, and `broken_promise` with a *verifying* inclusion proof of a different leaf, need only signed notes and valid proofs and stay conclusive. | `packages/board/test/log.test.ts`: "two honest heads and a junk proof satisfy checkInconsistent". `qv equivocation verify` already reports the kind as `unattributable`; the server records it only for proofs from its own tree. | **Not approved.** Spec text and evidence format unchanged |

Proposed wording, **not approved**: in the `inconsistent` row, replace "yes — conclusive" with "no — **suspicion only**: the
proof is unsigned, so its failure does not show who made it. Conclusive only when the verifier recomputes both roots from one
full set of leaves and one of them differs". Delete the second alternative of `broken_promise`, or qualify it the same way.
A signed proof response would make the kind attributable, but that is a new signed encoding and needs its own decision.

## Rulings on QV-ERR-PY-001 and -002, written into QV-16 on 2026-12-25

QV-ADR-027 (2026-11-04) approved N-17 option A of
[the decision register](../plan/DECISIONS-2026-11-04.md): adopt the vector-implied behaviour.

- **QV-ERR-PY-001:** QV-16 §5.20 now assigns upper-case or wrong-width hex to `E_SCHEMA`, not `E_PARSE`. The missing
  upper-case case in the canonical-JSON vector set (QV-16 §11 item 3) is still missing.
- **QV-ERR-PY-002:** QV-16 §5.20 now names `E_ROLL`, `E_MANIFEST`, `E_MANIFEST_HASH`, `E_MANIFEST_SIG` and
  `E_AGG_MISMATCH`. Still open: their classes, their `ERR_*` mapping (QV-34 §6.3) and the shape of
  `test-vectors/schema/error-codes.json`.

No vector, schema or code changed.
