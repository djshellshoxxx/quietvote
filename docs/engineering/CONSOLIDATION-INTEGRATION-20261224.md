# Consolidation, integration graph, and bounded decision evidence — 2026-12-24

Status: experimental and unaudited; not for real or binding elections. This document records the SHA-pinned
consolidation baseline, the stacked integration graph, the Round-4 exclusive file-ownership matrix, and evidence-backed
**bounded implementation options** closing technical analysis gaps across open owner decisions in Issues #86 and #88.

> **Authority boundary:** No owner decision (`#86`, `#88`, `OD-01`–`OD-19`, `D-100`, `DR-CRYPTO-001`, `QV-30` formal
> approvals, or licence selection) is decided or enacted here. Every option table below presents strictly bounded
> technical choices and observed code evidence at `a199aba` for owner ruling.

## 1. SHA-pinned baseline

| Reference | Role | Exact commit SHA | Relationship to stack |
| --- | --- | --- | --- |
| `main` (`origin/main`) | Published default branch (through PR #95) | `0bce3a64e8ca35a274cbbfa9f96645cbe2f43a7f` (`0bce3a64`) | Ancestor of PR #71 (`0` commits behind PR #71; demo fixes already contained) |
| PR #71 (`codex/quietvote-comprehensive-consolidation`) | Consolidation candidate base | `498989627b8bcf9f6676f136342f570bfbe8851d` (`49898962`) | Base of PR #97; contains `main` (`0bce3a64`) |
| PR #97 (`nodata/modest-brahmagupta-kv0oiy`) | Portable protocol/SDK conformance stack | `d379f131ebe79640ec852a759da8906d272243b6` (`d379f131`) | `180` commits on PR #71 (`49898962`); base of PR #98 |
| PR #98 (`nodata/charming-newton-gwl5ve`, Round-3 start) | Initial Round-4 worktree fork point | `a199abac34d3891678925e12b1c564ad1ea56ece` (`a199aba`) | `92` commits on PR #97 (`d379f131`); initial fork point of the 7 isolated Round-4 swarm branches |
| PR #98 (`nodata/charming-newton-gwl5ve`, current head) | Latest upstream PR #98 integration head | `70e5d4848c80d9266c284ae5069566b2d7848909` (`70e5d48`) | `+88` commits on `a199aba` (landed `web-organizer`, Python QV-34 P2 gate, `server-ops`, `cli-board`, `ci-trace`, requirement-evidence tests); base of `round4/consolidated` |
| PR #96 (`docs/owner-crypto-direction-20261210`) | Owner cryptographic roadmap note | `9aa33ab8180f1d9d0698e2f0eb9c134144cafb38` (`9aa33ab`) | Already cherry-picked at `de9ee9a1f722d6eb52cea5e679024750bdd97f0a` (`de9ee9a`); `git diff 9aa33ab 70e5d48 -- docs/future/CRYPTOGRAPHIC-ROADMAP.md` is empty |
| PR #27 (`claude/laughing-volta-61srfa`) | Historical donor / audit handoff branch | `2aaf0a01816afb256a804c23dd45de86eca2a993` (`2aaf0a0`) | Preserved intact; **0 uncaptured decision-free diffs**; never merged wholesale |

## 2. Dependency and integration graph

```mermaid
flowchart LR
  MAIN["main 0bce3a64\n(PR #95 demo fixes)"] --> PR71["PR #71 49898962\n(consolidation base)"]
  PR71 --> PR97["PR #97 d379f131\n(+180 commits: portable core/SDK)"]
  PR97 --> PR98["PR #98 70e5d48\n(round-3 stack)"]
  PR98 --> R4["round4/consolidated\n(7 merged Round-4 swarms)"]

  PR96["PR #96 9aa33ab\n(CRYPTOGRAPHIC-ROADMAP.md)"] -. "cherry-picked as de9ee9a\n(identical file in #98)" .-> PR98
  PR27["PR #27 2aaf0a0\n(donor handoff)"] -. "0 uncaptured decision-free diffs;\npreserved intact, never merged wholesale" .-> HOLD["Historical hold /\nowner gates"]
  I91["Issue #91\n(reconcile main + audit + trace)"] -. "main already in #71;\nD-100 & QV-30 approvals remain" .-> HOLD
```

### Status of non-stacked references

1. **Stacked promotion order (`#71 -> #97 -> #98 -> round4`):** Integrate dependency-first only after fresh head checks
   and formal review gates pass (see [INTEGRATION.md](INTEGRATION.md)). No worker pushes to remote.
2. **PR #96 (`9aa33ab`):** Adds [CRYPTOGRAPHIC-ROADMAP.md](../future/CRYPTOGRAPHIC-ROADMAP.md) (15 lines). That exact
   commit is already cherry-picked into the stack as `de9ee9a` (ancestor of `a199aba`) with zero diff against `9aa33ab`.
   No additional cherry-pick is needed; PR #96 remains for owner disposition once the stack merges.
3. **PR #27 (`2aaf0a0`):** As inspected in [A2-consolidation.md](A2-consolidation.md) section 3, PR #27 has **0
   uncaptured decision-free diffs** relative to PR #71 (`49898962`) and PR #98 (`a199aba`):
   - `B2-16` (catalog control reasons) and `B2-05` (`control_seq` signed control freshness) are already present in TS,
     Python, server, and CLI.
   - `B2-07` (ordinary-startup rollback anchor) and `N-32(b)` (public export acknowledgement and deletion grace) already
     have their core server/CLI machinery in PR #71; their only remaining gaps are owner-gated policies (peerless /
     whole-disk rollback policy and explicit aborted-transfer policy).
   - PR #27 and all other historical donor branches remain preserved intact for provenance and are never merged
     wholesale.
4. **Issue #91 (`main` reconciliation, branch audit, traceability, formal holds):**
   - `origin/main` (`0bce3a64`, including PR #95 demo fixes) is already an ancestor of PR #71 (`49898962`), with `0`
     commits missing from the stack ([A2-consolidation.md](A2-consolidation.md) section 1).
   - Remaining open formal gates on Issue #91 are strictly owner-gated: **D-100** (retroactive DCO attestation covering
     unsigned historical commits; no agent may fabricate sign-offs) and **QV-30** (two-approval rule including a
     designated security reviewer; [MAINTAINERS.md](../../MAINTAINERS.md) currently lists no designated security
     reviewers).

## 3. Round-4 exclusive file-ownership matrix

This matrix keeps Round-4 Swarm F+G strictly disjoint from every active claimed lane in
[OWNERSHIP-20261224.md](OWNERSHIP-20261224.md) and from parallel Round-4 worktrees.

| Lane / Swarm | Status in `OWNERSHIP-20261224.md` / Round 4 | Exclusive paths | Disjointness guard with Swarm F+G |
| --- | --- | --- | --- |
| `trustee` | built, independent custody review (held) | `packages/trustee/**` | Untouched by Swarm F+G |
| `python` (round 2) | claimed | `verifier-py/qv_verifier/adapter.py`, [SDK-CONFORMANCE-GATES.md](../sdk/SDK-CONFORMANCE-GATES.md) | Swarm F+G does not edit `verifier-py/**` or `docs/sdk/SDK-CONFORMANCE-GATES.md` |
| `log-parity` | claimed | `packages/protocol/src/logcheck.ts`, `packages/board/src/{checkpoint,receipt,entry,equivocation,bundle}.ts`, `verifier-py/qv_verifier/{logcheck,logwire,receiptchain}.py`, `scripts/compare-verifiers*` | Untouched by Swarm F+G |
| `server-ops` | round 3 claimed | `packages/server/**`, `deploy/**` | Untouched by Swarm F+G |
| `web-organizer` | round 2 claimed | organizer/admin views, `packages/web/src/build` | Untouched by Swarm F+G |
| `cli-board` | round 3 claimed | `packages/cli/**` (except `runner` files), new release/advisory checks in `scripts/` | Untouched by Swarm F+G |
| `ci-trace` | round 3 claimed | `.github/**`, `scripts/*.mjs` at root, `trace/**`, `tsconfig*.json` | Strictly excluded from Swarm F+G edits |
| Parallel Round-4 swarms (`swarm-a-protocol`, `swarm-b-crypto`, `swarm-c-python`, `swarm-c-rust`, `swarm-d-verifier`, `swarm-e-web-voter`) | isolated Round-4 worktrees on `a199aba` | `packages/{protocol,crypto,verifier,web}/**`, `verifier-py/**`, `rust/**` (per-swarm coordinator assignments) | Separate worktrees; Swarm F+G never edits any package, Python, or Rust source |
| **Swarm F+G (`round4/swarm-fg-integration`)** | Round-4 conformance, examples, protocol tooling, consolidation doc | `scripts/conformance/{judge,run,tree,check-claims}.mjs`, `scripts/conformance/README.md`, `scripts/conformance/conformance-hardening.test.mjs`, `docs/sdk/examples/{check_receipt.py,verify_export.py,check-receipt.ts,verify-export.ts,README.md}`, `protocol/tools/{sdk-doc-check,spec-graph}{,.test}.mjs`, `protocol/state/validate-lifecycle{,.test}.mjs`, `docs/engineering/CONSOLIDATION-INTEGRATION-20261224.md` | Explicitly excludes `scripts/conformance/api-surface.json`, `scripts/*.mjs` at root, `.github/**`, `trace/**`, `tsconfig*.json`, `docs/sdk/SDK-CONFORMANCE-GATES.md`, and all `OWNERSHIP-20261224.md` active lanes |

## 4. Bounded implementation options for Issues #86 and #88

The earlier B3 decision records in [docs/decisions/INDEX.md](../decisions/INDEX.md) were recorded against PR #71 head
`891092b` and carried explicit `[UNVERIFIED]` markers. The subsections below close those technical inspection gaps
against the live `a199aba` source tree and present **strictly bounded options** without selecting policy.

### 4.1 Issue #86 — Verifier differential and manifest parity

#### `DR-D-95` — `spoil_trustee_decrypt` flag and zero-digest spoils ([DR-D-95.md](../decisions/DR-D-95.md))

- **Closed technical evidence at `a199aba`:**
  - *Manifest flag:* Python rejects `spoil_trustee_decrypt: true` with `E_UNSUPPORTED` in
    [manifest.py](../../verifier-py/qv_verifier/manifest.py) (lines 193, 302–303), implementing approved QV-ADR-027
    `PY-01` option A. TypeScript accepts `spoil_trustee_decrypt: true` in [schema.ts](../../packages/protocol/src/schema.ts)
    (line 236) and gates trustee decryption only inside [tally.ts](../../packages/protocol/src/tally.ts) (line 69,
    `E_TRUSTEE_REFUSE`).
  - *Ballot-level zero-digest spoils (previously `[UNVERIFIED]` in Python):* In
    [election.py](../../verifier-py/qv_verifier/election.py) (lines 588–590, 623–624), a spoil envelope with
    `reveal_digest == "00"*32` is added to `spoiled_codes` and appends only an informational note
    (`"trustee-decryption spoil mode not supported by this skeleton"`); it does **not** emit `E_SPOIL_MISMATCH`.
    In TypeScript ([verify.ts](../../packages/protocol/src/verify.ts), lines 698–736), zero-digest spoils listed in
    `tally.body.spoiled` with `spoil_trustee_decrypt !== true` emit an `ALARM` finding `E_SPOIL_MISMATCH` while keeping
    the code spoiled.
- **Bounded implementation options (owner decision required; not selected here):**
  - **Option A (ALARM + keep spoiled):** When `spoil_trustee_decrypt !== true`, both verifiers emit non-fatal `ALARM`
    `E_SPOIL_MISMATCH` on `chk.benaloh.spoiled` for zero-digest spoils while preserving the code in the spoiled set;
    separately resolve whether TS `validateManifest` aligns with QV-35-REQ-012 or QV-35-REQ-012 is scoped to Python.
  - **Option B (fatal `E_SCHEMA`):** Reject zero-digest spoils when `spoil_trustee_decrypt !== true` as fatal
    `E_SCHEMA` and exclude the code from the spoiled set.
  - **Option C (private-audit treatment):** Treat non-reveal zero-digest spoils outside trustee mode as private-audit
    spoils (no published reveal expected; no `E_SPOIL_MISMATCH`).

#### `DR-B1-08` — Manifest validation parity between TS and Python ([DR-B1-08.md](../decisions/DR-B1-08.md))

- **Closed technical evidence at `a199aba` (previously `[UNVERIFIED]` remaining limits and Python witness checks):**
  - *Already aligned:* Both verifiers reject `created > voting_open`, impossible UTC calendar dates (e.g. Feb 30),
    `U+202E` bidi controls (while excluding `U+061C` per B1-05), and `status-quo` tie-break on non-`yes-no` contests
    ([manifest.ts](../../packages/protocol/src/manifest.ts) lines 129–130;
    [manifest.py](../../verifier-py/qv_verifier/manifest.py) lines 167–170).
  - *Observed divergences remaining at `a199aba`:*
    1. **Numeric and length upper bounds** enforced in TS [schema.ts](../../packages/protocol/src/schema.ts) (lines
       195–238) but absent from Python [manifest.py](../../verifier-py/qv_verifier/manifest.py): `title` (`<= 256`),
       `clock_skew_s` (`<= 86400`), `trustees[].name` (`<= 64`), `coordinator.keys` / `coordinator.m` (`<= 8`),
       `ballots.max_per_voter` / `max_spoils_per_voter` (`<= 1000`), `bb.witness_quorum` (`<= 32`),
       `bb.witnesses` (`1..32`, name `<= 64` matching `WITNESS_NAME_RE`), `quorum.num`/`den` (`<= 2^30`),
       `quorum.value`/`min_counted_ballots` (`<= 2^20`), and `selection_limit`/`winners` (`<= 254`).
    2. **Manifest-level witness checks:** TS [manifest.ts](../../packages/protocol/src/manifest.ts) (lines 82–91)
       rejects `w.name.startsWith('quietvote/')` and `w.pk === m.bb.log_pk` during `validateManifest`. Python
       [manifest.py](../../verifier-py/qv_verifier/manifest.py) (lines 275–289) checks strict Ed25519 keys,
       uniqueness, and `witness_quorum <= len(wit)`, while deferring `w['pk'] == bb['log_pk']` and witness-name syntax
       checks to [logcheck.py](../../verifier-py/qv_verifier/logcheck.py) (lines 164–169, without the `quietvote/`
       prefix check).
    3. **Roll root/size pairing:** TS [manifest.ts](../../packages/protocol/src/manifest.ts) (line 139) requires
       `roll.root` and `roll.size` to be either both present or both absent; Python
       [manifest.py](../../verifier-py/qv_verifier/manifest.py) (lines 233–243) validated them independently at `a199aba`.
    - *Round-4 (`round4/consolidated`) status:* Spec-derived checks (`yes-no` forbids `winners`, non-`yes-no` forbids `rule`, `roll.root` requires `roll.size`, and manifest-level `bb.witnesses` rejects `quietvote/` prefix and `w.pk == bb.log_pk`) now match in Python [manifest.py](../../verifier-py/qv_verifier/manifest.py). Owner-gated numeric/string upper bounds and `roll.size`-without-`roll.root` remain open under `DR-B1-08` below.
- **Bounded implementation options (owner decision required; not selected here):**
  - **Option A (adopt TS bounds as normative):** Codify the TS upper bounds, witness prefix/`log_pk` manifest checks,
    and `roll.root`/`roll.size` pairing in QV-16 and enforce them identically in `verifier-py/qv_verifier/manifest.py`.
  - **Option B (spec-only parity):** Restrict both verifiers to limits explicitly written in QV-16 and relax TS
    manifest validation where no written spec source exists (keeping bounded resource caps purely at parse/IO layer).
  - **Option C (split core vs implementation caps):** Freeze witness and `roll.root`/`roll.size` rules in QV-16 while
    documenting numeric upper bounds as non-normative implementation limits with differential corpus exclusion.

### 4.2 Issue #88 — Unresolved protocol, storage, UX, and governance contracts

#### `DR-QV09-bucket` — Shared anonymous bucket under `logging.ip=off` ([DR-QV09-bucket.md](../decisions/DR-QV09-bucket.md))

- **Closed technical evidence at `a199aba`:**
  - [app.ts](../../packages/server/src/app.ts) (line 280) hardcodes `logging: { ip: false, user_agent: false }` on
    `/instance`.
  - [config.ts](../../packages/server/src/config.ts) (lines 50, 152, 226) defines `bucketHeader?: string` and has **no**
    `logging.ip` configuration option.
  - [http.ts](../../packages/server/src/http.ts) (line 265) always derives a keyed per-prefix in-memory bucket via
    `keyer.bucket(req.socket.remoteAddress, ...)` ([ratelimit.ts](../../packages/server/src/ratelimit.ts) lines
    253–275, rotating the in-memory HMAC key every 24 h); a global `'none'` bucket is used only when both socket
    address and proxy header are absent (e.g. onion/socketless mode).
- **Bounded implementation options:**
  - **Option A:** Implement a single shared anonymous bucket whenever `logging.ip=off` (matching QV-09 §4.7 text),
    accepting single-caller global anonymous exhaustion risk.
  - **Option B:** Keep keyed per-prefix in-memory buckets in all non-onion modes (matching QV-29 §6.2 and current code)
    and amend QV-09 §4.7 and QV-28 (`logging.ip=on` knob) to match.
  - **Option C:** Decide per-election export rate-limit bucketing independently from Option A/B.

#### `DR-export-derived` — Verification of server-derived records in exports ([DR-export-derived.md](../decisions/DR-export-derived.md))

- **Closed technical evidence at `a199aba` (previously `[UNVERIFIED]` TS refusal path):**
  - Emitters: server appends `tally-aggregate` in [election.ts](../../packages/server/src/election.ts) (lines
    1414–1439) and trustees emit `dec-shares` in [trustee.ts](../../packages/trustee/src/trustee.ts) (line 358).
  - Exact TS refusal path: [verify.ts](../../packages/protocol/src/verify.ts) (lines 434–436) falls into `default:` for
    unknown record types (`tally-aggregate`, `dec-shares`), emitting class-L `E_VERSION` and setting
    `chk.encoding.canonical = 'fail'`.
  - Exact Python refusal path: [election.py](../../verifier-py/qv_verifier/election.py) (lines 410–416) likewise emits
    non-fatal class-L `E_VERSION` on `chk.encoding.canonical` for any `body.type` outside `_RECORD_KEYS`.
- **Bounded implementation options:**
  - **Option A:** Retain strict default rejection (`chk.encoding.canonical = 'fail'` on unknown record types) with no
    derived-record profile.
  - **Option B:** Draft and review an explicit caller-selected verification profile (leaving the strict default
    unchanged) that authenticates derived-record authors and recomputes `tally-aggregate`/`dec-shares` against verified
    counted ciphertexts and trustee keys.
  - **Option C:** Remove derived records from exports (noted in audit as breaking complete-board entry binding unless
    replaced by an equivalent board framing change).

#### `DR-invite-token-width` — 160-bit spec vs 128-bit implementation ([DR-invite-token-width.md](../decisions/DR-invite-token-width.md))

- **Closed technical evidence at `a199aba` (previously `[UNVERIFIED]` web/CLI checks and RFC hash wording):**
  - All three live components consistently use **16-byte (128-bit)** canonical base64url raw tokens and hash them with
    **32-byte SHA-256** on the wire under `hashed-pop-v1` (QV-ADR-028):
    - Server issuance: [app.ts](../../packages/server/src/app.ts) (line 604: `randomBytes(16).toString('base64url')`).
    - Server registration: [app.ts](../../packages/server/src/app.ts) (line 681: `canonicalB64u(b.invite_code, scheme === 'hashed-pop-v1' ? 32 : 16)` — 32-byte SHA-256 hash for `hashed-pop-v1`, 16-byte raw token for legacy).
    - Web fragment parser: [invite.ts](../../packages/web/src/flow/invite.ts) (lines 22–24: exact 16-byte canonical
      base64url; lines 37–39: 32-byte SHA-256 `inviteHash`).
    - CLI enrollment and invite issuance: [cmd-online.ts](../../packages/cli/src/cmd-online.ts) (lines 226, 298–299:
      exact 16-byte canonical base64url token).
  - This clarifies the RFC's ambiguous wording: the 16-byte constant is the **raw invite token** width; the wire hash
    is already 32 bytes (SHA-256) per QV-ADR-028.
- **Bounded implementation options:**
  - **Option A:** Retain 128-bit (16-byte) raw tokens across server, web, and CLI, and explicitly amend QV-29-REQ-008
    and §6.4 with a documented entropy rationale (zero link migration cost).
  - **Option B:** Upgrade raw tokens to 160 bits (20 bytes, `qvi1-` Crockford-base32 per QV-29 §6.4) across server,
    web, and CLI in a coordinated cutover, reissuing outstanding invitations (wire hash remains 32-byte SHA-256).
  - **Option C:** Dual-width migration window (already flagged in QV-ADR-028 alternatives as a downgrade surface).

#### `DR-REQ-026-custody` — QV-18 REQ-026 durable cross-process checkpoint custody ([DR-REQ-026-custody.md](../decisions/DR-REQ-026-custody.md))

- **Closed technical evidence at `a199aba` (previously `[UNVERIFIED]` TS client persistence):**
  - CLI verification ([cmd-verify.ts](../../packages/cli/src/cmd-verify.ts) line 17,
    [cmd-board.ts](../../packages/cli/src/cmd-board.ts) line 46) accepts a caller-supplied pinned checkpoint note
    (`--pin-file` / `--pinned-checkpoint`) for read-only comparison; nothing is persisted automatically per origin.
  - Web client (`packages/web/src/`) has no persistent cross-visit per-origin checkpoint pin store.
  - Server [data-lock.ts](../../packages/server/src/data-lock.ts) provides server data-directory locking, not a
    cross-process client checkpoint custody protocol.
  - Existing continuation gate remains active: do not wire `--pin-state` or mark `QV-18-REQ-026` complete without
    reviewed custody semantics and native Linux/macOS/Windows ACL, lock, fsync, and crash fixtures.
- **Bounded implementation options:**
  - **Option A:** Keep `QV-18-REQ-026` explicitly open (`caller-supplied pin only`) until a reviewed custody design is
    approved.
  - **Option B:** Authorize a dedicated custody ADR specifying atomic lock-protected owner-only storage (monotonic
    tree-size floor, crash recovery, native OS test matrix) across CLI and browser storage boundaries.
  - **Option C:** Amend `QV-18-REQ-026` in writing to document session-scoped or caller-managed pinning as the v1
    guarantee.

#### `DR-B3-06-freshness` — Signed live-phase freshness and `WRONG_PHASE` mapping ([DR-B3-06-freshness.md](../decisions/DR-B3-06-freshness.md))

- **Closed technical evidence at `a199aba` (previously `[UNVERIFIED]` server sub-reason status):**
  - Server [problem.ts](../../packages/server/src/problem.ts) (lines 19, 70) still constructs `WRONG_PHASE` with only a
    free-text `detail` string and **no** machine-readable sub-reason field.
  - Web [errors.ts](../../packages/web/src/api/errors.ts) (line 46) still classifies `WRONG_PHASE` into `E-VOT-CLOSED`
    vs `E-VOT-NOTOPEN` by English regex matching on `e.detail`, while `uxPresentation` (lines 75–84) supplies `{ time }`
    arguments or falls back safely to `E-API-UNAVAILABLE`.
  - No signed renewable live-phase freshness check exists in the web client; unsigned SSE timestamps cannot prove
    freshness.
- **Bounded implementation options:**
  - **Option A (UX caveat only):** Keep unsigned live phase with an explicit "status may be stale" caveat and
    optionally add a machine-readable `WRONG_PHASE` sub-reason to QV-09.
  - **Option B (STH-backed freshness):** Define age, skew, expiry, same-head renewal, and zero-witness rules using the
    existing signed STH cadence (QV-07-REQ-041, 60 s cadence / 30 s MMD) without adding a new wire object type.
  - **Option C (new signed clock object):** Define a distinct signed renewable phase/time record type (requires
    protocol schema and vector updates).

#### `DR-B3-27-manifest-zone` — Display time zone in signed suite-v1 manifest ([DR-B3-27-manifest-zone.md](../decisions/DR-B3-27-manifest-zone.md))

- **Closed technical evidence at `a199aba` (previously `[UNVERIFIED]` `datetime.ts` call sites):**
  - The 2026-10-28 audit claim that `datetime.ts` was unused is **stale**:
    [datetime.ts](../../packages/web/src/i18n/datetime.ts) (`formatDeadline` line 22, `zonedLocalToUtc` line 69) is
    actively wired into both [organizer-times.ts](../../packages/web/src/ui/organizer-times.ts) (lines 2, 31) and
    [display-time.ts](../../packages/web/src/ui/display-time.ts) (lines 2, 13, 19).
  - `display_time_zone` remains absent from `packages/protocol/src/` ([schema.ts](../../packages/protocol/src/schema.ts)
    lines 207–238); UTC instants remain the sole authoritative time fields in the closed suite-v1 manifest.
- **Bounded implementation options:**
  - **Option A:** Keep `display_time_zone` outside the closed suite-v1 manifest (client-side display only; UTC
    authoritative) and reconcile QV-13-REQ-090/091/096 wording accordingly.
  - **Option B:** Add an optional `display_time_zone` field to the signed manifest schema (breaks closed suite-v1
    manifest bytes; requires suite versioning or migration and vector updates).
  - **Option C:** Publish an optional, non-authoritative signed annotation outside the manifest body.

#### `DR-governance-v1` — Scope of "Governance v1" and implemented `qv-governance/1` map ([DR-governance-v1.md](../decisions/DR-governance-v1.md))

- **Closed technical evidence at `a199aba` (mapping implemented code previously marked `[UNVERIFIED]`):**
  An isolated, opt-in signed group-rules profile (`qv-governance/1`) is **already implemented independently in both
  TypeScript and Python**, strictly separated from suite-v1 election records:

| Artifact | Path | Implemented scope | Explicit non-scope / trust boundary |
| --- | --- | --- | --- |
| Core byte contract | [GOVERNANCE-CORE.md](../GOVERNANCE-CORE.md) | `qv-governance/1` `group-rules`, `qv-governance-export/1`, `GF`/`GH` domain-separated hashing, consecutive version chain (`1..64`), genesis vs previous-steward quorum, conservative `rules`/`entrenched` classifier, unsigned optional `ratification.manifest_hash`, bounded parser limits (`4 MiB` export, `64 KiB` body, `<= 128` envelopes) | Never accepted as a suite-v1 record; does not change signed election bytes; does not assert valid governed elections or elapsed review time |
| TypeScript implementation | [governance.ts](../../packages/protocol/src/governance.ts) | `governanceHash`, `governanceGroupId`, `validateGroupRulesBody`, `groupRulesHash`, `groupRulesSignatureDigest`, `signGroupRules`, `verifyGroupRulesExport` with pure synchronous `verifyRatification` callback; returns `VERIFIED` / `INCOMPLETE` / `INVALID` and `E_RULES_*` codes | Rejects async/thenable callbacks; any unratified amendment yields `INCOMPLETE` while pinning `active_rules_hash` to the last consecutively ratified version |
| Python independent verifier | [governance.py](../../verifier-py/qv_verifier/governance.py) + [cli.py](../../verifier-py/qv_verifier/cli.py) (lines 29–34, 53–66) | Independent pure-Python verification of `qv-governance/1` (`verify_group_rules_json`, `validate_policy`) and `qv_verifier governance verify <export> --identity-key <hex> --genesis-hash <hex>` CLI subcommand (exits `0` VERIFIED, `1` INVALID, `3` INCOMPLETE, `2` I/O/usage) | Checks pinned rule history only; never fabricates ratification evidence via CLI flags; does not emit an election verdict |
| Rust pure-hash core (Round 4) | [governance.rs](../../rust/crates/quietvote-core/src/governance.rs) | Pure-hash `qv-governance/1` schema, `GF`/`GH` hash/digest helpers, version-chain and conservative amendment checks (`verify_rule_history_signatures_not_checked`) | Explicitly does **not** verify Ed25519 signatures (pending approved Rust crypto dependency ADR); never emits `VERIFIED` |

- **Unimplemented / held governance backlog** (outside `qv-governance/1` above): governed-election manifest binding and
  independently verified ratification evidence, proposals/attachments (`QV-02-REQ-020..023`), member key
  rotation/removal/amendments (`QV-04-REQ-002/010..012`), challenges/remedies/arbiters/`FINAL` state, full `V13`
  terminal control effects & `RESUME`, and held post-suite-v1 cryptography
  ([CRYPTOGRAPHIC-ROADMAP.md](../future/CRYPTOGRAPHIC-ROADMAP.md), [DR-CRYPTO-001.md](../decisions/DR-CRYPTO-001.md)).
- **Bounded implementation options (owner decision required; not selected here):**
  - **Option A:** Scope "Governance v1" strictly to the already-implemented isolated `qv-governance/1` signed
    `GroupRules` history profile above, holding all governed-election and dispute items for a later milestone.
  - **Option B:** Scope "Governance v1" to the full backlog (ratification binding, proposals, membership rotation,
    challenges/remedies/arbiters/`FINAL`, `V13` effects) as one multi-contract release (requires suite-v1 boundary
    changes and separate crypto review).
  - **Option C:** Decompose "Governance v1" into discrete, independently approved sub-items starting with formal
    acceptance/freeze of the existing `qv-governance/1` `GroupRules` slice, followed sequentially by governed manifest
    ratification binding, then proposals/membership/disputes as separate ADRs.

## 5. Companion verification references

- Conformance runner and adapter hardening: [scripts/conformance/README.md](../../scripts/conformance/README.md)
- Offline verification and receipt SDK examples: [docs/sdk/examples/README.md](../sdk/examples/README.md)
- SDK conformance gate definitions: [docs/sdk/SDK-CONFORMANCE-GATES.md](../sdk/SDK-CONFORMANCE-GATES.md)
