// QV-02-REQ-061: build and check a missing-ballot report offline. EXPERIMENTAL DRAFT packet; it is not signed.
import {
  MerkleTree, assessMissingBallot, buildMissingBallotReport, bundleFromJson, hashLeaf, judgeReceipt, parseCheckpoint, promiseFromJson,
  b64, unb64u, verifyLogSignature, type JudgedReceipt, type LogBundle, type MissingBallotAssessment, type Receipt, type ReportAnchors,
} from '@quietvote/board';
import { parseQvJson } from '@quietvote/crypto';
import { loadBundle } from '@quietvote/verifier';
import { InputError, UsageError, needFlag, needPositional, parseArgs, type Parsed } from './args.ts';
import { printJson, readBounded } from './common.ts';
import { EXIT, type Io } from './io.ts';
import { writePrivateFileSync } from './private-files.ts';
import { receiptLogKey } from './receipt-check.ts';

const MAX_SMALL = 64 * 1024;
const MAX_EXPORT = 64 * 1024 * 1024;

export function evidenceAnchors(p: Parsed): ReportAnchors {
  return { logPublicKey: receiptLogKey(needFlag(p, 'log-key')), origin: needFlag(p, 'origin') };
}

function clock(p: Parsed): { now: number; source: '--at' | 'local' } {
  const at = p.get('at');
  if (at === undefined) return { now: Math.floor(Date.now() / 1000), source: 'local' };
  if (!/^(0|[1-9][0-9]{0,11})$/.test(at)) throw new UsageError('--at must be a time in unix seconds');
  return { now: Number(at), source: '--at' };
}

export function smallJson(path: string, what: string): unknown {
  const bytes = readBounded(path, MAX_SMALL, what);
  try { return parseQvJson(bytes); } catch { throw new InputError(`${what} is not valid QV-JSON`); }
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** Accepts a board receipt, a `qv online election-submit` report, or the web client's saved `qv-receipt/1` file. */
function savedReceipt(value: unknown, anchors: ReportAnchors): { receipt: Receipt; inclusion: JudgedReceipt['inclusion'] | 'NOT_CHECKED' } {
  let wire = value;
  if (isObj(value) && value['format'] === 'qv-receipt/1') wire = fromWebReceipt(value['receipt']);
  else if (isObj(value) && isObj(value['receipt'])) wire = value['receipt'];
  const promise = promiseFromJson(wire);
  if (!promise.ok) throw new InputError('unrecognised or malformed saved receipt');
  // Only the signed promise matters for the report; an unverified inclusion is dropped, not a reason to refuse the file.
  const judged = judgeReceipt(wire, anchors.logPublicKey);
  return judged.ok ? judged.value : { receipt: promise.value, inclusion: 'NOT_CHECKED' };
}

/** QV-09 wire form (base64url, nested promise) to the board receipt JSON form. Signatures are checked afterwards. */
function fromWebReceipt(v: unknown): unknown {
  if (!isObj(v) || !isObj(v['promise']) || typeof v['leaf_hash'] !== 'string' || typeof v['promise_sig'] !== 'string') return undefined;
  const leaf = unb64u(v['leaf_hash']), sig = unb64u(v['promise_sig']), inc = v['inclusion'];
  if (!leaf || !sig) return undefined;
  return {
    origin: v['origin'], seq: v['seq'], leaf_hash: b64(leaf), promise_sig: b64(sig),
    sequenced_at: v['promise']['sequenced_at'], checkpoint_deadline: v['promise']['checkpoint_deadline'],
    ...(isObj(inc) && typeof inc['checkpoint_note'] === 'string'
      ? { inclusion: { tree_size: inc['tree_size'], path: inc['path'], checkpoint_note: inc['checkpoint_note'] } } : {}),
  };
}

function loadExport(path: string): LogBundle {
  const bytes = readBounded(path, MAX_EXPORT, 'export');
  const election = loadBundle(bytes);
  if (election.ok && election.value.board) return election.value.board;
  let value: unknown;
  try { value = parseQvJson(bytes); } catch { value = undefined; }
  const board = value === undefined ? undefined : bundleFromJson(value);
  if (!board?.ok) throw new InputError('--export must be a .qvb archive, an election bundle with a board export, or a board bundle');
  return board.value;
}

/** Leaf hashes of the export's gapless entry prefix. */
function leafTree(board: LogBundle): MerkleTree {
  const sorted = [...board.entries].sort((a, b) => a.seq - b.seq);
  const tree = new MerkleTree();
  for (const [i, e] of sorted.entries()) {
    if (e.seq !== i) break;
    tree.appendLeafHash(hashLeaf(e.headerBytes));
  }
  return tree;
}

const PROVES: Record<MissingBallotAssessment['outcome'], string> = {
  promise_broken: 'the log key signed a promise to hold this entry at this index and signed a tree head holding a different entry there',
  not_yet_due: 'nothing: the promised deadline has not passed by the clock used',
  insufficient_evidence: 'nothing: no signed tree head with a different entry at the promised index is included',
  entry_included: 'the entry in the receipt is in the signed tree at the promised index, so it is not missing from that tree',
};
const DOES_NOT_PROVE = 'who caused it or why; that no other tree head covers the entry; anything about the choice, ballot validity or counting, or the election result';
const HEADLINE: Record<MissingBallotAssessment['outcome'], string> = {
  promise_broken: 'PROMISE BROKEN', not_yet_due: 'NOT YET DUE', insufficient_evidence: 'INSUFFICIENT EVIDENCE', entry_included: 'NOT MISSING',
};
const CODE: Record<MissingBallotAssessment['outcome'], number> = {
  promise_broken: EXIT.ok, not_yet_due: EXIT.incomplete, insufficient_evidence: EXIT.incomplete, entry_included: EXIT.fail,
};

function show(p: Parsed, io: Io, a: MissingBallotAssessment, at: ReturnType<typeof clock>, extra: Record<string, unknown>, invalid?: string): number {
  if (p.has('json')) {
    printJson(io, {
      outcome: a.outcome, seq: a.seq, tree_size: a.treeSize, checkpoint_deadline: a.checkpointDeadline, checked_at: at.now, clock: at.source,
      proves: PROVES[a.outcome], does_not_prove: DOES_NOT_PROVE, experimental: true, ...extra,
      ...(invalid === undefined ? {} : { packet: 'invalid', reason: invalid }),
    });
  } else {
    io.out(`MISSING-BALLOT REPORT (experimental draft): ${HEADLINE[a.outcome]}\n`);
    if (invalid !== undefined) io.out(`packet: INVALID (${invalid})\nIt holds more than checked evidence. Ask for a clean report before you pass it on.\n`);
    io.out(`promised index: ${a.seq}\nsigned tree size: ${a.treeSize}\npromise deadline: ${a.checkpointDeadline}\nclock: ${at.now} (${at.source})\n`);
    io.out(`proves: ${PROVES[a.outcome]}\ndoes not prove: ${DOES_NOT_PROVE}\n`);
    for (const [k, v] of Object.entries(extra)) io.out(`${k}: ${String(v)}\n`);
  }
  return invalid === undefined ? CODE[a.outcome] : EXIT.fail;
}

export async function cmdMissingBallotVerify(argv: string[], io: Io): Promise<number> {
  const p = parseArgs(argv, { 'log-key': 'value', origin: 'value', at: 'value', json: 'bool' });
  const [file] = needPositional(p, 1, 'missing-ballot verify <report.json>');
  const anchors = evidenceAnchors(p), at = clock(p);
  const a = assessMissingBallot(smallJson(file!, 'report'), anchors, at.now);
  if (!a.ok) {
    // Anyone who passed the packet on can add unsigned data to it. That spoils the packet, not what its signed parts prove.
    if (a.proven !== undefined) return show(p, io, a.proven, at, {}, a.error.message);
    if (p.has('json')) printJson(io, { outcome: 'invalid', reason: a.error.message, experimental: true });
    else io.out(`MISSING-BALLOT REPORT (experimental draft): INVALID\n${a.error.message}\n`);
    return EXIT.fail;
  }
  return show(p, io, a.value, at, {});
}

export async function cmdMissingBallotReport(argv: string[], io: Io): Promise<number> {
  const p = parseArgs(argv, { 'log-key': 'value', origin: 'value', export: 'value', checkpoint: 'value', out: 'value', at: 'value', json: 'bool' });
  const [file] = needPositional(p, 1, 'missing-ballot report <saved-receipt.json>');
  const anchors = evidenceAnchors(p), at = clock(p), out = needFlag(p, 'out');
  const { receipt, inclusion } = savedReceipt(smallJson(file!, 'receipt'), anchors);
  const board = loadExport(needFlag(p, 'export'));
  const given = p.get('checkpoint') === undefined ? undefined : new TextDecoder().decode(readBounded(p.get('checkpoint')!, MAX_SMALL, 'checkpoint'));
  const signed = (given === undefined ? board.checkpoints : [given]).flatMap((note) => {
    const c = parseCheckpoint(note);
    return c.ok && c.value.origin === anchors.origin && verifyLogSignature(c.value, anchors.logPublicKey) ? [{ note, cp: c.value }] : [];
  });
  if (signed.length === 0) throw new InputError('no tree head signed by the pinned log key for this origin');
  const tree = leafTree(board);
  const head = signed.filter(({ cp }) => cp.size <= tree.size && b64(tree.root(cp.size)) === b64(cp.root))
    .sort((x, y) => y.cp.size - x.cp.size)[0];
  if (!head) {
    io.err('qv: the export does not reproduce any supplied signed tree head; no report written. Keep both files: the log or the export is inconsistent.\n');
    return EXIT.incomplete;
  }
  const size = head.cp.size;
  const other = size > receipt.seq && receipt.seq >= 0
    ? { leafHash: tree.leafHash(receipt.seq)!, path: tree.inclusionProof(receipt.seq, size) } : null;
  const built = buildMissingBallotReport(receipt, head.note, other, anchors);
  if (!built.ok) {
    io.err(`qv: the receipt does not verify under the pinned log key and origin: ${built.error.message}\n`);
    return EXIT.fail;
  }
  const assessed = assessMissingBallot(built.value, anchors, at.now);
  if (!assessed.ok) throw new Error('built report did not verify');
  // A report that says "not missing" would accuse nobody, so none is written.
  if (assessed.value.outcome === 'entry_included') return show(p, io, assessed.value, at, { saved_inclusion: inclusion, report_written: false });
  try { writePrivateFileSync(out, JSON.stringify(built.value, null, 2) + '\n'); }
  catch { throw new InputError('cannot create the report file; existing files are never overwritten'); }
  return show(p, io, assessed.value, at, { saved_inclusion: inclusion, report_written: out });
}
