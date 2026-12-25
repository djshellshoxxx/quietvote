import { FailError, InputError, UsageError } from './args.ts';
import { cmdBallotAudit, cmdBallotEncrypt } from './cmd-ballot.ts';
import { cmdBallotStatus } from './cmd-ballot-status.ts';
import { cmdVerifyReceipt } from './cmd-receipt.ts';
import { cmdBoardVerify } from './cmd-board.ts';
import { cmdElectionDraftRecord } from './cmd-lifecycle.ts';
import { cmdElectionPrepare } from './cmd-prepare.ts';
import { cmdElectionSignRecord, cmdElectionExportEntry } from './cmd-packet.ts';
import { cmdElectionInspect } from './cmd-election.ts';
import { cmdElectionSpoilCollect } from './cmd-spoil.ts';
import { cmdKeygen } from './cmd-keygen.ts';
import { cmdSelftest, cmdVerify } from './cmd-verify.ts';
import { cmdVectorsCheck } from './cmd-vectors.ts';
import { cmdVectorsAdapter } from './vectors-adapter.ts';
import { cmdPolicyDraftTemplate, cmdPolicyDraftValidate } from './cmd-policy-draft.ts';
import { cmdGovernanceExport, cmdGovernancePrepare, cmdGovernanceSign, cmdGovernanceVerify } from './cmd-governance.ts';
import { EXIT, type Io } from './io.ts';
import { printable } from '@quietvote/verifier';
import { cmdOnlineOrgExport } from './cmd-online-org-export.ts';
import { cmdMirror } from './cmd-mirror.ts';
import { cmdVerifyRelease } from './cmd-verify-release.ts';
import { cmdVerifyClient } from './cmd-verify-client.ts';
import { cmdWitnessServe } from './cmd-witness.ts';
import { cmdOnlineCrossCheck } from './cmd-online-cross-check.ts';
import { cmdEquivocationVerify } from './cmd-equivocation.ts';
import { cmdMissingBallotReport, cmdMissingBallotVerify } from './cmd-missing-ballot.ts';
import { cmdOnlineInvitesCreate, cmdOnlineEnroll, cmdOnlineRegistrationPreview, cmdOnlineElectionTallyDraft, cmdOnlineAdminStatus, cmdOnlineInstance, cmdOnlineElectionCreate, cmdOnlineElectionPinnedRoll, cmdOnlineElectionInspect, cmdOnlineElectionDraft, cmdOnlineElectionSubmit, cmdOnlineReceiptCheck, cmdOnlineElectionExport } from './cmd-online.ts';
import { ONLINE_EXPORTS } from './cmd-online-exports.ts';
import { ONLINE_ORGS } from './cmd-online-org.ts';
import { cmdOnlineBackupCreate } from './cmd-online-backup.ts';
import { cmdOnlineElectionSpoilPost } from './cmd-online-spoil.ts';
import { cmdElectionCheckTally } from './cmd-tally-check.ts';
import { cmdHealth } from './cmd-health.ts';
import { cmdTrustee } from './cmd-trustee.ts';
import { cmdMigrateArchive } from './cmd-migrate-archive.ts';

export const VERSION = '0.1.0';

export const HELP = `qv ${VERSION}: QuietVote command line (offline verification and online operators)

usage:
  qv --version                     print the version
  qv health <server-origin> [--timeout-ms <1..120000>] [--json]
                                   check service health, database readiness and instance metadata (availability only)
  qv trustee <args...>              run the separate offline qv-trustee command from PATH;
                                   native input/output and trustee exit codes are preserved (help: qv trustee help)
  qv migrate-archive <args...>      run the separate offline qv-migrate-archive command from PATH;
                                   stop the server first (help: qv migrate-archive --help)
  qv verify <bundle> [--json] [--skip-selftest] [--manifest-hash <hex>] [--content-only] [--extra-author-key <hex>]...
            [--pin-file <note>]
                                   verify an election bundle (V1..V14); runs the canary self-test first
                                   extra author keys: at most 32 independently obtained public signing keys
                                   --pin-file compares a tree head you saved earlier for this election (not updated)
  qv verify-receipt <receipt.json> --log-key <hex> --origin <origin> --leaf-hash <hex> [--json]
                                   verify signed promise and inclusion against external anchors (no witness/freshness verdict)
  qv missing-ballot report <saved-receipt.json> --log-key <hex> --origin <origin> --export <file> --out <report.json>
                    [--checkpoint <note>] [--at <unix-s>] [--json]
  qv missing-ballot verify <report.json> --log-key <hex> --origin <origin> [--at <unix-s>] [--json]
                                   experimental draft report: receipt, signed tree head and failed-inclusion proof only;
                                   exit 0 promise proven broken, 3 not yet due or insufficient, 1 invalid or not missing
  qv equivocation verify <evidence.json> --log-key <hex> --origin <origin> [--json]
                                   offline qv-equivocation/v1 check; only a fork is conclusive (exit 0);
                                   unsigned-proof or unsupported kinds exit 3, never a pass
  qv mirror --server <origin> --id <id> --log-key <hex> --dir <dir> [--max-entries <n>] [--read-key-file <file>] [--json]
                                   copy one election log; refuse and keep evidence on fork, rollback or non-extension;
                                   rerun to poll; checks tree growth and body digests only, not ballots or witnesses;
                                   the saved head is a private local file, not durable checkpoint custody (REQ-026)
  qv verify-release <dir> [--json] offline hash check of a downloaded release against release-manifest.json;
                                   signatures are NOT checked, so it never passes: exit 3 hashes match, 1 mismatch
  qv verify-client <url> --manifest <release-manifest.json> [--json]
                                   compare the web client a deployment serves with a local release manifest; https only
                                   (http on loopback); signatures are NOT checked: exit 3 bytes match, 1 difference
  qv witness serve --config <file> --key <file> --state-dir <dir> [--port <n>] [--start-at-zero <origin>]...
                                   run qv-server witness serve from PATH: cosign consistent checkpoints only
  qv selftest [--json]             run only the canary self-test
  qv keygen --out <file> [--seed-file <f> | --seed-stdin] [--passphrase-file <f> | --passphrase-stdin]
            [--no-passphrase] [--kdf-memory-kib <n>] [--kdf-iterations <n>] [--force] [--json]
                                   create a voter key; seed and passphrase never come from argv; the key file is
                                   passphrase-protected (QVKEY1, Argon2id) unless --no-passphrase
                                   shared web/CLI word normalization; old CLI keys still need their original spelling
  qv ballot encrypt --election <bundle> --key <keyfile> [--manifest-hash <hex>] [--select contest=opt[,opt]]... --out <file>
                    [--intent cast|spoil] [--supersedes <hex>] [--audit-out <file>] [--publish-reveal]
                    [--passphrase-file <f> | --passphrase-stdin] [--json]
  qv ballot audit --election <bundle> --ballot <audit-file|envelope|web-audit-package> [--manifest-hash <hex>]
                    [--code <hex>] [--json]
                                   --code: the code shown on the voting device (web audit packages)
  qv ballot status --election <archive.qvb> --code <hex> --manifest-hash <hex> [--json]
                                   check one ballot against a pinned, witnessed, fully verified tally snapshot;
                                   missing tally or witness evidence stays unverified; no freshness or finality claim
  qv board verify <board-bundle|election-bundle> [--log-key <hex>] [--manifest-hash <hex>] [--author-key <hex>]...
                    [--witness-policy <file>] [--pin-file <f>] [--json]
                                   standalone VERIFIED needs --log-key and --witness-policy from trusted sources
                                   election bundles use their signed manifest policy and refuse --witness-policy
  qv election prepare <archive.qvb> --manifest-hash <hex> --out <file> [--format election|ceremony] [--json]
                                   checks archive, pinned manifest and board before preparing trustee inputs;
                                   accepts regular files up to 64 MiB and 10000 entries; refuses existing outputs
  qv election draft-record <archive.qvb> --manifest-hash <hex> --kind <action> --out <body.json> [--reason <code>] [--json]
                                   phases: dkg-open, dkg-r1-open, dkg-r1-close, dkg-r2-close, dkg-r3-close,
                                   dkg-final, roll-commit, election-open, election-close; controls: pause, resume,
                                   invalidate, security-notice, audit-close, cancel, abort; unsigned, never submitted
  qv election sign-record --manifest <manifest.json> --manifest-hash <hex> --body <body.json> | --record <record.json>
                    --key <keyfile> --out <file> [--election <bundle>] [passphrase options] [--json]
                                   add one coordinator signature; quorum:false means additional signers are needed
                                   controls require --election <archive.qvb> to check their signed control_seq
  qv election export-entry --origin <quietvote/v1/id> --type <board-type> --file <signed-record.json>
                    --key <outer-author-keyfile> --out <packet.json> [passphrase options] [--json]
  qv election inspect <bundle> [--json]
  qv election check-tally <archive.qvb> --manifest-hash <hex> --draft <body.json> [--content-only] [--json]
                                   compare an unsigned tally with a pinned pre-publication snapshot;
                                   MATCH is scoped to that snapshot; publication and freshness remain unchecked
  qv election spoil-collect --election <bundle> --code <hex> --packet <file> [--packet <file>]... [--manifest-hash <hex>]
                    [--post-body-out <dir>] [--json]
                                   combine trustee spoil-share packets for one trustees-mode spoil and decode its selections;
                                   exit 1 if fewer than t shares verify or the code is cast/re-wrapped/not a trustees-mode spoil
  qv online instance --server <origin> [--json]
  qv online admin-status --server <origin> --audience <qv:id@publicUrl> --key <keyfile> [passphrase options] [--json]
  qv online backup-create --server <origin> --scope all|election [--id <election-id>]
                    --audience <qv:id@publicUrl> --key <keyfile> --idempotency-key <key> [passphrase options] [--json]
                                   request a server-local snapshot job; election scope requires --id; inspect with job-inspect
  qv online org-create --server <origin> --audience <qv:id@publicUrl> --key <keyfile>
                    --name <name> --idempotency-key <key> [--registration-token-file <private.txt>] [passphrase options] [--json]
                                   register the supplied key as organization owner; registration tokens never come from argv
  qv online org-inspect --server <origin> --org <id> --audience <qv:id@publicUrl> --key <keyfile> [passphrase options] [--json]
  qv online org-export --server <origin> --org <id> --audience <qv:id@publicUrl> --key <keyfile> --out <dir> [passphrase options]
                                   recorded public export of every election plus manifest.json of file hashes (experimental);
                                   rerun the same command to resume; never overwrites, acknowledges or purges;
                                   drafts have nothing to export (exit 3); downloads are not election verification
  qv online election-create --server <origin> --audience <qv:id@publicUrl> --key <keyfile>
                    --org <id> --title <title> --access public|link --idempotency-key <key>
                    [--pinned-roll <sorted-keys.json>] [passphrase options] [--json]
  qv online election-pinned-roll --server <origin> --id <id> --pinned-roll <sorted-keys.json>
                    --audience <qv:id@publicUrl> --key <keyfile> --idempotency-key <key> [passphrase options] [--json]
                                   attach the immutable full list matching an existing pinned manifest;
                                   JSON array of distinct, sorted lowercase Ed25519 public keys; never voter secrets
  qv online invites-create --server <origin> --id <id> --count <1..1000> --out <private.json>
                    --audience <qv:id@publicUrl> --key <keyfile> --idempotency-key <key> [passphrase options] [--read-key-file <file>] [--json]
                                   reserves an exclusive private output before issuance; bearer codes never appear in stdout
  qv online enroll --server <origin> --id <id> --key <keyfile> --invite-file <file> [passphrase options] [--read-key-file <file>] [--json]
                                   enroll in a hashed-pop-v1 election; invite tokens never come from argv
  qv online registration-preview --server <origin> --id <id> --audience <qv:id@publicUrl> --key <keyfile> [passphrase options] [--json]
                                   inspect legacy migration status without changing invites or the election
  qv online cross-check --server <origin> --id <id> --log-key <hex> [--witness <name,key,url>]...
              [--mirror <url>]... [--out <evidence.json>] [--read-key-file <file>] [--json]
                                   compare the board's tree head with witnesses and mirrors you name; exit 0 only if
                                   all answered consistently, 1 on divergence, 3 otherwise
  qv online election-inspect --server <origin> --id <id> [--read-key-file <file>] [--json]
  qv online election-draft --server <origin> --id <id> --file <draft.json>
                    --audience <qv:id@publicUrl> --key <keyfile> [passphrase options] [--json]
  qv online election-tally-draft --server <origin> --id <id> --decrypters <1,2> --out <body.json> [--read-key-file <file>] [--json]
  qv online election-submit --server <origin> --id <id> --file <signed-entry.json> [--log-key <hex>] [--json]
                                   with an independent log-key pin, verify the returned receipt against this packet;
                                   a valid promise without inclusion exits 3; witness, freshness and counting remain unchecked
  qv online election-spoil-post --server <origin> --id <id> --post-dir <dir>
                    --election <bundle> --manifest-hash <hex> [--json]
                                   check all signed bodies against the pinned election before posting exact bytes;
                                   stop on first rejection or uncertainty; server acknowledgments are not tally verification
  qv online receipt-check --server <origin> --id <id> --file <receipt.json> --log-key <hex> --leaf-hash <hex>
                    --tree-size <integer> [--read-key-file <file>] [--json]
                                   verify one requested inclusion snapshot and consistency with any supplied prior checkpoint;
                                   absent signed checkpoint evidence exits 3; saved receipt is never overwritten
  qv online election-export --server <origin> --id <id> --out <file> [--format qvb|json]
                    [--read-key-file <file>] [--verify --manifest-hash <hex>] [--json]
                                   --verify checks the saved snapshot and requires an independent manifest pin;
                                   verified JSON accepts --extra-author-key <hex> (repeat, maximum 32);
                                   failed/incomplete downloads are retained; freshness and finality remain unchecked
  qv online export-create --server <origin> --id <id> --audience <audience> --key <keyfile> --idempotency-key <key>
  qv online job-inspect --server <origin> --job-id <id> --audience <audience> --key <keyfile>
  qv online export-list --server <origin> --id <id> --audience <audience> --key <keyfile>
  qv online export-inspect --server <origin> --id <id> --export-id <id> --audience <audience> --key <keyfile>
  qv online export-download --server <origin> --id <id> --export-id <id> --out <archive.qvb>
                    --audience <audience> --key <keyfile>
  qv online export-acknowledge --server <origin> --id <id> --export-id <id> --file <retained.qvb> --retained
                    --audience <audience> --key <keyfile> --idempotency-key <key>
  qv online export-deletion-notice --server <origin> --id <id> --export-id <id>
                    --tree-size <n> --root-hash <hex> --sha256 <hex> --audience <audience> --key <keyfile> --idempotency-key <key>
                                   recorded exports use signed management requests; passphrase options and --json accepted;
                                   downloads check exact bytes and tree binding, never acknowledge automatically;
                                   acknowledgement confirms retention; notice starts the server's 30-day deletion grace
                                   all online commands accept --timeout-ms (1..120000, default 20000);
                                   server responses and downloads without election-export --verify remain unverified
  qv vectors check [dir] [--strict] [--json]
  qv vectors adapter --tree <dir> [--content-only]
                                   QV-34 conformance adapter: JSON Lines on stdin/stdout for scripts/conformance/run.mjs
  qv policy-draft template foundation|association|collective --out <draft.json> [--json]
  qv policy-draft validate <draft.json> [--json]
                                   unsigned policy planning only; no signatures, group authority or election binding;
                                   collective preserves a source duration conflict and returns exit 1 with a draft to review
  qv governance prepare genesis --policy <draft.json> --identity-key <hex> --steward-key <hex>... --out <body.json>
  qv governance prepare amendment --policy <draft.json> --identity-key <hex> --genesis-hash <hex>
                    --history <history.json> --decision-class rules|entrenched [--steward-key <hex>]... --out <body.json>
  qv governance sign --body <body.json> | --record <partial.json> --identity-key <hex> --genesis-hash <hex>
                    --rules-hash <hex> [--history <history.json>] --key <keyfile> --out <signed.json> [passphrase options]
  qv governance export --record <signed.json>... [--history <history.json>] --identity-key <hex> --genesis-hash <hex> --out <history.json>
  qv governance verify <history.json> --identity-key <hex> --genesis-hash <hex> [--json]
                                   experimental signed-rule history only; all outputs are JSON, never election authorization;
                                   independent pins required; unratified amendments remain INCOMPLETE (exit 3)

exit codes: 0 ok / PASS, 1 verification or conformance failure, 2 usage error, 3 INCOMPLETE or PARTIAL (nothing failed,
but something could not be checked: that is not a pass), 4 unreadable or malformed input, 70 internal error.
`;

type Cmd = (argv: string[], io: Io) => Promise<number>;
const TABLE: Record<string, Cmd | Record<string, Cmd>> = {
  health: cmdHealth,
  verify: cmdVerify,
  'verify-receipt': cmdVerifyReceipt,
  selftest: cmdSelftest,
  keygen: cmdKeygen,
  trustee: cmdTrustee,
  'migrate-archive': cmdMigrateArchive,
  'missing-ballot': { report: cmdMissingBallotReport, verify: cmdMissingBallotVerify },
  mirror: cmdMirror,
  'verify-release': cmdVerifyRelease,
  'verify-client': cmdVerifyClient,
  witness: { serve: cmdWitnessServe },
  equivocation: { verify: cmdEquivocationVerify },
  ballot: { encrypt: cmdBallotEncrypt, audit: cmdBallotAudit, status: cmdBallotStatus },
  board: { verify: cmdBoardVerify },
  election: { 'check-tally': cmdElectionCheckTally, 'draft-record': cmdElectionDraftRecord, 'sign-record': cmdElectionSignRecord, 'export-entry': cmdElectionExportEntry, prepare: cmdElectionPrepare, inspect: cmdElectionInspect, 'spoil-collect': cmdElectionSpoilCollect },
  online: { 'org-export': cmdOnlineOrgExport, ...ONLINE_ORGS, ...ONLINE_EXPORTS, 'backup-create': cmdOnlineBackupCreate, 'invites-create': cmdOnlineInvitesCreate, enroll: cmdOnlineEnroll, 'registration-preview': cmdOnlineRegistrationPreview, instance: cmdOnlineInstance, 'admin-status': cmdOnlineAdminStatus, 'election-create': cmdOnlineElectionCreate, 'election-pinned-roll': cmdOnlineElectionPinnedRoll, 'cross-check': cmdOnlineCrossCheck, 'election-inspect': cmdOnlineElectionInspect, 'election-draft': cmdOnlineElectionDraft, 'election-tally-draft': cmdOnlineElectionTallyDraft, 'election-submit': cmdOnlineElectionSubmit, 'election-spoil-post': cmdOnlineElectionSpoilPost, 'receipt-check': cmdOnlineReceiptCheck, 'election-export': cmdOnlineElectionExport },
  vectors: { check: cmdVectorsCheck, adapter: cmdVectorsAdapter },
  'policy-draft': { template: cmdPolicyDraftTemplate, validate: cmdPolicyDraftValidate },
  governance: { prepare: cmdGovernancePrepare, sign: cmdGovernanceSign, export: cmdGovernanceExport, verify: cmdGovernanceVerify },
};

/** Every command this executable dispatches, as typed after `qv` (used by the documentation drift test). */
export function commandNames(): string[] {
  return Object.entries(TABLE).flatMap(([name, entry]) => (typeof entry === 'function' ? [name] : Object.keys(entry).map((sub) => `${name} ${sub}`)));
}

export async function run(argv: string[], raw: Io): Promise<number> {
  const io: Io = { ...raw, out: (s) => raw.out(printable(s)), err: (s) => raw.err(printable(s)) };
  try {
    const [a, ...rest] = argv;
    if (a === undefined || a === 'help' || a === '--help') {
      (a === undefined ? io.err : io.out).call(io, HELP);
      return a === undefined ? EXIT.usage : EXIT.ok;
    }
    if (a === '--version' || a === 'version') {
      io.out(`qv ${VERSION}\nExperimental — not for binding elections\n`);
      return EXIT.ok;
    }
    const entry = Object.hasOwn(TABLE, a) ? TABLE[a] : undefined;
    if (entry === undefined) throw new UsageError(`unknown command "${a}"`);
    if (typeof entry === 'function') {
      if (a !== 'trustee' && a !== 'migrate-archive' && rest.includes('--help')) {
        io.out(HELP);
        return EXIT.ok;
      }
      return await entry(rest, io);
    }
    const [sub, ...args] = rest;
    if (sub === undefined) {
      // A missing subcommand is a usage error: the usage text goes to stderr, like the top-level case.
      io.err(HELP);
      return EXIT.usage;
    }
    if (sub === '--help') {
      io.out(HELP);
      return EXIT.ok;
    }
    const fn = Object.hasOwn(entry, sub) ? entry[sub] : undefined;
    if (fn === undefined) throw new UsageError(`unknown command "${a} ${sub}"`);
    if (args.includes('--help')) {
      io.out(HELP);
      return EXIT.ok;
    }
    return await fn(args, io);
  } catch (e) {
    if (e instanceof UsageError) {
      io.err(`qv: ${e.message}\nrun "qv --help" for usage\n`);
      return EXIT.usage;
    }
    if (e instanceof InputError) {
      io.err(`qv: ${e.message}\n`);
      return EXIT.input;
    }
    if (e instanceof FailError) {
      io.err(`qv: ${e.message}\n`);
      return EXIT.fail;
    }
    io.err(`qv: internal error: ${e instanceof Error ? e.message : 'unknown'}\n`);
    return EXIT.internal;
  }
}
