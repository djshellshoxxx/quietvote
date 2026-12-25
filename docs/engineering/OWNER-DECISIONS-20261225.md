# Decisions waiting for the repository owner, 2026-12-25

QuietVote is experimental and unaudited. **Elections stay prohibited whatever you answer here.** Nothing on this sheet is approved; an answer counts only once you give it and it is recorded in `docs/decision-log.md`.

Reply with numbers and letters, for example `1a 2b 3a`. Ordered by what matters most for safety. Sizes are rough: S about a day, M some days, L weeks.

"Also needs" names someone besides you. An answer marked **protocol approval** also needs that before any signed data, verdict or test vector changes.

| # | Question | Rec. | Also needs |
|---|---|---|---|
| 1 | Reject a results file that has an unknown extra field? | a | - |
| 2 | May a spoil logged after the close remove a counted ballot? | b | Security reviewer |
| 3 | May an election open when only t trustees have confirmed their key? | a | Security reviewer |
| 4 | What if a spoil has no opening and the election did not enable trustee spoils? | a | Security reviewer |
| 5 | If the last tree head lacks witness signatures, is the result PASS? | b | Security reviewer |
| 6 | Refuse a threshold of 1 and rolls under 3? | a | - |
| 7 | Name a second approver and require checks before merge? | a | Security reviewer |
| 8 | Keep the current protocol as the base for encrypted tallying? | c | Security reviewer |
| 9 | Draft a design so clients remember the last log state they saw? | a | Security reviewer |
| 10 | Should a failing `qv-server doctor` block opening an election? | a | - |
| 11 | Close the three places that reveal whether a key is registered? | a | Security reviewer |
| 12 | Should unsigned junk added to a log export fail verification? | a | Security reviewer |
| 13 | Judge a signed log head found in an otherwise invalid receipt? | b | Security reviewer |
| 14 | Does a receipt sample with no voter field pass? | a | Security reviewer |
| 15 | Must every verifier enforce the whole order of election phases? | a | Security reviewer |
| 16 | Make the TypeScript limits on manifest fields the official ones? | a | Security reviewer |
| 17 | What may a screen trust to say voting is open, paused or closing? | a | Security reviewer |
| 18 | After an integrity failure, keep serving reads? | a | - |
| 19 | When the rules for accepting data change, must the protocol id change? | b | Security reviewer |
| 20 | Split Governance v1 into parts you decide one at a time? | a | Security reviewer |
| 21 | Draft a check for records the server itself adds to an export? | b | Security reviewer |
| 22 | Set up signed releases now? | c | Security reviewer |
| 23 | How should off-site backups be encrypted? | a | Security reviewer |
| 24 | Require the server's master key to live outside the data folder? | a | - |
| 25 | May queued webhook messages (public data) stay in the control database? | a | - |
| 26 | Should `rebuild-projections` repair, or only compare? | b | - |
| 27 | Keep separate in-memory rate limits per network in every mode? | a | Security reviewer |
| 28 | Lengthen invite codes from 128 to 160 bits as written? | b | Security reviewer |
| 29 | Drop the promise of a new invite after the roll is fixed? | a | - |
| 30 | Accept two low-severity reuse gaps in ballot checks as they are? | a | Security reviewer |
| 31 | Change the default number of ballots per voter from 8 to 5? | a | - |
| 32 | Leave the five unreviewed translations out of the production build? | a | - |
| 33 | Make the four cautious accessibility changes? | a | - |
| 34 | Keep the election's time zone out of the signed manifest? | a | - |
| 35 | Keep names and labels out of the roll? | a | Lawyer |
| 36 | Leave proof of work and emergency voting tokens out of v1? | a | - |
| 37 | Lower the ballot size cap from 128 KiB to 64 KiB? | a | - |
| 38 | Treat the protocol spec's `E_*` codes as the official error names? | a | - |
| 39 | Amend the package order so protocol may use board? | a | - |
| 40 | Approve the pinned Rust crates and add ESLint? | a | Security reviewer |
| 41 | Add licence headers to all source files and fail the build on licence problems? | a | Lawyer |
| 42 | Sign one statement covering old commits and require sign-off from now? | a | Lawyer |
| 43 | Ask a lawyer about export notification, data category and trademark? | a | Lawyer |
| 44 | Amend the specs to match the code on these small points? | a | - |
| 45 | Review the older unconfirmed defaults in a separate sitting? | a | - |
| 46 | Keep "post the test ballot" ticked in advance? | b | - |
| 47 | After a crash, may the server start again without a person? | a | - |
| 48 | May an invalidated election ever be deleted? | b | - |
| 49 | Remember receipts on the device unless the voter says no? | b | - |
| 50 | How should the page check the code that seals a ballot? | c | Security reviewer |
| 51 | Approve five short texts about who a voter must trust? | a | - |

## 1. Extra field in a result file

Reject a results file that has an unknown extra field? Today one extra top-level field still gives PASS in the content-only mode (library and Python).

- a) Reject it in both verifiers, core and command line. Auditors get the same answer everywhere; a file with extras fails.
- b) Reject only in the command-line file readers. Library users can still get PASS.
- c) Leave it. A PASS can cover a file nobody fully checked.

**Recommend a**: the spec already says unknown fields are an error.  
Unblocks: QV-16 section 5.5 item 7, QV-34 check 13. Size S. `board` stays a legal field.

## 2. Spoil logged after the close

May a spoil logged after the close remove a counted ballot? A voter signs a spoil ("do not count this one"); it reaches the log after voting closed.

- a) Yes, at any time (today). One voter plus the log operator can change or block a count after the close.
- b) Only inside the voting window. Later ones are reported and change nothing; a ballot whose choices its voter may have published stays counted.

**Recommend b**: the close should fix the count.  
Unblocks: LOG-VERIFIER row K, QV-16 section 5.13.2. Size M. **New vector: protocol approval.** Also needs: security reviewer.

## 3. Trustees needed to open

May an election open when only t trustees have confirmed their key? t is the number needed to decrypt. The server opens with t; QV-17-REQ-015 says all qualified trustees must confirm.

- a) Require all. One absent trustee blocks opening; the ceremony is restarted without them.
- b) Keep t and amend the requirement. Opening can happen with no spare trustee, and a bad key share is found only at tally.

**Recommend a**: it finds a broken share before anyone votes.  
Unblocks: QV-17-REQ-015. Size S. Changes what is accepted; **check vectors, protocol approval**. Also needs: security reviewer.

## 4. Spoil with no opening

What if a spoil has no opening and the election did not enable trustee spoils? The verifiers have no agreed rule for this ballot.

- a) Raise an alarm and still treat the code as spoiled (never counted).
- b) Fail the result; the code is not treated as spoiled.
- c) Treat it as a private test. Nothing shows.

**Recommend a**: visible, and it cannot turn into a counted ballot.  
Unblocks: QV-16-REQ-025, QV-35-REQ-012, D-95. Size M. **New vector: protocol approval.** Also needs: security reviewer.

## 5. Last log state not witnessed

If the last tree head lacks witness signatures, is the result PASS? Witnesses are outside parties who countersign the log.

- a) PASS with a warning. People may read it as verified to the end.
- b) INCOMPLETE in all three verifiers. Organizers must collect the signatures to get PASS.

**Recommend b**: an unwitnessed end can be rewritten.  
Unblocks: QV-18 section 9.4, LOG-VERIFIER row F. Size M. **Changes verdicts: protocol approval.** Also needs: security reviewer.

## 6. Very small elections

Refuse a threshold of 1 and rolls under 3? Today both are accepted with warnings at most; one trustee alone, or two voters, can lose ballot secrecy.

- a) Server and organizer screen refuse them and warn under 10. Verifiers unchanged, old elections still verify.
- b) Verifiers refuse them too. Stronger, but needs new vectors and fails old test elections.
- c) Warnings only (today).

**Recommend a**: stops new weak elections without rewriting history.  
Unblocks: QV-02-REQ-032, QV-17-REQ-002, QV-26-REQ-060, D-98. Size M. (b changes vectors.)

## 7. Name a security reviewer

Name a second approver and require checks before merge? No security reviewer is named, so the two-approval rule cannot be met and nothing shows a finding blocks a merge.

- a) Require the checks now, and name a reviewer when you have one. Changes to cryptography wait for them.
- b) Require the checks only, and amend the two-approval rule. One person approves cryptography.

**Recommend a**: keeps the rule and still adds a gate today.  
Unblocks: QV-07-REQ-060, QV-30-REQ-022. Size S (repository settings, your action). Also needs: security reviewer.

## 8. Cryptography base

Keep the current protocol as the base for encrypted tallying? The choice gates anything beyond prototypes.

- a) Re-base on the ElectionGuard design. Large rewrite, new signed formats.
- b) Follow the Belenios design instead. Rewrite plus new review.
- c) Keep the current design; external review is required before any non-experimental claim.

**Recommend c**: no rewrite, and the review gate stays.  
Unblocks: DR-CRYPTO-001 options A, B, C are a, b, c here. Size: none for c. (a, b change signed bytes.) Also needs: security reviewer.

## 9. Remembering what a client saw

Draft a design so clients remember the last log state they saw? Without it, a server can show one voter a different history on a later visit.

- a) Draft and review the storage design, then build it.
- b) Leave the requirement open and claim nothing.
- c) Weaken the requirement to memory only, for one session.

**Recommend a**: it is the client's defence against a forked log.  
Unblocks: QV-18-REQ-026. Size L. Also needs: security reviewer.

## 10. Failed health check

Should a failing `qv-server doctor` block opening an election? It checks log settings, file permissions, disk, database and backup age. Clock offset is always "not run".

- a) Any failed check blocks opening; "not run" does not. Operators must fix, for example, a stale backup first.
- b) Block, with a logged operator override.
- c) Advice only (today).

**Recommend a**: the requirement says refuse on failure.  
Unblocks: QV-12-REQ-001. Size M.

## 11. Telling registered keys apart

Close the three places that reveal whether a key is registered? (1) A valid unused invite gets "already registered". (2) Ballot submit answers 403 or 422. (3) Uploads: header errors differ by key.

- a) Fix (1) only and document (2) and (3). Smallest change.
- b) Fix all three. (3) then lets unknown callers send a full upload, or shows strangers header errors.
- c) Document all three.

**Recommend a**: (1) concerns voters; (2) and (3) need a key id already in hand.  
Unblocks: QV-26-REQ-032. Size S for a, M for b. Also needs: security reviewer.

## 12. Unsigned extras in a log export

Should unsigned junk added to a log export fail verification? A relay can add unknown fields, stray redaction rows or extra signature lines; today the two verifiers disagree.

- a) Ignore with a warning, with one set of size limits (at least 16 signature lines) in both. Extras go unchecked.
- b) Reject. Anyone in the middle can make an honest election fail.

**Recommend a**: unsigned data should not decide the verdict.  
Unblocks: LOG-VERIFIER rows B, D, I. Size M. **Changes verdicts: protocol approval.** Also needs: security reviewer.

## 13. Signed head inside an unsigned receipt

Judge a signed log head found in an otherwise invalid receipt? Today it is thrown away with the receipt.

- a) Drop it (today). Evidence of a forked or rolled-back log can be lost.
- b) Check it like any observed head. A real fork then fails the result.

**Recommend b**: a signed head is evidence whoever carried it.  
Unblocks: LOG-VERIFIER row C. Size S. **Changes verdicts: protocol approval.** Also needs: security reviewer.

## 14. Receipt with no voter name

Does a receipt sample with no voter field pass? Without the field, the clash check (two voters given one receipt) cannot run.

- a) Pass, and say "clash not evaluated".
- b) Fail the receipt check.

**Recommend a**: honest receipts pass and the gap is stated.  
Unblocks: QV-34 check 12, LOG-VERIFIER row A. Size S. **Protocol approval.** Also needs: security reviewer.

## 15. Election phase rules in verifiers

Must every verifier enforce the whole order of election phases? A late cancel or abort fails one verifier and passes another. Also, an unused exception for fixed rolls sits in the code.

- a) Enforce all phase rules everywhere and remove the unused exception.
- b) Each verifier keeps what it has.

**Recommend a**: two verifiers must not disagree on one log.  
Unblocks: QV-18 sections 5.2 and 13, LOG-VERIFIER rows G, H. Size M. **Protocol approval.** Also needs: security reviewer.

## 16. Manifest field rules

Make the TypeScript limits on manifest fields the official ones? Some number, witness and tie limits have no written source, and names may contain an invisible character that one verifier refuses.

- a) Adopt the TypeScript limits, and refuse invisible and control characters in names.
- b) Set new limits yourself, one by one.

**Recommend a**: one rule for both verifiers, little rework.  
Unblocks: DR-B1-08, LOG-VERIFIER row J. Size M. **Changes accepted signed data: protocol approval, vectors.** Also needs: security reviewer.

## 17. Freshness of "voting is open"

What may a screen trust to say voting is open, paused or closing? Today closing warnings follow the voter's own clock.

- a) The signed log head, renewed every 60 seconds. Stale pages show as stale.
- b) Keep the client clock and say so on screen.
- c) A new signed clock message.

**Recommend a**: no new format.  
Unblocks: QV-07-REQ-041, QV-13-REQ-093, DR-B3-06. Size L. (c adds signed bytes.) Also needs: security reviewer.

## 18. Damaged log

After an integrity failure, keep serving reads? Today the server quarantines: reading works, new entries are refused.

- a) Keep that and amend the requirement. Auditors can still download the evidence.
- b) Refuse everything with E_BOARD_INTEGRITY. Nothing bad is served, nothing can be inspected online.

**Recommend a**: evidence stays available.  
Unblocks: QV-08-REQ-023. Size S.

## 19. Protocol version numbers

When the rules for accepting data change, must the protocol id change? Today a changed rule under the same id goes unnoticed.

- a) Always a new id. Clean, but every fix creates another version to support.
- b) Same id while experimental, each change logged; new id for every change after the first freeze.

**Recommend b**: no frozen vectors exist yet.  
Unblocks: QV-01-REQ-005, 05-REQ-016, 12-REQ-006, 19-REQ-035, 30-REQ-024. Size M. **Protocol approval.** Also needs: security reviewer.

## 20. Scope of Governance v1

Split Governance v1 into parts you decide one at a time? It covers signed group rules, proposals, roles, challenges, arbiters, moderation and member changes.

- a) Split. Only the existing signed rule history is in scope until you decide each part.
- b) Declare all of it out of v1.
- c) Build the whole list. Large, and it changes signed election data.

**Recommend a**: one answer cannot cover it safely.  
Unblocks: QV-02-REQ-001/002/005/013/020-022/024/070, 03-REQ-005/010, 04-REQ-016, 06-REQ-012, 29-REQ-011/012/014. Size: L per part. **Parts change signed bytes.** Also needs: security reviewer.

## 21. Records the server adds to exports

Draft a check for records the server itself adds to an export? Verifiers mark them unknown, so an ordinary final export shows a failed encoding check inside an overall PASS.

- a) Keep the strict behaviour only.
- b) Also draft an opt-in profile for review; strict stays the default.

**Recommend b**: auditors otherwise learn to ignore a failed check.  
Unblocks: DR-export-derived, QV-35. Size L. **Protocol approval.** Also needs: security reviewer.

## 22. Release signing

Set up signed releases now? Voters cannot check that the page they load is a published build.

- a) One maintainer key, releases marked experimental.
- b) Two of three maintainer keys plus build attestations. Needs three people.
- c) No releases yet; the client check keeps reporting INCOMPLETE.

**Recommend c**: a one-person key would look stronger than it is.  
Unblocks: QV-07-REQ-051, 08-REQ-012, 19-REQ-027, 19-REQ-033, D-56. Size: none for c, L for b. Also needs: security reviewer.

## 23. Backup encryption

How should off-site backups be encrypted? Backups are not encrypted to a recipient key today.

- a) Run an installed `age` program. Operators install and update it.
- b) Add the age library from npm. Needs dependency review.
- c) Write it ourselves. New cryptography to review.

**Recommend a**: no new cryptographic code.  
Unblocks: QV-28-REQ-012, QV-06-REQ-016. Size M. Also needs: security reviewer.

## 24. Where the master key lives

Require the server's master key to live outside the data folder? Today a copy of the data folder contains both the databases and the key that opens them.

- a) Make the path configurable and have `doctor` warn when it is inside. Operators manage one more file.
- b) Keep it and document the risk.

**Recommend a**: deleted elections stay deleted in folder copies.  
Unblocks: QV-28-REQ-009. Size M.

## 25. Webhook data in the control database

May queued webhook messages (public data) stay in the control database? Election content there can outlive a deleted election.

- a) Store only ids and rebuild the message when sending. More code.
- b) Keep it and record an exception in the spec.

**Recommend a**: deletion then really removes election content.  
Unblocks: QV-28-REQ-019. Size M.

## 26. Database repair command

Should `rebuild-projections` repair, or only compare? It only reports differences today.

- a) Compare only; amend the requirement. Repair means restoring a backup.
- b) Rebuild into a new database file that the operator swaps in.

**Recommend b**: recovery without overwriting the original.  
Unblocks: QV-28-REQ-017. Size L.

## 27. Per-caller limits without IP logging

Keep separate in-memory rate limits per network in every mode? The API spec says all anonymous callers share one limit when IP logging is off.

- a) Keep per-network (today) and amend the spec. Keys are held in memory only.
- b) One shared limit as written. One caller can lock everyone out.

**Recommend a**: the shared limit is an easy denial of service.  
Unblocks: QV-09-REQ-012, DR-QV09-bucket. Size S. Also needs: security reviewer.

## 28. Invite code length

Lengthen invite codes from 128 to 160 bits as written? 128 bits is strong; the requirement says 160.

- a) Move to 160 bits. Web, command line and server change; outstanding invites are reissued.
- b) Keep 128 and amend the requirement.

**Recommend b**: guessing 128 bits is already out of reach. The decision record prefers a.  
Unblocks: QV-29-REQ-008. Size S for b, M for a. (a changes the registration format.) Also needs: security reviewer.

## 29. Lost voter key

Drop the promise of a new invite after the roll is fixed? The spec describes it; the server refuses it, and it is not built.

- a) Drop it. A voter who loses the key after roll commit cannot vote in that election.
- b) Design a signed roll change after commit. New signed data and a new way to stuff the roll.

**Recommend a**: a fixed roll is easier to check.  
Unblocks: QV-04 section 6.3. Size S for a. (b changes signed bytes.)

## 30. Duplicate ballot parts

Accept two low-severity reuse gaps in ballot checks as they are? The server does not check some repeated ciphertexts, so a voter can use up their own allowance.

- a) Accept and record them.
- b) Add the checks in server and verifiers, with vectors.

**Recommend a**: the audit rates them low and info. Confirm with the reviewer.  
Unblocks: Audit items S1-02, S1-03. Size M for b. Also needs: security reviewer.

## 31. Revote default

Change the default number of ballots per voter from 8 to 5? Revoting lets a pressured voter vote again later.

- a) Default 5, tell voters a later ballot replaces a pressured one, warn when revoting is off.
- b) Keep 8 and amend the requirement.

**Recommend a**: matches the written requirement.  
Unblocks: QV-07-REQ-070. Size S.

## 32. Unreviewed translations

Leave the five unreviewed translations out of the production build? The app never loads them, but the build script still produces their files.

- a) Leave them out until a native speaker has reviewed them.
- b) Keep shipping them, unoffered (today).

**Recommend a**: unreviewed promises are not published at all.  
Unblocks: QV-13-REQ-064. Size S.

## 33. Screen reader and focus choices

Make the four cautious accessibility changes? Changes: focus the heading (not Send) after sealing; show the last-minute warning on screen; announce the character counter after a pause; document the reminder step.

- a) Make all four. Two spec lines are amended.
- b) Keep today's behaviour.

**Recommend a**: fewer accidental sends.  
Unblocks: QV-13-REQ-021/094, docs/10 line 253. Size S. No screen-reader test has been done.

## 34. Time zone in the manifest

Keep the election's time zone out of the signed manifest? Times are signed in UTC.

- a) Keep it out. Voters see UTC and their own zone.
- b) Add it. Voters see the organizer's zone; the signed format changes.

**Recommend a**: no format change.  
Unblocks: QV-10-REQ-001/019, QV-13-REQ-090/091. Size S for a. (b changes signed bytes.)

## 35. Names and group labels

Keep names and labels out of the roll? The roll holds keys only.

- a) Keep it so. Less personal data; organizers track who is who elsewhere.
- b) Add labels (salted and hashed). Personal data handling and new formats.

**Recommend a**: least data.  
Unblocks: QV-06-REQ-008, 13-REQ-073, 29-REQ-024. Size none for a. (b changes signed bytes.) Also needs: lawyer.

## 36. Proof of work

Leave proof of work and emergency voting tokens out of v1? These are optional spam defences.

- a) Leave them out. Rate limits are the only defence, weakest behind Tor.
- b) Build them.

**Recommend a**: more code and worse on cheap phones.  
Unblocks: QV-18-REQ-035, 29-REQ-005/017. Size none for a, L for b.

## 37. Ballot size cap

Lower the ballot size cap from 128 KiB to 64 KiB? The requirement says 64.

- a) Lower it after a test shows the largest allowed election still fits.
- b) Keep 128 and amend the requirement.

**Recommend a**: smaller abuse surface, if it fits.  
Unblocks: QV-08-REQ-021. Size M.

## 38. Which error names are official

Treat the protocol spec's `E_*` codes as the official error names? Two other specs list different names, and the Rust side uses `ERR_*`.

- a) Yes. Amend the other specs and add a mapping for Rust.
- b) Emit the other names. Verifiers, server and vectors change.

**Recommend a**: vectors already use `E_*`.  
Unblocks: QV-05-REQ-012, 29-REQ-006, D-09. Size M. (b changes vectors.)

## 39. Package layering

Amend the package order so protocol may use board? The code does this; the architecture rule forbids it.

- a) Amend the rule.
- b) Move the log check out of protocol. Refactor only.

**Recommend a**: nothing to move.  
Unblocks: QV-08-REQ-001, D-97. Size S.

## 40. New dependencies

Approve the pinned Rust crates and add ESLint? Every new dependency adds supply-chain risk.

- a) Both. Enables a lint gate and a later third verifier.
- b) Rust crates only.
- c) Neither.

**Recommend a**: both are build and check tools.  
Unblocks: QV-05-REQ-008, 30-REQ-003, rust ADR. Size M (third verifier is L). Also needs: security reviewer.

## 41. Licence headers

Add licence headers to all source files and fail the build on licence problems? The LICENSE file says AGPL-3.0-or-later. Reuse of code samples in docs is not yet reviewed.

- a) Add headers and the gate now; leave the docs wording to a lawyer.
- b) Wait for the lawyer.

**Recommend a**: the code licence is already stated.  
Unblocks: QV-25-REQ-001/002, 30-REQ-023, D-74. Size M. Also needs: lawyer.

## 42. Old commits without sign-off

Sign one statement covering old commits and require sign-off from now? Many commits lack the contributor sign-off line. History is not rewritten. You signed off 98 commits on 2026-12-24 (`docs/provenance/owner-signoff-20261224.md`); the check does not know that record, so it stays red for them too.

- a) You attest once; the check accepts exactly the recorded ranges and enforces sign-off after them. Only you can sign.
- b) Leave it unenforced.

**Recommend a**: closes the gap without inventing sign-offs.  
Unblocks: D-100. Size S. Also needs: lawyer.

## 43. Legal notices

Ask a lawyer about export notification, data category and trademark? None of these is decided.

- a) Ask before the first release.
- b) Wait until hosting is planned.

**Recommend a**: the export notice is due before release.  
Unblocks: QV-25-REQ-008, 27-REQ-016, D-75/76/77. Size none in code. Also needs: lawyer.

## 44. Small spec and code mismatches

Amend the specs to match the code on these small points? Node 22.18 minimum; two client-time bounds (2 minutes for signed requests, 1 day for ballot headers); 7 days of invite data; log gossip on link elections needs a signed request; base32 election ids; coordinator quorum may extend; two code alphabets (display, log).

- a) Yes, all of them.
- b) Go through them one at a time.

**Recommend a**: each is the current tested behaviour or the stricter one.  
Unblocks: QV-09-REQ-017, 28-REQ-021, D-86, D-89. Size S.

## 45. Older default choices

Review the older unconfirmed defaults in a separate sitting? `docs/plan/OPEN-DECISIONS.md` sections A to F list many early choices (funding, roll visibility, group size, release cadence).

- a) Yes, separately. Nothing changes until then.
- b) Accept all the written defaults now.

**Recommend a**: they should not be accepted unread.  
Unblocks: ADR-001 to 013, D-01 to D-83. Size varies.

## 46. Test ballot posted by default

Keep "post the test ballot" ticked in advance? A voter can turn a sealed ballot into a test. QV-ADR-P10-3 posts tests by default with an opt-out; QV-10-REQ-024 forbids any option that is ticked in advance.

- a) Keep it ticked (today) and add an exception to the requirement.
- b) Post by default, but show an unticked "Do not post the test ballot" box. New text needs your approval.
- c) Unticked "post" box. Fewer tests become public, so auditors see less.

**Recommend b**: it keeps the public test record and nothing is chosen for the voter in advance.  
Unblocks: QV-10-REQ-024, OD-A8-1. Size S.

## 47. Restart after a crash

Let the server start again on its own after a crash? It never takes over a leftover data lock, so an automatic restart fails until a person removes the lock. Two servers on one data folder could sign two histories of one election. Options and limits are in [LOCK-AFTER-CRASH-OPTIONS.md](LOCK-AFTER-CRASH-OPTIONS.md).

- a) Keep refusing, and add a start flag that names the one leftover lock to remove.
- b) Add automatic takeover as a setting for one machine with a local disk, off by default.
- c) Leave it as it is.

**Recommend a**: a person confirms that no other server runs, and nothing is taken over by mistake.  
Unblocks: unattended restart (option b only). Size S for a, M for b.

## 48. Deleting an invalidated election

May an invalidated election be deleted? QV-28 section 11.2 allows deletion of archived, cancelled, aborted and imported elections after an export. It does not name invalidated ones, so the server keeps them forever.

- a) Keep them forever.
- b) Same rule as the others: a recorded export, then an acknowledgement or 30 days after notice.

**Recommend b**: the public record is exported first, and personal data is not kept without end.  
Unblocks: QV-28-REQ-013 for that state. Size S.

## 49. Remembering receipts

Start with "Remember receipts on this device" turned on? QV-10 says on, except in shared-device mode. QV-10-REQ-024 forbids any option that is ticked in advance. A saved receipt shows that somebody voted on that device, but not how.

- a) Keep it on (today) and add an exception to the requirement.
- b) Start with it off, and remind the voter to save the receipt file.

**Recommend b**: nothing is stored on a device without a choice.  
Unblocks: QV-10-REQ-024 (with item 46). Size S.

## 50. Checking the ballot sealing code

The browser checks a hash of every script except the worker that seals the ballot. Six ways to add that check were tried in Chromium: five did not stop changed code, and one also blocked the right code. A dishonest server could change the page itself, so this check mainly helps against a partly altered copy. Measurements are in `packages/web/NOTES.md`.

- a) Load the worker as checked bytes. The security policy must then allow `blob:` workers, and the script limit must grow by about 20 kB.
- b) Seal on the main page from checked scripts. The page freezes while sealing.
- c) Keep the gap, state it, and rely on hashed names and the release comparison (`qv verify-client`).

**Recommend c** for now: a) weakens the policy for a small gain, b) makes voting feel broken.  
Unblocks: QV-19-REQ-020. Size none for c, M for a or b.

## 51. New texts about trust

Approve these texts on the election and rules pages? The software shows only what the signed election file says.

- "Trust declaration"
- "not stated"
- "Overlap between operator, stewards and trustees: {value}."
- "Witnesses needed to sign the record: {k} of {w}."
- "Witness tier: {value}."

- a) Approve them.
- b) Send your own wording.

**Recommend a**: they state facts and claim no protection.  
Unblocks: QV-07-REQ-004 copy. Size S.
