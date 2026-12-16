# Dependency-direction rules (B9-COMPARTMENTS)

Status: experimental, not for real elections. Licence unresolved (no licence field added here).
Subject tree: PR #71 head `891092bf3f4d3443f6e97ef4cdfe022d3211876c` (read-only copy, never edited).
Machine-readable rules: `docs/architecture/dependency-rules.json`. Generated graph: `docs/architecture/dependency-graph.json` (schema `quietvote.dep-graph/2`).
Tool: `protocol/tools/dep-graph.mjs`, tests: `protocol/tools/dep-graph.test.mjs` (26 tests).

## 1. Run

```
node --test protocol/tools/dep-graph.test.mjs
node protocol/tools/dep-graph.mjs --root <PR71 checkout> --rules docs/architecture/dependency-rules.json --out docs/architecture/dependency-graph.json
```

Exit codes (fail closed):
- 0 = scan complete, no rule violated.
- 1 = scan complete, at least one rule violated (JSON still written).
- 2 = scan INCOMPLETE, or usage, rules-file or internal error. The JSON is still printed with `status: "incomplete"` and `incompleteReasons`. Incomplete always exits 2, even when violations were also found.

Output is repo-relative, sorted, with no timestamps and no absolute paths. The current graph was generated twice from two working directories and both gave sha256 `f5a338e37e8456724505c4a2f4958012141b58ac12c8481550c10cb80a1b22d4`.

## 2. Scanner scope and limits

Scanned areas per package: `src/`, `bin/`, `scripts/` (`.ts .tsx .mts .cts .js .jsx .mjs .cjs`), plus `packages/*/package.json` declarations (`dependencies`, `devDependencies`, `peerDependencies`, `optionalDependencies` with `@quietvote/*` names). Each import record carries its `area`.

Not scanned, and disclosed in the graph `scope.notScanned`: `packages/*/test`, `packages/*/e2e`, `packages/*/bench`, third-party specifiers, and `require()`. Test files are a real gap for "cannot silently depend": 49 lines in `packages/*/test` import `../../(web|cli|server)/...` (`grep -rnE "from '\.\./\.\./(web|cli|server)/" packages/*/test`), and more import `protocol`/`board` test helpers. Examples: `packages/server/test/registration.test.ts:7-9` imports `web/src`; `packages/web/test/helpers/witnessed-board.ts:4-5` imports `protocol/test/helpers`. Whether tests join the rules is an owner decision (open).

Recognised syntax: static `import` (with or without spaces, e.g. `import{x}from'...'`), `import type`, `export ... from` (`export*from`, `export{x}from`), side-effect `import '...'`, literal `import('...')`, relative paths (cross-package `../../b/src/x.ts`, package root `../../b`), `@quietvote/x/subpath` (flagged as deep), and Node built-ins with or without `node:` (canonicalised to `node:<name>`).

Fail-closed inputs (each makes the scan incomplete, exit 2):
- unreadable file, or any symlink under a scanned area (`SYMLINK-SKIPPED`), or a symlinked package directory under `packages/`;
- unreadable or invalid `package.json`;
- a relative import that resolves outside `packages/` (`outsideWorkspace`);
- a parse error, which is a per-file exception (for example nesting deeper than the JavaScript stack allows), recorded as `PARSE-ERROR`;
- a parse warning: an unterminated string, template or block comment at end of file (`UNTERMINATED-*`).

Other handling: comments and string/template/regex contents are masked before matching. Template `${...}` expressions remain code. A non-literal `import(expr)` goes to `dynamicUnresolved`. The import clause is bounded at 16384 characters and may not contain another `import` token, which keeps a run of `import` words linear (perf guard test: 20000 tokens < 2 s).

Known limits: the regex-literal detection is a heuristic. A stray backtick that is later closed by another backtick is not detected (only an unclosed one is). Imports quoted inside comments and strings are correctly ignored, but their raw-text count differs from the masked count in 10 PR #71 files (checked), so a raw-vs-masked comparison was NOT used as a failure condition (see section 6).

## 3. Rules and results against PR #71 head

Derived from docs/08 s5.1 D1-D5 (`docs/08-architecture-deployment.md:204-209`) and the approved exception `cli -> verifier` (D-85 / QV-ADR-027; `docs/plan/OPEN-DECISIONS.md:138`, `scripts/check-deps.mjs:75`).

| Id | Type | Rule (short) | Status | Violations |
|---|---|---|---|---|
| L1 | layer | D1: strictly downward crypto < protocol < board < {server,web,cli,trustee,verifier}; every package must be in the order; exception cli -> verifier | CURRENTLY-VIOLATED | 2 |
| P1 | forbid-edge | crypto, protocol, board never import server, web, cli, trustee, verifier | CURRENTLY-HOLDS | 0 |
| P2 | allow-only | crypto has no workspace dependency | CURRENTLY-HOLDS | 0 |
| P3 | forbid-edge | server is a leaf (nothing imports server) | CURRENTLY-HOLDS | 0 |
| V1 | allow-only | verifier imports only board, crypto, protocol (D5) | CURRENTLY-HOLDS | 0 |
| V2 | forbid-edge | verifier never imports server, web, cli, trustee (D5) | CURRENTLY-HOLDS | 0 |
| D2-D3 | builtin-allowlist | crypto, protocol, board use no `node:` built-in. Allow-list: server, cli, trustee, verifier, and web only under build/i18n tooling paths; any other package is a violation, including packages added later | CURRENTLY-HOLDS | 0 |
| D4 | builtin-allowlist | subset of D4: only server may import node:sqlite, node:http, node:https. node:fs is not covered (section 4) | CURRENTLY-HOLDS | 0 |

Totals: scan status complete. 7 of 8 rules hold, 1 violated, 2 violating sites (1 actual import, 1 declared dependency).

### Violations (findings, not task failures)

| Rule | Basis | Site | Edge | Note |
|---|---|---|---|---|
| L1 | actual | `packages/protocol/src/logcheck.ts:7` | protocol -> board | multi-line `import {` starting at line 7; imports Merkle and checkpoint helpers from board |
| L1 | declared | `packages/protocol/package.json:18` | protocol -> board | `"@quietvote/board": "*"` in `dependencies` |

This is the same edge PR #71's own script records as known deviation D-97 (`scripts/deps-known-deviations.json`, rules D1-EDGE and D1-DECLARED: "Amend the layer order or move logcheck: owner decision"). The tool reproduces it with the same file and line. OPEN: owner decision (move `logcheck.ts` or amend the layer order). Not changed here.

### Other facts checked (generated graph v2)

- status `complete`; unreadable 0; parse errors 0; parse warnings 0; outside-workspace 0.
- Files scanned: 262 (`src` 255, `bin` 4, `scripts` 3). Workspace import sites: 227. The grep cross-check `from ['"]@quietvote/` over `packages/*/src` gives 226, plus 1 in `packages/verifier/scripts/board-canaries.ts:4` (a type import of protocol, now scanned).
- Built-in import sites: 139.
- Undeclared edges 0; declared-but-unused 0; unknown workspace names 0.
- Non-literal dynamic import: 1, `packages/web/src/build/precompile.ts:18` (build tooling).
- Layer edges present: board>crypto, protocol>crypto, protocol>board (violation), server>{board,crypto,protocol}, trustee>{board,crypto,protocol}, verifier>{board,crypto,protocol}, web>{board,crypto,protocol}, cli>{board,crypto,protocol,verifier}.

## 4. Observations that are not rules

- Doc/code mismatch, D5: docs/08 line 208 says the verifier imports only "the `verify` entry points (`@quietvote/protocol/verify`, ...)". No `@quietvote/*/subpath` import exists in the scanned areas (deep count 0). The verifier imports package roots (`packages/verifier/src/bundle.ts:2-4`, `verify.ts:4-10`). No `exports` map in `packages/protocol` or `packages/board` exposes such subpaths. Owner to reconcile spec and code.
- D4 literal conflict, node:fs: docs/08:207 forbids `node:fs` outside server. The rule D4 above omits node:fs on purpose. `verifier` (`packages/verifier/src/canary.ts:4`, `packages/verifier/src/main.ts:4`), `cli` and `trustee` read files by design. PR #71's script records the same conflict (header note on D4). Left open.
- D8 not found: docs/08 line 211 requires `SecretScalar` / `SeedBytes` types in crypto that are not serialisable. A grep of `packages/crypto/src` for `SecretScalar|SeedBytes|toJSON` returned no match. [UNVERIFIED beyond that grep.]
- Declared versus used: `web` declares `protocol` and `board` and uses both; no declared-but-unused edge.
- Existing PR #71 mechanism: `scripts/check-deps.mjs` (layer table, D1-D7 classes, known-deviation ratchet). Not run here (read-only copy; heavy). [UNVERIFIED: its current pass/fail result.] This tool is an independent cross-check and does not replace it.

## 5. Evidence

Evidence directory: `/tmp/claude-0/s/533104602673/scratchpad/evidence/B9-COMPARTMENTS/`.
- Red, first set: `red.txt` (module missing). Red for path exclusion: `red2.txt`. Red for the review-round set: `redcheck/out.txt` (run against the previous implementation: 12 failing of 26; item 9b passes there because that version had no clause bound) and `review-red2.txt` (9b fails against the intermediate 512-char bound).
- Green, review round: `review-green3.txt` (26/26, exit 0).
- Graph hashes: `graph-run2.json` (sha256 `f5a338e3...b22d4`, equal to `docs/architecture/dependency-graph.json`). The v1 graph was `54012dad...b58b`.

## 6. Owner-gated, open, or deliberately not done

- OPEN (owner): D-97 layer order vs `logcheck.ts` placement. Not decided here.
- OPEN (owner): whether test/e2e/bench files join the rules (currently out of scope and disclosed).
- OPEN (owner): D4 node:fs and the D5 subpath wording (section 4).
- Not done, deliberately: a raw-text-versus-masked import count check. It would fail PR #71 on 10 files (`server/src/controldb.ts`, `server/src/ext-routes.ts`, `server/src/imports.ts`, `trustee/src/cli.ts`, `web/src/build/precompile.ts`, `web/src/build/site.ts`, `web/src/i18n/extract.ts`, `web/src/ui/app.ts`, `web/src/ui/organizer-key.ts`, `web/src/util/pinned-preload.ts`), where the raw count includes imports that are only quoted in comments or strings. Unterminated constructs at end of file are used instead.
- Not covered: Rust crates (npm workspace only). No Cargo path-dependency check exists yet.
- Licence: not selected; no `license` field added.
