# Lane ownership, 2026-12-24

Stacked on [PR #97](https://github.com/djshellshoxxx/quietvote/pull/97) head `d379f131`, which is stacked on
[PR #71](https://github.com/djshellshoxxx/quietvote/pull/71) head `49898962`. One coordinator integrates; workers never push.
Ownership is exclusive until the lane status is `integrated` or `released`. Uncertain ownership counts as occupied.

| Lane | Stream | Exclusive files | Requirement focus | Qualification | Status |
| --- | --- | --- | --- | --- | --- |
| `trustee` | app | `packages/trustee/**` | TR-09 (QV-ADR-027), QV-17 | trustee suite, native Windows CI | built, in independent custody review, not merged |
| `runner` | SDK | `scripts/conformance/**`, `packages/verifier/src` (new files), `docs/sdk/examples/**` | QV-34-REQ-008 | runner over TS, Python, Rust adapters | round 1 integrated, round 2 claimed |
| `rust` | SDK | `rust/**` | SDK L1 codec, hash and Merkle, adapter | fmt, clippy, tests, mock guard | integrated; next step needs the Rust dependency ADR |
| `python` | SDK | `verifier-py/qv_verifier/adapter.py`, SDK gate docs | QV-35, QV-34 section 10.2 | unit, 290 vectors, comparison | round 1 integrated, round 2 claimed |
| `log-parity` | SDK | `packages/protocol/src/logcheck.ts`, `packages/board/src/{checkpoint,receipt,entry,equivocation,bundle}.ts`, `verifier-py/qv_verifier/{logcheck,logwire,receiptchain}.py`, `scripts/compare-verifiers*` | QV-18, X-27 to X-29 | board, protocol and Python suites, comparison | claimed |
| `server-ops` | app | `packages/server/src/{doctor,rebuild,startup}*.ts` | QV-12, QV-28 | server suite | integrated |
| `server-http` | app | `packages/server/src/{metrics,load-level,openapi,health,webhooks,launcher-config}*.ts` | QV-29, QV-31, QV-09-REQ-002 | server suite, Windows time budget | round 1 integrated, round 2 claimed |
| `web-voter` | app | voter views and new modules in `packages/web/src` | QV-10, QV-13 | web suite, browser journeys | reviewed, merging |
| `web-organizer` | app | organizer and admin views, `packages/web/src/build` | QV-02, QV-10, N-37c | web suite, browser journeys, bundle budget | round 2 claimed, over budget until it lands |
| `cli-board` | app | `packages/cli/**` except `runner` files | QV-08, QV-12, QV-27 | cli suite | round 1 integrated, round 2 claimed |
| `ci-trace` | infra | `.github/**`, `scripts/*.mjs`, `trace/**`, `tsconfig*.json` | QV-24, QV-30, CI | workflow and tooling tests | rounds 1 and 2 integrated |

Shared interfaces (coordinator approval before any change): `test-vectors/**`, `packages/protocol/src/**`,
`packages/crypto/src/**`, `protocol/schemas/**`, error and check registries, adapter message shapes in QV-34 section 10.2.

Historical holds stay in force: PR #27, all donor branches, and the owner decisions in issues #86 and #88.
