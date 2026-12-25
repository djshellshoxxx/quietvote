# Lane ownership, 2026-12-24

Stacked on [PR #97](https://github.com/djshellshoxxx/quietvote/pull/97) head `d379f131`, which is stacked on
[PR #71](https://github.com/djshellshoxxx/quietvote/pull/71) head `49898962`. One coordinator integrates; workers never push.
Ownership is exclusive until the coordinator releases it. Uncertain ownership counts as occupied.
The last column is read from `git log --merges` on the integration branch (2026-12-25). It says nothing about work not yet
merged, and a merge listed here can include more than one lane's commits.

| Lane | Stream | Exclusive files | Requirement focus | Qualification | Last merge touching its files |
| --- | --- | --- | --- | --- | --- |
| `trustee` | app | `packages/trustee/**` | TR-09 (QV-ADR-027), QV-17 | trustee suite, native Windows CI | none since `d379f13` |
| `runner` | SDK | `scripts/conformance/**`, `docs/sdk/examples/**` | QV-34-REQ-008 | runner over TS, Python, Rust adapters | `00c0278` 2026-12-24 |
| `rust` | SDK | `rust/**` | SDK L1 codec, hash and Merkle, adapter | fmt, clippy, tests, mock guard | `c252398` 2026-12-24 (round 2) |
| `python` | SDK | `verifier-py/qv_verifier/adapter.py`, SDK gate docs | QV-35, QV-34 section 10.2 | unit, 290 vectors, comparison | `78bf9b2` 2026-12-24 |
| `log-parity` | SDK | `packages/protocol/src/logcheck.ts`, `packages/board/src/{checkpoint,receipt,entry,equivocation,bundle}.ts`, `verifier-py/qv_verifier/{logcheck,logwire,receiptchain}.py`, `scripts/compare-verifiers*` | QV-18, X-27 to X-29 | board, protocol and Python suites, comparison | `661418d` 2026-12-24 |
| `server-ops` | app | `packages/server/**`, `deploy/**` | QV-06-REQ-005, QV-12, QV-26-REQ-010, QV-31 | server suite | `99c80c7` 2026-12-25 |
| `server-http` | app | `packages/server/src/{gossip,witness-watch,metrics*,ssrf,health}.ts`; the rest is `server-ops` | QV-29, QV-31, QV-09-REQ-002 | server suite, Windows time budget | `7f9083a` 2026-12-25 |
| `web-voter` | app | voter views and new modules in `packages/web/src` | QV-10, QV-13 | web suite, browser journeys | `ef5a3c4` 2026-12-24 |
| `web-organizer` | app | organizer and admin views, `packages/web/src/build` | QV-02, QV-10, N-37c | web suite, browser journeys, bundle budget | `15fc80f` 2026-12-25 |
| `cli-board` | app | `packages/cli/**` except `runner` files, new release and advisory checks in `scripts/` | QV-19-REQ-025, QV-24, QV-27, QV-33 | cli suite | `ad26836` 2026-12-25 |
| `ci-trace` | infra | `.github/**`, `scripts/*.mjs`, `trace/**`, `tsconfig*.json` | QV-24, QV-30, CI | workflow and tooling tests | `99c80c7` 2026-12-25 (round 11) |

Shared interfaces (coordinator approval before any change): `test-vectors/**`, `packages/protocol/src/**`,
`packages/crypto/src/**`, `protocol/schemas/**`, error and check registries, adapter message shapes in QV-34 section 10.2.

Historical holds stay in force: PR #27, all donor branches, and the owner decisions in issues #86 and #88.
