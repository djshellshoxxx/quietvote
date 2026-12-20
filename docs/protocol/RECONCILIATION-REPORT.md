# Specification reconciliation report (B1-SPEC-RECONCILE)

Status: **analysis, not normative.** Nothing here promotes a proposal to normative, changes a spec status, or edits an existing file. Section (g) is a *proposed patch list* for owner review.

## Scope and conventions

Three spec sets were compared:

- **main**: `docs/` on `origin/main` (0bce3a6), cited as `main:docs/…`.
- **PR #71**: `docs/` at commit `891092bf3f4d3443f6e97ef4cdfe022d3211876c` (read-only copy `<session-scratch>/wt/pr71-ro/docs`), cited as `pr71:docs/…`.
- **PR #96 roadmap**: `docs/future/CRYPTOGRAPHIC-ROADMAP.md` on `origin/docs/owner-crypto-direction-20261210` (QV-CRYPTO-01, QV-F01–F08, M1–M6). Status "proposed future", not normative. Saved copy: `<session-scratch>/evidence/B1-SPEC-RECONCILE/roadmap.md`.

Short forms: `DL` = `pr71:docs/decision-log.md`; `DL-main` = `main:docs/decision-log.md`. Every `file:line` below was re-read against the named tree.

Authority claims: `pr71:docs/SPEC-INDEX.md:66` is a self-declared order (QV-16 and the reconciliation ADRs QV-ADR-014–024 outrank other specs; QV-18 on log mechanics; baseline ADR-001–013 binding unless amended). PR #71 is not merged, so that order binds nothing yet. The "Newer or authoritative" column records what the text claims and does not decide any conflict; owner decisions are in `OWNER-QUESTIONS.md`. Later owner-accepted ADRs (QV-ADR-025–029, dated 2026-10-30 to 2026-11-18) are listed in (d). The main tree has no such order. `DL-main:23` says no architecture, protocol, licence or method is approved.

Severity: **High** = could make a privacy, security, eligibility, licence or state-machine claim ambiguous or wrong. **Medium** = values or wording that an implementer or test could resolve differently. **Low** = stale or cosmetic.

Reproduce:

```
node --test protocol/tools/spec-graph.test.mjs protocol/tools/normative-lint.test.mjs
node protocol/tools/spec-graph.mjs          # dependency graph JSON, cycle and missing-node check
node protocol/tools/normative-lint.mjs      # RFC 2119 and REQ-ID JSON
```

Evidence in `<session-scratch>/evidence/B1-SPEC-RECONCILE/`: `spec-graph.json` (sha256 b1a5de3547ec2f9878f3163a45ff59a225b23609f4200ee8479a270b9287dfdf for the default output of the tool as integrated; the first run, sha256 db25701819a26ba824cf2ffbdc18944542299c383b0276eba37a2df96047b5ed, differs only in the `sources.main` string, because the tool then read main from the working tree and now reads it from the pinned git object), `normative-lint.json` (sha256 444c7d3c38e0bed9d1a52f70bb403bab4ba10dfee433a1f0871cc4c0ddc61d4a), `roadmap.md`.

---

## Headline findings

1. **The main index's dependency graph has a cycle.** QV-05, QV-06, QV-08, QV-09 and QV-16 depend on each other (`main:docs/SPEC-INDEX.md:23,24,26,27,34`). PR #71 has no cycle (wildcard `All` edges excluded). No valid completion order can be derived from the main index.
2. **Four QV IDs name different documents in the two trees** (QV-16 to QV-19; section a, C-01 to C-04). Main reuses QV-17/18/19 for its retained drafts, while PR #71 uses them for other specs. 19 requirement IDs (QV-17-REQ-001–003, QV-18-REQ-001–006, QV-19-REQ-001–010) carry different text in the two trees.
3. **Eligibility model conflict.** Main describes a registrar-confirmed roster (`main:docs/15-cryptography-and-technical-design.md:20`, `main:docs/17-portable-membership-credentials.md:28`). PR #71 uses a signed key roll in Phase 1 and a registrar-free Phase 3 (`DL:62`, `pr71:docs/04-identity-eligibility.md:17`).
4. **Licence is unresolved and contradicted.** Main says no licence is selected (`main:README.md:91`). PR #71 records AGPL-3.0-or-later as provisional (`DL:80`). Owner-gated. No licence is assumed here.
5. **Election state names differ between the lifecycle and its data contracts.** `FINAL` and `RESOLVED` exist in the lifecycle (`pr71:docs/03-governance-and-policy.md:160,162`) but not in the API or storage enums (`pr71:docs/09-api-data-contracts.md:649`, `pr71:docs/28-data-model-storage.md:190`). Retention clocks key off `FINAL` (`pr71:docs/06-privacy-data-lifecycle.md:86`).
6. **RFC 2119 upper-case keywords are almost unused.** PR #71 has 2 `MUST`, 2 `SHOULD`, 1 `MAY`, 3 `SHALL` in upper case; main has none. Lower-case `shall` (954) and `must` (232) carry the requirements. The authoring brief asks for "shall/should" (`pr71:docs/AUTHORING-BRIEF.md:11`). Section (c) has the counts.
7. **Roadmap assumptions conflict with the drafts.** QV-F03 assumes private weights, but `pr71:docs/20-voting-methods.md:179` makes weights public. QV-F05 assumes lost-trustee recovery, but `DL:164` forbids trustee replacement in v1. QV-F02 says "anonymous", but `DL:109` and `DL:216` describe a linkable, nullifier-based Phase 3 candidate. Section (f) has the full map.

---

## (a) Contradictions

Each row cites two `file:line` locations. "Proposed resolution" is a proposal only.

| ID | Claim A | Claim B | Severity | Newer or authoritative | Proposed resolution (proposal only) |
|---|---|---|---|---|---|
| C-01 | QV-16 = `15-cryptography-and-technical-design.md`, "Candidate protocol flow", Draft: `main:docs/SPEC-INDEX.md:34` | QV-16 = `16-crypto-protocol.md`; `15` is non-authoritative: `pr71:docs/SPEC-INDEX.md:39`, `:7–8` | High | Self-declared, not merged (`pr71:docs/SPEC-INDEX.md:66`); no owner decision | Main index: mark `15-…` superseded for QV-16 and point QV-16 at the PR #71 file when the trees merge. |
| C-02 | QV-17 = `17-portable-membership-credentials.md`, depends QV-04–QV-07, QV-16: `main:docs/SPEC-INDEX.md:35` | QV-17 = `17-key-ceremony-trustees.md`, depends QV-16: `pr71:docs/SPEC-INDEX.md:40` | High | PR #71 numbering. PR #71's note on "Retained pre-renumbering drafts" says the old QV IDs are not active. Main has no such note. | Renumber the retained drafts to a non-QV label, or move them to `IDEAS.md`. Do not cite the old QV-17 IDs. |
| C-03 | QV-18 = `18-federated-governance.md`: `main:docs/SPEC-INDEX.md:36` | QV-18 = `18-bulletin-board-transparency.md`: `pr71:docs/SPEC-INDEX.md:41` | High | Self-declared, not merged (log mechanics, `pr71:docs/SPEC-INDEX.md:66`) | As C-02. |
| C-04 | QV-19 = `19-delegation-exit-fork.md`: `main:docs/SPEC-INDEX.md:37` | QV-19 = `19-client-supply-chain.md`: `pr71:docs/SPEC-INDEX.md:42` | High | PR #71 numbering (self-declared, not merged) | As C-02. |
| C-05 | QV-16 depends on QV-03–QV-09 (includes QV-05, QV-06, QV-08, QV-09): `main:docs/SPEC-INDEX.md:34` | QV-05 depends on QV-16: `main:docs/SPEC-INDEX.md:23`. Same cycle: QV-06 `:24`, QV-08 `:26` ("QV-01–QV-07, QV-16"), QV-09 `:27` | High | PR #71 QV-16 depends on QV-04, QV-07 only: `pr71:docs/SPEC-INDEX.md:39` | Change main QV-16's dependencies to QV-04, QV-07 (as PR #71), or list only its real inputs. Re-run `spec-graph.mjs --strict` until it exits 0. |
| C-06 | QV-05 depends on QV-03, QV-04, QV-07, QV-16: `main:docs/SPEC-INDEX.md:23` | QV-05 depends on QV-03, QV-04, QV-07: `pr71:docs/SPEC-INDEX.md:29` | Medium | PR #71 (follows from C-05) | Drop QV-16 from main QV-05 deps, or add it to PR #71 with a reason. |
| C-07 | Registrar "confirms the eligible set": `main:docs/15-cryptography-and-technical-design.md:20`; "an authorized group registrar confirms membership": `main:docs/17-portable-membership-credentials.md:28` | Phase 1 roll = list of voter Ed25519 keys committed in the signed manifest: `DL:62`. Phase 2 blind-signed tokens where the registrar cannot link token to ballot: `pr71:docs/04-identity-eligibility.md:16`. Phase 3 "registrar-free": `pr71:docs/04-identity-eligibility.md:17`. PR #71 is therefore not registrar-free overall | High | ADR-005 (`DL:61–62`, accepted provisional baseline); no owner decision | Owner chooses the eligibility model of record (OQ-07). Until then, the main drafts conflict with ADR-005's phases and should be labelled as such. |
| C-08 | "No license has been selected … this repository does not grant reuse permissions": `main:README.md:91` | AGPL-3.0-or-later for all code; CC BY-SA 4.0 for docs: `DL:80` (QV-ADR-011, Accepted provisional) | High | None: owner decision outstanding (OQ-01) | Change no licence text until the owner decides. |
| C-09 | Receipt `mmd` = 60 s, "MMD 300 s" cited: `DL:111` (QV-ADR-P05-1) | `mmd` default 30 s: `pr71:docs/05-ballot-protocol.md:89`, `:318` ("30 s (conformed to QV-18)"). MMD = 30 s: `pr71:docs/07-threat-model-security.md:567` (QV-07-REQ-041). `checkpoint_deadline = sequenced_at + 30 s`: `pr71:docs/18-bulletin-board-transparency.md:338` | Medium | The specs (05, 07, 18) agree on 30 s; the DL row is stale | Correct `DL:111` to 30 s. Also `pr71:docs/24-traceability-matrix.md:310` says "STH > 300 s": change to 30 s. |
| C-10 | Phase 3 "Semaphore-style" (Groth16 SNARK as candidate "3c"): `pr71:docs/04-identity-eligibility.md:220`; ADR-005 Phase 3 "(Semaphore-style)": `DL:62` | P04-4: "linkable ring signature … SNARK route only if requirements fail": `DL:109`. P-R01-3: "not Semaphore/Groth16": `DL:216` | High (cryptographic suite; gated on independent review) | Unresolved. Both are proposals; P-R01-3 is later research but is "gated on a funded review" | Owner plus crypto review selects one construction (OQ-02). Until then, specs name candidates, not a construction. |
| C-11 | QV-16-REQ-025: randomness-reveal mode "is mandatory", priority **Should**: `pr71:docs/16-crypto-protocol.md:81` | ADR-020 "Amends P16-8 ('reveal mandatory')"; reveal not published by default, opt-in only: `DL:288` (item 3) | Medium | ADR-020 (amends the spec text) | Rewrite REQ-025 to match ADR-020 and fix the priority label. |
| C-12 | "A test ballot is published, including what it contained": `pr71:docs/10-user-experience.md:373` (`qv.audit.public`; the text states no opt-in condition) | Reveal not published by default; publication is opt-in with a warning: `DL:288` (item 3) | Medium | ADR-020 | Confirm `qv.audit.public` appears only after opt-in (OQ-03), or reword it. |
| C-13 | Bytes are base64url (`b64u`): `pr71:docs/09-api-data-contracts.md:94` | Pinned roll uses `<public key hex>`: `pr71:docs/09-api-data-contracts.md:252`; "lowercase hex characters encoding a strict Ed25519 public key": `pr71:docs/09-api-data-contracts.md:284`. QV-16 artifacts use JCS (`pr71:docs/16-crypto-protocol.md:203`); P09-4 "never re-serialized JSON" (`DL:130`) | Medium | QV-ADR-019 (layering, accepted provisional), but `docs/09` still mixes encodings | Use one encoding per field in `docs/09` and state the layering rule once. |
| C-14 | Lifecycle has `FINAL` and `RESOLVED`; `FINAL` anchors retention: `pr71:docs/03-governance-and-policy.md:160,162,164,184`; retention clock: `pr71:docs/06-privacy-data-lifecycle.md:86` | Enums have neither: `pr71:docs/09-api-data-contracts.md:649` (phase enum); `pr71:docs/28-data-model-storage.md:190` (state CHECK). The conformance note at `pr71:docs/03-governance-and-policy.md:170` maps only PUBLISHED→TALLIED, FAILED→ABORTED, SCHEDULED→READY, HALTED→PAUSED, ANNULLED→INVALIDATED | High | Neither is newer. `FINAL` and `RESOLVED` are unmapped. | One canonical state enum and transition table in `docs/03`. Add `FINAL` and `RESOLVED` (or an explicit mapping) to the `docs/09` and `docs/28` enums. |
| C-15 | Bucket key = `HMAC(daily_key, IP)`: `pr71:docs/06-privacy-data-lifecycle.md:60` | Bucket key = `HMAC-SHA-256(k_epoch, ip_prefix)`, IPv4 /24 or IPv6 /56, rotated every 24 h: `pr71:docs/29-abuse-dos-prevention.md:104` | Medium | `docs/29` §6.2 is the detailed definition | Change `docs/06` D23 to the prefix form and rotation rule. |
| C-16 | Node 22 is the server runtime: `pr71:docs/12-operations-administration.md:33`; CLI "Node 22": `pr71:docs/24-traceability-matrix.md:105` | Run on Node 22 and 24, CI on both: `DL:246` (QV-ADR-014, accepted provisional). This is a real mismatch between the operations/RTM wording and the ADR | Low | QV-ADR-014 | Align `docs/12:33` and `docs/24:105` to "22 (≥22.16) or 24 LTS". |
| C-17 | `min_counted_ballots` is a "proposed addition" to QV-03: `pr71:docs/06-privacy-data-lifecycle.md:116` | Already in the QV-03 rule schema: `pr71:docs/03-governance-and-policy.md:92` | Low | `docs/03` (applied) | Drop "proposed" from `docs/06:116`. |
| C-18 | Decision-log row P-R02-3 (`DL:223`) is still a proposal; its conflicts column names the browser trustee client as the conflict | QV-17 forbids browser-held trustee secrets: `pr71:docs/17-key-ceremony-trustees.md:350` | Low (stale status row, not a spec contradiction) | QV-ADR-024 and `docs/17` | Mark the P-R02-3 row as applied. |
| C-19 | Bucket behaviour when `logging.ip=off` or on onion deployments: all unauthenticated callers share one bucket: `pr71:docs/09-api-data-contracts.md:183` | Buckets are HMAC of the IPv4 /24 or IPv6 /56 prefix with a 24 h key (`pr71:docs/29-abuse-dos-prevention.md:104–105`); "optional in-memory buckets only" (`pr71:docs/28-data-model-storage.md:79`). Code maps a missing address with no proxy id to one key `none` (`pr71:packages/server/src/ratelimit.ts:260–275`), so the code shares one bucket in that case; the docs do not say which case applies | Medium | None: owner decision outstanding (OQ-22; B3 record DR-QV09-bucket on branch `qv/b3-verifier-diff`, `docs/decisions/DR-QV09-bucket.md`) | Owner chooses the shared-bucket rule (OQ-22). Until then, change no rate-limit text. |

Notes on C-02 and C-07: `17-portable-…`, `18-federated-…` and `19-delegation-…` are byte-identical in both trees (`diff` shows no difference). Only `15-cryptography-…` differs, on two lines: PR #71 line 34 says "published third-party audit reports" (main: "audited libraries"), and PR #71 line 46 carries an HTML comment `<!-- claims-lint-ignore -->` that main lacks.

---

## (b) Undefined or inconsistently used terms

No glossary exists. Terms are defined where they first appear, if at all. Counts are from `grep -c` on the PR #71 tree unless stated.

| Term | Normative use | Definition status | Problem |
|---|---|---|---|
| FINAL | `pr71:docs/02-product-requirements.md:93` (QV-02-REQ-005); `pr71:docs/06-privacy-data-lifecycle.md:86,93–95` | Defined as a state at `pr71:docs/03-governance-and-policy.md:160–164` | Not in any enum (C-14). Retention depends on it. |
| witness, witness tier, witness policy | `pr71:docs/18-bulletin-board-transparency.md:85` (QV-18-REQ-020 `witness_policy`); `pr71:docs/07-threat-model-security.md:870–871` ("witness Tiers 0/1/2") | Role not defined. "Witness tiers" is named in `docs/07`; `grep -i tier` finds no tier definition in `docs/18` | Undefined role and tier scheme. |
| bucket | `pr71:docs/06-privacy-data-lifecycle.md:60`; `pr71:docs/08-architecture-deployment.md:340`; `pr71:docs/09-api-data-contracts.md:175–181`; `pr71:docs/28-data-model-storage.md:79`; `pr71:docs/29-abuse-dos-prevention.md:38,104` | Defined only at `pr71:docs/29-abuse-dos-prevention.md:104` (keyed by ip_prefix) | Four meanings: per-IP HMAC bucket (06), token bucket per tenant (08), per-key or per-endpoint bucket (09), network bucket (29). See C-15. |
| plurality | `pr71:docs/20-voting-methods.md:90` (limitation); roadmap QV-F01 | Suite v1 method name is `single-choice` (`pr71:docs/20-voting-methods.md:55`) | The roadmap names a method the spec does not. Decide whether plurality = single-choice. |
| PAUSED / HALTED / STALLED / INVALIDATED | `pr71:docs/03-governance-and-policy.md:140–170` (HALTED; STALLED and INVALIDATED only in the note at `:170`); `pr71:docs/09-api-data-contracts.md:649` (PAUSED, STALLED, INVALIDATED) | Note at `pr71:docs/03:170`: PAUSED = HALTED; INVALIDATED = ANNULLED | STALLED and INVALIDATED have no transition row (section e). |
| M1–M11 vs M1–M6 | `pr71:docs/01-capability-map.md:25` (module M4 bulletin-board); `DL:99` (QV-ADR-P01-1, modules M1–M11) | Roadmap milestones M1–M6 (PR #96) | Two `M` schemes. Rename one (for example `MS1–MS6` for milestones). |
| Phase 1 / 2 / 3 | Eligibility phases: `DL:62`; method "Phase 2" (weighted, ranked): `pr71:docs/20-voting-methods.md:19,176` | Eligibility phases defined in ADR-005 | One word, three numbering schemes (eligibility, method, roadmap). |
| spoiled / test ballot / audit / reveal | `pr71:docs/10-user-experience.md:95–96`; `pr71:docs/16-crypto-protocol.md:606,631`; `DL:288` | Partly defined in `pr71:docs/16` §5.13 | Terminology only (low); no behavioural conflict found. UX says "test ballot", protocol says "spoiled". Use one term and map the other. |
| receipt, signed receipt | `pr71:docs/02-product-requirements.md:134` (QV-02-REQ-042); `pr71:docs/05-ballot-protocol.md:89` | Shape given at `pr71:docs/05-ballot-protocol.md:89`; no definition | Acceptable if `docs/05` is named the definer. |
| nullifier | `pr71:docs/04-identity-eligibility.md:37,207` (research design); `main:docs/17-portable-membership-credentials.md`; roadmap QV-F02 | Research pattern only | Not a spec term. No `nullifier` hit in `packages/` (`git grep`). |
| STH (signed tree head) | `pr71:docs/01-capability-map.md:25` (expansion); used across PR #71 | Expanded once | Acceptable; name `docs/18` as the definer. |
| decryptable aggregate | `DL:292–296` (QV-ADR-021) | Not defined in a spec | Undefined. `pr71:docs/03-governance-and-policy.md:196` uses `FAILED(PRIVACY_MIN)`. |
| normative language | `pr71:docs/AUTHORING-BRIEF.md:11` ("shall/should") vs `pr71:docs/16-crypto-protocol.md:683,799` (`MUST` once, `SHOULD` twice in upper case) | No rule | See section (c). |
| L-0 … L-3 | `pr71:docs/11-testing-assurance.md:369`; `pr71:docs/11-testing-assurance.md:426` (QV-ADR-P11-1) | Defined in a table in `docs/11` | Acceptable. |
| QV-JSON, `E_*` codes, `QV-ERR-PY-*`, `FAILED(…)`, `W-SMALL-ROLL` | Several specs | Each family defined only in its own spec | Four code namespaces with no registry (section e). |

---

## (c) RFC 2119 keyword audit

Method: `protocol/tools/normative-lint.mjs` (rules in its header). Upper-case keywords are counted as RFC 2119 forms (`MUST NOT` counts as `MUST`). Lower-case `must`, `shall` and `should` are counted separately; RFC 2119 gives them no normative force. "Lines with keyword, no ID" counts table rows and list items that contain a keyword and no `QV-nn-REQ-nnn` on the line. Headings and plain prose are excluded.

### Totals

| Measure | main | PR #71 |
|---|---|---|
| upper-case MUST | 0 | 2 |
| upper-case SHOULD | 0 | 2 |
| upper-case MAY | 0 | 1 |
| upper-case SHALL | 0 | 3 |
| lower-case must | 27 | 232 |
| lower-case should | 17 | 48 |
| lower-case shall | 0 | 954 |
| distinct REQ IDs defined (table first cell) | 26 | 732 |
| REQ-ID rows | 26 | 751 |
| lines with keyword and no REQ ID (rows and list items) | 17 | 149 |

Duplicate definitions within PR #71 (`duplicateIdsWithinTree`): 19 IDs (QV-17: 3, QV-18: 6, QV-19: 10) are defined in two files of the same tree, namely the PR #71 specs and the retained drafts that PR #71 still carries (C-02 to C-04). Main has none.

ID collisions across trees (`idCollisionsAcrossTrees`): 26 IDs are defined in both trees. 19 of them carry different row text (true collisions). The other 7 are defined only in the retained drafts, which are identical in both trees.

Upper-case keyword locations (PR #71; main has none):

- `MUST`: `pr71:docs/16-crypto-protocol.md:683`, `pr71:docs/19-client-supply-chain.md:255`
- `SHOULD`: `pr71:docs/16-crypto-protocol.md:683`, `pr71:docs/16-crypto-protocol.md:799`
- `SHALL`: `pr71:docs/26-network-metadata-privacy.md:34`, `:56`, `:67`
- `MAY`: `pr71:docs/08-architecture-deployment.md:307`

### Per-spec counts

| Spec file | Tree | MUST | SHOULD | MAY | SHALL | must | should | shall | REQ IDs | Lines with keyword, no ID |
|---|---|---|---|---|---|---|---|---|---|---|
| 00-project-charter.md | main | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 0 | 0 |
| 00-project-charter.md | pr71 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 01-capability-map.md | main | 0 | 0 | 0 | 0 | 1 | 1 | 0 | 0 | 1 |
| 01-capability-map.md | pr71 | 0 | 0 | 0 | 0 | 2 | 0 | 9 | 7 | 0 |
| 02-product-requirements.md | main | 0 | 0 | 0 | 0 | 2 | 0 | 0 | 0 | 2 |
| 02-product-requirements.md | pr71 | 0 | 0 | 0 | 0 | 5 | 0 | 70 | 53 | 4 |
| 03-governance-and-policy.md | main | 0 | 0 | 0 | 0 | 0 | 2 | 0 | 0 | 0 |
| 03-governance-and-policy.md | pr71 | 0 | 0 | 0 | 0 | 8 | 0 | 20 | 15 | 6 |
| 04-identity-eligibility.md | main | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 04-identity-eligibility.md | pr71 | 0 | 0 | 0 | 0 | 3 | 0 | 30 | 19 | 2 |
| 05-ballot-protocol.md | main | 0 | 0 | 0 | 0 | 1 | 1 | 0 | 0 | 1 |
| 05-ballot-protocol.md | pr71 | 0 | 0 | 0 | 0 | 2 | 0 | 21 | 16 | 0 |
| 06-privacy-data-lifecycle.md | main | 0 | 0 | 0 | 0 | 1 | 0 | 0 | 0 | 1 |
| 06-privacy-data-lifecycle.md | pr71 | 0 | 0 | 0 | 0 | 2 | 0 | 21 | 17 | 1 |
| 07-threat-model-security.md | main | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 07-threat-model-security.md | pr71 | 0 | 0 | 0 | 0 | 19 | 12 | 128 | 76 | 6 |
| 08-architecture-deployment.md | main | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 08-architecture-deployment.md | pr71 | 0 | 0 | 1 | 0 | 8 | 0 | 48 | 35 | 6 |
| 09-api-data-contracts.md | main | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 09-api-data-contracts.md | pr71 | 0 | 0 | 0 | 0 | 11 | 0 | 28 | 20 | 4 |
| 10-user-experience.md | main | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 10-user-experience.md | pr71 | 0 | 0 | 0 | 0 | 10 | 0 | 34 | 27 | 10 |
| 11-testing-assurance.md | main | 0 | 0 | 0 | 0 | 1 | 0 | 0 | 0 | 1 |
| 11-testing-assurance.md | pr71 | 0 | 0 | 0 | 0 | 8 | 0 | 16 | 17 | 4 |
| 12-operations-administration.md | main | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 12-operations-administration.md | pr71 | 0 | 0 | 0 | 0 | 4 | 1 | 13 | 12 | 3 |
| 13-accessibility-localization.md | main | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 13-accessibility-localization.md | pr71 | 0 | 0 | 0 | 0 | 8 | 0 | 25 | 56 | 2 |
| 14-business-sustainability.md | main | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 14-business-sustainability.md | pr71 | 0 | 0 | 0 | 0 | 2 | 1 | 8 | 9 | 1 |
| 15-cryptography-and-technical-design.md | main | 0 | 0 | 0 | 0 | 13 | 7 | 0 | 0 | 10 |
| 15-cryptography-and-technical-design.md | pr71 | 0 | 0 | 0 | 0 | 13 | 7 | 0 | 0 | 10 |
| 16-crypto-protocol.md | pr71 | 1 | 2 | 0 | 0 | 16 | 3 | 77 | 25 | 18 |
| 17-key-ceremony-trustees.md | pr71 | 0 | 0 | 0 | 0 | 8 | 5 | 28 | 27 | 11 |
| 17-portable-membership-credentials.md | main | 0 | 0 | 0 | 0 | 1 | 3 | 0 | 8 | 0 |
| 17-portable-membership-credentials.md | pr71 | 0 | 0 | 0 | 0 | 1 | 3 | 0 | 8 | 0 |
| 18-bulletin-board-transparency.md | pr71 | 0 | 0 | 0 | 0 | 12 | 1 | 39 | 30 | 5 |
| 18-federated-governance.md | main | 0 | 0 | 0 | 0 | 4 | 0 | 0 | 8 | 0 |
| 18-federated-governance.md | pr71 | 0 | 0 | 0 | 0 | 4 | 0 | 0 | 8 | 0 |
| 19-client-supply-chain.md | pr71 | 1 | 0 | 0 | 0 | 7 | 2 | 49 | 38 | 7 |
| 19-delegation-exit-fork.md | main | 0 | 0 | 0 | 0 | 3 | 2 | 0 | 10 | 1 |
| 19-delegation-exit-fork.md | pr71 | 0 | 0 | 0 | 0 | 3 | 2 | 0 | 10 | 1 |
| 20-voting-methods.md | pr71 | 0 | 0 | 0 | 0 | 7 | 0 | 21 | 17 | 4 |
| 24-traceability-matrix.md | pr71 | 0 | 0 | 0 | 0 | 6 | 0 | 16 | 12 | 3 |
| 25-legal-compliance-licensing.md | pr71 | 0 | 0 | 0 | 0 | 6 | 2 | 11 | 9 | 4 |
| 26-network-metadata-privacy.md | pr71 | 0 | 0 | 0 | 3 | 8 | 1 | 15 | 15 | 9 |
| 27-project-governance-release.md | pr71 | 0 | 0 | 0 | 0 | 7 | 1 | 34 | 27 | 6 |
| 28-data-model-storage.md | pr71 | 0 | 0 | 0 | 0 | 5 | 2 | 28 | 21 | 3 |
| 29-abuse-dos-prevention.md | pr71 | 0 | 0 | 0 | 0 | 2 | 0 | 38 | 25 | 2 |
| 30-engineering-standards.md | pr71 | 0 | 0 | 0 | 0 | 7 | 0 | 44 | 34 | 7 |
| 31-telemetry-observability.md | pr71 | 0 | 0 | 0 | 0 | 1 | 0 | 12 | 12 | 0 |
| 32-federation-decentralization.md | pr71 | 0 | 0 | 0 | 0 | 1 | 1 | 11 | 8 | 0 |
| 33-vulnerability-disclosure.md | pr71 | 0 | 0 | 0 | 0 | 5 | 3 | 21 | 15 | 1 |
| 34-test-vectors-conformance.md | pr71 | 0 | 0 | 0 | 0 | 14 | 1 | 16 | 16 | 7 |
| 35-second-verifier.md | pr71 | 0 | 0 | 0 | 0 | 7 | 0 | 23 | 15 | 2 |

### Findings

- **Upper-case keywords are almost absent.** Only the eight occurrences above exist in PR #71 and none in main. Most requirement language is lower-case `shall`.
- **Lower-case `shall` carries the requirements.** `shall` appears 954 times in PR #71 specs, `must` 232 times (prose and requirement rows), `should` 48. Under RFC 2119 none is normative, so the normative status of most requirements rests on convention.
- **Requirements without IDs.** PR #71: 149 table rows or list items carry a keyword but no `QV-nn-REQ-nnn`. The largest are `pr71:docs/16-crypto-protocol.md` (18), `pr71:docs/17-key-ceremony-trustees.md` (11) and `pr71:docs/10-user-experience.md` (10). Main: 17, spread over `main:docs/01`, `02` (2), `05`, `06`, `11`, `15` (10) and `19`. These are candidates for review, not confirmed defects, because some are informational.
- **Main has few requirement IDs.** Main defines 26 `QV-nn-REQ-nnn` IDs, all in the retained drafts (`main:docs/17`: 8, `main:docs/18`: 8, `main:docs/19`: 10). Main `00`–`14` have no requirement IDs, so their "must" and "should" lines cannot be audited by ID.
- **Priority column vs keyword.** Rows carry a Must/Should/Could priority column, and the keyword text may disagree with it (C-11, `pr71:docs/16-crypto-protocol.md:81`).
- **Proposed rule.** Choose one convention: RFC 2119 upper-case for normative force, with a definition sentence, or lower-case `shall` with a documented convention. Do not mix them.

---

## (d) Provisional and proposed decisions still unaccepted

Source: `DL`. Counts come from the headings and the proposed table.

| Group | Count | Status as written | Notes |
|---|---|---|---|
| QV-ADR-000 | 1 | Accepted | Specification-first framework (`DL:27`). |
| QV-ADR-001–013 (baseline) | 13 | Accepted (provisional) | Binding "unless amended" (`pr71:docs/SPEC-INDEX.md:66`). ADR-011 (licence, `DL:79–80`) is provisional and disputed by C-08. |
| QV-ADR-014–024 (reconciliation) | 11 | Accepted (provisional) | Amend the baseline. No separate owner acceptance recorded. |
| QV-ADR-025, 027, 028, 029 | 4 | Accepted by project owner | Owner approval "is not independent cryptographic or security review" (QV-ADR-027 consequences). |
| QV-ADR-026 | 1 | Implemented on consolidation branch | Tooling and security review still required (`DL:326`). |
| Proposed table rows (`QV-ADR-P…`, incl. `P-R…`) | 142 | Proposed; "non-binding until the owner records review" (`DL:93`) | 21 rows name a reconciliation ADR in their conflicts column; 121 do not. |

High-impact proposals still unaccepted (verify before implementing):

| Row | Decision | Why it matters | Location |
|---|---|---|---|
| P04-4 / P-R01-3 | Phase 3 construction: linkable ring signature vs ristretto255 one-out-of-many | Crypto suite; C-10 | `DL:109`, `DL:216` |
| P16-8 (amended by ADR-020) | Spoil reveal: mandatory vs opt-in | C-11 | `DL:160`, `DL:288` |
| P17-2 | No trustee replacement after `election_open` | Roadmap QV-F05 needs it reopened (f) | `DL:164` |
| P07-1 / ADR-022 | Control entries; PAUSED / INVALIDATED / STALLED | No transition rows (e-1) | `DL:118`, `DL:298` |
| P20-2 | Ranked ballots, n ≤ 12, gated on external review | Roadmap QV-F04 | `DL:177` |
| P12-4 | Upgrades never cross protocol versions for an open election | Not in `docs/12` text (e) | `DL:144` |
| P05-1 | mmd = 60 s (stale) | C-09 | `DL:111` |
| P06-3 | `min_counted_ballots` default | Applied in `pr71:docs/03:92`; row still proposed (C-17) | `DL:116` |
| P26-4 | Small-group floor 3; acknowledgement under 10 | Matches `pr71:docs/03:92`; row still proposed | `DL:189` |
| P-R02-3 | Trustees offline CLI only | Applied in `pr71:docs/17:350` (C-18) | `DL:223` |
| P-R03-4 | Legal-scope statement: not for statutory elections | Owner or counsel decision | `DL:229` |

"Accepted (provisional)" does not mean owner-accepted. Rows whose conflicts column says "→ QV-ADR-0xx" are the ones a reconciliation ADR already addresses.

---

## (e) Missing state transitions, error definitions and compatibility rules

### State transitions

- **E-1 No transition rows for STALLED or INVALIDATED.** `pr71:docs/03-governance-and-policy.md` §5.2 mentions them only in the conformance note (`:170`). The mermaid diagram (`:141–168`) and the §5.3 table (`:176–186`) have no edge into or out of either state. STALLED is defined as "from TALLYING, fewer than t trustees", with no exit path.
- **E-2 PAUSED has no transition authority or freshness rule.** The note says control entries `pause`/`resume`/`invalidate` are signed by stewards (`:170`). No row gives authority, freshness, or what happens if the operator withholds a resume. This is the open owner item B3-06 (`plan/DECISIONS-2026-11-04.md:319`).
- **E-3 FINAL and RESOLVED are missing from the API and storage enums** (C-14). Retention depends on `election.final` (`pr71:docs/06-privacy-data-lifecycle.md:86`), but the storage CHECK (`pr71:docs/28-data-model-storage.md:190`) cannot represent the state.
- **E-4 Transition rows name no error code.** The T-table has columns ID, transition, guard, actor and log entry (`pr71:docs/03-governance-and-policy.md:176–186`). `pr71:docs/09-api-data-contracts.md:133` maps `WRONG_PHASE` to HTTP 409 with no link to a transition row.

### Error definitions

Four namespaces, with no registry or cross-mapping:

1. `docs/09` bare codes, e.g. `RATE_LIMITED`, `WRONG_PHASE`, `BAD_SIGNATURE` (`pr71:docs/09-api-data-contracts.md:120–137`).
2. `docs/16` `E_*` codes, e.g. `E_SCHEMA` (`pr71:docs/16-crypto-protocol.md:218`) and `E_SPOILED_CODE_CAST` (`pr71:docs/16-crypto-protocol.md:700`); `E_SPOIL_MISMATCH` at `:820`.
3. `docs/35` `QV-ERR-PY-*` codes (`pr71:docs/35-second-verifier.md:49`); PY-01 and PY-02 are owner items (`plan/DECISIONS-2026-11-04.md:31,138`).
4. Reasons used in other specs: `SUPERSEDED_OLD` (`pr71:docs/20-voting-methods.md:119`), `FAILED(PRIVACY_MIN)` and `W-SMALL-ROLL` (`pr71:docs/03-governance-and-policy.md:92,196`). None appears in `docs/09` (`grep -c PRIVACY_MIN` = 0).

An implementer cannot tell from the specs which code a given refusal returns. `docs/09` says `code` is "stable and machine-readable" (`pr71:docs/09-api-data-contracts.md:124`), but no table gives the meaning of each code.

### Compatibility rules

- **E-5** `pr71:docs/09-api-data-contracts.md:158–162` defines v1 additive changes and `/api/v2` coexistence for at least 12 months. N-1 client compatibility is stated for GETs and entry posts only (`:782`).
- **E-6** Protocol-suite and ballot compatibility is not stated in `docs/16`. The only cross-version rule is QV-ADR-P12-4 (proposed, `DL:144`). `pr71:docs/12-operations-administration.md:69` says only "freeze upgrades" during the open period.
- **E-7** The verifier rule is a single line: "the second verifier follows the vector set version" (`pr71:docs/35-second-verifier.md:107`). No version-negotiation or unknown-suite behaviour is stated.
- **E-8** Storage migration is stated (`pr71:docs/28-data-model-storage.md:566`: lazy migration on first open unless ARCHIVED or IMPORTED) but is not tied to the API version rule in `docs/09`.

---

## (f) PR #96 roadmap mapping (proposal-only)

Every row is **proposal-only**. The roadmap itself says "No activation without independent review" and "not real-election readiness". Status: *Covered* = a spec or ADR states it; *Partial* = covers a subset; *Conflict* = an accepted or draft spec contradicts an assumption; *Absent* = no spec text.

| Roadmap | Proposal (summary) | Existing coverage | Code (PR #71 tree, `git grep`) | Status | Conflicts and assumptions to flag |
|---|---|---|---|---|---|
| QV-F01 | Threshold additive ElGamal for yes/no, approval, plurality; election key; proof of valid ballot; bulletin board; t-of-n decryption | ADR-004 (`DL:57`); QV-16 (`pr71:docs/16-crypto-protocol.md`); ADR-007 (`DL:67`); P17-3 (`DL:165`) | `packages/crypto/src/elgamal.ts` present; ristretto in 18 files under `packages/` (`git grep -l -i ristretto <PR71 commit> -- packages`; 124 repo-wide) | Covered for single-choice, approval, k-of-n. **Plurality is not a suite method** (`pr71:docs/20-voting-methods.md:55`). | Terminology (b): "plurality" = `single-choice`. |
| QV-F02 | Anonymous eligibility: scoped credentials or nullifiers; one ballot per policy; revocation and replay; separate issuance from submission | ADR-005 Phase 3 (`DL:62`); `pr71:docs/04-identity-eligibility.md:207–` (research design); P04-4 (`DL:109`); P-R01-3 (`DL:216`) | No nullifier code (0 hits in `packages/`) | Partial (research only) | Conflicts with the main registrar model (C-07). "Anonymous" overstates: P04-4 is a linkable, scope-bound nullifier (`DL:109`), and `pr71:docs/04-identity-eligibility.md:37` says "nullifier links revotes". Do not call the output anonymous without the non-claim (`DL:70–71`, ADR-008). |
| QV-F03 | Weighted voting: prove authorized weight and bounded selections "without exposing private weights"; quorum, abstention, tie and revote rules | Phase 2 weighted votes (`DL:65`; `pr71:docs/20-voting-methods.md:176–182`); blank = abstain (`pr71:docs/20-voting-methods.md:62`); tie kinds P20-5 (`DL:180`) | `roll leaf = voter_pk ‖ u32(weight=1)` (`packages/protocol/src/manifest.ts:20`); `weights: 'uniform'` only (`packages/protocol/src/schema.ts:217`) | Partial; **Conflict** | `pr71:docs/20-voting-methods.md:179` makes weights **public** ("committed in the roll"); `:181` says unlinkable tokens need one class per weight. The roadmap assumes private weights. Owner chooses (OQ-05). |
| QV-F04 | Ranked choice and multi-stage: benchmark MPC and FHE for comparisons and elimination; publish only permitted aggregates; verifiable computation | Ranked is Phase 2 and gated (P20-2, `DL:177`; ADR-023); MPC is an alternative in ADR-004 (`DL:58`); verifier checks `M·G` (P20-4) | No FHE or MPC implementation found. `packages/protocol/src/rules.ts:35–39` is a seats-and-cut computation, not ranked ballots. | Partial; FHE **Absent** | FHE appears in no spec. Adopting it reopens a rejected alternative and needs an ADR. OpenFHE and TFHE-rs would add dependencies, which ADR-003 (`DL:53–54`, "minimal dependency count is a release criterion") and P19-4 (`DL:174`, ≤ 3 production packages) restrict. |
| QV-F05 | Trustee lifecycle: DKG, threshold policy, proof of possession, ceremony transcript, lost-trustee and abort recovery; no unilateral decryption | DKG and PoP (ADR-004; P16-2 `DL:154`); no unilateral decryption (`pr71:docs/16-crypto-protocol.md:733`); ceremony (`pr71:docs/17-key-ceremony-trustees.md`) | DKG code present (Feldman/Pedersen in 8 files under `packages/`; `git grep -l -i -E 'feldman|pedersen' <PR71 commit> -- packages`; 57 repo-wide) | Partial; **Conflict** on recovery | No trustee replacement or resharing after `election_open` in v1 (`DL:164`, P17-2). Lost-trustee recovery reopens that decision. Collusion and small-group risks are already listed (ADR-008). |
| QV-F06 | Independent verification: portable manifest, transcript, tally shares, offline verifier; canonical serialization; versioned domains; no plaintext or private keys in logs | QV-34, QV-35 (`pr71:docs/35-second-verifier.md`); ADR-019 (`DL:279`); P06-2 reason codes only (`DL:115`); encodings in `docs/09` (C-13) | `verifier-py/` and `packages/verifier` present (per brief) | Covered in part | Encoding is inconsistent inside `docs/09` (C-13). The roadmap says "canonical serialization", but `pr71:docs/16-crypto-protocol.md:203` uses JCS for artifacts and hex elsewhere. |
| QV-F07 | Accessibility, usability, receipt verification without revealing the vote, multilingual copy, low-bandwidth and Tor testing | QV-13 (`pr71:docs/13-accessibility-localization.md`); QV-10 (`pr71:docs/10-user-experience.md`); ADR-008 non-claims (`DL:70–71`); ADR-009 Tor (`DL:73`) | Not assessed | Covered in part | Consistent with the non-claim "no receipt-freeness" (`DL:71`). Keep it that way. |
| QV-F08 | Operational privacy: rate limits without identity-ballot linkage; retention; metadata minimization; secure backups; incident response; independent review | `pr71:docs/29-abuse-dos-prevention.md:104` (bucket key); `docs/06` retention; `docs/28` backups; `docs/12` incident response | In-memory buckets described (spec only) | Covered | C-15 bucket-key wording. |
| M1–M6 | M1 reconcile (this task); M2 synthetic prototype; M3 eligibility and verifier; M4 weighted and advanced benchmark; M5 accessibility, Tor, fuzz; M6 audit and owner activation | Plan: `pr71:docs/SPEC-INDEX.md:45` (QV-22 roadmap) | n/a | n/a | Label collision with module IDs M1–M11 (`pr71:docs/01-capability-map.md:25`, `DL:99`). Rename. |

Assumptions in the roadmap that the accepted or approved record contradicts:

1. **Private weights** (QV-F03) vs public weights (`pr71:docs/20-voting-methods.md:179`).
2. **Lost-trustee recovery** (QV-F05) vs no trustee replacement in v1 (`DL:164`).
3. **Anonymous eligibility** (QV-F02) vs the non-claim of anonymity (`DL:70–71`). The Phase 3 candidate is linkable (`DL:109`).
4. **Registrar-free issuance** (implied by QV-F02) vs the main drafts' registrar credentials (`main:docs/17-portable-membership-credentials.md:28`, C-07).
5. **New dependencies** (FHE or MPC libraries under QV-F04) vs the minimal-dependency and allowlist decisions (`DL:53–54`, `DL:174`).

The roadmap assumes nothing that conflicts with the "concept demo, no real votes, independent review before activation" stance (`DL:70–71`, `pr71:docs/25` experimental banner QV-ADR-P25-4).

---

## (g) Proposed patch list (not applied; existing files unchanged)

Each item names a file, the location and the change. Items marked [owner] need owner review.

1. `main:docs/SPEC-INDEX.md:34–37`: mark the QV-16 to QV-19 rows as renumbered or superseded by PR #71 (`pr71:docs/SPEC-INDEX.md:39–42`). (C-01 to C-04)
2. `main:docs/SPEC-INDEX.md:23`: remove QV-16 from QV-05 deps. `main:docs/SPEC-INDEX.md:34`: change QV-16 deps to QV-04, QV-07. Re-run `node protocol/tools/spec-graph.mjs --strict`. (C-05, C-06)
3. `main:docs/15-cryptography-and-technical-design.md:20` and `main:docs/17-portable-membership-credentials.md:28`: add a banner that the registrar model conflicts with ADR-005 [owner, OQ-07]. (C-07)
4. `main:README.md:91`: no change until the owner decides the licence [owner, OQ-01]. (C-08)
5. `DL:111`: change "mmd = 60 s" and "MMD 300 s" to 30 s. `pr71:docs/24-traceability-matrix.md:310`: "300 s" to "30 s". (C-09)
6. `pr71:docs/04-identity-eligibility.md:220` and `DL:62`: describe Semaphore-style as a candidate and cross-reference P04-4 and P-R01-3 as open [owner, OQ-02]. (C-10)
7. `pr71:docs/16-crypto-protocol.md:81`: REQ-025 wording to match ADR-020 (private reveal by default, opt-in publication) and resolve "mandatory" vs "Should". (C-11)
8. `pr71:docs/10-user-experience.md:373`: confirm the public variant is opt-in only [owner, OQ-03]. (C-12)
9. `pr71:docs/09-api-data-contracts.md:252,284`: use b64u or hex per field, and state the layering once. (C-13)
10. `pr71:docs/03-governance-and-policy.md` §5.2–5.3: add transition rows for STALLED, INVALIDATED and PAUSED/RESUME (authority and freshness bound, [owner, OQ-11]); map FINAL and RESOLVED. Add FINAL and RESOLVED, or an explicit mapping, to `pr71:docs/09-api-data-contracts.md:649` and `pr71:docs/28-data-model-storage.md:190`. (C-14, E-1 to E-3)
11. `pr71:docs/06-privacy-data-lifecycle.md:60`: change D23 to the ip_prefix and 24 h rotation form in `pr71:docs/29-abuse-dos-prevention.md:104`. (C-15)
12. `pr71:docs/12-operations-administration.md:33`, `pr71:docs/24-traceability-matrix.md:105`: align Node wording to QV-ADR-014. (C-16)
13. `pr71:docs/06-privacy-data-lifecycle.md:116`: remove "proposed additions". (C-17)
14. `DL:223`, `DL:116`, `DL:144`, `DL:189`: mark applied rows as applied. (d)
15. Create one error-code table in `pr71:docs/09` covering the four namespaces (E-4 and section e), and cross-link from `pr71:docs/16` and `pr71:docs/35`. [owner for code semantics, OQ-14, OQ-15]
16. Add a glossary with one definition each for `bucket`, `witness`, `witness tier`, `plurality`, `receipt`, `STH`, `nullifier`, `decryptable aggregate`. Rename the roadmap milestones to `MS1–MS6`. (b)
17. `pr71:docs/AUTHORING-BRIEF.md:11`: choose RFC 2119 upper-case or a documented lower-case rule. (c)
18. Compatibility: add a suite-version and verifier-version rule to `pr71:docs/16` and `pr71:docs/09` §4.5 (E-6, E-7). [owner, OQ-13]
19. `pr71:docs/09-api-data-contracts.md:183` vs `pr71:docs/29-abuse-dos-prevention.md:104–105` and `pr71:packages/server/src/ratelimit.ts:260–275`: no change until the owner decides the shared-bucket rule [owner, OQ-22]. (C-19)

---

## (h) Verification and evidence

| Check | Command | Result |
|---|---|---|
| Tool tests | `node --test protocol/tools/*.test.mjs` | 21 tests, 21 pass, 0 fail (exit 0); spec-graph 14, normative-lint 7 |
| Graph | `node protocol/tools/spec-graph.mjs` | main: 20 nodes, 75 edges, 1 cycle (QV-05, QV-06, QV-08, QV-09, QV-16), 0 missing refs; PR #71: 36 nodes, 65 edges, 0 cycles, 0 missing refs |
| Graph, strict | `node protocol/tools/spec-graph.mjs --strict` | exit 1: main cycle (C-05); PR #71 clean |
| Lint | `node protocol/tools/normative-lint.mjs` | exit 0; JSON sources are repo-relative |
| Citations | every `file:line` in (a)–(f) re-read with `sed -n` against the named tree | all matched in the final pass |

Limits: the counts are heuristic and do not parse prose requirements. The PR #71 side is read from git object `891092bf…` (`PR71_HEAD`, hard-coded in both tools; `spec-graph.mjs --pr71-ref <commit>` overrides it), so that object must be present. Unit and golden tests skip the golden check when it is absent. Code coverage was checked with `git grep` only; no test was run for any roadmap item.
