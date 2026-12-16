# A5-S101-FIX: placeholder ciphertext reuse (S1-01)

Status: fix committed on branch `qv/fix-s1-01`, base `891092bf3f4d3443f6e97ef4cdfe022d3211876c` (PR #71 head). Not pushed.
Scope: synthetic voters only. QuietVote is experimental and not for real elections.

## Problem

`collectAlphas` (`packages/protocol/src/ballotlog.ts`) read only `contests[].sel[].a`. Limited contests also carry placeholder
ciphertexts `contests[].ph[]` (`~ph1..~phL`, CDS-proved). Every ciphertext-overlap guard uses this one collector: cast/spoil/replay
in `packages/server/src/election.ts`, analysis in `packages/protocol/src/ballotlog.ts`, `verify.ts`, `packages/cli/src/cmd-spoil.ts`,
and the web spoil-shares flow. A voter could therefore re-use `ph` ciphertexts of a spoil in a cast (publish mode), or of a cast in a
trustee-mode spoil, and no guard fired. Impact per the review is a count leak (placeholder bits encode `L - |selected|`), not an
option leak. Source: `docs/engineering/S1-security-audit.md` S1-01 in review worktree (not in this branch).

## Change

`collectAlphas` now walks `sel` and `ph` in one loop. The function remains the single shared collector. `castAlphas` and `spoilAlphas`
semantics are unchanged. No schema, wire format, crypto primitive, or verifier logic changed. Diff: `packages/protocol/src/ballotlog.ts`
(11 insertions, 6 deletions).

## Tests (TDD)

| Test | File | RED (before fix) | GREEN (after fix) |
|---|---|---|---|
| A: `collectAlphas` returns sel and ph alphas | `packages/protocol/test/s1-placeholder-alphas.test.ts` | fail: 7 collected, 11 expected | pass |
| Parity: `analyzeBallotLog` flags publish spoil whose ph is reused by a cast (`E_SPOILED_CODE_CAST`, ALARM, `benaloh=false`) | same file | fail: `benaloh` true | pass |
| Honest ballots share no alphas incl. ph | same file | pass (property; not a regression test) | pass |
| B: cast re-using ph of admitted publish spoil → 422 `E_SPOILED_CODE_CAST` | `packages/server/test/s1-placeholder-rewrap.test.ts` | fail: 201 | pass: 422 |
| D: trustee-mode spoil re-using ph of admitted cast → 422 | same file | fail: 201 | pass: 422 |

Evidence dir: `/tmp/claude-0/s/533104602673/scratchpad/evidence/A5-S101-FIX/`

- `red-protocol.out` (exit 1; 1 pass, 2 fail), sha256 `4a8ca4557d32131c61f33ee074cdf39855d15126d8cb6296945e816b0e6b4a86`
- `red-server.out` (exit 1; 0 pass, 2 fail), sha256 `ca0f45d79d7c62bcf7fb8b6d9e164ea480e73b0f59871e5470b6518b9c52d67a`
- `green-protocol.out` (exit 0; 3/3), sha256 `301cd1b66652d8c4665d21cebb7d10c281265c9789327e88deac8477b70df1e2`
- `green-server.out` (exit 0; 2/2), sha256 `413f795df243de596ff79f230e90d5dfc9255f82924a79c09bbd80fec6df01a0`

Commits: RED tests `61e8ea6`, fix `99878c8`, test-only type fix `27dae27` (non-null assertion on optional `ph`, needed for
`tsc` under `exactOptionalPropertyTypes`; the RED runs used the pre-`!` file, which behaves identically under type stripping).

Test B and D build the reused-`ph` ballots with a test-only helper (`withDonorPlaceholders`) that composes existing primitives
(`hsNz 'enc-nonce'`, `limitProve`, `ctSum`, `pointFromBytes`). No new cryptography. The limit proof is recomputed over all slots, so
selection counts per limited contest must match the donor. The helper is duplicated in both test files because protocol and server
test folders do not share helpers.

## Gates

Run sequentially under `/tmp/claude-0/s/533104602673/scratchpad/heavy.lock`. Driver:
`evidence/A5-S101-FIX/run-gates.sh`. Table: `evidence/A5-S101-FIX/gates.tsv` (sha256 `2ea692d1b7b73c3c333e2c44dbd15e012ee38a998e454390a0646beca7bad8f7`).

| Gate | Command | Exit | Result | Baseline (A1) |
|---|---|---:|---|---|
| typecheck | `npm run typecheck` | 0 | clean | - |
| protocol | `npm test -w @quietvote/protocol` | 0 | 442 pass, 0 fail | 439 (+3 new) |
| verifier | `npm test -w @quietvote/verifier` | 0 | 65 pass, 0 fail | 65 |
| server | `npm test -w @quietvote/server` | 0 | 728 pass, 1 skip, 0 fail | 726+1skip (+2 new) |
| trustee | `npm test -w @quietvote/trustee` | 0 | 163 pass, 3 skip, 0 fail | 163+3skip |
| cli (spoil files) | `node --test` on the 8 files matching `grep -l spoil packages/cli/test/*.ts` | 0 | 86 pass, 0 fail | subset of 248+11skip |
| web (spoil-shares) | `node --test test/spoil-shares.test.ts test/spoil-shares-ui.test.ts` | 0 | 19 pass, 0 fail | subset of 558 |
| tools | `npm run tools:test` | 0 | 176 pass, 0 fail | - |
| trace | `npm run trace:check` | 0 | report printed, no drift error | - |
| vectors | `npm run vectors:check` | 0 | 438/438 passed | - |

No test was weakened, skipped, or retimed to get green. No trace or matrix file was edited.

## Honest-ballot collisions (analysis item 4)

Placeholder nonces are `hsNz('enc-nonce', xi, cid, '~phk')` (`packages/protocol/src/ballot.ts`). `xi` is `h512` over `ctx`, the voter
nonce key, 32 fresh CSPRNG bytes, the attempt counter, and `selvec` (`ballot.ts:61-62, 86`). Two honest builds therefore share `xi` only
if the CSPRNG repeats. The new test checks two honest builds from one voter with different seeds: zero shared alphas across sel and ph.
This is a two-sample check, not a proof.

## Residual risk

- Server and protocol guards now cover `ph`. Trustee-layer `trustee.ts:836-862` already included `ph` (`castA` set and `[...sel, ...ph]`
  loop), so no change was needed there.
- S1-02 (spoil branch lacks duplicate-ciphertext and chain checks, budget exhaustion) and S1-03 (cast branch does not check
  `castAlphas`) are not addressed here.
- Test B and D rely on the World fixture; the trustee-mode test uses `spoilTrustees: true`.
- The CLI and web gates ran only their spoil-related files, not the full suites.

## Unverified

- Web e2e (`packages/web/e2e/spoil-shares.ts`) not run.
- Full cli suite and full web suite not run (scoped per brief).
- `npm run vendor:check` not rerun after `vendor:install`.

## Owner-gated items

None touched. No licence or crypto-suite statement made.
