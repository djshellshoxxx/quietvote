# Portable SDK stack: decisions ready for owner review

Status: **PROPOSED; no approval recorded**. Session date: 2026-12-19 (Pacific).
Scope: existing PR #97 on PR #71; no replacement protocol or cryptographic construction.

Read the [shared pinned inventory](../engineering/SHARED-INVENTORY-20261219.json)
and [integration receipt](../engineering/INTEGRATION.md) for source and check scopes.
The initial heads are main `0bce3a64`, dependency #71 `fe83e83e`, SDK #97
`000d8e79`, and preserved donor #27 `2aaf0a01`. Neither a test pass nor this
packet grants licence, personal DCO, protocol/security-review, release or activation approval.

## 1. Verifier bundle boundary

Current contracts have distinct entry points:

| Boundary | Existing behavior | Source |
| --- | --- | --- |
| TypeScript file/CLI adapter | Accepts `{manifest, manifest_hash, roll, log, board?}`; refuses other top-level keys; separates supplied board evidence from the content bundle | [bundle adapter](../../packages/verifier/src/bundle.ts) |
| TypeScript decoded protocol input | Checks required content shape; does not impose that adapter's closed top-level key set | [protocol verifier](../../packages/protocol/src/verify.ts) |
| Python decoded core | Content verification; separate log-evidence argument and explicit content-only opt-out | [Python verifier](../../verifier-py/qv_verifier/election.py) |
| Python CLI | Recognizes supplied `board` as evidence; current unknown-member handling differs from the TS file adapter | [Python CLI](../../verifier-py/qv_verifier/cli.py) |
| Public export | `export.json?board=1` is already documented; legality of that adapter's `board` is not a new decision | [QV-09](../09-api-data-contracts.md) |

Decision requested: should **public file/CLI adapters** share the current TS
closed envelope, while the decoded core receives only the four content fields
and board/receipt evidence through its existing explicit arguments?

Recommended option A: adopt that adapter/core distinction. Keep `board` legal
at the public envelope, reject unknown envelope keys consistently in both CLIs,
and preserve the decoded core's existing behavior until separately specified.
Option B: require identical closed keys at every decoded core boundary too;
this additionally changes the direct-library acceptance set. Option C: permit
an explicitly specified extension namespace; this needs a reviewed extension
contract before accepting new keys. No option is implemented by this packet.

Acceptance after approval: cross-language fixtures for the four required keys,
optional valid board, malformed supplied board, unexpected keys, missing fields
and explicit content-only mode. Supplied malformed evidence must be refused;
an adapter must never silently drop it or implicitly opt out of log checks.
Record whether acceptance-set changes require a protocol-version transition.

## 2. D-97 dependency layering

The current protocol imports board verification in
[logcheck.ts](../../packages/protocol/src/logcheck.ts), and declares board in
its [package manifest](../../packages/protocol/package.json). The
[board public barrel](../../packages/board/src/index.ts) also exposes storage
and archive modules. The two existing dependency tools record the deviation;
it remains visible in [dependency rules](../architecture/DEPENDENCY-RULES.md)
and [known deviations](../../scripts/deps-known-deviations.json).

| Option | Concrete change after approval | Consequence |
| --- | --- | --- |
| A: describe the existing graph | Amend D1 to place board before protocol; update both rule tools, the known-deviation entry and generated graph together | Smallest graph change; does not establish a portable, capability-closed browser/core entry point |
| B: separate the adapter | Move board-dependent log integration to the verifier/adapter layer, retaining pure protocol logic below it; review compatibility for the current exported API | Removes the reverse dependency; needs an approved export/migration plan and unchanged report/evidence behavior |

Recommendation: choose B if a capability-closed protocol entry point independent
of board storage/archive exports, or the existing D1 order, is required; choose
A only as an accurate description of today's graph. Neither
choice supplies QV-08 D5's absent verify-only subpath exports. Do not mark a
portable entry point complete merely because the graph checker becomes green.

Acceptance after approval: both dependency tools agree without broad exception
rules; existing consumer imports remain supported or have an approved migration;
exact content and log-evidence reports remain unchanged; the proposed pure
entry point has no filesystem, SQLite, transport, signer or test-mock dependency.
No dependency is moved and no deviation is removed in this packet.

## 3. Protocol-version mapping and impact

The identifiers below serve different purposes today. They are not aliases.

| Axis | Existing identifier | Authority |
| --- | --- | --- |
| Signed suite | `qv1-r255-sha2` | [QV-16](../16-crypto-protocol.md), [TS types](../../packages/protocol/src/types.ts) |
| Engineering policy | `qv-proto/<n>` | [QV-30 section 11](../30-engineering-standards.md) |
| Candidate vector namespace | `qv1` | [vector manifest](../../test-vectors/MANIFEST.json) |
| Export container | `qv-bundle/v1` in the implementation; `qv-bundle/<n>` in policy | [bundle adapter](../../packages/verifier/src/bundle.ts), [QV-30 section 11](../30-engineering-standards.md) |
| HTTP API | `/api/v1` | [QV-09](../09-api-data-contracts.md) |

Decision requested: ratify an explicit mapping between QV-30's policy axis and
the existing signed-suite identifier, with an owner-approved compatibility
table, or plan a distinct future signed version and migration. Recommendation:
document the mapping before any rename; preserve existing signed bytes and
unknown-suite refusal. Do not synthesize `qv-proto/1`, accept aliases or rewrite
candidate vectors to imply ratification.

The PR's existing acceptance-set changes (including QV-JSON/integer refusal,
invite issuance after roll commitment and placeholder overlap checks) need a
named version-impact assessment under QV-30 section 11. Proposed decisions must
state whether a stable release ever fixed the affected suite; this packet does
not infer that from a version-looking string. The present continuation tightens
engineering guards and comparison assertions; it does not change signed
encodings, domain strings, algorithms, wire identifiers or vector bytes.

Acceptance after approval: record the supported-version table and assessment,
test unknown-suite refusal and retained candidate compatibility, require two
protocol approvals including the appointed security reviewer, and retain the
unsigned/candidate vector labels until the independent release gates complete.

## 4. Decisions already accepted versus still held

QV-ADR-027 remains implementation authorization for its recorded defaults;
[the current decision index](INDEX.md) records their boundaries. D-92/D-94 and
D-96 do not require renewed owner approval merely because an older register
still lists them. PY-01 explicitly permits the TS implementation behind its
flag while Python refuses the unsupported feature. Different informational
finding channels do not authorize changing report semantics or inventing a
cross-language error registry. OD-03/D-09's `E_*`/`ERR_*` mapping, D-95's
ballot-level zero-digest policy, the licence conflict, D-100 attestation and
appointed review requirements stay explicit.

For each requested decision, the owner should record the chosen option,
affected interfaces/version, acceptance evidence and named approvers. Until
then, independent unblocked engineering may proceed on the existing stack;
promotion to main, release and deployment remain gated.
