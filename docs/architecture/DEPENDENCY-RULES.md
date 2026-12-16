# Dependency-direction rules (B9-COMPARTMENTS)

Status: experimental, not for real elections. Licence unresolved (no licence field added here).
Subject tree: PR #71 head `891092bf3f4d3443f6e97ef4cdfe022d3211876c` (read-only copy, never edited).
Machine-readable rules: `docs/architecture/dependency-rules.json`. Generated graph: `docs/architecture/dependency-graph.json`.
Tool: `protocol/tools/dep-graph.mjs`, tests: `protocol/tools/dep-graph.test.mjs`.

## 1. Run

```
node --test protocol/tools/dep-graph.test.mjs
node protocol/tools/dep-graph.mjs --root <PR71 checkout> --rules docs/architecture/dependency-rules.json --out docs/architecture/dependency-graph.json
```

Exit codes: 0 = no rule violated, 1 = at least one violation (the JSON is still written), 2 = usage or rules-file error.
Output is repo-relative, sorted, has no timestamps and no absolute paths. Two runs from different cwd gave the same sha256
`54012dad92d974e7a0185bb18dd10c1df657ad7b00fcfb3e347926ab8378b58b` (see section 5).

## 2. Scope and limits of the scanner

- Scanned: `packages/*/package.json` (`dependencies`, `devDependencies`, `peerDependencies`, `optionalDependencies` entries named `@quietvote/*`) and `packages/*/src/**` source files (`.ts .tsx .mts .cts .js .jsx .mjs .cjs`).
- Not scanned: `packages/*/bin`, `packages/*/test`, `packages/*/bench`, `packages/*/scripts`. Test files are a real gap for "cannot silently depend": 49 lines in `packages/*/test` import `../../(web|cli|server)/...` (grep count, `grep -rnE "from '\.\./\.\./(web|cli|server)/" packages/*/test`); more import `protocol`/`board` test helpers. Examples: `packages/server/test/registration.test.ts:7-9` imports `web/src`; `packages/web/test/helpers/witnessed-board.ts:4-5` imports `protocol/test/helpers`. These are NOT in the rules (scope decision, see section 6).
- Recognised: static `import`, `import type`, `export ... from`, side-effect `import '...'`, `import('literal')`, relative cross-package paths (`../../other/src/...`), `@quietvote/x/subpath` (flagged as deep).
- Comments and string/template/regex contents are masked before matching (`maskSource`); template `${}` expressions stay code.
- Non-literal `import(expr)` is listed in `dynamicUnresolved`, never silently dropped.
- Not recognised: CommonJS `require()`, third-party specifiers (not recorded), type information (a `typeof import()` in a type position without a `from` is not matched).
- Unreadable inputs (dangling symlinks, unreadable files, bad manifests) are listed in `unreadable` and do not stop the scan.

## 3. Rules and results against PR #71 head

Derived from docs/08 s5.1 D1-D5 (`docs/08-architecture-deployment.md:204-209`) and PR #71's approved exception
(`scripts/check-deps.mjs` `APPROVED_EXCEPTIONS`, ref D-85 / QV-ADR-027, `docs/decision-log.md:334`).

| Id | Type | Rule (short) | Status | Sites |
|---|---|---|---|---|
| L1 | layer | D1: strictly downward crypto < protocol < board < {server,web,cli,trustee,verifier}; exception cli->verifier | CURRENTLY-VIOLATED | 2 |
| P1 | forbid-edge | crypto, protocol, board never import server, web, cli, trustee, verifier | CURRENTLY-HOLDS | 0 |
| P2 | allow-only | crypto has no workspace dependency | CURRENTLY-HOLDS | 0 |
| P3 | forbid-edge | server is a leaf (nothing imports server) | CURRENTLY-HOLDS | 0 |
| V1 | allow-only | verifier imports only board, crypto, protocol (D5) | CURRENTLY-HOLDS | 0 |
| V2 | forbid-edge | verifier never imports server, web, cli, trustee (D5) | CURRENTLY-HOLDS | 0 |
| D2-D3 | forbid-import | crypto, protocol, board use no `node:` built-ins | CURRENTLY-HOLDS | 0 |
| D4 | forbid-import | only server may import node:sqlite, node:http, node:https | CURRENTLY-HOLDS | 0 |
| D4-WEB | forbid-import | web avoids `node:` outside build tooling (`packages/web/src/build/`, i18n extract/lint) | CURRENTLY-HOLDS | 0 |

Totals: 8 of 9 rules hold, 1 violated, 2 violating sites (1 actual import, 1 declared dependency).

### Violations (findings, not task failures)

| Rule | Basis | Site | Edge | Note |
|---|---|---|---|---|
| L1 | actual | `packages/protocol/src/logcheck.ts:7` | protocol -> board | multi-line `import {` starting at line 7; imports `MerkleTree`, `checkpoint` primitives from board |
| L1 | declared | `packages/protocol/package.json:18` | protocol -> board | `"@quietvote/board": "*"` in `dependencies` |

This is the same edge PR #71's own script records as known deviation D-97 (`scripts/deps-known-deviations.json`,
rules D1-EDGE and D1-DECLARED, "Amend the layer order or move logcheck: owner decision"). The independent tool reproduces it
with the same file and line. It is OPEN: owner decision (move `logcheck.ts` or amend the layer order). Not changed here.

### Other facts checked

- Undeclared edges: 0. Declared but unused (in `src`): 0. Unknown `@quietvote/*` names: 0.
- Unreadable files: 0. Non-literal dynamic import: 1, `packages/web/src/build/precompile.ts:18` (template-string specifier, build tooling).
- Cross-check: `grep -rhoE "from ['\"]@quietvote/[^'\"]+['\"]" packages/*/src` gives 226 hits; the tool reports 226 workspace import sites.
- Layer edges actually present: board>crypto, protocol>crypto, protocol>board (violation), server>{board,crypto,protocol}, trustee>{board,crypto,protocol}, verifier>{board,crypto,protocol}, web>{board,crypto,protocol}, cli>{board,crypto,protocol,verifier}.

## 4. Observations that are not rules

- Doc/code mismatch, D5: docs/08 line 208 says the verifier imports "only the `verify` entry points (`@quietvote/protocol/verify`, ...)". No `@quietvote/*/subpath` import exists in `packages/*/src` (deep count 0). The verifier imports package roots (`packages/verifier/src/bundle.ts:2-4`, `verify.ts:4-10`). The subpath entry points named in D5 do not exist in any `exports` map (`packages/protocol/package.json`, `packages/board/package.json`). Owner to reconcile the spec and the code.
- D4 literal conflict: D4 forbids `node:fs` outside server (`docs/08:207`), but `verifier` (`packages/verifier/src/canary.ts:4`, `packages/verifier/src/main.ts:4`) and `cli` read files by design. PR #71's script says the same (header note on D4). Not a rule here; OPEN.
- D8 not found: docs/08 line 211 requires `SecretScalar` / `SeedBytes` types in crypto that are not serialisable (no `toJSON`). A grep of `packages/crypto/src` for `SecretScalar|SeedBytes|toJSON` returned no match. [UNVERIFIED that no other crypto location defines them; grep covered `packages/crypto/src` only.]
- Declared versus used: `web` declares `protocol` and `board` and uses both; no declared-but-unused edge.
- Existing PR #71 mechanism: `scripts/check-deps.mjs` (layer table, D1-D7 classes, known-deviation ratchet). Not run here (heavy, and read-only copy). [UNVERIFIED: its current pass/fail result.] This tool is an independent cross-check and does not replace it.

## 5. Evidence

- Red: `/tmp/claude-0/s/533104602673/scratchpad/evidence/B9-COMPARTMENTS/red.txt` (module missing, ERR_MODULE_NOT_FOUND).
- Red for path exclusion: `.../red2.txt` (1 fail, 11 pass).
- Green (12/12, flock-wrapped, exit 0): `.../green3.txt`.
- Graph hash, two runs from different cwd: `.../graph-run1.sha256` and `.../graph-run2.sha256` (both `54012dad...b58b`).
- Analysis run before commit: `.../analysis.json`.

## 6. Owner-gated or out of scope

- OPEN (owner): D-97 layer order vs `logcheck.ts` placement.
- OPEN (owner): whether test-file cross-package imports should be covered by a rule (currently out of scope).
- OPEN (owner): Rust crates are not covered by this tool (npm workspace only); a Cargo path-dependency check is not implemented.
- Licence: not selected; no `license` field added. (Note: `test-vectors/README.md:3` names CC0-1.0 for the vectors; not adopted here.)
