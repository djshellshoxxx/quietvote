# Lane ownership, 2026-12-24

Stacked on [PR #97](https://github.com/djshellshoxxx/quietvote/pull/97) head `d379f131`, which is stacked on
[PR #71](https://github.com/djshellshoxxx/quietvote/pull/71) head `49898962`. One coordinator integrates; workers never push.
Ownership is exclusive until the lane status is `integrated` or `released`. Uncertain ownership counts as occupied.

| Lane | Stream | Exclusive files | Requirement focus | Qualification | Status |
| --- | --- | --- | --- | --- | --- |
| `trustee` | app | `packages/trustee/**` | TR-09 (QV-ADR-027), QV-17 | trustee suite, native Windows CI | round 3 claimed; an independent review of round 2 asked for changes, not merged |
| `runner` | SDK | `scripts/conformance/**`, `docs/sdk/examples/**` | QV-34-REQ-008 | runner over TS, Python, Rust adapters | rounds 1 and 2 integrated |
| `rust` | SDK | `rust/**` | SDK L1 codec, hash and Merkle, adapter | fmt, clippy, tests, mock guard | integrated; next step needs the Rust dependency ADR |
| `python` | SDK | `verifier-py/qv_verifier/adapter.py`, SDK gate docs | QV-35, QV-34 section 10.2 | unit, 290 vectors, comparison | rounds 1 and 2 integrated |
| `log-parity` | SDK | `packages/protocol/src/logcheck.ts`, `packages/board/src/{checkpoint,receipt,entry,equivocation,bundle}.ts`, `verifier-py/qv_verifier/{logcheck,logwire,receiptchain}.py`, `scripts/compare-verifiers*` | QV-18, X-27 to X-29 | board, protocol and Python suites, comparison | review findings being fixed; an independent review said do not merge yet |
| `server-ops` | app | `packages/server/**`, `deploy/**` | QV-06-REQ-005, QV-12, QV-26-REQ-010, QV-31 | server suite | rounds 1 to 6 integrated, round 7 claimed (encrypted backups, secret type, benchmark) |
| `server-http` | app | `packages/server/src/{gossip,witness-watch,metrics*,ssrf,health}.ts`; the rest is `server-ops` | QV-29, QV-31, QV-09-REQ-002 | server suite, Windows time budget | rounds 1 to 4 integrated, round 5 claimed (checkpoint submission to witnesses) |
| `web-voter` | app | voter views and new modules in `packages/web/src` | QV-10, QV-13 | web suite, browser journeys | integrated |
| `web-organizer` | app | organizer and admin views, `packages/web/src/build` | QV-02, QV-10, N-37c | web suite, browser journeys, bundle budget | rounds 1 to 4 integrated |
| `cli-board` | app | `packages/cli/**` except `runner` files, new release and advisory checks in `scripts/` | QV-19-REQ-025, QV-24, QV-27, QV-33 | cli suite | rounds 1 to 4 integrated, round 5 claimed (verify-client, audit-schema, witness serve) |
| `ci-trace` | infra | `.github/**`, `scripts/*.mjs`, `trace/**`, `tsconfig*.json` | QV-24, QV-30, CI | workflow and tooling tests | rounds 1 to 5 integrated, round 6 claimed (Windows and macOS read-through) |

Shared interfaces (coordinator approval before any change): `test-vectors/**`, `packages/protocol/src/**`,
`packages/crypto/src/**`, `protocol/schemas/**`, error and check registries, adapter message shapes in QV-34 section 10.2.

Historical holds stay in force: PR #27, all donor branches, and the owner decisions in issues #86 and #88.
