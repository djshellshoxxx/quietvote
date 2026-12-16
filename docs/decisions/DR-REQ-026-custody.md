# DR-REQ-026-custody: QV-18 REQ-026 durable cross-process checkpoint custody

Issue: #88 (owner decision). Classification: **OWNER-GATED**. The requirement is unimplemented (a gap, not a defect claim).
Base: PR #71 head 891092b (read-only tree `pr71-ro`). Paths are PR #71 paths. Not on main.
No executable fixture: the Python verifier takes caller-supplied `--observed` checkpoints and does not persist them.

## 1. Current requirement (verbatim)
- `docs/18-bulletin-board-transparency.md:91` (QV-18-REQ-026): "Clients (browser, CLI) shall persist the latest checkpoint they have seen per origin and demand a consistency proof from it on every subsequent visit." Priority Must; test: "Tampering test: server presents forked history → client raises `EQUIVOCATION_SUSPECTED`."
- `docs/rfcs/checkpoint-pin-storage-draft-r15-20261120.md:3` (status): "draft implementation boundary; NOT a deployed retention or freshest-state feature".
- `docs/audits/CONTINUATION_R15_20261120.md:11`: "Durable latest-observation tracking under QV-18 REQ-026 is still **OPEN**, including ACL/cross-process/crash semantics."

## 2. Conflicting interpretations
- (Spec reading) Persist the latest checkpoint per origin: a local record.
- (Audit reading) Persistence must have cross-process custody: owner-only ACL, exclusive lock, atomic publish, crash recovery, and it must never overwrite newer observations with stale ones.
- The spec does not define custody. The custody requirements come from the continuation audits.

## 3. Existing behaviour
- Python verifier: `verifier-py/README.md` (observed checkpoints are "an array of signed-note strings" supplied by the caller via `--observed`). No persistence in the Python verifier. Fixture-free.
- Server: `packages/server/src/data-lock.ts` is directory locking; `docs/audits/CONTINUATION_R16_20261120.md:21` says it "is not a reviewed kernel-held checkpoint custody protocol". The Windows/POSIX private-file helpers are "not an integrated durable pin writer or qualified cross-process lock" (same line).
- Explicit gate: "**Do not wire `--pin-state` or claim completed QV-18 REQ-026** before those capabilities and native Windows/macOS/Linux ACL, process and crash fixtures exist" (`CONTINUATION_R16_20261120.md:21`).
- TS client persistence: **[UNVERIFIED]**. Not located in this review.

## 4. Security implications
- Equivocation (forked history) is detected only if the client keeps its latest checkpoint and checks consistency. Weak custody (stale overwrite, two processes, lost writes) can hide a fork.

## 5. Privacy implications
- Per-origin checkpoints are public log heads. The local file must still be owner-only, so other local users cannot read which elections a voter follows.

## 6. Compatibility implications
- No signed-history change. A new on-disk format (the R15 draft specifies 64 KiB canonical QV-JSON, four fields) is a new local contract.

## 7. Options
- **A.** Keep REQ-026 open and make no completion claim until custody is reviewed (current state).
- **B.** Write a reviewed custody ADR with per-platform ACL, lock, fsync and crash fixtures, then implement.
- **C.** Downgrade REQ-026 to best-effort in-memory per session, by spec amendment.

## 8. Recommended option and why
**A now, B next.** The audits already say do not claim REQ-026. B needs independent security review on each platform. C weakens a Must requirement and should be rejected unless the owner accepts the weaker guarantee in writing.

## 9. Required owner decision
Do you approve drafting a reviewed durable-checkpoint custody decision for QV-18 REQ-026 (option B), keeping REQ-026 open until it is implemented? (yes/no)

## 10. Independent work that may proceed meanwhile
- Document the exact REQ-026 gap in the traceability matrix (not done here; not an owned file).

## 11. Classification
OWNER-GATED.

## 12. [UNVERIFIED] markers
- [UNVERIFIED] TS client checkpoint persistence.
- [UNVERIFIED] The R15 draft's field list beyond its summary line.
- [UNVERIFIED] Whether `data-lock.ts` has changed since `CONTINUATION_R16_20261120.md` at head.
