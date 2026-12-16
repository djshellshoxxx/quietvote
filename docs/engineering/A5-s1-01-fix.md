# A5-S101-FIX: placeholder ciphertext reuse (S1-01)

Status: fix committed on branch `qv/fix-s1-01`, base `891092bf3f4d3443f6e97ef4cdfe022d3211876c` (PR #71 head). Not pushed.
Scope: synthetic voters only. QuietVote is experimental and not for real elections.

## Problem

`collectAlphas` (`packages/protocol/src/ballotlog.ts`) read only `contests[].sel[].a`. Limited contests also carry placeholder
ciphertexts `contests[].ph[]` (`~ph1..~phL`, CDS-proved). The ciphertext-overlap guards use this collector: cast/spoil/replay in
`packages/server/src/election.ts`, analysis in `packages/protocol/src/ballotlog.ts`, `packages/protocol/src/verify.ts`,
`packages/cli/src/cmd-spoil.ts`, and the web spoil-shares flow. The Python verifier had the same gap in its own overlap sets
(`verifier-py/qv_verifier/election.py`). A voter could re-use `ph` ciphertexts of a spoil in a cast, or of a cast in a spoil, and no
guard fired. Impact per the review is a count leak (placeholder bits encode `L - |selected|`), not an option leak. Source:
`docs/engineering/S1-security-audit.md` S1-01 in the review worktree (not in this branch).

## Change

- TS: `collectAlphas` walks `sel` and `ph` in one loop. It remains the single shared collector. `castAlphas`/`spoilAlphas` semantics are
  unchanged. Fix commit `99878c8` (11 insertions, 6 deletions in `packages/protocol/src/ballotlog.ts`); comment-only follow-up `7d3464d`.
- Python: `cast_alphas` and the spoil overlap check in `verifier-py/qv_verifier/election.py` (now lines 605 and 609) include
  `c.get("ph", [])`. Fix commit `e2a5e45`. The only overlap-alpha sites in the Python verifier are these two. `election.py:698` (tally
  aggregate over option ciphertexts) is sel-only by design (placeholders are not options) and is unchanged.
- No schema, wire format, crypto primitive, or proof logic changed. No test vector or MANIFEST changed.

## Migration and compatibility (intended behaviour change)

- Tally draft, `packages/server/src/election.ts:1617-1619`: `collectAlphas` excludes spoils whose alphas overlap cast alphas. After the
  fix, spoils that overlap a cast only through `ph` are also excluded. Existing databases that hold previously published `ph`-reuse
  spoils will drop those spoils from the tally draft. Aggregate counts are unaffected (reviewer statement; not re-executed here).
- Verdicts change for historical logs that contain `ph` reuse: `analyzeBallotLog` (`packages/protocol/src/ballotlog.ts:147-152`), the
  TS verifier (`packages/protocol/src/verify.ts`), and the Python verifier (`election.py:605,609`) now report `chk.benaloh.spoiled`
  failed with `E_SPOILED_CODE_CAST` (ALARM). This is the intended result.
- Replay, `packages/server/src/election.ts:763-768`: `collectAlphas` only adds into the `castAlphas`/`spoilAlphas` sets. It never
  refuses an entry, so it cannot fail or poison an existing log on restart (reviewer A verified; re-read here).

## Tests (TDD)

| Test | File | RED (before fix) | GREEN (after fix) |
|---|---|---|---|
| Protocol A: `collectAlphas` returns sel and ph alphas | `packages/protocol/test/s1-placeholder-alphas.test.ts` | fail: 11 collected, 14 expected (3 ph alphas missing) | pass |
| Protocol parity: `analyzeBallotLog` flags publish spoil whose ph is reused by a cast (`E_SPOILED_CODE_CAST`, ALARM, `benaloh=false`) | same file | fail: `benaloh` true | pass |
| Protocol honest ballots share no alphas incl. ph | same file | pass (property check, not a regression test) | pass |
| Server B: publish spoil, restart, then cast re-using its ph → 422 `E_SPOILED_CODE_CAST` | `packages/server/test/s1-placeholder-rewrap.test.ts` | fail: 201 | pass: 422 |
| Server E: publish-mode spoil re-using ph of an admitted cast → 422 `E_SPOILED_CODE_CAST` | same file | fail: 422 `E_SPOIL_MISMATCH` (reveal check; reason assertion fails) | pass: 422 `E_SPOILED_CODE_CAST` |
| Server D: trustee-mode spoil re-using ph of an admitted cast → 422 | same file | fail: 201 | pass: 422 |
| Python: spoil reusing only cast ph is `chk.benaloh.spoiled` fail (`E_SPOILED_CODE_CAST`); control reusing sel passes | `verifier-py/tests/test_s1_01_placeholder_alphas.py` | fail: `'pass' != 'fail'` | pass (2/2) |

Notes on RED evidence:
- Server E pre-fix: the overlap check does not fire at the tests-only commit, so the spoil reaches reveal verification and is refused
  with `E_SPOIL_MISMATCH`. At HEAD the overlap check runs before envelope and reveal verification and returns `E_SPOILED_CODE_CAST`.
  So E is red by its reason assertion, not by a 201.
- Python test: a valid spoil with a fresh limit proof cannot be built in Python (no limit prover, and custom crypto is not allowed).
  The test therefore uses the real `verify_bundle` flow on `test-vectors/v1/elections/tiny-yesno-3v/bundle.json` and stubs only
  `ballot.verify_envelope` for one synthetic spoil (fake `supersedes`). The overlap predicate under test is the real one. The control
  case (sel reuse) passes before the fix, which shows the harness reaches the predicate.

Evidence dir: `/tmp/claude-0/s/533104602673/scratchpad/evidence/A5-S101-FIX/`

- `red-protocol.out` (exit 1; 1 pass, 2 fail), sha256 `4a8ca4557d32131c61f33ee074cdf39855d15126d8cb6296945e816b0e6b4a86`
- `red-server.out` (exit 1; 0 pass, 2 fail at tests-only commit `61e8ea6`), sha256 `ca0f45d79d7c62bcf7fb8b6d9e164ea480e73b0f59871e5470b6518b9c52d67a`
- `red-server-tests-only-commit.out` (exit 1; current server test file against pre-fix `collectAlphas` in a scratch copy: B, E and D
  fail; B 201, E 422 `E_SPOIL_MISMATCH`, D 201), sha256 `59d9fbde38067513dc4687df6486f1a1010fe5a62acee67fda103070ac8087f3`
- `green-server-head-restart-and-spoil-after-cast.out` (exit 0; 3/3 at HEAD), sha256 `0769db06a768ab3d21c68a51e749b1a08dd61fe3d227df7f86f641e899d1ed22`
- `py-red.out` (exit 1; control ok, ph test fails `'pass' != 'fail'`; run in a scratch copy with pre-fix `election.py`), sha256
  `2db5c8ec146a3c646fdf91b9c5fc268dc33f381cb0413526335caa86c2154d21`
- `py-green-s101.out` (exit 0; 2/2), `py-unittest-full.out` (exit 0), `py-vectors.out` (exit 0, 290/290)

Commits (in order): RED TS tests `61e8ea6`; TS fix `99878c8`; test typing fix `27dae27`; this report `3ceb5c6`; Python RED test `60bd6d7`;
Python fix `e2a5e45`; server restart and publish spoil-after-cast tests `0a478d7`; comment nit `7d3464d`; then this doc revision.

Test B, D and E build reused-`ph` ballots with a test-only helper (`withDonorPlaceholders`) that composes existing primitives
(`hsNz 'enc-nonce'`, `limitProve`, `ctSum`, `pointFromBytes`). No new cryptography. The limit proof is recomputed over all slots, so the
selection count per limited contest must match the donor. The helper is duplicated in both test files because the protocol and server
test folders do not share helpers.

## Gates

Final set run after the review follow-ups, sequentially under `/tmp/claude-0/s/533104602673/scratchpad/heavy.lock`. Driver:
`evidence/A5-S101-FIX/run-final-gates.sh`. Table: `evidence/A5-S101-FIX/gates-final.tsv` (sha256
`5a823f64d0e8365a0735634542cc2037579af1819f0f7ad5dc8411ea9813f679`).

| Gate | Command | Exit | Result |
|---|---|---:|---|
| typecheck | `npm run typecheck` | 0 | clean (114s) |
| protocol | `npm test -w @quietvote/protocol` | 0 | 442 pass, 0 fail, 0 skip (baseline A1 439 + 3 new) |
| verifier (TS) | `npm test -w @quietvote/verifier` | 0 | 65 pass, 0 fail (baseline 65) |
| server | `npm test -w @quietvote/server` | 0 | 729 pass, 1 skip, 0 fail (baseline 726+1skip + 3 new) |
| vectors (TS) | `npm run vectors:check` | 0 | 438/438 passed |
| trace | `npm run trace:check` | 0 | report printed, exit 0 |
| tools | `npm run tools:test` | 0 | 176 pass, 0 fail |
| Python vectors | `python3 -I -B verifier-py/qv_verifier vectors test-vectors/v1` | 0 | SUMMARY total=290 pass=290 fail=0 |
| Python unittest | `cd verifier-py && python3 -I -B -m unittest` | 0 | Ran 283 tests, OK (includes 2 new) |

Not re-run after the final follow-up commits (last run before them, at `27dae27`; those commits do not touch these packages):
trustee (163 pass, 3 skip), cli spoil files (86 pass), web spoil-shares (19 pass). Evidence: `gates.tsv`, all exit 0.

No test was weakened, skipped, or retimed to get green. No trace or matrix file was edited. `trace:check` passed without edits.

A stray gitignored `__pycache__` (`cpython-313`) appeared once during the final Python gate even with `-B` and
`PYTHONDONTWRITEBYTECODE=1`. Its writer was not identified. It was deleted, and the tree is clean.

## Honest-ballot collisions

Placeholder nonces are `hsNz('enc-nonce', xi, cid, '~phk')` (`packages/protocol/src/ballot.ts`). `xi` is `h512` over `ctx`, the voter
nonce key, 32 fresh CSPRNG bytes, the attempt counter, and `selvec` (`ballot.ts:61-62, 86`). Two honest builds therefore share `xi` only
if the CSPRNG repeats. The protocol test checks two honest builds from one voter with different seeds: zero shared alphas across sel
and ph. This is a two-sample check, not a proof.

## Residual risk and accepted residuals

- Server, TS protocol and Python verifier overlap guards now cover `ph`. Trustee-layer `trustee.ts:836-862` already included `ph`
  (`castA` set and `[...sel, ...ph]` loop), so no change was needed there.
- S1-02 (spoil-after-spoil: spoil branch lacks duplicate-ciphertext and chain checks, budget consumption) remains an accepted residual.
  Low severity. Both sides are public. Count-only.
- S1-03 (same-voter cast-after-cast reusing ph) remains an accepted residual. Low severity. Both sides are public. Count-only.
- Cross-voter reuse is blocked by the voter binder in the proofs: `binderFor(ctx, voterPk)` (`ballot.ts:213`) feeds the CDS check
  (`ballot.ts:218`) and the limit check (`ballot.ts:231`), so a donor's placeholder proofs fail under another voter's binder. This is
  reasoned from the code, not executed.
- Follow-up (owner or release decision, not done here): add a frozen test vector for placeholder reuse (a `spoiled-also-cast` variant
  that reuses only `ph`). Vector set is candidate and unsigned. No vector or MANIFEST was edited.
- Test B, D and E rely on the World fixture. The trustee-mode test uses `spoilTrustees: true`.

## Unverified

- Web e2e (`packages/web/e2e/spoil-shares.ts`) not run.
- Full cli and web suites not run (scoped per brief); trustee, cli-spoil and web-spoil not re-run after the final commits (see Gates).
- `npm run vendor:check` not re-run after `vendor:install`.
- Migration statements (tally draft counts, historical verdict changes) are from code reading and reviewer reports; not executed against a
  real historical database.

## Owner-gated items

None touched. No licence or crypto-suite statement made.
