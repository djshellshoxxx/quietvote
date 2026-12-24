# Lane ownership, 2026-12-24

Stacked on [PR #97](https://github.com/djshellshoxxx/quietvote/pull/97) head `d379f131`, which is stacked on
[PR #71](https://github.com/djshellshoxxx/quietvote/pull/71) head `49898962`. One coordinator integrates; workers never push.
Ownership is exclusive until the lane status is `integrated` or `released`. Uncertain ownership counts as occupied.

| Lane | Stream | Exclusive files | Requirement focus | Qualification | Status |
| --- | --- | --- | --- | --- | --- |
| `trustee` | app | `packages/trustee/**` | TR-09 (QV-ADR-027), QV-17 | trustee suite, native Windows CI | claimed |
| `runner` | SDK | `scripts/conformance/**`, `packages/cli/src/cmd-vectors.ts`, `packages/cli/src/vectors-*.ts` | QV-34-REQ-008 | runner over TS, Python, Rust adapters | claimed |
| `rust` | SDK | `rust/**` | SDK L1 codec, hash and Merkle, adapter | fmt, clippy, tests, mock guard | claimed |
| `python` | SDK | `verifier-py/**`, `scripts/compare-verifiers*` | QV-35, log-layer comparison | unit, 290 vectors, 34-case comparison | claimed |
| `server-ops` | app | new `packages/server/src/{doctor,rebuild,startup}*.ts` | QV-12, QV-28 | server suite | claimed |
| `server-http` | app | `packages/server/src/{metrics,load-level,openapi}*.ts`, `sse.ts`, `packages/server/test/sse*` | QV-29, QV-31, QV-09-REQ-002 | server suite, Windows time budget | claimed |
| `web-voter` | app | voter views and new modules in `packages/web/src` | QV-10, QV-13 | web suite, browser journeys | claimed |
| `web-organizer` | app | organizer and admin views in `packages/web/src` | QV-02, QV-10, N-37c | web suite, browser journeys | claimed |
| `cli-board` | app | `packages/cli/**` except `runner` files, `packages/board/**` | QV-17, QV-18, QV-19 | cli and board suites | claimed |
| `ci-trace` | infra | `.github/**`, `scripts/*.mjs`, `trace/**`, `tsconfig*.json` | QV-24, QV-30, #97 CI | workflow and tooling tests | claimed |

Shared interfaces (coordinator approval before any change): `test-vectors/**`, `packages/protocol/src/**`,
`packages/crypto/src/**`, `protocol/schemas/**`, error and check registries, adapter message shapes in QV-34 section 10.2.

Historical holds stay in force: PR #27, all donor branches, and the owner decisions in issues #86 and #88.
