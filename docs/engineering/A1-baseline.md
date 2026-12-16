# A1 baseline: build and test reproduction at PR #71 head

Base commit: `891092bf3f4d3443f6e97ef4cdfe022d3211876c` (PR #71 head, branch `qv/a1-build`).
Evidence directory (outside repo): `/tmp/claude-0/s/533104602673/scratchpad/evidence/A1-BUILD/`.
Each `NN-*.log` has a matching `.meta` (exit code, signal, duration, peak tree RSS). SHA-256 of every log and meta (50 entries): `SHA256SUMS.txt` in that directory (sha256 `170dcf9683d54f91d5dd1ba09adda37ce562ca91929da5d18ff7b3a068fb81b4`).

## Answers

| Question | Answer |
| --- | --- |
| Reproducible? | Not reproduced. At this head every step passed on this machine (exit 0). The earlier failures were recorded at other commits (`e19d51a`, `b324c8c`, `6802a20`), which are not in this clone's object database, so they cannot be re-run here. |
| OOM-caused? | Not reproduced, not shown. Peak RSS stayed below 1.3 GB per suite. The bash cgroup `oom_kill` counter stayed 0 and `dmesg` has no kill entries. The `SIGKILL` cause is UNDETERMINED (see root-cause section). |
| Concurrency-caused? | Not reproduced. Server at `--test-concurrency=1`, `=2` and the Node default all passed (726/1 skip/0 fail). Four parallel `tsc` runs all exited 0. |
| Dependency incompatibility? | No. `npm ci` succeeded, `vendor:check` passes after `vendor:install`, Node v22.23.5 satisfies `engines >=22.18`. Playwright 1.57.0 resolves, but its expected Chromium (rev 1200, 143.0.7499.4) is not installed (see Playwright section). |
| tsconfig OK? | Yes. `tsc -p tsconfig.json --noEmit` exits 0 in about 9 s, 4 times in a row, with the default heap and with 512 MB and 3072 MB heap caps. Config not changed. |
| Test processes terminate cleanly? | Yes for all runs in this lane. Every suite exited 0 with no signal. No orphan `qv-server` or `test-workspace` processes were left after the cli run (the test kills its server in `t.after`). |
| CI resources sufficient? | Yes for this head on a 4 CPU / 16 GB machine. Largest observed peak: cli suite 1215 MB tree RSS; server 853 MB at default concurrency; typecheck 722 MB. Wall time: cli 667 s is the longest suite. |

## Environment (step 1)

| Item | Value |
| --- | --- |
| Node | v22.23.5 (`/opt/node22/bin/node`) |
| npm | 10.9.9 |
| CPU | `nproc` = 4 |
| Memory | MemTotal 16473152 kB (16 GiB), no swap |
| ulimit -a | `max user processes` 64259, `open files` 20000, `max memory size` unlimited, `virtual memory` unlimited |
| `/sys/fs/cgroup/memory/memory.limit_in_bytes` (root) | 9223372036854771712 (unlimited) |
| bash cgroup `memory.limit_in_bytes` (`/sys/fs/cgroup/memory/process_api/01a27d73-.../claude-code-bash`) | **14338228224 (13.35 GiB)**; `oom_kill` 0; `max_usage_in_bytes` 3208540160 at end of run |
| `/sys/fs/cgroup/memory.max` (v2) | absent |
| `/usr/bin/time` | absent; replaced by `bin/measure.sh` (samples `ps` RSS of the process tree every 50 ms; peak is a sampled value, not kernel HWM) |
| Git | HEAD `891092bf`, worktree clean before and after |
| Browsers | `/opt/pw-browsers/chromium` symlink points to `chromium-1243` = Chrome for Testing 158.0.8127.88 |

Note for the brief: the task said "no cgroup mem cap file". The root memory controller is unlimited, but the sandbox's own bash cgroup has a 13.35 GiB cap. Its usage stayed near 2 to 3 GB during this lane. The cap is not the cause of any failure observed here.

## Per-step table

Exit, signal and peak RSS are from the `.meta` files. Heavy commands ran under `flock` on `scratchpad/heavy.lock`.

| # | Command | Exit | Signal | Duration s | Peak tree RSS MB | Result |
| --- | --- | --- | --- | --- | --- | --- |
| 02 | `npm ci --no-audit --no-fund` | 0 | none | 0.997 | 115 | `added 17 packages in 943ms` (warm cache, not a cold install) |
| 03 | `npm run vendor:check` (before install) | 1 | none | 0.183 | 105 | `vendor: missing install receipt; run npm run vendor:install after npm ci` |
| 04 | `npm run vendor:install` | 0 | none | 0.177 | 107 | `2 pinned packages, 132 verbatim files` |
| 05 | `npm run vendor:check` | 0 | none | 0.176 | 100 | `check OK` |
| 06 | `npm run typecheck` (default heap) | 0 | none | 9.405 | 722 | no diagnostics |
| 06r2 | same, repeat | 0 | none | 8.872 | 715 | no diagnostics |
| 06r3 | same, repeat | 0 | none | 8.920 | 712 | no diagnostics |
| 06h | `NODE_OPTIONS=--max-old-space-size=3072 npm run typecheck` | 0 | none | 8.372 | 717 | no diagnostics |
| 20 | `node --max-old-space-size=512 .../tsc -p tsconfig.json --noEmit` | 0 | none | 13.455 | 591 | no diagnostics (audit had SIGKILL here at 0.8 s; not reproduced) |
| 21 | four `tsc --noEmit` in parallel | 0 | none | 25.114 | 2617 (sum of 4) | all exit 0 |
| 10a | `npm test -w @quietvote/crypto` | 0 | none | 3.914 | 681 | 118 pass, 0 fail, 0 skip |
| 10b | `npm test -w @quietvote/protocol` | 0 | none | 75.845 | 575 | 439 pass, 0 fail, 0 skip |
| 10c | `npm test -w @quietvote/board` | 0 | none | 28.567 | 519 | 90 pass, 0 fail, 0 skip |
| 10d | `npm test -w @quietvote/verifier` | 0 | none | 41.085 | 743 | 65 pass, 0 fail, 0 skip |
| 10e | `npm test -w @quietvote/trustee` | 0 | none | 211.515 | 917 | 163 pass, 0 fail, 3 skip (all Windows-only) |
| 10f | `npm test -w @quietvote/cli` | 0 | none | 667.220 | 1215 | 248 pass, 0 fail, 11 skip (all Windows-only); test `all-clients-executable` runs a full election with a real server child and about 11 min wall time |
| 11 | `npm test -w @quietvote/server -- --test-concurrency=1` | 0 | none | 390.287 | 548 | 726 pass, 0 fail, 1 skip (Windows-only) |
| 12 | `npm test -w @quietvote/web -- --test-concurrency=1` | 0 | none | 200.104 | 604 | 558 pass, 0 fail, 0 skip (includes `i18n:check`) |
| 13 | `npm test -w @quietvote/server -- --test-concurrency=2` | 0 | none | 217.601 | 693 | 726 pass, 0 fail, 1 skip |
| 14 | `npm test -w @quietvote/server` (Node default concurrency) | 0 | none | 165.354 | 853 | 726 pass, 0 fail, 1 skip |
| 15 | `npm run tools:test` | 0 | none | 6.398 | 567 | 176 pass, 0 fail, 0 skip |
| 16 | `npm run links:check` | 0 | none | 0.405 | 114 | 3319 links in 481 files, none broken |
| 17 | `npm run trace:check` | 0 | none | 0.323 | 104 | exit 0 (trace classification counts only) |
| 18 | `npm run vectors:check` | 0 | none | 6.778 | 188 | 438/438 passed, 0 failed |

Not run: `npm run check` as one invocation (it is `vendor:check && typecheck && npm test`; `npm test` runs every workspace at default concurrency). Every part of it ran above; the combined run would add about 20 minutes and was not needed to answer the question. Playwright and browser suites were not run (out of scope for A1).

## Root cause of the earlier SIGKILL / exit 137 (step 3 and the audit)

Status: **UNDETERMINED**.

Evidence against an OOM or concurrency cause on this machine:
- Typecheck ran 4 times with default heap, plus runs with 512 MB and 3072 MB heap caps. All exit 0, peak RSS 591 to 722 MB.
- Four concurrent `tsc` runs (peak sum 2.6 GB) all exit 0.
- Bash cgroup `oom_kill` = 0 and `under_oom` = 0 before and after the run; `dmesg` (readable, 386 lines) has no `Killed process`, `oom` or `segfault` entries.
- The audit reports the compiler killed at 0.745 s to 0.808 s with observed peak RSS of 146 MB under a 512 MB cap. That is not a memory-limit kill; a 512 MB limit was never approached. The same audit records a session interrupt with exit 130 and a coordinator-initiated stop, so external termination of processes is possible in that environment.

Likely explanation (not proven): the kills came from the shared sandbox environment (about 10 agents on one 4 CPU / 16 GB machine) rather than from the project's compiler or tests. This cannot be confirmed from the logs available. The audit's failing commits are not in this clone, so their logs cannot be checked here.

What would settle it: a kernel or host log that records the signal sender for the kill, or a CI run on a fresh runner with a `--max-old-space-size` setting and `/usr/bin/time -v` captured.

## Playwright and browsers (step 6)

- `npx playwright --version` (local binary, `node_modules/.bin/playwright`): `Version 1.57.0`.
- Playwright 1.57.0 expects `chromium` revision 1200 = Chromium 143.0.7499.4 (from `node_modules/playwright-core/browsers.json`).
- `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers`. It contains `chromium-1243` (Chrome for Testing 158.0.8127.88) and `chromium_headless_shell-1243`. No `chromium-1200` directory exists, so the pinned browser is absent.
- Consequence: any browser suite run here uses Chromium 158, not the declared 143.0.7499.4. Hosted CI with the declared build is still required for browser evidence.

## Deterministic failing tests

None. No test failed deterministically at this head. The candidate micro-missions from the earlier runs (server file-level failures in `registration-review.test.ts`, archive/registry replay setup, browser page crashes) are from other commits and are not reproduced here.

## Recommended bounded procedure

Run in this order, one heavy command at a time:

```sh
npm ci --no-audit --no-fund
npm run vendor:install            # required: vendor:check fails without the install receipt
npm run vendor:check
NODE_OPTIONS=--max-old-space-size=3072 npm run typecheck
npm test -w @quietvote/crypto
npm test -w @quietvote/protocol
npm test -w @quietvote/board
npm test -w @quietvote/verifier
npm test -w @quietvote/trustee
npm test -w @quietvote/cli
npm test -w @quietvote/server -- --test-concurrency=1
npm test -w @quietvote/web -- --test-concurrency=1
npm run tools:test
npm run links:check
npm run trace:check
npm run vectors:check
```

Notes:
- `NODE_OPTIONS=--max-old-space-size=3072` on typecheck was used for the explicit run and passed; the default heap also passed. It is harmless and bounds the compiler.
- Run `npm run vendor:install` after `npm ci`. `.npmrc` sets `ignore-scripts=true` and there is no postinstall hook, so `vendor:check` (first step of `npm run check`) fails on a clean CI checkout unless install runs first.
- Keep server and web at `--test-concurrency=1` for CI. Concurrency 2 and the default also passed here, so this is a runtime-cost choice, not a fix for a failure.

## Recommended CI resources

- Runner: 4 vCPU, 16 GB RAM (matches this machine). Observed peak per step: 1.2 GB tree RSS (cli suite); no run came close to the 13.35 GiB cgroup cap. A smaller runner was not tested.
- Timeout: at least 30 min for the full chain. Largest single suites: cli 667 s, server 390 s serial, web 200 s, trustee 211 s.
- Set `NODE_OPTIONS=--max-old-space-size=3072` for typecheck and test steps. Do not lower any test timeout to hit a budget.
- Capture per step: exit code, signal, and a peak-RSS sample (for example `/usr/bin/time -v` on a runner that has it).

## Config-level observation (not applied)

`npm run check` runs `vendor:check` before `vendor:install` can exist on a fresh checkout. A CI job that runs `npm ci` then `npm run check` fails at step 1 with `missing install receipt`. Fix options (not applied, owner decision): add `npm run vendor:install` after `npm ci` in CI, or change `check` so its first step does not depend on the install receipt (`npm run vendor:verify` passed here after install, evidence `22-vendor-verify`; its behaviour on a fresh checkout was not tested). Sketch of a failing test: a CI smoke step that runs `npm ci && npm run check` in a clean clone and expects exit 0; with the current script it exits 1 at `vendor:check` (observed in step 03).

## Scope and limits

- The shared-brief rule (prefix Node with `NODE_OPTIONS=--max-old-space-size=3072`) was not applied to the default-heap typecheck and the test runs, because the task asked for default-heap first. The 3072 setting was applied only to run 06h. All default-heap runs passed, so no fallback was needed.
- Peak RSS values are `ps`-sampled every 50 ms. Very short spikes may be missed.
- Windows-only skips (trustee 3, cli 11, server 1) are gated by platform; not run here.
- No file under `packages/`, `scripts/`, `tsconfig*`, `package.json`, `package-lock.json` or `.npmrc` was edited. `vendor:install` wrote only ignored `node_modules` content (the worktree stayed clean).
