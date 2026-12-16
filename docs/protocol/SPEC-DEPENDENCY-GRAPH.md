# Specification dependency graph (B1-SPEC-RECONCILE)

Status: **analysis aid, not normative.** Generated from the "Specification map" tables of two index files. No spec status is changed by this document.

Generator: `protocol/tools/spec-graph.mjs` (plain Node 22, no dependencies). Reproduce:

```
node protocol/tools/spec-graph.mjs                 # JSON: summary, cycles, missing nodes, comparison
node protocol/tools/spec-graph.mjs --mermaid main  # Mermaid, main tree
node protocol/tools/spec-graph.mjs --mermaid pr71  # Mermaid, PR #71 tree
```

Sources:

- **main**: `docs/SPEC-INDEX.md` on `origin/main` (0bce3a6) / this branch.
- **PR #71**: `docs/SPEC-INDEX.md` at commit `891092bf3f4d3443f6e97ef4cdfe022d3211876c` (`git show`).
- Roadmap (PR #96, `docs/future/CRYPTOGRAPHIC-ROADMAP.md`) has no "Depends on" table and is not a graph node; see RECONCILIATION-REPORT section (f).

Conventions: a `—` dependency means none. `All` is a wildcard; it is **not** expanded into edges and is excluded from cycle detection (it would otherwise create spurious cycles between QV-15, QV-22 and QV-24). Ranges such as `QV-03–QV-09` are expanded. An edge `A --> B` means "A depends on B".

## Summary

| Tree | Nodes | Edges | Wildcard (All) nodes | Missing-node refs | Unparsed tokens | Cycles |
|---|---|---|---|---|---|---|
| main | 20 | 75 | 1 (QV-15) | 0 | 0 | 1 |
| PR #71 | 36 | 65 | 3 (QV-22, QV-24, QV-15) | 0 | 0 | 0 |

### Cycle finding (main tree)

Strongly connected component: **QV-05, QV-06, QV-08, QV-09, QV-16**

Path evidence: QV-16 depends on QV-03–QV-09 (which includes QV-05, QV-06, QV-08, QV-09), while QV-05 depends on QV-16, QV-08 depends on QV-16, QV-09 depends on QV-03–QV-08 (includes QV-08), and QV-06 depends on QV-05. Citations: `docs/SPEC-INDEX.md:23` (QV-05 row), `:24` (QV-06), `:26` (QV-08), `:27` (QV-09), `:34` (QV-16).

PR #71 tree: no cycles and no missing nodes (wildcard `All` edges excluded from cycle detection).

## Mermaid: main tree

Cycle members are shaded red.

```mermaid
graph LR
  %% main: edges from "Depends on" (wildcard "All" omitted)
  QV_00["QV-00"]
  QV_01["QV-01"]
  QV_02["QV-02"]
  QV_03["QV-03"]
  QV_04["QV-04"]
  QV_05["QV-05"]
  QV_06["QV-06"]
  QV_07["QV-07"]
  QV_08["QV-08"]
  QV_09["QV-09"]
  QV_10["QV-10"]
  QV_11["QV-11"]
  QV_12["QV-12"]
  QV_13["QV-13"]
  QV_14["QV-14"]
  QV_15["QV-15"]
  QV_16["QV-16"]
  QV_17["QV-17"]
  QV_18["QV-18"]
  QV_19["QV-19"]
  QV_01 --> QV_00
  QV_02 --> QV_00
  QV_02 --> QV_01
  QV_03 --> QV_02
  QV_04 --> QV_03
  QV_05 --> QV_03
  QV_05 --> QV_04
  QV_05 --> QV_07
  QV_05 --> QV_16
  QV_06 --> QV_04
  QV_06 --> QV_05
  QV_06 --> QV_07
  QV_07 --> QV_00
  QV_08 --> QV_01
  QV_08 --> QV_02
  QV_08 --> QV_03
  QV_08 --> QV_04
  QV_08 --> QV_05
  QV_08 --> QV_06
  QV_08 --> QV_07
  QV_08 --> QV_16
  QV_09 --> QV_03
  QV_09 --> QV_04
  QV_09 --> QV_05
  QV_09 --> QV_06
  QV_09 --> QV_07
  QV_09 --> QV_08
  QV_10 --> QV_02
  QV_10 --> QV_03
  QV_10 --> QV_04
  QV_10 --> QV_05
  QV_10 --> QV_06
  QV_11 --> QV_03
  QV_11 --> QV_04
  QV_11 --> QV_05
  QV_11 --> QV_06
  QV_11 --> QV_07
  QV_11 --> QV_08
  QV_11 --> QV_09
  QV_11 --> QV_16
  QV_12 --> QV_08
  QV_12 --> QV_11
  QV_13 --> QV_10
  QV_14 --> QV_00
  QV_14 --> QV_08
  QV_14 --> QV_12
  QV_16 --> QV_03
  QV_16 --> QV_04
  QV_16 --> QV_05
  QV_16 --> QV_06
  QV_16 --> QV_07
  QV_16 --> QV_08
  QV_16 --> QV_09
  QV_17 --> QV_04
  QV_17 --> QV_05
  QV_17 --> QV_06
  QV_17 --> QV_07
  QV_17 --> QV_16
  QV_18 --> QV_03
  QV_18 --> QV_06
  QV_18 --> QV_07
  QV_18 --> QV_08
  QV_18 --> QV_09
  QV_18 --> QV_16
  QV_18 --> QV_17
  QV_19 --> QV_03
  QV_19 --> QV_04
  QV_19 --> QV_05
  QV_19 --> QV_06
  QV_19 --> QV_07
  QV_19 --> QV_08
  QV_19 --> QV_09
  QV_19 --> QV_16
  QV_19 --> QV_17
  QV_19 --> QV_18
  classDef cycle fill:#fde2e2,stroke:#b00020
  class QV_05,QV_06,QV_08,QV_09,QV_16 cycle
```

## Mermaid: PR #71 tree

```mermaid
graph LR
  %% pr71: edges from "Depends on" (wildcard "All" omitted)
  QV_00["QV-00"]
  QV_01["QV-01"]
  QV_02["QV-02"]
  QV_03["QV-03"]
  QV_04["QV-04"]
  QV_05["QV-05"]
  QV_06["QV-06"]
  QV_07["QV-07"]
  QV_08["QV-08"]
  QV_09["QV-09"]
  QV_10["QV-10"]
  QV_11["QV-11"]
  QV_12["QV-12"]
  QV_13["QV-13"]
  QV_14["QV-14"]
  QV_16["QV-16"]
  QV_17["QV-17"]
  QV_18["QV-18"]
  QV_19["QV-19"]
  QV_20["QV-20"]
  QV_21["QV-21"]
  QV_22["QV-22"]
  QV_23["QV-23"]
  QV_24["QV-24"]
  QV_25["QV-25"]
  QV_26["QV-26"]
  QV_27["QV-27"]
  QV_28["QV-28"]
  QV_29["QV-29"]
  QV_30["QV-30"]
  QV_31["QV-31"]
  QV_32["QV-32"]
  QV_33["QV-33"]
  QV_34["QV-34"]
  QV_35["QV-35"]
  QV_15["QV-15"]
  QV_01 --> QV_00
  QV_02 --> QV_00
  QV_02 --> QV_01
  QV_03 --> QV_02
  QV_04 --> QV_03
  QV_05 --> QV_03
  QV_05 --> QV_04
  QV_05 --> QV_07
  QV_06 --> QV_04
  QV_06 --> QV_05
  QV_06 --> QV_07
  QV_07 --> QV_00
  QV_08 --> QV_01
  QV_08 --> QV_02
  QV_08 --> QV_03
  QV_08 --> QV_04
  QV_08 --> QV_05
  QV_08 --> QV_06
  QV_08 --> QV_07
  QV_09 --> QV_03
  QV_09 --> QV_04
  QV_09 --> QV_05
  QV_09 --> QV_06
  QV_09 --> QV_07
  QV_09 --> QV_08
  QV_10 --> QV_02
  QV_10 --> QV_03
  QV_10 --> QV_04
  QV_10 --> QV_05
  QV_10 --> QV_06
  QV_11 --> QV_03
  QV_11 --> QV_04
  QV_11 --> QV_05
  QV_11 --> QV_06
  QV_11 --> QV_07
  QV_11 --> QV_08
  QV_11 --> QV_09
  QV_12 --> QV_08
  QV_12 --> QV_11
  QV_13 --> QV_10
  QV_14 --> QV_00
  QV_14 --> QV_08
  QV_14 --> QV_12
  QV_16 --> QV_04
  QV_16 --> QV_07
  QV_17 --> QV_16
  QV_18 --> QV_16
  QV_19 --> QV_08
  QV_19 --> QV_16
  QV_20 --> QV_16
  QV_23 --> QV_22
  QV_25 --> QV_14
  QV_26 --> QV_07
  QV_26 --> QV_08
  QV_27 --> QV_14
  QV_28 --> QV_09
  QV_29 --> QV_07
  QV_30 --> QV_08
  QV_31 --> QV_12
  QV_32 --> QV_18
  QV_33 --> QV_07
  QV_34 --> QV_16
  QV_35 --> QV_11
  QV_35 --> QV_16
  QV_35 --> QV_34
```

## Adjacency table: main tree

| ID | Document | Status | Depends on (expanded) |
|---|---|---|---|
| QV-00 | 00-project-charter.md | Draft | — |
| QV-01 | 01-capability-map.md | Framework | QV-00 |
| QV-02 | 02-product-requirements.md | Framework | QV-00, QV-01 |
| QV-03 | 03-governance-and-policy.md | Framework | QV-02 |
| QV-04 | 04-identity-eligibility.md | Framework | QV-03 |
| QV-05 | 05-ballot-protocol.md | Framework | QV-03, QV-04, QV-07, QV-16 |
| QV-06 | 06-privacy-data-lifecycle.md | Framework | QV-04, QV-05, QV-07 |
| QV-07 | 07-threat-model-security.md | Framework | QV-00 |
| QV-08 | 08-architecture-deployment.md | Framework | QV-01, QV-02, QV-03, QV-04, QV-05, QV-06, QV-07, QV-16 |
| QV-09 | 09-api-data-contracts.md | Framework | QV-03, QV-04, QV-05, QV-06, QV-07, QV-08 |
| QV-10 | 10-user-experience.md | Framework | QV-02, QV-03, QV-04, QV-05, QV-06 |
| QV-11 | 11-testing-assurance.md | Framework | QV-03, QV-04, QV-05, QV-06, QV-07, QV-08, QV-09, QV-16 |
| QV-12 | 12-operations-administration.md | Framework | QV-08, QV-11 |
| QV-13 | 13-accessibility-localization.md | Framework | QV-10 |
| QV-14 | 14-business-sustainability.md | Framework | QV-00, QV-08, QV-12 |
| QV-15 | decision-log.md | Active | All (wildcard, not expanded) |
| QV-16 | 15-cryptography-and-technical-design.md | Draft | QV-03, QV-04, QV-05, QV-06, QV-07, QV-08, QV-09 |
| QV-17 | 17-portable-membership-credentials.md | Draft | QV-04, QV-05, QV-06, QV-07, QV-16 |
| QV-18 | 18-federated-governance.md | Draft | QV-03, QV-06, QV-07, QV-08, QV-09, QV-16, QV-17 |
| QV-19 | 19-delegation-exit-fork.md | Draft | QV-03, QV-04, QV-05, QV-06, QV-07, QV-08, QV-09, QV-16, QV-17, QV-18 |

## Adjacency table: PR #71 tree

| ID | Document | Status | Depends on (expanded) |
|---|---|---|---|
| QV-00 | 00-project-charter.md | Draft | — |
| QV-01 | 01-capability-map.md | Draft | QV-00 |
| QV-02 | 02-product-requirements.md | Draft | QV-00, QV-01 |
| QV-03 | 03-governance-and-policy.md | Draft | QV-02 |
| QV-04 | 04-identity-eligibility.md | Draft | QV-03 |
| QV-05 | 05-ballot-protocol.md | Draft | QV-03, QV-04, QV-07 |
| QV-06 | 06-privacy-data-lifecycle.md | Draft | QV-04, QV-05, QV-07 |
| QV-07 | 07-threat-model-security.md | Draft | QV-00 |
| QV-08 | 08-architecture-deployment.md | Draft | QV-01, QV-02, QV-03, QV-04, QV-05, QV-06, QV-07 |
| QV-09 | 09-api-data-contracts.md | Draft | QV-03, QV-04, QV-05, QV-06, QV-07, QV-08 |
| QV-10 | 10-user-experience.md | Draft | QV-02, QV-03, QV-04, QV-05, QV-06 |
| QV-11 | 11-testing-assurance.md | Draft | QV-03, QV-04, QV-05, QV-06, QV-07, QV-08, QV-09 |
| QV-12 | 12-operations-administration.md | Draft | QV-08, QV-11 |
| QV-13 | 13-accessibility-localization.md | Draft | QV-10 |
| QV-14 | 14-business-sustainability.md | Draft | QV-00, QV-08, QV-12 |
| QV-16 | 16-crypto-protocol.md | Draft | QV-04, QV-07 |
| QV-17 | 17-key-ceremony-trustees.md | Draft | QV-16 |
| QV-18 | 18-bulletin-board-transparency.md | Draft | QV-16 |
| QV-19 | 19-client-supply-chain.md | Draft | QV-08, QV-16 |
| QV-20 | 20-voting-methods.md | Draft | QV-16 |
| QV-21 | research/ | Active (Draft; `[UNVERIFIED]` items in VERIFICATION-TODO (`docs/plan/VERIFICATION-TODO.md` on main; not part of this tree)) | — |
| QV-22 | plan/ROADMAP.md | Draft | All (wildcard, not expanded) |
| QV-23 | plan/BACKLOG.md | Draft | QV-22 |
| QV-24 | 24-traceability-matrix.md | Draft | All (wildcard, not expanded) |
| QV-25 | 25-legal-compliance-licensing.md | Draft | QV-14 |
| QV-26 | 26-network-metadata-privacy.md | Draft | QV-07, QV-08 |
| QV-27 | 27-project-governance-release.md | Draft | QV-14 |
| QV-28 | 28-data-model-storage.md | Draft | QV-09 |
| QV-29 | 29-abuse-dos-prevention.md | Draft | QV-07 |
| QV-30 | 30-engineering-standards.md | Draft | QV-08 |
| QV-31 | 31-telemetry-observability.md | Draft | QV-12 |
| QV-32 | 32-federation-decentralization.md | Draft | QV-18 |
| QV-33 | 33-vulnerability-disclosure.md | Draft | QV-07 |
| QV-34 | 34-test-vectors-conformance.md | Draft | QV-16 |
| QV-35 | 35-second-verifier.md | Draft | QV-11, QV-16, QV-34 |
| QV-15 | decision-log.md | Active | All (wildcard, not expanded) |

## IDs that differ between the two sets

Shared IDs: 20 (QV-00 to QV-19). Only in PR #71: QV-20, QV-21, QV-22, QV-23, QV-24, QV-25, QV-26, QV-27, QV-28, QV-29, QV-30, QV-31, QV-32, QV-33, QV-34, QV-35. Only in main: none.

Same ID, different document (ID collision):

| ID | main document | PR #71 document |
|---|---|---|
| QV-16 | 15-cryptography-and-technical-design.md | 16-crypto-protocol.md |
| QV-17 | 17-portable-membership-credentials.md | 17-key-ceremony-trustees.md |
| QV-18 | 18-federated-governance.md | 18-bulletin-board-transparency.md |
| QV-19 | 19-delegation-exit-fork.md | 19-client-supply-chain.md |

The retained drafts `17-portable-membership-credentials.md`, `18-federated-governance.md` and `19-delegation-exit-fork.md` are byte-identical in both trees, but PR #71 indexes its own QV-17/18/19 to different files. PR #71 `docs/SPEC-INDEX.md` (lines 7–8 and the "Retained pre-renumbering drafts" section) says those drafts are non-authoritative. `15-cryptography-and-technical-design.md` differs in two lines: PR #71 line 34 says "use a reviewed scheme and libraries with published third-party audit reports" (main: "audited libraries"), and PR #71 line 46 carries an HTML comment `<!-- claims-lint-ignore -->` that main does not have.

Dependency differences for shared IDs (main → PR #71):

| ID | Only in main | Only in PR #71 |
|---|---|---|
| QV-05 | QV-16 | — |
| QV-08 | QV-16 | — |
| QV-11 | QV-16 | — |
| QV-16 | QV-03, QV-05, QV-06, QV-08, QV-09 | — |
| QV-17 | QV-04, QV-05, QV-06, QV-07 | — |
| QV-18 | QV-03, QV-06, QV-07, QV-08, QV-09, QV-17 | — |
| QV-19 | QV-03, QV-04, QV-05, QV-06, QV-07, QV-09, QV-17, QV-18 | — |

## Reproduction

```
node --test protocol/tools/spec-graph.test.mjs
node protocol/tools/spec-graph.mjs --strict   # JSON; exit 1 if any cycle or missing node (PR #71 read from git object 891092bf3f4d3443f6e97ef4cdfe022d3211876c)
```
