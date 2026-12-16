# A4-S206-FIX: invite issuance after roll_commit (audit S2-06)

Status: fix committed on `qv/fix-s2-06` (base PR #71 head `891092b`). Not pushed. Synthetic data only.

## Problem

`packages/server/src/app.ts` gated invite issuance (`POST /elections/:id/invites`) on state names:

```ts
if (['READY', 'OPEN'].includes(rt.state) || rt.terminal) throw new ApiError(403, 'REGISTRATION_CLOSED', 'roll is committed');
```

After `roll_commit`, the election can sit in PAUSED, CLOSED, TALLYING, STALLED, TALLIED, CHALLENGED or AUDIT. None of these is READY, OPEN or terminal, so issuance succeeded there. Registration itself is closed by a different condition (`app.ts` registration handler: `['READY','OPEN','PAUSED'].includes(rt.state) || rt.terminal || rt.st.rollSet !== undefined`), so no voter can enrol. The effect is unused invites accumulating on a committed roll.

## Change

Issuance now also refuses when `rt.st.rollSet !== undefined`, the same condition the registration gate uses. The error is the existing `403 REGISTRATION_CLOSED` (documented in docs/09 §7.1 for registration; already used by the registration gate and by consolidation/pinned-roll tests). No new error code.

```ts
if (['READY', 'OPEN'].includes(rt.state) || rt.terminal || rt.st.rollSet !== undefined) throw new ApiError(403, 'REGISTRATION_CLOSED', 'roll is committed');
```

Scope: one line in `packages/server/src/app.ts`. No other source change.

## Tests

File: `packages/server/test/invite-issuance-roll-commit.test.ts` (3 tests).

1. Single election driven through the real API: DRAFT (positive control, issuance 201), then READY, OPEN, PAUSED, TALLYING, STALLED (clock advanced 31 days past `stalledMaxSec` default), AUDIT (after `tally_result`) and ARCHIVED. Each post-commit state asserts `403 REGISTRATION_CLOSED` and an unchanged invite count.
2. Same, CLOSED, with two counted ballots (below the floor of 3 for a roll under 8, so the aggregate is blocked and the election stays CLOSED).
3. INVALIDATED from OPEN.

RED evidence (commit `3be1372`, original gate): PAUSED answered `201` where `403` was expected. Log: `evidence/A4-S206-FIX/red-test-corrected-fixture.log` (sha256 `10f1030d…d48`), with the fix stashed, exit 1. Test 3 already passed on the original code, because `rt.terminal` already refused INVALIDATED. It is a passing control, not RED.

Fixture note: the first RED version (`3be1372`) ran with no ballots, so the election stuck in CLOSED and never reached TALLYING. Fixed in `5db0dfc` by casting three ballots (floor). Log `red-test.log` (sha256 `0d16a822…`) is the first-version RED.

## Gates

| Gate | Command | Exit | Result |
|---|---|---|---|
| Setup | `npm ci --no-audit --no-fund` (under heavy.lock) | 0 | added 17 packages |
| Setup | `npm run vendor:install` (under heavy.lock) | 0 | 2 pinned packages, 132 verbatim files; receipt not in `git status` |
| Targeted RED | `node --test test/invite-issuance-roll-commit.test.ts` (original gate) | 1 | PAUSED 201 vs 403 |
| Targeted GREEN | same file, fix applied, 3 tests | 0 | pass 3, fail 0 |
| Typecheck | `npm run typecheck` | 0 | tsc --noEmit clean, 26 s |
| Server suite | `npm test -w @quietvote/server` (default concurrency) | 0 | tests 730, pass 729, fail 0, skipped 1, 233 s |
| Tools | `npm run tools:test` | 0 | tests 176, pass 176, fail 0 |
| Trace | `npm run trace:check` | 0 | clean |

Baseline was 726 pass + 1 skip. The new total is 729 pass + 1 skip (3 new tests).

Evidence (`/tmp/claude-0/s/533104602673/scratchpad/evidence/A4-S206-FIX/`), sha256 prefix:
- gate-server-test-final.log `e43805f7`
- gate-tools-test.log `e7fa5fc9`
- gate-trace-check.log `88a6a737`
- gate-typecheck.log `a3ab8c5c`
- green-test-with-closed.log `00d9db35`
- red-test.log `0d16a822`, red-test-corrected-fixture.log `10f1030d`

## State coverage

| State | Status |
|---|---|
| DRAFT (pre-commit, positive control) | tested: 201 |
| READY | tested: 403 |
| OPEN | tested: 403 |
| PAUSED | tested: 403 (RED on original code) |
| CLOSED | tested: 403, stays CLOSED below floor (test 2) |
| TALLYING | tested: 403 |
| STALLED | tested: 403 (clock advanced past stalledMaxSec) |
| AUDIT | tested: 403 |
| ARCHIVED | tested: 403 |
| INVALIDATED | tested: 403 (already refused by terminal gate before fix) |
| TALLIED | UNTESTED: no transition in `lifecycle.ts` reaches it (only `invalidate` out of it); not reachable through the API |
| CHALLENGED | UNTESTED: appears in the state enum (`controldb.ts`) but no transition in `lifecycle.ts` reaches it |
| SETUP_KEYED | UNTESTED as a separate pre-commit control: `ceremony()` posts joint_key and roll_commit together, so no hook sits between them |
| CANCELLED, ABORTED | not in S2-06 list; terminal, refused by terminal gate; not tested here |

## Spec notes (not changed)

- docs/09 §7.1 says "Registration closes automatically at roll_commit". The fix matches that.
- docs/04 §6.3 (lost-key recovery) describes redeeming "a fresh steward-issued invite" after a snapshot. That flow is not implemented (no `roll.amend` in `packages/server/src`). Under the existing registration gate, a redemption in OPEN or PAUSED is refused, so the flow cannot succeed as written. This branch does not implement it. Owner decision needed: either drop §6.3's invite step or define a post-commit redemption path. The S1 doc sketch (`403 REGISTRATION_CLOSED`) is consistent with the fix.

## Residual risk

- Low. Behaviour change is limited to refusing issuance after roll_commit. Existing pre-commit issuance (DRAFT, SETUP, SETUP_KEYED) is unchanged.
- Idempotent replay: `idem()` checks the stored receipt before it calls the handler (packages/server/src/app.ts:153-162), so a same-key replay of a pre-commit success returns the stored 201 with `Idempotent-Replay: true` and issues nothing new. The 403 gate runs inside the handler (app.ts:584), so it is not reached on replay. A refused request is not stored: the in-progress key is dropped (app.ts:178-180). Covered by the fourth test in `invite-issuance-roll-commit.test.ts`.
- Untested states above (TALLIED, CHALLENGED) have no reachable transition (TALLIED appears only as a source state at lifecycle.ts:24; CHALLENGED is never assigned), so the gate's coverage there rests on the `rollSet` condition alone. Post-commit CANCELLED, ABORTED and DELETED are not tested separately; the terminal gate covers them.
- The CLOSED-below-floor test (852bded) was added after the red commit 3be1372, so its red status on 891092b was not observed. The INVALIDATED test passes on the original code (terminal gate) and is a control.
- The issuance gate does not name PAUSED; it relies on `rollSet` being defined whenever the election is PAUSED. The registration gate (app.ts:658) names PAUSED explicitly. The PAUSED test above passes, but whether PAUSED is reachable with `rollSet` undefined was not checked. [UNVERIFIED]

## Unverified

- Behaviour under production configuration (non-default `stalledMaxSec`, real clock). Tests use the World fake clock.
- Web client display of the new refusal for issuance was not checked. [UNVERIFIED]

## Owner / out of scope

No owner-gated item was touched (invite-token width O-2 and others). No spec edits.
