# Log verifier decisions for the owner, 2026-12-24

Experimental and unaudited. No behaviour was changed for these points: the approved text does not decide A to F, G waits for V13, and H is a cleanup. A to F
come from comparing the verifiers on hostile log input; `npm run verifiers:compare` prints A, B, D and F on every run.
"TS" is `packages/protocol`, "qv-verify" is `packages/verifier` on top of it, "Python" is `verifier-py`.

| # | Question | Options | Today | Risk | Recommendation |
|---|---|---|---|---|---|
| A | Does an honoured receipt sample pass when it names no `voter`? (QV-34 check 12, X-28) | 1. pass with a caveat; 2. fail `chk.receipts.sample` | TS fails the check, Python passes it. Verdict PASS in both | 1 without a caveat hides that nobody looked for a receipt clash | 1, caveat "clash not evaluated" |
| B | Unknown members in the export or in one entry? (QV-09: clients ignore them; QV-16 §5.5 and QV-34 check 13: closed schemas) | 1. ignore with a warning; 2. reject | TS PASS, Python FAIL | 2 lets a relay or a newer server fail an honest log; 1 can carry data nobody checks | 1 |
| C | A log-signed tree head inside a receipt whose promise is not signed? (X-26, X-27) | 1. drop it with the receipt; 2. judge it like an observed head | Both drop it: failed check, verdict unaffected | 1 can lose evidence of a fork or rollback | 2 |
| D | Limits on a signed note, a signature line with a key id only, one invalid log line beside a valid one? (C2SP: SHOULD limit, MUST accept 16 lines) | 1. one documented set of limits in both; 2. none | Python: 128 lines, 1 MiB, 8192-byte signature, rejects the invalid line, accepts the key id only. TS: no limits, the opposite on the last two | Unsigned lines added by a relay change the verdict of one verifier only | 1, at least 16 lines |
| F | Only the last tree head lacks its witness quorum? (QV-18 §9.4: UI shows "NOT WITNESSED") | 1. PASS with that caveat; 2. INCOMPLETE | TS and Python PASS, qv-verify INCOMPLETE | 1 can present an unwitnessed end of the log as verified | 2 in all three |
| G | Must a verifier apply the whole phase grammar? (QV-18 §5.2, §5.3 step 5, §13 step 5; terminal effects belong to the open V13 contract) | 1. all of it in both; 2. only the part each has now | qv-verify applies it. TS alone does not. Python passes an unnamed late record as `trustee_accept`, `trustee_decline`, `dkg_justification`, `keycheck`, `ceremony_abort`, `tally_aggregate`, `key_destruction` or `election_cancel` | A log with a late cancel or abort gets FAIL from one verifier and PASS from another | 1, as its own slice after V13 |
| H | Is the static-roll waiver in the board grammar still wanted? (QV-16 §5.6 lets the manifest pin `roll.root`; QV-18 §5.2 and QV-34 line 482 put a `roll_commit` before the open in every election) | 1. remove the waiver; 2. repair it | `manifestDeclaresRoll` reads `roll` at the top level, but real records are `{body, sigs}`, so the waiver never applies and `roll_commit` is always required | None today, it fails closed. 2 would admit an open without the entry that its `roll_commit_seq` must name | 1 |

E (order of header `refs`) is closed: no text asks for an order, so Python dropped its rule. See `verifier-py/NOTES.md`.
